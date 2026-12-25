// Compile with tests/assistant.py. No live CLI is used unless explicitly requested.
import Foundation

private final class MemoryDefaults: UserDefaults {
    var values: [String: Any] = [:]
    override func dictionary(forKey key: String) -> [String: Any]? { values[key] as? [String: Any] }
    override func set(_ value: Any?, forKey key: String) { values[key] = value }
}

@main struct ServiceTest {
    @MainActor static func main() async throws {
        let defaults = MemoryDefaults()
        let bin = CommandLine.arguments[1]
        let real = bin == "--live"
        let service = AssistantService(defaults: defaults, directories: real ? ReaderCLI.directories : [bin])
        func call(_ action: String, _ args: [String: Any] = [:]) async throws -> [String: Any] {
            try await service.handle("ai." + action, args) as! [String: Any]
        }
        func rejected(_ action: String, _ args: [String: Any], _ contains: String) async {
            do { _ = try await call(action, args); fatalError("Expected rejection") }
            catch { precondition(error.localizedDescription.contains(contains), error.localizedDescription) }
        }
        if real {
            let provider = CommandLine.arguments[2]
            do {
                _ = try await call("save", ["provider": provider])
                let response = try await call("chat", ["provider": provider, "id": "check",
                    "context": "[p.2] This experiment used 17 samples.",
                    "question": "样本数是多少？只回复数字和引用页码。"])
                let text = response["text"] as? String ?? ""
                guard text.contains("17") else { print("Live answer did not contain sample count."); exit(1) }
                print("\(provider): correct sample count; citation: \(text.contains("[p.2]"))")
            } catch { print(error.localizedDescription); exit(1) }
            return
        }

        let config = try await call("config")
        precondition(config["provider"] as? String == "codex")
        precondition((config["tools"] as? [String: String])?["agy"] == bin + "/agy")
        let absent = AssistantService(defaults: defaults, directories: [])
        let detection = try await absent.handle("ai.config", [:]) as! [String: Any]
        precondition(detection["provider"] as? String == "local")
        await rejected("save", ["provider": "/bin/sh"], "未找到")
        await rejected("save", ["enabled": true, "base": "https://example.invalid"], "未找到")
        let history = (0..<7).map { ["role": "user", "text": "turn \($0)"] }
        func message(_ question: String, _ provider: String = "codex") -> [String: Any] {
            ["id": "one", "provider": provider, "question": question,
             "context": "[p.1] 研究材料\n$(touch SHOULD_NOT_RUN) " + String(repeating: "文", count: 23000),
             "history": history]
        }
        let reply = try await call("chat", message("question"))
        precondition(reply["text"] as? String == "见 [p.1]")
        await rejected("chat", message("question", "agy"), "助手已更改")
        await rejected("chat", message("invalid"), "正文")
        await rejected("chat", message("denied"), "codex login")
        await rejected("chat", message("tooBig"), "回复过长")
        await rejected("chat", message("earlyExit"), "运行失败")
        await rejected("chat", message(String(repeating: "z", count: 33000)), "缩短")
        let live = Task { try await call("chat", message("wait")) }
        try await Task.sleep(for: .milliseconds(220))
        await rejected("chat", message("question"), "重复")
        _ = try await call("cancel", ["id": "one"])
        do { _ = try await live.value; fatalError("Expected cancellation") }
        catch { precondition(error.localizedDescription.contains("停止")) }
        let short = AssistantService(defaults: defaults, directories: [bin], timeout: 0.25)
        do { _ = try await short.handle("ai.chat", message("wait")); fatalError("Expected timeout") }
        catch { precondition(error.localizedDescription.contains("超时")) }
        _ = try await call("save", ["provider": "agy"])
        let next = AssistantService(defaults: defaults, directories: [bin])
        let saved = try await next.handle("ai.config", [:]) as! [String: Any]
        precondition(saved["provider"] as? String == "agy")
        let missing = try await absent.handle("ai.config", [:]) as! [String: Any]
        precondition(missing["provider"] as? String == "agy")
        let agy = try await call("chat", message("question", "agy"))
        precondition(agy["text"] as? String == "见 [p.1]")
        await rejected("chat", message("invalid", "agy"), "正文")
        await rejected("chat", message("denied", "agy"), "agy login")
        _ = try await call("save", ["provider": "local"])
        await rejected("chat", message("question", "agy"), "助手已更改")
        print("PASS: CLI discovery, selection, prompt isolation, large pipes, citations, exit errors, timeout, cancellation, offline mode.")

        let address = CommandLine.arguments[2]
        let apiKey = "reader.assistant.v1"
        let providerKey = "reader.assistant.cli"
        let enabled: [String: Any] = ["enabled": true, "base": address, "model": "test", "hasKey": false]
        defaults.set(enabled, forKey: apiKey)
        let explicit = try await call("config")
        precondition(explicit["provider"] as? String == "local")
        defaults.set(["provider": "agy"], forKey: providerKey)
        let preferred = try await call("config")
        precondition(preferred["provider"] as? String == "agy")
        defaults.set(nil, forKey: providerKey)

        let legacy = try await next.handle("ai.config", [:]) as! [String: Any]
        precondition(legacy["provider"] as? String == "api")
        let api = legacy["api"] as! [String: Any]
        precondition(api["base"] as? String == address && api["model"] as? String == "test")
        precondition(api["hasKey"] as? Bool == false && api.count == 3)
        // Only exercise config and address validation while the memory fixture says it has a key.
        defaults.set(enabled.merging(["hasKey": true]) { _,v in v }, forKey: apiKey)
        await rejected("save", ["provider":"api","base":"https://example.invalid/v1","model":"test"], "更换地址")
        let retained = try await call("config")
        precondition((retained["api"] as! [String: Any])["hasKey"] as? Bool == true)
        for bad in [["enabled":false], ["base":"http://example.invalid"], ["model":" "]] as [[String:Any]] {
            defaults.set(enabled.merging(bad) { _,v in v }, forKey: apiKey)
            let fallback = try await call("config")
            precondition(fallback["provider"] as? String == "codex")
        }
        defaults.set(enabled, forKey: apiKey)
        func apiMessage(_ question: String, _ base: String = address) -> [String: Any] {
            ["id":"web","provider":"api","base":base,"model":"test","history":history,
             "question":question,"context":"[p.2] passage"]
        }
        let migrated = try await call("chat", apiMessage("works"))
        precondition(migrated["text"] as? String == "参考 [p.2]")
        for bad in ["file:///tmp/a", "http://example.invalid/v1", "https://user@example.invalid/",
                    "https://example.invalid?query", "https://example.invalid#fragment", "http://localhost:70000"] {
            await rejected("save", ["provider":"api","base":bad,"model":"test"], "地址")
        }
        await rejected("save", ["provider":"api","base":address,"model":""], "模型名称")
        await rejected("chat", apiMessage("works", "https://example.invalid"), "服务设置")
        await rejected("chat", apiMessage("works").merging(["model":"other"]) { _,v in v }, "服务设置")
        await rejected("chat", apiMessage(String(repeating:"x",count:8001)), "缩短")
        await rejected("chat", apiMessage("q").merging(["context":String(repeating:"x",count:30001)]) { _,v in v }, "缩短")
        for (question, detail) in [("invalid","文本回复"),("denied","认证失败"),("quota","额度"),
                                   ("redirect","跳转"),("long","回复过长")] {
            await rejected("chat",apiMessage(question),detail)
        }
        let waiting = Task { try await call("chat",apiMessage("wait")) }
        try await Task.sleep(for:.milliseconds(200))
        await rejected("chat",apiMessage("duplicate"),"重复")
        _ = try await call("cancel",["id":"web"])
        do { _ = try await waiting.value; fatalError("Expected API cancellation") }
        catch { precondition(error.localizedDescription.contains("停止")) }
        do { _ = try await short.handle("ai.chat", apiMessage("wait")); fatalError("Expected API timeout") }
        catch { precondition(error.localizedDescription.contains("超时")) }
        _ = try await call("save", ["provider":"api","base":"https://example.invalid/v1","model":"other"])
        let shorthand = try await call("save", ["provider":"api","base":"localhost:60018/v1","model":"test"])
        precondition((shorthand["api"] as! [String:Any])["base"] as? String == "http://localhost:60018/v1")
        let fullURL = address + "chat/completions"
        _ = try await call("save", ["provider":"api","base":fullURL,"model":"test"])
        let complete = try await call("chat",apiMessage("full url",fullURL))
        precondition(complete["text"] as? String == "参考 [p.2]")
        let savedAPI = try await absent.handle("ai.config",[:]) as! [String:Any]
        precondition(savedAPI["provider"] as? String == "api")
        let cli = try await call("save",["provider":"codex"])
        precondition((cli["api"] as! [String:Any])["base"] as? String == fullURL)
        await rejected("chat",apiMessage("wrong provider",fullURL),"助手已更改")
        print("PASS: preference precedence, legacy migration, API settings, URL binding, loopback requests, redirect block, limits, errors, timeout and cancellation.")
    }
}
