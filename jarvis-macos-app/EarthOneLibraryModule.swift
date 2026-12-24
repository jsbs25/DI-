import SwiftUI
import AppKit
import PDFKit
import AVFoundation
import Combine
import UniformTypeIdentifiers

// MARK: - Complete Native Digital Library Models & Cloud/Local Sync Store

struct LibChapter: Identifiable, Codable, Hashable {
    let id: String
    let title: String
    let content: String
}

struct LibBookItem: Identifiable, Codable, Hashable {
    let id: String
    let title: String
    let author: String
    let category: String
    let format: String // "EPUB" | "PDF" | "TEXT"
    let summary: String
    let coverURL: String?
    let pdfURL: String?
    let localPDFPath: String?
    var source: String = "earthone"
    var sourceName: String = "ONE 馆藏"
    var rightsClassification: String = "UNKNOWN"
    var language: String = ""
    var year: String = ""
    var externalURL: String? = nil
    var textURL: String? = nil
    var epubURL: String? = nil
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
    let colorHex: String
    let createdAt: Date
}

struct LibProgress: Codable {
    var pageIndex: Int
    var totalPages: Int
    var chapterIndex: Int
    var lastReadAt: Date
}

@MainActor
final class EarthOneLibraryStore: ObservableObject {
    static let sidebarNav: [(String, String)] = [
        ("主页", "house"),
        ("全部书籍", "books.vertical"),
        ("阅读清单", "list.bullet"),
        ("已读完", "checkmark.circle"),
        ("PDF", "doc.text"),
        ("收藏", "bookmark"),
    ]

    static let categories: [String] = [
        "精选大作", "文学", "历史", "哲学", "传记", "语言学习", "社会", "艺术", "科学"
    ]

    static let allSourceIds: [(String, String)] = [
        ("openlibrary", "Open Library"),
        ("archive", "Internet Archive"),
        ("gutenberg", "Gutenberg"),
        ("googlebooks", "Google Books"),
        ("europeana", "Europeana"),
        ("wikisource", "维基文库"),
        ("ar_wikisource", "阿语维基文库"),
        ("openalex", "OpenAlex"),
        ("crossref", "Crossref"),
        ("arxiv", "arXiv"),
        ("europepmc", "Europe PMC"),
        ("pmc", "PMC"),
        ("pubmed", "PubMed"),
        ("shamela", "Shamela 阿语库"),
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

    static func rightsLabel(for code: String) -> String {
        rightsLabels.first(where: { $0.0 == code })?.1 ?? "权利状态未知"
    }

    @Published var activeSection: String = "主页"
    @Published var activeCategory: String = "精选大作"
    @Published var searchQuery: String = ""
    @Published var isSearching: Bool = false
    @Published var connectors: [LibConnector] = []
    @Published var selectedSourceFilter: String = "ALL"
    @Published var selectedRightsFilter: String = "ALL"
    @Published var ingestToast: String = ""
    @Published var isLoading: Bool = false

    @Published var books: [LibBookItem] = []
    @Published var searchResults: [LibBookItem] = []
    @Published var localPDFBooks: [LibBookItem] = []
    @Published var shelfStatus: [String: String] = [:] // bookId -> "正在阅读"|"阅读清单"|"已读完"|"收藏"
    @Published var progressMap: [String: LibProgress] = [:]
    @Published var annotations: [LibAnnotation] = []

    // Reading goal & live timer
    @Published var todayReadSeconds: Int = 0
    @Published var dailyGoalMinutes: Int = 30
    @Published var sessionReadSeconds: Int = 0

    // Reader state
    @Published var detailBook: LibBookItem? = nil
    @Published var activeReaderBook: LibBookItem? = nil
    @Published var activeChapterIndex: Int = 0
    @Published var activePageIndex: Int = 0
    @Published var readerFontSize: CGFloat = 16
    @Published var readerSurface: Int = 0 // 0=宣纸, 1=羊皮, 2=夜间
    @Published var showTOC: Bool = false
    @Published var showNoteSheet: Bool = false
    @Published var noteDraft: String = ""
    @Published var highlightDraft: String = ""
    @Published var readerAiAnswer: String = ""
    @Published var readerAiBusy: Bool = false
    @Published var isSpeaking: Bool = false

    // PDFKit state
    @Published var pdfDocument: PDFDocument? = nil
    @Published var pdfCurrentPage: Int = 1
    @Published var pdfTotalPages: Int = 1
    @Published var pdfTwoUp: Bool = true

    private let speechSynth = AVSpeechSynthesizer()
    private var readingTimer: AnyCancellable?
    private let baseURL: String

    init() {
        self.baseURL = "https://\(JarvisConfig.loadCloudHost())"
        loadLocalState()
        if books.isEmpty {
            books = Self.builtInStarterBooks
        }
        Task { await refreshLibrary() }
    }

    private func makeRequest(path: String, method: String = "GET", jsonBody: [String: Any]? = nil) -> URLRequest? {
        let full = path.hasPrefix("http") ? path : "\(baseURL)\(path)"
        guard let url = URL(string: full) else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 20
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token = UserDefaults.standard.string(forKey: "one_auth_token"), !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body = jsonBody {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        return req
    }

    // MARK: - Persistence

    private func loadLocalState() {
        let ud = UserDefaults.standard
        if let rawShelf = ud.dictionary(forKey: "lib_shelf_v91") as? [String: String] {
            shelfStatus = rawShelf
        }
        if let data = ud.data(forKey: "lib_progress_v91"),
           let decoded = try? JSONDecoder().decode([String: LibProgress].self, from: data) {
            progressMap = decoded
        }
        if let data = ud.data(forKey: "lib_annotations_v91"),
           let decoded = try? JSONDecoder().decode([LibAnnotation].self, from: data) {
            annotations = decoded
        }
        if let data = ud.data(forKey: "lib_local_pdfs_v91"),
           let decoded = try? JSONDecoder().decode([LibBookItem].self, from: data) {
            localPDFBooks = decoded.filter {
                guard let path = $0.localPDFPath else { return false }
                return FileManager.default.fileExists(atPath: path)
            }
        }
        let todayKey = Self.todayDateKey()
        if ud.string(forKey: "lib_read_day") == todayKey {
            todayReadSeconds = ud.integer(forKey: "lib_read_seconds")
        } else {
            todayReadSeconds = 0
            ud.set(todayKey, forKey: "lib_read_day")
            ud.set(0, forKey: "lib_read_seconds")
        }
        let g = ud.integer(forKey: "lib_daily_goal_min")
        if g > 0 { dailyGoalMinutes = g }
    }

    private func saveLocalState() {
        let ud = UserDefaults.standard
        ud.set(shelfStatus, forKey: "lib_shelf_v91")
        if let d = try? JSONEncoder().encode(progressMap) { ud.set(d, forKey: "lib_progress_v91") }
        if let d = try? JSONEncoder().encode(annotations) { ud.set(d, forKey: "lib_annotations_v91") }
        if let d = try? JSONEncoder().encode(localPDFBooks) { ud.set(d, forKey: "lib_local_pdfs_v91") }
        ud.set(Self.todayDateKey(), forKey: "lib_read_day")
        ud.set(todayReadSeconds, forKey: "lib_read_seconds")
        ud.set(dailyGoalMinutes, forKey: "lib_daily_goal_min")
    }

    private static func todayDateKey() -> String {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; return f.string(from: Date())
    }

    // MARK: - Cloud Sync

    func refreshLibrary() async {
        isLoading = true
        defer { isLoading = false }

        if let req = makeRequest(path: "/api/library/connectors"),
           let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let arr = obj["sources"] as? [[String: Any]] {
            connectors = arr.compactMap { d in
                guard let id = (d["id"] as? String) ?? (d["source"] as? String) else { return nil }
                let name = (d["name"] as? String) ?? (d["label"] as? String) ?? id
                let en = (d["enabled"] as? Bool) ?? true
                return LibConnector(id: id, name: name, enabled: en)
            }
        }

        if let req = makeRequest(path: "/api/library/books"),
           let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let arr = obj["books"] as? [[String: Any]], !arr.isEmpty {
            let fetched = arr.map { Self.parseBookDict($0) }
            books = fetched
        }

        if let req = makeRequest(path: "/api/library/shelf"),
           let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let items = obj["items"] as? [[String: Any]] {
            for item in items {
                if let bid = item["bookId"] as? String, let st = item["status"] as? String {
                    shelfStatus[bid] = Self.mapServerShelfStatus(st)
                }
            }
            saveLocalState()
        }
    }

    func performSearch() async {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else {
            searchResults = []
            return
        }
        isSearching = true
        defer { isSearching = false }
        let enc = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q
        let srcParam = (selectedSourceFilter == "ALL") ? "" : "&sources=\(selectedSourceFilter)"
        if let req = makeRequest(path: "/api/library/search?q=\(enc)\(srcParam)"),
           let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let arr = (obj["results"] as? [[String: Any]]) ?? (obj["books"] as? [[String: Any]]) ?? []
            searchResults = arr.map { Self.parseBookDict($0) }
        }
    }

    func setStatus(bookId: String, status: String) {
        if shelfStatus[bookId] == status {
            shelfStatus.removeValue(forKey: bookId)
        } else {
            shelfStatus[bookId] = status
        }
        saveLocalState()

        let serverStatus: String = {
            switch status {
            case "正在阅读": return "reading"
            case "已读完": return "finished"
            case "阅读清单": return "want"
            default: return "saved"
            }
        }()
        Task {
            if let req = makeRequest(path: "/api/library/shelf", method: "POST", jsonBody: ["bookId": bookId, "status": serverStatus]) {
                _ = try? await URLSession.shared.data(for: req)
            }
        }
    }

    // MARK: - Open Book (fetches full text or local/cloud PDF via PDFKit)

    func openBook(_ book: LibBookItem, chapterIndex: Int? = nil) {
        var target = book
        detailBook = nil
        readerAiAnswer = ""
        activeReaderBook = target
        sessionReadSeconds = 0
        startReadingTimer()

        if target.format == "PDF" {
            pdfDocument = nil
            if let lp = target.localPDFPath, let doc = PDFDocument(url: URL(fileURLWithPath: lp)) {
                pdfDocument = doc
                pdfTotalPages = max(1, doc.pageCount)
                pdfCurrentPage = min(max(1, (progressMap[target.id]?.pageIndex ?? 0) + 1), pdfTotalPages)
            } else if let raw = target.pdfURL, let url = URL(string: raw.hasPrefix("http") ? raw : "\(baseURL)\(raw)") {
                Task {
                    if let (data, _) = try? await URLSession.shared.data(from: url), let doc = PDFDocument(data: data) {
                        pdfDocument = doc
                        pdfTotalPages = max(1, doc.pageCount)
                        pdfCurrentPage = 1
                    }
                }
            }
            return
        }

        let saved = progressMap[target.id]
        activeChapterIndex = chapterIndex ?? saved?.chapterIndex ?? 0
        activePageIndex = (chapterIndex == nil) ? (saved?.pageIndex ?? 0) : 0

        if target.fullContent.isEmpty && target.chapters.isEmpty && !target.id.hasPrefix("builtin-") {
            Task {
                guard let req = makeRequest(path: "/api/library/books/\(target.id)"),
                      let (data, resp) = try? await URLSession.shared.data(for: req),
                      let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    return
                }
                let bDict = (obj["book"] as? [String: Any]) ?? obj
                target = Self.parseBookDict(bDict)
                activeReaderBook = target
                if let idx = books.firstIndex(where: { $0.id == target.id }) {
                    books[idx] = target
                }
            }
        }
    }

