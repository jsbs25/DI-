import SwiftUI
import AppKit
import PDFKit
import AVFoundation
import Combine
import UniformTypeIdentifiers

// MARK: - Digital Library Models (Aligned with DI- server.ts & DigitalLibrary.tsx)

struct LibChapter: Identifiable, Codable, Hashable {
    let id: String
    let title: String
    let content: String
}

struct LibSourceStatus: Identifiable, Hashable {
    var id: String { source }
    let source: String
    let name: String
    let status: String // "ok" | "error" | "disabled" | "unsupported"
    let count: Int
    let reason: String?
}

struct LibAICitation: Codable, Hashable {
    let title: String
    let author: String
    let version: String
    let location: String
    let sourceUrl: String?
}

struct LibBookItem: Identifiable, Codable, Hashable {
    let id: String
    var title: String
    var author: String
    var category: String
    var format: String // "EPUB" | "PDF" | "TEXT"
    var summary: String
    var coverURL: String?
    var localCoverPath: String? = nil
    var pdfURL: String?
    var localPDFPath: String?
    var source: String = "earthone"
    var sourceName: String = "ONE 馆藏"
    var rightsClassification: String = "UNKNOWN"
    var rightsNote: String? = nil
    var licenseURL: String? = nil
    var availability: String? = nil
    var language: String = ""
    var year: String = ""
    var publisher: String? = nil
    var isbn: String? = nil
    var doi: String? = nil
    var externalURL: String? = nil
    var providerFullTextURL: String? = nil
    var textURL: String? = nil
    var epubURL: String? = nil
    var pageTitle: String? = nil
    var identifier: String? = nil
    var externalId: String? = nil
    var downloadLinksCount: Int = 0
    var canImport: Bool = false
    var isLocalImport: Bool = false
    var chapters: [LibChapter]
    var fullContent: String
}

struct LibConnector: Identifiable, Hashable {
    let id: String
    let name: String
    let enabled: Bool
}

struct LibAnnotation: Identifiable, Codable, Hashable {
    let id: String
    let bookId: String
    let bookTitle: String
    let chapterId: String?
    let selectedText: String
    let note: String
    let aiExplanation: String?
    let citation: LibAICitation?
    let colorHex: String
    let createdAt: Date
}

struct LibProgress: Codable {
    var pageIndex: Int
    var totalPages: Int
    var chapterIndex: Int
    var lastReadAt: Date
}

// MARK: - Complete Native Library Store (Cloud Sync + Local File Importer + Cover Cache)


struct LibraryAIChatTurn: Identifiable {
    let id = UUID().uuidString
    let role: String // "user" | "assistant"
    let modeBadge: String
    let excerpt: String
    let content: String
    var citation: LibAICitation? = nil
    var coverage: String = ""
    var notice: String = ""
    var noteSaved: Bool = false
    let timestamp: Date = Date()
}

enum LibraryDeepAction: String, CaseIterable, Identifiable {
    case explain = "精读解析"
    case bilingual = "双语对照"
    case chapterSummary = "章节导读"
    case podcast = "播客讲书"
    case mindMap = "思维导图"
    case socratic = "批判追问"
    case keyQuotes = "提取金句"
    case bookSynthesis = "整书脉络"

    var id: String { rawValue }
    var icon: String {
        switch self {
        case .explain: return "sparkles"
        case .bilingual: return "globe"
        case .chapterSummary: return "doc.text.magnifyingglass"
        case .podcast: return "headphones"
        case .mindMap: return "list.bullet.indent"
        case .socratic: return "bubble.left.and.exclamationmark.bubble.right"
        case .keyQuotes: return "quote.opening"
        case .bookSynthesis: return "point.3.connected.trianglepath.dotted"
        }
    }
}

@MainActor
final class EarthOneLibraryStore: ObservableObject {
    static let shared = EarthOneLibraryStore()

    static let discoverNav: [(String, String)] = [
        ("主页", "house"),
        ("全部书籍", "books.vertical"),
        ("全球检索", "globe"),
        ("管理馆藏", "slider.horizontal.3"),
    ]

    static let shelfNav: [(String, String)] = [
        ("正在阅读", "book"),
        ("背考卡", "rectangle.stack.badge.sparkles"),
        ("阅读清单", "list.bullet"),
        ("已读完", "checkmark.circle"),
        ("收藏", "bookmark"),
        ("本地导入", "tray.and.arrow.down"),
        ("笔记与划线", "highlighter"),
    ]

    static let categories: [(String, String)] = [
        ("all", "全部"),
        ("literature", "文学与艺术"),
        ("history", "历史与文明"),
        ("philosophy", "哲学与思想"),
        ("science", "科学与技术"),
        ("religion", "宗教与文化"),
        ("islamic_studies", "阿拉伯语文献"),
        ("education", "教育与语言"),
        ("computer_science", "计算与 AI"),
    ]

    static let allSourceIds: [(String, String)] = [
        ("openlibrary", "Open Library"),
        ("archive", "Internet Archive"),
        ("gutenberg", "Project Gutenberg"),
        ("googlebooks", "Google Books"),
        ("europeana", "Europeana"),
        ("wikisource", "Wikisource"),
        ("ar_wikisource", "阿拉伯语维基文库"),
        ("openalex", "OpenAlex"),
        ("crossref", "Crossref"),
        ("arxiv", "arXiv"),
        ("europepmc", "Europe PMC"),
        ("pmc", "PubMed Central"),
        ("pubmed", "PubMed"),
        ("shamela", "Shamela"),
    ]

    static let rightsLabels: [(String, String)] = [
        ("ALL", "全部权利状态"),
        ("PUBLIC_DOMAIN", "公共领域（来源声明）"),
        ("OPEN_LICENSE", "开放许可"),
        ("OPEN_ACCESS", "开放获取"),
        ("BORROWABLE", "可借阅（来源服务）"),
        ("PREVIEW_ONLY", "仅预览"),
        ("METADATA_ONLY", "仅元数据"),
        ("COPYRIGHT_RESTRICTED", "受版权限制"),
        ("UNKNOWN", "权利状态未知"),
    ]

    static let arabicPortals: [(String, String)] = [
        ("Waqfeya", "https://waqfeya.net/books"),
        ("Shamela", "https://shamela.ws/search"),
        ("Qatar Digital Library", "https://www.qdl.qa/en/search/site/"),
    ]

    static func rightsLabel(for code: String) -> String {
        rightsLabels.first(where: { $0.0 == code })?.1 ?? "权利状态未知"
    }

    static func sourceDisplayName(for code: String) -> String {
        allSourceIds.first(where: { $0.0 == code })?.1 ?? code
    }

    static func availabilityLabel(for code: String?) -> String {
        switch code ?? "" {
        case "official-source-only": return "仅官方来源页面"
        case "licensed-thumbnail-and-official-source": return "官方页面 · 许可缩略图"
        case "provider-preview": return "提供方预览"
        case "provider-full-view": return "提供方页面阅读"
        case "open-access-link": return "开放获取入口"
        case "provider-download": return "提供方访问入口"
        case "metadata-only": return "仅元数据"
        case "access-unknown": return "访问状态未知"
        case "verify-official-opds": return "需官方目录核验"
        default: return "官方来源访问"
        }
    }

    static func categoryLabel(for id: String) -> String {
        categories.first(where: { $0.0 == id })?.1 ?? id
    }

    // Navigation & Filters
    @Published var activeSection: String = "主页"
    @Published var activeCategory: String = "all"
    @Published var searchQuery: String = ""
    @Published var adminSearchQuery: String = ""
    @Published var isSearching: Bool = false
    @Published var isLoading: Bool = false
    @Published var isDropTargeted: Bool = false

    // Facets matching searchFilters.ts
    @Published var selectedSourceFilter: String = "ALL"
    @Published var selectedRightsFilter: String = "ALL"
    @Published var selectedLanguageFilter: String = "ALL"
    @Published var selectedYearFilter: String = "ALL"

    @Published var connectors: [LibConnector] = []
    @Published var sourceStatuses: [LibSourceStatus] = []
    @Published var ingestToast: String = ""
    @Published var ingestError: String = ""
    @Published var ingestingBookId: String? = nil

    // Data
    @Published var books: [LibBookItem] = []
    @Published var searchResults: [LibBookItem] = []
    @Published var localImportedBooks: [LibBookItem] = []
    @Published var shelfStatus: [String: String] = [:] // bookId -> "正在阅读"|"阅读清单"|"已读完"|"收藏"
    @Published var progressMap: [String: LibProgress] = [:]
    @Published var annotations: [LibAnnotation] = []

    // Reading Goal & Live Timer
    @Published var todayReadSeconds: Int = 0
    @Published var dailyGoalMinutes: Int = 30
    @Published var sessionReadSeconds: Int = 0

    // Detail, Edit & Reader State
    @Published var detailBook: LibBookItem? = nil
    @Published var editingBook: LibBookItem? = nil
    @Published var editTitle: String = ""
    @Published var editAuthor: String = ""
    @Published var editCategory: String = "literature"
    @Published var editYear: String = ""
    @Published var editLanguage: String = ""
    @Published var editSummary: String = ""

    func beginEditBook(_ book: LibBookItem) {
        editTitle = book.title
        editAuthor = book.author
        editCategory = book.category
        editYear = book.year
        editLanguage = book.language
        editSummary = book.summary
        editingBook = book
    }
    @Published var activeReaderBook: LibBookItem? = nil
    @Published var activeChapterIndex: Int = 0
    @Published var activePageIndex: Int = 0
    @Published var readerFontSize: CGFloat = 16.5
    @Published var readerLineSpacing: CGFloat = 9
    @Published var readerFontDesign: Int = 0 // 0=serif, 1=sans, 2=mono
    @Published var readerSurface: Int = 0 // 0=宣纸, 1=羊皮, 2=夜间, 3=专注
    @Published var readerTwoPage: Bool = true
    @Published var readerContinuousScroll: Bool = UserDefaults.standard.bool(forKey: "one_reader_continuous_scroll") {
        didSet { UserDefaults.standard.set(readerContinuousScroll, forKey: "one_reader_continuous_scroll") }
    }
    @Published var showTOC: Bool = false
    @Published var showAIPanel: Bool = false
    @Published var showTypographyPopover: Bool = false
    @Published var showNoteSheet: Bool = false
    @Published var showSmartDictSheet: Bool = false
    @Published var showFullTextSearchSheet: Bool = false
    let smartDictVM = LibrarySmartDictViewModel()
    let fullTextSearchVM = LibraryFullTextSearchViewModel()
    @Published var showTTSBar: Bool = false
    @Published var showReaderMenuPopover: Bool = false
    let cbzVM = LibraryCBZViewModel()
    @Published var noteDraft: String = ""
    @Published var highlightDraft: String = ""
    @Published var selectedPassage: String = ""
    @Published var replyLanguage: String = "zh"
    @Published var ttsRate: Float = 0.48
    @Published var readerAiAnswer: String = ""
    @Published var readerAiCitation: LibAICitation? = nil
    @Published var readerAiNotice: String = ""
    @Published var readerAiCoverage: String = ""
    @Published var readerAiBusy: Bool = false
    @Published var readerAiNoteSaved: Bool = false
    @Published var readerTranslateResult: String = ""
    @Published var readerTranslateBusy: Bool = false
    @Published var readerSideTab: Int = 0 // 0=AI 点读, 1=批注
    @Published var isSpeaking: Bool = false

    // Flagship Multi-Turn AI Companion, Voice & Siri Hub (v9.5.0)
    @Published var readerChatsByBook: [String: [LibraryAIChatTurn]] = [:]
    @Published var readerFollowUpInput: String = ""
    @Published var voiceAutoSpeakReply: Bool = false
    @Published var deepThinkingMode: Bool = true
    @Published var showScholarSheet: Bool = false
    @Published var scholarTurns: [LibraryAIChatTurn] = []
    @Published var scholarInput: String = ""
    @Published var scholarBusy: Bool = false
    @Published var showSiriSheet: Bool = false


    // PDFKit State + GitHub DI- Aligned AI 识字 / 规整文字模式 + 点击查单词状态
    @Published var pdfDocument: PDFDocument? = nil
    @Published var pdfCurrentPage: Int = 1
    @Published var pdfTotalPages: Int = 1
    @Published var pdfTwoUp: Bool = true
    @Published var pdfZoomFactor: CGFloat = 1.0
    @Published var pdfSelectedText: String = ""
    @Published var pdfSearchQuery: String = ""
    @Published var pdfSearchMatches: [PDFSelection] = []
    @Published var pdfSearchMatchIndex: Int = 0

    /// 0 = 规整文字模式（AI 识字 + 点词查词 + AI 精讲，与 GitHub 仓库 PdfReader2.tsx 一致），1 = 原版 PDF
    @Published var pdfDisplayMode: Int = 0
    @Published var pdfPageBlocks: [LibraryProseBlock] = []
    @Published var pdfPageText: String = ""
    @Published var pdfPageIsRTL: Bool = false
    @Published var pdfPageSource: String = ""
    @Published var pdfPageOcrBusy: Bool = false
    @Published var pdfPageOcrError: String = ""
    @Published var pdfBatchConverting: Bool = false
    @Published var pdfBatchProgressText: String = ""

    /// 全书库统一「点词即查」InstantWordCard 状态 + 划句浮条状态（PDF 规整文字 + 所有文本/EPUB 通用）
    @Published var tappedWord: String? = nil
    @Published var tappedWordContext: String = ""
    @Published var tappedWordResult: InstantWordLookupResult? = nil
    @Published var tappedWordLoading: Bool = false
    @Published var tappedWordFavorited: Bool = false
    @Published var floatingSelectionText: String = ""
    @Published var floatingSelectionContext: String = ""
    @Published var showWholeBookGuideSheet: Bool = false
    @Published var activeWholeBookGuide: WholeBookMasterGuide? = nil
    @Published var wholeBookGuideBusy: Bool = false
    @Published var wholeBookGuideProgress: String = ""
    @Published var selectedGuideUnitIndex: Int = 0 // 0 = Macro Overview & Trilingual Essence, 1...N = Page/Chapter #
    @Published var essenceLanguage: String = "zh"  // "zh" | "ar" | "en"
    @Published var activeBookEssence: WholeBookEssenceReport? = nil
    @Published var essenceBusy: Bool = false
    private var essenceTask: Task<Void, Never>? = nil
    @Published var selectedArabicFont: String = UserDefaults.standard.string(forKey: "one_lib_font_ar") ?? "Mishafi Gold" {
        didSet { UserDefaults.standard.set(selectedArabicFont, forKey: "one_lib_font_ar") }
    }
    @Published var selectedChineseFont: String = UserDefaults.standard.string(forKey: "one_lib_font_zh") ?? "Songti SC" {
        didSet { UserDefaults.standard.set(selectedChineseFont, forKey: "one_lib_font_zh") }
    }
    @Published var selectedEnglishFont: String = UserDefaults.standard.string(forKey: "one_lib_font_en") ?? "Baskerville" {
        didSet { UserDefaults.standard.set(selectedEnglishFont, forKey: "one_lib_font_en") }
    }
    @Published var paperFlipEnabled: Bool = {
        if UserDefaults.standard.object(forKey: "one_lib_paper_flip") == nil { return true }
        return UserDefaults.standard.bool(forKey: "one_lib_paper_flip")
    }() {
        didSet { UserDefaults.standard.set(paperFlipEnabled, forKey: "one_lib_paper_flip") }
    }
    @Published var paperFlipAngle: Double = 0
    @Published var showRoyalFontPopover: Bool = false

    // Pinnacle Reader v100: Bilingual Interlinear + Instant In-Book Search (⌘F) + Zen Reading Mode
    @Published var bilingualModeEnabled: Bool = false
    @Published var bilingualPairs: [BilingualInterlinearPair] = []
    @Published var bilingualBusy: Bool = false
    @Published var showInBookSearch: Bool = false
    @Published var inBookSearchQuery: String = ""
    @Published var inBookSearchResults: [InBookSearchMatch] = []
    @Published var readerZenMode: Bool = false
    private var bilingualTask: Task<Void, Never>? = nil

    func triggerPaperFlip(forward: Bool, isRTL: Bool) {
        guard paperFlipEnabled else { return }
        let dirSign: Double = (forward ? -1.0 : 1.0) * (isRTL ? -1.0 : 1.0)
        paperFlipAngle = dirSign * 34.0
        withAnimation(.interpolatingSpring(mass: 0.72, stiffness: 155, damping: 17)) {
            paperFlipAngle = 0
        }
    }

    func toggleBilingualInterlinearMode() {
        bilingualModeEnabled.toggle()
        if bilingualModeEnabled {
            loadBilingualForCurrentPage(forceRefresh: false)
        }
    }

