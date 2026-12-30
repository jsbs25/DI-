import SwiftUI
import AppKit
import UniformTypeIdentifiers

// MARK: - ONE AI Center 2.0 (Sovereign Hub) + Jarvis Level-4 Models (100% Parity with server/ai/hubOrchestrator.ts & jarvisComputerUseEngine.ts)

enum AIHubWorkspaceTab: String, CaseIterable, Identifiable {
    case chat = "chat"
    case jarvis = "jarvis"
    var id: String { rawValue }
    var label: String { self == .chat ? "对话" : "贾维斯" }
    var icon: String { self == .chat ? "sparkles" : "cpu" }
}

enum SovereignTaskMode: String, CaseIterable, Identifiable {
    case auto = "auto"
    case fast = "fast"
    case think = "think"
    case research = "research"
    case arena = "arena"
    case build = "build"
    case writing = "writing"
    case draw = "draw"
    case council = "council"
    case futures = "futures"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .auto: return "智能旗舰"
        case .fast: return "毫秒极速"
        case .draw: return "视觉绘画"
        case .think: return "深度思考"
        case .research: return "全网深研"
        case .arena: return "多模合议"
        case .council: return "圆桌辩论"
        case .futures: return "未来沙盘"
        case .build: return "代码工程"
        case .writing: return "深度写作"
        }
    }

    var shortCodename: String {
        switch self {
        case .auto: return "Apex"
        case .fast: return "Flash"
        case .think: return "Deep"
        case .research: return "Research"
        case .arena: return "Arena"
        case .build: return "Canvas"
        case .writing: return "Editorial"
        case .draw: return "Vision"
        case .council: return "Council"
        case .futures: return "Futures"
        }
    }
}

enum HubImageAspectRatio: String, CaseIterable, Identifiable {
    case square = "1:1"
    case wide = "16:9"
    case photo = "4:3"
    case portrait = "3:4"
    case tall = "9:16"
    var id: String { rawValue }
}

enum HubImageStylePreset: String, CaseIterable, Identifiable {
    case photoreal = "photoreal"
    case cinema = "cinema"
    case photography = "photography"
    case editorial = "editorial"
    case natural = "natural"
    case sumi = "sumi"
    case architecture = "architecture"
    case poster = "poster"
    var id: String { rawValue }
    var label: String {
        switch self {
        case .photoreal: return "超写实真人"
        case .cinema: return "电影剧照"
        case .photography: return "摄影"
        case .editorial: return "杂志"
        case .natural: return "自然"
        case .sumi: return "水墨"
        case .architecture: return "建筑"
        case .poster: return "海报"
        }
    }
}

struct AIHubGeneratedImage: Identifiable, Hashable {
    let id: String
    let url: String
    let prompt: String
    let caption: String
    let aspectRatio: String
    let engineLabel: String
}

struct AIHubFreeModelInfo: Identifiable, Hashable {
    let id: String
    let name: String
    let provider: String
    let isFree: Bool
}

enum AIHubStudioPanelTab: String, CaseIterable, Identifiable {
    case sovereign = "sovereign"
    case siri = "siri"
    case memory = "memory"
    case skillsMcp = "skillsMcp"
    case files = "files"
    case tools = "tools"
    case observability = "observability"
    case advanced = "advanced"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .sovereign: return "我的专属AI"
        case .siri: return "Siri"
        case .memory: return "记忆"
        case .skillsMcp: return "技能&MCP"
        case .files: return "文件"
        case .tools: return "工具"
        case .observability: return "探针"
        case .advanced: return "引擎"
        }
    }
}

struct AIHubChatAttachment: Identifiable, Equatable {
    let id: String
    let kind: String // "image" | "video" | "document"
    let filename: String
    let mimeType: String
    let rawBase64: String
    let dataURL: String
    let thumbnail: NSImage?
    var plainTextContent: String? = nil
    static func == (lhs: AIHubChatAttachment, rhs: AIHubChatAttachment) -> Bool { lhs.id == rhs.id }
}

struct AIHubSourceCitation: Identifiable, Hashable {
    let id: String
    let title: String
    let url: String
}

struct AIHubCouncilTurn: Identifiable, Hashable {
    let id: String
    let speaker: String
    let text: String
    var roleZh: String = ""
    var stance: String = ""
}

struct AIHubFutureBranch: Identifiable, Hashable {
    let id: String
    let label: String
    let headline: String
    let tippingPoint: String
    let upsideScore: Int
    let riskScore: Int
    var oneYearOutcome: String = ""
    var fiveYearOutcome: String = ""
    var firstMove: String = ""
}

struct AIHubPlanStep: Identifiable, Hashable {
    let id: String
    var label: String
    var status: String // "running" | "done" | "error"
    var detail: String = ""
}

struct AIHubChatMessage: Identifiable {
    let id: String
    let role: String // "user" | "assistant"
    var content: String
    var model: String
    let timestamp: String
    var tokens: Int?
    let attachmentCount: Int
    var statusNote: String? = nil
    var planSteps: [AIHubPlanStep] = []
    var recalledMemoryCount: Int = 0
    var sources: [AIHubSourceCitation] = []
    var councilTurns: [AIHubCouncilTurn] = []
    var futureBranches: [AIHubFutureBranch] = []
    var followups: [String] = []
    var generatedImages: [AIHubGeneratedImage] = []
    var artifacts: [AIHubArtifactItem] = []
    var savedMemoryLabels: [String] = []
    var qualityReport: AIHubQualityReport? = nil
    var refineryLaneLabel: String? = nil
    var societyCitizenName: String? = nil
    var nexusGrade: String? = nil
    var thinkingSeconds: Double? = nil
    var tokensPerSecond: Double? = nil
    var arenaEntries: [AIHubArenaEntry] = []
    var isSynthesizingArena: Bool = false
}

struct AIHubQualityReport: Hashable {
    let score: Int
    let qualityGain: Int
    let verdict: String
    let validCitations: Int
    let toolsUsedCount: Int
}

struct AIHubSessionItem: Identifiable, Hashable {
    let id: String
    let title: String
    let channel: String
    let updatedAt: String
    let messageCount: Int
}

struct AIHubMemoryItem: Identifiable, Hashable {
    let id: String
    let summary: String
    let category: String
    let importance: Int
    let updatedAt: String
}

struct AIHubWorkspaceFile: Identifiable, Hashable {
    let id: String
    let name: String
    let size: Int
    let ext: String
    let downloadUrl: String
}

struct AIHubToolItem: Identifiable, Hashable {
    let id: String
    let name: String
    let category: String
    let description: String
    let available: Bool
}

struct AIHubQuotaState {
    var tier: String = "free"
    var isAdmin: Bool = false
    var hasLiveEngine: Bool = true
    var requestsToday: Int = 0
    var dailyRequestLimit: Int = 100
}

struct JarvisStreamEventItem: Identifiable {
    let id: String
    let type: String
    let title: String
    let detail: String
    let timestamp: String
}

struct JarvisDurableTaskItem: Identifiable, Hashable {
    let id: String
    let goal: String
    let status: String
    let updatedAt: String
    let summary: String
}

enum JarvisSpeedMode: String, CaseIterable, Identifiable {
    case normal = "default"
    case fast = "fast"
    case careful = "careful"
    var id: String { rawValue }
    var label: String {
        switch self {
        case .normal: return "标准"
        case .fast: return "极速"
        case .careful: return "谨慎"
        }
    }
}

// MARK: - Unified Sovereign AI Center + Jarvis Store (ZERO @State)

@MainActor
final class EarthOneAIHubStore: ObservableObject {
    static let shared = EarthOneAIHubStore()

    let baseURL: String

    // Minimalist Workspace Navigation
    @Published var activeWorkspace: AIHubWorkspaceTab = .chat
    @Published var showSessionsSidebar: Bool = false
    @Published var showStudioSheet: Bool = false
    @Published var studioTab: AIHubStudioPanelTab = .sovereign

    // Unified Free Auto-Routing (Zero Model Clutter on Main Canvas)
    @Published var taskMode: SovereignTaskMode = .auto
    @Published var selectedFreeModelId: String = "one-ai"
    // Canonical Dec-2026 world-top free model registry synchronized 1:1 with server/oneAi/db.ts & hubOrchestrator.ts
    @Published var freeModels: [AIHubFreeModelInfo] = [
        AIHubFreeModelInfo(id: "one-ai", name: "ONE AI 智能免费总控（推荐）", provider: "多引擎自动调度全部免费池", isFree: true),
        AIHubFreeModelInfo(id: "gemini-3.8-flash", name: "Gemini 3.8 Flash（最新极速旗舰）", provider: "Google AI Studio 免费池", isFree: true),
        AIHubFreeModelInfo(id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite（超低延迟）", provider: "Google 直连通道", isFree: true),
        AIHubFreeModelInfo(id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen（深度旗舰）", provider: "Google 旗舰通道", isFree: true),
        AIHubFreeModelInfo(id: "gemini-helium", name: "Gemini Helium（规划推演）", provider: "Google 推演通道", isFree: true),
        AIHubFreeModelInfo(id: "openai/gpt-oss-120b", name: "GPT-OSS 120B（Groq/Cerebras/SambaNova）", provider: "120B 开源旗舰免费池", isFree: true),
        AIHubFreeModelInfo(id: "qwen/qwen3.8-27b", name: "通义千问 Qwen 3.8 27B（300 RPM 超高速）", provider: "Cerebras / Groq / CF 免费池", isFree: true),
        AIHubFreeModelInfo(id: "qwen/qwen3-32b", name: "通义千问 Qwen3 32B", provider: "Qwen / ONE AI 路由", isFree: true),
        AIHubFreeModelInfo(id: "deepseek/deepseek-r1", name: "DeepSeek-R1 深度思考", provider: "DeepSeek 免费池", isFree: true),
        AIHubFreeModelInfo(id: "deepseek/deepseek-v3", name: "DeepSeek-V3", provider: "DeepSeek 免费池", isFree: true),
        AIHubFreeModelInfo(id: "moonshotai/kimi-k3.1-pro", name: "Kimi K3.1 Pro（长文旗舰）", provider: "NVIDIA NIM 免费 40 RPM", isFree: true),
        AIHubFreeModelInfo(id: "mistralai/mistral-large-4-1t-a52b", name: "Mistral Large 4 1T（超大规模）", provider: "NVIDIA NIM 免费 40 RPM", isFree: true),
        AIHubFreeModelInfo(id: "nvidia/nemotron-3-ultra-550b-a55b", name: "NVIDIA Nemotron 3 Ultra 550B", provider: "NVIDIA / OpenRouter 免费档", isFree: true),
        AIHubFreeModelInfo(id: "nvidia/nemotron-3.5-super-vl", name: "NVIDIA Nemotron 3.5 Super VL", provider: "NVIDIA 视觉多模态免费档", isFree: true),
        AIHubFreeModelInfo(id: "zhipu/glm-4.7-flash", name: "智谱 GLM-4.7-Flash（全免费）", provider: "Z.ai / 智谱永久免费池", isFree: true),
        AIHubFreeModelInfo(id: "google/gemma-4-31b-it", name: "Gemma 4 31B Instruct", provider: "SambaNova / OpenRouter 免费", isFree: true),
        AIHubFreeModelInfo(id: "github/gpt-4.1", name: "GPT-4.1（GitHub Models）", provider: "GitHub 免费 150 RPD", isFree: true),
        AIHubFreeModelInfo(id: "openrouter/free", name: "OpenRouter Free 自动池", provider: "OpenRouter 20+ 免费模型", isFree: true),
        AIHubFreeModelInfo(id: "kilo-auto/free", name: "Kilo Auto Free 匿名共享池", provider: "免账号免费兜底", isFree: true)
    ]

    nonisolated static func normalizedHubModelId(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return "one-ai" }
        if trimmed.lowercased().hasPrefix("google/gemini-") {
            return String(trimmed.dropFirst("google/".count))
        }
        return trimmed
    }
    @Published var imageAspectRatio: HubImageAspectRatio = .portrait
    @Published var imageStyle: HubImageStylePreset = .photoreal
    @Published var imageLighting: HubImageLightingPreset = .windowDaylight
    @Published var imageLens: HubImageLensPreset = .portrait85
    @Published var imageSaveBanner: String = ""
    var pendingUltraDetailPass: Bool = false
    @Published var webSearchPref: String = "auto" // "auto" | "always" | "off"
    @Published var useCustomEndpoint: Bool = UserDefaults.standard.bool(forKey: "one_ai_use_custom_endpoint") {
        didSet { UserDefaults.standard.set(useCustomEndpoint, forKey: "one_ai_use_custom_endpoint") }
    }
    @Published var customBaseUrl: String = UserDefaults.standard.string(forKey: "one_ai_custom_base") ?? "http://localhost:11434/v1" {
        didSet { UserDefaults.standard.set(customBaseUrl, forKey: "one_ai_custom_base") }
    }
    @Published var customModel: String = UserDefaults.standard.string(forKey: "one_ai_custom_model") ?? "qwen3" {
        didSet { UserDefaults.standard.set(customModel, forKey: "one_ai_custom_model") }
    }
    @Published var customApiKey: String = ""
    @Published var ollamaChatModel: String = ""
    @Published var ollamaCrawlerModel: String = ""
    @Published var configStatusBanner: String = ""

    // Quota & Health
    @Published var quota = AIHubQuotaState()
    @Published var runtimeHealthSummary: String = "免费智能引擎在线"

    // Chat & Sessions
    @Published var sessions: [AIHubSessionItem] = []
    @Published var sessionSearchQuery: String = ""
    @Published var currentSessionId: String? = nil
    @Published var messages: [AIHubChatMessage] = []
    @Published var promptInput: String = ""
    @Published var isLoading: Bool = false
    @Published var privacyMode: Bool = false
    @Published var pendingAttachments: [AIHubChatAttachment] = []
    @Published var voiceOutput: Bool = false
    @Published var expandedThoughts: Set<String> = []
    @Published var copiedMessageId: String? = nil
    private var activeChatTask: Task<Void, Never>? = nil

    // Long-Term Memory Ledger
    @Published var memories: [AIHubMemoryItem] = []
    @Published var memorySearchQuery: String = ""
    @Published var newMemoryText: String = ""
    @Published var newMemoryCategory: String = "preference"
    @Published var isLoadingMemories: Bool = false

    // Cloud Workspace Files (/api/ai/files)
    @Published var workspaceFiles: [AIHubWorkspaceFile] = []
    @Published var isLoadingFiles: Bool = false
    @Published var newFileName: String = ""
    @Published var newFileContent: String = ""

    // Tools Catalog
    @Published var toolsCatalog: [AIHubToolItem] = []
    @Published var toolsTotalCount: Int = 0
    @Published var toolsAvailableCount: Int = 0
    @Published var isLoadingTools: Bool = false

    // Jarvis Level-4 Autonomous Computer-Use State
    @Published var jarvisGoalInput: String = ""
    @Published var jarvisSpeedMode: JarvisSpeedMode = .normal
    @Published var jarvisIsRunning: Bool = false
    @Published var jarvisActiveTaskId: String? = nil
    @Published var jarvisEvents: [JarvisStreamEventItem] = []
    @Published var jarvisTasks: [JarvisDurableTaskItem] = []
    @Published var jarvisPendingConfirmText: String? = nil
    @Published var jarvisTakeoverMessage: String? = nil
    @Published var jarvisSteerInput: String = ""
    @Published var jarvisStatusLine: String = "就绪 · 可接管浏览器与本机 Mac 自主完成任务"
    private var jarvisStreamTask: Task<Void, Never>? = nil

    // Siri Helper State
    @Published var siriStatusNote: String = ""

    // Sovereign Artifact Workbench, Artwork Lightbox & Personal Skills / MCP
    @Published var artifacts: [AIHubArtifactItem] = []
    @Published var selectedArtifactId: String? = nil
    @Published var showWorkbenchDrawer: Bool = false
    @Published var workbenchEditMode: Bool = false
    @Published var workbenchBanner: String = ""
    @Published var lightboxImage: AIHubGeneratedImage? = nil
    @Published var sovereignSkills: [SovereignSkillItem] = []
    @Published var sovereignMcpServers: [SovereignMcpServerItem] = []
    @Published var newSkillName: String = ""
    @Published var newSkillDirective: String = ""

    // Frontier ChatGPT/Gemini-Class Editing, Drag-Drop, Command Palette & Rolls-Royce Harness State
    @Published var editingMessageId: String? = nil
    @Published var editingMessageText: String = ""
    @Published var isDraggingFiles: Bool = false
    @Published var renamingSessionId: String? = nil
    @Published var renamingSessionTitle: String = ""
    @Published var showCommandPalette: Bool = false
    @Published var commandPaletteQuery: String = ""
    @Published var rollsRoyceRefineEnabled: Bool = {
        if UserDefaults.standard.object(forKey: "one_ai_rr_refine") == nil { return true }
        return UserDefaults.standard.bool(forKey: "one_ai_rr_refine")
    }() {
        didSet { UserDefaults.standard.set(rollsRoyceRefineEnabled, forKey: "one_ai_rr_refine") }
    }
    @Published var autoVerifyCodeEnabled: Bool = {
        if UserDefaults.standard.object(forKey: "one_ai_rr_autoverify") == nil { return true }
        return UserDefaults.standard.bool(forKey: "one_ai_rr_autoverify")
    }() {
        didSet { UserDefaults.standard.set(autoVerifyCodeEnabled, forKey: "one_ai_rr_autoverify") }
    }

    var slashSuggestions: [AIHubSlashSuggestion] {
        let trimmed = promptInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("/") else { return [] }
        let query = String(trimmed.dropFirst()).lowercased()
        var builtins: [AIHubSlashSuggestion] = [
            AIHubSlashSuggestion(id: "draw", command: "/draw ", title: "视觉绘画", subtitle: "ONE 视觉画室高清文生图 / 图生图", icon: "paintbrush.pointed.fill"),
            AIHubSlashSuggestion(id: "screen", command: "/screen ", title: "看我屏幕", subtitle: "立即捕捉当前 Mac 屏幕并深度分析", icon: "eye.fill"),
            AIHubSlashSuggestion(id: "think", command: "/think ", title: "深度推演", subtitle: "第一性原理与复杂逻辑推理", icon: "brain.head.profile"),
            AIHubSlashSuggestion(id: "fast", command: "/fast ", title: "极速响应", subtitle: "低延迟快速直答", icon: "bolt.fill"),
            AIHubSlashSuggestion(id: "research", command: "/research ", title: "全网深研", subtitle: "多源检索与带引用的深度报告", icon: "globe.asia.australia.fill"),
            AIHubSlashSuggestion(id: "code", command: "/code ", title: "代码工程", subtitle: "架构设计、代码实现与画布输出", icon: "chevron.left.forwardslash.chevron.right"),
            AIHubSlashSuggestion(id: "writing", command: "/writing ", title: "深度写作", subtitle: "结构化长文、报告与润色", icon: "doc.text.fill"),
            AIHubSlashSuggestion(id: "arena", command: "/arena ", title: "多模合议 PK", subtitle: "并行调度多套 2026 旗舰引擎同台对决并一键融合终稿", icon: "bolt.shield.fill"),
            AIHubSlashSuggestion(id: "council", command: "/council ", title: "圆桌辩论", subtitle: "3 位独立专家智能体同台交锋 + 主席裁决", icon: "person.3.fill"),
            AIHubSlashSuggestion(id: "futures", command: "/futures ", title: "平行未来", subtitle: "乐观 / 基准 / 黑天鹅 3 线量化沙盘推演", icon: "arrow.triangle.branch"),
            AIHubSlashSuggestion(id: "github", command: "/github ", title: "GitHub 开源雷达", subtitle: "实时检索全 GitHub 高星仓库、架构与 README", icon: "chevron.left.forwardslash.chevron.right"),
            AIHubSlashSuggestion(id: "arxiv", command: "/arxiv ", title: "arXiv 前沿论文", subtitle: "实时检索最新学术论文摘要与链接", icon: "book.pages.fill"),
            AIHubSlashSuggestion(id: "files", command: "/files ", title: "搜本机文件", subtitle: "通过 macOS Spotlight 毫秒检索电脑里的文件", icon: "folder.badge.magnifyingglass"),
            AIHubSlashSuggestion(id: "clip", command: "/clip ", title: "分析剪贴板", subtitle: "读取当前及历史剪贴板内容并立即分析", icon: "doc.on.clipboard.fill"),
            AIHubSlashSuggestion(id: "notes", command: "/notes ", title: "读 Apple 备忘录", subtitle: "桥接 macOS 原生备忘录列表与内容", icon: "note.text"),
            AIHubSlashSuggestion(id: "jarvis", command: "/jarvis ", title: "贾维斯接管", subtitle: "Level-5 自主操控浏览器与本机 Mac", icon: "cpu"),
            AIHubSlashSuggestion(id: "tools", command: "/tools", title: "云端工具目录", subtitle: "打开 AI 工作室查看全部可用工具", icon: "wrench.and.screwdriver"),
            AIHubSlashSuggestion(id: "traces", command: "/traces", title: "执行轨迹", subtitle: "查看最近推理与工具调用轨迹", icon: "list.bullet.rectangle"),
            AIHubSlashSuggestion(id: "health", command: "/health", title: "引擎健康探针", subtitle: "实时检测云端、Ollama 与 3 级免 Key 节点", icon: "waveform.path.ecg"),
            AIHubSlashSuggestion(id: "clear", command: "/clear", title: "清空当前对话", subtitle: "立即开启空白新对话", icon: "trash")
        ]
        for sk in sovereignSkills where sk.enabled {
            builtins.append(AIHubSlashSuggestion(
                id: "sk_\(sk.id)",
                command: "/\(sk.slug) ",
                title: sk.name,
                subtitle: sk.description.isEmpty ? "个人技能" : sk.description,
                icon: "wand.and.stars"
            ))
        }
        if query.isEmpty { return Array(builtins.prefix(8)) }
        return builtins.filter {
            $0.command.lowercased().contains(query) || $0.title.lowercased().contains(query)
        }.prefix(6).map { $0 }
    }

    static let memoryCategories: [(id: String, label: String)] = [
        ("preference", "偏好"),
        ("goal", "目标"),
        ("project", "项目"),
        ("habit", "习惯"),
        ("decision", "决策"),
        ("fact", "事实"),
        ("relationship", "关系")
    ]

    var activeSessionTitle: String {
        sessions.first(where: { $0.id == currentSessionId })?.title ?? "新对话"
    }

    static let starterPrompts: [String] = [
        "画一幅温润宣纸水墨山水画，留白意境，远山云雾",
        "帮我用清晰的结构梳理今天最重要的三件事",
        "全网深研：2026 年端侧 AI 与桌面 Agent 的核心演进",
        "开启圆桌辩论：独立开发者该先做深单品还是做生态平台？"
    ]

    static let jarvisStarterGoals: [String] = [
        "打开微信给我老婆发个你好",
        "让 AI 中心画一张超写实人像摄影",
        "打开浏览器搜索今天最重要的科技新闻",
        "打开备忘录新建一条明天上午九点开会"
    ]

    init() {
        self.baseURL = EarthOneLibraryStore.shared.baseURL
        resetMessages()
        Task { await bootstrap() }
    }

    var authToken: String {
        EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")
    }

    var persistentProfileKey: String {
        let key = "one_ai_native_profile_key"
        if let existing = UserDefaults.standard.string(forKey: key), !existing.isEmpty {
            return existing
        }
        let generated = "mac-\(UUID().uuidString.prefix(12).lowercased())"
        UserDefaults.standard.set(generated, forKey: key)
        return generated
    }

    var localBridgeToken: String {
        let paths = [
            "/Users/\(NSUserName())/.one-jarvis/bridge-token.txt",
            (NSHomeDirectory() as NSString).appendingPathComponent(".one-jarvis/bridge-token.txt")
        ]
        for p in paths {
            if let s = try? String(contentsOfFile: p, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
               !s.isEmpty {
                return s
            }
        }
        return ""
    }

    private func authorizedRequest(url: URL, method: String = "GET", includeJarvisHeaders: Bool = false) -> URLRequest {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 35
        req.setValue(baseURL, forHTTPHeaderField: "Origin")
        req.setValue("\(baseURL)/", forHTTPHeaderField: "Referer")
        req.setValue(persistentProfileKey, forHTTPHeaderField: "X-One-Profile-Key")
        if !authToken.isEmpty {
            req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
        }
        if includeJarvisHeaders {
            let bt = localBridgeToken
            if !bt.isEmpty { req.setValue(bt, forHTTPHeaderField: "X-Jarvis-Bridge-Token") }
        }
        return req
    }

    func resetMessages() {
        activeChatTask?.cancel()
        isLoading = false
        currentSessionId = nil
        pendingAttachments = []
        messages = []
    }

    func stopGenerating() {
        activeChatTask?.cancel()
        isLoading = false
        EarthOneHumanVoiceEngine.shared.stop()
        if let idx = messages.indices.last, messages[idx].role == "assistant",
           messages[idx].content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            messages[idx].content = "已停止生成。"
        }
    }

    func regenerateLastResponse() {
        guard !isLoading,
              let lastUser = messages.last(where: { $0.role == "user" && !$0.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) else {
            return
        }
        if let last = messages.last, last.role == "assistant" {
            messages.removeLast()
        }
        triggerSendPrompt(lastUser.content, forceVoiceReply: false)
    }

    func bootstrap() async {
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.fetchQuota() }
            group.addTask { await self.fetchSessions() }
            group.addTask { await self.fetchJarvisTasks() }
        }
    }

    // MARK: - Quota & Sessions

    func fetchQuota() async {
        guard let url = URL(string: "\(baseURL)/api/ai/quota") else { return }
        do {
            let (data, _) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (json["success"] as? Bool) == true else { return }
            var q = quota
            q.tier = (json["tier"] as? String) ?? q.tier
            q.isAdmin = (json["isAdmin"] as? Bool) ?? q.isAdmin
            q.hasLiveEngine = (json["hasLiveEngine"] as? Bool) ?? q.hasLiveEngine
            q.requestsToday = (json["requestsToday"] as? Int) ?? q.requestsToday
            q.dailyRequestLimit = (json["dailyRequestLimit"] as? Int) ?? q.dailyRequestLimit
            quota = q
            runtimeHealthSummary = q.hasLiveEngine ? "免费智能引擎在线" : "本地待机模式"
            if q.isAdmin { await fetchOllamaRoles() }
        } catch {}
    }

    func fetchSessions() async {
        guard let url = URL(string: "\(baseURL)/api/ai/sessions?channel=hub") else { return }
        do {
            let (data, _) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let raw = json["sessions"] as? [[String: Any]] else { return }
            sessions = raw.compactMap { s in
                guard let id = s["id"] as? String else { return nil }
                let title = ((s["title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                return AIHubSessionItem(
                    id: id,
                    title: title.isEmpty ? "新对话" : title,
                    channel: (s["channel"] as? String) ?? "hub",
                    updatedAt: formatShortDate((s["updatedAt"] as? String) ?? (s["updated_at"] as? String) ?? ""),
                    messageCount: (s["messageCount"] as? Int) ?? (s["message_count"] as? Int) ?? 0
                )
            }
        } catch {}
    }

    func openSession(_ session: AIHubSessionItem) async {
        guard let encoded = session.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "\(baseURL)/api/ai/sessions/\(encoded)/messages") else { return }
        activeWorkspace = .chat
        currentSessionId = session.id
        isLoading = true
        defer { isLoading = false }
        do {
            let (data, _) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rawMsgs = json["messages"] as? [[String: Any]] else { return }
            messages = rawMsgs.enumerated().compactMap { idx, m in
                let role = (m["role"] as? String) ?? "assistant"
                let content = (m["content"] as? String) ?? ""
                guard !content.isEmpty else { return nil }
                return AIHubChatMessage(
                    id: (m["id"] as? String) ?? "\(session.id)-\(idx)",
                    role: role,
                    content: content,
                    model: "ONE AI",
                    timestamp: formatShortTime((m["createdAt"] as? String) ?? (m["created_at"] as? String) ?? ""),
                    tokens: m["tokens"] as? Int,
                    attachmentCount: 0
                )
            }
        } catch {}
    }

    func deleteSession(_ sessionId: String) async {
        guard let encoded = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "\(baseURL)/api/ai/sessions/\(encoded)") else { return }
        _ = try? await URLSession.shared.data(for: authorizedRequest(url: url, method: "DELETE"))
        sessions.removeAll { $0.id == sessionId }
        if currentSessionId == sessionId { resetMessages() }
    }

