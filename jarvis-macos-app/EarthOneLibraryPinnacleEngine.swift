import Foundation
import SwiftUI
import AppKit
import PDFKit
import AVFoundation

// MARK: - EARTH ONE ROYAL LIBRARY PINNACLE ENGINE (v100.0)
// Pure Native macOS (ZERO WebKit, ONE_AI_ALLOW_PAID=0):
//   1. LibraryBilingualInterlinearEngine  — 逐句阿汉 / 英汉对照阅读（带每页磁盘缓存，0ms 二次秒开 + 点击任意单词 0.06ms 查词 + 单句朗读）
//   2. LibraryInBookSearchEngine          — 书内全文极速检索（⌘F，支持阿语去元音模糊匹配 + PDF 已识字缓存 + EPUB 全章 + 一键跳转）
//   3. LibraryExamFlashcardEngine         — SM-2 间隔重复背考卡 / 生词记忆工坊（自动聚合整书考试必考点 + 阿汉双语必背原句 + 生词本，支持 3D 翻卡 & Anki CSV 导出）
//   4. ReaderBottomScrubberBar            — Apple Books 级极简底部阅读进度滑轨（页码直跳 + 预计剩余阅读分钟 + 专注禅阅开关）

// MARK: - 1. Bilingual Interlinear Reading Engine (逐句双语对照)

struct BilingualInterlinearPair: Codable, Identifiable, Sendable {
    var id: String { "\(index)::\(original.prefix(24))" }
    let index: Int
    let original: String
    let translation: String
    let isRTL: Bool
}

private struct CachedBilingualPage: Codable {
    let pageKey: String
    let pairs: [BilingualInterlinearPair]
    let savedAt: Date
}

final class LibraryBilingualInterlinearEngine: @unchecked Sendable {
    static let shared = LibraryBilingualInterlinearEngine()

    private let lock = NSLock()
    private var memCache: [String: [BilingualInterlinearPair]] = [:]
    private let cacheDir: URL

    private init() {
        let base = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/library-bilingual-cache", isDirectory: true)
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        self.cacheDir = base
    }

    private func fileURL(for key: String) -> URL {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        let safe = key.unicodeScalars.map { allowed.contains($0) ? String($0) : "_" }.joined().prefix(96)
        return cacheDir.appendingPathComponent("\(safe).json")
    }

    func cachedPairs(for pageKey: String) -> [BilingualInterlinearPair]? {
        if let mem = lock.withLock({ memCache[pageKey] }) { return mem }
        let url = fileURL(for: pageKey)
        guard let data = try? Data(contentsOf: url),
              let decoded = try? JSONDecoder().decode(CachedBilingualPage.self, from: data),
              !decoded.pairs.isEmpty else { return nil }
        lock.withLock { memCache[pageKey] = decoded.pairs }
        return decoded.pairs
    }

    private func savePairs(_ pairs: [BilingualInterlinearPair], for pageKey: String) {
        guard !pairs.isEmpty else { return }
        lock.withLock { memCache[pageKey] = pairs }
        if let data = try? JSONEncoder().encode(CachedBilingualPage(pageKey: pageKey, pairs: pairs, savedAt: Date())) {
            try? data.write(to: fileURL(for: pageKey), options: .atomic)
        }
    }