    func loadBilingualForCurrentPage(forceRefresh: Bool = false) {
        guard let book = activeReaderBook else { return }
        let rawText: String
        let pageKey: String
        if book.format == "PDF" {
            rawText = pdfPageText
            pageKey = "\(book.id)::pdf_p\(pdfCurrentPage)::\(replyLanguage)"
        } else {
            let dynChars = max(220, min(420, Int(Double(390) * (17.0 / max(13.0, Double(readerFontSize))))))
            let allPages = pages(for: currentChapterText(for: book), charsPerPage: dynChars)
            let idx = min(max(0, activePageIndex), max(0, allPages.count - 1))
            rawText = allPages.isEmpty ? currentChapterText(for: book) : allPages[idx]
            pageKey = "\(book.id)::ch\(activeChapterIndex)_p\(idx)::\(replyLanguage)"
        }
        guard !rawText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            bilingualPairs = []
            return
        }
        if !forceRefresh, let cached = LibraryBilingualInterlinearEngine.shared.cachedPairs(for: pageKey) {
            bilingualPairs = cached
            bilingualBusy = false
            return
        }
        bilingualTask?.cancel()
        bilingualBusy = true
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")
        let origin = baseURL
        let bTitle = book.title
        let targetLang = replyLanguage
        let actualKey = forceRefresh ? "\(pageKey)::r\(Int(Date().timeIntervalSince1970))" : pageKey
        bilingualTask = Task { [weak self] in
            let pairs = await LibraryBilingualInterlinearEngine.shared.translatePageInterlinear(
                pageKey: actualKey,
                rawText: rawText,
                bookTitle: bTitle,
                targetLang: targetLang,
                baseURL: origin,
                authToken: token
            )
            guard !Task.isCancelled else { return }
            await MainActor.run {
                guard let self else { return }
                self.bilingualPairs = pairs
                self.bilingualBusy = false
            }
        }
    }

    func runInBookSearch() {
        guard let book = activeReaderBook else {
            inBookSearchResults = []
            return
        }
        inBookSearchResults = LibraryInBookSearchEngine.search(
            query: inBookSearchQuery,
            book: book,
            pdfDocument: pdfDocument
        )
    }

    func jumpToInBookMatch(_ hit: InBookSearchMatch) {
        if hit.isPDF {
            goToPdfPage(hit.locationIndex)
        } else {
            activeChapterIndex = hit.locationIndex
            activePageIndex = 0
            if bilingualModeEnabled { loadBilingualForCurrentPage(forceRefresh: false) }
        }
        showInBookSearch = false
    }
    @Published var lightboxImagePath: String? = nil
    @Published var lightboxCaption: String = ""
    private var pdfOcrTask: Task<Void, Never>? = nil
    private var wordLookupTask: Task<Void, Never>? = nil
    private var wholeBookGuideTask: Task<Void, Never>? = nil

    static let replyLanguageOptions: [(String, String)] = [
        ("zh", "中文"),
        ("en", "English"),
        ("ar", "العربية"),
        ("es", "Español"),
        ("fr", "Français"),
        ("ru", "Русский"),
        ("de", "Deutsch"),
        ("it", "Italiano"),
        ("pt", "Português"),
        ("ja", "日本語"),
    ]

    static func speechLocale(for code: String) -> String {
        switch code.lowercased() {
        case "zh", "zh-cn", "zh-hans": return "zh-CN"
        case "ar", "ar-sa": return "ar-SA"
        case "es", "es-es": return "es-ES"
        case "fr", "fr-fr": return "fr-FR"
        case "ru", "ru-ru": return "ru-RU"
        case "de", "de-de": return "de-DE"
        case "it", "it-it": return "it-IT"
        case "pt", "pt-pt": return "pt-PT"
        case "ja", "ja-jp": return "ja-JP"
        default: return "en-US"
        }
    }

    private let speechSynth = AVSpeechSynthesizer()
    private var readingTimer: AnyCancellable?
    let baseURL: String
    private var coverMemoryCache: [String: NSImage] = [:]

    private let importsDir: URL = {
        let base = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/library-imports", isDirectory: true)
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        return base
    }()

    private let coversDir: URL = {
        let base = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/library-covers", isDirectory: true)
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        return base
    }()

    init() {
        self.baseURL = "https://\(JarvisConfig.loadCloudHost())"
        loadLocalState()
        Task { await refreshLibrary() }
    }

    // MARK: - Networking

    private func makeRequest(path: String, method: String = "GET", jsonBody: [String: Any]? = nil) -> URLRequest? {
        guard let url = URL(string: baseURL + path) else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 25
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token"); if !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body = jsonBody {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        return req
    }

    // MARK: - Local Persistence

    private func loadLocalState() {
        let d = UserDefaults.standard
        if let data = d.data(forKey: "one_lib_local_imports_v2"),
           let list = try? JSONDecoder().decode([LibBookItem].self, from: data) {
            localImportedBooks = list
        } else if let legacy = d.data(forKey: "one_lib_local_pdfs"),
                  let list = try? JSONDecoder().decode([LibBookItem].self, from: legacy) {
            localImportedBooks = list.map { var b = $0; b.isLocalImport = true; return b }
        }
        if let data = d.data(forKey: "one_lib_shelf"),
           let map = try? JSONDecoder().decode([String: String].self, from: data) {
            shelfStatus = map
        }
        if let data = d.data(forKey: "one_lib_progress"),
           let map = try? JSONDecoder().decode([String: LibProgress].self, from: data) {
            progressMap = map
        }
        if let data = d.data(forKey: "one_lib_annotations"),
           let list = try? JSONDecoder().decode([LibAnnotation].self, from: data) {
            annotations = list
        }
        todayReadSeconds = d.integer(forKey: "one_lib_today_secs")
        let goal = d.integer(forKey: "one_lib_goal_mins")
        if goal >= 5 { dailyGoalMinutes = goal }
    }

    private func saveLocalState() {
        let d = UserDefaults.standard
        if let data = try? JSONEncoder().encode(localImportedBooks) { d.set(data, forKey: "one_lib_local_imports_v2") }
        if let data = try? JSONEncoder().encode(shelfStatus) { d.set(data, forKey: "one_lib_shelf") }
        if let data = try? JSONEncoder().encode(progressMap) { d.set(data, forKey: "one_lib_progress") }
        if let data = try? JSONEncoder().encode(annotations) { d.set(data, forKey: "one_lib_annotations") }
        d.set(todayReadSeconds, forKey: "one_lib_today_secs")
        d.set(dailyGoalMinutes, forKey: "one_lib_goal_mins")
    }

    // MARK: - Local Cover Image Loader (Cached)

    func localCoverImage(for book: LibBookItem) -> NSImage? {
        if let cached = coverMemoryCache[book.id] { return cached }
        if let p = book.localCoverPath, FileManager.default.fileExists(atPath: p),
           let img = NSImage(contentsOfFile: p) {
            coverMemoryCache[book.id] = img
            return img
        }
        let defaultCover = coversDir.appendingPathComponent("\(safeFileId(book.id)).png")
        if FileManager.default.fileExists(atPath: defaultCover.path),
           let img = NSImage(contentsOfFile: defaultCover.path) {
            coverMemoryCache[book.id] = img
            return img
        }
        return nil
    }

    private func safeFileId(_ raw: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        return raw.unicodeScalars.map { allowed.contains($0) ? Character($0) : "_" }.map(String.init).joined()
    }

    private func savePNG(_ image: NSImage, for bookId: String) -> String? {
        guard let tiff = image.tiffRepresentation,
              let rep = NSBitmapImageRep(data: tiff),
              let png = rep.representation(using: .png, properties: [:]) else { return nil }
        let dst = coversDir.appendingPathComponent("\(safeFileId(bookId)).png")
        do {
            try png.write(to: dst, options: .atomic)
            coverMemoryCache[bookId] = image
            return dst.path
        } catch {
            return nil
        }
    }

    // MARK: - Cloud Library Refresh

    func refreshLibrary() async {
        isLoading = true
        defer { isLoading = false }

        if let cReq = makeRequest(path: "/api/library/connectors"),
           let (cData, _) = try? await URLSession.shared.data(for: cReq),
           let cJson = try? JSONSerialization.jsonObject(with: cData) as? [String: Any],
           let arr = cJson["connectors"] as? [[String: Any]] {
            connectors = arr.compactMap { row in
                guard let id = row["id"] as? String else { return nil }
                return LibConnector(
                    id: id,
                    name: (row["name"] as? String) ?? Self.sourceDisplayName(for: id),
                    enabled: (row["enabled"] as? Bool) ?? true
                )
            }
        }

        if let req = makeRequest(path: "/api/library/books"),
           let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let arr = json["books"] as? [[String: Any]] {
            let parsed = arr.compactMap { Self.parseBook($0) }
            if !parsed.isEmpty {
                books = parsed
            }
        }

        if let req = makeRequest(path: "/api/library/shelf"),
           let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let items = json["items"] as? [[String: Any]] {
            for item in items {
                guard let bid = item["bookId"] as? String,
                      let st = item["status"] as? String else { continue }
                switch st {
                case "reading": shelfStatus[bid] = "正在阅读"
                case "finished": shelfStatus[bid] = "已读完"
                case "want_to_read": shelfStatus[bid] = "阅读清单"
                case "favorite": shelfStatus[bid] = "收藏"
                default: break
                }
            }
            saveLocalState()
        }
    }

    // MARK: - Global 14-Connector Search

    func performSearch() async {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else {
            searchResults = []
            sourceStatuses = []
            return
        }
        isSearching = true
        ingestError = ""
        selectedSourceFilter = "ALL"
        selectedRightsFilter = "ALL"
        selectedLanguageFilter = "ALL"
        selectedYearFilter = "ALL"
        defer { isSearching = false }

        let enc = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q
        guard let req = makeRequest(path: "/api/library/search?q=\(enc)") else { return }
        do {
            let (data, _) = try await URLSession.shared.data(for: req)
            guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                ingestError = "检索返回格式异常"
                return
            }
            if let srcArr = json["sources"] as? [[String: Any]] {
                sourceStatuses = srcArr.compactMap { row in
                    guard let s = row["source"] as? String else { return nil }
                    return LibSourceStatus(
                        source: s,
                        name: (row["name"] as? String) ?? Self.sourceDisplayName(for: s),
                        status: (row["status"] as? String) ?? "error",
                        count: (row["count"] as? Int) ?? 0,
                        reason: row["reason"] as? String
                    )
                }
            }
            if let arr = json["results"] as? [[String: Any]] {
                searchResults = arr.compactMap { Self.parseBook($0) }
                if searchResults.isEmpty {
                    ingestError = "未找到匹配的全球馆藏，请尝试其他书名、作者、ISBN 或 DOI。"
                }
            } else {
                ingestError = (json["error"] as? String) ?? "在线检索失败，请稍后重试。"
            }
        } catch {
            ingestError = "检索异常：\(error.localizedDescription)"
        }
    }

    // MARK: - Facet Options (Aligned with searchFilters.ts)

    var searchSourceFacets: [(String, String, Int)] {
        var counts: [String: (String, Int)] = [:]
        for r in searchResults {
            let name = r.sourceName.isEmpty ? Self.sourceDisplayName(for: r.source) : r.sourceName
            let cur = counts[r.source] ?? (name, 0)
            counts[r.source] = (cur.0, cur.1 + 1)
        }
        return counts.map { ($0.key, $0.value.0, $0.value.1) }.sorted { $0.1 < $1.1 }
    }

    var searchLanguageFacets: [(String, String, Int)] {
        var counts: [String: Int] = [:]
        for r in searchResults {
            let key = normalizedFacet(r.language)
            counts[key, default: 0] += 1
        }
        return counts.map { ($0.key, $0.key == "__unknown__" ? "语言未知" : $0.key.uppercased(), $0.value) }
            .sorted { a, b in
                if a.0 == "__unknown__" { return false }
                if b.0 == "__unknown__" { return true }
                return a.1 < b.1
            }
    }

    var searchYearFacets: [(String, String, Int)] {
        var counts: [String: Int] = [:]
        for r in searchResults {
            let key = normalizedFacet(r.year)
            counts[key, default: 0] += 1
        }
        return counts.map { ($0.key, $0.key == "__unknown__" ? "年份未知" : $0.key, $0.value) }
            .sorted { a, b in
                if a.0 == "__unknown__" { return false }
                if b.0 == "__unknown__" { return true }
                return a.1 > b.1
            }
    }

    var searchRightsFacets: [(String, String, Int)] {
        var counts: [String: Int] = [:]
        for r in searchResults {
            let key = Self.rightsLabels.contains(where: { $0.0 == r.rightsClassification }) ? r.rightsClassification : "UNKNOWN"
            counts[key, default: 0] += 1
        }
        return Self.rightsLabels.filter { $0.0 != "ALL" && counts[$0.0] != nil }
            .map { ($0.0, $0.1, counts[$0.0] ?? 0) }
    }

    private func normalizedFacet(_ raw: String) -> String {
        let t = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if t.isEmpty || t == "und" || t == "unknown" { return "__unknown__" }
        return t
    }

    var filteredSearchResults: [LibBookItem] {
        searchResults.filter { b in
            let sOK = selectedSourceFilter == "ALL" || b.source == selectedSourceFilter
            let rOK = selectedRightsFilter == "ALL" || b.rightsClassification == selectedRightsFilter
            let lOK = selectedLanguageFilter == "ALL" || normalizedFacet(b.language) == selectedLanguageFilter
            let yOK = selectedYearFilter == "ALL" || normalizedFacet(b.year) == selectedYearFilter
            return sOK && rOK && lOK && yOK
        }
    }

    // MARK: - Shelf & Admin CRUD

    func setStatus(bookId: String, status: String?) {
        guard let status else {
            shelfStatus.removeValue(forKey: bookId)
            saveLocalState()
            Task {
                if let req = makeRequest(path: "/api/library/shelf/\(bookId)", method: "DELETE") {
                    _ = try? await URLSession.shared.data(for: req)
                }
            }
            return
        }
        shelfStatus[bookId] = status
        saveLocalState()
        let apiStatus: String = {
            switch status {
            case "正在阅读": return "reading"
            case "已读完": return "finished"
            case "收藏": return "favorite"
            default: return "want_to_read"
            }
        }()
        Task {
            if let req = makeRequest(path: "/api/library/shelf", method: "POST", jsonBody: ["bookId": bookId, "status": apiStatus]) {
                _ = try? await URLSession.shared.data(for: req)
            }
        }
    }

    func updateBookMetadata(_ updated: LibBookItem) async {
        if let idx = localImportedBooks.firstIndex(where: { $0.id == updated.id }) {
            localImportedBooks[idx] = updated
            saveLocalState()
            editingBook = nil
            toast("已更新本地书籍信息")
            return
        }
        var body: [String: Any] = [
            "title": updated.title,
            "author": updated.author,
            "category": updated.category,
            "language": updated.language,
            "year": updated.year,
            "description": updated.summary
        ]
        if let p = updated.publisher { body["publisher"] = p }
        if let isbn = updated.isbn { body["isbn"] = isbn }
        if let cov = updated.coverURL { body["coverImage"] = cov }
        if let req = makeRequest(path: "/api/library/books/\(updated.id)", method: "PUT", jsonBody: body),
           let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let bookDict = json["book"] as? [String: Any],
           let serverBook = Self.parseBook(bookDict) {
            if let idx = books.firstIndex(where: { $0.id == updated.id }) {
                books[idx] = serverBook
            }
            toast("已保存元数据更改")
        } else {
            if let idx = books.firstIndex(where: { $0.id == updated.id }) {
                books[idx] = updated
            }
            toast("已本地更新（云端需管理员权限）")
        }
        editingBook = nil
    }

    func deleteBook(_ book: LibBookItem) async {
        if book.isLocalImport || localImportedBooks.contains(where: { $0.id == book.id }) {
            localImportedBooks.removeAll { $0.id == book.id }
            shelfStatus.removeValue(forKey: book.id)
            saveLocalState()
            toast("已移除《\(book.title)》")
            return
        }
        if let req = makeRequest(path: "/api/library/books/\(book.id)", method: "DELETE"),
           let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           (json["success"] as? Bool) == true {
            books.removeAll { $0.id == book.id }
            shelfStatus.removeValue(forKey: book.id)
            saveLocalState()
            toast("已删除《\(book.title)》")
        } else {
            toast("删除失败（需管理员权限）")
        }
    }

    func toast(_ message: String) {
        ingestToast = message
        Task {
            try? await Task.sleep(nanoseconds: 2_600_000_000)
            if ingestToast == message { ingestToast = "" }
        }
    }

    // MARK: - External File Import (PDF / EPUB / TXT / MD + Auto Cover Extraction!)

    func openImportPanel() {
        let panel = NSOpenPanel()
        var types: [UTType] = [.pdf, .plainText]
        if let epub = UTType(filenameExtension: "epub") { types.append(epub) }
        if let md = UTType(filenameExtension: "md") { types.append(md) }
        panel.allowedContentTypes = types
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.prompt = "导入到图书馆"
        panel.message = "支持导入本地 PDF、EPUB、TXT、Markdown 电子书（自动提取封面与章节）"
        guard panel.runModal() == .OK else { return }
        importFiles(urls: panel.urls)
    }

    func importFiles(urls: [URL]) {
        var importedCount = 0
        var lastItem: LibBookItem?
        for url in urls {
            let ext = url.pathExtension.lowercased()
            let secured = url.startAccessingSecurityScopedResource()
            defer { if secured { url.stopAccessingSecurityScopedResource() } }

            switch ext {
            case "pdf":
                if let item = importPDFFile(url) {
                    upsertLocalBook(item)
                    lastItem = item
                    importedCount += 1
                }
            case "epub":
                if let item = importEPUBFile(url) {
                    upsertLocalBook(item)
                    lastItem = item
                    importedCount += 1
                }
            case "txt", "md", "markdown":
                if let item = importTextFile(url) {
                    upsertLocalBook(item)
                    lastItem = item
                    importedCount += 1
                }
            default:
                break
            }
        }
        if importedCount > 0 {
            saveLocalState()
            activeSection = "本地导入"
            toast("已导入 \(importedCount) 本书籍")
            if importedCount == 1, let single = lastItem {
                openBook(single)
            }
        } else {
            toast("未导入文件：请选择 PDF、EPUB、TXT 或 MD")
        }
    }

    private func upsertLocalBook(_ item: LibBookItem) {
        localImportedBooks.removeAll { $0.id == item.id }
        localImportedBooks.insert(item, at: 0)
        if shelfStatus[item.id] == nil {
            shelfStatus[item.id] = "阅读清单"
        }
    }

    private func copyIntoImports(_ url: URL, bookId: String) -> URL {
        let dst = importsDir.appendingPathComponent("\(safeFileId(bookId)).\(url.pathExtension.lowercased())")
        try? FileManager.default.removeItem(at: dst)
        if (try? FileManager.default.copyItem(at: url, to: dst)) != nil {
            return dst
        }
        return url
    }

    private func importPDFFile(_ url: URL) -> LibBookItem? {
        let id = "local-pdf-\(abs(url.lastPathComponent.hashValue))"
        let copied = copyIntoImports(url, bookId: id)
        let doc = PDFDocument(url: copied)
        let attrs = doc?.documentAttributes
        let docTitle = (attrs?[PDFDocumentAttribute.titleAttribute] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let docAuthor = (attrs?[PDFDocumentAttribute.authorAttribute] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let title = (docTitle?.isEmpty == false ? docTitle! : url.deletingPathExtension().lastPathComponent)
        let author = (docAuthor?.isEmpty == false ? docAuthor! : "本地导入 PDF")
        let pagesCount = doc?.pageCount ?? 0

        // Auto-extract real Page 1 cover thumbnail!
        var coverPath: String? = nil
        if let firstPage = doc?.page(at: 0) {
            let thumb = firstPage.thumbnail(of: NSSize(width: 480, height: 720), for: .mediaBox)
            coverPath = savePNG(thumb, for: id)
        }

        return LibBookItem(
            id: id,
            title: title,
            author: author,
            category: "education",
            format: "PDF",
            summary: "本地导入 PDF · 共 \(pagesCount) 页",
            coverURL: nil,
            localCoverPath: coverPath,
            pdfURL: nil,
            localPDFPath: copied.path,
            source: "local",
            sourceName: "本地导入",
            rightsClassification: "UNKNOWN",
            language: "",
            year: "",
            isLocalImport: true,
            chapters: [],
            fullContent: ""
        )
    }

    private func importTextFile(_ url: URL) -> LibBookItem? {
        guard let raw = (try? String(contentsOf: url, encoding: .utf8)) ?? (try? String(contentsOf: url, encoding: .utf16)) else {
            return nil
        }
        let cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { return nil }
        let id = "local-txt-\(abs(url.lastPathComponent.hashValue))"
        let title = url.deletingPathExtension().lastPathComponent
        let chapters = Self.splitTextIntoChapters(cleaned)
        return LibBookItem(
            id: id,
            title: title,
            author: "本地导入文本",
            category: "literature",
            format: "TEXT",
            summary: "本地导入 · 共 \(chapters.count) 章 · \(cleaned.count) 字",
            coverURL: nil,
            localCoverPath: nil,
            pdfURL: nil,
            localPDFPath: nil,
            source: "local",
            sourceName: "本地导入",
            rightsClassification: "UNKNOWN",
            language: "",
            year: "",
            isLocalImport: true,
            chapters: chapters,
            fullContent: cleaned
        )
    }

    func importEPUBFileForVerification(_ url: URL) -> LibBookItem? {
        importEPUBFile(url)
    }

    private func importEPUBFile(_ url: URL) -> LibBookItem? {
        let id = "local-epub-\(abs(url.lastPathComponent.hashValue))"
        let copied = copyIntoImports(url, bookId: id)
        let extractDir = importsDir.appendingPathComponent("epub-\(safeFileId(id))", isDirectory: true)
        try? FileManager.default.removeItem(at: extractDir)
        try? FileManager.default.createDirectory(at: extractDir, withIntermediateDirectories: true)

        let unzipRes = MacNativeController.runProcessWithTimeout(
            executable: "/usr/bin/unzip",
            arguments: ["-qq", "-o", copied.path, "-d", extractDir.path],
            timeoutSec: 20.0
        )
        guard unzipRes.ok else { return nil }

        // Locate OPF metadata file from META-INF/container.xml
        let fm = FileManager.default
        var opfURL: URL? = nil
        let containerURL = extractDir.appendingPathComponent("META-INF/container.xml")
        if let containerXML = try? String(contentsOf: containerURL, encoding: .utf8),
           let range = containerXML.range(of: #"full-path="([^"]+)""#, options: .regularExpression) {
            let attr = String(containerXML[range])
            let rel = attr.replacingOccurrences(of: "full-path=\"", with: "").replacingOccurrences(of: "\"", with: "")
            let candidate = extractDir.appendingPathComponent(rel)
            if fm.fileExists(atPath: candidate.path) { opfURL = candidate }
        }
        if opfURL == nil, let en = fm.enumerator(at: extractDir, includingPropertiesForKeys: nil) {
            for case let f as URL in en where f.pathExtension.lowercased() == "opf" {
                opfURL = f; break
            }
        }

        var title = url.deletingPathExtension().lastPathComponent
        var author = "本地导入 EPUB"
        var coverPath: String? = nil
        var chapters: [LibChapter] = []

        if let opf = opfURL, let opfXML = try? String(contentsOf: opf, encoding: .utf8) {
            let baseDir = opf.deletingLastPathComponent()
            if let t = Self.firstRegexGroup(#"<dc:title[^>]*>([^<]+)</dc:title>"#, in: opfXML) {
                title = Self.decodeHTML(t)
            }
            if let a = Self.firstRegexGroup(#"<dc:creator[^>]*>([^<]+)</dc:creator>"#, in: opfXML) {
                author = Self.decodeHTML(a)
            }

            // Try to locate real cover image inside EPUB
            let imageFiles: [URL] = {
                guard let en = fm.enumerator(at: baseDir, includingPropertiesForKeys: nil) else { return [] }
                var out: [URL] = []
                for case let f as URL in en {
                    let ext = f.pathExtension.lowercased()
                    if ["jpg", "jpeg", "png", "webp"].contains(ext) { out.append(f) }
                }
                return out
            }()
            if let coverURL = imageFiles.first(where: { $0.lastPathComponent.lowercased().contains("cover") }) ?? imageFiles.first,
               let img = NSImage(contentsOf: coverURL) {
                coverPath = savePNG(img, for: id)
            }

            // Build filename -> URL lookup for all EPUB image assets (handles relative paths & flat fallbacks)
            var imageLookupByName: [String: URL] = [:]
            for imgURL in imageFiles {
                imageLookupByName[imgURL.lastPathComponent.lowercased()] = imgURL
            }

            // Parse OPF <manifest> and <spine> for true publisher reading order (all chapters, not capped at 40!)
            var manifestHrefById: [String: String] = [:]
            if let itemRx = try? NSRegularExpression(pattern: #"<item\b([^>]+)/?>"#, options: [.caseInsensitive]) {
                let nsOpf = opfXML as NSString
                for m in itemRx.matches(in: opfXML, range: NSRange(location: 0, length: nsOpf.length)) {
                    let attrs = nsOpf.substring(with: m.range(at: 1))
                    if let itemId = Self.firstRegexGroup(#"id\s*=\s*["']([^"']+)["']"#, in: attrs),
                       let href = Self.firstRegexGroup(#"href\s*=\s*["']([^"']+)["']"#, in: attrs) {
                        manifestHrefById[itemId] = href.removingPercentEncoding ?? href
                    }
                }
            }
            var orderedHtmlFiles: [URL] = []
            var seenPaths = Set<String>()
            if let spineRx = try? NSRegularExpression(pattern: #"<itemref\b[^>]*idref\s*=\s*["']([^"']+)["'][^>]*>"#, options: [.caseInsensitive]) {
                let nsOpf = opfXML as NSString
                for m in spineRx.matches(in: opfXML, range: NSRange(location: 0, length: nsOpf.length)) {
                    let idref = nsOpf.substring(with: m.range(at: 1))
                    if let rel = manifestHrefById[idref] {
                        let resolved = baseDir.appendingPathComponent(rel).standardizedFileURL
                        let ext = resolved.pathExtension.lowercased()
                        if ["xhtml", "html", "htm"].contains(ext), fm.fileExists(atPath: resolved.path), !seenPaths.contains(resolved.path) {
                            orderedHtmlFiles.append(resolved)
                            seenPaths.insert(resolved.path)
                        }
                    }
                }
            }
            // Fallback: append any remaining HTML files if spine was incomplete
            if orderedHtmlFiles.isEmpty {
                var fallbackFiles: [URL] = []
                if let en = fm.enumerator(at: baseDir, includingPropertiesForKeys: nil) {
                    for case let f as URL in en {
                        let ext = f.pathExtension.lowercased()
                        if ["xhtml", "html", "htm"].contains(ext) { fallbackFiles.append(f) }
                    }
                }
                fallbackFiles.sort { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
                orderedHtmlFiles = fallbackFiles
            }

            for (idx, hf) in orderedHtmlFiles.prefix(240).enumerated() {
                guard let html = try? String(contentsOf: hf, encoding: .utf8) else { continue }
                let text = Self.stripHTMLToParagraphs(html, baseDirectory: hf.deletingLastPathComponent(), imageLookup: imageLookupByName)
                let hasFigure = text.contains("[[ONE_FIG:")
                if text.count < 40 && !hasFigure { continue }
                let chTitle = Self.firstRegexGroup(#"<h[1-3][^>]*>(.*?)</h[1-3]>"#, in: html)
                    .map { Self.stripHTMLToParagraphs($0) }
                    .flatMap { $0.isEmpty ? nil : $0 } ?? (hasFigure && text.count < 120 ? "插图页 \(idx + 1)" : "第 \(chapters.count + 1) 节")
                chapters.append(LibChapter(id: "epub-ch-\(chapters.count + 1)", title: String(chTitle.prefix(48)), content: text))
            }
        }

        let full = chapters.map { $0.content }.joined(separator: "\n\n")
        let figCount = full.components(separatedBy: "[[ONE_FIG:").count - 1
        let figSuffix = figCount > 0 ? " · 含 \(figCount) 张插图" : ""
        return LibBookItem(
            id: id,
            title: title,
            author: author,
            category: "literature",
            format: "EPUB",
            summary: chapters.isEmpty ? "本地导入 EPUB（未能解析文本章节）" : "本地导入 EPUB · 共 \(chapters.count) 章\(figSuffix)",
            coverURL: nil,
            localCoverPath: coverPath,
            pdfURL: nil,
            localPDFPath: nil,
            source: "local",
            sourceName: "本地导入",
            rightsClassification: "UNKNOWN",
            language: "",
            year: "",
            isLocalImport: true,
            chapters: chapters,
            fullContent: full
        )
    }

    // MARK: - Reader Open / Close / Timer

    func openBook(_ book: LibBookItem, chapterIndex: Int? = nil) {
        stopReadAloud()
        readerAiAnswer = ""
        readerAiCitation = nil
        readerAiNotice = ""
        activeReaderBook = book
        activeWholeBookGuide = LibraryWholeBookScholarEngine.shared.loadGuide(for: book.id)
        lightboxImagePath = nil
        if shelfStatus[book.id] == nil {
            setStatus(bookId: book.id, status: "正在阅读")
        }

        // Auto-rehydrate inline illustrations for already-imported local EPUBs whose chapters predate [[ONE_FIG:]] support!
        if book.format.uppercased() == "EPUB" && !book.fullContent.contains("[[ONE_FIG:") {
            let epubFile = importsDir.appendingPathComponent("\(safeFileId(book.id)).epub")
            if FileManager.default.fileExists(atPath: epubFile.path),
               let rehydrated = importEPUBFile(epubFile),
               !rehydrated.chapters.isEmpty,
               rehydrated.fullContent.contains("[[ONE_FIG:") {
                var merged = book
                merged.chapters = rehydrated.chapters
                merged.fullContent = rehydrated.fullContent
                merged.summary = rehydrated.summary
                if merged.localCoverPath == nil { merged.localCoverPath = rehydrated.localCoverPath }
                upsertLocalBook(merged)
                activeReaderBook = merged
            }
        }

        if book.format == "PDF" {
            tappedWord = nil
            tappedWordResult = nil
            floatingSelectionText = ""
            pdfPageBlocks = []
            pdfPageText = ""
            pdfPageOcrError = ""
            pdfDisplayMode = 0
            if let localPath = book.localPDFPath, FileManager.default.fileExists(atPath: localPath) {
                pdfDocument = PDFDocument(url: URL(fileURLWithPath: localPath))
                pdfTotalPages = max(1, pdfDocument?.pageCount ?? 1)
                pdfCurrentPage = max(1, min(pdfTotalPages, (progressMap[book.id]?.pageIndex ?? 0) + 1))
                loadCurrentPdfPageText(forceOCR: false)
            } else if let remote = book.pdfURL, let url = URL(string: remote) {
                pdfDocument = nil
                Task {
                    if let (data, _) = try? await URLSession.shared.data(from: url),
                       let doc = PDFDocument(data: data) {
                        self.pdfDocument = doc
                        self.pdfTotalPages = max(1, doc.pageCount)
                        self.pdfCurrentPage = max(1, min(doc.pageCount, (self.progressMap[book.id]?.pageIndex ?? 0) + 1))
                        self.loadCurrentPdfPageText(forceOCR: false)
                    }
                }
            }
            startReadingTimer()
            return
        }

        pdfDocument = nil
        let saved = progressMap[book.id]
        activeChapterIndex = chapterIndex ?? min(max(0, saved?.chapterIndex ?? 0), max(0, book.chapters.count - 1))
        activePageIndex = max(0, saved?.pageIndex ?? 0)
        startReadingTimer()

        selectedPassage = ""
        readerTranslateResult = ""
        readerAiNoteSaved = false
        readerAiCoverage = ""
        pdfSelectedText = ""
        pdfSearchQuery = ""
        pdfSearchMatches = []
        showAIPanel = false

        if !book.id.hasPrefix("local-") {
            Task {
                if let req = makeRequest(path: "/api/library/books/\(book.id)"),
                   let (data, _) = try? await URLSession.shared.data(for: req),
                   let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    if let bookDict = json["book"] as? [String: Any],
                       let full = Self.parseBook(bookDict) {
                        if let idx = books.firstIndex(where: { $0.id == book.id }) { books[idx] = full }
                        if self.activeReaderBook?.id == book.id { self.activeReaderBook = full }
                    }
                    if let annArr = json["annotations"] as? [[String: Any]] {
                        let existingIds = Set(self.annotations.map(\.id))
                        for a in annArr {
                            guard let aid = a["id"] as? String,
                                  !existingIds.contains(aid),
                                  let sel = a["selectedText"] as? String else { continue }
                            var cit: LibAICitation? = nil
                            if let c = a["citation"] as? [String: Any],
                               let ct = c["title"] as? String,
                               let ca = c["author"] as? String {
                                cit = LibAICitation(
                                    title: ct,
                                    author: ca,
                                    version: (c["version"] as? String) ?? "",
                                    location: (c["location"] as? String) ?? "",
                                    sourceUrl: c["sourceUrl"] as? String
                                )
                            }
                            self.annotations.insert(LibAnnotation(
                                id: aid,
                                bookId: book.id,
                                bookTitle: book.title,
                                chapterId: a["chapterId"] as? String,
                                selectedText: sel,
                                note: (a["note"] as? String) ?? "",
                                aiExplanation: a["aiExplanation"] as? String,
                                citation: cit,
                                colorHex: "#F5E8BD",
                                createdAt: Date()
                            ), at: 0)
                        }
                    }
                }
            }
        }
    }

    func closeReader() {
        stopReadAloud()
        stopReadingTimer()
        pdfOcrTask?.cancel()
        wordLookupTask?.cancel()
        wholeBookGuideTask?.cancel()
        if let book = activeReaderBook, book.format == "PDF" {
            updateProgress(bookId: book.id, page: max(0, pdfCurrentPage - 1), total: max(1, pdfTotalPages))
        }
        saveLocalState()
        activeReaderBook = nil
        pdfDocument = nil
        tappedWord = nil
        tappedWordResult = nil
        floatingSelectionText = ""
        lightboxImagePath = nil
        showWholeBookGuideSheet = false
        clearPaginationCache()
    }

    // MARK: - Whole-Book AI 精讲 (Full-Book Mastery + Core Values + Export Study Guide PDF)

    func openWholeBookGuide(forceRegenerate: Bool = false, focusUnitIndex: Int? = nil) {
        guard let book = activeReaderBook else { return }
        if let cached = LibraryWholeBookScholarEngine.shared.loadGuide(for: book.id) {
            activeWholeBookGuide = cached
        }
        activeBookEssence = LibraryTrilingualEssenceEngine.shared.loadEssence(bookId: book.id, language: essenceLanguage)
        if let u = focusUnitIndex {
            selectedGuideUnitIndex = u
        } else if activeWholeBookGuide == nil {
            selectedGuideUnitIndex = 0
        }
        showWholeBookGuideSheet = true
        if forceRegenerate {
            startFullBookPageByPageScan(forceRestart: true)
        }
    }

    func selectEssenceLanguage(_ lang: String) {
        essenceLanguage = lang
        guard let book = activeReaderBook else { return }
        activeBookEssence = LibraryTrilingualEssenceEngine.shared.loadEssence(bookId: book.id, language: lang)
    }

    func generateBookEssence(language: String, forceRegenerate: Bool = false) {
        guard let book = activeReaderBook, !essenceBusy else { return }
        essenceLanguage = language
        essenceBusy = true
        let doc = pdfDocument
        let origin = baseURL
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")
        essenceTask?.cancel()
        essenceTask = Task { [weak self] in
            let report = await LibraryTrilingualEssenceEngine.shared.generateWholeBookEssence(
                book: book,
                pdfDocument: doc,
                language: language,
                baseURL: origin,
                authToken: token,
                forceRegenerate: forceRegenerate
            )
            await MainActor.run {
                guard let self else { return }
                self.essenceBusy = false
                if let r = report {
                    self.activeBookEssence = r
                    let tag = language == "ar" ? "العربية" : (language == "en" ? "English" : "简体中文")
                    self.toast("已生成《\(book.title)》\(tag)整书精华总览，可直接导出精选 PDF")
                } else {
                    self.toast("整书精华生成暂时受阻，请稍后重试")
                }
            }
        }
    }

    func exportBookEssenceToPDF(language: String) {
        guard let book = activeReaderBook else { return }
        essenceLanguage = language
        if let cached = LibraryTrilingualEssenceEngine.shared.loadEssence(bookId: book.id, language: language) {
            activeBookEssence = cached
            presentEssenceSavePanel(book: book, essence: cached)
            return
        }
        // Not generated in this language yet -> generate immediately and then export PDF!
        essenceBusy = true
        let doc = pdfDocument
        let origin = baseURL
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")
        toast("正在生成\(language == "ar" ? "阿语（RTL）" : (language == "en" ? "英语" : "中文"))整书精华，完成后自动弹出 PDF 保存…")
        essenceTask?.cancel()
        essenceTask = Task { [weak self] in
            let report = await LibraryTrilingualEssenceEngine.shared.generateWholeBookEssence(
                book: book,
                pdfDocument: doc,
                language: language,
                baseURL: origin,
                authToken: token,
                forceRegenerate: false
            )
            await MainActor.run {
                guard let self else { return }
                self.essenceBusy = false
                if let r = report {
                    self.activeBookEssence = r
                    self.presentEssenceSavePanel(book: book, essence: r)
                } else {
                    self.toast("整书精华生成失败，请检查网络连接或本地 Ollama 后重试")
                }
            }
        }
    }

    private func presentEssenceSavePanel(book: LibBookItem, essence: WholeBookEssenceReport) {
        let langSuffix = essence.language == "ar" ? "العربية" : (essence.language == "en" ? "English" : "中文")
        let safeTitle = book.title
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: ":", with: "-")
            .prefix(50)
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.pdf]
        panel.nameFieldStringValue = "《\(safeTitle)》_整书精华总览_\(langSuffix).pdf"
        panel.directoryURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Desktop")
        panel.title = "导出整书精华总览 PDF（\(langSuffix)）"
        if panel.runModal() == .OK, let dest = panel.url {
            let outcome = LibraryStudyGuidePDFExporter.exportWholeBookEssencePDF(book: book, essence: essence, destinationURL: dest)
            toast(outcome.summary)
            if outcome.ok {
                NSWorkspace.shared.activateFileViewerSelecting([dest])
            }
        }
    }

    func startFullBookPageByPageScan(forceRestart: Bool = false) {
        guard let book = activeReaderBook, !wholeBookGuideBusy else { return }
        wholeBookGuideBusy = true
        let (total, isPDF) = LibraryWholeBookScholarEngine.shared.totalUnits(for: book, pdfDocument: pdfDocument)
        wholeBookGuideProgress = "正在启动全书逐\(isPDF ? "页" : "章")扫描与显微精讲（共 \(total) \(isPDF ? "页" : "章")）…"
        let doc = pdfDocument
        let lang = replyLanguage
        let origin = baseURL
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")

        wholeBookGuideTask?.cancel()
        wholeBookGuideTask = Task { [weak self] in
            let guide = await LibraryWholeBookScholarEngine.shared.scanAndExplainEntireBook(
                book: book,
                pdfDocument: doc,
                replyLanguage: lang,
                baseURL: origin,
                authToken: token,
                forceRestart: forceRestart,
                maxUnitsLimit: nil,
                onUnitCompleted: { [weak self] snapshot, progressMsg in
                    guard let self else { return }
                    self.activeWholeBookGuide = snapshot
                    self.wholeBookGuideProgress = progressMsg
                }
            )
            await MainActor.run {
                guard let self else { return }
                self.wholeBookGuideBusy = false
                self.wholeBookGuideProgress = ""
                if let g = guide {
                    self.activeWholeBookGuide = g
                    self.appendReaderTurn(LibraryAIChatTurn(
                        role: "assistant",
                        modeBadge: "整书逐\(g.isPDFBook ? "页" : "章")精讲",
                        excerpt: g.coverageSummary,
                        content: g.fullMarkdownText,
                        citation: nil,
                        coverage: g.coverageSummary,
                        notice: "已完成全书逐\(g.isPDFBook ? "页" : "章")显微精讲（共 \(g.pageCommentaries.count) \(g.isPDFBook ? "页" : "章")），可点开每一页细读或一键导出 PDF。"
                    ), forBookId: book.id)
                    self.toast("《\(book.title)》整书逐\(g.isPDFBook ? "页" : "章")精讲完成（\(g.coverageSummary)）")
                }
            }
        }
    }

    func stopFullBookScan() {
        wholeBookGuideTask?.cancel()
        wholeBookGuideTask = nil
        wholeBookGuideBusy = false
        wholeBookGuideProgress = ""
        toast("已暂停全书扫描，已完成的所有单页精讲均已永久保存，随时可继续")
    }

    func explainSingleGuideUnit(_ unitIndex: Int) {
        guard let book = activeReaderBook, !wholeBookGuideBusy else { return }
        selectedGuideUnitIndex = unitIndex
        wholeBookGuideBusy = true
        let isPDF = book.format.uppercased() == "PDF"
        wholeBookGuideProgress = "正在对第 \(unitIndex) \(isPDF ? "页" : "章")进行显微级 AI 精讲（细微内容 · 重点 · 对比 · 核心价值观）…"
        let doc = pdfDocument
        let lang = replyLanguage
        let origin = baseURL
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")

        wholeBookGuideTask?.cancel()
        wholeBookGuideTask = Task { [weak self] in
            let result = await LibraryWholeBookScholarEngine.shared.explainAndUpsertSingleUnit(
                book: book,
                pdfDocument: doc,
                unitIndex: unitIndex,
                replyLanguage: lang,
                baseURL: origin,
                authToken: token
            )
            await MainActor.run {
                guard let self else { return }
                self.activeWholeBookGuide = result.guide
                self.wholeBookGuideBusy = false
                self.wholeBookGuideProgress = ""
                self.toast("已完成「\(result.unit.unitLabel)」显微精讲")
            }
        }
    }

    func jumpToGuideUnit(_ unitIndex: Int) {
        guard let book = activeReaderBook else { return }
        showWholeBookGuideSheet = false
        if book.format.uppercased() == "PDF" {
            goToPdfPage(unitIndex)
        } else if book.chapters.indices.contains(unitIndex - 1) {
            activeChapterIndex = unitIndex - 1
            activePageIndex = 0
        }
    }

    func exportCurrentStudyGuideToPDF() {
        guard let book = activeReaderBook else { return }
        let guide = activeWholeBookGuide ?? LibraryWholeBookScholarEngine.shared.loadGuide(for: book.id)
        let turns = currentBookChatTurns
        let notes = currentBookAnnotations()
        if guide == nil && turns.filter({ $0.role == "assistant" }).isEmpty && notes.isEmpty {
            toast("请先点击「整书 AI 精讲」生成精讲内容，再导出 PDF")
            openWholeBookGuide(forceRegenerate: false)
            return
        }

        let panel = NSSavePanel()
        panel.title = "导出《\(book.title)》整书 AI 精讲 PDF"
        panel.allowedContentTypes = [.pdf]
        let safeTitle = book.title
            .replacingOccurrences(of: "[/:\\\\*?\"<>|]", with: "_", options: .regularExpression)
            .prefix(48)
        panel.nameFieldStringValue = "《\(safeTitle)》_ONE整书AI精讲.pdf"
        panel.directoryURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Desktop")
        panel.canCreateDirectories = true

        if panel.runModal() == .OK, let dest = panel.url {
            let outcome = LibraryStudyGuidePDFExporter.exportPDF(
                book: book,
                guide: guide,
                chatTurns: turns,
                annotations: notes,
                destinationURL: dest
            )
            toast(outcome.summary)
            if outcome.ok, let savedURL = outcome.url {
                NSWorkspace.shared.activateFileViewerSelecting([savedURL])
            }
        }
    }

    // MARK: - PDF AI 识字（转规整平台文字）+ 整本转文字入库 + 全书库点词查单词

    func loadCurrentPdfPageText(forceOCR: Bool = false) {
        guard let book = activeReaderBook, let doc = pdfDocument else { return }
        let pageNum = max(1, min(doc.pageCount, pdfCurrentPage))
        pdfCurrentPage = pageNum
        tappedWord = nil
        floatingSelectionText = ""
        pdfPageOcrError = ""

        // If already cached on disk (and not forcing re-OCR), show in 0ms without spinner!
        if !forceOCR, let cached = LibraryPdfToTextEngine.shared.cachedText(bookId: book.id, pageNumber: pageNum) {
            pdfPageText = cached
            pdfPageBlocks = BookTextCleaner.parseBookBlocks(cached, pageTag: "p\(pageNum)")
            pdfPageIsRTL = BookTextCleaner.isArabicHeavyText(cached)
            pdfPageSource = "0ms 缓存"
            pdfPageOcrBusy = false
            updateProgress(bookId: book.id, page: pageNum - 1, total: doc.pageCount)
            let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")
            OfflineCoreLexiconEngine.shared.prewarmPageWords(
                pageKey: "\(book.id)::p\(pageNum)",
                text: cached,
                bookTitle: book.title,
                replyLang: replyLanguage,
                baseURL: baseURL,
                authToken: token
            )
            LibraryPdfToTextEngine.shared.prefetchNextPage(
                bookId: book.id, bookTitle: book.title, language: book.language,
                pdfUrl: book.pdfURL, document: doc, currentPage: pageNum,
                baseURL: baseURL, authToken: token
            )
            return
        }

        pdfOcrTask?.cancel()
        pdfPageOcrBusy = true
        pdfPageBlocks = []
        pdfPageText = ""
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")
        let bId = book.id
        let bTitle = book.title
        let bLang = book.language
        let bPdfUrl = book.pdfURL
        let origin = baseURL

        pdfOcrTask = Task { [weak self] in
            let res = await LibraryPdfToTextEngine.shared.extractOrOcrPage(
                bookId: bId,
                bookTitle: bTitle,
                language: bLang,
                pdfUrl: bPdfUrl,
                document: doc,
                pageNumber: pageNum,
                baseURL: origin,
                authToken: token,
                forceOCR: forceOCR
            )
            guard !Task.isCancelled else { return }
            await MainActor.run {
                guard let self, self.activeReaderBook?.id == bId, self.pdfCurrentPage == pageNum else { return }
                self.pdfPageOcrBusy = false
                self.pdfPageText = res.text
                self.pdfPageBlocks = res.blocks
                self.pdfPageIsRTL = res.isRTL
                switch res.source {
                case "disk-cache": self.pdfPageSource = "0ms 缓存"
                case "native-extract": self.pdfPageSource = "规整提取"
                case "server-ocr": self.pdfPageSource = "AI 识字（云端）"
                case "apple-vision-ocr": self.pdfPageSource = "AI 识字（Apple Vision）"
                default: self.pdfPageSource = ""
                }
                self.pdfPageOcrError = res.errorMessage ?? ""
                self.updateProgress(bookId: bId, page: pageNum - 1, total: doc.pageCount)
                if !res.text.isEmpty {
                    OfflineCoreLexiconEngine.shared.prewarmPageWords(
                        pageKey: "\(bId)::p\(pageNum)",
                        text: res.text,
                        bookTitle: bTitle,
                        replyLang: self.replyLanguage,
                        baseURL: origin,
                        authToken: token
                    )
                    if self.bilingualModeEnabled {
                        self.loadBilingualForCurrentPage(forceRefresh: false)
                    }
                }
                LibraryPdfToTextEngine.shared.prefetchNextPage(
                    bookId: bId, bookTitle: bTitle, language: bLang,
                    pdfUrl: bPdfUrl, document: doc, currentPage: pageNum,
                    baseURL: origin, authToken: token
                )
            }
        }
    }

    func goToPdfPage(_ page: Int) {
        guard let doc = pdfDocument else { return }
        let clamped = max(1, min(doc.pageCount, page))
        guard clamped != pdfCurrentPage else { return }
        let forward = clamped > pdfCurrentPage
        pdfCurrentPage = clamped
        updateProgress(bookId: activeReaderBook?.id ?? "", page: clamped - 1, total: doc.pageCount)
        if pdfDisplayMode == 0 {
            triggerPaperFlip(forward: forward, isRTL: pdfPageIsRTL)
            loadCurrentPdfPageText(forceOCR: false)
        }
    }

    /// Converts imported PDF pages via native extract + AI OCR into clean structured chapters persisted in the user's Library!
    func convertCurrentPdfToCleanLibraryBook() {
        guard let book = activeReaderBook, let doc = pdfDocument, !pdfBatchConverting else { return }
        pdfBatchConverting = true
        let total = doc.pageCount
        let limit = min(total, 120)
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")
        let origin = baseURL
        pdfBatchProgressText = "准备转换 0 / \(limit) 页…"

        Task { [weak self] in
            var pageTexts: [(page: Int, text: String)] = []
            for p in 1...limit {
                if Task.isCancelled { break }
                await MainActor.run {
                    self?.pdfBatchProgressText = "AI 识字排版中 \(p) / \(limit) 页…"
                }
                let res = await LibraryPdfToTextEngine.shared.extractOrOcrPage(
                    bookId: book.id,
                    bookTitle: book.title,
                    language: book.language,
                    pdfUrl: book.pdfURL,
                    document: doc,
                    pageNumber: p,
                    baseURL: origin,
                    authToken: token,
                    forceOCR: false
                )
                if !res.text.isEmpty {
                    pageTexts.append((p, res.text))
                }
            }

            await MainActor.run {
                guard let self else { return }
                self.pdfBatchConverting = false
                self.pdfBatchProgressText = ""
                guard !pageTexts.isEmpty else {
                    self.toast("未能从该 PDF 提取到可转换的文字内容")
                    return
                }
                // Group into clean, well-structured chapters (5 pages per section or split on detected headings)
                var chapters: [LibChapter] = []
                let pagesPerChapter = max(1, min(8, pageTexts.count <= 10 ? 2 : 5))
                var idx = 0
                var chNo = 1
                while idx < pageTexts.count {
                    let end = min(pageTexts.count, idx + pagesPerChapter)
                    let slice = pageTexts[idx..<end]
                    let startP = slice.first?.page ?? (idx + 1)
                    let endP = slice.last?.page ?? end
                    let combined = slice.map { $0.text }.joined(separator: "\n\n")
                    let firstHeading = slice.first?.text
                        .components(separatedBy: "\n")
                        .first(where: { $0.hasPrefix("## ") })?
                        .replacingOccurrences(of: "^##\\s+", with: "", options: .regularExpression)
                        .trimmingCharacters(in: .whitespaces)
                    let chTitle = (firstHeading?.isEmpty == false)
                        ? "\(firstHeading!)（第 \(startP)–\(endP) 页）"
                        : "第 \(chNo) 节（第 \(startP)–\(endP) 页）"
                    chapters.append(LibChapter(id: "pdf_ch_\(chNo)", title: chTitle, content: combined))
                    idx = end
                    chNo += 1
                }
                let fullClean = chapters.map { $0.content }.joined(separator: "\n\n")
                var updated = book
                updated.chapters = chapters
                updated.fullContent = fullClean
                updated.summary = "已转为规整可点词文字 · 共 \(pageTexts.count)/\(total) 页 · \(fullClean.count) 字（保留原版 PDF）"
                self.upsertLocalBook(updated)
                if self.activeReaderBook?.id == book.id {
                    self.activeReaderBook = updated
                }
                LibraryFullTextSearchEngine.shared.indexBook(
                    bookId: updated.id,
                    title: updated.title,
                    chapters: chapters.enumerated().map { ($0.offset, $0.element.title, $0.element.content) }
                )
                self.toast("已将 \(pageTexts.count) 页转为规整文字并存入书库（可全文检索与点词精讲）")
            }
        }
    }

    func handleWordTapped(_ rawWord: String, contextSentence: String) {
        let word = BookTextCleaner.cleanTappedWord(rawWord)
        guard !word.isEmpty else { return }
        floatingSelectionText = ""
        tappedWord = word
        tappedWordContext = contextSentence
        tappedWordFavorited = LibrarySmartDictionaryEngine.shared.favorites.contains(word)
        selectedPassage = contextSentence.isEmpty ? word : contextSentence

        wordLookupTask?.cancel()
        let bookId = activeReaderBook?.id ?? "local"
        let bookTitle = activeReaderBook?.title ?? ""
        let lang = replyLanguage
        let origin = baseURL
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")

        // L0 + L1: TRUE <1ms MILLISECOND POPUP (799-word Offline Core Lexicon + Batch-Prewarmed Cache + Apple Dictionary!)
        let instant = LibraryInstantWordLookupEngine.instantLocalLookup(word: word, replyLang: lang)
        tappedWordResult = instant
        if let hit = instant, !hit.isPartial {
            tappedWordLoading = false
            // If we have a rich context sentence and no contextMeaning yet, silently enrich ONLY contextMeaning (~350ms) without blocking!
            if contextSentence.count >= 8 && hit.contextMeaning.isEmpty {
                wordLookupTask = Task { [weak self] in
                    if let ctxMean = await OfflineCoreLexiconEngine.shared.fetchFastContextMeaning(
                        word: word,
                        contextSentence: contextSentence,
                        bookTitle: bookTitle,
                        replyLang: lang,
                        baseURL: origin,
                        authToken: token
                    ) {
                        guard !Task.isCancelled else { return }
                        await MainActor.run {
                            guard let self, self.tappedWord == word else { return }
                            let merged = InstantWordLookupResult(
                                word: hit.word, lemma: hit.lemma, reading: hit.reading,
                                partOfSpeech: hit.partOfSpeech, root: hit.root,
                                meaning: hit.meaning, contextMeaning: ctxMean,
                                usage: hit.usage, example: hit.example,
                                synonyms: hit.synonyms, sourceLabel: hit.sourceLabel,
                                isArabic: hit.isArabic, isPartial: false
                            )
                            self.tappedWordResult = merged
                            OfflineCoreLexiconEngine.shared.storeInCache(merged)
                        }
                    }
                }
            }
            return
        }

        // L3: Rare uncached word -> Single-lane AI Word Lookup + cache for future 0ms hits!
        tappedWordLoading = true
        wordLookupTask = Task { [weak self] in
            let aiRes = await LibraryInstantWordLookupEngine.lookupWithAI(
                word: word,
                contextSentence: contextSentence,
                bookId: bookId,
                bookTitle: bookTitle,
                replyLanguage: lang,
                baseURL: origin,
                authToken: token
            )
            guard !Task.isCancelled else { return }
            await MainActor.run {
                guard let self, self.tappedWord == word else { return }
                self.tappedWordResult = aiRes
                self.tappedWordLoading = false
            }
        }
    }

    func handleSelectionChanged(_ selected: String, contextParagraph: String) {
        let clean = selected.trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean.count >= 2 else {
            floatingSelectionText = ""
            return
        }
        tappedWord = nil
        floatingSelectionText = String(clean.prefix(1500))
        floatingSelectionContext = contextParagraph
        selectedPassage = floatingSelectionText
        highlightDraft = floatingSelectionText
    }

    private func startReadingTimer() {
        readingTimer?.cancel()
        readingTimer = Timer.publish(every: 1, on: .main, in: .common)
            .autoconnect()
            .sink { [weak self] _ in
                guard let self else { return }
                self.sessionReadSeconds += 1
                self.todayReadSeconds += 1
                if self.sessionReadSeconds % 15 == 0 {
                    self.saveLocalState()
                }
            }
    }

    private func stopReadingTimer() {
        readingTimer?.cancel()
        readingTimer = nil
    }

    // MARK: - Pagination & Progress

    func currentChapterText(for book: LibBookItem) -> String {
        let raw: String
        if !book.chapters.isEmpty, activeChapterIndex < book.chapters.count {
            raw = book.chapters[activeChapterIndex].content
        } else {
            raw = book.fullContent.isEmpty ? book.summary : book.fullContent
        }
        let cleaned = BookTextCleaner.sanitizeImportedBookText(raw, preserveHeadings: true)
        return cleaned.isEmpty ? raw : cleaned
    }

    // Bounded LRU pagination cache so 1-second reading timer ticks and page flips are O(1) instant hits
    private var paginationCache: [String: [String]] = [:]
    private var paginationCacheOrder: [String] = []
    private static let maxPaginationCacheEntries = 24

    var paginationCacheCount: Int { paginationCache.count }

    func clearPaginationCache() {
        paginationCache.removeAll(keepingCapacity: false)
        paginationCacheOrder.removeAll(keepingCapacity: false)
    }

    nonisolated static func splitOversizedParagraph(_ paragraph: String, maxChars: Int) -> [String] {
        guard paragraph.count > maxChars, maxChars >= 80 else { return [paragraph] }
        let boundaryChars: Set<Character> = ["。", "！", "？", "；", ".", "!", "?", "؛", "؟"]
        var chunks: [String] = []
        var current = ""
        var sentenceBuf = ""

        for ch in paragraph {
            sentenceBuf.append(ch)
            if boundaryChars.contains(ch) {
                if !current.isEmpty && current.count + sentenceBuf.count > maxChars {
                    chunks.append(current.trimmingCharacters(in: .whitespaces))
                    current = sentenceBuf
                } else {
                    current += sentenceBuf
                }
                sentenceBuf = ""
            } else if sentenceBuf.count >= maxChars {
                if !current.isEmpty {
                    chunks.append(current.trimmingCharacters(in: .whitespaces))
                    current = ""
                }
                chunks.append(sentenceBuf.trimmingCharacters(in: .whitespaces))
                sentenceBuf = ""
            }
        }
        if !sentenceBuf.isEmpty {
            if !current.isEmpty && current.count + sentenceBuf.count > maxChars {
                chunks.append(current.trimmingCharacters(in: .whitespaces))
                chunks.append(sentenceBuf.trimmingCharacters(in: .whitespaces))
            } else {
                current += sentenceBuf
                chunks.append(current.trimmingCharacters(in: .whitespaces))
            }
        } else if !current.isEmpty {
            chunks.append(current.trimmingCharacters(in: .whitespaces))
        }
        return chunks.filter { !$0.isEmpty }
    }

    func pages(for text: String, charsPerPage: Int = 380) -> [String] {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return ["本书暂无可离线预览正文，可点击外部来源查看或导入本地 PDF / EPUB / TXT。"] }

        let cacheKey = "\(charsPerPage):\(trimmed.count):\(trimmed.prefix(32).hashValue):\(trimmed.suffix(32).hashValue)"
        if let cached = paginationCache[cacheKey] {
            return cached
        }

        let rawParagraphs = trimmed.components(separatedBy: "\n").filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        var normalizedParagraphs: [String] = []
        normalizedParagraphs.reserveCapacity(rawParagraphs.count)
        for p in rawParagraphs {
            if p.count > charsPerPage {
                normalizedParagraphs.append(contentsOf: Self.splitOversizedParagraph(p, maxChars: charsPerPage))
            } else {
                normalizedParagraphs.append(p)
            }
        }

        var out: [String] = []
        var buf = ""
        for p in normalizedParagraphs {
            if !buf.isEmpty && buf.count + p.count > charsPerPage {
                out.append(buf)
                buf = p
            } else {
                buf = buf.isEmpty ? p : buf + "\n\n" + p
            }
        }
        if !buf.isEmpty { out.append(buf) }
        let result = out.isEmpty ? [trimmed] : out

        paginationCache[cacheKey] = result
        paginationCacheOrder.append(cacheKey)
        if paginationCacheOrder.count > Self.maxPaginationCacheEntries {
            let evictKey = paginationCacheOrder.removeFirst()
            paginationCache.removeValue(forKey: evictKey)
        }
        return result
    }

    func updateProgress(bookId: String, page: Int, total: Int) {
        progressMap[bookId] = LibProgress(pageIndex: page, totalPages: max(1, total), chapterIndex: activeChapterIndex, lastReadAt: Date())
        saveLocalState()
        let pct = Int(round((Double(page + 1) / Double(max(1, total))) * 100.0))
        let chId = activeReaderBook?.chapters.indices.contains(activeChapterIndex) == true
            ? activeReaderBook?.chapters[activeChapterIndex].id
            : nil
        Task {
            if let chId,
               let rReq = makeRequest(path: "/api/library/shelf/\(bookId)/reading-state", method: "POST", jsonBody: ["chapterId": chId, "progress": pct]) {
                _ = try? await URLSession.shared.data(for: rReq)
            }
            if let req = makeRequest(path: "/api/library/shelf/\(bookId)/progress", method: "POST", jsonBody: ["progress": pct]) {
                _ = try? await URLSession.shared.data(for: req)
            }
        }
    }

    func progressFraction(for bookId: String) -> Double {
        guard let p = progressMap[bookId], p.totalPages > 0 else { return 0 }
        return min(1.0, Double(p.pageIndex + 1) / Double(p.totalPages))
    }

    // MARK: - Ingest Cloud Result

    func ingestBook(_ book: LibBookItem) async {
        ingestingBookId = book.id
        ingestToast = "正在收录《\(book.title)》..."
        defer { ingestingBookId = nil }

        var body: [String: Any] = [
            "source": book.source,
            "title": book.title,
            "author": book.author,
            "description": book.summary,
            "language": book.language,
            "rightsClassification": book.rightsClassification
        ]
        if let u = book.textURL { body["textUrl"] = u }
        if let ext = book.externalId { body["externalId"] = ext }
        if let pt = book.pageTitle { body["pageTitle"] = pt }
        if let ident = book.identifier { body["identifier"] = ident }
        if let eu = book.epubURL { body["epubUrl"] = eu }
        if let su = book.externalURL { body["sourceUrl"] = su }
        if let cov = book.coverURL { body["coverImage"] = cov }

        guard let req = makeRequest(path: "/api/library/ingest", method: "POST", jsonBody: body) else {
            toast("收录失败：无效请求")
            return
        }
        do {
            let (data, _) = try await URLSession.shared.data(for: req)
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let bookDict = json["book"] as? [String: Any],
               let saved = Self.parseBook(bookDict) {
                books.removeAll { $0.id == saved.id }
                books.insert(saved, at: 0)
                setStatus(bookId: saved.id, status: "阅读清单")
                detailBook = saved
                toast("已收录《\(saved.title)》")
            } else {
                let err = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
                toast(err ?? "收录失败（需来源允许导入）")
            }
        } catch {
            toast("收录异常：\(error.localizedDescription)")
        }
    }

    // MARK: - Highlights, Annotations & AI Reading

    func addHighlight(selectedText: String, note: String) {
        guard let book = activeReaderBook else { return }
        let chId = book.chapters.indices.contains(activeChapterIndex) ? book.chapters[activeChapterIndex].id : nil
        let ann = LibAnnotation(
            id: UUID().uuidString,
            bookId: book.id,
            bookTitle: book.title,
            chapterId: chId,
            selectedText: selectedText,
            note: note,
            aiExplanation: readerAiAnswer.isEmpty ? nil : readerAiAnswer,
            citation: readerAiCitation,
            colorHex: "#F5E8BD",
            createdAt: Date()
        )
        annotations.insert(ann, at: 0)
        saveLocalState()
        Task {
            if let req = makeRequest(
                path: "/api/library/books/\(book.id)/annotations",
                method: "POST",
                jsonBody: [
                    "chapterId": chId ?? "ch1",
                    "selectedText": selectedText,
                    "note": note,
                    "aiExplanation": readerAiAnswer
                ]
            ) {
                _ = try? await URLSession.shared.data(for: req)
            }
        }
    }

    func saveAsPrivateKnowledgeNote(excerpt: String, note: String) async {
        guard let book = activeReaderBook else { return }
        let chId = book.chapters.indices.contains(activeChapterIndex) ? book.chapters[activeChapterIndex].id : "ch1"
        if let req = makeRequest(
            path: "/api/library/books/\(book.id)/knowledge-notes",
            method: "POST",
            jsonBody: [
                "chapterId": chId,
                "selectedText": excerpt,
                "note": note,
                "aiExplanation": readerAiAnswer
            ]
        ) {
            _ = try? await URLSession.shared.data(for: req)
            toast("已保存为私有知识笔记")
        }
    }

    func deleteAnnotation(_ id: String) {
        annotations.removeAll { $0.id == id }
        saveLocalState()
    }

    func pointToReadParagraph(_ paragraph: String, autoExplain: Bool = false) {
        let trimmed = paragraph.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        selectedPassage = trimmed
        highlightDraft = trimmed
        readerAiAnswer = ""
        readerAiCitation = nil
        readerAiNotice = ""
        readerAiCoverage = ""
        readerAiNoteSaved = false
        readerTranslateResult = ""
        readerSideTab = 0
        showAIPanel = true
        if autoExplain {
            Task { _ = await runDeepReadingAction(.explain) }
        }
    }

    func askAIForExcerpt(_ excerpt: String) async {
        let target = excerpt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let book = activeReaderBook, !target.isEmpty else { return }
        selectedPassage = target
        showAIPanel = true
        readerSideTab = 0
        readerAiBusy = true
        readerAiAnswer = ""
        readerAiCitation = nil
        readerAiNotice = ""
        readerAiCoverage = ""
        readerAiNoteSaved = false
        defer { readerAiBusy = false }

        let chId = book.chapters.indices.contains(activeChapterIndex) ? book.chapters[activeChapterIndex].id : "ch1"
        if !book.isLocalImport,
           let req = makeRequest(
            path: "/api/library/books/\(book.id)/ai-reading",
            method: "POST",
            jsonBody: ["chapterId": chId, "selectedText": target, "replyLanguage": replyLanguage]
        ), let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            if let notice = json["notice"] as? String { readerAiNotice = notice }
            if let cov = json["coverage"] as? String { readerAiCoverage = cov }
            if let cit = json["citation"] as? [String: Any],
               let t = cit["title"] as? String,
               let a = cit["author"] as? String {
                readerAiCitation = LibAICitation(
                    title: t,
                    author: a,
                    version: (cit["version"] as? String) ?? "",
                    location: (cit["location"] as? String) ?? "",
                    sourceUrl: cit["sourceUrl"] as? String
                )
            }
            if (json["success"] as? Bool) == true,
               let msg = json["message"] as? [String: Any],
               let c = msg["content"] as? String {
                readerAiAnswer = c
                return
            }
            if let err = json["error"] as? String {
                readerAiNotice = err
            }
        }

        // Fallback to general AI Gateway → Ollama → Direct Free AI Router (100% available even without login!)
        let langName = Self.replyLanguageOptions.first(where: { $0.0 == replyLanguage })?.1 ?? "中文"
        let prompt = "请用\(langName)对《\(book.title)》（\(book.author)）中的以下段落做精准点读解析（包含关键词释义、句法/表达要点、核心含义）：\n\n\(target)"
        let reply = await callAIGateway(prompt: prompt)
        readerAiAnswer = reply
        if readerAiNotice.isEmpty && book.isLocalImport {
            readerAiNotice = "本地导入书籍：依据当前选段由 AI 实时解析。"
        }
    }

    func translateExcerpt(_ excerpt: String) async {
        let target = excerpt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !target.isEmpty else { return }
        selectedPassage = target
        showAIPanel = true
        readerSideTab = 0
        readerTranslateBusy = true
        readerTranslateResult = ""
        defer { readerTranslateBusy = false }

        let targetLangName = Self.replyLanguageOptions.first(where: { $0.0 == replyLanguage })?.1 ?? "中文"
        if let req = makeRequest(
            path: "/api/ai/translate",
            method: "POST",
            jsonBody: ["text": target, "targetLang": targetLangName]
        ), let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let out = (json["translation"] as? String) ?? (json["translatedText"] as? String) ?? (json["result"] as? String), !out.isEmpty {
            readerTranslateResult = out
            return
        }
        let fallback = await callAIGateway(prompt: "请将以下书籍选段精准、优雅地翻译为\(targetLangName)（只输出译文，保留文学质感）：\n\n\(target)")
        readerTranslateResult = fallback
    }

    func searchInsidePDF() {
        let q = pdfSearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let doc = pdfDocument, !q.isEmpty else {
            pdfSearchMatches = []
            pdfSearchMatchIndex = 0
            return
        }
        let matches = doc.findString(q, withOptions: [.caseInsensitive])
        pdfSearchMatches = matches
        pdfSearchMatchIndex = 0
        if let first = matches.first, let page = first.pages.first {
            pdfCurrentPage = doc.index(for: page) + 1
        }
    }

    func currentBookAnnotations() -> [LibAnnotation] {
        guard let bid = activeReaderBook?.id else { return [] }
        return annotations.filter { $0.bookId == bid }
    }

    // MARK: - Flagship Multi-Turn AI Companion, Deep Reading Modes, Whole-Library Scholar & Voice/Siri (v9.5.0)

    var currentBookChatTurns: [LibraryAIChatTurn] {
        guard let bid = activeReaderBook?.id else { return [] }
        return readerChatsByBook[bid] ?? []
    }

    func clearCurrentBookChat() {
        guard let bid = activeReaderBook?.id else { return }
        readerChatsByBook[bid] = []
    }

    private func appendReaderTurn(_ turn: LibraryAIChatTurn, forBookId bid: String) {
        var list = readerChatsByBook[bid] ?? []
        list.append(turn)
        readerChatsByBook[bid] = list
    }

    private func currentChapterFullText() -> String {
        guard let book = activeReaderBook else { return "" }
        if book.format == "PDF" {
            if !pdfPageText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return pdfPageText
            }
            if let doc = pdfDocument, let page = doc.page(at: max(0, pdfCurrentPage - 1)) {
                return BookTextCleaner.sanitizeImportedBookText(page.string ?? "", preserveHeadings: true)
            }
        }
        if book.chapters.indices.contains(activeChapterIndex) {
            return book.chapters[activeChapterIndex].content
        }
        if let doc = pdfDocument, let page = doc.page(at: max(0, pdfCurrentPage - 1)) {
            return page.string ?? ""
        }
        return book.summary
    }

    @discardableResult
    func runDeepReadingAction(_ action: LibraryDeepAction) async -> String {
        guard let book = activeReaderBook else { return "请先打开一本书。" }
        showAIPanel = true
        readerSideTab = 0

        let passage = selectedPassage.trimmingCharacters(in: .whitespacesAndNewlines)
        let chapterText = String(currentChapterFullText().prefix(3600))
        let langName = Self.replyLanguageOptions.first(where: { $0.0 == replyLanguage })?.1 ?? "中文"

        // Whole-Book Synthesis triggers our full-book Map-Reduce Master Guide (covering ALL chapters/pages & core values!)
        if action == .bookSynthesis {
            openWholeBookGuide(forceRegenerate: activeWholeBookGuide == nil)
            return activeWholeBookGuide?.fullMarkdownText ?? "已启动整书 AI 精讲，正在通读全书并提炼核心价值观与逐章脉络…"
        }

        // If user chose 精读解析 with a selected passage, use the verifiable server citation pipeline first
        if action == .explain && !passage.isEmpty {
            appendReaderTurn(LibraryAIChatTurn(role: "user", modeBadge: action.rawValue, excerpt: passage, content: "请对选中段落做精读解析"), forBookId: book.id)
            await askAIForExcerpt(passage)
            let reply = readerAiAnswer
            appendReaderTurn(LibraryAIChatTurn(
                role: "assistant",
                modeBadge: action.rawValue,
                excerpt: passage,
                content: reply,
                citation: readerAiCitation,
                coverage: readerAiCoverage,
                notice: readerAiNotice
            ), forBookId: book.id)
            if voiceAutoSpeakReply && !reply.isEmpty {
                toggleReadAloud(text: reply, languageCode: replyLanguage)
            }
            return reply
        }

        if action == .bilingual && !passage.isEmpty {
            appendReaderTurn(LibraryAIChatTurn(role: "user", modeBadge: action.rawValue, excerpt: passage, content: "请提供双语对照与关键词解析"), forBookId: book.id)
        } else {
            let userLabel: String
            switch action {
            case .explain: userLabel = "请精读解析当前页面核心内容"
            case .bilingual: userLabel = "请做双语对照与术语解析"
            case .chapterSummary: userLabel = "请生成当前章节的深度导读与结构总结"
            case .podcast: userLabel = "请把这一节改成温暖生动的播客讲书稿并语音讲给我听"
            case .mindMap: userLabel = "请梳理这一节的结构化思维导图与核心论证树"
            case .socratic: userLabel = "请基于当前内容提出 3 个苏格拉底式批判追问"
            case .keyQuotes: userLabel = "请提炼当前内容的核心金句与知识要点"
            case .bookSynthesis: userLabel = "请把当前章节串联到全书的整体脉络与核心命题中"
            }
            appendReaderTurn(LibraryAIChatTurn(role: "user", modeBadge: action.rawValue, excerpt: passage, content: userLabel), forBookId: book.id)
        }

        readerAiBusy = true
        defer { readerAiBusy = false }

        let chTitle = book.chapters.indices.contains(activeChapterIndex) ? book.chapters[activeChapterIndex].title : "第 \(pdfCurrentPage) 页"
        let contextMaterial = !passage.isEmpty ? "【选中段落】\n\(passage)\n\n【当前章节参考】\n\(String(chapterText.prefix(1600)))" : "【当前章节：\(chTitle)】\n\(chapterText)"

        let instruction: String
        switch action {
        case .explain:
            instruction = "请用\(langName)对以下《\(book.title)》（\(book.author)）内容做深度精读解析：1）核心论点；2）关键词与概念背景；3）写作手法或论证逻辑。\n\n\(contextMaterial)"
        case .bilingual:
            instruction = "请用\(langName)对以下《\(book.title)》文本做高质量双语对照翻译，并列出 3-5 个核心术语或表达的精准注疏：\n\n\(contextMaterial)"
        case .chapterSummary:
            instruction = "请用\(langName)为《\(book.title)》（\(book.author)）当前章节（\(chTitle)）撰写顶级学术/编辑级章节导读，包含：① 一句话核心主旨；② 结构脉络（3-4点）；③ 关键概念；④ 阅读建议。\n\n\(contextMaterial)"
        case .podcast:
            instruction = "请化身顶级人文播客主理人，用\(langName)把《\(book.title)》（\(book.author)）当前内容讲成一段 2-3 分钟口语化、有温度、有画面感、带自然停顿的播客讲书稿（不要用 Markdown 符号，直接像真人面对面聊天一样讲透最精华的思想）：\n\n\(contextMaterial)"
        case .mindMap:
            instruction = "请用\(langName)把《\(book.title)》（\(book.author)）当前内容整理为清晰的分层思维导图/逻辑树（使用缩进层级：核心命题 → 一级论点 → 论据/例证 → 跨学科联想）：\n\n\(contextMaterial)"
        case .socratic:
            instruction = "请作为顶级人文与学术导师，用\(langName)基于《\(book.title)》以下内容提出 3 个发人深省的批判性追问（包含作者的隐含前提、潜在反例与跨时代对比）：\n\n\(contextMaterial)"
        case .keyQuotes:
            instruction = "请用\(langName)从《\(book.title)》以下内容中提炼最值得收藏的金句与 3-5 条可直接入库的原子化知识卡片：\n\n\(contextMaterial)"
        case .bookSynthesis:
            let outline = book.chapters.prefix(12).map { $0.title }.joined(separator: " / ")
            instruction = "请用\(langName)结合《\(book.title)》（\(book.author)）的章节目录（\(outline)）与当前内容，解析本段/本章在全书思想体系中的位置、承上启下的逻辑及现实启示：\n\n\(contextMaterial)"
        }

        let wholeBookKnowledge = LibraryWholeBookScholarEngine.shared.wholeBookContextPrompt(for: book.id)
        let boosted = (wholeBookKnowledge.isEmpty ? "" : wholeBookKnowledge + "\n\n")
            + (deepThinkingMode ? "【启用深度学术推理模式：请兼顾全书核心价值观、历史语境、跨学科视角与现实洞见，拒绝浅层复述】\n" + instruction : instruction)
        let reply = await callAIGateway(prompt: boosted)
        readerAiAnswer = reply
        appendReaderTurn(LibraryAIChatTurn(
            role: "assistant",
            modeBadge: action.rawValue,
            excerpt: passage,
            content: reply,
            citation: nil,
            coverage: "",
            notice: book.isLocalImport ? "基于本地导入书籍当前章节实时分析。" : "基于《\(book.title)》当前阅读上下文深度生成。"
        ), forBookId: book.id)

        if (voiceAutoSpeakReply || action == .podcast) && !reply.isEmpty {
            EarthOneHumanVoiceEngine.shared.speak(text: reply, languageCode: replyLanguage, rate: ttsRate, apiOrigin: baseURL, authToken: EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token"))
            isSpeaking = true
        }
        return reply
    }

    @discardableResult
    func sendReaderFollowUp(_ question: String, modeLabel: String = "伴读追问") async -> String {
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let book = activeReaderBook, !q.isEmpty else { return "" }
        showAIPanel = true
        readerSideTab = 0
        readerFollowUpInput = ""

        let passage = selectedPassage.trimmingCharacters(in: .whitespacesAndNewlines)
        appendReaderTurn(LibraryAIChatTurn(role: "user", modeBadge: modeLabel, excerpt: "", content: q), forBookId: book.id)

        readerAiBusy = true
        defer { readerAiBusy = false }

        let langName = Self.replyLanguageOptions.first(where: { $0.0 == replyLanguage })?.1 ?? "中文"
        let recentHistory = currentBookChatTurns.suffix(6).map { "[\($0.role == "user" ? "读者" : "AI 伴读")] \($0.content)" }.joined(separator: "\n")
        let chapterSnippet = String(currentChapterFullText().prefix(2000))
        let wholeBookKnowledge = LibraryWholeBookScholarEngine.shared.wholeBookContextPrompt(for: book.id)
        let prompt = """
        你是 EARTH ONE 顶级数字图书馆的旗舰 AI 学术与阅读伴读导师。你必须站在整本书的高度，理解全书主旨与作者传达的核心价值观，使用\(langName)精准、深刻、清晰地回答读者关于《\(book.title)》（作者：\(book.author)）的问题。
        \(wholeBookKnowledge.isEmpty ? "" : "\(wholeBookKnowledge)\n")\(passage.isEmpty ? "" : "【当前关注选段】\n\(passage)\n")
        【当前章节摘录】
        \(chapterSnippet)

        【最近对话上下文】
        \(recentHistory)

        【读者最新提问】
        \(q)
        """

        let reply = await callAIGateway(prompt: prompt)
        readerAiAnswer = reply
        appendReaderTurn(LibraryAIChatTurn(
            role: "assistant",
            modeBadge: modeLabel,
            excerpt: passage,
            content: reply,
            citation: readerAiCitation,
            coverage: "",
            notice: "结合《\(book.title)》当前章节与多轮对话上下文回答。"
        ), forBookId: book.id)

        if voiceAutoSpeakReply && !reply.isEmpty {
            toggleReadAloud(text: reply, languageCode: replyLanguage)
        }
        return reply
    }

    @discardableResult
    func askLibraryScholar(_ question: String, viaSiri: Bool = false) async -> String {
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return "" }
        showScholarSheet = true
        scholarInput = ""
        scholarTurns.append(LibraryAIChatTurn(role: "user", modeBadge: viaSiri ? "Siri 提问" : "全库咨询", excerpt: "", content: q))
        scholarBusy = true
        defer { scholarBusy = false }

        let langName = Self.replyLanguageOptions.first(where: { $0.0 == replyLanguage })?.1 ?? "中文"
        let shelfContext = allBooksCombined.prefix(18).map { "《\($0.title)》（\($0.author) · \($0.sourceName)）" }.joined(separator: "、")
        let recent = scholarTurns.suffix(6).map { "[\($0.role == "user" ? "用户" : "AI 馆长")] \($0.content)" }.joined(separator: "\n")
        let prompt = """
        你是 EARTH ONE 数字图书馆的旗舰 AI 馆长（对接 Open Library、Internet Archive、Gutenberg、Wikisource、arXiv、OpenAlex、Shamela 等 14 个全球来源）。请使用\(langName)回答用户的选书、跨书对比、研究脉络或阅读规划问题。
        【用户当前馆藏与书架样本】
        \(shelfContext.isEmpty ? "暂未加载书架" : shelfContext)

        【对话历史】
        \(recent)

        【用户问题】
        \(q)
        """
        let reply = await callAIGateway(prompt: prompt)
        scholarTurns.append(LibraryAIChatTurn(role: "assistant", modeBadge: viaSiri ? "Siri 回复" : "AI 馆长", excerpt: "", content: reply))
        if voiceAutoSpeakReply && !reply.isEmpty {
            toggleReadAloud(text: reply, languageCode: replyLanguage)
        }
        return reply
    }

    private func callAIGateway(prompt: String) async -> String {
        if let req = makeRequest(path: "/api/ai/chat", method: "POST", jsonBody: [
            "prompt": prompt,
            "modelId": "gemini-3.5-flash-lite",
            "mode": "fast",
            "channel": "library"
        ]),
           let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let reply = EarthOneDirectFreeAIRouter.isValidCloudChatResponse(statusCode: http.statusCode, json: json) {
            return reply
        }
        if let localRes = await EarthOneOllamaClient.shared.chat(
            prompt: prompt,
            history: [],
            systemPrompt: "你是 EARTH ONE 图书馆旗舰 AI 伴读馆长，请用清晰、深刻、优雅的语言解答用户的阅读、翻译与选书问题。",
            timeout: 30
        ) {
            return "[本地 Ollama 离线伴读 · \(localRes.model)]\n\(localRes.reply)"
        }
        if let freeRes = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
            prompt: prompt,
            history: [],
            systemPrompt: "你是 EARTH ONE 顶级数字图书馆旗舰 AI 伴读馆长，请用清晰、深刻、优雅的语言解答用户的精读、翻译、思维导图与选书问题。",
            timeout: 32
        ) {
            return freeRes.reply
        }
        return "AI 伴读链路暂时繁忙，请稍后重试。本地阅读、词典查词与全文检索仍可完全离线使用。"
    }

    private func showLibraryToast(_ message: String) {
        ingestToast = message
        DispatchQueue.main.asyncAfter(deadline: .now() + 3.2) { [weak self] in
            if self?.ingestToast == message { self?.ingestToast = "" }
        }
    }

    func exportAllAnnotationsToDesktop() {
        guard !annotations.isEmpty else {
            showLibraryToast("暂无可导出的笔记与划线")
            return
        }
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyyMMdd-HHmm"
        let filename = "EARTH-ONE-读书笔记-\(formatter.string(from: Date())).md"
        var lines: [String] = [
            "# EARTH ONE 数字图书馆 · 笔记与划线汇编",
            "",
            "> 导出时间：\(formatter.string(from: Date())) · 共 \(annotations.count) 条精选摘录",
            ""
        ]
        for (idx, ann) in annotations.enumerated() {
            lines.append("## \(idx + 1). 《\(ann.bookTitle)》")
            lines.append("")
            lines.append("> \(ann.selectedText.replacingOccurrences(of: "\n", with: "\n> "))")
            lines.append("")
            if !ann.note.isEmpty {
                lines.append("- **我的批注**：\(ann.note)")
            }
            if let ai = ann.aiExplanation, !ai.isEmpty {
                lines.append("- **AI 精读解析**：\(ai)")
            }
            if let cit = ann.citation {
                lines.append("- **出处**：《\(cit.title)》· \(cit.author) · \(cit.location)")
            }
            lines.append("")
        }
        let content = lines.joined(separator: "\n")
        let dst = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Desktop/\(filename)")
        do {
            try content.write(to: dst, atomically: true, encoding: .utf8)
            showLibraryToast("已导出全部笔记至桌面：\(filename)")
        } catch {
            showLibraryToast("导出笔记失败：\(error.localizedDescription)")
        }
    }

    func saveTurnAsPrivateKnowledgeNote(_ turn: LibraryAIChatTurn) async {
        guard let book = activeReaderBook else { return }
        await saveAsPrivateKnowledgeNote(excerpt: turn.excerpt.isEmpty ? selectedPassage : turn.excerpt, note: turn.content)
        if var list = readerChatsByBook[book.id], let idx = list.firstIndex(where: { $0.id == turn.id }) {
            list[idx].noteSaved = true
            readerChatsByBook[book.id] = list
        }
    }

    func toggleVoiceForReader() {
        let locale = Self.speechLocale(for: replyLanguage)
        LibraryVoiceRecognizer.shared.startListening(localeIdentifier: locale) { [weak self] spoken in
            Task { @MainActor in
                guard let self else { return }
                await self.sendReaderFollowUp(spoken, modeLabel: "语音伴读")
            }
        }
    }

    func toggleVoiceForScholar() {
        let locale = Self.speechLocale(for: replyLanguage)
        LibraryVoiceRecognizer.shared.startListening(localeIdentifier: locale) { [weak self] spoken in
            Task { @MainActor in
                guard let self else { return }
                await self.askLibraryScholar(spoken, viaSiri: false)
            }
        }
    }

    @discardableResult
    func triggerQuickReadAloud() -> Bool {
        if let book = activeReaderBook {
            let text = !selectedPassage.isEmpty ? selectedPassage : String(currentChapterFullText().prefix(2500))
            guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
            toggleReadAloud(text: text, languageCode: book.language)
            return true
        }
        return false
    }


    // MARK: - Native AVSpeechSynthesizer TTS (10-Language Auto Locale)

    func toggleReadAloud(text: String, languageCode: String? = nil) {
        let engine = EarthOneHumanVoiceEngine.shared
        if engine.isSpeaking || engine.isLoadingAudio || speechSynth.isSpeaking {
            stopReadAloud()
            return
        }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let code = languageCode ?? activeReaderBook?.language ?? "zh"
        engine.speak(text: trimmed, languageCode: code, rate: ttsRate, apiOrigin: baseURL, authToken: EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token"))
        isSpeaking = true
    }

    func stopReadAloud() {
        EarthOneHumanVoiceEngine.shared.stop()
        if speechSynth.isSpeaking { speechSynth.stopSpeaking(at: .immediate) }
        isSpeaking = false
    }

    // MARK: - Computed Collections

    var allBooksCombined: [LibBookItem] {
        var seen = Set<String>()
        var out: [LibBookItem] = []
        for b in localImportedBooks + books {
            if seen.insert(b.id).inserted { out.append(b) }
        }
        return out
    }

    var filteredBooks: [LibBookItem] {
        let base = allBooksCombined
        switch activeSection {
        case "阅读清单":
            return base.filter { shelfStatus[$0.id] == "阅读清单" }
        case "正在阅读":
            return base.filter { shelfStatus[$0.id] == "正在阅读" }
        case "已读完":
            return base.filter { shelfStatus[$0.id] == "已读完" }
        case "收藏":
            return base.filter { shelfStatus[$0.id] == "收藏" }
        case "本地导入":
            return localImportedBooks
        case "全部书籍":
            if activeCategory == "all" { return base }
            return base.filter { $0.category == activeCategory }
        default:
            return base
        }
    }

    var adminFilteredBooks: [LibBookItem] {
        let q = adminSearchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if q.isEmpty { return allBooksCombined }
        return allBooksCombined.filter {
            $0.title.lowercased().contains(q) || $0.author.lowercased().contains(q)
        }
    }

    var featuredReadingBook: LibBookItem? {
        if let active = allBooksCombined.first(where: { shelfStatus[$0.id] == "正在阅读" }) { return active }
        if let withCover = allBooksCombined.first(where: { ($0.coverURL?.isEmpty == false) || $0.localCoverPath != nil }) { return withCover }
        return allBooksCombined.first
    }

    var readingCount: Int { shelfStatus.values.filter { $0 == "正在阅读" }.count }
    var finishedCount: Int { shelfStatus.values.filter { $0 == "已读完" }.count }
    var goalProgress: Double {
        let target = max(1, dailyGoalMinutes * 60)
        return min(1.0, Double(todayReadSeconds) / Double(target))
    }

    // MARK: - Helpers

    private static func parseBook(_ dict: [String: Any]) -> LibBookItem? {
        let id = (dict["id"] as? String) ?? UUID().uuidString
        guard let title = dict["title"] as? String, !title.isEmpty else { return nil }
        let author = (dict["author"] as? String) ?? "未知作者"
        let category = (dict["category"] as? String) ?? "literature"
        let cover = dict["coverImage"] as? String
        let pdf = dict["pdfUrl"] as? String
        let epub = dict["epubUrl"] as? String
        let textURL = dict["textUrl"] as? String
        let fmt: String = {
            if let f = dict["formatType"] as? String, !f.isEmpty { return f.uppercased() }
            if pdf != nil { return "PDF" }
            if epub != nil { return "EPUB" }
            return "TEXT"
        }()
        var chapters: [LibChapter] = []
        if let chArr = dict["chapters"] as? [[String: Any]] {
            chapters = chArr.enumerated().map { idx, ch in
                LibChapter(
                    id: (ch["id"] as? String) ?? "ch-\(idx + 1)",
                    title: (ch["title"] as? String) ?? "第 \(idx + 1) 章",
                    content: (ch["content"] as? String) ?? ""
                )
            }
        }
        let full = (dict["content"] as? String) ?? chapters.map(\.content).joined(separator: "\n\n")
        let src = (dict["source"] as? String) ?? "earthone"
        let srcName = (dict["sourceName"] as? String) ?? sourceDisplayName(for: src)
        let rights = (dict["rightsClassification"] as? String) ?? "UNKNOWN"
        let lang = (dict["language"] as? String) ?? ""
        let year = (dict["year"] as? String) ?? ""
        let extURL = (dict["sourceUrl"] as? String) ?? (dict["externalReadUrl"] as? String)
        let dlCount = (dict["downloadLinks"] as? [String])?.count ?? 0
        let isbnVal: String? = {
            if let s = dict["isbn"] as? String, !s.isEmpty { return s }
            if let arr = dict["isbn"] as? [String], let first = arr.first { return first }
            return nil
        }()
        return LibBookItem(
            id: id,
            title: title,
            author: author,
            category: category,
            format: fmt,
            summary: (dict["description"] as? String) ?? "",
            coverURL: (cover?.isEmpty == false) ? cover : nil,
            localCoverPath: nil,
            pdfURL: pdf,
            localPDFPath: nil,
            source: src,
            sourceName: srcName,
            rightsClassification: rights,
            rightsNote: dict["rightsNote"] as? String,
            licenseURL: dict["licenseUrl"] as? String,
            availability: dict["availability"] as? String,
            language: lang,
            year: year,
            publisher: dict["publisher"] as? String,
            isbn: isbnVal,
            doi: dict["doi"] as? String,
            externalURL: extURL,
            providerFullTextURL: dict["providerFullTextUrl"] as? String,
            textURL: textURL,
            epubURL: epub,
            pageTitle: dict["pageTitle"] as? String,
            identifier: dict["identifier"] as? String,
            externalId: dict["externalId"] as? String,
            downloadLinksCount: dlCount,
            canImport: (dict["canImport"] as? Bool) ?? false,
            isLocalImport: false,
            chapters: chapters,
            fullContent: full
        )
    }

    private static func splitTextIntoChapters(_ text: String) -> [LibChapter] {
        let lines = text.components(separatedBy: .newlines)
        var chapters: [LibChapter] = []
        var currentTitle = "正文"
        var currentLines: [String] = []
        let headingRegex = try? NSRegularExpression(pattern: #"^(#{1,3}\s+.+|第[一二三四五六七八九十百千万0-9]+[章节回卷].*|Chapter\s+\d+.*)$"#)

        for line in lines {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            let range = NSRange(trimmed.startIndex..<trimmed.endIndex, in: trimmed)
            let isHeading = !trimmed.isEmpty && trimmed.count <= 48 && headingRegex?.firstMatch(in: trimmed, range: range) != nil
            if isHeading {
                let body = currentLines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
                if !body.isEmpty {
                    chapters.append(LibChapter(id: "ch-\(chapters.count + 1)", title: currentTitle, content: body))
                }
                currentTitle = trimmed.replacingOccurrences(of: #"^#{1,3}\s+"#, with: "", options: .regularExpression)
                currentLines = []
            } else {
                currentLines.append(line)
            }
        }
        let tail = currentLines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        if !tail.isEmpty {
            chapters.append(LibChapter(id: "ch-\(chapters.count + 1)", title: currentTitle, content: tail))
        }
        if chapters.isEmpty {
            return [LibChapter(id: "ch-1", title: "全文", content: text)]
        }
        return chapters
    }

    private static func firstRegexGroup(_ pattern: String, in text: String) -> String? {
        guard let re = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive, .dotMatchesLineSeparators]),
              let m = re.firstMatch(in: text, range: NSRange(text.startIndex..<text.endIndex, in: text)),
              m.numberOfRanges > 1,
              let r = Range(m.range(at: 1), in: text) else { return nil }
        return String(text[r]).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func stripHTMLToParagraphs(_ html: String, baseDirectory: URL? = nil, imageLookup: [String: URL] = [:]) -> String {
        var s = html
        s = s.replacingOccurrences(of: #"<script[\s\S]*?</script>"#, with: "", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"<style[\s\S]*?</style>"#, with: "", options: [.regularExpression, .caseInsensitive])

        // Preserve EPUB illustrations (<img src=...> & <image xlink:href=... / href=...>) as [[ONE_FIG:...]] tokens!
        if baseDirectory != nil || !imageLookup.isEmpty {
            let imgPattern = #"<(?:img|image)\b([^>]+)/?>"#
            if let rx = try? NSRegularExpression(pattern: imgPattern, options: [.caseInsensitive]) {
                let ns = s as NSString
                let matches = rx.matches(in: s, range: NSRange(location: 0, length: ns.length))
                var rebuilt = s
                for m in matches.reversed() {
                    let attrs = ns.substring(with: m.range(at: 1))
                    let rawSrc = firstRegexGroup(#"(?:src|xlink:href|href)\s*=\s*["']([^"']+)["']"#, in: attrs) ?? ""
                    let alt = decodeHTML(firstRegexGroup(#"alt\s*=\s*["']([^"']*)["']"#, in: attrs) ?? "")
                    let cleanSrc = (rawSrc.removingPercentEncoding ?? rawSrc)
                        .components(separatedBy: "#").first?
                        .components(separatedBy: "?").first?
                        .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    var resolvedURL: URL? = nil
                    if !cleanSrc.isEmpty, let base = baseDirectory {
                        let direct = URL(fileURLWithPath: cleanSrc, relativeTo: base).standardizedFileURL
                        if FileManager.default.fileExists(atPath: direct.path) {
                            resolvedURL = direct
                        }
                    }
                    if resolvedURL == nil, !cleanSrc.isEmpty {
                        let fname = (cleanSrc as NSString).lastPathComponent.lowercased()
                        resolvedURL = imageLookup[fname]
                    }
                    if let url = resolvedURL, let r = Range(m.range, in: rebuilt) {
                        let token = BookTextCleaner.encodeFigureToken(imagePath: url.path, alt: alt, caption: alt)
                        if !token.isEmpty {
                            rebuilt.replaceSubrange(r, with: "\n\n\(token)\n\n")
                        }
                    }
                }
                s = rebuilt
            }
        }

        s = s.replacingOccurrences(of: #"</(p|div|h1|h2|h3|h4|li|br|figure|figcaption)\s*>"#, with: "\n\n", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"<br\s*/?>"#, with: "\n", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"<[^>]+>"#, with: "", options: .regularExpression)
        s = decodeHTML(s)
        let paras = s.components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        return paras.joined(separator: "\n\n")
    }

    private static func decodeHTML(_ raw: String) -> String {
        raw.replacingOccurrences(of: "&nbsp;", with: " ")
           .replacingOccurrences(of: "&amp;", with: "&")
           .replacingOccurrences(of: "&lt;", with: "<")
           .replacingOccurrences(of: "&gt;", with: ">")
           .replacingOccurrences(of: "&quot;", with: "\"")
           .replacingOccurrences(of: "&#39;", with: "'")
    }
}

// MARK: - Apple Native PDFKit View (Zero WebKit!)

struct NativePDFKitView: NSViewRepresentable {
    let document: PDFDocument
    let twoUp: Bool
    let zoomFactor: CGFloat
    @Binding var currentPage: Int
    @Binding var selectedText: String

    func makeNSView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.displayDirection = .horizontal
        view.displayMode = twoUp ? .twoUp : .singlePageContinuous
        view.backgroundColor = NSColor(red: 0.94, green: 0.96, blue: 0.99, alpha: 1)
        view.document = document
        NotificationCenter.default.addObserver(
            context.coordinator,
            selector: #selector(Coordinator.pageChanged(_:)),
            name: .PDFViewPageChanged,
            object: view
        )
        NotificationCenter.default.addObserver(
            context.coordinator,
            selector: #selector(Coordinator.selectionChanged(_:)),
            name: .PDFViewSelectionChanged,
            object: view
        )
        return view
    }

    func updateNSView(_ nsView: PDFView, context: Context) {
        if nsView.document !== document { nsView.document = document }
        let target: PDFDisplayMode = twoUp ? .twoUp : .singlePageContinuous
        if nsView.displayMode != target { nsView.displayMode = target }
        if zoomFactor != 1.0 {
            let targetScale = nsView.scaleFactorForSizeToFit * zoomFactor
            if abs(nsView.scaleFactor - targetScale) > 0.04 {
                nsView.scaleFactor = targetScale
            }
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject {
        let parent: NativePDFKitView
        init(_ parent: NativePDFKitView) { self.parent = parent }
        @objc func pageChanged(_ note: Notification) {
            guard let view = note.object as? PDFView,
                  let page = view.currentPage,
                  let doc = view.document else { return }
            let idx = doc.index(for: page)
            DispatchQueue.main.async { self.parent.currentPage = idx + 1 }
        }
        @objc func selectionChanged(_ note: Notification) {
            guard let view = note.object as? PDFView else { return }
            let sel = view.currentSelection?.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !sel.isEmpty {
                DispatchQueue.main.async { self.parent.selectedText = sel }
            }
        }
    }
}

// MARK: - Clean Apple Books–Style Portrait Cover (Real Cover Only; Clean Cloth Fallback)

struct LibraryBookCoverView: View {
    @ObservedObject var lib: EarthOneLibraryStore
    let book: LibBookItem
    let palette: EarthOnePalette
    var cornerRadius: CGFloat = 10

    var body: some View {
        ZStack {
            if let localImg = lib.localCoverImage(for: book) {
                Image(nsImage: localImg)
                    .resizable()
                    .scaledToFill()
            } else if let raw = book.coverURL, let url = URL(string: raw), url.scheme == "https" {
                AsyncImage(url: url) { phase in
                    switch phase {
                    case .success(let image):
                        image.resizable().scaledToFill()
                    case .empty, .failure:
                        minimalClothCover
                    @unknown default:
                        minimalClothCover
                    }
                }
            } else {
                minimalClothCover
            }

            // Realistic 3D hardcover book-spine crease + subtle paper sheen
            HStack(spacing: 0) {
                LinearGradient(
                    colors: [Color.black.opacity(0.22), Color.white.opacity(0.24), Color.black.opacity(0.06), Color.clear],
                    startPoint: .leading,
                    endPoint: .trailing
                )
                .frame(width: 11)
                Spacer()
            }
        }
        .aspectRatio(2.0 / 3.0, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .stroke(
                    LinearGradient(
                        colors: [palette.glassHighlight.opacity(0.75), Color.black.opacity(palette.isDark ? 0.42 : 0.10)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    ),
                    lineWidth: 0.85
                )
        )
        .shadow(color: Color.black.opacity(palette.isDark ? 0.45 : 0.14), radius: 12, x: 0, y: 6)
        .shadow(color: Color.black.opacity(palette.isDark ? 0.25 : 0.06), radius: 3, x: 0, y: 1)
    }

    // Swiss Archival Platinum / Obsidian monochrome hardcover placeholder
    private var minimalClothCover: some View {
        let tone: Color = palette.isDark
            ? Color(red: 0.12, green: 0.12, blue: 0.13)
            : Color(red: 0.92, green: 0.92, blue: 0.91)
        return ZStack {
            tone
            RoundedRectangle(cornerRadius: max(4, cornerRadius - 4), style: .continuous)
                .stroke(palette.border, lineWidth: 0.7)
                .padding(8)
            VStack(spacing: 10) {
                Spacer()
                Text(book.title)
                    .font(.system(size: 13.5, weight: .semibold, design: .serif))
                    .foregroundStyle(palette.primaryText.opacity(0.92))
                    .multilineTextAlignment(.center)
                    .lineLimit(3)
                    .padding(.horizontal, 14)
                Rectangle()
                    .fill(palette.primaryText.opacity(0.28))
                    .frame(width: 24, height: 0.8)
                Text(book.author)
                    .font(.system(size: 10, weight: .regular))
                    .foregroundStyle(palette.secondaryText)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .padding(.horizontal, 14)
                Spacer()
            }
        }
    }
}

// MARK: - Complete Apple Books–Caliber Digital Library View

struct CompleteLibraryView: View {
    @ObservedObject var lib: EarthOneLibraryStore
    let palette: EarthOnePalette

    var body: some View {
        ZStack {
            HStack(spacing: 0) {
                librarySidebar
                Rectangle().fill(palette.border).frame(width: 1)

                VStack(spacing: 0) {
                    topToolbar
                    Rectangle().fill(palette.border.opacity(0.6)).frame(height: 1)

                    Group {
                        switch lib.activeSection {
                        case "全球检索":
                            globalSearchView
                        case "背考卡":
                            ScholarFlashcardDeckView(lib: lib, deck: LibraryExamFlashcardEngine.shared, palette: palette)
                        case "笔记与划线":
                            annotationsView
                        case "管理馆藏":
                            adminManageView
                        default:
                            libraryHomeAndGrid
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }

            if lib.isDropTargeted {
                RoundedRectangle(cornerRadius: 18)
                    .strokeBorder(style: StrokeStyle(lineWidth: 2.5, dash: [8]))
                    .foregroundStyle(palette.primaryText)
                    .background(palette.canvas.opacity(0.88))
                    .overlay(
                        VStack(spacing: 10) {
                            Image(systemName: "arrow.down.doc")
                                .font(.system(size: 38, weight: .light))
                                .foregroundStyle(palette.primaryText)
                            Text("松开即可导入书籍")
                                .font(.system(size: 18, weight: .semibold, design: .serif))
                                .foregroundStyle(palette.primaryText)
                            Text("支持 PDF · EPUB · TXT · Markdown")
                                .font(.system(size: 12))
                                .foregroundStyle(palette.secondaryText)
                        }
                    )
                    .padding(18)
                    .allowsHitTesting(false)
            }

            if !lib.ingestToast.isEmpty {
                VStack {
                    Spacer()
                    Text(lib.ingestToast)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(palette.inkButtonText)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 9)
                        .background(palette.inkButton)
                        .clipShape(Capsule())
                        .shadow(color: .black.opacity(0.18), radius: 10, y: 4)
                        .padding(.bottom, 24)
                }
                .allowsHitTesting(false)
            }
        }
        .sheet(isPresented: $lib.showScholarSheet) {
            LibraryScholarAISheet(lib: lib, palette: palette)
        }
        .sheet(isPresented: $lib.showSiriSheet) {
            LibrarySiriIntegrationSheet(lib: lib, palette: palette)
        }
        .onDrop(of: [.fileURL], isTargeted: $lib.isDropTargeted) { providers in
            var urls: [URL] = []
            let urlLock = NSLock()
            let group = DispatchGroup()
            for provider in providers {
                group.enter()
                _ = provider.loadObject(ofClass: URL.self) { url, _ in
                    defer { group.leave() }
                    if let url {
                        urlLock.lock()
                        urls.append(url)
                        urlLock.unlock()
                    }
                }
            }
            group.notify(queue: .main) {
                if !urls.isEmpty { lib.importFiles(urls: urls) }
            }
            return true
        }
        .sheet(item: $lib.detailBook) { book in
            bookDetailSheet(book)
        }
        .sheet(item: $lib.editingBook) { book in
            editBookSheet(book)
        }
    }

    // MARK: - Top Toolbar (Clean Apple Books Search + Prominent Import Button)

    private var topToolbar: some View {
        HStack(spacing: 14) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 12.5))
                    .foregroundStyle(palette.secondaryText)
                TextField("搜索书名、作者、ISBN 或 DOI...", text: $lib.searchQuery)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13))
                    .foregroundStyle(palette.primaryText)
                    .onSubmit {
                        lib.activeSection = "全球检索"
                        Task { await lib.performSearch() }
                    }
                if !lib.searchQuery.isEmpty {
                    Button { lib.searchQuery = "" } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 12))
                            .foregroundStyle(palette.secondaryText.opacity(0.7))
                    }
                    .buttonStyle(.plain)
                }
                if lib.isLoading || lib.isSearching {
                    ProgressView().controlSize(.small)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
            .frame(maxWidth: 460)
            .earthOneGlassCapsule(palette: palette, interactive: false)

            Spacer()

            Menu {
                Button {
                    lib.showScholarSheet = true
                } label: {
                    Label("AI 馆长", systemImage: "sparkles")
                }
                Button {
                    lib.showSiriSheet = true
                } label: {
                    Label("Siri 快捷指令", systemImage: "waveform.circle")
                }
            } label: {
                Image(systemName: "ellipsis.circle")
                    .font(.system(size: 17, weight: .regular))
                    .foregroundStyle(palette.primaryText.opacity(0.86))
                    .frame(width: 30, height: 30)
            }
            .menuStyle(.borderlessButton)
            .fixedSize()
            .help("更多工具")

            Button {
                lib.openImportPanel()
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "plus")
                        .font(.system(size: 11.5, weight: .semibold))
                    Text("导入书籍")
                        .font(.system(size: 12.5, weight: .medium))
                }
                .foregroundStyle(palette.inkButtonText)
                .padding(.horizontal, 16)
                .padding(.vertical, 7.5)
                .earthOneGlassCapsule(palette: palette, interactive: true, emphasized: true)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 26)
        .padding(.vertical, 12)
        .background(Color.clear)
    }

    // MARK: - Clean Non-Duplicated Sidebar

    private var librarySidebar: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("图书馆")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(palette.secondaryText)
                .padding(.horizontal, 10)
                .padding(.bottom, 4)

            ForEach(EarthOneLibraryStore.discoverNav, id: \.0) { label, icon in
                let count: Int? = label == "全部书籍" ? lib.allBooksCombined.count : nil
                sidebarRow(label, icon: icon, count: count)
            }

            Divider().padding(.vertical, 10)

            Text("我的书架")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(palette.secondaryText)
                .padding(.horizontal, 10)
                .padding(.bottom, 4)

            ForEach(EarthOneLibraryStore.shelfNav, id: \.0) { label, icon in
                sidebarRow(label, icon: icon, count: shelfBadgeCount(for: label))
            }

            Spacer()

            // Prominent Import Card inside sidebar too (impossible to miss)
            Button { lib.openImportPanel() } label: {
                HStack(spacing: 8) {
                    Image(systemName: "square.and.arrow.down")
                        .font(.system(size: 12))
                    VStack(alignment: .leading, spacing: 1) {
                        Text("导入本地书籍")
                            .font(.system(size: 11.5, weight: .semibold))
                        Text("PDF · EPUB · TXT · MD")
                            .font(.system(size: 9.5))
                            .foregroundStyle(palette.secondaryText)
                    }
                    Spacer()
                }
                .foregroundStyle(palette.primaryText)
                .padding(.horizontal, 10)
                .padding(.vertical, 9)
                .background(palette.surfaceElevated)
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 10))
            }
            .buttonStyle(.plain)

            // Quiet daily goal summary
            HStack(spacing: 8) {
                ZStack {
                    Circle().stroke(palette.border, lineWidth: 2.5)
                    Circle()
                        .trim(from: 0, to: lib.goalProgress)
                        .stroke(palette.primaryText, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                }
                .frame(width: 24, height: 24)
                VStack(alignment: .leading, spacing: 1) {
                    Text("今日 \(formatMinutes(lib.todayReadSeconds))")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(palette.primaryText)
                    Text("目标 \(lib.dailyGoalMinutes) 分钟 · \(lib.readingCount) 本在读")
                        .font(.system(size: 9.5))
                        .foregroundStyle(palette.secondaryText)
                }
                Spacer()
            }
            .padding(10)
            .background(palette.surfaceElevated)
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .padding(.top, 6)
            .padding(.bottom, 12)
        }
        .padding(.horizontal, 10)
        .padding(.top, 16)
        .frame(width: 200)
        .background(Color.clear)
    }

    private func shelfBadgeCount(for label: String) -> Int? {
        switch label {
        case "正在阅读": return lib.allBooksCombined.filter { lib.shelfStatus[$0.id] == "正在阅读" }.count
        case "背考卡":
            let due = LibraryExamFlashcardEngine.shared.dueCount
            return due > 0 ? due : (LibraryExamFlashcardEngine.shared.cards.isEmpty ? nil : LibraryExamFlashcardEngine.shared.cards.count)
        case "阅读清单": return lib.allBooksCombined.filter { lib.shelfStatus[$0.id] == "阅读清单" }.count
        case "已读完": return lib.allBooksCombined.filter { lib.shelfStatus[$0.id] == "已读完" }.count
        case "收藏": return lib.allBooksCombined.filter { lib.shelfStatus[$0.id] == "收藏" }.count
        case "本地导入": return lib.localImportedBooks.count
        case "笔记与划线": return lib.annotations.count
        default: return nil
        }
    }

    private func sidebarRow(_ label: String, icon: String, count: Int?) -> some View {
        let active = lib.activeSection == label
        return Button { lib.activeSection = label } label: {
            HStack(spacing: 9) {
                Image(systemName: icon)
                    .font(.system(size: 12.5))
                    .foregroundStyle(active ? palette.primaryText : palette.secondaryText)
                    .frame(width: 16)
                Text(label)
                    .font(.system(size: 12.5, weight: active ? .semibold : .regular))
                    .foregroundStyle(active ? palette.primaryText : palette.secondaryText)
                Spacer()
                if let c = count, c > 0 {
                    Text("\(c)")
                        .font(.system(size: 10.5))
                        .foregroundStyle(palette.secondaryText)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6.5)
            .background(active ? Color.black.opacity(palette.isDark ? 0.35 : 0.06) : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
    }

    // MARK: - Home & Shelf Grid (True Apple Books 2:3 Proportions, Zero Clutter)

    private var libraryHomeAndGrid: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                HStack(alignment: .firstTextBaseline) {
                    Text(lib.activeSection)
                        .font(.system(size: 30, weight: .bold, design: .serif))
                        .foregroundStyle(palette.primaryText)
                    Spacer()
                    if lib.activeSection == "本地导入" {
                        Text("也可直接拖拽 PDF / EPUB / TXT / MD 到此窗口")
                            .font(.system(size: 11.5))
                            .foregroundStyle(palette.secondaryText)
                    }
                }

                if lib.activeSection == "主页" {
                    // Featured Book + Daily Goal Ring
                    if let feat = lib.featuredReadingBook {
                        HStack(spacing: 18) {
                            HStack(spacing: 22) {
                                LibraryBookCoverView(lib: lib, book: feat, palette: palette, cornerRadius: 12)
                                    .frame(width: 120)
                                VStack(alignment: .leading, spacing: 9) {
                                    Text(lib.shelfStatus[feat.id] == "正在阅读" ? "CONTINUE READING" : "CURATOR'S PICK")
                                        .font(.system(size: 10, weight: .semibold))
                                        .tracking(1.6)
                                        .foregroundStyle(palette.secondaryText)
                                    Text(feat.title)
                                        .font(.system(size: 27, weight: .semibold, design: .serif))
                                        .foregroundStyle(palette.primaryText)
                                        .lineLimit(2)
                                    Text("\(feat.author) · \(feat.sourceName)")
                                        .font(.system(size: 12.5))
                                        .foregroundStyle(palette.secondaryText)
                                    if lib.progressFraction(for: feat.id) > 0 {
                                        ProgressView(value: lib.progressFraction(for: feat.id))
                                            .tint(palette.primaryText)
                                            .frame(maxWidth: 220)
                                    }
                                    HStack(spacing: 10) {
                                        Button {
                                            lib.openBook(feat)
                                        } label: {
                                            Text("立即阅读")
                                                .font(.system(size: 12.5, weight: .medium))
                                                .foregroundStyle(palette.inkButtonText)
                                                .padding(.horizontal, 20)
                                                .padding(.vertical, 8.5)
                                                .earthOneGlassCapsule(palette: palette, interactive: true, emphasized: true)
                                        }
                                        .buttonStyle(.plain)

                                        Button {
                                            lib.detailBook = feat
                                        } label: {
                                            Text("书籍详情")
                                                .font(.system(size: 12.5, weight: .medium))
                                                .foregroundStyle(palette.primaryText)
                                                .padding(.horizontal, 15)
                                                .padding(.vertical, 8.5)
                                                .earthOneGlassCapsule(palette: palette, interactive: true)
                                        }
                                        .buttonStyle(.plain)

                                        Button {
                                            lib.activeSection = "背考卡"
                                        } label: {
                                            HStack(spacing: 4) {
                                                Image(systemName: "rectangle.stack.badge.sparkles").font(.system(size: 10.5))
                                                Text("背考卡 (\(LibraryExamFlashcardEngine.shared.dueCount))")
                                            }
                                            .font(.system(size: 12, weight: .medium))
                                            .foregroundStyle(palette.primaryText)
                                            .padding(.horizontal, 14)
                                            .padding(.vertical, 8.5)
                                            .earthOneGlassCapsule(palette: palette, interactive: true)
                                        }
                                        .buttonStyle(.plain)

                                        Button {
                                            lib.showScholarSheet = true
                                        } label: {
                                            HStack(spacing: 4) {
                                                Image(systemName: "sparkles").font(.system(size: 10.5))
                                                Text("AI 馆长导读")
                                            }
                                            .font(.system(size: 12, weight: .medium))
                                            .foregroundStyle(palette.primaryText)
                                            .padding(.horizontal, 14)
                                            .padding(.vertical, 8.5)
                                            .earthOneGlassCapsule(palette: palette, interactive: true)
                                        }
                                        .buttonStyle(.plain)
                                    }
                                    .padding(.top, 5)
                                }
                                Spacer(minLength: 0)
                            }
                            .padding(24)
                            .earthOneLiquidGlass(cornerRadius: 24, palette: palette, interactive: false, clearStyle: true)

                            // Pure Monochrome Ink Reading Goal Ring inside Neutral Liquid Glass
                            VStack(spacing: 11) {
                                ZStack {
                                    Circle().stroke(palette.border, lineWidth: 6.5)
                                    Circle()
                                        .trim(from: 0, to: lib.goalProgress)
                                        .stroke(palette.primaryText, style: StrokeStyle(lineWidth: 6.5, lineCap: .round))
                                        .rotationEffect(.degrees(-90))
                                    VStack(spacing: 2) {
                                        Text(formatMMSS(lib.todayReadSeconds))
                                            .font(.system(size: 20, weight: .semibold, design: .serif))
                                            .monospacedDigit()
                                            .foregroundStyle(palette.primaryText)
                                        Text("今日已读")
                                            .font(.system(size: 10, weight: .medium))
                                            .foregroundStyle(palette.secondaryText)
                                    }
                                }
                                .frame(width: 112, height: 112)
                                Text("目标 \(lib.dailyGoalMinutes) 分钟")
                                    .font(.system(size: 11.5, weight: .medium))
                                    .foregroundStyle(palette.secondaryText)
                            }
                            .padding(22)
                            .frame(width: 200)
                            .earthOneLiquidGlass(cornerRadius: 24, palette: palette, interactive: false, clearStyle: true)
                        }
                    } else {
                        emptyLibraryBanner
                    }

                    // Clean 2:3 Home Bookshelf Section
                    if !lib.allBooksCombined.isEmpty {
                        VStack(alignment: .leading, spacing: 14) {
                            HStack {
                                Text("馆藏精选")
                                    .font(.system(size: 18, weight: .semibold, design: .serif))
                                    .foregroundStyle(palette.primaryText)
                                Spacer()
                                Button("查看全部") { lib.activeSection = "全部书籍" }
                                    .font(.system(size: 12))
                                    .foregroundStyle(palette.secondaryText)
                                    .buttonStyle(.plain)
                            }
                            cleanBookGrid(Array(lib.allBooksCombined.prefix(12)))
                        }
                    }

                    // Arabic Official Portals Strip (from DigitalLibrary.tsx)
                    arabicPortalsCard
                } else {
                    if lib.activeSection == "全部书籍" {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(EarthOneLibraryStore.categories, id: \.0) { cid, label in
                                    let active = lib.activeCategory == cid
                                    Button(label) { lib.activeCategory = cid }
                                        .font(.system(size: 12, weight: active ? .semibold : .regular))
                                        .foregroundStyle(active ? palette.inkButtonText : palette.secondaryText)
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 6)
                                        .background(active ? palette.inkButton : palette.surfaceElevated)
                                        .overlay(Capsule().stroke(palette.border, lineWidth: active ? 0 : 1))
                                        .clipShape(Capsule())
                                        .buttonStyle(.plain)
                                }
                            }
                        }
                    }

                    if lib.filteredBooks.isEmpty {
                        emptySectionView
                    } else {
                        cleanBookGrid(lib.filteredBooks)
                    }
                }
            }
            .padding(28)
        }
    }

    // Apple Books–style calm 2:3 portrait cover grid (NO cluttered pill buttons!)
    private func cleanBookGrid(_ items: [LibBookItem]) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 142, maximum: 175), spacing: 22)], alignment: .leading, spacing: 26) {
            ForEach(items) { book in
                Button {
                    lib.openBook(book)
                } label: {
                    VStack(alignment: .leading, spacing: 8) {
                        ZStack(alignment: .topTrailing) {
                            LibraryBookCoverView(lib: lib, book: book, palette: palette, cornerRadius: 10)
                            if book.format == "PDF" || book.format == "EPUB" {
                                Text(book.format)
                                    .font(.system(size: 9, weight: .bold))
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(Color.black.opacity(0.62))
                                    .clipShape(Capsule())
                                    .padding(7)
                            }
                        }
                        if lib.progressFraction(for: book.id) > 0 {
                            GeometryReader { geo in
                                ZStack(alignment: .leading) {
                                    Capsule().fill(palette.border)
                                    Capsule().fill(palette.primaryText)
                                        .frame(width: geo.size.width * lib.progressFraction(for: book.id))
                                }
                            }
                            .frame(height: 3)
                        }
                        Text(book.title)
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(palette.primaryText)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                        Text(book.author)
                            .font(.system(size: 11))
                            .foregroundStyle(palette.secondaryText)
                            .lineLimit(1)
                    }
                }
                .buttonStyle(.plain)
                .contextMenu {
                    Button("立即阅读") { lib.openBook(book) }
                    Button("查看详情") { lib.detailBook = book }
                    Divider()
                    Button("标为正在阅读") { lib.setStatus(bookId: book.id, status: "正在阅读") }
                    Button("加入阅读清单") { lib.setStatus(bookId: book.id, status: "阅读清单") }
                    Button("标为已读完") { lib.setStatus(bookId: book.id, status: "已读完") }
                    Button("收藏") { lib.setStatus(bookId: book.id, status: "收藏") }
                    if lib.shelfStatus[book.id] != nil {
                        Button("移出书架") { lib.setStatus(bookId: book.id, status: nil) }
                    }
                    if let raw = book.externalURL, let url = URL(string: raw) {
                        Divider()
                        Button("在来源平台查看") { NSWorkspace.shared.open(url) }
                    }
                    if book.isLocalImport {
                        Divider()
                        Button("删除本地导入", role: .destructive) {
                            Task { await lib.deleteBook(book) }
                        }
                    }
                }
            }
        }
    }

    private var emptyLibraryBanner: some View {
        VStack(spacing: 14) {
            Image(systemName: "books.vertical")
                .font(.system(size: 36, weight: .light))
                .foregroundStyle(palette.secondaryText)
            Text("书库还是空的")
                .font(.system(size: 19, weight: .semibold, design: .serif))
                .foregroundStyle(palette.primaryText)
            Text("点击右上角「导入书籍」添加本地 PDF / EPUB / TXT，或在上方搜索全球 14 大图书馆馆藏。")
                .font(.system(size: 12.5))
                .foregroundStyle(palette.secondaryText)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 420)
            HStack(spacing: 10) {
                Button { lib.openImportPanel() } label: {
                    Text("导入本地书籍")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(palette.inkButtonText)
                        .padding(.horizontal, 18)
                        .padding(.vertical, 8)
                        .background(palette.inkButton)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)

                Button { lib.activeSection = "全球检索" } label: {
                    Text("检索全球馆藏")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(palette.primaryText)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .background(palette.surfaceElevated)
                        .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(44)
        .frame(maxWidth: .infinity)
        .background(palette.surfaceElevated)
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(palette.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 18))
    }

    private var emptySectionView: some View {
        VStack(spacing: 10) {
            Image(systemName: lib.activeSection == "本地导入" ? "square.and.arrow.down" : "bookmark")
                .font(.system(size: 28, weight: .light))
                .foregroundStyle(palette.secondaryText)
            Text("这里还没有书籍")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(palette.primaryText)
            if lib.activeSection == "本地导入" {
                Button("选择文件导入 (PDF / EPUB / TXT / MD)") { lib.openImportPanel() }
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(palette.inkButtonText)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .background(palette.inkButton)
                    .clipShape(Capsule())
                    .buttonStyle(.plain)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 60)
    }

    private var arabicPortalsCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("阿拉伯语馆藏官方入口 · 仅跳转，不复制全文")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(palette.secondaryText)
            HStack(spacing: 8) {
                ForEach(EarthOneLibraryStore.arabicPortals, id: \.0) { name, raw in
                    Button {
                        if let url = URL(string: raw) { NSWorkspace.shared.open(url) }
                    } label: {
                        HStack(spacing: 5) {
                            Text(name).font(.system(size: 12))
                            Image(systemName: "arrow.up.right").font(.system(size: 9.5))
                        }
                        .foregroundStyle(palette.primaryText)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(palette.surfaceElevated)
                        .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    // MARK: - Global 14-Connector Search (4 Clean Dropdown Filters, Zero Pill Clutter!)

    private var globalSearchView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("全球馆藏检索")
                        .font(.system(size: 30, weight: .bold, design: .serif))
                        .foregroundStyle(palette.primaryText)
                    Text("支持书名、作者、ISBN、DOI 多语言联合检索（OpenAlex 支持 author: / institution:）。")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.secondaryText)
                }

                // Clean 4-Facet Dropdown Bar (Aligned with searchFilters.ts)
                if !lib.searchResults.isEmpty {
                    HStack(spacing: 12) {
                        Picker("来源", selection: $lib.selectedSourceFilter) {
                            Text("全部来源 (\(lib.searchResults.count))").tag("ALL")
                            ForEach(lib.searchSourceFacets, id: \.0) { id, name, count in
                                Text("\(name) (\(count))").tag(id)
                            }
                        }
                        .pickerStyle(.menu)
                        .frame(maxWidth: 210)

                        Picker("语言", selection: $lib.selectedLanguageFilter) {
                            Text("全部语言").tag("ALL")
                            ForEach(lib.searchLanguageFacets, id: \.0) { id, label, count in
                                Text("\(label) (\(count))").tag(id)
                            }
                        }
                        .pickerStyle(.menu)
                        .frame(maxWidth: 150)

                        Picker("年份", selection: $lib.selectedYearFilter) {
                            Text("全部年份").tag("ALL")
                            ForEach(lib.searchYearFacets, id: \.0) { id, label, count in
                                Text("\(label) (\(count))").tag(id)
                            }
                        }
                        .pickerStyle(.menu)
                        .frame(maxWidth: 150)

                        Picker("权利", selection: $lib.selectedRightsFilter) {
                            Text("全部权利状态").tag("ALL")
                            ForEach(lib.searchRightsFacets, id: \.0) { code, label, count in
                                Text("\(label) (\(count))").tag(code)
                            }
                        }
                        .pickerStyle(.menu)
                        .frame(maxWidth: 220)

                        Spacer()
                        Text("\(lib.filteredSearchResults.count) / \(lib.searchResults.count) 条")
                            .font(.system(size: 11.5))
                            .foregroundStyle(palette.secondaryText)
                    }
                    .padding(12)
                    .background(palette.surfaceElevated)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }

                // Provider statuses (compact single-line summary)
                if !lib.sourceStatuses.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(lib.sourceStatuses) { st in
                                let label: String = {
                                    switch st.status {
                                    case "ok": return "\(st.name) \(st.count)"
                                    case "disabled": return "\(st.name) 未启用"
                                    case "unsupported": return "\(st.name) 不适用"
                                    default: return "\(st.name) 失败"
                                    }
                                }()
                                Text(label)
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(st.status == "ok" ? palette.primaryText : palette.secondaryText)
                                    .padding(.horizontal, 9)
                                    .padding(.vertical, 4)
                                    .background(palette.surfaceElevated)
                                    .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                                    .clipShape(Capsule())
                            }
                        }
                    }
                }

                if !lib.ingestError.isEmpty {
                    Text(lib.ingestError)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Color.red.opacity(0.85))
                }

                if lib.isSearching {
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small)
                        Text("正在检索全球 14 个图书馆与学术数据源...")
                            .font(.system(size: 12.5))
                            .foregroundStyle(palette.secondaryText)
                    }
                    .padding(.vertical, 20)
                }

                if !lib.filteredSearchResults.isEmpty {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 320), spacing: 14)], spacing: 14) {
                        ForEach(lib.filteredSearchResults) { book in
                            searchResultCard(book)
                        }
                    }
                } else if !lib.isSearching && lib.searchQuery.isEmpty {
                    arabicPortalsCard
                }
            }
            .padding(28)
        }
    }

    private func searchResultCard(_ book: LibBookItem) -> some View {
        HStack(alignment: .top, spacing: 14) {
            LibraryBookCoverView(lib: lib, book: book, palette: palette, cornerRadius: 8)
                .frame(width: 72)

            VStack(alignment: .leading, spacing: 5) {
                Text(book.title)
                    .font(.system(size: 13.5, weight: .semibold, design: .serif))
                    .foregroundStyle(palette.primaryText)
                    .lineLimit(2)
                Text("\(book.author)\(book.year.isEmpty ? "" : " · \(book.year)")")
                    .font(.system(size: 11))
                    .foregroundStyle(palette.secondaryText)
                    .lineLimit(1)
                Text("\(book.sourceName) · \(EarthOneLibraryStore.rightsLabel(for: book.rightsClassification))")
                    .font(.system(size: 10))
                    .foregroundStyle(palette.secondaryText)
                    .lineLimit(1)

                if !book.summary.isEmpty {
                    Text(book.summary)
                        .font(.system(size: 11))
                        .foregroundStyle(palette.secondaryText.opacity(0.9))
                        .lineLimit(2)
                }

                HStack(spacing: 6) {
                    if book.canImport {
                        Button {
                            Task { await lib.ingestBook(book) }
                        } label: {
                            Text(lib.ingestingBookId == book.id ? "收录中..." : "收录入库")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(palette.inkButtonText)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(palette.inkButton)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(lib.ingestingBookId == book.id)
                    }
                    if let raw = book.externalURL, let url = URL(string: raw) {
                        Button("来源页面") { NSWorkspace.shared.open(url) }
                            .font(.system(size: 11))
                            .foregroundStyle(palette.primaryText)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(palette.surface)
                            .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                            .clipShape(Capsule())
                            .buttonStyle(.plain)
                    }
                    Button("详情") { lib.detailBook = book }
                        .font(.system(size: 11))
                        .foregroundStyle(palette.secondaryText)
                        .buttonStyle(.plain)
                }
                .padding(.top, 2)
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .background(palette.surfaceElevated)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14))
    }

    // MARK: - Annotations View

    private var annotationsView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .center) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("EXCERPTS & ANNOTATIONS")
                            .font(.system(size: 10, weight: .semibold, design: .rounded))
                            .tracking(1.6)
                            .foregroundStyle(palette.champagneGold)
                        Text("笔记与划线")
                            .font(.system(size: 30, weight: .bold, design: .serif))
                            .foregroundStyle(palette.primaryText)
                    }
                    Spacer()
                    if !lib.annotations.isEmpty {
                        Button {
                            lib.exportAllAnnotationsToDesktop()
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "square.and.arrow.up")
                                    .font(.system(size: 11.5, weight: .semibold))
                                Text("导出全部笔记 (.md)")
                                    .font(.system(size: 12, weight: .semibold))
                            }
                            .foregroundStyle(palette.inkButtonText)
                            .padding(.horizontal, 15)
                            .padding(.vertical, 8)
                            .background(palette.inkButton, in: Capsule())
                            .overlay(Capsule().stroke(palette.champagneGold.opacity(0.45), lineWidth: 0.8))
                        }
                        .buttonStyle(.plain)
                    }
                }
                if lib.annotations.isEmpty {
                    Text("在阅读器内点击底部「划线 / 笔记」即可保存，所有笔记会自动汇总在此。")
                        .font(.system(size: 13))
                        .foregroundStyle(palette.secondaryText)
                } else {
                    ForEach(lib.annotations) { ann in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text(ann.bookTitle).font(.system(size: 12, weight: .semibold)).foregroundStyle(palette.primaryText)
                                Spacer()
                                Button("删除") { lib.deleteAnnotation(ann.id) }
                                    .font(.system(size: 11)).foregroundStyle(.red).buttonStyle(.plain)
                            }
                            Text(ann.selectedText)
                                .font(.system(size: 13.5, design: .serif))
                                .padding(12)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(palette.surface)
                                .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 0.6))
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                            if !ann.note.isEmpty {
                                Text("笔记：\(ann.note)").font(.system(size: 12.5)).foregroundStyle(palette.primaryText)
                            }
                            if let ai = ann.aiExplanation, !ai.isEmpty {
                                Text("AI 解答：\(ai)").font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                            }
                            if let cit = ann.citation {
                                Text("来源：《\(cit.title)》· \(cit.author) · \(cit.location)")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(palette.secondaryText)
                            }
                        }
                        .padding(16)
                        .background(palette.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                    }
                }
            }
            .padding(28)
        }
    }

    // MARK: - Admin Management View (Aligned with AdminLibrary.tsx)

    private var adminManageView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("管理馆藏")
                        .font(.system(size: 30, weight: .bold, design: .serif))
                        .foregroundStyle(palette.primaryText)
                    Spacer()
                    Button("导入本地书籍") { lib.openImportPanel() }
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(palette.inkButtonText)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 7)
                        .background(palette.inkButton)
                        .clipShape(Capsule())
                        .buttonStyle(.plain)
                }

                TextField("筛选书名或作者...", text: $lib.adminSearchQuery)
                    .textFieldStyle(.roundedBorder)
                    .frame(maxWidth: 320)

                ForEach(lib.adminFilteredBooks) { book in
                    HStack(spacing: 12) {
                        LibraryBookCoverView(lib: lib, book: book, palette: palette, cornerRadius: 6)
                            .frame(width: 40)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(book.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(palette.primaryText)
                            Text("\(book.author) · \(book.sourceName) · \(book.format)")
                                .font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                        }
                        Spacer()
                        Button("编辑") { lib.beginEditBook(book) }
                            .font(.system(size: 11.5)).buttonStyle(.bordered).controlSize(.small)
                        Button("删除", role: .destructive) {
                            Task { await lib.deleteBook(book) }
                        }
                        .font(.system(size: 11.5)).buttonStyle(.bordered).controlSize(.small)
                    }
                    .padding(12)
                    .background(palette.surfaceElevated)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }
            .padding(28)
        }
    }

    // MARK: - Complete Book Detail Sheet (Aligned with DigitalLibrary.tsx Detail View)

    private func bookDetailSheet(_ book: LibBookItem) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(alignment: .top, spacing: 22) {
                LibraryBookCoverView(lib: lib, book: book, palette: palette, cornerRadius: 12)
                    .frame(width: 150)

                VStack(alignment: .leading, spacing: 8) {
                    Text(book.sourceName)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(palette.secondaryText)
                    Text(book.title)
                        .font(.system(size: 24, weight: .bold, design: .serif))
                        .foregroundStyle(palette.primaryText)
                    Text(book.author)
                        .font(.system(size: 13.5))
                        .foregroundStyle(palette.secondaryText)

                    // Real metadata only
                    HStack(spacing: 8) {
                        metaBadge(EarthOneLibraryStore.rightsLabel(for: book.rightsClassification))
                        if !book.language.isEmpty { metaBadge(book.language.uppercased()) }
                        if !book.year.isEmpty { metaBadge(book.year) }
                        metaBadge(book.format)
                    }
                    .padding(.top, 2)

                    if let note = book.rightsNote, !note.isEmpty {
                        Text(note)
                            .font(.system(size: 11))
                            .foregroundStyle(palette.secondaryText)
                            .lineLimit(2)
                    }

                    Text(book.summary.isEmpty ? "暂无简介" : book.summary)
                        .font(.system(size: 12.5))
                        .foregroundStyle(palette.primaryText.opacity(0.85))
                        .lineLimit(5)
                        .padding(.top, 4)

                    if !book.chapters.isEmpty {
                        Text("目录 · 共 \(book.chapters.count) 章")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(palette.secondaryText)
                            .padding(.top, 4)
                    }
                }
                Spacer(minLength: 0)
            }

            Divider()

            HStack(spacing: 10) {
                if book.canImport && !book.isLocalImport && book.chapters.isEmpty && book.localPDFPath == nil {
                    Button {
                        Task { await lib.ingestBook(book) }
                    } label: {
                        Text("收录并阅读")
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(palette.inkButtonText)
                            .padding(.horizontal, 18)
                            .padding(.vertical, 8)
                            .background(palette.inkButton)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                } else {
                    Button {
                        lib.detailBook = nil
                        lib.openBook(book)
                    } label: {
                        Text("立即阅读")
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(palette.inkButtonText)
                            .padding(.horizontal, 18)
                            .padding(.vertical, 8)
                            .background(palette.inkButton)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }

                Menu(lib.shelfStatus[book.id] ?? "加入书架") {
                    Button("正在阅读") { lib.setStatus(bookId: book.id, status: "正在阅读") }
                    Button("阅读清单") { lib.setStatus(bookId: book.id, status: "阅读清单") }
                    Button("已读完") { lib.setStatus(bookId: book.id, status: "已读完") }
                    Button("收藏") { lib.setStatus(bookId: book.id, status: "收藏") }
                    if lib.shelfStatus[book.id] != nil {
                        Divider()
                        Button("移出书架") { lib.setStatus(bookId: book.id, status: nil) }
                    }
                }
                .menuStyle(.borderedButton)
                .fixedSize()

                if let raw = book.externalURL, let url = URL(string: raw) {
                    Button("官方来源") { NSWorkspace.shared.open(url) }
                        .buttonStyle(.bordered)
                }
                if let raw = book.providerFullTextURL, let url = URL(string: raw), raw != book.externalURL {
                    Button("官方全文") { NSWorkspace.shared.open(url) }
                        .buttonStyle(.bordered)
                }
                if let raw = book.licenseURL, let url = URL(string: raw) {
                    Button("许可证") { NSWorkspace.shared.open(url) }
                        .buttonStyle(.bordered)
                }

                Spacer()
                Button("关闭") { lib.detailBook = nil }
                    .buttonStyle(.plain)
                    .foregroundStyle(palette.secondaryText)
            }
        }
        .padding(26)
        .frame(width: 640)
    }

    private func metaBadge(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 10.5))
            .foregroundStyle(palette.primaryText)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(palette.surface)
            .overlay(Capsule().stroke(palette.border, lineWidth: 1))
            .clipShape(Capsule())
    }

    // MARK: - Edit Metadata Sheet

    private func editBookSheet(_ initial: LibBookItem) -> some View {
        EditBookSheetView(book: initial, lib: lib)
    }

    private func formatMinutes(_ secs: Int) -> String {
        let mins = secs / 60
        if mins < 1 { return "\(secs) 秒" }
        return "\(mins) 分钟"
    }

    private func formatMMSS(_ secs: Int) -> String {
        String(format: "%02d:%02d", secs / 60, secs % 60)
    }
}

