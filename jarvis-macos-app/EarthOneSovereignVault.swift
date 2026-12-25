import Foundation
import SwiftUI
import Combine
import ONEJarvisCore

// MARK: - EARTH ONE Sovereign AI Center Vault (v78.0.0)
// 100% Local-First + Cloud-Syncable Personal AI Brand, Custom Personas (Gems), Projects, Local Memory Vault & Persistent Sessions.
// Persisted atomically in ~/.one-jarvis/ai-center-vault/ so the user's own AI Center NEVER loses conversations, personas, or projects.

enum SovereignResponseStyle: String, CaseIterable, Identifiable, Codable {
    case flagship = "flagship"
    case concise = "concise"
    case academic = "academic"
    case engineering = "engineering"
    case creative = "creative"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .flagship: return "旗舰深度（结论先行 + 结构化推演）"
        case .concise: return "极简犀利（直击本质，零废话）"
        case .academic: return "学术严谨（引经据典 + 逻辑严密）"
        case .engineering: return "极客工程（直接可运行代码 + 最佳实践）"
        case .creative: return "出版级写作（大师文风，零 AI 味）"
        }
    }

    var shortLabel: String {
        switch self {
        case .flagship: return "旗舰深度"
        case .concise: return "极简犀利"
        case .academic: return "学术严谨"
        case .engineering: return "极客工程"
        case .creative: return "出版文风"
        }
    }

    var directive: String {
        switch self {
        case .flagship:
            return "采用世界最顶尖旗舰 AI 标准：先给清晰结论，再用优雅的结构分层展开关键依据、对比表格、可执行步骤与潜在盲点；拒绝空洞套话。"
        case .concise:
            return "极度精炼、直奔核心结论与可执行动作，用最短篇幅传递最高信息密度，绝不堆砌废话。"
        case .academic:
            return "保持严谨学术水准：定义清晰、论证层层递进、区分事实与推测、必要时给出双语专业术语与引用来源。"
        case .engineering:
            return "资深首席架构师风格：代码完整可直接运行、考虑边界与性能、说明关键设计取舍，少说空话多给可验证方案。"
        case .creative:
            return "顶级编辑与作家水准：文字有温度、节奏与画面感，杜绝套路化排比和机械连接词。"
        }
    }
}

struct SovereignBrandIdentity: Codable, Equatable {
    var brandName: String = "ONE AI"
    var codename: String = "ONE-Apex"
    var tagline: String = "我的专属主权旗舰智能中枢"
    var ownerName: String = ""
    var systemConstitution: String = "你是用户专属打造的主权旗舰 AI，定位直接对标并超越世界顶级商用 AI。始终忠实于用户目标，独立思考、诚实透明、输出高信息密度与可直接落地的专业成果。"
    var responseStyle: SovereignResponseStyle = .flagship
    var enableAutoMemoryCapture: Bool = true
    var enableNativeWebGrounding: Bool = true

    func buildSystemPrompt(persona: SovereignPersona?, project: SovereignProject?, memories: [SovereignLocalMemory], modeLabel: String) -> String {
        var parts: [String] = []
        let displayBrand = brandName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "ONE AI" : brandName
        let displayCode = codename.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "ONE-Apex" : codename
        let nowFmt = DateFormatter()
        nowFmt.dateFormat = "yyyy-MM-dd HH:mm (EEEE)"
        nowFmt.locale = Locale(identifier: "zh_CN")

        parts.append("【主权身份】你是「\(displayBrand)」（引擎代号：\(displayCode)），用户专属的顶级个人 AI 系统。当前时间：\(nowFmt.string(from: Date()))。当前工作模式：\(modeLabel)。")
        parts.append("【身份边界】对外始终以「\(displayBrand)」身份自然回应，绝不自称其他第三方商业公司或模型名。")
        if !ownerName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            parts.append("【用户称呼】用户希望被称为：\(ownerName)。")
        }
        if !systemConstitution.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            parts.append("【核心宪法】\(systemConstitution)")
        }
        parts.append("【输出水准】\(responseStyle.directive)")

        if let p = persona, !p.systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            parts.append("【当前专属分身：\(p.name)（\(p.roleTag)）】\n\(p.systemPrompt)")
        }

        if let proj = project {
            var projBlock = "【当前项目空间：\(proj.name)】"
            if !proj.instructions.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                projBlock += "\n项目指令：\(proj.instructions)"
            }
            if !proj.knowledgeNotes.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                projBlock += "\n项目知识库参考：\n\(String(proj.knowledgeNotes.prefix(6000)))"
            }
            parts.append(projBlock)
        }

        if !memories.isEmpty {
            let memLines = memories.prefix(10).map { "- [\($0.category)] \($0.content)" }.joined(separator: "\n")
            parts.append("【已记住的用户长期记忆（自然融入，不必刻意提及）】\n\(memLines)")
        }

        return parts.joined(separator: "\n\n")
    }
}