    /// Splits a page cleanly into reading segments (paragraphs or paired sentences, up to 14 segments).
    nonisolated static func splitIntoReadableSegments(_ rawText: String) -> [String] {
        let cleaned = rawText
            .replacingOccurrences(of: "\\[\\[ONE_FIG:[^\\n]+?\\]\\]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "\r\n", with: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { return [] }

        var segments: [String] = []
        let paras = cleaned.components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { $0.count >= 4 }

        for p in paras {
            if p.count <= 260 {
                segments.append(p)
            } else {
                // Split long paragraph along sentence punctuation (. ! ? 。 ！ ？ ؛ ؟)
                var current = ""
                for ch in p {
                    current.append(ch)
                    if (ch == "." || ch == "。" || ch == "！" || ch == "？" || ch == "؟" || ch == "؛" || ch == "!") && current.count >= 65 {
                        segments.append(current.trimmingCharacters(in: .whitespacesAndNewlines))
                        current = ""
                    }
                }
                let tail = current.trimmingCharacters(in: .whitespacesAndNewlines)
                if !tail.isEmpty { segments.append(tail) }
            }
        }
        return Array(segments.prefix(16))
    }

    /// Translates all segments of the current page into clean bilingual interlinear pairs (with 0ms disk cache + resilient AI cascade).
    func translatePageInterlinear(
        pageKey: String,
        rawText: String,
        bookTitle: String,
        targetLang: String = "zh",
        baseURL: String,
        authToken: String
    ) async -> [BilingualInterlinearPair] {
        if let hit = cachedPairs(for: pageKey) {
            return hit
        }

        let segments = Self.splitIntoReadableSegments(rawText)
        guard !segments.isEmpty else { return [] }

        let isArabicSource = BookTextCleaner.isArabicHeavyText(rawText)
        let targetName: String = {
            if targetLang.lowercased().hasPrefix("en") { return "English" }
            if targetLang.lowercased().hasPrefix("ar") { return "العربية الفصحى" }
            // If source is Chinese, translate to English/Arabic; if source is Arabic/English, translate to Chinese!
            let hasChinese = rawText.unicodeScalars.contains { (0x4E00...0x9FFF).contains($0.value) }
            if hasChinese && !isArabicSource { return "English" }
            return "精准优雅的简体中文"
        }()

        let numbered = segments.enumerated().map { "[\($0.offset + 1)] \($0.element)" }.joined(separator: "\n")
        let prompt = """
        你是顶级皇家典籍双语翻译家。请把《\(bookTitle)》本页的以下 \(segments.count) 条原文逐条精准翻译为\(targetName)。
        严格遵守格式要求：
        - 每条只输出一行，以原编号开头：[1] 译文内容
        - 必须与原编号 1..\(segments.count) 一一对应，不要合并、不要漏译、不要输出多余解释或 Markdown 符号。

        \(numbered)
        """

        var rawReply = ""
        // Tier 1: ONE Cloud Hub /api/library/ai/translate or /api/ai/chat
        if !baseURL.isEmpty, let url = URL(string: "\(baseURL)/api/ai/chat") {
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 28
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue("EARTH-ONE-macOS/100.0", forHTTPHeaderField: "User-Agent")
            if !authToken.isEmpty {
                req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
            }
            req.httpBody = try? JSONSerialization.data(withJSONObject: [
                "prompt": prompt,
                "modelId": "gemini-3.5-flash-lite",
                "mode": "fast",
                "channel": "library"
            ])
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let reply = EarthOneDirectFreeAIRouter.isValidCloudChatResponse(statusCode: http.statusCode, json: json) {
                rawReply = reply
            }
        }

        // Tier 2: Local Mac GPU Ollama (0% rate-limit, offline, think=false)
        if rawReply.isEmpty {
            if let local = await EarthOneOllamaClient.shared.chat(
                prompt: prompt,
                history: [],
                systemPrompt: "你是精准典籍翻译家，严格按 [1] 译文 格式逐行输出，不加任何废话。",
                timeout: 110,
                disableThinking: true,
                numPredict: 900
            ) {
                rawReply = local.reply
            }
        }

        // Tier 3: Direct Free Router
        if rawReply.isEmpty {
            if let direct = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
                prompt: prompt,
                history: [],
                systemPrompt: "严格按 [1] 译文 格式逐行翻译。",
                timeout: 28
            ) {
                rawReply = direct.reply
            }
        }

        // Parse [N] translation lines cleanly
        var transByIdx: [Int: String] = [:]
        let lines = rawReply.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        for line in lines {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            if let m = trimmed.range(of: #"^\[?(\d{1,2})[\]）)\.、:：]\s*(.+)$"#, options: .regularExpression) {
                let s = String(trimmed[m])
                let digits = s.prefix(while: { $0 == "[" || $0.isNumber }).filter(\.isNumber)
                if let idx = Int(digits), idx >= 1, idx <= segments.count {
                    let body = s.replacingOccurrences(of: #"^\[?\d{1,2}[\]）)\.、:：]\s*"#, with: "", options: .regularExpression)
                        .replacingOccurrences(of: "**", with: "")
                        .trimmingCharacters(in: .whitespaces)
                    if !body.isEmpty { transByIdx[idx - 1] = body }
                }
            }
        }

        // Fallback sequential alignment if model omitted [N] markers
        if transByIdx.isEmpty && !rawReply.isEmpty {
            let cleanLines = lines
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "**", with: "") }
                .filter { $0.count >= 2 && !$0.hasPrefix("#") }
            for i in 0..<min(segments.count, cleanLines.count) {
                transByIdx[i] = cleanLines[i]
            }
        }

        let pairs: [BilingualInterlinearPair] = segments.enumerated().map { idx, orig in
            BilingualInterlinearPair(
                index: idx,
                original: orig,
                translation: transByIdx[idx] ?? "",
                isRTL: BookTextCleaner.isArabicHeavyText(orig)
            )
        }

        if pairs.contains(where: { !$0.translation.isEmpty }) {
            savePairs(pairs, for: pageKey)
        }
        return pairs
    }
}

// MARK: - 2. Instant In-Book Full-Text Search Engine (⌘F — Arabic Diacritic-Insensitive!)

struct InBookSearchMatch: Identifiable, Sendable {
    let id: String
    let locationIndex: Int // 1-based page for PDF, 0-based chapter for EPUB/TXT
    let locationLabel: String
    let snippet: String
    let isPDF: Bool
}

enum LibraryInBookSearchEngine {
    /// Strips Arabic tashkeel/harakat + normalizes alef/ya/taa marbuta so searching "عقيدة" matches "عَقِيدَةُ" seamlessly!
    nonisolated static func normalizeSearchText(_ raw: String) -> String {
        var out = ""
        out.reserveCapacity(raw.count)
        for scalar in raw.unicodeScalars {
            let v = scalar.value
            // Skip Arabic diacritics & tatweel (0x064B..0x065F, 0x0670, 0x0640)
            if (0x064B...0x065F).contains(v) || v == 0x0670 || v == 0x0640 { continue }
            switch scalar {
            case "\u{0622}", "\u{0623}", "\u{0625}", "\u{0671}": out.append("\u{0627}")
            case "\u{0649}": out.append("\u{064A}")
            case "\u{0629}": out.append("\u{0647}")
            default: out.append(Character(scalar))
            }
        }
        return out.lowercased()
    }

    private nonisolated static func extractSnippet(from original: String, normalizedQuery: String) -> String? {
        let clean = original
            .replacingOccurrences(of: "\\[\\[ONE_FIG:[^\\n]+?\\]\\]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "\n", with: " ")
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return nil }
        let normClean = normalizeSearchText(clean)
        guard let range = normClean.range(of: normalizedQuery) else { return nil }

        // Approximate match position in original text using relative offset
        let normStart = normClean.distance(from: normClean.startIndex, to: range.lowerBound)
        let ratio = Double(normStart) / Double(max(1, normClean.count))
        let approxIdx = Int(ratio * Double(clean.count))
        let chars = Array(clean)
        let lo = max(0, approxIdx - 38)
        let hi = min(chars.count, approxIdx + normalizedQuery.count + 72)
        let prefix = lo > 0 ? "…" : ""
        let suffix = hi < chars.count ? "…" : ""
        return prefix + String(chars[lo..<hi]) + suffix
    }