struct EditBookSheetView: View {
    @ObservedObject var lib: EarthOneLibraryStore
    private let original: LibBookItem

    init(book: LibBookItem, lib: EarthOneLibraryStore) {
        self.lib = lib
        self.original = book
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("编辑书籍信息")
                .font(.system(size: 18, weight: .bold, design: .serif))
            Form {
                TextField("书名", text: $lib.editTitle)
                TextField("作者", text: $lib.editAuthor)
                Picker("分类", selection: $lib.editCategory) {
                    ForEach(EarthOneLibraryStore.categories.filter { $0.0 != "all" }, id: \.0) { id, label in
                        Text(label).tag(id)
                    }
                }
                TextField("出版年份", text: $lib.editYear)
                TextField("语言", text: $lib.editLanguage)
                TextField("简介", text: $lib.editSummary, axis: .vertical).lineLimit(3...6)
            }
            HStack {
                Spacer()
                Button("取消") { lib.editingBook = nil }
                Button("保存") {
                    var updated = original
                    updated.title = lib.editTitle
                    updated.author = lib.editAuthor
                    updated.category = lib.editCategory
                    updated.year = lib.editYear
                    updated.language = lib.editLanguage
                    updated.summary = lib.editSummary
                    Task { await lib.updateBookMetadata(updated) }
                }
                .keyboardShortcut(.defaultAction)
            }
        }
        .padding(22)
        .frame(width: 460)
    }
}

