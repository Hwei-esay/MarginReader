import AppKit
import CryptoKit
import PDFKit

/// Imports only the original and its thumbnail. The caller owns the library index.
final class PaperImport: Sendable {
    private let root: URL
    private static let limit = 200 * 1024 * 1024

    init(root: URL) { self.root = root }

    func local(_ url: URL) async throws -> [String: Any] {
        guard url.isFileURL else { throw ImportError("请选择本机的 PDF 文件。") }
        let data: Data
        do {
            let info = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
            guard info.isRegularFile == true else { throw ImportError("请选择 PDF 文件，而不是文件夹或链接。") }
            guard (info.fileSize ?? 0) <= Self.limit else { throw ImportError.tooLarge }
            data = try Data(contentsOf: url)
        } catch let error as ImportError { throw error }
        catch { throw ImportError("无法读取「\(url.lastPathComponent)」。请确认文件已下载，并允许访问。") }
        return try store(data, filename: url.lastPathComponent)
    }

    func arxiv(_ input: String) async throws -> [String: Any] {
        let id = try Self.arxivID(input)
        let pdf = try await ArxivDownload.fetch("pdf/" + id, limit: Self.limit, timeout: 90)
        // A metadata outage must not prevent reading a valid downloaded paper.
        let html = try? await ArxivDownload.fetch("abs/" + id, limit: 2 * 1024 * 1024, timeout: 8)
        try Task.checkCancellation()
        let filename = id.replacingOccurrences(of: "/", with: "-") + ".pdf"
        return try store(pdf, filename: filename, id: id, citation: html.map(Self.citation) ?? [:])
    }

    // Only the identifier is ever used to construct a request, never the supplied URL.
    private static let idPattern = #"(?:[0-9]{2}(?:0[1-9]|1[0-2])\.[0-9]{4,5}|[a-z][a-z-]{0,23}(?:\.[a-z]{2})?/[0-9]{2}(?:0[1-9]|1[0-2])[0-9]{3})(?:v[1-9][0-9]*)?"#

