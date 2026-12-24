import SwiftUI
import AppKit
import UniformTypeIdentifiers

// MARK: - ONE AI Center 2.0 Data Models (100% Parity with HEAD:server.ts)

struct AIHubModelOption: Identifiable, Hashable {
    let id: String
    let name: String
    let provider: String
    let category: String
    let status: String
    let isDefault: Bool
    let isFree: Bool
}

struct AIHubChatAttachment: Identifiable, Equatable {
    let id: String
    let filename: String
    let dataURL: String // data:image/jpeg;base64,...
    let thumbnail: NSImage?

    static func == (lhs: AIHubChatAttachment, rhs: AIHubChatAttachment) -> Bool {
        lhs.id == rhs.id
    }
}

struct AIHubChatMessage: Identifiable {
    let id: String
    let role: String // "user" | "assistant"
    let content: String
    let model: String
    let timestamp: String
    let tokens: Int?
    let attachmentCount: Int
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

struct AIHubToolItem: Identifiable, Hashable {
    let id: String
    let name: String
    let category: String
    let description: String
    let available: Bool
    let reason: String
}

struct AIHubQuotaState {
    var tier: String = "free"
    var isAdmin: Bool = false
    var canSelfDev: Bool = false
    var hasLiveEngine: Bool = true
    var requestsToday: Int = 0
    var dailyRequestLimit: Int = 100
    var tokensToday: Int = 0
    var dailyTokenLimit: Int = 200000
}

enum AIHubChatMode: String, CaseIterable, Identifiable {
    case general = "general"
    case reasoning = "reasoning"
    case code = "code"
    case research = "research"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .general: return "综合"
        case .reasoning: return "深度推理"
        case .code: return "代码工程"
        case .research: return "学术研究"
        }
    }
    var icon: String {
        switch self {
        case .general: return "sparkles"
        case .reasoning: return "brain.head.profile"
        case .code: return "chevron.left.forwardslash.chevron.right"
        case .research: return "books.vertical"
        }
    }
}

// MARK: - ONE AI Center 2.0 Store (ZERO @State — All UI State @Published)

@MainActor
final class EarthOneAIHubStore: ObservableObject {
    static let shared = EarthOneAIHubStore()

    let baseURL: String

    // Models & Quota
    @Published var availableModels: [AIHubModelOption] = [
        AIHubModelOption(id: "one-ai", name: "ONE AI（旗舰自动路由）", provider: "EARTH ONE", category: "text", status: "active", isDefault: true, isFree: true),
        AIHubModelOption(id: "deepseek-r1-open", name: "DeepSeek-R1（开源深度推理）", provider: "DeepSeek", category: "reasoning", status: "online", isDefault: false, isFree: true),
        AIHubModelOption(id: "qwen-2.5-open", name: "通义千问 Qwen 2.5", provider: "Alibaba", category: "text", status: "online", isDefault: false, isFree: true),
        AIHubModelOption(id: "llama-3.3-open", name: "Meta Llama 3.3", provider: "Meta", category: "text", status: "online", isDefault: false, isFree: true),
        AIHubModelOption(id: "custom", name: "本地 Ollama / 自定义接口", provider: "Custom", category: "custom", status: "custom", isDefault: false, isFree: true)
    ]
    @Published var selectedModel: String = UserDefaults.standard.string(forKey: "one_ai_selected_model") ?? "one-ai" {
        didSet { UserDefaults.standard.set(selectedModel, forKey: "one_ai_selected_model") }
    }
    @Published var quota = AIHubQuotaState()
    @Published var totalRequestsStat: Int = 0

    // Chat & Sessions
    @Published var sessions: [AIHubSessionItem] = []
    @Published var currentSessionId: String? = nil
    @Published var showSessionsSidebar: Bool = true
    @Published var messages: [AIHubChatMessage] = []
    @Published var promptInput: String = ""
    @Published var isLoading: Bool = false
    @Published var chatMode: AIHubChatMode = .general
    @Published var privacyMode: Bool = false
    @Published var pendingAttachments: [AIHubChatAttachment] = []

    // Voice & Reading
    @Published var voiceOutput: Bool = false

    // Drawers / Sheets
    @Published var showConfigDrawer: Bool = false
    @Published var showMemoryDrawer: Bool = false
    @Published var showToolsDrawer: Bool = false

    // Config & Ollama Roles
    @Published var customBaseUrl: String = UserDefaults.standard.string(forKey: "one_ai_custom_base") ?? "http://localhost:11434/v1" {
        didSet { UserDefaults.standard.set(customBaseUrl, forKey: "one_ai_custom_base") }
    }
    @Published var customModel: String = UserDefaults.standard.string(forKey: "one_ai_custom_model") ?? "llama3" {
        didSet { UserDefaults.standard.set(customModel, forKey: "one_ai_custom_model") }
    }
    @Published var customApiKey: String = ""
    @Published var ollamaChatModel: String = ""
    @Published var ollamaCrawlerModel: String = ""
    @Published var ollamaInstalledModels: [String] = []
    @Published var configStatusBanner: String = ""

    // Long-Term Memory Ledger
    @Published var memories: [AIHubMemoryItem] = []
    @Published var memorySearchQuery: String = ""
    @Published var newMemoryText: String = ""
    @Published var newMemoryCategory: String = "preference"
    @Published var isLoadingMemories: Bool = false

    // Tools Catalog & Runtime Health
    @Published var toolsCatalog: [AIHubToolItem] = []
    @Published var toolsTotalCount: Int = 0
    @Published var toolsAvailableCount: Int = 0
    @Published var selectedToolCategory: String = "all"
    @Published var runtimeHealthSummary: String = "正在检测云端引擎与工具链..."
    @Published var isLoadingTools: Bool = false

    // UI Helpers
    @Published var expandedThoughts: Set<String> = []
    @Published var copiedMessageId: String? = nil

    static let memoryCategories: [(id: String, label: String)] = [
        ("preference", "偏好"),
        ("goal", "目标"),
        ("project", "项目"),
        ("habit", "习惯"),
        ("decision", "决策"),
        ("fact", "事实"),
        ("relationship", "关系")
    ]

    static let starterChips: [String] = [
        "🌌 解释从太空凝视地球时的「总观效应」（Overview Effect）",
        "💻 用 TypeScript 实现一个带重试和熔断机制的弹性请求池",
        "🌍 地球八十亿人口如何实现跨文化理解与共同繁荣？",
        "🚀 详细介绍开普勒行星运动三大定律在天体计算中的应用",
        "🌐 请将「海内存知己，天涯若比邻」翻译为地道唯美的英文与法语"
    ]