// MARK: - Flagship Reading Engine + AI 点读 (Two-Page / Single-Page / Focus / PDFKit / 10-Lang TTS)

struct CompleteBookReaderOverlay: View {
    @ObservedObject var lib: EarthOneLibraryStore
    let book: LibBookItem

    private var readerFont: Font {
        switch lib.readerFontDesign {
        case 1: return .system(size: lib.readerFontSize, design: .default)
        case 2: return .system(size: lib.readerFontSize, design: .monospaced)
        default: return .system(size: lib.readerFontSize, design: .serif)
        }
    }

    private var themeBG: Color {
        switch lib.readerSurface {
        case 1: return Color(red: 0.948, green: 0.908, blue: 0.825) // 皇室羊皮卷
        case 2: return Color(red: 0.085, green: 0.085, blue: 0.088) // 午夜墨黑
        case 3: return Color(red: 0.915, green: 0.948, blue: 0.912) // 护眼松绿
        case 4: return Color.white                                 // 象牙纯白
        default: return Color(red: 0.988, green: 0.982, blue: 0.965) // 羊皮宣纸
        }
    }

    private var themeInk: Color {
        lib.readerSurface == 2 ? Color.white.opacity(0.92) : Color(red: 0.14, green: 0.12, blue: 0.10)
    }