    func closeReader() {
        stopReadAloud()
        stopReadingTimer()
        saveLocalState()
        activeReaderBook = nil
        pdfDocument = nil
    }

    func importLocalPDF() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.pdf]
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.message = "选择本地 PDF 书籍直接用原生 PDFKit 打开"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        let title = url.deletingPathExtension().lastPathComponent
        let item = LibBookItem(
            id: "local-pdf-\(abs(url.path.hashValue))",
            title: title,
            author: "本地导入 PDF",
            category: "PDF",
            format: "PDF",
            summary: url.path,
            coverURL: nil,
            pdfURL: nil,
            localPDFPath: url.path,
            chapters: [],
            fullContent: ""
        )
        localPDFBooks.removeAll { $0.id == item.id }
        localPDFBooks.insert(item, at: 0)
        shelfStatus[item.id] = "正在阅读"
        saveLocalState()
        openBook(item)
    }

    // MARK: - Live Reading Timer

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

    // MARK: - Pagination (2 pages per spread)

    func currentChapterText(for book: LibBookItem) -> String {
        if !book.chapters.isEmpty {
            let idx = min(max(0, activeChapterIndex), book.chapters.count - 1)
            return book.chapters[idx].content
        }
        return book.fullContent.isEmpty ? book.summary : book.fullContent
    }

    func pages(for text: String, charsPerPage: Int = 520) -> [String] {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return ["（暂无正文内容，请登录云端账号或点击右上角同步完整书库）"] }
        var result: [String] = []
        var cur = ""
        let paragraphs = trimmed.components(separatedBy: "\n")
        for para in paragraphs {
            if cur.count + para.count > charsPerPage && !cur.isEmpty {
                result.append(cur.trimmingCharacters(in: .whitespacesAndNewlines))
                cur = para + "\n"
            } else {
                cur += para + "\n"
            }
        }
        if !cur.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            result.append(cur.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return result.isEmpty ? [trimmed] : result
    }

    func updateProgress(bookId: String, page: Int, total: Int) {
        progressMap[bookId] = LibProgress(pageIndex: page, totalPages: max(1, total), chapterIndex: activeChapterIndex, lastReadAt: Date())
        saveLocalState()
        if !bookId.hasPrefix("builtin-") && !bookId.hasPrefix("local-pdf-") {
            let pct = Int((Double(page + 1) / Double(max(1, total))) * 100.0)
            Task {
                if let req = makeRequest(path: "/api/library/shelf/\(bookId)/progress", method: "POST", jsonBody: ["progress": pct]) {
                    _ = try? await URLSession.shared.data(for: req)
                }
            }
        }
    }

    func progressFraction(for bookId: String) -> Double {
        guard let p = progressMap[bookId], p.totalPages > 0 else { return 0 }
        return min(1.0, Double(p.pageIndex + 1) / Double(p.totalPages))
    }

    // MARK: - Annotations & Highlights (Synced to /api/library/books/:id/annotations)

    func addHighlight(selectedText: String, note: String) {
        guard let book = activeReaderBook else { return }
        let cleaned = selectedText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { return }
        let chapterId = book.chapters.indices.contains(activeChapterIndex) ? book.chapters[activeChapterIndex].id : nil
        let ann = LibAnnotation(
            id: UUID().uuidString,
            bookId: book.id,
            bookTitle: book.title,
            chapterId: chapterId,
            selectedText: cleaned,
            note: note.trimmingCharacters(in: .whitespacesAndNewlines),
            aiExplanation: readerAiAnswer.isEmpty ? nil : readerAiAnswer,
            colorHex: "#E8B968",
            createdAt: Date()
        )
        annotations.insert(ann, at: 0)
        noteDraft = ""
        highlightDraft = ""
        saveLocalState()

        if !book.id.hasPrefix("builtin-") && !book.id.hasPrefix("local-pdf-") {
            var body: [String: Any] = ["selectedText": cleaned, "note": ann.note]
            if let ch = chapterId { body["chapterId"] = ch }
            if let ai = ann.aiExplanation { body["aiExplanation"] = ai }
            Task {
                if let req = makeRequest(path: "/api/library/books/\(book.id)/annotations", method: "POST", jsonBody: body) {
                    _ = try? await URLSession.shared.data(for: req)
                }
            }
        }
    }


    func ingestBook(_ book: LibBookItem) async {
        ingestToast = "正在收录《\(book.title)》..."
        var body: [String: Any] = [
            "source": book.source,
            "title": book.title,
            "author": book.author,
            "description": book.summary,
            "externalId": book.id,
        ]
        if let cov = book.coverURL { body["coverImage"] = cov }
        if let tu = book.textURL { body["textUrl"] = tu }
        if let eu = book.epubURL { body["epubUrl"] = eu }
        if !book.language.isEmpty { body["language"] = book.language }

        guard let req = makeRequest(path: "/api/library/ingest", method: "POST", jsonBody: body),
              let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              (obj["success"] as? Bool ?? true) else {
            ingestToast = "收录未成功（请确认已登录云端账号）"
            return
        }
        ingestToast = "✓ 已收录《\(book.title)》到你的云端书库"
        await refreshLibrary()
    }

    func saveAsPrivateKnowledgeNote(excerpt: String, note: String) async {
        guard let book = activeReaderBook, !book.id.hasPrefix("builtin-"), !book.id.hasPrefix("local-pdf-") else {
            addHighlight(selectedText: excerpt, note: note)
            return
        }
        let chId = book.chapters.indices.contains(activeChapterIndex) ? book.chapters[activeChapterIndex].id : ""
        let body: [String: Any] = ["chapterId": chId, "selectedText": String(excerpt.prefix(800)), "note": note]
        if let req = makeRequest(path: "/api/library/books/\(book.id)/knowledge-notes", method: "POST", jsonBody: body) {
            _ = try? await URLSession.shared.data(for: req)
        }
        addHighlight(selectedText: excerpt, note: note)
    }

    var filteredSearchResults: [LibBookItem] {
        searchResults.filter { b in
            let rOK = (selectedRightsFilter == "ALL") || (b.rightsClassification == selectedRightsFilter)
            return rOK
        }
    }

    func deleteAnnotation(_ id: String) {
        annotations.removeAll { $0.id == id }
        saveLocalState()
    }

    // MARK: - AI Reading Explanation

    func askAIForExcerpt(_ excerpt: String) async {
        guard let book = activeReaderBook else { return }
        readerAiBusy = true
        readerAiAnswer = ""
        defer { readerAiBusy = false }

        let sample = String(excerpt.prefix(800))
        if !book.id.hasPrefix("builtin-") && !book.id.hasPrefix("local-pdf-") {
            let chId = book.chapters.indices.contains(activeChapterIndex) ? book.chapters[activeChapterIndex].id : ""
            if let req = makeRequest(
                path: "/api/library/books/\(book.id)/ai-reading",
                method: "POST",
                jsonBody: ["chapterId": chId, "selectedText": sample]
            ), let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
               let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let ans = (obj["explanation"] as? String) ?? (obj["content"] as? String) ?? (obj["answer"] as? String) {
                readerAiAnswer = ans
                return
            }
        }

        let prompt = "请用简洁清晰的中文解读《\(book.title)》中这一段的内容与背景：\n\(sample)"
        if let req = makeRequest(path: "/api/ai/chat", method: "POST", jsonBody: ["prompt": prompt, "modelId": "deepseek-r1-open"]),
           let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let ans = (obj["content"] as? String) ?? (obj["reply"] as? String) {
            readerAiAnswer = ans
        } else {
            readerAiAnswer = "暂无法连接云端 AI 解读服务，请检查网络或稍后再试。"
        }
    }

    // MARK: - Native TTS Read-Aloud

    func toggleReadAloud(text: String) {
        if speechSynth.isSpeaking {
            speechSynth.stopSpeaking(at: .immediate)
            isSpeaking = false
            return
        }
        let cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { return }
        let u = AVSpeechUtterance(string: String(cleaned.prefix(1600)))
        u.voice = AVSpeechSynthesisVoice(language: "zh-CN")
        u.rate = 0.5
        speechSynth.speak(u)
        isSpeaking = true
    }

    func stopReadAloud() {
        if speechSynth.isSpeaking { speechSynth.stopSpeaking(at: .immediate) }
        isSpeaking = false
    }

    // MARK: - Filtered Collections

    var allBooksCombined: [LibBookItem] {
        localPDFBooks + books
    }

    var filteredBooks: [LibBookItem] {
        allBooksCombined.filter { b in
            let secOK: Bool = {
                switch activeSection {
                case "主页", "全部书籍": return true
                case "PDF": return b.format == "PDF" || b.category == "PDF"
                default: return shelfStatus[b.id] == activeSection
                }
            }()
            let catOK = (activeSection != "主页" && activeSection != "全部书籍") || activeCategory == "精选大作" || b.category.localizedCaseInsensitiveContains(activeCategory)
            return secOK && catOK
        }
    }

    var featuredReadingBook: LibBookItem {
        if let readingId = shelfStatus.first(where: { $0.value == "正在阅读" })?.key,
           let match = allBooksCombined.first(where: { $0.id == readingId }) {
            return match
        }
        return allBooksCombined.first ?? Self.builtInStarterBooks[0]
    }

    var readingCount: Int {
        max(1, shelfStatus.values.filter { $0 == "正在阅读" }.count)
    }

    // MARK: - Helpers

    private static func mapServerShelfStatus(_ raw: String) -> String {
        switch raw.lowercased() {
        case "reading": return "正在阅读"
        case "finished", "done": return "已读完"
        case "want", "wishlist": return "阅读清单"
        default: return "收藏"
        }
    }

    private static func parseBookDict(_ d: [String: Any]) -> LibBookItem {
        let id = (d["id"] as? String) ?? (d["_id"] as? String) ?? UUID().uuidString
        let title = (d["title"] as? String) ?? (d["name"] as? String) ?? "未命名书籍"
        let author = (d["author"] as? String) ?? (d["authorName"] as? String) ?? "未知作者"
        let category = (d["category"] as? String) ?? "文学"
        let pdfURL = (d["pdfUrl"] as? String) ?? (d["fileUrl"] as? String)
        let fmtRaw = ((d["format"] as? String) ?? (pdfURL != nil ? "PDF" : "EPUB")).uppercased()
        let summary = (d["summary"] as? String) ?? (d["description"] as? String) ?? ""
        let cover = (d["coverUrl"] as? String) ?? (d["cover"] as? String)
        let content = (d["content"] as? String) ?? (d["body"] as? String) ?? ""
        var chs: [LibChapter] = []
        if let rawCh = d["chapters"] as? [[String: Any]] {
            chs = rawCh.map { c in
                LibChapter(
                    id: (c["id"] as? String) ?? UUID().uuidString,
                    title: (c["title"] as? String) ?? "章节",
                    content: (c["content"] as? String) ?? ""
                )
            }
        }
        let src = (d["source"] as? String) ?? "earthone"
        let srcName = (d["sourceName"] as? String) ?? (Self.allSourceIds.first(where: { $0.0 == src })?.1 ?? "ONE 馆藏")
        let rights = (d["rightsClassification"] as? String) ?? "UNKNOWN"
        let lang = (d["language"] as? String) ?? ""
        let year = (d["year"] as? String) ?? ""
        let extURL = (d["externalUrl"] as? String) ?? (d["url"] as? String) ?? (d["readUrl"] as? String)
        let txtURL = d["textUrl"] as? String
        let epubURL = d["epubUrl"] as? String
        return LibBookItem(
            id: id,
            title: title,
            author: author,
            category: category,
            format: fmtRaw,
            summary: summary,
            coverURL: cover,
            pdfURL: pdfURL,
            localPDFPath: nil,
            source: src,
            sourceName: srcName,
            rightsClassification: rights,
            language: lang,
            year: year,
            externalURL: extURL,
            textURL: txtURL,
            epubURL: epubURL,
            chapters: chs,
            fullContent: content
        )
    }

    static let builtInStarterBooks: [LibBookItem] = [
        LibBookItem(
            id: "builtin-teahouse",
            title: "茶馆（叶浅予插图本）",
            author: "老舍",
            category: "文学",
            format: "EPUB",
            summary: "裕泰茶馆里半个世纪的人间百态与时代变迁。三幕话剧写尽清末、民国、抗战后的市井众生。",
            coverURL: nil,
            pdfURL: nil,
            localPDFPath: nil,
            chapters: [
                LibChapter(id: "c1", title: "第一幕", content: """
                刘麻子：（走到松二爷、常四爷这边来）乡下人真难办事，永远没有个痛痛快快！

                松二爷：这号生意又不小吧？

                刘麻子：您哪儿不到哪儿去，弄好了，赚个元宝！

                常四爷：我看哪，这年头儿越来越不像话了。咱们喝茶，聊聊家常，外头的事儿管也管不了。

                王利发：（笑着走来）二位爷，今儿个茶可是刚沏上的头道毛峰！您慢慢儿用着。这茶馆虽小，可来往的都是体面人，咱们讲个和气生财。

                二德子：您也太不讲理了，两边已经见了面，您出来吧！

                王利发：哎哟喂，二德子爷，别在这儿动手，打坏了桌椅板凳不要紧，吓着了各位主顾可怎么好？

                常四爷：要说这世道，真是让人叹气。大清国要完啊！

                松二爷：四爷，小点声儿，别叫人听见了！

                茶馆里的钟敲了三下，窗外的阳光斜照在方桌上。茶壶里冒出的热气，把每一个人的面孔都映得模糊而真实。

                秦仲义：（大步走进来）利发，房租下个月涨一点吧，我打算把这一带都重新盖成大厂房，实业救国！

                王利发：秦二爷，您是要发大财的人，可怜可怜我们这些开小茶馆的吧。
                """),
                LibChapter(id: "c2", title: "第二幕", content: """
                二十年后，裕泰茶馆重新粉刷了一遍，墙上多了“莫谈国事”的纸条，字比以前更大了。

                王利发：我这一辈子，就是想把这间茶馆守住。改良，改良，越改越凉啊。

                常四爷：利发，我还活着呢，自己挑着筐子卖点菜，总算没低过头。

                松二爷：我这只鸟笼子还在，只是鸟儿换了好几茬了。
                """),
                LibChapter(id: "c3", title: "第三幕", content: """
                又过了几十年，老茶馆的木桌已磨得发亮，三个老人聚在一起，把纸钱撒向空中，替自己也替这个时代送行。

                王利发：我爱咱们的国呀，可是谁爱我呢？

                常四爷：盼哪，盼哪，只盼谁也别再受苦了。
                """),
            ],
            fullContent: ""
        ),
        LibBookItem(
            id: "builtin-little-prince",
            title: "小王子",
            author: "[法] 安托万·德·圣-埃克苏佩里",
            category: "文学",
            format: "EPUB",
            summary: "所有大人都曾经是小孩，虽然只有少数人记得。",
            coverURL: nil,
            pdfURL: nil,
            localPDFPath: nil,
            chapters: [
                LibChapter(id: "lp1", title: "第一章 吞下大象的蟒蛇", content: """
                当我还只有六岁的时候，在一本描写原始森林的书里看到了一幅精彩的插画。画的是一条大蟒蛇正在吞食一只猛兽。

                书上说：“蟒蛇把猎物整个吞下去，不加咀嚼，然后就不能动弹了，它们要睡上六个月来消化。”

                我用彩色铅笔画出了我的第一号作品。我把我的杰作拿给大人们看，问他们我的画是不是叫他们害怕。他们回答说：“一顶帽子有什么可怕的？”

                其实我画的不是帽子，而是一条正在消化大象的蟒蛇。
                """),
                LibChapter(id: "lp2", title: "第二十一章 驯服", content: """
                狐狸说：“对我来说，你还只是一个小男孩，就像其他千万个小男孩一样。我不需要你，你也不需要我。可是，如果你驯服了我，我们就彼此需要了。对我来说，你就是世界上独一无二的。”

                “只有用心灵才能看得清事物本质，真正重要的东西是眼睛看不见的。”
                """),
            ],
            fullContent: ""
        ),
        LibBookItem(
            id: "builtin-ihya",
            title: "إحياء علوم الدين（圣学复苏）",
            author: "أبو حامد الغزالي",
            category: "哲学",
            format: "PDF",
            summary: "安萨里经典著作，探讨求知、修身与内在智慧。",
            coverURL: nil,
            pdfURL: nil,
            localPDFPath: nil,
            chapters: [
                LibChapter(id: "ih1", title: "كتاب العلم（知识篇）", content: """
                الْعِلْمُ أَفْضَلُ مَا يُتَقَرَّبُ بِهِ، وَأَشْرَفُ مَا يُسْعَى إِلَيْهِ.

                求知是最尊贵的修行。知识不仅是记忆文字，而是让心灵在沉思中变得澄明，照亮日常言行。
                """)
            ],
            fullContent: ""
        ),
    ]
}

