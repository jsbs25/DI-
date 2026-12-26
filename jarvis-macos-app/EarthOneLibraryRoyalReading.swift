import SwiftUI
import AppKit
import Foundation

// MARK: - 1. Royal Classical Font Catalog (Arabic + Chinese + English — Verified Native macOS Fonts!)

struct LibraryFontOption: Identifiable, Hashable {
    var id: String { family }
    let family: String
    let displayName: String
    let styleNote: String
}

enum LibraryRoyalFontCatalog {
    static let arabicFonts: [LibraryFontOption] = [
        .init(family: "Mishafi Gold", displayName: "皇家古兰金体", styleNote: "御用古典经书"),
        .init(family: "Mishafi", displayName: "麦地那经书体", styleNote: "经典精印"),
        .init(family: "DecoType Naskh", displayName: "皇室纳斯赫体", styleNote: "典雅正文"),
        .init(family: "Diwan Thuluth", displayName: "奥斯曼三一体", styleNote: "皇室书法"),
        .init(family: "Damascus", displayName: "大马士革古典体", styleNote: "均衡清晰"),
        .init(family: "Baghdad", displayName: "巴格达典藏体", styleNote: "厚重端庄"),
        .init(family: "Geeza Pro", displayName: "苹果典藏阿语", styleNote: "现代稳健")
    ]

    static let chineseFonts: [LibraryFontOption] = [
        .init(family: "Songti SC", displayName: "皇家古典宋体", styleNote: "精印书卷"),
        .init(family: "Kaiti SC", displayName: "御用古典楷体", styleNote: "雅韵手书"),
        .init(family: "STFangsong", displayName: "典藏古籍仿宋", styleNote: "清雅古韵"),
        .init(family: "Baoli SC", displayName: "报隶书香体", styleNote: "古典碑帖"),
        .init(family: "Xingkai SC", displayName: "皇家行楷体", styleNote: "墨韵书法"),
        .init(family: "PingFang SC", displayName: "现代苹方", styleNote: "清爽护眼")
    ]

    static let englishFonts: [LibraryFontOption] = [
        .init(family: "Baskerville", displayName: "皇室 Baskerville", styleNote: "英伦古典"),
        .init(family: "Hoefler Text", displayName: "典藏 Hoefler", styleNote: "苹果古籍"),
        .init(family: "Palatino", displayName: "文艺复兴 Palatino", styleNote: "人文衬线"),
        .init(family: "Didot", displayName: "巴黎奢华 Didot", styleNote: "高雅画册"),
        .init(family: "Georgia", displayName: "经典 Georgia", styleNote: "清晰出版"),
        .init(family: "Charter", displayName: "书卷 Charter", styleNote: "久读不累")
    ]

    static func resolveNSFont(family: String, size: CGFloat, bold: Bool) -> NSFont {
        let mgr = NSFontManager.shared
        let traits: NSFontTraitMask = bold ? .boldFontMask : []
        if let f = mgr.font(withFamily: family, traits: traits, weight: bold ? 9 : 5, size: size) {
            return f
        }
        if let direct = NSFont(name: family, size: size) {
            return bold ? mgr.convert(direct, toHaveTrait: .boldFontMask) : direct
        }
        return NSFont.systemFont(ofSize: size, weight: bold ? .bold : .regular)
    }
}

// MARK: - 2. 0ms Offline Core Lexicon + Arabic Morphological Stemmer + Batch Page Prewarm (1:1 Port of GitHub offlineCoreLexicon.ts & wordLookup.ts)

private struct OfflineLexRow: Codable {
    let lemma: String
    let reading: String
    let root: String
    let pos: String
    let meaningZh: String
    let meaningEn: String
    let usage: String
}

private struct OfflineLexBundle: Codable {
    let ar: [OfflineLexRow]
    let en: [OfflineLexRow]
}

