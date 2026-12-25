import CoreServices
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
    case appleSystemDictionary = "apple_system_dictionary"
    case localDictionary = "local_dictionary"
    case localCache = "local_cache"
    case freeDictionaryAPI = "free_dictionary_api"
    case aiContextualAnalysis = "ai_contextual_analysis"

    var label: String {
        switch self {
        case .appleSystemDictionary: return "Apple 系统词典 (DictionaryServices)"
        case .localDictionary: return "本地内置词库"
        case .localCache: return "本地词典缓存"
        case .freeDictionaryAPI: return "Free Dictionary API (dictionaryapi.dev)"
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

    static let maxCacheEntries: Int = 500

    func pruneCacheIfNeeded(maxEntries: Int = LibrarySmartDictionaryEngine.maxCacheEntries) {
        guard cache.count > maxEntries else { return }
        // Keep favorites and most recent history keys first, evict oldest overflow
        let priorityKeys = Set(history.prefix(maxEntries / 2).map { LibraryBiDiHelper.normalizeArabic($0.lowercased()) })
            .union(favorites.map { LibraryBiDiHelper.normalizeArabic($0.lowercased()) })
        var kept: [String: LibraryDictionaryEntry] = [:]
        for key in priorityKeys {
            if let val = cache[key] { kept[key] = val }
        }
        for (k, v) in cache where kept.count < maxEntries {
            if kept[k] == nil { kept[k] = v }
        }
        cache = kept
    }

    func reloadPersistedState() {
        loadState()
    }

    var cachedEntryCount: Int { cache.count }

    private func loadState() {
        guard let data = try? Data(contentsOf: stateFileURL()),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        history = (json["history"] as? [String]) ?? []
        favorites = Set((json["favorites"] as? [String]) ?? [])
        if let b64 = json["cache"] as? String,
           let cacheData = Data(base64Encoded: b64),
           let decoded = try? JSONDecoder().decode([String: LibraryDictionaryEntry].self, from: cacheData) {
            cache = decoded
            pruneCacheIfNeeded()
        } else if let cacheData = (json["cache"] as? Data),
                  let decoded = try? JSONDecoder().decode([String: LibraryDictionaryEntry].self, from: cacheData) {
            cache = decoded
            pruneCacheIfNeeded()
        }
    }

    private func saveState() {
        pruneCacheIfNeeded()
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
        // Real macOS Native DictionaryServices (Oxford / 现代汉语词典, offline < 5ms, zero paid API)
        if let appleDef = queryAppleSystemDictionary(term) {
            let ms = Int(Date().timeIntervalSince(start) * 1000)
            let lang = LibraryBiDiHelper.containsRTL(term) ? "ar" : (term.range(of: "\\p{Han}", options: .regularExpression) != nil ? "zh" : "en")
            let morph = lang == "ar" ? analyzeArabicMorphology(term) : nil
            let entry = LibraryDictionaryEntry(
                term: term,
                language: lang,
                partOfSpeech: lang == "zh" ? "系统词典释义" : "Dictionary",
                phonetic: appleDef.phonetic,
                definitions: appleDef.definitions,
                synonyms: [],
                antonyms: [],
                collocations: [],
                morphology: morph,
                source: .appleSystemDictionary,
                durationMs: ms
            )
            cache[normKey] = entry
            saveState()
            return entry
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

    /// Queries macOS built-in CoreServices DictionaryServices (Oxford / 现代汉语词典) synchronously in < 5ms.
    private func queryAppleSystemDictionary(_ term: String) -> (phonetic: String, definitions: [String])? {
        let cfTerm = term as CFString
        let range = CFRange(location: 0, length: CFStringGetLength(cfTerm))
        guard let unmanaged = DCSCopyTextDefinition(nil, cfTerm, range) else { return nil }
        let raw = (unmanaged.takeRetainedValue() as String).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return nil }

        var phonetic = ""
        if let pipeStart = raw.firstIndex(of: "|"),
           let pipeEnd = raw[raw.index(after: pipeStart)...].firstIndex(of: "|") {
            phonetic = String(raw[raw.index(after: pipeStart)..<pipeEnd]).trimmingCharacters(in: .whitespaces)
        }
        let cleaned = raw.replacingOccurrences(of: "\n+", with: " ", options: .regularExpression)
        let summary = cleaned.count > 260 ? String(cleaned.prefix(260)) + "…" : cleaned
        return (phonetic, [summary])
    }

    /// Free official dictionary fallback (dictionaryapi.dev) strictly bounded under 3 seconds (2.6s timeout).
    func lookupOfficialFast(_ rawTerm: String) async -> LibraryDictionaryEntry? {
        let start = Date()
        let term = rawTerm.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !term.isEmpty,
              let encoded = term.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "https://api.dictionaryapi.dev/api/v2/entries/en/\(encoded)") else {
            return nil
        }
        var req = URLRequest(url: url)
        req.timeoutInterval = 2.6
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]],
              let first = arr.first else {
            return nil
        }
        let phonetic = (first["phonetic"] as? String) ?? ""
        var defs: [String] = []
        var syns: [String] = []
        var pos = "Dictionary"
        if let meanings = first["meanings"] as? [[String: Any]] {
            if let firstPos = meanings.first?["partOfSpeech"] as? String { pos = firstPos }
            for m in meanings.prefix(3) {
                if let list = m["definitions"] as? [[String: Any]] {
                    for d in list.prefix(2) {
                        if let text = d["definition"] as? String, !text.isEmpty {
                            defs.append(text)
                        }
                    }
                }
                if let s = m["synonyms"] as? [String] { syns.append(contentsOf: s.prefix(3)) }
            }
        }
        guard !defs.isEmpty else { return nil }
        let ms = Int(Date().timeIntervalSince(start) * 1000)
        let entry = LibraryDictionaryEntry(
            term: term, language: "en", partOfSpeech: pos, phonetic: phonetic,
            definitions: Array(defs.prefix(4)), synonyms: Array(Set(syns)).prefix(5).map { $0 },
            antonyms: [], collocations: [], morphology: nil,
            source: .freeDictionaryAPI, durationMs: ms
        )
        storeCache(entry)
        return entry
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

    static let maxIndexedCharsPerChapter: Int = 120_000

    private func persist() {
        if let data = try? JSONEncoder().encode(docs) {
            let url = indexURL()
            try? data.write(to: url, options: .atomic)
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        }
    }

    func removeBook(bookId: String) {
        lock.lock()
        defer { lock.unlock() }
        loadIfNeeded()
        let before = docs.count
        docs.removeAll { $0.bookId == bookId }
        if docs.count != before { persist() }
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
            let boundedText = ch.text.count > Self.maxIndexedCharsPerChapter
                ? String(ch.text.prefix(Self.maxIndexedCharsPerChapter))
                : ch.text
            docs.append(LibrarySearchDocument(
                id: docId, bookId: bookId, bookTitle: title,
                chapterIndex: ch.index, chapterTitle: ch.title,
                kind: "chapter", text: boundedText,
                normalizedText: LibraryBiDiHelper.normalizeArabic(boundedText).lowercased()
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

    func search(_ rawQuery: String, bookId: String? = nil, limit: Int = 50) -> [LibrarySearchHit] {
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
            if let targetBookId = bookId, doc.bookId != targetBookId { continue }
            if let range = doc.normalizedText.range(of: normQ) {
                let offset = doc.normalizedText.distance(from: doc.normalizedText.startIndex, to: range.lowerBound)
                let textChars = doc.text
                let safeStart = max(0, min(textChars.count, offset - 32))
                let safeEnd = max(safeStart, min(textChars.count, offset + q.count + 48))
                let sIdx = textChars.index(textChars.startIndex, offsetBy: safeStart)
                let eIdx = textChars.index(textChars.startIndex, offsetBy: safeEnd)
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


// MARK: - 6. Native SwiftUI Reader UI Integration (v46.0.0 — Zero WebKit)

final class LibrarySmartDictViewModel: ObservableObject {
    @Published var query: String = ""
    @Published var entry: LibraryDictionaryEntry? = nil
    @Published var fallbackMorph: ArabicMorphologyInfo? = nil
    @Published var favorites: Set<String> = []
    @Published var history: [String] = []
    @Published var didSearch: Bool = false

    private var didBootstrap = false

    var activeTerm: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func bootstrap(initialTerm: String) {
        guard !didBootstrap else { return }
        didBootstrap = true
        let engine = LibrarySmartDictionaryEngine.shared
        favorites = engine.favorites
        history = engine.history
        let seed = initialTerm.trimmingCharacters(in: .whitespacesAndNewlines)
        if !seed.isEmpty {
            let firstToken = seed.count > 28
                ? String(seed.split(whereSeparator: { $0.isWhitespace || $0.isPunctuation }).first ?? Substring(seed.prefix(20)))
                : seed
            query = firstToken
            performLookup()
        }
    }

    func performLookup() {
        let term = activeTerm
        guard !term.isEmpty else { return }
        didSearch = true
        let engine = LibrarySmartDictionaryEngine.shared
        if let hit = engine.lookupLocal(term) {
            entry = hit
            fallbackMorph = nil
        } else if LibraryBiDiHelper.containsRTL(term) {
            entry = nil
            fallbackMorph = engine.analyzeArabicMorphology(term)
        } else {
            entry = nil
            fallbackMorph = nil
            Task { @MainActor in
                if let online = await engine.lookupOfficialFast(term), self.activeTerm.lowercased() == term.lowercased() {
                    self.entry = online
                    self.history = engine.history
                }
            }
        }
        history = engine.history
        favorites = engine.favorites
    }

    func toggleFavorite(_ term: String) {
        LibrarySmartDictionaryEngine.shared.toggleFavorite(term)
        favorites = LibrarySmartDictionaryEngine.shared.favorites
    }
}

final class LibraryFullTextSearchViewModel: ObservableObject {
    @Published var query: String = ""
    @Published var results: [LibrarySearchHit] = []
    @Published var history: [String] = []
    @Published var didSearch: Bool = false

    func refreshHistory() {
        history = LibraryFullTextSearchEngine.shared.searchHistory
    }

    func runSearch() {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        didSearch = true
        results = LibraryFullTextSearchEngine.shared.search(trimmed, limit: 50)
        history = LibraryFullTextSearchEngine.shared.searchHistory
    }
}

struct LibrarySmartDictPopoverView: View {
    let initialTerm: String
    let contextPassage: String
    let onSpeak: ((String, String) -> Void)?
    let onAnalyzeWithAI: ((String) -> Void)?
    let onClose: () -> Void

    @ObservedObject var vm: LibrarySmartDictViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                Image(systemName: "character.book.closed.fill")
                    .font(.system(size: 16))
                    .foregroundStyle(Color(red: 0.45, green: 0.34, blue: 0.18))
                Text("智能词典")
                    .font(.system(size: 16, weight: .bold, design: .serif))
                Spacer()
                Button {
                    onClose()
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }

            HStack(spacing: 8) {
                TextField("输入英语、阿拉伯语或中文词条…", text: $vm.query)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { vm.performLookup() }
                Button("查词") { vm.performLookup() }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.regular)
            }

            if !vm.history.isEmpty && vm.entry == nil && vm.fallbackMorph == nil {
                VStack(alignment: .leading, spacing: 6) {
                    Text("最近查询")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(vm.history.prefix(8), id: \.self) { term in
                                Button(term) {
                                    vm.query = term
                                    vm.performLookup()
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                            }
                        }
                    }
                }
            }

            Divider()

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let entry = vm.entry {
                        entryCard(entry)
                    } else if let morph = vm.fallbackMorph {
                        arabicMorphFallbackCard(morph)
                    } else if vm.didSearch {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("本地离线词典暂未收录「\(vm.activeTerm)」")
                                .font(.system(size: 13.5, weight: .semibold, design: .serif))
                            Text("已保留极速离线查询链路；如需深度语境释义，可点击下方按钮调用 AI 结合当前段落分析。")
                                .font(.system(size: 12))
                                .foregroundStyle(.secondary)
                            if let onAnalyzeWithAI = onAnalyzeWithAI {
                                Button {
                                    onAnalyzeWithAI(vm.activeTerm)
                                } label: {
                                    Label("用 AI 深度分析「\(vm.activeTerm)」", systemImage: "sparkles")
                                }
                                .buttonStyle(.borderedProminent)
                                .controlSize(.small)
                            }
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.secondary.opacity(0.08))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                    } else {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("支持英语、阿拉伯语（含词根与十式识别）与中文即时查询。")
                                .font(.system(size: 12.5))
                                .foregroundStyle(.secondary)
                            if !contextPassage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                Text("当前选段：\(contextPassage.prefix(120))")
                                    .font(.system(size: 11.5, design: .serif))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(3)
                            }
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.secondary.opacity(0.06))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(20)
        .frame(width: 480, height: 460)
        .onAppear {
            vm.bootstrap(initialTerm: initialTerm)
        }
    }

    @ViewBuilder
    private func entryCard(_ item: LibraryDictionaryEntry) -> some View {
        let isRTL = LibraryBiDiHelper.isDominantRTL(item.term)
        let isFav = vm.favorites.contains(item.term.lowercased()) || vm.favorites.contains(item.term)
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(item.term)
                    .font(.system(size: isRTL ? 26 : 22, weight: .bold, design: .serif))
                    .environment(\.layoutDirection, isRTL ? .rightToLeft : .leftToRight)
                if !item.phonetic.isEmpty {
                    Text("/\(item.phonetic)/")
                        .font(.system(size: 12.5))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if let onSpeak = onSpeak {
                    Button {
                        let lang = item.language == "ar" ? "ar-SA" : (item.language == "zh" ? "zh-CN" : "en-US")
                        onSpeak(item.term, lang)
                    } label: {
                        Image(systemName: "speaker.wave.2")
                            .font(.system(size: 13))
                    }
                    .buttonStyle(.plain)
                    .help("朗读词条")
                }
                Button {
                    vm.toggleFavorite(item.term)
                } label: {
                    Image(systemName: isFav ? "star.fill" : "star")
                        .font(.system(size: 14))
                        .foregroundStyle(isFav ? Color.orange : .secondary)
                }
                .buttonStyle(.plain)
                .help("收藏生词")
            }

            HStack(spacing: 8) {
                if !item.partOfSpeech.isEmpty {
                    Text(item.partOfSpeech)
                        .font(.system(size: 11, weight: .medium))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(Color.accentColor.opacity(0.12))
                        .clipShape(Capsule())
                }
                Text("\(item.source.label) · \(item.durationMs)ms")
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(item.source == .localDictionary ? Color.green : Color.blue)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background((item.source == .localDictionary ? Color.green : Color.blue).opacity(0.12))
                    .clipShape(Capsule())
            }

            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(item.definitions.enumerated()), id: \.offset) { idx, def in
                    Text("\(idx + 1). \(def)")
                        .font(.system(size: 13.5, design: .serif))
                }
            }

            if let morph = item.morphology {
                arabicMorphCard(morph)
            }

            if !item.synonyms.isEmpty {
                Text("近义：\(item.synonyms.joined(separator: " · "))")
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
            }
            if !item.antonyms.isEmpty {
                Text("反义：\(item.antonyms.joined(separator: " · "))")
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
            }
            if !item.collocations.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    Text("常见搭配")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                    ForEach(item.collocations, id: \.self) { col in
                        Text("• \(col)")
                            .font(.system(size: 12))
                    }
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.secondary.opacity(0.06))
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    @ViewBuilder
    private func arabicMorphCard(_ morph: ArabicMorphologyInfo) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("阿拉伯语词根与形态分析")
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Color(red: 0.45, green: 0.34, blue: 0.18))
            HStack(spacing: 12) {
                if let root = morph.estimatedRoot {
                    Text("词根：\(root)")
                        .font(.system(size: 12.5, weight: .bold))
                }
                if let form = morph.verbForm {
                    Text("动词式：\(form)")
                        .font(.system(size: 12))
                }
            }
            if let exp = morph.formExplanation {
                Text(exp)
                    .font(.system(size: 11.5))
                    .foregroundStyle(.secondary)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(red: 0.96, green: 0.91, blue: 0.74).opacity(0.35))
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    @ViewBuilder
    private func arabicMorphFallbackCard(_ morph: ArabicMorphologyInfo) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(vm.activeTerm)
                    .font(.system(size: 24, weight: .bold, design: .serif))
                    .environment(\.layoutDirection, .rightToLeft)
                Spacer()
                Text("本地形态推测")
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(.orange)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(Color.orange.opacity(0.14))
                    .clipShape(Capsule())
            }
            arabicMorphCard(morph)
            Text("该词条暂未命中内置离线释义，已返回离线词根与动词式形态推测。")
                .font(.system(size: 11.5))
                .foregroundStyle(.secondary)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.secondary.opacity(0.06))
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }
}