    private var themeMuted: Color {
        lib.readerSurface == 2 ? Color.white.opacity(0.55) : Color(red: 0.46, green: 0.42, blue: 0.36)
    }

    private var themeInkNS: NSColor {
        lib.readerSurface == 2
            ? NSColor(calibratedWhite: 0.93, alpha: 1.0)
            : NSColor(calibratedRed: 0.14, green: 0.12, blue: 0.10, alpha: 1.0)
    }

    private var themeMutedNS: NSColor {
        lib.readerSurface == 2
            ? NSColor(calibratedWhite: 0.62, alpha: 1.0)
            : NSColor(calibratedRed: 0.46, green: 0.42, blue: 0.36, alpha: 1.0)
    }

    private var accentNS: NSColor {
        NSColor(calibratedRed: 0.61, green: 0.36, blue: 0.18, alpha: 1.0)
    }

    private var isFocusMode: Bool { lib.readerZenMode }

    var body: some View {
        ZStack {
            themeBG.ignoresSafeArea()

            VStack(spacing: 0) {
                if !isFocusMode {
                    readerTopBar
                    Rectangle().fill(themeInk.opacity(0.08)).frame(height: 1)
                }

                HStack(spacing: 0) {
                    // Left TOC Drawer (hidden in Focus mode)
                    if lib.showTOC && !isFocusMode && book.format != "PDF" && !book.chapters.isEmpty {
                        tocSidebar
                        Rectangle().fill(themeInk.opacity(0.08)).frame(width: 1)
                    }

                    // Center Canvas: Native PDFKit, Native CBZ Comic Reader, OR Flagship Text/EPUB Reader
                    if book.format == "PDF" {
                        pdfReaderCanvas
                    } else if book.format.uppercased() == "CBZ" {
                        LibraryCBZReaderView(
                            localPath: book.localPDFPath,
                            vm: lib.cbzVM,
                            themeInk: themeInk,
                            themeMuted: themeMuted
                        )
                    } else {
                        textReaderCanvas
                    }

                    // Right AI 点读 & Annotations Side Panel
                    if lib.showAIPanel && !isFocusMode {
                        Rectangle().fill(themeInk.opacity(0.08)).frame(width: 1)
                        aiPointToReadSidebar
                    }
                }

                if lib.showTTSBar {
                    Rectangle().fill(themeInk.opacity(0.08)).frame(height: 1)
                    LibraryTTSPlaybackBarView(
                        tts: LibraryTTSQueueEngine.shared,
                        textToRead: {
                            let sel = book.format == "PDF" ? lib.pdfSelectedText : lib.selectedPassage
                            if !sel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                return sel
                            }
                            if book.chapters.indices.contains(lib.activeChapterIndex) {
                                return book.chapters[lib.activeChapterIndex].content
                            }
                            return book.fullContent
                        }(),
                        themeInk: themeInk,
                        themeMuted: themeMuted,
                        onClose: { lib.showTTSBar = false }
                    )
                }

                // Apple Books Minimalist Bottom Progress Scrubber & Zen Mode Rail
                Rectangle().fill(themeInk.opacity(0.06)).frame(height: 1)
                ReaderBottomScrubberBar(
                    lib: lib,
                    book: book,
                    currentIndex: book.format == "PDF" ? lib.pdfCurrentPage : (lib.activeChapterIndex + 1),
                    totalCount: book.format == "PDF" ? max(1, lib.pdfTotalPages) : max(1, book.chapters.count),
                    themeInk: themeInk,
                    themeMuted: themeMuted,
                    onSeekTo: { target in
                        if book.format == "PDF" {
                            lib.goToPdfPage(target)
                        } else if !book.chapters.isEmpty {
                            lib.activeChapterIndex = max(0, min(book.chapters.count - 1, target - 1))
                            lib.activePageIndex = 0
                            if lib.bilingualModeEnabled { lib.loadBilingualForCurrentPage(forceRefresh: false) }
                        }
                    }
                )
            }

            // Floating In-Book Spotlight Search Overlay (⌘F)
            if lib.showInBookSearch {
                VStack {
                    HStack {
                        Spacer()
                        InBookSearchOverlayView(
                            lib: lib,
                            isDark: lib.readerSurface == 2,
                            themeInk: themeInk,
                            themeMuted: themeMuted,
                            onJump: { hit in lib.jumpToInBookMatch(hit) },
                            onClose: { lib.showInBookSearch = false }
                        )
                        .padding(.top, 52)
                        .padding(.trailing, 20)
                    }
                    Spacer()
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }

            // Signature Apple Books Floating Bottom Pill (•••)
            VStack {
                Spacer()
                HStack {
                    Spacer()
                    HStack(spacing: 10) {
                        if book.format == "PDF" && lib.pdfTotalPages > 0 {
                            Text("\(lib.pdfCurrentPage) / \(lib.pdfTotalPages)")
                                .font(.system(size: 11, weight: .medium))
                                .monospacedDigit()
                                .foregroundStyle(themeMuted)
                            Rectangle().fill(themeInk.opacity(0.14)).frame(width: 1, height: 14)
                        } else if !book.chapters.isEmpty {
                            Text("第 \(lib.activeChapterIndex + 1) / \(book.chapters.count) 章")
                                .font(.system(size: 11, weight: .medium))
                                .monospacedDigit()
                                .foregroundStyle(themeMuted)
                            Rectangle().fill(themeInk.opacity(0.14)).frame(width: 1, height: 14)
                        }

                        Button {
                            lib.showReaderMenuPopover.toggle()
                        } label: {
                            Image(systemName: "ellipsis")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(themeInk)
                                .frame(width: 28, height: 24)
                        }
                        .buttonStyle(.plain)
                        .help("主题、字体与阅读工具")
                        .popover(isPresented: $lib.showReaderMenuPopover, arrowEdge: .top) {
                            AppleBooksReaderMenuSheet(
                                bookFormat: book.format,
                                hasChapters: !book.chapters.isEmpty,
                                readerSurface: $lib.readerSurface,
                                readerFontSize: $lib.readerFontSize,
                                readerLineSpacing: $lib.readerLineSpacing,
                                readerFontDesign: $lib.readerFontDesign,
                                readerTwoPage: $lib.readerTwoPage,
                                readerContinuousScroll: $lib.readerContinuousScroll,
                                pdfZoomFactor: $lib.pdfZoomFactor,
                                pdfTwoUp: $lib.pdfTwoUp,
                                pdfSearchQuery: $lib.pdfSearchQuery,
                                pdfSearchMatchCount: lib.pdfSearchMatches.count,
                                showTOC: $lib.showTOC,
                                showTTSBar: $lib.showTTSBar,
                                showAIPanel: $lib.showAIPanel,
                                onPDFSearch: { lib.searchInsidePDF() },
                                onOpenSearch: { lib.showFullTextSearchSheet = true },
                                onOpenDict: { lib.showSmartDictSheet = true },
                                onClose: { lib.showReaderMenuPopover = false }
                            )
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(themeBG.opacity(0.94))
                    .overlay(
                        Capsule().stroke(themeInk.opacity(0.12), lineWidth: 1)
                    )
                    .clipShape(Capsule())
                    .shadow(color: Color.black.opacity(lib.readerSurface == 2 ? 0.45 : 0.12), radius: 14, y: 5)
                    .padding(.trailing, lib.showAIPanel && !isFocusMode ? 360 : 24)
                    .padding(.bottom, lib.showTTSBar ? 62 : 20)
                }
            }

            // Floating Selection Action Pill (Drag-select any sentence in PDF 规整文字 OR Library Books)
            if !lib.floatingSelectionText.isEmpty && lib.tappedWord == nil {
                VStack {
                    Spacer()
                    HStack(spacing: 8) {
                        Button {
                            let target = lib.floatingSelectionText
                            let ctx = lib.floatingSelectionContext
                            lib.handleWordTapped(target, contextSentence: ctx)
                        } label: {
                            Label("AI 查词", systemImage: "character.book.closed")
                                .font(.system(size: 11.5, weight: .semibold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(Color.white.opacity(0.14))
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)

                        Button {
                            let target = lib.floatingSelectionText
                            lib.floatingSelectionText = ""
                            lib.pointToReadParagraph(target, autoExplain: true)
                        } label: {
                            Label("AI 精讲", systemImage: "sparkles")
                                .font(.system(size: 11.5, weight: .semibold))
                                .padding(.horizontal, 11)
                                .padding(.vertical, 6)
                                .background(Color(red: 0.61, green: 0.36, blue: 0.18))
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)

                        Button {
                            let target = lib.floatingSelectionText
                            lib.floatingSelectionText = ""
                            lib.selectedPassage = target
                            lib.showAIPanel = true
                            Task { _ = await lib.runDeepReadingAction(.bilingual) }
                        } label: {
                            Label("极速译句", systemImage: "globe")
                                .font(.system(size: 11.5, weight: .medium))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(Color.white.opacity(0.12))
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)

                        Button {
                            lib.highlightDraft = lib.floatingSelectionText
                            lib.noteDraft = ""
                            lib.floatingSelectionText = ""
                            lib.showNoteSheet = true
                        } label: {
                            Label("划线", systemImage: "highlighter")
                                .font(.system(size: 11.5, weight: .medium))
                                .padding(.horizontal, 9)
                                .padding(.vertical, 6)
                                .background(Color.white.opacity(0.12))
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)

                        Button {
                            lib.toggleReadAloud(text: lib.floatingSelectionText)
                        } label: {
                            Image(systemName: lib.isSpeaking ? "stop.fill" : "speaker.wave.2")
                                .font(.system(size: 11.5))
                                .padding(6)
                        }
                        .buttonStyle(.plain)

                        Button {
                            lib.floatingSelectionText = ""
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 10.5))
                                .opacity(0.75)
                                .padding(5)
                        }
                        .buttonStyle(.plain)
                    }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .background(Color(red: 0.13, green: 0.12, blue: 0.11).opacity(0.95))
                    .clipShape(Capsule())
                    .shadow(color: .black.opacity(0.28), radius: 18, y: 6)
                    .padding(.bottom, lib.showTTSBar ? 74 : 66)
                }
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }

            // Instant Click-Any-Word AI Dictionary Card (Works in BOTH PDF 规整文字 & ALL Library Books!)
            if let word = lib.tappedWord {
                VStack {
                    Spacer()
                    HStack {
                        Spacer()
                        InstantWordCardOverlay(
                            word: word,
                            contextSentence: lib.tappedWordContext,
                            result: lib.tappedWordResult,
                            isLoading: lib.tappedWordLoading,
                            isDark: lib.readerSurface == 2,
                            themeInk: themeInk,
                            themeMuted: themeMuted,
                            isFavorited: lib.tappedWordFavorited,
                            onSpeak: { text, lang in
                                LibraryTTSQueueEngine.shared.loadAndSpeak(text: text, languageCode: lang)
                            },
                            onDeepExplain: { w, ctx in
                                lib.tappedWord = nil
                                let prompt = ctx.isEmpty
                                    ? "请深度精讲词汇「\(w)」的含义、词根/词性及在本文中的用法。"
                                    : "请结合原句「\(ctx)」深度精讲「\(w)」的准确含义、语法作用与语境深意。"
                                lib.pointToReadParagraph(prompt, autoExplain: true)
                            },
                            onTranslateSentence: { sentence in
                                lib.tappedWord = nil
                                lib.selectedPassage = sentence
                                lib.showAIPanel = true
                                Task { _ = await lib.runDeepReadingAction(.bilingual) }
                            },
                            onToggleFavorite: { w in
                                LibrarySmartDictionaryEngine.shared.toggleFavorite(w)
                                lib.tappedWordFavorited = LibrarySmartDictionaryEngine.shared.favorites.contains(w)
                                lib.toast("已更新生词收藏：\(w)")
                            },
                            onClose: {
                                lib.tappedWord = nil
                            }
                        )
                        Spacer()
                    }
                    .padding(.trailing, lib.showAIPanel && !isFocusMode ? 315 : 0)
                    .padding(.bottom, lib.showTTSBar ? 72 : 60)
                }
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            // Full-resolution Native EPUB Inline Figure Lightbox
            if let imgPath = lib.lightboxImagePath {
                LibraryFigureLightboxOverlay(
                    imagePath: imgPath,
                    caption: lib.lightboxCaption,
                    onClose: { lib.lightboxImagePath = nil }
                )
                .transition(.opacity)
            }
        }
        .sheet(isPresented: $lib.showWholeBookGuideSheet) {
            let unitMeta = LibraryWholeBookScholarEngine.shared.totalUnits(for: book, pdfDocument: lib.pdfDocument)
            WholeBookMasterGuideSheetView(
                book: book,
                guide: lib.activeWholeBookGuide,
                essence: lib.activeBookEssence,
                essenceLanguage: lib.essenceLanguage,
                essenceBusy: lib.essenceBusy,
                totalUnits: unitMeta.count,
                isPDFBook: unitMeta.isPDF,
                selectedUnitIndex: lib.selectedGuideUnitIndex,
                isBusy: lib.wholeBookGuideBusy,
                progressText: lib.wholeBookGuideProgress,
                isDark: lib.readerSurface == 2,
                themeInk: themeInk,
                themeMuted: themeMuted,
                onSelectUnit: { idx in lib.selectedGuideUnitIndex = idx },
                onSelectEssenceLanguage: { lang in lib.selectEssenceLanguage(lang) },
                onGenerateEssence: { lang, force in lib.generateBookEssence(language: lang, forceRegenerate: force) },
                onExportEssencePDF: { lang in lib.exportBookEssenceToPDF(language: lang) },
                onStartFullScan: { restart in lib.startFullBookPageByPageScan(forceRestart: restart) },
                onStopScan: { lib.stopFullBookScan() },
                onExplainSingleUnit: { idx in lib.explainSingleGuideUnit(idx) },
                onJumpToBookUnit: { idx in lib.jumpToGuideUnit(idx) },
                onExportPDF: { lib.exportCurrentStudyGuideToPDF() },
                onReadAloud: { text in
                    lib.toggleReadAloud(text: text, languageCode: lib.replyLanguage)
                },
                onClose: { lib.showWholeBookGuideSheet = false }
            )
        }
        .sheet(isPresented: $lib.showNoteSheet) {
            VStack(alignment: .leading, spacing: 12) {
                Text("添加划线与笔记")
                    .font(.system(size: 16, weight: .bold, design: .serif))
                Text(lib.highlightDraft)
                    .font(.system(size: 12.5, design: .serif))
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color(red: 0.96, green: 0.91, blue: 0.74).opacity(0.45))
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                TextEditor(text: $lib.noteDraft)
                    .frame(height: 92)
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.secondary.opacity(0.3)))
                HStack {
                    Spacer()
                    Button("取消") { lib.showNoteSheet = false }
                    Button("保存批注") {
                        lib.addHighlight(selectedText: lib.highlightDraft, note: lib.noteDraft)
                        lib.showNoteSheet = false
                    }
                    .keyboardShortcut(.defaultAction)
                }
            }
            .padding(22)
            .frame(width: 460)
        }
        .sheet(isPresented: $lib.showSmartDictSheet) {
            LibrarySmartDictPopoverView(
                initialTerm: book.format == "PDF" ? lib.pdfSelectedText : lib.selectedPassage,
                contextPassage: book.format == "PDF" ? lib.pdfSelectedText : lib.selectedPassage,
                onSpeak: { text, lang in
                    LibraryTTSQueueEngine.shared.loadAndSpeak(text: text, languageCode: lang)
                },
                onAnalyzeWithAI: { term in
                    let sel = book.format == "PDF" ? lib.pdfSelectedText : lib.selectedPassage
                    let chTitle = book.chapters.indices.contains(lib.activeChapterIndex) ? book.chapters[lib.activeChapterIndex].title : nil
                    let packet = LibraryAIContextManager.buildPacket(
                        bookTitle: book.title,
                        scope: .selection,
                        chapterTitle: chTitle,
                        excerpt: sel.isEmpty ? term : sel,
                        taskInstruction: "请结合原文语境解释「\(term)」的含义、词性/词根（如为阿语）及句法作用。"
                    )
                    lib.showSmartDictSheet = false
                    lib.pointToReadParagraph(packet.groundedPrompt, autoExplain: true)
                },
                onClose: { lib.showSmartDictSheet = false },
                vm: lib.smartDictVM
            )
        }
        .sheet(isPresented: $lib.showFullTextSearchSheet) {
            LibraryFullTextSearchSheetView(
                currentBookId: book.id,
                currentBookTitle: book.title,
                onSelectHit: { hit in
                    if hit.bookId == book.id && book.chapters.indices.contains(hit.chapterIndex) {
                        lib.activeChapterIndex = hit.chapterIndex
                        lib.activePageIndex = 0
                    }
                    lib.showFullTextSearchSheet = false
                },
                onClose: { lib.showFullTextSearchSheet = false },
                vm: lib.fullTextSearchVM
            )
            .onAppear {
                let chs: [(index: Int, title: String, text: String)] = book.chapters.enumerated().map { idx, ch in
                    (index: idx, title: ch.title, text: ch.content)
                }
                let bookNotes: [(id: String, kind: String, chapterIndex: Int, text: String)] = lib.annotations
                    .filter { $0.bookId == book.id }
                    .map { ann in
                        let cIdx = book.chapters.firstIndex(where: { $0.id == ann.chapterId }) ?? 0
                        let combined = [ann.selectedText, ann.note].filter { !$0.isEmpty }.joined(separator: " — ")
                        return (id: ann.id, kind: ann.note.isEmpty ? "highlight" : "note", chapterIndex: cIdx, text: combined)
                    }
                LibraryFullTextSearchEngine.shared.indexBook(
                    bookId: book.id,
                    title: book.title,
                    chapters: chs,
                    notes: bookNotes
                )
            }
        }
    }

