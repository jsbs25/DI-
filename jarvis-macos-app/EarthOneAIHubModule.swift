import SwiftUI
import AppKit

// MARK: - AI Hub Data Models (100% Parity with src/components/ai/AIHub.tsx)

struct AIHubModelOption: Identifiable, Hashable {
    let id: String
    let name: String
    let status: String
    let isDefault: Bool
    let isFree: Bool
}

struct AIHubChatMessage: Identifiable {
    let id: String
    let role: String // "user" | "assistant"
    let content: String
    let model: String
    let timestamp: String
    let tokens: Int?
}

// MARK: - AI Hub Store

@MainActor
final class EarthOneAIHubStore: ObservableObject {
    static let shared = EarthOneAIHubStore()

    let baseURL: String

    @Published var availableModels: [AIHubModelOption] = [
        AIHubModelOption(id: "deepseek-r1-open", name: "DeepSeek-R1 (开源深度推理)", status: "online", isDefault: true, isFree: true),
        AIHubModelOption(id: "qwen-2.5-open", name: "通义千问 Qwen 2.5", status: "online", isDefault: false, isFree: true),
        AIHubModelOption(id: "llama-3.3-open", name: "Meta Llama 3.3", status: "online", isDefault: false, isFree: true),
        AIHubModelOption(id: "custom", name: "本地 Ollama / 自定义接口", status: "custom", isDefault: false, isFree: true)
    ]
    @Published var selectedModel: String = "deepseek-r1-open"
    @Published var promptInput: String = ""
    @Published var isLoading: Bool = false
    @Published var voiceOutput: Bool = false
    @Published var showConfigDrawer: Bool = false
    @Published var customBaseUrl: String = UserDefaults.standard.string(forKey: "one_ai_custom_base") ?? "http://localhost:11434/v1" {
        didSet { UserDefaults.standard.set(customBaseUrl, forKey: "one_ai_custom_base") }
    }
    @Published var customModel: String = UserDefaults.standard.string(forKey: "one_ai_custom_model") ?? "llama3" {
        didSet { UserDefaults.standard.set(customModel, forKey: "one_ai_custom_model") }
    }
    @Published var customApiKey: String = ""
    @Published var expandedThoughts: Set<String> = []
    @Published var copiedMessageId: String? = nil
    @Published var totalRequestsStat: Int = 0
    @Published var messages: [AIHubChatMessage] = []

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

    func resetMessages(isInitial: Bool = false) {
        let welcome = isInitial
            ? """
            你好！我是 **EARTH ONE（地球计划）** 开放智能助理。

            已直连 **DeepSeek-R1 开源深度推理大模型** 及 **通义千问 Qwen 2.5 / Meta Llama 3.3** 等模型，免配置直连，也支持右上角一键切换本地 **Ollama / vLLM / OpenAI 兼容接口**。

            你可以直接在这里探索：
            • 跨学科深度探究：宇宙演化、地球科学、文明史与宏观哲学
            • 全栈软件工程：架构设计、代码编写与深度调试
            • 高保真多语种翻译与深度学术/文学创作
            """
            : "对话已重置。请问你想探索或探讨什么主题？"

        messages = [
            AIHubChatMessage(
                id: "msg_welcome_\(UUID().uuidString)",
                role: "assistant",
                content: welcome,
                model: "DeepSeek-R1 (开源深度推理)",
                timestamp: "刚刚",
                tokens: nil
            )
        ]
    }