// MARK: - Apple Native PDFKit View (Zero WebKit!)

struct NativePDFKitView: NSViewRepresentable {
    let document: PDFDocument
    let twoUp: Bool
    @Binding var currentPage: Int

    func makeNSView(context: Context) -> PDFView {
        let pv = PDFView()
        pv.autoScales = true
        pv.displayDirection = .vertical
        pv.backgroundColor = NSColor(calibratedRed: 0.96, green: 0.95, blue: 0.92, alpha: 1.0)
        NotificationCenter.default.addObserver(
            context.coordinator,
            selector: #selector(Coordinator.pageChanged(_:)),
            name: .PDFViewPageChanged,
            object: pv
        )
        return pv
    }

    func updateNSView(_ nsView: PDFView, context: Context) {
        if nsView.document !== document {
            nsView.document = document
        }
        nsView.displayMode = twoUp ? .twoUpContinuous : .singlePageContinuous
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject {
        let parent: NativePDFKitView
        init(_ parent: NativePDFKitView) { self.parent = parent }

        @objc func pageChanged(_ note: Notification) {
            guard let pv = note.object as? PDFView,
                  let doc = pv.document,
                  let page = pv.currentPage else { return }
            let idx = doc.index(for: page)
            DispatchQueue.main.async {
                self.parent.currentPage = idx + 1
            }
        }
    }
}

// MARK: - Complete Two-Column Digital Library View (Matches video 00:18-00:24)

struct CompleteLibraryView: View {
    @ObservedObject var lib: EarthOneLibraryStore
    let palette: EarthOnePalette