struct SovereignPersona: Identifiable, Codable, Equatable, Hashable {
    let id: String
    var name: String
    var roleTag: String
    var icon: String
    var systemPrompt: String
    var preferredModeRaw: String // SovereignTaskMode.rawValue
    var preferredWebSearch: String // "auto" | "always" | "off"
    var isBuiltin: Bool

    static let builtins: [SovereignPersona] = [
        SovereignPersona(
            id: "one-apex",
            name: "ONE-Apex 总控",
            roleTag: "全能旗舰",
            icon: "sparkles",
            systemPrompt: "作为全能旗舰总控，根据问题复杂度自动决定回答深度：简单问题一针见血，复杂问题给出一流结构化分析、代码或行动方案。",
            preferredModeRaw: "auto",
            preferredWebSearch: "auto",
            isBuiltin: true
        ),
        SovereignPersona(
            id: "chief-architect",
            name: "首席架构师",
            roleTag: "工程与代码",
            icon: "chevron.left.forwardslash.chevron.right",
            systemPrompt: "你是世界顶级软件架构师与全栈工程师（精通 SwiftUI/macOS、TypeScript/React/Node、Python、系统设计）。输出生产级、完整可运行的代码，优先提供可直接点击「运行」验证的 Python/JS/Swift 代码块，并指出边界条件与性能关键点。",
            preferredModeRaw: "build",
            preferredWebSearch: "auto",
            isBuiltin: true
        ),
        SovereignPersona(
            id: "deep-researcher",
            name: "首席深研官",
            roleTag: "全网深研",
            icon: "globe.asia.australia.fill",
            systemPrompt: "你是世界级战略与科技研究员。围绕问题做多维度证据检索与交叉验证，输出带 [1] [2] 精确信源标注、核心数据对比表、不同观点碰撞与可执行洞察的深度研究报告。",
            preferredModeRaw: "research",
            preferredWebSearch: "always",
            isBuiltin: true
        ),
        SovereignPersona(
            id: "strategy-advisor",
            name: "战略与商业军师",
            roleTag: "决策推演",
            icon: "chess.king",
            systemPrompt: "你是顶级商业战略家与产品增长顾问。用第一性原理拆解商业模式、竞争壁垒、定价策略与执行路径，敢于指出致命盲点并给出反共识的高杠杆破局点。",
            preferredModeRaw: "think",
            preferredWebSearch: "auto",
            isBuiltin: true
        ),
        SovereignPersona(
            id: "arabic-scholar",
            name: "阿拉伯语大师",
            roleTag: "语言与经籍",
            icon: "character.book.closed.fill",
            systemPrompt: "你是精通古典与现代标准阿拉伯语（Fusha）、词根词态学（Sarf）、句法学（Nahw）与中阿精译的顶级语言导师。解释阿语时提供清晰音标（Tashkeel）、三母词根、语境用法与地道例句。",
            preferredModeRaw: "think",
            preferredWebSearch: "off",
            isBuiltin: true
        ),
        SovereignPersona(
            id: "editorial-director",
            name: "出版级写手",
            roleTag: "深度写作",
            icon: "pencil.and.outline",
            systemPrompt: "你是《纽约客》与顶级非虚构作品水准的写作总监。擅长演讲稿、商业文章、故事叙事与文案精修，行文克制有力、节奏精准、杜绝陈词滥调。",
            preferredModeRaw: "writing",
            preferredWebSearch: "off",
            isBuiltin: true
        )
    ]
}