private struct PersistedWordCacheEntry: Codable {
    let word: String
    let lemma: String
    let reading: String
    let partOfSpeech: String
    let root: String
    let meaning: String
    let contextMeaning: String
    let usage: String
    let example: String
    let synonyms: [String]
    let sourceLabel: String
    let isArabic: Bool
    let savedAt: TimeInterval
}

final class OfflineCoreLexiconEngine: @unchecked Sendable {
    static let shared = OfflineCoreLexiconEngine()

    private let lock = NSLock()
    private var arMap: [String: OfflineLexRow] = [:]
    private var enMap: [String: OfflineLexRow] = [:]
    private var sessionCache: [String: PersistedWordCacheEntry] = [:]
    private var prewarmedPageKeys: Set<String> = []
    private var loaded = false
    private let cacheFileURL: URL

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.cacheFileURL = dir.appendingPathComponent("library-word-cache-v3.json")
        loadOnce()
    }

    var entryCounts: (ar: Int, en: Int) {
        lock.withLock { (arMap.count, enMap.count) }
    }

    private func loadOnce() {
        lock.lock()
        defer { lock.unlock() }
        guard !loaded else { return }
        loaded = true

        // Locate bundled offline_core_lexicon.json in App Resources (with dev fallback)
        var candidates: [URL] = []
        if let resURL = Bundle.main.resourceURL?.appendingPathComponent("offline_core_lexicon.json") {
            candidates.append(resURL)
        }
        candidates.append(URL(fileURLWithPath: "/Users/mafucheng/.gemini/antigravity/scratch/ONE-Native-Intelligence-Engine/jarvis-macos-app/Resources/offline_core_lexicon.json"))

        for url in candidates where FileManager.default.fileExists(atPath: url.path) {
            if let data = try? Data(contentsOf: url),
               let bundle = try? JSONDecoder().decode(OfflineLexBundle.self, from: data) {
                for row in bundle.ar {
                    let k = Self.normalizeLookupKey(row.lemma)
                    if !k.isEmpty { arMap[k] = row }
                }
                for row in bundle.en {
                    let k = Self.normalizeLookupKey(row.lemma)
                    if !k.isEmpty { enMap[k] = row }
                }
                break
            }
        }

        // Hydrate persisted LRU word cache from disk (0ms across app restarts!)
        if let data = try? Data(contentsOf: cacheFileURL),
           let saved = try? JSONDecoder().decode([String: PersistedWordCacheEntry].self, from: data) {
            let cutoff = Date().timeIntervalSince1970 - 30 * 24 * 3600
            sessionCache = saved.filter { $0.value.savedAt >= cutoff }
        }
    }

    /// Normalizes Arabic/English lookup keys (strips tashkeel/tatweel, unifies Alif & Ya, trims punctuation).
    static func normalizeLookupKey(_ raw: String) -> String {
        let trimChars = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\"'`“”‘’«»﴿﴾()[]{}<>.,;:!?؟،؛…—–-•·「」『』《》【】"))
        var s = raw.trimmingCharacters(in: trimChars)
        // Strip Arabic tashkeel & tatweel
        var scalars = String.UnicodeScalarView()
        for sc in s.unicodeScalars {
            let v = sc.value
            if (0x064B...0x065F).contains(v) || v == 0x0670 || v == 0x0640 { continue }
            if v == 0x0623 || v == 0x0625 || v == 0x0622 || v == 0x0671 {
                scalars.append(UnicodeScalar(0x0627)!) // unify Alif -> ا
            } else if v == 0x0649 {
                scalars.append(UnicodeScalar(0x064A)!) // unify Alif Maqsura -> ي
            } else {
                scalars.append(sc)
            }
        }
        s = String(scalars).lowercased()
        return s.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
    }

    /// Generates Arabic morphological stem candidates (prefixes + suffixes + Ta-Marbuta restoration, e.g. رحمته -> رحمة).
    private static func arabicStemCandidates(_ norm: String) -> [String] {
        var candidates: [String] = [norm]
        let prefixes = ["وبال", "فبال", "ولل", "فلل", "وال", "بال", "كال", "فال", "لل", "ال", "و", "ف", "ب", "ل", "ك", "س"]
        let suffixes = ["هما", "هم", "هن", "كم", "كن", "ها", "نا", "ون", "ين", "ان", "ات", "تم", "تن", "ه", "ك", "ي"]

        var bases: [String] = [norm]
        for p in prefixes where norm.hasPrefix(p) && norm.count - p.count >= 2 {
            let stripped = String(norm.dropFirst(p.count))
            bases.append(stripped)
            candidates.append(stripped)
            if p == "لل" {
                let withAl = "ال" + stripped
                candidates.append(withAl)
            }
        }
        for base in bases {
            for suf in suffixes where base.hasSuffix(suf) && base.count - suf.count >= 2 {
                let stem = String(base.dropLast(suf.count))
                candidates.append(stem)
                // Restore Ta-Marbuta when bound pronoun attached (e.g. رحمته -> رحمت -> رحمة)
                if stem.hasSuffix("ت") && stem.count >= 3 {
                    candidates.append(String(stem.dropLast()) + "ة")
                }
            }
        }
        return candidates
    }

    private static func englishStemCandidates(_ norm: String) -> [String] {
        var out: [String] = [norm]
        if norm.hasSuffix("ies") && norm.count > 4 { out.append(String(norm.dropLast(3)) + "y") }
        if norm.hasSuffix("ing") && norm.count > 5 {
            let stem = String(norm.dropLast(3))
            out.append(stem)
            out.append(stem + "e")
        }
        if norm.hasSuffix("ed") && norm.count > 4 {
            let stem = String(norm.dropLast(2))
            out.append(stem)
            out.append(stem + "e")
        }
        if norm.hasSuffix("es") && norm.count > 4 { out.append(String(norm.dropLast(2))) }
        if norm.hasSuffix("s") && norm.count > 3 { out.append(String(norm.dropLast(1))) }
        if norm.hasSuffix("ly") && norm.count > 4 { out.append(String(norm.dropLast(2))) }
        return out
    }

    func hasOfflineEntry(_ rawWord: String) -> Bool {
        lookupOfflineInstant(word: rawWord, replyLang: "zh") != nil
    }

    /// L0 + L1 Millisecond Lookup (<1ms, ZERO network calls!).
    func lookupOfflineInstant(word rawWord: String, replyLang: String = "zh") -> InstantWordLookupResult? {
        let norm = Self.normalizeLookupKey(rawWord)
        guard !norm.isEmpty else { return nil }
        let isArabic = BookTextCleaner.containsArabic(norm)
        let isEn = replyLang.lowercased().hasPrefix("en")

        // L1: Check persisted LRU cache first (includes batch-prewarmed rare words & prior AI lookups!)
        if let cached = lock.withLock({ sessionCache[norm] }) {
            return InstantWordLookupResult(
                word: rawWord,
                lemma: cached.lemma,
                reading: cached.reading,
                partOfSpeech: cached.partOfSpeech,
                root: cached.root,
                meaning: cached.meaning,
                contextMeaning: cached.contextMeaning,
                usage: cached.usage,
                example: cached.example,
                synonyms: cached.synonyms,
                sourceLabel: "⚡ 0ms 瞬时词库",
                isArabic: cached.isArabic,
                isPartial: false
            )
        }

        // L0: Built-in 799-entry Classical Arabic + Academic English Core Lexicon with morphological stemmer!
        if isArabic {
            for cand in Self.arabicStemCandidates(norm) {
                if let row = lock.withLock({ arMap[cand] }) {
                    let meaning = isEn && !row.meaningEn.isEmpty ? row.meaningEn : row.meaningZh
                    return InstantWordLookupResult(
                        word: rawWord,
                        lemma: row.lemma,
                        reading: row.reading,
                        partOfSpeech: row.pos,
                        root: row.root,
                        meaning: meaning,
                        contextMeaning: "",
                        usage: row.usage,
                        example: "",
                        synonyms: [],
                        sourceLabel: "⚡ 0ms 离线核心词库",
                        isArabic: true,
                        isPartial: false
                    )
                }
            }
        } else {
            for cand in Self.englishStemCandidates(norm) {
                if let row = lock.withLock({ enMap[cand] }) {
                    let meaning = isEn && !row.meaningEn.isEmpty ? row.meaningEn : row.meaningZh
                    return InstantWordLookupResult(
                        word: rawWord,
                        lemma: row.lemma,
                        reading: row.reading,
                        partOfSpeech: row.pos,
                        root: row.root,
                        meaning: meaning,
                        contextMeaning: "",
                        usage: row.usage,
                        example: "",
                        synonyms: [],
                        sourceLabel: "⚡ 0ms 离线核心词库",
                        isArabic: false,
                        isPartial: false
                    )
                }
            }
        }
        return nil
    }

    func storeInCache(_ res: InstantWordLookupResult) {
        let norm = Self.normalizeLookupKey(res.word)
        guard !norm.isEmpty, !res.meaning.isEmpty else { return }
        let entry = PersistedWordCacheEntry(
            word: res.word,
            lemma: res.lemma,
            reading: res.reading,
            partOfSpeech: res.partOfSpeech,
            root: res.root,
            meaning: res.meaning,
            contextMeaning: res.contextMeaning,
            usage: res.usage,
            example: res.example,
            synonyms: res.synonyms,
            sourceLabel: res.sourceLabel,
            isArabic: res.isArabic,
            savedAt: Date().timeIntervalSince1970
        )
        lock.withLock {
            sessionCache[norm] = entry
            let lemmaNorm = Self.normalizeLookupKey(res.lemma)
            if !lemmaNorm.isEmpty && lemmaNorm != norm && sessionCache[lemmaNorm] == nil {
                sessionCache[lemmaNorm] = entry
            }
            if sessionCache.count > 1200 {
                let sorted = sessionCache.sorted { $0.value.savedAt > $1.value.savedAt }.prefix(900)
                sessionCache = Dictionary(uniqueKeysWithValues: sorted.map { ($0.key, $0.value) })
            }
        }
        persistCacheAsync()
    }

    private func persistCacheAsync() {
        let snapshot = lock.withLock { sessionCache }
        let url = cacheFileURL
        DispatchQueue.global(qos: .utility).async {
            if let data = try? JSONEncoder().encode(snapshot) {
                try? data.write(to: url, options: .atomic)
            }
        }
    }

    /// Extracts up to 20 high-value rare Arabic/English words from the visible page NOT already in 0ms offline cache.
    func extractPrefetchCandidates(from rawText: String, limit: Int = 20) -> [String] {
        guard !rawText.isEmpty else { return [] }
        let rx = try? NSRegularExpression(pattern: "[\\u{0600}-\\u{06FF}\\u{0750}-\\u{077F}\\u{08A0}-\\u{08FF}]{3,}|[A-Za-z][A-Za-z'-]{4,}")
        let ns = rawText as NSString
        let matches = rx?.matches(in: rawText, range: NSRange(location: 0, length: ns.length)) ?? []
        var ranked: [String: (word: String, score: Double)] = [:]
        for m in matches {
            let tok = ns.substring(with: m.range)
            let norm = Self.normalizeLookupKey(tok)
            if norm.count < 3 { continue }
            if lookupOfflineInstant(word: tok) != nil { continue }
            if let cur = ranked[norm] {
                ranked[norm] = (cur.word, cur.score + 1.4)
            } else {
                ranked[norm] = (tok, 1.0 + min(2.5, Double(max(0, norm.count - 4)) * 0.3))
            }
        }
        return ranked.values.sorted { $0.score > $1.score }.prefix(limit).map(\.word)
    }

    /// L2: Silent background page-open batch prewarm via POST /api/library/ai/lookup-batch -> 0ms clicks!
    func prewarmPageWords(
        pageKey: String,
        text: String,
        bookTitle: String,
        replyLang: String,
        baseURL: String,
        authToken: String
    ) {
        let shouldRun = lock.withLock { () -> Bool in
            if prewarmedPageKeys.contains(pageKey) { return false }
            prewarmedPageKeys.insert(pageKey)
            return true
        }
        guard shouldRun else { return }

        let words = extractPrefetchCandidates(from: text, limit: 20)
        guard !words.isEmpty, let url = URL(string: "\(baseURL)/api/library/ai/lookup-batch") else { return }
        let lang = replyLang.hasPrefix("ar") ? "ar" : (replyLang.hasPrefix("en") ? "en" : "zh")

        Task.detached(priority: .utility) { [weak self] in
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 14
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if !authToken.isEmpty { req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization") }
            req.httpBody = try? JSONSerialization.data(withJSONObject: [
                "words": words,
                "bookTitle": bookTitle,
                "lang": lang
            ])
            guard let (data, resp) = try? await URLSession.shared.data(for: req),
                  let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let entries = json["entries"] as? [String: [String: Any]] else { return }

            for (origWord, entry) in entries {
                guard let meaning = entry["meaning"] as? String, !meaning.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
                let isAr = BookTextCleaner.containsArabic(origWord)
                let res = InstantWordLookupResult(
                    word: origWord,
                    lemma: (entry["lemma"] as? String) ?? origWord,
                    reading: (entry["reading"] as? String) ?? "",
                    partOfSpeech: (entry["partOfSpeech"] as? String) ?? "",
                    root: (entry["root"] as? String) ?? "",
                    meaning: meaning.trimmingCharacters(in: .whitespacesAndNewlines),
                    contextMeaning: ((entry["contextMeaning"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
                    usage: ((entry["usage"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
                    example: ((entry["example"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
                    synonyms: (entry["synonyms"] as? [String]) ?? [],
                    sourceLabel: "⚡ 0ms 翻页预热词库",
                    isArabic: isAr,
                    isPartial: false
                )
                self?.storeInCache(res)
            }
        }
    }

    /// L3: Lightweight ~350ms contextual sentence meaning enrichment (POST /api/library/ai/lookup-context).
    func fetchFastContextMeaning(
        word: String,
        contextSentence: String,
        bookTitle: String,
        replyLang: String,
        baseURL: String,
        authToken: String
    ) async -> String? {
        guard contextSentence.trimmingCharacters(in: .whitespacesAndNewlines).count >= 8,
              let url = URL(string: "\(baseURL)/api/library/ai/lookup-context") else { return nil }
        let lang = replyLang.hasPrefix("ar") ? "ar" : (replyLang.hasPrefix("en") ? "en" : "zh")
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 7
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !authToken.isEmpty { req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization") }
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "word": word,
            "contextSentence": contextSentence,
            "bookTitle": bookTitle,
            "lang": lang
        ])
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let ctx = json["contextMeaning"] as? String else { return nil }
        let clean = ctx.trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty ? nil : clean
    }
}

// MARK: - 3. Apple Books–Grade 3D Real Paper-Flip Modifier (Spine Fulcrum + Crease Highlight + Cast Shadow)

struct NativePaperFlipModifier: ViewModifier {
    let angle: Double          // 0 = flat; non-zero = actively turning leaf
    let isRTL: Bool
    let isDark: Bool
    let enabled: Bool

    func body(content: Content) -> some View {
        let anchor: UnitPoint = isRTL ? .trailing : .leading
        let intensity = min(1.0, abs(angle) / 38.0)

        content
            .overlay {
                if enabled && intensity > 0.01 {
                    ZStack {
                        // Moving curved paper specular highlight + fold shadow
                        LinearGradient(
                            colors: [
                                Color.black.opacity(0.18 * intensity),
                                Color.white.opacity((isDark ? 0.12 : 0.34) * intensity),
                                Color.black.opacity(0.22 * intensity),
                                Color.clear
                            ],
                            startPoint: isRTL ? .trailing : .leading,
                            endPoint: isRTL ? .leading : .trailing
                        )
                        .allowsHitTesting(false)
                    }
                }
            }
            .overlay(alignment: isRTL ? .trailing : .leading) {
                // Authentic bound-book spine gutter shadow
                LinearGradient(
                    colors: [
                        Color.black.opacity(isDark ? 0.28 : 0.08),
                        Color.clear
                    ],
                    startPoint: isRTL ? .trailing : .leading,
                    endPoint: isRTL ? .leading : .trailing
                )
                .frame(width: 24)
                .allowsHitTesting(false)
            }
            .rotation3DEffect(
                .degrees(enabled ? angle : 0),
                axis: (x: 0, y: 1, z: 0),
                anchor: anchor,
                anchorZ: 0,
                perspective: 0.42
            )
            .shadow(
                color: Color.black.opacity(enabled ? (0.24 * intensity) : 0),
                radius: 22 * intensity,
                x: isRTL ? (-12 * intensity) : (12 * intensity),
                y: 6 * intensity
            )
    }
}

extension View {
    func nativePaperFlip(angle: Double, isRTL: Bool, isDark: Bool, enabled: Bool) -> some View {
        modifier(NativePaperFlipModifier(angle: angle, isRTL: isRTL, isDark: isDark, enabled: enabled))
    }

    /// Interactive Apple Books drag-to-curl page turn gesture (mouse/trackpad horizontal swipe!).
    func interactivePaperTurn(
        enabled: Bool,
        isRTL: Bool,
        dragAngle: Binding<Double>,
        onTurnForward: @escaping () -> Void,
        onTurnBackward: @escaping () -> Void
    ) -> some View {
        self.simultaneousGesture(
            DragGesture(minimumDistance: 32, coordinateSpace: .local)
                .onChanged { value in
                    guard enabled else { return }
                    let dx = value.translation.width
                    let dy = abs(value.translation.height)
                    // Only engage horizontal page curl when user intentionally swipes horizontally (never hijack vertical text selection/scrolling!)
                    guard abs(dx) > dy * 1.45, abs(dx) > 36 else { return }
                    let clamped = max(-52.0, min(52.0, Double(dx) / 5.5))
                    dragAngle.wrappedValue = clamped
                }
                .onEnded { value in
                    guard enabled else { return }
                    let dx = value.translation.width
                    let dy = abs(value.translation.height)
                    let committed = abs(dx) > dy * 1.35 && abs(dx) > 85
                    if committed {
                        let swipedLeft = dx < 0
                        let goForward = isRTL ? !swipedLeft : swipedLeft
                        if goForward {
                            onTurnForward()
                        } else {
                            onTurnBackward()
                        }
                    } else if dragAngle.wrappedValue != 0 {
                        withAnimation(.spring(response: 0.28, dampingFraction: 0.82)) {
                            dragAngle.wrappedValue = 0
                        }
                    }
                }
        )
    }
}

// MARK: - 4. Royal Classical Fonts & Paper-Flip Popover ("Aa 皇家字体")

struct RoyalTypographyPopoverView: View {
    @ObservedObject var lib: EarthOneLibraryStore

    private let accent = Color(red: 0.61, green: 0.36, blue: 0.18)

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("皇家古典字体与纸质翻页")
                    .font(.system(size: 13.5, weight: .bold, design: .serif))
                Spacer()
                Text("实时生效")
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(accent)
            }

            // Paper Surface Theme (5 Curated Museum Paper Surfaces)
            HStack(spacing: 5) {
                ForEach([(0, "宣纸", Color(red: 0.988, green: 0.982, blue: 0.965)),
                         (4, "纯白", Color.white),
                         (3, "松绿", Color(red: 0.915, green: 0.948, blue: 0.912)),
                         (1, "羊皮", Color(red: 0.948, green: 0.908, blue: 0.825)),
                         (2, "墨黑", Color(red: 0.11, green: 0.11, blue: 0.12))], id: \.0) { idx, label, bg in
                    Button {
                        lib.readerSurface = idx
                    } label: {
                        Text(label)
                            .font(.system(size: 10.5, weight: lib.readerSurface == idx ? .bold : .medium))
                            .foregroundStyle(idx == 2 ? .white : Color(red: 0.16, green: 0.14, blue: 0.11))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                            .background(bg)
                            .overlay(
                                RoundedRectangle(cornerRadius: 7)
                                    .stroke(lib.readerSurface == idx ? accent : Color.gray.opacity(0.28), lineWidth: lib.readerSurface == idx ? 1.8 : 0.8)
                            )
                            .clipShape(RoundedRectangle(cornerRadius: 7))
                    }
                    .buttonStyle(.plain)
                }
            }

            Divider()

            // Arabic Royal Classical Font Picker
            VStack(alignment: .leading, spacing: 4) {
                Text("阿语皇家古典字体（العربية）")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.secondary)
                Picker("", selection: $lib.selectedArabicFont) {
                    ForEach(LibraryRoyalFontCatalog.arabicFonts) { opt in
                        Text("\(opt.displayName) · \(opt.styleNote)").tag(opt.family)
                    }
                }
                .pickerStyle(.menu)
                .controlSize(.small)
            }

            // Chinese Royal Classical Font Picker
            VStack(alignment: .leading, spacing: 4) {
                Text("中文皇家古典字体")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.secondary)
                Picker("", selection: $lib.selectedChineseFont) {
                    ForEach(LibraryRoyalFontCatalog.chineseFonts) { opt in
                        Text("\(opt.displayName) · \(opt.styleNote)").tag(opt.family)
                    }
                }
                .pickerStyle(.menu)
                .controlSize(.small)
            }

            // English Royal Publishing Font Picker
            VStack(alignment: .leading, spacing: 4) {
                Text("英语古典出版字体（English）")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.secondary)
                Picker("", selection: $lib.selectedEnglishFont) {
                    ForEach(LibraryRoyalFontCatalog.englishFonts) { opt in
                        Text("\(opt.displayName) · \(opt.styleNote)").tag(opt.family)
                    }
                }
                .pickerStyle(.menu)
                .controlSize(.small)
            }

            Divider()

            HStack {
                Text("字号").font(.system(size: 11.5)).frame(width: 36, alignment: .leading)
                Slider(value: $lib.readerFontSize, in: 14...28, step: 0.5)
                Text("\(Int(lib.readerFontSize))").font(.system(size: 11)).monospacedDigit().frame(width: 24)
            }

            HStack {
                Text("行距").font(.system(size: 11.5)).frame(width: 36, alignment: .leading)
                Slider(value: $lib.readerLineSpacing, in: 5...20, step: 1)
                Text("\(Int(lib.readerLineSpacing))").font(.system(size: 11)).monospacedDigit().frame(width: 24)
            }

            Toggle("真实纸质书 3D 翻页动效（苹果图书手感）", isOn: $lib.paperFlipEnabled)
                .toggleStyle(.switch)
                .controlSize(.small)
                .font(.system(size: 11.5))

            Toggle("双页对开模式（仿精装纸书）", isOn: $lib.readerTwoPage)
                .toggleStyle(.switch)
                .controlSize(.small)
                .font(.system(size: 11.5))
        }
        .padding(16)
        .frame(width: 310)
    }
}