    var body: some View {
        HStack(spacing: 0) {
            librarySidebar
            Rectangle().fill(palette.border).frame(width: 1)

            Group {
                if lib.activeSection == "笔记与划线" {
                    annotationsView
                } else if lib.activeSection == "搜索" {
                    librarySearchView
                } else {
                    libraryHomeAndGrid
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .sheet(item: $lib.detailBook) { book in
            bookDetailSheet(book)
        }
    }

    private var librarySidebar: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(EarthOneLibraryStore.sidebarNav, id: \.0) { label, icon in
                let active = lib.activeSection == label
                Button { lib.activeSection = label } label: {
                    HStack(spacing: 9) {
                        Image(systemName: icon)
                            .font(.system(size: 12.5))
                            .foregroundStyle(active ? palette.primaryText : palette.secondaryText)
                            .frame(width: 16)
                        Text(label == "全部书籍" ? "全部书籍 (\(lib.allBooksCombined.count))" : label)
                            .font(.system(size: 12.5, weight: active ? .semibold : .regular))
                            .foregroundStyle(active ? palette.primaryText : palette.secondaryText)
                        Spacer()
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(active ? Color.black.opacity(palette.isDark ? 0.35 : 0.06) : Color.clear)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)
            }

            Divider().padding(.vertical, 10)
            Text("笔记与划线")
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(palette.secondaryText)
                .padding(.horizontal, 10)

            sidebarExtraItem("笔记与划线", icon: "highlighter", count: lib.annotations.count)
            sidebarExtraItem("搜索", icon: "magnifyingglass", count: nil)

            Divider().padding(.vertical, 10)
            Button { lib.importLocalPDF() } label: {
                HStack(spacing: 8) {
                    Image(systemName: "plus.circle").font(.system(size: 12.5))
                    Text("导入本地 PDF").font(.system(size: 12))
                }
                .foregroundStyle(palette.primaryText)
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.surfaceElevated)
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 8))
            }
            .buttonStyle(.plain)

            Spacer()

            VStack(alignment: .leading, spacing: 4) {
                Text("阅读记录")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(palette.secondaryText)
                Text("今日 \(formatMinutes(lib.todayReadSeconds)) · 目标 \(lib.dailyGoalMinutes) 分钟")
                    .font(.system(size: 10.5))
                    .foregroundStyle(palette.secondaryText)
                Text("\(lib.readingCount) 本在读 · \(lib.annotations.count) 条笔记")
                    .font(.system(size: 10))
                    .foregroundStyle(palette.secondaryText.opacity(0.8))
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(palette.surfaceElevated)
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .padding(.bottom, 12)
        }
        .padding(.horizontal, 10)
        .padding(.top, 16)
        .frame(width: 198)
        .background(palette.sidebar.opacity(0.65))
    }

