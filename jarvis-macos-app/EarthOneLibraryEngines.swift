import Foundation
import SwiftUI
import AppKit
import AVFoundation

// MARK: - 1. Native Reading Helpers: Proper Arabic BiDi/RTL & CBZ Comic Archive Loader

enum LibraryBiDiHelper {
    /// Returns true if the text contains Arabic/Hebrew right-to-left characters.
    static func containsRTL(_ text: String) -> Bool {
        for scalar in text.unicodeScalars {
            let v = scalar.value
            if (0x0600...0x06FF).contains(v) || (0x0750...0x077F).contains(v) ||
               (0x08A0...0x08FF).contains(v) || (0xFB50...0xFDFF).contains(v) ||
               (0xFE70...0xFEFF).contains(v) || (0x0590...0x05FF).contains(v) {
                return true
            }
        }
        return false
    }

    /// Returns true when the dominant script of the paragraph is RTL (never reverses strings!).
    static func isDominantRTL(_ text: String) -> Bool {
        var rtl = 0
        var ltr = 0
        for scalar in text.unicodeScalars {
            let v = scalar.value
            if (0x0600...0x06FF).contains(v) || (0xFB50...0xFDFF).contains(v) || (0xFE70...0xFEFF).contains(v) {
                rtl += 1
            } else if (0x0041...0x007A).contains(v) || (0x4E00...0x9FFF).contains(v) {
                ltr += 1
            }
        }
        return rtl > 0 && rtl >= ltr
    }

    static func layoutDirection(for text: String) -> LayoutDirection {
        isDominantRTL(text) ? .rightToLeft : .leftToRight
    }

    static func textAlignment(for text: String) -> TextAlignment {
        isDominantRTL(text) ? .trailing : .leading
    }

    /// Removes Arabic diacritics (tashkeel) and normalizes Alef/Ya/Ta-Marbuta for reliable search & root matching.
    static func normalizeArabic(_ raw: String) -> String {
        var out = String.UnicodeScalarView()
        for scalar in raw.unicodeScalars {
            let v = scalar.value
            // Skip tashkeel & tatweel
            if (0x064B...0x065F).contains(v) || v == 0x0670 || v == 0x0640 {
                continue
            }
            switch v {
            case 0x0622, 0x0623, 0x0625, 0x0671: // آ أ إ ٱ -> ا
                out.append(UnicodeScalar(0x0627)!)
            case 0x0649: // ى -> ي
                out.append(UnicodeScalar(0x064A)!)
            case 0x0629: // ة -> ه (for fuzzy matching)
                out.append(UnicodeScalar(0x0647)!)
            default:
                out.append(scalar)
            }
        }
        return String(out)
    }
}

/// Safe native CBZ comic archive reader using macOS built-in /usr/bin/unzip (zero external dependencies).
enum LibraryCBZParser {
    private static let imageExtensions: Set<String> = ["jpg", "jpeg", "png", "webp", "gif"]

    static func listImagePages(at cbzURL: URL) -> [String] {
        let proc = Process()
        let pipe = Pipe()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/unzip")
        proc.arguments = ["-Z1", cbzURL.path]
        proc.standardOutput = pipe
        proc.standardError = Pipe()
        do {
            try proc.run()
            proc.waitUntilExit()
            guard proc.terminationStatus == 0 else { return [] }
            let raw = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
            return raw.components(separatedBy: .newlines)
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { entry in
                    guard !entry.isEmpty, !entry.hasPrefix("__MACOSX/") else { return false }
                    let ext = (entry as NSString).pathExtension.lowercased()
                    return imageExtensions.contains(ext)
                }
                .sorted { $0.localizedStandardCompare($1) == .orderedAscending }
        } catch {
            return []
        }
    }

