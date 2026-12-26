import SwiftUI
import AppKit
import PDFKit
import Foundation

// MARK: - 1. Page-by-Page / Chapter-by-Chapter Granular AI Commentary & Whole-Book Mastery Models

/// Preserves exact original Arabic sentence/term that must be written/memorized alongside its precise Chinese translation!
struct BilingualExamItem: Codable, Identifiable, Hashable, Sendable {
    var id: String { "\(arabic.prefix(32))_\(chinese.prefix(24))" }
    let arabic: String      // 必须保留的阿语原文（含元音符号）
    let chinese: String     // 精准汉语翻译
    let examNote: String    // 简短考点/书写要点（可选）
}

/// Fine-grained, 7-dimension AI commentary for a SINGLE page (PDF) or chapter (EPUB/TXT).
struct BookPageGranularCommentary: Codable, Identifiable, Hashable, Sendable {
    var id: String { "unit_\(unitIndex)" }
    let unitIndex: Int              // 1-based Page # (PDF) or Chapter # (EPUB/TXT)
    let unitLabel: String           // e.g. "第 6 页" or "第 3 章 · 认识真理"
    let sourceExcerpt: String       // Clean preview of actual page/chapter text
    let whatItSays: String          // 一、本页/本章细微精讲（到底讲了什么、论证如何展开）
    let keyPoints: [String]         // 二、核心重点清单（哪些是必须掌握的重点）
    let examMustKnows: [String]     // 三、考试必考点与必背知识点（会考哪一个点、怎么考、标准答题要点）
    let arabicChineseBilingual: [BilingualExamItem] // 四、阿汉双语必背对照（保留需写出的阿语原文 + 精准汉语翻译）
    let comparisons: String         // 五、深度对比与辨析（概念对比、正反对比、与前文/现实对比）
    let coreValues: String          // 六、核心价值观与作者想让读者读到什么
    let keyTermsAndQuotes: String   // 七、关键原词与金句精析
    let isFillerPage: Bool          // True only for blank/pure copyright pages
    let generatedAt: Date
    let modelUsed: String

    enum CodingKeys: String, CodingKey {
        case unitIndex, unitLabel, sourceExcerpt, whatItSays, keyPoints
        case examMustKnows, arabicChineseBilingual, comparisons, coreValues
        case keyTermsAndQuotes, isFillerPage, generatedAt, modelUsed
    }

    init(
        unitIndex: Int,
        unitLabel: String,
        sourceExcerpt: String,
        whatItSays: String,
        keyPoints: [String],
        examMustKnows: [String] = [],
        arabicChineseBilingual: [BilingualExamItem] = [],
        comparisons: String,
        coreValues: String,
        keyTermsAndQuotes: String,
        isFillerPage: Bool,
        generatedAt: Date,
        modelUsed: String
    ) {
        self.unitIndex = unitIndex
        self.unitLabel = unitLabel
        self.sourceExcerpt = sourceExcerpt
        self.whatItSays = whatItSays
        self.keyPoints = keyPoints
        self.examMustKnows = examMustKnows
        self.arabicChineseBilingual = arabicChineseBilingual
        self.comparisons = comparisons
        self.coreValues = coreValues
        self.keyTermsAndQuotes = keyTermsAndQuotes
        self.isFillerPage = isFillerPage
        self.generatedAt = generatedAt
        self.modelUsed = modelUsed
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        unitIndex = try c.decode(Int.self, forKey: .unitIndex)
        unitLabel = try c.decode(String.self, forKey: .unitLabel)
        sourceExcerpt = (try? c.decode(String.self, forKey: .sourceExcerpt)) ?? ""
        whatItSays = (try? c.decode(String.self, forKey: .whatItSays)) ?? ""
        keyPoints = (try? c.decode([String].self, forKey: .keyPoints)) ?? []
        examMustKnows = (try? c.decode([String].self, forKey: .examMustKnows)) ?? []
        arabicChineseBilingual = (try? c.decode([BilingualExamItem].self, forKey: .arabicChineseBilingual)) ?? []
        comparisons = (try? c.decode(String.self, forKey: .comparisons)) ?? ""
        coreValues = (try? c.decode(String.self, forKey: .coreValues)) ?? ""
        keyTermsAndQuotes = (try? c.decode(String.self, forKey: .keyTermsAndQuotes)) ?? ""
        isFillerPage = (try? c.decode(Bool.self, forKey: .isFillerPage)) ?? false
        generatedAt = (try? c.decode(Date.self, forKey: .generatedAt)) ?? Date()
        modelUsed = (try? c.decode(String.self, forKey: .modelUsed)) ?? "ONE AI"
    }
}

/// Complete, checkpoint-persisted Whole-Book Master Guide + Every-Page Granular Commentary Index.
struct WholeBookMasterGuide: Codable, Identifiable, Sendable {
    var id: String { bookId }
    let bookId: String
    let bookTitle: String
    let author: String
    let language: String
    let generatedAt: Date
    let coverageSummary: String
    let totalUnits: Int                 // Total PDF pages or total EPUB/TXT chapters
    let isPDFBook: Bool
    let overview: String                // 全书总览：这本书到底在讲什么
    let coreValues: String              // 核心价值观与作者想让读者读到的核心观念
    let authorIntentForReader: String   // 作者最想让读者读到并带走什么
    let keyHighlights: String           // 全书核心重点总清单
    let examMustKnowSummary: String     // 全书考试必考点与必背知识点总表
    let bilingualMustMemorize: String   // 全书阿汉双语必背原句对照总表
    let masterComparisons: String       // 全书贯穿的深度对比与思想辨析
    let chapterByChapter: String        // 全书结构总脉络
    let keyConcepts: String             // 核心概念与关键术语（含阿语/外文词源）
    let quotesAndInsights: String       // 经典原句与现实启示
    let fullMarkdownText: String        // Full readable text
    let modelUsed: String
    var pageCommentaries: [BookPageGranularCommentary] // Sorted by unitIndex (1...N), click ANY page!

    enum CodingKeys: String, CodingKey {
        case bookId, bookTitle, author, language, generatedAt, coverageSummary
        case totalUnits, isPDFBook, overview, coreValues, authorIntentForReader
        case keyHighlights, examMustKnowSummary, bilingualMustMemorize, masterComparisons, chapterByChapter, keyConcepts
        case quotesAndInsights, fullMarkdownText, modelUsed, pageCommentaries
    }

    init(
        bookId: String,
        bookTitle: String,
        author: String,
        language: String,
        generatedAt: Date,
        coverageSummary: String,
        totalUnits: Int,
        isPDFBook: Bool,
        overview: String,
        coreValues: String,
        authorIntentForReader: String,
        keyHighlights: String,
        examMustKnowSummary: String = "",
        bilingualMustMemorize: String = "",
        masterComparisons: String,
        chapterByChapter: String,
        keyConcepts: String,
        quotesAndInsights: String,
        fullMarkdownText: String,
        modelUsed: String,
        pageCommentaries: [BookPageGranularCommentary]
    ) {
        self.bookId = bookId
        self.bookTitle = bookTitle
        self.author = author
        self.language = language
        self.generatedAt = generatedAt
        self.coverageSummary = coverageSummary
        self.totalUnits = totalUnits
        self.isPDFBook = isPDFBook
        self.overview = overview
        self.coreValues = coreValues
        self.authorIntentForReader = authorIntentForReader
        self.keyHighlights = keyHighlights
        self.examMustKnowSummary = examMustKnowSummary
        self.bilingualMustMemorize = bilingualMustMemorize
        self.masterComparisons = masterComparisons
        self.chapterByChapter = chapterByChapter
        self.keyConcepts = keyConcepts
        self.quotesAndInsights = quotesAndInsights
        self.fullMarkdownText = fullMarkdownText
        self.modelUsed = modelUsed
        self.pageCommentaries = pageCommentaries
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        bookId = try c.decode(String.self, forKey: .bookId)
        bookTitle = try c.decode(String.self, forKey: .bookTitle)
        author = try c.decode(String.self, forKey: .author)
        language = try c.decode(String.self, forKey: .language)
        generatedAt = try c.decode(Date.self, forKey: .generatedAt)
        coverageSummary = try c.decode(String.self, forKey: .coverageSummary)
        totalUnits = (try? c.decode(Int.self, forKey: .totalUnits)) ?? 0
        isPDFBook = (try? c.decode(Bool.self, forKey: .isPDFBook)) ?? false
        overview = (try? c.decode(String.self, forKey: .overview)) ?? ""
        coreValues = (try? c.decode(String.self, forKey: .coreValues)) ?? ""
        authorIntentForReader = (try? c.decode(String.self, forKey: .authorIntentForReader)) ?? ""
        keyHighlights = (try? c.decode(String.self, forKey: .keyHighlights)) ?? ""
        examMustKnowSummary = (try? c.decode(String.self, forKey: .examMustKnowSummary)) ?? ""
        bilingualMustMemorize = (try? c.decode(String.self, forKey: .bilingualMustMemorize)) ?? ""
        masterComparisons = (try? c.decode(String.self, forKey: .masterComparisons)) ?? ""
        chapterByChapter = (try? c.decode(String.self, forKey: .chapterByChapter)) ?? ""
        keyConcepts = (try? c.decode(String.self, forKey: .keyConcepts)) ?? ""
        quotesAndInsights = (try? c.decode(String.self, forKey: .quotesAndInsights)) ?? ""
        fullMarkdownText = (try? c.decode(String.self, forKey: .fullMarkdownText)) ?? ""
        modelUsed = (try? c.decode(String.self, forKey: .modelUsed)) ?? "ONE AI"
        pageCommentaries = (try? c.decode([BookPageGranularCommentary].self, forKey: .pageCommentaries)) ?? []
    }
}

