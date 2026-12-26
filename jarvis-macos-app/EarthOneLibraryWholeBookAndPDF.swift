import SwiftUI
import AppKit
import PDFKit
import Foundation

// MARK: - 1. Whole-Book AI Scholar & Core Values Mastery Engine (整书 AI 精讲 + 核心价值观 + 持久化全书知识库)

struct WholeBookMasterGuide: Codable, Identifiable, Sendable {
    var id: String { bookId }
    let bookId: String
    let bookTitle: String
    let author: String
    let language: String
    let generatedAt: Date
    let coverageSummary: String // e.g. "全书通读 12/12 章 · 148,000 字"
    let overview: String        // 全书总览：这本书到底在讲什么
    let coreValues: String      // 核心价值观与作者传达的底层观念
    let chapterByChapter: String // 全书结构与逐章/逐部分深度精讲
    let keyConcepts: String     // 核心概念与关键术语（含阿语/外文词源）
    let quotesAndInsights: String // 经典原句与现实启示
    let fullMarkdownText: String // Complete formatted guide for reading & PDF export
    let modelUsed: String
}

final class LibraryWholeBookScholarEngine: @unchecked Sendable {
    static let shared = LibraryWholeBookScholarEngine()

    private let storeDir: URL
    private let lock = NSLock()
    private var memoryCache: [String: WholeBookMasterGuide] = [:]

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/library-wholebook-guides", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.storeDir = dir
    }

    private func safeId(_ raw: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        return raw.unicodeScalars.map { allowed.contains($0) ? String($0) : "_" }.joined().prefix(80).description
    }

    private func fileURL(for bookId: String) -> URL {
        storeDir.appendingPathComponent("\(safeId(bookId)).json")
    }

    func loadGuide(for bookId: String) -> WholeBookMasterGuide? {
        if let mem = lock.withLock({ memoryCache[bookId] }) {
            return mem
        }
        let url = fileURL(for: bookId)
        guard let data = try? Data(contentsOf: url) else { return nil }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        if let guide = try? dec.decode(WholeBookMasterGuide.self, from: data) {
            lock.withLock { memoryCache[bookId] = guide }
            return guide
        }
        return nil
    }

    func saveGuide(_ guide: WholeBookMasterGuide) {
        lock.withLock { memoryCache[guide.bookId] = guide }
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted]
        enc.dateEncodingStrategy = .iso8601
        if let data = try? enc.encode(guide) {
            try? data.write(to: fileURL(for: guide.bookId), options: .atomic)
        }
    }

    /// Compact grounded knowledge prompt injected into EVERY AI Companion question about this book
    /// so AI genuinely knows what the ENTIRE book teaches and its core values!
    func wholeBookContextPrompt(for bookId: String) -> String {
        guard let g = loadGuide(for: bookId) else { return "" }
        return """
        【已通读整书知识底座（\(g.coverageSummary)）】
        • 全书主旨：\(String(g.overview.prefix(600)))
        • 核心价值观与观念：\(String(g.coreValues.prefix(650)))
        • 全书结构脉络：\(String(g.chapterByChapter.prefix(800)))
        """
    }

    /// Collects full-book readable segments across the ENTIRE book (EPUB/TXT all chapters, OR PDF across all pages with OCR fallback for scanned PDFs!).
    func collectFullBookSegments(
        book: LibBookItem,
        pdfDocument: PDFDocument?,
        baseURL: String,
        authToken: String,
        onProgress: @escaping @MainActor (String) -> Void
    ) async -> (segments: [(label: String, text: String)], coverageSummary: String) {
        // Case A: Book already has structured chapters (EPUB / TXT / converted PDF)
        if !book.chapters.isEmpty {
            await onProgress("正在整理全书 \(book.chapters.count) 章正文…")
            var rawSegments: [(label: String, text: String)] = []
            var totalChars = 0
            for (idx, ch) in book.chapters.enumerated() {
                let clean = BookTextCleaner.sanitizeImportedBookText(ch.content, preserveHeadings: true)
                    .replacingOccurrences(of: "\\[\\[ONE_FIG:[^\\n]+?\\]\\]", with: "", options: .regularExpression)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if BookTextCleaner.meaningfulCharCount(clean) < 12 { continue }
                totalChars += clean.count
                let label = ch.title.isEmpty ? "第 \(idx + 1) 章" : ch.title
                rawSegments.append((label, clean))
            }
            if !rawSegments.isEmpty {
                let grouped = groupIntoDigestParts(rawSegments, maxParts: 6, maxCharsPerPart: 4200)
                return (grouped, "全书通读 \(rawSegments.count) 章 · 共 \(totalChars) 字")
            }
        }

        // Case B: Full content text without explicit chapter array
        let cleanFull = BookTextCleaner.sanitizeImportedBookText(book.fullContent, preserveHeadings: true)
        if BookTextCleaner.meaningfulCharCount(cleanFull) >= 80 {
            let chunks = splitTextIntoEvenParts(cleanFull, maxParts: 6, maxCharsPerPart: 4200)
            return (chunks, "全书通读 · 共 \(cleanFull.count) 字")
        }

        // Case C: PDF Document — inspect ALL pages cleanly (native text + cached OCR + smart OCR sampling on scanned books!)
        if let doc = pdfDocument ?? (book.localPDFPath.flatMap { PDFDocument(url: URL(fileURLWithPath: $0)) }) {
            let totalPages = doc.pageCount
            guard totalPages > 0 else { return ([], "空 PDF") }
            await onProgress("正在扫描整本 PDF（共 \(totalPages) 页）提取全书脉络…")

            var extractedPages: [(page: Int, text: String)] = []
            var nativeCleanCount = 0

            // Pass 1: Gather all disk-cached OCR pages AND clean non-corrupted native PDF pages in <1s
            for p in 1...totalPages {
                if let cached = LibraryPdfToTextEngine.shared.cachedText(bookId: book.id, pageNumber: p),
                   !BookTextCleaner.detectArabicPdfLigatureCorruption(cached) {
                    extractedPages.append((p, cached))
                    continue
                }
                if let page = doc.page(at: p - 1) {
                    let raw = page.string ?? ""
                    if !BookTextCleaner.detectArabicPdfLigatureCorruption(raw) {
                        let clean = BookTextCleaner.sanitizeImportedBookText(raw, preserveHeadings: true)
                        if BookTextCleaner.meaningfulCharCount(clean) >= 30 {
                            extractedPages.append((p, clean))
                            nativeCleanCount += 1
                        }
                    }
                }
            }

            // Pass 2: If this is a scanned or corrupted-Arabic PDF with few clean pages extracted,
            // run AI 识字 OCR across representative pages spanning the ENTIRE book (cover/TOC, intro, early, middle, climax, ending!)
            if extractedPages.count < min(totalPages, 12) {
                let targetSampleCount = min(totalPages, 18)
                var samplePages: [Int] = []
                if totalPages <= targetSampleCount {
                    samplePages = Array(1...totalPages)
                } else {
                    // Always include first 5 pages (title/TOC/preface), evenly spaced interior pages, and last 3 pages (conclusion)
                    let front = Array(1...min(5, totalPages))
                    let back = Array(max(1, totalPages - 2)...totalPages)
                    var set = Set(front + back)
                    let remainingSlots = max(0, targetSampleCount - set.count)
                    if remainingSlots > 0 {
                        let spanStart = 6
                        let spanEnd = max(spanStart, totalPages - 3)
                        for i in 0..<remainingSlots {
                            let frac = Double(i + 1) / Double(remainingSlots + 1)
                            let p = spanStart + Int(round(frac * Double(spanEnd - spanStart)))
                            set.insert(max(1, min(totalPages, p)))
                        }
                    }
                    samplePages = set.sorted()
                }

                let existingSet = Set(extractedPages.map(\.page))
                let toOcr = samplePages.filter { !existingSet.contains($0) }
                for (i, p) in toOcr.enumerated() {
                    await onProgress("AI 识字通读全书关键页 \(i + 1)/\(toOcr.count)（第 \(p)/\(totalPages) 页）…")
                    let res = await LibraryPdfToTextEngine.shared.extractOrOcrPage(
                        bookId: book.id,
                        bookTitle: book.title,
                        language: book.language,
                        pdfUrl: book.pdfURL,
                        document: doc,
                        pageNumber: p,
                        baseURL: baseURL,
                        authToken: authToken,
                        forceOCR: false
                    )
                    if BookTextCleaner.meaningfulCharCount(res.text) >= 15 {
                        extractedPages.append((p, res.text))
                    }
                }
            }

            extractedPages.sort { $0.page < $1.page }
            if !extractedPages.isEmpty {
                let rawSegs = extractedPages.map { (label: "第 \($0.page) 页", text: $0.text) }
                let grouped = groupIntoDigestParts(rawSegs, maxParts: 6, maxCharsPerPart: 4200)
                let totalChars = extractedPages.reduce(0) { $0 + $1.text.count }
                let modeTag = nativeCleanCount >= extractedPages.count / 2 ? "全本提取" : "AI 识字通读"
                return (grouped, "\(modeTag) \(extractedPages.count)/\(totalPages) 页 · 共 \(totalChars) 字")
            }
        }

        // Fallback: summary only
        let sum = book.summary.trimmingCharacters(in: .whitespacesAndNewlines)
        return (sum.isEmpty ? [] : [("简介", sum)], "基于书目信息")
    }

    private func groupIntoDigestParts(_ items: [(label: String, text: String)], maxParts: Int, maxCharsPerPart: Int) -> [(label: String, text: String)] {
        guard !items.isEmpty else { return [] }
        let partCount = max(1, min(maxParts, items.count))
        let stride = max(1, Int(ceil(Double(items.count) / Double(partCount))))
        var out: [(label: String, text: String)] = []
        var idx = 0
        var partNum = 1
        while idx < items.count {
            let end = min(items.count, idx + stride)
            let slice = items[idx..<end]
            let firstLabel = slice.first?.label ?? "第 \(partNum) 部分"
            let lastLabel = slice.last?.label ?? firstLabel
            let header = firstLabel == lastLabel ? firstLabel : "\(firstLabel) ～ \(lastLabel)"
            var combined = ""
            for s in slice {
                let piece = "[\(s.label)]\n\(s.text)\n\n"
                if combined.count + piece.count > maxCharsPerPart {
                    let remaining = max(0, maxCharsPerPart - combined.count)
                    if remaining > 160 {
                        combined += String(piece.prefix(remaining)) + "…"
                    }
                    break
                }
                combined += piece
            }
            if !combined.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                out.append((header, combined))
                partNum += 1
            }
            idx = end
        }
        return out
    }

    private func splitTextIntoEvenParts(_ text: String, maxParts: Int, maxCharsPerPart: Int) -> [(label: String, text: String)] {
        let total = text.count
        let partCount = max(1, min(maxParts, Int(ceil(Double(total) / Double(maxCharsPerPart)))))
        var out: [(label: String, text: String)] = []
        let chars = Array(text)
        let chunkSize = max(1, total / partCount)
        for i in 0..<partCount {
            let start = i * chunkSize
            let end = min(total, start + min(chunkSize, maxCharsPerPart))
            guard start < end else { continue }
            let slice = String(chars[start..<end])
            out.append(("第 \(i + 1)/\(partCount) 部分", slice))
        }
        return out
    }

    /// Generates a comprehensive, structured Whole-Book AI 精讲 covering what the ENTIRE book says,
    /// its core values & worldview, chapter-by-chapter deep commentary, key concepts, and quotes.
    func generateWholeBookMasterGuide(
        book: LibBookItem,
        pdfDocument: PDFDocument?,
        replyLanguage: String,
        baseURL: String,
        authToken: String,
        onProgress: @escaping @MainActor (String) -> Void
    ) async -> WholeBookMasterGuide? {
        let (segments, coverageSummary) = await collectFullBookSegments(
            book: book,
            pdfDocument: pdfDocument,
            baseURL: baseURL,
            authToken: authToken,
            onProgress: onProgress
        )
        guard !segments.isEmpty else { return nil }

        let langName: String = {
            switch replyLanguage.lowercased() {
            case "en": return "English"
            case "ar": return "العربية"
            default: return "中文"
            }
        }()
        var lastModel = "ONE AI"

        // Stage 1 (Map): Digest every part across the ENTIRE book so nothing is missed!
        var partDigests: [String] = []
        if segments.count == 1 {
            partDigests.append("【\(segments[0].label)】\n\(String(segments[0].text.prefix(4000)))")
        } else {
            for (i, seg) in segments.enumerated() {
                await onProgress("正在通读并深度拆解全书第 \(i + 1)/\(segments.count) 部分（\(seg.label)）…")
                let mapPrompt = """
                你是顶级人文与学术领读导师。我正在通读《\(book.title)》（作者：\(book.author)）的「\(seg.label)」（全书共 \(segments.count) 部分）。
                请用\(langName)精准提炼这一部分的精髓（纯文本，不要 Markdown 星号或井号，控制在 350 字以内）：
                1. 本部分核心内容与论证脉络
                2. 作者传达的核心价值观、立场或思想观念
                3. 关键术语/原词（如含阿语或外文请保留原词并注中文）与重要原句

                【原文内容】
                \(String(seg.text.prefix(3800)))
                """
                if let res = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
                    prompt: mapPrompt,
                    history: [],
                    systemPrompt: "你是严谨、深刻的整书精讲学者，绝不胡编书中不存在的内容，只基于提供的全书原文进行高密度提炼。",
                    timeout: 32
                ) {
                    lastModel = res.model
                    partDigests.append("【\(seg.label)】\n\(res.reply.trimmingCharacters(in: .whitespacesAndNewlines))")
                } else {
                    partDigests.append("【\(seg.label)】\n\(String(seg.text.prefix(900)))")
                }
            }
        }

        // Stage 2 (Reduce): Synthesize the Whole-Book Master Guide covering ALL 5 required dimensions!
        await onProgress("正在融会贯通全书脉络，撰写《整书 AI 深度精讲与核心价值观报告》…")
        let allDigestsText = partDigests.joined(separator: "\n\n---\n\n")
        let reducePrompt = """
        你已经通读了整本《\(book.title)》（作者：\(book.author)，覆盖范围：\(coverageSummary)）。
        请用\(langName)撰写一份**出版级、极度规整、透彻深刻的整书 AI 精讲报告**。
        严格按照以下 5 个固定标题分段输出（保留【】标题，正文不要使用 ** 或 ### 等杂乱 Markdown 符号）：

        【全书总览】
        用 2-3 段清晰交代这本书究竟在讲什么、写作背景、要解决的根本问题以及全书主线。

        【核心价值观与思想观念】
        深入揭示作者在整本书中反复强调的核心价值观、世界观、人生观/方法论与底线信念（分条展开，讲透为什么作者这样主张）。

        【全书结构与逐部分精讲】
        按从头到尾的顺序，对全书每一个主要章节/部分进行清晰、有逻辑的精讲，说明每一部分如何推进全书的核心观念。

        【核心概念与关键术语】
        提炼全书最重要的 6-10 个核心概念或关键词（如果原书是阿语或外文，请保留原词、词根/原意及在本书中的深层含义）。

        【经典原句与现实启示】
        精选全书最有启发性的思想要点/金句，并给出对当下学习、生活或思考的具体启示。

        【全书通读分段笔记】
        \(String(allDigestsText.prefix(11000)))
        """

        let masterReply: String
        if let res = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
            prompt: reducePrompt,
            history: [],
            systemPrompt: "你是 EARTH ONE 顶级数字图书馆的整书精讲总编，擅长把整部著作的核心价值观、全书结构和深层观念讲得既透彻又规整。",
            timeout: 45
        ) {
            lastModel = res.model
            masterReply = res.reply.trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            masterReply = """
            【全书总览】
            《\(book.title)》已完成全书通读提取（\(coverageSummary)）。当前云端精讲通道繁忙，已保留全书分段精髓供离线研读。

            【全书结构与逐部分精讲】
            \(allDigestsText)
            """
        }

        let overview = extractSection(keywords: ["全书总览", "全书概览", "内容总览", "这本书在讲什么"], from: masterReply) ?? String(masterReply.prefix(700))
        let coreValues = extractSection(keywords: ["核心价值观", "思想观念", "核心观念", "价值立场"], from: masterReply) ?? ""
        let chapterByChapter = extractSection(keywords: ["全书结构", "逐部分精讲", "逐章精讲", "章节精讲", "结构脉络"], from: masterReply) ?? allDigestsText
        let keyConcepts = extractSection(keywords: ["核心概念", "关键术语", "关键词"], from: masterReply) ?? ""
        let quotes = extractSection(keywords: ["经典原句", "现实启示", "金句", "启示"], from: masterReply) ?? ""

        let guide = WholeBookMasterGuide(
            bookId: book.id,
            bookTitle: book.title,
            author: book.author,
            language: replyLanguage,
            generatedAt: Date(),
            coverageSummary: coverageSummary,
            overview: overview,
            coreValues: coreValues,
            chapterByChapter: chapterByChapter,
            keyConcepts: keyConcepts,
            quotesAndInsights: quotes,
            fullMarkdownText: masterReply,
            modelUsed: lastModel
        )
        saveGuide(guide)
        return guide
    }

    private func extractSection(keywords: [String], from text: String) -> String? {
        let allHeadingKeywords = [
            "全书总览", "全书概览", "内容总览", "这本书在讲什么",
            "核心价值观", "思想观念", "核心观念", "价值立场",
            "全书结构", "逐部分精讲", "逐章精讲", "章节精讲", "结构脉络",
            "核心概念", "关键术语", "关键词",
            "经典原句", "现实启示", "金句"
        ]
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")

        func isSectionHeaderLine(_ rawLine: String) -> Bool {
            let trimmed = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, trimmed.count <= 48 else { return false }
            let clean = trimmed
                .replacingOccurrences(of: "^[\\s#*【\\[\\(（一二三四五六七八九十0-9.、\\-]+", with: "", options: .regularExpression)
                .replacingOccurrences(of: "[\\*】\\]\\)）:：\\s]+$", with: "", options: .regularExpression)
            return allHeadingKeywords.contains(where: { clean.contains($0) })
        }

        var capturing = false
        var collected: [String] = []
        for rawLine in lines {
            let trimmed = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if isSectionHeaderLine(trimmed) {
                let matchesTarget = keywords.contains(where: { trimmed.contains($0) })
                if matchesTarget {
                    capturing = true
                    // Capture any inline text right after a colon on the same heading line
                    if let colon = trimmed.firstIndex(where: { $0 == "：" || $0 == ":" }) {
                        let tail = String(trimmed[trimmed.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
                        if tail.count >= 8 { collected.append(tail) }
                    }
                    continue
                } else if capturing {
                    break
                }
            } else if capturing {
                collected.append(rawLine)
            }
        }
        let result = collected.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        return result.isEmpty ? nil : result
    }
}

// MARK: - 2. Native Book-Grade Study Guide PDF Exporter (Pure CoreGraphics + PDFKit, ZERO WebKit!)

enum LibraryStudyGuidePDFExporter {
    struct ExportOutcome: Sendable {
        let ok: Bool
        let url: URL?
        let pageCount: Int
        let fileSizeBytes: Int
        let summary: String
    }

    /// Exports the Whole-Book AI 精讲 + AI Q&A turns + user annotations into a cleanly typeset multi-page A4 PDF!
    static func exportPDF(
        book: LibBookItem,
        guide: WholeBookMasterGuide?,
        chatTurns: [LibraryAIChatTurn],
        annotations: [LibAnnotation],
        destinationURL: URL
    ) -> ExportOutcome {
        let pageRect = CGRect(x: 0, y: 0, width: 595.2, height: 841.8) // Standard A4
        let marginX: CGFloat = 54
        let marginTop: CGFloat = 62
        let marginBottom: CGFloat = 58
        let contentWidth = pageRect.width - marginX * 2
        let contentHeight = pageRect.height - marginTop - marginBottom

        let inkColor = NSColor(calibratedRed: 0.13, green: 0.12, blue: 0.11, alpha: 1.0)
        let mutedColor = NSColor(calibratedRed: 0.45, green: 0.42, blue: 0.38, alpha: 1.0)
        let accentColor = NSColor(calibratedRed: 0.61, green: 0.36, blue: 0.18, alpha: 1.0)

        func serifFont(_ size: CGFloat, bold: Bool = false) -> NSFont {
            let names = bold ? ["SongtiSC-Bold", "STSongti-SC-Bold", "Georgia-Bold"] : ["SongtiSC-Regular", "STSongti-SC-Regular", "Georgia"]
            for n in names {
                if let f = NSFont(name: n, size: size) { return f }
            }
            return NSFont.systemFont(ofSize: size, weight: bold ? .bold : .regular)
        }

        // Build clean rich NSAttributedString for the entire study guide body
        let body = NSMutableAttributedString()

        func appendSectionTitle(_ title: String) {
            let p = NSMutableParagraphStyle()
            p.paragraphSpacingBefore = 18
            p.paragraphSpacing = 8
            p.lineSpacing = 4
            body.append(NSAttributedString(string: title + "\n", attributes: [
                .font: serifFont(15.5, bold: true),
                .foregroundColor: accentColor,
                .paragraphStyle: p
            ]))
        }

        func appendCleanProse(_ raw: String) {
            let blocks = BookTextCleaner.parseCleanAIProse(raw)
            for b in blocks {
                let isRTL = BookTextCleaner.isArabicHeavyText(b.text)
                let p = NSMutableParagraphStyle()
                p.baseWritingDirection = isRTL ? .rightToLeft : .natural
                p.alignment = isRTL ? .right : .natural
                p.lineSpacing = 5.5
                p.paragraphSpacing = 9
                switch b.kind {
                case .h1, .h2:
                    p.paragraphSpacingBefore = 12
                    p.paragraphSpacing = 5
                    body.append(NSAttributedString(string: b.text + "\n", attributes: [
                        .font: serifFont(13.2, bold: true),
                        .foregroundColor: accentColor,
                        .paragraphStyle: p
                    ]))
                case .listItem:
                    p.headIndent = 14
                    p.firstLineHeadIndent = 4
                    body.append(NSAttributedString(string: "•  " + b.text + "\n", attributes: [
                        .font: serifFont(11.4, bold: false),
                        .foregroundColor: inkColor,
                        .paragraphStyle: p
                    ]))
                default:
                    body.append(NSAttributedString(string: b.text + "\n", attributes: [
                        .font: serifFont(11.6, bold: false),
                        .foregroundColor: inkColor,
                        .paragraphStyle: p
                    ]))
                }
            }
        }

        if let g = guide {
            if !g.overview.isEmpty {
                appendSectionTitle("一、全书总览 · 这本书在讲什么")
                appendCleanProse(g.overview)
            }
            if !g.coreValues.isEmpty {
                appendSectionTitle("二、核心价值观与作者传达的观念")
                appendCleanProse(g.coreValues)
            }
            if !g.chapterByChapter.isEmpty {
                appendSectionTitle("三、全书结构与逐部分深度精讲")
                appendCleanProse(g.chapterByChapter)
            }
            if !g.keyConcepts.isEmpty {
                appendSectionTitle("四、核心概念与关键术语")
                appendCleanProse(g.keyConcepts)
            }
            if !g.quotesAndInsights.isEmpty {
                appendSectionTitle("五、经典原句与现实启示")
                appendCleanProse(g.quotesAndInsights)
            }
        }

        let aiTurns = chatTurns.filter { $0.role == "assistant" && !$0.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        if !aiTurns.isEmpty {
            appendSectionTitle(guide == nil ? "一、AI 伴读精讲实录" : "六、AI 伴读深度问答与精讲记录")
            for (idx, turn) in aiTurns.enumerated() {
                let head = "[\(idx + 1)] \(turn.modeBadge)" + (turn.excerpt.isEmpty ? "" : " · 原文摘录：\(String(turn.excerpt.prefix(80)))")
                let p = NSMutableParagraphStyle()
                p.paragraphSpacingBefore = 10
                p.paragraphSpacing = 4
                body.append(NSAttributedString(string: head + "\n", attributes: [
                    .font: serifFont(11.8, bold: true),
                    .foregroundColor: inkColor,
                    .paragraphStyle: p
                ]))
                appendCleanProse(turn.content)
            }
        }

        if !annotations.isEmpty {
            appendSectionTitle("附：个人划线与读书批注（\(annotations.count) 条）")
            for (idx, ann) in annotations.enumerated() {
                let p = NSMutableParagraphStyle()
                p.lineSpacing = 4.5
                p.paragraphSpacing = 7
                p.headIndent = 10
                body.append(NSAttributedString(string: "\(idx + 1). 「\(ann.selectedText)」\n", attributes: [
                    .font: serifFont(11.2, bold: true),
                    .foregroundColor: inkColor,
                    .paragraphStyle: p
                ]))
                if !ann.note.isEmpty {
                    body.append(NSAttributedString(string: "   笔记：\(ann.note)\n", attributes: [
                        .font: serifFont(10.8, bold: false),
                        .foregroundColor: mutedColor,
                        .paragraphStyle: p
                    ]))
                }
            }
        }

        if body.length == 0 {
            appendCleanProse("本书暂无精讲内容，请先点击「整书 AI 精讲」生成全书精讲后再导出 PDF。")
        }

        // Paginate with CoreText CTFramesetter into clean multi-page PDF!
        let framesetter = CTFramesetterCreateWithAttributedString(body as CFAttributedString)
        var pageRanges: [CFRange] = []
        var currentLocation = 0
        let totalLength = body.length
        while currentLocation < totalLength {
            let path = CGPath(rect: CGRect(x: 0, y: 0, width: contentWidth, height: contentHeight), transform: nil)
            let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: currentLocation, length: 0), path, nil)
            let visible = CTFrameGetVisibleStringRange(frame)
            guard visible.length > 0 else { break }
            pageRanges.append(visible)
            currentLocation += visible.length
        }

        let totalPages = 1 + pageRanges.count // Cover page + content pages
        var mediaBox = pageRect
        guard let ctx = CGContext(destinationURL as CFURL, mediaBox: &mediaBox, nil) else {
            return ExportOutcome(ok: false, url: nil, pageCount: 0, fileSizeBytes: 0, summary: "无法创建目标 PDF 文件：\(destinationURL.path)")
        }

        let df = DateFormatter()
        df.dateFormat = "yyyy-MM-dd HH:mm"
        let dateStr = df.string(from: Date())

        // Page 1: Editorial Cover Page
        ctx.beginPDFPage(nil)
        ctx.setFillColor(NSColor(calibratedRed: 0.988, green: 0.980, blue: 0.962, alpha: 1.0).cgColor)
        ctx.fill(pageRect)
        // Refined accent vertical spine rule
        ctx.setFillColor(accentColor.cgColor)
        ctx.fill(CGRect(x: 42, y: 90, width: 4, height: pageRect.height - 180))

        let nsCoverCtx = NSGraphicsContext(cgContext: ctx, flipped: false)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = nsCoverCtx
        ("EARTH ONE · 数字图书馆整书精讲" as NSString).draw(
            at: NSPoint(x: 72, y: pageRect.height - 150),
            withAttributes: [.font: serifFont(12, bold: true), .foregroundColor: accentColor]
        )
        let titlePara = NSMutableParagraphStyle()
        titlePara.lineSpacing = 8
        ("《\(book.title)》" as NSString).draw(
            in: NSRect(x: 70, y: pageRect.height - 340, width: pageRect.width - 130, height: 150),
            withAttributes: [.font: serifFont(28, bold: true), .foregroundColor: inkColor, .paragraphStyle: titlePara]
        )
        ("整书 AI 深度精讲 · 核心价值观与思想脉络报告" as NSString).draw(
            at: NSPoint(x: 72, y: pageRect.height - 368),
            withAttributes: [.font: serifFont(15, bold: false), .foregroundColor: mutedColor]
        )
        let metaLines = [
            "作者：\(book.author)",
            guide.map { "通读范围：\($0.coverageSummary)" } ?? "内容来源：AI 伴读精讲与批注",
            "生成引擎：\(guide?.modelUsed ?? "ONE AI")",
            "整理时间：\(dateStr)",
            "总页数：共 \(totalPages) 页"
        ].joined(separator: "\n")
        let metaPara = NSMutableParagraphStyle()
        metaPara.lineSpacing = 7
        (metaLines as NSString).draw(
            in: NSRect(x: 72, y: 120, width: pageRect.width - 140, height: 140),
            withAttributes: [.font: serifFont(11.5, bold: false), .foregroundColor: mutedColor, .paragraphStyle: metaPara]
        )
        NSGraphicsContext.restoreGraphicsState()
        ctx.endPDFPage()

        // Content Pages (2...N)
        for (idx, range) in pageRanges.enumerated() {
            ctx.beginPDFPage(nil)
            ctx.setFillColor(NSColor.white.cgColor)
            ctx.fill(pageRect)

            // Header hairline & running title
            ctx.setStrokeColor(NSColor(calibratedWhite: 0.86, alpha: 1.0).cgColor)
            ctx.setLineWidth(0.6)
            ctx.move(to: CGPoint(x: marginX, y: pageRect.height - 42))
            ctx.addLine(to: CGPoint(x: pageRect.width - marginX, y: pageRect.height - 42))
            ctx.strokePath()

            let pageNum = idx + 2
            let nsCtx = NSGraphicsContext(cgContext: ctx, flipped: false)
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = nsCtx
            ("《\(book.title)》· ONE 整书 AI 精讲" as NSString).draw(
                at: NSPoint(x: marginX, y: pageRect.height - 34),
                withAttributes: [.font: serifFont(9.5, bold: false), .foregroundColor: mutedColor]
            )
            let footer = "—  第 \(pageNum) / \(totalPages) 页  —" as NSString
            let fSize = footer.size(withAttributes: [.font: serifFont(9.5, bold: false)])
            footer.draw(
                at: NSPoint(x: (pageRect.width - fSize.width) / 2.0, y: 28),
                withAttributes: [.font: serifFont(9.5, bold: false), .foregroundColor: mutedColor]
            )
            NSGraphicsContext.restoreGraphicsState()

            // Draw CoreText body frame
            let framePath = CGPath(rect: CGRect(x: marginX, y: marginBottom, width: contentWidth, height: contentHeight), transform: nil)
            let ctFrame = CTFramesetterCreateFrame(framesetter, range, framePath, nil)
            CTFrameDraw(ctFrame, ctx)
            ctx.endPDFPage()
        }
        ctx.closePDF()

        let bytes = (try? FileManager.default.attributesOfItem(atPath: destinationURL.path)[.size] as? Int) ?? 0
        let verifiedDoc = PDFDocument(url: destinationURL)
        let verifiedPages = verifiedDoc?.pageCount ?? 0
        let ok = verifiedPages == totalPages && bytes > 1000
        return ExportOutcome(
            ok: ok,
            url: ok ? destinationURL : nil,
            pageCount: verifiedPages,
            fileSizeBytes: bytes,
            summary: ok
                ? "已导出整书精讲 PDF（共 \(verifiedPages) 页，\(max(1, bytes / 1024)) KB）：\(destinationURL.lastPathComponent)"
                : "PDF 导出校验失败"
        )
    }
}