    private func makeRequest(path: String, method: String = "GET", jsonBody: [String: Any]? = nil) -> URLRequest? {
        guard let url = URL(string: baseURL + path) else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 45
        if let token = UserDefaults.standard.string(forKey: "one_auth_token"), !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body = jsonBody {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        return req
    }

    func bootstrap() async {
        // 1. GET /api/ai/models
        if let req = makeRequest(path: "/api/ai/models"),
           let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let arr = json["models"] as? [[String: Any]], !arr.isEmpty {
            var parsed: [AIHubModelOption] = arr.compactMap { m in
                guard let id = m["id"] as? String, let name = m["name"] as? String else { return nil }
                return AIHubModelOption(
                    id: id,
                    name: name,
                    status: (m["status"] as? String) ?? "online",
                    isDefault: (m["isDefault"] as? Bool) ?? false,
                    isFree: (m["isFree"] as? Bool) ?? true
                )
            }
            if !parsed.contains(where: { $0.id == "custom" }) {
                parsed.append(AIHubModelOption(id: "custom", name: "本地 Ollama / 自定义接口", status: "custom", isDefault: false, isFree: true))
            }
            availableModels = parsed
            if let def = parsed.first(where: { $0.id == "deepseek-r1-open" }) ?? parsed.first(where: { $0.isDefault }) ?? parsed.first {
                selectedModel = def.id
            }
        }

        // 2. GET /api/ai/stats
        if let req = makeRequest(path: "/api/ai/stats"),
           let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let total = (json["totalRequests"] as? Int) ?? ((json["stats"] as? [String: Any])?["totalRequests"] as? Int) {
            totalRequestsStat = total
        }
    }

    func parseThoughtAndAnswer(_ content: String) -> (thought: String?, answer: String) {
        guard let regex = try? NSRegularExpression(pattern: "<think>([\\s\\S]*?)</think>", options: []),
              let match = regex.firstMatch(in: content, range: NSRange(content.startIndex..., in: content)),
              let rThought = Range(match.range(at: 1), in: content),
              let rFull = Range(match.range(at: 0), in: content) else {
            return (nil, content)
        }
        let thought = String(content[rThought]).trimmingCharacters(in: .whitespacesAndNewlines)
        var answer = content
        answer.removeSubrange(rFull)
        return (thought, answer.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    func toggleThought(_ id: String) {
        if expandedThoughts.contains(id) { expandedThoughts.remove(id) }
        else { expandedThoughts.insert(id) }
    }

    func copyMessage(_ msg: AIHubChatMessage) {
        let (_, cleanAnswer) = parseThoughtAndAnswer(msg.content)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(cleanAnswer, forType: .string)
        copiedMessageId = msg.id
        Task {
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            if copiedMessageId == msg.id { copiedMessageId = nil }
        }
    }

    func speakMessage(_ msg: AIHubChatMessage) {
        let (_, cleanAnswer) = parseThoughtAndAnswer(msg.content)
        EarthOneHumanVoiceEngine.shared.toggleSpeak(
            text: cleanAnswer,
            languageCode: "zh",
            rate: 0.48,
            apiOrigin: baseURL,
            authToken: UserDefaults.standard.string(forKey: "one_auth_token") ?? ""
        )
    }

    func toggleVoiceInput() {
        LibraryVoiceRecognizer.shared.startListening(localeIdentifier: "zh-CN") { [weak self] spoken in
            Task { @MainActor in
                guard let self else { return }
                await self.sendMessage(overrideText: spoken)
            }
        }
    }

    func regenerateLast() async {
        guard !isLoading,
              let lastUser = messages.last(where: { $0.role == "user" }) else { return }
        await sendMessage(overrideText: lastUser.content, appendUserBubble: false)
    }

    func sendMessage(overrideText: String? = nil, appendUserBubble: Bool = true) async {
        let text = (overrideText ?? promptInput).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !isLoading else { return }
        if overrideText == nil { promptInput = "" }

        let fmt = DateFormatter()
        fmt.dateFormat = "HH:mm"
        let nowStr = fmt.string(from: Date())

        if appendUserBubble {
            messages.append(AIHubChatMessage(
                id: "user_\(UUID().uuidString)",
                role: "user",
                content: text,
                model: "",
                timestamp: nowStr,
                tokens: nil
            ))
        }

        isLoading = true
        defer { isLoading = false }

        var payload: [String: Any] = [
            "prompt": text,
            "modelId": selectedModel,
            "mode": "general"
        ]
        if selectedModel == "custom" || !customApiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            payload["apiKey"] = customApiKey.trimmingCharacters(in: .whitespacesAndNewlines)
            payload["baseUrl"] = customBaseUrl.trimmingCharacters(in: .whitespacesAndNewlines)
            payload["customModel"] = customModel.trimmingCharacters(in: .whitespacesAndNewlines)
        }

        if let req = makeRequest(path: "/api/ai/chat", method: "POST", jsonBody: payload),
           let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let reply = ((json["success"] as? Bool) == true ? (json["reply"] as? String) : nil)
                ?? (json["reply"] as? String)
                ?? (json["content"] as? String)
                ?? (json["error"] as? String)
                ?? "地球计划 AI 服务已完成思考与响应。"
            let usedModel = (json["model"] as? String) ?? availableModels.first(where: { $0.id == selectedModel })?.name ?? selectedModel
            let tokens = json["tokens"] as? Int

            let aiMsg = AIHubChatMessage(
                id: "ai_\(UUID().uuidString)",
                role: "assistant",
                content: reply,
                model: usedModel,
                timestamp: fmt.string(from: Date()),
                tokens: tokens
            )
            messages.append(aiMsg)
            totalRequestsStat += 1

            if voiceOutput {
                speakMessage(aiMsg)
            }
        } else {
            messages.append(AIHubChatMessage(
                id: "ai_err_\(UUID().uuidString)",
                role: "assistant",
                content: "与地球计划智能节点的网络连接受阻，请检查网络或登录后重试。",
                model: selectedModel,
                timestamp: fmt.string(from: Date()),
                tokens: nil
            ))
        }
    }
}

// MARK: - Complete Native AI Hub View (Warm-Ivory Editorial ONE · Aesthetic + 100% AIHub.tsx Parity)

struct CompleteAIHubView: View {
    @ObservedObject var hub: EarthOneAIHubStore
    let palette: EarthOnePalette
    @ObservedObject private var voice = EarthOneHumanVoiceEngine.shared