    // MARK: - Sovereign Hub Streaming (/api/ai/hub-stream exact protocol -> fallback /api/ai/chat)

    func enhanceCurrentPrompt() {
        let raw = promptInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return }
        if raw.contains("【目标】") && raw.contains("【输出要求】") { return }
        let enhanced = """
【目标】\(raw)
【背景与标准】请对标世界顶级 AI 水准，先给出直接结论，再补充关键依据、可执行步骤与潜在风险。
【输出要求】表达清晰、重点突出、避免空话，必要时用结构化要点或对比说明。
"""
        promptInput = enhanced.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func triggerSendPrompt(_ customText: String? = nil, forceVoiceReply: Bool = false, overrideMode: SovereignTaskMode? = nil) {
        activeChatTask?.cancel()
        activeChatTask = Task { [weak self] in
            guard let self else { return }
            await self.sendPrompt(customText, forceVoiceReply: forceVoiceReply, overrideMode: overrideMode)
        }
    }

    func sendPrompt(_ customText: String? = nil, forceVoiceReply: Bool = false, overrideMode: SovereignTaskMode? = nil) async {
        let textToSend = (customText ?? promptInput).trimmingCharacters(in: .whitespacesAndNewlines)
        guard (!textToSend.isEmpty || !pendingAttachments.isEmpty), !isLoading else { return }

        // Instant UI-only slash commands (/clear, /tools, /traces, /health)
        let lowerTrim = textToSend.lowercased()
        if lowerTrim == "/clear" {
            if customText == nil { promptInput = "" }
            resetMessages()
            return
        }
        if lowerTrim == "/tools" {
            if customText == nil { promptInput = "" }
            studioTab = .tools
            showStudioSheet = true
            Task { await fetchToolsAndHealth() }
            return
        }
        if lowerTrim == "/traces" || lowerTrim == "/health" {
            if customText == nil { promptInput = "" }
            studioTab = .observability
            showStudioSheet = true
            Task {
                _ = await EarthOneDirectFreeAIRouter.shared.probeAllEngines(cloudBaseURL: baseURL, authToken: authToken)
                await AIHubObservabilityStore.shared.fetchTraces()
                await AIHubObservabilityStore.shared.fetchRuntimeHealth()
                await AIHubObservabilityStore.shared.fetchRefineryAndGraph()
            }
            return
        }

        activeWorkspace = .chat
        var attachmentsSnapshot = pendingAttachments
        let displayPrompt = textToSend.isEmpty ? "请仔细查看我上传的内容，并给出清晰有条理的分析与解答。" : textToSend
        messages.append(AIHubChatMessage(
            id: UUID().uuidString,
            role: "user",
            content: displayPrompt,
            model: "User",
            timestamp: currentTimeString(),
            tokens: nil,
            attachmentCount: attachmentsSnapshot.count
        ))
        if customText == nil { promptInput = "" }
        pendingAttachments = []
        isLoading = true

        let assistantId = UUID().uuidString
        messages.append(AIHubChatMessage(
            id: assistantId,
            role: "assistant",
            content: "",
            model: "ONE AI",
            timestamp: currentTimeString(),
            tokens: nil,
            attachmentCount: 0,
            statusNote: "正在思考..."
        ))

        defer { isLoading = false }

        let history: [[String: String]] = messages.dropLast().suffix(14).map {
            ["role": $0.role, "content": $0.content]
        }

        // Support instant slash commands (/draw, /screen, /think, /fast, /research, /code, /build, /writing, /council, /futures, /jarvis, plus custom sovereignSkills)
        var effectiveMode = overrideMode ?? taskMode
        var effectivePrompt = displayPrompt
        var matchedSkillDirective: String? = nil

        if effectivePrompt.lowercased().hasPrefix("/screen") || effectivePrompt.hasPrefix("/看屏") {
            let cleaned = effectivePrompt.replacingOccurrences(of: "^/(screen|看屏)\\s*", with: "", options: [.regularExpression, .caseInsensitive])
            effectivePrompt = cleaned.isEmpty ? "请帮我看看当前 Mac 屏幕上的内容，总结重点并告诉我下一步可以做什么。" : cleaned
            if attachmentsSnapshot.isEmpty {
                attachLiveScreenCapture()
                if let latest = pendingAttachments.last {
                    attachmentsSnapshot.append(latest)
                    pendingAttachments = []
                }
            }
        }
        if effectivePrompt.lowercased().hasPrefix("/draw ") || effectivePrompt.hasPrefix("/画图 ") {
            effectiveMode = .draw
            effectivePrompt = effectivePrompt.replacingOccurrences(of: "^/(draw|画图)\\s+", with: "", options: [.regularExpression, .caseInsensitive])
        } else if effectivePrompt.lowercased().hasPrefix("/think ") {
            effectiveMode = .think
            effectivePrompt = effectivePrompt.replacingOccurrences(of: "^/think\\s+", with: "", options: [.regularExpression, .caseInsensitive])
        } else if effectivePrompt.lowercased().hasPrefix("/fast ") {
            effectiveMode = .fast
            effectivePrompt = effectivePrompt.replacingOccurrences(of: "^/fast\\s+", with: "", options: [.regularExpression, .caseInsensitive])
        } else if effectivePrompt.lowercased().hasPrefix("/research ") {
            effectiveMode = .research
            effectivePrompt = effectivePrompt.replacingOccurrences(of: "^/research\\s+", with: "", options: [.regularExpression, .caseInsensitive])
        } else if effectivePrompt.lowercased().hasPrefix("/code ") || effectivePrompt.lowercased().hasPrefix("/build ") {
            effectiveMode = .build
            effectivePrompt = effectivePrompt.replacingOccurrences(of: "^/(code|build)\\s+", with: "", options: [.regularExpression, .caseInsensitive])
        } else if effectivePrompt.lowercased().hasPrefix("/writing ") {
            effectiveMode = .writing
            effectivePrompt = effectivePrompt.replacingOccurrences(of: "^/writing\\s+", with: "", options: [.regularExpression, .caseInsensitive])
        } else if effectivePrompt.lowercased().hasPrefix("/arena ") || effectivePrompt.hasPrefix("/合议 ") {
            effectiveMode = .arena
            effectivePrompt = effectivePrompt.replacingOccurrences(of: "^/(arena|合议)\\s+", with: "", options: [.regularExpression, .caseInsensitive])
        } else if effectivePrompt.lowercased().hasPrefix("/council ") {
            effectiveMode = .council
            effectivePrompt = effectivePrompt.replacingOccurrences(of: "^/council\\s+", with: "", options: [.regularExpression, .caseInsensitive])
        } else if effectivePrompt.lowercased().hasPrefix("/futures ") {
            effectiveMode = .futures
            effectivePrompt = effectivePrompt.replacingOccurrences(of: "^/futures\\s+", with: "", options: [.regularExpression, .caseInsensitive])
        } else if effectivePrompt.lowercased().hasPrefix("/jarvis ") {
            let goal = effectivePrompt.replacingOccurrences(of: "^/jarvis\\s+", with: "", options: [.regularExpression, .caseInsensitive])
            isLoading = false
            startJarvisGoal(goal)
            return
        } else if effectivePrompt.hasPrefix("/") {
            for sk in sovereignSkills where sk.enabled {
                let prefix = "/\(sk.slug)"
                if effectivePrompt.lowercased().hasPrefix(prefix.lowercased()) {
                    matchedSkillDirective = sk.systemDirective
                    let stripped = String(effectivePrompt.dropFirst(prefix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
                    effectivePrompt = stripped.isEmpty ? sk.name : stripped
                    break
                }
            }
        }

        if let directive = matchedSkillDirective, !directive.isEmpty {
            effectivePrompt = "【专属技能指令】\n\(directive)\n\n【用户请求】\n\(effectivePrompt)"
        }

        // Zero-Button Auto-SuperBrain Intent Orchestrator (automatically fires J.A.R.V.I.S. / Screen Vision / Deep Research / Code Sandbox / Arena / PDF!)
        let autoDecision = EarthOneAutoSuperBrain.orchestrate(
            prompt: effectivePrompt,
            selectedMode: effectiveMode,
            hasAttachments: !attachmentsSnapshot.isEmpty
        )
        effectiveMode = autoDecision.resolvedMode

        // Seamless AI Center -> J.A.R.V.I.S. Level-5 Mac Execution Symbiosis
        if autoDecision.shouldDelegateToJarvis {
            updateAssistant(id: assistantId) { m in
                m.model = "J.A.R.V.I.S. Level-5"
                m.planSteps = [AIHubPlanStep(id: "jarvis_exec", label: "贾维斯全机接管执行", status: "running", detail: effectivePrompt)]
                m.statusNote = "贾维斯正在本机直接执行…"
            }
            switch JarvisUniversalRouter.classify(effectivePrompt) {
            case .directLocalMacAction(let title, let detail, let execute):
                let (ok, summary) = await Task.detached(priority: .userInitiated) { execute() }.value
                updateAssistant(id: assistantId) { m in
                    m.planSteps = [AIHubPlanStep(id: "jarvis_exec", label: title, status: ok ? "done" : "error", detail: detail)]
                    m.content = "**\(title)**\n\n\(summary)"
                    m.statusNote = nil
                }
                persistCurrentSessionToVault()
                return
            default:
                startJarvisGoal(effectivePrompt)
                updateAssistant(id: assistantId) { m in
                    m.planSteps = [AIHubPlanStep(id: "jarvis_exec", label: "已交由贾维斯 16 轮自主引擎执行", status: "done", detail: "灵动岛实时播报进度")]
                    m.content = "已将该任务交给 **J.A.R.V.I.S. Level-5** 在本机自主执行，顶部灵动岛将实时汇报进展。"
                    m.statusNote = nil
                }
                persistCurrentSessionToVault()
                return
            }
        }

        // Zero-Button Auto-Screen Vision capture when user asks about what's on their Mac screen!
        if autoDecision.shouldAutoSnapScreen && attachmentsSnapshot.isEmpty {
            attachLiveScreenCapture()
            if let latest = pendingAttachments.last {
                attachmentsSnapshot.append(latest)
                pendingAttachments = []
                updateAssistant(id: assistantId) { m in
                    m.planSteps.append(AIHubPlanStep(id: "auto_eye", label: "自动捕捉当前 Mac 屏幕", status: "done", detail: "已附加实时屏幕视觉"))
                }
            }
        }
        if let reason = autoDecision.autoReasonLabel, !autoDecision.shouldAutoSnapScreen {
            updateAssistant(id: assistantId) { m in
                m.planSteps.append(AIHubPlanStep(id: "auto_route", label: reason, status: "done", detail: "零按钮智能路由"))
            }
        }

        // Sovereign Brand Identity, Persona, Project & Local Long-Term Memory Injection
        let vault = EarthOneSovereignVault.shared
        let brandName = vault.effectiveBrandName
        let activePersona = vault.activePersona
        let activeProject = vault.activeProject
        let newlyCapturedMemories = vault.captureMemoryFromPromptIfNeeded(effectivePrompt)
        if !newlyCapturedMemories.isEmpty {
            updateAssistant(id: assistantId) { m in
                m.savedMemoryLabels.append(contentsOf: newlyCapturedMemories)
            }
        }
        if !vault.localMemories.isEmpty {
            updateAssistant(id: assistantId) { m in
                m.recalledMemoryCount = max(m.recalledMemoryCount, min(vault.localMemories.count, 10))
            }
        }
        let sovereignSystemPrompt = vault.brand.buildSystemPrompt(
            persona: activePersona,
            project: activeProject,
            memories: vault.localMemories,
            modeLabel: effectiveMode.label
        )
        let turnStartTime = CFAbsoluteTimeGetCurrent()
        if currentSessionId == nil || currentSessionId?.isEmpty == true {
            currentSessionId = "local-\(UUID().uuidString.prefix(12).lowercased())"
        }

        let wantsDrawing = (effectiveMode == .draw) || JarvisWakeMatcher.isDrawingIntent(effectivePrompt)
        var outboundPrompt = effectivePrompt

        // Rolls-Royce Stage 0: Exact Symbolic Math Verifier + Hybrid RAG 2.0 + Autonomous Native MCP/GitHub/arXiv/Mac Tools (<15ms local!)
        var harnessContextBlocks: [String] = []
        if !wantsDrawing {
            if let exactMathHint = await EarthOneExactMathVerifier.computeExactHintIfApplicable(prompt: effectivePrompt) {
                harnessContextBlocks.append(exactMathHint)
                updateAssistant(id: assistantId) { m in
                    m.planSteps.append(AIHubPlanStep(id: "rr_math", label: "本机精确数学验算", status: "done", detail: "已锁定精确数值"))
                }
            }
            let ragHits = EarthOneLocalRAGStore.shared.retrieve(query: effectivePrompt, projectId: activeProject?.id, topK: 5)
            if !ragHits.isEmpty {
                harnessContextBlocks.append(EarthOneLocalRAGStore.buildRAGPromptContext(hits: ragHits))
                let docNames = Array(Set(ragHits.map(\.fileName))).prefix(3).joined(separator: "、")
                updateAssistant(id: assistantId) { m in
                    m.planSteps.append(AIHubPlanStep(id: "rr_rag", label: "混合 RAG 2.0 召回（BM25+语义）", status: "done", detail: "\(ragHits.count) 片段 · \(docNames)"))
                }
            }
            let toolBundle = await EarthOneAgenticToolLoop.runRelevantTools(prompt: effectivePrompt, mode: effectiveMode)
            if !toolBundle.records.isEmpty {
                harnessContextBlocks.append(toolBundle.contextText)
                let toolCitations = toolBundle.citations.map { AIHubSourceCitation(id: $0.id, title: $0.title, url: $0.url) }
                updateAssistant(id: assistantId) { m in
                    for rec in toolBundle.records {
                        m.planSteps.append(AIHubPlanStep(id: rec.id, label: rec.toolName, status: rec.succeeded ? "done" : "error", detail: rec.summary))
                    }
                    if !toolCitations.isEmpty {
                        m.sources.append(contentsOf: toolCitations)
                    }
                }
            }
        }

        if !wantsDrawing && (activePersona.id != "one-apex" || activeProject != nil || !harnessContextBlocks.isEmpty) {
            var ctxPrefix: [String] = []
            if activePersona.id != "one-apex" {
                ctxPrefix.append("【当前角色：\(activePersona.name)】\(activePersona.systemPrompt)")
            }
            if let proj = activeProject {
                ctxPrefix.append("【项目空间：\(proj.name)】\(proj.instructions)")
                if !proj.knowledgeNotes.isEmpty {
                    ctxPrefix.append("【项目知识】\(String(proj.knowledgeNotes.prefix(4000)))")
                }
            }
            ctxPrefix.append(contentsOf: harnessContextBlocks)
            if !ctxPrefix.isEmpty {
                outboundPrompt = ctxPrefix.joined(separator: "\n\n") + "\n\n【用户问题】\n" + effectivePrompt
            }
        }

        // Mode: Multi-Model Sovereign Arena (Parallel Flagship Showdown -> Optional 1-Click Master Synthesis)
        if effectiveMode == .arena && !wantsDrawing && !Task.isCancelled {
            updateAssistant(id: assistantId) { m in
                m.model = "\(brandName) · 多模合议"
                m.planSteps = [
                    AIHubPlanStep(id: "arena_dispatch", label: "并行调度多套旗舰智核", status: "running", detail: "同台独立推演中…")
                ]
                m.statusNote = "正在并发调度多套旗舰引擎同台对决…"
            }
            let arenaEntries = await EarthOneSovereignArena.runParallelShowdown(
                prompt: effectivePrompt,
                history: history,
                systemPrompt: sovereignSystemPrompt,
                brandName: brandName
            )
            if !arenaEntries.isEmpty {
                let elapsed = max(0.2, CFAbsoluteTimeGetCurrent() - turnStartTime)
                updateAssistant(id: assistantId) { m in
                    m.arenaEntries = arenaEntries
                    m.planSteps = [
                        AIHubPlanStep(id: "arena_dispatch", label: "并行调度多套旗舰智核", status: "done", detail: "\(arenaEntries.count) 套智核已完成独立推演")
                    ]
                    m.thinkingSeconds = (elapsed * 10).rounded() / 10
                    m.tokensPerSecond = arenaEntries.first?.tokensPerSecond
                    m.content = arenaEntries.first?.content ?? ""
                    m.statusNote = nil
                }
                persistCurrentSessionToVault()
                return
            }
        }

        // Mode: Native Multi-Agent Council (圆桌辩论 — 100% Zero-Cloud Capable!)
        if effectiveMode == .council && !wantsDrawing && !Task.isCancelled {
            updateAssistant(id: assistantId) { m in
                m.model = "\(brandName) · 圆桌多智能体"
                m.statusNote = "正在召集 3 位独立专家智能体同台交锋…"
            }
            if let councilRes = await EarthOneMultiAgentOrchestrator.runNativeCouncil(
                prompt: effectivePrompt,
                brandName: brandName,
                onStep: { stepId, label, detail in
                    self.updateAssistant(id: assistantId) { m in
                        m.statusNote = "\(label) · \(detail)"
                        if let idx = m.planSteps.firstIndex(where: { $0.id == stepId }) {
                            m.planSteps[idx].status = "done"
                            m.planSteps[idx].detail = detail
                        } else {
                            m.planSteps.append(AIHubPlanStep(id: stepId, label: label, status: "done", detail: detail))
                        }
                    }
                }
            ) {
                let elapsed = max(0.3, CFAbsoluteTimeGetCurrent() - turnStartTime)
                updateAssistant(id: assistantId) { m in
                    m.councilTurns = councilRes.turns
                    m.content = councilRes.synthesis
                    m.thinkingSeconds = (elapsed * 10).rounded() / 10
                    m.followups = EarthOneRollsRoyceBrain.buildGuaranteedFollowups(prompt: effectivePrompt, mode: .council, hasCode: false)
                    m.statusNote = nil
                }
                persistCurrentSessionToVault()
                return
            }
        }

        // Mode: Native Futures Sandbox (未来沙盘 — 100% Zero-Cloud Capable!)
        if effectiveMode == .futures && !wantsDrawing && !Task.isCancelled {
            updateAssistant(id: assistantId) { m in
                m.model = "\(brandName) · 未来沙盘引擎"
                m.statusNote = "正在构建 1-5 年多时间线量化未来分支…"
            }
            if let futuresRes = await EarthOneMultiAgentOrchestrator.runNativeFuturesSandbox(
                prompt: effectivePrompt,
                brandName: brandName,
                onStep: { stepId, label, detail in
                    self.updateAssistant(id: assistantId) { m in
                        m.statusNote = "\(label) · \(detail)"
                        if let idx = m.planSteps.firstIndex(where: { $0.id == stepId }) {
                            m.planSteps[idx].status = "done"
                            m.planSteps[idx].detail = detail
                        } else {
                            m.planSteps.append(AIHubPlanStep(id: stepId, label: label, status: "done", detail: detail))
                        }
                    }
                }
            ) {
                let elapsed = max(0.3, CFAbsoluteTimeGetCurrent() - turnStartTime)
                updateAssistant(id: assistantId) { m in
                    m.futureBranches = futuresRes.branches
                    m.content = futuresRes.summaryMarkdown
                    m.thinkingSeconds = (elapsed * 10).rounded() / 10
                    m.followups = EarthOneRollsRoyceBrain.buildGuaranteedFollowups(prompt: effectivePrompt, mode: .futures, hasCode: false)
                    m.statusNote = nil
                }
                persistCurrentSessionToVault()
                return
            }
        }

        var outboundStyleKey = imageStyle.rawValue
        if wantsDrawing {
            effectiveMode = .draw
            let ultraPass = pendingUltraDetailPass
            pendingUltraDetailPass = false
            let directed = EarthOnePhotorealisticDirector.composePrompt(
                rawPrompt: effectivePrompt,
                style: imageStyle,
                lighting: imageLighting,
                lens: imageLens,
                ultraDetailPass: ultraPass
            )
            outboundPrompt = directed.prompt
            outboundStyleKey = directed.serverStyleKey
            let studioNote = (imageStyle == .photoreal || imageStyle == .cinema)
                ? "ONE 超写实光学画室正在拍摄（\(imageLens.label) · \(imageLighting.label)）…"
                : "ONE 视觉画室正在绘制高清画面…"
            updateAssistant(id: assistantId) { m in m.statusNote = studioNote }
        }

        let normalizedWebSearch = (webSearchPref == "on") ? "always" : webSearchPref

        // Exact HubStreamRequest contract from server/ai/hubOrchestrator.ts (raw NDJSON)
        var streamBody: [String: Any] = [
            "prompt": outboundPrompt,
            "history": history,
            "modelId": useCustomEndpoint ? "custom" : Self.normalizedHubModelId(selectedFreeModelId),
            "mode": effectiveMode.rawValue,
            "imageAspectRatio": imageAspectRatio.rawValue,
            "imageStyle": outboundStyleKey,
            "webSearch": normalizedWebSearch,
            "preferFastest": (effectiveMode == .auto || effectiveMode == .fast),
            "preferGeminiFirst": (effectiveMode == .think || effectiveMode == .research || effectiveMode == .council || effectiveMode == .futures),
            "lang": "zh",
            "profileKey": persistentProfileKey,
            "voiceMode": voiceOutput || forceVoiceReply
        ]
        if let sid = currentSessionId, !sid.isEmpty {
            streamBody["sessionId"] = sid
        }
        if !attachmentsSnapshot.isEmpty {
            let textDocs = attachmentsSnapshot.compactMap { att -> String? in
                guard let txt = att.plainTextContent, !txt.isEmpty else { return nil }
                return "[\(att.filename)]\n\(String(txt.prefix(18000)))"
            }
            if !textDocs.isEmpty {
                streamBody["attachmentText"] = String(textDocs.joined(separator: "\n\n---\n\n").prefix(24000))
            }
            let binaryAtts = attachmentsSnapshot.filter { !$0.rawBase64.isEmpty && ($0.kind == "image" || $0.kind == "video" || $0.plainTextContent == nil) }
            if !binaryAtts.isEmpty {
                streamBody["mediaAttachments"] = binaryAtts.map { att in
                    [
                        "kind": att.kind,
                        "name": att.filename,
                        "mimeType": att.mimeType,
                        "dataBase64": att.rawBase64
                    ]
                }
            }
        }
        if useCustomEndpoint {
            streamBody["baseUrl"] = customBaseUrl
            streamBody["customModel"] = customModel
            if !customApiKey.isEmpty { streamBody["apiKey"] = customApiKey }
        }

        var streamedSuccess = false
        if !wantsDrawing && !useCustomEndpoint && EarthOneOllamaClient.shared.preferLocalOllama {
            updateAssistant(id: assistantId) { m in m.statusNote = "正在调用本机 Ollama 离线模型…" }
            if let localRes = await EarthOneOllamaClient.shared.chat(prompt: effectivePrompt, history: history) {
                streamedSuccess = true
                updateAssistant(id: assistantId) { m in
                    m.model = "本地 Ollama · \(localRes.model)"
                    m.content = localRes.reply
                    m.statusNote = nil
                }
            }
        }
        if !wantsDrawing && !streamedSuccess, !useCustomEndpoint, let streamURL = URL(string: "\(baseURL)/api/ai/hub-stream") {
            var req = authorizedRequest(url: streamURL, method: "POST")
            req.timeoutInterval = 180
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue("application/x-ndjson, text/event-stream, application/json", forHTTPHeaderField: "Accept")
            req.httpBody = try? JSONSerialization.data(withJSONObject: streamBody)

            do {
                let (bytes, resp) = try await URLSession.shared.bytes(for: req)
                if let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                    var accumulated = ""
                    var thoughtAccum = ""
                    var firstTokenStamp: CFAbsoluteTime? = nil
                    for try await rawLine in bytes.lines {
                        if Task.isCancelled { break }
                        let trimmedLine = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !trimmedLine.isEmpty else { continue }
                        // Accept BOTH raw NDJSON (`{...}`) emitted by hubOrchestrator.ts AND optional `data: {...}` SSE lines!
                        let payload = trimmedLine.hasPrefix("data:")
                            ? String(trimmedLine.dropFirst(5)).trimmingCharacters(in: .whitespacesAndNewlines)
                            : trimmedLine
                        if payload == "[DONE]" { break }
                        guard payload.hasPrefix("{"),
                              let data = payload.data(using: .utf8),
                              let ev = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }

                        if let sid = ev["sessionId"] as? String, !sid.isEmpty { currentSessionId = sid }
                        let type = (ev["type"] as? String) ?? ""

                        switch type {
                        case "delta", "token", "text":
                            let chunk = (ev["text"] as? String) ?? (ev["delta"] as? String) ?? ""
                            if !chunk.isEmpty {
                                if firstTokenStamp == nil { firstTokenStamp = CFAbsoluteTimeGetCurrent() }
                                accumulated += chunk
                                streamedSuccess = true
                                updateAssistant(id: assistantId) { m in
                                    m.model = "\(brandName) · \(vault.effectiveCodename)"
                                    m.content = thoughtAccum.isEmpty ? accumulated : "<think>\(thoughtAccum)</think>\n\(accumulated)"
                                    m.statusNote = nil
                                }
                            }
                        case "thinking_delta", "thought", "thinking":
                            let chunk = (ev["text"] as? String) ?? (ev["delta"] as? String) ?? ""
                            if !chunk.isEmpty {
                                thoughtAccum += chunk
                                updateAssistant(id: assistantId) { m in
                                    m.content = "<think>\(thoughtAccum)</think>\n\(accumulated)"
                                    if accumulated.isEmpty { m.statusNote = "深度思考中..." }
                                }
                            }
                        case "recalled_memories":
                            if let items = ev["items"] as? [[String: Any]] {
                                updateAssistant(id: assistantId) { m in m.recalledMemoryCount = items.count }
                            }
                        case "sources":
                            if let results = ev["results"] as? [[String: Any]] {
                                let parsed: [AIHubSourceCitation] = results.prefix(8).compactMap { r in
                                    guard let urlStr = r["url"] as? String, !urlStr.isEmpty else { return nil }
                                    let title = (r["title"] as? String) ?? urlStr
                                    return AIHubSourceCitation(id: urlStr, title: title, url: urlStr)
                                }
                                if !parsed.isEmpty {
                                    updateAssistant(id: assistantId) { m in m.sources = parsed }
                                }
                            }
                        case "council_turn":
                            if let turn = ev["turn"] as? [String: Any] {
                                let speaker = (turn["nameZh"] as? String) ?? (turn["citizenName"] as? String) ?? (turn["speaker"] as? String) ?? "智核专家"
                                let text = (turn["argument"] as? String) ?? (turn["text"] as? String) ?? (turn["content"] as? String) ?? ""
                                let roleZh = (turn["roleZh"] as? String) ?? ""
                                let stance = (turn["stance"] as? String) ?? ""
                                if !text.isEmpty {
                                    streamedSuccess = true
                                    updateAssistant(id: assistantId) { m in
                                        m.councilTurns.append(AIHubCouncilTurn(id: UUID().uuidString, speaker: speaker, text: text, roleZh: roleZh, stance: stance))
                                    }
                                }
                            }
                        case "futures_branches":
                            if let branches = ev["branches"] as? [[String: Any]] {
                                let parsed: [AIHubFutureBranch] = branches.compactMap { b in
                                    let label = (b["labelZh"] as? String) ?? (b["labelEn"] as? String) ?? "推演路径"
                                    let headline = (b["headline"] as? String) ?? ""
                                    let tipping = (b["tippingPoint"] as? String) ?? ""
                                    let up = (b["upsideScore"] as? Int) ?? 70
                                    let risk = (b["riskScore"] as? Int) ?? 30
                                    let oneY = (b["oneYearOutcome"] as? String) ?? ""
                                    let fiveY = (b["fiveYearOutcome"] as? String) ?? ""
                                    let move = (b["firstMove"] as? String) ?? ""
                                    guard !headline.isEmpty else { return nil }
                                    return AIHubFutureBranch(id: UUID().uuidString, label: label, headline: headline, tippingPoint: tipping, upsideScore: up, riskScore: risk, oneYearOutcome: oneY, fiveYearOutcome: fiveY, firstMove: move)
                                }
                                if !parsed.isEmpty {
                                    streamedSuccess = true
                                    updateAssistant(id: assistantId) { m in m.futureBranches = parsed }
                                }
                            }
                        case "generated_images":
                            if let imgs = ev["images"] as? [[String: Any]] {
                                let parsed: [AIHubGeneratedImage] = imgs.compactMap { im in
                                    guard let rawUrl = im["url"] as? String, !rawUrl.isEmpty else { return nil }
                                    let resolved = rawUrl.hasPrefix("http") ? rawUrl : "\(self.baseURL)\(rawUrl.hasPrefix("/") ? "" : "/")\(rawUrl)"
                                    return AIHubGeneratedImage(
                                        id: (im["id"] as? String) ?? UUID().uuidString,
                                        url: resolved,
                                        prompt: (im["prompt"] as? String) ?? effectivePrompt,
                                        caption: (im["caption"] as? String) ?? effectivePrompt,
                                        aspectRatio: (im["aspectRatio"] as? String) ?? self.imageAspectRatio.rawValue,
                                        engineLabel: (im["engineLabel"] as? String) ?? "ONE 视觉画室"
                                    )
                                }
                                if !parsed.isEmpty {
                                    streamedSuccess = true
                                    updateAssistant(id: assistantId) { m in
                                        m.generatedImages.append(contentsOf: parsed)
                                        m.statusNote = nil
                                    }
                                }
                            }
                        case "followups":
                            if let items = ev["items"] as? [String], !items.isEmpty {
                                updateAssistant(id: assistantId) { m in m.followups = Array(items.prefix(3)) }
                            }
                        case "plan":
                            if let rawSteps = ev["steps"] as? [[String: Any]] {
                                let parsedSteps: [AIHubPlanStep] = rawSteps.compactMap { s in
                                    guard let sid = s["id"] as? String else { return nil }
                                    let lbl = (s["label"] as? String) ?? sid
                                    let st = (s["status"] as? String) ?? "running"
                                    let dt = (s["detail"] as? String) ?? ""
                                    return AIHubPlanStep(id: sid, label: lbl, status: st, detail: dt)
                                }
                                if !parsedSteps.isEmpty {
                                    updateAssistant(id: assistantId) { m in
                                        m.planSteps = parsedSteps
                                        if m.content.isEmpty, let running = parsedSteps.first(where: { $0.status == "running" }) {
                                            m.statusNote = running.label
                                        }
                                    }
                                }
                            }
                        case "step", "tool_call":
                            let sid = (ev["id"] as? String) ?? (ev["name"] as? String) ?? (ev["tool"] as? String) ?? UUID().uuidString
                            let status = (ev["status"] as? String) ?? "running"
                            let detail = (ev["detail"] as? String) ?? (ev["label"] as? String) ?? ""
                            let mapLabel: [String: String] = [
                                "intent": "理解意图与规划路径",
                                "search": "全网实时检索",
                                "read": "深度阅读多源网页",
                                "synthesize": "整合推演与撰写",
                                "draw": "光学画室渲染画面",
                                "council": "多智核圆桌辩论",
                                "futures": "平行未来情景推演"
                            ]
                            let label = mapLabel[sid] ?? (detail.isEmpty ? sid : detail)
                            updateAssistant(id: assistantId) { m in
                                if let idx = m.planSteps.firstIndex(where: { $0.id == sid }) {
                                    m.planSteps[idx].status = status
                                    if !detail.isEmpty { m.planSteps[idx].detail = detail }
                                } else {
                                    m.planSteps.append(AIHubPlanStep(id: sid, label: label, status: status, detail: detail))
                                }
                                if m.content.isEmpty {
                                    m.statusNote = detail.isEmpty ? label : "\(label) · \(detail)"
                                }
                            }
                        case "client_action":
                            if let actionObj = ev["action"] as? [String: Any] {
                                let actType = (actionObj["type"] as? String) ?? ""
                                if actType == "open_url", let u = actionObj["url"] as? String, let url = URL(string: u) {
                                    NSWorkspace.shared.open(url)
                                } else if (actType == "navigate" || actType == "navigate_tab"), let tab = (actionObj["tab"] as? String) ?? (actionObj["target"] as? String) {
                                    NotificationCenter.default.post(name: .earthOneSwitchMainTab, object: nil, userInfo: ["tab": tab])
                                }
                            }
                        case "replace_answer":
                            if let refined = ev["text"] as? String, !refined.isEmpty {
                                accumulated = refined
                                streamedSuccess = true
                                updateAssistant(id: assistantId) { m in
                                    m.content = thoughtAccum.isEmpty ? refined : "<think>\(thoughtAccum)</think>\n\(refined)"
                                    m.statusNote = nil
                                }
                            }
                        case "artifact":
                            if let art = ev["artifact"] as? [String: Any] {
                                let aid = (art["id"] as? String) ?? UUID().uuidString
                                let title = (art["title"] as? String) ?? "生成作品"
                                let lang = (art["language"] as? String) ?? (art["type"] as? String) ?? "text"
                                let body = (art["content"] as? String) ?? (art["code"] as? String) ?? ""
                                if !body.isEmpty {
                                    let df = DateFormatter(); df.dateFormat = "HH:mm"
                                    let item = AIHubArtifactItem(id: aid, title: title, language: lang, content: body, version: 1, createdAt: df.string(from: Date()))
                                    updateAssistant(id: assistantId) { m in
                                        if !m.artifacts.contains(where: { $0.id == aid }) {
                                            m.artifacts.append(item)
                                        }
                                    }
                                    if !self.artifacts.contains(where: { $0.id == aid }) {
                                        self.artifacts.append(item)
                                        self.selectedArtifactId = aid
                                    }
                                }
                            }
                        case "memory_saved":
                            if let items = ev["items"] as? [[String: Any]] {
                                let labels = items.compactMap { ($0["text"] as? String) ?? ($0["summary"] as? String) ?? ($0["title"] as? String) }
                                if !labels.isEmpty {
                                    updateAssistant(id: assistantId) { m in
                                        m.savedMemoryLabels.append(contentsOf: labels.prefix(4))
                                    }
                                }
                            }
                        case "quality_report":
                            let score = (ev["score"] as? Int) ?? Int((ev["score"] as? Double) ?? 0)
                            let gain = (ev["qualityGain"] as? Int) ?? Int((ev["qualityGain"] as? Double) ?? 0)
                            let verdict = (ev["verdict"] as? String) ?? ""
                            let cites = (ev["validCitations"] as? Int) ?? 0
                            let tools = (ev["toolsUsedCount"] as? Int) ?? 0
                            updateAssistant(id: assistantId) { m in
                                m.qualityReport = AIHubQualityReport(score: score, qualityGain: gain, verdict: verdict, validCitations: cites, toolsUsedCount: tools)
                            }
                        case "refinery_meta":
                            let lane = (ev["laneLabel"] as? String) ?? (ev["lane"] as? String) ?? ""
                            if !lane.isEmpty {
                                updateAssistant(id: assistantId) { m in m.refineryLaneLabel = lane }
                            }
                        case "society_meta":
                            if let citizen = ev["citizen"] as? [String: Any],
                               let nameZh = citizen["nameZh"] as? String, !nameZh.isEmpty {
                                updateAssistant(id: assistantId) { m in m.societyCitizenName = nameZh }
                            }
                        case "nexus_dispatch":
                            if let grade = ev["grade"] as? String, !grade.isEmpty {
                                updateAssistant(id: assistantId) { m in m.nexusGrade = grade }
                            }
                        case "tool_result":
                            let tName = (ev["name"] as? String) ?? (ev["tool"] as? String) ?? "tool"
                            let ok = (ev["ok"] as? Bool) ?? true
                            let ms = (ev["durationMs"] as? Int) ?? 0
                            let summary = (ev["summary"] as? String) ?? ""
                            let detailText = ms > 0 ? "\(summary.isEmpty ? tName : summary) · \(ms)ms" : (summary.isEmpty ? tName : summary)
                            updateAssistant(id: assistantId) { m in
                                if let idx = m.planSteps.firstIndex(where: { $0.id == tName }) {
                                    m.planSteps[idx].status = ok ? "done" : "error"
                                    m.planSteps[idx].detail = detailText
                                } else {
                                    m.planSteps.append(AIHubPlanStep(id: tName, label: tName, status: ok ? "done" : "error", detail: detailText))
                                }
                            }
                        case "browser_open":
                            if let urlStr = (ev["primaryUrl"] as? String) ?? (ev["url"] as? String), let u = URL(string: urlStr) {
                                NSWorkspace.shared.open(u)
                            }
                        case "done":
                            let totalSec = max(0.15, CFAbsoluteTimeGetCurrent() - turnStartTime)
                            let thinkSec = max(0.1, (firstTokenStamp ?? CFAbsoluteTimeGetCurrent()) - turnStartTime)
                            let estTokens = Double(max(1, accumulated.count)) / 1.8
                            updateAssistant(id: assistantId) { m in
                                m.statusNote = nil
                                m.thinkingSeconds = (thinkSec * 10).rounded() / 10
                                m.tokensPerSecond = (estTokens / totalSec).rounded()
                            }
                        case "error":
                            let errText = (ev["error"] as? String) ?? "云端流式响应出现异常"
                            if accumulated.isEmpty {
                                updateAssistant(id: assistantId) { m in m.statusNote = "云端流式异常（\(errText)），正在自动切换备用引擎…" }
                            }
                        default:
                            break
                        }
                    }
                }
            } catch {}
        }

        // If cloud stream returned remote generated_images, cache them locally for instant zero-fail NSImage display
        if wantsDrawing && streamedSuccess && !Task.isCancelled {
            if let idx = messages.firstIndex(where: { $0.id == assistantId }), !messages[idx].generatedImages.isEmpty {
                var updatedImgs = messages[idx].generatedImages
                for i in updatedImgs.indices {
                    if !updatedImgs[i].url.hasPrefix("file://"),
                       let localFile = await EarthOneNativeImageRenderer.shared.downloadToLocalCache(remoteURLString: updatedImgs[i].url, authToken: authToken) {
                        updatedImgs[i] = AIHubGeneratedImage(
                            id: updatedImgs[i].id,
                            url: localFile.absoluteString,
                            prompt: updatedImgs[i].prompt,
                            caption: updatedImgs[i].caption,
                            aspectRatio: updatedImgs[i].aspectRatio,
                            engineLabel: updatedImgs[i].engineLabel
                        )
                    }
                }
                updateAssistant(id: assistantId) { m in m.generatedImages = updatedImgs }
            }
        }

        // Sovereign Own Image Engine — ZERO Pollinations / ZERO low-quality public free image scrapers!
        if wantsDrawing && !Task.isCancelled {
            let ultraPass = pendingUltraDetailPass
            pendingUltraDetailPass = false
            updateAssistant(id: assistantId) { m in
                m.content = ""
                m.statusNote = "正在调用 EARTH ONE 自有画图引擎渲染高清画面…"
            }
            let outcome = await EarthOneNativeImageRenderer.shared.renderWithOwnEngine(
                rawPrompt: effectivePrompt,
                style: imageStyle,
                lighting: imageLighting,
                lens: imageLens,
                aspectRatio: imageAspectRatio,
                ultraDetailPass: ultraPass,
                baseURL: baseURL,
                authToken: authToken,
                onProgress: { note in
                    Task { @MainActor in
                        self.updateAssistant(id: assistantId) { m in m.statusNote = note }
                    }
                }
            )
            if let art = outcome.artwork {
                streamedSuccess = true
                let genImg = AIHubGeneratedImage(
                    id: UUID().uuidString,
                    url: art.localFileURL.absoluteString,
                    prompt: effectivePrompt,
                    caption: effectivePrompt,
                    aspectRatio: imageAspectRatio.rawValue,
                    engineLabel: art.engineLabel
                )
                updateAssistant(id: assistantId) { m in
                    m.generatedImages.append(genImg)
                    m.content = "已通过自有画图引擎生成：\(effectivePrompt)"
                    m.statusNote = nil
                }
            } else {
                streamedSuccess = true
                updateAssistant(id: assistantId) { m in
                    m.content = outcome.failureHint
                    m.statusNote = nil
                }
            }
        }

        // Fallback to /api/ai/chat -> Tier-2 Local Ollama -> Tier-3 Zero-Key Direct Free AI Router
        if !wantsDrawing && !streamedSuccess && !Task.isCancelled {
            var fallbackSucceeded = false
            if let url = URL(string: "\(baseURL)/api/ai/chat") {
                var req = authorizedRequest(url: url, method: "POST")
                req.timeoutInterval = 90
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                var chatBody: [String: Any] = [
                    "prompt": effectivePrompt,
                    "modelId": useCustomEndpoint ? "custom" : Self.normalizedHubModelId(selectedFreeModelId),
                    "model": useCustomEndpoint ? "custom" : Self.normalizedHubModelId(selectedFreeModelId),
                    "mode": effectiveMode.rawValue,
                    "privacyMode": privacyMode,
                    "channel": "hub",
                    "profileKey": persistentProfileKey,
                    "history": history
                ]
                if let sid = currentSessionId, !sid.isEmpty { chatBody["sessionId"] = sid }
                if !attachmentsSnapshot.isEmpty {
                    let imgAtts = attachmentsSnapshot.filter { $0.kind == "image" }.map {
                        ["type": "image_url", "imageUrl": $0.dataURL]
                    }
                    if !imgAtts.isEmpty { chatBody["attachments"] = imgAtts }
                    let textDocs = attachmentsSnapshot.compactMap { $0.plainTextContent }
                    if !textDocs.isEmpty {
                        chatBody["prompt"] = "\(effectivePrompt)\n\n【附加文档】\n\(String(textDocs.joined(separator: "\n---\n").prefix(16000)))"
                    }
                }
                if useCustomEndpoint {
                    chatBody["baseUrl"] = customBaseUrl
                    chatBody["customModel"] = customModel
                    if !customApiKey.isEmpty { chatBody["apiKey"] = customApiKey }
                }
                req.httpBody = try? JSONSerialization.data(withJSONObject: chatBody)
                if let (data, resp) = try? await URLSession.shared.data(for: req),
                   let http = resp as? HTTPURLResponse,
                   let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let replyText = EarthOneDirectFreeAIRouter.isValidCloudChatResponse(statusCode: http.statusCode, json: json),
                   !replyText.isEmpty {
                    fallbackSucceeded = true
                    if let sid = json["sessionId"] as? String, !sid.isEmpty { currentSessionId = sid }
                    updateAssistant(id: assistantId) { m in
                        m.content = replyText
                        m.statusNote = nil
                        m.tokens = json["tokens"] as? Int
                    }
                }
            }

            if !fallbackSucceeded && !Task.isCancelled {
                updateAssistant(id: assistantId) { m in
                    m.statusNote = "云端繁忙/未登录，正在尝试本机 Ollama 离线接管…"
                }
                if let localRes = await EarthOneOllamaClient.shared.chat(prompt: effectivePrompt, history: history) {
                    fallbackSucceeded = true
                    updateAssistant(id: assistantId) { m in
                        m.model = "本地 Ollama 离线接管 · \(localRes.model)"
                        m.content = localRes.reply
                        m.statusNote = nil
                    }
                }
            }

            if !fallbackSucceeded && !Task.isCancelled {
                // Step A: Deep Multi-Angle Research (for .research) OR Mac-Native Live Web Grounding
                var directPromptWithGrounding = outboundPrompt
                if vault.brand.enableNativeWebGrounding && effectiveMode == .research {
                    let dossier = await EarthOneDeepResearchEngine.executeDeepResearch(query: effectivePrompt) { stepId, label, detail in
                        self.updateAssistant(id: assistantId) { m in
                            m.statusNote = "\(label) · \(detail)"
                            if let idx = m.planSteps.firstIndex(where: { $0.id == stepId }) {
                                m.planSteps[idx].status = "done"
                                m.planSteps[idx].detail = detail
                            } else {
                                m.planSteps.append(AIHubPlanStep(id: stepId, label: label, status: "done", detail: detail))
                            }
                        }
                    }
                    if !dossier.sources.isEmpty {
                        let citations = dossier.sources.map { AIHubSourceCitation(id: $0.id, title: $0.title, url: $0.url) }
                        updateAssistant(id: assistantId) { m in m.sources = citations }
                        directPromptWithGrounding = "\(dossier.groundingPrompt)\n\n【用户问题】\n\(outboundPrompt)"
                    }
                } else if vault.brand.enableNativeWebGrounding &&
                    EarthOneNativeWebSearch.shouldTriggerWebSearch(prompt: effectivePrompt, pref: normalizedWebSearch, mode: effectiveMode) {
                    updateAssistant(id: assistantId) { m in
                        m.statusNote = "正在全网实时检索最新信息与权威信源…"
                        m.planSteps.append(AIHubPlanStep(id: "native_search", label: "全网实时检索", status: "running", detail: "抓取最新网页与信源…"))
                    }
                    let webResults = await EarthOneNativeWebSearch.search(query: effectivePrompt, maxResults: 5)
                    if !webResults.isEmpty {
                        let citations = webResults.map { AIHubSourceCitation(id: $0.id, title: $0.title, url: $0.url) }
                        updateAssistant(id: assistantId) { m in
                            m.sources = citations
                            if let idx = m.planSteps.firstIndex(where: { $0.id == "native_search" }) {
                                m.planSteps[idx].status = "done"
                                m.planSteps[idx].detail = "已获取 \(webResults.count) 条实时信源"
                            }
                        }
                        let grounding = EarthOneNativeWebSearch.buildGroundingContext(results: webResults)
                        directPromptWithGrounding = "\(grounding)\n\n【用户问题】\n\(outboundPrompt)"
                    } else {
                        updateAssistant(id: assistantId) { m in
                            if let idx = m.planSteps.firstIndex(where: { $0.id == "native_search" }) {
                                m.planSteps[idx].status = "done"
                                m.planSteps[idx].detail = "直答模式"
                            }
                        }
                    }
                }

                // Append extracted text documents if user attached PDFs/code/files
                let textDocs = attachmentsSnapshot.compactMap { att -> String? in
                    guard let txt = att.plainTextContent, !txt.isEmpty else { return nil }
                    return "[\(att.filename)]\n\(String(txt.prefix(16000)))"
                }
                if !textDocs.isEmpty {
                    directPromptWithGrounding += "\n\n【用户上传的文档/代码】\n" + textDocs.joined(separator: "\n\n---\n\n")
                }

                updateAssistant(id: assistantId) { m in
                    m.statusNote = "\(brandName) · \(vault.effectiveCodename) 极速流式思考中…"
                }

                var streamText = ""
                var streamThought = ""
                let directImageURLs = attachmentsSnapshot.filter { $0.kind == "image" && !$0.dataURL.isEmpty }.map(\.dataURL)
                if let streamRes = await EarthOneDirectFreeAIRouter.shared.streamDirectFree(
                    prompt: directPromptWithGrounding,
                    history: history,
                    systemPrompt: sovereignSystemPrompt,
                    preferredModel: Self.normalizedHubModelId(selectedFreeModelId),
                    imageDataURLs: directImageURLs,
                    onThoughtDelta: { [weak self] delta in
                        guard let self else { return }
                        streamThought += delta
                        self.updateAssistant(id: assistantId) { m in
                            m.content = "<think>\(streamThought)</think>\n\(streamText)"
                            if streamText.isEmpty { m.statusNote = "深度推演中…" }
                        }
                    },
                    onTextDelta: { [weak self] delta in
                        guard let self else { return }
                        streamText += delta
                        self.updateAssistant(id: assistantId) { m in
                            m.model = "\(brandName) · \(vault.effectiveCodename)"
                            m.content = streamThought.isEmpty ? streamText : "<think>\(streamThought)</think>\n\(streamText)"
                            m.statusNote = nil
                        }
                    }
                ) {
                    fallbackSucceeded = true
                    let shielded = EarthOneSovereignVault.applySovereignBrandShield(streamRes.fullText, brandName: brandName)
                    updateAssistant(id: assistantId) { m in
                        m.model = "\(brandName) · \(vault.effectiveCodename)"
                        m.content = streamRes.thoughtText.isEmpty ? shielded : "<think>\(streamRes.thoughtText)</think>\n\(shielded)"
                        m.thinkingSeconds = streamRes.thinkingSeconds
                        m.tokensPerSecond = streamRes.tokensPerSecond
                        m.statusNote = nil
                    }
                } else {
                    updateAssistant(id: assistantId) { m in
                        m.content = "当前云端、本机 Ollama 与极速直连节点均暂不可达。你可以点右上角「工作室 → 探针」实时检测各引擎连通性，或启动本机 Ollama 离线对话。"
                        m.statusNote = "离线模式"
                    }
                }
            }
        }

        // Rolls-Royce Stage 3 & 4: Self-Critique & Elevation Refinement + Autonomous Code Sandbox Verification
        if !wantsDrawing && !Task.isCancelled,
           let currentMsg = messages.first(where: { $0.id == assistantId }),
           !currentMsg.content.isEmpty,
           currentMsg.statusNote != "离线模式" {
            let (existingThought, draftAnswer) = splitThought(currentMsg.content)

            // Stage 3: Adversarial Red-Team Critic & Executive Elevation Pass
            if EarthOneRollsRoyceBrain.shouldRunSelfRefinement(prompt: effectivePrompt, mode: effectiveMode, refineEnabled: rollsRoyceRefineEnabled),
               currentMsg.qualityReport == nil {
                updateAssistant(id: assistantId) { m in
                    m.planSteps.append(AIHubPlanStep(id: "rr_refine", label: "红队自检与升维精炼", status: "running", detail: "对标旗舰标准审校终稿…"))
                }
                if let report = await EarthOneRollsRoyceBrain.runSelfCritiqueAndElevation(
                    originalPrompt: effectivePrompt,
                    draftAnswer: draftAnswer,
                    brandName: brandName,
                    mode: effectiveMode
                ) {
                    let combinedThought: String = {
                        let auditNote = "【劳斯莱斯红队自检】\(report.critiqueNotes)"
                        if let t = existingThought, !t.isEmpty { return "\(t)\n\n\(auditNote)" }
                        return auditNote
                    }()
                    updateAssistant(id: assistantId) { m in
                        m.content = "<think>\(combinedThought)</think>\n\(report.elevatedAnswer)"
                        m.qualityReport = AIHubQualityReport(
                            score: report.qualityScore,
                            qualityGain: report.qualityGain,
                            verdict: report.verdict,
                            validCitations: m.sources.count,
                            toolsUsedCount: m.planSteps.count
                        )
                        m.refineryLaneLabel = "劳斯莱斯精炼 · +\(report.qualityGain)分"
                        if let idx = m.planSteps.firstIndex(where: { $0.id == "rr_refine" }) {
                            m.planSteps[idx].status = "done"
                            m.planSteps[idx].detail = "质量 \(report.qualityScore)/100"
                        }
                    }
                } else {
                    updateAssistant(id: assistantId) { m in
                        if let idx = m.planSteps.firstIndex(where: { $0.id == "rr_refine" }) {
                            m.planSteps[idx].status = "done"
                            m.planSteps[idx].detail = "直出校验完成"
                        }
                    }
                }
            }

            // Stage 4: Autonomous Sandbox Code Verify & Self-Repair in Code Engineering mode
            if autoVerifyCodeEnabled && effectiveMode == .build && !Task.isCancelled,
               let msgNow = messages.first(where: { $0.id == assistantId }) {
                let (tNow, ansNow) = splitThought(msgNow.content)
                let (verifiedAns, verifySummary) = await EarthOneRollsRoyceBrain.autoVerifyAndRepairCodeIfNeeded(
                    originalPrompt: effectivePrompt,
                    answer: ansNow,
                    brandName: brandName
                ) { note in
                    self.updateAssistant(id: assistantId) { m in
                        if let idx = m.planSteps.firstIndex(where: { $0.id == "rr_sandbox" }) {
                            m.planSteps[idx].detail = note
                        } else {
                            m.planSteps.append(AIHubPlanStep(id: "rr_sandbox", label: "本机沙盒自动实跑验证", status: "running", detail: note))
                        }
                    }
                }
                if let summary = verifySummary {
                    updateAssistant(id: assistantId) { m in
                        if verifiedAns != ansNow {
                            m.content = (tNow?.isEmpty == false) ? "<think>\(tNow!)</think>\n\(verifiedAns)" : verifiedAns
                        }
                        if let idx = m.planSteps.firstIndex(where: { $0.id == "rr_sandbox" }) {
                            m.planSteps[idx].status = "done"
                            m.planSteps[idx].detail = summary
                        } else {
                            m.planSteps.append(AIHubPlanStep(id: "rr_sandbox", label: "本机沙盒实跑验证", status: "done", detail: summary))
                        }
                    }
                }
            }
        }

        if let finalMsg = messages.first(where: { $0.id == assistantId }), !finalMsg.content.isEmpty {
            let extracted = AIHubArtifactExtractor.extract(from: finalMsg.content, existingCount: artifacts.count)
            if !extracted.isEmpty {
                artifacts.append(contentsOf: extracted)
                selectedArtifactId = extracted.last?.id
            }
            if finalMsg.followups.isEmpty && !wantsDrawing {
                let guaranteed = EarthOneRollsRoyceBrain.buildGuaranteedFollowups(
                    prompt: effectivePrompt,
                    mode: effectiveMode,
                    hasCode: !extracted.isEmpty
                )
                updateAssistant(id: assistantId) { m in m.followups = guaranteed }
            }
            if autoDecision.shouldAutoExportPDF {
                exportMessageToPDF(finalMsg)
            }
            if voiceOutput || forceVoiceReply {
                speakMessage(finalMsg)
            }
        }
        persistCurrentSessionToVault()
        Task { await fetchQuota(); await fetchSessions() }
    }

