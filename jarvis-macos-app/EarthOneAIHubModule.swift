import SwiftUI
import AppKit
import UniformTypeIdentifiers

// MARK: - ONE AI Center 2.0 + Jarvis Level-4 Data Models (100% Parity with HEAD:server.ts)

enum AIHubWorkspaceTab: String, CaseIterable, Identifiable {
    case chat = "chat"
    case jarvis = "jarvis"
    var id: String { rawValue }
    var label: String { self == .chat ? "对话" : "贾维斯" }
    var icon: String { self == .chat ? "sparkles" : "cpu" }
}

enum AIHubStudioPanelTab: String, CaseIterable, Identifiable {
    case memory = "memory"
    case files = "files"
    case tools = "tools"
    case siri = "siri"
    case advanced = "advanced"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .memory: return "记忆"
        case .files: return "文件"
        case .tools: return "工具"
        case .siri: return "Siri 与声音"
        case .advanced: return "高级"
        }
    }
    var icon: String {
        switch self {
        case .memory: return "brain"
        case .files: return "folder"
        case .tools: return "wrench.and.screwdriver"
        case .siri: return "waveform.circle"
        case .advanced: return "slider.horizontal.3"
        }
    }
}

struct AIHubChatAttachment: Identifiable, Equatable {
    let id: String
    let filename: String
    let dataURL: String
    let thumbnail: NSImage?
    static func == (lhs: AIHubChatAttachment, rhs: AIHubChatAttachment) -> Bool { lhs.id == rhs.id }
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

// MARK: - Unified ONE AI Center 2.0 + Jarvis Store (ZERO @State)

@MainActor
final class EarthOneAIHubStore: ObservableObject {
    static let shared = EarthOneAIHubStore()

    let baseURL: String

    // Minimalist Workspace Navigation
    @Published var activeWorkspace: AIHubWorkspaceTab = .chat
    @Published var showSessionsSidebar: Bool = false
    @Published var showStudioSheet: Bool = false
    @Published var studioTab: AIHubStudioPanelTab = .siri

    // Unified Free Auto-Routing (Hidden from Main UI — Zero Model Clutter)
    @Published var useCustomEndpoint: Bool = UserDefaults.standard.bool(forKey: "one_ai_use_custom_endpoint") {
        didSet { UserDefaults.standard.set(useCustomEndpoint, forKey: "one_ai_use_custom_endpoint") }
    }
    @Published var customBaseUrl: String = UserDefaults.standard.string(forKey: "one_ai_custom_base") ?? "http://localhost:11434/v1" {
        didSet { UserDefaults.standard.set(customBaseUrl, forKey: "one_ai_custom_base") }
    }
    @Published var customModel: String = UserDefaults.standard.string(forKey: "one_ai_custom_model") ?? "llama3" {
        didSet { UserDefaults.standard.set(customModel, forKey: "one_ai_custom_model") }
    }
    @Published var customApiKey: String = ""
    @Published var ollamaChatModel: String = ""
    @Published var ollamaCrawlerModel: String = ""
    @Published var configStatusBanner: String = ""

    // Quota & Health
    @Published var quota = AIHubQuotaState()
    @Published var runtimeHealthSummary: String = "免费智能引擎已就绪"

    // Chat & Sessions
    @Published var sessions: [AIHubSessionItem] = []
    @Published var currentSessionId: String? = nil
    @Published var messages: [AIHubChatMessage] = []
    @Published var promptInput: String = ""
    @Published var isLoading: Bool = false
    @Published var streamingStatus: String = ""
    @Published var privacyMode: Bool = false
    @Published var pendingAttachments: [AIHubChatAttachment] = []
    @Published var voiceOutput: Bool = false
    @Published var expandedThoughts: Set<String> = []
    @Published var copiedMessageId: String? = nil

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
    @Published var jarvisSteerInput: String = ""
    @Published var jarvisStatusLine: String = "就绪 · 可接管浏览器与本机 Mac 自主完成任务"
    private var jarvisStreamTask: Task<Void, Never>? = nil

    // Siri Helper State
    @Published var siriStatusNote: String = ""

    static let memoryCategories: [(id: String, label: String)] = [
        ("preference", "偏好"),
        ("goal", "目标"),
        ("project", "项目"),
        ("habit", "习惯"),
        ("decision", "决策"),
        ("fact", "事实"),
        ("relationship", "关系")
    ]

    static let starterPrompts: [String] = [
        "帮我用清晰的结构梳理今天最重要的三件事",
        "把一段想法润色成克制高级的苹果风格文案",
        "用通俗的语言讲清楚量子纠缠与总观效应",
        "帮我写一个带重试与超时的 Swift 网络请求封装"
    ]

    static let jarvisStarterGoals: [String] = [
        "打开浏览器搜索今天最重要的科技新闻并总结三条要点",
        "查看当前 Mac 屏幕并告诉我正在打开的内容",
        "整理桌面最近的文档并给出归类建议"
    ]

    init() {
        self.baseURL = EarthOneLibraryStore.shared.baseURL
        resetMessages(isInitial: true)
        Task { await bootstrap() }
    }

