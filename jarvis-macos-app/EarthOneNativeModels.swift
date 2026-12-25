import Foundation
import Combine
import SwiftUI
import AppKit
import AVFoundation

enum EarthOneTab: String, CaseIterable, Identifiable {
    case globe
    case aihub
    case macConsole = "mac-console"
    case library
    case arabicLearning = "arabic-learning"
    case interpreter
    case chat
    case knowledge
    case oneSearch = "one-search"
    case call
    case settings
    case profile

    var id: String { rawValue }

    var titleZH: String {
        switch self {
        case .globe: return "首页"
        case .aihub: return "AI 中心"
        case .macConsole: return "贾维斯"
        case .library: return "图书馆"
        case .arabicLearning: return "语言中心"
        case .interpreter: return "实时翻译"
        case .chat: return "通讯中心"
        case .knowledge: return "知识星图"
        case .oneSearch: return "搜索中心"
        case .call: return "实时通话"
        case .settings: return "设置与安全"
        case .profile: return "个人主页"
        }
    }

    var titleEN: String {
        switch self {
        case .globe: return "Home"
        case .aihub: return "AI Center"
        case .macConsole: return "J.A.R.V.I.S."
        case .library: return "Library"
        case .arabicLearning: return "Languages"
        case .interpreter: return "Translate"
        case .chat: return "Messages"
        case .knowledge: return "Knowledge"
        case .oneSearch: return "Search"
        case .call: return "Calls"
        case .settings: return "Settings"
        case .profile: return "Profile"
        }
    }

    var icon: String {
        switch self {
        case .globe: return "house.fill"
        case .aihub: return "sparkles"
        case .macConsole: return "cpu"
        case .library: return "books.vertical.fill"
        case .arabicLearning: return "character.book.closed.fill"
        case .interpreter: return "globe"
        case .chat: return "message.fill"
        case .knowledge: return "point.3.connected.trianglepath.dotted"
        case .oneSearch: return "magnifyingglass"
        case .call: return "phone.fill"
        case .settings: return "slider.horizontal.3"
        case .profile: return "person.crop.circle.fill"
        }
    }

    static var primaryNav: [EarthOneTab] {
        [.globe, .aihub, .macConsole, .library, .arabicLearning, .interpreter, .chat, .knowledge, .oneSearch, .call]
    }
}

struct EarthOneUser: Codable, Identifiable {
    let id: String
    let displayName: String?
    let username: String?
    let memberNumber: String?
    let avatar: String?
    let isBoss: Bool?
}

struct EarthOnePost: Codable, Identifiable {
    let id: String
    let title: String?
    let content: String?
    let authorName: String?
    let createdAt: String?
}

struct EarthOneBook: Codable, Identifiable {
    let id: String
    let title: String
    let author: String
    let category: String
    let summary: String
    let content: String
}

struct EarthOneArticle: Codable, Identifiable {
    let id: String
    let title: String
    let summary: String
    let content: String
    let category: String
    let authorName: String
}

struct EarthOneConversation: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let lastMessage: String
    let unreadCount: Int
}

struct EarthOneChatMsg: Codable, Identifiable {
    let id: String
    let senderName: String
    let content: String
    let isSelf: Bool
    let createdAt: String
}

struct EarthOneKnowledgeNode: Codable, Identifiable {
    let id: String
    let title: String
    let category: String
    let summary: String
}

struct EarthOneCountryStat: Codable, Identifiable {
    var id: String { code ?? name ?? UUID().uuidString }
    let code: String?
    let name: String?
    let count: Int?
}

struct EarthOneAIModel: Identifiable, Hashable {
    let id: String
    let name: String
}

struct EarthOneQuickCommand: Identifiable {
    let id = UUID()
    let labelZH: String
    let labelEN: String
    let cmd: String
    let icon: String

    static let presets: [EarthOneQuickCommand] = [
        .init(labelZH: "检查电脑缓存", labelEN: "Audit Cache", cmd: "检查电脑缓存情况", icon: "internaldrive"),
        .init(labelZH: "内存与 CPU", labelEN: "RAM & CPU", cmd: "检查电脑内存占用", icon: "cpu"),
        .init(labelZH: "清理后台", labelEN: "Clean Background", cmd: "清理后台闲置软件", icon: "broom"),
        .init(labelZH: "打开照片", labelEN: "Open Photos", cmd: "打开照片", icon: "photo"),
        .init(labelZH: "看看屏幕", labelEN: "Inspect Screen", cmd: "看看我现在的屏幕在哪个页面", icon: "eye"),
        .init(labelZH: "打开苹果屏幕共享", labelEN: "Screen Sharing", cmd: "打开苹果屏幕共享", icon: "rectangle.inset.filled.and.person.filled"),
        .init(labelZH: "检查电量", labelEN: "Battery", cmd: "检查电脑电量", icon: "battery.75"),
    ]
}