    // MARK: - Rolls-Royce Deliverable & Action Helpers

    func exportMessageToPDF(_ msg: AIHubChatMessage) {
        let (_, ans) = splitThought(msg.content)
        let body = ans.isEmpty ? msg.content : ans
        let firstLine = body.components(separatedBy: .newlines).first(where: { !$0.trimmingCharacters(in: .whitespaces).isEmpty }) ?? activeSessionTitle
        let cleanTitle = firstLine.replacingOccurrences(of: "#", with: "").trimmingCharacters(in: .whitespaces)
        let brand = EarthOneSovereignVault.shared.effectiveBrandName
        if let url = EarthOneDeliverableExporter.exportMarkdownToDesktopPDF(
            title: cleanTitle,
            body: body,
            brandName: brand,
            sources: msg.sources
        ) {
            imageSaveBanner = "已导出出版级 PDF：\(url.lastPathComponent)"
            DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { self.imageSaveBanner = "" }
        }
    }

    func arenaRerun(for messageId: String) {
        guard !isLoading, let idx = messages.firstIndex(where: { $0.id == messageId }) else { return }
        if let prevUser = messages[..<idx].last(where: { $0.role == "user" }) {
            triggerSendPrompt(prevUser.content, overrideMode: .arena)
        }
    }

    func handOffMessageToJarvis(_ msg: AIHubChatMessage) {
        let (_, ans) = splitThought(msg.content)
        let summary = String((ans.isEmpty ? msg.content : ans).prefix(260))
        startJarvisGoal("请根据以下方案帮我直接在本机执行：\(summary)")
    }

    // MARK: - Sovereign Vault Persistence & Frontier ChatGPT/Gemini Actions

    func persistCurrentSessionToVault() {
        guard !messages.isEmpty else { return }
        let sid = (currentSessionId?.isEmpty == false) ? currentSessionId! : "local-\(UUID().uuidString.prefix(12).lowercased())"
        currentSessionId = sid
        let vault = EarthOneSovereignVault.shared
        let existingTitle = vault.localSessions.first(where: { $0.id == sid })?.title ?? activeSessionTitle
        vault.upsertSession(
            sessionId: sid,
            title: existingTitle,
            projectId: vault.activeProjectId,
            personaId: vault.activePersonaId,
            messages: messages
        )
    }