    init() {
        self.baseURL = EarthOneLibraryStore.shared.baseURL
        resetMessages(isInitial: true)
        Task { await bootstrap() }
    }

    var authToken: String {
        UserDefaults.standard.string(forKey: "one_auth_token") ?? ""
    }

    private func authorizedRequest(url: URL, method: String = "GET") -> URLRequest {
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 30
        if !authToken.isEmpty {
            req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
        }
        return req
    }

    func resetMessages(isInitial: Bool = false) {
        currentSessionId = nil
        pendingAttachments = []
        let welcome = isInitial
            ? """
            你好！欢迎来到 **ONE AI Center 2.0（地球计划智能中枢）**。

            已直连你的云端 **ONE AI 旗舰路由、免费开源大模型（DeepSeek-R1 / Qwen 2.5 / Llama 3.3）**，完整同步 **云端会话历史、长期记忆账本、工具目录与实时配额**，并支持图片多模态理解、本地 **Ollama 双角色** 配置以及 **云端真人神经网络朗读**。

            你可以直接在这里探索：
            • 跨学科深度探究、学术写作与多语种高保真翻译
            • 全栈软件工程架构设计、代码审查与图片视觉分析
            • 点击顶部「记忆」管理你的长期偏好，或点击「工具」查看云端能力矩阵
            """
            : "已开启全新对话。请问你想探索或处理什么主题？"

        messages = [
            AIHubChatMessage(
                id: "welcome-\(UUID().uuidString)",
                role: "assistant",
                content: welcome,
                model: "ONE AI Center 2.0",
                timestamp: currentTimeString(),
                tokens: nil,
                attachmentCount: 0
            )
        ]
    }