    private func sidebarExtraItem(_ label: String, icon: String, count: Int?) -> some View {
        let active = lib.activeSection == label
        return Button { lib.activeSection = label } label: {
            HStack(spacing: 9) {
                Image(systemName: icon).font(.system(size: 12)).frame(width: 16)
                Text(label).font(.system(size: 12.5, weight: active ? .semibold : .regular))
                Spacer()
                if let c = count, c > 0 {
                    Text("\(c)").font(.system(size: 10)).foregroundStyle(palette.secondaryText)
                }
            }
            .foregroundStyle(active ? palette.primaryText : palette.secondaryText)
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(active ? Color.black.opacity(palette.isDark ? 0.35 : 0.06) : Color.clear)
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
    }

    private var libraryHomeAndGrid: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                // Centered Search Bar
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").font(.system(size: 12.5)).foregroundStyle(palette.secondaryText)
                    TextField("搜索 ONE 书库...", text: $lib.searchQuery)
                        .textFieldStyle(.plain)
                        .font(.system(size: 13))
                        .foregroundStyle(palette.primaryText)
                        .onSubmit {
                            lib.activeSection = "搜索"
                            Task { await lib.performSearch() }
                        }
                    if lib.isLoading { ProgressView().controlSize(.small) }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .frame(maxWidth: 460)
                .background(palette.surfaceElevated)
                .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                .clipShape(Capsule())
                .frame(maxWidth: .infinity)

                Text(lib.activeSection)
                    .font(.system(size: 28, weight: .bold, design: .serif))
                    .foregroundStyle(palette.primaryText)

                if lib.activeSection == "主页" {
                    // 之前读过 horizontal strip
                    VStack(alignment: .leading, spacing: 10) {
                        Text("之前读过")
                            .font(.system(size: 15, weight: .semibold, design: .serif))
                            .foregroundStyle(palette.primaryText)
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 14) {
                                ForEach(lib.allBooksCombined.prefix(6)) { book in
                                    Button { lib.openBook(book) } label: {
                                        HStack(spacing: 12) {
                                            bookCover(book, width: 52, height: 72)
                                            VStack(alignment: .leading, spacing: 4) {
                                                Text(book.title)
                                                    .font(.system(size: 12.5, weight: .semibold))
                                                    .foregroundStyle(palette.primaryText)
                                                    .lineLimit(2)
                                                Text(book.author)
                                                    .font(.system(size: 10.5))
                                                    .foregroundStyle(palette.secondaryText)
                                                    .lineLimit(1)
                                                Text("\(book.format) · \(Int(lib.progressFraction(for: book.id) * 100))%")
                                                    .font(.system(size: 10))
                                                    .foregroundStyle(palette.secondaryText)
                                            }
                                            Spacer(minLength: 0)
                                        }
                                        .padding(12)
                                        .frame(width: 245)
                                        .background(palette.surfaceElevated)
                                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
                                        .clipShape(RoundedRectangle(cornerRadius: 14))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }

                    // Featured Reading Card + Reading Goal Ring Card
                    HStack(spacing: 16) {
                        let feat = lib.featuredReadingBook
                        HStack(spacing: 20) {
                            bookCover(feat, width: 112, height: 158)
                            VStack(alignment: .leading, spacing: 8) {
                                Text("正在阅读")
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(palette.secondaryText)
                                Text(feat.title)
                                    .font(.system(size: 22, weight: .bold, design: .serif))
                                    .foregroundStyle(palette.primaryText)
                                    .lineLimit(2)
                                Text(feat.author)
                                    .font(.system(size: 13))
                                    .foregroundStyle(palette.secondaryText)
                                ProgressView(value: max(0.03, lib.progressFraction(for: feat.id)))
                                    .tint(palette.inkButton)
                                    .frame(maxWidth: 260)
                                HStack(spacing: 10) {
                                    Button { lib.openBook(feat) } label: {
                                        Label("继续阅读", systemImage: "book.fill")
                                            .font(.system(size: 12.5, weight: .medium))
                                            .foregroundStyle(palette.inkButtonText)
                                            .padding(.horizontal, 16)
                                            .padding(.vertical, 8)
                                            .background(palette.inkButton)
                                            .clipShape(Capsule())
                                    }
                                    .buttonStyle(.plain)

                                    Button("书籍详情") { lib.detailBook = feat }
                                        .font(.system(size: 12.5))
                                        .foregroundStyle(palette.primaryText)
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 8)
                                        .background(palette.surface)
                                        .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                                        .clipShape(Capsule())
                                        .buttonStyle(.plain)
                                }
                                .padding(.top, 4)
                            }
                            Spacer()
                        }
                        .padding(22)
                        .frame(maxWidth: .infinity)
                        .background(palette.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 18).stroke(palette.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 18))

                        // Reading Goal Ring Card
                        let goalFrac = min(1.0, Double(lib.todayReadSeconds) / Double(max(60, lib.dailyGoalMinutes * 60)))
                        VStack(spacing: 10) {
                            Text("阅读目标")
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(palette.primaryText)
                            ZStack {
                                Circle().stroke(palette.border, lineWidth: 7).frame(width: 92, height: 92)
                                Circle().trim(from: 0, to: goalFrac)
                                    .stroke(palette.inkButton, style: StrokeStyle(lineWidth: 7, lineCap: .round))
                                    .rotationEffect(.degrees(-90))
                                    .frame(width: 92, height: 92)
                                VStack(spacing: 1) {
                                    Text(formatMMSS(lib.todayReadSeconds))
                                        .font(.system(size: 17, weight: .bold, design: .serif))
                                        .monospacedDigit()
                                        .foregroundStyle(palette.primaryText)
                                    Text("今日阅读进度")
                                        .font(.system(size: 9))
                                        .foregroundStyle(palette.secondaryText)
                                }
                            }
                            Text("\(lib.readingCount) 本在读")
                                .font(.system(size: 11))
                                .foregroundStyle(palette.secondaryText)
                        }
                        .padding(20)
                        .frame(width: 172)
                        .background(palette.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 18).stroke(palette.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 18))
                    }
                }