struct DailyVocabCard: Identifiable {
    let id: String
    let arabic: String
    let translit: String
    let zh: String
    let en: String
    let example: String

    static let deck: [DailyVocabCard] = [
        .init(id: "w1", arabic: "سَلَام", translit: "Salām", zh: "和平 / 你好", en: "Peace / Hello", example: "السَّلَامُ عَلَيْكُمْ — 愿平安与你同在"),
        .init(id: "w2", arabic: "نُور", translit: "Nūr", zh: "光亮 / 燃灯", en: "Light", example: "نُورٌ عَلَى نُورٍ — 光上加光"),
        .init(id: "w3", arabic: "كِتَاب", translit: "Kitāb", zh: "书本 / 典籍", en: "Book", example: "هَذَا كِتَابٌ مُفِيدٌ — 这是一本有用的书"),
        .init(id: "w4", arabic: "رِحْلَة", translit: "Riḥla", zh: "旅程 / 游记", en: "Journey", example: "رِحْلَةٌ طَوِيلَةٌ — 一段漫长的旅程"),
        .init(id: "w5", arabic: "عِلْم", translit: "ʿIlm", zh: "知识 / 学问", en: "Knowledge", example: "طَلَبُ الْعِلْمِ — 追求知识"),
        .init(id: "w6", arabic: "حِكْمَة", translit: "Ḥikma", zh: "智慧", en: "Wisdom", example: "الْحِكْمَةُ ضَالَّةُ الْمُؤْمِنِ — 智慧是珍贵的财富"),
        .init(id: "w7", arabic: "صَدِيق", translit: "Ṣadīq", zh: "朋友 / 挚友", en: "Friend", example: "صَدِيقٌ وَفِيٌّ — 忠诚的朋友"),
        .init(id: "w8", arabic: "بَيْت", translit: "Bayt", zh: "家 / 屋舍", en: "Home / House", example: "بَيْتٌ هَادِئٌ — 安静的家"),
    ]
}

struct NativeChatMessage: Identifiable {
    let id = UUID()
    let isUser: Bool
    let text: String
    let timestamp: Date = Date()
}

struct EarthOnePalette {
    let isDark: Bool

    // Apple macOS 26/27 Liquid Glass & Brushed Titanium Design System (v72.0.0)
    // ZERO warm beige/cream/yellow — Pure Crystal Ice-Titanium Glass (Light) & Smoked Black-Titanium Glass (Dark)
    static let appleCanvasHex: String = "#eef3fa"
    static let applePrimaryTextHex: String = "#0f1521"
    static let appleAccentBlueHex: String = "#007aff"
    static let minTouchTarget: CGFloat = 44.0

    static let lightCanvasRGB: (Double, Double, Double) = (238.0 / 255.0, 243.0 / 255.0, 250.0 / 255.0)
    static let lightPrimaryTextRGB: (Double, Double, Double) = (15.0 / 255.0, 21.0 / 255.0, 33.0 / 255.0)
    static let lightAccentBlueRGB: (Double, Double, Double) = (0.0 / 255.0, 122.0 / 255.0, 255.0 / 255.0)

    var minTouchTarget: CGFloat { Self.minTouchTarget }

