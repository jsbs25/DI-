import Foundation
import SwiftUI
import AVFoundation

// MARK: - Complete Website ArabicLearningHub Parity + ONE ULI Knowledge & News Feed (v36.0.0)
// Pure Native SwiftUI — Zero WebKit / Zero WKWebView

enum LanguageHubMainTab: String, CaseIterable, Identifiable {
    case arabicLive = "arabic_live"
    case rootsPlan = "roots_plan"
    case basics = "basics"
    case exam = "exam"
    case dictionary = "dictionary"
    case flashcards = "flashcards"
    case englishEngine = "english_engine"
    case duolingoPlatform = "duolingo_platform"
    case uliKnowledge = "uli_knowledge"
    case intel = "intel"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .arabicLive: return "实时口语"
        case .rootsPlan: return "词根与计划"
        case .basics: return "语言基础"
        case .exam: return "模拟考试"
        case .dictionary: return "权威词典"
        case .flashcards: return "记忆卡片"
        case .englishEngine: return "英语精研"
        case .duolingoPlatform: return "多语课程"
        case .uliKnowledge: return "资讯与知识"
        case .intel: return "学习档案"
        }
    }

    var icon: String {
        switch self {
        case .arabicLive: return "mic.fill"
        case .rootsPlan: return "point.3.connected.trianglepath.dotted"
        case .basics: return "book.fill"
        case .exam: return "checklist"
        case .dictionary: return "character.book.closed.fill"
        case .flashcards: return "rectangle.stack.fill"
        case .englishEngine: return "graduationcap.fill"
        case .duolingoPlatform: return "globe"
        case .uliKnowledge: return "newspaper.fill"
        case .intel: return "folder.badge.person.crop"
        }
    }

    var group: Int {
        switch self {
        case .arabicLive, .rootsPlan, .basics, .exam: return 0
        case .dictionary, .flashcards, .englishEngine, .duolingoPlatform: return 1
        case .uliKnowledge, .intel: return 2
        }
    }
}

struct LocalSrsCard: Identifiable, Codable {
    var id: String
    var front: String
    var back: String
    var phonetic: String
    var example: String
    var language: String
    var stability: Double
    var repetitions: Int
    var nextReviewAt: Date
    var lastReviewedAt: Date?
}

struct LiveTutorTurn: Identifiable {
    let id = UUID()
    let role: String // "user" | "assistant"
    let text: String
    let translation: String
    let coachNote: String
}

struct HubDictEntry: Identifiable {
    let id = UUID()
    let word: String
    let phonetic: String
    let partOfSpeech: String
    let definitions: [String]
    let examples: [String]
    let collocations: [String]
    let root: String
}

struct ExamQuestionItem: Identifiable {
    let id: String
    let prompt: String
    let promptAr: String
    let passageAr: String
    let audioTextAr: String
    let questionType: String
    let options: [String]
    let answer: String
    let explanationZh: String
}

struct BasicsStructuredCard: Identifiable {
    let id = UUID()
    let targetText: String
    let vocalizedText: String
    let romanization: String
    let translationZh: String
    let noteZh: String
}

@MainActor
final class EarthOneLanguageHubStore: ObservableObject {
    @Published var selectedTab: LanguageHubMainTab = .arabicLive
    @Published var targetLang: String = "ar" // "ar" | "en"
    @Published var statusBanner: String = ""

    // Local Speech
    private let synthesizer = AVSpeechSynthesizer()

    // Live Arabic Voice Tutor (/api/learning/world-live/*)
    @Published var liveScenario: String = "约旦日常对话"
    @Published var liveInput: String = ""
    @Published var liveBusy: Bool = false
    @Published var liveTurns: [LiveTutorTurn] = []
    @Published var liveCoachHint: String = ""
    @Published var liveQuickReplies: [String] = []
    @Published var liveAnalysis: String = ""

    // Roots & ULI Morphology (/api/uli/analyze/arabic)
    @Published var rootQuery: String = "مكتبة"
    @Published var rootAnalysisText: String = ""
    @Published var rootBusy: Bool = false

    // Basics (/api/learning/basics/*)
    @Published var basicsCatalog: [[String: Any]] = []
    @Published var basicsUnitContent: String = ""
    @Published var basicsSelectedTitle: String = ""
    @Published var basicsBusy: Bool = false

    // Exam (/api/language-exam/*)
    @Published var examLevel: String = "beginner"
    @Published var examPaperId: String = ""
    @Published var examQuestions: [ExamQuestionItem] = []
    @Published var examAnswers: [String: String] = [:]
    @Published var examResultText: String = ""
    @Published var examExplanations: [String: String] = [:]
    @Published var examHistory: [[String: Any]] = []
    @Published var examWrongBook: [[String: Any]] = []
    @Published var examBusy: Bool = false
    @Published var examStartedAt: Date = Date()

    // Dictionary (/api/dictionary/lookup & /suggest)
    @Published var dictQuery: String = "book"
    @Published var dictSuggestions: [String] = []
    @Published var dictEntries: [HubDictEntry] = []
    @Published var dictBusy: Bool = false

    // Local SRS Flashcards (persisted in UserDefaults)
    @Published var srsCards: [LocalSrsCard] = []
    @Published var srsCurrentIndex: Int = 0
    @Published var srsFlipped: Bool = false
    @Published var newCardFront: String = ""
    @Published var newCardBack: String = ""
    @Published var newCardExample: String = ""
    private let srsKey = "earth_one_native_srs_cards_v1"

    // English Engine (/api/learning/english/reading & /api/ai/chat)
    @Published var englishTopic: String = "Technology & AI"
    @Published var englishReadingText: String = ""
    @Published var englishPrompt: String = ""
    @Published var englishTutorReply: String = ""
    @Published var englishBusy: Bool = false

    // Duolingo-style Multi-language Courses
    @Published var courseLang: String = "ar"
    @Published var courseLevel: String = "A1 入门"
    @Published var courseLessonText: String = ""
    @Published var courseAnswer: String = ""
    @Published var courseFeedback: String = ""
    @Published var courseBusy: Bool = false

    // ULI Knowledge & Daily Language News (/api/uli/* + /api/ai/chat)
    @Published var uliStatusText: String = ""
    @Published var uliKnowledgeItems: [[String: Any]] = []
    @Published var uliKnowledgeQuery: String = ""
    @Published var uliNewTerm: String = ""
    @Published var uliNewMeaning: String = ""
    @Published var uliNewNote: String = ""
    @Published var uliTranslateInput: String = ""
    @Published var uliTranslateOutput: String = ""
    @Published var newsTopic: String = "中东科技与生活"
    @Published var newsBriefingText: String = ""
    @Published var uliBusy: Bool = false

    init() {
        loadSrsCards()
    }

    // MARK: - Helpers
    private func baseURL() -> String {
        let host = JarvisConfig.loadCloudHost().trimmingCharacters(in: .whitespacesAndNewlines)
        if host.hasPrefix("http://") || host.hasPrefix("https://") {
            return host.hasSuffix("/") ? String(host.dropLast()) : host
        }
        return "https://\(host)"
    }

