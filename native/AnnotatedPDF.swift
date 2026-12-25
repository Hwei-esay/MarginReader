import AppKit
import PDFKit

/// Build a separate, searchable PDF. Existing annotations stay on the original page objects.
enum AnnotatedPDF {
    private struct Failure: LocalizedError {
        let errorDescription: String?
        init(_ reason: String) { errorDescription = reason }
    }

    static func data(source: URL, marks: [[String: Any]]) throws -> Data {
        guard source.isFileURL, let doc = PDFDocument(url: source), !doc.isLocked, doc.pageCount > 0 else {
            throw Failure("无法打开原始 PDF。请检查文件是否完整、是否已解锁。")
        }
        guard doc.allowsCommenting else { throw Failure("原始 PDF 不允许添加批注。") }
        var pageNotes: [Int: Int] = [:]
        for mark in marks {
            guard let n = mark["page"] as? Int, (1...doc.pageCount).contains(n),
                  let page = doc.page(at: n - 1) else { throw Failure("批注页码超出了原始 PDF 的范围。") }
            let transform = page.transform(for: .cropBox)
            let display = page.bounds(for: .cropBox).applying(transform)
            guard !display.isEmpty else { throw Failure("第 \(n) 页没有可用的显示区域。") }
            let inverse = transform.inverted()
            let note = mark["note"] as? String ?? ""
            let ink = color(mark["color"] as? String)
            func add(_ annotation: PDFAnnotation) {
                annotation.shouldDisplay = true
                annotation.shouldPrint = true
                // PDFKit otherwise inserts the user’s macOS account name into shared PDFs.
                annotation.userName = "Margin"
                if !note.isEmpty { annotation.contents = note }
                page.addAnnotation(annotation)
            }

            if mark["whole"] as? Bool == true {
                let index = pageNotes[n, default: 0]
                pageNotes[n] = index + 1
                // PDFKit normalizes /Text icons to 24 pt. Some other viewers always anchor
                // the upright icon at the page-space top left, even on a rotated page.
                let step = min(28, display.width, display.height)
                let inset = (page.rotation == 90 || page.rotation == 180) ? min(step, display.width - step) : 0
                let rows = max(1, Int(min(CGFloat(index + 1), display.height / step)))
                let box = CGRect(x: display.maxX - inset - CGFloat(1 + index / rows) * step,
                                 y: display.maxY - CGFloat(1 + index % rows) * step,
                                 width: min(24, step), height: min(24, step))
                guard display.contains(box) else { throw Failure("第 \(n) 页的页批注过多，无法排放。") }
                let pin = PDFAnnotation(bounds: box.applying(inverse), forType: .text, withProperties: nil)
                pin.iconType = .note
                pin.color = ink
                add(pin)
                continue
            }

            let positionError = Failure("第 \(n) 页的批注位置无效，请检查后重试。")
            guard let rects = mark["rects"] as? [[Double]], !rects.isEmpty else { throw positionError }
            // PDF.js uses the rotated crop box with a top-left origin. PDFKit expects unrotated page space.
            let boxes: [CGRect] = try rects.map { r in
                guard r.count == 4, r.allSatisfy(\.isFinite), r[2] > 0, r[3] > 0 else { throw positionError }
                let rect = CGRect(x: display.minX + r[0] * display.width, y: display.maxY - (r[1] + r[3]) * display.height,
                                  width: r[2] * display.width, height: r[3] * display.height).intersection(display)
                guard !rect.isEmpty else { throw positionError }
                return rect
            }
            if mark["area"] as? Bool == true {
                for box in boxes {
                    let frame = PDFAnnotation(bounds: box.applying(inverse), forType: .square, withProperties: nil)
                    frame.color = ink.blended(withFraction: 0.23, of: .black) ?? ink
                    let border = PDFBorder()
                    border.lineWidth = 1.5
                    frame.border = border
                    add(frame)
                }
            } else {
                // One multi-line highlight and one comment, not a separate note for each line.
                let bounds = boxes.reduce(CGRect.null) { $0.union($1) }.applying(inverse)
                let highlight = PDFAnnotation(bounds: bounds, forType: .highlight, withProperties: nil)
                highlight.color = ink.blended(withFraction: 0.36, of: .white) ?? ink
                highlight.quadrilateralPoints = boxes.flatMap { box -> [NSValue] in
                    // PDFKit's Z-order points are relative to the lower-left corner of the annotation.
                    [CGPoint(x: box.minX, y: box.maxY), CGPoint(x: box.maxX, y: box.maxY),
                     CGPoint(x: box.minX, y: box.minY), CGPoint(x: box.maxX, y: box.minY)].map {
                        let point = $0.applying(inverse)
                        return NSValue(point: CGPoint(x: point.x - bounds.minX, y: point.y - bounds.minY))
                    }
                }
                add(highlight)
            }
        }
        guard let result = doc.dataRepresentation(), !result.isEmpty else {
            throw Failure("无法生成带批注的 PDF 副本。")
        }
        return result
    }

    private static func color(_ key: String?) -> NSColor {
        let rgb: Int
        switch key {
        case "green": rgb = 0x70d991
        case "blue":  rgb = 0x71baff
        case "pink":  rgb = 0xff93b7
        default:      rgb = 0xffdc4a
        }
        return NSColor(srgbRed: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                       blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }
}
