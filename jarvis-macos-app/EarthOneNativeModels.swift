import Foundation
import Combine
import SwiftUI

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
        case .macConsole: return "控机台"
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
        case .macConsole: return "Mac Console"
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
        case .macConsole: return "desktopcomputer"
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

struct EarthOneArticle: Codable, Identifiable {
    let id: String
    let title: String?
    let summary: String?
    let category: String?
    let authorName: String?
}

struct EarthOneConversation: Codable, Identifiable {
    let id: String
    let name: String?
    let lastMessage: String?
    let unreadCount: Int?
}

struct EarthOneCountryStat: Codable, Identifiable {
    var id: String { code ?? name ?? UUID().uuidString }
    let code: String?
    let name: String?
    let count: Int?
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

struct NativeChatMessage: Identifiable {
    let id = UUID()
    let isUser: Bool
    let text: String
    let timestamp: Date = Date()
}

struct EarthOnePalette {
    let isDark: Bool

    var canvas: Color { isDark ? Color(red: 0.078, green: 0.078, blue: 0.075) : Color(red: 0.957, green: 0.953, blue: 0.933) } // #141413 / #F4F3EE
    var sidebar: Color { isDark ? Color(red: 0.055, green: 0.062, blue: 0.082) : Color(red: 0.922, green: 0.918, blue: 0.894) } // #0E1015
    var surface: Color { isDark ? Color(red: 0.110, green: 0.114, blue: 0.125) : Color.white.opacity(0.86) }
    var surfaceElevated: Color { isDark ? Color(red: 0.145, green: 0.150, blue: 0.168) : Color.white }
    var border: Color { isDark ? Color.white.opacity(0.08) : Color.black.opacity(0.08) }
    var primaryText: Color { isDark ? Color.white.opacity(0.94) : Color(red: 0.08, green: 0.08, blue: 0.075) }
    var secondaryText: Color { isDark ? Color.white.opacity(0.58) : Color.black.opacity(0.55) }
    var accent: Color { Color(red: 0.13, green: 0.83, blue: 0.93) } // cyan brand dot #22D3EE
}

@MainActor
final class EarthOneAppStore: ObservableObject {
    @Published var selectedTab: EarthOneTab = .globe
    @Published var isDarkMode: Bool = true
    @Published var lang: String = "zh"
    @Published var sidebarExpanded: Bool = true
    @Published var searchQuery: String = ""
    @Published var spiritPrompt: String = ""
    @Published var now: Date = Date()
    private var clockCancellable: AnyCancellable?

    @Published var currentUser: EarthOneUser?
    @Published var authMessage: String = "未登录（可同步云端账户）"
    @Published var posts: [EarthOnePost] = []
    @Published var articles: [EarthOneArticle] = []
    @Published var conversations: [EarthOneConversation] = []
    @Published var countryStats: [EarthOneCountryStat] = []
    @Published var isSyncing: Bool = false
    @Published var lastSyncText: String = "待同步"

    @Published var aiInput: String = ""
    @Published var aiMessages: [NativeChatMessage] = [
        NativeChatMessage(
            isUser: false,
            text: "你好，我是 EARTH ONE · J.A.R.V.I.S. 纯原生 macOS 客户端。界面零网页套壳，数据与浏览器端共用同一个云端后端。"
        )
    ]

    @Published var selectedConversationId: String?
    @Published var composerText: String = ""

    @Published var translateSource: String = ""
    @Published var translateResult: String = ""
    @Published var translateDirection: String = "中文 → العربية"

    private let baseURL: String

    init() {
        let host = JarvisConfig.loadCloudHost()
        self.baseURL = "https://\(host)"
        clockCancellable = Timer.publish(every: 1, on: .main, in: .common).autoconnect().sink { [weak self] dt in self?.now = dt }
        Task { await refreshAllFromCloud() }
    }

    var palette: EarthOnePalette { EarthOnePalette(isDark: isDarkMode) }
    var isZH: Bool { lang == "zh" }

    func refreshAllFromCloud() async {
        isSyncing = true
        defer { isSyncing = false }

        async let userTask = fetchJSON(path: "/api/auth/me")
        async let postsTask = fetchJSON(path: "/api/posts")
        async let articlesTask = fetchJSON(path: "/api/articles")
        async let convsTask = fetchJSON(path: "/api/conversations")
        async let countriesTask = fetchJSON(path: "/api/globe/countries")

        if let data = await userTask,
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let userObj = (obj["user"] as? [String: Any]) ?? obj
            if let id = userObj["id"] as? String ?? (userObj["_id"] as? String) {
                currentUser = EarthOneUser(
                    id: id,
                    displayName: (userObj["displayName"] as? String) ?? (userObj["name"] as? String),
                    username: userObj["username"] as? String,
                    memberNumber: userObj["memberNumber"] as? String,
                    avatar: userObj["avatar"] as? String,
                    isBoss: userObj["isBoss"] as? Bool
                )
                authMessage = "已与云端同步"
            } else {
                currentUser = nil
                authMessage = "访客模式（网页与 App 共用云端接口）"
            }
        }