    private func authHeaders(req: inout URLRequest) {
        let origin = baseURL()
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue(origin, forHTTPHeaderField: "Origin")
        req.setValue("\(origin)/", forHTTPHeaderField: "Referer")
        let token = (UserDefaults.standard.string(forKey: "one_auth_token") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
    }

    func speak(_ text: String, langCode: String? = nil) {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
        let utt = AVSpeechUtterance(string: clean)
        let code = langCode ?? (clean.unicodeScalars.contains(where: { $0.value >= 0x0600 && $0.value <= 0x06FF }) ? "ar-SA" : (targetLang == "ar" ? "ar-SA" : "en-US"))
        utt.voice = AVSpeechSynthesisVoice(language: code)
        utt.rate = 0.46
        synthesizer.speak(utt)
    }

    private func jsonRequest(path: String, method: String = "GET", body: [String: Any]? = nil) async -> [String: Any]? {
        guard let url = URL(string: "\(baseURL())\(path)") else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 35)
        req.httpMethod = method
        authHeaders(req: &req)
        if let body = body {
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                let txt = String(data: data, encoding: .utf8) ?? ""
                statusBanner = "请求失败: \(txt.prefix(80))"
                return nil
            }
            if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                return obj
            }
            return ["raw": String(data: data, encoding: .utf8) ?? ""]
        } catch {
            statusBanner = "网络错误: \(error.localizedDescription)"
            return nil
        }
    }

    private func extractReadable(_ obj: [String: Any]?) -> String {
        guard let obj = obj else { return "" }
        for key in ["content", "reply", "text", "explanation", "briefing", "result", "raw", "message"] {
            if let s = obj[key] as? String, !s.isEmpty { return s }
        }
        if let d = obj["data"] as? [String: Any] {
            for key in ["content", "reply", "text", "explanation", "translation"] {
                if let s = d[key] as? String, !s.isEmpty { return s }
            }
        }
        if let data = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted]),
           let pretty = String(data: data, encoding: .utf8) {
            return pretty
        }
        return ""
    }

    // MARK: - 1. Live Arabic Voice Tutor (/api/learning/world-live/*)
    func sendLiveTutorTurn() {
        let msg = liveInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !msg.isEmpty else { return }
        liveInput = ""
        liveTurns.append(LiveTutorTurn(role: "user", text: msg, translation: "", coachNote: ""))
        liveBusy = true
        Task {
            defer { liveBusy = false }
            let history = liveTurns.suffix(8).map { ["role": $0.role, "content": $0.text] }
            let body: [String: Any] = [
                "text": msg,
                "message": msg,
                "scenario": liveScenario,
                "language": targetLang,
                "history": history
            ]
            if let res = await jsonRequest(path: "/api/learning/world-live/turn", method: "POST", body: body) {
                let reply = (res["reply"] as? String) ?? (res["assistantText"] as? String) ?? (res["text"] as? String) ?? extractReadable(res)
                let trans = (res["translation"] as? String) ?? (res["zh"] as? String) ?? ""
                let note = (res["coachNote"] as? String) ?? (res["feedback"] as? String) ?? ""
                liveTurns.append(LiveTutorTurn(role: "assistant", text: reply, translation: trans, coachNote: note))
                if let qs = res["suggestions"] as? [String] { liveQuickReplies = qs }
                speak(reply, langCode: targetLang == "ar" ? "ar-SA" : "en-US")
            } else {
                await fallbackAiChat(prompt: "你是一名母语级\(targetLang == "ar" ? "阿拉伯语（兼顾约旦方言与MSA）" : "英语")口语教练。场景：\(liveScenario)。请自然回复用户，并附中文翻译和一句简短发音/表达改进建议。用户说：\(msg)") { reply in
                    self.liveTurns.append(LiveTutorTurn(role: "assistant", text: reply, translation: "", coachNote: ""))
                }
            }
        }
    }

    func fetchLiveCoachAndNext() {
        guard let last = liveTurns.last?.text, !last.isEmpty else { return }
        liveBusy = true
        Task {
            defer { liveBusy = false }
            if let coach = await jsonRequest(path: "/api/learning/world-live/coach", method: "POST", body: ["text": last, "scenario": liveScenario, "language": targetLang]) {
                liveCoachHint = extractReadable(coach)
            }
            if let fast = await jsonRequest(path: "/api/learning/world-live/fast-next-instant", method: "POST", body: ["text": last, "scenario": liveScenario, "language": targetLang]) {
                if let opts = fast["options"] as? [String] {
                    liveQuickReplies = opts
                } else if let opts = fast["suggestions"] as? [String] {
                    liveQuickReplies = opts
                }
            }
        }
    }

    func analyzeLastLiveTurn() {
        guard let last = liveTurns.last(where: { $0.role == "user" })?.text else { return }
        liveBusy = true
        Task {
            defer { liveBusy = false }
            if let res = await jsonRequest(path: "/api/learning/world-live/analyze", method: "POST", body: ["text": last, "language": targetLang]) {
                liveAnalysis = extractReadable(res)
            }
        }
    }

    // MARK: - 2. Roots & Morphology (/api/uli/analyze/arabic)
    func analyzeArabicRoot() {
        let q = rootQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        rootBusy = true
        Task {
            defer { rootBusy = false }
            if let res = await jsonRequest(path: "/api/uli/analyze/arabic", method: "POST", body: ["text": q, "sourceLanguage": "auto"]) {
                var lines: [String] = []
                if let usir = res["usir"] as? [String: Any] {
                    let dialect = (usir["detectedDialect"] as? String) ?? "unknown"
                    lines.append("方言/语域：\(dialect)")
                }
                if let msa = res["msaContrastive"] as? [String: Any] {
                    let norm = (msa["msaText"] as? String) ?? (msa["normalized"] as? String) ?? (msa["msa"] as? String) ?? ""
                    if !norm.isEmpty { lines.append("MSA 标准语对照：\(norm)") }
                }
                if let g2p = res["g2p"] as? [[String: Any]], !g2p.isEmpty {
                    lines.append("词根 / 词型（Wazn） / 音标（G2P）：")
                    for item in g2p {
                        let surf = (item["surface"] as? String) ?? ""
                        let root = (item["root"] as? String) ?? "—"
                        let wazn = (item["wazn"] as? String) ?? "—"
                        let ph = (item["g2p"] as? String) ?? ""
                        lines.append("• \(surf)  ｜ 词根: \(root)  ｜ 词型: \(wazn)  ｜ G2P: \(ph)")
                    }
                }
                rootAnalysisText = lines.isEmpty ? extractReadable(res) : lines.joined(separator: "\n")
            } else {
                await fallbackAiChat(prompt: "请分析这个阿拉伯语单词/句子的三辅音词根、词形变化、标准语与约旦方言对照、发音和3个高频例句：\(q)") { self.rootAnalysisText = $0 }
            }
        }
    }

    @Published var basicsSelectedId: String = ""
    @Published var basicsStructuredCards: [BasicsStructuredCard] = []
    @Published var srsShowAllMode: Bool = false

    // MARK: - 3. Language Basics (/api/learning/basics/*)
    func loadBasicsCatalog() {
        basicsBusy = true
        Task {
            defer { basicsBusy = false }
            let encoded = targetLang.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "ar"
            if let res = await jsonRequest(path: "/api/learning/basics/catalog?lang=\(encoded)") {
                if let units = res["units"] as? [[String: Any]] {
                    basicsCatalog = units
                } else if let items = res["items"] as? [[String: Any]] {
                    basicsCatalog = items
                } else if let cats = res["catalog"] as? [[String: Any]] {
                    basicsCatalog = cats
                } else {
                    basicsUnitContent = extractReadable(res)
                }
            }
        }
    }

    func openBasicsUnit(_ unit: [String: Any]) {
        let id = (unit["id"] as? String) ?? (unit["unitId"] as? String) ?? ""
        let title = (unit["titleZh"] as? String) ?? (unit["title"] as? String) ?? (unit["name"] as? String) ?? id
        basicsSelectedId = id
        basicsSelectedTitle = title
        basicsStructuredCards = []
        basicsUnitContent = ""
        if id == "ar-letters" || id == "en-letters" {
            return
        }
        basicsBusy = true
        Task {
            defer { basicsBusy = false }
            if let res = await jsonRequest(path: "/api/learning/basics/unit", method: "POST", body: ["unitId": id, "id": id, "lang": targetLang, "title": title]) {
                let u = (res["unit"] as? [String: Any]) ?? res
                if let intro = (u["introZh"] as? String) ?? (u["summaryZh"] as? String), !intro.isEmpty {
                    basicsUnitContent = intro
                }
                if let items = u["items"] as? [[String: Any]], !items.isEmpty {
                    basicsStructuredCards = items.compactMap { row in
                        let tgt = (row["targetText"] as? String) ?? (row["text"] as? String) ?? ""
                        guard !tgt.isEmpty else { return nil }
                        return BasicsStructuredCard(
                            targetText: tgt,
                            vocalizedText: (row["vocalizedText"] as? String) ?? "",
                            romanization: (row["romanization"] as? String) ?? "",
                            translationZh: (row["translationZh"] as? String) ?? (row["meaningZh"] as? String) ?? "",
                            noteZh: (row["noteZh"] as? String) ?? ""
                        )
                    }
                } else if basicsUnitContent.isEmpty {
                    basicsUnitContent = extractReadable(u)
                }
            }
        }
    }

    // MARK: - 4. Language Exam Center (/api/language-exam/*)
    func loadExamHistoryAndWrongBook() {
        Task {
            if let hist = await jsonRequest(path: "/api/language-exam/history"),
               let recs = hist["records"] as? [[String: Any]] {
                examHistory = recs
            }
            if let wb = await jsonRequest(path: "/api/language-exam/wrong-book"),
               let items = wb["items"] as? [[String: Any]] {
                examWrongBook = items
            }
        }
    }

    func generateExamPaper() {
        examBusy = true
        examResultText = ""
        examAnswers = [:]
        examExplanations = [:]
        examStartedAt = Date()
        Task {
            defer { examBusy = false }
            let body: [String: Any] = ["language": "ar", "level": examLevel]
            if let res = await jsonRequest(path: "/api/language-exam/generate", method: "POST", body: body) {
                let paper = (res["paper"] as? [String: Any]) ?? res
                examPaperId = (paper["id"] as? String) ?? (paper["paperId"] as? String) ?? UUID().uuidString
                if let qs = paper["questions"] as? [[String: Any]] {
                    examQuestions = qs.enumerated().map { idx, q in
                        let pZh = (q["promptZh"] as? String) ?? (q["prompt"] as? String) ?? (q["question"] as? String) ?? ""
                        let pAr = (q["promptAr"] as? String) ?? ""
                        let passage = (q["passageAr"] as? String) ?? ""
                        let audio = (q["audioTextAr"] as? String) ?? ""
                        let qType = (q["type"] as? String) ?? (((q["options"] as? [String])?.isEmpty == false) ? "choice" : "fill")
                        let ansStr: String = {
                            if let idxNum = q["answerIndex"] as? Int { return "\(idxNum)" }
                            return (q["answer"] as? String) ?? (q["correctAnswer"] as? String) ?? ""
                        }()
                        return ExamQuestionItem(
                            id: (q["id"] as? String) ?? "\(idx)",
                            prompt: pZh.isEmpty ? pAr : pZh,
                            promptAr: pAr,
                            passageAr: passage,
                            audioTextAr: audio,
                            questionType: qType,
                            options: (q["options"] as? [String]) ?? [],
                            answer: ansStr,
                            explanationZh: (q["explanationZh"] as? String) ?? ""
                        )
                    }
                }
            }
        }
    }

    func submitExamPaper() {
        guard !examPaperId.isEmpty else { return }
        examBusy = true
        Task {
            defer { examBusy = false }
            let elapsed = max(1, Int(Date().timeIntervalSince(examStartedAt)))
            let body: [String: Any] = [
                "paperId": examPaperId,
                "answers": examAnswers,
                "durationSec": elapsed
            ]
            if let res = await jsonRequest(path: "/api/language-exam/submit", method: "POST", body: body) {
                if let rec = res["record"] as? [String: Any] {
                    let score = rec["score"] ?? "0"
                    let total = rec["total"] ?? "100"
                    examResultText = "交卷完成 · 得分：\(score) / \(total)（用时 \(elapsed) 秒）"
                } else {
                    examResultText = extractReadable(res)
                }
                loadExamHistoryAndWrongBook()
            }
        }
    }

    func explainExamQuestion(_ q: ExamQuestionItem) {
        examBusy = true
        Task {
            defer { examBusy = false }
            let body: [String: Any] = [
                "question": [
                    "id": q.id,
                    "promptZh": q.prompt,
                    "promptAr": q.promptAr,
                    "prompt": q.prompt,
                    "type": q.questionType,
                    "options": q.options,
                    "answer": q.answer,
                    "explanationZh": q.explanationZh
                ],
                "userAnswer": examAnswers[q.id] ?? ""
            ]
            if let res = await jsonRequest(path: "/api/language-exam/explain", method: "POST", body: body) {
                examExplanations[q.id] = (res["explanation"] as? String) ?? extractReadable(res)
            }
        }
    }

    // MARK: - 5. Authoritative Dictionary (/api/dictionary/*)
    func lookupDictionary() {
        let term = dictQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !term.isEmpty else { return }
        dictBusy = true
        Task {
            defer { dictBusy = false }
            let enc = term.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? term
            if let res = await jsonRequest(path: "/api/dictionary/lookup?word=\(enc)") {
                let entryObj = (res["entry"] as? [String: Any]) ?? res
                var defs: [String] = []
                var exs: [String] = []
                var posLabel = (entryObj["partOfSpeech"] as? String) ?? (entryObj["pos"] as? String) ?? ""
                if let senses = entryObj["senses"] as? [[String: Any]], !senses.isEmpty {
                    for s in senses {
                        if posLabel.isEmpty, let sp = s["partOfSpeech"] as? String, !sp.isEmpty { posLabel = sp }
                        let dZh = (s["definitionZh"] as? String) ?? (s["zh"] as? String) ?? ""
                        let dEn = (s["definitionEn"] as? String) ?? (s["definition"] as? String) ?? (s["meaning"] as? String) ?? ""
                        let combined = [dZh, dEn].filter { !$0.isEmpty }.joined(separator: " — ")
                        if !combined.isEmpty { defs.append(combined) }
                        if let sEx = s["examples"] as? [[String: Any]] {
                            for ex in sEx {
                                let en = (ex["en"] as? String) ?? (ex["ar"] as? String) ?? (ex["text"] as? String) ?? ""
                                let zh = (ex["zh"] as? String) ?? ""
                                let line = [en, zh].filter { !$0.isEmpty }.joined(separator: " ｜ ")
                                if !line.isEmpty { exs.append(line) }
                            }
                        }
                    }
                } else if let rawDefs = entryObj["definitions"] as? [String] {
                    defs = rawDefs
                }
                if defs.isEmpty {
                    let fb = extractReadable(entryObj)
                    if !fb.isEmpty { defs = [fb] }
                }
                if exs.isEmpty {
                    if let rawEx = entryObj["examples"] as? [[String: Any]] {
                        exs = rawEx.compactMap { ($0["text"] as? String) ?? ($0["sentence"] as? String) ?? ($0["ar"] as? String) ?? ($0["en"] as? String) }
                    } else if let strEx = entryObj["examples"] as? [String] {
                        exs = strEx
                    }
                }
                let usP = (entryObj["usPhonetic"] as? String) ?? ""
                let ukP = (entryObj["ukPhonetic"] as? String) ?? ""
                let reading = (entryObj["reading"] as? String) ?? ""
                let phoneticMerged = [
                    !usP.isEmpty ? "US \(usP)" : "",
                    !ukP.isEmpty ? "UK \(ukP)" : "",
                    reading,
                    (entryObj["phonetic"] as? String) ?? (entryObj["ipa"] as? String) ?? ""
                ].filter { !$0.isEmpty }.prefix(2).joined(separator: "  ")
                let colls: [String] = (entryObj["collocations"] as? [[String: Any]])?.compactMap { ($0["phrase"] as? String) ?? ($0["text"] as? String) } ?? (entryObj["collocations"] as? [String]) ?? []
                let entry = HubDictEntry(
                    word: (entryObj["word"] as? String) ?? term,
                    phonetic: phoneticMerged,
                    partOfSpeech: posLabel,
                    definitions: defs,
                    examples: exs,
                    collocations: colls,
                    root: (entryObj["root"] as? String) ?? ""
                )
                dictEntries = [entry]
            }
            if let sug = await jsonRequest(path: "/api/dictionary/suggest?q=\(enc)"),
               let arr = sug["suggestions"] as? [String] {
                dictSuggestions = arr
            }
        }
    }

    // MARK: - 6. Local FSRS-5 Flashcards
    private func loadSrsCards() {
        if let data = UserDefaults.standard.data(forKey: srsKey),
           let decoded = try? JSONDecoder().decode([LocalSrsCard].self, from: data),
           !decoded.isEmpty {
            srsCards = decoded
            return
        }
        srsCards = [
            LocalSrsCard(id: "ar-1", front: "يَعْطِيك العافية", back: "辛苦了 / 愿主赐你健康（约旦高频礼貌用语）", phonetic: "ya'teek il-'aafye", example: "يعطيك العافية يا أخوي", language: "ar", stability: 1.0, repetitions: 0, nextReviewAt: Date(), lastReviewedAt: nil),
            LocalSrsCard(id: "ar-2", front: "بدّي أروح", back: "我想去（约旦/黎凡特口语）", phonetic: "biddi aroo7", example: "بدّي أروح على الجامعة", language: "ar", stability: 1.0, repetitions: 0, nextReviewAt: Date(), lastReviewedAt: nil),
            LocalSrsCard(id: "ar-3", front: "كِتَاب / مَكْتَبَة", back: "书 / 图书馆（词根 ك-ت-ب）", phonetic: "kitaab / maktaba", example: "أنا في المكتبة", language: "ar", stability: 1.2, repetitions: 0, nextReviewAt: Date(), lastReviewedAt: nil),
            LocalSrsCard(id: "en-1", front: "pragmatic", back: "务实的、讲究实效的", phonetic: "/præɡˈmæt.ɪk/", example: "We need a pragmatic solution right now.", language: "en", stability: 1.0, repetitions: 0, nextReviewAt: Date(), lastReviewedAt: nil),
            LocalSrsCard(id: "en-2", front: "articulate", back: "清晰表达的；口齿伶俐的", phonetic: "/ɑːrˈtɪk.jə.lət/", example: "She gave an articulate summary of the findings.", language: "en", stability: 1.0, repetitions: 0, nextReviewAt: Date(), lastReviewedAt: nil)
        ]
        saveSrsCards()
    }

    private func saveSrsCards() {
        if let data = try? JSONEncoder().encode(srsCards) {
            UserDefaults.standard.set(data, forKey: srsKey)
        }
    }

    var dueSrsCards: [LocalSrsCard] {
        srsCards.filter { $0.nextReviewAt <= Date() }
    }

    func addSrsCard(front: String, back: String, example: String = "", language: String? = nil) {
        let f = front.trimmingCharacters(in: .whitespacesAndNewlines)
        let b = back.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !f.isEmpty && !b.isEmpty else { return }
        let card = LocalSrsCard(
            id: UUID().uuidString,
            front: f,
            back: b,
            phonetic: "",
            example: example,
            language: language ?? targetLang,
            stability: 1.0,
            repetitions: 0,
            nextReviewAt: Date(),
            lastReviewedAt: nil
        )
        srsCards.insert(card, at: 0)
        saveSrsCards()
        statusBanner = "已加入记忆卡片：\(f)"
    }

    func rateSrsCard(cardId: String, rating: Int) {
        guard let idx = srsCards.firstIndex(where: { $0.id == cardId }) else { return }
        let now = Date()
        var c = srsCards[idx]
        let mult: Double = rating == 1 ? 0.4 : (rating == 2 ? 1.2 : (rating == 3 ? 2.4 : 3.6))
        c.stability = max(0.25, c.stability * mult)
        c.repetitions = rating == 1 ? 0 : c.repetitions + 1
        let days = rating == 1 ? 0.01 : c.stability
        c.nextReviewAt = now.addingTimeInterval(days * 86400)
        c.lastReviewedAt = now
        srsCards[idx] = c
        srsFlipped = false
        srsCurrentIndex = (srsCurrentIndex + 1) % max(1, srsCards.count)
        saveSrsCards()
    }

    // MARK: - 7. English Engine
    func loadEnglishReading() {
        englishBusy = true
        Task {
            defer { englishBusy = false }
            let enc = englishTopic.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "Technology"
            if let res = await jsonRequest(path: "/api/learning/english/reading?topic=\(enc)") {
                if let art = res["article"] as? [String: Any] {
                    let title = (art["title"] as? String) ?? englishTopic
                    let desc = (art["description"] as? String) ?? ""
                    let extract = (art["extract"] as? String) ?? ""
                    let src = (art["sourceUrl"] as? String) ?? ""
                    englishReadingText = ["【\(title)】", desc, extract, src.isEmpty ? "" : "来源：\(src)"].filter { !$0.isEmpty }.joined(separator: "\n\n")
                } else {
                    englishReadingText = extractReadable(res)
                }
            } else {
                await fallbackAiChat(prompt: "Write a crisp 180-word B2-C1 English reading article on '\(englishTopic)' followed by 5 key vocabulary glosses in Chinese and 2 comprehension questions.") { self.englishReadingText = $0 }
            }
        }
    }

    func askEnglishTutor() {
        let q = englishPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        englishBusy = true
        Task {
            defer { englishBusy = false }
            await fallbackAiChat(prompt: "你是一名顶尖英语精研导师。请用清晰的中文解析并给出地道英文例句与升级表达：\(q)") { self.englishTutorReply = $0 }
        }
    }

    // MARK: - 8. Multi-Language Immersion Courses
    func generateCourseLesson() {
        courseBusy = true
        courseFeedback = ""
        Task {
            defer { courseBusy = false }
            await fallbackAiChat(prompt: "请为目标语言[\(courseLang)]、等级[\(courseLevel)]生成一节极简沉浸式闯关课：包含3个核心高频句（原文+拼音/拉丁转写+中文）、2个生活化场景小练习题（先不要公布答案）。") { self.courseLessonText = $0 }
        }
    }

    func checkCourseAnswer() {
        let ans = courseAnswer.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !ans.isEmpty else { return }
        courseBusy = true
        Task {
            defer { courseBusy = false }
            await fallbackAiChat(prompt: "课程内容：\n\(courseLessonText)\n\n学生作答：\n\(ans)\n请逐题批改、给出地道参考表达并鼓励学生。") { self.courseFeedback = $0 }
        }
    }

    // MARK: - 9. ONE ULI Knowledge & Language News Feed
    func loadUliStatusAndKnowledge() {
        uliBusy = true
        Task {
            defer { uliBusy = false }
            if let st = await jsonRequest(path: "/api/uli/status") {
                let eng = (st["engine"] as? String) ?? "ONE-ULI"
                let ver = (st["version"] as? String) ?? ""
                let stats = (st["knowledgeStats"] as? [String: Any])
                let total = stats?["total"] ?? stats?["approved"] ?? 0
                uliStatusText = "引擎：\(eng) \(ver) · 已审核知识词条：\(total)"
            }
            let qEnc = uliKnowledgeQuery.trimmingCharacters(in: .whitespacesAndNewlines).addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
            if let kn = await jsonRequest(path: "/api/uli/knowledge?q=\(qEnc)&limit=30") {
                if let records = kn["records"] as? [[String: Any]] {
                    uliKnowledgeItems = records
                } else if let items = kn["items"] as? [[String: Any]] {
                    uliKnowledgeItems = items
                }
            }
        }
    }

    func proposeUliKnowledge() {
        let t = uliNewTerm.trimmingCharacters(in: .whitespacesAndNewlines)
        let m = uliNewMeaning.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty && !m.isEmpty else { return }
        uliBusy = true
        Task {
            defer { uliBusy = false }
            let body: [String: Any] = [
                "kind": "domain_term",
                "sourceTerm": t,
                "targetTerm": m,
                "language": targetLang,
                "targetLanguage": "zh",
                "notes": uliNewNote
            ]
            if await jsonRequest(path: "/api/uli/knowledge/propose", method: "POST", body: body) != nil {
                uliNewTerm = ""
                uliNewMeaning = ""
                uliNewNote = ""
                statusBanner = "已提交到 ONE ULI 知识库"
                loadUliStatusAndKnowledge()
            }
        }
    }

    func runUliTranslate() {
        let txt = uliTranslateInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !txt.isEmpty else { return }
        uliBusy = true
        Task {
            defer { uliBusy = false }
            let body: [String: Any] = [
                "text": txt,
                "sourceLanguage": "auto",
                "targetLanguage": targetLang == "ar" ? "zh" : "en",
                "taskType": "conversational",
                "includeContrastiveAnalysis": true
            ]
            if let res = await jsonRequest(path: "/api/uli/translate", method: "POST", body: body) {
                if let r = res["result"] as? [String: Any] {
                    let main = (r["translatedText"] as? String) ?? (r["translation"] as? String) ?? (r["text"] as? String) ?? extractReadable(r)
                    let msa = (r["msaEquivalent"] as? String) ?? ""
                    uliTranslateOutput = msa.isEmpty ? main : "\(main)\nMSA 对照：\(msa)"
                } else {
                    uliTranslateOutput = extractReadable(res)
                }
            }
        }
    }

    func fetchLanguageNewsBriefing() {
        uliBusy = true
        Task {
            defer { uliBusy = false }
            await fallbackAiChat(prompt: "请生成一份今日语言学习双语资讯简报（主题：\(newsTopic)）：给出3条实用简短资讯，每条包含[\(targetLang == "ar" ? "阿拉伯语原文（MSA + 一句约旦口语说法）" : "地道英文原文")]、中文精译、2个必学高频词/短语及1句跟读金句。") { self.newsBriefingText = $0 }
        }
    }

    // Shared AI Chat Fallback (Cloud → Direct Free AI Router)
    private func fallbackAiChat(prompt: String, onText: @escaping (String) -> Void) async {
        let body: [String: Any] = [
            "messages": [["role": "user", "content": prompt]],
            "model": "auto"
        ]
        if let res = await jsonRequest(path: "/api/ai/chat", method: "POST", body: body) {
            let text = extractReadable(res)
            if !text.isEmpty {
                onText(text)
                return
            }
        }
        if let free = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
            prompt: prompt,
            history: [],
            systemPrompt: "你是 EARTH ONE 顶级语言中心 AI 导师（精通阿拉伯语 MSA / 约旦沙姆方言与地道英语），请清晰、专业、结构化地回答。",
            timeout: 30
        ), !free.reply.isEmpty {
            onText(free.reply)
        }
    }
}

