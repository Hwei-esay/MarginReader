// swiftc -swift-version 5 native/AnnotatedPDF.swift tests/annotated.swift -o /tmp/test-annotated
// /tmp/test-annotated [--keep]   # pass --keep to inspect the temporary PDF in another reader
import AppKit
import PDFKit

@main struct AnnotatedTest {
    static func main() throws {
        let fs = FileManager.default
        let temp = fs.temporaryDirectory.appendingPathComponent("Annotated-\(UUID())")
        try fs.createDirectory(at: temp, withIntermediateDirectories: true)
        defer {
            if CommandLine.arguments.contains("--keep") { print(temp.path) }
            else { try? fs.removeItem(at: temp) }
        }
        let source = temp.appendingPathComponent("source.pdf")
        let crop = CGRect(x: 30, y: 25, width: 240, height: 350)
        var media = CGRect(x: 0, y: 0, width: 320, height: 450)
        let graphics = CGContext(source as CFURL, mediaBox: &media, nil)!
        for _ in 0..<4 {
            graphics.beginPDFPage(nil)
            graphics.textPosition = CGPoint(x: 55, y: 305)
            CTLineDraw(CTLineCreateWithAttributedString(NSAttributedString(string: "Original text",
                attributes: [.font: NSFont.systemFont(ofSize: 12)])), graphics)
            graphics.endPDFPage()
        }
        graphics.closePDF()
        let raw = PDFDocument(url: source)!
        var marks: [[String: Any]] = []
        for i in 0..<4 {
            let page = raw.page(at: i)!
            page.setBounds(crop, for: .cropBox)
            page.rotation = i * 90
            let old = PDFAnnotation(bounds: CGRect(x: 138, y: 188, width: 15, height: 15), forType: .text, withProperties: nil)
            old.contents = "原有批注"
            page.addAnnotation(old)
            let boxes = [[0.1, 0.17, 0.55, 0.04], [0.1, 0.22, 0.35, 0.04]]
            marks.append(["page": i+1, "note": "中文 / multiline\nnote", "rects": boxes, "color": ["yellow","green","blue","pink"][i]])
            marks.append(["page": i+1, "area": true, "note": "区域", "rects": [[0.2, 0.6, 0.3, 0.15]], "color": "blue"])
            for n in 1...2 { marks.append(["page": i+1, "whole": true, "note": "页批注 \(n)", "rects": []]) }
        }
        let original = temp.appendingPathComponent("cropped.pdf")
        precondition(raw.write(to: original))
        let json = try JSONSerialization.data(withJSONObject: marks)
        let fromWeb = try JSONSerialization.jsonObject(with: json) as! [[String: Any]]
        let data = try AnnotatedPDF.data(source: original, marks: fromWeb)
        try data.write(to: temp.appendingPathComponent("annotated.pdf"))
        let saved = PDFDocument(data: data)!
        let unchanged = PDFDocument(url: original)!
        precondition(saved.pageCount == 4)
        for i in 0..<4 {
            let page = saved.page(at: i)!
            precondition(page.rotation == i * 90 && page.bounds(for: .cropBox) == crop)
            precondition(page.string?.contains("Original text") == true)
            let annotations = page.annotations
            precondition(unchanged.page(at: i)!.annotations.count == 1)
            precondition(annotations.contains { $0.contents == "原有批注" })
            let highlight = annotations.first { $0.type == "Highlight" }!
            precondition(highlight.quadrilateralPoints?.count == 8 && highlight.contents?.contains("中文") == true)
            let frame = annotations.first { $0.type == "Square" }!
            precondition(frame.contents == "区域")
            let transform = page.transform(for: .cropBox)
            let size = crop.applying(transform).size
            for (annotation, x, y, width, height) in [(highlight, 0.1, 0.17, 0.55, 0.09), (frame, 0.2, 0.6, 0.3, 0.15)] {
                let r = annotation.bounds.applying(transform)
                precondition(abs(r.minX / size.width - x) < 0.001 && abs(1 - r.maxY / size.height - y) < 0.001)
                precondition(abs(r.width / size.width - width) < 0.001 && abs(r.height / size.height - height) < 0.001)
            }
            let pins = annotations.filter { $0.contents?.hasPrefix("页批注") == true }
            precondition(pins.count == 2 && !pins[0].bounds.intersects(pins[1].bounds))
        }
        let invalid: [[String: Any]] = [["page": 0], ["page": 5], ["page": 2, "rects": [[1.0, 0.1]]]]
        for mark in invalid { precondition((try? AnnotatedPDF.data(source: original, marks: [mark])) == nil) }
        print("OK: selectable text, pre-existing notes, multiline highlight, area, page notes, rotated crop boxes, invalid marks")
    }
}