        if let data = await postsTask {
            posts = parsePosts(data)
        }
        if let data = await articlesTask {
            articles = parseArticles(data)
        }
        if let data = await convsTask {
            conversations = parseConversations(data)
            if selectedConversationId == nil {
                selectedConversationId = conversations.first?.id
            }
        }
        if let data = await countriesTask {
            countryStats = parseCountries(data)
        }

        let fmt = DateFormatter()
        fmt.dateFormat = "HH:mm:ss"
        lastSyncText = "已同步 \(fmt.string(from: Date()))"
    }

    private func fetchJSON(path: String) async -> Data? {
        guard let url = URL(string: "\(baseURL)\(path)") else { return nil }
        var req = URLRequest(url: url)
        req.timeoutInterval = 8
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token = UserDefaults.standard.string(forKey: "one_auth_token"), !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                return nil
            }
            return data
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

    private func parsePosts(_ data: Data) -> [EarthOnePost] {
        extractArray(data, keys: ["posts", "items", "data"]).prefix(20).compactMap { dict in
            let id = (dict["id"] as? String) ?? (dict["_id"] as? String) ?? UUID().uuidString
            let title = (dict["title"] as? String) ?? (dict["heading"] as? String)
            let content = (dict["content"] as? String) ?? (dict["body"] as? String)
            let author = (dict["authorName"] as? String) ?? ((dict["author"] as? [String: Any])?["name"] as? String)
            let created = dict["createdAt"] as? String
            return EarthOnePost(id: id, title: title, content: content, authorName: author, createdAt: created)
        }
    }

    private func parseArticles(_ data: Data) -> [EarthOneArticle] {
        extractArray(data, keys: ["articles", "books", "items", "data"]).prefix(20).compactMap { dict in
            let id = (dict["id"] as? String) ?? (dict["_id"] as? String) ?? UUID().uuidString
            let title = (dict["title"] as? String) ?? (dict["name"] as? String)
            let summary = (dict["summary"] as? String) ?? (dict["description"] as? String)
            let category = dict["category"] as? String
            let author = dict["authorName"] as? String
            return EarthOneArticle(id: id, title: title, summary: summary, category: category, authorName: author)
        }
    }

    private func parseConversations(_ data: Data) -> [EarthOneConversation] {
        extractArray(data, keys: ["conversations", "items", "data"]).prefix(25).compactMap { dict in
            let id = (dict["id"] as? String) ?? (dict["_id"] as? String) ?? UUID().uuidString
            let name = (dict["name"] as? String) ?? (dict["title"] as? String) ?? "会话"
            let last = (dict["lastMessage"] as? String) ?? ((dict["lastMessage"] as? [String: Any])?["content"] as? String)
            let unread = dict["unreadCount"] as? Int
            return EarthOneConversation(id: id, name: name, lastMessage: last, unreadCount: unread)
        }
    }

    private func parseCountries(_ data: Data) -> [EarthOneCountryStat] {
        extractArray(data, keys: ["countries", "stats", "items", "data"]).prefix(24).compactMap { dict in
            let code = dict["code"] as? String
            let name = (dict["name"] as? String) ?? (dict["country"] as? String) ?? code
            let count = dict["count"] as? Int
            return EarthOneCountryStat(code: code, name: name, count: count)
        }
    }

    func sendAIMessage(_ text: String, jarvisState: JarvisAppState) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        aiMessages.append(NativeChatMessage(isUser: true, text: trimmed))
        aiInput = ""

        let looksLikeMacCommand = ["打开", "检查", "清理", "看看", "屏幕", "截屏", "微信", "电池", "内存", "缓存", "YouTube", "Safari", "Chrome"]
            .contains { trimmed.localizedCaseInsensitiveContains($0) }

        if looksLikeMacCommand {
            jarvisState.commandText = trimmed
            jarvisState.runCommand()
            aiMessages.append(NativeChatMessage(
                isUser: false,
                text: "已直接交给本机原生 J.A.R.V.I.S. 控机引擎执行：「\(trimmed)」。可在左侧「控机台」查看实时画面与执行日志。"
            ))
        } else {
            aiMessages.append(NativeChatMessage(
                isUser: false,
                text: "收到：「\(trimmed)」。当前是纯原生 SwiftUI 客户端（零 WKWebView）。如需让我直接操控你的 Mac，可以直接说「打开照片 / 检查内存 / 看看屏幕」。"
            ))
        }
    }

    func openInBrowser(path: String = "") {
        guard let url = URL(string: "\(baseURL)\(path)") else { return }
        NSWorkspace.shared.open(url)
    }
}