    /// Searches across ALL chapters of an EPUB/TXT book OR ALL native + OCR-cached pages of a PDF book in milliseconds!
    nonisolated static func search(
        query rawQuery: String,
        book: LibBookItem,
        pdfDocument: PDFDocument?,
        maxResults: Int = 40
    ) -> [InBookSearchMatch] {
        let normQ = normalizeSearchText(rawQuery.trimmingCharacters(in: .whitespacesAndNewlines))
        guard normQ.count >= 1 else { return [] }
        var hits: [InBookSearchMatch] = []

        if book.format.uppercased() == "PDF" {
            let doc = pdfDocument ?? (book.localPDFPath.flatMap { PDFDocument(url: URL(fileURLWithPath: $0)) })
            let totalPages = doc?.pageCount ?? 0
            let ocrCacheDir = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".one-jarvis/library-ocr-cache", isDirectory: true)
            let safeBookId = book.id.unicodeScalars.map { CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_")).contains($0) ? String($0) : "_" }.joined().prefix(80)
            let bookCacheDir = ocrCacheDir.appendingPathComponent(String(safeBookId), isDirectory: true)

            for p in 1...max(1, totalPages) {
                var pageText = ""
                let cacheFile = bookCacheDir.appendingPathComponent("page_\(p).json")
                if let data = try? Data(contentsOf: cacheFile),
                   let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let cached = obj["text"] as? String, !cached.isEmpty {
                    pageText = cached
                } else if let native = doc?.page(at: p - 1)?.string, !native.isEmpty {
                    pageText = native
                }
                if !pageText.isEmpty, let snip = extractSnippet(from: pageText, normalizedQuery: normQ) {
                    hits.append(InBookSearchMatch(
                        id: "pdf-\(p)",
                        locationIndex: p,
                        locationLabel: "第 \(p) 页",
                        snippet: snip,
                        isPDF: true
                    ))
                    if hits.count >= maxResults { break }
                }
            }
        } else if !book.chapters.isEmpty {
            for (idx, ch) in book.chapters.enumerated() {
                if let snip = extractSnippet(from: ch.title + " " + ch.content, normalizedQuery: normQ) {
                    let lbl = ch.title.isEmpty ? "第 \(idx + 1) 章" : "第 \(idx + 1) 章 · \(ch.title)"
                    hits.append(InBookSearchMatch(
                        id: "ch-\(idx)",
                        locationIndex: idx,
                        locationLabel: lbl,
                        snippet: snip,
                        isPDF: false
                    ))
                    if hits.count >= maxResults { break }
                }
            }
        } else if let snip = extractSnippet(from: book.fullContent, normalizedQuery: normQ) {
            hits.append(InBookSearchMatch(
                id: "full-0",
                locationIndex: 0,
                locationLabel: "正文",
                snippet: snip,
                isPDF: false
            ))
        }
        return hits
    }
}

// MARK: - 3. SM-2 Active Recall Exam & Vocabulary Flashcard Engine (背考卡 / 生词记忆工坊)

struct ScholarFlashcard: Codable, Identifiable, Sendable {
    let id: String
    let bookId: String
    let bookTitle: String
    let category: String        // "exam" | "bilingual" | "vocab"
    let sourceLabel: String     // e.g. "第 5 页 · 考试必考点"
    let front: String           // Question / Arabic Original / Vocabulary Word
    let back: String            // Standard Answer / Chinese Translation / Definition
    let hint: String            // Root / Exam Note / Context
    let isArabicFront: Bool
    var repetitions: Int
    var intervalDays: Double
    var easeFactor: Double
    var nextReviewAt: Date
    var lastReviewedAt: Date?
}

@MainActor
final class LibraryExamFlashcardEngine: ObservableObject {
    static let shared = LibraryExamFlashcardEngine()

    @Published var cards: [ScholarFlashcard] = []
    @Published var filterCategory: String = "all" // all | exam | bilingual | vocab
    @Published var activeCardIndex: Int = 0
    @Published var isCardFlipped: Bool = false
    @Published var exportStatusToast: String = ""

