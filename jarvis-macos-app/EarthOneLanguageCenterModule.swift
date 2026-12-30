import Foundation
import SwiftUI
import AppKit

// MARK: - Complete ONE Language Intelligence Module (1:1 Parity with src/components/learning/intel/* & server/languageIntel/routes.ts)

enum LanguageIntelView: String, CaseIterable, Identifiable {
    case home = "home"
    case placement = "placement"
    case path = "path"
    case listening = "listening"
    case reading = "reading"
    case writing = "writing"
    case pronunciation = "pronunciation"
    case grammar = "grammar"
    case vocabulary = "vocabulary"
    case review = "review"
    case archive = "archive"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .home: return "学习概览"
        case .placement: return "定级测试"
        case .path: return "学习路径"
        case .listening: return "听力训练"
        case .reading: return "阅读训练"
        case .writing: return "写作训练"
        case .pronunciation: return "发音与导师"
        case .grammar: return "语法系统"
        case .vocabulary: return "词汇记忆"
        case .review: return "今日复习"
        case .archive: return "学习档案"
        }
    }
    var icon: String {
        switch self {
        case .home: return "house"
        case .placement: return "checklist"
        case .path: return "map"
        case .listening: return "headphones"
        case .reading: return "book.pages"
        case .writing: return "square.and.pencil"
        case .pronunciation: return "waveform"
        case .grammar: return "text.book.closed"
        case .vocabulary: return "rectangle.stack"
        case .review: return "arrow.triangle.2.circlepath"
        case .archive: return "chart.bar"
        }
    }
}

struct LangIntelSkillScore: Identifiable {
    let key: String
    let label: String
    let value: Int
    var id: String { key }
}

struct LangIntelTaskItem: Identifiable {
    let id: String
    let title: String
    let subtitle: String
    let kind: String
    var completed: Bool
}

struct LangIntelSentence: Identifiable {
    let id = UUID().uuidString
    let text: String
    let translation: String
    let transliteration: String
}

struct LangIntelMaterial: Identifiable {
    let id: String
    let title: String
    let level: String
    let sentences: [LangIntelSentence]
}

struct LangIntelVocabCard: Identifiable {
    let id: String
    let word: String
    let pos: String
    let definition: String
    let pronunciation: String
    let root: String
    let masteryState: String
    let example: String
    let isRTL: Bool
    let previewAgain: String
    let previewHard: String
    let previewGood: String
    let previewEasy: String
}

struct LangIntelErrorItem: Identifiable {
    let id: String
    let skill: String
    let original: String
    let corrected: String
    let explanation: String
}

struct LangIntelGrammarTopic: Identifiable {
    let id: String
    let title: String
    let register: String
    let level: String
    let summary: String
}

struct LangIntelWritingRecord: Identifiable {
    let id: String
    let kind: String
    let originalText: String
    let revisedText: String
    let createdAt: String
}

struct LangIntelAssessmentRecord: Identifiable {
    let id: String
    let kind: String
    let createdAt: String
    let summary: String
}

struct LangIntelPlacementQuestion: Identifiable {
    let id: String
    let prompt: String
    let options: [String]
}

// MARK: - Complete Store

@MainActor
final class EarthOneLanguageCenterStore: ObservableObject {
    static let shared = EarthOneLanguageCenterStore()

    @Published var view: LanguageIntelView = .home
    @Published var targetLang: String = "ar" // Backend strictly uses `lang` ("ar" | "en")
    @Published var statusMessage: String = ""
    @Published var isLoading: Bool = false

    // Profile & Quotas
    @Published var hasProfile: Bool = false
    @Published var levelLabel: String = "未定级"
    @Published var dailyGoalMinutes: Int = 20
    @Published var vocabDueCount: Int = 0
    @Published var errorDueCount: Int = 0
    @Published var totalVocabCount: Int = 0
    @Published var streakDays: Int = 0
    @Published var skillScores: [LangIntelSkillScore] = [
        .init(key: "listening", label: "听力", value: 0),
        .init(key: "reading", label: "阅读", value: 0),
        .init(key: "writing", label: "写作", value: 0),
        .init(key: "speaking", label: "口语", value: 0),
        .init(key: "grammar", label: "语法", value: 0),
        .init(key: "vocabulary", label: "词汇", value: 0),
        .init(key: "pronunciation", label: "发音", value: 0)
    ]
    @Published var tasks: [LangIntelTaskItem] = []

    // Path
    @Published var pathSummary: String = ""
    @Published var pathSteps: [String] = []
    @Published var pathBusy: Bool = false

    // Placement
    @Published var placementSessionId: String = ""
    @Published var placementQuestions: [LangIntelPlacementQuestion] = []
    @Published var placementAnswers: [String: Int] = [:]
    @Published var placementResult: String = ""
    @Published var placementBusy: Bool = false

    // Listening & Dictation
    @Published var listeningMaterials: [LangIntelMaterial] = []
    @Published var activeListening: LangIntelMaterial? = nil
    @Published var listeningTopic: String = ""
    @Published var dictationInput: String = ""
    @Published var dictationFeedback: String = ""
    @Published var listeningBusy: Bool = false

    // Reading & Analyze
    @Published var readingTopic: String = ""
    @Published var activeReading: LangIntelMaterial? = nil
    @Published var analyzeQuery: String = ""
    @Published var analyzeResult: String = ""
    @Published var readingBusy: Bool = false

    // Writing
    @Published var writingKind: String = "paragraph"
    @Published var writingInput: String = ""
    @Published var writingFeedback: String = ""
    @Published var writingRevised: String = ""
    @Published var writingRecords: [LangIntelWritingRecord] = []
    @Published var writingBusy: Bool = false

    // Pronunciation & AI Teacher
    @Published var pronTargetText: String = "السلام عليكم ورحمة الله وبركاته"
    @Published var pronSpokenText: String = ""
    @Published var pronFeedback: String = ""
    @Published var pronBusy: Bool = false
    @Published var teacherPrompt: String = ""
    @Published var teacherReply: String = ""
    @Published var teacherBusy: Bool = false

    // Grammar
    @Published var grammarTopics: [LangIntelGrammarTopic] = []
    @Published var grammarExplainText: String = ""
    @Published var grammarExerciseText: String = ""
    @Published var grammarBusy: Bool = false

    // Vocabulary (FSRS-5)
    @Published var dueCards: [LangIntelVocabCard] = []
    @Published var allCards: [LangIntelVocabCard] = []
    @Published var newWord: String = ""
    @Published var newDefinition: String = ""

    // Today Review Queue (Vocab + Errors)
    @Published var dueErrors: [LangIntelErrorItem] = []

    // Archive / Assessment Overview
    @Published var assessments: [LangIntelAssessmentRecord] = []

    private init() {
        Task { await refreshAll() }
    }