    var authToken: String {
        UserDefaults.standard.string(forKey: "one_auth_token") ?? ""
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
        if !authToken.isEmpty {
            req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
        }
        if includeJarvisHeaders {
            let bt = localBridgeToken
            if !bt.isEmpty {
                req.setValue(bt, forHTTPHeaderField: "X-Jarvis-Bridge-Token")
            }
        }
        return req
    }

    func resetMessages(isInitial: Bool = false) {
        currentSessionId = nil
        pendingAttachments = []
        messages = []
    }

    func bootstrap() async {
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.fetchQuota() }
            group.addTask { await self.fetchSessions() }
            group.addTask { await self.fetchJarvisTasks() }
        }
    }

    // MARK: - Quota & Health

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
                    title: title.isEmpty ? "新对话" : title,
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
                let id = (m["id"] as? String) ?? "\(session.id)-\(idx)"
                let ts = formatShortTime((m["createdAt"] as? String) ?? (m["created_at"] as? String) ?? "")
                return AIHubChatMessage(id: id, role: role, content: content, model: "ONE AI", timestamp: ts, tokens: m["tokens"] as? Int, attachmentCount: 0)
            }
        } catch {}
    }

    func deleteSession(_ sessionId: String) async {
        guard let encoded = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "\(baseURL)/api/ai/sessions/\(encoded)") else { return }
        do {
            _ = try await URLSession.shared.data(for: authorizedRequest(url: url, method: "DELETE"))
            sessions.removeAll { $0.id == sessionId }
            if currentSessionId == sessionId { resetMessages() }
        } catch {}
    }

    // MARK: - Unified Auto-Routed Chat (SSE /api/ai/hub-stream -> fallback /api/ai/chat)

    func sendPrompt(_ customText: String? = nil, forceVoiceReply: Bool = false) async {
        let textToSend = (customText ?? promptInput).trimmingCharacters(in: .whitespacesAndNewlines)
        guard (!textToSend.isEmpty || !pendingAttachments.isEmpty), !isLoading else { return }

        activeWorkspace = .chat
        let attachmentsSnapshot = pendingAttachments
        let displayPrompt = textToSend.isEmpty ? "请帮我分析这张图片。" : textToSend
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
        streamingStatus = "正在智能调度免费引擎..."

        let assistantId = UUID().uuidString
        messages.append(AIHubChatMessage(
            id: assistantId,
            role: "assistant",
            content: "",
            model: "ONE AI",
            timestamp: currentTimeString(),
            tokens: nil,
            attachmentCount: 0,
            statusNote: "思考中..."
        ))

        defer {
            isLoading = false
            streamingStatus = ""
        }

        let history: [[String: String]] = messages.dropLast().suffix(14).map {
            ["role": $0.role, "content": $0.content]
        }

        var body: [String: Any] = [
            "prompt": displayPrompt,
            "modelId": useCustomEndpoint ? "custom" : "one-ai",
            "model": useCustomEndpoint ? "custom" : "one-ai",
            "mode": "general",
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
        if useCustomEndpoint {
            body["baseUrl"] = customBaseUrl
            body["customModel"] = customModel
            if !customApiKey.isEmpty { body["apiKey"] = customApiKey }
        }

        // 1. Try real-time SSE stream (/api/ai/hub-stream) first for instant response
        var streamedSuccess = false
        if !useCustomEndpoint, let streamURL = URL(string: "\(baseURL)/api/ai/hub-stream") {
            var req = authorizedRequest(url: streamURL, method: "POST")
            req.timeoutInterval = 120
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)

            do {
                let (bytes, resp) = try await URLSession.shared.bytes(for: req)
                if let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                    var accumulated = ""
                    var thoughtAccum = ""
                    for try await line in bytes.lines {
                        guard line.hasPrefix("data:") else { continue }
                        let payload = line.dropFirst(5).trimmingCharacters(in: .whitespacesAndNewlines)
                        if payload == "[DONE]" { break }
                        guard let data = payload.data(using: .utf8),
                              let ev = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }

                        if let sid = ev["sessionId"] as? String, !sid.isEmpty {
                            currentSessionId = sid
                        }
                        let type = (ev["type"] as? String) ?? ""
                        if type == "delta" || type == "token" || type == "text" {
                            let chunk = (ev["text"] as? String) ?? (ev["delta"] as? String) ?? (ev["content"] as? String) ?? ""
                            if !chunk.isEmpty {
                                accumulated += chunk
                                streamedSuccess = true
                                updateAssistantMessage(id: assistantId, thought: thoughtAccum, content: accumulated, status: nil)
                            }
                        } else if type == "thought" || type == "thinking" || type == "reasoning" {
                            let chunk = (ev["text"] as? String) ?? (ev["delta"] as? String) ?? ""
                            if !chunk.isEmpty {
                                thoughtAccum += chunk
                                updateAssistantMessage(id: assistantId, thought: thoughtAccum, content: accumulated, status: "深度思考中...")
                            }
                        } else if type == "tool" || type == "tool_call" || type == "status" {
                            let note = (ev["message"] as? String) ?? (ev["label"] as? String) ?? (ev["tool"] as? String) ?? "正在调用云端能力..."
                            streamingStatus = note
                            updateAssistantMessage(id: assistantId, thought: thoughtAccum, content: accumulated, status: note)
                        } else if type == "done" || type == "final" {
                            if let finalReply = (ev["reply"] as? String) ?? (ev["content"] as? String), !finalReply.isEmpty {
                                accumulated = finalReply
                                streamedSuccess = true
                            }
                            updateAssistantMessage(id: assistantId, thought: thoughtAccum, content: accumulated, status: nil)
                        } else if let directReply = (ev["reply"] as? String) ?? (ev["content"] as? String), !directReply.isEmpty {
                            accumulated = directReply
                            streamedSuccess = true
                            updateAssistantMessage(id: assistantId, thought: thoughtAccum, content: accumulated, status: nil)
                        }
                    }
                }
            } catch {
                // Fall back seamlessly to /api/ai/chat below
            }
        }

        // 2. Fallback to standard /api/ai/chat if SSE didn't yield text
        if !streamedSuccess {
            guard let url = URL(string: "\(baseURL)/api/ai/chat") else { return }
            var req = authorizedRequest(url: url, method: "POST")
            req.timeoutInterval = 120
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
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
                    ?? "暂时没有收到响应，请稍后再试一次。"
                let tokens = json["tokens"] as? Int
                updateAssistantMessage(id: assistantId, thought: "", content: replyText, status: nil, tokens: tokens)
            } catch {
                updateAssistantMessage(id: assistantId, thought: "", content: "网络连接暂时中断：\(error.localizedDescription)", status: nil)
            }
        }

        if let finalMsg = messages.first(where: { $0.id == assistantId }),
           !finalMsg.content.isEmpty,
           (voiceOutput || forceVoiceReply) {
            speakMessage(finalMsg)
        }

        Task {
            await fetchQuota()
            await fetchSessions()
        }
    }

    private func updateAssistantMessage(id: String, thought: String, content: String, status: String?, tokens: Int? = nil) {
        guard let idx = messages.firstIndex(where: { $0.id == id }) else { return }
        if !thought.isEmpty && !content.contains("<think>") {
            messages[idx].content = "<think>\(thought)</think>\n\(content)"
        } else {
            messages[idx].content = content
        }
        messages[idx].statusNote = status
        if let tokens { messages[idx].tokens = tokens }
    }

    // MARK: - Jarvis Level-4 Autonomous Computer-Use Engine (/api/jarvis/...)

    func fetchJarvisTasks() async {
        guard let url = URL(string: "\(baseURL)/api/jarvis/tasks?limit=20") else { return }
        do {
            let (data, resp) = try await URLSession.shared.data(for: authorizedRequest(url: url, includeJarvisHeaders: true))
            guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let raw = json["tasks"] as? [[String: Any]] else { return }
            jarvisTasks = raw.compactMap { t in
                guard let id = t["id"] as? String else { return nil }
                let goal = (t["goal"] as? String) ?? "未命名任务"
                let status = (t["status"] as? String) ?? "completed"
                let updated = formatShortDate((t["updatedAt"] as? String) ?? "")
                let summary = (t["summary"] as? String) ?? ""
                return JarvisDurableTaskItem(id: id, goal: goal, status: status, updatedAt: updated, summary: summary)
            }
        } catch {}
    }

    func startJarvisGoal(_ overrideGoal: String? = nil) {
        let goal = (overrideGoal ?? jarvisGoalInput).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !goal.isEmpty else { return }
        activeWorkspace = .jarvis
        if overrideGoal == nil { jarvisGoalInput = "" }

        jarvisStreamTask?.cancel()
        jarvisIsRunning = true
        jarvisPendingConfirmText = nil
        jarvisActiveTaskId = nil
        jarvisEvents = [
            JarvisStreamEventItem(id: UUID().uuidString, type: "start", title: "启动贾维斯任务", detail: goal, timestamp: currentTimeString())
        ]
        jarvisStatusLine = "贾维斯正在规划并执行..."

        jarvisStreamTask = Task { [weak self] in
            guard let self else { return }
            await self.runJarvisComputerUseStream(goal: goal)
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

        var body: [String: Any] = [
            "goal": goal,
            "speedMode": jarvisSpeedMode.rawValue
        ]
        if !localBridgeToken.isEmpty {
            body["bridgeToken"] = localBridgeToken
        }
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (bytes, resp) = try await URLSession.shared.bytes(for: req)
            if let http = resp as? HTTPURLResponse, http.statusCode == 401 {
                jarvisStatusLine = "请先登录 EARTH ONE 账号或保持本机桥接在线"
                jarvisEvents.append(JarvisStreamEventItem(
                    id: UUID().uuidString,
                    type: "error",
                    title: "需要账号授权",
                    detail: "请先在左侧「账号」中登录，或确认本机桥接令牌有效后再让贾维斯接管执行。",
                    timestamp: currentTimeString()
                ))
                return
            }

            for try await line in bytes.lines {
                if Task.isCancelled { break }
                guard line.hasPrefix("data:") else { continue }
                let payload = line.dropFirst(5).trimmingCharacters(in: .whitespacesAndNewlines)
                guard let data = payload.data(using: .utf8),
                      let ev = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }

                if let tid = ev["taskId"] as? String, !tid.isEmpty {
                    jarvisActiveTaskId = tid
                }
                let type = (ev["type"] as? String) ?? "step"
                let detail = (ev["summary"] as? String)
                    ?? (ev["message"] as? String)
                    ?? (ev["thought"] as? String)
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
                    jarvisStatusLine = String(detail.prefix(48))
                }

                let titleMap: [String: String] = [
                    "plan": "任务规划",
                    "step": "执行步骤",
                    "action": "操控动作",
                    "observe": "屏幕观察",
                    "confirm_required": "安全确认",
                    "human_takeover": "等待人工接管",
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
                jarvisStatusLine = "连接中断：\(error.localizedDescription)"
                jarvisEvents.append(JarvisStreamEventItem(
                    id: UUID().uuidString,
                    type: "error",
                    title: "连接中断",
                    detail: error.localizedDescription,
                    timestamp: currentTimeString()
                ))
            }
        }
    }

    func confirmJarvisAction(approved: Bool) async {
        guard let tid = jarvisActiveTaskId,
              let url = URL(string: "\(baseURL)/api/jarvis/tasks/\(tid)/confirm") else { return }
        var req = authorizedRequest(url: url, method: "POST", includeJarvisHeaders: true)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["approved": approved, "bridgeToken": localBridgeToken])
        jarvisPendingConfirmText = nil
        do {
            _ = try await URLSession.shared.data(for: req)
            jarvisEvents.append(JarvisStreamEventItem(
                id: UUID().uuidString,
                type: "step",
                title: approved ? "已批准继续" : "已拒绝操作",
                detail: approved ? "贾维斯已收到确认并继续执行。" : "已拦截该高风险动作。",
                timestamp: currentTimeString()
            ))
        } catch {}
    }

    func steerJarvisTask() async {
        let instruction = jarvisSteerInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !instruction.isEmpty, let tid = jarvisActiveTaskId,
              let url = URL(string: "\(baseURL)/api/jarvis/tasks/\(tid)/steer") else { return }
        jarvisSteerInput = ""
        var req = authorizedRequest(url: url, method: "POST", includeJarvisHeaders: true)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["instruction": instruction, "bridgeToken": localBridgeToken])
        do {
            _ = try await URLSession.shared.data(for: req)
            jarvisEvents.append(JarvisStreamEventItem(
                id: UUID().uuidString,
                type: "step",
                title: "已注入新指示",
                detail: instruction,
                timestamp: currentTimeString()
            ))
        } catch {}
    }

    func cancelJarvisTask() async {
        jarvisStreamTask?.cancel()
        jarvisIsRunning = false
        jarvisPendingConfirmText = nil
        jarvisStatusLine = "已停止当前任务"
        guard let tid = jarvisActiveTaskId,
              let url = URL(string: "\(baseURL)/api/jarvis/tasks/\(tid)/cancel") else { return }
        var req = authorizedRequest(url: url, method: "POST", includeJarvisHeaders: true)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["bridgeToken": localBridgeToken])
        _ = try? await URLSession.shared.data(for: req)
    }

    // MARK: - Long-Term Memory Ledger (/api/ai/memories)

    func fetchMemories() async {
        isLoadingMemories = true
        defer { isLoadingMemories = false }
        var comps = URLComponents(string: "\(baseURL)/api/ai/memories")
        var items = [URLQueryItem(name: "status", value: "active")]
        let q = memorySearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        if !q.isEmpty { items.append(URLQueryItem(name: "q", value: q)) }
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
                return AIHubMemoryItem(
                    id: id,
                    summary: summary,
                    category: (m["category"] as? String) ?? "fact",
                    importance: (m["importance"] as? Int) ?? 5,
                    updatedAt: formatShortDate((m["updatedAt"] as? String) ?? "")
                )
            }
        } catch {}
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

    // MARK: - Cloud Workspace Files (/api/ai/files)

    func fetchWorkspaceFiles() async {
        isLoadingFiles = true
        defer { isLoadingFiles = false }
        guard let url = URL(string: "\(baseURL)/api/ai/files") else { return }
        do {
            let (data, _) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let raw = json["files"] as? [[String: Any]] else { return }
            workspaceFiles = raw.compactMap { f in
                guard let name = f["name"] as? String else { return nil }
                return AIHubWorkspaceFile(
                    id: name,
                    name: name,
                    size: (f["size"] as? Int) ?? 0,
                    ext: (f["ext"] as? String) ?? "",
                    downloadUrl: (f["downloadUrl"] as? String) ?? ""
                )
            }
        } catch {}
    }

    func createWorkspaceFile() async {
        let name = newFileName.trimmingCharacters(in: .whitespacesAndNewlines)
        let content = newFileContent
        guard !name.isEmpty, let url = URL(string: "\(baseURL)/api/ai/files") else { return }
        var req = authorizedRequest(url: url, method: "POST")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["name": name, "content": content])
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
            newFileName = ""
            newFileContent = ""
            await fetchWorkspaceFiles()
        }
    }

    func deleteWorkspaceFile(_ name: String) async {
        guard let encoded = name.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "\(baseURL)/api/ai/files/\(encoded)") else { return }
        _ = try? await URLSession.shared.data(for: authorizedRequest(url: url, method: "DELETE"))
        workspaceFiles.removeAll { $0.name == name }
    }

    // MARK: - Tools Catalog & Ollama

    func fetchToolsAndHealth() async {
        isLoadingTools = true
        defer { isLoadingTools = false }
        guard let url = URL(string: "\(baseURL)/api/ai/tools/catalog") else { return }
        do {
            let (data, _) = try await URLSession.shared.data(for: authorizedRequest(url: url))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            toolsTotalCount = (json["total"] as? Int) ?? 0
            toolsAvailableCount = (json["availableCount"] as? Int) ?? 0
            if let rawTools = json["tools"] as? [[String: Any]] {
                toolsCatalog = rawTools.compactMap { t in
                    let id = (t["id"] as? String) ?? (t["name"] as? String) ?? UUID().uuidString
                    let name = (t["name"] as? String) ?? id
                    let cat = (t["category"] as? String) ?? "system"
                    let desc = (t["description"] as? String) ?? ""
                    let avail = ((t["availability"] as? [String: Any])?["available"] as? Bool) ?? true
                    return AIHubToolItem(id: id, name: name, category: cat, description: desc, available: avail)
                }
            }
        } catch {}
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

    // MARK: - Siri & Shortcuts One-Click Setup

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

    // MARK: - Multimodal Image Attachments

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
                  let jpegData = compressImage(img, maxDimension: 1440, quality: 0.82),
                  jpegData.count <= 5_500_000 else { continue }
            pendingAttachments.append(AIHubChatAttachment(
                id: UUID().uuidString,
                filename: url.lastPathComponent,
                dataURL: "data:image/jpeg;base64,\(jpegData.base64EncodedString())",
                thumbnail: img
            ))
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

    private func currentTimeString() -> String {
        let df = DateFormatter(); df.dateFormat = "HH:mm"; return df.string(from: Date())
    }
    private func formatShortDate(_ iso: String) -> String {
        iso.count >= 10 ? String(iso.prefix(10)) : ""
    }
    private func formatShortTime(_ iso: String) -> String {
        guard iso.count >= 16 else { return currentTimeString() }
        return String(iso[iso.index(iso.startIndex, offsetBy: 11)..<iso.index(iso.startIndex, offsetBy: 16)])
    }
}