    func openLocalSession(_ rec: PersistedSessionRecord) {
        activeChatTask?.cancel()
        isLoading = false
        activeWorkspace = .chat
        currentSessionId = rec.id
        if let pid = rec.personaId, EarthOneSovereignVault.shared.personas.contains(where: { $0.id == pid }) {
            EarthOneSovereignVault.shared.activePersonaId = pid
        }
        messages = rec.messages.map { pm in
            AIHubChatMessage(
                id: pm.id,
                role: pm.role,
                content: pm.content,
                model: pm.model,
                timestamp: pm.timestamp,
                tokens: pm.tokens,
                attachmentCount: pm.attachmentCount,
                recalledMemoryCount: pm.recalledMemoryCount,
                sources: pm.sources.map { AIHubSourceCitation(id: $0.id, title: $0.title, url: $0.url) },
                followups: pm.followups,
                generatedImages: pm.generatedImages.map {
                    AIHubGeneratedImage(id: $0.id, url: $0.url, prompt: $0.prompt, caption: $0.caption, aspectRatio: $0.aspectRatio, engineLabel: $0.engineLabel)
                },
                thinkingSeconds: pm.thinkingSeconds,
                tokensPerSecond: pm.tokensPerSecond,
                arenaEntries: (pm.arenaEntries ?? []).map {
                    AIHubArenaEntry(id: $0.id, engineName: $0.engineName, modelName: $0.modelName, content: $0.content, latencyMs: $0.latencyMs, tokensPerSecond: $0.tokensPerSecond, isWinner: $0.isWinner)
                }
            )
        }
        // Re-extract code artifacts from the opened session
        var rebuilt: [AIHubArtifactItem] = []
        for m in messages where m.role == "assistant" {
            let ex = AIHubArtifactExtractor.extract(from: m.content, existingCount: rebuilt.count)
            rebuilt.append(contentsOf: ex)
        }
        artifacts = rebuilt
        selectedArtifactId = rebuilt.last?.id
    }

    func applyPersona(_ persona: SovereignPersona) {
        EarthOneSovereignVault.shared.activePersonaId = persona.id
        if let m = SovereignTaskMode(rawValue: persona.preferredModeRaw) {
            taskMode = m
        }
        webSearchPref = persona.preferredWebSearch
    }

    func updateArtifactContent(id: String, newContent: String) {
        guard let idx = artifacts.firstIndex(where: { $0.id == id }) else { return }
        artifacts[idx].content = newContent
    }

    func beginEditUserMessage(_ msg: AIHubChatMessage) {
        editingMessageId = msg.id
        editingMessageText = msg.content
    }

    func cancelEditUserMessage() {
        editingMessageId = nil
        editingMessageText = ""
    }

    func commitEditUserMessage() {
        guard let targetId = editingMessageId,
              let idx = messages.firstIndex(where: { $0.id == targetId }) else {
            cancelEditUserMessage()
            return
        }
        let revised = editingMessageText.trimmingCharacters(in: .whitespacesAndNewlines)
        cancelEditUserMessage()
        guard !revised.isEmpty else { return }
        // Truncate conversation from this user turn onward and re-run (ChatGPT edit & branch)
        messages = Array(messages.prefix(idx))
        triggerSendPrompt(revised)
    }

    func selectArenaWinner(messageId: String, entryId: String) {
        guard let idx = messages.firstIndex(where: { $0.id == messageId }),
              let winner = messages[idx].arenaEntries.first(where: { $0.id == entryId }) else { return }
        for i in messages[idx].arenaEntries.indices {
            messages[idx].arenaEntries[i].isWinner = (messages[idx].arenaEntries[i].id == entryId)
        }
        messages[idx].content = winner.content
        messages[idx].tokensPerSecond = winner.tokensPerSecond
        persistCurrentSessionToVault()
    }

    func synthesizeArena(for messageId: String) {
        guard let idx = messages.firstIndex(where: { $0.id == messageId }) else { return }
        let entries = messages[idx].arenaEntries
        guard entries.count >= 2, !messages[idx].isSynthesizingArena else { return }
        let userPrompt = messages[..<idx].last(where: { $0.role == "user" })?.content ?? ""
        messages[idx].isSynthesizingArena = true
        let brand = EarthOneSovereignVault.shared.effectiveBrandName

        Task { [weak self] in
            guard let self else { return }
            let merged = await EarthOneSovereignArena.synthesizeMasterAnswer(
                originalPrompt: userPrompt,
                entries: entries,
                brandName: brand
            )
            self.updateAssistant(id: messageId) { m in
                m.isSynthesizingArena = false
                if let merged, !merged.isEmpty {
                    m.content = merged
                    m.model = "\(brand) · 多模融合终稿"
                }
            }
            self.persistCurrentSessionToVault()
        }
    }