    static func loadPageImage(at cbzURL: URL, entryName: String) -> NSImage? {
        let proc = Process()
        let pipe = Pipe()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/unzip")
        proc.arguments = ["-p", cbzURL.path, entryName]
        proc.standardOutput = pipe
        proc.standardError = Pipe()
        do {
            try proc.run()
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            proc.waitUntilExit()
            guard proc.terminationStatus == 0, !data.isEmpty else { return nil }
            return NSImage(data: data)
        } catch {
            return nil
        }
    }
}

// MARK: - 2. Smart Dictionary Engine (Offline-First, Trilingual, Arabic Roots & Forms I–X)

enum LibraryDictionarySource: String, Codable {
    case localDictionary = "local_dictionary"
    case localCache = "local_cache"
    case aiContextualAnalysis = "ai_contextual_analysis"

    var label: String {
        switch self {
        case .localDictionary: return "本地词典"
        case .localCache: return "本地缓存"
        case .aiContextualAnalysis: return "AI 语境分析"
        }
    }
}

struct ArabicMorphologyInfo: Codable {
    let normalized: String
    let estimatedRoot: String?
    let verbForm: String?
    let formExplanation: String?
}

struct LibraryDictionaryEntry: Codable, Identifiable {
    var id: String { "\(language):\(term.lowercased())" }
    let term: String
    let language: String // "ar" | "en" | "zh"
    let partOfSpeech: String
    let phonetic: String
    let definitions: [String]
    let synonyms: [String]
    let antonyms: [String]
    let collocations: [String]
    let morphology: ArabicMorphologyInfo?
    let source: LibraryDictionarySource
    let durationMs: Int
}

final class LibrarySmartDictionaryEngine {
    static let shared = LibrarySmartDictionaryEngine()
    private let lock = NSLock()
    private var cache: [String: LibraryDictionaryEntry] = [:]
    private(set) var history: [String] = []
    private(set) var favorites: Set<String> = []

    // Offline built-in high-frequency seed lexicon (zero network required)
    private let offlineLexicon: [String: LibraryDictionaryEntry] = [
        "كتاب": LibraryDictionaryEntry(
            term: "كتاب", language: "ar", partOfSpeech: "名词 (اسم)", phonetic: "kitāb",
            definitions: ["书，书籍", "经典，著作", "信函，文书"],
            synonyms: ["مؤلَّف", "سفر", "مجلد"], antonyms: [],
            collocations: ["كتاب مقدس（经典）", "معرض الكتاب（书展）", "كاتب الكتاب（作者）"],
            morphology: ArabicMorphologyInfo(normalized: "كتاب", estimatedRoot: "ك-ت-ب", verbForm: "词源派生 (فِعَال)", formExplanation: "来自词根 ك-ت-ب（书写），同源词：كتب（写）、كاتب（作家）、مكتبة（图书馆）。"),
            source: .localDictionary, durationMs: 0
        ),
        "علم": LibraryDictionaryEntry(
            term: "علم", language: "ar", partOfSpeech: "名词/动词", phonetic: "ʿilm / ʿalima",
            definitions: ["知识，科学，学问", "知晓，了解"],
            synonyms: ["معرفة", "دراية", "فهم"], antonyms: ["جهل"],
            collocations: ["طلب العلم（求知）", "علم اللغة（语言学）", "أهل العلم（学者）"],
            morphology: ArabicMorphologyInfo(normalized: "علم", estimatedRoot: "ع-ل-م", verbForm: "第一式 (فَعِلَ)", formExplanation: "来自词根 ع-ل-م（知道），同源词：معلم（教师）、عالم（学者）、تعليم（教育）、استعلام（询问）。"),
            source: .localDictionary, durationMs: 0
        ),
        "استخدام": LibraryDictionaryEntry(
            term: "استخدام", language: "ar", partOfSpeech: "动名词 (مصدر)", phonetic: "istikhdām",
            definitions: ["使用，运用", "雇用，任用"],
            synonyms: ["استعمال", "تطبيق", "توظيف"], antonyms: [],
            collocations: ["سهل الاستخدام（易于使用）", "طريقة الاستخدام（使用方法）"],
            morphology: ArabicMorphologyInfo(normalized: "استخدام", estimatedRoot: "خ-د-م", verbForm: "第十式 (اِسْتَفْعَلَ)", formExplanation: "第十式动名词（اِسْتِفْعَال），常表达“请求/寻求/利用”义；来自词根 خ-د-م（服务）。"),
            source: .localDictionary, durationMs: 0
        ),
        "ephemeral": LibraryDictionaryEntry(
            term: "ephemeral", language: "en", partOfSpeech: "adj.", phonetic: "/ɪˈfem.ər.əl/",
            definitions: ["短暂的，转瞬即逝的", "朝生暮死的"],
            synonyms: ["transient", "fleeting", "brief", "short-lived"], antonyms: ["permanent", "enduring", "eternal"],
            collocations: ["ephemeral beauty", "ephemeral fashion"],
            morphology: nil, source: .localDictionary, durationMs: 0
        ),
        "阅读": LibraryDictionaryEntry(
            term: "阅读", language: "zh", partOfSpeech: "动词 / 名词", phonetic: "yuè dú",
            definitions: ["看文字并理解其含义", "读书活动本身"],
            synonyms: ["诵读", "浏览", "研读"], antonyms: ["搁置"],
            collocations: ["深度阅读", "沉浸式阅读", "阅读理解"],
            morphology: nil, source: .localDictionary, durationMs: 0
        )
    ]