                // Category tabs + All Books Grid
                VStack(alignment: .leading, spacing: 12) {
                    Text("全部书籍")
                        .font(.system(size: 20, weight: .bold, design: .serif))
                        .foregroundStyle(palette.primaryText)

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(EarthOneLibraryStore.categories, id: \.self) { cat in
                                let active = lib.activeCategory == cat
                                Button(cat) { lib.activeCategory = cat }
                                    .font(.system(size: 12, weight: active ? .semibold : .regular))
                                    .foregroundStyle(active ? palette.primaryText : palette.secondaryText)
                                    .padding(.horizontal, 11)
                                    .padding(.vertical, 5)
                                    .background(active ? Color.black.opacity(palette.isDark ? 0.35 : 0.06) : Color.clear)
                                    .clipShape(Capsule())
                                    .buttonStyle(.plain)
                            }
                        }
                    }

                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 185), spacing: 14)], spacing: 14) {
                        ForEach(lib.filteredBooks) { book in
                            VStack(alignment: .leading, spacing: 8) {
                                Button { lib.openBook(book) } label: {
                                    VStack(alignment: .leading, spacing: 8) {
                                        bookCover(book, width: nil, height: 132)
                                        Text(book.title)
                                            .font(.system(size: 13.5, weight: .semibold))
                                            .foregroundStyle(palette.primaryText)
                                            .lineLimit(1)
                                        Text(book.author)
                                            .font(.system(size: 11))
                                            .foregroundStyle(palette.secondaryText)
                                            .lineLimit(1)
                                    }
                                }
                                .buttonStyle(.plain)

                                HStack(spacing: 5) {
                                    ForEach(["正在阅读", "阅读清单", "已读完", "收藏"], id: \.self) { st in
                                        let on = lib.shelfStatus[book.id] == st
                                        Button(st == "正在阅读" ? "在读" : (st == "阅读清单" ? "清单" : st)) {
                                            lib.setStatus(bookId: book.id, status: st)
                                        }
                                        .font(.system(size: 9.5, weight: on ? .bold : .regular))
                                        .foregroundStyle(on ? palette.inkButtonText : palette.secondaryText)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 3)
                                        .background(on ? palette.inkButton : palette.surface)
                                        .clipShape(Capsule())
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .padding(12)
                            .background(palette.surfaceElevated)
                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                        }
                    }
                }
            }
            .padding(26)
        }
    }

    private var annotationsView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("笔记与划线")
                    .font(.system(size: 28, weight: .bold, design: .serif))
                    .foregroundStyle(palette.primaryText)
                if lib.annotations.isEmpty {
                    Text("在阅读器内点击底部「划线 / 笔记」即可保存，所有笔记会自动同步并汇总在此。")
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
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Color(red: 0.96, green: 0.91, blue: 0.74).opacity(0.4))
                                .clipShape(RoundedRectangle(cornerRadius: 8))
                            if !ann.note.isEmpty {
                                Text("笔记：\(ann.note)").font(.system(size: 12.5)).foregroundStyle(palette.primaryText)
                            }
                            if let ai = ann.aiExplanation, !ai.isEmpty {
                                Text("AI 解答：\(ai)").font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                            }
                        }
                        .padding(16)
                        .background(palette.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                    }
                }
            }
            .padding(26)
        }
    }

    private var librarySearchView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("全球 14 大典籍与学术库联合检索")
                            .font(.system(size: 26, weight: .bold, design: .serif))
                            .foregroundStyle(palette.primaryText)
                        Text("Open Library · Archive · Gutenberg · Google Books · Europeana · 维基文库 · 阿语维基文库 · OpenAlex · Crossref · arXiv · Europe PMC · PMC · PubMed · Shamela")
                            .font(.system(size: 11))
                            .foregroundStyle(palette.secondaryText)
                    }
                    Spacer()
                }

                HStack {
                    Image(systemName: "magnifyingglass").foregroundStyle(palette.secondaryText)
                    TextField("输入书名、作者、主题或 DOI...", text: $lib.searchQuery)
                        .textFieldStyle(.plain)
                        .font(.system(size: 13.5))
                        .onSubmit { Task { await lib.performSearch() } }
                    Button("搜索") { Task { await lib.performSearch() } }
                        .foregroundStyle(palette.inkButtonText)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 7)
                        .background(palette.inkButton)
                        .clipShape(Capsule())
                        .buttonStyle(.plain)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .background(palette.surfaceElevated)
                .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                .clipShape(Capsule())

                // 14 Source filter chips
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        sourceChip("ALL", label: "全部来源 (14)")
                        ForEach(EarthOneLibraryStore.allSourceIds, id: \.0) { sid, sname in
                            sourceChip(sid, label: sname)
                        }
                    }
                }

                // 8 Rights classification filter chips
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(EarthOneLibraryStore.rightsLabels, id: \.0) { code, label in
                            let on = lib.selectedRightsFilter == code
                            Button(label) { lib.selectedRightsFilter = code }
                                .font(.system(size: 11, weight: on ? .semibold : .regular))
                                .foregroundStyle(on ? palette.inkButtonText : palette.secondaryText)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 4)
                                .background(on ? palette.inkButton : palette.surface)
                                .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                                .clipShape(Capsule())
                                .buttonStyle(.plain)
                        }
                    }
                }

                if !lib.ingestToast.isEmpty {
                    Text(lib.ingestToast)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(palette.primaryText)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Color(red: 0.96, green: 0.91, blue: 0.74).opacity(0.45))
                        .clipShape(Capsule())
                }

                if lib.isSearching { ProgressView() }

                LazyVGrid(columns: [GridItem(.adaptive(minimum: 250), spacing: 14)], spacing: 14) {
                    ForEach(lib.filteredSearchResults) { book in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text(book.sourceName)
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundStyle(palette.primaryText)
                                    .padding(.horizontal, 7).padding(.vertical, 2)
                                    .background(palette.surface).clipShape(Capsule())
                                Spacer()
                                Text(EarthOneLibraryStore.rightsLabel(for: book.rightsClassification))
                                    .font(.system(size: 9.5))
                                    .foregroundStyle(palette.secondaryText)
                            }
                            Text(book.title).font(.system(size: 14, weight: .semibold, design: .serif)).foregroundStyle(palette.primaryText).lineLimit(2)
                            HStack(spacing: 6) {
                                Text(book.author).font(.system(size: 11.5)).foregroundStyle(palette.secondaryText).lineLimit(1)
                                if !book.year.isEmpty { Text("· \(book.year)").font(.system(size: 11)).foregroundStyle(palette.secondaryText) }
                                if !book.language.isEmpty { Text("· \(book.language.uppercased())").font(.system(size: 10)).foregroundStyle(palette.secondaryText) }
                            }
                            if !book.summary.isEmpty {
                                Text(book.summary).font(.system(size: 11.5)).foregroundStyle(palette.secondaryText).lineLimit(2)
                            }
                            HStack(spacing: 8) {
                                Button("收录入库") {
                                    Task { await lib.ingestBook(book) }
                                }
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(palette.inkButtonText)
                                .padding(.horizontal, 10).padding(.vertical, 5)
                                .background(palette.inkButton)
                                .clipShape(Capsule())
                                .buttonStyle(.plain)

                                if let ext = book.externalURL, let url = URL(string: ext) {
                                    Button("查看来源") { NSWorkspace.shared.open(url) }
                                        .font(.system(size: 11))
                                        .foregroundStyle(palette.primaryText)
                                        .padding(.horizontal, 10).padding(.vertical, 5)
                                        .background(palette.surface)
                                        .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                                        .clipShape(Capsule())
                                        .buttonStyle(.plain)
                                }

                                Button("试读") { lib.openBook(book) }
                                    .font(.system(size: 11))
                                    .foregroundStyle(palette.secondaryText)
                                    .buttonStyle(.plain)
                            }
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(palette.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                    }
                }
            }
            .padding(26)
        }
    }

    private func sourceChip(_ id: String, label: String) -> some View {
        let on = lib.selectedSourceFilter == id
        return Button(label) {
            lib.selectedSourceFilter = id
            if !lib.searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Task { await lib.performSearch() }
            }
        }
        .font(.system(size: 11.5, weight: on ? .semibold : .regular))
        .foregroundStyle(on ? palette.inkButtonText : palette.primaryText)
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(on ? palette.inkButton : palette.surfaceElevated)
        .overlay(Capsule().stroke(palette.border, lineWidth: 1))
        .clipShape(Capsule())
        .buttonStyle(.plain)
    }

    private func bookDetailSheet(_ book: LibBookItem) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top, spacing: 18) {
                bookCover(book, width: 100, height: 140)
                VStack(alignment: .leading, spacing: 6) {
                    Text(book.title).font(.system(size: 20, weight: .bold, design: .serif))
                    Text(book.author).font(.system(size: 13)).foregroundStyle(.secondary)
                    Text("\(book.category) · \(book.format)").font(.system(size: 11)).foregroundStyle(.secondary)
                    Spacer()
                    Button { lib.openBook(book) } label: {
                        Text("开始 / 继续阅读")
                            .foregroundStyle(palette.inkButtonText)
                            .padding(.horizontal, 18)
                            .padding(.vertical, 8)
                            .background(palette.inkButton)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            Divider()
            Text(book.summary.isEmpty ? "暂无简介" : book.summary)
                .font(.system(size: 13.5))
                .lineSpacing(5)
            if !book.chapters.isEmpty {
                Text("目录（点击直达）").font(.system(size: 13, weight: .semibold))
                ForEach(Array(book.chapters.enumerated()), id: \.element.id) { idx, ch in
                    Button(ch.title) { lib.openBook(book, chapterIndex: idx) }
                        .buttonStyle(.plain)
                        .padding(.vertical, 4)
                }
            }
            Spacer()
            HStack { Spacer(); Button("关闭") { lib.detailBook = nil } }
        }
        .padding(24)
        .frame(width: 520, height: 420)
    }

    @ViewBuilder
    private func bookCover(_ book: LibBookItem, width: CGFloat?, height: CGFloat) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: 8)
                .fill(Color(red: 0.90, green: 0.86, blue: 0.78))
            if let raw = book.coverURL, let url = URL(string: raw) {
                AsyncImage(url: url) { img in
                    img.resizable().aspectRatio(contentMode: .fill)
                } placeholder: {
                    coverTitleFallback(book)
                }
            } else {
                coverTitleFallback(book)
            }
        }
        .frame(width: width, height: height)
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .shadow(color: Color.black.opacity(0.08), radius: 5, y: 2)
    }

    private func coverTitleFallback(_ book: LibBookItem) -> some View {
        VStack(spacing: 5) {
            Text(book.title.prefix(8))
                .font(.system(size: 12, weight: .bold, design: .serif))
                .foregroundStyle(Color(red: 0.22, green: 0.17, blue: 0.12))
                .multilineTextAlignment(.center)
            Text(book.author.prefix(10))
                .font(.system(size: 9.5))
                .foregroundStyle(Color(red: 0.44, green: 0.36, blue: 0.26))
        }
        .padding(8)
    }

    private func formatMinutes(_ secs: Int) -> String {
        let m = secs / 60
        return "\(m) 分钟"
    }

    private func formatMMSS(_ secs: Int) -> String {
        String(format: "%d:%02d", secs / 60, secs % 60)
    }
}