// MARK: - Root Container View (10 Full Website Tabs + Embedded 11-View Intel Suite)
struct EarthOneLanguageHubRootView: View {
    @ObservedObject var store: EarthOneAppStore
    @StateObject private var hub = EarthOneLanguageHubStore()

    var body: some View {
        let p = store.palette
        VStack(spacing: 0) {
            // Luxury Atelier Editorial Header
            HStack(alignment: .center, spacing: 14) {
                HStack(spacing: 10) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 11, style: .continuous)
                            .fill(p.champagneGold.opacity(p.isDark ? 0.16 : 0.12))
                            .frame(width: 34, height: 34)
                            .overlay(
                                RoundedRectangle(cornerRadius: 11, style: .continuous)
                                    .stroke(p.champagneGold.opacity(0.28), lineWidth: 0.8)
                            )
                        Image(systemName: "globe.asia.australia.fill")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundColor(p.champagneGold)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text("语言中心")
                            .font(.system(size: 20, weight: .semibold, design: .serif))
                            .foregroundColor(p.primaryText)
                        Text("ONE LANGUAGE ATELIER · 中阿英沉浸精修")
                            .font(.system(size: 9.5, weight: .semibold, design: .rounded))
                            .tracking(1.4)
                            .foregroundColor(p.champagneGold)
                    }
                }