    static func arxivID(_ input: String) throws -> String {
        let pattern = #"(?i)^(?:(?:https?://)?(?:(?:www|export)\.)?arxiv\.org/(?:abs|pdf|html)/|arxiv:\s*|(?:https://doi\.org/)?10\.48550/arxiv\.)?("#
            + idPattern + #")(?:\.pdf)?/?(?:[?#].*)?$"#
        guard input.utf8.count <= 2048,
              let id = firstMatch(pattern, in: input.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            throw ImportError("请输入 arXiv 链接或编号，例如 1706.03762。")
        }
        return id.replacingOccurrences(of: #"V(?=[0-9]+$)"#, with: "v", options: .regularExpression)
    }

    /// Only read the Highwire citation tags in arXiv's HTML head. Never render or run it.
    private static func citation(_ data: Data) -> [String: String] {
        let html = String(decoding: data.prefix(512 * 1024), as: UTF8.self)
        let head = String(html[..<(html.range(of: "</head>")?.lowerBound ?? html.endIndex)]) as NSString
        let tags = try! NSRegularExpression(pattern: #"(?i)<meta\s+name="citation_(title|author|date|abstract|doi)"\s+content="([^"]*)""#)
        var values: [String: String] = [:]
        var authors: [String] = []
        for tag in tags.matches(in: head as String, range: NSRange(location: 0, length: head.length)) {
            let key = head.substring(with: tag.range(at: 1)).lowercased()
            let raw = head.substring(with: tag.range(at: 2))
            guard let unescaped = CFXMLCreateStringByUnescapingEntities(nil, raw as CFString, nil) else { continue }
            let value = clean(unescaped as String)
            guard !value.isEmpty else { continue }
            switch key {
            case "author":
                let parts = value.components(separatedBy: ", ")
                authors.append(parts.count == 2 ? "\(parts[1]) \(parts[0])" : value)
            case "date": values["year"] = firstMatch(#"^([0-9]{4})"#, in: value)
            default: values[key] = value
            }
        }
        if !authors.isEmpty { values["authors"] = authors.joined(separator: ", ") }
        return values
    }

    private func store(_ data: Data, filename: String, id: String = "",
                       citation: [String: String] = [:]) throws -> [String: Any] {
        guard data.count <= Self.limit else { throw ImportError.tooLarge }
        guard data.prefix(1024).range(of: Data("%PDF-".utf8)) != nil,
              let doc = PDFDocument(data: data) else {
            throw ImportError(id.isEmpty ? "「\(filename)」不是有效的 PDF。"
                                         : "arXiv 没有返回有效的 PDF。请检查编号，或下载后从本机导入。")
        }
        guard !doc.isLocked else { throw ImportError("「\(filename)」需要密码。请先解锁并另存副本。") }
        guard doc.pageCount > 0, let page = doc.page(at: 0) else { throw ImportError("PDF 缺少可读的页面。") }
        let metadata = Self.localMetadata(doc: doc, page: page, filename: filename, requestedID: id)
        var paper: [String: Any] = metadata.merging(citation) { _, online in online }
        // Content addressing lets a file picked locally and its identical arXiv copy share annotations.
        let key = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        paper["id"] = key
        paper["pages"] = doc.pageCount
        paper["filename"] = filename
        let papers = root.appendingPathComponent("papers", isDirectory: true)
        let thumbs = root.appendingPathComponent("thumbs", isDirectory: true)
        let original = papers.appendingPathComponent(key + ".pdf")
        let cover = thumbs.appendingPathComponent(key + ".jpg")
        let fs = FileManager.default
        do {
            try fs.createDirectory(at: papers, withIntermediateDirectories: true)
            try fs.createDirectory(at: thumbs, withIntermediateDirectories: true)
            if !fs.fileExists(atPath: cover.path), let thumbnail = Self.thumbnail(page) {
                try thumbnail.write(to: cover, options: .atomic)
            }
            if !fs.fileExists(atPath: original.path) {
                try data.write(to: original, options: .atomic)
            }
        } catch {
            throw ImportError("无法写入文献库。请检查磁盘空间和文件夹权限。")
        }
        return paper
    }

    private static func thumbnail(_ page: PDFPage) -> Data? {
        let image = page.thumbnail(of: NSSize(width: 300, height: 416), for: .cropBox)
        guard let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        return NSBitmapImageRep(cgImage: cg).representation(using: .jpeg, properties: [.compressionFactor: 0.85])
    }

    private static func localMetadata(doc: PDFDocument, page: PDFPage, filename: String,
                                      requestedID: String) -> [String: String] {
        let attributes = doc.documentAttributes ?? [:]
        let text = String((page.string ?? "").prefix(32_000))
        let stem = (filename as NSString).deletingPathExtension
        let embedded = (attributes["arXivID"] as? String).flatMap { try? arxivID($0) }
        let stamp = embedded ?? firstMatch(#"(?im)^\s*arxiv:\s*("# + idPattern + #")\b"#, in: text)
        var arxiv = requestedID
        if requestedID.isEmpty { arxiv = stamp ?? (try? arxivID(stem)) ?? "" }
        else if let stamp, stamp.hasPrefix(requestedID + "v") { arxiv = stamp }
        var year = ""
        if !arxiv.isEmpty, let part = arxiv.split(separator: "/").last, let yy = Int(part.prefix(2)) {
            year = String((arxiv.contains("/") && yy >= 91 ? 1900 : 2000) + yy)
        } else if let published = firstMatch(#"(?i)(?:published|copyright|©|出版)[^\n]{0,40}?\b((?:19|20)[0-9]{2})\b"#, in: text) {
            year = published
        } else if let date = attributes[PDFDocumentAttribute.creationDateAttribute.rawValue] as? Date {
            year = String(Calendar(identifier: .gregorian).component(.year, from: date))
        }
        var title = clean(attributes[PDFDocumentAttribute.titleAttribute.rawValue] as? String ?? "")
        var authors = clean(attributes[PDFDocumentAttribute.authorAttribute.rawValue] as? String ?? "")
        if title.count < 3 || title.range(of: #"(?i)^(?:untitled|未命名|Microsoft Word\s*-|.*\.(?:pdf|docx?|tex|dvi)$)"#, options: .regularExpression) != nil {
            title = ""
        }
        if title.isEmpty || authors.isEmpty {
            let guessed = header(page)
            if title.isEmpty { title = guessed.title.isEmpty ? stem : guessed.title }
            if authors.isEmpty { authors = guessed.authors }
        }
        let abstractPattern = #"(?ims)^[ \t]*(?:abstract\b|摘\s*要)\s*[:：.‒–—-]?\s*(.{1,5000}?)(?=\n\s*(?:(?:[0-9]+|I)[.、]?\s+|introduction\b|keywords?\b|index terms\b|doi:|PACS\b|arxiv:|[∗*†‡]|引言|关键词)|\z)"#
        let summary = firstMatch(abstractPattern, in: text) ?? unlabelledAbstract(text)
        let embeddedDOI = attributes["DOI"] as? String ?? ""
        let doi = firstMatch(#"(?i)(?:doi\s*:?\s*|doi\.org/)(10\.[0-9]{4,9}/[-._;()/:a-z0-9]+)"#, in: text)
            ?? firstMatch(#"(?i)^(?:https?://doi\.org/)?(10\.[0-9]{4,9}/\S+)$"#, in: embeddedDOI) ?? ""
        return ["title": String(title.prefix(600)), "authors": String(authors.prefix(12_000)),
                "year": year, "arxiv": arxiv, "abstract": clean(summary),
                "doi": doi.trimmingCharacters(in: CharacterSet(charactersIn: ".;"))]
    }

    /// Many REVTeX papers place an unlabelled abstract between the affiliations and Introduction.
    private static func unlabelledAbstract(_ text: String) -> String {
        guard let introduction = text.range(of: #"(?im)^\s*(?:[I1][. ]\s*)?Introduction\b"#, options: .regularExpression) else { return "" }
        let lines = text[..<introduction.lowerBound].split(whereSeparator: \.isNewline)
        let endOfHeader = #"(?i)\b(university|institute|department|laboratory|dated:|china|USA|germany|japan|UK|france|italy|canada)\b|@"#
        guard let last = lines.lastIndex(where: { $0.range(of: endOfHeader, options: .regularExpression) != nil }) else { return "" }
        let prose = lines.dropFirst(last + 1)
        let paragraph = prose.joined(separator: "\n")
        guard (200...5000).contains(paragraph.count), prose.count > 2,
              paragraph.first?.isUppercase == true, paragraph.hasSuffix(".") else { return "" }
        return paragraph.replacingOccurrences(of: "\n", with: " ")
            .replacingOccurrences(of: #"- (?=[a-z])"#, with: "", options: .regularExpression)
    }

    /// With no embedded metadata, prefer the largest lines above the abstract to headers and stamps.
    private static func header(_ page: PDFPage) -> (title: String, authors: String) {
        guard let attr = page.attributedString else { return ("", "") }
        let text = attr.string as NSString
        var rows: [(text: String, size: CGFloat)] = []
        var offset = 0
        while offset < min(text.length, 4_000), rows.count < 35 {
            let range = text.lineRange(for: NSRange(location: offset, length: 0))
            offset = NSMaxRange(range)
            let line = clean(text.substring(with: range))
            if line.range(of: #"(?i)^(abstract\b|摘\s*要|introduction\b)"#, options: .regularExpression) != nil { break }
            if line.count < 2 || line.range(of: #"(?i)^(arxiv:|https?://|doi:|©|preprint\b|submitted\b)"#, options: .regularExpression) != nil { continue }
            let font = attr.attribute(.font, at: range.location, effectiveRange: nil) as? NSFont
            rows.append((line, font?.pointSize ?? 0))
        }
        guard let first = rows.indices.prefix(12).max(by: { rows[$0].size < rows[$1].size }) else { return ("", "") }
        var end = first + 1
        let size = rows[first].size
        if size > 0, rows.contains(where: { $0.size < size * 0.92 }) {
            while end < min(rows.count, first + 4), abs(rows[end].size - size) < size * 0.06 { end += 1 }
        }
        let title = rows[first..<end].map(\.text).joined(separator: " ")
        let candidates = rows.dropFirst(end).map(\.text)
        let names = candidates.filter { $0.contains("∗") && !$0.contains("@") && $0.count < 100 }
        var authors = names.isEmpty ? candidates.first ?? "" : names.joined(separator: ", ")
        if authors.contains("@") || authors.range(of: #"(?i)\b(university|department|institute|received|published)\b"#, options: .regularExpression) != nil {
            authors = ""
        }
        authors = authors.replacingOccurrences(of: #"[∗*†‡]"#, with: "", options: .regularExpression)
        return (title, clean(authors))
    }

    private static func clean(_ s: String) -> String {
        s.split(whereSeparator: { $0.isWhitespace || $0 == "\0" }).joined(separator: " ")
    }

    private static func firstMatch(_ pattern: String, in text: String) -> String? {
        let re = try! NSRegularExpression(pattern: pattern)
        guard let match = re.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
        return (text as NSString).substring(with: match.range(at: 1))
    }
}

private struct ImportError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
    static let tooLarge = ImportError("单篇 PDF 不能超过 200 MiB。")
}

/// URLSession streams into its temporary file. Stop oversized downloads even without a Content-Length.
private final class ArxivDownload: NSObject, URLSessionDownloadDelegate, Sendable {
    private let limit: Int
    private init(limit: Int) { self.limit = limit }

    static func fetch(_ path: String, limit: Int, timeout: TimeInterval) async throws -> Data {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = min(25, timeout)
        config.timeoutIntervalForResource = timeout
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        guard let url = URL(string: "https://arxiv.org/" + path) else { throw ImportError("无效的 arXiv 编号。") }
        var request = URLRequest(url: url)
        request.setValue("LatticeReader/1.0 (macOS; user-requested import)", forHTTPHeaderField: "User-Agent")
        do {
            let (file, response) = try await session.download(for: request, delegate: ArxivDownload(limit: limit))
            defer { try? FileManager.default.removeItem(at: file) }
            switch (response as? HTTPURLResponse)?.statusCode {
            case 200: break
            case 404: throw ImportError("arXiv 找不到这篇文献。请检查编号和版本。")
            case 429: throw ImportError("arXiv 请求过于频繁。请稍后再试。")
            default: throw ImportError("arXiv 暂时无法提供这篇文献。请稍后再试。")
            }
            guard let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= limit else {
                throw ImportError.tooLarge
            }
            return try Data(contentsOf: file)
        } catch let error as ImportError { throw error }
        catch URLError.cancelled {
            if Task.isCancelled { throw CancellationError() }
            throw ImportError.tooLarge
        } catch URLError.timedOut {
            throw ImportError("连接 arXiv 超时。请重试或下载 PDF 后从本机导入。")
        } catch {
            throw ImportError("无法下载 arXiv 文献。请检查网络，或下载 PDF 后从本机导入。")
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        guard let url = request.url, url.scheme == "https",
              url.host == "arxiv.org" || url.host == "www.arxiv.org",
              url.port == nil || url.port == 443, url.user == nil, url.password == nil else {
            completionHandler(nil)
            return
        }
        completionHandler(request)
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                    didWriteData bytesWritten: Int64, totalBytesWritten: Int64,
                    totalBytesExpectedToWrite: Int64) {
        if max(totalBytesWritten, totalBytesExpectedToWrite) > limit { downloadTask.cancel() }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                    didFinishDownloadingTo location: URL) {
        // The async download(for:delegate:) call takes ownership of the temporary file.
    }
}