    // MARK: - Reader Header Bar (Minimal Apple Books Style)

    private var readerTopBar: some View {
        HStack(spacing: 10) {
            Button { lib.closeReader() } label: {
                HStack(spacing: 4) {
                    Image(systemName: "chevron.left").font(.system(size: 12.5, weight: .semibold))
                    Text("书架").font(.system(size: 12.5, weight: .medium))
                }
                .foregroundStyle(themeMuted)
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
            }
            .buttonStyle(.plain)
            .keyboardShortcut(.cancelAction)

            if book.format == "PDF" {
                Picker("", selection: $lib.pdfDisplayMode) {
                    Text("规整文字").tag(0)
                    Text("原版 PDF").tag(1)
                }
                .pickerStyle(.segmented)
                .controlSize(.small)
                .frame(width: 148)
                .onChange(of: lib.pdfDisplayMode) { _, newMode in
                    if newMode == 0 {
                        lib.loadCurrentPdfPageText(forceOCR: false)
                    }
                }
            }

            Spacer()

            Text(book.title)
                .font(.system(size: 13, weight: .semibold, design: .serif))
                .foregroundStyle(themeInk.opacity(0.78))
                .lineLimit(1)

            Spacer()

            // Ultra-Clean Minimalist Apple Books Power Strip (Less Clutter, Maximum Power!)
            HStack(spacing: 6) {
                Button {
                    lib.showInBookSearch.toggle()
                    if lib.showInBookSearch && !lib.inBookSearchQuery.isEmpty {
                        lib.runInBookSearch()
                    }
                } label: {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(lib.showInBookSearch ? Color(red: 0.61, green: 0.36, blue: 0.18) : themeInk)
                        .frame(width: 28, height: 24)
                        .background(themeInk.opacity(lib.showInBookSearch ? 0.12 : 0.06))
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .help("书内全文搜索（⌘F，支持阿语忽略标音检索）")
                .keyboardShortcut("f", modifiers: [.command])

                Button {
                    lib.toggleBilingualInterlinearMode()
                } label: {
                    HStack(spacing: 3) {
                        Image(systemName: "text.alignleft").font(.system(size: 10))
                        Text("双语").font(.system(size: 10.5, weight: .semibold))
                    }
                    .foregroundStyle(lib.bilingualModeEnabled ? .white : themeInk)
                    .padding(.horizontal, 8.5)
                    .padding(.vertical, 4)
                    .background(lib.bilingualModeEnabled ? Color(red: 0.18, green: 0.42, blue: 0.66) : themeInk.opacity(0.06))
                    .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .help("一键开启/关闭逐句双语对照精读（自动永久缓存，二次 0ms 秒开）")

                Button {
                    lib.showRoyalFontPopover.toggle()
                } label: {
                    Text("Aa")
                        .font(.system(size: 12, weight: .bold, design: .serif))
                        .foregroundStyle(themeInk)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(themeInk.opacity(0.06))
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .help("皇家古典字体（阿/中/英）、5 款纸张主题与真实 3D 翻页")
                .popover(isPresented: $lib.showRoyalFontPopover, arrowEdge: .bottom) {
                    RoyalTypographyPopoverView(lib: lib)
                }

                Button {
                    lib.openWholeBookGuide(forceRegenerate: false)
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: lib.wholeBookGuideBusy ? "hourglass" : "books.vertical.fill").font(.system(size: 10.5))
                        Text(lib.wholeBookGuideBusy ? "通读中…" : "整书精讲").font(.system(size: 11, weight: .semibold))
                    }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4.5)
                    .background(Color(red: 0.61, green: 0.36, blue: 0.18))
                    .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .help("全书逐页显微精讲 · 考试必考点 · 阿汉原文对照 · 一键导出 PDF")

                Menu {
                    Button {
                        lib.showAIPanel = true
                        lib.readerSideTab = 0
                        Task { _ = await lib.runDeepReadingAction(.explain) }
                    } label: {
                        Label(book.format == "PDF" ? "AI 精讲本页" : "AI 精讲本节", systemImage: "sparkles")
                    }
                    .disabled(lib.readerAiBusy)

                    Button {
                        lib.exportCurrentStudyGuideToPDF()
                    } label: {
                        Label("导出逐页完整精讲 PDF", systemImage: "arrow.down.doc")
                    }

                    Menu("导出整书精华总览 PDF") {
                        Button("简体中文版（整书主旨 · 价值观 · 思想）") { lib.exportBookEssenceToPDF(language: "zh") }
                        Button("العربية 阿语版（全右对齐 RTL 皇家体）") { lib.exportBookEssenceToPDF(language: "ar") }
                        Button("English 英语版（Baskerville 出版体）") { lib.exportBookEssenceToPDF(language: "en") }
                    }

                    Button {
                        lib.showSmartDictSheet = true
                    } label: {
                        Label("AI 查单词 / 词根词典", systemImage: "character.book.closed")
                    }

                    Button {
                        let chapText = lib.currentChapterText(for: book)
                        let sample = chapText.isEmpty ? (lib.pdfPageText.isEmpty ? book.title : lib.pdfPageText) : chapText
                        let authorName = book.author.isEmpty ? "经典著作" : book.author
                        lib.activeReaderBook = nil
                        EarthOneCrossModuleBridge.syncBookToAICenterRAG(
                            title: book.title,
                            author: authorName,
                            content: sample.isEmpty ? book.title : sample,
                            openChat: true
                        )
                    } label: {
                        Label("同步到 AI 中心知识库（RAG）并深研", systemImage: "brain.head.profile")
                    }

                    Divider()

                    if book.format == "PDF" && lib.pdfDisplayMode == 0 {
                        Button {
                            lib.loadCurrentPdfPageText(forceOCR: true)
                        } label: {
                            Label("重新 AI 识字本页", systemImage: "viewfinder")
                        }
                        .disabled(lib.pdfPageOcrBusy)

                        Button {
                            lib.convertCurrentPdfToCleanLibraryBook()
                        } label: {
                            Label(lib.pdfBatchConverting ? lib.pdfBatchProgressText : "整本 PDF 转规整文字书", systemImage: "text.book.closed")
                        }
                        .disabled(lib.pdfBatchConverting)

                        Divider()
                    }

                    Button {
                        lib.readerZenMode.toggle()
                    } label: {
                        Label(lib.readerZenMode ? "退出专注禅阅" : "专注禅阅模式 (⌘\\)", systemImage: "sparkles.rectangle.stack")
                    }

                    Button {
                        lib.showAIPanel.toggle()
                    } label: {
                        Label(lib.showAIPanel ? "收起 AI 伴读侧栏" : "展开 AI 伴读侧栏", systemImage: "sidebar.right")
                    }

                    Button {
                        lib.closeReader()
                        lib.activeSection = "背考卡"
                    } label: {
                        Label("打开 SM-2 背考卡工坊", systemImage: "rectangle.stack.badge.sparkles")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .font(.system(size: 13.5, weight: .medium))
                        .foregroundStyle(themeInk)
                        .frame(width: 26, height: 24)
                }
                .menuStyle(.borderlessButton)
                .fixedSize()
                .help("更多阅读与学术工具")
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 8)
    }

    // MARK: - Typography Popover (Aa)

    private var typographyPopover: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("排版与诵读").font(.system(size: 13, weight: .bold))

            HStack {
                Text("字号").font(.system(size: 11.5)).frame(width: 44, alignment: .leading)
                Slider(value: $lib.readerFontSize, in: 13...28, step: 0.5)
                Text("\(Int(lib.readerFontSize))").font(.system(size: 11)).monospacedDigit().frame(width: 24)
            }

            HStack {
                Text("行距").font(.system(size: 11.5)).frame(width: 44, alignment: .leading)
                Slider(value: $lib.readerLineSpacing, in: 4...18, step: 1)
                Text("\(Int(lib.readerLineSpacing))").font(.system(size: 11)).monospacedDigit().frame(width: 24)
            }

            Picker("字体", selection: $lib.readerFontDesign) {
                Text("衬线").tag(0)
                Text("无衬线").tag(1)
                Text("等宽").tag(2)
            }
            .pickerStyle(.segmented)

            Divider()

            HStack {
                Text("语速").font(.system(size: 11.5)).frame(width: 44, alignment: .leading)
                Slider(value: $lib.ttsRate, in: 0.38...0.60, step: 0.02)
                Text(String(format: "%.1fx", lib.ttsRate / 0.48)).font(.system(size: 11)).monospacedDigit().frame(width: 34)
            }

            Divider()

            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("真人朗读音色").font(.system(size: 11.5, weight: .semibold))
                    Spacer()
                    Text(EarthOneHumanVoiceEngine.shared.activeVoiceDisplayName)
                        .font(.system(size: 10))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                Picker("云端真人音色", selection: Binding(
                    get: { EarthOneHumanVoiceEngine.shared.selectedVoiceGender },
                    set: { EarthOneHumanVoiceEngine.shared.selectedVoiceGender = $0 }
                )) {
                    Text("温柔女声").tag("female")
                    Text("磁性男声").tag("male")
                    Text("自动").tag("auto")
                }
                .pickerStyle(.segmented)
                .controlSize(.small)

                Picker("音色", selection: Binding(
                    get: { EarthOneHumanVoiceEngine.shared.selectedVoiceIdentifier },
                    set: { EarthOneHumanVoiceEngine.shared.selectedVoiceIdentifier = $0 }
                )) {
                    Text("自动择优（优先苹果 Siri / 高清人声）").tag("auto")
                    ForEach(EarthOneHumanVoiceEngine.shared.installedVoices.prefix(16)) { v in
                        Text("\(v.name) · \(v.qualityLabel) (\(v.language))").tag(v.id)
                    }
                }
                .pickerStyle(.menu)
                .controlSize(.small)

                HStack(spacing: 6) {
                    Button {
                        EarthOneHumanVoiceEngine.shared.testVoice(
                            languageCode: lib.replyLanguage,
                            rate: lib.ttsRate,
                            apiOrigin: lib.baseURL,
                            authToken: EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")
                        )
                    } label: {
                        Label("试听声音", systemImage: "speaker.wave.2.fill")
                            .font(.system(size: 10.5, weight: .medium))
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)

                    Button {
                        EarthOneHumanVoiceEngine.shared.stop()
                        lib.isSpeaking = false
                    } label: {
                        Image(systemName: "stop.fill")
                            .font(.system(size: 10))
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                }

                if !EarthOneHumanVoiceEngine.shared.hasPremiumOrEnhancedZhVoice {
                    Button {
                        EarthOneHumanVoiceEngine.shared.openAppleVoiceDownloadSettings()
                    } label: {
                        Label("1 秒免费下载苹果 Siri 高清真人语音 ↗", systemImage: "arrow.down.circle.fill")
                            .font(.system(size: 10.5, weight: .medium))
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                }
            }

            Picker("解析语言", selection: $lib.replyLanguage) {
                ForEach(EarthOneLibraryStore.replyLanguageOptions, id: \.0) { code, label in
                    Text(label).tag(code)
                }
            }
            .pickerStyle(.menu)
        }
        .padding(16)
        .frame(width: 280)
    }

    // MARK: - TOC Sidebar

    private var tocSidebar: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("目录").font(.system(size: 12.5, weight: .bold, design: .serif)).foregroundStyle(themeInk).padding(.bottom, 4)
            ScrollView {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(Array(book.chapters.enumerated()), id: \.element.id) { idx, ch in
                        Button {
                            lib.activeChapterIndex = idx
                            lib.activePageIndex = 0
                            lib.selectedPassage = ""
                        } label: {
                            Text(ch.title)
                                .font(.system(size: 12, weight: lib.activeChapterIndex == idx ? .semibold : .regular))
                                .foregroundStyle(lib.activeChapterIndex == idx ? themeInk : themeMuted)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 5)
                                .background(lib.activeChapterIndex == idx ? themeInk.opacity(0.07) : Color.clear)
                                .clipShape(RoundedRectangle(cornerRadius: 6))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .padding(14)
        .frame(width: 215)
        .background(themeInk.opacity(0.025))
    }

    // MARK: - Native PDF Canvas (Mode 0: AI 识字规整可点词文字 | Mode 1: Native PDFKit 原版)

    private var pdfReaderCanvas: some View {
        Group {
            if let doc = lib.pdfDocument {
                if lib.pdfDisplayMode == 1 {
                    NativePDFKitView(
                        document: doc,
                        twoUp: lib.pdfTwoUp,
                        zoomFactor: lib.pdfZoomFactor,
                        currentPage: $lib.pdfCurrentPage,
                        selectedText: $lib.pdfSelectedText
                    )
                } else {
                    // MODE 0: GitHub PdfReader2.tsx–Aligned Clean Reflowable Interactive Text (Click ANY Word -> AI 查单词!)
                    HStack(spacing: 0) {
                        Button {
                            lib.goToPdfPage(lib.pdfCurrentPage - 1)
                        } label: {
                            Image(systemName: "chevron.left")
                                .font(.system(size: 16, weight: .light))
                                .foregroundStyle(themeMuted.opacity(lib.pdfCurrentPage > 1 ? 0.6 : 0.14))
                                .frame(width: 44)
                                .frame(maxHeight: .infinity)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(lib.pdfCurrentPage <= 1)
                        .keyboardShortcut(.leftArrow, modifiers: [])

                        VStack(spacing: 0) {
                            // Subtle editorial header strip (Page # + OCR Source + Click-to-Lookup hint)
                            HStack(spacing: 10) {
                                Text("第 \(lib.pdfCurrentPage) / \(lib.pdfTotalPages) 页")
                                    .font(.system(size: 11, weight: .medium))
                                    .monospacedDigit()
                                    .foregroundStyle(themeMuted)
                                if !lib.pdfPageSource.isEmpty {
                                    Text(lib.pdfPageSource)
                                        .font(.system(size: 10, weight: .medium))
                                        .padding(.horizontal, 7)
                                        .padding(.vertical, 2)
                                        .background(Color(red: 0.61, green: 0.36, blue: 0.18).opacity(0.11))
                                        .foregroundStyle(Color(red: 0.61, green: 0.36, blue: 0.18))
                                        .clipShape(Capsule())
                                }
                                Spacer()
                                Text("点任意文字查单词 · 划选句子 AI 精讲")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(themeMuted.opacity(0.7))
                            }
                            .frame(maxWidth: 720)
                            .padding(.top, 10)
                            .padding(.bottom, 4)
                            .padding(.horizontal, 26)

                            if lib.pdfPageOcrBusy {
                                VStack(spacing: 12) {
                                    Spacer()
                                    ProgressView().controlSize(.regular)
                                    Text("正在通过 AI 识字将第 \(lib.pdfCurrentPage) 页转为规整可点词文字…")
                                        .font(.system(size: 13.5, design: .serif))
                                        .foregroundStyle(themeInk.opacity(0.82))
                                    Button("先看原版 PDF 页面") {
                                        lib.pdfDisplayMode = 1
                                    }
                                    .font(.system(size: 11.5, weight: .medium))
                                    .buttonStyle(.bordered)
                                    .controlSize(.small)
                                    Spacer()
                                }
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                            } else if !lib.pdfPageBlocks.isEmpty {
                                if lib.bilingualModeEnabled {
                                    BilingualInterlinearReaderView(
                                        lib: lib,
                                        pairs: lib.bilingualPairs,
                                        isBusy: lib.bilingualBusy,
                                        isDark: lib.readerSurface == 2,
                                        themeInk: themeInk,
                                        themeMuted: themeMuted,
                                        onTapWord: { w, ctx in lib.handleWordTapped(w, contextSentence: ctx) },
                                        onSpeakSentence: { s, rtl in lib.toggleReadAloud(text: s, languageCode: rtl ? "ar" : "en") },
                                        onRefresh: { lib.loadBilingualForCurrentPage(forceRefresh: true) }
                                    )
                                    .nativePaperFlip(angle: lib.paperFlipAngle, isRTL: lib.pdfPageIsRTL, isDark: lib.readerSurface == 2, enabled: lib.paperFlipEnabled)
                                } else {
                                    InteractiveBookTextView(
                                        blocks: lib.pdfPageBlocks,
                                        chapterTitle: nil,
                                        fontSize: lib.readerFontSize,
                                        lineSpacing: lib.readerLineSpacing,
                                        fontDesign: lib.readerFontDesign,
                                        arabicFontFamily: lib.selectedArabicFont,
                                        chineseFontFamily: lib.selectedChineseFont,
                                        englishFontFamily: lib.selectedEnglishFont,
                                        isDark: lib.readerSurface == 2,
                                        inkColor: themeInkNS,
                                        mutedColor: themeMutedNS,
                                        accentColor: accentNS,
                                        isRTL: lib.pdfPageIsRTL,
                                        onTapWord: { word, ctx in
                                            lib.handleWordTapped(word, contextSentence: ctx)
                                        },
                                        onSelectSnippet: { sel, para in
                                            lib.handleSelectionChanged(sel, contextParagraph: para)
                                        },
                                        onTapFigure: { path, cap in
                                            lib.lightboxImagePath = path
                                            lib.lightboxCaption = cap
                                        }
                                    )
                                    .frame(maxWidth: 740, maxHeight: .infinity)
                                    .nativePaperFlip(
                                        angle: lib.paperFlipAngle,
                                        isRTL: lib.pdfPageIsRTL,
                                        isDark: lib.readerSurface == 2,
                                        enabled: lib.paperFlipEnabled
                                    )
                                    .interactivePaperTurn(
                                        enabled: lib.paperFlipEnabled,
                                        isRTL: lib.pdfPageIsRTL,
                                        dragAngle: $lib.paperFlipAngle,
                                        onTurnForward: { lib.goToPdfPage(lib.pdfCurrentPage + 1) },
                                        onTurnBackward: { lib.goToPdfPage(lib.pdfCurrentPage - 1) }
                                    )
                                }
                            } else {
                                VStack(spacing: 12) {
                                    Spacer()
                                    Image(systemName: "doc.text.viewfinder")
                                        .font(.system(size: 32))
                                        .foregroundStyle(themeMuted)
                                    Text(lib.pdfPageOcrError.isEmpty ? "本页尚未提取到文字，点击下方按钮立即 AI 识字。" : lib.pdfPageOcrError)
                                        .font(.system(size: 13))
                                        .foregroundStyle(themeMuted)
                                        .multilineTextAlignment(.center)
                                        .frame(maxWidth: 420)
                                    HStack(spacing: 10) {
                                        Button("重新 AI 识字") {
                                            lib.loadCurrentPdfPageText(forceOCR: true)
                                        }
                                        .buttonStyle(.borderedProminent)
                                        .tint(Color(red: 0.61, green: 0.36, blue: 0.18))
                                        .controlSize(.small)

                                        Button("查看原版 PDF") {
                                            lib.pdfDisplayMode = 1
                                        }
                                        .buttonStyle(.bordered)
                                        .controlSize(.small)

                                        Button("AI 精讲本页") {
                                            Task { _ = await lib.runDeepReadingAction(.explain) }
                                        }
                                        .buttonStyle(.bordered)
                                        .controlSize(.small)
                                    }
                                    Spacer()
                                }
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                            }

                            LiveReaderAudioPill(lib: lib)
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)

                        Button {
                            lib.goToPdfPage(lib.pdfCurrentPage + 1)
                        } label: {
                            Image(systemName: "chevron.right")
                                .font(.system(size: 16, weight: .light))
                                .foregroundStyle(themeMuted.opacity(lib.pdfCurrentPage < lib.pdfTotalPages ? 0.6 : 0.14))
                                .frame(width: 44)
                                .frame(maxHeight: .infinity)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(lib.pdfCurrentPage >= lib.pdfTotalPages)
                        .keyboardShortcut(.rightArrow, modifiers: [])
                    }
                }
            } else {
                VStack(spacing: 10) {
                    Spacer()
                    Image(systemName: "doc.richtext").font(.system(size: 36)).foregroundStyle(themeMuted)
                    Text("正在加载 PDF 文档…").font(.system(size: 13)).foregroundStyle(themeMuted)
                    Spacer()
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: - Flagship Text/EPUB Canvas (Click Any Paragraph to AI 点读!)

    private var textReaderCanvas: some View {
        let dynChars = max(220, min(420, Int(Double(390) * (17.0 / max(13.0, Double(lib.readerFontSize))))))
        let allPages = lib.pages(for: lib.currentChapterText(for: book), charsPerPage: dynChars)
        let leftIdx = min(max(0, lib.activePageIndex), max(0, allPages.count - 1))
        let rightIdx = leftIdx + 1
        let leftText = allPages[leftIdx]
        let rightText = (lib.readerTwoPage && rightIdx < allPages.count) ? allPages[rightIdx] : ""
        let step = lib.readerTwoPage ? 2 : 1
        let canGoBack = leftIdx > 0 || lib.activeChapterIndex > 0
        let canGoNext = (leftIdx + step < allPages.count) || (lib.activeChapterIndex + 1 < book.chapters.count)

        return ZStack {
            // Pure Apple Books full-bleed edge-to-edge paper surface (NO nested cards, NO dark bottom bar)
            themeBG

            if lib.readerContinuousScroll {
                VStack(spacing: 0) {
                    pageColumn(
                        text: lib.currentChapterText(for: book),
                        chapterTitle: (!book.chapters.isEmpty && lib.activeChapterIndex < book.chapters.count) ? book.chapters[lib.activeChapterIndex].title : nil
                    )
                    .frame(maxWidth: 740, maxHeight: .infinity)
                    .padding(.horizontal, 28)
                    .padding(.top, 12)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
            HStack(spacing: 0) {
                // Left edge page-turn chevron (Apple Books macOS + 3D Paper Flip!)
                Button {
                    lib.triggerPaperFlip(forward: false, isRTL: BookTextCleaner.isArabicHeavyText(leftText))
                    if leftIdx > 0 {
                        lib.activePageIndex = max(0, leftIdx - step)
                    } else if lib.activeChapterIndex > 0 {
                        lib.activeChapterIndex -= 1
                        let prevPages = lib.pages(for: lib.currentChapterText(for: book), charsPerPage: dynChars)
                        lib.activePageIndex = max(0, prevPages.count - step)
                    }
                    lib.updateProgress(bookId: book.id, page: lib.activePageIndex, total: allPages.count)
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 16, weight: .light))
                        .foregroundStyle(themeMuted.opacity(canGoBack ? 0.55 : 0.12))
                        .frame(width: 44)
                        .frame(maxHeight: .infinity)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!canGoBack)
                .keyboardShortcut(.leftArrow, modifiers: [])

                // Screen-filling paginated reading area (fits cleanly without scrolling)
                VStack(spacing: 0) {
                    Spacer(minLength: 10)

                    if lib.bilingualModeEnabled {
                        BilingualInterlinearReaderView(
                            lib: lib,
                            pairs: lib.bilingualPairs,
                            isBusy: lib.bilingualBusy,
                            isDark: lib.readerSurface == 2,
                            themeInk: themeInk,
                            themeMuted: themeMuted,
                            onTapWord: { w, ctx in lib.handleWordTapped(w, contextSentence: ctx) },
                            onSpeakSentence: { s, rtl in lib.toggleReadAloud(text: s, languageCode: rtl ? "ar" : "en") },
                            onRefresh: { lib.loadBilingualForCurrentPage(forceRefresh: true) }
                        )
                    } else if lib.readerTwoPage {
                        HStack(alignment: .top, spacing: 64) {
                            pageColumn(
                                text: leftText,
                                chapterTitle: (!book.chapters.isEmpty && lib.activeChapterIndex < book.chapters.count && leftIdx == 0) ? book.chapters[lib.activeChapterIndex].title : nil
                            )
                            .frame(maxWidth: 440, maxHeight: .infinity, alignment: .topLeading)

                            Rectangle()
                                .fill(themeInk.opacity(0.07))
                                .frame(width: 1)
                                .padding(.vertical, 12)

                            pageColumn(text: rightText, chapterTitle: nil)
                                .frame(maxWidth: 440, maxHeight: .infinity, alignment: .topLeading)
                        }
                        .padding(.horizontal, 28)
                    } else {
                        pageColumn(
                            text: leftText,
                            chapterTitle: (!book.chapters.isEmpty && lib.activeChapterIndex < book.chapters.count && leftIdx == 0) ? book.chapters[lib.activeChapterIndex].title : nil
                        )
                        .frame(maxWidth: 680, maxHeight: .infinity, alignment: .topLeading)
                        .padding(.horizontal, 28)
                    }

                    Spacer(minLength: 8)

                    // Only visible while actively speaking aloud
                    LiveReaderAudioPill(lib: lib)

                    // Quiet Apple Books–style bottom page indicator
                    Text("\(leftIdx + 1)\(rightText.isEmpty ? "" : "–\(rightIdx + 1)") / \(allPages.count)")
                        .font(.system(size: 11, weight: .regular))
                        .monospacedDigit()
                        .foregroundStyle(themeMuted.opacity(0.7))
                        .padding(.bottom, 16)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .nativePaperFlip(
                    angle: lib.paperFlipAngle,
                    isRTL: BookTextCleaner.isArabicHeavyText(leftText),
                    isDark: lib.readerSurface == 2,
                    enabled: lib.paperFlipEnabled
                )
                .interactivePaperTurn(
                    enabled: lib.paperFlipEnabled && !lib.bilingualModeEnabled,
                    isRTL: BookTextCleaner.isArabicHeavyText(leftText),
                    dragAngle: $lib.paperFlipAngle,
                    onTurnForward: {
                        guard canGoNext else { return }
                        lib.triggerPaperFlip(forward: true, isRTL: BookTextCleaner.isArabicHeavyText(leftText))
                        if leftIdx + step < allPages.count {
                            lib.activePageIndex = leftIdx + step
                        } else if lib.activeChapterIndex + 1 < book.chapters.count {
                            lib.activeChapterIndex += 1
                            lib.activePageIndex = 0
                        }
                        lib.updateProgress(bookId: book.id, page: lib.activePageIndex, total: allPages.count)
                        if lib.bilingualModeEnabled { lib.loadBilingualForCurrentPage(forceRefresh: false) }
                    },
                    onTurnBackward: {
                        guard canGoBack else { return }
                        lib.triggerPaperFlip(forward: false, isRTL: BookTextCleaner.isArabicHeavyText(leftText))
                        if leftIdx > 0 {
                            lib.activePageIndex = max(0, leftIdx - step)
                        } else if lib.activeChapterIndex > 0 {
                            lib.activeChapterIndex -= 1
                            let prevPages = lib.pages(for: lib.currentChapterText(for: book), charsPerPage: dynChars)
                            lib.activePageIndex = max(0, prevPages.count - step)
                        }
                        lib.updateProgress(bookId: book.id, page: lib.activePageIndex, total: allPages.count)
                        if lib.bilingualModeEnabled { lib.loadBilingualForCurrentPage(forceRefresh: false) }
                    }
                )
                .onAppear {
                    let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")
                    OfflineCoreLexiconEngine.shared.prewarmPageWords(
                        pageKey: "\(book.id)::ch\(lib.activeChapterIndex)_p\(leftIdx)",
                        text: leftText + "\n" + rightText,
                        bookTitle: book.title,
                        replyLang: lib.replyLanguage,
                        baseURL: lib.baseURL,
                        authToken: token
                    )
                }

                // Right edge page-turn chevron (Apple Books macOS + 3D Paper Flip!)
                Button {
                    lib.triggerPaperFlip(forward: true, isRTL: BookTextCleaner.isArabicHeavyText(leftText))
                    if leftIdx + step < allPages.count {
                        lib.activePageIndex = leftIdx + step
                    } else if lib.activeChapterIndex + 1 < book.chapters.count {
                        lib.activeChapterIndex += 1
                        lib.activePageIndex = 0
                    }
                    lib.updateProgress(bookId: book.id, page: lib.activePageIndex, total: allPages.count)
                } label: {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 16, weight: .light))
                        .foregroundStyle(themeMuted.opacity(canGoNext ? 0.55 : 0.12))
                        .frame(width: 44)
                        .frame(maxHeight: .infinity)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!canGoNext)
                .keyboardShortcut(.rightArrow, modifiers: [])
            }
            }
        }
    }

    private func pageColumn(text: String, chapterTitle: String?) -> some View {
        let blocks = BookTextCleaner.parseBookBlocks(text, pageTag: "ch\(lib.activeChapterIndex)_p\(lib.activePageIndex)")
        let isRTL = BookTextCleaner.isArabicHeavyText(text)
        return InteractiveBookTextView(
            blocks: blocks,
            chapterTitle: chapterTitle,
            fontSize: lib.readerFontSize,
            lineSpacing: lib.readerLineSpacing,
            fontDesign: lib.readerFontDesign,
            arabicFontFamily: lib.selectedArabicFont,
            chineseFontFamily: lib.selectedChineseFont,
            englishFontFamily: lib.selectedEnglishFont,
            isDark: lib.readerSurface == 2,
            inkColor: themeInkNS,
            mutedColor: themeMutedNS,
            accentColor: accentNS,
            isRTL: isRTL,
            onTapWord: { word, ctx in
                lib.handleWordTapped(word, contextSentence: ctx)
            },
            onSelectSnippet: { sel, para in
                lib.handleSelectionChanged(sel, contextParagraph: para)
            },
            onTapFigure: { path, cap in
                lib.lightboxImagePath = path
                lib.lightboxCaption = cap
            }
        )
    }

    // MARK: - Flagship Multi-Turn AI Companion & Voice Reading Sidebar (v9.5.0)

    private var aiPointToReadSidebar: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Picker("", selection: $lib.readerSideTab) {
                    Text("AI 伴读").tag(0)
                    Text("批注 (\(lib.currentBookAnnotations().count))").tag(1)
                }
                .pickerStyle(.segmented)

                Button {
                    lib.showSiriSheet = true
                } label: {
                    Image(systemName: "waveform.circle")
                        .font(.system(size: 13))
                        .foregroundStyle(themeMuted)
                }
                .buttonStyle(.plain)
                .help("Siri 与快捷指令语音接入")

                Button { lib.showAIPanel = false } label: {
                    Image(systemName: "xmark").font(.system(size: 11.5)).foregroundStyle(themeMuted)
                }
                .buttonStyle(.plain)
            }

            if lib.readerSideTab == 0 {
                // 1. Selected Passage Preview (if any)
                if !lib.selectedPassage.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text("当前选中段落")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(themeMuted)
                            Spacer()
                            Button {
                                lib.toggleReadAloud(text: lib.selectedPassage)
                            } label: {
                                Image(systemName: lib.isSpeaking ? "stop.fill" : "speaker.wave.2")
                                    .font(.system(size: 10.5))
                            }
                            .buttonStyle(.plain)
                            .foregroundStyle(themeInk)
                            Button {
                                lib.selectedPassage = ""
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .font(.system(size: 11))
                                    .foregroundStyle(themeMuted)
                            }
                            .buttonStyle(.plain)
                        }
                        Text(lib.selectedPassage)
                            .font(.system(size: 11.5, design: .serif))
                            .lineLimit(3)
                            .foregroundStyle(themeInk)
                    }
                    .padding(9)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color(red: 0.96, green: 0.91, blue: 0.74).opacity(lib.readerSurface == 2 ? 0.16 : 0.45))
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                }

                // 1.5 Whole-Book Mastery & Export PDF Strip
                HStack(spacing: 6) {
                    Button {
                        lib.openWholeBookGuide(forceRegenerate: false)
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "books.vertical.fill").font(.system(size: 10))
                            Text(lib.activeWholeBookGuide == nil ? "整书 AI 精讲（核心价值观）" : "查看整书精讲")
                                .font(.system(size: 10.5, weight: .semibold))
                                .lineLimit(1)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6.5)
                        .padding(.horizontal, 8)
                        .background(Color(red: 0.61, green: 0.36, blue: 0.18))
                        .foregroundStyle(.white)
                        .clipShape(RoundedRectangle(cornerRadius: 7))
                    }
                    .buttonStyle(.plain)

                    Button {
                        lib.exportCurrentStudyGuideToPDF()
                    } label: {
                        HStack(spacing: 3.5) {
                            Image(systemName: "doc.richtext").font(.system(size: 10))
                            Text("导出 PDF").font(.system(size: 10.5, weight: .medium))
                        }
                        .padding(.vertical, 6.5)
                        .padding(.horizontal, 8)
                        .background(Color(red: 0.61, green: 0.36, blue: 0.18).opacity(0.12))
                        .foregroundStyle(Color(red: 0.61, green: 0.36, blue: 0.18))
                        .clipShape(RoundedRectangle(cornerRadius: 7))
                    }
                    .buttonStyle(.plain)
                }

                // 2. Eight One-Click Deep Reading AI Mode Pills (2x4 Grid)
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 5), GridItem(.flexible(), spacing: 5), GridItem(.flexible(), spacing: 5), GridItem(.flexible(), spacing: 5)], spacing: 5) {
                    ForEach(LibraryDeepAction.allCases) { action in
                        Button {
                            Task { _ = await lib.runDeepReadingAction(action) }
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: action.icon).font(.system(size: 9.5))
                                Text(action.rawValue).font(.system(size: 10.5, weight: .medium)).lineLimit(1)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                            .padding(.horizontal, 4)
                            .background(themeInk.opacity(0.06))
                            .foregroundStyle(themeInk)
                            .clipShape(RoundedRectangle(cornerRadius: 7))
                        }
                        .buttonStyle(.plain)
                        .disabled(lib.readerAiBusy)
                    }
                }

                // Language + Auto-Voice Toggle Row
                HStack(spacing: 8) {
                    Picker("", selection: $lib.replyLanguage) {
                        ForEach(EarthOneLibraryStore.replyLanguageOptions, id: \.0) { code, label in
                            Text(label).tag(code)
                        }
                    }
                    .pickerStyle(.menu)
                    .controlSize(.small)
                    .frame(width: 96)

                    Toggle("深度思考", isOn: $lib.deepThinkingMode)
                        .toggleStyle(.checkbox)
                        .font(.system(size: 10))
                        .foregroundStyle(themeMuted)

                    Toggle("语音回复", isOn: $lib.voiceAutoSpeakReply)
                        .toggleStyle(.checkbox)
                        .font(.system(size: 10))
                        .foregroundStyle(themeMuted)

                    Spacer()

                    if !lib.currentBookChatTurns.isEmpty {
                        Button("清空") { lib.clearCurrentBookChat() }
                            .font(.system(size: 10.5))
                            .foregroundStyle(themeMuted)
                            .buttonStyle(.plain)
                    }
                }

                Divider()

                // 3. Multi-Turn Contextual AI Conversation Stream
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        if !lib.readerTranslateResult.isEmpty {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("快速译文").font(.system(size: 10, weight: .bold)).foregroundStyle(themeMuted)
                                Text(lib.readerTranslateResult)
                                    .font(.system(size: 12))
                                    .foregroundStyle(themeInk)
                                    .textSelection(.enabled)
                            }
                            .padding(9)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(themeInk.opacity(0.05))
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                        }

                        if lib.currentBookChatTurns.isEmpty && !lib.readerAiBusy {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("旗舰 AI 伴读已就绪")
                                    .font(.system(size: 13, weight: .semibold, design: .serif))
                                    .foregroundStyle(themeInk)
                                Text("• 点击正文任意段落或划选 PDF 文字，即可触发带可核查来源的点读解析。\n• 直接点击上方 6 个精读模式，一键生成章节导读、苏格拉底追问或整书脉络。\n• 点击下方麦克风，或直接对 Siri 说「用 EARTH ONE 问图书馆」。")
                                    .font(.system(size: 11.5))
                                    .lineSpacing(3.5)
                                    .foregroundStyle(themeMuted)
                            }
                            .padding(.top, 6)
                        }

                        ForEach(lib.currentBookChatTurns) { turn in
                            VStack(alignment: .leading, spacing: 6) {
                                HStack(spacing: 6) {
                                    Text(turn.role == "user" ? "你" : "ONE AI")
                                        .font(.system(size: 10, weight: .bold))
                                        .foregroundStyle(turn.role == "user" ? themeMuted : themeInk)
                                    Text(turn.modeBadge)
                                        .font(.system(size: 9.5, weight: .medium))
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 1.5)
                                        .background(themeInk.opacity(0.08))
                                        .clipShape(Capsule())
                                        .foregroundStyle(themeMuted)
                                    Spacer()
                                    if turn.role == "assistant" {
                                        Button {
                                            lib.toggleReadAloud(text: turn.content, languageCode: lib.replyLanguage)
                                        } label: {
                                            Image(systemName: lib.isSpeaking ? "stop.fill" : "speaker.wave.2")
                                                .font(.system(size: 10.5))
                                                .foregroundStyle(themeMuted)
                                        }
                                        .buttonStyle(.plain)

                                        Button {
                                            NSPasteboard.general.clearContents()
                                            NSPasteboard.general.setString(turn.content, forType: .string)
                                            lib.toast("已复制 AI 解析")
                                        } label: {
                                            Image(systemName: "doc.on.doc")
                                                .font(.system(size: 10))
                                                .foregroundStyle(themeMuted)
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }

                                if turn.role == "assistant" {
                                    CleanReadingProseView(
                                        text: turn.content,
                                        themeInk: themeInk,
                                        themeMuted: themeMuted,
                                        compact: false
                                    )
                                } else {
                                    Text(turn.content)
                                        .font(.system(size: 12.2))
                                        .lineSpacing(3.8)
                                        .foregroundStyle(themeInk)
                                        .textSelection(.enabled)
                                }

                                if let cit = turn.citation {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("可核查引用 · 《\(cit.title)》\(cit.author)")
                                            .font(.system(size: 10, weight: .semibold))
                                            .foregroundStyle(themeInk)
                                        Text("定位：\(cit.location)" + (cit.version.isEmpty ? "" : " · \(cit.version)"))
                                            .font(.system(size: 9.5))
                                            .foregroundStyle(themeMuted)
                                        if let raw = cit.sourceUrl, let url = URL(string: raw) {
                                            Button("核查原始来源 ↗") { NSWorkspace.shared.open(url) }
                                                .font(.system(size: 10, weight: .medium))
                                                .buttonStyle(.plain)
                                                .foregroundStyle(Color.accentColor)
                                        }
                                    }
                                    .padding(8)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .overlay(RoundedRectangle(cornerRadius: 7).stroke(themeInk.opacity(0.14), lineWidth: 1))
                                }

                                if turn.role == "assistant" {
                                    HStack(spacing: 8) {
                                        if !turn.notice.isEmpty {
                                            Text(turn.notice)
                                                .font(.system(size: 9.5))
                                                .foregroundStyle(themeMuted)
                                                .lineLimit(2)
                                        }
                                        Spacer()
                                        if turn.citation != nil {
                                            Button(turn.noteSaved ? "已存笔记" : "存为知识笔记") {
                                                Task { await lib.saveTurnAsPrivateKnowledgeNote(turn) }
                                            }
                                            .font(.system(size: 10, weight: .medium))
                                            .buttonStyle(.bordered)
                                            .controlSize(.mini)
                                            .disabled(turn.noteSaved)
                                        }
                                    }
                                }
                            }
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(turn.role == "user" ? themeInk.opacity(0.03) : themeInk.opacity(0.065))
                            .clipShape(RoundedRectangle(cornerRadius: 9))
                        }

                        if lib.readerAiBusy {
                            HStack(spacing: 6) {
                                ProgressView().controlSize(.small)
                                Text("AI 伴读正在深度思考与核验原文…")
                                    .font(.system(size: 11))
                                    .foregroundStyle(themeMuted)
                            }
                            .padding(.vertical, 4)
                        }

                        // Smart Follow-Up Chips
                        if !lib.currentBookChatTurns.isEmpty && !lib.readerAiBusy {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 6) {
                                    ForEach(["举例说明", "隐含前提是什么？", "联系全书核心", "提炼 3 条笔记"], id: \.self) { chip in
                                        Button(chip) {
                                            Task { _ = await lib.sendReaderFollowUp(chip) }
                                        }
                                        .font(.system(size: 10.5))
                                        .padding(.horizontal, 9)
                                        .padding(.vertical, 4)
                                        .background(themeInk.opacity(0.06))
                                        .foregroundStyle(themeInk)
                                        .clipShape(Capsule())
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                        }
                    }
                }

                // 4. Live Voice Transcript Indicator + Multi-Turn Input Bar
                LibraryVoiceBarView(
                    text: $lib.readerFollowUpInput,
                    placeholder: "向 AI 伴读追问任何问题…",
                    isBusy: lib.readerAiBusy,
                    themeInk: themeInk,
                    themeMuted: themeMuted,
                    onVoiceTap: { lib.toggleVoiceForReader() },
                    onSend: {
                        let q = lib.readerFollowUpInput
                        Task { _ = await lib.sendReaderFollowUp(q) }
                    }
                )

            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        let list = lib.currentBookAnnotations()
                        if list.isEmpty {
                            Text("本书暂无批注，点击任意段落即可划线或 AI 点读。").font(.system(size: 12)).foregroundStyle(themeMuted).padding(.top, 12)
                        } else {
                            ForEach(list) { ann in
                                VStack(alignment: .leading, spacing: 5) {
                                    HStack {
                                        Text(ann.selectedText).font(.system(size: 11.5, design: .serif)).lineLimit(3).foregroundStyle(themeInk)
                                        Spacer()
                                        Button { lib.deleteAnnotation(ann.id) } label: {
                                            Image(systemName: "trash").font(.system(size: 10)).foregroundStyle(.red.opacity(0.8))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                    if !ann.note.isEmpty {
                                        Text("笔记：\(ann.note)").font(.system(size: 11)).foregroundStyle(themeInk.opacity(0.9))
                                    }
                                    if let ai = ann.aiExplanation, !ai.isEmpty {
                                        Text(ai).font(.system(size: 10.5)).foregroundStyle(themeMuted).lineLimit(3)
                                    }
                                }
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(themeInk.opacity(0.04))
                                .clipShape(RoundedRectangle(cornerRadius: 8))
                            }
                        }
                    }
                }
            }
        }
        .padding(14)
        .frame(width: 315)
        .background(themeInk.opacity(0.025))
    }

    private func floatingTool(_ icon: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: icon).font(.system(size: 11))
                Text(label).font(.system(size: 11.5, weight: .medium))
            }
            .foregroundStyle(.white.opacity(0.92))
        }
        .buttonStyle(.plain)
    }
}