                Spacer()

                if hub.dueSrsCards.count > 0 && hub.selectedTab != .flashcards {
                    Button(action: { hub.selectedTab = .flashcards }) {
                        HStack(spacing: 5) {
                            Image(systemName: "rectangle.stack.fill")
                                .font(.system(size: 10.5))
                            Text("待复习 \(hub.dueSrsCards.count)")
                        }
                        .font(.system(size: 11.5, weight: .semibold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(p.champagneGold.opacity(p.isDark ? 0.18 : 0.12), in: Capsule())
                        .overlay(Capsule().stroke(p.champagneGold.opacity(0.32), lineWidth: 0.75))
                        .foregroundColor(p.champagneGold)
                    }
                    .buttonStyle(.plain)
                }

                // Luxury Capsule Language Switcher
                HStack(spacing: 3) {
                    ForEach([("ar", "阿拉伯语 AR"), ("en", "英语 EN")], id: \.0) { code, label in
                        let isSel = hub.targetLang == code
                        Button {
                            withAnimation(.spring(response: 0.24, dampingFraction: 0.85)) {
                                hub.targetLang = code
                            }
                            EarthOneLanguageCenterStore.shared.switchLanguage(code)
                            hub.basicsCatalog = []
                            hub.basicsSelectedId = ""
                            hub.basicsSelectedTitle = ""
                            hub.basicsStructuredCards = []
                            hub.basicsUnitContent = ""
                            if hub.selectedTab == .basics { hub.loadBasicsCatalog() }
                        } label: {
                            Text(label)
                                .font(.system(size: 11.5, weight: isSel ? .semibold : .medium))
                                .foregroundColor(isSel ? p.inkButtonText : p.secondaryText)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(isSel ? p.inkButton : Color.clear, in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(3)
                .background(p.surface, in: Capsule())
                .overlay(Capsule().stroke(p.border, lineWidth: 0.8))
            }
            .padding(.horizontal, 24)
            .padding(.top, 16)
            .padding(.bottom, 12)
            .background(p.canvas)

            // Luxury Segmented Capsule Module Rail
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    ForEach(LanguageHubMainTab.allCases) { tab in
                        let active = hub.selectedTab == tab
                        Button(action: {
                            withAnimation(.spring(response: 0.24, dampingFraction: 0.86)) {
                                hub.selectedTab = tab
                            }
                        }) {
                            HStack(spacing: 6) {
                                Image(systemName: tab.icon)
                                    .font(.system(size: 11.5, weight: active ? .semibold : .regular))
                                Text(tab.title)
                                    .font(.system(size: 12, weight: active ? .semibold : .medium))
                            }
                            .padding(.horizontal, 13)
                            .padding(.vertical, 7)
                            .background(active ? p.inkButton : p.surfaceElevated, in: Capsule())
                            .overlay(
                                Capsule()
                                    .stroke(active ? p.champagneGold.opacity(0.45) : p.border, lineWidth: 0.8)
                            )
                            .foregroundColor(active ? p.inkButtonText : p.primaryText.opacity(0.86))
                            .shadow(color: active ? p.shadowColor : Color.clear, radius: 7, y: 2)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 24)
                .padding(.vertical, 9)
            }
            .background(p.canvas)

            Rectangle().fill(p.border.opacity(0.75)).frame(height: 0.8)

            if !hub.statusBanner.isEmpty {
                HStack {
                    Image(systemName: "info.circle.fill").foregroundColor(p.accent)
                    Text(hub.statusBanner).font(.system(size: 11.5)).foregroundColor(p.primaryText)
                    Spacer()
                    Button("关闭") { hub.statusBanner = "" }
                        .font(.system(size: 11))
                        .buttonStyle(.plain)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 5)
                .background(p.accent.opacity(0.1))
            }

            // Main content area
            Group {
                switch hub.selectedTab {
                case .arabicLive:
                    EarthOneLiveVoiceTutorView(store: store)
                case .rootsPlan:
                    rootsAndPlanView(p)
                case .basics:
                    basicsView(p)
                case .exam:
                    examView(p)
                case .dictionary:
                    dictionaryView(p)
                case .flashcards:
                    flashcardsView(p)
                case .englishEngine:
                    englishEngineView(p)
                case .duolingoPlatform:
                    duolingoView(p)
                case .uliKnowledge:
                    uliKnowledgeView(p)
                case .intel:
                    EarthOneLanguageCenterStudioView(store: store)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(p.canvas)
    }

    // MARK: - 1. Live Speaking View
    private func liveSpeakingView(_ p: EarthOnePalette) -> some View {
        VStack(spacing: 12) {
            HStack(spacing: 8) {
                Text("场景：").font(.system(size: 12)).foregroundColor(p.secondaryText)
                ForEach(["约旦日常对话", "机场入境", "咖啡馆点单", "商务谈判", "医院沟通"], id: \.self) { s in
                    Button(s) { hub.liveScenario = s }
                        .font(.system(size: 11.5, weight: hub.liveScenario == s ? .semibold : .regular))
                        .padding(.horizontal, 9).padding(.vertical, 4)
                        .background(hub.liveScenario == s ? p.accent.opacity(0.2) : p.surfaceElevated)
                        .foregroundColor(hub.liveScenario == s ? p.accent : p.primaryText)
                        .cornerRadius(6)
                        .buttonStyle(.plain)
                }
                Spacer()
                Button("教练提示") { hub.fetchLiveCoachAndNext() }
                    .buttonStyle(.bordered)
                Button("语法诊断") { hub.analyzeLastLiveTurn() }
                    .buttonStyle(.bordered)
            }
            .padding(.horizontal, 16).padding(.top, 12)

            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if hub.liveTurns.isEmpty {
                        VStack(spacing: 8) {
                            Image(systemName: "waveform.and.mic").font(.system(size: 36)).foregroundColor(p.accent.opacity(0.7))
                            Text("开始你的实时\(hub.targetLang == "ar" ? "阿拉伯语（MSA / 约旦方言）" : "英语")口语对练")
                                .font(.system(size: 14, weight: .semibold)).foregroundColor(p.primaryText)
                            Text("直接输入或用系统听写说出你想讲的话，AI 教练会实时回复、朗读并给出地道表达建议。")
                                .font(.system(size: 12)).foregroundColor(p.secondaryText)
                        }
                        .frame(maxWidth: .infinity).padding(.vertical, 40)
                    }
                    ForEach(hub.liveTurns) { turn in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(turn.role == "user" ? "我" : "AI 口语导师")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundColor(turn.role == "user" ? p.accent : .green)
                                Spacer()
                                Button(action: { hub.speak(turn.text) }) {
                                    Image(systemName: "speaker.wave.2.fill").font(.system(size: 11))
                                }.buttonStyle(.plain)
                            }
                            Text(turn.text).font(.system(size: 14)).foregroundColor(p.primaryText).textSelection(.enabled)
                            if !turn.translation.isEmpty {
                                Text(turn.translation).font(.system(size: 12)).foregroundColor(p.secondaryText)
                            }
                            if !turn.coachNote.isEmpty {
                                Text("点评：\(turn.coachNote)").font(.system(size: 11.5)).foregroundColor(.orange)
                            }
                        }
                        .padding(12)
                        .background(turn.role == "user" ? p.accent.opacity(0.08) : p.surfaceElevated)
                        .cornerRadius(10)
                    }
                    if !hub.liveCoachHint.isEmpty {
                        Text("教练建议：\(hub.liveCoachHint)").font(.system(size: 12)).padding(10).frame(maxWidth: .infinity, alignment: .leading).background(Color.orange.opacity(0.1)).cornerRadius(8)
                    }
                    if !hub.liveAnalysis.isEmpty {
                        Text("深度诊断：\(hub.liveAnalysis)").font(.system(size: 12)).padding(10).frame(maxWidth: .infinity, alignment: .leading).background(Color.blue.opacity(0.1)).cornerRadius(8)
                    }
                }
                .padding(.horizontal, 16)
            }

            if !hub.liveQuickReplies.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(hub.liveQuickReplies, id: \.self) { qr in
                            Button(qr) {
                                hub.liveInput = qr
                                hub.sendLiveTutorTurn()
                            }
                            .font(.system(size: 11.5))
                            .padding(.horizontal, 10).padding(.vertical, 5)
                            .background(p.surfaceElevated).cornerRadius(14).buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 16)
                }
            }

            HStack(spacing: 8) {
                TextField("输入你的阿语/英语或中文想表达的话…", text: $hub.liveInput)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { hub.sendLiveTutorTurn() }
                Button(hub.liveBusy ? "回复中…" : "发送") { hub.sendLiveTutorTurn() }
                    .buttonStyle(.borderedProminent)
                    .disabled(hub.liveBusy)
            }
            .padding(16)
        }
    }