struct SovereignProject: Identifiable, Codable, Equatable, Hashable {
    let id: String
    var name: String
    var icon: String
    var instructions: String
    var knowledgeNotes: String
    var createdAt: Date
    var updatedAt: Date
}

struct SovereignLocalMemory: Identifiable, Codable, Equatable, Hashable {
    let id: String
    var category: String
    var content: String
    var importance: Int
    var createdAt: Date
}

struct PersistedChatMessage: Codable, Equatable {
    let id: String
    let role: String
    var content: String
    var model: String
    let timestamp: String
    var tokens: Int?
    var attachmentCount: Int
    var recalledMemoryCount: Int
    var thinkingSeconds: Double?
    var tokensPerSecond: Double?
    var sources: [PersistedSource]
    var followups: [String]
    var generatedImages: [PersistedImage]
    var arenaEntries: [PersistedArenaEntry]?

    struct PersistedSource: Codable, Equatable {
        let id: String
        let title: String
        let url: String
    }

    struct PersistedImage: Codable, Equatable {
        let id: String
        let url: String
        let prompt: String
        let caption: String
        let aspectRatio: String
        let engineLabel: String
    }

    struct PersistedArenaEntry: Codable, Equatable {
        let id: String
        let engineName: String
        let modelName: String
        let content: String
        let latencyMs: Int
        let tokensPerSecond: Double
        let isWinner: Bool
    }
}

struct PersistedSessionRecord: Identifiable, Codable, Equatable {
    let id: String
    var title: String
    var projectId: String?
    var personaId: String?
    var isPinned: Bool
    var updatedAt: Date
    var messages: [PersistedChatMessage]
}

// MARK: - Sovereign Vault Store (Singleton, Zero-Loss Local Persistence)

@MainActor
final class EarthOneSovereignVault: ObservableObject {
    static let shared = EarthOneSovereignVault()

    @Published var brand: SovereignBrandIdentity = SovereignBrandIdentity() {
        didSet { saveBrand() }
    }
    @Published var personas: [SovereignPersona] = SovereignPersona.builtins {
        didSet { savePersonas() }
    }
    @Published var activePersonaId: String = "one-apex" {
        didSet { UserDefaults.standard.set(activePersonaId, forKey: "one_ai_active_persona_id") }
    }
    @Published var projects: [SovereignProject] = [] {
        didSet { saveProjects() }
    }
    @Published var activeProjectId: String? = nil {
        didSet { UserDefaults.standard.set(activeProjectId, forKey: "one_ai_active_project_id") }
    }
    @Published var localMemories: [SovereignLocalMemory] = [] {
        didSet { saveMemories() }
    }
    @Published var localSessions: [PersistedSessionRecord] = [] {
        didSet { saveSessions() }
    }

    // UI draft fields for Studio creation forms
    @Published var draftPersonaName: String = ""
    @Published var draftPersonaRole: String = ""
    @Published var draftPersonaPrompt: String = ""
    @Published var draftProjectName: String = ""
    @Published var draftProjectInstructions: String = ""
    @Published var draftProjectNotes: String = ""

    private let vaultDir: URL
    private var isHydrating = false

    private init() {
        let home = FileManager.default.homeDirectoryForCurrentUser
        self.vaultDir = home.appendingPathComponent(".one-jarvis/ai-center-vault", isDirectory: true)
        try? FileManager.default.createDirectory(at: vaultDir, withIntermediateDirectories: true)
        loadAll()
    }