    /// Translucent crystal glass veil over live macOS behind-window vibrancy (never opaque!)
    var canvas: Color {
        isDark
            ? Color(red: 0.045, green: 0.058, blue: 0.088).opacity(0.44)
            : Color(red: 0.92, green: 0.95, blue: 0.99).opacity(0.36)
    }
    var sidebar: Color {
        isDark
            ? Color(red: 0.06, green: 0.075, blue: 0.11).opacity(0.24)
            : Color(red: 0.94, green: 0.97, blue: 1.0).opacity(0.20)
    }
    /// Frosted titanium glass pill / recessed control surface
    var surface: Color {
        isDark
            ? Color(red: 0.78, green: 0.86, blue: 0.98).opacity(0.085)
            : Color.white.opacity(0.42)
    }
    /// Elevated crystal glass card surface
    var surfaceElevated: Color {
        isDark
            ? Color(red: 0.80, green: 0.88, blue: 1.0).opacity(0.115)
            : Color.white.opacity(0.64)
    }
    var border: Color {
        isDark
            ? Color(red: 0.82, green: 0.90, blue: 1.0).opacity(0.16)
            : Color(red: 0.14, green: 0.22, blue: 0.36).opacity(0.11)
    }
    /// Top-left Liquid Glass specular catchlight
    var glassHighlight: Color {
        isDark
            ? Color.white.opacity(0.40)
            : Color.white.opacity(0.95)
    }
    /// Bottom-right machined titanium shadow edge
    var glassShadowRim: Color {
        isDark
            ? Color.black.opacity(0.48)
            : Color(red: 0.42, green: 0.52, blue: 0.68).opacity(0.22)
    }
    /// Brushed titanium metallic surface sheen
    var titaniumSheen: LinearGradient {
        LinearGradient(
            colors: isDark
                ? [Color.white.opacity(0.14), Color(red: 0.62, green: 0.72, blue: 0.86).opacity(0.05), Color.black.opacity(0.16)]
                : [Color.white.opacity(0.72), Color(red: 0.86, green: 0.91, blue: 0.98).opacity(0.28), Color(red: 0.74, green: 0.82, blue: 0.92).opacity(0.18)],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }
    /// Directional optical glass bezel border
    var titaniumBezel: LinearGradient {
        LinearGradient(
            colors: [glassHighlight, border, glassShadowRim],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }
    var primaryText: Color {
        isDark
            ? Color(red: 0.955, green: 0.972, blue: 1.0)
            : Color(red: Self.lightPrimaryTextRGB.0, green: Self.lightPrimaryTextRGB.1, blue: Self.lightPrimaryTextRGB.2)
    }
    var secondaryText: Color {
        isDark
            ? Color(red: 0.64, green: 0.70, blue: 0.80)
            : Color(red: 0.31, green: 0.37, blue: 0.47)
    }
    var inkButton: Color {
        isDark
            ? Color(red: 0.94, green: 0.97, blue: 1.0)
            : Color(red: 0.08, green: 0.11, blue: 0.18)
    }
    var inkButtonText: Color {
        isDark
            ? Color(red: 0.05, green: 0.07, blue: 0.11)
            : Color(red: 0.96, green: 0.98, blue: 1.0)
    }
    /// Apple System Blue
    var accent: Color {
        isDark
            ? Color(red: 10.0 / 255.0, green: 132.0 / 255.0, blue: 255.0 / 255.0) // #0A84FF
            : Color(red: Self.lightAccentBlueRGB.0, green: Self.lightAccentBlueRGB.1, blue: Self.lightAccentBlueRGB.2)
    }
    /// Apple Prismatic Ice Cyan
    var iceCyan: Color {
        isDark
            ? Color(red: 100.0 / 255.0, green: 210.0 / 255.0, blue: 255.0 / 255.0) // #64D2FF
            : Color(red: 36.0 / 255.0, green: 158.0 / 255.0, blue: 224.0 / 255.0)
    }
    /// Cool Machined Titanium Silver-Blue (replaces all warm gold across modules)
    var titaniumAccent: Color {
        isDark
            ? Color(red: 152.0 / 255.0, green: 196.0 / 255.0, blue: 255.0 / 255.0) // Ice Platinum Titanium
            : Color(red: 38.0 / 255.0, green: 102.0 / 255.0, blue: 196.0 / 255.0)  // Deep Titanium Sapphire
    }
    var champagneGold: Color { titaniumAccent }
    var vermilion: Color {
        isDark
            ? Color(red: 100.0 / 255.0, green: 210.0 / 255.0, blue: 255.0 / 255.0)
            : Color(red: 0.0 / 255.0, green: 122.0 / 255.0, blue: 255.0 / 255.0)
    }
    var shadowColor: Color {
        isDark ? Color.black.opacity(0.50) : Color(red: 0.12, green: 0.20, blue: 0.36).opacity(0.11)
    }
}

@MainActor
final class EarthOneAppStore: ObservableObject {
    static let shared = EarthOneAppStore()
    @Published var selectedTab: EarthOneTab = .aihub
    @Published var isDarkMode: Bool = true
    @Published var lang: String = "zh"
    @Published var sidebarExpanded: Bool = true
    @Published var now: Date = Date()

    // Home
    @Published var spiritPrompt: String = ""

    // Auth & Profile
    @Published var currentUser: EarthOneUser?
    @Published var authMessage: String = "未登录（可登录同步云端账号）"
    @Published var loginIdentifier: String = ""
    @Published var loginPassword: String = ""
    @Published var authBusy: Bool = false
    @Published var authError: String = ""

    // Sync state
    @Published var isSyncing: Bool = false
    @Published var lastSyncText: String = "待同步"

    // AI Center
    @Published var aiModels: [EarthOneAIModel] = [
        .init(id: "one-ai", name: "ONE AI 自动免费路由"),
        .init(id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite"),
        .init(id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen"),
        .init(id: "gemini-helium", name: "Gemini Helium"),
        .init(id: "deepseek/deepseek-r1", name: "DeepSeek R1"),
        .init(id: "qwen/qwen3-32b", name: "通义千问 Qwen3 32B"),
    ]
    @Published var selectedModelId: String = "one-ai"
    @Published var aiInput: String = ""
    @Published var aiBusy: Bool = false
    @Published var aiMessages: [NativeChatMessage] = [
        NativeChatMessage(
            isUser: false,
            text: "你好，我是 EARTH ONE · J.A.R.V.I.S. 纯原生 macOS 客户端（100% 纯原生 SwiftUI · 零 WebKit）。\n• 普通问题直接连接你云端 /api/ai/chat 实时回答\n• 说「打开照片 / 检查内存 / 看看屏幕」直接由本机原生控机引擎执行"
        )
    ]

    // Library
    @Published var libraryQuery: String = ""
    @Published var books: [EarthOneBook] = []
    @Published var articles: [EarthOneArticle] = []
    @Published var readerTitle: String? = nil
    @Published var readerContent: String = ""
    @Published var readerAuthor: String = ""

    // Language Center
    @Published var vocabIndex: Int = 0
    @Published var vocabFlipped: Bool = false
    @Published var masteredWordIDs: Set<String> = Set(UserDefaults.standard.stringArray(forKey: "one_mastered_words") ?? [])

    // Live Translate
    @Published var translateSource: String = ""
    @Published var translateResult: String = ""
    @Published var translateTargetLang: String = "Arabic"
    @Published var translateBusy: Bool = false

    // Messages (GlobalMessenger)
    @Published var conversations: [EarthOneConversation] = []
    @Published var selectedConversationId: String?
    @Published var threadMessages: [EarthOneChatMsg] = []
    @Published var composerText: String = ""
    @Published var chatBusy: Bool = false

    // Knowledge & Globe
    @Published var knowledgeQuery: String = ""
    @Published var knowledgeNodes: [EarthOneKnowledgeNode] = []
    @Published var countryStats: [EarthOneCountryStat] = []
    @Published var posts: [EarthOnePost] = []

    // Global Search
    @Published var searchQuery: String = ""
    @Published var searchBusy: Bool = false
    @Published var searchUserHits: [String] = []
    @Published var searchPostHits: [EarthOnePost] = []
    @Published var searchBookHits: [EarthOneBook] = []

    private var clockCancellable: AnyCancellable?

    // Library v8.0 authentic filters & shelf state
    @Published var libraryCategory: String = "精选大作"
    @Published var libraryShelfFilter: String = "主页"
    @Published var bookShelfStatus: [String: String] = (UserDefaults.standard.dictionary(forKey: "one_book_shelf") as? [String: String]) ?? [:]
    @Published var readerFontSize: CGFloat = 15
    @Published var readerWarmPaper: Bool = true
    @Published var readerAiInsight: String = ""
    @Published var readerAiBusy: Bool = false
    @Published var isSpeaking: Bool = false
    private let speechSynth = AVSpeechSynthesizer()

    // Knowledge v8.0 authentic type filter
    @Published var knowledgeTypeFilter: String = "全部"

    // Search v8.0 authentic category tabs & persistent history
    @Published var searchTab: String = "全部"
    @Published var searchHistory: [String] = UserDefaults.standard.stringArray(forKey: "one_search_history") ?? []
    @Published var searchKnowledgeHits: [EarthOneKnowledgeNode] = []

    // Messages v8.0 auto-translate toggle
    @Published var chatAutoTranslate: Bool = false
    let baseURL: String

    init() {
        let host = JarvisConfig.loadCloudHost()
        self.baseURL = "https://\(host)"
        clockCancellable = Timer.publish(every: 1, on: .main, in: .common)
            .autoconnect()
            .sink { [weak self] dt in self?.now = dt }
        Task { await refreshAllFromCloud() }
    }

    var palette: EarthOnePalette { EarthOnePalette(isDark: isDarkMode) }
    var isZH: Bool { lang == "zh" }

    // MARK: - HTTP Helpers

    private func makeRequest(path: String, method: String = "GET", jsonBody: [String: Any]? = nil) -> URLRequest? {
        guard let url = URL(string: "\(baseURL)\(path)") else { return nil }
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

    private func requestJSON(path: String, method: String = "GET", jsonBody: [String: Any]? = nil) async -> (Int, Data)? {
        guard let req = makeRequest(path: path, method: method, jsonBody: jsonBody) else { return nil }
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            return (code, data)
        } catch {
            return nil
        }
    }

    private func extractArray(_ data: Data, keys: [String]) -> [[String: Any]] {
        guard let root = try? JSONSerialization.jsonObject(with: data) else { return [] }
        if let arr = root as? [[String: Any]] { return arr }
        if let dict = root as? [String: Any] {
            for k in keys {
                if let arr = dict[k] as? [[String: Any]] { return arr }
            }
        }
        return []
    }

    // MARK: - Cloud Sync

    func refreshAllFromCloud() async {
        isSyncing = true
        defer { isSyncing = false }

        async let userRes = requestJSON(path: "/api/auth/me")
        async let modelsRes = requestJSON(path: "/api/ai/models")
        async let booksRes = requestJSON(path: "/api/library/books")
        async let articlesRes = requestJSON(path: "/api/articles")
        async let convsRes = requestJSON(path: "/api/conversations")
        async let knowledgeRes = requestJSON(path: "/api/knowledge/nodes")
        async let countriesRes = requestJSON(path: "/api/globe/countries")
        async let postsRes = requestJSON(path: "/api/posts")

        if let (code, data) = await userRes, (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let userObj = (obj["user"] as? [String: Any]) ?? obj
            if let id = (userObj["id"] as? String) ?? (userObj["_id"] as? String) {
                currentUser = EarthOneUser(
                    id: id,
                    displayName: (userObj["displayName"] as? String) ?? (userObj["name"] as? String),
                    username: userObj["username"] as? String,
                    memberNumber: userObj["memberNumber"] as? String,
                    avatar: userObj["avatar"] as? String,
                    isBoss: userObj["isBoss"] as? Bool
                )
                authMessage = "已登录并实时同步"
            } else {
                currentUser = nil
                authMessage = "访客模式（登录后同步个人消息与书架）"
            }
        }

        if let (code, data) = await modelsRes, (200..<300).contains(code) {
            let parsed = extractArray(data, keys: ["models", "data"]).compactMap { d -> EarthOneAIModel? in
                guard let id = d["id"] as? String else { return nil }
                let name = (d["name"] as? String) ?? (d["label"] as? String) ?? id
                return EarthOneAIModel(id: id, name: name)
            }
            if !parsed.isEmpty {
                aiModels = parsed
                if !parsed.contains(where: { $0.id == selectedModelId }) {
                    selectedModelId = parsed[0].id
                }
            }
        }

        if let (code, data) = await booksRes, (200..<300).contains(code) {
            books = parseBooks(data)
        }
        if let (code, data) = await articlesRes, (200..<300).contains(code) {
            articles = parseArticles(data)
        }
        if let (code, data) = await convsRes, (200..<300).contains(code) {
            conversations = extractArray(data, keys: ["conversations", "items", "data"]).prefix(40).map { d in
                let lastRaw = d["lastMessage"]
                let lastStr = (lastRaw as? String) ?? ((lastRaw as? [String: Any])?["content"] as? String) ?? ""
                return EarthOneConversation(
                    id: (d["id"] as? String) ?? (d["_id"] as? String) ?? UUID().uuidString,
                    name: (d["name"] as? String) ?? (d["title"] as? String) ?? "会话",
                    lastMessage: lastStr,
                    unreadCount: (d["unreadCount"] as? Int) ?? 0
                )
            }
            if selectedConversationId == nil, let first = conversations.first?.id {
                selectedConversationId = first
                await loadThread(conversationId: first)
            }
        }
        if let (code, data) = await knowledgeRes, (200..<300).contains(code) {
            knowledgeNodes = extractArray(data, keys: ["nodes", "items", "data"]).prefix(40).map { d in
                EarthOneKnowledgeNode(
                    id: (d["id"] as? String) ?? UUID().uuidString,
                    title: (d["title"] as? String) ?? (d["name"] as? String) ?? "节点",
                    category: (d["category"] as? String) ?? "知识",
                    summary: (d["summary"] as? String) ?? (d["description"] as? String) ?? ""
                )
            }
        }
        if let (code, data) = await countriesRes, (200..<300).contains(code) {
            countryStats = extractArray(data, keys: ["countries", "stats", "items", "data"]).prefix(24).map { d in
                EarthOneCountryStat(
                    code: d["code"] as? String,
                    name: (d["name"] as? String) ?? (d["country"] as? String) ?? (d["code"] as? String),
                    count: d["count"] as? Int
                )
            }
        }
        if let (code, data) = await postsRes, (200..<300).contains(code) {
            posts = parsePosts(data)
        }

        let fmt = DateFormatter()
        fmt.dateFormat = "HH:mm:ss"
        lastSyncText = "已同步 \(fmt.string(from: Date()))"
    }

    // MARK: - Auth

    func login() async {
        let id = loginIdentifier.trimmingCharacters(in: .whitespacesAndNewlines)
        let pw = loginPassword
        guard !id.isEmpty, !pw.isEmpty else {
            authError = "请输入邮箱/用户名和密码"
            return
        }
        authBusy = true
        authError = ""
        defer { authBusy = false }

        guard let (code, data) = await requestJSON(
            path: "/api/auth/login",
            method: "POST",
            jsonBody: ["identifier": id, "password": pw]
        ) else {
            authError = "网络异常，无法连接云端"
            return
        }

        let obj = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        if (200..<300).contains(code), (obj["success"] as? Bool ?? true) {
            if let token = obj["token"] as? String, !token.isEmpty {
                UserDefaults.standard.set(token, forKey: "one_auth_token")
            }
            loginPassword = ""
            await refreshAllFromCloud()
        } else {
            authError = (obj["error"] as? String) ?? "登录失败（状态码 \(code)）"
        }
    }

    func logout() async {
        _ = await requestJSON(path: "/api/auth/logout", method: "POST")
        UserDefaults.standard.removeObject(forKey: "one_auth_token")
        currentUser = nil
        authMessage = "已退出登录"
    }

    // MARK: - AI Chat (Real Cloud + Native Mac Control Routing)

    func sendAIMessage(_ text: String, jarvisState: JarvisAppState) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        aiMessages.append(NativeChatMessage(isUser: true, text: trimmed))
        aiInput = ""

        let looksLikeMacCommand = ["打开照片", "打开微信", "检查电脑", "检查内存", "检查电量", "清理后台", "看看屏幕", "看看我现在", "截屏", "苹果屏幕共享", "YouTube"]
            .contains { trimmed.localizedCaseInsensitiveContains($0) }

        if looksLikeMacCommand {
            jarvisState.commandText = trimmed
            jarvisState.runCommand()
            aiMessages.append(NativeChatMessage(
                isUser: false,
                text: "已直接交给本机原生 J.A.R.V.I.S. 控机引擎执行：「\(trimmed)」。可在「控机台」查看实时画面与日志。"
            ))
            return
        }

        aiBusy = true
        let historyPayload: [[String: String]] = aiMessages.suffix(12).map {
            ["role": $0.isUser ? "user" : "assistant", "content": $0.text]
        }
        let modelId = selectedModelId

        Task {
            defer { aiBusy = false }
            guard let (code, data) = await requestJSON(
                path: "/api/ai/chat",
                method: "POST",
                jsonBody: ["prompt": trimmed, "messages": historyPayload, "modelId": modelId]
            ) else {
                aiMessages.append(NativeChatMessage(isUser: false, text: "无法连接云端 /api/ai/chat，请检查网络。"))
                return
            }
            let obj = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
            if (200..<300).contains(code),
               let reply = (obj["content"] as? String) ?? (obj["reply"] as? String) ?? (obj["message"] as? String),
               !reply.isEmpty {
                aiMessages.append(NativeChatMessage(isUser: false, text: reply))
            } else {
                let err = (obj["error"] as? String) ?? "云端返回异常（\(code)）"
                aiMessages.append(NativeChatMessage(isUser: false, text: "AI 请求未完成：\(err)"))
            }
        }
    }

    // MARK: - Live Translate

    func runTranslate() async {
        let src = translateSource.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !src.isEmpty else { return }
        translateBusy = true
        defer { translateBusy = false }
        guard let (code, data) = await requestJSON(
            path: "/api/ai/translate",
            method: "POST",
            jsonBody: ["text": src, "targetLang": translateTargetLang]
        ) else {
            translateResult = "网络异常，请重试"
            return
        }
        let obj = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        if (200..<300).contains(code), let tr = obj["translation"] as? String {
            translateResult = tr
        } else {
            translateResult = (obj["error"] as? String) ?? "翻译失败（\(code)）"
        }
    }

    // MARK: - Messages (GlobalMessenger)

    func loadThread(conversationId: String) async {
        selectedConversationId = conversationId
        guard let (code, data) = await requestJSON(path: "/api/conversations/\(conversationId)/messages"),
              (200..<300).contains(code) else {
            threadMessages = []
            return
        }
        let myId = currentUser?.id ?? ""
        threadMessages = extractArray(data, keys: ["messages", "items", "data"]).map { d in
            let senderId = (d["senderId"] as? String) ?? ""
            let senderName = (d["senderName"] as? String) ?? ((d["sender"] as? [String: Any])?["displayName"] as? String) ?? "成员"
            return EarthOneChatMsg(
                id: (d["id"] as? String) ?? UUID().uuidString,
                senderName: senderName,
                content: (d["content"] as? String) ?? (d["text"] as? String) ?? "",
                isSelf: !myId.isEmpty && senderId == myId,
                createdAt: (d["createdAt"] as? String) ?? ""
            )
        }
    }

    func sendThreadMessage() async {
        guard let cid = selectedConversationId else { return }
        let text = composerText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        composerText = ""
        chatBusy = true
        defer { chatBusy = false }
        if let (code, _) = await requestJSON(
            path: "/api/conversations/\(cid)/messages",
            method: "POST",
            jsonBody: ["content": text]
        ), (200..<300).contains(code) {
            await loadThread(conversationId: cid)
        }
    }

    // MARK: - Library & Knowledge Search

    func searchLibrary() async {
        let q = libraryQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        if q.isEmpty {
            if let (code, data) = await requestJSON(path: "/api/library/books"), (200..<300).contains(code) {
                books = parseBooks(data)
            }
            return
        }
        let enc = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q
        if let (code, data) = await requestJSON(path: "/api/library/search?q=\(enc)"), (200..<300).contains(code) {
            books = parseBooks(data)
        }
    }

    func runGlobalSearch() async {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        recordSearchHistory(q)
        searchBusy = true
        defer { searchBusy = false }
        let enc = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q
        guard let (code, data) = await requestJSON(path: "/api/search/global?q=\(enc)"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return
        }
        let uArr = (obj["users"] as? [[String: Any]]) ?? []
        searchUserHits = uArr.compactMap { ($0["displayName"] as? String) ?? ($0["username"] as? String) }
        if let pArr = obj["posts"] as? [[String: Any]],
           let pd = try? JSONSerialization.data(withJSONObject: pArr) {
            searchPostHits = parsePosts(pd)
        } else {
            searchPostHits = []
        }
        if let bArr = (obj["books"] as? [[String: Any]]) ?? (obj["articles"] as? [[String: Any]]),
           let bd = try? JSONSerialization.data(withJSONObject: bArr) {
            searchBookHits = parseBooks(bd)
        } else {
            searchBookHits = []
        }
    }


    // MARK: - v8.0 Library Shelf, Reader TTS & AI 解读

    static let libraryCategories = [
        "精选大作", "文学", "历史", "哲学", "传记", "语言学习", "社会", "艺术", "科学"
    ]
    static let libraryShelfTabs = ["主页", "全部书籍", "阅读清单", "已读完", "PDF", "收藏"]
    static let knowledgeTypes = [
        "全部", "文明", "人物", "地点", "语言", "科学概念",
        "思想", "文献", "历史时期", "艺术作品", "历史事件"
    ]
    static let searchTabs = ["全部", "书籍", "知识", "用户", "社区", "动态", "文章", "视频"]

    func setShelfStatus(bookId: String, status: String) {
        if bookShelfStatus[bookId] == status {
            bookShelfStatus.removeValue(forKey: bookId)
        } else {
            bookShelfStatus[bookId] = status
        }
        UserDefaults.standard.set(bookShelfStatus, forKey: "one_book_shelf")
    }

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

    func explainReaderWithAI() async {
        guard let title = readerTitle else { return }
        readerAiBusy = true
        readerAiInsight = ""
        defer { readerAiBusy = false }
        let excerpt = String((readerContent.isEmpty ? title : readerContent).prefix(1000))
        let prompt = "请用简洁清晰的中文解读以下书目/文章的核心思想、结构与值得注意的知识点：\n标题：\(title)\n内容：\(excerpt)"
        if let (code, data) = await requestJSON(
            path: "/api/ai/chat",
            method: "POST",
            jsonBody: ["prompt": prompt, "modelId": selectedModelId]
        ), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let reply = (obj["content"] as? String) ?? (obj["reply"] as? String) {
            readerAiInsight = reply
        } else {
            readerAiInsight = "暂无法获取 AI 解读，请检查云端连接。"
        }
    }

    func recordSearchHistory(_ q: String) {
        let trimmed = q.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        searchHistory.removeAll { $0 == trimmed }
        searchHistory.insert(trimmed, at: 0)
        if searchHistory.count > 10 { searchHistory = Array(searchHistory.prefix(10)) }
        UserDefaults.standard.set(searchHistory, forKey: "one_search_history")
    }

    func clearSearchHistory() {
        searchHistory = []
        UserDefaults.standard.removeObject(forKey: "one_search_history")
    }

    var filteredBooks: [EarthOneBook] {
        books.filter { b in
            let catOK = (libraryCategory == "精选大作") || b.category.localizedCaseInsensitiveContains(libraryCategory)
            let shelfOK: Bool = {
                if libraryShelfFilter == "主页" || libraryShelfFilter == "全部书籍" { return true }
                return bookShelfStatus[b.id] == libraryShelfFilter
            }()
            return catOK && shelfOK
        }
    }

    var filteredKnowledgeNodes: [EarthOneKnowledgeNode] {
        if knowledgeTypeFilter == "全部" { return knowledgeNodes }
        return knowledgeNodes.filter { $0.category.localizedCaseInsensitiveContains(knowledgeTypeFilter) }
    }

    // MARK: - Language Center Helpers

    func toggleMastered(_ id: String) {
        if masteredWordIDs.contains(id) {
            masteredWordIDs.remove(id)
        } else {
            masteredWordIDs.insert(id)
        }
        UserDefaults.standard.set(Array(masteredWordIDs), forKey: "one_mastered_words")
    }

    // MARK: - Parsers

    private func parsePosts(_ data: Data) -> [EarthOnePost] {
        extractArray(data, keys: ["posts", "items", "data"]).prefix(25).map { d in
            EarthOnePost(
                id: (d["id"] as? String) ?? (d["_id"] as? String) ?? UUID().uuidString,
                title: (d["title"] as? String) ?? (d["heading"] as? String),
                content: (d["content"] as? String) ?? (d["body"] as? String),
                authorName: (d["authorName"] as? String) ?? ((d["author"] as? [String: Any])?["name"] as? String),
                createdAt: d["createdAt"] as? String
            )
        }
    }

    private func parseBooks(_ data: Data) -> [EarthOneBook] {
        extractArray(data, keys: ["books", "items", "data", "articles"]).prefix(40).map { d in
            EarthOneBook(
                id: (d["id"] as? String) ?? (d["_id"] as? String) ?? UUID().uuidString,
                title: (d["title"] as? String) ?? (d["name"] as? String) ?? "未命名书籍",
                author: (d["author"] as? String) ?? (d["authorName"] as? String) ?? "EARTH ONE 馆藏",
                category: (d["category"] as? String) ?? "精选",
                summary: (d["summary"] as? String) ?? (d["description"] as? String) ?? "",
                content: (d["content"] as? String) ?? (d["body"] as? String) ?? (d["summary"] as? String) ?? ""
            )
        }
    }

    private func parseArticles(_ data: Data) -> [EarthOneArticle] {
        extractArray(data, keys: ["articles", "items", "data"]).prefix(30).map { d in
            EarthOneArticle(
                id: (d["id"] as? String) ?? (d["_id"] as? String) ?? UUID().uuidString,
                title: (d["title"] as? String) ?? (d["name"] as? String) ?? "未命名文章",
                summary: (d["summary"] as? String) ?? (d["description"] as? String) ?? "",
                content: (d["content"] as? String) ?? (d["body"] as? String) ?? (d["summary"] as? String) ?? "",
                category: (d["category"] as? String) ?? "文章",
                authorName: (d["authorName"] as? String) ?? "EARTH ONE"
            )
        }
    }

    func openInBrowser(path: String = "") {
        guard let url = URL(string: "\(baseURL)\(path)") else { return }
        NSWorkspace.shared.open(url)
    }
}
