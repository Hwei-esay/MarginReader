import Foundation
import Darwin

/// Access only from the serial I/O queue after the initial exclusive lock.
final class LibraryStore: @unchecked Sendable {
    enum Failure: LocalizedError {
        case busy, corrupt, notLoaded
        var errorDescription: String? {
            switch self {
            case .busy: return "另一窗口正在使用这个资料库。请先退出该窗口。"
            case .corrupt: return "资料库不是有效的 JSON 对象。请在退出后从 Backups 恢复。"
            case .notLoaded: return "资料库尚未读取，已阻止覆盖。"
            }
        }
    }

    let folder: URL
    private let lockFD: Int32
    private let fm = FileManager.default
    private let mutex = NSLock()
    private var didLoad = false
    private var previous: Data?
    private var nextBackup = Date.distantPast
    private var current: URL { folder.appendingPathComponent("library.json") }
    private var backups: URL { folder.appendingPathComponent("Backups", isDirectory: true) }

    init(at directory: URL) throws {
        folder = directory
        try fm.createDirectory(at: directory, withIntermediateDirectories: true,
                               attributes: [.posixPermissions: 0o700])
        let fd = open(directory.appendingPathComponent(".lock").path,
                      O_CREAT | O_RDWR | O_CLOEXEC | O_NOFOLLOW, 0o600)
        guard fd != -1 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else {
            close(fd)
            throw Failure.busy
        }
        lockFD = fd
    }

    deinit { close(lockFD) }

    func load() throws -> String {
        mutex.lock()
        defer { mutex.unlock() }
        didLoad = false
        previous = nil
        do {
            let data = try Data(contentsOf: current)
            guard let text = String(data: data, encoding: .utf8),
                  (try? JSONSerialization.jsonObject(with: data)) is [String: Any] else {
                throw Failure.corrupt
            }
            previous = data
            didLoad = true
            return text
        } catch CocoaError.fileReadNoSuchFile {
            didLoad = true
            return ""
        }
    }

    func save(_ text: String) throws {
        mutex.lock()
        defer { mutex.unlock() }
        guard didLoad else { throw Failure.notLoaded }
        let data = Data(text.utf8)
        if data == previous { return }
        guard (try? JSONSerialization.jsonObject(with: data)) is [String: Any] else {
            throw Failure.corrupt
        }
        let now = Date()
        let needsBackup = now >= nextBackup && fm.fileExists(atPath: current.path)
        if needsBackup {
            try fm.createDirectory(at: backups, withIntermediateDirectories: true,
                                   attributes: [.posixPermissions: 0o700])
            let stamp = Int64(now.timeIntervalSince1970 * 1000)
            let dest = backups.appendingPathComponent("library-\(stamp).json")
            // An atomic save replaces the inode. A hard link keeps its previous contents.
            try fm.linkItem(at: current, to: dest)
            nextBackup = now.addingTimeInterval(15 * 60)
        }
        try data.write(to: current, options: .atomic)
        previous = data
        if needsBackup {
            let files = (try? fm.contentsOfDirectory(at: backups, includingPropertiesForKeys: nil)) ?? []
            let history = files.filter { $0.lastPathComponent.range(of: #"^library-[0-9]{13}\.json$"#,
                                                                       options: .regularExpression) != nil }
            for older in history.sorted(by: { $0.path > $1.path }).dropFirst(12) {
                try? fm.removeItem(at: older)
            }
        }
    }
}