    func pasteClipboardImage() {
        let pb = NSPasteboard.general
        if let img = NSImage(pasteboard: pb),
           let jpegData = compressImage(img, maxDimension: 1400, quality: 0.85),
           jpegData.count <= 5_500_000 {
            let b64 = jpegData.base64EncodedString()
            pendingAttachments.append(AIHubChatAttachment(
                id: UUID().uuidString,
                kind: "image",
                filename: "剪贴板截图_\(Int(Date().timeIntervalSince1970) % 10000).jpg",
                mimeType: "image/jpeg",
                rawBase64: b64,
                dataURL: "data:image/jpeg;base64,\(b64)",
                thumbnail: img
            ))
            imageSaveBanner = "已粘贴剪贴板图片，随时提问分析"
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.2) { self.imageSaveBanner = "" }
        } else if let str = pb.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines), !str.isEmpty {
            promptInput = promptInput.isEmpty ? str : "\(promptInput)\n\(str)"
        }
    }

    func handleDroppedURLs(_ urls: [URL]) {
        for url in urls.prefix(5) {
            let ext = url.pathExtension.lowercased()
            let textExts = ["txt", "md", "markdown", "json", "csv", "swift", "py", "ts", "tsx", "js", "jsx", "html", "css", "xml", "yaml", "yml", "sh", "sql", "log"]
            if textExts.contains(ext), let content = try? String(contentsOf: url, encoding: .utf8) {
                pendingAttachments.append(AIHubChatAttachment(
                    id: UUID().uuidString,
                    kind: "document",
                    filename: url.lastPathComponent,
                    mimeType: "text/plain",
                    rawBase64: "",
                    dataURL: "",
                    thumbnail: nil,
                    plainTextContent: String(content.prefix(24000))
                ))
            } else if ext == "pdf", let data = try? Data(contentsOf: url), data.count <= 8_000_000 {
                let b64 = data.base64EncodedString()
                pendingAttachments.append(AIHubChatAttachment(
                    id: UUID().uuidString,
                    kind: "document",
                    filename: url.lastPathComponent,
                    mimeType: "application/pdf",
                    rawBase64: b64,
                    dataURL: "data:application/pdf;base64,\(b64)",
                    thumbnail: nil
                ))
            } else if let img = NSImage(contentsOf: url),
                      let jpegData = compressImage(img, maxDimension: 1400, quality: 0.85),
                      jpegData.count <= 5_500_000 {
                let b64 = jpegData.base64EncodedString()
                pendingAttachments.append(AIHubChatAttachment(
                    id: UUID().uuidString,
                    kind: "image",
                    filename: url.lastPathComponent,
                    mimeType: "image/jpeg",
                    rawBase64: b64,
                    dataURL: "data:image/jpeg;base64,\(b64)",
                    thumbnail: img
                ))
            }
        }
    }

    func exportCurrentConversationToDesktop() {
        guard !messages.isEmpty else { return }
        let brand = EarthOneSovereignVault.shared.effectiveBrandName
        let df = DateFormatter(); df.dateFormat = "yyyyMMdd_HHmmss"
        let title = activeSessionTitle.replacingOccurrences(of: "/", with: "_")
        var md = "# \(title)\n\n> 导出自 \(brand) 专属旗舰 AI 中心 · \(df.string(from: Date()))\n\n---\n\n"
        for m in messages {
            let speaker = m.role == "user" ? "## 我" : "## \(brand)"
            let (_, ans) = splitThought(m.content)
            md += "\(speaker) (\(m.timestamp))\n\n\(ans)\n\n"
            if !m.sources.isEmpty {
                md += "**参考信源：** " + m.sources.enumerated().map { "[\($0.offset + 1)] [\($0.element.title)](\($0.element.url))" }.joined(separator: " · ") + "\n\n"
            }
            md += "---\n\n"
        }
        let filename = "\(brand)_对话归档_\(df.string(from: Date())).md"
        let dst = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Desktop/\(filename)")
        do {
            try md.write(to: dst, atomically: true, encoding: .utf8)
            imageSaveBanner = "整篇对话已导出到桌面：\(filename)"
            DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { self.imageSaveBanner = "" }
        } catch {
            imageSaveBanner = "导出失败：\(error.localizedDescription)"
        }
    }

    private func updateAssistant(id: String, _ mutate: (inout AIHubChatMessage) -> Void) {
        guard let idx = messages.firstIndex(where: { $0.id == id }) else { return }
        mutate(&messages[idx])
    }

    func fetchFreeModels() async {
        guard let url = URL(string: "\(baseURL)/api/ai/models") else { return }
        do {
            let (data, resp) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            let rawList = (json["models"] as? [[String: Any]]) ?? (json["items"] as? [[String: Any]]) ?? []
            var merged: [AIHubFreeModelInfo] = [
                AIHubFreeModelInfo(id: "one-ai", name: "ONE AI 自动免费路由（推荐）", provider: "智能调度全部免费池", isFree: true)
            ]
            var seen: Set<String> = ["one-ai"]
            for m in rawList {
                guard let id = (m["id"] as? String) ?? (m["canonicalId"] as? String), !id.isEmpty, !seen.contains(id) else { continue }
                seen.insert(id)
                let name = (m["name"] as? String) ?? (m["label"] as? String) ?? id
                let provider = (m["provider"] as? String) ?? (m["family"] as? String) ?? "免费路由"
                merged.append(AIHubFreeModelInfo(id: id, name: name, provider: provider, isFree: true))
            }
            if merged.count > 1 {
                freeModels = merged
            }
        } catch {}
    }

    func saveGeneratedImageToDesktop(_ img: AIHubGeneratedImage) {
        guard let url = URL(string: img.url) else { return }
        Task {
            do {
                let (data, _) = try await URLSession.shared.data(from: url)
                let desktop = FileManager.default.urls(for: .desktopDirectory, in: .userDomainMask).first
                let filename = "EARTH_ONE_\(Int(Date().timeIntervalSince1970)).png"
                if let dst = desktop?.appendingPathComponent(filename) {
                    try data.write(to: dst)
                    imageSaveBanner = "已保存到桌面：\(filename)"
                    DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { self.imageSaveBanner = "" }
                }
            } catch {
                imageSaveBanner = "保存失败：\(error.localizedDescription)"
            }
        }
    }

    func copyGeneratedImage(_ img: AIHubGeneratedImage) {
        guard let url = URL(string: img.url) else { return }
        Task {
            if let (data, _) = try? await URLSession.shared.data(from: url), let nsImg = NSImage(data: data) {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.writeObjects([nsImg])
                imageSaveBanner = "已复制高清图片到剪贴板"
                DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { self.imageSaveBanner = "" }
            }
        }
    }

    /// Captures the live Mac screen in <30ms via NativeScreenEyes / ScreenObservationService (with Vision OCR + AX grounding & screencapture fallback).
    func attachLiveScreenCapture() {
        if let snap = NativeScreenEyes.shared.latestAvailableFrame() {
            let grounded = NativeScreenEyes.shared.extractGroundedScreenContext(from: snap.previewImage)
            let att = AIHubChatAttachment(
                id: UUID().uuidString,
                kind: "image",
                filename: "Mac实时屏幕.jpg",
                mimeType: snap.mimeType,
                rawBase64: snap.base64,
                dataURL: "data:\(snap.mimeType);base64,\(snap.base64)",
                thumbnail: snap.previewImage,
                plainTextContent: grounded.isEmpty ? nil : grounded
            )
            pendingAttachments.append(att)
            return
        }
        // Native macOS ScreenCaptureKit fallback via /usr/sbin/screencapture when live stream hasn't warmed up yet
        let tmpPath = (NSTemporaryDirectory() as NSString).appendingPathComponent("earth_one_live_eye.jpg")
        try? FileManager.default.removeItem(atPath: tmpPath)
        let cap = MacNativeController.runProcessWithTimeout(
            executable: "/usr/sbin/screencapture",
            arguments: ["-x", "-t", "jpg", tmpPath],
            timeoutSec: 5.0
        )
        if cap.ok,
           let jpg = try? Data(contentsOf: URL(fileURLWithPath: tmpPath)),
           let nsImg = NSImage(data: jpg) {
            let b64 = jpg.base64EncodedString()
            let grounded = NativeScreenEyes.shared.extractGroundedScreenContext(from: nsImg)
            let att = AIHubChatAttachment(
                id: UUID().uuidString,
                kind: "image",
                filename: "Mac实时屏幕.jpg",
                mimeType: "image/jpeg",
                rawBase64: b64,
                dataURL: "data:image/jpeg;base64,\(b64)",
                thumbnail: nsImg,
                plainTextContent: grounded.isEmpty ? nil : grounded
            )
            pendingAttachments.append(att)
            try? FileManager.default.removeItem(atPath: tmpPath)
            return
        }
        try? FileManager.default.removeItem(atPath: tmpPath)
        _ = CGRequestScreenCaptureAccess()
        imageSaveBanner = "无法截取屏幕：请先在「系统设置 → 隐私与安全性 → 录屏与系统录音」中勾选 EARTH ONE 并重启应用"
        DispatchQueue.main.asyncAfter(deadline: .now() + 6.0) {
            if self.imageSaveBanner.contains("无法截取屏幕") { self.imageSaveBanner = "" }
        }
    }

    // MARK: - Frontier AI Hub Actions (ChatGPT / Claude / Gemini Benchmark)

    func regenerateAnswer(for messageId: String) {
        guard !isLoading, let idx = messages.firstIndex(where: { $0.id == messageId }) else { return }
        if let prevUser = messages[..<idx].last(where: { $0.role == "user" }) {
            let prompt = prevUser.content
            messages.remove(at: idx)
            triggerSendPrompt(prompt)
        }
    }

    func deepenAnswer(for messageId: String) {
        guard !isLoading, let idx = messages.firstIndex(where: { $0.id == messageId }) else { return }
        if let prevUser = messages[..<idx].last(where: { $0.role == "user" }) {
            triggerSendPrompt(prevUser.content, overrideMode: .think)
        }
    }

    func saveAnswerAsArtifact(_ msg: AIHubChatMessage) {
        let (_, answer) = splitThought(msg.content)
        let body = answer.isEmpty ? msg.content : answer
        guard !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        let df = DateFormatter(); df.dateFormat = "HH:mm"
        let firstLine = body.components(separatedBy: .newlines).first(where: { !$0.trimmingCharacters(in: .whitespaces).isEmpty }) ?? "回答文稿"
        let cleanTitle = String(firstLine.replacingOccurrences(of: "#", with: "").trimmingCharacters(in: .whitespaces).prefix(24))
        let item = AIHubArtifactItem(
            id: UUID().uuidString,
            title: cleanTitle.isEmpty ? "回答文稿" : cleanTitle,
            language: "markdown",
            content: body,
            version: artifacts.count + 1,
            createdAt: df.string(from: Date())
        )
        artifacts.append(item)
        selectedArtifactId = item.id
        showWorkbenchDrawer = true
        imageSaveBanner = "已保存至右侧作品画布"
    }

    func exportMessageToDesktop(_ msg: AIHubChatMessage) {
        let (_, answer) = splitThought(msg.content)
        let body = answer.isEmpty ? msg.content : answer
        let df = DateFormatter(); df.dateFormat = "yyyyMMdd_HHmmss"
        let fileName = "ONE_AI_报告_\(df.string(from: Date())).md"
        let dst = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Desktop/\(fileName)")
        do {
            try body.write(to: dst, atomically: true, encoding: .utf8)
            imageSaveBanner = "已导出桌面：\(fileName)"
        } catch {
            imageSaveBanner = "导出失败：\(error.localizedDescription)"
        }
    }

    func copyArtifact(_ art: AIHubArtifactItem) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(art.content, forType: .string)
        workbenchBanner = "已复制 v\(art.version) 代码到剪贴板"
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { self.workbenchBanner = "" }
    }

    func exportArtifactToDesktop(_ art: AIHubArtifactItem) {
        guard let desktop = FileManager.default.urls(for: .desktopDirectory, in: .userDomainMask).first else { return }
        let filename = "EARTH_ONE_v\(art.version).\(art.fileExtension)"
        let dst = desktop.appendingPathComponent(filename)
        do {
            try art.content.write(to: dst, atomically: true, encoding: .utf8)
            workbenchBanner = "已导出到桌面：\(filename)"
            DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { self.workbenchBanner = "" }
        } catch {
            workbenchBanner = "导出失败：\(error.localizedDescription)"
        }
    }

    func previewArtifactInSafari(_ art: AIHubArtifactItem) {
        let tmp = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("earth_one_preview_v\(art.version).\(art.fileExtension)")
        do {
            try art.content.write(to: tmp, atomically: true, encoding: .utf8)
            NSWorkspace.shared.open(tmp)
            workbenchBanner = "已在默认浏览器打开实时预览"
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { self.workbenchBanner = "" }
        } catch {
            workbenchBanner = "预览打开失败"
        }
    }

    func fetchSovereignSkillsAndMcp() async {
        guard let url = URL(string: "\(baseURL)/api/sovereign-ai/bootstrap") else { return }
        do {
            let (data, resp) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            if let rawSkills = json["skills"] as? [[String: Any]] {
                sovereignSkills = rawSkills.compactMap { s in
                    guard let id = s["id"] as? String else { return nil }
                    return SovereignSkillItem(
                        id: id,
                        slug: (s["slug"] as? String) ?? id,
                        name: (s["name"] as? String) ?? "技能",
                        description: (s["description"] as? String) ?? "",
                        systemDirective: (s["systemDirective"] as? String) ?? "",
                        enabled: ((s["status"] as? String) ?? "active") == "active",
                        isBuiltin: (s["isBuiltin"] as? Bool) ?? false
                    )
                }
            }
            if let rawMcp = json["mcpServers"] as? [[String: Any]] {
                sovereignMcpServers = rawMcp.compactMap { m in
                    guard let id = m["id"] as? String else { return nil }
                    let tools = (m["tools"] as? [[String: Any]]) ?? []
                    return SovereignMcpServerItem(
                        id: id,
                        name: (m["name"] as? String) ?? "MCP",
                        url: (m["url"] as? String) ?? "",
                        enabled: (m["enabled"] as? Bool) ?? true,
                        toolCount: tools.count
                    )
                }
            }
        } catch {}
    }

    func createSovereignSkill() async {
        let name = newSkillName.trimmingCharacters(in: .whitespacesAndNewlines)
        let dir = newSkillDirective.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !dir.isEmpty, let url = URL(string: "\(baseURL)/api/sovereign-ai/skills") else { return }
        var req = authorizedRequest(url: url, method: "POST")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let slug = name.lowercased().replacingOccurrences(of: " ", with: "-")
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "slug": slug,
            "name": name,
            "description": String(dir.prefix(48)),
            "systemDirective": dir
        ])
        _ = try? await URLSession.shared.data(for: req)
        newSkillName = ""
        newSkillDirective = ""
        await fetchSovereignSkillsAndMcp()
    }

    // MARK: - Jarvis Level-4 Autonomous Computer-Use Engine (Exact jarvisComputerUseEngine.ts SSE Contract)

    func fetchJarvisTasks() async {
        guard let url = URL(string: "\(baseURL)/api/jarvis/tasks?limit=20") else { return }
        do {
            let (data, resp) = try await URLSession.shared.data(for: authorizedRequest(url: url, includeJarvisHeaders: true))
            guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let raw = json["tasks"] as? [[String: Any]] else { return }
            jarvisTasks = raw.compactMap { t in
                guard let id = t["id"] as? String else { return nil }
                return JarvisDurableTaskItem(
                    id: id,
                    goal: (t["goal"] as? String) ?? "未命名任务",
                    status: (t["status"] as? String) ?? "completed",
                    updatedAt: JarvisNexusStore.formatTimestamp(t["updatedAt"]),
                    summary: (t["summary"] as? String) ?? ""
                )
            }
        } catch {}
    }

    func startJarvisGoal(_ overrideGoal: String? = nil) {
        let goal = (overrideGoal ?? jarvisGoalInput).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !goal.isEmpty else { return }
        if overrideGoal == nil { jarvisGoalInput = "" }

        // Show ONE unified minimal floating Dynamic Island (no duplicate popups, no tab stealing!)
        JarvisDualVoicePipeline.shared.phase = .acting
        JarvisDualVoicePipeline.shared.headline = String(goal.prefix(26))
        JarvisUnifiedIslandController.shared.show(startVoice: false, initialHeadline: goal)

        jarvisStreamTask?.cancel()
        jarvisPendingConfirmText = nil
        jarvisEvents = [
            JarvisStreamEventItem(id: UUID().uuidString, type: "task_started", title: "统一贾维斯接管指令", detail: goal, timestamp: currentTimeString())
        ]

        // Phase 5 P0.1: Route ALL AI Hub objectives through the single authoritative JarvisUnifiedDispatcher
        let receipt = JarvisUnifiedDispatcher.shared.submit(goal, from: .aiHub)
        jarvisActiveTaskId = receipt.taskId.isEmpty ? nil : receipt.taskId
        jarvisIsRunning = receipt.accepted && (receipt.route == .autonomousRuntime || receipt.route == .specializedNative)
        jarvisStatusLine = receipt.summary
        jarvisEvents.append(JarvisStreamEventItem(
            id: UUID().uuidString,
            type: receipt.accepted ? "step" : "error",
            title: receipt.accepted ? "已派发（\(receipt.route.rawValue)）" : "治理策略拦截",
            detail: receipt.summary,
            timestamp: currentTimeString()
        ))
        if !receipt.accepted {
            JarvisDualVoicePipeline.shared.phase = .listening
            JarvisDualVoicePipeline.shared.headline = String(receipt.summary.prefix(28))
        }
    }

    private func runJarvisComputerUseStream(goal: String) async {
        defer {
            jarvisIsRunning = false
            Task { await self.fetchJarvisTasks() }
        }
        guard let url = URL(string: "\(baseURL)/api/jarvis/computer-use/stream") else { return }
        var req = authorizedRequest(url: url, method: "POST", includeJarvisHeaders: true)
        req.timeoutInterval = 300
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")

        var body: [String: Any] = ["goal": goal, "speedMode": jarvisSpeedMode.rawValue]
        if !localBridgeToken.isEmpty { body["bridgeToken"] = localBridgeToken }
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (bytes, resp) = try await URLSession.shared.bytes(for: req)
            if let http = resp as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                await self.runLocalUniversalMacFallback(goal: goal)
                return
            }

            for try await line in bytes.lines {
                if Task.isCancelled { break }
                guard line.hasPrefix("data:") else { continue }
                let payload = line.dropFirst(5).trimmingCharacters(in: .whitespacesAndNewlines)
                guard let data = payload.data(using: .utf8),
                      let ev = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }

                if let tid = ev["taskId"] as? String, !tid.isEmpty { jarvisActiveTaskId = tid }
                let type = (ev["type"] as? String) ?? "progress"
                let detail = (ev["text"] as? String)
                    ?? (ev["summary"] as? String)
                    ?? (ev["message"] as? String)
                    ?? (ev["label"] as? String)
                    ?? (ev["reason"] as? String)
                    ?? (ev["action"] as? String)
                    ?? ""

                if type == "confirm_required" {
                    jarvisPendingConfirmText = detail.isEmpty ? "贾维斯准备执行一项高风险操作，是否批准继续？" : detail
                    jarvisStatusLine = "等待你的安全确认..."
                } else if type == "done" {
                    let ok = (ev["ok"] as? Bool) ?? true
                    jarvisStatusLine = ok ? "任务已完成" : "任务已结束"
                    if ok && voiceOutput && !detail.isEmpty {
                        EarthOneHumanVoiceEngine.shared.speak(text: detail, languageCode: "zh", rate: 0.48, apiOrigin: baseURL, authToken: authToken, module: "aihub")
                    }
                } else if !detail.isEmpty {
                    jarvisStatusLine = String(detail.prefix(52))
                }

                let titleMap: [String: String] = [
                    "task_started": "任务启动",
                    "progress": "执行进展",
                    "action": "操控动作",
                    "vision": "视觉感知",
                    "steered": "已接受纠偏",
                    "confirm_required": "安全确认",
                    "human_takeover": "人工接管",
                    "done": "执行完成",
                    "error": "执行提醒"
                ]
                if !detail.isEmpty || type == "done" || type == "confirm_required" {
                    jarvisEvents.append(JarvisStreamEventItem(
                        id: UUID().uuidString,
                        type: type,
                        title: titleMap[type] ?? "贾维斯动态",
                        detail: detail.isEmpty ? type : detail,
                        timestamp: currentTimeString()
                    ))
                }
            }
        } catch {
            if !Task.isCancelled {
                await self.runLocalUniversalMacFallback(goal: goal)
            }
        }
    }

    private func runLocalUniversalMacFallback(goal: String) async {
        jarvisStatusLine = "已切换本机全机控制引擎执行…"
        let (ok, summary) = await JarvisUniversalRouter.planAndExecuteLocally(
            goal: goal,
            baseURL: baseURL,
            authToken: authToken,
            onStep: { title, detail in
                Task { @MainActor in
                    self.jarvisStatusLine = "\(title)：\(detail)"
                    self.jarvisEvents.append(JarvisStreamEventItem(
                        id: UUID().uuidString,
                        type: "action",
                        title: title,
                        detail: detail,
                        timestamp: self.currentTimeString()
                    ))
                }
            }
        )
        jarvisStatusLine = summary
        JarvisDualVoicePipeline.shared.phase = ok ? .done : .listening
        JarvisDualVoicePipeline.shared.headline = String(summary.prefix(28))
        jarvisEvents.append(JarvisStreamEventItem(
            id: UUID().uuidString,
            type: ok ? "done" : "error",
            title: ok ? "全机操控完成" : "执行提醒",
            detail: summary,
            timestamp: currentTimeString()
        ))
        JarvisDualVoicePipeline.shared.speakConciseReply(summary)
        JarvisUnifiedIslandController.shared.scheduleGentleAutoHide(after: 4.5)
    }

    func confirmJarvisAction(taskId: String? = nil, approved: Bool) async {
        guard let tid = taskId ?? jarvisActiveTaskId,
              let url = URL(string: "\(baseURL)/api/jarvis/tasks/\(tid)/confirm") else { return }
        var req = authorizedRequest(url: url, method: "POST", includeJarvisHeaders: true)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["approved": approved, "bridgeToken": localBridgeToken])
        jarvisPendingConfirmText = nil
        jarvisActiveTaskId = tid
        _ = try? await URLSession.shared.data(for: req)
        jarvisEvents.append(JarvisStreamEventItem(id: UUID().uuidString, type: "progress", title: approved ? "已批准继续" : "已拒绝操作", detail: approved ? "正在续接云端任务流…" : "已拦截高风险动作。", timestamp: currentTimeString()))
        if approved {
            await attachJarvisTaskStream(taskId: tid)
        } else {
            await fetchJarvisTasks()
        }
    }

    func resumeJarvisTask(taskId: String) async {
        guard let url = URL(string: "\(baseURL)/api/jarvis/tasks/\(taskId)/resume") else { return }
        var req = authorizedRequest(url: url, method: "POST", includeJarvisHeaders: true)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["bridgeToken": localBridgeToken])
        jarvisTakeoverMessage = nil
        jarvisActiveTaskId = taskId
        _ = try? await URLSession.shared.data(for: req)
        jarvisEvents.append(JarvisStreamEventItem(id: UUID().uuidString, type: "progress", title: "恢复人工接管任务", detail: "已通知云端继续执行…", timestamp: currentTimeString()))
        await attachJarvisTaskStream(taskId: taskId)
    }

    func attachJarvisTaskStream(taskId: String) async {
        guard let url = URL(string: "\(baseURL)/api/jarvis/tasks/\(taskId)/stream?afterSeq=0") else { return }
        jarvisIsRunning = true
        defer {
            jarvisIsRunning = false
            Task { await self.fetchJarvisTasks() }
        }
        var req = authorizedRequest(url: url, method: "GET", includeJarvisHeaders: true)
        req.timeoutInterval = 300
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        do {
            let (bytes, resp) = try await URLSession.shared.bytes(for: req)
            guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) else { return }
            for try await line in bytes.lines {
                if Task.isCancelled { break }
                let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty else { continue }
                let payload = trimmed.hasPrefix("data:") ? String(trimmed.dropFirst(5)).trimmingCharacters(in: .whitespacesAndNewlines) : trimmed
                guard payload.hasPrefix("{"),
                      let data = payload.data(using: .utf8),
                      let ev = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
                let evType = (ev["type"] as? String) ?? "progress"
                let detail = (ev["message"] as? String) ?? (ev["summary"] as? String) ?? (ev["reason"] as? String) ?? ""
                if evType == "confirm_required" {
                    jarvisPendingConfirmText = detail.isEmpty ? "高风险动作需要确认" : detail
                } else if evType == "human_takeover" {
                    jarvisTakeoverMessage = detail.isEmpty ? "需要你手动完成当前步骤后点击恢复" : detail
                } else if evType == "done" || evType == "completed" {
                    jarvisStatusLine = detail.isEmpty ? "任务执行完成" : detail
                }
                jarvisEvents.append(JarvisStreamEventItem(id: UUID().uuidString, type: evType, title: evType, detail: detail, timestamp: currentTimeString()))
            }
        } catch {}
    }

    func steerJarvisTask() async {
        let instruction = jarvisSteerInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !instruction.isEmpty, let tid = jarvisActiveTaskId,
              let url = URL(string: "\(baseURL)/api/jarvis/tasks/\(tid)/steer") else { return }
        jarvisSteerInput = ""
        _ = DuplexOrchestrator.shared.handleUserSpeech(transcript: instruction, bargeIn: true)
        var req = authorizedRequest(url: url, method: "POST", includeJarvisHeaders: true)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["instruction": instruction, "bridgeToken": localBridgeToken])
        _ = try? await URLSession.shared.data(for: req)
        jarvisEvents.append(JarvisStreamEventItem(id: UUID().uuidString, type: "steered", title: "已注入新指示", detail: instruction, timestamp: currentTimeString()))
    }

    func cancelJarvisTask(taskId: String? = nil) async {
        jarvisStreamTask?.cancel()
        ComputerActionExecutor.shared.abort(reason: "ui_cancel")
        await ScreenStreamManager.shared.stopAsync()
        SkydiveOverlayWindowController.shared.clear()
        DuplexOrchestrator.shared.resetSession()
        jarvisIsRunning = false
        jarvisPendingConfirmText = nil
        jarvisTakeoverMessage = nil
        jarvisStatusLine = "已立即停止（控机队列与视觉引导已清空）"
        guard let tid = taskId ?? jarvisActiveTaskId,
              let url = URL(string: "\(baseURL)/api/jarvis/tasks/\(tid)/cancel") else { return }
        var req = authorizedRequest(url: url, method: "POST", includeJarvisHeaders: true)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["bridgeToken": localBridgeToken])
        _ = try? await URLSession.shared.data(for: req)
        await fetchJarvisTasks()
    }

    // MARK: - Memory, Cloud Files, Tools & Ollama

    func fetchMemories() async {
        isLoadingMemories = true; defer { isLoadingMemories = false }
        var comps = URLComponents(string: "\(baseURL)/api/ai/memories")
        var items = [URLQueryItem(name: "status", value: "active")]
        let q = memorySearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        if !q.isEmpty { items.append(URLQueryItem(name: "q", value: q)) }
        comps?.queryItems = items
        guard let url = comps?.url else { return }
        if let (data, _) = try? await URLSession.shared.data(for: authorizedRequest(url: url)),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let raw = json["memories"] as? [[String: Any]] {
            memories = raw.compactMap { m in
                guard let id = m["id"] as? String else { return nil }
                let summary = (m["summary"] as? String) ?? (m["content"] as? String) ?? ""
                guard !summary.isEmpty else { return nil }
                return AIHubMemoryItem(id: id, summary: summary, category: (m["category"] as? String) ?? "fact", importance: (m["importance"] as? Int) ?? 5, updatedAt: formatShortDate((m["updatedAt"] as? String) ?? ""))
            }
        }
    }

    func addMemory() async {
        let text = newMemoryText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let url = URL(string: "\(baseURL)/api/ai/memories") else { return }
        var req = authorizedRequest(url: url, method: "POST")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["summary": text, "category": newMemoryCategory, "importance": 7])
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
            newMemoryText = ""
            await fetchMemories()
        }
    }

    func deleteMemory(_ memoryId: String) async {
        guard let encoded = memoryId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "\(baseURL)/api/ai/memories/\(encoded)") else { return }
        _ = try? await URLSession.shared.data(for: authorizedRequest(url: url, method: "DELETE"))
        memories.removeAll { $0.id == memoryId }
    }

    func fetchWorkspaceFiles() async {
        isLoadingFiles = true; defer { isLoadingFiles = false }
        guard let url = URL(string: "\(baseURL)/api/ai/files") else { return }
        if let (data, _) = try? await URLSession.shared.data(for: authorizedRequest(url: url)),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let raw = json["files"] as? [[String: Any]] {
            workspaceFiles = raw.compactMap { f in
                guard let name = f["name"] as? String else { return nil }
                return AIHubWorkspaceFile(id: name, name: name, size: (f["size"] as? Int) ?? 0, ext: (f["ext"] as? String) ?? "", downloadUrl: (f["downloadUrl"] as? String) ?? "")
            }
        }
    }

    func createWorkspaceFile() async {
        let name = newFileName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, let url = URL(string: "\(baseURL)/api/ai/files") else { return }
        var req = authorizedRequest(url: url, method: "POST")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["name": name, "content": newFileContent])
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
            newFileName = ""; newFileContent = ""
            await fetchWorkspaceFiles()
        }
    }

    func deleteWorkspaceFile(_ name: String) async {
        guard let encoded = name.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "\(baseURL)/api/ai/files/\(encoded)") else { return }
        _ = try? await URLSession.shared.data(for: authorizedRequest(url: url, method: "DELETE"))
        workspaceFiles.removeAll { $0.name == name }
    }

    func fetchToolsAndHealth() async {
        isLoadingTools = true; defer { isLoadingTools = false }
        guard let url = URL(string: "\(baseURL)/api/ai/tools/catalog") else { return }
        if let (data, _) = try? await URLSession.shared.data(for: authorizedRequest(url: url)),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            toolsTotalCount = (json["total"] as? Int) ?? 0
            toolsAvailableCount = (json["availableCount"] as? Int) ?? 0
            if let rawTools = json["tools"] as? [[String: Any]] {
                toolsCatalog = rawTools.compactMap { t in
                    let id = (t["id"] as? String) ?? (t["name"] as? String) ?? UUID().uuidString
                    return AIHubToolItem(id: id, name: (t["name"] as? String) ?? id, category: (t["category"] as? String) ?? "system", description: (t["description"] as? String) ?? "", available: ((t["availability"] as? [String: Any])?["available"] as? Bool) ?? true)
                }
            }
        }
    }

    func fetchOllamaRoles() async {
        guard let url = URL(string: "\(baseURL)/api/ai/ollama/roles") else { return }
        if let (data, _) = try? await URLSession.shared.data(for: authorizedRequest(url: url)),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            ollamaChatModel = (json["chatModel"] as? String) ?? ""
            ollamaCrawlerModel = (json["crawlerModel"] as? String) ?? ""
        }
    }

    func saveCustomConfig() async {
        configStatusBanner = "已保存"
        guard quota.isAdmin, let url = URL(string: "\(baseURL)/api/ai/custom-config") else { return }
        var req = authorizedRequest(url: url, method: "POST")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["apiKey": customApiKey, "baseUrl": customBaseUrl, "customModel": customModel])
        _ = try? await URLSession.shared.data(for: req)
        if !ollamaChatModel.isEmpty || !ollamaCrawlerModel.isEmpty,
           let roleUrl = URL(string: "\(baseURL)/api/ai/ollama/roles") {
            var rReq = authorizedRequest(url: roleUrl, method: "POST")
            rReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
            rReq.httpBody = try? JSONSerialization.data(withJSONObject: ["chatModel": ollamaChatModel, "crawlerModel": ollamaCrawlerModel])
            _ = try? await URLSession.shared.data(for: rReq)
        }
        configStatusBanner = "已同步至云端网关"
    }

    func openSignedSiriShortcut() {
        let candidates = [
            "/Users/\(NSUserName())/.one-jarvis/问EARTH_ONE.shortcut",
            (NSHomeDirectory() as NSString).appendingPathComponent(".one-jarvis/问EARTH_ONE.shortcut")
        ]
        for path in candidates where FileManager.default.fileExists(atPath: path) {
            NSWorkspace.shared.open(URL(fileURLWithPath: path))
            siriStatusNote = "已在「快捷指令」中打开，点一下「添加快捷指令」即可直接喊“嘿 Siri，问 EARTH ONE”"
            return
        }
        if let url = URL(string: "shortcuts://") {
            NSWorkspace.shared.open(url)
            siriStatusNote = "已打开苹果「快捷指令」App，也可双击一键安装脚本自动签名导入"
        }
    }

    // MARK: - Multimodal Image & PDF/Document Attachments (Up to 6 items for hubOrchestrator.ts)

    func pickAttachments() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.allowedContentTypes = [.image, .png, .jpeg, .heic, .webP, .pdf, .plainText, .movie, .mpeg4Movie, .quickTimeMovie]
        panel.prompt = "添加到对话"
        guard panel.runModal() == .OK else { return }
        for url in panel.urls {
            if pendingAttachments.count >= 6 { break }
            let ext = url.pathExtension.lowercased()
            if ["mp4", "mov", "m4v", "webm"].contains(ext) {
                guard let fileData = try? Data(contentsOf: url), fileData.count <= 18_000_000 else { continue }
                let mime = ext == "mov" ? "video/quicktime" : (ext == "webm" ? "video/webm" : "video/mp4")
                let b64 = fileData.base64EncodedString()
                pendingAttachments.append(AIHubChatAttachment(
                    id: UUID().uuidString, kind: "video", filename: url.lastPathComponent,
                    mimeType: mime, rawBase64: b64, dataURL: "data:\(mime);base64,\(b64)", thumbnail: nil
                ))
            } else if ext == "pdf" {
                guard let fileData = try? Data(contentsOf: url), fileData.count <= 14_000_000 else { continue }
                let b64 = fileData.base64EncodedString()
                pendingAttachments.append(AIHubChatAttachment(
                    id: UUID().uuidString, kind: "document", filename: url.lastPathComponent,
                    mimeType: "application/pdf", rawBase64: b64, dataURL: "data:application/pdf;base64,\(b64)", thumbnail: nil
                ))
            } else if ["txt", "md", "json", "csv", "swift", "ts", "tsx", "js", "py", "html", "css"].contains(ext) {
                guard let text = try? String(contentsOf: url, encoding: .utf8), !text.isEmpty else { continue }
                let clipped = String(text.prefix(24000))
                let b64 = Data(clipped.utf8).base64EncodedString()
                pendingAttachments.append(AIHubChatAttachment(
                    id: UUID().uuidString, kind: "document", filename: url.lastPathComponent,
                    mimeType: "text/plain", rawBase64: b64, dataURL: "data:text/plain;base64,\(b64)", thumbnail: nil, plainTextContent: clipped
                ))
            } else if let img = NSImage(contentsOf: url),
                      let jpegData = compressImage(img, maxDimension: 1440, quality: 0.82),
                      jpegData.count <= 5_500_000 {
                let b64 = jpegData.base64EncodedString()
                pendingAttachments.append(AIHubChatAttachment(
                    id: UUID().uuidString, kind: "image", filename: url.lastPathComponent,
                    mimeType: "image/jpeg", rawBase64: b64, dataURL: "data:image/jpeg;base64,\(b64)", thumbnail: img
                ))
            }
        }
    }

    private func compressImage(_ image: NSImage, maxDimension: CGFloat, quality: CGFloat) -> Data? {
        let orig = image.size
        guard orig.width > 0, orig.height > 0 else { return nil }
        let scale = min(1.0, maxDimension / max(orig.width, orig.height))
        let target = NSSize(width: floor(orig.width * scale), height: floor(orig.height * scale))
        guard let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: Int(target.width), pixelsHigh: Int(target.height),
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
        ) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        image.draw(in: NSRect(origin: .zero, size: target), from: .zero, operation: .copy, fraction: 1.0)
        NSGraphicsContext.restoreGraphicsState()
        return rep.representation(using: .jpeg, properties: [.compressionFactor: quality])
    }

    func removeAttachment(_ id: String) { pendingAttachments.removeAll { $0.id == id } }

    // MARK: - Human Neural Voice & Dictation

    func speakMessage(_ msg: AIHubChatMessage) {
        let (_, cleanAnswer) = splitThought(msg.content)
        let plain = cleanAnswer
            .replacingOccurrences(of: "**", with: "")
            .replacingOccurrences(of: "### ", with: "")
            .replacingOccurrences(of: "## ", with: "")
            .replacingOccurrences(of: "`", with: "")
        EarthOneHumanVoiceEngine.shared.speak(
            text: plain, languageCode: "zh", rate: 0.48,
            apiOrigin: baseURL, authToken: authToken, module: "aihub"
        )
    }

    func toggleVoiceDictation() {
        let voice = LibraryVoiceRecognizer.shared
        if voice.isListening {
            voice.stopListening(submit: true)
        } else {
            voice.startListening(localeIdentifier: "zh-CN") { [weak self] text in
                Task { @MainActor in
                    let cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !cleaned.isEmpty, let self else { return }
                    if self.activeWorkspace == .jarvis {
                        self.jarvisGoalInput = self.jarvisGoalInput.isEmpty ? cleaned : "\(self.jarvisGoalInput) \(cleaned)"
                    } else {
                        self.promptInput = self.promptInput.isEmpty ? cleaned : "\(self.promptInput) \(cleaned)"
                    }
                }
            }
        }
    }

    func toggleThought(_ id: String) {
        if expandedThoughts.contains(id) { expandedThoughts.remove(id) }
        else { expandedThoughts.insert(id) }
    }

    func copyMessage(_ msg: AIHubChatMessage) {
        let (_, answer) = splitThought(msg.content)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(answer, forType: .string)
        copiedMessageId = msg.id
        Task {
            try? await Task.sleep(nanoseconds: 1_800_000_000)
            if copiedMessageId == msg.id { copiedMessageId = nil }
        }
    }

    func splitThought(_ raw: String) -> (thought: String?, answer: String) {
        guard let start = raw.range(of: "<think>"),
              let end = raw.range(of: "</think>", range: start.upperBound..<raw.endIndex) else {
            return (nil, raw)
        }
        let thought = String(raw[start.upperBound..<end.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
        let answer = String(raw[end.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
        return (thought.isEmpty ? nil : thought, answer.isEmpty ? raw : answer)
    }

    private func currentTimeString() -> String { let df = DateFormatter(); df.dateFormat = "HH:mm"; return df.string(from: Date()) }
    private func formatShortDate(_ iso: String) -> String { iso.count >= 10 ? String(iso.prefix(10)) : "" }
    private func formatShortTime(_ iso: String) -> String {
        guard iso.count >= 16 else { return currentTimeString() }
        return String(iso[iso.index(iso.startIndex, offsetBy: 11)..<iso.index(iso.startIndex, offsetBy: 16)])
    }
}

// MARK: - Ultra-Minimal Luxury ONE AI Center + Jarvis View

struct CompleteAIHubView: View {
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject var vault = EarthOneSovereignVault.shared
    @ObservedObject var voiceEngine = EarthOneHumanVoiceEngine.shared
    @ObservedObject var micRecognizer = LibraryVoiceRecognizer.shared
    @ObservedObject var wakeEngine = JarvisAlwaysOnWakeEngine.shared
    @ObservedObject var skydive = SkydiveLiveTelemetry.shared
    let palette: EarthOnePalette

    var body: some View {
        ZStack {
            HStack(spacing: 0) {
                if hub.showSessionsSidebar {
                    sessionsSidebar
                        .frame(width: 254)
                        .earthOneLiquidGlass(cornerRadius: 20, palette: palette, interactive: false, clearStyle: true)
                        .padding(.leading, 10)
                        .padding(.vertical, 8)
                }

                VStack(spacing: 0) {
                    chatStage
                }

                if hub.showWorkbenchDrawer {
                    Divider().overlay(palette.border.opacity(0.7))
                    EarthOneArtifactWorkbenchDrawer(hub: hub, palette: palette)
                        .frame(width: 420)
                }
            }

            // Native Drag & Drop File Analysis Overlay
            if hub.isDraggingFiles {
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .strokeBorder(palette.accent, style: StrokeStyle(lineWidth: 2, dash: [8, 5]))
                    .background(palette.canvas.opacity(0.78), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    .overlay(
                        VStack(spacing: 10) {
                            Image(systemName: "arrow.down.doc.fill")
                                .font(.system(size: 32))
                                .foregroundStyle(palette.accent)
                            Text("松开即可将图片、PDF 或代码文件交给「\(vault.effectiveBrandName)」深度分析")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(palette.primaryText)
                        }
                    )
                    .padding(18)
                    .allowsHitTesting(false)
            }

            // App-wide ⌘K Command Palette is now hosted globally at EarthOneNativeRootView
        }
        .background(Color.clear)
        .onDrop(of: [.fileURL], isTargeted: $hub.isDraggingFiles) { providers in
            for provider in providers {
                _ = provider.loadObject(ofClass: URL.self) { url, _ in
                    guard let url else { return }
                    Task { @MainActor in
                        hub.handleDroppedURLs([url])
                    }
                }
            }
            return true
        }
        .sheet(isPresented: $hub.showStudioSheet) {
            studioSheet
        }
        .sheet(isPresented: Binding(
            get: { AIHubFullDuplexLiveVoiceSession.shared.isPresented },
            set: { newVal in
                if !newVal { AIHubFullDuplexLiveVoiceSession.shared.disconnect(syncToHub: true) }
                AIHubFullDuplexLiveVoiceSession.shared.isPresented = newVal
            }
        )) {
            AIHubLiveVoiceOverlaySheet(palette: palette)
        }
        .sheet(item: $hub.lightboxImage) { img in
            EarthOneImageLightboxSheet(imageItem: img, hub: hub)
        }
        .onReceive(NotificationCenter.default.publisher(for: .earthOneAIHubDraw)) { note in
            if let p = note.userInfo?["prompt"] as? String, !p.isEmpty {
                hub.activeWorkspace = .chat
                hub.taskMode = .draw
                hub.triggerSendPrompt(p, forceVoiceReply: false)
            }
        }
    }

    // MARK: - Minimalist Header (Zero Model Clutter, Only 2 Icons + 1 Pill)

    private var minimalHeader: some View {
        HStack(spacing: 14) {
            Button {
                withAnimation(.easeInOut(duration: 0.2)) { hub.showSessionsSidebar.toggle() }
            } label: {
                Image(systemName: "sidebar.left")
                    .font(.system(size: 14))
                    .foregroundStyle(palette.secondaryText)
                    .frame(minWidth: EarthOnePalette.minTouchTarget, minHeight: EarthOnePalette.minTouchTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("历史记录")

            HStack(spacing: 10) {
                HStack(spacing: 6) {
                    Circle()
                        .fill(hub.quota.hasLiveEngine ? Color.green.opacity(0.85) : Color.orange)
                        .frame(width: 7, height: 7)
                    Text("ONE AI")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(palette.primaryText)
                    Text(hub.useCustomEndpoint ? "自定义网关" : "免费智能路由")
                        .font(.system(size: 11))
                        .foregroundStyle(palette.secondaryText)
                }

                Button {
                    wakeEngine.toggle()
                } label: {
                    HStack(spacing: 4) {
                        Circle()
                            .fill(wakeEngine.isEnabled ? Color.green : Color.gray.opacity(0.45))
                            .frame(width: 6, height: 6)
                        Text(wakeEngine.isEnabled ? "随时喊贾维斯" : "唤醒已关")
                            .font(.system(size: 10.5, weight: .medium))
                    }
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4)
                    .background(palette.surfaceElevated, in: Capsule())
                    .overlay(Capsule().stroke(palette.border.opacity(0.75), lineWidth: 0.7))
                    .foregroundStyle(wakeEngine.isEnabled ? palette.primaryText : palette.secondaryText)
                }
                .buttonStyle(.plain)
                .help("开启后随时直接说「贾维斯」或「独一」即可免动手唤醒")
            }

            Spacer()

            HStack(spacing: 6) {
                Image(systemName: "sparkles").font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                Text("ONE AI 中心 · 免费全模型自动路由")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(palette.primaryText)
            }
            .padding(3)
            .background(palette.surfaceElevated, in: Capsule())
            .overlay(Capsule().stroke(palette.border.opacity(0.8), lineWidth: 0.8))

            Spacer()

            if !hub.artifacts.isEmpty || hub.showWorkbenchDrawer {
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) { hub.showWorkbenchDrawer.toggle() }
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "rectangle.stack").font(.system(size: 12))
                        Text("工作台(\(hub.artifacts.count))").font(.system(size: 11, weight: .medium))
                    }
                    .padding(.horizontal, 9).padding(.vertical, 4)
                    .background(hub.showWorkbenchDrawer ? palette.inkButton : palette.surfaceElevated, in: Capsule())
                    .foregroundStyle(hub.showWorkbenchDrawer ? palette.inkButtonText : palette.primaryText)
                }
                .buttonStyle(.plain)
                .help("打开/收起作品工作台")
            }

            Button {
                hub.voiceOutput.toggle()
                if !hub.voiceOutput { voiceEngine.stop() }
            } label: {
                Image(systemName: hub.voiceOutput ? "waveform.circle.fill" : "waveform")
                    .font(.system(size: 16))
                    .foregroundStyle(hub.voiceOutput ? palette.accent : palette.secondaryText)
                    .frame(minWidth: EarthOnePalette.minTouchTarget, minHeight: EarthOnePalette.minTouchTarget)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(hub.voiceOutput ? "自动真人语音播报已开启" : "开启自动真人语音播报")

            Button {
                hub.showStudioSheet = true
                Task {
                    await hub.fetchMemories()
                    await hub.fetchWorkspaceFiles()
                    await hub.fetchToolsAndHealth()
                    await hub.fetchFreeModels()
                    await hub.fetchSovereignSkillsAndMcp()
                }
            } label: {
                Image(systemName: "ellipsis.circle")
                    .font(.system(size: 15.5))
                    .foregroundStyle(palette.secondaryText)
                    .padding(7)
            }
            .buttonStyle(.plain)
            .help("Siri、记忆、文件与高级设置")
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 10)
    }

    // MARK: - Sessions & Projects Sidebar (ChatGPT Projects + Local Permanent Vault + Cloud Sync)

    private var sessionsSidebar: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Button {
                    hub.activeWorkspace = .chat
                    hub.resetMessages()
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "square.and.pencil").font(.system(size: 12))
                        Text("新对话").font(.system(size: 12.5, weight: .medium))
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .background(palette.inkButton, in: RoundedRectangle(cornerRadius: 9))
                    .foregroundStyle(palette.inkButtonText)
                }
                .buttonStyle(.plain)

                if !hub.messages.isEmpty {
                    Button { hub.exportCurrentConversationToDesktop() } label: {
                        Image(systemName: "square.and.arrow.up")
                            .font(.system(size: 12))
                            .foregroundStyle(palette.primaryText)
                            .frame(width: 32, height: 32)
                            .background(palette.surface, in: RoundedRectangle(cornerRadius: 9))
                    }
                    .buttonStyle(.plain)
                    .help("将整篇对话导出为 Markdown 到桌面")
                }
            }
            .padding(12)

            // Projects Workspace Filter Strip (対标 ChatGPT Projects)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 5) {
                    Button { vault.activeProjectId = nil } label: {
                        Text("全部")
                            .font(.system(size: 10.5, weight: vault.activeProjectId == nil ? .semibold : .regular))
                            .padding(.horizontal, 8).padding(.vertical, 4)
                            .background(vault.activeProjectId == nil ? palette.inkButton : palette.surface, in: Capsule())
                            .foregroundStyle(vault.activeProjectId == nil ? palette.inkButtonText : palette.secondaryText)
                    }
                    .buttonStyle(.plain)

                    ForEach(vault.projects) { proj in
                        let sel = vault.activeProjectId == proj.id
                        Button { vault.activeProjectId = proj.id } label: {
                            HStack(spacing: 3) {
                                Image(systemName: "folder.fill").font(.system(size: 9))
                                Text(proj.name).lineLimit(1)
                            }
                            .font(.system(size: 10.5, weight: sel ? .semibold : .regular))
                            .padding(.horizontal, 8).padding(.vertical, 4)
                            .background(sel ? palette.inkButton : palette.surface, in: Capsule())
                            .foregroundStyle(sel ? palette.inkButtonText : palette.secondaryText)
                        }
                        .buttonStyle(.plain)
                    }

                    Button {
                        hub.studioTab = .sovereign
                        hub.showStudioSheet = true
                    } label: {
                        Image(systemName: "folder.badge.plus")
                            .font(.system(size: 11))
                            .foregroundStyle(palette.secondaryText)
                            .padding(.horizontal, 7).padding(.vertical, 4)
                            .background(palette.surface, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .help("新建项目工作空间（独立指令与知识库）")
                }
                .padding(.horizontal, 12)
            }
            .padding(.bottom, 8)

            TextField("搜索标题或聊天内容…", text: $hub.sessionSearchQuery)
                .textFieldStyle(.roundedBorder)
                .font(.system(size: 11.5))
                .padding(.horizontal, 12)
                .padding(.bottom, 8)

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 4) {
                    let q = hub.sessionSearchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

                    // Local Permanent Vault Sessions (Pinned first, filtered by Project & Full-Text Search)
                    let localFiltered = vault.localSessions.filter { rec in
                        if let pid = vault.activeProjectId, rec.projectId != pid { return false }
                        if q.isEmpty { return true }
                        return rec.title.lowercased().contains(q) || rec.messages.contains(where: { $0.content.lowercased().contains(q) })
                    }

                    if !localFiltered.isEmpty {
                        Text("本机永久存档 (\(localFiltered.count))")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(palette.secondaryText.opacity(0.8))
                            .padding(.horizontal, 10)
                            .padding(.top, 2)

                        ForEach(localFiltered) { rec in
                            let active = hub.currentSessionId == rec.id
                            HStack(spacing: 5) {
                                if rec.isPinned {
                                    Image(systemName: "pin.fill")
                                        .font(.system(size: 9))
                                        .foregroundStyle(palette.accent)
                                }
                                if hub.renamingSessionId == rec.id {
                                    TextField("新标题", text: $hub.renamingSessionTitle)
                                        .textFieldStyle(.roundedBorder)
                                        .font(.system(size: 11.5))
                                        .onSubmit {
                                            vault.renameSession(rec.id, newTitle: hub.renamingSessionTitle)
                                            hub.renamingSessionId = nil
                                        }
                                } else {
                                    Button { hub.openLocalSession(rec) } label: {
                                        VStack(alignment: .leading, spacing: 1) {
                                            Text(rec.title)
                                                .font(.system(size: 12, weight: active ? .semibold : .regular))
                                                .foregroundStyle(palette.primaryText)
                                                .lineLimit(1)
                                            Text("\(rec.messages.count) 条消息")
                                                .font(.system(size: 9.5))
                                                .foregroundStyle(palette.secondaryText.opacity(0.75))
                                        }
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .contentShape(Rectangle())
                                    }
                                    .buttonStyle(.plain)
                                }

                                Menu {
                                    Button(rec.isPinned ? "取消置顶" : "置顶对话") {
                                        vault.togglePinSession(rec.id)
                                    }
                                    Button("重命名") {
                                        hub.renamingSessionId = rec.id
                                        hub.renamingSessionTitle = rec.title
                                    }
                                    if !vault.projects.isEmpty {
                                        Menu("移入项目空间") {
                                            Button("移出项目") { vault.assignSession(rec.id, toProject: nil) }
                                            ForEach(vault.projects) { p in
                                                Button(p.name) { vault.assignSession(rec.id, toProject: p.id) }
                                            }
                                        }
                                    }
                                    Divider()
                                    Button("删除", role: .destructive) {
                                        vault.deleteLocalSession(rec.id)
                                        if hub.currentSessionId == rec.id { hub.resetMessages() }
                                    }
                                } label: {
                                    Image(systemName: "ellipsis")
                                        .font(.system(size: 10))
                                        .foregroundStyle(palette.secondaryText.opacity(0.7))
                                        .frame(width: 20, height: 20)
                                }
                                .menuStyle(.borderlessButton)
                                .fixedSize()
                            }
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(active ? palette.inkButton.opacity(0.09) : Color.clear, in: RoundedRectangle(cornerRadius: 8))
                        }
                    }

                    // Cloud Synced Sessions (deduplicated against local vault)
                    let localIds = Set(vault.localSessions.map(\.id))
                    let cloudFiltered = hub.sessions.filter { s in
                        !localIds.contains(s.id) && (q.isEmpty || s.title.lowercased().contains(q))
                    }
                    if !cloudFiltered.isEmpty && vault.activeProjectId == nil {
                        Text("云端历史 (\(cloudFiltered.count))")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(palette.secondaryText.opacity(0.8))
                            .padding(.horizontal, 10)
                            .padding(.top, 8)

                        ForEach(cloudFiltered) { s in
                            let active = hub.currentSessionId == s.id
                            HStack(spacing: 6) {
                                Button { Task { await hub.openSession(s) } } label: {
                                    Text(s.title)
                                        .font(.system(size: 12, weight: active ? .medium : .regular))
                                        .foregroundStyle(palette.primaryText)
                                        .lineLimit(1)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)

                                Button { Task { await hub.deleteSession(s.id) } } label: {
                                    Image(systemName: "trash").font(.system(size: 10)).foregroundStyle(palette.secondaryText.opacity(0.6))
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(active ? palette.inkButton.opacity(0.08) : Color.clear, in: RoundedRectangle(cornerRadius: 8))
                        }
                    }
                }
                .padding(.horizontal, 8)
            }
        }
    }

    // MARK: - Chat Stage (Sovereign Hub Editorial Rendering)

    private var chatStage: some View {
        VStack(spacing: 0) {
            if hub.messages.isEmpty {
                emptyHeroStage
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 22) {
                            ForEach(hub.messages) { msg in
                                messageRow(msg).id(msg.id)
                            }
                        }
                        .padding(.horizontal, 36)
                        .padding(.vertical, 28)
                        .frame(maxWidth: 780)
                        .frame(maxWidth: .infinity)
                    }
                    .onChange(of: hub.messages.count) { _, _ in
                        if let last = hub.messages.last {
                            withAnimation(.easeOut(duration: 0.22)) {
                                proxy.scrollTo(last.id, anchor: .bottom)
                            }
                        }
                    }
                }
            }

            minimalChatComposer
        }
    }

    private var timeAwareGreeting: String {
        let hour = Calendar.current.component(.hour, from: Date())
        switch hour {
        case 5..<12: return "早上好，今天想探索什么？"
        case 12..<18: return "下午好，今天想探索什么？"
        default: return "晚上好，今天想探索什么？"
        }
    }

    private var emptyHeroStage: some View {
        // Pure Open Breathing Space — Unobstructed 60fps Sharkode Halftone Swimming Fish + Editorial Signature + Liquid Glass Pills
        VStack(spacing: 0) {
            Spacer(minLength: 160)

            // Sharkode-Inspired Editorial Typography Signature (quiet, crisp, museum-grade)
            VStack(spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    ViewfinderFocusBracket(palette: palette) {
                        Text("AI")
                            .font(.system(size: 26, weight: .regular, design: .serif))
                            .foregroundStyle(palette.primaryText)
                    }
                    Text("keep thinking,")
                        .font(.system(size: 26, weight: .light, design: .serif))
                        .italic()
                        .foregroundStyle(palette.primaryText.opacity(0.62))
                    Text("you keep moving.")
                        .font(.system(size: 26, weight: .regular, design: .serif))
                        .foregroundStyle(palette.primaryText.opacity(0.86))
                }

                Text("\(vault.effectiveBrandName) · Hyper-Nexus v94 · 2026 旗舰多模路由 × 原生 MCP × 混合 RAG 2.0")
                    .font(.system(size: 11.5, weight: .regular))
                    .tracking(0.5)
                    .foregroundStyle(palette.secondaryText.opacity(0.78))

                // 1-Click Hyper-Nexus Capability Launch Strip (Zero Click-Loss, 100% Native!)
                HStack(spacing: 8) {
                    heroCapabilityPill(icon: "chevron.left.forwardslash.chevron.right", title: "GitHub 雷达") {
                        hub.promptInput = "/github "
                    }
                    heroCapabilityPill(icon: "globe.asia.australia.fill", title: "5路全网深研") {
                        hub.taskMode = .research
                        hub.webSearchPref = "always"
                    }
                    heroCapabilityPill(icon: "person.3.fill", title: "圆桌辩论") {
                        hub.taskMode = .council
                    }
                    heroCapabilityPill(icon: "chart.xyaxis.line", title: "未来沙盘") {
                        hub.taskMode = .futures
                    }
                    heroCapabilityPill(icon: "bolt.shield.fill", title: "多模 PK") {
                        hub.taskMode = .arena
                    }
                    heroCapabilityPill(icon: "terminal.fill", title: "代码沙盒") {
                        hub.taskMode = .build
                    }
                }
                .padding(.top, 10)

                EarthOneLiveVitalsPillBar(palette: palette) {
                    hub.studioTab = .advanced
                    hub.showStudioSheet = true
                }
                .padding(.top, 6)
            }
            .padding(.bottom, 18)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func heroCapabilityPill(icon: String, title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: icon).font(.system(size: 10.5, weight: .medium))
                Text(title).font(.system(size: 11.5, weight: .medium))
            }
            .foregroundStyle(palette.primaryText.opacity(0.88))
            .padding(.horizontal, 12)
            .padding(.vertical, 6.5)
            .earthOneGlassCapsule(palette: palette, interactive: true)
        }
        .buttonStyle(.plain)
    }

    private func messageRow(_ msg: AIHubChatMessage) -> some View {
        let isUser = msg.role == "user"
        let (thought, answer) = hub.splitThought(msg.content)

        return HStack(alignment: .top, spacing: 12) {
            if isUser { Spacer(minLength: 90) }

            VStack(alignment: isUser ? .trailing : .leading, spacing: 10) {
                if !isUser && msg.recalledMemoryCount > 0 {
                    Label("已结合 \(msg.recalledMemoryCount) 条长期记忆", systemImage: "brain")
                        .font(.system(size: 11))
                        .foregroundStyle(palette.secondaryText)
                }

                if let thought, !isUser {
                    let expanded = hub.expandedThoughts.contains(msg.id)
                    VStack(alignment: .leading, spacing: 6) {
                        Button { hub.toggleThought(msg.id) } label: {
                            HStack(spacing: 5) {
                                Image(systemName: expanded ? "chevron.down" : "chevron.right").font(.system(size: 10))
                                Text("已深度思考（\(thought.count) 字）").font(.system(size: 11.5))
                            }
                            .foregroundStyle(palette.secondaryText)
                        }
                        .buttonStyle(.plain)
                        if expanded {
                            Text(thought)
                                .font(.system(size: 12.5))
                                .foregroundStyle(palette.secondaryText)
                                .textSelection(.enabled)
                                .padding(10)
                                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 8))
                        }
                    }
                }

                // Multi-Expert Council Debate Cards
                if !msg.councilTurns.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("圆桌智核交锋")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(palette.secondaryText)
                        ForEach(msg.councilTurns) { turn in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack(spacing: 6) {
                                    Text(turn.speaker).font(.system(size: 12, weight: .semibold)).foregroundStyle(palette.primaryText)
                                    if !turn.roleZh.isEmpty {
                                        Text(turn.roleZh).font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                                    }
                                    Spacer()
                                    if !turn.stance.isEmpty {
                                        Text(turn.stance).font(.system(size: 10, weight: .medium)).foregroundStyle(palette.accent)
                                            .padding(.horizontal, 7).padding(.vertical, 2)
                                            .background(palette.accent.opacity(0.10), in: Capsule())
                                    }
                                }
                                Text(turn.text).font(.system(size: 12.5)).foregroundStyle(palette.secondaryText).textSelection(.enabled)
                            }
                            .padding(11)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border.opacity(0.8), lineWidth: 0.8))
                        }
                    }
                }

                // Branching Futures Cards
                if !msg.futureBranches.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("平行未来推演")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(palette.secondaryText)
                        ForEach(msg.futureBranches) { br in
                            VStack(alignment: .leading, spacing: 5) {
                                HStack {
                                    Text(br.label).font(.system(size: 12, weight: .semibold)).foregroundStyle(palette.primaryText)
                                    Spacer()
                                    Text("收益 \(br.upsideScore) · 风险 \(br.riskScore)").font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                                }
                                Text(br.headline).font(.system(size: 12.5, weight: .medium)).foregroundStyle(palette.primaryText.opacity(0.92))
                                if !br.oneYearOutcome.isEmpty {
                                    Text("1 年展望：\(br.oneYearOutcome)").font(.system(size: 11.5)).foregroundStyle(palette.secondaryText)
                                }
                                if !br.fiveYearOutcome.isEmpty {
                                    Text("5 年展望：\(br.fiveYearOutcome)").font(.system(size: 11.5)).foregroundStyle(palette.secondaryText)
                                }
                                if !br.tippingPoint.isEmpty {
                                    Text("关键拐点：\(br.tippingPoint)").font(.system(size: 11.5)).foregroundStyle(palette.secondaryText)
                                }
                                if !br.firstMove.isEmpty {
                                    Text("第一步行动：\(br.firstMove)").font(.system(size: 11.5, weight: .medium)).foregroundStyle(palette.accent)
                                }
                            }
                            .padding(11)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border.opacity(0.8), lineWidth: 0.8))
                        }
                    }
                }

                if !msg.planSteps.isEmpty {
                    HStack(spacing: 6) {
                        ForEach(msg.planSteps.prefix(4)) { st in
                            HStack(spacing: 5) {
                                if st.status == "done" {
                                    Image(systemName: "checkmark.circle.fill")
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(.green)
                                } else if st.status == "error" {
                                    Image(systemName: "exclamationmark.circle.fill")
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(.orange)
                                } else {
                                    ProgressView().controlSize(.mini)
                                }
                                Text(st.detail.isEmpty ? st.label : "\(st.label) · \(st.detail)")
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(palette.secondaryText)
                                    .lineLimit(1)
                            }
                            .padding(.horizontal, 9)
                            .padding(.vertical, 4)
                            .background(palette.surface, in: Capsule())
                        }
                    }
                    .padding(.bottom, 2)
                }

                if let note = msg.statusNote, answer.isEmpty, msg.planSteps.isEmpty {
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small)
                        Text(note).font(.system(size: 13)).foregroundStyle(palette.secondaryText)
                    }
                    .padding(.vertical, 6)
                } else if !answer.isEmpty {
                    if isUser {
                        if hub.editingMessageId == msg.id {
                            VStack(alignment: .trailing, spacing: 8) {
                                TextEditor(text: $hub.editingMessageText)
                                    .font(.system(size: 14))
                                    .frame(minHeight: 54, maxHeight: 140)
                                    .padding(8)
                                    .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
                                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.accent.opacity(0.6), lineWidth: 1))
                                HStack(spacing: 8) {
                                    Button("取消") { hub.cancelEditUserMessage() }
                                        .buttonStyle(.bordered).controlSize(.small)
                                    Button("保存并重新推演") { hub.commitEditUserMessage() }
                                        .buttonStyle(.borderedProminent).controlSize(.small)
                                }
                            }
                            .frame(maxWidth: 520)
                        } else {
                            VStack(alignment: .trailing, spacing: 4) {
                                Text(answer)
                                    .font(.system(size: 14.5))
                                    .lineSpacing(6)
                                    .textSelection(.enabled)
                                    .foregroundStyle(palette.inkButtonText)
                                    .padding(.horizontal, 16)
                                    .padding(.vertical, 11)
                                    .background(palette.inkButton, in: RoundedRectangle(cornerRadius: 16))
                                Button {
                                    hub.beginEditUserMessage(msg)
                                } label: {
                                    Label("编辑重问", systemImage: "pencil")
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(palette.secondaryText.opacity(0.7))
                                }
                                .buttonStyle(.plain)
                                .disabled(hub.isLoading)
                            }
                        }
                    } else {
                        // Multi-Model Sovereign Arena Side-by-Side Comparison Deck
                        if !msg.arenaEntries.isEmpty {
                            VStack(alignment: .leading, spacing: 10) {
                                HStack {
                                    Label("多模旗舰合议 · \(msg.arenaEntries.count) 套智核同台对决", systemImage: "bolt.shield.fill")
                                        .font(.system(size: 11.5, weight: .semibold))
                                        .foregroundStyle(palette.primaryText)
                                    Spacer()
                                    if msg.arenaEntries.count >= 2 {
                                        Button {
                                            hub.synthesizeArena(for: msg.id)
                                        } label: {
                                            HStack(spacing: 4) {
                                                if msg.isSynthesizingArena {
                                                    ProgressView().controlSize(.mini)
                                                } else {
                                                    Image(systemName: "sparkles").font(.system(size: 10.5))
                                                }
                                                Text(msg.isSynthesizingArena ? "正在融合最强终稿…" : "一键融合多模精华生成最强终稿")
                                                    .font(.system(size: 11, weight: .semibold))
                                            }
                                            .padding(.horizontal, 10).padding(.vertical, 5)
                                            .background(palette.inkButton, in: Capsule())
                                            .foregroundStyle(palette.inkButtonText)
                                        }
                                        .buttonStyle(.plain)
                                        .disabled(msg.isSynthesizingArena)
                                    }
                                }

                                ScrollView(.horizontal, showsIndicators: false) {
                                    HStack(alignment: .top, spacing: 10) {
                                        ForEach(msg.arenaEntries) { entry in
                                            VStack(alignment: .leading, spacing: 6) {
                                                HStack {
                                                    Text(entry.engineName)
                                                        .font(.system(size: 11.5, weight: .semibold))
                                                        .foregroundStyle(palette.primaryText)
                                                    Spacer()
                                                    Text("\(String(format: "%.1fs", Double(entry.latencyMs) / 1000.0)) · \(Int(entry.tokensPerSecond)) tok/s")
                                                        .font(.system(size: 10, design: .monospaced))
                                                        .foregroundStyle(palette.secondaryText)
                                                }
                                                ScrollView {
                                                    Text(entry.content)
                                                        .font(.system(size: 12))
                                                        .lineSpacing(4)
                                                        .foregroundStyle(palette.primaryText.opacity(0.9))
                                                        .textSelection(.enabled)
                                                        .frame(maxWidth: .infinity, alignment: .leading)
                                                }
                                                .frame(height: 155)
                                                HStack {
                                                    Spacer()
                                                    Button {
                                                        hub.selectArenaWinner(messageId: msg.id, entryId: entry.id)
                                                    } label: {
                                                        Label(entry.isWinner ? "已采用为主答案" : "采用此方案", systemImage: entry.isWinner ? "checkmark.circle.fill" : "hand.thumbsup")
                                                            .font(.system(size: 10.5, weight: .medium))
                                                            .foregroundStyle(entry.isWinner ? .green : palette.accent)
                                                    }
                                                    .buttonStyle(.plain)
                                                }
                                            }
                                            .padding(11)
                                            .frame(width: 260)
                                            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                            .overlay(
                                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                                    .stroke(entry.isWinner ? Color.green.opacity(0.6) : palette.border.opacity(0.85), lineWidth: entry.isWinner ? 1.3 : 0.8)
                                            )
                                        }
                                    }
                                }
                            }
                            .padding(.bottom, 6)
                        }

                        // Subtle Frontier Speed & Sovereign Model Telemetry Pill
                        if msg.thinkingSeconds != nil || msg.tokensPerSecond != nil {
                            HStack(spacing: 8) {
                                Text(msg.model)
                                    .font(.system(size: 10.5, weight: .semibold))
                                    .foregroundStyle(palette.primaryText.opacity(0.85))
                                if let tSec = msg.thinkingSeconds {
                                    Text("思考 \(String(format: "%.1fs", tSec))")
                                        .font(.system(size: 10, design: .monospaced))
                                        .foregroundStyle(palette.secondaryText)
                                }
                                if let tps = msg.tokensPerSecond, tps > 0 {
                                    Text("· \(Int(tps)) tok/s")
                                        .font(.system(size: 10, design: .monospaced))
                                        .foregroundStyle(palette.secondaryText)
                                }
                            }
                            .padding(.horizontal, 9)
                            .padding(.vertical, 3)
                            .background(palette.surface.opacity(0.8), in: Capsule())
                        }

                        AIHubRichMarkdownView(
                            text: answer,
                            sources: msg.sources,
                            palette: palette,
                            onSaveCodeToCanvas: { lang, code in
                                let df = DateFormatter(); df.dateFormat = "HH:mm"
                                let item = AIHubArtifactItem(
                                    id: UUID().uuidString,
                                    title: "\(lang.uppercased()) 代码作品",
                                    language: lang,
                                    content: code,
                                    version: hub.artifacts.count + 1,
                                    createdAt: df.string(from: Date())
                                )
                                hub.artifacts.append(item)
                                hub.selectedArtifactId = item.id
                                hub.showWorkbenchDrawer = true
                            },
                            onFixCodeError: { lang, code, err in
                                hub.triggerSendPrompt("我刚才在本地沙盒运行了以下 \(lang) 代码，出现报错，请直接修复并给出完整可运行代码：\n\n```\(lang)\n\(code)\n```\n\n报错信息：\n\(err)")
                            }
                        )
                        .padding(.vertical, 4)
                    }
                }

                // Generated Artwork Gallery Cards (ONE 视觉画室)
                if !msg.generatedImages.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(msg.generatedImages) { img in
                            VStack(alignment: .leading, spacing: 8) {
                                Group {
                                    if let fileURL = URL(string: img.url), fileURL.isFileURL,
                                       let nsImg = NSImage(contentsOf: fileURL) {
                                        Image(nsImage: nsImg)
                                            .resizable()
                                            .scaledToFit()
                                            .frame(maxWidth: 460, maxHeight: 420)
                                            .clipShape(RoundedRectangle(cornerRadius: 14))
                                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border.opacity(0.8), lineWidth: 0.8))
                                            .onTapGesture { hub.lightboxImage = img }
                                            .help("点击全屏高清查看")
                                    } else {
                                        AsyncImage(url: URL(string: img.url)) { phase in
                                            switch phase {
                                            case .empty:
                                                HStack(spacing: 8) {
                                                    ProgressView().controlSize(.small)
                                                    Text("正在加载高清画作…").font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                                                }
                                                .frame(width: 340, height: 220)
                                                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
                                            case .success(let image):
                                                image
                                                    .resizable()
                                                    .scaledToFit()
                                                    .frame(maxWidth: 460, maxHeight: 420)
                                                    .clipShape(RoundedRectangle(cornerRadius: 14))
                                                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border.opacity(0.8), lineWidth: 0.8))
                                                    .onTapGesture { hub.lightboxImage = img }
                                                    .help("点击全屏高清查看")
                                            case .failure:
                                                VStack(spacing: 6) {
                                                    Image(systemName: "photo.badge.exclamationmark").font(.system(size: 22)).foregroundStyle(palette.secondaryText)
                                                    Text("画作加载超时，可点下方真人精修重画").font(.system(size: 11.5)).foregroundStyle(palette.secondaryText)
                                                }
                                                .frame(width: 320, height: 160)
                                                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
                                            @unknown default:
                                                EmptyView()
                                            }
                                        }
                                    }
                                }

                                HStack(spacing: 10) {
                                    Text("\(img.engineLabel) · \(img.aspectRatio)")
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(palette.secondaryText)
                                    Spacer()
                                    Button { hub.saveGeneratedImageToDesktop(img) } label: {
                                        Label("存桌面", systemImage: "square.and.arrow.down").font(.system(size: 11))
                                    }
                                    .buttonStyle(.plain).foregroundStyle(palette.secondaryText)
                                    Button { hub.copyGeneratedImage(img) } label: {
                                        Label("复制", systemImage: "doc.on.doc").font(.system(size: 11))
                                    }
                                    .buttonStyle(.plain).foregroundStyle(palette.secondaryText)
                                    Button {
                                        hub.taskMode = .draw
                                        hub.imageStyle = .photoreal
                                        hub.pendingUltraDetailPass = true
                                        hub.triggerSendPrompt(img.prompt)
                                    } label: {
                                        Label("真人精修重画", systemImage: "camera.aperture").font(.system(size: 11, weight: .medium))
                                    }
                                    .buttonStyle(.plain).foregroundStyle(palette.primaryText)
                                    Button {
                                        hub.taskMode = .draw
                                        hub.triggerSendPrompt(img.prompt)
                                    } label: {
                                        Label("重画", systemImage: "arrow.clockwise").font(.system(size: 11))
                                    }
                                    .buttonStyle(.plain).foregroundStyle(palette.secondaryText)
                                }
                                .frame(maxWidth: 460)
                                if !hub.imageSaveBanner.isEmpty {
                                    Text(hub.imageSaveBanner).font(.system(size: 11)).foregroundStyle(.green)
                                }
                            }
                            .padding(10)
                            .background(palette.surfaceElevated.opacity(0.65), in: RoundedRectangle(cornerRadius: 16))
                            .overlay(RoundedRectangle(cornerRadius: 16).stroke(palette.border.opacity(0.7), lineWidth: 0.8))
                        }
                    }
                }

                // Native Artifact / Canvas Cards (code, HTML, report, SVG — Zero WebKit)
                if !msg.artifacts.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(msg.artifacts) { art in
                            VStack(alignment: .leading, spacing: 8) {
                                HStack(spacing: 8) {
                                    Image(systemName: "doc.richtext")
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(palette.accent)
                                    Text(art.title)
                                        .font(.system(size: 12.5, weight: .semibold))
                                        .foregroundStyle(palette.primaryText)
                                        .lineLimit(1)
                                    Text(art.language.uppercased())
                                        .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                                        .foregroundStyle(palette.secondaryText)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(palette.surface, in: Capsule())
                                    Spacer()
                                    Button {
                                        NSPasteboard.general.clearContents()
                                        NSPasteboard.general.setString(art.content, forType: .string)
                                        hub.imageSaveBanner = "已复制「\(art.title)」"
                                    } label: {
                                        Label("复制", systemImage: "doc.on.doc").font(.system(size: 11))
                                    }
                                    .buttonStyle(.plain)
                                    .foregroundStyle(palette.secondaryText)
                                    Button {
                                        let ext = (art.language.isEmpty || art.language == "text") ? "txt" : art.language
                                        let safeName = art.title.replacingOccurrences(of: "/", with: "_")
                                        let dst = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Desktop/\(safeName).\(ext)")
                                        try? art.content.write(to: dst, atomically: true, encoding: .utf8)
                                        hub.imageSaveBanner = "已保存至桌面：\(safeName).\(ext)"
                                    } label: {
                                        Label("存桌面", systemImage: "square.and.arrow.down").font(.system(size: 11))
                                    }
                                    .buttonStyle(.plain)
                                    .foregroundStyle(palette.secondaryText)
                                }
                                Text(String(art.content.prefix(420)) + (art.content.count > 420 ? "\n…" : ""))
                                    .font(.system(size: 11.5, design: .monospaced))
                                    .foregroundStyle(palette.primaryText.opacity(0.86))
                                    .textSelection(.enabled)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(10)
                                    .background(palette.canvas.opacity(0.75), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            }
                            .padding(12)
                            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(palette.border.opacity(0.9), lineWidth: 0.8))
                        }
                    }
                }

                // Memory Saved & Subtle Quality/Refinery/Society Meta Line
                if !isUser && (!msg.savedMemoryLabels.isEmpty || msg.qualityReport != nil || msg.refineryLaneLabel != nil || msg.societyCitizenName != nil) {
                    HStack(spacing: 8) {
                        if !msg.savedMemoryLabels.isEmpty {
                            Label("已记住 \(msg.savedMemoryLabels.count) 条新偏好", systemImage: "brain.head.profile")
                                .font(.system(size: 10.5, weight: .medium))
                                .foregroundStyle(palette.accent)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(palette.accent.opacity(palette.isDark ? 0.14 : 0.08), in: Capsule())
                        }
                        if let lane = msg.refineryLaneLabel {
                            Text(lane)
                                .font(.system(size: 10.5))
                                .foregroundStyle(palette.secondaryText)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 3)
                                .background(palette.surface, in: Capsule())
                        }
                        if let citizen = msg.societyCitizenName {
                            Text("智核：\(citizen)")
                                .font(.system(size: 10.5))
                                .foregroundStyle(palette.secondaryText)
                        }
                        if let qr = msg.qualityReport, qr.score > 0 {
                            Text("质量 \(qr.score)" + (qr.validCitations > 0 ? " · \(qr.validCitations) 信源" : ""))
                                .font(.system(size: 10.5))
                                .foregroundStyle(palette.secondaryText.opacity(0.85))
                        }
                    }
                }

                // Clickable Live Web Sources
                if !msg.sources.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 7) {
                            ForEach(msg.sources) { src in
                                Button {
                                    if let u = URL(string: src.url) { NSWorkspace.shared.open(u) }
                                } label: {
                                    HStack(spacing: 4) {
                                        Image(systemName: "link").font(.system(size: 10))
                                        Text(src.title).font(.system(size: 11)).lineLimit(1).frame(maxWidth: 160)
                                    }
                                    .padding(.horizontal, 9).padding(.vertical, 5)
                                    .background(palette.surfaceElevated, in: Capsule())
                                    .overlay(Capsule().stroke(palette.border.opacity(0.85), lineWidth: 0.7))
                                    .foregroundStyle(palette.secondaryText)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }

                if !isUser && !answer.isEmpty {
                    HStack(spacing: 14) {
                        Button { hub.copyMessage(msg) } label: {
                            Image(systemName: hub.copiedMessageId == msg.id ? "checkmark" : "doc.on.doc")
                                .font(.system(size: 11.5))
                                .foregroundStyle(hub.copiedMessageId == msg.id ? .green : palette.secondaryText)
                        }
                        .buttonStyle(.plain).help("复制回答")

                        Button { hub.speakMessage(msg) } label: {
                            Image(systemName: "speaker.wave.2")
                                .font(.system(size: 11.5))
                                .foregroundStyle(palette.secondaryText)
                        }
                        .buttonStyle(.plain).help("云端真人朗读")

                        Button { hub.regenerateAnswer(for: msg.id) } label: {
                            Image(systemName: "arrow.clockwise")
                                .font(.system(size: 11.5))
                                .foregroundStyle(palette.secondaryText)
                        }
                        .buttonStyle(.plain).help("重新生成")
                        .disabled(hub.isLoading)

                        Menu {
                            Button { hub.arenaRerun(for: msg.id) } label: {
                                Label("多模合议 PK（并行融合最强终稿）", systemImage: "bolt.shield")
                            }
                            .disabled(hub.isLoading)
                            Button { hub.deepenAnswer(for: msg.id) } label: {
                                Label("深度思考重答", systemImage: "sparkles")
                            }
                            .disabled(hub.isLoading)
                            Divider()
                            Button { hub.saveAnswerAsArtifact(msg) } label: {
                                Label("固定到右侧互动画布", systemImage: "sidebar.right")
                            }
                            Button { hub.exportMessageToPDF(msg) } label: {
                                Label("导出出版级 A4 PDF 到桌面", systemImage: "doc.richtext")
                            }
                            Button { hub.exportMessageToDesktop(msg) } label: {
                                Label("导出 Markdown 到桌面", systemImage: "square.and.arrow.up")
                            }
                            Divider()
                            Button { hub.handOffMessageToJarvis(msg) } label: {
                                Label("交给贾维斯直接在本机执行", systemImage: "cpu")
                            }
                        } label: {
                            Image(systemName: "ellipsis")
                                .font(.system(size: 12))
                                .foregroundStyle(palette.secondaryText)
                                .frame(width: 24, height: 20)
                        }
                        .menuStyle(.borderlessButton)
                        .fixedSize()
                        .help("更多高阶操作（多模PK / 互动画布 / 导出PDF / 交贾维斯）")
                    }
                    .padding(.top, 2)
                }

                // Smart Follow-up Suggestions
                if !isUser && !msg.followups.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(msg.followups, id: \.self) { q in
                            Button { hub.triggerSendPrompt(q) } label: {
                                HStack(spacing: 6) {
                                    Text(q).font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                                    Image(systemName: "arrow.turn.down.right").font(.system(size: 10)).foregroundStyle(palette.secondaryText.opacity(0.7))
                                }
                                .padding(.horizontal, 11).padding(.vertical, 6)
                                .background(palette.surfaceElevated.opacity(0.7), in: RoundedRectangle(cornerRadius: 9))
                                .overlay(RoundedRectangle(cornerRadius: 9).stroke(palette.border.opacity(0.6), lineWidth: 0.7))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.top, 4)
                }
            }

            if !isUser { Spacer(minLength: 40) }
        }
    }

    private var minimalChatComposer: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !hub.slashSuggestions.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(hub.slashSuggestions) { item in
                        Button {
                            hub.promptInput = item.command
                            if item.id == "draw" { hub.taskMode = .draw }
                            else if item.id == "think" { hub.taskMode = .think }
                            else if item.id == "research" { hub.taskMode = .research }
                            else if item.id == "council" { hub.taskMode = .council }
                            else if item.id == "futures" { hub.taskMode = .futures }
                            else if item.id == "screen" { hub.attachLiveScreenCapture() }
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: item.icon)
                                    .font(.system(size: 12))
                                    .frame(width: 22)
                                    .foregroundStyle(palette.primaryText)
                                Text(item.command.trimmingCharacters(in: .whitespaces))
                                    .font(.system(size: 12, weight: .semibold, design: .monospaced))
                                    .foregroundStyle(palette.primaryText)
                                Text(item.title)
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(palette.primaryText)
                                Text(item.subtitle)
                                    .font(.system(size: 11))
                                    .foregroundStyle(palette.secondaryText)
                                    .lineLimit(1)
                                Spacer()
                            }
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(6)
                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 0.9))
            }

            if hub.taskMode == .draw {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        Image(systemName: "camera.aperture").font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 4) {
                                ForEach(HubImageStylePreset.allCases) { st in
                                    Button {
                                        hub.imageStyle = st
                                    } label: {
                                        Text(st.label)
                                            .font(.system(size: 11, weight: hub.imageStyle == st ? .semibold : .regular))
                                            .padding(.horizontal, 8).padding(.vertical, 3)
                                            .background(hub.imageStyle == st ? palette.inkButton : palette.surfaceElevated, in: Capsule())
                                            .foregroundStyle(hub.imageStyle == st ? palette.inkButtonText : palette.secondaryText)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                        Spacer(minLength: 4)
                        Picker("比例", selection: $hub.imageAspectRatio) {
                            ForEach(HubImageAspectRatio.allCases) { r in Text(r.rawValue).tag(r) }
                        }
                        .labelsHidden()
                        .frame(width: 68)
                        .controlSize(.small)
                    }
                    if hub.imageStyle == .photoreal || hub.imageStyle == .cinema || hub.imageStyle == .photography {
                        HStack(spacing: 8) {
                            Text("光学导演").font(.system(size: 10.5, weight: .medium)).foregroundStyle(palette.secondaryText)
                            Picker("镜头", selection: $hub.imageLens) {
                                ForEach(HubImageLensPreset.allCases) { l in Text(l.label).tag(l) }
                            }
                            .labelsHidden()
                            .frame(width: 96)
                            .controlSize(.small)
                            Picker("光线", selection: $hub.imageLighting) {
                                ForEach(HubImageLightingPreset.allCases) { lt in Text(lt.label).tag(lt) }
                            }
                            .labelsHidden()
                            .frame(width: 96)
                            .controlSize(.small)
                            Spacer()
                            Button {
                                hub.studioTab = .advanced
                                hub.showStudioSheet = true
                            } label: {
                                HStack(spacing: 4) {
                                    Image(systemName: "cpu").font(.system(size: 10))
                                    Text(EarthOneSovereignImageConfig.shared.activeBadgeText)
                                        .font(.system(size: 10.5, weight: .medium))
                                }
                                .foregroundStyle(palette.primaryText)
                                .padding(.horizontal, 9)
                                .padding(.vertical, 3.5)
                                .background(palette.surface, in: Capsule())
                            }
                            .buttonStyle(.plain)
                            .help("点击配置 EARTH ONE 自有画图引擎（已禁用劣质免费生图）")
                        }
                    }
                }
                .padding(.horizontal, 6)
            }
            if !hub.pendingAttachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(hub.pendingAttachments) { att in
                            HStack(spacing: 6) {
                                if let thumb = att.thumbnail {
                                    Image(nsImage: thumb).resizable().scaledToFill()
                                        .frame(width: 24, height: 24).clipShape(RoundedRectangle(cornerRadius: 5))
                                } else {
                                    Image(systemName: "doc.fill").font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                                }
                                Text(att.filename).font(.system(size: 11)).lineLimit(1).frame(maxWidth: 110)
                                Button { hub.removeAttachment(att.id) } label: {
                                    Image(systemName: "xmark.circle.fill").font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.horizontal, 8).padding(.vertical, 4)
                            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.border, lineWidth: 0.7))
                        }
                    }
                }
            }

            VStack(spacing: 10) {
                // Active Custom Persona / Project Context Pill (if non-default)
                if vault.activePersonaId != "one-apex" || vault.activeProject != nil {
                    HStack(spacing: 6) {
                        if vault.activePersonaId != "one-apex" {
                            HStack(spacing: 4) {
                                Image(systemName: vault.activePersona.icon).font(.system(size: 10))
                                Text("分身：\(vault.activePersona.name)").font(.system(size: 10.5, weight: .semibold))
                                Button {
                                    vault.activePersonaId = "one-apex"
                                } label: {
                                    Image(systemName: "xmark.circle.fill").font(.system(size: 10))
                                }
                                .buttonStyle(.plain)
                            }
                            .foregroundStyle(palette.accent)
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(palette.accent.opacity(0.10), in: Capsule())
                        }
                        if let proj = vault.activeProject {
                            HStack(spacing: 4) {
                                Image(systemName: "folder.fill").font(.system(size: 10))
                                Text("项目：\(proj.name)").font(.system(size: 10.5, weight: .semibold))
                                Button {
                                    vault.activeProjectId = nil
                                } label: {
                                    Image(systemName: "xmark.circle.fill").font(.system(size: 10))
                                }
                                .buttonStyle(.plain)
                            }
                            .foregroundStyle(palette.primaryText)
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(palette.surface, in: Capsule())
                        }
                        Spacer()
                    }
                }

                TextField("给「\(vault.effectiveBrandName)」发送消息，拖放文件，或按 ⌥ Space 随时语音呼出…", text: $hub.promptInput, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 15))
                    .lineLimit(1...6)
                    .onSubmit { hub.triggerSendPrompt() }
                    .padding(.horizontal, 4)
                    .padding(.top, 2)

                HStack(spacing: 8) {
                    // Single Ultra-Clean '+' Super-Menu (Attachments, Vision, Modes, Web Search, Rolls-Royce Refine — Zero Button Clutter!)
                    Menu {
                        Section("附件与视觉") {
                            Button { hub.pickAttachments() } label: {
                                Label("上传图片、PDF 或代码文件…", systemImage: "doc.badge.plus")
                            }
                            Button { hub.pasteClipboardImage() } label: {
                                Label("粘贴剪贴板截图", systemImage: "doc.on.clipboard")
                            }
                            Button { hub.attachLiveScreenCapture() } label: {
                                Label("截取当前 Mac 屏幕分析", systemImage: "viewfinder")
                            }
                            Button { hub.toggleVoiceDictation() } label: {
                                Label(micRecognizer.isListening ? "停止语音转文字" : "语音转文字输入", systemImage: "mic")
                            }
                        }
                        Section("切换旗舰能力（默认全自动调度）") {
                            ForEach(SovereignTaskMode.allCases) { m in
                                Button {
                                    hub.taskMode = m
                                } label: {
                                    HStack {
                                        Text(m.label)
                                        if hub.taskMode == m { Image(systemName: "checkmark") }
                                    }
                                }
                            }
                        }
                        Section("超脑强化开关") {
                            Button {
                                hub.rollsRoyceRefineEnabled.toggle()
                            } label: {
                                Label(hub.rollsRoyceRefineEnabled ? "✓ 劳斯莱斯红队精炼（已开）" : "开启劳斯莱斯红队精炼", systemImage: "crown.fill")
                            }
                            Button {
                                hub.webSearchPref = (hub.webSearchPref == "always") ? "auto" : "always"
                            } label: {
                                Label(hub.webSearchPref == "always" ? "✓ 始终全网检索（已开）" : "全网检索：自动按需", systemImage: "globe")
                            }
                            Button { hub.enhanceCurrentPrompt() } label: {
                                Label("润色当前提示词", systemImage: "wand.and.stars")
                            }
                            .disabled(hub.promptInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        }
                    } label: {
                        Image(systemName: "plus")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(palette.primaryText)
                            .frame(width: 32, height: 32)
                            .background(palette.surface, in: Circle())
                    }
                    .menuStyle(.borderlessButton)
                    .fixedSize()
                    .help("附件、看屏、模式、联网与超脑精炼")

                    // Show a tiny dismissible badge ONLY if user explicitly locked a non-auto mode
                    if hub.taskMode != .auto {
                        HStack(spacing: 4) {
                            Text(hub.taskMode.label)
                                .font(.system(size: 11, weight: .medium))
                            Button { hub.taskMode = .auto } label: {
                                Image(systemName: "xmark.circle.fill").font(.system(size: 10))
                            }
                            .buttonStyle(.plain)
                        }
                        .foregroundStyle(palette.primaryText)
                        .padding(.horizontal, 9).padding(.vertical, 4.5)
                        .background(palette.surface, in: Capsule())
                    }

                    Spacer()

                    Button { AIHubFullDuplexLiveVoiceSession.shared.openAndConnect() } label: {
                        Image(systemName: micRecognizer.isListening ? "waveform.circle.fill" : "waveform")
                            .font(.system(size: 13.5, weight: .medium))
                            .foregroundStyle(micRecognizer.isListening ? .red : palette.primaryText)
                            .frame(width: 32, height: 32)
                            .background(palette.surface, in: Circle())
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .help("开启实时语音通话（全双工随时可打断）")

                    if hub.isLoading {
                        Button { hub.stopGenerating() } label: {
                            Image(systemName: "stop.fill")
                                .font(.system(size: 11))
                                .frame(width: 32, height: 32)
                                .background(palette.inkButton, in: Circle())
                                .foregroundStyle(palette.inkButtonText)
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .help("停止生成")
                    } else {
                        let canSend = !hub.promptInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !hub.pendingAttachments.isEmpty
                        Button { hub.triggerSendPrompt() } label: {
                            Image(systemName: "arrow.up")
                                .font(.system(size: 13.5, weight: .bold))
                                .frame(width: 32, height: 32)
                                .background(canSend ? palette.inkButton : palette.surface, in: Circle())
                                .foregroundStyle(canSend ? palette.inkButtonText : palette.secondaryText.opacity(0.6))
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .disabled(!canSend)
                    }
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 14)
            .earthOneLiquidGlass(cornerRadius: 26, palette: palette, interactive: false, clearStyle: true)
        }
        .padding(.horizontal, 36)
        .padding(.bottom, 22)
        .padding(.top, 8)
        .frame(maxWidth: 780)
        .frame(maxWidth: .infinity)
    }

    // MARK: - Mode 2: Jarvis Level-4 Autonomous Computer-Use Stage

    var jarvisStage: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("贾维斯 · 自主执行中枢")
                                .font(.system(size: 20, weight: .medium, design: .serif))
                                .foregroundStyle(palette.primaryText)
                            Text(hub.jarvisStatusLine)
                                .font(.system(size: 12.5))
                                .foregroundStyle(palette.secondaryText)
                        }
                        Spacer()
                        Picker("节奏", selection: $hub.jarvisSpeedMode) {
                            ForEach(JarvisSpeedMode.allCases) { s in Text(s.label).tag(s) }
                        }
                        .pickerStyle(.segmented)
                        .frame(width: 168)
                        .controlSize(.small)
                    }

                    if let confirmText = hub.jarvisPendingConfirmText {
                        VStack(alignment: .leading, spacing: 10) {
                            Label("需要你的安全确认", systemImage: "exclamationmark.shield.fill")
                                .font(.system(size: 13, weight: .semibold)).foregroundStyle(.orange)
                            Text(confirmText).font(.system(size: 13)).foregroundStyle(palette.primaryText)
                            HStack(spacing: 10) {
                                Button("批准执行") { Task { await hub.confirmJarvisAction(approved: true) } }
                                    .buttonStyle(.borderedProminent).controlSize(.small)
                                Button("拒绝拦截") { Task { await hub.confirmJarvisAction(approved: false) } }
                                    .buttonStyle(.bordered).controlSize(.small)
                            }
                        }
                        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.orange.opacity(0.08), in: RoundedRectangle(cornerRadius: 14))
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.orange.opacity(0.35), lineWidth: 1))
                    }

                    skydiveLiveHUDStrip

                    if hub.jarvisEvents.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("交给贾维斯自动完成")
                                .font(.system(size: 12, weight: .medium)).foregroundStyle(palette.secondaryText)
                            ForEach(EarthOneAIHubStore.jarvisStarterGoals, id: \.self) { g in
                                Button { hub.startJarvisGoal(g) } label: {
                                    HStack {
                                        Text(g).font(.system(size: 13)).foregroundStyle(palette.primaryText)
                                        Spacer()
                                        Image(systemName: "arrow.up.right").font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                                    }
                                    .padding(.horizontal, 14).padding(.vertical, 11)
                                    .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 11))
                                    .overlay(RoundedRectangle(cornerRadius: 11).stroke(palette.border.opacity(0.8), lineWidth: 0.8))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    } else {
                        VStack(alignment: .leading, spacing: 10) {
                            ForEach(hub.jarvisEvents) { ev in
                                HStack(alignment: .top, spacing: 10) {
                                    Circle()
                                        .fill(ev.type == "error" ? Color.red : (ev.type == "done" ? Color.green : palette.inkButton))
                                        .frame(width: 7, height: 7).padding(.top, 6)
                                    VStack(alignment: .leading, spacing: 3) {
                                        HStack(spacing: 6) {
                                            Text(ev.title).font(.system(size: 12, weight: .semibold)).foregroundStyle(palette.primaryText)
                                            Text(ev.timestamp).font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                                        }
                                        Text(ev.detail).font(.system(size: 13)).foregroundStyle(palette.primaryText.opacity(0.88)).textSelection(.enabled)
                                    }
                                }
                                .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 11))
                                .overlay(RoundedRectangle(cornerRadius: 11).stroke(palette.border.opacity(0.75), lineWidth: 0.7))
                            }
                        }
                    }

                    if hub.jarvisIsRunning {
                        HStack(spacing: 8) {
                            TextField("执行中随时插话纠偏...", text: $hub.jarvisSteerInput)
                                .textFieldStyle(.roundedBorder).font(.system(size: 12.5))
                                .onSubmit { Task { await hub.steerJarvisTask() } }
                            Button("纠偏") { Task { await hub.steerJarvisTask() } }.buttonStyle(.bordered).controlSize(.small)
                            Button("停止") { Task { await hub.cancelJarvisTask() } }.buttonStyle(.bordered).tint(.red).controlSize(.small)
                        }
                    }

                    if !hub.jarvisTasks.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("最近任务记录").font(.system(size: 12, weight: .medium)).foregroundStyle(palette.secondaryText)
                            ForEach(hub.jarvisTasks.prefix(8)) { t in
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(t.goal).font(.system(size: 12.5, weight: .medium)).lineLimit(1)
                                        if !t.summary.isEmpty { Text(t.summary).font(.system(size: 11)).foregroundStyle(palette.secondaryText).lineLimit(1) }
                                    }
                                    Spacer()
                                    Text(t.status).font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                                }
                                .padding(.horizontal, 12).padding(.vertical, 8)
                                .background(palette.surfaceElevated.opacity(0.6), in: RoundedRectangle(cornerRadius: 9))
                            }
                        }
                        .padding(.top, 8)
                    }
                }
                .padding(.horizontal, 36).padding(.vertical, 26)
                .frame(maxWidth: 780).frame(maxWidth: .infinity)
            }

            HStack(spacing: 10) {
                TextField("告诉贾维斯你想让电脑自动完成的任务...", text: $hub.jarvisGoalInput)
                    .textFieldStyle(.plain).font(.system(size: 14.5))
                    .onSubmit { hub.startJarvisGoal() }

                Button { hub.toggleVoiceDictation() } label: {
                    Image(systemName: micRecognizer.isListening ? "waveform.circle.fill" : "mic")
                        .font(.system(size: 15))
                        .foregroundStyle(micRecognizer.isListening ? .red : palette.secondaryText)
                        .frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)

                Button { hub.startJarvisGoal() } label: {
                    Image(systemName: hub.jarvisIsRunning ? "hourglass" : "play.fill")
                        .font(.system(size: 13))
                        .frame(width: 32, height: 32)
                        .background(palette.inkButton, in: Circle())
                        .foregroundStyle(palette.inkButtonText)
                }
                .buttonStyle(.plain)
                .disabled(hub.jarvisGoalInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(.horizontal, 16).padding(.vertical, 8)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 22))
            .overlay(RoundedRectangle(cornerRadius: 22).stroke(palette.border, lineWidth: 1))
            .padding(.horizontal, 36).padding(.bottom, 22).padding(.top, 8)
            .frame(maxWidth: 780).frame(maxWidth: .infinity)
        }
    }

    // MARK: - Unified Studio Sheet

    private var studioSheet: some View {
        VStack(spacing: 0) {
            HStack {
                HStack(spacing: 8) {
                    Image(systemName: "crown.fill").font(.system(size: 13)).foregroundStyle(palette.accent)
                    Text("\(vault.effectiveBrandName) · 主权 AI 工作室").font(.system(size: 15, weight: .semibold))
                }
                Spacer()
                Button("完成") { hub.showStudioSheet = false }.buttonStyle(.borderedProminent).controlSize(.small)
            }
            .padding(.horizontal, 20).padding(.vertical, 14)

            Picker("面板", selection: $hub.studioTab) {
                ForEach(AIHubStudioPanelTab.allCases) { t in Text(t.label).tag(t) }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 20).padding(.bottom, 12)

            Divider()

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    switch hub.studioTab {
                    case .sovereign: sovereignBrandTab
                    case .siri: siriAndVoiceTab
                    case .memory: memoryTab
                    case .skillsMcp: skillsMcpTab
                    case .files: filesTab
                    case .tools: toolsTab
                    case .observability: AIHubObservabilityTabView()
                    case .advanced: advancedTab
                    }
                }
                .padding(20)
            }
        }
        .frame(width: 740, height: 600)
        .task {
            await hub.fetchMemories()
            await hub.fetchWorkspaceFiles()
            await hub.fetchToolsAndHealth()
            await hub.fetchFreeModels()
            await hub.fetchSovereignSkillsAndMcp()
            await AIHubObservabilityStore.shared.fetchRuntimeHealth()
            await AIHubObservabilityStore.shared.fetchTraces()
            await AIHubObservabilityStore.shared.fetchRefineryAndGraph()
        }
    }

    // MARK: - Sovereign Personal AI Brand, Custom Personas (Gems) & Projects Tab

    private var sovereignBrandTab: some View {
        VStack(alignment: .leading, spacing: 18) {
            // 1. Custom Own AI Brand Identity
            VStack(alignment: .leading, spacing: 10) {
                Label("定制我自己的顶级 AI 品牌（100% 专属主权 · 永久本地存储）", systemImage: "crown.fill")
                    .font(.system(size: 14, weight: .semibold))
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("我的 AI 名称").font(.system(size: 11)).foregroundStyle(.secondary)
                        TextField("如 ONE AI / 独一智核 / 你的专属品牌名", text: $vault.brand.brandName)
                            .textFieldStyle(.roundedBorder)
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text("旗舰引擎代号").font(.system(size: 11)).foregroundStyle(.secondary)
                        TextField("如 ONE-Apex / Sovereign-1", text: $vault.brand.codename)
                            .textFieldStyle(.roundedBorder)
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text("对我的称呼").font(.system(size: 11)).foregroundStyle(.secondary)
                        TextField("如 老板 / 你的名字", text: $vault.brand.ownerName)
                            .textFieldStyle(.roundedBorder)
                    }
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text("默认回复水准风格").font(.system(size: 11)).foregroundStyle(.secondary)
                    Picker("风格", selection: $vault.brand.responseStyle) {
                        ForEach(SovereignResponseStyle.allCases) { st in
                            Text(st.label).tag(st)
                        }
                    }
                    .labelsHidden()
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text("我的 AI 核心宪法（全局 System Constitution，每次对话自动生效）").font(.system(size: 11)).foregroundStyle(.secondary)
                    TextEditor(text: $vault.brand.systemConstitution)
                        .font(.system(size: 12))
                        .frame(height: 62)
                        .padding(6)
                        .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                }
                HStack(spacing: 18) {
                    Toggle("自动记住我提到的偏好与信息（本地+云端）", isOn: $vault.brand.enableAutoMemoryCapture)
                        .font(.system(size: 12))
                    Toggle("直连模式启用 Mac 原生全网实时搜索", isOn: $vault.brand.enableNativeWebGrounding)
                        .font(.system(size: 12))
                }
            }

            Divider()

            // 2. My Sovereign AI Personas / Gems (对标 ChatGPT GPTs & Gemini Gems)
            VStack(alignment: .leading, spacing: 10) {
                Label("我的专属 AI 分身（对标 ChatGPT GPTs / Google Gemini Gems）", systemImage: "person.2.badge.gearshape.fill")
                    .font(.system(size: 14, weight: .semibold))

                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                    ForEach(vault.personas) { p in
                        let isSelected = vault.activePersonaId == p.id
                        HStack(spacing: 8) {
                            Image(systemName: p.icon)
                                .font(.system(size: 13))
                                .foregroundStyle(isSelected ? palette.accent : palette.secondaryText)
                                .frame(width: 24)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(p.name).font(.system(size: 12.5, weight: .semibold))
                                Text(p.roleTag).font(.system(size: 10.5)).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button(isSelected ? "使用中" : "启用") {
                                hub.applyPersona(p)
                            }
                            .buttonStyle(.bordered).controlSize(.mini)
                            if !p.isBuiltin {
                                Button { vault.deletePersona(p.id) } label: {
                                    Image(systemName: "trash").font(.system(size: 10.5))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(9)
                        .background(isSelected ? palette.accent.opacity(0.10) : Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 10))
                    }
                }

                VStack(alignment: .leading, spacing: 6) {
                    Text("创建新的专属分身").font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary)
                    HStack(spacing: 8) {
                        TextField("分身名（如 我的法务总监）", text: $vault.draftPersonaName).textFieldStyle(.roundedBorder).frame(width: 170)
                        TextField("定位标签（如 合同风控）", text: $vault.draftPersonaRole).textFieldStyle(.roundedBorder).frame(width: 130)
                        TextField("专属角色指令（System Prompt）…", text: $vault.draftPersonaPrompt).textFieldStyle(.roundedBorder)
                        Button("创建") { vault.createCustomPersona() }.buttonStyle(.borderedProminent)
                    }
                }
            }

            Divider()

            // 3. My Projects Workspace (对标 ChatGPT Projects / Claude Projects)
            VStack(alignment: .leading, spacing: 10) {
                Label("我的项目工作空间（独立指令 + 专属知识库 + 对话归类）", systemImage: "folder.badge.gearshape")
                    .font(.system(size: 14, weight: .semibold))

                HStack(spacing: 8) {
                    TextField("项目名（如 2026 创业计划）", text: $vault.draftProjectName).textFieldStyle(.roundedBorder).frame(width: 170)
                    TextField("项目专属指令…", text: $vault.draftProjectInstructions).textFieldStyle(.roundedBorder)
                    Button("新建项目") { vault.createProject() }.buttonStyle(.borderedProminent)
                }
                TextField("项目知识库背景资料（可选，自动注入该项目内每次对话）…", text: $vault.draftProjectNotes)
                    .textFieldStyle(.roundedBorder)

                EarthOneWebAndGitHubRAGIngestBar()

                if vault.projects.isEmpty {
                    Text("暂无自定义项目，新建后可在历史侧栏一键按项目切换工作空间。").font(.system(size: 11.5)).foregroundStyle(.secondary)
                } else {
                    ForEach(vault.projects) { proj in
                        let active = vault.activeProjectId == proj.id
                        let fileCount = EarthOneLocalRAGStore.shared.indexedFileCount(for: proj.id)
                        let chunkCount = EarthOneLocalRAGStore.shared.indexedChunkCount(for: proj.id)
                        HStack(spacing: 8) {
                            Image(systemName: "folder.fill").foregroundStyle(active ? palette.accent : .secondary)
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: 6) {
                                    Text(proj.name).font(.system(size: 12.5, weight: .semibold))
                                    if fileCount > 0 {
                                        Text("已挂 \(fileCount) 文档 · \(chunkCount) 切片")
                                            .font(.system(size: 10, weight: .medium))
                                            .foregroundStyle(palette.accent)
                                            .padding(.horizontal, 6).padding(.vertical, 1.5)
                                            .background(palette.accent.opacity(0.10), in: Capsule())
                                    }
                                }
                                if !proj.instructions.isEmpty {
                                    Text(proj.instructions).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
                                }
                            }
                            Spacer()
                            Button {
                                EarthOneLocalRAGStore.shared.pickAndIndexFilesOrFolder(for: proj.id)
                            } label: {
                                Label("挂载本地知识库", systemImage: "doc.badge.plus").font(.system(size: 10.5))
                            }
                            .buttonStyle(.bordered).controlSize(.mini)
                            .help("挂载本机文件夹/PDF/Markdown/代码到该项目，每次对话自动 RAG 精准召回")

                            Button(active ? "当前项目" : "切入项目") {
                                vault.activeProjectId = active ? nil : proj.id
                            }
                            .buttonStyle(.bordered).controlSize(.mini)
                            Button { vault.deleteProject(proj.id) } label: {
                                Image(systemName: "trash").font(.system(size: 11))
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(8)
                        .background(active ? palette.accent.opacity(0.09) : Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                    }
                    if !EarthOneLocalRAGStore.shared.statusBanner.isEmpty {
                        Text(EarthOneLocalRAGStore.shared.statusBanner)
                            .font(.system(size: 11))
                            .foregroundStyle(.green)
                    }
                }
            }
        }
    }

    private var siriAndVoiceTab: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                Text("新一代 Apple Siri 与快捷指令接入").font(.system(size: 14, weight: .semibold))
                Text("接入后，你随时对 Mac 喊「嘿 Siri，问 EARTH ONE」，或随时按下全局快捷键 ⌥ Option + Space，即可直接对话 ONE AI 或唤起贾维斯自动办事。")
                    .font(.system(size: 12.5)).foregroundStyle(.secondary)
                HStack(spacing: 10) {
                    Button { hub.openSignedSiriShortcut() } label: {
                        Label("一键导入 Siri 快捷指令", systemImage: "waveform.badge.plus")
                    }
                    .buttonStyle(.borderedProminent)

                    Button {
                        if let url = URL(string: "earthone://ai?q=%E4%BD%A0%E5%A5%BD%EF%BC%8CSiri%E5%B7%B2%E6%88%90%E5%8A%9F%E6%8E%A5%E5%85%A5") {
                            EarthOneDeepLinkRouter.handle(url)
                            hub.showStudioSheet = false
                        }
                    } label: {
                        Label("测试 Siri 联动", systemImage: "bolt.fill")
                    }
                    .buttonStyle(.bordered)
                }
                if !hub.siriStatusNote.isEmpty {
                    Text(hub.siriStatusNote).font(.system(size: 11.5)).foregroundStyle(.green)
                }
            }

            Divider()

            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("随时喊「贾维斯」免动手常驻唤醒").font(.system(size: 14, weight: .semibold))
                    Spacer()
                    Toggle("", isOn: Binding(
                        get: { wakeEngine.isEnabled },
                        set: { on in if on { wakeEngine.startAlwaysOn() } else { wakeEngine.stopAlwaysOn() } }
                    ))
                    .labelsHidden()
                }
                Text("当前状态：\(wakeEngine.wakeState.rawValue)。支持一气呵成指令，例如直接说「贾维斯，帮我画一幅水墨山水」或「贾维斯，打开微信」。")
                    .font(.system(size: 12)).foregroundStyle(.secondary)
                if !wakeEngine.statusNote.isEmpty {
                    Text(wakeEngine.statusNote).font(.system(size: 11.5)).foregroundStyle(.orange)
                }
                Button {
                    hub.showStudioSheet = false
                    wakeEngine.triggerManualWake()
                } label: {
                    Label("立即呼出贾维斯悬浮球", systemImage: "waveform.circle.fill")
                }
                .buttonStyle(.bordered)
            }

            Divider()

            VStack(alignment: .leading, spacing: 10) {
                Text("云端真人神经网络音色（Gemini 2.5 Studio / Neural）").font(.system(size: 14, weight: .semibold))
                Picker("音色", selection: Binding(
                    get: { voiceEngine.selectedVoiceGender },
                    set: { voiceEngine.selectedVoiceGender = $0 }
                )) {
                    Text("温柔女声").tag("female")
                    Text("磁性男声").tag("male")
                    Text("自动").tag("auto")
                }
                .pickerStyle(.segmented).frame(width: 240)

                HStack(spacing: 10) {
                    Button {
                        voiceEngine.testVoice(languageCode: "zh", rate: 0.48, apiOrigin: hub.baseURL, authToken: hub.authToken)
                    } label: { Label("试听云端真人声", systemImage: "speaker.wave.2.fill") }
                    .buttonStyle(.bordered)

                    Button("停止试听") { voiceEngine.stop() }.buttonStyle(.plain).foregroundStyle(.secondary)
                }
            }
        }
    }

    private var memoryTab: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                TextField("搜索长期记忆…", text: $hub.memorySearchQuery)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { Task { await hub.fetchMemories() } }
                Button("搜索") { Task { await hub.fetchMemories() } }.buttonStyle(.bordered)
                if !hub.memories.isEmpty {
                    Button("清空全部") { Task { await AIHubObservabilityStore.shared.clearAllMemories() } }
                        .buttonStyle(.bordered)
                        .foregroundStyle(.red)
                }
            }
            HStack(spacing: 8) {
                Picker("分类", selection: $hub.newMemoryCategory) {
                    ForEach(EarthOneAIHubStore.memoryCategories, id: \.id) { c in Text(c.label).tag(c.id) }
                }.frame(width: 90)
                TextField("记下你的长期偏好或背景...", text: $hub.newMemoryText).textFieldStyle(.roundedBorder)
                Button("写入") {
                    vault.addLocalMemory(category: hub.newMemoryCategory, content: hub.newMemoryText)
                    Task { await hub.addMemory() }
                }.buttonStyle(.borderedProminent)
            }
            if !vault.localMemories.isEmpty {
                HStack {
                    Text("本机永久记忆库（\(vault.localMemories.count) 条 · 离线/直连均自动生效）")
                        .font(.system(size: 12, weight: .semibold))
                    Spacer()
                    Button("清空本地") { vault.clearLocalMemories() }.buttonStyle(.plain).font(.system(size: 11)).foregroundStyle(.red)
                }
                ForEach(vault.localMemories) { mem in
                    HStack {
                        Text(mem.category.uppercased()).font(.system(size: 9.5, weight: .bold)).padding(.horizontal, 6).padding(.vertical, 2).background(palette.accent.opacity(0.14), in: Capsule())
                        Text(mem.content).font(.system(size: 12.5))
                        Spacer()
                        Button { vault.deleteLocalMemory(mem.id) } label: { Image(systemName: "trash").font(.system(size: 11)) }.buttonStyle(.plain)
                    }
                    .padding(8).background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                }
            }
            if hub.memories.isEmpty && vault.localMemories.isEmpty {
                Text("暂无长期记忆，写入后将在每次对话自动召回（也支持直接在对话里说「请记住…」自动写入）。").font(.system(size: 12)).foregroundStyle(.secondary)
            }
            ForEach(hub.memories) { mem in
                HStack {
                    Text(mem.category.uppercased()).font(.system(size: 9.5, weight: .bold)).padding(.horizontal, 6).padding(.vertical, 2).background(Color.secondary.opacity(0.15), in: Capsule())
                    Text(mem.summary).font(.system(size: 12.5))
                    Spacer()
                    Button { Task { await hub.deleteMemory(mem.id) } } label: { Image(systemName: "trash").font(.system(size: 11)) }.buttonStyle(.plain)
                }
                .padding(8).background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
            }
        }
    }

    private var skillsMcpTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 8) {
                Text("个人专属技能（对话中输入 / 即可呼出）").font(.system(size: 13.5, weight: .semibold))
                HStack(spacing: 8) {
                    TextField("技能名（如 周报整理）", text: $hub.newSkillName).textFieldStyle(.roundedBorder).frame(width: 150)
                    TextField("专属指令...", text: $hub.newSkillDirective).textFieldStyle(.roundedBorder)
                    Button("新增") { Task { await hub.createSovereignSkill() } }.buttonStyle(.borderedProminent)
                }
                if hub.sovereignSkills.isEmpty {
                    Text("已内置 /draw、/screen、/think、/fast、/research、/code、/writing、/council、/futures、/jarvis 等 14 条斜杠指令；登录后可同步云端个人技能。").font(.system(size: 11.5)).foregroundStyle(.secondary)
                } else {
                    ForEach(hub.sovereignSkills) { sk in
                        HStack {
                            Text("/\(sk.slug)").font(.system(size: 11, weight: .bold, design: .monospaced)).padding(.horizontal, 6).padding(.vertical, 2).background(Color.secondary.opacity(0.14), in: Capsule())
                            VStack(alignment: .leading, spacing: 1) {
                                Text(sk.name).font(.system(size: 12.5, weight: .medium))
                                if !sk.description.isEmpty { Text(sk.description).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1) }
                            }
                            Spacer()
                            Button(sk.enabled ? "已启用" : "已停用") {
                                Task { await AIHubObservabilityStore.shared.toggleSkill(sk) }
                            }
                            .buttonStyle(.bordered).controlSize(.mini)
                            Button { Task { await AIHubObservabilityStore.shared.deleteSkill(sk.id) } } label: {
                                Image(systemName: "trash").font(.system(size: 11))
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(8).background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                    }
                }
            }

            Divider()

            EarthOneNativeMCPStudioPanel()

            Divider()

            VStack(alignment: .leading, spacing: 8) {
                Text("云端 MCP 扩展节点（登录同步）").font(.system(size: 13.5, weight: .semibold))
                HStack(spacing: 8) {
                    TextField("节点名称", text: Binding(
                        get: { AIHubObservabilityStore.shared.newMcpName },
                        set: { AIHubObservabilityStore.shared.newMcpName = $0 }
                    )).textFieldStyle(.roundedBorder).frame(width: 130)
                    TextField("MCP Server URL (https://...)", text: Binding(
                        get: { AIHubObservabilityStore.shared.newMcpUrl },
                        set: { AIHubObservabilityStore.shared.newMcpUrl = $0 }
                    )).textFieldStyle(.roundedBorder)
                    Button("挂载") { Task { await AIHubObservabilityStore.shared.addMcpServer() } }.buttonStyle(.borderedProminent)
                }
                if !AIHubObservabilityStore.shared.actionNotice.isEmpty {
                    Text(AIHubObservabilityStore.shared.actionNotice).font(.system(size: 11)).foregroundStyle(.green)
                }
                if hub.sovereignMcpServers.isEmpty {
                    Text("暂未挂载外部 MCP 节点，可在上方输入 URL 挂载并发现工具。").font(.system(size: 11.5)).foregroundStyle(.secondary)
                } else {
                    ForEach(hub.sovereignMcpServers) { mcp in
                        HStack {
                            Circle().fill(mcp.enabled ? Color.green : Color.gray).frame(width: 7, height: 7)
                            Text(mcp.name).font(.system(size: 12.5, weight: .medium))
                            Spacer()
                            Text("\(mcp.toolCount) 个工具").font(.system(size: 11)).foregroundStyle(.secondary)
                            Button("发现工具") { Task { await AIHubObservabilityStore.shared.discoverMcpServer(mcp.id) } }
                                .buttonStyle(.bordered).controlSize(.mini)
                            Button { Task { await AIHubObservabilityStore.shared.deleteMcpServer(mcp.id) } } label: {
                                Image(systemName: "trash").font(.system(size: 11))
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(8).background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                    }
                }
            }
        }
    }

    private var filesTab: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                TextField("文件名（如 note.md）", text: $hub.newFileName).textFieldStyle(.roundedBorder).frame(width: 160)
                TextField("文件内容...", text: $hub.newFileContent).textFieldStyle(.roundedBorder)
                Button("保存云端") { Task { await hub.createWorkspaceFile() } }.buttonStyle(.borderedProminent)
            }
            if hub.workspaceFiles.isEmpty {
                Text("云端工作区暂无文件（需登录后同步）。").font(.system(size: 12)).foregroundStyle(.secondary)
            } else {
                ForEach(hub.workspaceFiles) { f in
                    HStack {
                        Image(systemName: "doc.text").foregroundStyle(.secondary)
                        Text(f.name).font(.system(size: 12.5, weight: .medium))
                        Spacer()
                        Text("\(f.size) B").font(.system(size: 11)).foregroundStyle(.secondary)
                        Button { Task { await hub.deleteWorkspaceFile(f.name) } } label: { Image(systemName: "trash").font(.system(size: 11)) }.buttonStyle(.plain)
                    }
                    .padding(8).background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                }
            }
        }
    }

    private var toolsTab: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("云端可用工具：\(hub.toolsAvailableCount) / \(hub.toolsTotalCount) · \(hub.runtimeHealthSummary)")
                    .font(.system(size: 12.5, weight: .medium)).foregroundStyle(.secondary)
                Spacer()
                TextField("筛选工具…", text: Binding(
                    get: { AIHubObservabilityStore.shared.toolSearchQuery },
                    set: { AIHubObservabilityStore.shared.toolSearchQuery = $0 }
                ))
                .textFieldStyle(.roundedBorder)
                .frame(width: 160)
            }
            let q = AIHubObservabilityStore.shared.toolSearchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let filtered = q.isEmpty ? hub.toolsCatalog : hub.toolsCatalog.filter {
                $0.name.lowercased().contains(q) || $0.description.lowercased().contains(q) || $0.category.lowercased().contains(q)
            }
            ForEach(filtered.prefix(40)) { t in
                HStack(alignment: .top, spacing: 8) {
                    Circle().fill(t.available ? Color.green : Color.gray).frame(width: 7, height: 7).padding(.top, 5)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(t.name).font(.system(size: 12.5, weight: .semibold))
                            Text(t.category).font(.system(size: 9.5)).foregroundStyle(.secondary)
                                .padding(.horizontal, 5).padding(.vertical, 1)
                                .background(Color.secondary.opacity(0.12), in: Capsule())
                        }
                        if !t.description.isEmpty { Text(t.description).font(.system(size: 11.5)).foregroundStyle(.secondary) }
                    }
                    Spacer()
                    Button("试用") {
                        hub.showStudioSheet = false
                        hub.promptInput = "请使用工具 \(t.name) 帮我："
                    }
                    .buttonStyle(.bordered).controlSize(.mini)
                }
                .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
            }
        }
    }

    private var advancedTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            EarthOneHyperProviderHubPanel()

            Divider()

            // Sovereign Own Image Generation Engine Config (Zero Free Pollinations!)
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("自有画图引擎（已永久移除低质免费 Pollinations）")
                        .font(.system(size: 13.5, weight: .semibold))
                    Spacer()
                    Text(EarthOneSovereignImageConfig.shared.activeBadgeText)
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                }

                Picker("生图引擎", selection: Binding(
                    get: { EarthOneSovereignImageConfig.shared.backend },
                    set: { EarthOneSovereignImageConfig.shared.backend = $0 }
                )) {
                    ForEach(SovereignImageBackend.allCases) { b in
                        Text(b.label).tag(b)
                    }
                }
                .labelsHidden()

                SecureField("Google Gemini / Imagen 3 API Key（可选）", text: Binding(
                    get: { EarthOneSovereignImageConfig.shared.geminiApiKey },
                    set: { EarthOneSovereignImageConfig.shared.geminiApiKey = $0 }
                ))
                .textFieldStyle(.roundedBorder)

                HStack(spacing: 8) {
                    TextField("OpenAI / 自建画图 Base URL", text: Binding(
                        get: { EarthOneSovereignImageConfig.shared.openaiBaseURL },
                        set: { EarthOneSovereignImageConfig.shared.openaiBaseURL = $0 }
                    ))
                    .textFieldStyle(.roundedBorder)
                    TextField("模型（如 gpt-image-1 / FLUX.1-dev）", text: Binding(
                        get: { EarthOneSovereignImageConfig.shared.openaiModel },
                        set: { EarthOneSovereignImageConfig.shared.openaiModel = $0 }
                    ))
                    .textFieldStyle(.roundedBorder)
                    .frame(width: 190)
                }

                SecureField("OpenAI / 自建网关 API Key（可选）", text: Binding(
                    get: { EarthOneSovereignImageConfig.shared.openaiApiKey },
                    set: { EarthOneSovereignImageConfig.shared.openaiApiKey = $0 }
                ))
                .textFieldStyle(.roundedBorder)

                HStack(spacing: 8) {
                    SecureField("Black Forest Labs FLUX.1.1 Pro Key（可选）", text: Binding(
                        get: { EarthOneSovereignImageConfig.shared.bflApiKey },
                        set: { EarthOneSovereignImageConfig.shared.bflApiKey = $0 }
                    ))
                    .textFieldStyle(.roundedBorder)
                    TextField("本机私有 Diffusion 地址（如 http://127.0.0.1:7860）", text: Binding(
                        get: { EarthOneSovereignImageConfig.shared.localDiffusionURL },
                        set: { EarthOneSovereignImageConfig.shared.localDiffusionURL = $0 }
                    ))
                    .textFieldStyle(.roundedBorder)
                }

                Text("说明：未填云端专业 Key 时，自动优先连接本机私有 Draw Things / A1111 / mflux，或调用 Mac 内置 Apple 芯片原生神经网络引擎（ImagePlayground），绝不降级到低质免费接口。")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
            }

            Divider()

            Text("当前套餐：\(hub.quota.tier.uppercased()) · 今日已用 \(hub.quota.requestsToday)/\(hub.quota.dailyRequestLimit) 次").font(.system(size: 12.5))

            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("免费模型路由池（默认隐藏并自动调度）").font(.system(size: 13, weight: .semibold))
                    Spacer()
                    Button("刷新模型池") { Task { await hub.fetchFreeModels() } }.buttonStyle(.plain).font(.system(size: 11.5)).foregroundStyle(.secondary)
                }
                Picker("免费模型策略", selection: $hub.selectedFreeModelId) {
                    ForEach(hub.freeModels) { m in
                        Text("\(m.name) · \(m.provider)").tag(m.id)
                    }
                }
                .labelsHidden()
            }
            Picker("联网检索", selection: $hub.webSearchPref) {
                Text("自动联网").tag("auto")
                Text("始终联网").tag("always")
                Text("关闭联网").tag("off")
            }
            .pickerStyle(.segmented).frame(width: 240)
            Toggle("隐私模式（本次对话不写入长期记忆）", isOn: $hub.privacyMode)
            Toggle("启用自定义本地 Ollama / OpenAI 兼容网关（关闭则自动使用免费智能路由）", isOn: $hub.useCustomEndpoint)
            if hub.useCustomEndpoint || hub.quota.isAdmin {
                VStack(alignment: .leading, spacing: 8) {
                    TextField("Base URL（如 http://localhost:11434/v1）", text: $hub.customBaseUrl).textFieldStyle(.roundedBorder)
                    TextField("模型名称（如 llama3 / qwen2.5）", text: $hub.customModel).textFieldStyle(.roundedBorder)
                    SecureField("API Key（本地 Ollama 可留空）", text: $hub.customApiKey).textFieldStyle(.roundedBorder)
                    if hub.quota.isAdmin {
                        TextField("Ollama 对话主模型", text: $hub.ollamaChatModel).textFieldStyle(.roundedBorder)
                        TextField("Ollama 检索/爬虫模型", text: $hub.ollamaCrawlerModel).textFieldStyle(.roundedBorder)
                    }
                    HStack {
                        Button("保存配置") { Task { await hub.saveCustomConfig() } }.buttonStyle(.borderedProminent)
                        if !hub.configStatusBanner.isEmpty { Text(hub.configStatusBanner).font(.system(size: 11.5)).foregroundStyle(.green) }
                    }
                }
            }
        }
    }
    private var skydiveLiveHUDStrip: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                // 2 FPS Screen Stream live pill + 1-click toggle
                Button {
                    if skydive.isStreaming {
                        Task { await ScreenStreamManager.shared.stopAsync() }
                    } else {
                        ScreenStreamManager.shared.onFrameEmitted = { frame in
                            DuplexOrchestrator.shared.ingestFrame(frame)
                        }
                        ScreenStreamManager.shared.start(fps: 2.0)
                    }
                } label: {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(skydive.isStreaming ? Color.green : palette.secondaryText.opacity(0.45))
                            .frame(width: 7, height: 7)
                        Text(skydive.isStreaming ? "屏幕流 \(Int(skydive.targetFPS))FPS · \(skydive.bufferedFrames)/4帧 (\(skydive.totalFramesEmitted))" : "屏幕流 2FPS · 待机")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(skydive.isStreaming ? palette.primaryText : palette.secondaryText)
                    }
                    .padding(.horizontal, 12)
                    .frame(minHeight: 36)
                    .background(palette.surfaceElevated, in: Capsule())
                    .overlay(Capsule().stroke(skydive.isStreaming ? Color.green.opacity(0.45) : palette.border.opacity(0.75), lineWidth: 1))
                }
                .buttonStyle(.plain)
                .help("点击开启或停止 ScreenCaptureKit 2 FPS 屏幕流")

                // Local RMS VAD Barge-In pill
                HStack(spacing: 5) {
                    Image(systemName: skydive.vadSpeechActive ? "waveform.circle.fill" : "waveform")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(skydive.vadSpeechActive ? palette.accent : palette.secondaryText)
                    Text(skydive.bargeInCount > 0 ? "VAD 打断 \(skydive.bargeInCount)次" : "VAD 语音打断就绪")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(skydive.vadSpeechActive ? palette.accent : palette.secondaryText)
                }
                .padding(.horizontal, 11)
                .frame(minHeight: 36)
                .background(skydive.vadSpeechActive ? palette.accent.opacity(0.10) : palette.surfaceElevated.opacity(0.75), in: Capsule())
                .overlay(Capsule().stroke(skydive.vadSpeechActive ? palette.accent.opacity(0.4) : palette.border.opacity(0.65), lineWidth: 1))

                Spacer(minLength: 4)

                // Transparent Highlight Overlay quick control
                if skydive.activeHighlightCount > 0 {
                    Button {
                        SkydiveOverlayWindowController.shared.clear()
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "viewfinder.circle.fill")
                                .font(.system(size: 11.5))
                            Text(skydive.lastHighlightLabel.isEmpty ? "清除引导框" : "引导: \(skydive.lastHighlightLabel) · 清除")
                                .font(.system(size: 11.5, weight: .semibold))
                                .lineLimit(1)
                        }
                        .foregroundStyle(.white)
                        .padding(.horizontal, 11)
                        .frame(minHeight: 36)
                        .background(palette.accent, in: Capsule())
                    }
                    .buttonStyle(.plain)
                } else {
                    Button {
                        SkydiveOverlayWindowController.shared.highlightBoxNormalized(
                            nx: 340, ny: 260, nw: 320, nh: 160,
                            text: "EARTH ONE 透明视觉引导层已就绪",
                            duration: 2.5
                        )
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "viewfinder")
                                .font(.system(size: 11.5))
                            Text("视觉引导测试")
                                .font(.system(size: 11.5, weight: .medium))
                        }
                        .foregroundStyle(palette.accent)
                        .padding(.horizontal, 11)
                        .frame(minHeight: 36)
                        .background(palette.accent.opacity(0.09), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .help("在屏幕顶层测试鼠标穿透透明高亮框")
                }
            }

            if skydive.guardrailBlockedCount > 0 || !skydive.lastGuardrailEvent.isEmpty {
                HStack(spacing: 6) {
                    Image(systemName: "shield.lefthalf.filled")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.orange)
                    Text(skydive.lastGuardrailEvent.isEmpty ? "安全护栏已拦截 \(skydive.guardrailBlockedCount) 次高危操作" : "\(skydive.lastGuardrailEvent)（拦截 \(skydive.guardrailBlockedCount) · 放行 \(skydive.guardrailApprovedCount)）")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(palette.primaryText.opacity(0.88))
                        .lineLimit(1)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(Color.orange.opacity(0.10), in: Capsule())
            }

            if !skydive.lastFoldedStepSummary.isEmpty {
                Text("上下文折叠摘要：\(skydive.lastFoldedStepSummary)")
                    .font(.system(size: 11))
                    .foregroundStyle(palette.secondaryText)
                    .lineLimit(2)
                    .padding(.horizontal, 4)
            }
        }
        .padding(10)
        .background(palette.surface.opacity(0.72), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).stroke(palette.border.opacity(0.65), lineWidth: 0.8))
    }

    // MARK: - Rolls-Royce Instant Command Palette (⌘K)

    private var commandPaletteOverlay: some View {
        let q = hub.commandPaletteQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 14))
                    .foregroundStyle(palette.secondaryText)
                TextField("搜索对话、专属分身、项目空间、推理模式或快捷操作…", text: $hub.commandPaletteQuery)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14.5))
                    .foregroundStyle(palette.primaryText)
                Button("ESC") {
                    hub.showCommandPalette = false
                    hub.commandPaletteQuery = ""
                }
                .buttonStyle(.plain)
                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                .foregroundStyle(palette.secondaryText)
                .padding(.horizontal, 7).padding(.vertical, 3)
                .background(palette.surface, in: RoundedRectangle(cornerRadius: 5))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 13)

            Divider().overlay(palette.border.opacity(0.7))

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    // Quick Sovereign Actions
                    let actions: [(String, String, String, () -> Void)] = [
                        ("新对话", "开启空白旗舰对话", "square.and.pencil", { hub.resetMessages() }),
                        ("多模合议 PK", "并行调度多套旗舰引擎同台对决并融合终稿", "bolt.shield.fill", { hub.taskMode = .arena; hub.promptInput = "/arena " }),
                        ("全网多路深研", "3 路检索矩阵 + 权威信源深度研报", "globe.asia.australia.fill", { hub.taskMode = .research; hub.webSearchPref = "always" }),
                        ("代码工程（自动沙盒验证）", "写代码并在 Mac 本地沙盒自动实跑与自愈修复", "terminal.fill", { hub.taskMode = .build }),
                        ("看当前 Mac 屏幕", "瞬时截取当前屏幕并视觉分析", "eye.fill", { hub.attachLiveScreenCapture() }),
                        ("导出当前对话 Markdown", "保存整篇对话归档到桌面", "square.and.arrow.up", { hub.exportCurrentConversationToDesktop() }),
                        ("定制我的专属 AI 品牌与知识库", "自定义品牌名、分身、项目与本地 RAG 文档", "crown.fill", { hub.studioTab = .sovereign; hub.showStudioSheet = true })
                    ].filter { q.isEmpty || $0.0.lowercased().contains(q) || $0.1.lowercased().contains(q) }

                    if !actions.isEmpty {
                        Text("劳斯莱斯快捷指令")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(palette.secondaryText)
                            .padding(.horizontal, 6)
                        ForEach(Array(actions.enumerated()), id: \.offset) { _, act in
                            Button {
                                hub.showCommandPalette = false
                                hub.commandPaletteQuery = ""
                                act.3()
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: act.2).font(.system(size: 12.5)).foregroundStyle(palette.primaryText).frame(width: 20)
                                    Text(act.0).font(.system(size: 13, weight: .medium)).foregroundStyle(palette.primaryText)
                                    Text(act.1).font(.system(size: 11.5)).foregroundStyle(palette.secondaryText).lineLimit(1)
                                    Spacer()
                                }
                                .padding(.horizontal, 10).padding(.vertical, 7)
                                .background(palette.surface.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    // Personas (Gems)
                    let matchingPersonas = vault.personas.filter { q.isEmpty || $0.name.lowercased().contains(q) || $0.roleTag.lowercased().contains(q) }
                    if !matchingPersonas.isEmpty {
                        Text("切换我的专属 AI 分身")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(palette.secondaryText)
                            .padding(.horizontal, 6)
                        ForEach(matchingPersonas) { p in
                            Button {
                                hub.applyPersona(p)
                                hub.showCommandPalette = false
                                hub.commandPaletteQuery = ""
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: p.icon).font(.system(size: 12.5)).foregroundStyle(palette.accent).frame(width: 20)
                                    Text(p.name).font(.system(size: 13, weight: .medium)).foregroundStyle(palette.primaryText)
                                    Text(p.roleTag).font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                                    Spacer()
                                    if vault.activePersonaId == p.id {
                                        Text("当前").font(.system(size: 10, weight: .semibold)).foregroundStyle(.green)
                                    }
                                }
                                .padding(.horizontal, 10).padding(.vertical, 6)
                                .background(palette.surface.opacity(0.45), in: RoundedRectangle(cornerRadius: 8))
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    // Local Vault Sessions
                    let matchingSessions = vault.localSessions.filter {
                        q.isEmpty || $0.title.lowercased().contains(q) || $0.messages.contains(where: { $0.content.lowercased().contains(q) })
                    }.prefix(6)
                    if !matchingSessions.isEmpty {
                        Text("历史永久存档")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(palette.secondaryText)
                            .padding(.horizontal, 6)
                        ForEach(Array(matchingSessions)) { rec in
                            Button {
                                hub.openLocalSession(rec)
                                hub.showCommandPalette = false
                                hub.commandPaletteQuery = ""
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: rec.isPinned ? "pin.fill" : "bubble.left.and.bubble.right")
                                        .font(.system(size: 11.5)).foregroundStyle(palette.secondaryText).frame(width: 20)
                                    Text(rec.title).font(.system(size: 12.5)).foregroundStyle(palette.primaryText).lineLimit(1)
                                    Spacer()
                                    Text("\(rec.messages.count) 条").font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                                }
                                .padding(.horizontal, 10).padding(.vertical, 6)
                                .background(palette.surface.opacity(0.45), in: RoundedRectangle(cornerRadius: 8))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(14)
            }
            .frame(maxHeight: 380)
        }
        .frame(width: 560)
        .earthOneLiquidGlass(cornerRadius: 20, palette: palette, interactive: false, clearStyle: false)
    }
}

struct JarvisConsoleView: View {
    @ObservedObject var hub: EarthOneAIHubStore
    let palette: EarthOnePalette

    var body: some View {
        CompleteAIHubView(hub: hub, palette: palette).jarvisStage
    }
}