// MARK: - Native Voice Input Bar (SFSpeechRecognizer + Text Input)

struct LibraryVoiceBarView: View {
    @Binding var text: String
    let placeholder: String
    let isBusy: Bool
    let themeInk: Color
    let themeMuted: Color
    let onVoiceTap: () -> Void
    let onSend: () -> Void
    @ObservedObject private var voice = LibraryVoiceRecognizer.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            if voice.isListening || !voice.statusMessage.isEmpty {
                HStack(spacing: 6) {
                    if voice.isListening {
                        Circle().fill(Color.red).frame(width: 7, height: 7)
                    }
                    Text(voice.liveTranscript.isEmpty ? voice.statusMessage : "听到：\(voice.liveTranscript)")
                        .font(.system(size: 10.5))
                        .foregroundStyle(voice.isListening ? themeInk : themeMuted)
                        .lineLimit(2)
                    Spacer()
                    if voice.isListening {
                        Button("发送") { voice.stopListening(submit: true) }
                            .font(.system(size: 10, weight: .semibold))
                            .buttonStyle(.borderedProminent)
                            .controlSize(.mini)
                    }
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .background(themeInk.opacity(0.06))
                .clipShape(RoundedRectangle(cornerRadius: 7))
            }

            HStack(spacing: 6) {
                Button(action: onVoiceTap) {
                    Image(systemName: voice.isListening ? "mic.fill" : "mic")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(voice.isListening ? Color.white : themeInk)
                        .frame(width: 28, height: 28)
                        .background(voice.isListening ? Color.red : themeInk.opacity(0.08))
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .help(voice.isListening ? "停止录音并发送" : "原生语音提问")

                TextField(placeholder, text: $text)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12))
                    .foregroundStyle(themeInk)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 6)
                    .background(themeInk.opacity(0.06))
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .onSubmit {
                        if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !isBusy {
                            onSend()
                        }
                    }

