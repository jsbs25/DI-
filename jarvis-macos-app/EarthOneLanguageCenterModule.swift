import Foundation
import SwiftUI
import AppKit

// MARK: - Language Center Models (Parity with server/languageIntel/routes.ts)

enum LanguageCenterSection: String, CaseIterable, Identifiable {
    case today = "today"
    case vocab = "vocab"
    case teacher = "teacher"
    case grammar = "grammar"
    case writing = "writing"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .today: return "今日学习"
        case .vocab: return "生词复习"
        case .teacher: return "AI 导师"
        case .grammar: return "语法专题"
        case .writing: return "写作批改"
        }
    }
    var icon: String {
        switch self {
        case .today: return "sun.max"
        case .vocab: return "rectangle.stack"
        case .teacher: return "person.wave.2"
        case .grammar: return "text.book.closed"
        case .writing: return "square.and.pencil"
        }
    }
}

struct LangTaskItem: Identifiable {
    let id: String
    let title: String
    let subtitle: String
    var completed: Bool
}

struct LangVocabCard: Identifiable {
    let id: String
    let term: String
    let meaning: String
    let example: String
    let isRTL: Bool
}

struct LangGrammarTopic: Identifiable {
    let id: String
    let title: String
    let summary: String
}

// MARK: - Store

@MainActor
final class EarthOneLanguageCenterStore: ObservableObject {
    static let shared = EarthOneLanguageCenterStore()

    @Published var section: LanguageCenterSection = .today
    @Published var targetLanguage: String = "ar"
    @Published var levelLabel: String = "自适应"
    @Published var dueCount: Int = 0
    @Published var vocabCount: Int = 0
    @Published var statusMessage: String = ""

    @Published var tasks: [LangTaskItem] = []
    @Published var dueCards: [LangVocabCard] = []
    @Published var allCards: [LangVocabCard] = []
    @Published var grammarTopics: [LangGrammarTopic] = []

    @Published var newWord: String = ""
    @Published var newMeaning: String = ""
    @Published var teacherPrompt: String = ""
    @Published var teacherReply: String = ""
    @Published var teacherBusy: Bool = false

    @Published var grammarResult: String = ""
    @Published var grammarBusy: Bool = false

    @Published var writingInput: String = ""
    @Published var writingFeedback: String = ""
    @Published var writingBusy: Bool = false

    private init() {
        Task { await refreshAll() }
    }

