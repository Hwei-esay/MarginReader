#if SELF_TEST
import AppKit
import WebKit

final class TestPreferences: UserDefaults {
    private var values = [String: Any]()
    override func dictionary(forKey key: String) -> [String: Any]? { values[key] as? [String: Any] }
    override func set(_ value: Any?, forKey key: String) { values[key] = value }
}

struct TestFailure: LocalizedError {
    let reason: String
    init(_ reason: String) { self.reason = reason }
    var errorDescription: String? { reason }
}

@MainActor
func testDirectory() throws -> URL {
    guard [2, 3].contains(CommandLine.arguments.count) else {
        throw TestFailure("Usage: Test.app/Contents/MacOS/Margin tests/app.js [temporary-directory]")
    }
    let folder = CommandLine.arguments.count == 3
        ? URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
        : FileManager.default.temporaryDirectory.appendingPathComponent("Margin-\(UUID().uuidString)", isDirectory: true)
    func canonical(_ url: URL) -> String? {
        guard let resolved = realpath(url.path, nil) else { return nil }
        defer { free(resolved) }
        return String(cString: resolved)
    }
    let parent = folder.deletingLastPathComponent()
    let path = canonical(folder) ?? ((canonical(parent) ?? "") + "/" + folder.lastPathComponent)
    let tmp = canonical(FileManager.default.temporaryDirectory) ?? "/private/tmp"
    guard folder.lastPathComponent != "..", folder.lastPathComponent != ".",
          (path.hasPrefix("/private/tmp/") || path.hasPrefix(tmp + "/")) else {
        throw TestFailure("Use a dedicated directory below /private/tmp or $TMPDIR.")
    }
    FileHandle.standardError.write(Data("Test folder: \(path)\n".utf8))
    DispatchQueue.main.asyncAfter(deadline: .now() + 120) {
        finishTest(.failure(TestFailure("Test timed out.")))
    }
    return folder
}

@MainActor
func runTest(_ web: WKWebView, in folder: URL) {
    do {
        let script = try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)
        let body = """
        const snapshot = async name => await window.webkit.messageHandlers.local.postMessage({action:'snapshot',payload:{name}});
        try {
            return await (async () => {
                \(script)
            })();
        } catch (error) {
            throw String(error) + '\\n' + (error?.stack || '');
        }
        """
        web.callAsyncJavaScript(body, arguments: ["fixture": ProcessInfo.processInfo.environment["MARGIN_TEST_PDF"] ?? ""], in: nil, in: .page) { finishTest($0) }
    } catch {
        finishTest(.failure(error))
    }
}

@MainActor
func finishTest(_ result: Result<Any, Error>) -> Never {
    switch result {
    case .failure(let error):
        let detail = "\(error.localizedDescription)\n\((error as NSError).userInfo)\n"
        FileHandle.standardError.write(Data(detail.utf8))
        exit(1)
    case .success(let value):
        do {
            let json = try JSONSerialization.data(withJSONObject: value,
                                                   options: [.fragmentsAllowed, .sortedKeys, .withoutEscapingSlashes])
            FileHandle.standardOutput.write(json + Data("\n".utf8))
            exit(0)
        } catch {
            FileHandle.standardError.write(Data("\(error)\n".utf8))
            exit(1)
        }
    }
}

@MainActor
func takeSnapshot(_ web: WKWebView, in folder: URL, name: String?, reply: @escaping (Any?, String?) -> Void) {
    guard let name, name.range(of: #"^[a-zA-Z0-9_-]+$"#, options: .regularExpression) != nil else {
        reply(nil, "Invalid screenshot name.")
        return
    }
    let url = folder.appendingPathComponent(name + ".png")
    web.takeSnapshot(with: nil) { image, error in
        do {
            guard let data = image?.tiffRepresentation,
                  let png = NSBitmapImageRep(data: data)?.representation(using: .png, properties: [:])
            else { throw error ?? TestFailure("Cannot create snapshot.") }
            try png.write(to: url, options: .atomic)
            reply(url.path, nil)
        } catch { reply(nil, error.localizedDescription) }
    }
}
#endif