    private init() { loadState() }

    private func stateFileURL() -> URL {
        let dir = (NSHomeDirectory() as NSString).appendingPathComponent(".one-jarvis/library-engines")
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        return URL(fileURLWithPath: (dir as NSString).appendingPathComponent("dictionary_state.json"))
    }

    private func loadState() {
        guard let data = try? Data(contentsOf: stateFileURL()),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        history = (json["history"] as? [String]) ?? []
        favorites = Set((json["favorites"] as? [String]) ?? [])
        if let cacheData = (json["cache"] as? Data),
           let decoded = try? JSONDecoder().decode([String: LibraryDictionaryEntry].self, from: cacheData) {
            cache = decoded
        }
    }

    private func saveState() {
        var obj: [String: Any] = ["history": Array(history.prefix(100)), "favorites": Array(favorites)]
        if let cacheData = try? JSONEncoder().encode(cache) {
            obj["cache"] = cacheData.base64EncodedString()
        }
        if let data = try? JSONSerialization.data(withJSONObject: obj) {
            try? data.write(to: stateFileURL(), options: .atomic)
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: stateFileURL().path)
        }
    }

    /// Detects Arabic verb Form I–X and estimates the 3-letter root heuristically (offline, zero network).
    func analyzeArabicMorphology(_ rawWord: String) -> ArabicMorphologyInfo {
        let clean = LibraryBiDiHelper.normalizeArabic(rawWord.trimmingCharacters(in: .whitespacesAndNewlines))
        var stem = clean
        if stem.hasPrefix("ال") && stem.count > 4 { stem.removeFirst(2) }
        for suffix in ["ون", "ين", "ات", "ان", "ها", "هم", "هن", "كم", "نا", "ه"] {
            if stem.hasSuffix(suffix) && stem.count - suffix.count >= 3 {
                stem.removeLast(suffix.count)
                break
            }
        }

        // Form X (استفعل / استفعال / مستفعل)
        if stem.hasPrefix("است") && stem.count >= 6 {
            let core = Array(stem.dropFirst(3)).filter { $0 != "ا" }
            let root = core.count >= 3 ? "\(core[0])-\(core[1])-\(core[2])" : nil
            return ArabicMorphologyInfo(normalized: clean, estimatedRoot: root, verbForm: "第十式 (اِسْتَفْعَلَ)", formExplanation: "常表示“请求、寻求、认为或利用”。")
        }
        // Form VII (انفعل / انفعال)
        if stem.hasPrefix("ان") && stem.count >= 5 {
            let core = Array(stem.dropFirst(2)).filter { $0 != "ا" }
            let root = core.count >= 3 ? "\(core[0])-\(core[1])-\(core[2])" : nil
            return ArabicMorphologyInfo(normalized: clean, estimatedRoot: root, verbForm: "第七式 (اِنْفَعَلَ)", formExplanation: "常表示反身或被动义。")
        }
        // Form VIII (افتعل / افتعال)
        if stem.hasPrefix("ا") && stem.count >= 5 && Array(stem)[2] == "ت" {
            let chars = Array(stem)
            let root = "\(chars[1])-\(chars[3])-\(chars[4])"
            return ArabicMorphologyInfo(normalized: clean, estimatedRoot: root, verbForm: "第八式 (اِفْتَعَلَ)", formExplanation: "常表示自反或为自己做某动作。")
        }
        // Form V/VI (تفعّل / تفاعل)
        if stem.hasPrefix("ت") && stem.count >= 4 {
            let chars = Array(stem.dropFirst())
            if chars.count >= 4 && chars[1] == "ا" {
                return ArabicMorphologyInfo(normalized: clean, estimatedRoot: "\(chars[0])-\(chars[2])-\(chars[3])", verbForm: "第六式 (تَفَاعَلَ)", formExplanation: "常表示相互、协同或假装。")
            }
            let core = chars.filter { $0 != "ا" && $0 != "ي" && $0 != "و" }
            if core.count >= 3 {
                return ArabicMorphologyInfo(normalized: clean, estimatedRoot: "\(core[0])-\(core[1])-\(core[2])", verbForm: "第五式 (تَفَعَّلَ)", formExplanation: "常为第二式的反身/受动变化。")
            }
        }
        // Form IV (أفعل / إفعال)
        if stem.hasPrefix("ا") && stem.count == 4 {
            let c = Array(stem)
            return ArabicMorphologyInfo(normalized: clean, estimatedRoot: "\(c[1])-\(c[2])-\(c[3])", verbForm: "第四式 (أَفْعَلَ)", formExplanation: "常表示使动义（使……变得……）。")
        }
        // Fallback 3-consonant estimate
        let consonants = Array(stem).filter { $0 != "ا" && $0 != "و" && $0 != "ي" }
        let est = consonants.count >= 3 ? "\(consonants[0])-\(consonants[1])-\(consonants[2])" : nil
        return ArabicMorphologyInfo(normalized: clean, estimatedRoot: est, verbForm: est != nil ? "推测词根 (第一式/派生)" : nil, formExplanation: est != nil ? "离线形态估算，如需精确语境句法分析可点「AI 语境分析」。" : nil)
    }

    /// Offline-first lookup. Returns nil ONLY when neither local dictionary nor cache has the term.
    func lookupLocal(_ rawTerm: String) -> LibraryDictionaryEntry? {
        let start = Date()
        let term = rawTerm.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !term.isEmpty else { return nil }
        let normKey = LibraryBiDiHelper.normalizeArabic(term).lowercased()

        lock.lock()
        defer { lock.unlock() }

        history.removeAll { $0.lowercased() == term.lowercased() }
        history.insert(term, at: 0)
        if history.count > 100 { history = Array(history.prefix(100)) }

        if let hit = offlineLexicon[normKey] ?? offlineLexicon[term.lowercased()] {
            let ms = Int(Date().timeIntervalSince(start) * 1000)
            saveState()
            return LibraryDictionaryEntry(
                term: hit.term, language: hit.language, partOfSpeech: hit.partOfSpeech,
                phonetic: hit.phonetic, definitions: hit.definitions, synonyms: hit.synonyms,
                antonyms: hit.antonyms, collocations: hit.collocations, morphology: hit.morphology,
                source: .localDictionary, durationMs: ms
            )
        }
        if let cached = cache[normKey] {
            let ms = Int(Date().timeIntervalSince(start) * 1000)
            saveState()
            return LibraryDictionaryEntry(
                term: cached.term, language: cached.language, partOfSpeech: cached.partOfSpeech,
                phonetic: cached.phonetic, definitions: cached.definitions, synonyms: cached.synonyms,
                antonyms: cached.antonyms, collocations: cached.collocations, morphology: cached.morphology,
                source: .localCache, durationMs: ms
            )
        }
        // Offline Arabic morphological analysis even when word isn't in seed lexicon
        if LibraryBiDiHelper.containsRTL(term) {
            let morph = analyzeArabicMorphology(term)
            let ms = Int(Date().timeIntervalSince(start) * 1000)
            saveState()
            return LibraryDictionaryEntry(
                term: term, language: "ar", partOfSpeech: "阿拉伯语词形", phonetic: "",
                definitions: ["本地未收录完整释义，已给出离线词根/词式分析；可触发 AI 语境分析补全。"],
                synonyms: [], antonyms: [], collocations: [],
                morphology: morph, source: .localDictionary, durationMs: ms
            )
        }
        saveState()
        return nil
    }

    func storeCache(_ entry: LibraryDictionaryEntry) {
        lock.lock()
        defer { lock.unlock() }
        let key = LibraryBiDiHelper.normalizeArabic(entry.term).lowercased()
        cache[key] = entry
        saveState()
    }

    func toggleFavorite(_ term: String) {
        lock.lock()
        defer { lock.unlock() }
        if favorites.contains(term) { favorites.remove(term) } else { favorites.insert(term) }
        saveState()
    }
}