// MARK: - Ultra-Minimal Luxury ONE AI + Jarvis View

struct CompleteAIHubView: View {
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject var voiceEngine = EarthOneHumanVoiceEngine.shared
    @ObservedObject var micRecognizer = LibraryVoiceRecognizer.shared
    let palette: EarthOnePalette

    var body: some View {
        HStack(spacing: 0) {
            if hub.showSessionsSidebar {
                sessionsSidebar
                    .frame(width: 232)
                    .background(palette.surfaceElevated.opacity(0.6))
                Divider().overlay(palette.border.opacity(0.7))
            }

            VStack(spacing: 0) {
                minimalHeader
                Divider().overlay(palette.border.opacity(0.55))

                if hub.activeWorkspace == .chat {
                    chatStage
                } else {
                    jarvisStage
                }
            }
        }
        .background(palette.canvas)
        .sheet(isPresented: $hub.showStudioSheet) {
            studioSheet
        }
    }

    // MARK: - Minimalist Apple-Editorial Header (Only 2 Icons + 1 Clean Pill)

    private var minimalHeader: some View {
        HStack(spacing: 14) {
            Button {
                withAnimation(.easeInOut(duration: 0.2)) {
                    hub.showSessionsSidebar.toggle()
                }
            } label: {
                Image(systemName: "sidebar.left")
                    .font(.system(size: 13.5))
                    .foregroundStyle(palette.secondaryText)
                    .padding(7)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("历史记录")

            HStack(spacing: 7) {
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

            Spacer()

            // Calm 2-Mode Segmented Pill: 对话 | 贾维斯
            HStack(spacing: 2) {
                ForEach(AIHubWorkspaceTab.allCases) { tab in
                    let active = hub.activeWorkspace == tab
                    Button {
                        withAnimation(.easeInOut(duration: 0.18)) {
                            hub.activeWorkspace = tab
                            if tab == .jarvis { Task { await hub.fetchJarvisTasks() } }
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: tab.icon).font(.system(size: 11))
                            Text(tab.label).font(.system(size: 12, weight: active ? .semibold : .regular))
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 6)
                        .background(active ? palette.inkButton : Color.clear, in: Capsule())
                        .foregroundStyle(active ? palette.inkButtonText : palette.secondaryText)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(3)
            .background(palette.surfaceElevated, in: Capsule())
            .overlay(Capsule().stroke(palette.border.opacity(0.8), lineWidth: 0.8))

            Spacer()

            // Icon 1: Voice / Neural Read-Aloud Toggle
            Button {
                hub.voiceOutput.toggle()
                if !hub.voiceOutput { voiceEngine.stop() }
            } label: {
                Image(systemName: hub.voiceOutput ? "waveform.circle.fill" : "waveform")
                    .font(.system(size: 15))
                    .foregroundStyle(hub.voiceOutput ? palette.primaryText : palette.secondaryText)
                    .padding(7)
            }
            .buttonStyle(.plain)
            .help(hub.voiceOutput ? "自动真人语音播报已开启（点击关闭）" : "开启自动真人语音播报")

            // Icon 2: Single Unified Studio Menu (Memory / Files / Tools / Siri / Advanced)
            Button {
                hub.showStudioSheet = true
                Task {
                    await hub.fetchMemories()
                    await hub.fetchWorkspaceFiles()
                    await hub.fetchToolsAndHealth()
                }
            } label: {
                Image(systemName: "ellipsis.circle")
                    .font(.system(size: 15.5))
                    .foregroundStyle(palette.secondaryText)
                    .padding(7)
            }
            .buttonStyle(.plain)
            .help("记忆、文件、工具与 Siri 语音设置")
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 10)
    }

    // MARK: - Calm Left Sessions Sidebar (Hidden by Default)

    private var sessionsSidebar: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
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
            }
            .padding(14)

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 3) {
                    ForEach(hub.sessions) { s in
                        let active = hub.currentSessionId == s.id
                        HStack(spacing: 6) {
                            Button {
                                Task { await hub.openSession(s) }
                            } label: {
                                Text(s.title)
                                    .font(.system(size: 12.5, weight: active ? .medium : .regular))
                                    .foregroundStyle(palette.primaryText)
                                    .lineLimit(1)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)

                            Button {
                                Task { await hub.deleteSession(s.id) }
                            } label: {
                                Image(systemName: "trash")
                                    .font(.system(size: 10))
                                    .foregroundStyle(palette.secondaryText.opacity(0.6))
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(active ? palette.inkButton.opacity(0.08) : Color.clear, in: RoundedRectangle(cornerRadius: 8))
                    }
                }
                .padding(.horizontal, 10)
            }
        }
    }

    // MARK: - Mode 1: Calm Editorial Chat Stage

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
                    .onChange(of: hub.messages.count) { _ in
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

    private var emptyHeroStage: some View {
        VStack(spacing: 26) {
            Spacer()

            VStack(spacing: 10) {
                Text("ONE ·")
                    .font(.system(size: 34, weight: .light, design: .serif))
                    .foregroundStyle(palette.primaryText)
                Text("今天想一起思考、创作，还是交给贾维斯去办？")
                    .font(.system(size: 15))
                    .foregroundStyle(palette.secondaryText)
            }

            LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                ForEach(EarthOneAIHubStore.starterPrompts, id: \.self) { prompt in
                    Button {
                        Task { await hub.sendPrompt(prompt) }
                    } label: {
                        Text(prompt)
                            .font(.system(size: 13))
                            .foregroundStyle(palette.primaryText.opacity(0.88))
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 13)
                            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border.opacity(0.85), lineWidth: 0.8))
                    }
                    .buttonStyle(.plain)
                }
            }
            .frame(maxWidth: 660)