// MARK: - 2. Granular Page-by-Page & Whole-Book AI Scholar Engine (Checkpointed & Resumable!)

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

    private static func isPoisonedFallback(_ c: BookPageGranularCommentary) -> Bool {
        if c.modelUsed == "offline-fallback" { return true }
        if c.whatItSays.contains("当前 AI 通道繁忙") || c.comparisons.contains("待 AI 连接恢复") || c.coreValues.contains("待 AI 连接恢复") {
            return true
        }
        return false
    }

    func loadGuide(for bookId: String) -> WholeBookMasterGuide? {
        if let mem = lock.withLock({ memoryCache[bookId] }) {
            return mem
        }
        let url = fileURL(for: bookId)
        guard let data = try? Data(contentsOf: url) else { return nil }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        if var guide = try? dec.decode(WholeBookMasterGuide.self, from: data) {
            // Self-heal legacy poisoned offline-fallback entries so broken placeholder text NEVER pollutes UI or PDF!
            let cleanedPages = guide.pageCommentaries.filter { !Self.isPoisonedFallback($0) }
            if cleanedPages.count != guide.pageCommentaries.count {
                let unitWord = guide.isPDFBook ? "页" : "章"
                guide = WholeBookMasterGuide(
                    bookId: guide.bookId,
                    bookTitle: guide.bookTitle,
                    author: guide.author,
                    language: guide.language,
                    generatedAt: guide.generatedAt,
                    coverageSummary: "已真实逐\(unitWord)精讲 \(cleanedPages.count) / \(max(1, guide.totalUnits)) \(unitWord)",
                    totalUnits: guide.totalUnits,
                    isPDFBook: guide.isPDFBook,
                    overview: guide.overview.contains("待 AI 连接恢复") ? "" : guide.overview,
                    coreValues: guide.coreValues.contains("待 AI 连接恢复") ? "" : guide.coreValues,
                    authorIntentForReader: guide.authorIntentForReader.contains("待 AI 连接恢复") ? "" : guide.authorIntentForReader,
                    keyHighlights: guide.keyHighlights.contains("待 AI 连接恢复") ? "" : guide.keyHighlights,
                    examMustKnowSummary: guide.examMustKnowSummary.contains("待重新精讲") ? "" : guide.examMustKnowSummary,
                    bilingualMustMemorize: guide.bilingualMustMemorize,
                    masterComparisons: guide.masterComparisons.contains("待 AI 连接恢复") ? "" : guide.masterComparisons,
                    chapterByChapter: guide.chapterByChapter,
                    keyConcepts: guide.keyConcepts,
                    quotesAndInsights: guide.quotesAndInsights,
                    fullMarkdownText: guide.fullMarkdownText,
                    modelUsed: guide.modelUsed == "offline-fallback" ? "ONE AI" : guide.modelUsed,
                    pageCommentaries: cleanedPages
                )
                saveGuide(guide)
            } else {
                lock.withLock { memoryCache[bookId] = guide }
            }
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

    /// Grounded whole-book knowledge prompt injected into EVERY AI Companion question about this book.
    func wholeBookContextPrompt(for bookId: String) -> String {
        guard let g = loadGuide(for: bookId) else { return "" }
        return """
        【已通读整书知识底座（\(g.coverageSummary)，已精讲 \(g.pageCommentaries.count)/\(max(1, g.totalUnits)) 页/章）】
        • 全书主旨：\(String(g.overview.prefix(550)))
        • 核心价值观与作者想传达的观念：\(String(g.coreValues.prefix(600)))
        \(g.authorIntentForReader.isEmpty ? "" : "• 想让读者读到什么：\(String(g.authorIntentForReader.prefix(350)))\n")\(g.masterComparisons.isEmpty ? "" : "• 全书核心对比：\(String(g.masterComparisons.prefix(400)))\n")• 全书脉络：\(String(g.chapterByChapter.prefix(550)))
        """
    }

    func totalUnits(for book: LibBookItem, pdfDocument: PDFDocument?) -> (count: Int, isPDF: Bool) {
        if book.format.uppercased() == "PDF" {
            if let doc = pdfDocument ?? (book.localPDFPath.flatMap { PDFDocument(url: URL(fileURLWithPath: $0)) }) {
                return (max(1, doc.pageCount), true)
            }
        }
        if !book.chapters.isEmpty {
            return (book.chapters.count, false)
        }
        let cleanFull = BookTextCleaner.sanitizeImportedBookText(book.fullContent, preserveHeadings: true)
        if !cleanFull.isEmpty {
            let chunkCount = max(1, Int(ceil(Double(cleanFull.count) / 1800.0)))
            return (chunkCount, false)
        }
        return (1, book.format.uppercased() == "PDF")
    }

    /// Extracts clean text for a single 1-based unit (PDF page via AI 识字 OCR, OR EPUB/TXT chapter).
    func extractUnitText(
        book: LibBookItem,
        pdfDocument: PDFDocument?,
        unitIndex: Int,
        baseURL: String,
        authToken: String
    ) async -> (label: String, text: String) {
        if book.format.uppercased() == "PDF",
           let doc = pdfDocument ?? (book.localPDFPath.flatMap { PDFDocument(url: URL(fileURLWithPath: $0)) }) {
            let p = max(1, min(doc.pageCount, unitIndex))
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
            return ("第 \(p) 页", res.text)
        }

        if !book.chapters.isEmpty {
            let idx = max(0, min(book.chapters.count - 1, unitIndex - 1))
            let ch = book.chapters[idx]
            let clean = BookTextCleaner.sanitizeImportedBookText(ch.content, preserveHeadings: true)
                .replacingOccurrences(of: "\\[\\[ONE_FIG:[^\\n]+?\\]\\]", with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let label = ch.title.isEmpty ? "第 \(unitIndex) 章" : "第 \(unitIndex) 章 · \(ch.title)"
            return (label, clean)
        }

        let cleanFull = BookTextCleaner.sanitizeImportedBookText(book.fullContent, preserveHeadings: true)
        let chars = Array(cleanFull)
        let chunkSize = 1800
        let start = max(0, (unitIndex - 1) * chunkSize)
        let end = min(chars.count, start + chunkSize)
        let slice = start < end ? String(chars[start..<end]) : ""
        return ("第 \(unitIndex) 节", slice)
    }

    /// Generates an ultra-detailed 5-dimension commentary for ONE specific page or chapter:
    /// 1) 细微精讲（讲了什么） 2) 核心重点清单 3) 深度对比与辨析 4) 核心价值观与想让读者读到什么 5) 关键原词与金句
    func explainSingleUnit(
        book: LibBookItem,
        pdfDocument: PDFDocument?,
        unitIndex: Int,
        previousSummary: String,
        replyLanguage: String,
        baseURL: String,
        authToken: String,
        preferLocalFirst: Bool = false
    ) async -> BookPageGranularCommentary {
        let (label, text) = await extractUnitText(
            book: book,
            pdfDocument: pdfDocument,
            unitIndex: unitIndex,
            baseURL: baseURL,
            authToken: authToken
        )

        let meaningful = BookTextCleaner.meaningfulCharCount(text)
        if meaningful < 14 {
            return BookPageGranularCommentary(
                unitIndex: unitIndex,
                unitLabel: label,
                sourceExcerpt: String(text.prefix(180)),
                whatItSays: text.isEmpty ? "本页为封面、插图、空白页或仅含极少排版元素。" : "本页为题页/版权/标题页：\(text)",
                keyPoints: text.isEmpty ? ["无正文要点（封面/空白页）"] : ["标题/题页信息：\(String(text.prefix(120)))"],
                comparisons: "本页为结构过渡页，暂无正文对比内容。",
                coreValues: "承接全书装帧与结构定位。",
                keyTermsAndQuotes: text.isEmpty ? "—" : String(text.prefix(140)),
                isFillerPage: true,
                generatedAt: Date(),
                modelUsed: "structural-skip"
            )
        }

        let langName: String = {
            switch replyLanguage.lowercased() {
            case "en": return "English"
            case "ar": return "العربية"
            default: return "简体中文"
            }
        }()

        let hasArabic = BookTextCleaner.containsArabic(text)
        let prompt = """
        你是顶级人文与学术考试冲刺+显微精读导师。请对《\(book.title)》（作者：\(book.author)）的「\(label)」做**极其精准、细微、直击考点的深度精讲**。
        \(previousSummary.isEmpty ? "" : "【前页承接】\(String(previousSummary.prefix(180)))\n")
        硬性语言规范：无论原文是阿语还是英语，除了【阿汉双语必背对照】与【关键原词与金句】必须保留原词原句外，其余全部讲解内容必须使用流畅精准的\(langName)撰写！
        严格按以下 7 个固定标题输出（保留【】标题，不要用 ** 或 ###）：

        【本页细微精讲】
        逐层讲清这一页/章到底在讲什么、论证逻辑如何推进、每个细节和例证的含义。

        【核心重点】
        用 3-4 条要点（每条以 "- " 开头），明确标出必须掌握的核心重点。

        【考试必考点与必背知识点】
        精准押题（每条以 "- " 开头，3-4 条）：明确指出考试最可能考哪一个点、常见题型/问法（选择/简答/辨析/默写）以及必须背熟的标准答题要点！

        【阿汉双语必背对照】
        \(hasArabic ? "把本页必须用阿语写出来或背诵的 2-4 条核心阿语原句/定义/术语原封不动保留下来（带完整阿语原文与元音），每条严格按格式输出：- 阿语原文 || 精准汉语翻译 || 必考/书写说明" : "若本页含阿语/外文关键术语或定义，请按格式保留原文与汉译：- 原文 || 精准汉语翻译 || 必考说明；若为纯中文请提炼 2-3 条必背核心定义：- 核心原文 || 精要释义 || 考点说明")

        【深度对比与辨析】
        深入挖掘本页内部或与前文/现实中的对比（正反观点对比、易混淆概念辨析、不同层次对比）。

        【核心价值观与读者收获】
        点明作者在这一页背后传递的核心价值观、立场信念，以及最想让读者领悟并带走什么。

        【关键原词与金句】
        提炼本页最重要的 2-4 个关键词/原句\(hasArabic ? "（保留阿语原词、三母词根及本页语境义）" : "（保留外文/核心词及释义）")。

        【\(label)原文】
        \(String(text.prefix(2800)))
        """

        var replyText = ""
        var modelUsed = "ONE AI"
        if let res = await callResilientScholarAI(
            prompt: prompt,
            systemPrompt: "你是精准、高效的考试必考点与显微精讲导师。必须使用\(langName)撰写全部讲解（仅在双语对照和原词中保留阿语/外文原文）。语言干脆利落、绝不废话。",
            baseURL: baseURL,
            authToken: authToken,
            timeout: 36,
            preferLocalFirst: preferLocalFirst
        ) {
            replyText = res.reply.trimmingCharacters(in: .whitespacesAndNewlines)
            modelUsed = res.model
        }

        if replyText.isEmpty {
            return BookPageGranularCommentary(
                unitIndex: unitIndex,
                unitLabel: label,
                sourceExcerpt: String(text.prefix(240)),
                whatItSays: "本页原文已成功提取/识字，当前 AI 通道繁忙，请稍后点击「重新精讲本页」。原文节选：\(String(text.prefix(260)))",
                keyPoints: ["原文已就绪（\(text.count) 字），等待重新精讲"],
                examMustKnows: ["待重新精讲后生成本页考试必考点"],
                arabicChineseBilingual: [],
                comparisons: "待 AI 连接恢复后生成对比分析。",
                coreValues: "待 AI 连接恢复后提炼核心价值观。",
                keyTermsAndQuotes: String(text.prefix(120)),
                isFillerPage: false,
                generatedAt: Date(),
                modelUsed: "offline-fallback"
            )
        }

        let whatItSays = Self.extractSection(keywords: ["本页细微精讲", "本章细微精讲", "细微精讲", "本页精讲", "讲了什么"], from: replyText) ?? String(replyText.prefix(500))
        let rawPoints = Self.extractSection(keywords: ["核心重点", "必掌握重点", "本页重点", "重点"], from: replyText) ?? ""
        let keyPoints = Self.parseBulletPoints(rawPoints)
        let rawExam = Self.extractSection(keywords: ["考试必考点", "必背知识点", "必考点", "考点"], from: replyText) ?? ""
        let examMustKnows = Self.parseBulletPoints(rawExam)
        let rawBilingual = Self.extractSection(keywords: ["阿汉双语", "双语必背", "阿语原文对照", "双语对照"], from: replyText) ?? ""
        let bilingualItems = Self.parseBilingualExamItems(rawBilingual)
        let comparisons = Self.extractSection(keywords: ["深度对比", "对比与辨析", "概念辨析", "对比"], from: replyText) ?? "本页侧重正面立论阐述，可与前后章节观点对照理解。"
        let coreValues = Self.extractSection(keywords: ["核心价值观", "读者收获", "价值观", "想让读者"], from: replyText) ?? ""
        let keyTerms = Self.extractSection(keywords: ["关键原词", "金句", "关键词", "术语"], from: replyText) ?? ""

        return BookPageGranularCommentary(
            unitIndex: unitIndex,
            unitLabel: label,
            sourceExcerpt: String(text.prefix(260)),
            whatItSays: whatItSays,
            keyPoints: keyPoints.isEmpty ? [String(whatItSays.prefix(100))] : keyPoints,
            examMustKnows: examMustKnows.isEmpty ? Array(keyPoints.prefix(2)) : examMustKnows,
            arabicChineseBilingual: bilingualItems,
            comparisons: comparisons,
            coreValues: coreValues,
            keyTermsAndQuotes: keyTerms,
            isFillerPage: false,
            generatedAt: Date(),
            modelUsed: modelUsed
        )
    }

    /// 4x Parallel High-Throughput Full-Book Scan & Granular Commentary Engine (Checkpointed & Resumable!)
    func scanAndExplainEntireBook(
        book: LibBookItem,
        pdfDocument: PDFDocument?,
        replyLanguage: String,
        baseURL: String,
        authToken: String,
        forceRestart: Bool = false,
        maxUnitsLimit: Int? = nil,
        onUnitCompleted: @escaping @MainActor (WholeBookMasterGuide, String) -> Void
    ) async -> WholeBookMasterGuide? {
        let (totalCount, isPDF) = totalUnits(for: book, pdfDocument: pdfDocument)
        guard totalCount > 0 else { return nil }
        let targetLimit = maxUnitsLimit.map { min(totalCount, max(1, $0)) } ?? totalCount

        var existingMap: [Int: BookPageGranularCommentary] = [:]
        var existingGuide = forceRestart ? nil : loadGuide(for: book.id)
        if let g = existingGuide {
            for item in g.pageCommentaries where item.modelUsed != "offline-fallback" {
                existingMap[item.unitIndex] = item
            }
        }

        let unitKind = isPDF ? "页" : "章"
        let pendingIndices = (1...targetLimit).filter { existingMap[$0] == nil }
        // Dual-Engine Zero-Contention Parallelism:
        // Lane 0 runs on ONE Cloud Hub (paced 1-at-a-time, auto 429 cooldown)
        // Lane 1 runs simultaneously on Local Mac GPU Ollama (serialized 1-at-a-time, 0% rate-limit, 120s timeout!)
        // Zero 429 burst storms, zero Ollama queue timeouts, 100% genuine AI commentary!
        let batchSize = 2
        var prevSummary = existingMap.values.sorted(by: { $0.unitIndex < $1.unitIndex }).last?.whatItSays ?? ""
        var retryQueue: [Int] = []

        var cursor = 0
        while cursor < pendingIndices.count {
            if Task.isCancelled { break }
            let end = min(pendingIndices.count, cursor + batchSize)
            let batch = Array(pendingIndices[cursor..<end])
            let firstU = batch.first ?? 1
            let lastU = batch.last ?? firstU

            let preSnap = buildGuideSnapshot(
                book: book,
                existing: existingGuide,
                commentariesMap: existingMap,
                totalUnits: totalCount,
                isPDF: isPDF,
                replyLanguage: replyLanguage
            )
            await onUnitCompleted(preSnap, "⚡ 云端+本机GPU双引擎精讲第 \(firstU)–\(lastU) / \(targetLimit) \(unitKind)（已完成 \(existingMap.count) \(unitKind)，零占位符保证）…")

            let rollingCtx = String(prevSummary.prefix(180))
            let batchResults: [BookPageGranularCommentary] = await withTaskGroup(of: BookPageGranularCommentary.self) { group in
                for (laneIdx, u) in batch.enumerated() {
                    let useLocalFirst = (laneIdx % 2 == 1)
                    group.addTask {
                        await self.explainSingleUnit(
                            book: book,
                            pdfDocument: pdfDocument,
                            unitIndex: u,
                            previousSummary: rollingCtx,
                            replyLanguage: replyLanguage,
                            baseURL: baseURL,
                            authToken: authToken,
                            preferLocalFirst: useLocalFirst
                        )
                    }
                }
                var collected: [BookPageGranularCommentary] = []
                for await c in group {
                    collected.append(c)
                }
                return collected.sorted { $0.unitIndex < $1.unitIndex }
            }

            for c in batchResults {
                if Self.isPoisonedFallback(c) {
                    // NEVER pollute saved guide with offline-fallback placeholders! Queue for automatic retry!
                    retryQueue.append(c.unitIndex)
                } else {
                    existingMap[c.unitIndex] = c
                    if !c.isFillerPage { prevSummary = String(c.whatItSays.prefix(200)) }
                }
            }

            let checkpoint = buildGuideSnapshot(
                book: book,
                existing: existingGuide,
                commentariesMap: existingMap,
                totalUnits: totalCount,
                isPDF: isPDF,
                replyLanguage: replyLanguage
            )
            saveGuide(checkpoint)
            existingGuide = checkpoint
            await onUnitCompleted(checkpoint, "⚡ 已真实精讲 \(existingMap.count) / \(targetLimit) \(unitKind)（含必考点与阿汉对照）")
            cursor = end
        }

        // Automatic Repair Pass for any page that hit a transient blip (serialized via Local Mac GPU -> Cloud fallback)
        if !retryQueue.isEmpty && !Task.isCancelled {
            for u in retryQueue {
                if Task.isCancelled { break }
                let repaired = await explainSingleUnit(
                    book: book,
                    pdfDocument: pdfDocument,
                    unitIndex: u,
                    previousSummary: prevSummary,
                    replyLanguage: replyLanguage,
                    baseURL: baseURL,
                    authToken: authToken,
                    preferLocalFirst: true
                )
                if !Self.isPoisonedFallback(repaired) {
                    existingMap[u] = repaired
                    let ck = buildGuideSnapshot(book: book, existing: existingGuide, commentariesMap: existingMap, totalUnits: totalCount, isPDF: isPDF, replyLanguage: replyLanguage)
                    saveGuide(ck)
                    existingGuide = ck
                    await onUnitCompleted(ck, "✓ 自动补全第 \(u) \(unitKind)精讲成功（\(existingMap.count) / \(targetLimit)）")
                }
            }
        }

        // Synthesize Whole-Book Macro Report grounded in ALL per-page/per-chapter commentaries!
        let ordered = existingMap.values.sorted { $0.unitIndex < $1.unitIndex }
        guard !ordered.isEmpty else { return existingGuide }

        let preSynth = buildGuideSnapshot(
            book: book,
            existing: existingGuide,
            commentariesMap: existingMap,
            totalUnits: totalCount,
            isPDF: isPDF,
            replyLanguage: replyLanguage
        )
        await onUnitCompleted(preSynth, "全书 \(ordered.count) \(isPDF ? "页" : "章")已扫描精讲完毕，正在汇总提炼整书核心价值观、重点与跨页对比…")

        let finalGuide = await synthesizeMacroFromPageCommentaries(
            book: book,
            orderedCommentaries: ordered,
            totalUnits: totalCount,
            isPDF: isPDF,
            replyLanguage: replyLanguage,
            baseURL: baseURL,
            authToken: authToken
        )
        saveGuide(finalGuide)
        await onUnitCompleted(finalGuide, "整书总纲与逐\(isPDF ? "页" : "章")精讲全部完成（共 \(ordered.count) \(isPDF ? "页" : "章")，可直接一键导出完整精讲 PDF）")
        return finalGuide
    }

    /// Explains or re-explains ONE specific page/chapter on demand and merges it cleanly into the persisted WholeBookMasterGuide!
    func explainAndUpsertSingleUnit(
        book: LibBookItem,
        pdfDocument: PDFDocument?,
        unitIndex: Int,
        replyLanguage: String,
        baseURL: String,
        authToken: String
    ) async -> (guide: WholeBookMasterGuide, unit: BookPageGranularCommentary) {
        let (totalCount, isPDF) = totalUnits(for: book, pdfDocument: pdfDocument)
        let existing = loadGuide(for: book.id)
        var map: [Int: BookPageGranularCommentary] = [:]
        if let g = existing {
            for c in g.pageCommentaries { map[c.unitIndex] = c }
        }
        let prevSummary = map[unitIndex - 1]?.whatItSays ?? ""
        let commentary = await explainSingleUnit(
            book: book,
            pdfDocument: pdfDocument,
            unitIndex: unitIndex,
            previousSummary: prevSummary,
            replyLanguage: replyLanguage,
            baseURL: baseURL,
            authToken: authToken
        )
        if !Self.isPoisonedFallback(commentary) {
            map[unitIndex] = commentary
        }
        let updated = buildGuideSnapshot(
            book: book,
            existing: existing,
            commentariesMap: map,
            totalUnits: totalCount,
            isPDF: isPDF,
            replyLanguage: replyLanguage
        )
        if !Self.isPoisonedFallback(commentary) {
            saveGuide(updated)
        }
        return (updated, commentary)
    }

    private func buildGuideSnapshot(
        book: LibBookItem,
        existing: WholeBookMasterGuide?,
        commentariesMap: [Int: BookPageGranularCommentary],
        totalUnits: Int,
        isPDF: Bool,
        replyLanguage: String
    ) -> WholeBookMasterGuide {
        let ordered = commentariesMap.values.sorted { $0.unitIndex < $1.unitIndex }
        let unitWord = isPDF ? "页" : "章"
        let cov = "已逐\(unitWord)精讲 \(ordered.count) / \(totalUnits) \(unitWord)"
        return WholeBookMasterGuide(
            bookId: book.id,
            bookTitle: book.title,
            author: book.author,
            language: replyLanguage,
            generatedAt: Date(),
            coverageSummary: cov,
            totalUnits: totalUnits,
            isPDFBook: isPDF,
            overview: existing?.overview ?? "",
            coreValues: existing?.coreValues ?? "",
            authorIntentForReader: existing?.authorIntentForReader ?? "",
            keyHighlights: existing?.keyHighlights ?? "",
            examMustKnowSummary: existing?.examMustKnowSummary ?? "",
            bilingualMustMemorize: existing?.bilingualMustMemorize ?? "",
            masterComparisons: existing?.masterComparisons ?? "",
            chapterByChapter: existing?.chapterByChapter ?? "",
            keyConcepts: existing?.keyConcepts ?? "",
            quotesAndInsights: existing?.quotesAndInsights ?? "",
            fullMarkdownText: existing?.fullMarkdownText ?? "",
            modelUsed: existing?.modelUsed ?? (ordered.last?.modelUsed ?? "ONE AI"),
            pageCommentaries: ordered
        )
    }

    private actor CloudRateLimiter {
        private var busy = false
        private var waiters: [CheckedContinuation<Void, Never>] = []
        private var cooldownUntil: Date = .distantPast
        private var lastRequestAt: Date = .distantPast

        func markRateLimited(seconds: TimeInterval = 25) {
            cooldownUntil = Date().addingTimeInterval(seconds)
        }

        func acquirePaced() async -> Bool {
            if Date() < cooldownUntil { return false }
            if busy {
                await withCheckedContinuation { cont in
                    waiters.append(cont)
                }
            } else {
                busy = true
            }
            if Date() < cooldownUntil {
                release()
                return false
            }
            let elapsed = Date().timeIntervalSince(lastRequestAt)
            if elapsed < 1.2 {
                try? await Task.sleep(nanoseconds: UInt64((1.2 - elapsed) * 1_000_000_000))
            }
            lastRequestAt = Date()
            return true
        }

        func release() {
            if waiters.isEmpty {
                busy = false
            } else {
                let next = waiters.removeFirst()
                next.resume()
            }
        }
    }

    private let cloudLimiter = CloudRateLimiter()

    private func callCloudHubOnce(
        prompt: String,
        systemPrompt: String,
        baseURL: String,
        authToken: String,
        timeout: TimeInterval
    ) async -> (reply: String, model: String)? {
        guard !baseURL.isEmpty, let url = URL(string: "\(baseURL)/api/ai/chat") else { return nil }
        guard await cloudLimiter.acquirePaced() else { return nil }
        defer { Task { await cloudLimiter.release() } }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = timeout
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("EARTH-ONE-macOS/91.0", forHTTPHeaderField: "User-Agent")
        if !authToken.isEmpty {
            req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
        }
        let combinedPrompt = "\(systemPrompt)\n\n\(prompt)"
        let payload: [String: Any] = [
            "prompt": combinedPrompt,
            "modelId": "gemini-3.5-flash-lite",
            "mode": "fast",
            "channel": "library"
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
        if let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse {
            if http.statusCode == 429 {
                await cloudLimiter.markRateLimited(seconds: 25)
                return nil
            }
            if (200...299).contains(http.statusCode),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let reply = EarthOneDirectFreeAIRouter.isValidCloudChatResponse(statusCode: http.statusCode, json: json),
               reply.count >= 40 {
                let model = (json["model"] as? String) ?? "ONE AI"
                return (reply, model)
            }
        }
        return nil
    }

    /// Dual-Engine Zero-Failure AI Cascade for High-Throughput Scholar Scanning:
    /// - Cloud Lane (paced ONE Cloud Hub /api/ai/chat with 429 auto-cooldown)
    /// - Local Mac GPU Lane (serialized Ollama qwen3 with think=false, keep_alive=30m, 120s timeout, ZERO rate-limit!)
    /// - Direct Zero-Key Free Gateways (last-resort fallback)
    func callResilientScholarAI(
        prompt: String,
        systemPrompt: String,
        baseURL: String,
        authToken: String,
        timeout: TimeInterval,
        preferLocalFirst: Bool = false
    ) async -> (reply: String, model: String)? {
        if preferLocalFirst {
            if let local = await EarthOneOllamaClient.shared.chat(
                prompt: prompt,
                history: [],
                systemPrompt: systemPrompt,
                timeout: 120,
                disableThinking: true,
                numPredict: 950
            ) {
                return (local.reply, "Ollama · \(local.model)")
            }
            if let cloud = await callCloudHubOnce(prompt: prompt, systemPrompt: systemPrompt, baseURL: baseURL, authToken: authToken, timeout: timeout) {
                return cloud
            }
        } else {
            if let cloud = await callCloudHubOnce(prompt: prompt, systemPrompt: systemPrompt, baseURL: baseURL, authToken: authToken, timeout: timeout) {
                return cloud
            }
            if let local = await EarthOneOllamaClient.shared.chat(
                prompt: prompt,
                history: [],
                systemPrompt: systemPrompt,
                timeout: 120,
                disableThinking: true,
                numPredict: 950
            ) {
                return (local.reply, "Ollama · \(local.model)")
            }
        }

        // Tier 3: Direct Zero-Key Free Gateways (last resort)
        if let direct = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
            prompt: prompt,
            history: [],
            systemPrompt: systemPrompt,
            timeout: timeout
        ) {
            return (direct.reply, direct.model)
        }
        return nil
    }

    private func synthesizeMacroFromPageCommentaries(
        book: LibBookItem,
        orderedCommentaries: [BookPageGranularCommentary],
        totalUnits: Int,
        isPDF: Bool,
        replyLanguage: String,
        baseURL: String,
        authToken: String
    ) async -> WholeBookMasterGuide {
        let substantive = orderedCommentaries.filter { !$0.isFillerPage }
        let sourceList = substantive.isEmpty ? orderedCommentaries : substantive

        // Build compact high-density digest across ALL pages/chapters (evenly compressed if very long)
        let perItemBudget = max(120, min(520, 11000 / max(1, sourceList.count)))
        let digestText = sourceList.map { c in
            let pts = c.keyPoints.prefix(3).joined(separator: "；")
            let block = "[\(c.unitLabel)] 概要：\(c.whatItSays)｜重点：\(pts)｜对比：\(c.comparisons)｜价值观：\(c.coreValues)"
            return String(block.prefix(perItemBudget))
        }.joined(separator: "\n")

        let unitWord = isPDF ? "页" : "章"
        let coverageSummary = "全书逐\(unitWord)扫描精讲 \(orderedCommentaries.count)/\(totalUnits) \(unitWord)"
        let langName: String = {
            switch replyLanguage.lowercased() {
            case "en": return "English"
            case "ar": return "العربية"
            default: return "中文"
            }
        }()

        let reducePrompt = """
        你已经逐\(unitWord)扫描并精讲完了整本《\(book.title)》（作者：\(book.author)，覆盖：\(coverageSummary)）。
        请基于以下全书逐\(unitWord)精讲笔记，用\(langName)撰写一份**出版级、极其透彻规整的全书宏观总纲**。
        严格按以下 7 个固定标题输出（保留【】标题，不要用 ** 或 ###）：

        【全书总览】
        用 2-3 段透彻讲清整本书到底在讲什么、核心主线是什么、作者为什么写这本书。

        【核心价值观与思想观念】
        系统梳理整本书最核心的价值观、世界观、道德/方法论准则与底线信念（分条深入阐述）。

        【作者想让读者读到什么】
        明确回答：作者最希望读者读完这本书后真正领悟、改变或带走哪些认识与行动。

        【全书核心重点】
        汇总全书最必须掌握的 6-10 个核心重点（每条以 "- " 开头，标明对应页/章脉络）。

        【全书深度对比与辨析】
        提炼贯穿整本书的重要对比（例如：正反立场对比、关键概念辨析、不同阶段/学派对比、书内前后呼应与现实对照）。

        【全书结构脉络】
        从开篇到终章，用清晰逻辑线串起全书结构。

        【核心术语与经典启示】
        汇集全书最关键的原词术语（保留阿语/外文原词）与最具启发性的原句/现实启示。

        【全书逐\(unitWord)精讲汇编】
        \(String(digestText.prefix(12000)))
        """

        var masterReply = ""
        var modelUsed = orderedCommentaries.last?.modelUsed ?? "ONE AI"
        if let res = await callResilientScholarAI(
            prompt: reducePrompt,
            systemPrompt: "你是 EARTH ONE 顶级数字图书馆的整书总编，擅长把整本书的核心价值观、作者意图、考试必考点、阿汉双语对照和贯穿对比讲得极其清晰透彻。",
            baseURL: baseURL,
            authToken: authToken,
            timeout: 45
        ) {
            masterReply = res.reply.trimmingCharacters(in: .whitespacesAndNewlines)
            modelUsed = res.model
        }

        if masterReply.isEmpty {
            masterReply = "【全书总览】\n已完成《\(book.title)》\(coverageSummary)。\n\n【全书结构脉络】\n\(String(digestText.prefix(3000)))"
        }

        let aggOverview = sourceList.prefix(6).map { "【\($0.unitLabel)】\($0.whatItSays)" }.joined(separator: "\n\n")
        let aggValues = sourceList.compactMap { $0.coreValues.isEmpty ? nil : "• \($0.unitLabel)：\($0.coreValues)" }.joined(separator: "\n")
        let aggHighlights = sourceList.flatMap { c in c.keyPoints.prefix(2).map { "- [\(c.unitLabel)] \($0)" } }.joined(separator: "\n")
        let aggExamMustKnows = sourceList.flatMap { c in c.examMustKnows.prefix(2).map { "- [\(c.unitLabel)] \($0)" } }.joined(separator: "\n")
        let aggBilingual = sourceList.flatMap { c in
            c.arabicChineseBilingual.prefix(2).map { bi in
                "[\(c.unitLabel)] \(bi.arabic)\n译：\(bi.chinese)" + (bi.examNote.isEmpty ? "" : "（\(bi.examNote)）")
            }
        }.joined(separator: "\n\n")
        let aggComparisons = sourceList.compactMap { $0.comparisons.isEmpty ? nil : "• \($0.unitLabel)：\($0.comparisons)" }.joined(separator: "\n")
        let aggConcepts = sourceList.compactMap { ($0.keyTermsAndQuotes.isEmpty || $0.keyTermsAndQuotes == "—") ? nil : "• \($0.unitLabel)：\($0.keyTermsAndQuotes)" }.joined(separator: "\n")

        let overview = Self.extractSection(keywords: ["全书总览", "全书概览", "这本书在讲什么"], from: masterReply)
            ?? (masterReply.count >= 40 ? String(masterReply.prefix(650)) : aggOverview)
        let coreValues = Self.extractSection(keywords: ["核心价值观", "思想观念", "核心观念"], from: masterReply)
            ?? aggValues
        let authorIntent = Self.extractSection(keywords: ["作者想让读者", "想让读者读到", "读者收获"], from: masterReply)
            ?? (coreValues.isEmpty ? aggValues : coreValues)
        let keyHighlights = Self.extractSection(keywords: ["全书核心重点", "核心重点", "重点总清单"], from: masterReply)
            ?? aggHighlights
        let examSummary = Self.extractSection(keywords: ["考试必考点", "必考点总表", "必背知识点"], from: masterReply)
            ?? (aggExamMustKnows.isEmpty ? aggHighlights : aggExamMustKnows)
        let masterComparisons = Self.extractSection(keywords: ["全书深度对比", "深度对比", "对比与辨析"], from: masterReply)
            ?? aggComparisons
        let structure = Self.extractSection(keywords: ["全书结构", "结构脉络", "逐章精讲"], from: masterReply)
            ?? aggOverview
        let conceptsAndQuotes = Self.extractSection(keywords: ["核心术语", "经典启示", "核心概念", "经典原句"], from: masterReply)
            ?? aggConcepts

        return WholeBookMasterGuide(
            bookId: book.id,
            bookTitle: book.title,
            author: book.author,
            language: replyLanguage,
            generatedAt: Date(),
            coverageSummary: coverageSummary,
            totalUnits: totalUnits,
            isPDFBook: isPDF,
            overview: overview,
            coreValues: coreValues,
            authorIntentForReader: authorIntent,
            keyHighlights: keyHighlights,
            examMustKnowSummary: examSummary,
            bilingualMustMemorize: aggBilingual,
            masterComparisons: masterComparisons,
            chapterByChapter: structure,
            keyConcepts: conceptsAndQuotes,
            quotesAndInsights: "",
            fullMarkdownText: masterReply,
            modelUsed: modelUsed,
            pageCommentaries: orderedCommentaries
        )
    }

    static func parseBilingualExamItems(_ raw: String) -> [BilingualExamItem] {
        var out: [BilingualExamItem] = []
        let lines = raw.components(separatedBy: "\n").map {
            $0.trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: "^(?:[-*•·▪▫◦]|\\d{1,2}[.、)）])\\s*", with: "", options: .regularExpression)
                .replacingOccurrences(of: "**", with: "")
                .trimmingCharacters(in: .whitespaces)
        }.filter { !$0.isEmpty }

        var idx = 0
        while idx < lines.count {
            let line = lines[idx]
            let parts = line.components(separatedBy: "||").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            if parts.count >= 2, !parts[0].isEmpty, !parts[1].isEmpty {
                out.append(BilingualExamItem(arabic: parts[0], chinese: parts[1], examNote: parts.count >= 3 ? parts[2] : ""))
                idx += 1
                continue
            }
            // Accept single separator: "阿语｜汉语" / "阿语 — 汉语" / "阿语：汉语"
            var matchedInline = false
            for sep in ["｜", "|", " — ", " - ", "：", ": "] {
                let alt = line.components(separatedBy: sep).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                if alt.count >= 2, !alt[0].isEmpty, !alt[1].isEmpty {
                    out.append(BilingualExamItem(arabic: alt[0], chinese: alt[1], examNote: alt.count >= 3 ? alt[2] : ""))
                    matchedInline = true
                    break
                }
            }
            if matchedInline {
                idx += 1
                continue
            }
            // Accept 2-line pair: line[i] = Arabic sentence, line[i+1] = "译：..." / Chinese translation
            if idx + 1 < lines.count, BookTextCleaner.containsArabic(line) {
                let nextLine = lines[idx + 1]
                    .replacingOccurrences(of: "^(?:翻译|汉语翻译|中文翻译|译文|译)[:：]\\s*", with: "", options: .regularExpression)
                    .trimmingCharacters(in: .whitespaces)
                if !nextLine.isEmpty && !BookTextCleaner.containsArabic(nextLine) {
                    out.append(BilingualExamItem(arabic: line, chinese: nextLine, examNote: ""))
                    idx += 2
                    continue
                }
            }
            idx += 1
        }
        return out
    }

    static func parseBulletPoints(_ raw: String) -> [String] {
        raw.components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .map { line in
                line.replacingOccurrences(of: "^(?:[-*•·▪▫◦]|\\d{1,2}[.、)）])\\s*", with: "", options: .regularExpression)
                    .replacingOccurrences(of: "**", with: "")
                    .trimmingCharacters(in: .whitespaces)
            }
            .filter { !$0.isEmpty }
    }

    static func extractSection(keywords: [String], from text: String) -> String? {
        let allHeadingKeywords = [
            "本页细微精讲", "本章细微精讲", "细微精讲", "本页精讲", "讲了什么",
            "全书总览", "全书概览", "内容总览", "这本书在讲什么",
            "核心价值观", "思想观念", "核心观念", "价值立场",
            "作者想让读者", "想让读者读到", "读者收获",
            "全书核心重点", "核心重点", "必掌握重点", "本页重点", "重点总清单",
            "考试必考点", "必背知识点", "必考点总表", "必考点",
            "阿汉双语", "双语必背", "阿语原文对照", "双语对照",
            "全书深度对比", "深度对比", "对比与辨析", "概念辨析",
            "全书结构", "结构脉络", "逐部分精讲", "逐章精讲",
            "核心术语", "经典启示", "核心概念", "关键原词", "金句", "关键术语"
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
                    if let colon = trimmed.firstIndex(where: { $0 == "：" || $0 == ":" }) {
                        let tail = String(trimmed[trimmed.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
                        if tail.count >= 6 { collected.append(tail) }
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

// MARK: - 3. Complete Full-Book + Every-Page Granular Study Guide PDF Exporter (Pure CoreGraphics + CoreText, ZERO WebKit!)

enum LibraryStudyGuidePDFExporter {
    struct ExportOutcome: Sendable {
        let ok: Bool
        let url: URL?
        let pageCount: Int
        let fileSizeBytes: Int
        let summary: String
    }

    static func exportPDF(
        book: LibBookItem,
        guide: WholeBookMasterGuide?,
        chatTurns: [LibraryAIChatTurn],
        annotations: [LibAnnotation],
        destinationURL: URL
    ) -> ExportOutcome {
        let pageRect = CGRect(x: 0, y: 0, width: 595.2, height: 841.8) // A4
        let marginX: CGFloat = 50
        let marginTop: CGFloat = 60
        let marginBottom: CGFloat = 54
        let contentWidth = pageRect.width - marginX * 2
        let contentHeight = pageRect.height - marginTop - marginBottom

        let inkColor = NSColor(calibratedRed: 0.13, green: 0.12, blue: 0.11, alpha: 1.0)
        let mutedColor = NSColor(calibratedRed: 0.44, green: 0.41, blue: 0.37, alpha: 1.0)
        let accentColor = NSColor(calibratedRed: 0.61, green: 0.36, blue: 0.18, alpha: 1.0)
        let subAccentColor = NSColor(calibratedRed: 0.16, green: 0.36, blue: 0.56, alpha: 1.0)

        func serifFont(_ size: CGFloat, bold: Bool = false) -> NSFont {
            let names = bold ? ["SongtiSC-Bold", "STSongti-SC-Bold", "Georgia-Bold"] : ["SongtiSC-Regular", "STSongti-SC-Regular", "Georgia"]
            for n in names {
                if let f = NSFont(name: n, size: size) { return f }
            }
            return NSFont.systemFont(ofSize: size, weight: bold ? .bold : .regular)
        }

        let body = NSMutableAttributedString()

        func appendMajorBanner(_ title: String) {
            let p = NSMutableParagraphStyle()
            p.paragraphSpacingBefore = 22
            p.paragraphSpacing = 10
            p.lineSpacing = 4
            body.append(NSAttributedString(string: title + "\n", attributes: [
                .font: serifFont(16.5, bold: true),
                .foregroundColor: accentColor,
                .paragraphStyle: p
            ]))
        }

        func appendSubHeading(_ title: String, color: NSColor? = nil) {
            let p = NSMutableParagraphStyle()
            p.paragraphSpacingBefore = 12
            p.paragraphSpacing = 5
            p.lineSpacing = 3.5
            body.append(NSAttributedString(string: title + "\n", attributes: [
                .font: serifFont(12.6, bold: true),
                .foregroundColor: color ?? accentColor,
                .paragraphStyle: p
            ]))
        }

        func appendCleanProse(_ raw: String, fontSize: CGFloat = 11.2, color: NSColor? = nil) {
            let blocks = BookTextCleaner.parseCleanAIProse(raw)
            for b in blocks {
                let isRTL = BookTextCleaner.isArabicHeavyText(b.text)
                let p = NSMutableParagraphStyle()
                p.baseWritingDirection = isRTL ? .rightToLeft : .natural
                p.alignment = isRTL ? .right : .natural
                p.lineSpacing = 5.0
                p.paragraphSpacing = 7.5
                switch b.kind {
                case .h1, .h2:
                    p.paragraphSpacingBefore = 10
                    p.paragraphSpacing = 4
                    body.append(NSAttributedString(string: b.text + "\n", attributes: [
                        .font: serifFont(fontSize + 1.4, bold: true),
                        .foregroundColor: accentColor,
                        .paragraphStyle: p
                    ]))
                case .listItem:
                    p.headIndent = 14
                    p.firstLineHeadIndent = 4
                    body.append(NSAttributedString(string: "•  " + b.text + "\n", attributes: [
                        .font: serifFont(fontSize, bold: false),
                        .foregroundColor: color ?? inkColor,
                        .paragraphStyle: p
                    ]))
                default:
                    body.append(NSAttributedString(string: b.text + "\n", attributes: [
                        .font: serifFont(fontSize, bold: false),
                        .foregroundColor: color ?? inkColor,
                        .paragraphStyle: p
                    ]))
                }
            }
        }

        // PART I: Macro Whole-Book Overview, Core Values, Author Intent, Highlights & Master Comparisons
        if let g = guide {
            appendMajorBanner("第一篇 · 整书宏观总纲与核心价值观")
            if !g.overview.isEmpty {
                appendSubHeading("一、全书总览（这本书到底在讲什么）")
                appendCleanProse(g.overview)
            }
            if !g.coreValues.isEmpty {
                appendSubHeading("二、核心价值观与思想观念")
                appendCleanProse(g.coreValues)
            }
            if !g.authorIntentForReader.isEmpty {
                appendSubHeading("三、作者最想让读者读到什么")
                appendCleanProse(g.authorIntentForReader)
            }
            if !g.keyHighlights.isEmpty {
                appendSubHeading("四、全书核心重点总清单")
                appendCleanProse(g.keyHighlights)
            }
            if !g.examMustKnowSummary.isEmpty {
                appendSubHeading("五、全书考试必考点与必背知识点总表", color: NSColor(calibratedRed: 0.72, green: 0.16, blue: 0.14, alpha: 1.0))
                appendCleanProse(g.examMustKnowSummary)
            }
            if !g.bilingualMustMemorize.isEmpty {
                appendSubHeading("六、全书阿汉双语必背原句对照（保留阿语原文 + 汉译）", color: subAccentColor)
                appendCleanProse(g.bilingualMustMemorize)
            }
            if !g.masterComparisons.isEmpty {
                appendSubHeading("七、全书深度对比与思想辨析", color: subAccentColor)
                appendCleanProse(g.masterComparisons)
            }
            if !g.chapterByChapter.isEmpty {
                appendSubHeading("八、全书结构脉络")
                appendCleanProse(g.chapterByChapter)
            }
            if !g.keyConcepts.isEmpty {
                appendSubHeading("九、核心术语与经典启示")
                appendCleanProse(g.keyConcepts)
            }

            // PART II: Every Single Page / Chapter Fine-Grained Commentary!
            // IRONCLAD ANTI-PLACEHOLDER GUARD: NEVER export offline-fallback or "待 AI 连接恢复" garbage into PDF!
            let validPageCommentaries = g.pageCommentaries
                .filter { $0.modelUsed != "offline-fallback" && !$0.comparisons.contains("待 AI 连接恢复") && !$0.coreValues.contains("待 AI 连接恢复") && !$0.whatItSays.contains("当前 AI 通道繁忙") }
                .sorted(by: { $0.unitIndex < $1.unitIndex })

            if !validPageCommentaries.isEmpty {
                let unitWord = g.isPDFBook ? "页" : "章"
                appendMajorBanner("第二篇 · 全书逐\(unitWord)显微级精讲大全（已真实精讲 \(validPageCommentaries.count) / \(max(1, g.totalUnits)) \(unitWord)）")

                for item in validPageCommentaries {
                    // Page / Chapter Header
                    let hPara = NSMutableParagraphStyle()
                    hPara.paragraphSpacingBefore = 18
                    hPara.paragraphSpacing = 6
                    body.append(NSAttributedString(string: "【\(item.unitLabel)】\n", attributes: [
                        .font: serifFont(14.0, bold: true),
                        .foregroundColor: accentColor,
                        .paragraphStyle: hPara
                    ]))

                    if !item.sourceExcerpt.isEmpty {
                        let exPara = NSMutableParagraphStyle()
                        let exRTL = BookTextCleaner.isArabicHeavyText(item.sourceExcerpt)
                        exPara.baseWritingDirection = exRTL ? .rightToLeft : .natural
                        exPara.alignment = exRTL ? .right : .natural
                        exPara.headIndent = 10
                        exPara.firstLineHeadIndent = 10
                        exPara.lineSpacing = 4
                        exPara.paragraphSpacing = 7
                        body.append(NSAttributedString(string: "原文摘录：\(String(item.sourceExcerpt.prefix(180)))…\n", attributes: [
                            .font: serifFont(10.0, bold: false),
                            .foregroundColor: mutedColor,
                            .paragraphStyle: exPara
                        ]))
                    }

                    appendSubHeading("1. 本\(unitWord)细微精讲（讲了什么）", color: inkColor)
                    appendCleanProse(item.whatItSays, fontSize: 10.9)

                    if !item.keyPoints.isEmpty {
                        appendSubHeading("2. 核心重点", color: accentColor)
                        for pt in item.keyPoints {
                            let p = NSMutableParagraphStyle()
                            p.headIndent = 14
                            p.firstLineHeadIndent = 4
                            p.lineSpacing = 4.5
                            p.paragraphSpacing = 4.5
                            body.append(NSAttributedString(string: "•  \(pt)\n", attributes: [
                                .font: serifFont(10.8, bold: false),
                                .foregroundColor: inkColor,
                                .paragraphStyle: p
                            ]))
                        }
                    }

                    if !item.examMustKnows.isEmpty && !item.isFillerPage {
                        appendSubHeading("3. 考试必考点与必背知识点", color: NSColor(calibratedRed: 0.72, green: 0.16, blue: 0.14, alpha: 1.0))
                        for ex in item.examMustKnows {
                            let p = NSMutableParagraphStyle()
                            p.headIndent = 14
                            p.firstLineHeadIndent = 4
                            p.lineSpacing = 4.5
                            p.paragraphSpacing = 4.5
                            body.append(NSAttributedString(string: "★  \(ex)\n", attributes: [
                                .font: serifFont(10.8, bold: false),
                                .foregroundColor: inkColor,
                                .paragraphStyle: p
                            ]))
                        }
                    }

                    if !item.arabicChineseBilingual.isEmpty {
                        appendSubHeading("4. 阿汉双语对照（保留阿语原文 + 汉语翻译）", color: subAccentColor)
                        let arRoyalFont = LibraryRoyalFontCatalog.resolveNSFont(family: "Mishafi Gold", size: 14.0, bold: false)
                        for bi in item.arabicChineseBilingual {
                            let arRTL = BookTextCleaner.containsArabic(bi.arabic)
                            let pAr = NSMutableParagraphStyle()
                            pAr.baseWritingDirection = arRTL ? .rightToLeft : .natural
                            pAr.alignment = arRTL ? .right : .natural
                            pAr.lineSpacing = 5
                            pAr.paragraphSpacing = 2.5
                            body.append(NSAttributedString(string: bi.arabic + "\n", attributes: [
                                .font: arRTL ? arRoyalFont : serifFont(11.0, bold: true),
                                .foregroundColor: inkColor,
                                .paragraphStyle: pAr
                            ]))
                            let pZh = NSMutableParagraphStyle()
                            pZh.headIndent = 12
                            pZh.firstLineHeadIndent = 12
                            pZh.lineSpacing = 4
                            pZh.paragraphSpacing = 7
                            let noteSuffix = bi.examNote.isEmpty ? "" : "  [\(bi.examNote)]"
                            body.append(NSAttributedString(string: "译：\(bi.chinese)\(noteSuffix)\n", attributes: [
                                .font: serifFont(10.5, bold: false),
                                .foregroundColor: mutedColor,
                                .paragraphStyle: pZh
                            ]))
                        }
                    }

                    if !item.comparisons.isEmpty && !item.isFillerPage {
                        appendSubHeading("5. 深度对比与辨析", color: subAccentColor)
                        appendCleanProse(item.comparisons, fontSize: 10.8)
                    }

                    if !item.coreValues.isEmpty && !item.isFillerPage {
                        appendSubHeading("6. 核心价值观与读者收获", color: accentColor)
                        appendCleanProse(item.coreValues, fontSize: 10.8)
                    }

                    if !item.keyTermsAndQuotes.isEmpty && item.keyTermsAndQuotes != "—" {
                        appendSubHeading("7. 关键原词与金句", color: mutedColor)
                        appendCleanProse(item.keyTermsAndQuotes, fontSize: 10.6, color: mutedColor)
                    }
                }

                if g.totalUnits > validPageCommentaries.count {
                    let coveredSet = Set(validPageCommentaries.map(\.unitIndex))
                    let missing = (1...g.totalUnits).filter { !coveredSet.contains($0) }
                    if !missing.isEmpty {
                        let preview = missing.prefix(20).map(String.init).joined(separator: "、") + (missing.count > 20 ? " 等共 \(missing.count) \(unitWord)" : "")
                        appendSubHeading("提示 · 尚未扫描的\(unitWord)码", color: mutedColor)
                        appendCleanProse("第 \(preview) \(unitWord)尚未扫描精讲；可在 EARTH ONE 图书馆「整书精讲」中点击「继续精讲剩余\(unitWord)」自动补齐后重新导出。", fontSize: 10.2, color: mutedColor)
                    }
                }
            }
        }

        // PART III: AI Companion Q&A & User Annotations
        let aiTurns = chatTurns.filter { $0.role == "assistant" && !$0.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.modeBadge != "整书 AI 精讲" }
        if !aiTurns.isEmpty {
            appendMajorBanner("第三篇 · AI 伴读深度问答记录")
            for (idx, turn) in aiTurns.enumerated() {
                appendSubHeading("[\(idx + 1)] \(turn.modeBadge)" + (turn.excerpt.isEmpty ? "" : " · \(String(turn.excerpt.prefix(60)))"), color: inkColor)
                appendCleanProse(turn.content, fontSize: 10.8)
            }
        }

        if !annotations.isEmpty {
            appendMajorBanner("附录 · 个人划线与读书批注（\(annotations.count) 条）")
            for (idx, ann) in annotations.enumerated() {
                let p = NSMutableParagraphStyle()
                p.lineSpacing = 4.5
                p.paragraphSpacing = 6
                p.headIndent = 10
                body.append(NSAttributedString(string: "\(idx + 1). 「\(ann.selectedText)」\n", attributes: [
                    .font: serifFont(10.8, bold: true),
                    .foregroundColor: inkColor,
                    .paragraphStyle: p
                ]))
                if !ann.note.isEmpty {
                    body.append(NSAttributedString(string: "   笔记：\(ann.note)\n", attributes: [
                        .font: serifFont(10.4, bold: false),
                        .foregroundColor: mutedColor,
                        .paragraphStyle: p
                    ]))
                }
            }
        }

        if body.length == 0 {
            appendCleanProse("本书暂无精讲内容，请先点击「整书逐页精讲」生成后再导出 PDF。")
        }

        // Paginate cleanly with CoreText CTFramesetter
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

        let totalPages = 1 + pageRanges.count
        var mediaBox = pageRect
        guard let ctx = CGContext(destinationURL as CFURL, mediaBox: &mediaBox, nil) else {
            return ExportOutcome(ok: false, url: nil, pageCount: 0, fileSizeBytes: 0, summary: "无法创建 PDF 文件：\(destinationURL.path)")
        }

        let df = DateFormatter()
        df.dateFormat = "yyyy-MM-dd HH:mm"
        let dateStr = df.string(from: Date())

        // Page 1: Scholar's Edition Cover Page
        ctx.beginPDFPage(nil)
        ctx.setFillColor(NSColor(calibratedRed: 0.988, green: 0.980, blue: 0.962, alpha: 1.0).cgColor)
        ctx.fill(pageRect)
        ctx.setFillColor(accentColor.cgColor)
        ctx.fill(CGRect(x: 42, y: 86, width: 4.5, height: pageRect.height - 172))

        let nsCoverCtx = NSGraphicsContext(cgContext: ctx, flipped: false)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = nsCoverCtx
        ("EARTH ONE · 整书与逐页显微级 AI 精讲典藏版" as NSString).draw(
            at: NSPoint(x: 70, y: pageRect.height - 146),
            withAttributes: [.font: serifFont(12, bold: true), .foregroundColor: accentColor]
        )
        let titlePara = NSMutableParagraphStyle()
        titlePara.lineSpacing = 8
        ("《\(book.title)》" as NSString).draw(
            in: NSRect(x: 68, y: pageRect.height - 336, width: pageRect.width - 128, height: 150),
            withAttributes: [.font: serifFont(27, bold: true), .foregroundColor: inkColor, .paragraphStyle: titlePara]
        )
        ("整书总览 · 核心价值观 · 必掌握重点 · 深度对比 · 逐页显微精讲大全" as NSString).draw(
            at: NSPoint(x: 70, y: pageRect.height - 366),
            withAttributes: [.font: serifFont(13.5, bold: false), .foregroundColor: mutedColor]
        )
        let perPageCount = guide?.pageCommentaries.count ?? 0
        let unitWord = (guide?.isPDFBook == true) ? "页" : "章"
        let metaLines = [
            "作者：\(book.author)",
            "精讲覆盖：\(guide?.coverageSummary ?? "AI 伴读与批注")",
            "包含逐\(unitWord)显微精讲：\(perPageCount) \(unitWord)（每\(unitWord)含细微精讲、重点、对比、核心价值观、关键原词）",
            "导出时间：\(dateStr)",
            "PDF 总页数：共 \(totalPages) 页"
        ].joined(separator: "\n")
        let metaPara = NSMutableParagraphStyle()
        metaPara.lineSpacing = 7
        (metaLines as NSString).draw(
            in: NSRect(x: 70, y: 112, width: pageRect.width - 132, height: 150),
            withAttributes: [.font: serifFont(11.2, bold: false), .foregroundColor: mutedColor, .paragraphStyle: metaPara]
        )
        NSGraphicsContext.restoreGraphicsState()
        ctx.endPDFPage()

        // Content Pages
        for (idx, range) in pageRanges.enumerated() {
            ctx.beginPDFPage(nil)
            ctx.setFillColor(NSColor.white.cgColor)
            ctx.fill(pageRect)
            ctx.setStrokeColor(NSColor(calibratedWhite: 0.87, alpha: 1.0).cgColor)
            ctx.setLineWidth(0.6)
            ctx.move(to: CGPoint(x: marginX, y: pageRect.height - 40))
            ctx.addLine(to: CGPoint(x: pageRect.width - marginX, y: pageRect.height - 40))
            ctx.strokePath()

            let pageNum = idx + 2
            let nsCtx = NSGraphicsContext(cgContext: ctx, flipped: false)
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = nsCtx
            ("《\(book.title)》· ONE 整书与逐\(unitWord)精讲" as NSString).draw(
                at: NSPoint(x: marginX, y: pageRect.height - 32),
                withAttributes: [.font: serifFont(9.5, bold: false), .foregroundColor: mutedColor]
            )
            let footer = "—  第 \(pageNum) / \(totalPages) 页  —" as NSString
            let fSize = footer.size(withAttributes: [.font: serifFont(9.5, bold: false)])
            footer.draw(
                at: NSPoint(x: (pageRect.width - fSize.width) / 2.0, y: 26),
                withAttributes: [.font: serifFont(9.5, bold: false), .foregroundColor: mutedColor]
            )
            NSGraphicsContext.restoreGraphicsState()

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
                ? "已导出全套整书+逐\(unitWord)精讲 PDF（共 \(verifiedPages) 页，含 \(perPageCount) \(unitWord)精讲，\(max(1, bytes / 1024)) KB）：\(destinationURL.lastPathComponent)"
                : "PDF 导出校验失败"
        )
    }
}

// MARK: - 4. Two-Column Clickable Page-Directory Scholar Workbench (点开每一页看细微精讲 + 全书总纲 + 一键导 PDF!)

struct WholeBookMasterGuideSheetView: View {
    let book: LibBookItem
    let guide: WholeBookMasterGuide?
    let essence: WholeBookEssenceReport?
    let essenceLanguage: String
    let essenceBusy: Bool
    let totalUnits: Int
    let isPDFBook: Bool
    let selectedUnitIndex: Int // 0 = Macro Whole-Book Overview & Trilingual Essence; 1...N = Specific Page/Chapter
    let isBusy: Bool
    let progressText: String
    let isDark: Bool
    let themeInk: Color
    let themeMuted: Color
    let onSelectUnit: (Int) -> Void
    let onSelectEssenceLanguage: (String) -> Void
    let onGenerateEssence: (String, Bool) -> Void
    let onExportEssencePDF: (String) -> Void
    let onStartFullScan: (Bool) -> Void // forceRestart
    let onStopScan: () -> Void
    let onExplainSingleUnit: (Int) -> Void
    let onJumpToBookUnit: (Int) -> Void
    let onExportPDF: () -> Void
    let onReadAloud: (String) -> Void
    let onClose: () -> Void

    private let accent = Color(red: 0.61, green: 0.36, blue: 0.18)
    private let blueAccent = Color(red: 0.18, green: 0.42, blue: 0.66)

    private var unitWord: String { isPDFBook ? "页" : "章" }
    private var commentaryByIndex: [Int: BookPageGranularCommentary] {
        var dict: [Int: BookPageGranularCommentary] = [:]
        for c in (guide?.pageCommentaries ?? []) where c.modelUsed != "offline-fallback" && !c.comparisons.contains("待 AI 连接恢复") {
            dict[c.unitIndex] = c
        }
        return dict
    }

    var body: some View {
        let map = commentaryByIndex
        let completedCount = map.count

        VStack(alignment: .leading, spacing: 0) {
            // Top Toolbar
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("《\(book.title)》· 全书逐\(unitWord)显微级 AI 精讲")
                        .font(.system(size: 16, weight: .bold, design: .serif))
                        .foregroundStyle(themeInk)
                        .lineLimit(1)
                    Text(isBusy && !progressText.isEmpty
                         ? progressText
                         : "已精讲 \(completedCount) / \(max(1, totalUnits)) \(unitWord) · 点击左侧任意一\(unitWord)即可查看该\(unitWord)细微精讲、重点、对比与核心价值观")
                        .font(.system(size: 11))
                        .foregroundStyle(isBusy ? accent : themeMuted)
                        .lineLimit(1)
                }

                Spacer()

                if isBusy {
                    Button {
                        onStopScan()
                    } label: {
                        Label("暂停（保留已完成）", systemImage: "stop.circle.fill")
                            .font(.system(size: 11, weight: .semibold))
                    }
                    .buttonStyle(.bordered)
                    .tint(.red)
                    .controlSize(.small)
                } else {
                    Button {
                        onStartFullScan(false)
                    } label: {
                        Label(completedCount == 0 ? "全书逐\(unitWord)扫描精讲" : (completedCount < totalUnits ? "继续精讲剩余\(unitWord)" : "重新汇总全书"),
                              systemImage: "sparkles.rectangle.stack")
                            .font(.system(size: 11.5, weight: .semibold))
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(accent)
                    .controlSize(.small)
                }

                if let g = guide, (completedCount > 0 || !g.overview.isEmpty) {
                    Button {
                        let added = LibraryExamFlashcardEngine.shared.syncFromWholeBookGuide(g)
                        LibraryExamFlashcardEngine.shared.exportStatusToast = added > 0 ? "已生成 \(added) 张背考卡（可在「背考卡」中按 SM-2 间隔记忆）" : "本书必考点与双语卡已全部同步至背考卡"
                    } label: {
                        Label("生成背考卡", systemImage: "rectangle.stack.badge.sparkles")
                            .font(.system(size: 11, weight: .semibold))
                    }
                    .buttonStyle(.bordered)
                    .tint(accent)
                    .controlSize(.small)
                    .help("把本书全部考试必考点与阿汉双语对照一键加入 SM-2 记忆卡")

                    Button {
                        onExportPDF()
                    } label: {
                        Label("导出逐页完整 PDF", systemImage: "doc.richtext")
                            .font(.system(size: 11, weight: .semibold))
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(blueAccent)
                    .controlSize(.small)
                    .help("导出完整版 PDF（含整书总纲 + 每一页显微精讲、必考点与阿汉对照）")
                }

                Menu {
                    Button("导出整书精华 PDF（简体中文）") { onExportEssencePDF("zh") }
                    Button("تصدير الخلاصة التنفيذية PDF（العربية RTL）") { onExportEssencePDF("ar") }
                    Button("Export Whole-Book Essence PDF (English)") { onExportEssencePDF("en") }
                } label: {
                    Label("导出精华 PDF", systemImage: "star.fill")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4.5)
                        .background(Color(red: 0.16, green: 0.48, blue: 0.34))
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                }
                .menuStyle(.borderlessButton)
                .fixedSize()
                .help("独立导出「整书精华总览 PDF」（整书讲了什么 + 核心价值观 + 作者思想），支持中/阿/英三语")

                Button(action: onClose) {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 17))
                        .foregroundStyle(themeMuted)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 14)

            Divider()

            // Split View: Left Clickable Page/Chapter Directory | Right Ultra-Clean Fine-Grained Commentary
            HStack(spacing: 0) {
                // LEFT SIDEBAR: Whole-Book Overview + EVERY SINGLE PAGE / CHAPTER (1...N)
                VStack(alignment: .leading, spacing: 6) {
                    Button {
                        onSelectUnit(0)
                    } label: {
                        HStack(spacing: 7) {
                            Image(systemName: "books.vertical.fill")
                                .font(.system(size: 11.5))
                                .foregroundStyle(selectedUnitIndex == 0 ? .white : accent)
                            VStack(alignment: .leading, spacing: 1) {
                                Text("全书总览与核心价值观")
                                    .font(.system(size: 12, weight: .semibold))
                                Text("总纲 · 重点 · 对比 · 读者收获")
                                    .font(.system(size: 9.5))
                                    .opacity(0.8)
                            }
                            Spacer()
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .background(selectedUnitIndex == 0 ? accent : themeInk.opacity(0.05))
                        .foregroundStyle(selectedUnitIndex == 0 ? .white : themeInk)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)

                    HStack {
                        Text("逐\(unitWord)精讲目录（共 \(max(1, totalUnits)) \(unitWord)）")
                            .font(.system(size: 10.5, weight: .bold))
                            .foregroundStyle(themeMuted)
                        Spacer()
                        Text("\(completedCount)/\(max(1, totalUnits))")
                            .font(.system(size: 10, weight: .medium))
                            .monospacedDigit()
                            .foregroundStyle(accent)
                    }
                    .padding(.top, 4)
                    .padding(.horizontal, 2)

                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 3) {
                            ForEach(1...max(1, totalUnits), id: \.self) { idx in
                                let item = map[idx]
                                let isSel = selectedUnitIndex == idx
                                let chName: String = {
                                    if let label = item?.unitLabel, !label.isEmpty { return label }
                                    if !isPDFBook && book.chapters.indices.contains(idx - 1) {
                                        let t = book.chapters[idx - 1].title
                                        return t.isEmpty ? "第 \(idx) 章" : "第 \(idx) 章 · \(t)"
                                    }
                                    return "第 \(idx) \(unitWord)"
                                }()
                                Button {
                                    onSelectUnit(idx)
                                } label: {
                                    HStack(spacing: 6) {
                                        Image(systemName: item != nil ? (item!.isFillerPage ? "minus.circle" : "checkmark.circle.fill") : "circle")
                                            .font(.system(size: 10.5))
                                            .foregroundStyle(
                                                isSel ? .white
                                                : (item != nil ? (item!.isFillerPage ? themeMuted : Color.green) : themeMuted.opacity(0.45))
                                            )
                                        Text(chName)
                                            .font(.system(size: 11.5, weight: isSel ? .semibold : .regular))
                                            .lineLimit(1)
                                        Spacer()
                                    }
                                    .padding(.horizontal, 9)
                                    .padding(.vertical, 6)
                                    .background(isSel ? accent : (item != nil ? themeInk.opacity(0.035) : Color.clear))
                                    .foregroundStyle(isSel ? .white : themeInk)
                                    .clipShape(RoundedRectangle(cornerRadius: 7))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .padding(12)
                .frame(width: 245)
                .background(themeInk.opacity(0.025))

                Divider()

                // RIGHT DETAIL PANE
                if selectedUnitIndex == 0 {
                    macroWholeBookView
                } else {
                    singleUnitDetailView(unitIndex: selectedUnitIndex, item: map[selectedUnitIndex])
                }
            }
        }
        .frame(width: 960, height: 690)
        .background(isDark ? Color(red: 0.10, green: 0.10, blue: 0.11) : Color(red: 0.988, green: 0.982, blue: 0.965))
    }

    private var macroWholeBookView: some View {
        let isAr = essenceLanguage == "ar"
        let isEn = essenceLanguage == "en"
        let langLabel = isAr ? "العربية" : (isEn ? "English" : "简体中文")

        return ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                // Trilingual Executive Whole-Book Essence Header (ZH / AR RTL / EN!)
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("整书精华总览 · 独立精选版（中 / 阿 / 英三语）")
                                .font(.system(size: 15, weight: .bold, design: .serif))
                                .foregroundStyle(themeInk)
                            Text("凝练全书主旨、核心价值观与作者思想，可独立导出为中文、阿语（RTL）或英语精选 PDF；左侧逐\(unitWord)精讲完整保留")
                                .font(.system(size: 10.8))
                                .foregroundStyle(themeMuted)
                        }
                        Spacer()
                    }

                    HStack(spacing: 8) {
                        ForEach([("zh", "简体中文"), ("ar", "العربية 阿语"), ("en", "English 英语")], id: \.0) { code, title in
                            let active = essenceLanguage == code
                            Button {
                                onSelectEssenceLanguage(code)
                            } label: {
                                Text(title)
                                    .font(.system(size: 11, weight: active ? .bold : .medium))
                                    .foregroundStyle(active ? .white : themeInk)
                                    .padding(.horizontal, 11)
                                    .padding(.vertical, 5)
                                    .background(active ? accent : themeInk.opacity(0.06))
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                        }

                        Spacer()

                        Button {
                            onGenerateEssence(essenceLanguage, essence != nil)
                        } label: {
                            Label(
                                essenceBusy ? "正在提炼\(langLabel)精华…" : (essence == nil ? "一键生成\(langLabel)精华" : "重新提炼\(langLabel)"),
                                systemImage: essenceBusy ? "hourglass" : "sparkles"
                            )
                            .font(.system(size: 11, weight: .semibold))
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(accent)
                        .controlSize(.small)
                        .disabled(essenceBusy)

                        if essence != nil {
                            Button {
                                onExportEssencePDF(essenceLanguage)
                            } label: {
                                Label("导出\(langLabel)精华 PDF", systemImage: "arrow.down.doc.fill")
                                    .font(.system(size: 11, weight: .semibold))
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(Color(red: 0.16, green: 0.48, blue: 0.34))
                            .controlSize(.small)
                        }
                    }
                }
                .padding(14)
                .background(themeInk.opacity(0.035))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(accent.opacity(0.22), lineWidth: 0.9))
                .clipShape(RoundedRectangle(cornerRadius: 12))

                if essenceBusy && essence == nil {
                    HStack(spacing: 10) {
                        ProgressView().controlSize(.small)
                        Text("正在通读全书并提炼「\(langLabel)」整书精华（整本书讲了什么 · 核心价值观 · 作者思想）…")
                            .font(.system(size: 12.5, design: .serif))
                            .foregroundStyle(accent)
                    }
                    .padding(.vertical, 16)
                } else if let e = essence {
                    let hTitles: (String, String, String, String, String, String) = isAr
                        ? ("أولاً · ملخص الكتاب الشامل: عمَّ يتحدث الكتاب",
                           "ثانياً · القيم الجوهرية والمبادئ الأساسية",
                           "ثالثاً · فكر المؤلف وما يريد إيصاله للقارئ",
                           "رابعاً · أهم المحاور ونقاط الامتحان الجوهرية",
                           "خامساً · أبرز المقارنات والتمايزات الفكرية",
                           "سادساً · أبرز الاقتباسات والثمار العملية")
                        : (isEn
                           ? ("I. What This Book Is About",
                              "II. Core Values & Foundational Principles",
                              "III. Author's Central Philosophy & Message",
                              "IV. Essential Takeaways & Exam Highlights",
                              "V. Key Contrasts & Conceptual Distinctions",
                              "VI. Memorable Quotes & Lasting Reader Takeaways")
                           : ("一、整本书到底讲了什么（精选总览）",
                              "二、整本书体现的核心价值观",
                              "三、作者最想表达的核心思想与写书初衷",
                              "四、全书精选核心重点与考试必考点",
                              "五、全书贯穿的核心对比与概念辨析",
                              "六、经典原词金句与读完带走的启发"))

                    if !e.whatBookIsAbout.isEmpty {
                        guideCard(title: hTitles.0, content: e.whatBookIsAbout, tint: accent, highlight: false)
                    }
                    if !e.coreValues.isEmpty {
                        guideCard(title: hTitles.1, content: e.coreValues, tint: accent, highlight: true)
                    }
                    if !e.authorPhilosophy.isEmpty {
                        guideCard(title: hTitles.2, content: e.authorPhilosophy, tint: blueAccent, highlight: true)
                    }
                    if !e.essentialHighlights.isEmpty {
                        guideCard(title: hTitles.3, content: e.essentialHighlights, tint: Color(red: 0.76, green: 0.20, blue: 0.16), highlight: true)
                    }
                    if !e.keyContrasts.isEmpty {
                        guideCard(title: hTitles.4, content: e.keyContrasts, tint: blueAccent, highlight: false)
                    }
                    if !e.timelessQuotes.isEmpty {
                        guideCard(title: hTitles.5, content: e.timelessQuotes, tint: accent, highlight: false)
                    }
                } else if let g = guide, !g.overview.isEmpty || !g.coreValues.isEmpty {
                    HStack {
                        Text("逐\(unitWord)扫描汇总总纲")
                            .font(.system(size: 14, weight: .bold, design: .serif))
                            .foregroundStyle(themeInk)
                        Spacer()
                        Button {
                            onReadAloud(g.fullMarkdownText)
                        } label: {
                            Label("朗读总纲", systemImage: "speaker.wave.2")
                                .font(.system(size: 11))
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                    }

                    if !g.overview.isEmpty {
                        guideCard(title: "一、全书总览 · 这本书到底在讲什么", content: g.overview, tint: accent, highlight: false)
                    }
                    if !g.coreValues.isEmpty {
                        guideCard(title: "二、核心价值观与思想观念", content: g.coreValues, tint: accent, highlight: true)
                    }
                    if !g.authorIntentForReader.isEmpty {
                        guideCard(title: "三、作者最想让读者读到什么", content: g.authorIntentForReader, tint: accent, highlight: true)
                    }
                    if !g.keyHighlights.isEmpty {
                        guideCard(title: "四、全书必掌握的核心重点", content: g.keyHighlights, tint: accent, highlight: false)
                    }
                    if !g.examMustKnowSummary.isEmpty {
                        guideCard(title: "五、全书考试必考点与必背知识点总表", content: g.examMustKnowSummary, tint: Color(red: 0.76, green: 0.20, blue: 0.16), highlight: true)
                    }
                    if !g.bilingualMustMemorize.isEmpty {
                        guideCard(title: "六、全书阿汉双语必背原句对照（保留阿语原文 + 汉译）", content: g.bilingualMustMemorize, tint: blueAccent, highlight: true)
                    }
                    if !g.masterComparisons.isEmpty {
                        guideCard(title: "七、全书深度对比与思想辨析", content: g.masterComparisons, tint: blueAccent, highlight: true)
                    }
                } else {
                    VStack(spacing: 12) {
                        if isBusy {
                            ProgressView().controlSize(.regular)
                            Text(progressText.isEmpty ? "正在逐\(unitWord)扫描并精讲全书…" : progressText)
                                .font(.system(size: 13.5, design: .serif))
                                .foregroundStyle(themeInk)
                        } else {
                            Text("你可以先点上方「一键生成\(langLabel)精华」快速产出整书精选总览并导出中文/阿语/英语精华 PDF；也可以点右上角「全书逐\(unitWord)扫描精讲」逐页精读并导出完整版 PDF。")
                                .font(.system(size: 12.2))
                                .foregroundStyle(themeMuted)
                                .multilineTextAlignment(.center)
                                .frame(maxWidth: 520)
                                .padding(.vertical, 24)
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .padding(22)
        }
    }

    private func singleUnitDetailView(unitIndex: Int, item: BookPageGranularCommentary?) -> some View {
        Group {
            if let c = item {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        HStack(spacing: 8) {
                            Text(c.unitLabel)
                                .font(.system(size: 16, weight: .bold, design: .serif))
                                .foregroundStyle(themeInk)
                            Spacer()
                            Button {
                                onJumpToBookUnit(unitIndex)
                            } label: {
                                Label("跳到正文", systemImage: "book.pages")
                                    .font(.system(size: 11))
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)

                            Button {
                                let spoken = "\(c.unitLabel)。\(c.whatItSays)。核心重点：\(c.keyPoints.joined(separator: "；"))。核心价值观：\(c.coreValues)"
                                onReadAloud(spoken)
                            } label: {
                                Label("朗读", systemImage: "speaker.wave.2")
                                    .font(.system(size: 11))
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)

                            Button {
                                onExplainSingleUnit(unitIndex)
                            } label: {
                                Label("重新精讲", systemImage: "arrow.clockwise")
                                    .font(.system(size: 11))
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                            .disabled(isBusy)
                        }

                        if !c.sourceExcerpt.isEmpty {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("本\(unitWord)原文节选")
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundStyle(themeMuted)
                                Text(c.sourceExcerpt)
                                    .font(.system(size: 12, design: .serif))
                                    .lineSpacing(4)
                                    .foregroundStyle(themeInk.opacity(0.82))
                                    .frame(maxWidth: .infinity, alignment: BookTextCleaner.isArabicHeavyText(c.sourceExcerpt) ? .trailing : .leading)
                                    .textSelection(.enabled)
                            }
                            .padding(11)
                            .background(themeInk.opacity(0.04))
                            .clipShape(RoundedRectangle(cornerRadius: 9))
                        }

                        guideCard(title: "一、本\(unitWord)细微精讲（讲了什么）", content: c.whatItSays, tint: accent, highlight: false)

                        // Key Points Card
                        VStack(alignment: .leading, spacing: 8) {
                            Text("二、必掌握的核心重点")
                                .font(.system(size: 13.8, weight: .bold, design: .serif))
                                .foregroundStyle(accent)
                            ForEach(Array(c.keyPoints.enumerated()), id: \.offset) { idx, pt in
                                HStack(alignment: .top, spacing: 8) {
                                    Text("\(idx + 1)")
                                        .font(.system(size: 10, weight: .bold))
                                        .foregroundStyle(.white)
                                        .frame(width: 18, height: 18)
                                        .background(accent)
                                        .clipShape(Circle())
                                        .padding(.top, 2)
                                    Text(pt)
                                        .font(.system(size: 12.5))
                                        .lineSpacing(4)
                                        .foregroundStyle(themeInk)
                                        .textSelection(.enabled)
                                }
                            }
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(accent.opacity(isDark ? 0.12 : 0.065))
                        .overlay(RoundedRectangle(cornerRadius: 11).stroke(accent.opacity(0.24), lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 11))

                        // Exam Must-Knows Card (每一页考试必考点与必背知识点!)
                        if !c.examMustKnows.isEmpty && !c.isFillerPage {
                            let examRed = Color(red: 0.76, green: 0.20, blue: 0.16)
                            VStack(alignment: .leading, spacing: 8) {
                                Text("三、本\(unitWord)考试必考点与必背知识点")
                                    .font(.system(size: 13.8, weight: .bold, design: .serif))
                                    .foregroundStyle(examRed)
                                ForEach(Array(c.examMustKnows.enumerated()), id: \.offset) { idx, ex in
                                    HStack(alignment: .top, spacing: 8) {
                                        Text("必考\(idx + 1)")
                                            .font(.system(size: 9.5, weight: .bold))
                                            .foregroundStyle(.white)
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 2)
                                            .background(examRed)
                                            .clipShape(Capsule())
                                            .padding(.top, 2)
                                        Text(ex)
                                            .font(.system(size: 12.4))
                                            .lineSpacing(4)
                                            .foregroundStyle(themeInk)
                                            .textSelection(.enabled)
                                    }
                                }
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(examRed.opacity(isDark ? 0.14 : 0.065))
                            .overlay(RoundedRectangle(cornerRadius: 11).stroke(examRed.opacity(0.28), lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 11))
                        }

                        // Arabic-Chinese Bilingual Preserved Original + Translation Card!
                        if !c.arabicChineseBilingual.isEmpty {
                            VStack(alignment: .leading, spacing: 10) {
                                Text("四、阿汉双语必背对照（保留需写出的阿语原文 + 汉语翻译）")
                                    .font(.system(size: 13.8, weight: .bold, design: .serif))
                                    .foregroundStyle(blueAccent)
                                ForEach(c.arabicChineseBilingual) { bi in
                                    VStack(alignment: .leading, spacing: 4) {
                                        let isAr = BookTextCleaner.containsArabic(bi.arabic)
                                        Text(bi.arabic)
                                            .font(.custom(isAr ? "Mishafi Gold" : "Songti SC", size: isAr ? 18 : 13))
                                            .foregroundStyle(themeInk)
                                            .frame(maxWidth: .infinity, alignment: isAr ? .trailing : .leading)
                                            .textSelection(.enabled)
                                        Text("译：\(bi.chinese)")
                                            .font(.system(size: 12.3))
                                            .lineSpacing(3.5)
                                            .foregroundStyle(themeInk.opacity(0.88))
                                            .textSelection(.enabled)
                                        if !bi.examNote.isEmpty {
                                            Text("考点提示：\(bi.examNote)")
                                                .font(.system(size: 10.8, weight: .medium))
                                                .foregroundStyle(blueAccent)
                                        }
                                    }
                                    .padding(10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(themeInk.opacity(isDark ? 0.06 : 0.035))
                                    .clipShape(RoundedRectangle(cornerRadius: 8))
                                }
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(blueAccent.opacity(isDark ? 0.12 : 0.055))
                            .overlay(RoundedRectangle(cornerRadius: 11).stroke(blueAccent.opacity(0.24), lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 11))
                        }

                        if !c.comparisons.isEmpty {
                            guideCard(title: "五、深度对比与辨析", content: c.comparisons, tint: blueAccent, highlight: true)
                        }
                        if !c.coreValues.isEmpty {
                            guideCard(title: "六、核心价值观与作者想传达的深意", content: c.coreValues, tint: accent, highlight: true)
                        }
                        if !c.keyTermsAndQuotes.isEmpty && c.keyTermsAndQuotes != "—" {
                            guideCard(title: "七、关键原词与金句精析", content: c.keyTermsAndQuotes, tint: accent, highlight: false)
                        }
                    }
                    .padding(22)
                }
            } else {
                VStack(spacing: 14) {
                    Spacer()
                    if isBusy {
                        ProgressView().controlSize(.regular)
                        Text(progressText.isEmpty ? "正在扫描并显微精讲第 \(unitIndex) \(unitWord)…" : progressText)
                            .font(.system(size: 13, design: .serif))
                            .foregroundStyle(themeInk)
                    } else {
                        Image(systemName: "doc.text.magnifyingglass")
                            .font(.system(size: 34))
                            .foregroundStyle(accent)
                        Text("第 \(unitIndex) \(unitWord) 尚未生成显微精讲")
                            .font(.system(size: 14.5, weight: .semibold, design: .serif))
                            .foregroundStyle(themeInk)
                        HStack(spacing: 10) {
                            Button("立即精讲第 \(unitIndex) \(unitWord)") {
                                onExplainSingleUnit(unitIndex)
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(accent)

                            Button("全书逐\(unitWord)扫描精讲") {
                                onStartFullScan(false)
                            }
                            .buttonStyle(.bordered)
                        }
                    }
                    Spacer()
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    private func guideCard(title: String, content: String, tint: Color, highlight: Bool) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            Text(title)
                .font(.system(size: 13.8, weight: .bold, design: .serif))
                .foregroundStyle(tint)
            CleanReadingProseView(
                text: content,
                themeInk: themeInk,
                themeMuted: themeMuted,
                accentColor: tint,
                compact: false
            )
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(highlight ? tint.opacity(isDark ? 0.13 : 0.07) : themeInk.opacity(isDark ? 0.05 : 0.03))
        .overlay(RoundedRectangle(cornerRadius: 11).stroke(highlight ? tint.opacity(0.25) : themeInk.opacity(0.08), lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 11))
    }
}

// MARK: - 5. Native EPUB Inline Figure Lightbox Overlay (Click Any Illustration to Zoom!)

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