                Button(action: onSend) {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 22))
                        .foregroundStyle(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || isBusy ? themeMuted.opacity(0.4) : themeInk)
                }
                .buttonStyle(.plain)
                .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || isBusy)
            }
        }
    }
}

// MARK: - Whole-Library AI Scholar Sheet (全库 AI 馆长)

struct LibraryScholarAISheet: View {
    @ObservedObject var lib: EarthOneLibraryStore
    let palette: EarthOnePalette

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Image(systemName: "sparkles").font(.system(size: 14, weight: .semibold))
                        Text("EARTH ONE · AI 馆长")
                            .font(.system(size: 16, weight: .semibold, design: .serif))
                    }
                    Text("跨书架深度问答 · 主题选书 · 阅读规划 · 原生语音伴读")
                        .font(.system(size: 11))
                        .foregroundStyle(palette.secondaryText)
                }
                Spacer()
                Toggle("语音朗读回复", isOn: $lib.voiceAutoSpeakReply)
                    .toggleStyle(.checkbox)
                    .font(.system(size: 11.5))
                Button("Siri 设置") {
                    lib.showScholarSheet = false
                    lib.showSiriSheet = true
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                Button("完成") { lib.showScholarSheet = false }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
            }
            .padding(18)
            .background(palette.surfaceElevated)

            Divider()

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if lib.scholarTurns.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("你可以直接语音或文字问我：")
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(palette.primaryText)
                            ForEach([
                                "根据我目前的书架，为我制定一份 7 天深度精读计划",
                                "推荐 5 本关于文明史与哲学的顶级开源经典",
                                "帮我对比阿拉伯古典学术文献与现代研究的检索方法",
                                "给我推荐几本适合睡前听书的文学与随笔作品"
                            ], id: \.self) { prompt in
                                Button {
                                    Task { _ = await lib.askLibraryScholar(prompt) }
                                } label: {
                                    HStack {
                                        Text(prompt)
                                            .font(.system(size: 12.5))
                                            .foregroundStyle(palette.primaryText)
                                        Spacer()
                                        Image(systemName: "arrow.up.right")
                                            .font(.system(size: 10.5))
                                            .foregroundStyle(palette.secondaryText)
                                    }
                                    .padding(11)
                                    .background(palette.surfaceElevated)
                                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 1))
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    ForEach(lib.scholarTurns) { turn in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(turn.role == "user" ? "你" : "AI 馆长")
                                    .font(.system(size: 10.5, weight: .bold))
                                    .foregroundStyle(palette.secondaryText)
                                Text(turn.modeBadge)
                                    .font(.system(size: 9.5))
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 1.5)
                                    .background(palette.primaryText.opacity(0.08))
                                    .clipShape(Capsule())
                                Spacer()
                                if turn.role == "assistant" {
                                    Button {
                                        lib.toggleReadAloud(text: turn.content, languageCode: lib.replyLanguage)
                                    } label: {
                                        Image(systemName: lib.isSpeaking ? "stop.fill" : "speaker.wave.2")
                                            .font(.system(size: 11))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            Text(turn.content)
                                .font(.system(size: 13))
                                .lineSpacing(4)
                                .foregroundStyle(palette.primaryText)
                                .textSelection(.enabled)
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(turn.role == "user" ? palette.canvas : palette.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                    }

                    if lib.scholarBusy {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.small)
                            Text("AI 馆长正在检索馆藏与构思回答…")
                                .font(.system(size: 12))
                                .foregroundStyle(palette.secondaryText)
                        }
                    }
                }
                .padding(18)
            }
            .background(palette.canvas)

            Divider()

            LibraryVoiceBarView(
                text: $lib.scholarInput,
                placeholder: "向 AI 馆长提问，或点击左侧麦克风直接说话…",
                isBusy: lib.scholarBusy,
                themeInk: palette.primaryText,
                themeMuted: palette.secondaryText,
                onVoiceTap: { lib.toggleVoiceForScholar() },
                onSend: {
                    let q = lib.scholarInput
                    Task { _ = await lib.askLibraryScholar(q) }
                }
            )
            .padding(14)
            .background(palette.surfaceElevated)
        }
        .frame(width: 640, height: 560)
    }
}

// MARK: - Apple Siri & Shortcuts Integration Sheet

struct LibrarySiriIntegrationSheet: View {
    @ObservedObject var lib: EarthOneLibraryStore
    let palette: EarthOnePalette

    private let commands: [(String, String, String)] = [
        ("「嘿 Siri，用 EARTH ONE 问图书馆」", "语音向 AI 馆长或当前书籍提问，Siri 直接朗读回答", "earthone://library/ask?q=推荐一本哲学经典"),
        ("「嘿 Siri，用 EARTH ONE 总结这一章」", "自动生成当前打开书籍的深度章节导读并播报", "earthone://library/summary"),
        ("「嘿 Siri，用 EARTH ONE 搜书」", "在 14 个全球学术与古籍来源中语音搜书", "earthone://library/search?q=Plato"),
        ("「嘿 Siri，用 EARTH ONE 朗读当前书籍」", "启动 10 语种苹果原生语音引擎朗读当前书籍", "earthone://library/read-aloud"),
        ("「嘿 Siri，打开 EARTH ONE 语音伴读」", "唤醒实时麦克风对话模式，免动手与 AI 聊书", "earthone://library/voice")
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 7) {
                        Image(systemName: "waveform.circle.fill")
                            .font(.system(size: 18))
                            .foregroundStyle(palette.primaryText)
                        Text("Siri 与苹果快捷指令接入")
                            .font(.system(size: 17, weight: .semibold, design: .serif))
                            .foregroundStyle(palette.primaryText)
                    }
                    Text("免折腾：随时按 ⌥ Option + 空格 直接开口对话；并已内置苹果原生 Siri AppIntents 与免费高清 Siri 人声引导。")
                        .font(.system(size: 11.5))
                        .foregroundStyle(palette.secondaryText)
                }
                Spacer()
                Button("完成") { lib.showSiriSheet = false }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
            }

            Divider()

            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(commands, id: \.0) { phrase, desc, deeplink in
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(phrase)
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(palette.primaryText)
                                Text(desc)
                                    .font(.system(size: 11))
                                    .foregroundStyle(palette.secondaryText)
                            }
                            Spacer()
                            Button("测试") {
                                if let url = URL(string: deeplink.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? deeplink) {
                                    lib.showSiriSheet = false
                                    EarthOneDeepLinkRouter.handle(url)
                                }
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }
                        .padding(11)
                        .background(palette.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                }
            }

            HStack(spacing: 10) {
                Button {
                    if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.shortcuts") {
                        NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration())
                    } else if let url = URL(string: "shortcuts://") {
                        NSWorkspace.shared.open(url)
                    }
                } label: {
                    Label("打开苹果「快捷指令」App", systemImage: "square.stack.3d.up.fill")
                        .font(.system(size: 12, weight: .medium))
                }
                .buttonStyle(.borderedProminent)

                Button {
                    EarthOneHumanVoiceEngine.shared.openAppleVoiceDownloadSettings()
                } label: {
                    Label("下载苹果免费 Siri 真人高清语音", systemImage: "waveform.badge.plus")
                        .font(.system(size: 12))
                }
                .buttonStyle(.bordered)

                Spacer()
            }
        }
        .padding(20)
        .frame(width: 600, height: 470)
        .background(palette.canvas)
    }
}


// MARK: - Floating Live Audio Player Pill (Real-Time Voice Status & Instant Stop)

struct LiveReaderAudioPill: View {
    @ObservedObject var lib: EarthOneLibraryStore
    @ObservedObject private var voice = EarthOneHumanVoiceEngine.shared

    var body: some View {
        if voice.isSpeaking || voice.isLoadingAudio {
            HStack(spacing: 10) {
                Image(systemName: "waveform")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Color(red: 0.85, green: 0.72, blue: 0.45))
                VStack(alignment: .leading, spacing: 1) {
                    Text(voice.activeVoiceDisplayName)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.white)
                    if !voice.voiceStatusText.isEmpty {
                        Text(voice.voiceStatusText)
                            .font(.system(size: 9.5))
                            .foregroundStyle(.white.opacity(0.72))
                    }
                }
                Spacer().frame(width: 8)
                Button {
                    lib.stopReadAloud()
                } label: {
                    Label("停止", systemImage: "stop.fill")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(.black)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(Color.white)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
            .background(Color(red: 0.12, green: 0.12, blue: 0.11).opacity(0.95))
            .clipShape(Capsule())
            .shadow(color: .black.opacity(0.25), radius: 12, y: 4)
            .padding(.bottom, 6)
        }
    }
}