// MARK: - Complete Two-Page Open Book Spread + Native PDFKit Reader Overlay

struct CompleteBookReaderOverlay: View {
    @ObservedObject var lib: EarthOneLibraryStore
    let book: LibBookItem

    var body: some View {
        let bg: Color = {
            switch lib.readerSurface {
            case 1: return Color(red: 0.955, green: 0.922, blue: 0.855) // 暖羊皮
            case 2: return Color(red: 0.090, green: 0.090, blue: 0.088) // 夜间
            default: return Color(red: 0.988, green: 0.982, blue: 0.965) // 宣纸
            }
        }()
        let ink = lib.readerSurface == 2 ? Color.white.opacity(0.92) : Color(red: 0.16, green: 0.13, blue: 0.10)
        let muted = lib.readerSurface == 2 ? Color.white.opacity(0.55) : Color(red: 0.48, green: 0.43, blue: 0.36)

        ZStack {
            bg.ignoresSafeArea()

            VStack(spacing: 0) {
                // Header
                HStack(spacing: 12) {
                    Button { lib.closeReader() } label: {
                        Image(systemName: "chevron.left").font(.system(size: 14, weight: .medium)).foregroundStyle(ink)
                    }
                    .buttonStyle(.plain)

                    if !book.chapters.isEmpty {
                        Button { lib.showTOC.toggle() } label: {
                            Image(systemName: "list.bullet").font(.system(size: 13)).foregroundStyle(ink)
                        }
                        .buttonStyle(.plain)
                    }

                    Spacer()
                    Text(book.title)
                        .font(.system(size: 13.5, weight: .medium, design: .serif))
                        .foregroundStyle(muted)
                    Spacer()

                    if book.format == "PDF" {
                        Button(lib.pdfTwoUp ? "单页" : "双页") { lib.pdfTwoUp.toggle() }.controlSize(.small)
                    } else {
                        Button("A-") { lib.readerFontSize = max(13, lib.readerFontSize - 1) }.controlSize(.small)
                        Button("A+") { lib.readerFontSize = min(24, lib.readerFontSize + 1) }.controlSize(.small)
                        Button(["宣纸", "羊皮", "夜间"][lib.readerSurface]) {
                            lib.readerSurface = (lib.readerSurface + 1) % 3
                        }
                        .controlSize(.small)
                    }
                }
                .padding(.horizontal, 26)
                .padding(.vertical, 14)

                Rectangle().fill(ink.opacity(0.08)).frame(height: 1)

                // Body: Either Native PDFKit or Two-Page Open Spread
                if book.format == "PDF" {
                    if let doc = lib.pdfDocument {
                        NativePDFKitView(document: doc, twoUp: lib.pdfTwoUp, currentPage: $lib.pdfCurrentPage)
                    } else {
                        VStack(spacing: 10) {
                            Spacer()
                            Image(systemName: "doc.richtext").font(.system(size: 36)).foregroundStyle(muted)
                            Text("正在加载 PDF 文档（或点击书库左侧「导入本地 PDF」直接阅读）")
                                .font(.system(size: 13)).foregroundStyle(muted)
                            Spacer()
                        }
                    }
                } else {
                    HStack(spacing: 0) {
                        if lib.showTOC {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("目录").font(.system(size: 13, weight: .bold, design: .serif)).foregroundStyle(ink)
                                ForEach(Array(book.chapters.enumerated()), id: \.element.id) { idx, ch in
                                    Button(ch.title) {
                                        lib.activeChapterIndex = idx
                                        lib.activePageIndex = 0
                                        lib.showTOC = false
                                    }
                                    .font(.system(size: 12.5, weight: idx == lib.activeChapterIndex ? .semibold : .regular))
                                    .foregroundStyle(idx == lib.activeChapterIndex ? ink : muted)
                                    .buttonStyle(.plain)
                                }
                                Spacer()
                            }
                            .padding(20)
                            .frame(width: 210)
                            .background(ink.opacity(0.03))
                            Rectangle().fill(ink.opacity(0.08)).frame(width: 1)
                        }

                        let chapText = lib.currentChapterText(for: book)
                        let allPages = lib.pages(for: chapText)
                        let safeLeftIdx = min(max(0, lib.activePageIndex), allPages.count - 1)
                        let leftPageText = allPages[safeLeftIdx]
                        let rightPageText = (safeLeftIdx + 1 < allPages.count) ? allPages[safeLeftIdx + 1] : ""

                        VStack(spacing: 0) {
                            HStack(alignment: .top, spacing: 0) {
                                ScrollView {
                                    Text(leftPageText)
                                        .font(.system(size: lib.readerFontSize, design: .serif))
                                        .lineSpacing(10)
                                        .foregroundStyle(ink)
                                        .textSelection(.enabled)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .padding(44)
                                }
                                Rectangle().fill(ink.opacity(0.08)).frame(width: 1)
                                ScrollView {
                                    VStack(alignment: .leading, spacing: 18) {
                                        if !rightPageText.isEmpty {
                                            Text(rightPageText)
                                                .font(.system(size: lib.readerFontSize, design: .serif))
                                                .lineSpacing(10)
                                                .foregroundStyle(ink)
                                                .textSelection(.enabled)
                                                .frame(maxWidth: .infinity, alignment: .leading)
                                        }
                                        if lib.readerAiBusy {
                                            HStack { ProgressView().controlSize(.small); Text("AI 正在解读当前页...").font(.system(size: 12)).foregroundStyle(muted) }
                                        } else if !lib.readerAiAnswer.isEmpty {
                                            VStack(alignment: .leading, spacing: 6) {
                                                Text("AI 解答").font(.system(size: 12, weight: .bold)).foregroundStyle(ink)
                                                Text(lib.readerAiAnswer).font(.system(size: 13)).lineSpacing(5).foregroundStyle(ink.opacity(0.9))
                                            }
                                            .padding(14)
                                            .background(ink.opacity(0.05))
                                            .clipShape(RoundedRectangle(cornerRadius: 12))
                                        }
                                    }
                                    .padding(44)
                                }
                            }

                            // Floating dark selection toolbar (matches video 00:29!)
                            HStack(spacing: 16) {
                                Button {
                                    Task { await lib.askAIForExcerpt(leftPageText) }
                                } label: {
                                    Label(lib.readerAiBusy ? "思考中..." : "AI 解答", systemImage: "sparkles")
                                }
                                .buttonStyle(.plain)

                                Button {
                                    lib.highlightDraft = String(leftPageText.prefix(120))
                                    lib.showNoteSheet = true
                                } label: {
                                    Label("划线 / 笔记", systemImage: "highlighter")
                                }
                                .buttonStyle(.plain)

                                Button {
                                    lib.toggleReadAloud(text: leftPageText + " " + rightPageText)
                                } label: {
                                    Label(lib.isSpeaking ? "停止" : "朗读", systemImage: "speaker.wave.2")
                                }
                                .buttonStyle(.plain)

                                Button {
                                    NSPasteboard.general.clearContents()
                                    NSPasteboard.general.setString(leftPageText, forType: .string)
                                } label: {
                                    Label("复制", systemImage: "doc.on.doc")
                                }
                                .buttonStyle(.plain)
                            }
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 20)
                            .padding(.vertical, 10)
                            .background(Color(red: 0.11, green: 0.11, blue: 0.10))
                            .clipShape(Capsule())
                            .shadow(color: Color.black.opacity(0.18), radius: 14, y: 5)
                            .padding(.bottom, 10)

                            // Page turn footer
                            HStack(spacing: 18) {
                                Button("‹ 上一页") {
                                    lib.activePageIndex = max(0, lib.activePageIndex - 2)
                                    lib.updateProgress(bookId: book.id, page: lib.activePageIndex, total: allPages.count)
                                }
                                .disabled(safeLeftIdx == 0)
                                .buttonStyle(.plain)

                                Text("第 \(safeLeftIdx + 1)–\(min(safeLeftIdx + 2, allPages.count)) / \(allPages.count) 页 · 已读 \(lib.sessionReadSeconds / 60):\(String(format: "%02d", lib.sessionReadSeconds % 60))")
                                    .font(.system(size: 11))
                                    .monospacedDigit()
                                    .foregroundStyle(muted)

                                Button("下一页 ›") {
                                    if safeLeftIdx + 2 < allPages.count {
                                        lib.activePageIndex = safeLeftIdx + 2
                                    } else if lib.activeChapterIndex + 1 < book.chapters.count {
                                        lib.activeChapterIndex += 1
                                        lib.activePageIndex = 0
                                    }
                                    lib.updateProgress(bookId: book.id, page: lib.activePageIndex, total: allPages.count)
                                }
                                .buttonStyle(.plain)
                            }
                            .foregroundStyle(ink)
                            .padding(.bottom, 12)
                        }
                    }
                }
            }
        }
        .sheet(isPresented: $lib.showNoteSheet) {
            VStack(alignment: .leading, spacing: 12) {
                Text("保存划线与笔记").font(.system(size: 16, weight: .bold, design: .serif))
                Text("摘录").font(.system(size: 11.5)).foregroundStyle(.secondary)
                TextEditor(text: $lib.highlightDraft).frame(height: 80).border(Color.black.opacity(0.1))
                Text("我的笔记").font(.system(size: 11.5)).foregroundStyle(.secondary)
                TextEditor(text: $lib.noteDraft).frame(height: 80).border(Color.black.opacity(0.1))
                HStack {
                    Spacer()
                    Button("取消") { lib.showNoteSheet = false }
                    Button("保存") {
                        lib.addHighlight(selectedText: lib.highlightDraft, note: lib.noteDraft)
                        lib.showNoteSheet = false
                    }
                    .buttonStyle(.borderedProminent)
                }
            }
            .padding(20)
            .frame(width: 460, height: 320)
        }
    }
}