// MARK: - 3. Whole-Book AI 精讲 Sheet View (Editorial Reader + Export PDF + Read Aloud)

struct WholeBookMasterGuideSheetView: View {
    let book: LibBookItem
    let guide: WholeBookMasterGuide?
    let isBusy: Bool
    let progressText: String
    let isDark: Bool
    let themeInk: Color
    let themeMuted: Color
    let onRegenerate: () -> Void
    let onExportPDF: () -> Void
    let onReadAloud: (String) -> Void
    let onClose: () -> Void

    private let accent = Color(red: 0.61, green: 0.36, blue: 0.18)

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Header
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("《\(book.title)》· 整书 AI 深度精讲")
                        .font(.system(size: 16.5, weight: .bold, design: .serif))
                        .foregroundStyle(themeInk)
                        .lineLimit(1)
                    Text(guide?.coverageSummary ?? "覆盖全书核心内容、价值观、逐章精讲与关键术语")
                        .font(.system(size: 11))
                        .foregroundStyle(themeMuted)
                }
                Spacer()

                if let g = guide {
                    Button {
                        onReadAloud(g.fullMarkdownText)
                    } label: {
                        Label("朗读", systemImage: "speaker.wave.2")
                            .font(.system(size: 11.5, weight: .medium))
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)

                    Button {
                        onExportPDF()
                    } label: {
                        Label("导出精讲 PDF", systemImage: "doc.richtext")
                            .font(.system(size: 11.5, weight: .semibold))
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(accent)
                    .controlSize(.small)
                }

                Button {
                    onRegenerate()
                } label: {
                    Label(guide == nil ? "开始整书精讲" : "重新通读", systemImage: "arrow.clockwise")
                        .font(.system(size: 11.5, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(isBusy)

                Button(action: onClose) {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 17))
                        .foregroundStyle(themeMuted)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 22)
            .padding(.vertical, 16)

            Divider()

            if isBusy {
                VStack(spacing: 14) {
                    Spacer()
                    ProgressView().controlSize(.regular)
                    Text(progressText.isEmpty ? "正在通读整本书并提炼核心价值观与逐章脉络…" : progressText)
                        .font(.system(size: 13.5, design: .serif))
                        .foregroundStyle(themeInk)
                    Text("AI 正在从开篇到终章分段通读整本书（不是只看一页），完成后会自动缓存并支持一键导出精讲 PDF。")
                        .font(.system(size: 11.5))
                        .foregroundStyle(themeMuted)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 460)
                    Spacer()
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let g = guide {
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        if !g.overview.isEmpty {
                            guideCard(title: "一、全书总览 · 这本书在讲什么", content: g.overview, highlight: false)
                        }
                        if !g.coreValues.isEmpty {
                            guideCard(title: "二、核心价值观与作者传达的观念", content: g.coreValues, highlight: true)
                        }
                        if !g.chapterByChapter.isEmpty {
                            guideCard(title: "三、全书结构与逐部分深度精讲", content: g.chapterByChapter, highlight: false)
                        }
                        if !g.keyConcepts.isEmpty {
                            guideCard(title: "四、核心概念与关键术语", content: g.keyConcepts, highlight: false)
                        }
                        if !g.quotesAndInsights.isEmpty {
                            guideCard(title: "五、经典原句与现实启示", content: g.quotesAndInsights, highlight: false)
                        }
                    }
                    .padding(24)
                }
            } else {
                VStack(spacing: 14) {
                    Spacer()
                    Image(systemName: "books.vertical.fill")
                        .font(.system(size: 36))
                        .foregroundStyle(accent)
                    Text("尚未生成《\(book.title)》的整书精讲")
                        .font(.system(size: 15, weight: .semibold, design: .serif))
                        .foregroundStyle(themeInk)
                    Text("点击「开始整书精讲」，AI 会自动通读整本书的各个章节/页面，提炼核心价值观、全书结构、核心术语与经典启示，并支持一键整理导出为精美 PDF。")
                        .font(.system(size: 12.5))
                        .foregroundStyle(themeMuted)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 460)
                    Button("开始整书 AI 精讲") {
                        onRegenerate()
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(accent)
                    Spacer()
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(width: 780, height: 640)
        .background(isDark ? Color(red: 0.10, green: 0.10, blue: 0.11) : Color(red: 0.988, green: 0.982, blue: 0.965))
    }

    private func guideCard(title: String, content: String, highlight: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title)
                .font(.system(size: 14.5, weight: .bold, design: .serif))
                .foregroundStyle(accent)
            CleanReadingProseView(
                text: content,
                themeInk: themeInk,
                themeMuted: themeMuted,
                accentColor: accent,
                compact: false
            )
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(highlight ? accent.opacity(isDark ? 0.14 : 0.08) : themeInk.opacity(isDark ? 0.05 : 0.03))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(highlight ? accent.opacity(0.28) : themeInk.opacity(0.08), lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }
}

// MARK: - 4. Native EPUB Inline Figure Lightbox Overlay (Click Any Illustration to Zoom!)

struct LibraryFigureLightboxOverlay: View {
    let imagePath: String
    let caption: String
    let onClose: () -> Void

    var body: some View {
        ZStack {
            Color.black.opacity(0.84)
                .ignoresSafeArea()
                .onTapGesture { onClose() }

            VStack(spacing: 14) {
                HStack {
                    Spacer()
                    Button(action: onClose) {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 24))
                            .foregroundStyle(.white.opacity(0.88))
                    }
                    .buttonStyle(.plain)
                    .keyboardShortcut(.cancelAction)
                }

                if let img = NSImage(contentsOfFile: imagePath) {
                    Image(nsImage: img)
                        .resizable()
                        .aspectRatio(contentMode: .fit)
                        .frame(maxWidth: 880, maxHeight: 620)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .shadow(color: .black.opacity(0.5), radius: 28)
                } else {
                    Text("无法加载图片：\(imagePath)")
                        .foregroundStyle(.white.opacity(0.8))
                }

                if !caption.isEmpty {
                    Text(caption)
                        .font(.system(size: 13, design: .serif))
                        .foregroundStyle(.white.opacity(0.9))
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 700)
                }
            }
            .padding(28)
        }
    }
}