    var body: some View {
        VStack(spacing: 0) {
            // 1. Editorial Header Toolbar
            HStack(spacing: 12) {
                HStack(spacing: 9) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .fill(palette.inkButton)
                            .frame(width: 32, height: 32)
                        Image(systemName: "sparkles")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(palette.inkButtonText)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 7) {
                            Text("AI 中心")
                                .font(.system(size: 15, weight: .semibold, design: .serif))
                                .foregroundStyle(palette.primaryText)
                            HStack(spacing: 4) {
                                Circle().fill(Color.green).frame(width: 6, height: 6)
                                Text("开源直连 · 免配置")
                                    .font(.system(size: 10, weight: .medium))
                                    .foregroundStyle(palette.secondaryText)
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 2.5)
                            .background(palette.surfaceElevated)
                            .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                            .clipShape(Capsule())
                        }
                    }
                }

                Spacer()

                // Model Selector
                Picker("模型", selection: $hub.selectedModel) {
                    ForEach(hub.availableModels) { m in
                        Text((m.isFree ? "⚡ " : "") + m.name).tag(m.id)
                    }
                }
                .pickerStyle(.menu)
                .frame(maxWidth: 230)
                .controlSize(.small)

                // Voice Output Toggle
                Button {
                    hub.voiceOutput.toggle()
                    if !hub.voiceOutput { voice.stop() }
                } label: {
                    Image(systemName: hub.voiceOutput ? "speaker.wave.2.fill" : "speaker.slash")
                        .font(.system(size: 12.5))
                        .foregroundStyle(hub.voiceOutput ? palette.inkButtonText : palette.primaryText)
                        .frame(width: 30, height: 30)
                        .background(hub.voiceOutput ? palette.inkButton : palette.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)
                .help(hub.voiceOutput ? "已开启语音自动朗读回复" : "开启语音自动朗读回复")

                // Custom Provider / Ollama Drawer Toggle
                Button {
                    hub.showConfigDrawer.toggle()
                } label: {
                    Image(systemName: "slider.horizontal.3")
                        .font(.system(size: 12.5))
                        .foregroundStyle(hub.showConfigDrawer ? palette.inkButtonText : palette.primaryText)
                        .frame(width: 30, height: 30)
                        .background(hub.showConfigDrawer ? palette.inkButton : palette.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)
                .help("配置本地 Ollama 或自定义 OpenAI 兼容模型")

                // Clear Chat
                Button {
                    hub.resetMessages(isInitial: false)
                } label: {
                    Image(systemName: "arrow.counterclockwise")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.secondaryText)
                        .frame(width: 30, height: 30)
                        .background(palette.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)
                .help("清空当前对话")
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 12)
            .background(palette.canvas)

            Divider()

            // 2. Custom Provider / Local Ollama Config Drawer
            if hub.showConfigDrawer {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Label("接入本地 Ollama 或自定义 OpenAI 兼容接口（vLLM / DeepSeek / OpenAI）", systemImage: "cpu")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(palette.primaryText)
                        Spacer()
                        Button("收起") { hub.showConfigDrawer = false }
                            .font(.system(size: 11))
                            .buttonStyle(.plain)
                            .foregroundStyle(palette.secondaryText)
                    }
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Base URL").font(.system(size: 10, design: .monospaced)).foregroundStyle(palette.secondaryText)
                            TextField("http://localhost:11434/v1", text: $hub.customBaseUrl)
                                .textFieldStyle(.roundedBorder)
                                .font(.system(size: 11.5, design: .monospaced))
                        }
                        VStack(alignment: .leading, spacing: 3) {
                            Text("模型名称").font(.system(size: 10, design: .monospaced)).foregroundStyle(palette.secondaryText)
                            TextField("llama3 / deepseek-r1", text: $hub.customModel)
                                .textFieldStyle(.roundedBorder)
                                .font(.system(size: 11.5, design: .monospaced))
                        }
                        VStack(alignment: .leading, spacing: 3) {
                            Text("API Key（本地 Ollama 可留空）").font(.system(size: 10)).foregroundStyle(palette.secondaryText)
                            SecureField("sk-...（选填）", text: $hub.customApiKey)
                                .textFieldStyle(.roundedBorder)
                                .font(.system(size: 11.5))
                        }
                    }
                    HStack {
                        Text("提示：本机运行 ollama serve 后将模型切换到「本地 Ollama / 自定义接口」即可离线对话。")
                            .font(.system(size: 10.5))
                            .foregroundStyle(palette.secondaryText)
                        Spacer()
                        Button("启用自定义接口") {
                            hub.selectedModel = "custom"
                            hub.showConfigDrawer = false
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                    }
                }
                .padding(.horizontal, 24)
                .padding(.vertical, 12)
                .background(palette.surfaceElevated)
                Divider()
            }

            // 3. Conversation Stream
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    ForEach(hub.messages) { msg in
                        aiMessageCard(msg)
                    }

                    if hub.isLoading {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.small)
                            Text("正在深度思考与推理…")
                                .font(.system(size: 12))
                                .foregroundStyle(palette.secondaryText)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(palette.surfaceElevated)
                        .clipShape(Capsule())
                    }

                    // Starter Topic Cards (when only welcome message is present)
                    if hub.messages.count <= 1 && !hub.isLoading {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("推荐探索话题")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(palette.secondaryText)
                                .padding(.top, 8)
                            ForEach(EarthOneAIHubStore.starterChips, id: \.self) { chip in
                                Button {
                                    Task { await hub.sendMessage(overrideText: chip) }
                                } label: {
                                    HStack {
                                        Text(chip)
                                            .font(.system(size: 12.5))
                                            .foregroundStyle(palette.primaryText)
                                        Spacer()
                                        Image(systemName: "arrow.up.right")
                                            .font(.system(size: 10.5))
                                            .foregroundStyle(palette.secondaryText)
                                    }
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 10)
                                    .background(palette.surfaceElevated)
                                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 1))
                                    .clipShape(RoundedRectangle(cornerRadius: 12))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .frame(maxWidth: 820, alignment: .leading)
                .padding(.horizontal, 28)
                .padding(.vertical, 22)
                .frame(maxWidth: .infinity)
            }
            .background(palette.canvas)

            Divider()

            // 4. Bottom Voice + Multi-Line Composer
            VStack(spacing: 6) {
                LibraryVoiceBarView(
                    text: $hub.promptInput,
                    placeholder: "向 EARTH ONE AI 提问，或点击左侧麦克风直接语音对话…",
                    isBusy: hub.isLoading,
                    themeInk: palette.primaryText,
                    themeMuted: palette.secondaryText,
                    onVoiceTap: { hub.toggleVoiceInput() },
                    onSend: { Task { await hub.sendMessage() } }
                )
                .frame(maxWidth: 820)
            }
            .padding(.horizontal, 28)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity)
            .background(palette.surfaceElevated)
        }
    }

    @ViewBuilder
    private func aiMessageCard(_ msg: AIHubChatMessage) -> some View {
        let parsed = hub.parseThoughtAndAnswer(msg.content)
        let isUser = msg.role == "user"

        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(isUser ? "你" : "EARTH ONE AI")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(isUser ? palette.secondaryText : palette.primaryText)
                if !msg.model.isEmpty {
                    Text(msg.model)
                        .font(.system(size: 10, weight: .medium))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(palette.primaryText.opacity(0.06))
                        .clipShape(Capsule())
                        .foregroundStyle(palette.secondaryText)
                }
                if let tk = msg.tokens {
                    Text("\(tk) tokens")
                        .font(.system(size: 9.5, design: .monospaced))
                        .foregroundStyle(palette.secondaryText.opacity(0.8))
                }
                Spacer()
                Text(msg.timestamp)
                    .font(.system(size: 10))
                    .foregroundStyle(palette.secondaryText.opacity(0.75))
            }

            // Collapsible DeepSeek-R1 <think>...</think> Block
            if let thought = parsed.thought, !thought.isEmpty {
                let isExpanded = hub.expandedThoughts.contains(msg.id)
                VStack(alignment: .leading, spacing: 6) {
                    Button {
                        hub.toggleThought(msg.id)
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: isExpanded ? "chevron.down" : "chevron.right")
                                .font(.system(size: 9.5, weight: .semibold))
                            Text("深度思考过程（\(thought.count) 字）")
                                .font(.system(size: 11, weight: .medium))
                        }
                        .foregroundStyle(palette.secondaryText)
                    }
                    .buttonStyle(.plain)

                    if isExpanded {
                        Text(thought)
                            .font(.system(size: 11.5, design: .monospaced))
                            .lineSpacing(3.5)
                            .foregroundStyle(palette.secondaryText)
                            .textSelection(.enabled)
                            .padding(.top, 2)
                    }
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.primaryText.opacity(0.04))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 8))
            }

            Text(parsed.answer)
                .font(.system(size: 13.5))
                .lineSpacing(5)
                .foregroundStyle(palette.primaryText)
                .textSelection(.enabled)

            if !isUser {
                HStack(spacing: 12) {
                    Button {
                        hub.speakMessage(msg)
                    } label: {
                        Label(voice.isSpeaking ? "停止朗读" : "朗读", systemImage: voice.isSpeaking ? "stop.fill" : "speaker.wave.2")
                            .font(.system(size: 10.5))
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(palette.secondaryText)

                    Button {
                        hub.copyMessage(msg)
                    } label: {
                        Label(hub.copiedMessageId == msg.id ? "已复制" : "复制", systemImage: hub.copiedMessageId == msg.id ? "checkmark" : "doc.on.doc")
                            .font(.system(size: 10.5))
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(palette.secondaryText)

                    if msg.id == hub.messages.last?.id && hub.messages.count > 1 {
                        Button {
                            Task { await hub.regenerateLast() }
                        } label: {
                            Label("重新生成", systemImage: "arrow.clockwise")
                                .font(.system(size: 10.5))
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(palette.secondaryText)
                    }
                }
                .padding(.top, 2)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(isUser ? palette.canvas : palette.surfaceElevated)
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(palette.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}