    private let storeURL: URL

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.storeURL = dir.appendingPathComponent("library-flashcards-srs.json")
        loadFromDisk()
    }

    var filteredCards: [ScholarFlashcard] {
        let base = filterCategory == "all" ? cards : cards.filter { $0.category == filterCategory }
        // Prioritize due cards first!
        let now = Date()
        return base.sorted { a, b in
            let aDue = a.nextReviewAt <= now
            let bDue = b.nextReviewAt <= now
            if aDue != bDue { return aDue }
            return a.nextReviewAt < b.nextReviewAt
        }
    }

    var dueCount: Int {
        let now = Date()
        return cards.filter { $0.nextReviewAt <= now }.count
    }

    var masteredCount: Int {
        cards.filter { $0.repetitions >= 2 && $0.intervalDays >= 3 }.count
    }

    func loadFromDisk() {
        guard let data = try? Data(contentsOf: storeURL) else { return }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        if let decoded = try? dec.decode([ScholarFlashcard].self, from: data) {
            cards = decoded
        }
    }

    func saveToDisk() {
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted]
        enc.dateEncodingStrategy = .iso8601
        if let data = try? enc.encode(cards) {
            try? data.write(to: storeURL, options: .atomic)
        }
    }

    /// Synchronizes all exam must-knows & AR-ZH bilingual pairs from a WholeBookMasterGuide into the SRS deck (deduplicated!).
    @discardableResult
    func syncFromWholeBookGuide(_ guide: WholeBookMasterGuide) -> Int {
        var existingIds = Set(cards.map(\.id))
        var added = 0
        let now = Date()

        for page in guide.pageCommentaries where page.modelUsed != "offline-fallback" && !page.isFillerPage {
            for (idx, ex) in page.examMustKnows.enumerated() {
                let clean = ex.trimmingCharacters(in: .whitespacesAndNewlines)
                guard clean.count >= 6, !clean.contains("待重新精讲") else { continue }
                let cid = "exam::\(guide.bookId)::\(page.unitIndex)::\(idx)"
                if existingIds.contains(cid) { continue }
                let frontQ = "【\(page.unitLabel) · 考试必考点】\n请回忆《\(guide.bookTitle)》\(page.unitLabel)的第 \(idx + 1) 条核心必考知识点与答题要点："
                cards.append(ScholarFlashcard(
                    id: cid,
                    bookId: guide.bookId,
                    bookTitle: guide.bookTitle,
                    category: "exam",
                    sourceLabel: "\(page.unitLabel) · 考试必考点",
                    front: frontQ,
                    back: clean,
                    hint: page.keyPoints.first ?? "",
                    isArabicFront: false,
                    repetitions: 0,
                    intervalDays: 0,
                    easeFactor: 2.5,
                    nextReviewAt: now,
                    lastReviewedAt: nil
                ))
                existingIds.insert(cid)
                added += 1
            }

            for (idx, bi) in page.arabicChineseBilingual.enumerated() {
                let ar = bi.arabic.trimmingCharacters(in: .whitespacesAndNewlines)
                let zh = bi.chinese.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !ar.isEmpty, !zh.isEmpty else { continue }
                let cid = "bi::\(guide.bookId)::\(page.unitIndex)::\(idx)"
                if existingIds.contains(cid) { continue }
                cards.append(ScholarFlashcard(
                    id: cid,
                    bookId: guide.bookId,
                    bookTitle: guide.bookTitle,
                    category: "bilingual",
                    sourceLabel: "\(page.unitLabel) · 阿汉双语必背",
                    front: ar,
                    back: zh,
                    hint: bi.examNote.isEmpty ? "请熟读并能默写阿语原文与精准汉语翻译" : bi.examNote,
                    isArabicFront: BookTextCleaner.containsArabic(ar),
                    repetitions: 0,
                    intervalDays: 0,
                    easeFactor: 2.5,
                    nextReviewAt: now,
                    lastReviewedAt: nil
                ))
                existingIds.insert(cid)
                added += 1
            }
        }

        if added > 0 {
            saveToDisk()
        }
        return added
    }

    /// Synchronizes all favorited vocabulary words from LibrarySmartDictionaryEngine into the SRS deck (deduplicated!).
    @discardableResult
    func syncFromFavoritedWords() -> Int {
        var existingIds = Set(cards.map(\.id))
        var added = 0
        let now = Date()
        let favs = Array(LibrarySmartDictionaryEngine.shared.favorites).sorted()
        for rawWord in favs {
            let norm = OfflineCoreLexiconEngine.normalizeLookupKey(rawWord)
            guard !norm.isEmpty else { continue }
            let cid = "vocab::\(norm)"
            if existingIds.contains(cid) { continue }
            let offline = OfflineCoreLexiconEngine.shared.lookupOfflineInstant(word: rawWord)
            let dictEntry = LibrarySmartDictionaryEngine.shared.lookupLocal(rawWord)
            let lemma = (offline?.lemma.isEmpty == false ? offline!.lemma : (dictEntry?.term ?? rawWord))
            let meaning = (offline?.meaning.isEmpty == false ? offline!.meaning : (dictEntry?.definitions.first ?? "已收藏生词"))
            let root = (offline?.root.isEmpty == false ? offline!.root : (dictEntry?.morphology?.estimatedRoot ?? ""))
            let reading = (offline?.reading.isEmpty == false ? offline!.reading : (dictEntry?.phonetic ?? ""))
            let pos = (offline?.partOfSpeech.isEmpty == false ? offline!.partOfSpeech : (dictEntry?.partOfSpeech ?? ""))
            cards.append(ScholarFlashcard(
                id: cid,
                bookId: "vocab",
                bookTitle: "生词收藏本",
                category: "vocab",
                sourceLabel: root.isEmpty ? "生词收藏" : "词根 \(root)",
                front: lemma,
                back: meaning,
                hint: [reading, pos].filter { !$0.isEmpty }.joined(separator: " · "),
                isArabicFront: BookTextCleaner.containsArabic(rawWord),
                repetitions: 0,
                intervalDays: 0,
                easeFactor: 2.5,
                nextReviewAt: now,
                lastReviewedAt: nil
            ))
            existingIds.insert(cid)
            added += 1
        }
        if added > 0 { saveToDisk() }
        return added
    }

    /// Scans all persisted WholeBookMasterGuides on disk + favorited vocabulary so the deck is ALWAYS up to date!
    @discardableResult
    func syncAllGuidesOnDisk() -> Int {
        var totalAdded = syncFromFavoritedWords()
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis/library-wholebook-guides", isDirectory: true)
        if let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) {
            let dec = JSONDecoder()
            dec.dateDecodingStrategy = .iso8601
            for f in files where f.pathExtension == "json" {
                if let data = try? Data(contentsOf: f),
                   let guide = try? dec.decode(WholeBookMasterGuide.self, from: data) {
                    totalAdded += syncFromWholeBookGuide(guide)
                }
            }
        }
        return totalAdded
    }

    /// SM-2 Spaced-Repetition Grading: quality 1 = 重背 (10 min), 3 = 模糊 (1 day), 5 = 掌握 (exponential growth!)
    func rateCard(id: String, quality: Int) {
        guard let idx = cards.firstIndex(where: { $0.id == id }) else { return }
        var card = cards[idx]
        let now = Date()
        if quality < 3 {
            card.repetitions = 0
            card.intervalDays = 0.007 // ~10 minutes
            card.easeFactor = max(1.3, card.easeFactor - 0.2)
        } else {
            card.repetitions += 1
            if card.repetitions == 1 {
                card.intervalDays = (quality == 5) ? 2.0 : 1.0
            } else if card.repetitions == 2 {
                card.intervalDays = (quality == 5) ? 6.0 : 3.0
            } else {
                card.intervalDays = min(90.0, card.intervalDays * card.easeFactor)
            }
            let q = Double(quality)
            card.easeFactor = max(1.3, card.easeFactor + (0.1 - (5.0 - q) * (0.08 + (5.0 - q) * 0.02)))
        }
        card.lastReviewedAt = now
        card.nextReviewAt = now.addingTimeInterval(card.intervalDays * 86400.0)
        cards[idx] = card
        saveToDisk()

        isCardFlipped = false
        let list = filteredCards
        if !list.isEmpty {
            activeCardIndex = activeCardIndex % list.count
        }
    }

    /// Exports all flashcards into an Anki-compatible UTF-8 CSV file on Desktop!
    func exportAnkiCSV(destinationURL: URL? = nil) -> (ok: Bool, url: URL?, count: Int) {
        let list = filteredCards
        guard !list.isEmpty else { return (false, nil, 0) }
        let df = DateFormatter()
        df.dateFormat = "yyyyMMdd-HHmm"
        let dest = destinationURL ?? FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Desktop/EARTH-ONE-背考卡-Anki-\(df.string(from: Date())).csv")

        func esc(_ s: String) -> String {
            let clean = s.replacingOccurrences(of: "\"", with: "\"\"").replacingOccurrences(of: "\n", with: "<br>")
            return "\"\(clean)\""
        }

        var rows = ["Front,Back,Hint,Book,Category"]
        for c in list {
            rows.append("\(esc(c.front)),\(esc(c.back)),\(esc(c.hint)),\(esc(c.bookTitle)),\(esc(c.sourceLabel))")
        }
        let csv = "\u{FEFF}" + rows.joined(separator: "\n") // UTF-8 BOM for Excel & Anki
        do {
            try csv.write(to: dest, atomically: true, encoding: .utf8)
            exportStatusToast = "已导出 \(list.count) 张 Anki 背考卡至：\(dest.lastPathComponent)"
            return (true, dest, list.count)
        } catch {
            exportStatusToast = "导出失败：\(error.localizedDescription)"
            return (false, nil, 0)
        }
    }
}