// MARK: - 3. Cross-Book Full-Text Search Engine (Incremental Index, Arabic Normalized, Corrupt Recovery)

struct LibrarySearchDocument: Codable, Identifiable {
    let id: String
    let bookId: String
    let bookTitle: String
    let chapterIndex: Int
    let chapterTitle: String
    let kind: String // "chapter" | "bookmark" | "note" | "highlight"
    let text: String
    let normalizedText: String
}

struct LibrarySearchHit: Identifiable {
    let id: String
    let bookId: String
    let bookTitle: String
    let chapterIndex: Int
    let chapterTitle: String
    let kind: String
    let snippet: String
    let matchOffset: Int
}

final class LibraryFullTextSearchEngine {
    static let shared = LibraryFullTextSearchEngine()
    private let lock = NSLock()
    private var docs: [LibrarySearchDocument] = []
    private(set) var searchHistory: [String] = []
    private var loaded = false

    private init() {}

    private func indexURL() -> URL {
        let dir = (NSHomeDirectory() as NSString).appendingPathComponent(".one-jarvis/library-engines")
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        return URL(fileURLWithPath: (dir as NSString).appendingPathComponent("fulltext_index.json"))
    }

    private func loadIfNeeded() {
        guard !loaded else { return }
        loaded = true
        let url = indexURL()
        guard let data = try? Data(contentsOf: url) else { return }
        do {
            let decoded = try JSONDecoder().decode([LibrarySearchDocument].self, from: data)
            docs = decoded
        } catch {
            // Automatic corrupt-index recovery: quarantine damaged file & rebuild cleanly
            let backup = url.appendingPathExtension("corrupt.\(Int(Date().timeIntervalSince1970))")
            try? FileManager.default.moveItem(at: url, to: backup)
            docs = []
        }
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(docs) {
            try? data.write(to: indexURL(), options: .atomic)
        }
    }

