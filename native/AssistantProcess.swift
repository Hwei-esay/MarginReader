import Foundation
import Darwin

/// One invocation per question. Both streams must drain while we write stdin:
/// either CLI can fill a diagnostics pipe before it reads a long selection.
@MainActor
final class AssistantProcess {
    private let process = Process()
    private var streams: [DispatchSourceRead] = []
    private var output = Data()
    private var errors = Data()
    private var failure: AssistantError?
    private var timer: DispatchWorkItem?

    private static func environment(for path: String) -> [String: String] {
        // Use the CLI's own sign-in. Don't inherit API keys, a parent Codex session,
        // shell startup hooks or a workspace-specific PATH from a launching terminal.
        let keep: Set<String> = [
            "USER","LOGNAME","HOME","TMPDIR","LANG","LC_ALL","__CF_USER_TEXT_ENCODING",
            "HTTP_PROXY","HTTPS_PROXY","ALL_PROXY","NO_PROXY","http_proxy","https_proxy",
            "all_proxy","no_proxy","SSL_CERT_FILE","SSL_CERT_DIR","NODE_EXTRA_CA_CERTS"
        ]
        var env = ProcessInfo.processInfo.environment.filter { keep.contains($0.key) }
        let dir = URL(fileURLWithPath: path).deletingLastPathComponent().path
        env["PATH"] = dir + ":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        env["NO_COLOR"] = "1"
        return env
    }

    func run(_ tool: ReaderCLI, path: String, input: Data, timeout: TimeInterval) async throws -> String {
        let fm = FileManager.default
        let folder = fm.temporaryDirectory.appendingPathComponent("MarginAsk-\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: folder) }

        let stdin = Pipe(), stdout = Pipe(), stderr = Pipe()
        process.executableURL = URL(fileURLWithPath: path)
        process.currentDirectoryURL = folder
        process.environment = Self.environment(for: path)
        process.arguments = tool.arguments
        process.standardInput = stdin
        process.standardOutput = stdout
        process.standardError = stderr
        let writer = stdin.fileHandleForWriting
        _ = fcntl(writer.fileDescriptor, F_SETNOSIGPIPE, 1)
        let code: Int32 = try await withCheckedThrowingContinuation { done in
            process.terminationHandler = { child in
                DispatchQueue.main.async {
                    self.timer?.cancel()
                    for (index, source) in self.streams.enumerated() {
                        self.drain(source, errorStream: index == 1)
                        source.cancel()
                    }
                    self.streams.removeAll()
                    done.resume(returning: child.terminationStatus)
                }
            }
            do { try process.run() }
            catch {
                process.terminationHandler = nil
                done.resume(throwing: AssistantError("无法启动 \(tool.name)，请检查安装和执行权限。"))
                return
            }
            watch(stdout.fileHandleForReading, errorStream: false)
            watch(stderr.fileHandleForReading, errorStream: true)
            let timer = DispatchWorkItem { [weak self] in
                self?.stop("等待 \(tool.name) 超时。请缩小提问范围或检查登录和网络。")
            }
            self.timer = timer
            DispatchQueue.main.asyncAfter(deadline: .now() + timeout, execute: timer)
            DispatchQueue.global(qos: .userInitiated).async {
                defer { try? writer.close() }
                try? writer.write(contentsOf: input)
            }
        }
        process.terminationHandler = nil
        if let failure { throw failure }
        return try tool.answer(output, errors: errors, status: code)
    }

    private func watch(_ handle: FileHandle, errorStream: Bool) {
        let fd = handle.fileDescriptor
        _ = fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK)
        let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: .main)
        source.setEventHandler { [weak self] in self?.drain(source, errorStream: errorStream) }
        source.setCancelHandler { try? handle.close() }
        streams.append(source)
        source.resume()
    }

    private func drain(_ source: DispatchSourceRead, errorStream: Bool) {
        guard !source.isCancelled else { return }
        var bytes = [UInt8](repeating: 0, count: 16384)
        while true {
            let size = read(Int32(source.handle), &bytes, bytes.count)
            if size < 0 && errno == EINTR { continue }
            if size < 0 && errno == EAGAIN { return }
            if size <= 0 { source.cancel(); return }
            if errorStream {
                errors.append(contentsOf: bytes.prefix(size))
                if errors.count > 65536 { errors.removeFirst(errors.count - 65536) }
            } else if output.count + size <= 4 * 1024 * 1024 {
                output.append(contentsOf: bytes.prefix(size))
            } else {
                source.cancel()
                stop("回复过长，请缩小提问范围。")
                return
            }
        }
    }

    func stop(_ message: String = "已停止回答。") {
        guard failure == nil else { return }
        failure = AssistantError(message)
        guard process.isRunning else { return }
        let pid = process.processIdentifier
        // A package-manager wrapper can spawn a second executable. Signal its
        // group only if this exact Process is the leader of a private group.
        guard pid > 1 else { return }
        let target = getpgid(pid) == pid ? -pid : pid
        kill(target, SIGTERM)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [process] in
            if process.isRunning { kill(target, SIGKILL) }
        }
    }
}