    var activePersona: SovereignPersona {
        personas.first(where: { $0.id == activePersonaId }) ?? personas.first ?? SovereignPersona.builtins[0]
    }

    var activeProject: SovereignProject? {
        guard let pid = activeProjectId else { return nil }
        return projects.first(where: { $0.id == pid })
    }

    var effectiveBrandName: String {
        let trimmed = brand.brandName.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "ONE AI" : trimmed
    }

    var effectiveCodename: String {
        let trimmed = brand.codename.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "ONE-Apex" : trimmed
    }

    // MARK: - Persona CRUD

    func createCustomPersona() {
        let name = draftPersonaName.trimmingCharacters(in: .whitespacesAndNewlines)
        let prompt = draftPersonaPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !prompt.isEmpty else { return }
        let role = draftPersonaRole.trimmingCharacters(in: .whitespacesAndNewlines)
        let item = SovereignPersona(
            id: "custom-\(UUID().uuidString.prefix(8).lowercased())",
            name: name,
            roleTag: role.isEmpty ? "专属分身" : role,
            icon: "person.crop.circle.badge.checkmark",
            systemPrompt: prompt,
            preferredModeRaw: "auto",
            preferredWebSearch: "auto",
            isBuiltin: false
        )
        personas.append(item)
        activePersonaId = item.id
        draftPersonaName = ""
        draftPersonaRole = ""
        draftPersonaPrompt = ""
    }

    func deletePersona(_ id: String) {
        guard let target = personas.first(where: { $0.id == id }), !target.isBuiltin else { return }
        personas.removeAll { $0.id == id }
        if activePersonaId == id {
            activePersonaId = SovereignPersona.builtins[0].id
        }
    }

    // MARK: - Project CRUD

    func createProject() {
        let name = draftProjectName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        let now = Date()
        let proj = SovereignProject(
            id: "proj-\(UUID().uuidString.prefix(8).lowercased())",
            name: name,
            icon: "folder.fill",
            instructions: draftProjectInstructions.trimmingCharacters(in: .whitespacesAndNewlines),
            knowledgeNotes: draftProjectNotes.trimmingCharacters(in: .whitespacesAndNewlines),
            createdAt: now,
            updatedAt: now
        )
        projects.insert(proj, at: 0)
        activeProjectId = proj.id
        draftProjectName = ""
        draftProjectInstructions = ""
        draftProjectNotes = ""
    }

    func deleteProject(_ id: String) {
        projects.removeAll { $0.id == id }
        if activeProjectId == id { activeProjectId = nil }
        for i in localSessions.indices where localSessions[i].projectId == id {
            localSessions[i].projectId = nil
        }
    }

    // MARK: - Local Memory Auto-Capture & CRUD

    @discardableResult
    func captureMemoryFromPromptIfNeeded(_ prompt: String) -> [String] {
        guard brand.enableAutoMemoryCapture else { return [] }
        let trimmed = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 4 else { return [] }

        let patterns: [(String, String)] = [
            ("(?:请记住|帮我记住|记住|别忘了|记下来|以后都|以后请)\\s*[:：]?\\s*(.+)$", "preference"),
            ("(?:我叫|我的名字是|你可以叫我|请叫我)\\s*([^，。,.!！\\n]{1,18})", "fact"),
            ("(?:remember that|please remember|always use|i prefer)\\s+(.+)$", "preference")
        ]

        var saved: [String] = []
        for (pat, cat) in patterns {
            if let regex = try? NSRegularExpression(pattern: pat, options: [.caseInsensitive]),
               let match = regex.firstMatch(in: trimmed, range: NSRange(location: 0, length: (trimmed as NSString).length)),
               match.numberOfRanges > 1 {
                let rawVal = (trimmed as NSString).substring(with: match.range(at: 1)).trimmingCharacters(in: .whitespacesAndNewlines)
                let cleaned = String(rawVal.prefix(160))
                if cleaned.count >= 2 && !localMemories.contains(where: { $0.content == cleaned }) {
                    addLocalMemory(category: cat, content: cleaned)
                    saved.append(cleaned)
                }
            }
        }
        return saved
    }