    private func requestJSON(path: String, method: String = "GET", jsonBody: [String: Any]? = nil) async -> (Int, Data)? {
        let base = EarthOneAppStore.shared.baseURL
        guard let url = URL(string: "\(base)\(path)") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 18
        req.httpShouldHandleCookies = true
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue(base, forHTTPHeaderField: "Origin")
        req.setValue("\(base)/", forHTTPHeaderField: "Referer")
        if let token = UserDefaults.standard.string(forKey: "one_auth_token"), !token.isEmpty {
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

    func refreshAll() async {
        await loadProfileAndCounts()
        await loadTodayTasks()
        await loadVocab()
        await loadGrammarTopics()
    }

    func loadProfileAndCounts() async {
        if let (code, data) = await requestJSON(path: "/api/language-intel/profile"),
           (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let prof = (obj["profile"] as? [String: Any]) ?? obj
            if let lvl = prof["cefrLevel"] as? String ?? prof["level"] as? String, !lvl.isEmpty {
                levelLabel = lvl
            }
            if let lang = prof["targetLanguage"] as? String, !lang.isEmpty {
                targetLanguage = lang
            }
        }
        if let (code, data) = await requestJSON(path: "/api/language-intel/review/counts"),
           (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            dueCount = (obj["dueCount"] as? Int) ?? (obj["totalDue"] as? Int) ?? dueCount
        }
    }

    func loadTodayTasks() async {
        guard let (code, data) = await requestJSON(path: "/api/language-intel/tasks/today"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = (obj["tasks"] as? [[String: Any]]) ?? (obj["items"] as? [[String: Any]]) else { return }
        tasks = list.compactMap { row in
            guard let id = row["id"] as? String else { return nil }
            let title = (row["title"] as? String) ?? (row["label"] as? String) ?? "今日学习任务"
            let sub = (row["description"] as? String) ?? (row["skill"] as? String) ?? ""
            let done = (row["completed"] as? Bool) ?? ((row["status"] as? String) == "completed")
            return LangTaskItem(id: id, title: title, subtitle: sub, completed: done)
        }
    }

    func completeTask(_ id: String) async {
        if let idx = tasks.firstIndex(where: { $0.id == id }) {
            tasks[idx].completed = true
        }
        _ = await requestJSON(path: "/api/language-intel/tasks/\(id)/complete", method: "POST", jsonBody: [:])
        statusMessage = "已完成今日学习任务"
    }

    func loadVocab() async {
        if let (code, data) = await requestJSON(path: "/api/language-intel/vocabulary/due"),
           (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let list = (obj["cards"] as? [[String: Any]]) ?? (obj["items"] as? [[String: Any]]) {
            dueCards = parseCards(list)
            dueCount = dueCards.count
        }
        if let (code, data) = await requestJSON(path: "/api/language-intel/vocabulary/list"),
           (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let list = (obj["cards"] as? [[String: Any]]) ?? (obj["items"] as? [[String: Any]]) {
            allCards = parseCards(list)
            vocabCount = allCards.count
        }
    }

    private func parseCards(_ list: [[String: Any]]) -> [LangVocabCard] {
        list.compactMap { row in
            guard let id = row["id"] as? String else { return nil }
            let term = (row["word"] as? String) ?? (row["term"] as? String) ?? (row["source"] as? String) ?? ""
            guard !term.isEmpty else { return nil }
            let meaning = (row["translation"] as? String) ?? (row["meaning"] as? String) ?? (row["target"] as? String) ?? ""
            let ex = (row["example"] as? String) ?? (row["context"] as? String) ?? ""
            let isRTL = term.unicodeScalars.contains { (0x0600...0x06FF).contains($0.value) }
            return LangVocabCard(id: id, term: term, meaning: meaning, example: ex, isRTL: isRTL)
        }
    }

    func saveNewWord() async {
        let w = newWord.trimmingCharacters(in: .whitespacesAndNewlines)
        let m = newMeaning.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !w.isEmpty else { return }
        newWord = ""
        newMeaning = ""
        let body: [String: Any] = [
            "word": w,
            "translation": m,
            "language": targetLanguage
        ]
        if let (code, _) = await requestJSON(path: "/api/language-intel/vocabulary/save", method: "POST", jsonBody: body),
           (200..<300).contains(code) {
            statusMessage = "已加入 FSRS-5 记忆库：\(w)"
            await loadVocab()
        } else {
            statusMessage = "保存失败，请检查登录或网络状态"
        }
    }

    func reviewCard(_ cardId: String, rating: Int) async {
        _ = await requestJSON(path: "/api/language-intel/vocabulary/review", method: "POST", jsonBody: [
            "cardId": cardId,
            "rating": rating
        ])
        dueCards.removeAll(where: { $0.id == cardId })
        dueCount = dueCards.count
        statusMessage = "已记录 FSRS-5 复习反馈"
    }

    func askTeacher() async {
        let q = teacherPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        teacherBusy = true
        defer { teacherBusy = false }
        let body: [String: Any] = [
            "question": q,
            "text": q,
            "targetLanguage": targetLanguage
        ]
        if let (code, data) = await requestJSON(path: "/api/language-intel/teacher/explain", method: "POST", jsonBody: body),
           (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            teacherReply = (obj["explanation"] as? String) ?? (obj["reply"] as? String) ?? (obj["answer"] as? String) ?? "已完成讲解。"
        } else {
            teacherReply = "暂未连上云端 AI 导师接口，请检查网络或登录状态。"
        }
    }

    func loadGrammarTopics() async {
        guard let (code, data) = await requestJSON(path: "/api/language-intel/grammar/topics"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = (obj["topics"] as? [[String: Any]]) ?? (obj["items"] as? [[String: Any]]) else { return }
        grammarTopics = list.compactMap { row in
            guard let id = row["id"] as? String else { return nil }
            let title = (row["title"] as? String) ?? (row["name"] as? String) ?? id
            let summary = (row["summary"] as? String) ?? (row["description"] as? String) ?? ""
            return LangGrammarTopic(id: id, title: title, summary: summary)
        }
    }

    func explainGrammar(_ topic: LangGrammarTopic) async {
        grammarBusy = true
        defer { grammarBusy = false }
        if let (code, data) = await requestJSON(path: "/api/language-intel/grammar/explain", method: "POST", jsonBody: [
            "topicId": topic.id,
            "topic": topic.title,
            "language": targetLanguage
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            grammarResult = (obj["explanation"] as? String) ?? (obj["content"] as? String) ?? (obj["summary"] as? String) ?? topic.summary
        } else {
            grammarResult = "暂未获取语法精讲，请稍后再试。"
        }
    }

    func checkWriting() async {
        let text = writingInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        writingBusy = true
        defer { writingBusy = false }
        if let (code, data) = await requestJSON(path: "/api/language-intel/writing/check", method: "POST", jsonBody: [
            "text": text,
            "language": targetLanguage
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            writingFeedback = (obj["feedback"] as? String) ?? (obj["corrected"] as? String) ?? (obj["analysis"] as? String) ?? "已完成批改。"
        } else {
            writingFeedback = "暂未连上写作批改接口，请检查网络或登录状态。"
        }
    }
}

// MARK: - Native Language Center Studio View

struct EarthOneLanguageCenterStudioView: View {
    @ObservedObject var store: EarthOneAppStore
    @StateObject private var lc = EarthOneLanguageCenterStore.shared

    var body: some View {
        let p = store.palette
        VStack(spacing: 0) {
            // Top Minimal Header + Section Pills
            HStack(spacing: 14) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("语言中心")
                        .font(.system(size: 24, weight: .bold, design: .serif))
                        .foregroundStyle(p.primaryText)
                    Text("等级 \(lc.levelLabel) · 待复习 \(lc.dueCount) 词 · 词库 \(lc.vocabCount) 词")
                        .font(.system(size: 11.5))
                        .foregroundStyle(p.secondaryText)
                }

                Spacer()

                HStack(spacing: 4) {
                    ForEach(LanguageCenterSection.allCases) { s in
                        Button { lc.section = s } label: {
                            Label(s.label, systemImage: s.icon)
                                .font(.system(size: 12, weight: lc.section == s ? .semibold : .regular))
                                .foregroundStyle(lc.section == s ? p.primaryText : p.secondaryText)
                                .padding(.horizontal, 11)
                                .padding(.vertical, 6)
                                .background(lc.section == s ? p.surfaceElevated : .clear, in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(3)
                .background(p.surface, in: Capsule())

                Button { Task { await lc.refreshAll() } } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 12))
                        .foregroundStyle(p.secondaryText)
                        .frame(width: 28, height: 28)
                        .background(p.surface, in: Circle())
                }
                .buttonStyle(.plain)
                .help("同步云端学习数据")
            }
            .padding(.horizontal, 28)
            .padding(.top, 18)
            .padding(.bottom, 12)

            Divider().opacity(0.4)

            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    switch lc.section {
                    case .today: todayView(p)
                    case .vocab: vocabView(p)
                    case .teacher: teacherView(p)
                    case .grammar: grammarView(p)
                    case .writing: writingView(p)
                    }
                }
                .padding(28)
                .frame(maxWidth: 860, alignment: .leading)
                .frame(maxWidth: .infinity)
            }

            if !lc.statusMessage.isEmpty {
                Text(lc.statusMessage)
                    .font(.system(size: 11.5))
                    .foregroundStyle(p.secondaryText)
                    .padding(.bottom, 10)
            }
        }
    }

    private func todayView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 14) {
                statCard(title: "今日待复习", value: "\(lc.dueCount)", accent: p.accent, p: p)
                statCard(title: "累计生词库", value: "\(lc.vocabCount)", accent: p.primaryText, p: p)
                statCard(title: "当前水平", value: lc.levelLabel, accent: p.accent, p: p)
            }

            Text("今日自适应任务")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(p.primaryText)

            if lc.tasks.isEmpty {
                Text("云端暂无今日待办任务，或点击「生词复习 / AI 导师」开始自主训练。")
                    .font(.system(size: 13))
                    .foregroundStyle(p.secondaryText)
                    .padding(18)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
            } else {
                ForEach(lc.tasks) { task in
                    HStack {
                        Button { Task { await lc.completeTask(task.id) } } label: {
                            Image(systemName: task.completed ? "checkmark.circle.fill" : "circle")
                                .font(.system(size: 18))
                                .foregroundStyle(task.completed ? .green : p.secondaryText)
                        }
                        .buttonStyle(.plain)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(task.title)
                                .font(.system(size: 13.5, weight: .medium))
                                .foregroundStyle(p.primaryText)
                                .strikethrough(task.completed)
                            if !task.subtitle.isEmpty {
                                Text(task.subtitle)
                                    .font(.system(size: 12))
                                    .foregroundStyle(p.secondaryText)
                            }
                        }
                        Spacer()
                    }
                    .padding(14)
                    .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
                }
            }
        }
    }

    private func statCard(title: String, value: String, accent: Color, p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.system(size: 12)).foregroundStyle(p.secondaryText)
            Text(value).font(.system(size: 28, weight: .bold, design: .serif)).foregroundStyle(accent)
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border.opacity(0.6), lineWidth: 1))
    }

    private func vocabView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                TextField("添加新词（如：مرحبا）", text: $lc.newWord).textFieldStyle(.roundedBorder)
                TextField("释义（如：你好）", text: $lc.newMeaning).textFieldStyle(.roundedBorder)
                Button("加入记忆库") { Task { await lc.saveNewWord() } }
                    .buttonStyle(.borderedProminent)
            }

            if let card = lc.dueCards.first {
                VStack(spacing: 14) {
                    Text(card.term)
                        .font(.system(size: 36, weight: .medium))
                        .foregroundStyle(p.primaryText)
                        .environment(\.layoutDirection, card.isRTL ? .rightToLeft : .leftToRight)
                    Text(card.meaning)
                        .font(.system(size: 17))
                        .foregroundStyle(p.accent)
                    if !card.example.isEmpty {
                        Text(card.example)
                            .font(.system(size: 13))
                            .foregroundStyle(p.secondaryText)
                    }
                    HStack(spacing: 10) {
                        Button("忘了 (1)") { Task { await lc.reviewCard(card.id, rating: 1) } }.buttonStyle(.bordered)
                        Button("模糊 (2)") { Task { await lc.reviewCard(card.id, rating: 2) } }.buttonStyle(.bordered)
                        Button("记得 (3)") { Task { await lc.reviewCard(card.id, rating: 3) } }.buttonStyle(.borderedProminent)
                        Button("秒答 (4)") { Task { await lc.reviewCard(card.id, rating: 4) } }.buttonStyle(.bordered)
                    }
                }
                .padding(28)
                .frame(maxWidth: .infinity)
                .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(p.border.opacity(0.6), lineWidth: 1))
            } else {
                Text("今日 FSRS-5 待复习卡片已全部清空")
                    .font(.system(size: 13.5))
                    .foregroundStyle(p.secondaryText)
                    .padding(18)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            }

            ForEach(lc.allCards.prefix(20)) { c in
                HStack {
                    Text(c.term).font(.system(size: 14, weight: .medium)).foregroundStyle(p.primaryText)
                    Spacer()
                    Text(c.meaning).font(.system(size: 13)).foregroundStyle(p.secondaryText)
                }
                .padding(12)
                .background(p.surface, in: RoundedRectangle(cornerRadius: 10))
            }
        }
    }

    private func teacherView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                TextField("向 AI 导师提问（例：帮我讲一下阿语词根 ك ت ب 的常用变形）", text: $lc.teacherPrompt)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { Task { await lc.askTeacher() } }
                Button(lc.teacherBusy ? "讲解中…" : "请教导师") { Task { await lc.askTeacher() } }
                    .buttonStyle(.borderedProminent)
                    .disabled(lc.teacherBusy)
            }
            if !lc.teacherReply.isEmpty {
                Text(lc.teacherReply)
                    .font(.system(size: 13.5))
                    .foregroundStyle(p.primaryText)
                    .lineSpacing(5)
                    .textSelection(.enabled)
                    .padding(18)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
            }
        }
    }

    private func grammarView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
                ForEach(lc.grammarTopics) { topic in
                    Button { Task { await lc.explainGrammar(topic) } } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(topic.title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(p.primaryText)
                            Text(topic.summary).font(.system(size: 11.5)).foregroundStyle(p.secondaryText).lineLimit(2)
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)
                }
            }
            if lc.grammarBusy {
                ProgressView("正在生成语法精讲…")
            } else if !lc.grammarResult.isEmpty {
                Text(lc.grammarResult)
                    .font(.system(size: 13.5))
                    .foregroundStyle(p.primaryText)
                    .lineSpacing(5)
                    .textSelection(.enabled)
                    .padding(18)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
            }
        }
    }

    private func writingView(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            TextEditor(text: $lc.writingInput)
                .font(.system(size: 14))
                .frame(minHeight: 140)
                .padding(8)
                .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.border.opacity(0.7), lineWidth: 1))
            Button(lc.writingBusy ? "批改中…" : "AI 精批作文") { Task { await lc.checkWriting() } }
                .buttonStyle(.borderedProminent)
                .disabled(lc.writingBusy)
            if !lc.writingFeedback.isEmpty {
                Text(lc.writingFeedback)
                    .font(.system(size: 13.5))
                    .foregroundStyle(p.primaryText)
                    .lineSpacing(5)
                    .textSelection(.enabled)
                    .padding(18)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
            }
        }
    }
}
