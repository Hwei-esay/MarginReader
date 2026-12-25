import AppKit
import WebKit
import UniformTypeIdentifiers

private struct Failure: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}
private let start = URL(string:"atlas://app/index.html")!
private func validID(_ id:String) -> Bool {
    id.range(of: #"^[a-f0-9]{64}$"#,options:.regularExpression) != nil
}

/// No local server, file:// permission or unrestricted file-reading API.
private final class Assets: NSObject, WKURLSchemeHandler {
    let library: URL
    let assets = Bundle.main.resourceURL!.appendingPathComponent("web")
    init(library: URL) { self.library = library }
    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        do {
            guard let url=task.request.url, url.host=="app", url.scheme=="atlas",
                  !url.pathComponents.contains("..") else {throw Failure("无法读取资源")}
            let source: URL
            if ["papers","thumbs"].contains(url.deletingLastPathComponent().lastPathComponent) {
                let ext = url.pathExtension
                guard validID(url.deletingPathExtension().lastPathComponent),
                      url.pathComponents.count==3,
                      (url.pathComponents[1]=="papers" && ext=="pdf") ||
                      (url.pathComponents[1]=="thumbs" && ext=="jpg") else {throw Failure("无效文献")}
                source = library.appendingPathComponent(url.path)
            } else { source = assets.appendingPathComponent(url.path) }
            let data = try Data(contentsOf:source, options:.mappedIfSafe)
            let mime = ["js":"text/javascript","mjs":"text/javascript","html":"text/html",
                        "css":"text/css","jpg":"image/jpeg","pdf":"application/pdf",
                        "wasm":"application/wasm","svg":"image/svg+xml","woff2":"font/woff2"][source.pathExtension] ?? "application/octet-stream"
            task.didReceive(HTTPURLResponse(url:url,statusCode:200,httpVersion:"HTTP/1.1",
                headerFields:["Content-Type":mime,"Content-Length":String(data.count),
                    "Access-Control-Allow-Origin":"*","Cache-Control":"no-store"])!)
            task.didReceive(data)
            task.didFinish()
        } catch { task.didFailWithError(error) }
    }
}

private final class ReadingView: WKWebView {
    var receive: (([URL])->Void)?
    private func papers(_ info:NSDraggingInfo) -> [URL] {
        let urls = info.draggingPasteboard.readObjects(forClasses:[NSURL.self],options:
            [.urlReadingFileURLsOnly:true]) as? [URL] ?? []
        return urls.filter { $0.pathExtension.lowercased()=="pdf" }
    }
    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        papers(sender).isEmpty ? super.draggingEntered(sender) : .copy
    }
    override func draggingUpdated(_ sender:NSDraggingInfo) -> NSDragOperation {
        papers(sender).isEmpty ? super.draggingUpdated(sender) : .copy
    }
    override func prepareForDragOperation(_ sender:NSDraggingInfo) -> Bool {
        !papers(sender).isEmpty || super.prepareForDragOperation(sender)
    }
    override func performDragOperation(_ sender:NSDraggingInfo) -> Bool {
        let urls = papers(sender)
        if urls.isEmpty { return super.performDragOperation(sender) }
        receive?(urls)
        return true
    }
}