            Spacer()
        }
        .padding(.horizontal, 32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func messageRow(_ msg: AIHubChatMessage) -> some View {
        let isUser = msg.role == "user"
        let (thought, answer) = hub.splitThought(msg.content)

        return HStack(alignment: .top, spacing: 12) {
            if isUser { Spacer(minLength: 90) }

            VStack(alignment: isUser ? .trailing : .leading, spacing: 8) {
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

                if let note = msg.statusNote, answer.isEmpty {
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small)
                        Text(note).font(.system(size: 13)).foregroundStyle(palette.secondaryText)
                    }
                    .padding(.vertical, 6)
                } else {
                    Text(LocalizedStringKey(answer))
                        .font(.system(size: 14.5))
                        .lineSpacing(6)
                        .textSelection(.enabled)
                        .foregroundStyle(isUser ? palette.inkButtonText : palette.primaryText)
                        .padding(.horizontal, isUser ? 16 : 0)
                        .padding(.vertical, isUser ? 11 : 4)
                        .background(isUser ? palette.inkButton : Color.clear, in: RoundedRectangle(cornerRadius: 16))
                }

                if !isUser && !answer.isEmpty {
                    HStack(spacing: 14) {
                        Button { hub.speakMessage(msg) } label: {
                            Image(systemName: "speaker.wave.2")
                                .font(.system(size: 11.5))
                                .foregroundStyle(palette.secondaryText)
                        }
                        .buttonStyle(.plain)
                        .help("云端真人朗读")

                        Button { hub.copyMessage(msg) } label: {
                            Image(systemName: hub.copiedMessageId == msg.id ? "checkmark" : "doc.on.doc")
                                .font(.system(size: 11.5))
                                .foregroundStyle(palette.secondaryText)
                        }
                        .buttonStyle(.plain)
                        .help("复制")
                    }
                    .padding(.top, 2)
                }
            }

            if !isUser { Spacer(minLength: 40) }
        }
    }

    private var minimalChatComposer: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !hub.pendingAttachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(hub.pendingAttachments) { att in
                            HStack(spacing: 6) {
                                if let thumb = att.thumbnail {
                                    Image(nsImage: thumb).resizable().scaledToFill()
                                        .frame(width: 26, height: 26).clipShape(RoundedRectangle(cornerRadius: 5))
                                }
                                Text(att.filename).font(.system(size: 11)).lineLimit(1).frame(maxWidth: 100)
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

            HStack(spacing: 10) {
                Button { hub.pickImagesForAttachment() } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(palette.secondaryText)
                        .frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)
                .help("添加图片")

                TextField("输入任何问题，或按 ⌥ Space 随时语音呼出...", text: $hub.promptInput)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14.5))
                    .onSubmit { Task { await hub.sendPrompt() } }

                Button { hub.toggleVoiceDictation() } label: {
                    Image(systemName: micRecognizer.isListening ? "waveform.circle.fill" : "mic")
                        .font(.system(size: 15))
                        .foregroundStyle(micRecognizer.isListening ? .red : palette.secondaryText)
                        .frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)
                .help("语音输入")

                Button { Task { await hub.sendPrompt() } } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 13.5, weight: .bold))
                        .frame(width: 32, height: 32)
                        .background(palette.inkButton, in: Circle())
                        .foregroundStyle(palette.inkButtonText)
                }
                .buttonStyle(.plain)
                .disabled(hub.isLoading || (hub.promptInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && hub.pendingAttachments.isEmpty))
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 22))
            .overlay(RoundedRectangle(cornerRadius: 22).stroke(palette.border, lineWidth: 1))
        }
        .padding(.horizontal, 36)
        .padding(.bottom, 22)
        .padding(.top, 8)
        .frame(maxWidth: 780)
        .frame(maxWidth: .infinity)
    }

    // MARK: - Mode 2: Jarvis Level-4 Autonomous Computer-Use Stage

    private var jarvisStage: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    // Calm Jarvis Header Status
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
                            ForEach(JarvisSpeedMode.allCases) { s in
                                Text(s.label).tag(s)
                            }
                        }
                        .pickerStyle(.segmented)
                        .frame(width: 168)
                        .controlSize(.small)
                    }

                    // Pending High-Risk Safety Confirmation Banner
                    if let confirmText = hub.jarvisPendingConfirmText {
                        VStack(alignment: .leading, spacing: 10) {
                            Label("需要你的安全确认", systemImage: "exclamationmark.shield.fill")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(.orange)
                            Text(confirmText)
                                .font(.system(size: 13))
                                .foregroundStyle(palette.primaryText)
                            HStack(spacing: 10) {
                                Button("批准执行") { Task { await hub.confirmJarvisAction(approved: true) } }
                                    .buttonStyle(.borderedProminent)
                                    .controlSize(.small)
                                Button("拒绝拦截") { Task { await hub.confirmJarvisAction(approved: false) } }
                                    .buttonStyle(.bordered)
                                    .controlSize(.small)
                            }
                        }
                        .padding(16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.orange.opacity(0.08), in: RoundedRectangle(cornerRadius: 14))
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.orange.opacity(0.35), lineWidth: 1))
                    }

                    // Live Execution Timeline
                    if hub.jarvisEvents.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("交给贾维斯自动完成")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(palette.secondaryText)
                            ForEach(EarthOneAIHubStore.jarvisStarterGoals, id: \.self) { g in
                                Button { hub.startJarvisGoal(g) } label: {
                                    HStack {
                                        Text(g).font(.system(size: 13)).foregroundStyle(palette.primaryText)
                                        Spacer()
                                        Image(systemName: "arrow.up.right").font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                                    }
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 11)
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
                                        .frame(width: 7, height: 7)
                                        .padding(.top, 6)
                                    VStack(alignment: .leading, spacing: 3) {
                                        HStack(spacing: 6) {
                                            Text(ev.title).font(.system(size: 12, weight: .semibold)).foregroundStyle(palette.primaryText)
                                            Text(ev.timestamp).font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                                        }
                                        Text(ev.detail)
                                            .font(.system(size: 13))
                                            .foregroundStyle(palette.primaryText.opacity(0.88))
                                            .textSelection(.enabled)
                                    }
                                }
                                .padding(12)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 11))
                                .overlay(RoundedRectangle(cornerRadius: 11).stroke(palette.border.opacity(0.75), lineWidth: 0.7))
                            }
                        }
                    }

                    // Mid-Flight Steer / Cancel Bar while running
                    if hub.jarvisIsRunning {
                        HStack(spacing: 8) {
                            TextField("执行中随时插话纠偏...", text: $hub.jarvisSteerInput)
                                .textFieldStyle(.roundedBorder)
                                .font(.system(size: 12.5))
                                .onSubmit { Task { await hub.steerJarvisTask() } }
                            Button("纠偏") { Task { await hub.steerJarvisTask() } }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                            Button("停止") { Task { await hub.cancelJarvisTask() } }
                                .buttonStyle(.bordered)
                                .tint(.red)
                                .controlSize(.small)
                        }
                    }

                    // Recent Durable Tasks
                    if !hub.jarvisTasks.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("最近任务记录")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(palette.secondaryText)
                            ForEach(hub.jarvisTasks.prefix(8)) { t in
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(t.goal).font(.system(size: 12.5, weight: .medium)).lineLimit(1)
                                        if !t.summary.isEmpty {
                                            Text(t.summary).font(.system(size: 11)).foregroundStyle(palette.secondaryText).lineLimit(1)
                                        }
                                    }
                                    Spacer()
                                    Text(t.status).font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 8)
                                .background(palette.surfaceElevated.opacity(0.6), in: RoundedRectangle(cornerRadius: 9))
                            }
                        }
                        .padding(.top, 8)
                    }
                }
                .padding(.horizontal, 36)
                .padding(.vertical, 26)
                .frame(maxWidth: 780)
                .frame(maxWidth: .infinity)
            }

            // Minimal Jarvis Goal Composer
            HStack(spacing: 10) {
                TextField("告诉贾维斯你想让电脑自动完成的任务...", text: $hub.jarvisGoalInput)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14.5))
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
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 22))
            .overlay(RoundedRectangle(cornerRadius: 22).stroke(palette.border, lineWidth: 1))
            .padding(.horizontal, 36)
            .padding(.bottom, 22)
            .padding(.top, 8)
            .frame(maxWidth: 780)
            .frame(maxWidth: .infinity)
        }
    }

    // MARK: - Unified Studio Sheet (Cleanly Hides All Advanced Capabilities)

    private var studioSheet: some View {
        VStack(spacing: 0) {
            HStack {
                Text("ONE AI 工作室")
                    .font(.system(size: 15, weight: .semibold))
                Spacer()
                Button("完成") { hub.showStudioSheet = false }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 14)

            Picker("面板", selection: $hub.studioTab) {
                ForEach(AIHubStudioPanelTab.allCases) { t in
                    Text(t.label).tag(t)
                }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 20)
            .padding(.bottom, 12)

            Divider()

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    switch hub.studioTab {
                    case .siri: siriAndVoiceTab
                    case .memory: memoryTab
                    case .files: filesTab
                    case .tools: toolsTab
                    case .advanced: advancedTab
                    }
                }
                .padding(20)
            }
        }
        .frame(width: 600, height: 500)
    }

    private var siriAndVoiceTab: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                Text("新一代 Apple Siri 与快捷指令接入")
                    .font(.system(size: 14, weight: .semibold))
                Text("接入后，你随时对 Mac 喊「嘿 Siri，问 EARTH ONE」，或随时按下全局快捷键 ⌥ Option + Space，即可直接对话 ONE AI 或唤起贾维斯自动办事。")
                    .font(.system(size: 12.5))
                    .foregroundStyle(.secondary)
                HStack(spacing: 10) {
                    Button {
                        hub.openSignedSiriShortcut()
                    } label: {
                        Label("一键导入 Siri 快捷指令", systemImage: "waveform.badge.plus")
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.regular)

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
                Text("云端真人神经网络音色（Gemini 2.5 Studio / Neural）")
                    .font(.system(size: 14, weight: .semibold))
                Picker("音色", selection: Binding(
                    get: { voiceEngine.selectedVoiceGender },
                    set: { voiceEngine.selectedVoiceGender = $0 }
                )) {
                    Text("温柔女声").tag("female")
                    Text("磁性男声").tag("male")
                    Text("自动").tag("auto")
                }
                .pickerStyle(.segmented)
                .frame(width: 240)

                HStack(spacing: 10) {
                    Button {
                        voiceEngine.testVoice(languageCode: "zh", rate: 0.48, apiOrigin: hub.baseURL, authToken: hub.authToken)
                    } label: {
                        Label("试听云端真人声", systemImage: "speaker.wave.2.fill")
                    }
                    .buttonStyle(.bordered)

                    Button("停止试听") { voiceEngine.stop() }
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    private var memoryTab: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Picker("分类", selection: $hub.newMemoryCategory) {
                    ForEach(EarthOneAIHubStore.memoryCategories, id: \.id) { c in Text(c.label).tag(c.id) }
                }
                .frame(width: 90)
                TextField("记下你的长期偏好或背景...", text: $hub.newMemoryText)
                    .textFieldStyle(.roundedBorder)
                Button("写入") { Task { await hub.addMemory() } }
                    .buttonStyle(.borderedProminent)
            }
            ForEach(hub.memories) { mem in
                HStack {
                    Text(mem.category.uppercased()).font(.system(size: 9.5, weight: .bold)).padding(.horizontal, 6).padding(.vertical, 2).background(Color.secondary.opacity(0.15), in: Capsule())
                    Text(mem.summary).font(.system(size: 12.5))
                    Spacer()
                    Button { Task { await hub.deleteMemory(mem.id) } } label: { Image(systemName: "trash").font(.system(size: 11)) }.buttonStyle(.plain)
                }
                .padding(8)
                .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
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
                    .padding(8)
                    .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                }
            }
        }
    }

    private var toolsTab: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("云端可用工具：\(hub.toolsAvailableCount) / \(hub.toolsTotalCount) · \(hub.runtimeHealthSummary)")
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(.secondary)
            ForEach(hub.toolsCatalog.prefix(30)) { t in
                HStack(alignment: .top, spacing: 8) {
                    Circle().fill(t.available ? Color.green : Color.gray).frame(width: 7, height: 7).padding(.top, 5)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(t.name).font(.system(size: 12.5, weight: .semibold))
                        if !t.description.isEmpty {
                            Text(t.description).font(.system(size: 11.5)).foregroundStyle(.secondary)
                        }
                    }
                }
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
            }
        }
    }

    private var advancedTab: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("当前套餐：\(hub.quota.tier.uppercased()) · 今日已用 \(hub.quota.requestsToday)/\(hub.quota.dailyRequestLimit) 次")
                    .font(.system(size: 12.5))
                Spacer()
            }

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
                        if !hub.configStatusBanner.isEmpty {
                            Text(hub.configStatusBanner).font(.system(size: 11.5)).foregroundStyle(.green)
                        }
                    }
                }
            }
        }
    }
}