    /// Incrementally replaces index entries for a single book (chapters + annotations).
    func indexBook(bookId: String, title: String, chapters: [(index: Int, title: String, text: String)], notes: [(id: String, kind: String, chapterIndex: Int, text: String)] = []) {
        lock.lock()
        defer { lock.unlock() }
        loadIfNeeded()
        docs.removeAll { $0.bookId == bookId }

        var seen = Set<String>()
        for ch in chapters where !ch.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let docId = "\(bookId):ch:\(ch.index)"
            guard seen.insert(docId).inserted else { continue }
            docs.append(LibrarySearchDocument(
                id: docId, bookId: bookId, bookTitle: title,
                chapterIndex: ch.index, chapterTitle: ch.title,
                kind: "chapter", text: ch.text,
                normalizedText: LibraryBiDiHelper.normalizeArabic(ch.text).lowercased()
            ))
        }
        for n in notes where !n.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let docId = "\(bookId):\(n.kind):\(n.id)"
            guard seen.insert(docId).inserted else { continue }
            docs.append(LibrarySearchDocument(
                id: docId, bookId: bookId, bookTitle: title,
                chapterIndex: n.chapterIndex, chapterTitle: n.kind,
                kind: n.kind, text: n.text,
                normalizedText: LibraryBiDiHelper.normalizeArabic(n.text).lowercased()
            ))
        }
        persist()
    }

    func search(_ rawQuery: String, limit: Int = 50) -> [LibrarySearchHit] {
        let q = rawQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return [] }
        let normQ = LibraryBiDiHelper.normalizeArabic(q).lowercased()

        lock.lock()
        defer { lock.unlock() }
        loadIfNeeded()
        searchHistory.removeAll { $0 == q }
        searchHistory.insert(q, at: 0)
        if searchHistory.count > 50 { searchHistory = Array(searchHistory.prefix(50)) }

        var hits: [LibrarySearchHit] = []
        for doc in docs {
            if let range = doc.normalizedText.range(of: normQ) {
                let offset = doc.normalizedText.distance(from: doc.normalizedText.startIndex, to: range.lowerBound)
                let textChars = doc.text
                let startOffset = max(0, offset - 32)
                let endOffset = min(textChars.count, offset + q.count + 48)
                let sIdx = textChars.index(textChars.startIndex, offsetBy: min(startOffset, textChars.count))
                let eIdx = textChars.index(textChars.startIndex, offsetBy: min(endOffset, textChars.count))
                let snippet = String(textChars[sIdx..<eIdx]).replacingOccurrences(of: "\n", with: " ")
                hits.append(LibrarySearchHit(
                    id: doc.id, bookId: doc.bookId, bookTitle: doc.bookTitle,
                    chapterIndex: doc.chapterIndex, chapterTitle: doc.chapterTitle,
                    kind: doc.kind, snippet: snippet, matchOffset: offset
                ))
                if hits.count >= limit { break }
            }
        }
        return hits
    }

    var indexedDocumentCount: Int {
        lock.lock()
        defer { lock.unlock() }
        loadIfNeeded()
        return docs.count
    }
}