@MainActor private final class Bridge: NSObject, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    let library: LibraryStore
    let importer: PaperImport
    #if SELF_TEST
    // No real model calls in scripted WK tests. Only the fixture's bin directory is visible.
    let assistant: AssistantService
    #else
    let assistant = AssistantService()
    #endif
    let web: ReadingView
    var queue: [URL] = []
    var ready = false
    var working = false
    init(view:NSView) throws {
        #if SELF_TEST
        let root = try testDirectory()
        assistant = AssistantService(defaults: TestPreferences(), directories: [root.appendingPathComponent("bin").path])
        #else
        let root = try FileManager.default.url(for:.applicationSupportDirectory,in:.userDomainMask,
                appropriateFor:nil,create:true).appendingPathComponent("MarginReader")
        #endif
        library = try LibraryStore(at:root)
        importer = PaperImport(root:root)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.setURLSchemeHandler(Assets(library:root),forURLScheme:"atlas")
        let host = view.superview!
        let frame = NSRect(x:0,y:host.isFlipped ? 41:0,width:host.bounds.width,
                           height:max(100,host.bounds.height-41))
        web = ReadingView(frame:frame,configuration:config)
        super.init()
        web.navigationDelegate = self
        web.configuration.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"local")
        web.receive = { [weak self] urls in self?.receive(urls) }
        web.registerForDraggedTypes([.fileURL])
        web.autoresizingMask = [.width,.height]
        web.allowsBackForwardNavigationGestures = false
        host.addSubview(web,positioned:.above,relativeTo:view)
        view.window?.makeFirstResponder(web)
        view.window?.appearance = NSAppearance(named:.aqua)
        view.window?.isRestorable=false
        NotificationCenter.default.addObserver(self, selector: #selector(stopAssistant),
            name: NSApplication.willTerminateNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(stopAssistant),
            name: NSWindow.willCloseNotification, object: view.window)
        #if SELF_TEST
        view.window?.makeKeyAndOrderFront(nil)
        #else
        view.window?.setFrameAutosaveName("MarginReader.Main")
        #endif
        menus()
        web.load(URLRequest(url:start))
    }

    func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,
                 decisionHandler:@escaping (WKNavigationActionPolicy)->Void) {
        // Never navigate the privileged reading view to model-provided content.
        if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
           action.sourceFrame.request.url == start, let url = action.request.url,
           url.scheme == "https", url.host != nil, url.user == nil, url.password == nil {
            decisionHandler(.cancel)
            NSWorkspace.shared.open(url)
            return
        }
        decisionHandler(action.request.url==start && action.targetFrame?.isMainFrame==true &&
                        action.navigationType == .other ? .allow:.cancel)
    }
    @objc private func stopAssistant() { assistant.cancelAll() }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView) {
        stopAssistant()
        ready=false
        web.load(URLRequest(url:start))
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) {
        #if SELF_TEST
        runTest(web,in:library.folder)
        #endif
    }
    func receive(_ urls:[URL]) {
        queue += urls.filter { $0.isFileURL && ["","localhost"].contains($0.host ?? "") &&
                               $0.pathExtension.lowercased()=="pdf" }
        if ready { nextFile() }
    }
    func nextFile() {
        guard !working,!queue.isEmpty else {return}
        working=true
        let url=queue.removeFirst()
        Task {
            let data:[String:Any]
            do { data = try await importer.local(url) }
            catch { data=["error":error.localizedDescription] }
            web.callAsyncJavaScript("await window.receivePaper(data);return true",
                      arguments:["data":data], in:nil,in:.page) { result in
                if case .failure(let error)=result {NSAlert(error:error).runModal()}
                self.working=false
                self.nextFile()
            }
        }
    }
    func send(_ key:String) {
        if key=="choose" { choose();return }
        web.window?.makeFirstResponder(web)
        web.callAsyncJavaScript("window.command(key)",arguments:["key":key],in:nil,in:.page,
                                 completionHandler:nil)
    }
    func choose() {
        guard let parent=web.window else{return}
        let panel=NSOpenPanel()
        panel.allowedContentTypes=[.pdf]
        panel.allowsMultipleSelection=true
        panel.prompt="导入"
        panel.beginSheetModal(for:parent) { [weak self] result in
            if result == .OK {self?.receive(panel.urls)}
        }
    }

    func userContentController(_ userContentController:WKUserContentController,
            didReceive message:WKScriptMessage,replyHandler reply:@escaping(Any?,String?)->Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url==start,
              let body=message.body as? [String:Any], let action=body["action"] as? String
        else {reply(nil,"未知消息来源");return}
        let payload=body["payload"] as? [String:Any] ?? [:]
        let value=payload["value"] as? String ?? ""
        do {
            switch action {
            case "load":reply(try library.load(),nil)
            case "ready":ready=true;reply(true,nil);nextFile()
            case "save":try library.save(value);reply(true,nil)
            case "choose":choose();reply(true,nil)
            case "arxiv":
                Task {do {reply(try await importer.arxiv(value),nil)}
                      catch {reply(nil,error.localizedDescription)}}
            case "reveal":
                guard validID(value) else { throw Failure("无效文献编号") }
                NSWorkspace.shared.activateFileViewerSelecting([library.folder.appendingPathComponent("papers/\(value).pdf")])
                reply(true,nil)
            case "folder":NSWorkspace.shared.open(library.folder);reply(true,nil)
            case "source":
                let id=try PaperImport.arxivID(value)
                NSWorkspace.shared.open(URL(string:"https://arxiv.org/abs/"+id)!)
                reply(true,nil)
            case "export":
                guard let parent=web.window else {throw Failure("找不到窗口")}
                let panel=NSSavePanel()
                let ext=payload["format"] as? String ?? "md"
                guard ["bib","md","pdf"].contains(ext) else {throw Failure("不支持的导出格式")}
                let marks=payload["marks"] as? [[String:Any]] ?? []
                if ext=="pdf" {
                    guard validID(value), !marks.isEmpty else {throw Failure("没有可导出的标记")}
                    panel.allowedContentTypes=[.pdf]
                }
                let name=String((payload["title"] as? String ?? "文献").prefix(90))
                    .replacingOccurrences(of:"/",with:"-").replacingOccurrences(of:":",with:"-")
                panel.nameFieldStringValue=name+(ext=="pdf" ? " - 批注":"")+"."+ext
                let root=library.folder.resolvingSymlinksInPath()
                let write: (URL) throws -> Void = { dest in
                    if dest.resolvingSymlinksInPath().path.hasPrefix(root.path+"/") {
                        throw Failure("请选择文库文件夹以外的位置，以免覆盖文库原件。")
                    }
                    let data:Data
                    if ext=="pdf" {
                        let source=root.appendingPathComponent("papers/\(value).pdf")
                        data=try AnnotatedPDF.data(source:source,marks:marks)
                    } else { data=Data(value.utf8) }
                    try data.write(to:dest,options:.atomic)
                }
                #if SELF_TEST
                if payload["test"] as? Bool == true {
                    let dest=root.deletingLastPathComponent().appendingPathComponent("Margin-\(UUID().uuidString)."+ext)
                    try write(dest);reply(dest.path,nil);return
                }
                #endif
                panel.beginSheetModal(for:parent) { result in
                    guard result == .OK,let dest=panel.url else {reply(false,nil);return}
                    Task {
                        do {
                            try await Task.detached(priority:.userInitiated) { try write(dest) }.value
                            reply(true,nil)
                        } catch {reply(nil,error.localizedDescription)}
                    }
                }
            #if SELF_TEST
            case "snapshot":takeSnapshot(web,in:library.folder,name:payload["name"] as? String,reply:reply)
            case "testImport":
                Task {do {reply(try await importer.local(URL(fileURLWithPath:value)),nil)}
                      catch {reply(nil,error.localizedDescription)}}
            #endif
            case _ where action.hasPrefix("ai."):
                Task {do {reply(try await assistant.handle(action,payload),nil)}
                      catch {reply(nil,error.localizedDescription)}}
            default:throw Failure("未知操作")
            }
        } catch {reply(nil,error.localizedDescription)}
    }
    @objc func command(_ item:NSMenuItem) {
        if let key=item.representedObject as? String {send(key)}
    }

    // A nil target can fall through to GPUI's application delegate. It expects
    // indices into GPUI menus, which are not used by these AppKit menu items.
    @objc func editText(_ item:NSMenuItem) {
        guard let key=item.representedObject as? String,
              let responder=NSApp.keyWindow?.firstResponder else {return}
        if key=="undo:" { responder.undoManager?.undo();return }
        if key=="redo:" { responder.undoManager?.redo();return }
        let selector=NSSelectorFromString(key)
        var node:NSResponder?=responder
        while let target=node, !(target is NSWindow), !(target is NSApplication) {
            if target.responds(to:selector) {
                target.perform(selector,with:item)
                return
            }
            node=target.nextResponder
        }
    }
    private func menus() {
        let bar=NSMenu()
        func menu(_ name:String)->NSMenu {
            let m=NSMenu(title:name)
            bar.addItem(withTitle:name,action:nil,keyEquivalent:"").submenu=m
            return m
        }
        func action(_ menu:NSMenu,_ name:String,_ key:String,_ value:String) {
            let item=menu.addItem(withTitle:name,action:#selector(command(_:)),keyEquivalent:key)
            item.target=self;item.representedObject=value
        }
        let app=menu("页边")
        app.addItem(withTitle:"关于页边",action:#selector(NSApplication.orderFrontStandardAboutPanel(_:)),keyEquivalent:"")
        action(app,"助手设置…",",","settings")
        app.addItem(.separator())
        app.addItem(withTitle:"隐藏页边",action:#selector(NSApplication.hide(_:)),keyEquivalent:"h")
        app.addItem(withTitle:"退出页边",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let file=menu("文件")
        action(file,"导入本地 PDF…","o","choose")
        action(file,"从 arXiv 导入…","i","add")
        action(file,"新建文库…","n","new")
        file.addItem(.separator())
        action(file,"导出带批注的 PDF…","","annotated")
        action(file,"导出 Markdown 批注…","","export")
        action(file,"导出 BibTeX…","","bib")
        action(file,"在 Finder 显示文库","","folder")
        file.addItem(withTitle:"关闭窗口",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        let edit=menu("编辑")
        for (name,key,sel) in [("撤销","z","undo:"),("重做","Z","redo:"),("剪切","x","cut:"),
                      ("复制","c","copy:"),("粘贴","v","paste:"),("全选","a","selectAll:")] {
            let item=edit.addItem(withTitle:name,action:#selector(editText(_:)),keyEquivalent:key)
            item.representedObject=sel
            item.target=self
        }
        edit.addItem(.separator())
        action(edit,"搜索论文","k","search")
        action(edit,"文内查找","f","find")
        let view=menu("显示")
        action(view,"论文库","1","left")
        action(view,"侧栏","2","right")
        action(view,"专注阅读","3","focus")
        view.addItem(withTitle:"最小化",action:#selector(NSWindow.performMiniaturize(_:)),keyEquivalent:"m")
        NSApp.mainMenu=bar
    }
}

@MainActor private var bridge: Bridge?
@MainActor private var waiting:[URL]=[]
@MainActor @_cdecl("margin_mount") public func mount(_ pointer:UnsafeMutableRawPointer) {
    let view=Unmanaged<NSView>.fromOpaque(pointer).takeUnretainedValue()
    do {
        bridge=try Bridge(view:view)
        bridge?.receive(waiting)
        waiting=[]
    } catch {
        #if SELF_TEST
        finishTest(.failure(error))
        #else
        DispatchQueue.main.async { NSAlert(error:error).runModal();NSApp.terminate(nil) }
        #endif
    }
}
@MainActor @_cdecl("margin_action") public func command(_ ptr:UnsafePointer<CChar>) {
    let key=String(cString:ptr)
    DispatchQueue.main.async { bridge?.send(key) }
}
@MainActor @_cdecl("margin_receive") public func receive(_ ptr:UnsafePointer<CChar>) {
    guard let url=URL(string:String(cString:ptr)) else{return}
    if let bridge {bridge.receive([url])} else {waiting.append(url)}
}