    func bootstrap() async {
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.fetchModels() }
            group.addTask { await self.fetchQuota() }
            group.addTask { await self.fetchSessions() }
            group.addTask { await self.fetchStats() }
        }
    }

    // MARK: - Models & Quota & Stats

    func fetchModels() async {
        guard let url = URL(string: "\(baseURL)/api/ai/models") else { return }
        do {
            let (data, _) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            if let live = json["hasLiveEngine"] as? Bool {
                quota.hasLiveEngine = live
            }
            if let rawModels = json["models"] as? [[String: Any]], !rawModels.isEmpty {
                var parsed: [AIHubModelOption] = rawModels.compactMap { m in
                    guard let id = m["id"] as? String else { return nil }
                    let name = (m["name"] as? String) ?? id
                    let provider = (m["provider"] as? String) ?? "EARTH ONE"
                    let category = (m["category"] as? String) ?? "text"
                    let status = (m["status"] as? String) ?? "online"
                    let isDefault = (m["isDefault"] as? Bool) ?? false
                    let isFree = (m["isFree"] as? Bool) ?? true
                    return AIHubModelOption(id: id, name: name, provider: provider, category: category, status: status, isDefault: isDefault, isFree: isFree)
                }
                // Always keep open free fallback options + custom Ollama option accessible
                let fallbackExtras: [AIHubModelOption] = [
                    AIHubModelOption(id: "deepseek-r1-open", name: "DeepSeek-R1（开源深度推理）", provider: "DeepSeek", category: "reasoning", status: "online", isDefault: false, isFree: true),
                    AIHubModelOption(id: "qwen-2.5-open", name: "通义千问 Qwen 2.5", provider: "Alibaba", category: "text", status: "online", isDefault: false, isFree: true),
                    AIHubModelOption(id: "llama-3.3-open", name: "Meta Llama 3.3", provider: "Meta", category: "text", status: "online", isDefault: false, isFree: true),
                    AIHubModelOption(id: "custom", name: "本地 Ollama / 自定义接口", provider: "Custom", category: "custom", status: "custom", isDefault: false, isFree: true)
                ]
                for extra in fallbackExtras where !parsed.contains(where: { $0.id == extra.id }) {
                    parsed.append(extra)
                }
                if !parsed.isEmpty {
                    availableModels = parsed
                    if !parsed.contains(where: { $0.id == selectedModel }) {
                        if let def = parsed.first(where: { $0.isDefault }) {
                            selectedModel = def.id
                        } else if let first = parsed.first {
                            selectedModel = first.id
                        }
                    }
                }
            }
        } catch {}
    }

    func fetchQuota() async {
        guard let url = URL(string: "\(baseURL)/api/ai/quota") else { return }
        do {
            let (data, _) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (json["success"] as? Bool) == true else { return }
            var q = quota
            q.tier = (json["tier"] as? String) ?? q.tier
            q.isAdmin = (json["isAdmin"] as? Bool) ?? q.isAdmin
            q.canSelfDev = (json["canSelfDev"] as? Bool) ?? q.canSelfDev
            q.hasLiveEngine = (json["hasLiveEngine"] as? Bool) ?? q.hasLiveEngine
            q.requestsToday = (json["requestsToday"] as? Int) ?? q.requestsToday
            q.dailyRequestLimit = (json["dailyRequestLimit"] as? Int) ?? q.dailyRequestLimit
            q.tokensToday = (json["tokensToday"] as? Int) ?? q.tokensToday
            q.dailyTokenLimit = (json["dailyTokenLimit"] as? Int) ?? q.dailyTokenLimit
            quota = q
            if q.isAdmin {
                await fetchOllamaRoles()
            }
        } catch {}
    }

    func fetchStats() async {
        guard let url = URL(string: "\(baseURL)/api/ai/stats") else { return }
        do {
            let (data, _) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            if let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
               let total = json["totalRequests"] as? Int {
                totalRequestsStat = total
            }
        } catch {}
    }

    // MARK: - Persistent Cloud Sessions (/api/ai/sessions)

    func fetchSessions() async {
        guard let url = URL(string: "\(baseURL)/api/ai/sessions?channel=hub") else { return }
        do {
            let (data, _) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let raw = json["sessions"] as? [[String: Any]] else { return }
            sessions = raw.compactMap { s in
                guard let id = s["id"] as? String else { return nil }
                let title = ((s["title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let channel = (s["channel"] as? String) ?? "hub"
                let updated = (s["updatedAt"] as? String) ?? (s["updated_at"] as? String) ?? ""
                let count = (s["messageCount"] as? Int) ?? (s["message_count"] as? Int) ?? 0
                return AIHubSessionItem(
                    id: id,
                    title: title.isEmpty ? "未命名对话" : title,
                    channel: channel,
                    updatedAt: formatShortDate(updated),
                    messageCount: count
                )
            }
        } catch {}
    }

    func openSession(_ session: AIHubSessionItem) async {
        guard let encoded = session.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "\(baseURL)/api/ai/sessions/\(encoded)/messages") else { return }
        currentSessionId = session.id
        isLoading = true
        defer { isLoading = false }
        do {
            let (data, _) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rawMsgs = json["messages"] as? [[String: Any]] else { return }
            let loaded: [AIHubChatMessage] = rawMsgs.enumerated().compactMap { idx, m in
                let role = (m["role"] as? String) ?? "assistant"
                let content = (m["content"] as? String) ?? ""
                guard !content.isEmpty else { return nil }
                let id = (m["id"] as? String) ?? "\(session.id)-\(idx)"
                let model = (m["model"] as? String) ?? (role == "user" ? "User" : "ONE AI")
                let ts = formatShortTime((m["createdAt"] as? String) ?? (m["created_at"] as? String) ?? "")
                return AIHubChatMessage(id: id, role: role, content: content, model: model, timestamp: ts, tokens: m["tokens"] as? Int, attachmentCount: 0)
            }
            if !loaded.isEmpty {
                messages = loaded
            } else {
                resetMessages(isInitial: false)
                currentSessionId = session.id
            }
        } catch {}
    }

    func deleteSession(_ sessionId: String) async {
        guard let encoded = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "\(baseURL)/api/ai/sessions/\(encoded)") else { return }
        do {
            _ = try await URLSession.shared.data(for: authorizedRequest(url: url, method: "DELETE"))
            sessions.removeAll { $0.id == sessionId }
            if currentSessionId == sessionId {
                resetMessages(isInitial: false)
            }
        } catch {}
    }

    // MARK: - Long-Term Memory Ledger (/api/ai/memories)

    func fetchMemories() async {
        isLoadingMemories = true
        defer { isLoadingMemories = false }
        var comps = URLComponents(string: "\(baseURL)/api/ai/memories")
        var items = [URLQueryItem(name: "status", value: "active")]
        let q = memorySearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        if !q.isEmpty {
            items.append(URLQueryItem(name: "q", value: q))
        }
        comps?.queryItems = items
        guard let url = comps?.url else { return }
        do {
            let (data, _) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let raw = json["memories"] as? [[String: Any]] else { return }
            memories = raw.compactMap { m in
                guard let id = m["id"] as? String else { return nil }
                let summary = (m["summary"] as? String) ?? (m["content"] as? String) ?? ""
                guard !summary.isEmpty else { return nil }
                let category = (m["category"] as? String) ?? "fact"
                let imp = (m["importance"] as? Int) ?? 5
                let updated = formatShortDate((m["updatedAt"] as? String) ?? (m["updated_at"] as? String) ?? "")
                return AIHubMemoryItem(id: id, summary: summary, category: category, importance: imp, updatedAt: updated)
            }
        } catch {}
    }

    func addMemory() async {
        let text = newMemoryText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let url = URL(string: "\(baseURL)/api/ai/memories") else { return }
        var req = authorizedRequest(url: url, method: "POST")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = [
            "summary": text,
            "category": newMemoryCategory,
            "importance": 7
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            if let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                newMemoryText = ""
                await fetchMemories()
            }
        } catch {}
    }

    func deleteMemory(_ memoryId: String) async {
        guard let encoded = memoryId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "\(baseURL)/api/ai/memories/\(encoded)") else { return }
        do {
            _ = try await URLSession.shared.data(for: authorizedRequest(url: url, method: "DELETE"))
            memories.removeAll { $0.id == memoryId }
        } catch {}
    }

    // MARK: - Tools Catalog & Runtime Health (/api/ai/tools/catalog & /api/ai/runtime/health)

    func fetchToolsAndHealth() async {
        isLoadingTools = true
        defer { isLoadingTools = false }

        if let healthURL = URL(string: "\(baseURL)/api/ai/runtime/health") {
            do {
                let (data, resp) = try await URLSession.shared.data(for: authorizedRequest(url: healthURL))
                if let http = resp as? HTTPURLResponse, http.statusCode == 401 {
                    runtimeHealthSummary = "请先在账号设置中登录 EARTH ONE 账号以查看云端工具链"
                } else if let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    let live = (json["hasLiveEngine"] as? Bool) ?? false
                    runtimeHealthSummary = live ? "云端引擎与工具沙箱运行正常" : "云端引擎待机中（可切换本地 Ollama）"
                }
            } catch {
                runtimeHealthSummary = "无法连接云端健康检查：\(error.localizedDescription)"
            }
        }

        var comps = URLComponents(string: "\(baseURL)/api/ai/tools/catalog")
        if selectedToolCategory != "all" {
            comps?.queryItems = [URLQueryItem(name: "category", value: selectedToolCategory)]
        }
        guard let url = comps?.url else { return }
        do {
            let (data, resp) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            if let http = resp as? HTTPURLResponse, http.statusCode == 401 {
                toolsCatalog = []
                toolsTotalCount = 0
                toolsAvailableCount = 0
                return
            }
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            toolsTotalCount = (json["total"] as? Int) ?? 0
            toolsAvailableCount = (json["availableCount"] as? Int) ?? 0
            if let rawTools = json["tools"] as? [[String: Any]] {
                toolsCatalog = rawTools.compactMap { t in
                    let id = (t["id"] as? String) ?? (t["name"] as? String) ?? UUID().uuidString
                    let name = (t["name"] as? String) ?? id
                    let cat = (t["category"] as? String) ?? "system"
                    let desc = (t["description"] as? String) ?? ""
                    let availObj = t["availability"] as? [String: Any]
                    let available = (availObj?["available"] as? Bool) ?? true
                    let reason = (availObj?["reason"] as? String) ?? ""
                    return AIHubToolItem(id: id, name: name, category: cat, description: desc, available: available, reason: reason)
                }
            }
        } catch {}
    }

    // MARK: - Ollama Roles & Custom Provider Sync

    func fetchOllamaRoles() async {
        guard let url = URL(string: "\(baseURL)/api/ai/ollama/roles") else { return }
        do {
            let (data, _) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            ollamaChatModel = (json["chatModel"] as? String) ?? ""
            ollamaCrawlerModel = (json["crawlerModel"] as? String) ?? ""
            if let installed = json["installedModels"] as? [String] {
                ollamaInstalledModels = installed
            }
        } catch {}
    }

    func saveCustomConfigToServer() async {
        configStatusBanner = "已保存本地配置"
        guard quota.isAdmin, let url = URL(string: "\(baseURL)/api/ai/custom-config") else { return }
        var req = authorizedRequest(url: url, method: "POST")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = [
            "apiKey": customApiKey,
            "baseUrl": customBaseUrl,
            "customModel": customModel
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            if let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                configStatusBanner = "已同步至云端网关并刷新模型列表"
                await fetchModels()
            }
        } catch {}
    }

    func saveOllamaRolesToServer() async {
        guard quota.isAdmin, let url = URL(string: "\(baseURL)/api/ai/ollama/roles") else { return }
        var req = authorizedRequest(url: url, method: "POST")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = [
            "chatModel": ollamaChatModel,
            "crawlerModel": ollamaCrawlerModel
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            if let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                configStatusBanner = "Ollama 对话/检索双角色已更新"
            }
        } catch {}
    }

    // MARK: - Multimodal Image Attachments (Up to 4 JPEG <= 6MB)

    func pickImagesForAttachment() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.allowedContentTypes = [.image, .png, .jpeg, .heic, .webP]
        panel.prompt = "添加到对话"
        guard panel.runModal() == .OK else { return }

        for url in panel.urls {
            if pendingAttachments.count >= 4 { break }
            guard let img = NSImage(contentsOf: url),
                  let jpegData = compressImageForChat(img, maxDimension: 1440, quality: 0.82),
                  jpegData.count <= 5_500_000 else { continue }
            let dataURL = "data:image/jpeg;base64,\(jpegData.base64EncodedString())"
            let item = AIHubChatAttachment(
                id: UUID().uuidString,
                filename: url.lastPathComponent,
                dataURL: dataURL,
                thumbnail: img
            )
            pendingAttachments.append(item)
        }
    }

    private func compressImageForChat(_ image: NSImage, maxDimension: CGFloat, quality: CGFloat) -> Data? {
        let origSize = image.size
        guard origSize.width > 0, origSize.height > 0 else { return nil }
        let scale = min(1.0, maxDimension / max(origSize.width, origSize.height))
        let targetSize = NSSize(width: floor(origSize.width * scale), height: floor(origSize.height * scale))
        let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: Int(targetSize.width),
            pixelsHigh: Int(targetSize.height),
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        )
        guard let bitmap = rep else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        image.draw(in: NSRect(origin: .zero, size: targetSize), from: .zero, operation: .copy, fraction: 1.0)
        NSGraphicsContext.restoreGraphicsState()
        return bitmap.representation(using: .jpeg, properties: [.compressionFactor: quality])
    }

    func removeAttachment(_ id: String) {
        pendingAttachments.removeAll { $0.id == id }
    }

    // MARK: - Send Chat (/api/ai/chat — Full ONE AI Center 2.0 Payload)

    func sendPrompt(_ customText: String? = nil) async {
        let textToSend = (customText ?? promptInput).trimmingCharacters(in: .whitespacesAndNewlines)
        guard (!textToSend.isEmpty || !pendingAttachments.isEmpty), !isLoading else { return }

        let attachmentsSnapshot = pendingAttachments
        let displayPrompt = textToSend.isEmpty ? "请帮我分析这张图片。" : textToSend
        let userMsg = AIHubChatMessage(
            id: UUID().uuidString,
            role: "user",
            content: displayPrompt,
            model: "User",
            timestamp: currentTimeString(),
            tokens: nil,
            attachmentCount: attachmentsSnapshot.count
        )
        messages.append(userMsg)
        if customText == nil { promptInput = "" }
        pendingAttachments = []
        isLoading = true

        defer { isLoading = false }

        guard let url = URL(string: "\(baseURL)/api/ai/chat") else { return }
        var req = authorizedRequest(url: url, method: "POST")
        req.timeoutInterval = 120
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let history: [[String: String]] = messages.dropFirst().suffix(14).map {
            ["role": $0.role, "content": $0.content]
        }

        var body: [String: Any] = [
            "prompt": displayPrompt,
            "modelId": selectedModel,
            "model": selectedModel,
            "mode": chatMode.rawValue,
            "privacyMode": privacyMode,
            "channel": "hub",
            "history": history
        ]
        if let sid = currentSessionId, !sid.isEmpty {
            body["sessionId"] = sid
        }
        if !attachmentsSnapshot.isEmpty {
            body["attachments"] = attachmentsSnapshot.map { att in
                ["type": "image_url", "imageUrl": att.dataURL]
            }
        }
        if selectedModel == "custom" {
            body["baseUrl"] = customBaseUrl
            body["customModel"] = customModel
            if !customApiKey.isEmpty { body["apiKey"] = customApiKey }
        }

        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (data, _) = try await URLSession.shared.data(for: req)
            let json = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
            if let sid = json["sessionId"] as? String, !sid.isEmpty {
                currentSessionId = sid
            }
            let replyText = (json["reply"] as? String)
                ?? (json["content"] as? String)
                ?? (json["error"] as? String)
                ?? "未收到模型响应，请检查网络连接或切换模型重试。"
            let usedModel = (json["model"] as? String) ?? selectedModel
            let tokens = json["tokens"] as? Int

            let assistantMsg = AIHubChatMessage(
                id: UUID().uuidString,
                role: "assistant",
                content: replyText,
                model: usedModel,
                timestamp: currentTimeString(),
                tokens: tokens,
                attachmentCount: 0
            )
            messages.append(assistantMsg)

            if voiceOutput {
                speakMessage(assistantMsg)
            }
            Task {
                await fetchQuota()
                await fetchSessions()
            }
        } catch {
            messages.append(AIHubChatMessage(
                id: UUID().uuidString,
                role: "assistant",
                content: "抱歉，请求云端 AI 接口时出现异常：\(error.localizedDescription)\n\n你可以点击右上角「配置」切换到本地 Ollama 接口，或稍后重试。",
                model: "System",
                timestamp: currentTimeString(),
                tokens: nil,
                attachmentCount: 0
            ))
        }
    }

    func speakMessage(_ msg: AIHubChatMessage) {
        let (_, cleanAnswer) = splitThought(msg.content)
        let plain = cleanAnswer
            .replacingOccurrences(of: "**", with: "")
            .replacingOccurrences(of: "### ", with: "")
            .replacingOccurrences(of: "## ", with: "")
            .replacingOccurrences(of: "`", with: "")
        EarthOneHumanVoiceEngine.shared.speak(
            text: plain,
            languageCode: "zh",
            rate: 0.48,
            apiOrigin: baseURL,
            authToken: authToken,
            module: "aihub"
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
                    self.promptInput = self.promptInput.isEmpty ? cleaned : "\(self.promptInput) \(cleaned)"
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

    private func currentTimeString() -> String {
        let df = DateFormatter()
        df.dateFormat = "HH:mm"
        return df.string(from: Date())
    }

    private func formatShortDate(_ iso: String) -> String {
        guard iso.count >= 10 else { return "" }
        return String(iso.prefix(10))
    }

    private func formatShortTime(_ iso: String) -> String {
        guard iso.count >= 16 else { return currentTimeString() }
        let start = iso.index(iso.startIndex, offsetBy: 11)
        let end = iso.index(iso.startIndex, offsetBy: 16)
        return String(iso[start..<end])
    }
}

// MARK: - Complete Native ONE AI Center 2.0 View

struct CompleteAIHubView: View {
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject var voiceEngine = EarthOneHumanVoiceEngine.shared
    @ObservedObject var micRecognizer = LibraryVoiceRecognizer.shared
    let palette: EarthOnePalette

    var body: some View {
        HStack(spacing: 0) {
            // Left Persistent Cloud Sessions Sidebar
            if hub.showSessionsSidebar {
                sessionsSidebar
                    .frame(width: 224)
                    .background(palette.surfaceElevated.opacity(0.65))
                Divider().overlay(palette.border)
            }

            // Main Chat Stage
            VStack(spacing: 0) {
                topToolbar
                Divider().overlay(palette.border)

                if hub.showConfigDrawer {
                    configDrawer
                    Divider().overlay(palette.border)
                }

                if hub.showMemoryDrawer {
                    memoryDrawer
                    Divider().overlay(palette.border)
                }

                if hub.showToolsDrawer {
                    toolsDrawer
                    Divider().overlay(palette.border)
                }

                // Messages Feed
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 18) {
                            ForEach(hub.messages) { msg in
                                messageRow(msg).id(msg.id)
                            }

                            if hub.isLoading {
                                HStack(spacing: 10) {
                                    ProgressView().controlSize(.small)
                                    Text("ONE AI 正在深度思考中...")
                                        .font(.system(size: 13))
                                        .foregroundStyle(palette.secondaryText)
                                }
                                .padding(.horizontal, 16)
                                .padding(.vertical, 12)
                                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
                                .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
                                .id("loading-indicator")
                            }

                            if hub.messages.count <= 1 {
                                starterChipsView
                            }
                        }
                        .padding(.horizontal, 28)
                        .padding(.vertical, 22)
                        .frame(maxWidth: 880)
                        .frame(maxWidth: .infinity)
                    }
                    .onChange(of: hub.messages.count) { _ in
                        if let last = hub.messages.last {
                            withAnimation(.easeOut(duration: 0.25)) {
                                proxy.scrollTo(last.id, anchor: .bottom)
                            }
                        }
                    }
                }

                Divider().overlay(palette.border)
                composerBar
            }
        }
        .background(palette.canvas)
    }

    // MARK: - Sessions Sidebar

    private var sessionsSidebar: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Button {
                    hub.resetMessages(isInitial: false)
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "plus")
                            .font(.system(size: 12, weight: .semibold))
                        Text("新建对话")
                            .font(.system(size: 12.5, weight: .semibold))
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .background(palette.inkButton, in: RoundedRectangle(cornerRadius: 9))
                    .foregroundStyle(palette.inkButtonText)
                }
                .buttonStyle(.plain)

                Button {
                    Task { await hub.fetchSessions() }
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 12))
                        .padding(8)
                        .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 9))
                        .overlay(RoundedRectangle(cornerRadius: 9).stroke(palette.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .help("刷新云端会话")
            }
            .padding(12)

            Divider().overlay(palette.border)

            if hub.sessions.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "bubble.left.and.bubble.right")
                        .font(.system(size: 20))
                        .foregroundStyle(palette.secondaryText.opacity(0.6))
                    Text("云端历史对话")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(palette.secondaryText)
                    Text("发出一句话后自动云端同步")
                        .font(.system(size: 11))
                        .foregroundStyle(palette.secondaryText.opacity(0.75))
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(16)
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 4) {
                        ForEach(hub.sessions) { s in
                            let active = hub.currentSessionId == s.id
                            HStack(spacing: 6) {
                                Button {
                                    Task { await hub.openSession(s) }
                                } label: {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(s.title)
                                            .font(.system(size: 12.5, weight: active ? .semibold : .regular))
                                            .foregroundStyle(palette.primaryText)
                                            .lineLimit(1)
                                        HStack(spacing: 6) {
                                            if !s.updatedAt.isEmpty {
                                                Text(s.updatedAt)
                                            }
                                            if s.messageCount > 0 {
                                                Text("· \(s.messageCount)条")
                                            }
                                        }
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(palette.secondaryText)
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)

                                Button {
                                    Task { await hub.deleteSession(s.id) }
                                } label: {
                                    Image(systemName: "trash")
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(palette.secondaryText.opacity(0.7))
                                        .padding(4)
                                }
                                .buttonStyle(.plain)
                                .help("删除此会话")
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .background(active ? palette.inkButton.opacity(0.08) : Color.clear, in: RoundedRectangle(cornerRadius: 8))
                        }
                    }
                    .padding(8)
                }
            }

            Divider().overlay(palette.border)

            // Bottom Quota Pill
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Circle()
                        .fill(hub.quota.hasLiveEngine ? Color.green : Color.orange)
                        .frame(width: 7, height: 7)
                    Text(hub.quota.isAdmin ? "管理员 · 旗舰引擎" : "套餐：\(hub.quota.tier.uppercased())")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(palette.primaryText)
                    Spacer()
                }
                Text("今日额度：\(hub.quota.requestsToday) / \(hub.quota.dailyRequestLimit) 次")
                    .font(.system(size: 10.5))
                    .foregroundStyle(palette.secondaryText)
            }
            .padding(12)
        }
    }

    // MARK: - Top Toolbar

    private var topToolbar: some View {
        HStack(spacing: 10) {
            Button {
                withAnimation(.easeInOut(duration: 0.18)) {
                    hub.showSessionsSidebar.toggle()
                }
            } label: {
                Image(systemName: "sidebar.left")
                    .font(.system(size: 13))
                    .padding(7)
                    .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.border, lineWidth: 1))
            }
            .buttonStyle(.plain)
            .help("显示/隐藏历史会话")

            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    Text("ONE AI Center")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(palette.primaryText)
                    Text("2.0")
                        .font(.system(size: 10, weight: .bold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(palette.inkButton, in: Capsule())
                        .foregroundStyle(palette.inkButtonText)
                }
                Text(voiceEngine.isSpeaking ? "正在朗读 · \(voiceEngine.activeVoiceDisplayName)" : "云端多模型路由 · 免费模型与本地 Ollama")
                    .font(.system(size: 11))
                    .foregroundStyle(palette.secondaryText)
                    .lineLimit(1)
            }

            Spacer()

            // Model Picker
            Picker("模型", selection: $hub.selectedModel) {
                ForEach(hub.availableModels) { m in
                    Text("\(m.name)\(m.isFree ? " · 免费" : "")").tag(m.id)
                }
            }
            .pickerStyle(.menu)
            .frame(maxWidth: 230)
            .controlSize(.small)

            // Voice Output Toggle
            Button {
                hub.voiceOutput.toggle()
                if !hub.voiceOutput { voiceEngine.stop() }
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: hub.voiceOutput ? "speaker.wave.2.fill" : "speaker.slash")
                    Text(hub.voiceOutput ? "自动朗读" : "静音")
                }
                .font(.system(size: 11.5, weight: .medium))
                .padding(.horizontal, 9)
                .padding(.vertical, 5)
                .background(hub.voiceOutput ? palette.inkButton : palette.surfaceElevated, in: Capsule())
                .foregroundStyle(hub.voiceOutput ? palette.inkButtonText : palette.primaryText)
                .overlay(Capsule().stroke(palette.border, lineWidth: hub.voiceOutput ? 0 : 1))
            }
            .buttonStyle(.plain)

            // Memory Ledger Button
            Button {
                withAnimation(.easeInOut(duration: 0.18)) {
                    hub.showMemoryDrawer.toggle()
                    if hub.showMemoryDrawer {
                        hub.showToolsDrawer = false
                        hub.showConfigDrawer = false
                        Task { await hub.fetchMemories() }
                    }
                }
            } label: {
                Label("记忆", systemImage: "brain")
                    .font(.system(size: 11.5, weight: .medium))
                    .padding(.horizontal, 9)
                    .padding(.vertical, 5)
                    .background(hub.showMemoryDrawer ? palette.inkButton : palette.surfaceElevated, in: Capsule())
                    .foregroundStyle(hub.showMemoryDrawer ? palette.inkButtonText : palette.primaryText)
                    .overlay(Capsule().stroke(palette.border, lineWidth: hub.showMemoryDrawer ? 0 : 1))
            }
            .buttonStyle(.plain)

            // Tools Catalog Button
            Button {
                withAnimation(.easeInOut(duration: 0.18)) {
                    hub.showToolsDrawer.toggle()
                    if hub.showToolsDrawer {
                        hub.showMemoryDrawer = false
                        hub.showConfigDrawer = false
                        Task { await hub.fetchToolsAndHealth() }
                    }
                }
            } label: {
                Label("工具", systemImage: "wrench.and.screwdriver")
                    .font(.system(size: 11.5, weight: .medium))
                    .padding(.horizontal, 9)
                    .padding(.vertical, 5)
                    .background(hub.showToolsDrawer ? palette.inkButton : palette.surfaceElevated, in: Capsule())
                    .foregroundStyle(hub.showToolsDrawer ? palette.inkButtonText : palette.primaryText)
                    .overlay(Capsule().stroke(palette.border, lineWidth: hub.showToolsDrawer ? 0 : 1))
            }
            .buttonStyle(.plain)

            // Custom / Ollama Config Drawer Button
            Button {
                withAnimation(.easeInOut(duration: 0.18)) {
                    hub.showConfigDrawer.toggle()
                    if hub.showConfigDrawer {
                        hub.showMemoryDrawer = false
                        hub.showToolsDrawer = false
                        if hub.quota.isAdmin { Task { await hub.fetchOllamaRoles() } }
                    }
                }
            } label: {
                Label("配置", systemImage: "slider.horizontal.3")
                    .font(.system(size: 11.5, weight: .medium))
                    .padding(.horizontal, 9)
                    .padding(.vertical, 5)
                    .background(hub.showConfigDrawer ? palette.inkButton : palette.surfaceElevated, in: Capsule())
                    .foregroundStyle(hub.showConfigDrawer ? palette.inkButtonText : palette.primaryText)
                    .overlay(Capsule().stroke(palette.border, lineWidth: hub.showConfigDrawer ? 0 : 1))
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
    }

    // MARK: - Config Drawer (Voice Gender + Custom Provider + Ollama Roles)

    private var configDrawer: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("模型网关、Ollama 双角色与云端真人音色")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(palette.primaryText)
                Spacer()
                if !hub.configStatusBanner.isEmpty {
                    Text(hub.configStatusBanner)
                        .font(.system(size: 11))
                        .foregroundStyle(.green)
                }
                Button("关闭") { hub.showConfigDrawer = false }
                    .buttonStyle(.plain)
                    .font(.system(size: 11.5))
                    .foregroundStyle(palette.secondaryText)
            }

            // Human Neural Voice Gender & Test
            HStack(spacing: 12) {
                Text("云端真人音色")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(palette.secondaryText)
                Picker("音色性别", selection: Binding(
                    get: { voiceEngine.selectedVoiceGender },
                    set: { voiceEngine.selectedVoiceGender = $0 }
                )) {
                    Text("温柔女声").tag("female")
                    Text("磁性男声").tag("male")
                    Text("自动").tag("auto")
                }
                .pickerStyle(.segmented)
                .frame(width: 220)
                .controlSize(.small)

                Button {
                    voiceEngine.testVoice(
                        languageCode: "zh",
                        rate: 0.48,
                        apiOrigin: hub.baseURL,
                        authToken: hub.authToken
                    )
                } label: {
                    Label("试听云端真人声", systemImage: "speaker.wave.2.fill")
                        .font(.system(size: 11, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                Spacer()
            }

            // Custom OpenAI / Ollama Endpoint
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Base URL (Ollama / vLLM / OpenAI)").font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                    TextField("http://localhost:11434/v1", text: $hub.customBaseUrl)
                        .textFieldStyle(.roundedBorder)
                        .font(.system(size: 12))
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text("模型名称").font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                    TextField("llama3 / qwen2.5", text: $hub.customModel)
                        .textFieldStyle(.roundedBorder)
                        .font(.system(size: 12))
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text("API Key（本地可留空）").font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                    SecureField("sk-...", text: $hub.customApiKey)
                        .textFieldStyle(.roundedBorder)
                        .font(.system(size: 12))
                }
                Button("保存配置") {
                    Task { await hub.saveCustomConfigToServer() }
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .padding(.top, 16)
            }

            if hub.quota.isAdmin {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Ollama 对话主模型").font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                        TextField("如 qwen2.5:14b", text: $hub.ollamaChatModel)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 12))
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Ollama 检索/爬虫模型").font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                        TextField("如 qwen2.5:7b", text: $hub.ollamaCrawlerModel)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 12))
                    }
                    Button("更新角色") {
                        Task { await hub.saveOllamaRolesToServer() }
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                    .padding(.top, 16)
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 14)
        .background(palette.surfaceElevated)
    }

    // MARK: - Long-Term Memory Ledger Drawer

    private var memoryDrawer: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("长期记忆账本（云端跨设备同步）")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(palette.primaryText)
                Spacer()
                TextField("搜索记忆...", text: $hub.memorySearchQuery)
                    .textFieldStyle(.roundedBorder)
                    .frame(width: 180)
                    .controlSize(.small)
                    .onSubmit { Task { await hub.fetchMemories() } }
                Button("查询") { Task { await hub.fetchMemories() } }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                Button("关闭") { hub.showMemoryDrawer = false }
                    .buttonStyle(.plain)
                    .font(.system(size: 11.5))
                    .foregroundStyle(palette.secondaryText)
            }

            HStack(spacing: 8) {
                Picker("分类", selection: $hub.newMemoryCategory) {
                    ForEach(EarthOneAIHubStore.memoryCategories, id: \.id) { c in
                        Text(c.label).tag(c.id)
                    }
                }
                .pickerStyle(.menu)
                .frame(width: 90)
                .controlSize(.small)

                TextField("记下一条你的长期偏好、项目背景或目标...", text: $hub.newMemoryText)
                    .textFieldStyle(.roundedBorder)
                    .font(.system(size: 12))
                    .onSubmit { Task { await hub.addMemory() } }

                Button("写入记忆") {
                    Task { await hub.addMemory() }
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .disabled(hub.newMemoryText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }

            if hub.isLoadingMemories {
                ProgressView().controlSize(.small)
            } else if hub.memories.isEmpty {
                Text("暂无已保存的长期记忆，输入上方内容即可写入。")
                    .font(.system(size: 11.5))
                    .foregroundStyle(palette.secondaryText)
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 6) {
                        ForEach(hub.memories.prefix(20)) { mem in
                            HStack(spacing: 8) {
                                Text(mem.category.uppercased())
                                    .font(.system(size: 9.5, weight: .bold))
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(palette.inkButton.opacity(0.1), in: Capsule())
                                Text(mem.summary)
                                    .font(.system(size: 12))
                                    .foregroundStyle(palette.primaryText)
                                    .lineLimit(2)
                                Spacer()
                                Button {
                                    Task { await hub.deleteMemory(mem.id) }
                                } label: {
                                    Image(systemName: "xmark.circle")
                                        .font(.system(size: 12))
                                        .foregroundStyle(palette.secondaryText)
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(palette.canvas, in: RoundedRectangle(cornerRadius: 8))
                        }
                    }
                }
                .frame(maxHeight: 150)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
        .background(palette.surfaceElevated)
    }

    // MARK: - Tools Catalog & Runtime Health Drawer

    private var toolsDrawer: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("云端工具目录与运行状态")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(palette.primaryText)
                Text("· \(hub.runtimeHealthSummary)")
                    .font(.system(size: 11.5))
                    .foregroundStyle(palette.secondaryText)
                Spacer()
                if hub.toolsTotalCount > 0 {
                    Text("可用 \(hub.toolsAvailableCount)/\(hub.toolsTotalCount)")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.green)
                }
                Button("关闭") { hub.showToolsDrawer = false }
                    .buttonStyle(.plain)
                    .font(.system(size: 11.5))
                    .foregroundStyle(palette.secondaryText)
            }

            HStack(spacing: 6) {
                ForEach(["all", "research", "browser", "file", "system", "container", "app"], id: \.self) { cat in
                    let active = hub.selectedToolCategory == cat
                    Button(cat == "all" ? "全部" : cat) {
                        hub.selectedToolCategory = cat
                        Task { await hub.fetchToolsAndHealth() }
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: active ? .semibold : .regular))
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4)
                    .background(active ? palette.inkButton : palette.canvas, in: Capsule())
                    .foregroundStyle(active ? palette.inkButtonText : palette.primaryText)
                }
            }

            if hub.isLoadingTools {
                ProgressView().controlSize(.small)
            } else if !hub.toolsCatalog.isEmpty {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 8)], spacing: 8) {
                        ForEach(hub.toolsCatalog.prefix(24)) { t in
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 5) {
                                    Circle()
                                        .fill(t.available ? Color.green : Color.gray)
                                        .frame(width: 6, height: 6)
                                    Text(t.name)
                                        .font(.system(size: 11.5, weight: .semibold))
                                        .lineLimit(1)
                                    Spacer()
                                    Text(t.category)
                                        .font(.system(size: 9.5))
                                        .foregroundStyle(palette.secondaryText)
                                }
                                if !t.description.isEmpty {
                                    Text(t.description)
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(palette.secondaryText)
                                        .lineLimit(2)
                                }
                            }
                            .padding(8)
                            .background(palette.canvas, in: RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.border, lineWidth: 0.7))
                        }
                    }
                }
                .frame(maxHeight: 160)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
        .background(palette.surfaceElevated)
    }

    // MARK: - Message Row

    private func messageRow(_ msg: AIHubChatMessage) -> some View {
        let isUser = msg.role == "user"
        let (thought, answer) = hub.splitThought(msg.content)

        return HStack(alignment: .top, spacing: 12) {
            if isUser { Spacer(minLength: 80) }

            VStack(alignment: isUser ? .trailing : .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Text(isUser ? "你" : msg.model)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(palette.secondaryText)
                    Text(msg.timestamp)
                        .font(.system(size: 10.5))
                        .foregroundStyle(palette.secondaryText.opacity(0.75))
                    if msg.attachmentCount > 0 {
                        Label("\(msg.attachmentCount) 张图", systemImage: "photo")
                            .font(.system(size: 10))
                            .foregroundStyle(palette.secondaryText)
                    }
                    if let tok = msg.tokens {
                        Text("· \(tok) tokens")
                            .font(.system(size: 10))
                            .foregroundStyle(palette.secondaryText.opacity(0.75))
                    }
                }

                if let thought, !isUser {
                    let expanded = hub.expandedThoughts.contains(msg.id)
                    VStack(alignment: .leading, spacing: 6) {
                        Button {
                            hub.toggleThought(msg.id)
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: expanded ? "chevron.down" : "chevron.right")
                                    .font(.system(size: 10, weight: .semibold))
                                Text("深度推理过程（\(thought.count) 字）")
                                    .font(.system(size: 11.5, weight: .medium))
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
                                .background(palette.canvas, in: RoundedRectangle(cornerRadius: 8))
                        }
                    }
                    .padding(10)
                    .background(palette.surfaceElevated.opacity(0.7), in: RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 1))
                }

                Text(LocalizedStringKey(answer))
                    .font(.system(size: 14))
                    .lineSpacing(5)
                    .textSelection(.enabled)
                    .foregroundStyle(isUser ? palette.inkButtonText : palette.primaryText)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .background(
                        isUser ? palette.inkButton : palette.surfaceElevated,
                        in: RoundedRectangle(cornerRadius: 14)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 14)
                            .stroke(isUser ? Color.clear : palette.border, lineWidth: 1)
                    )

                if !isUser {
                    HStack(spacing: 10) {
                        Button {
                            hub.speakMessage(msg)
                        } label: {
                            Label("真人朗读", systemImage: "speaker.wave.2")
                                .font(.system(size: 11))
                                .foregroundStyle(palette.secondaryText)
                        }
                        .buttonStyle(.plain)

                        Button {
                            hub.copyMessage(msg)
                        } label: {
                            Label(hub.copiedMessageId == msg.id ? "已复制" : "复制", systemImage: hub.copiedMessageId == msg.id ? "checkmark" : "doc.on.doc")
                                .font(.system(size: 11))
                                .foregroundStyle(palette.secondaryText)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            if !isUser { Spacer(minLength: 40) }
        }
    }

    // MARK: - Starter Chips

    private var starterChipsView: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("快速开始")
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(palette.secondaryText)
            ForEach(EarthOneAIHubStore.starterChips, id: \.self) { chip in
                Button {
                    Task { await hub.sendPrompt(chip) }
                } label: {
                    Text(chip)
                        .font(.system(size: 12.5))
                        .foregroundStyle(palette.primaryText)
                        .padding(.horizontal, 13)
                        .padding(.vertical, 8)
                        .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.top, 6)
    }

    // MARK: - Composer Bar (Mode + Privacy + Multimodal Images + Mic + Send)

    private var composerBar: some View {
        VStack(alignment: .leading, spacing: 8) {
            // Mode & Privacy Row
            HStack(spacing: 6) {
                ForEach(AIHubChatMode.allCases) { m in
                    let active = hub.chatMode == m
                    Button {
                        hub.chatMode = m
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: m.icon).font(.system(size: 10.5))
                            Text(m.label).font(.system(size: 11, weight: active ? .semibold : .regular))
                        }
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(active ? palette.inkButton : palette.surfaceElevated, in: Capsule())
                        .foregroundStyle(active ? palette.inkButtonText : palette.primaryText)
                        .overlay(Capsule().stroke(palette.border, lineWidth: active ? 0 : 1))
                    }
                    .buttonStyle(.plain)
                }

                Spacer()

                Button {
                    hub.privacyMode.toggle()
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: hub.privacyMode ? "lock.shield.fill" : "lock.shield")
                        Text(hub.privacyMode ? "隐私模式已开" : "隐私模式")
                    }
                    .font(.system(size: 11, weight: .medium))
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4)
                    .background(hub.privacyMode ? Color.orange.opacity(0.18) : palette.surfaceElevated, in: Capsule())
                    .foregroundStyle(hub.privacyMode ? Color.orange : palette.secondaryText)
                    .overlay(Capsule().stroke(hub.privacyMode ? Color.orange.opacity(0.4) : palette.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .help("开启后本次对话不写入长期记忆")
            }

            // Pending Image Attachment Chips
            if !hub.pendingAttachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(hub.pendingAttachments) { att in
                            HStack(spacing: 6) {
                                if let thumb = att.thumbnail {
                                    Image(nsImage: thumb)
                                        .resizable()
                                        .scaledToFill()
                                        .frame(width: 28, height: 28)
                                        .clipShape(RoundedRectangle(cornerRadius: 6))
                                }
                                Text(att.filename)
                                    .font(.system(size: 11))
                                    .lineLimit(1)
                                    .frame(maxWidth: 110)
                                Button {
                                    hub.removeAttachment(att.id)
                                } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .font(.system(size: 12))
                                        .foregroundStyle(palette.secondaryText)
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 5)
                            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 9))
                            .overlay(RoundedRectangle(cornerRadius: 9).stroke(palette.border, lineWidth: 1))
                        }
                    }
                }
            }

            // Input Row
            HStack(spacing: 10) {
                Button {
                    hub.pickImagesForAttachment()
                } label: {
                    Image(systemName: "photo.badge.plus")
                        .font(.system(size: 15))
                        .foregroundStyle(palette.primaryText)
                        .padding(9)
                        .background(palette.surfaceElevated, in: Circle())
                        .overlay(Circle().stroke(palette.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .help("添加图片进行多模态分析（最多4张）")

                Button {
                    hub.toggleVoiceDictation()
                } label: {
                    Image(systemName: micRecognizer.isListening ? "waveform.circle.fill" : "mic")
                        .font(.system(size: 15))
                        .foregroundStyle(micRecognizer.isListening ? .red : palette.primaryText)
                        .padding(9)
                        .background(palette.surfaceElevated, in: Circle())
                        .overlay(Circle().stroke(micRecognizer.isListening ? Color.red.opacity(0.5) : palette.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .help(micRecognizer.isListening ? "停止语音输入" : "麦克风语音输入")

                TextField("向 ONE AI Center 提问，或拖入图片分析...（回车发送）", text: $hub.promptInput)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 1))
                    .onSubmit {
                        Task { await hub.sendPrompt() }
                    }

                Button {
                    Task { await hub.sendPrompt() }
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 13, weight: .bold))
                        Text("发送")
                            .font(.system(size: 13, weight: .semibold))
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(palette.inkButton, in: RoundedRectangle(cornerRadius: 12))
                    .foregroundStyle(palette.inkButtonText)
                }
                .buttonStyle(.plain)
                .disabled(hub.isLoading || (hub.promptInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && hub.pendingAttachments.isEmpty))
            }
        }
        .padding(.horizontal, 22)
        .padding(.vertical, 12)
        .frame(maxWidth: 920)
        .frame(maxWidth: .infinity)
    }
}