struct LibraryFullTextSearchSheetView: View {
    let currentBookId: String
    let currentBookTitle: String
    let onSelectHit: (LibrarySearchHit) -> Void
    let onClose: () -> Void

    @ObservedObject var vm: LibraryFullTextSearchViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 16, weight: .semibold))
                Text("跨书全文搜索")
                    .font(.system(size: 16, weight: .bold, design: .serif))
                Text("（已索引 \(currentBookTitle)）")
                    .font(.system(size: 11.5))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                Spacer()
                Button {
                    onClose()
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }

            HStack(spacing: 8) {
                TextField("搜索章节正文、批注与划线（支持中/英/阿语）…", text: $vm.query)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { vm.runSearch() }
                Button("搜索") { vm.runSearch() }
                    .buttonStyle(.borderedProminent)
            }

            if !vm.history.isEmpty && !vm.didSearch {
                VStack(alignment: .leading, spacing: 6) {
                    Text("搜索历史")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(vm.history.prefix(8), id: \.self) { term in
                                Button(term) {
                                    vm.query = term
                                    vm.runSearch()
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                            }
                        }
                    }
                }
            }

            Divider()

            if vm.results.isEmpty && vm.didSearch {
                VStack(spacing: 8) {
                    Image(systemName: "doc.text.magnifyingglass")
                        .font(.system(size: 28))
                        .foregroundStyle(.secondary)
                    Text("未找到与「\(vm.query)」匹配的章节或批注")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 8) {
                        ForEach(vm.results) { hit in
                            Button {
                                onSelectHit(hit)
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    HStack(spacing: 6) {
                                        Text(hit.bookId == currentBookId ? "当前书" : hit.bookTitle)
                                            .font(.system(size: 10.5, weight: .semibold))
                                            .foregroundStyle(hit.bookId == currentBookId ? Color.accentColor : Color.secondary)
                                        Text("·")
                                            .foregroundStyle(.secondary)
                                        Text(hit.chapterTitle.isEmpty ? "第 \(hit.chapterIndex + 1) 章" : hit.chapterTitle)
                                            .font(.system(size: 11.5, weight: .medium))
                                            .foregroundStyle(.primary)
                                        Spacer()
                                        Text(kindLabel(hit.kind))
                                            .font(.system(size: 10))
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 1)
                                            .background(Color.secondary.opacity(0.12))
                                            .clipShape(Capsule())
                                    }
                                    Text(hit.snippet)
                                        .font(.system(size: 12.5, design: .serif))
                                        .foregroundStyle(.secondary)
                                        .lineLimit(3)
                                        .environment(\.layoutDirection, LibraryBiDiHelper.isDominantRTL(hit.snippet) ? .rightToLeft : .leftToRight)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Color.secondary.opacity(0.06))
                                .clipShape(RoundedRectangle(cornerRadius: 8))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
        }
        .padding(20)
        .frame(width: 560, height: 500)
        .onAppear {
            vm.refreshHistory()
        }
    }

    private func kindLabel(_ kind: String) -> String {
        switch kind {
        case "highlight": return "划线"
        case "note": return "笔记"
        case "bookmark": return "书签"
        default: return "正文"
        }
    }
}