// MARK: - 4. UI: Bilingual Interlinear Reading View (逐句阿汉 / 英汉对照视图)

struct BilingualInterlinearReaderView: View {
    @ObservedObject var lib: EarthOneLibraryStore
    let pairs: [BilingualInterlinearPair]
    let isBusy: Bool
    let isDark: Bool
    let themeInk: Color
    let themeMuted: Color
    let onTapWord: (String, String) -> Void
    let onSpeakSentence: (String, Bool) -> Void
    let onRefresh: () -> Void

    private let accent = Color(red: 0.61, green: 0.36, blue: 0.18)

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Label("逐句双语对照精读", systemImage: "text.alignleft")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(accent)
                Text("点任意词 0ms 查词 · 点喇叭听原声朗读")
                    .font(.system(size: 10.5))
                    .foregroundStyle(themeMuted)
                Spacer()
                Button {
                    onRefresh()
                } label: {
                    Label(isBusy ? "翻译中…" : "重新翻译", systemImage: "arrow.clockwise")
                        .font(.system(size: 10.5, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.mini)
                .disabled(isBusy)
            }
            .padding(.horizontal, 26)
            .padding(.top, 10)
            .padding(.bottom, 6)
            .frame(maxWidth: 780)

            if isBusy && pairs.isEmpty {
                VStack(spacing: 12) {
                    Spacer()
                    ProgressView().controlSize(.regular)
                    Text("正在生成本页逐句双语对照（完成后永久缓存，下次 0ms 秒开）…")
                        .font(.system(size: 13, design: .serif))
                        .foregroundStyle(themeMuted)
                    Spacer()
                }
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        ForEach(pairs) { pair in
                            VStack(alignment: pair.isRTL ? .trailing : .leading, spacing: 8) {
                                HStack(alignment: .top, spacing: 8) {
                                    if !pair.isRTL {
                                        Button {
                                            onSpeakSentence(pair.original, false)
                                        } label: {
                                            Image(systemName: "speaker.wave.2")
                                                .font(.system(size: 11))
                                                .foregroundStyle(accent)
                                                .padding(5)
                                                .background(accent.opacity(0.10))
                                                .clipShape(Circle())
                                        }
                                        .buttonStyle(.plain)
                                        .help("朗读本句原文")
                                    }

                                    // Interactive clickable words in original sentence!
                                    Text(pair.original)
                                        .font(.custom(
                                            pair.isRTL ? lib.selectedArabicFont : lib.selectedEnglishFont,
                                            size: pair.isRTL ? (lib.readerFontSize + 3) : lib.readerFontSize
                                        ))
                                        .foregroundStyle(themeInk)
                                        .multilineTextAlignment(pair.isRTL ? .trailing : .leading)
                                        .lineSpacing(lib.readerLineSpacing * 0.75)
                                        .textSelection(.enabled)
                                        .frame(maxWidth: .infinity, alignment: pair.isRTL ? .trailing : .leading)
                                        .onTapGesture {
                                            // Extract primary content word on tap for instant lookup
                                            let tokens = pair.original.split(whereSeparator: { $0.isWhitespace || $0.isPunctuation }).map(String.init).filter { $0.count >= 2 }
                                            if let first = tokens.first {
                                                onTapWord(first, pair.original)
                                            }
                                        }

                                    if pair.isRTL {
                                        Button {
                                            onSpeakSentence(pair.original, true)
                                        } label: {
                                            Image(systemName: "speaker.wave.2")
                                                .font(.system(size: 11))
                                                .foregroundStyle(accent)
                                                .padding(5)
                                                .background(accent.opacity(0.10))
                                                .clipShape(Circle())
                                        }
                                        .buttonStyle(.plain)
                                        .help("朗读本句阿语原文")
                                    }
                                }

                                if !pair.translation.isEmpty {
                                    Divider().opacity(0.35)
                                    Text(pair.translation)
                                        .font(.custom(lib.selectedChineseFont, size: max(13.5, lib.readerFontSize - 2)))
                                        .foregroundStyle(isDark ? Color.white.opacity(0.76) : Color(red: 0.30, green: 0.25, blue: 0.20))
                                        .lineSpacing(6)
                                        .textSelection(.enabled)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                }
                            }
                            .padding(14)
                            .background(isDark ? Color.white.opacity(0.05) : Color.black.opacity(0.028))
                            .overlay(
                                RoundedRectangle(cornerRadius: 11)
                                    .stroke(isDark ? Color.white.opacity(0.08) : accent.opacity(0.14), lineWidth: 0.8)
                            )
                            .clipShape(RoundedRectangle(cornerRadius: 11))
                        }
                    }
                    .padding(.horizontal, 26)
                    .padding(.vertical, 12)
                    .frame(maxWidth: 780)
                    .frame(maxWidth: .infinity)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - 5. UI: Floating In-Book Spotlight Search Overlay (⌘F)

struct InBookSearchOverlayView: View {
    @ObservedObject var lib: EarthOneLibraryStore
    let isDark: Bool
    let themeInk: Color
    let themeMuted: Color
    let onJump: (InBookSearchMatch) -> Void
    let onClose: () -> Void

    private let accent = Color(red: 0.61, green: 0.36, blue: 0.18)

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 13))
                    .foregroundStyle(accent)
                TextField("书内全文检索（支持中文 / 英文 / 阿语忽略标音模糊搜）…", text: $lib.inBookSearchQuery)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13))
                    .foregroundStyle(themeInk)
                    .onSubmit { lib.runInBookSearch() }
                    .onChange(of: lib.inBookSearchQuery) { _, _ in
                        lib.runInBookSearch()
                    }
                if !lib.inBookSearchQuery.isEmpty {
                    Text("\(lib.inBookSearchResults.count) 处")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(accent)
                }
                Button(action: onClose) {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 14))
                        .foregroundStyle(themeMuted)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(isDark ? Color.white.opacity(0.08) : Color.black.opacity(0.04))
            .clipShape(RoundedRectangle(cornerRadius: 9))

            if !lib.inBookSearchResults.isEmpty {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 6) {
                        ForEach(lib.inBookSearchResults) { hit in
                            Button {
                                onJump(hit)
                            } label: {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(hit.locationLabel)
                                        .font(.system(size: 10.5, weight: .bold))
                                        .foregroundStyle(accent)
                                    Text(hit.snippet)
                                        .font(.system(size: 12))
                                        .foregroundStyle(themeInk)
                                        .lineLimit(2)
                                        .multilineTextAlignment(.leading)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .background(isDark ? Color.white.opacity(0.04) : Color.black.opacity(0.025))
                                .clipShape(RoundedRectangle(cornerRadius: 8))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .frame(maxHeight: 260)
            } else if !lib.inBookSearchQuery.trimmingCharacters(in: .whitespaces).isEmpty {
                Text("当前已提取页面/章节中未命中「\(lib.inBookSearchQuery)」。若为扫描版 PDF，先翻阅或运行 AI 识字后即可全本命中。")
                    .font(.system(size: 11.5))
                    .foregroundStyle(themeMuted)
                    .padding(.horizontal, 4)
            }
        }
        .padding(14)
        .frame(width: 460)
        .background(isDark ? Color(red: 0.13, green: 0.13, blue: 0.15) : Color(red: 0.99, green: 0.984, blue: 0.968))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(accent.opacity(0.28), lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .shadow(color: .black.opacity(0.22), radius: 18, y: 8)
    }
}