    // MARK: - 2. Roots & Plan View
    private func rootsAndPlanView(_ p: EarthOnePalette) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 12) {
                    hubStatCard("待复习卡片", "\(hub.dueSrsCards.count)", "rectangle.stack.fill", p)
                    hubStatCard("本地词卡总数", "\(hub.srsCards.count)", "square.stack.3d.up.fill", p)
                    hubStatCard("口语对练轮次", "\(hub.liveTurns.count)", "mic.fill", p)
                }

                HStack(spacing: 10) {
                    Button("开始口语对练") { hub.selectedTab = .arabicLive }.buttonStyle(.borderedProminent)
                    Button("复习记忆卡片") { hub.selectedTab = .flashcards }.buttonStyle(.bordered)
                    Button("进入学习档案 (11 视图)") { hub.selectedTab = .intel }.buttonStyle(.bordered)
                    Button("查看今日双语资讯") { hub.selectedTab = .uliKnowledge }.buttonStyle(.bordered)
                }

                Divider().opacity(0.25)

                Text("阿拉伯语三辅音词根与形态分析（ONE ULI）")
                    .font(.system(size: 14, weight: .semibold)).foregroundColor(p.primaryText)

                HStack(spacing: 8) {
                    TextField("输入阿语单词或句子，例如 مكتبة / استغفار", text: $hub.rootQuery)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit { hub.analyzeArabicRoot() }
                    Button(hub.rootBusy ? "分析中…" : "形态分析") { hub.analyzeArabicRoot() }
                        .buttonStyle(.borderedProminent).disabled(hub.rootBusy)
                }

                if !hub.rootAnalysisText.isEmpty {
                    Text(hub.rootAnalysisText)
                        .font(.system(size: 13))
                        .foregroundColor(p.primaryText)
                        .textSelection(.enabled)
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.surfaceElevated)
                        .cornerRadius(10)
                }

                Divider().opacity(0.25)

                ArabicRootMatrixCardView(palette: p) { text in
                    hub.speak(text, langCode: "ar-SA")
                }
            }
            .padding(16)
        }
    }

    // MARK: - 3. Language Basics View
    private func basicsView(_ p: EarthOnePalette) -> some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("基础课程目录").font(.system(size: 13, weight: .semibold))
                    Spacer()
                    Button("加载") { hub.loadBasicsCatalog() }.buttonStyle(.bordered)
                }
                ScrollView {
                    VStack(alignment: .leading, spacing: 6) {
                        if hub.basicsCatalog.isEmpty {
                            Text("点击“加载”从服务器拉取\(hub.targetLang == "ar" ? "阿拉伯语" : "英语")基础课程目录。")
                                .font(.system(size: 12)).foregroundColor(p.secondaryText).padding(.top, 8)
                        }
                        ForEach(Array(hub.basicsCatalog.enumerated()), id: \.offset) { _, unit in
                            let title = (unit["titleZh"] as? String) ?? (unit["title"] as? String) ?? (unit["name"] as? String) ?? "基础单元"
                            Button(action: { hub.openBasicsUnit(unit) }) {
                                HStack {
                                    Text(title).font(.system(size: 12.5)).foregroundColor(p.primaryText)
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.system(size: 10)).foregroundColor(p.secondaryText)
                                }
                                .padding(9).background(p.surfaceElevated).cornerRadius(8)
                            }.buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(12)
            .frame(width: 260)
            .background(p.surface.opacity(0.5))

            Divider().opacity(0.25)

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Text(hub.basicsSelectedTitle.isEmpty ? "选择一个基础单元开始学习（内置 28 阿拉伯语 / 26 英语互动字母表）" : hub.basicsSelectedTitle)
                            .font(.system(size: 15, weight: .semibold)).foregroundColor(p.primaryText)
                        Spacer()
                        Button("28 阿拉伯语字母表") {
                            hub.basicsSelectedId = "ar-letters"
                            hub.basicsSelectedTitle = "阿拉伯语 28 字母四形精学"
                        }.buttonStyle(.bordered).controlSize(.small)
                        Button("26 英语音标字母表") {
                            hub.basicsSelectedId = "en-letters"
                            hub.basicsSelectedTitle = "英语 26 字母与音标"
                        }.buttonStyle(.bordered).controlSize(.small)
                    }
                    if hub.basicsSelectedId == "ar-letters" || (hub.basicsSelectedId.isEmpty && hub.targetLang == "ar") {
                        InteractiveArabicAlphabetView(palette: p) { txt in hub.speak(txt, langCode: "ar-SA") }
                    } else if hub.basicsSelectedId == "en-letters" || (hub.basicsSelectedId.isEmpty && hub.targetLang == "en") {
                        InteractiveEnglishAlphabetView(palette: p) { txt in hub.speak(txt, langCode: "en-US") }
                    } else if hub.basicsBusy {
                        ProgressView("正在加载单元内容…")
                    } else {
                        if !hub.basicsUnitContent.isEmpty {
                            Text(hub.basicsUnitContent).font(.system(size: 13.5)).textSelection(.enabled)
                                .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                                .background(p.surfaceElevated).cornerRadius(10)
                        }
                        ForEach(hub.basicsStructuredCards) { item in
                            VStack(alignment: .leading, spacing: 5) {
                                HStack {
                                    Text(item.vocalizedText.isEmpty ? item.targetText : item.vocalizedText)
                                        .font(.system(size: 18, weight: .bold))
                                        .foregroundColor(p.primaryText)
                                    Spacer()
                                    Button { hub.speak(item.targetText) } label: {
                                        Image(systemName: "speaker.wave.2.fill")
                                    }.buttonStyle(.bordered).controlSize(.mini)
                                }
                                if !item.romanization.isEmpty {
                                    Text(item.romanization).font(.system(size: 12, design: .monospaced)).foregroundColor(p.accent)
                                }
                                if !item.translationZh.isEmpty {
                                    Text(item.translationZh).font(.system(size: 13)).foregroundColor(p.primaryText)
                                }
                                if !item.noteZh.isEmpty {
                                    Text(item.noteZh).font(.system(size: 11.5)).foregroundColor(p.secondaryText)
                                }
                            }
                            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(p.surfaceElevated).cornerRadius(10)
                        }
                    }
                }
                .padding(16)
            }
        }
        .onAppear { if hub.basicsCatalog.isEmpty { hub.loadBasicsCatalog() } }
    }

    // MARK: - 4. Language Exam View
    private func examView(_ p: EarthOnePalette) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    Picker("难度", selection: $hub.examLevel) {
                        Text("初级 Beginner").tag("beginner")
                        Text("中级 Intermediate").tag("intermediate")
                        Text("高级 Advanced").tag("advanced")
                    }
                    .frame(width: 210)
                    Button(hub.examBusy ? "组卷中…" : "生成阿语模拟试卷") { hub.generateExamPaper() }
                        .buttonStyle(.borderedProminent).disabled(hub.examBusy)
                    Button("提交交卷") { hub.submitExamPaper() }
                        .buttonStyle(.bordered).disabled(hub.examQuestions.isEmpty || hub.examBusy)
                    Button("刷新记录与错题本") { hub.loadExamHistoryAndWrongBook() }
                        .buttonStyle(.bordered)
                }

                if !hub.examResultText.isEmpty {
                    Text(hub.examResultText).font(.system(size: 14, weight: .semibold))
                        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.green.opacity(0.14)).cornerRadius(8)
                }

                ForEach(hub.examQuestions) { q in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(q.prompt).font(.system(size: 13.5, weight: .semibold)).foregroundColor(p.primaryText)
                        if !q.passageAr.isEmpty {
                            Text(q.passageAr)
                                .font(.system(size: 15))
                                .foregroundColor(p.primaryText)
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .trailing)
                                .background(p.surface, in: RoundedRectangle(cornerRadius: 8))
                                .environment(\.layoutDirection, .rightToLeft)
                        }
                        if !q.promptAr.isEmpty && q.promptAr != q.prompt {
                            Text(q.promptAr)
                                .font(.system(size: 15, weight: .medium))
                                .foregroundColor(p.primaryText)
                                .frame(maxWidth: .infinity, alignment: .trailing)
                                .environment(\.layoutDirection, .rightToLeft)
                        }
                        if !q.audioTextAr.isEmpty {
                            Button { hub.speak(q.audioTextAr, langCode: "ar-SA") } label: {
                                Label("播放听力原声", systemImage: "speaker.wave.2.fill")
                            }
                            .buttonStyle(.bordered).controlSize(.small)
                        }
                        if !q.options.isEmpty {
                            ForEach(Array(q.options.enumerated()), id: \.offset) { optIdx, opt in
                                let key = "\(optIdx)"
                                Button(action: { hub.examAnswers[q.id] = key }) {
                                    HStack {
                                        Image(systemName: hub.examAnswers[q.id] == key ? "largecircle.fill.circle" : "circle")
                                            .foregroundColor(hub.examAnswers[q.id] == key ? p.accent : p.secondaryText)
                                        Text(opt).font(.system(size: 12.5)).foregroundColor(p.primaryText)
                                        Spacer()
                                    }
                                    .padding(6).background(p.surfaceElevated.opacity(0.6)).cornerRadius(6)
                                }.buttonStyle(.plain)
                            }
                        } else {
                            TextField("请输入你的作答（填空 / 改错 / 翻译 / 写作）…", text: Binding(
                                get: { hub.examAnswers[q.id] ?? "" },
                                set: { hub.examAnswers[q.id] = $0 }
                            ))
                            .textFieldStyle(.roundedBorder)
                        }
                        HStack {
                            Button("AI 题目解析") { hub.explainExamQuestion(q) }.font(.system(size: 11.5)).buttonStyle(.bordered)
                            Spacer()
                        }
                        if let exp = hub.examExplanations[q.id] {
                            Text(exp).font(.system(size: 12)).foregroundColor(p.secondaryText).padding(8).background(Color.blue.opacity(0.08)).cornerRadius(6)
                        }
                    }
                    .padding(12).background(p.surfaceElevated).cornerRadius(10)
                }

                if !hub.examHistory.isEmpty {
                    Text("历史成绩记录（\(hub.examHistory.count) 次）").font(.system(size: 13, weight: .semibold))
                    ForEach(Array(hub.examHistory.prefix(6).enumerated()), id: \.offset) { _, rec in
                        let sc = rec["score"] ?? 0
                        let tot = rec["total"] ?? 100
                        let lvl = (rec["level"] as? String) ?? ""
                        let dt = String(((rec["createdAt"] as? String) ?? "").prefix(16)).replacingOccurrences(of: "T", with: " ")
                        Text("• [\(lvl)] 得分 \(sc)/\(tot) · \(dt)")
                            .font(.system(size: 12)).foregroundColor(p.secondaryText)
                    }
                }

                if !hub.examWrongBook.isEmpty {
                    Text("错题本（\(hub.examWrongBook.count) 条）").font(.system(size: 13, weight: .semibold))
                    ForEach(Array(hub.examWrongBook.prefix(10).enumerated()), id: \.offset) { _, item in
                        let qObj = item["question"] as? [String: Any]
                        let txt = (qObj?["promptZh"] as? String) ?? (qObj?["promptAr"] as? String) ?? (item["prompt"] as? String) ?? "错题条目"
                        Text("• \(txt)")
                            .font(.system(size: 12)).foregroundColor(p.secondaryText)
                    }
                }
            }
            .padding(16)
        }
        .onAppear { if hub.examHistory.isEmpty { hub.loadExamHistoryAndWrongBook() } }
    }

    // MARK: - 5. Authoritative Dictionary View
    private func dictionaryView(_ p: EarthOnePalette) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 8) {
                    TextField("输入英语或阿拉伯语单词查询权威词典…", text: $hub.dictQuery)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit { hub.lookupDictionary() }
                    Button(hub.dictBusy ? "查询中…" : "权威查词") { hub.lookupDictionary() }
                        .buttonStyle(.borderedProminent).disabled(hub.dictBusy)
                }

                if !hub.dictSuggestions.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(hub.dictSuggestions.prefix(10), id: \.self) { s in
                                Button(s) {
                                    hub.dictQuery = s
                                    hub.lookupDictionary()
                                }
                                .font(.system(size: 11.5)).padding(.horizontal, 9).padding(.vertical, 4)
                                .background(p.surfaceElevated).cornerRadius(12).buttonStyle(.plain)
                            }
                        }
                    }
                }

                ForEach(hub.dictEntries) { e in
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text(e.word).font(.system(size: 20, weight: .bold)).foregroundColor(p.primaryText)
                            if !e.phonetic.isEmpty { Text(e.phonetic).font(.system(size: 13)).foregroundColor(p.secondaryText) }
                            if !e.partOfSpeech.isEmpty {
                                Text(e.partOfSpeech).font(.system(size: 11)).padding(.horizontal, 7).padding(.vertical, 2)
                                    .background(p.accent.opacity(0.15)).foregroundColor(p.accent).cornerRadius(5)
                            }
                            if !e.root.isEmpty {
                                Text("词根: \(e.root)").font(.system(size: 11)).foregroundColor(.orange)
                            }
                            Spacer()
                            Button("朗读") { hub.speak(e.word) }.buttonStyle(.bordered)
                            Button("加入闪卡 & FSRS") {
                                hub.addSrsCard(front: e.word, back: e.definitions.joined(separator: "；"), example: e.examples.first ?? "")
                                EarthOneLanguageCenterStore.shared.newWord = e.word
                                EarthOneLanguageCenterStore.shared.newDefinition = e.definitions.joined(separator: "；")
                                Task { await EarthOneLanguageCenterStore.shared.saveNewWord() }
                            }.buttonStyle(.borderedProminent)
                        }
                        ForEach(e.definitions, id: \.self) { d in
                            Text("• \(d)").font(.system(size: 13.5)).foregroundColor(p.primaryText).textSelection(.enabled)
                        }
                        if !e.examples.isEmpty {
                            Text("例句").font(.system(size: 12, weight: .semibold)).foregroundColor(p.secondaryText).padding(.top, 4)
                            ForEach(e.examples, id: \.self) { ex in
                                Text("  \(ex)").font(.system(size: 12.5)).foregroundColor(p.primaryText.opacity(0.9))
                            }
                        }
                        if !e.collocations.isEmpty {
                            Text("常用搭配：\(e.collocations.joined(separator: " · "))")
                                .font(.system(size: 12)).foregroundColor(p.secondaryText)
                        }
                    }
                    .padding(14).background(p.surfaceElevated).cornerRadius(12)
                }
            }
            .padding(16)
        }
    }

    // MARK: - 6. Smart SRS Flashcards View
    private func flashcardsView(_ p: EarthOnePalette) -> some View {
        let activeDeck = hub.srsShowAllMode ? hub.srsCards : hub.dueSrsCards
        return ScrollView {
            VStack(spacing: 14) {
                HStack {
                    Picker("队列", selection: $hub.srsShowAllMode) {
                        Text("今日到期 (\(hub.dueSrsCards.count))").tag(false)
                        Text("全部词卡 (\(hub.srsCards.count))").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .frame(width: 260)
                    Spacer()
                }
                if !activeDeck.isEmpty {
                    let card = activeDeck[hub.srsCurrentIndex % activeDeck.count]
                    VStack(spacing: 14) {
                        HStack {
                            Text("卡片 \(hub.srsCurrentIndex % activeDeck.count + 1) / \(activeDeck.count) · 待复习 \(hub.dueSrsCards.count)")
                                .font(.system(size: 12)).foregroundColor(p.secondaryText)
                            Spacer()
                            Button("朗读") { hub.speak(card.front, langCode: card.language == "ar" ? "ar-SA" : "en-US") }.buttonStyle(.bordered)
                        }
                        VStack(spacing: 10) {
                            Text(card.front).font(.system(size: 28, weight: .bold)).foregroundColor(p.primaryText).multilineTextAlignment(.center)
                            if !card.phonetic.isEmpty { Text(card.phonetic).font(.system(size: 13)).foregroundColor(p.secondaryText) }
                            if hub.srsFlipped {
                                Divider().opacity(0.3)
                                Text(card.back).font(.system(size: 16, weight: .medium)).foregroundColor(p.accent).multilineTextAlignment(.center)
                                if !card.example.isEmpty {
                                    Text(card.example).font(.system(size: 13)).foregroundColor(p.secondaryText)
                                }
                            }
                        }
                        .frame(maxWidth: .infinity, minHeight: 170)
                        .padding(20)
                        .background(p.surfaceElevated)
                        .cornerRadius(14)
                        .onTapGesture { hub.srsFlipped.toggle() }

                        if !hub.srsFlipped {
                            Button("显示释义（点击卡片也可翻面）") { hub.srsFlipped = true }
                                .buttonStyle(.borderedProminent)
                        } else {
                            HStack(spacing: 10) {
                                Button("重来 (Again)") { hub.rateSrsCard(cardId: card.id, rating: 1) }.tint(.red).buttonStyle(.borderedProminent)
                                Button("困难 (Hard)") { hub.rateSrsCard(cardId: card.id, rating: 2) }.tint(.orange).buttonStyle(.borderedProminent)
                                Button("良好 (Good)") { hub.rateSrsCard(cardId: card.id, rating: 3) }.tint(.blue).buttonStyle(.borderedProminent)
                                Button("简单 (Easy)") { hub.rateSrsCard(cardId: card.id, rating: 4) }.tint(.green).buttonStyle(.borderedProminent)
                            }
                        }
                    }
                    .padding(14).background(p.surface.opacity(0.6)).cornerRadius(14)
                }

                // Add custom card
                VStack(alignment: .leading, spacing: 8) {
                    Text("新增自定义词卡").font(.system(size: 13, weight: .semibold))
                    HStack {
                        TextField("正面（单词/短语）", text: $hub.newCardFront).textFieldStyle(.roundedBorder)
                        TextField("背面（中文释义）", text: $hub.newCardBack).textFieldStyle(.roundedBorder)
                        TextField("例句（可选）", text: $hub.newCardExample).textFieldStyle(.roundedBorder)
                        Button("添加") {
                            hub.addSrsCard(front: hub.newCardFront, back: hub.newCardBack, example: hub.newCardExample)
                            hub.newCardFront = ""; hub.newCardBack = ""; hub.newCardExample = ""
                        }.buttonStyle(.borderedProminent)
                    }
                }
                .padding(12).background(p.surfaceElevated).cornerRadius(10)
            }
            .padding(16)
        }
    }

    // MARK: - 7. English Engine View
    private func englishEngineView(_ p: EarthOnePalette) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("英语精研工作室（精读 + AI 导师）").font(.system(size: 15, weight: .semibold))
                HStack(spacing: 8) {
                    TextField("阅读主题，如 Technology & AI / Finance", text: $hub.englishTopic).textFieldStyle(.roundedBorder)
                    Button(hub.englishBusy ? "生成中…" : "生成精读文章") { hub.loadEnglishReading() }
                        .buttonStyle(.borderedProminent).disabled(hub.englishBusy)
                }
                if !hub.englishReadingText.isEmpty {
                    Text(hub.englishReadingText).font(.system(size: 13.5)).textSelection(.enabled)
                        .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(p.surfaceElevated).cornerRadius(10)
                }
                Divider().opacity(0.25)
                HStack(spacing: 8) {
                    TextField("向英语精研导师提问（润色/语法/地道表达）", text: $hub.englishPrompt).textFieldStyle(.roundedBorder)
                        .onSubmit { hub.askEnglishTutor() }
                    Button("提问") { hub.askEnglishTutor() }.buttonStyle(.borderedProminent).disabled(hub.englishBusy)
                }
                if !hub.englishTutorReply.isEmpty {
                    Text(hub.englishTutorReply).font(.system(size: 13)).textSelection(.enabled)
                        .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(p.surfaceElevated).cornerRadius(10)
                }
            }
            .padding(16)
        }
    }

    // MARK: - 8. Multi-language Immersion Courses View (Gamified 7-Lang Challenges + AI Custom Lesson)
    private func duolingoView(_ p: EarthOnePalette) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                NativeGamifiedCourseView(palette: p) { text, locale in
                    hub.speak(text, langCode: locale)
                }

                Divider().opacity(0.3)

                Text("AI 定制情景闯关课").font(.system(size: 14, weight: .semibold)).foregroundColor(p.primaryText)
                HStack(spacing: 10) {
                    Picker("语种", selection: $hub.courseLang) {
                        Text("阿拉伯语 AR").tag("ar")
                        Text("英语 EN").tag("en")
                        Text("日语 JA").tag("ja")
                        Text("韩语 KO").tag("ko")
                        Text("西班牙语 ES").tag("es")
                        Text("法语 FR").tag("fr")
                        Text("俄语 RU").tag("ru")
                    }.frame(width: 170)
                    Picker("等级", selection: $hub.courseLevel) {
                        Text("A1 入门").tag("A1 入门")
                        Text("A2 基础").tag("A2 基础")
                        Text("B1 进阶").tag("B1 进阶")
                        Text("B2 熟练").tag("B2 熟练")
                        Text("C1 精通").tag("C1 精通")
                    }.frame(width: 150)
                    Button(hub.courseBusy ? "备课中…" : "生成今日闯关课") { hub.generateCourseLesson() }
                        .buttonStyle(.borderedProminent).disabled(hub.courseBusy)
                }
                if !hub.courseLessonText.isEmpty {
                    Text(hub.courseLessonText).font(.system(size: 13.5)).textSelection(.enabled)
                        .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(p.surfaceElevated).cornerRadius(10)
                    HStack(spacing: 8) {
                        TextField("输入你的练习答案…", text: $hub.courseAnswer).textFieldStyle(.roundedBorder)
                            .onSubmit { hub.checkCourseAnswer() }
                        Button("提交批改") { hub.checkCourseAnswer() }.buttonStyle(.borderedProminent).disabled(hub.courseBusy)
                    }
                }
                if !hub.courseFeedback.isEmpty {
                    Text(hub.courseFeedback).font(.system(size: 13)).textSelection(.enabled)
                        .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(Color.green.opacity(0.1)).cornerRadius(10)
                }
            }
            .padding(16)
        }
    }

    // MARK: - 9. ONE ULI Knowledge & Daily Language News Feed
    private func uliKnowledgeView(_ p: EarthOnePalette) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                // Daily Bilingual News Briefing
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Image(systemName: "newspaper.fill").foregroundColor(p.accent)
                        Text("今日双语资讯精读简报（\(hub.targetLang == "ar" ? "阿语" : "英语")）")
                            .font(.system(size: 14, weight: .semibold)).foregroundColor(p.primaryText)
                        Spacer()
                    }
                    HStack(spacing: 8) {
                        TextField("资讯主题，例如 中东科技与生活 / 全球财经", text: $hub.newsTopic).textFieldStyle(.roundedBorder)
                        Button(hub.uliBusy ? "抓取生成中…" : "生成今日资讯") { hub.fetchLanguageNewsBriefing() }
                            .buttonStyle(.borderedProminent).disabled(hub.uliBusy)
                    }
                    if !hub.newsBriefingText.isEmpty {
                        Text(hub.newsBriefingText).font(.system(size: 13)).textSelection(.enabled)
                            .padding(12).frame(maxWidth: .infinity, alignment: .leading).background(p.surfaceElevated).cornerRadius(10)
                    }
                }
                .padding(12).background(p.surface.opacity(0.6)).cornerRadius(12)

                // ULI Instant Translate
                VStack(alignment: .leading, spacing: 8) {
                    Text("ONE ULI 引擎直译测试（/api/uli/translate）").font(.system(size: 13, weight: .semibold))
                    HStack {
                        TextField("输入待翻译内容…", text: $hub.uliTranslateInput).textFieldStyle(.roundedBorder)
                        Button("直译") { hub.runUliTranslate() }.buttonStyle(.borderedProminent)
                    }
                    if !hub.uliTranslateOutput.isEmpty {
                        Text(hub.uliTranslateOutput).font(.system(size: 12.5)).textSelection(.enabled)
                            .padding(10).frame(maxWidth: .infinity, alignment: .leading).background(p.surfaceElevated).cornerRadius(8)
                    }
                }
                .padding(12).background(p.surface.opacity(0.6)).cornerRadius(12)

                // ULI Knowledge Base (/api/uli/knowledge)
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("语言知识库（/api/uli/knowledge）").font(.system(size: 13, weight: .semibold))
                        Spacer()
                        Button("刷新状态与知识库") { hub.loadUliStatusAndKnowledge() }.buttonStyle(.bordered)
                    }
                    HStack {
                        TextField("词条/表达", text: $hub.uliNewTerm).textFieldStyle(.roundedBorder)
                        TextField("释义/用法", text: $hub.uliNewMeaning).textFieldStyle(.roundedBorder)
                        TextField("备注", text: $hub.uliNewNote).textFieldStyle(.roundedBorder)
                        Button("提交词条") { hub.proposeUliKnowledge() }.buttonStyle(.borderedProminent)
                    }
                    if !hub.uliKnowledgeItems.isEmpty {
                        ForEach(Array(hub.uliKnowledgeItems.prefix(30).enumerated()), id: \.offset) { _, item in
                            let src = (item["sourceTerm"] as? String) ?? (item["term"] as? String) ?? ""
                            let tgt = (item["targetTerm"] as? String) ?? (item["meaning"] as? String) ?? ""
                            let msa = (item["msaEquivalent"] as? String) ?? ""
                            Text(msa.isEmpty ? "• \(src) — \(tgt)" : "• \(src) — \(tgt)  [MSA: \(msa)]")
                                .font(.system(size: 12)).foregroundColor(p.primaryText)
                        }
                    } else if !hub.uliStatusText.isEmpty {
                        Text(hub.uliStatusText).font(.system(size: 11)).foregroundColor(p.secondaryText).lineLimit(6)
                    }
                }
                .padding(12).background(p.surface.opacity(0.6)).cornerRadius(12)
            }
            .padding(16)
        }
        .onAppear { if hub.uliStatusText.isEmpty { hub.loadUliStatusAndKnowledge() } }
    }

    private func hubStatCard(_ title: String, _ value: String, _ icon: String, _ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                Image(systemName: icon)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundColor(p.champagneGold)
                Text(title)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundColor(p.secondaryText)
            }
            Text(value)
                .font(.system(size: 26, weight: .semibold, design: .serif))
                .foregroundColor(p.primaryText)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 15, style: .continuous)
                .stroke(
                    LinearGradient(
                        colors: [p.glassHighlight, p.border],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    ),
                    lineWidth: 0.85
                )
        )
        .shadow(color: p.shadowColor.opacity(0.75), radius: 10, y: 4)
    }
}