    private func requestJSON(path: String, method: String = "GET", jsonBody: [String: Any]? = nil) async -> (Int, Data)? {
        let base = EarthOneAppStore.shared.baseURL
        guard let url = URL(string: "\(base)\(path)") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 20
        req.httpShouldHandleCookies = true
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue(base, forHTTPHeaderField: "Origin")
        req.setValue("\(base)/", forHTTPHeaderField: "Referer")
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token"); if !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body = jsonBody {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            return ((resp as? HTTPURLResponse)?.statusCode ?? 0, data)
        } catch {
            return nil
        }
    }

    func switchLanguage(_ code: String) {
        guard code != targetLang else { return }
        targetLang = code
        pronTargetText = code == "ar" ? "السلام عليكم ورحمة الله وبركاته" : "Practice makes progress every single day."
        Task { await refreshAll() }
    }

    func refreshAll() async {
        isLoading = true
        defer { isLoading = false }
        let lang = targetLang
        async let a: Void = loadProfile(lang)
        async let b: Void = loadReviewCounts(lang)
        async let c: Void = loadTodayTasks(lang)
        async let d: Void = loadPath(lang)
        async let e: Void = loadVocab(lang)
        async let f: Void = loadReviewQueue(lang)
        async let g: Void = loadGrammarTopics(lang)
        async let h: Void = loadListeningMaterials(lang)
        async let i: Void = loadWritingRecords(lang)
        async let j: Void = loadAssessmentOverview(lang)
        _ = await (a, b, c, d, e, f, g, h, i, j)
    }

    func loadProfile(_ lang: String) async {
        guard let (code, data) = await requestJSON(path: "/api/language-intel/profile?lang=\(lang)"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        let prof = (obj["profile"] as? [String: Any]) ?? obj
        if prof.isEmpty || (prof["internalLevel"] == nil && prof["level"] == nil && prof["cefrLevel"] == nil && prof["skillScores"] == nil) {
            hasProfile = false
            return
        }
        hasProfile = true
        levelLabel = (prof["internalLevel"] as? String) ?? (prof["level"] as? String) ?? (prof["cefrLevel"] as? String) ?? "学习中"
        dailyGoalMinutes = (prof["dailyGoalMinutes"] as? Int) ?? (prof["dailyMinutes"] as? Int) ?? 20
        streakDays = (prof["streakDays"] as? Int) ?? (prof["streak"] as? Int) ?? 0
        if let sc = (prof["skillScores"] as? [String: Any]) ?? (obj["skillScores"] as? [String: Any]) {
            skillScores = [
                .init(key: "listening", label: "听力", value: (sc["listening"] as? NSNumber)?.intValue ?? 0),
                .init(key: "reading", label: "阅读", value: (sc["reading"] as? NSNumber)?.intValue ?? 0),
                .init(key: "writing", label: "写作", value: (sc["writing"] as? NSNumber)?.intValue ?? 0),
                .init(key: "speaking", label: "口语", value: (sc["speaking"] as? NSNumber)?.intValue ?? 0),
                .init(key: "grammar", label: "语法", value: (sc["grammar"] as? NSNumber)?.intValue ?? 0),
                .init(key: "vocabulary", label: "词汇", value: (sc["vocabulary"] as? NSNumber)?.intValue ?? 0),
                .init(key: "pronunciation", label: "发音", value: (sc["pronunciation"] as? NSNumber)?.intValue ?? 0)
            ]
        }
    }

    func loadReviewCounts(_ lang: String) async {
        guard let (code, data) = await requestJSON(path: "/api/language-intel/review/counts?lang=\(lang)"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        let c = (obj["counts"] as? [String: Any]) ?? obj
        vocabDueCount = (c["vocabDue"] as? Int) ?? vocabDueCount
        errorDueCount = (c["errorDue"] as? Int) ?? errorDueCount
    }

    func loadTodayTasks(_ lang: String) async {
        guard let (code, data) = await requestJSON(path: "/api/language-intel/tasks/today?lang=\(lang)"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = (obj["tasks"] as? [[String: Any]]) ?? (obj["items"] as? [[String: Any]]) else { return }
        tasks = list.compactMap { row in
            guard let id = row["id"] as? String else { return nil }
            let title = (row["title"] as? String) ?? (row["label"] as? String) ?? "今日任务"
            let sub = (row["description"] as? String) ?? (row["detail"] as? String) ?? ""
            let kind = (row["kind"] as? String) ?? (row["skill"] as? String) ?? ""
            let done = (row["completed"] as? Bool) ?? ((row["status"] as? String) == "completed")
            return LangIntelTaskItem(id: id, title: title, subtitle: sub, kind: kind, completed: done)
        }
    }

    func completeTask(_ id: String) async {
        if let idx = tasks.firstIndex(where: { $0.id == id }) { tasks[idx].completed = true }
        _ = await requestJSON(path: "/api/language-intel/tasks/\(id)/complete", method: "POST", jsonBody: ["lang": targetLang])
        statusMessage = "已完成今日学习任务"
    }

    func loadPath(_ lang: String) async {
        guard let (code, data) = await requestJSON(path: "/api/language-intel/path?lang=\(lang)"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        let p = (obj["path"] as? [String: Any]) ?? obj
        pathSummary = (p["summary"] as? String) ?? (p["goal"] as? String) ?? ""
        if let stages = (p["stages"] as? [[String: Any]]) ?? (p["weeks"] as? [[String: Any]]) ?? (p["milestones"] as? [[String: Any]]) {
            pathSteps = stages.compactMap { st in
                let t = (st["title"] as? String) ?? (st["name"] as? String) ?? ""
                let f = (st["focus"] as? String) ?? (st["description"] as? String) ?? ""
                return t.isEmpty ? nil : (f.isEmpty ? t : "\(t)：\(f)")
            }
        }
    }

    func generatePath() async {
        pathBusy = true
        defer { pathBusy = false }
        if let (code, _) = await requestJSON(path: "/api/language-intel/path/generate", method: "POST", jsonBody: [
            "lang": targetLang,
            "dailyMinutes": dailyGoalMinutes
        ]), (200..<300).contains(code) {
            await loadPath(targetLang)
            statusMessage = "已生成个性化学习路径"
        } else {
            statusMessage = "学习路径生成失败，请先完成定级测试或检查登录"
        }
    }

    func startPlacement() async {
        placementBusy = true
        placementResult = ""
        defer { placementBusy = false }
        guard let (code, data) = await requestJSON(path: "/api/language-intel/placement/start", method: "POST", jsonBody: ["lang": targetLang]),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            statusMessage = "定级测试启动失败，请检查网络"
            return
        }
        let paper = (obj["paper"] as? [String: Any]) ?? (obj["test"] as? [String: Any]) ?? obj
        placementSessionId = (paper["id"] as? String) ?? (obj["sessionId"] as? String) ?? UUID().uuidString
        guard let qs = (paper["questions"] as? [[String: Any]]) ?? (obj["questions"] as? [[String: Any]]) else {
            statusMessage = "定级试卷解析失败，请重试"
            return
        }
        placementQuestions = qs.compactMap { q in
            guard let id = q["id"] as? String else { return nil }
            let pZh = (q["promptZh"] as? String) ?? ""
            let pTgt = (q["promptTarget"] as? String) ?? ""
            let fallback = (q["prompt"] as? String) ?? (q["question"] as? String) ?? ""
            let combined = [pZh, pTgt].filter { !$0.isEmpty }.joined(separator: "\n")
            let opts = (q["options"] as? [String]) ?? []
            return LangIntelPlacementQuestion(id: id, prompt: combined.isEmpty ? fallback : combined, options: opts)
        }
        placementAnswers.removeAll()
        statusMessage = "定级测试已开始，请作答后提交"
    }

    func submitPlacement() async {
        placementBusy = true
        defer { placementBusy = false }
        var answerMap: [String: String] = [:]
        for q in placementQuestions {
            let idx = placementAnswers[q.id] ?? 0
            answerMap[q.id] = idx < q.options.count ? q.options[idx] : "\(idx)"
        }
        if let (code, data) = await requestJSON(path: "/api/language-intel/placement/submit", method: "POST", jsonBody: [
            "lang": targetLang,
            "sessionId": placementSessionId,
            "paperId": placementSessionId,
            "answers": answerMap
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let result = (obj["result"] as? [String: Any]) ?? obj
            let lvl = (result["internalLevel"] as? String) ?? (result["level"] as? String) ?? (obj["level"] as? String) ?? (obj["estimatedLevel"] as? String) ?? "已评定"
            placementResult = "定级完成：\(lvl)"
            await loadProfile(targetLang)
            statusMessage = placementResult
        } else {
            statusMessage = "定级提交失败，请重试"
        }
    }

    func loadListeningMaterials(_ lang: String) async {
        guard let (code, data) = await requestJSON(path: "/api/language-intel/listening/materials?lang=\(lang)"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = (obj["materials"] as? [[String: Any]]) ?? (obj["items"] as? [[String: Any]]) else { return }
        listeningMaterials = list.compactMap { parseMaterial($0) }
        if activeListening == nil { activeListening = listeningMaterials.first }
    }

    func generateListening() async {
        listeningBusy = true
        defer { listeningBusy = false }
        let body: [String: Any] = ["lang": targetLang, "topic": listeningTopic.isEmpty ? "日常对话" : listeningTopic]
        if let (code, data) = await requestJSON(path: "/api/language-intel/listening/generate", method: "POST", jsonBody: body),
           (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let matObj = (obj["material"] as? [String: Any]) ?? (obj["item"] as? [String: Any]) {
            if let m = parseMaterial(matObj) {
                activeListening = m
                listeningMaterials.insert(m, at: 0)
                statusMessage = "已生成新的听力精听材料"
            }
        } else {
            statusMessage = "听力材料生成失败，请检查网络"
        }
    }

    func checkDictation() async {
        guard let mat = activeListening, !dictationInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        listeningBusy = true
        defer { listeningBusy = false }
        let target = mat.sentences.map(\.text).joined(separator: " ")
        if let (code, data) = await requestJSON(path: "/api/language-intel/listening/dictation", method: "POST", jsonBody: [
            "lang": targetLang,
            "materialId": mat.id,
            "dictation": dictationInput,
            "expected": target,
            "userText": dictationInput
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let score = (obj["score"] as? Int) ?? (obj["accuracy"] as? Int) ?? 0
            let fb = (obj["feedback"] as? String) ?? (obj["feedbackZh"] as? String) ?? ""
            dictationFeedback = "听写得分：\(score) 分 \(fb)"
        } else {
            dictationFeedback = "听写批改失败，请稍后重试"
        }
    }

    func generateReading() async {
        readingBusy = true
        defer { readingBusy = false }
        if let (code, data) = await requestJSON(path: "/api/language-intel/reading/generate", method: "POST", jsonBody: [
            "lang": targetLang,
            "topic": readingTopic.isEmpty ? "文化与生活" : readingTopic
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let matObj = (obj["material"] as? [String: Any]) ?? (obj["reading"] as? [String: Any]) ?? obj
            if let parsed = parseMaterial(matObj), !parsed.sentences.isEmpty {
                activeReading = parsed
            } else if let passage = (matObj["passage"] as? String) ?? (obj["passage"] as? String), !passage.isEmpty {
                let title = (matObj["title"] as? String) ?? (obj["title"] as? String) ?? "分级精读"
                let translit = (matObj["translit"] as? String) ?? (obj["translit"] as? String) ?? ""
                let transZh = (matObj["translationZh"] as? String) ?? (obj["translationZh"] as? String) ?? ""
                let lines = passage.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
                let sents = lines.enumerated().map { idx, line in
                    LangIntelSentence(
                        text: line,
                        translation: idx == 0 ? transZh : "",
                        transliteration: idx == 0 ? translit : ""
                    )
                }
                activeReading = LangIntelMaterial(id: UUID().uuidString, title: title, level: levelLabel, sentences: sents)
            }
            statusMessage = "已生成分层精读短文"
        } else {
            statusMessage = "阅读短文生成失败，请重试"
        }
    }

    func analyzeReadingText() async {
        let q = analyzeQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        readingBusy = true
        defer { readingBusy = false }
        if let (code, data) = await requestJSON(path: "/api/language-intel/reading/analyze", method: "POST", jsonBody: [
            "lang": targetLang,
            "text": q
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let tr = (obj["translationZh"] as? String) ?? (obj["translation"] as? String) ?? ""
            let exp = (obj["explanationZh"] as? String) ?? (obj["definition"] as? String) ?? ""
            let tl = (obj["translit"] as? String) ?? ""
            let dn = (obj["dialectNote"] as? String) ?? ""
            var parts: [String] = []
            if !tr.isEmpty { parts.append("中文释义：\(tr)") }
            if !tl.isEmpty { parts.append("音译：\(tl)") }
            if !exp.isEmpty { parts.append("解析：\(exp)") }
            if let gps = obj["grammarPoints"] as? [String], !gps.isEmpty {
                parts.append("语法要点：\n• " + gps.joined(separator: "\n• "))
            }
            if !dn.isEmpty { parts.append("方言提示：\(dn)") }
            analyzeResult = parts.isEmpty ? "已完成精析。" : parts.joined(separator: "\n")
        } else {
            analyzeResult = "精析失败，请重试"
        }
    }

    private func parseMaterial(_ row: [String: Any]) -> LangIntelMaterial? {
        let id = (row["id"] as? String) ?? UUID().uuidString
        let title = (row["title"] as? String) ?? "练习材料"
        let lvl = (row["level"] as? String) ?? ""
        let rawSents = (row["sentences"] as? [[String: Any]]) ?? []
        let sents = rawSents.compactMap { s -> LangIntelSentence? in
            let txt = (s["text"] as? String) ?? ""
            guard !txt.isEmpty else { return nil }
            return LangIntelSentence(
                text: txt,
                translation: (s["translation"] as? String) ?? "",
                transliteration: (s["transliteration"] as? String) ?? ""
            )
        }
        return LangIntelMaterial(id: id, title: title, level: lvl, sentences: sents)
    }

    func loadWritingRecords(_ lang: String) async {
        guard let (code, data) = await requestJSON(path: "/api/language-intel/writing/records?lang=\(lang)"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = (obj["records"] as? [[String: Any]]) ?? (obj["items"] as? [[String: Any]]) else { return }
        writingRecords = list.compactMap { r in
            guard let id = r["id"] as? String else { return nil }
            return LangIntelWritingRecord(
                id: id,
                kind: (r["kind"] as? String) ?? "paragraph",
                originalText: (r["originalText"] as? String) ?? "",
                revisedText: (r["revisedText"] as? String) ?? "",
                createdAt: String(((r["createdAt"] as? String) ?? "").prefix(16)).replacingOccurrences(of: "T", with: " ")
            )
        }
    }

    func checkWriting() async {
        let txt = writingInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !txt.isEmpty else { return }
        writingBusy = true
        defer { writingBusy = false }
        if let (code, data) = await requestJSON(path: "/api/language-intel/writing/check", method: "POST", jsonBody: [
            "lang": targetLang,
            "kind": writingKind,
            "text": txt
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let res = (obj["result"] as? [String: Any]) ?? obj
            var lines: [String] = []
            if let s = res["summary"] as? String, !s.isEmpty { lines.append(s) }
            if let fbStr = res["feedback"] as? String, !fbStr.isEmpty {
                lines.append(fbStr)
            } else if let fbObj = res["feedback"] as? [String: Any] {
                if let ov = (fbObj["overallZh"] as? String) ?? (fbObj["summaryZh"] as? String), !ov.isEmpty { lines.append(ov) }
                if let scores = fbObj["scores"] as? [String: Any] {
                    let scoreSummary = scores.map { "\($0.key): \($0.value)" }.sorted().joined(separator: " · ")
                    if !scoreSummary.isEmpty { lines.append("维度评分：\(scoreSummary)") }
                }
                if let issues = fbObj["issues"] as? [[String: Any]], !issues.isEmpty {
                    let issText = issues.prefix(6).compactMap { row -> String? in
                        let orig = (row["original"] as? String) ?? ""
                        let sug = (row["suggestion"] as? String) ?? (row["corrected"] as? String) ?? ""
                        let reason = (row["reasonZh"] as? String) ?? (row["explanationZh"] as? String) ?? ""
                        return "• \(orig) → \(sug) \(reason)"
                    }
                    lines.append(contentsOf: issText)
                }
            }
            writingFeedback = lines.isEmpty ? "已完成逐句精批。" : lines.joined(separator: "\n")
            writingRevised = (res["revisedText"] as? String) ?? ((res["feedback"] as? [String: Any])?["revisedText"] as? String) ?? ""
            await loadWritingRecords(targetLang)
        } else {
            writingFeedback = "写作批改失败，请检查网络或登录"
        }
    }

    func checkPronunciation() async {
        guard !pronTargetText.isEmpty, !pronSpokenText.isEmpty else { return }
        pronBusy = true
        defer { pronBusy = false }
        if let (code, data) = await requestJSON(path: "/api/language-intel/pronunciation/check", method: "POST", jsonBody: [
            "lang": targetLang,
            "targetText": pronTargetText,
            "recognizedText": pronSpokenText
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let score = (obj["matchScore"] as? Int) ?? (obj["score"] as? Int) ?? 0
            let sug = (obj["suggestionZh"] as? String) ?? (obj["feedback"] as? String) ?? ""
            let tips = (obj["tipsZh"] as? [String])?.joined(separator: "；") ?? ""
            let missing = (obj["missingWords"] as? [String]) ?? []
            var parts = ["识别匹配度：\(score)%"]
            if !sug.isEmpty { parts.append(sug) }
            if !tips.isEmpty { parts.append("提示：\(tips)") }
            if !missing.isEmpty { parts.append("漏读词：\(missing.joined(separator: "、"))") }
            pronFeedback = parts.joined(separator: "\n")
        } else {
            pronFeedback = "发音校对失败，请重试"
        }
    }

    func askTeacher() async {
        let q = teacherPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        teacherBusy = true
        defer { teacherBusy = false }
        if let (code, data) = await requestJSON(path: "/api/language-intel/teacher/explain", method: "POST", jsonBody: [
            "lang": targetLang,
            "question": q,
            "text": q
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            var parts: [String] = []
            if let title = obj["titleZh"] as? String, !title.isEmpty { parts.append("【\(title)】") }
            if let exp = (obj["explanationZh"] as? String) ?? (obj["explanation"] as? String) ?? (obj["reply"] as? String) ?? (obj["answer"] as? String), !exp.isEmpty {
                parts.append(exp)
            }
            if let kps = obj["keyPointsZh"] as? [String], !kps.isEmpty {
                parts.append("要点：\n• " + kps.joined(separator: "\n• "))
            }
            if let dn = obj["dialectNote"] as? String, !dn.isEmpty {
                parts.append("方言提示：\(dn)")
            }
            teacherReply = parts.isEmpty ? "已完成讲解。" : parts.joined(separator: "\n\n")
        } else {
            teacherReply = "暂未连上 AI 导师，请检查网络"
        }
    }

    func loadGrammarTopics(_ lang: String) async {
        guard let (code, data) = await requestJSON(path: "/api/language-intel/grammar/topics?lang=\(lang)"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = (obj["topics"] as? [[String: Any]]) ?? (obj["items"] as? [[String: Any]]) else { return }
        grammarTopics = list.compactMap { row in
            guard let id = row["id"] as? String else { return nil }
            let tZh = (row["titleZh"] as? String) ?? (row["title"] as? String) ?? id
            let tTgt = (row["titleTarget"] as? String) ?? ""
            let fullTitle = tTgt.isEmpty ? tZh : "\(tZh) · \(tTgt)"
            return LangIntelGrammarTopic(
                id: id,
                title: fullTitle,
                register: (row["register"] as? String) ?? "MSA / 口语",
                level: (row["level"] as? String) ?? "",
                summary: (row["summaryZh"] as? String) ?? (row["summary"] as? String) ?? (row["msaNoteZh"] as? String) ?? ""
            )
        }
    }

    func explainGrammar(_ topic: LangIntelGrammarTopic) async {
        grammarBusy = true
        grammarExerciseText = ""
        defer { grammarBusy = false }
        if let (code, data) = await requestJSON(path: "/api/language-intel/grammar/explain", method: "POST", jsonBody: [
            "lang": targetLang,
            "topicId": topic.id,
            "topic": topic.title
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let res = (obj["result"] as? [String: Any]) ?? obj
            grammarExplainText = (res["explanationZh"] as? String) ?? (res["explanation"] as? String) ?? topic.summary
        } else {
            grammarExplainText = "语法讲解加载失败"
        }
    }

    func generateGrammarExercise(_ topic: LangIntelGrammarTopic) async {
        grammarBusy = true
        defer { grammarBusy = false }
        if let (code, data) = await requestJSON(path: "/api/language-intel/grammar/exercise", method: "POST", jsonBody: [
            "lang": targetLang,
            "topicId": topic.id,
            "topic": topic.title
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let qs = (obj["exercises"] as? [[String: Any]]) ?? (obj["questions"] as? [[String: Any]]) {
            grammarExerciseText = qs.enumerated().map { idx, q in
                let p = (q["promptZh"] as? String) ?? (q["promptTarget"] as? String) ?? (q["prompt"] as? String) ?? ""
                let opts = (q["options"] as? [String])?.joined(separator: "  /  ") ?? ""
                return "\(idx + 1). \(p)\n   \(opts)"
            }.joined(separator: "\n\n")
        } else {
            grammarExerciseText = "练习生成失败"
        }
    }

    func loadVocab(_ lang: String) async {
        if let (code, data) = await requestJSON(path: "/api/language-intel/vocabulary/due?lang=\(lang)"),
           (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let list = (obj["cards"] as? [[String: Any]]) ?? (obj["items"] as? [[String: Any]]) {
            dueCards = parseVocab(list)
            vocabDueCount = dueCards.count
        }
        if let (code, data) = await requestJSON(path: "/api/language-intel/vocabulary/list?lang=\(lang)"),
           (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let list = (obj["cards"] as? [[String: Any]]) ?? (obj["items"] as? [[String: Any]]) {
            allCards = parseVocab(list)
            totalVocabCount = allCards.count
        }
    }

    private func parseVocab(_ list: [[String: Any]]) -> [LangIntelVocabCard] {
        list.compactMap { row in
            guard let id = row["id"] as? String,
                  let w = (row["word"] as? String) ?? (row["term"] as? String), !w.isEmpty else { return nil }
            let preview = row["preview"] as? [String: Any]
            func plabel(_ k: String) -> String {
                ((preview?[k] as? [String: Any])?["label"] as? String) ?? ""
            }
            var exStr = ""
            if let exArr = row["examples"] as? [[String: Any]], let first = exArr.first {
                exStr = (first["target"] as? String) ?? ""
            } else if let exStrs = row["examples"] as? [String], let first = exStrs.first {
                exStr = first
            }
            return LangIntelVocabCard(
                id: id,
                word: w,
                pos: (row["pos"] as? String) ?? "",
                definition: (row["definition"] as? String) ?? (row["translation"] as? String) ?? "",
                pronunciation: (row["pronunciation"] as? String) ?? "",
                root: (row["root"] as? String) ?? "",
                masteryState: (row["masteryState"] as? String) ?? "new",
                example: exStr,
                isRTL: w.unicodeScalars.contains { (0x0600...0x06FF).contains($0.value) },
                previewAgain: plabel("again"),
                previewHard: plabel("hard"),
                previewGood: plabel("good"),
                previewEasy: plabel("easy")
            )
        }
    }

    func saveNewWord() async {
        let w = newWord.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !w.isEmpty else { return }
        let d = newDefinition.trimmingCharacters(in: .whitespacesAndNewlines)
        newWord = ""
        newDefinition = ""
        if let (code, _) = await requestJSON(path: "/api/language-intel/vocabulary/save", method: "POST", jsonBody: [
            "lang": targetLang,
            "word": w,
            "definition": d
        ]), (200..<300).contains(code) {
            statusMessage = "已加入 FSRS-5 词库：\(w)"
            await loadVocab(targetLang)
        } else {
            statusMessage = "保存失败，请检查登录状态"
        }
    }

    private static func ratingToFsrsQuality(_ rating: String) -> Int {
        switch rating.lowercased() {
        case "again": return 1
        case "hard": return 3
        case "good": return 4
        case "easy": return 5
        default: return 4
        }
    }

    func reviewVocab(_ cardId: String, rating: String) async {
        let quality = Self.ratingToFsrsQuality(rating)
        _ = await requestJSON(path: "/api/language-intel/vocabulary/review", method: "POST", jsonBody: [
            "lang": targetLang,
            "cardId": cardId,
            "quality": quality,
            "rating": rating
        ])
        dueCards.removeAll(where: { $0.id == cardId })
        vocabDueCount = dueCards.count
        statusMessage = "已更新 FSRS-5 间隔记忆曲线"
    }

    func deleteVocab(_ cardId: String) async {
        _ = await requestJSON(path: "/api/language-intel/vocabulary/\(cardId)", method: "DELETE")
        allCards.removeAll(where: { $0.id == cardId })
        dueCards.removeAll(where: { $0.id == cardId })
        totalVocabCount = allCards.count
    }

    func loadReviewQueue(_ lang: String) async {
        guard let (code, data) = await requestJSON(path: "/api/language-intel/review/today?lang=\(lang)"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        let queue = (obj["queue"] as? [String: Any]) ?? obj
        if let errs = (queue["errors"] as? [[String: Any]]) ?? (obj["errors"] as? [[String: Any]]) {
            dueErrors = errs.compactMap { e in
                guard let id = e["id"] as? String else { return nil }
                return LangIntelErrorItem(
                    id: id,
                    skill: (e["skill"] as? String) ?? "",
                    original: (e["original"] as? String) ?? "",
                    corrected: (e["corrected"] as? String) ?? "",
                    explanation: (e["explanationZh"] as? String) ?? (e["explanation"] as? String) ?? ""
                )
            }
            errorDueCount = dueErrors.count
        }
    }

    func reviewError(_ errorId: String, rating: String) async {
        let quality = Self.ratingToFsrsQuality(rating)
        _ = await requestJSON(path: "/api/language-intel/review/error", method: "POST", jsonBody: [
            "lang": targetLang,
            "errorId": errorId,
            "quality": quality,
            "rating": rating
        ])
        dueErrors.removeAll(where: { $0.id == errorId })
        errorDueCount = dueErrors.count
        statusMessage = "已记录错题复习结果"
    }

    func loadAssessmentOverview(_ lang: String) async {
        guard let (code, data) = await requestJSON(path: "/api/language-intel/assessment/overview?lang=\(lang)"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        let overview = (obj["overview"] as? [String: Any]) ?? obj
        guard let list = (overview["assessmentHistory"] as? [[String: Any]]) ?? (obj["records"] as? [[String: Any]]) ?? (obj["assessments"] as? [[String: Any]]) else { return }
        assessments = list.compactMap { r in
            guard let id = r["id"] as? String else { return nil }
            let kind = (r["kind"] as? String) ?? (r["type"] as? String) ?? "assessment"
            let date = String(((r["createdAt"] as? String) ?? "").prefix(16)).replacingOccurrences(of: "T", with: " ")
            let summary = (r["summaryZh"] as? String) ?? (r["level"] as? String) ?? "已归档能力快照"
            return LangIntelAssessmentRecord(id: id, kind: kind, createdAt: date, summary: summary)
        }
    }
}

// MARK: - Complete Quiet Heritage Native View (All 11 Views)

struct EarthOneLanguageCenterStudioView: View {
    @ObservedObject var store: EarthOneAppStore
    @StateObject private var lc = EarthOneLanguageCenterStore.shared

    var body: some View {
        let p = store.palette
        HStack(spacing: 0) {
            // Left Sub-Navigation Rail (All 11 views matching IntelView)
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Button { lc.switchLanguage("ar") } label: {
                        Text("阿语")
                            .font(.system(size: 11.5, weight: lc.targetLang == "ar" ? .semibold : .regular))
                            .foregroundStyle(lc.targetLang == "ar" ? p.primaryText : p.secondaryText)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 5)
                            .background(lc.targetLang == "ar" ? p.surfaceElevated : .clear, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    Button { lc.switchLanguage("en") } label: {
                        Text("英语")
                            .font(.system(size: 11.5, weight: lc.targetLang == "en" ? .semibold : .regular))
                            .foregroundStyle(lc.targetLang == "en" ? p.primaryText : p.secondaryText)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 5)
                            .background(lc.targetLang == "en" ? p.surfaceElevated : .clear, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
                .padding(3)
                .background(p.surface, in: Capsule())
                .padding(.bottom, 10)

                ForEach(LanguageIntelView.allCases) { item in
                    Button { lc.view = item } label: {
                        HStack(spacing: 9) {
                            Image(systemName: item.icon)
                                .font(.system(size: 12))
                                .frame(width: 16)
                            Text(item.label)
                                .font(.system(size: 12.5, weight: lc.view == item ? .semibold : .regular))
                            Spacer()
                            if item == .vocabulary && lc.vocabDueCount > 0 {
                                Text("\(lc.vocabDueCount)")
                                    .font(.system(size: 10, weight: .semibold))
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 6).padding(.vertical, 1.5)
                                    .background(p.accent, in: Capsule())
                            } else if item == .review && (lc.vocabDueCount + lc.errorDueCount) > 0 {
                                Text("\(lc.vocabDueCount + lc.errorDueCount)")
                                    .font(.system(size: 10, weight: .semibold))
                                    .foregroundStyle(p.accent)
                            }
                        }
                        .foregroundStyle(lc.view == item ? p.primaryText : p.secondaryText)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(lc.view == item ? p.surfaceElevated : .clear, in: RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                }
                Spacer()
                Button { Task { await lc.refreshAll() } } label: {
                    Label("同步云端", systemImage: "arrow.clockwise")
                        .font(.system(size: 11.5))
                        .foregroundStyle(p.secondaryText)
                        .padding(.horizontal, 10).padding(.vertical, 6)
                }
                .buttonStyle(.plain)
            }
            .padding(12)
            .frame(width: 174)
            .frame(maxHeight: .infinity)
            .background(p.surface.opacity(0.65))
            .overlay(Rectangle().frame(width: 1).foregroundStyle(p.border.opacity(0.55)), alignment: .trailing)

            // Main Content Canvas
            VStack(spacing: 0) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        switch lc.view {
                        case .home: homeView(p)
                        case .placement: placementView(p)
                        case .path: pathView(p)
                        case .listening: listeningView(p)
                        case .reading: readingView(p)
                        case .writing: writingView(p)
                        case .pronunciation: pronunciationView(p)
                        case .grammar: grammarView(p)
                        case .vocabulary: vocabularyView(p)
                        case .review: reviewView(p)
                        case .archive: archiveView(p)
                        }
                    }
                    .padding(30)
                    .frame(maxWidth: 840, alignment: .leading)
                    .frame(maxWidth: .infinity)
                }
                if !lc.statusMessage.isEmpty {
                    Text(lc.statusMessage)
                        .font(.system(size: 11.5))
                        .foregroundStyle(p.secondaryText)
                        .padding(.vertical, 6)
                }
            }
        }
    }

    // 1. Home & Daily Quotas + 7-Dim Skill Bars
    private func homeView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            HStack {
                VStack(alignment: .leading, spacing: 4) {
                    Text("语言中心 · \(lc.targetLang == "ar" ? "阿拉伯语" : "英语")")
                        .font(.system(size: 28, weight: .bold, design: .serif))
                        .foregroundStyle(p.primaryText)
                    Text("内部等级：\(lc.levelLabel) · 每日目标 \(lc.dailyGoalMinutes) 分钟 · 连续学习 \(lc.streakDays) 天")
                        .font(.system(size: 12.5))
                        .foregroundStyle(p.secondaryText)
                }
                Spacer()
                if !lc.hasProfile {
                    Button("开始定级测试") { lc.view = .placement; Task { await lc.startPlacement() } }
                        .buttonStyle(.borderedProminent)
                }
            }

            HStack(spacing: 12) {
                quotaCard("待复习生词", "\(lc.vocabDueCount)", "FSRS-5 排期", p) { lc.view = .vocabulary }
                quotaCard("待复习错题", "\(lc.errorDueCount)", "错题清零", p) { lc.view = .review }
                quotaCard("累计词库", "\(lc.totalVocabCount)", "语境词卡", p) { lc.view = .vocabulary }
                quotaCard("今日计划", "\(lc.dailyGoalMinutes)m", "无额度限制 · 自由学", p) { lc.view = .path }
            }

            // 7-Dimension Skill Progress Bars
            VStack(alignment: .leading, spacing: 10) {
                Text("七维能力进展").font(.system(size: 14.5, weight: .semibold)).foregroundStyle(p.primaryText)
                ForEach(lc.skillScores) { s in
                    HStack(spacing: 12) {
                        Text(s.label).font(.system(size: 12)).foregroundStyle(p.secondaryText).frame(width: 36, alignment: .leading)
                        GeometryReader { geo in
                            ZStack(alignment: .leading) {
                                Capsule().fill(p.border.opacity(0.6)).frame(height: 5)
                                Capsule().fill(p.accent).frame(width: geo.size.width * CGFloat(max(0, min(100, s.value))) / 100.0, height: 5)
                            }
                        }
                        .frame(height: 5)
                        Text("\(s.value)").font(.system(size: 11.5, design: .monospaced)).foregroundStyle(p.secondaryText).frame(width: 28, alignment: .trailing)
                    }
                }
            }
            .padding(18)
            .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))

            // 7 Core Training Curriculum Directory
            VStack(alignment: .leading, spacing: 10) {
                Text("专项训练目录").font(.system(size: 14.5, weight: .semibold)).foregroundStyle(p.primaryText)
                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
                    dirCard("01", "听力训练", "精听辨音与听写批改", .listening, p)
                    dirCard("02", "阅读训练", "分层短文与逐句精读", .reading, p)
                    dirCard("03", "写作训练", "六大体裁与逐句批改", .writing, p)
                    dirCard("04", "发音与导师", "跟读校音与 AI 导师答疑", .pronunciation, p)
                    dirCard("05", "语法系统", "MSA/方言标注与练习", .grammar, p)
                    dirCard("06", "词汇记忆", "FSRS-5 间隔复现词卡", .vocabulary, p)
                    dirCard("07", "今日复习", "生词与错题统一清零", .review, p)
                }
            }
        }
    }

    private func quotaCard(_ title: String, _ value: String, _ sub: String, _ p: EarthOnePalette, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.system(size: 11.5)).foregroundStyle(p.secondaryText)
                Text(value).font(.system(size: 26, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
                Text(sub).font(.system(size: 10.5)).foregroundStyle(p.accent)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.border.opacity(0.6), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private func dirCard(_ no: String, _ title: String, _ sub: String, _ target: LanguageIntelView, _ p: EarthOnePalette) -> some View {
        Button { lc.view = target } label: {
            HStack(spacing: 12) {
                Text(no).font(.system(size: 12, weight: .semibold, design: .monospaced)).foregroundStyle(p.accent)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(p.primaryText)
                    Text(sub).font(.system(size: 11.5)).foregroundStyle(p.secondaryText)
                }
                Spacer()
                Image(systemName: "arrow.right").font(.system(size: 11)).foregroundStyle(p.secondaryText)
            }
            .padding(14)
            .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
    }

    // 2. Placement Test
    private func placementView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("入学定级测试").font(.system(size: 22, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
            HStack {
                Button(lc.placementBusy ? "加载中…" : "生成定级试卷") { Task { await lc.startPlacement() } }
                    .buttonStyle(.borderedProminent)
                if !lc.placementQuestions.isEmpty {
                    Button("提交评估") { Task { await lc.submitPlacement() } }.buttonStyle(.bordered)
                }
            }
            if !lc.placementResult.isEmpty {
                Text(lc.placementResult).font(.system(size: 15, weight: .semibold)).foregroundStyle(p.accent)
            }
            ForEach(lc.placementQuestions) { q in
                VStack(alignment: .leading, spacing: 8) {
                    Text(q.prompt).font(.system(size: 13.5, weight: .medium)).foregroundStyle(p.primaryText)
                    ForEach(Array(q.options.enumerated()), id: \.offset) { idx, opt in
                        Button { lc.placementAnswers[q.id] = idx } label: {
                            HStack {
                                Image(systemName: lc.placementAnswers[q.id] == idx ? "largecircle.fill.circle" : "circle")
                                Text(opt).font(.system(size: 12.5))
                                Spacer()
                            }
                            .foregroundStyle(p.primaryText)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(14)
                .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            }
        }
    }

    // 3. Learning Path
    private func pathView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("个性化学习路径").font(.system(size: 22, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
                Spacer()
                Button(lc.pathBusy ? "生成中…" : "生成 / 刷新路径") { Task { await lc.generatePath() } }
                    .buttonStyle(.borderedProminent)
            }
            if !lc.pathSummary.isEmpty {
                Text(lc.pathSummary).font(.system(size: 13.5)).foregroundStyle(p.secondaryText)
            }
            ForEach(Array(lc.pathSteps.enumerated()), id: \.offset) { idx, step in
                HStack(alignment: .top, spacing: 10) {
                    Text("\(idx + 1)").font(.system(size: 12, weight: .bold, design: .monospaced)).foregroundStyle(p.accent)
                    Text(step).font(.system(size: 13)).foregroundStyle(p.primaryText)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            }
            if lc.pathSteps.isEmpty {
                Text("暂无路径阶段，点击右上角「生成 / 刷新路径」即可按当前水平生成。")
                    .font(.system(size: 13)).foregroundStyle(p.secondaryText)
            }
        }
    }

    // 4. Listening & Dictation
    private func listeningView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("听力训练与听写批改").font(.system(size: 22, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
            HStack(spacing: 8) {
                TextField("主题（如：大学课堂 / 约旦机场）", text: $lc.listeningTopic).textFieldStyle(.roundedBorder)
                Button(lc.listeningBusy ? "生成中…" : "生成听力材料") { Task { await lc.generateListening() } }
                    .buttonStyle(.borderedProminent)
            }
            if let mat = lc.activeListening {
                VStack(alignment: .leading, spacing: 10) {
                    Text(mat.title).font(.system(size: 15, weight: .semibold)).foregroundStyle(p.primaryText)
                    ForEach(mat.sentences) { s in
                        HStack {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(s.text).font(.system(size: 15)).foregroundStyle(p.primaryText)
                                if !s.translation.isEmpty {
                                    Text(s.translation).font(.system(size: 12.5)).foregroundStyle(p.secondaryText)
                                }
                            }
                            Spacer()
                            Button {
                                EarthOneHumanVoiceEngine.shared.speak(text: s.text, languageCode: lc.targetLang == "ar" ? "ar-SA" : "en-US")
                            } label: { Image(systemName: "speaker.wave.2.fill") }
                            .buttonStyle(.plain)
                        }
                        .padding(12)
                        .background(p.surface, in: RoundedRectangle(cornerRadius: 10))
                    }
                    HStack(spacing: 8) {
                        TextField("输入听写内容…", text: $lc.dictationInput).textFieldStyle(.roundedBorder)
                        Button("批改听写") { Task { await lc.checkDictation() } }.buttonStyle(.bordered)
                    }
                    if !lc.dictationFeedback.isEmpty {
                        Text(lc.dictationFeedback).font(.system(size: 13)).foregroundStyle(p.accent)
                    }
                }
                .padding(16)
                .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
            }
        }
    }

    // 5. Reading & Sentence Analyzer
    private func readingView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("阅读训练与逐句精析").font(.system(size: 22, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
            HStack(spacing: 8) {
                TextField("阅读主题", text: $lc.readingTopic).textFieldStyle(.roundedBorder)
                Button(lc.readingBusy ? "生成中…" : "生成分层短文") { Task { await lc.generateReading() } }
                    .buttonStyle(.borderedProminent)
            }
            if let mat = lc.activeReading {
                VStack(alignment: .leading, spacing: 10) {
                    Text(mat.title).font(.system(size: 15, weight: .semibold)).foregroundStyle(p.primaryText)
                    ForEach(mat.sentences) { s in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(s.text).font(.system(size: 15)).foregroundStyle(p.primaryText).textSelection(.enabled)
                            if !s.translation.isEmpty {
                                Text(s.translation).font(.system(size: 12.5)).foregroundStyle(p.secondaryText)
                            }
                        }
                        .padding(10)
                        .background(p.surface, in: RoundedRectangle(cornerRadius: 8))
                    }
                }
                .padding(16)
                .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
            }
            HStack(spacing: 8) {
                TextField("粘贴难词或长句进行精析…", text: $lc.analyzeQuery).textFieldStyle(.roundedBorder)
                Button("精析") { Task { await lc.analyzeReadingText() } }.buttonStyle(.bordered)
            }
            if !lc.analyzeResult.isEmpty {
                Text(lc.analyzeResult).font(.system(size: 13)).foregroundStyle(p.primaryText).textSelection(.enabled)
                    .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            }
        }
    }

    // 6. Writing Tutor (6 Kinds)
    private func writingView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("写作训练与逐句精批").font(.system(size: 22, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
            HStack(spacing: 6) {
                ForEach([("sentence", "造句"), ("rewrite", "改写"), ("paragraph", "段落"), ("diary", "日记"), ("email", "邮件"), ("essay", "作文")], id: \.0) { k, label in
                    Button(label) { lc.writingKind = k }
                        .font(.system(size: 11.5, weight: lc.writingKind == k ? .semibold : .regular))
                        .padding(.horizontal, 10).padding(.vertical, 5)
                        .background(lc.writingKind == k ? p.accent.opacity(0.18) : p.surface, in: Capsule())
                        .buttonStyle(.plain)
                }
            }
            TextEditor(text: $lc.writingInput)
                .font(.system(size: 14))
                .frame(minHeight: 130)
                .padding(8)
                .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            Button(lc.writingBusy ? "批改中…" : "AI 精批") { Task { await lc.checkWriting() } }
                .buttonStyle(.borderedProminent)
            if !lc.writingFeedback.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text(lc.writingFeedback).font(.system(size: 13)).foregroundStyle(p.primaryText)
                    if !lc.writingRevised.isEmpty {
                        Text("润色版：\n\(lc.writingRevised)").font(.system(size: 13.5)).foregroundStyle(p.accent).textSelection(.enabled)
                    }
                }
                .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            }
        }
    }

    // 7. Pronunciation & AI Teacher
    private func pronunciationView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("发音跟读与 AI 导师").font(.system(size: 22, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    TextField("跟读目标句", text: $lc.pronTargetText).textFieldStyle(.roundedBorder)
                    Button("示范朗读") {
                        EarthOneHumanVoiceEngine.shared.speak(text: lc.pronTargetText, languageCode: lc.targetLang == "ar" ? "ar-SA" : "en-US")
                    }
                    .buttonStyle(.bordered)
                }
                HStack {
                    TextField("输入或听写你的跟读文本", text: $lc.pronSpokenText).textFieldStyle(.roundedBorder)
                    Button(lc.pronBusy ? "比对中…" : "匹配校音") { Task { await lc.checkPronunciation() } }.buttonStyle(.borderedProminent)
                }
                if !lc.pronFeedback.isEmpty {
                    Text(lc.pronFeedback).font(.system(size: 13)).foregroundStyle(p.accent)
                }
            }
            .padding(16).background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))

            VStack(alignment: .leading, spacing: 10) {
                Text("AI 导师答疑").font(.system(size: 15, weight: .semibold)).foregroundStyle(p.primaryText)
                HStack {
                    TextField("例：讲解阿语词根 ك ت ب 或时态变化", text: $lc.teacherPrompt)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit { Task { await lc.askTeacher() } }
                    Button(lc.teacherBusy ? "讲解中…" : "请教") { Task { await lc.askTeacher() } }.buttonStyle(.borderedProminent)
                    Button("AI 中心深剖") {
                        let q = lc.teacherPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
                        EarthOneCrossModuleBridge.deepDiveWordInAICenter(word: q.isEmpty ? "ك ت ب" : q)
                    }
                    .buttonStyle(.bordered)
                    .help("交由 AI 中心「阿拉伯语大师」分身进行全维度词根、语法与双语例句深剖")
                }
                if !lc.teacherReply.isEmpty {
                    Text(lc.teacherReply).font(.system(size: 13.5)).foregroundStyle(p.primaryText).lineSpacing(5).textSelection(.enabled)
                        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.surface, in: RoundedRectangle(cornerRadius: 10))
                }
            }
            .padding(16).background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
        }
    }

    // 8. Grammar System
    private func grammarView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("语法系统（MSA / 方言标注）").font(.system(size: 22, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
                ForEach(lc.grammarTopics) { topic in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(topic.title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(p.primaryText)
                            Spacer()
                            Text(topic.register).font(.system(size: 10)).foregroundStyle(p.accent)
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .background(p.accent.opacity(0.14), in: Capsule())
                        }
                        Text(topic.summary).font(.system(size: 11.5)).foregroundStyle(p.secondaryText).lineLimit(2)
                        HStack(spacing: 8) {
                            Button("精讲") { Task { await lc.explainGrammar(topic) } }.buttonStyle(.bordered)
                            Button("出题练习") { Task { await lc.generateGrammarExercise(topic) } }.buttonStyle(.bordered)
                        }
                    }
                    .padding(14).background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
                }
            }
            if !lc.grammarExplainText.isEmpty {
                Text(lc.grammarExplainText).font(.system(size: 13.5)).foregroundStyle(p.primaryText).lineSpacing(5).textSelection(.enabled)
                    .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            }
            if !lc.grammarExerciseText.isEmpty {
                Text("专项练习：\n\(lc.grammarExerciseText)").font(.system(size: 13)).foregroundStyle(p.primaryText).lineSpacing(5).textSelection(.enabled)
                    .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            }
        }
    }

    // 9. FSRS-5 Vocabulary Studio
    private func vocabularyView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("词汇记忆（FSRS-5 间隔复现）").font(.system(size: 22, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
            HStack(spacing: 8) {
                TextField("生词（如：مرحبا）", text: $lc.newWord).textFieldStyle(.roundedBorder)
                TextField("释义（如：你好）", text: $lc.newDefinition).textFieldStyle(.roundedBorder)
                Button("加入词库") { Task { await lc.saveNewWord() } }.buttonStyle(.borderedProminent)
            }
            if let card = lc.dueCards.first {
                VStack(spacing: 12) {
                    Text(card.word).font(.system(size: 38, weight: .medium)).foregroundStyle(p.primaryText)
                        .environment(\.layoutDirection, card.isRTL ? .rightToLeft : .leftToRight)
                    Text(card.definition).font(.system(size: 17)).foregroundStyle(p.accent)
                    if !card.root.isEmpty {
                        Text("词根：\(card.root)").font(.system(size: 12)).foregroundStyle(p.secondaryText)
                    }
                    if !card.example.isEmpty {
                        Text(card.example).font(.system(size: 13)).foregroundStyle(p.secondaryText)
                    }
                    HStack(spacing: 8) {
                        Button("忘了 \(card.previewAgain)") { Task { await lc.reviewVocab(card.id, rating: "again") } }.buttonStyle(.bordered)
                        Button("模糊 \(card.previewHard)") { Task { await lc.reviewVocab(card.id, rating: "hard") } }.buttonStyle(.bordered)
                        Button("记得 \(card.previewGood)") { Task { await lc.reviewVocab(card.id, rating: "good") } }.buttonStyle(.borderedProminent)
                        Button("秒答 \(card.previewEasy)") { Task { await lc.reviewVocab(card.id, rating: "easy") } }.buttonStyle(.bordered)
                    }
                }
                .padding(26).frame(maxWidth: .infinity)
                .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 16))
            }
            ForEach(lc.allCards.prefix(30)) { c in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(c.word).font(.system(size: 14.5, weight: .medium)).foregroundStyle(p.primaryText)
                        if !c.masteryState.isEmpty {
                            Text(c.masteryState).font(.system(size: 10.5)).foregroundStyle(p.accent)
                        }
                    }
                    Spacer()
                    Text(c.definition).font(.system(size: 13)).foregroundStyle(p.secondaryText)
                    Button { Task { await lc.deleteVocab(c.id) } } label: {
                        Image(systemName: "trash").font(.system(size: 11)).foregroundStyle(p.secondaryText)
                    }
                    .buttonStyle(.plain)
                }
                .padding(12).background(p.surface, in: RoundedRectangle(cornerRadius: 10))
            }
        }
    }

    // 10. Today Review Queue (Vocab + Errors)
    private func reviewView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("今日复习队列（生词 \(lc.vocabDueCount) · 错题 \(lc.errorDueCount)）")
                .font(.system(size: 22, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
            if lc.dueErrors.isEmpty {
                Text("今日暂无待复习错题。")
                    .font(.system(size: 13)).foregroundStyle(p.secondaryText)
                    .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            } else {
                ForEach(lc.dueErrors) { e in
                    VStack(alignment: .leading, spacing: 6) {
                        Text("原文：\(e.original)").font(.system(size: 13)).foregroundStyle(p.secondaryText)
                        Text("订正：\(e.corrected)").font(.system(size: 14, weight: .medium)).foregroundStyle(p.primaryText)
                        if !e.explanation.isEmpty {
                            Text(e.explanation).font(.system(size: 12)).foregroundStyle(p.accent)
                        }
                        HStack {
                            Button("再练") { Task { await lc.reviewError(e.id, rating: "again") } }.buttonStyle(.bordered)
                            Button("已掌握") { Task { await lc.reviewError(e.id, rating: "good") } }.buttonStyle(.borderedProminent)
                        }
                    }
                    .padding(14).background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
                }
            }
        }
    }

    // 11. Archive & Assessment Overview
    private func archiveView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("学习档案与测评记录").font(.system(size: 22, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
            if lc.assessments.isEmpty {
                Text("完成定级测试或阶段评估后，历史能力快照将归档于此。")
                    .font(.system(size: 13)).foregroundStyle(p.secondaryText)
                    .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            } else {
                ForEach(lc.assessments) { a in
                    HStack {
                        Text(a.kind).font(.system(size: 13, weight: .medium)).foregroundStyle(p.primaryText)
                        Spacer()
                        Text(a.createdAt).font(.system(size: 11.5)).foregroundStyle(p.secondaryText)
                    }
                    .padding(12).background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 10))
                }
            }
        }
    }
}
