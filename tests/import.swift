// swiftc -swift-version 5 native/PaperImport.swift tests/import.swift -o /tmp/test-import
// /tmp/test-import [--online] [--sample /path/to/1706.03762.pdf]
import AppKit
import PDFKit

@main struct ImportTest {
    static func main() async throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent("Import-\(UUID())", isDirectory: true)
        try fm.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: root) }
        let service = PaperImport(root: root)
        for (input, expected) in [
            ("  arXiv:1706.03762v7  ", "1706.03762v7"),
            ("https://arxiv.org/pdf/1501.00001.pdf#page=2", "1501.00001"),
            ("https://arxiv.org/abs/0706.0001v2?ref=library", "0706.0001v2"),
            ("https://arxiv.org/html/1706.03762v7", "1706.03762v7"),
            ("arxiv.org/pdf/cond-mat/9901234v1.pdf", "cond-mat/9901234v1"),
            ("https://doi.org/10.48550/arXiv.1706.03762", "1706.03762"),
            ("math.GT/0309132", "math.GT/0309132")
        ] {
            let actual = try PaperImport.arxivID(input)
            precondition(actual == expected)
        }
        for invalid in ["https://example.com/pdf/1706.03762", "https://arxiv.org@example.com/pdf/1706.03762",
                        "file:///tmp/paper.pdf", "1700.1234", "1706.03762v0", "1706.03762/../../",
                        "https://arxiv.org/abs/1706.03762/extra", "https://arxiv.org/abs/../1706.03762"] {
            precondition((try? PaperImport.arxivID(invalid)) == nil)
        }
        let original = root.appendingPathComponent("自制 文献.pdf")
        let attributes: [String: Any] = [kCGPDFContextTitle as String: "Layered solids",
                                         kCGPDFContextAuthor as String: "Ada Lee"]
        var bounds = CGRect(x: 0, y: 0, width: 612, height: 792)
        let pdf = CGContext(original as CFURL, mediaBox: &bounds, attributes as CFDictionary)!
        pdf.beginPDFPage(nil)
        pdf.fill(CGRect(x: 32, y: 610, width: 200, height: 16))
        pdf.endPDFPage()
        pdf.closePDF()
        let first = try await service.local(original)
        let id = first["id"] as! String
        precondition(id.utf8.count == 64)
        precondition(first["title"] as? String == "Layered solids")
        precondition(first["authors"] as? String == "Ada Lee")
        precondition(first["pages"] as? Int == 1)
        precondition(first["filename"] as? String == original.lastPathComponent)
        precondition(JSONSerialization.isValidJSONObject(first))
        let copy = root.appendingPathComponent("papers/\(id).pdf")
        let thumb = root.appendingPathComponent("thumbs/\(id).jpg")
        precondition(fm.contentsEqual(atPath: copy.path, andPath: original.path))
        precondition(NSImage(contentsOf: thumb) != nil)
        let alias = root.appendingPathComponent("renamed.pdf")
        try fm.moveItem(at: original, to: alias)
        let second = try await service.local(alias)
        precondition(second["id"] as? String == id)
        let count = try fm.contentsOfDirectory(atPath: copy.deletingLastPathComponent().path).count
        precondition(count == 1)
        try Data("<html>Not PDF</html>".utf8).write(to: original)
        let invalid = try? await service.local(original)
        precondition(invalid == nil)
        let locked = root.appendingPathComponent("locked.pdf")
        let document = PDFDocument(url: copy)!
        precondition(document.write(to: locked, withOptions: [.userPasswordOption: "test-input", .ownerPasswordOption: "test-owner"]))
        let encrypted = try? await service.local(locked)
        precondition(encrypted == nil)
        let large = try FileHandle(forWritingTo: original)
        try large.truncate(atOffset: 200 * 1024 * 1024 + 1)
        try large.close()
        do {
            _ = try await service.local(original)
            preconditionFailure("Oversized file accepted")
        } catch { precondition(error.localizedDescription.contains("200")) }
        print("OK: identifier parsing, title/author, original, thumbnail, deduplication, invalid/locked/oversized files")

        if let position = CommandLine.arguments.firstIndex(of: "--sample") {
            let url = URL(fileURLWithPath: CommandLine.arguments[position + 1])
            let local = try await service.local(url)
            try checkAttention(local, online: false)
        }
        if CommandLine.arguments.contains("--online") {
            do {
                let online = try await service.arxiv("https://arxiv.org/abs/1706.03762")
                try checkAttention(online, online: true)
            } catch {
                print("arXiv: \(error.localizedDescription)")
                exit(1)
            }
        }
    }

    private static func checkAttention(_ paper: [String: Any], online: Bool) throws {
        print(paper["title"]!, paper["authors"]!, paper["arxiv"]!, paper["year"]!, paper["pages"]!)
        precondition(paper["title"] as? String == "Attention Is All You Need")
        precondition(paper["year"] as? String == "2017")
        precondition(paper["pages"] as? Int == 15)
        precondition((paper["authors"] as! String).contains("Ashish Vaswani"))
        precondition((paper["abstract"] as! String).contains("Transformer"))
        if online { precondition((paper["authors"] as! String).contains("Lukasz Kaiser")) }
        print("OK: \(online ? "arXiv download + online metadata" : "first-page extraction from local PDF")")
    }
}