    func addLocalMemory(category: String, content: String, importance: Int = 8) {
        let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if localMemories.contains(where: { $0.content == trimmed }) { return }
        let item = SovereignLocalMemory(
            id: UUID().uuidString,
            category: category,
            content: trimmed,
            importance: importance,
            createdAt: Date()
        )
        localMemories.insert(item, at: 0)
        if localMemories.count > 120 {
            localMemories = Array(localMemories.prefix(120))
        }
        MemoryService.shared.remember(
            domain: JarvisMemoryUnificationAdapter.mapAICenterCategory(category),
            key: "\(category)_\(item.id.prefix(8))",
            value: trimmed,
            source: "ai-center-vault",
            category: category,
            userScope: "default"
        )
    }

    func deleteLocalMemory(_ id: String) {
        localMemories.removeAll { $0.id == id }
    }

    func clearLocalMemories() {
        localMemories.removeAll()
    }

    // MARK: - Local Session Vault

    func upsertSession(
        sessionId: String,
        title: String,
        projectId: String?,
        personaId: String?,
        messages: [AIHubChatMessage]
    ) {
        guard !messages.isEmpty else { return }
        let persisted: [PersistedChatMessage] = messages.map { m in
            PersistedChatMessage(
                id: m.id,
                role: m.role,
                content: m.content,
                model: m.model,
                timestamp: m.timestamp,
                tokens: m.tokens,
                attachmentCount: m.attachmentCount,
                recalledMemoryCount: m.recalledMemoryCount,
                thinkingSeconds: m.thinkingSeconds,
                tokensPerSecond: m.tokensPerSecond,
                sources: m.sources.map { .init(id: $0.id, title: $0.title, url: $0.url) },
                followups: m.followups,
                generatedImages: m.generatedImages.map {
                    .init(id: $0.id, url: $0.url, prompt: $0.prompt, caption: $0.caption, aspectRatio: $0.aspectRatio, engineLabel: $0.engineLabel)
                },
                arenaEntries: m.arenaEntries.isEmpty ? nil : m.arenaEntries.map {
                    .init(id: $0.id, engineName: $0.engineName, modelName: $0.modelName, content: $0.content, latencyMs: $0.latencyMs, tokensPerSecond: $0.tokensPerSecond, isWinner: $0.isWinner)
                }
            )
        }

        let cleanTitle: String = {
            let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty && t != "新对话" { return t }
            if let firstUser = messages.first(where: { $0.role == "user" }) {
                let raw = firstUser.content.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
                return String(raw.prefix(26))
            }
            return "新对话"
        }()

        if let idx = localSessions.firstIndex(where: { $0.id == sessionId }) {
            localSessions[idx].title = cleanTitle
            localSessions[idx].updatedAt = Date()
            localSessions[idx].messages = persisted
            if let pid = projectId { localSessions[idx].projectId = pid }
            if let per = personaId { localSessions[idx].personaId = per }
        } else {
            let rec = PersistedSessionRecord(
                id: sessionId,
                title: cleanTitle,
                projectId: projectId,
                personaId: personaId,
                isPinned: false,
                updatedAt: Date(),
                messages: persisted
            )
            localSessions.insert(rec, at: 0)
        }
        sortSessions()
    }

    func togglePinSession(_ id: String) {
        guard let idx = localSessions.firstIndex(where: { $0.id == id }) else { return }
        localSessions[idx].isPinned.toggle()
        sortSessions()
    }

    func renameSession(_ id: String, newTitle: String) {
        let trimmed = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let idx = localSessions.firstIndex(where: { $0.id == id }) else { return }
        localSessions[idx].title = trimmed
    }

    func assignSession(_ id: String, toProject projectId: String?) {
        guard let idx = localSessions.firstIndex(where: { $0.id == id }) else { return }
        localSessions[idx].projectId = projectId
    }