// MARK: - 7. Native TTS Sync Playback Bar & CBZ Comic Reader (v47.0.0 — Zero WebKit)

struct LibraryTTSPlaybackBarView: View {
    @ObservedObject var tts: LibraryTTSQueueEngine
    let textToRead: String
    let themeInk: Color
    let themeMuted: Color
    let onClose: () -> Void

    private var currentSentence: String {
        guard tts.sentences.indices.contains(tts.currentSentenceIndex) else {
            return "点击播放按钮开始逐句朗读当前章节"
        }
        return tts.sentences[tts.currentSentenceIndex]
    }

    var body: some View {
        HStack(spacing: 12) {
            Button {
                if tts.currentSentenceIndex > 0 {
                    tts.jump(to: tts.currentSentenceIndex - 1)
                }
            } label: {
                Image(systemName: "backward.fill").font(.system(size: 12))
            }
            .buttonStyle(.plain)
            .disabled(tts.sentences.isEmpty || tts.currentSentenceIndex <= 0)
            .help("上一句")

            Button {
                if tts.isPlaying {
                    tts.pause()
                } else if tts.isPaused {
                    tts.resume()
                } else {
                    let clean = textToRead.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !clean.isEmpty else { return }
                    let lang = LibraryBiDiHelper.isDominantRTL(clean) ? "ar-SA" : "zh-CN"
                    tts.loadAndSpeak(text: clean, languageCode: lang)
                }
            } label: {
                Image(systemName: tts.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                    .font(.system(size: 24))
                    .foregroundStyle(themeInk)
            }
            .buttonStyle(.plain)
            .help(tts.isPlaying ? "暂停朗读" : "开始/继续朗读")

            Button {
                if tts.currentSentenceIndex + 1 < tts.sentences.count {
                    tts.jump(to: tts.currentSentenceIndex + 1)
                }
            } label: {
                Image(systemName: "forward.fill").font(.system(size: 12))
            }
            .buttonStyle(.plain)
            .disabled(tts.sentences.isEmpty || tts.currentSentenceIndex + 1 >= tts.sentences.count)
            .help("下一句")

            VStack(alignment: .leading, spacing: 2) {
                Text(currentSentence)
                    .font(.system(size: 12, design: .serif))
                    .foregroundStyle(themeInk)
                    .lineLimit(1)
                    .environment(\.layoutDirection, LibraryBiDiHelper.isDominantRTL(currentSentence) ? .rightToLeft : .leftToRight)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if !tts.sentences.isEmpty {
                    Text("逐句同步 · 第 \(tts.currentSentenceIndex + 1) / \(tts.sentences.count) 句")
                        .font(.system(size: 10))
                        .monospacedDigit()
                        .foregroundStyle(themeMuted)
                }
            }

            HStack(spacing: 4) {
                Image(systemName: "tortoise").font(.system(size: 10)).foregroundStyle(themeMuted)
                Slider(value: $tts.rate, in: 0.35...0.65, step: 0.02)
                    .frame(width: 72)
                Image(systemName: "hare").font(.system(size: 10)).foregroundStyle(themeMuted)
            }

            Button {
                tts.stop()
                onClose()
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(.system(size: 15))
                    .foregroundStyle(themeMuted)
            }
            .buttonStyle(.plain)
            .help("停止并关闭朗读条")
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
        .background(themeInk.opacity(0.05))
    }
}

final class LibraryCBZViewModel: ObservableObject {
    @Published var pages: [String] = []
    @Published var currentIndex: Int = 0
    @Published var currentImage: NSImage? = nil
    @Published var zoom: Double = 1.0
    @Published var errorMessage: String? = nil

    private var activeURL: URL? = nil

    func load(path: String?) {
        guard let path = path, !path.isEmpty else {
            pages = []
            currentImage = nil
            errorMessage = "未找到本地 CBZ 漫画文件路径。"
            return
        }
        let url = URL(fileURLWithPath: path)
        if activeURL == url && !pages.isEmpty { return }
        activeURL = url
        guard FileManager.default.fileExists(atPath: url.path) else {
            pages = []
            currentImage = nil
            errorMessage = "文件不存在：\(url.lastPathComponent)"
            return
        }
        let found = LibraryCBZParser.listImagePages(at: url)
        if found.isEmpty {
            pages = []
            currentImage = nil
            errorMessage = "该 CBZ 压缩包内未发现可显示的图片页。"
            return
        }
        errorMessage = nil
        pages = found
        currentIndex = 0
        renderCurrent()
    }

    func go(to idx: Int) {
        guard pages.indices.contains(idx) else { return }
        currentIndex = idx
        renderCurrent()
    }

    private func renderCurrent() {
        guard let url = activeURL, pages.indices.contains(currentIndex) else { return }
        currentImage = LibraryCBZParser.loadPageImage(at: url, entryName: pages[currentIndex])
    }
}

struct LibraryCBZReaderView: View {
    let localPath: String?
    @ObservedObject var vm: LibraryCBZViewModel
    let themeInk: Color
    let themeMuted: Color

    var body: some View {
        VStack(spacing: 0) {
            if let err = vm.errorMessage {
                VStack(spacing: 10) {
                    Image(systemName: "photo.on.rectangle.angled")
                        .font(.system(size: 36))
                        .foregroundStyle(themeMuted)
                    Text(err)
                        .font(.system(size: 13))
                        .foregroundStyle(themeMuted)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView([.horizontal, .vertical]) {
                    if let img = vm.currentImage {
                        Image(nsImage: img)
                            .resizable()
                            .aspectRatio(contentMode: .fit)
                            .frame(width: max(320, 760 * vm.zoom))
                            .padding(20)
                    } else {
                        ProgressView()
                            .padding(40)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)

                if !vm.pages.isEmpty {
                    HStack(spacing: 12) {
                        Button("上一页") { vm.go(to: vm.currentIndex - 1) }
                            .disabled(vm.currentIndex <= 0)
                            .controlSize(.small)
                        Text("\(vm.currentIndex + 1) / \(vm.pages.count)")
                            .font(.system(size: 11.5))
                            .monospacedDigit()
                            .foregroundStyle(themeInk)
                        Button("下一页") { vm.go(to: vm.currentIndex + 1) }
                            .disabled(vm.currentIndex + 1 >= vm.pages.count)
                            .controlSize(.small)
                        Spacer()
                        Button("-") { vm.zoom = max(0.5, vm.zoom - 0.15) }.controlSize(.small)
                        Text("\(Int(vm.zoom * 100))%")
                            .font(.system(size: 11))
                            .monospacedDigit()
                            .foregroundStyle(themeMuted)
                        Button("+") { vm.zoom = min(2.5, vm.zoom + 0.15) }.controlSize(.small)
                    }
                    .padding(.horizontal, 20)
                    .padding(.vertical, 8)
                    .background(themeInk.opacity(0.05))
                }
            }
        }
        .onAppear {
            vm.load(path: localPath)
        }
    }
}


// MARK: - 8. Apple Books–Style Minimal Reader Control Sheet (v48.0.0 — Zero WebKit)

struct AppleBooksReaderMenuSheet: View {
    let bookFormat: String
    let hasChapters: Bool
    @Binding var readerSurface: Int
    @Binding var readerFontSize: CGFloat
    @Binding var readerLineSpacing: CGFloat
    @Binding var readerFontDesign: Int
    @Binding var readerTwoPage: Bool
    @Binding var readerContinuousScroll: Bool
    @Binding var pdfZoomFactor: CGFloat
    @Binding var pdfTwoUp: Bool
    @Binding var pdfSearchQuery: String
    let pdfSearchMatchCount: Int
    @Binding var showTOC: Bool
    @Binding var showTTSBar: Bool
    @Binding var showAIPanel: Bool
    let onPDFSearch: () -> Void
    let onOpenSearch: () -> Void
    let onOpenDict: () -> Void
    let onClose: () -> Void

    private let themeSpecs: [(id: Int, name: String, bg: Color, ink: Color)] = [
        (0, "宣纸", Color(red: 0.988, green: 0.982, blue: 0.965), Color(red: 0.14, green: 0.12, blue: 0.10)),
        (1, "羊皮", Color(red: 0.955, green: 0.922, blue: 0.855), Color(red: 0.22, green: 0.17, blue: 0.11)),
        (2, "夜间", Color(red: 0.11, green: 0.11, blue: 0.11), Color.white.opacity(0.92)),
        (3, "专注", Color(red: 0.984, green: 0.980, blue: 0.968), Color(red: 0.18, green: 0.18, blue: 0.18)),
    ]

    private let fontSpecs: [(id: Int, title: String, design: Font.Design)] = [
        (0, "衬线", .serif),
        (1, "无衬线", .default),
        (2, "等宽", .monospaced),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            // Header
            HStack {
                Text("主题与排版")
                    .font(.system(size: 16, weight: .bold, design: .rounded))
                Spacer()
                Button {
                    onClose()
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 18))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }

            // 1. Themes (Visual Apple Books Swatches)
            VStack(alignment: .leading, spacing: 8) {
                Text("风格")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                HStack(spacing: 10) {
                    ForEach(themeSpecs, id: \.id) { spec in
                        let selected = readerSurface == spec.id
                        Button {
                            readerSurface = spec.id
                        } label: {
                            VStack(spacing: 5) {
                                Text("Aa")
                                    .font(.system(size: 18, weight: .semibold, design: .serif))
                                    .foregroundStyle(spec.ink)
                                Text(spec.name)
                                    .font(.system(size: 10.5, weight: .medium))
                                    .foregroundStyle(spec.ink.opacity(0.75))
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                            .background(spec.bg)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12)
                                    .stroke(selected ? Color.accentColor : Color.secondary.opacity(0.22), lineWidth: selected ? 2.2 : 1)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // 2. Typography / PDF Zoom
            if bookFormat == "PDF" {
                VStack(alignment: .leading, spacing: 10) {
                    Text("PDF 显示与搜索")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                    HStack(spacing: 8) {
                        TextField("在当前 PDF 中搜索…", text: $pdfSearchQuery)
                            .textFieldStyle(.roundedBorder)
                            .onSubmit { onPDFSearch() }
                        Button("查找") { onPDFSearch() }
                            .controlSize(.small)
                    }
                    if pdfSearchMatchCount > 0 {
                        Text("已找到 \(pdfSearchMatchCount) 处匹配")
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                    }
                    HStack(spacing: 10) {
                        Button {
                            pdfZoomFactor = max(0.7, pdfZoomFactor - 0.15)
                        } label: {
                            Label("缩小", systemImage: "minus.magnifyingglass")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                        Button {
                            pdfZoomFactor = min(2.2, pdfZoomFactor + 0.15)
                        } label: {
                            Label("放大", systemImage: "plus.magnifyingglass")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                        Button {
                            pdfTwoUp.toggle()
                        } label: {
                            Label(pdfTwoUp ? "单页" : "双页", systemImage: pdfTwoUp ? "doc" : "book")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    // Font size stepper (Apple Books style)
                    HStack(spacing: 0) {
                        Button {
                            readerFontSize = max(13, readerFontSize - 1)
                        } label: {
                            Text("A")
                                .font(.system(size: 13, weight: .medium))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 9)
                        }
                        .buttonStyle(.plain)
                        Divider().frame(height: 22)
                        Text("\(Int(readerFontSize))")
                            .font(.system(size: 12, weight: .semibold))
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                            .frame(width: 44)
                        Divider().frame(height: 22)
                        Button {
                            readerFontSize = min(28, readerFontSize + 1)
                        } label: {
                            Text("A")
                                .font(.system(size: 19, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 9)
                        }
                        .buttonStyle(.plain)
                    }
                    .background(Color.secondary.opacity(0.09))
                    .clipShape(RoundedRectangle(cornerRadius: 12))

                    // Font family cards
                    HStack(spacing: 8) {
                        ForEach(fontSpecs, id: \.id) { spec in
                            let selected = readerFontDesign == spec.id
                            Button {
                                readerFontDesign = spec.id
                            } label: {
                                Text(spec.title)
                                    .font(.system(size: 13, weight: selected ? .semibold : .regular, design: spec.design))
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 8)
                                    .background(selected ? Color.accentColor.opacity(0.14) : Color.secondary.opacity(0.07))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 10)
                                            .stroke(selected ? Color.accentColor : Color.clear, lineWidth: 1.5)
                                    )
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    // Line spacing + Page spread
                    HStack(spacing: 12) {
                        HStack(spacing: 6) {
                            Image(systemName: "text.alignleft")
                                .font(.system(size: 11))
                                .foregroundStyle(.secondary)
                            Slider(value: $readerLineSpacing, in: 4...18, step: 1)
                        }
                        Button {
                            readerContinuousScroll.toggle()
                        } label: {
                            Label(readerContinuousScroll ? "卷页" : "翻页", systemImage: readerContinuousScroll ? "scroll" : "book.pages")
                                .font(.system(size: 11.5, weight: .medium))
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        if !readerContinuousScroll {
                            Button {
                                readerTwoPage.toggle()
                            } label: {
                                Label(readerTwoPage ? "双页" : "单页", systemImage: readerTwoPage ? "book" : "doc.text")
                                    .font(.system(size: 11.5, weight: .medium))
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }
                    }
                }
            }

            Divider()

            // 3. Tools Grid (Clean Tactile Tiles)
            VStack(alignment: .leading, spacing: 8) {
                Text("工具")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(.secondary)

                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                    if hasChapters && bookFormat != "PDF" {
                        toolTile(title: "目录", icon: "list.bullet", active: showTOC) {
                            showTOC.toggle()
                            onClose()
                        }
                    }
                    toolTile(title: "搜索", icon: "magnifyingglass", active: false) {
                        onClose()
                        onOpenSearch()
                    }
                    toolTile(title: "词典", icon: "character.book.closed", active: false) {
                        onClose()
                        onOpenDict()
                    }
                    toolTile(title: "朗读", icon: "waveform", active: showTTSBar) {
                        showTTSBar.toggle()
                        onClose()
                    }
                    toolTile(title: "AI 点读", icon: "sparkles", active: showAIPanel) {
                        showAIPanel.toggle()
                        onClose()
                    }
                }
            }
        }
        .padding(20)
        .frame(width: 340)
    }

    @ViewBuilder
    private func toolTile(title: String, icon: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 5) {
                Image(systemName: icon)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(active ? Color.white : Color.primary)
                Text(title)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(active ? Color.white : Color.primary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 11)
            .background(active ? Color.accentColor : Color.secondary.opacity(0.08))
            .clipShape(RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
    }
}