// MARK: - 4. Native AVFoundation Sentence-Sync TTS Queue Engine

@MainActor
final class LibraryTTSQueueEngine: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    static let shared = LibraryTTSQueueEngine()

    @Published var isPlaying: Bool = false
    @Published var isPaused: Bool = false
    @Published var sentences: [String] = []
    @Published var currentSentenceIndex: Int = 0
    @Published var activeWordRange: NSRange = NSRange(location: 0, length: 0)
    @Published var rate: Float = AVSpeechUtteranceDefaultSpeechRate
    @Published var selectedVoiceId: String = ""

    private let synthesizer = AVSpeechSynthesizer()
    private var activeLanguage: String = "zh-CN"

    private override init() {
        super.init()
        synthesizer.delegate = self
    }

    func availableVoices(for langPrefix: String) -> [AVSpeechSynthesisVoice] {
        AVSpeechSynthesisVoice.speechVoices().filter { $0.language.lowercased().hasPrefix(langPrefix.lowercased()) }
    }

    func loadAndSpeak(text: String, languageCode: String = "zh-CN", startIndex: Int = 0) {
        stop()
        activeLanguage = languageCode
        let split = text.components(separatedBy: CharacterSet(charactersIn: "。！？!?.\n؛؟"))
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        sentences = split.isEmpty ? [text] : split
        currentSentenceIndex = max(0, min(startIndex, sentences.count - 1))
        speakCurrent()
    }

    func speakCurrent() {
        guard currentSentenceIndex < sentences.count else {
            isPlaying = false
            isPaused = false
            return
        }
        let s = sentences[currentSentenceIndex]
        let utt = AVSpeechUtterance(string: s)
        utt.rate = max(AVSpeechUtteranceMinimumSpeechRate, min(AVSpeechUtteranceMaximumSpeechRate, rate))
        if !selectedVoiceId.isEmpty, let v = AVSpeechSynthesisVoice(identifier: selectedVoiceId) {
            utt.voice = v
        } else {
            let detectedLang = LibraryBiDiHelper.containsRTL(s) ? "ar-SA" : activeLanguage
            utt.voice = AVSpeechSynthesisVoice(language: detectedLang)
        }
        isPlaying = true
        isPaused = false
        synthesizer.speak(utt)
    }

    func pause() {
        if synthesizer.isSpeaking {
            synthesizer.pauseSpeaking(at: .word)
            isPaused = true
            isPlaying = false
        }
    }

    func resume() {
        if isPaused {
            synthesizer.continueSpeaking()
            isPaused = false
            isPlaying = true
        }
    }

    func jump(to index: Int) {
        guard index >= 0 && index < sentences.count else { return }
        synthesizer.stopSpeaking(at: .immediate)
        currentSentenceIndex = index
        speakCurrent()
    }

    func stop() {
        synthesizer.stopSpeaking(at: .immediate)
        isPlaying = false
        isPaused = false
        activeWordRange = NSRange(location: 0, length: 0)
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, willSpeakRangeOfSpeechString characterRange: NSRange, utterance: AVSpeechUtterance) {
        Task { @MainActor in
            self.activeWordRange = characterRange
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in
            guard self.isPlaying else { return }
            self.currentSentenceIndex += 1
            if self.currentSentenceIndex < self.sentences.count {
                self.speakCurrent()
            } else {
                self.isPlaying = false
            }
        }
    }
}