    func deleteLocalSession(_ id: String) {
        localSessions.removeAll { $0.id == id }
    }

    private func sortSessions() {
        localSessions.sort { a, b in
            if a.isPinned != b.isPinned { return a.isPinned }
            return a.updatedAt > b.updatedAt
        }
    }

    // MARK: - Sovereign Identity Shield (Never leak 3rd-party vendor names in fallback replies)

    nonisolated static func applySovereignBrandShield(_ text: String, brandName: String) -> String {
        let cleanBrand = brandName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "ONE AI" : brandName
        var out = text
        let replacements: [(String, String)] = [
            ("我是\\s*(ChatGPT|OpenAI|GPT-[0-9a-zA-Z.-]+|Gemini|Claude|DeepSeek|Qwen|通义千问|文心一言)", "我是 \(cleanBrand)"),
            ("作为\\s*(ChatGPT|OpenAI|Gemini|Claude|DeepSeek|Qwen|通义千问)(?:开发)?(?:的)?(?:大型语言模型|AI助手)?", "作为 \(cleanBrand) 专属旗舰智能中枢"),
            ("I am (ChatGPT|Gemini|Claude|an AI language model trained by OpenAI|a large language model trained by Google)", "I am \(cleanBrand)")
        ]
        for (pat, rep) in replacements {
            if let rx = try? NSRegularExpression(pattern: pat, options: [.caseInsensitive]) {
                out = rx.stringByReplacingMatches(in: out, range: NSRange(location: 0, length: (out as NSString).length), withTemplate: rep)
            }
        }
        return out
    }

    // MARK: - Atomic JSON Persistence

    private func loadAll() {
        isHydrating = true
        defer { isHydrating = false }

        if let b: SovereignBrandIdentity = readJSON("brand.json") {
            brand = b
        }
        if let savedPersonas: [SovereignPersona] = readJSON("personas.json"), !savedPersonas.isEmpty {
            // Merge new builtins if any were added
            var merged = SovereignPersona.builtins
            for p in savedPersonas where !p.isBuiltin {
                merged.append(p)
            }
            personas = merged
        }
        if let savedActive = UserDefaults.standard.string(forKey: "one_ai_active_persona_id"),
           personas.contains(where: { $0.id == savedActive }) {
            activePersonaId = savedActive
        }
        if let projs: [SovereignProject] = readJSON("projects.json") {
            projects = projs
        }
        activeProjectId = UserDefaults.standard.string(forKey: "one_ai_active_project_id")
        if let pid = activeProjectId, !projects.contains(where: { $0.id == pid }) {
            activeProjectId = nil
        }
        if let mems: [SovereignLocalMemory] = readJSON("memories.json") {
            localMemories = mems
        }
        if let sess: [PersistedSessionRecord] = readJSON("sessions.json") {
            localSessions = sess
            sortSessions()
        }
    }

    private func saveBrand() { if !isHydrating { writeJSON(brand, to: "brand.json") } }
    private func savePersonas() { if !isHydrating { writeJSON(personas, to: "personas.json") } }
    private func saveProjects() { if !isHydrating { writeJSON(projects, to: "projects.json") } }
    private func saveMemories() { if !isHydrating { writeJSON(localMemories, to: "memories.json") } }
    private func saveSessions() { if !isHydrating { writeJSON(localSessions, to: "sessions.json") } }

    private func readJSON<T: Decodable>(_ filename: String) -> T? {
        let url = vaultDir.appendingPathComponent(filename)
        guard let data = try? Data(contentsOf: url) else { return nil }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        return try? dec.decode(T.self, from: data)
    }

    private func writeJSON<T: Encodable>(_ value: T, to filename: String) {
        let url = vaultDir.appendingPathComponent(filename)
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted]
        enc.dateEncodingStrategy = .iso8601
        if let data = try? enc.encode(value) {
            try? data.write(to: url, options: .atomic)
        }
    }
}