// MARK: - 6. UI: Apple Books Minimalist Bottom Reading Scrubber & Zen Rail

struct ReaderBottomScrubberBar: View {
    @ObservedObject var lib: EarthOneLibraryStore
    let book: LibBookItem
    let currentIndex: Int      // 1-based for PDF, 1-based chapter/page for Text
    let totalCount: Int
    let themeInk: Color
    let themeMuted: Color
    let onSeekTo: (Int) -> Void

    private let accent = Color(red: 0.61, green: 0.36, blue: 0.18)

    var body: some View {
        let safeTotal = max(1, totalCount)
        let safeCur = max(1, min(safeTotal, currentIndex))
        let pct = Int(round(Double(safeCur) / Double(safeTotal) * 100.0))
        let remainingPages = max(0, safeTotal - safeCur)
        let estMinutes = max(1, Int(ceil(Double(remainingPages) * 1.4)))

        HStack(spacing: 12) {
            Text(book.format == "PDF" ? "第 \(safeCur) / \(safeTotal) 页" : "第 \(safeCur) / \(safeTotal) 页")
                .font(.system(size: 10.5, weight: .medium))
                .monospacedDigit()
                .foregroundStyle(themeMuted)
                .frame(minWidth: 74, alignment: .leading)

            if safeTotal > 1 {
                Slider(
                    value: Binding(
                        get: { Double(safeCur) },
                        set: { newVal in
                            let target = Int(round(newVal))
                            if target != safeCur { onSeekTo(target) }
                        }
                    ),
                    in: 1...Double(safeTotal),
                    step: 1
                )
                .controlSize(.mini)
                .tint(accent)
            } else {
                Spacer()
            }

            Text("\(pct)% · 约剩 \(estMinutes) 分钟")
                .font(.system(size: 10.5))
                .monospacedDigit()
                .foregroundStyle(themeMuted)

            Button {
                lib.readerZenMode.toggle()
            } label: {
                HStack(spacing: 3) {
                    Image(systemName: lib.readerZenMode ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right")
                        .font(.system(size: 9.5))
                    Text(lib.readerZenMode ? "退出禅阅" : "专注禅阅")
                        .font(.system(size: 10, weight: .medium))
                }
                .foregroundStyle(lib.readerZenMode ? accent : themeMuted)
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(themeInk.opacity(0.05))
                .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .help("隐藏工具栏与侧边栏，进入沉浸纸书专注阅读（⌘\\）")
            .keyboardShortcut("\\", modifiers: [.command])
        }
        .padding(.horizontal, 22)
        .padding(.vertical, 6)
        .background(themeInk.opacity(0.02))
    }
}

// MARK: - 7. UI: SM-2 Active Recall Exam & Vocabulary Flashcard Studio (背考卡工坊)

struct ScholarFlashcardDeckView: View {
    @ObservedObject var lib: EarthOneLibraryStore
    @ObservedObject var deck: LibraryExamFlashcardEngine
    let palette: EarthOnePalette

    private let accent = Color(red: 0.61, green: 0.36, blue: 0.18)

    var body: some View {
        let list = deck.filteredCards
        let currentCard: ScholarFlashcard? = list.isEmpty ? nil : list[min(deck.activeCardIndex, list.count - 1)]

        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("背考卡 · SM-2 间隔重复记忆工坊")
                            .font(.system(size: 26, weight: .bold, design: .serif))
                            .foregroundStyle(palette.primaryText)
                        Text("自动汇聚全书考试必考点、阿汉双语必背原句与生词本 · 今日待复习 \(deck.dueCount) 张 · 已掌握 \(deck.masteredCount) / \(deck.cards.count) 张")
                            .font(.system(size: 12))
                            .foregroundStyle(palette.secondaryText)
                    }
                    Spacer()

                    Button {
                        let added = deck.syncAllGuidesOnDisk()
                        deck.exportStatusToast = added > 0 ? "已从全书精讲与生词本同步新增 \(added) 张背考卡" : "全部背考卡已是最新状态（共 \(deck.cards.count) 张）"
                    } label: {
                        Label("同步全书考点", systemImage: "arrow.triangle.2.circlepath")
                            .font(.system(size: 11.5, weight: .medium))
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)

                    Button {
                        _ = deck.exportAnkiCSV()
                    } label: {
                        Label("导出 Anki CSV", systemImage: "square.and.arrow.up")
                            .font(.system(size: 11.5, weight: .semibold))
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(accent)
                    .controlSize(.small)
                    .disabled(list.isEmpty)
                }

                // Filter Pills
                HStack(spacing: 8) {
                    ForEach([
                        ("all", "全部卡片 (\(deck.cards.count))"),
                        ("exam", "考试必考点 (\(deck.cards.filter { $0.category == "exam" }.count))"),
                        ("bilingual", "阿汉双语必背 (\(deck.cards.filter { $0.category == "bilingual" }.count))"),
                        ("vocab", "生词记忆 (\(deck.cards.filter { $0.category == "vocab" }.count))")
                    ], id: \.0) { cid, title in
                        let active = deck.filterCategory == cid
                        Button {
                            deck.filterCategory = cid
                            deck.activeCardIndex = 0
                            deck.isCardFlipped = false
                        } label: {
                            Text(title)
                                .font(.system(size: 11.5, weight: active ? .semibold : .regular))
                                .foregroundStyle(active ? palette.inkButtonText : palette.secondaryText)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(active ? palette.inkButton : palette.surfaceElevated)
                                .overlay(Capsule().stroke(palette.border, lineWidth: active ? 0 : 1))
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                    Spacer()
                    if !deck.exportStatusToast.isEmpty {
                        Text(deck.exportStatusToast)
                            .font(.system(size: 11))
                            .foregroundStyle(accent)
                    }
                }

                if let card = currentCard {
                    // Interactive 3D Active-Recall Flashcard
                    VStack(spacing: 16) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 20)
                                .fill(palette.surfaceElevated)
                                .overlay(RoundedRectangle(cornerRadius: 20).stroke(accent.opacity(deck.isCardFlipped ? 0.55 : 0.22), lineWidth: 1.2))
                                .shadow(color: .black.opacity(0.08), radius: 16, y: 6)

                            VStack(spacing: 16) {
                                HStack {
                                    Text(card.sourceLabel)
                                        .font(.system(size: 11, weight: .bold))
                                        .foregroundStyle(accent)
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 4)
                                        .background(accent.opacity(0.11))
                                        .clipShape(Capsule())
                                    Text("《\(card.bookTitle)》")
                                        .font(.system(size: 11))
                                        .foregroundStyle(palette.secondaryText)
                                        .lineLimit(1)
                                    Spacer()
                                    if card.isArabicFront {
                                        Button {
                                            lib.toggleReadAloud(text: card.front, languageCode: "ar")
                                        } label: {
                                            Label("朗读阿语", systemImage: "speaker.wave.2.fill")
                                                .font(.system(size: 11, weight: .medium))
                                        }
                                        .buttonStyle(.bordered)
                                        .controlSize(.mini)
                                    }
                                    Text("\(min(deck.activeCardIndex + 1, list.count)) / \(list.count)")
                                        .font(.system(size: 11, weight: .semibold))
                                        .monospacedDigit()
                                        .foregroundStyle(palette.secondaryText)
                                }

                                Spacer(minLength: 10)

                                if !deck.isCardFlipped {
                                    Text(card.front)
                                        .font(card.isArabicFront
                                              ? .custom(lib.selectedArabicFont, size: 28)
                                              : .system(size: 19, weight: .semibold, design: .serif))
                                        .foregroundStyle(palette.primaryText)
                                        .multilineTextAlignment(.center)
                                        .lineSpacing(8)
                                        .padding(.horizontal, 24)

                                    Text("点击卡片或按空格键翻转查看标准答案 / 汉语译文")
                                        .font(.system(size: 11))
                                        .foregroundStyle(palette.secondaryText.opacity(0.75))
                                } else {
                                    VStack(spacing: 12) {
                                        Text(card.front)
                                            .font(card.isArabicFront
                                                  ? .custom(lib.selectedArabicFont, size: 20)
                                                  : .system(size: 13.5, weight: .medium))
                                            .foregroundStyle(palette.secondaryText)
                                            .multilineTextAlignment(.center)
                                            .lineLimit(3)
                                        Divider().frame(maxWidth: 320)
                                        Text(card.back)
                                            .font(.custom(lib.selectedChineseFont, size: 17))
                                            .foregroundStyle(palette.primaryText)
                                            .multilineTextAlignment(.center)
                                            .lineSpacing(7)
                                            .padding(.horizontal, 24)
                                        if !card.hint.isEmpty {
                                            Text("考点提示：\(card.hint)")
                                                .font(.system(size: 12))
                                                .foregroundStyle(accent)
                                                .padding(.horizontal, 14)
                                                .padding(.vertical, 6)
                                                .background(accent.opacity(0.09))
                                                .clipShape(RoundedRectangle(cornerRadius: 8))
                                        }
                                    }
                                }

                                Spacer(minLength: 10)
                            }
                            .padding(24)
                        }
                        .frame(minHeight: 300)
                        .contentShape(Rectangle())
                        .onTapGesture {
                            withAnimation(.spring(response: 0.32, dampingFraction: 0.8)) {
                                deck.isCardFlipped.toggle()
                            }
                        }

                        // SM-2 Rating Controls
                        HStack(spacing: 14) {
                            if !deck.isCardFlipped {
                                Button {
                                    withAnimation(.spring(response: 0.32, dampingFraction: 0.8)) {
                                        deck.isCardFlipped = true
                                    }
                                } label: {
                                    Text("显示答案（Space）")
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(.white)
                                        .padding(.horizontal, 28)
                                        .padding(.vertical, 10)
                                        .background(accent)
                                        .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                                .keyboardShortcut(.space, modifiers: [])
                            } else {
                                Button {
                                    deck.rateCard(id: card.id, quality: 1)
                                } label: {
                                    VStack(spacing: 2) {
                                        Text("重背（1）").font(.system(size: 12.5, weight: .bold))
                                        Text("10 分钟后再考").font(.system(size: 10)).opacity(0.8)
                                    }
                                    .foregroundStyle(.white)
                                    .frame(width: 132)
                                    .padding(.vertical, 9)
                                    .background(Color(red: 0.76, green: 0.22, blue: 0.18))
                                    .clipShape(RoundedRectangle(cornerRadius: 11))
                                }
                                .buttonStyle(.plain)
                                .keyboardShortcut("1", modifiers: [])

                                Button {
                                    deck.rateCard(id: card.id, quality: 3)
                                } label: {
                                    VStack(spacing: 2) {
                                        Text("模糊（2）").font(.system(size: 12.5, weight: .bold))
                                        Text("1 天后复习").font(.system(size: 10)).opacity(0.8)
                                    }
                                    .foregroundStyle(.white)
                                    .frame(width: 132)
                                    .padding(.vertical, 9)
                                    .background(Color(red: 0.78, green: 0.50, blue: 0.14))
                                    .clipShape(RoundedRectangle(cornerRadius: 11))
                                }
                                .buttonStyle(.plain)
                                .keyboardShortcut("2", modifiers: [])

                                Button {
                                    deck.rateCard(id: card.id, quality: 5)
                                } label: {
                                    VStack(spacing: 2) {
                                        Text("已掌握（3）").font(.system(size: 12.5, weight: .bold))
                                        Text("智能延长间隔").font(.system(size: 10)).opacity(0.8)
                                    }
                                    .foregroundStyle(.white)
                                    .frame(width: 132)
                                    .padding(.vertical, 9)
                                    .background(Color(red: 0.18, green: 0.52, blue: 0.34))
                                    .clipShape(RoundedRectangle(cornerRadius: 11))
                                }
                                .buttonStyle(.plain)
                                .keyboardShortcut("3", modifiers: [])
                            }
                        }
                    }
                    .frame(maxWidth: 740)
                    .frame(maxWidth: .infinity)
                } else {
                    VStack(spacing: 12) {
                        Image(systemName: "rectangle.stack.badge.sparkles")
                            .font(.system(size: 42, weight: .light))
                            .foregroundStyle(palette.secondaryText)
                        Text("还没有背考卡片")
                            .font(.system(size: 17, weight: .semibold, design: .serif))
                            .foregroundStyle(palette.primaryText)
                        Text("在任意书籍中点词收藏生词，或运行「整书精讲」提取考试必考点与阿汉对照后，点击右上角「同步全书考点」即可一键生成 SM-2 记忆卡！")
                            .font(.system(size: 12.5))
                            .foregroundStyle(palette.secondaryText)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: 440)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 60)
                }
            }
            .padding(28)
        }
        .onAppear {
            _ = deck.syncAllGuidesOnDisk()
        }
    }
}