// MARK: - 5. Grounded AI Reading Context Manager

enum LibraryAIContextScope: String, Codable {
    case selection = "selection"
    case currentChapter = "current_chapter"
    case wholeBook = "whole_book"
}

struct LibraryAIContextPacket {
    let bookTitle: String
    let scope: LibraryAIContextScope
    let chapterTitle: String?
    let pageNumber: Int?
    let excerpt: String
    let groundedPrompt: String
}

enum LibraryAIContextManager {
    static func buildPacket(
        bookTitle: String,
        scope: LibraryAIContextScope,
        chapterTitle: String? = nil,
        pageNumber: Int? = nil,
        excerpt: String,
        taskInstruction: String
    ) -> LibraryAIContextPacket {
        let locParts = [
            "书名：《\(bookTitle)》",
            chapterTitle.map { "章节：\($0)" },
            pageNumber.map { "页码：第 \($0) 页" },
            "范围：\(scope.rawValue)"
        ].compactMap { $0 }.joined(separator: " ｜ ")

        let safeExcerpt = String(excerpt.prefix(6000))
        let prompt = """
        你正在为 ONE 原生图书馆提供深度阅读分析。
        【严格规则】只根据下面提供的真实原文与位置信息作答；禁止编造原文、页码或引用；如原文信息不足请直接说明。
        \(locParts)
        【原文】
        \(safeExcerpt)

        【任务】
        \(taskInstruction)
        """
        return LibraryAIContextPacket(
            bookTitle: bookTitle, scope: scope, chapterTitle: chapterTitle,
            pageNumber: pageNumber, excerpt: safeExcerpt, groundedPrompt: prompt
        )
    }
}
