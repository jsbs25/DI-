import Foundation
import Combine

// MARK: - EARTH ONE Native Local Ollama Offline LLM Client (Zero WebKit, Zero Paid API)
// Automatically detects local Ollama on 127.0.0.1:11434, prioritizes qwen3, and provides
// seamless offline fallback when the cloud server is unreachable.

private actor OllamaSerialGate {
    private var busy = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func acquire() async {
        if !busy {
            busy = true
            return
        }
        await withCheckedContinuation { cont in
            waiters.append(cont)
        }
    }

    func release() {
        if waiters.isEmpty {
            busy = false
        } else {
            let next = waiters.removeFirst()
            next.resume()
        }
    }
}

@MainActor
final class EarthOneOllamaClient: ObservableObject {
    static let shared = EarthOneOllamaClient()
    private static let serialGate = OllamaSerialGate()

    private let preferKey = "earth_one_prefer_local_ollama_v1"
    private let selectedModelKey = "earth_one_ollama_selected_model_v1"

    @Published var isAvailable: Bool = false
    @Published var isProbing: Bool = false
    @Published var installedModels: [String] = []
    @Published var selectedModel: String {
        didSet { UserDefaults.standard.set(selectedModel, forKey: selectedModelKey) }
    }
    @Published var preferLocalOllama: Bool {
        didSet { UserDefaults.standard.set(preferLocalOllama, forKey: preferKey) }
    }
    @Published var statusSummary: String = "尚未检测本机 Ollama 服务"
    @Published var lastCheckedAt: Date? = nil

    private init() {
        self.preferLocalOllama = UserDefaults.standard.bool(forKey: preferKey)
        self.selectedModel = UserDefaults.standard.string(forKey: selectedModelKey) ?? ""
    }

    nonisolated static func endpointURL(path: String, host: String = "127.0.0.1", port: Int = 11434) -> URL? {
        var components = URLComponents()
        components.scheme = "http"
        components.host = host
        components.port = port
        components.path = path.hasPrefix("/") ? path : "/\(path)"
        return components.url
    }

    nonisolated static func selectPreferredModel(from models: [String]) -> String? {
        let cleaned = models.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        guard !cleaned.isEmpty else { return nil }
        let priorityPrefixes = ["qwen3", "qwen2.5", "qwen2", "deepseek-r1", "llama3", "gemma3", "gemma2"]
        for prefix in priorityPrefixes {
            if let hit = cleaned.first(where: { $0.lowercased().hasPrefix(prefix) }) {
                return hit
            }
        }
        return cleaned.first
    }

    @discardableResult
    func probeInstalledModels(timeout: TimeInterval = 1.2) async -> Bool {
        guard let url = Self.endpointURL(path: "/api/tags") else { return false }
        isProbing = true
        defer {
            isProbing = false
            lastCheckedAt = Date()
        }

        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.timeoutInterval = timeout

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rawModels = json["models"] as? [[String: Any]] else {
                isAvailable = false
                installedModels = []
                statusSummary = "本机 11434 端口无有效 Ollama 响应"
                return false
            }

            let names = rawModels.compactMap { $0["name"] as? String }
            installedModels = names
            isAvailable = !names.isEmpty

            if names.isEmpty {
                statusSummary = "Ollama 服务已运行，但尚未拉取本地模型（可运行 ollama pull qwen3）"
                return false
            }

            if selectedModel.isEmpty || !names.contains(selectedModel) {
                selectedModel = Self.selectPreferredModel(from: names) ?? names[0]
            }
            statusSummary = "已连接本机 Ollama · \(names.count) 个模型就绪（当前：\(selectedModel)）"
            return true
        } catch {
            isAvailable = false
            installedModels = []
            statusSummary = "未检测到本机 Ollama（127.0.0.1:11434 未启动，离线时启动后自动接管）"
            return false
        }
    }

    func chat(
        prompt: String,
        history: [[String: String]] = [],
        systemPrompt: String = "你是 EARTH ONE 本机离线智能助手，请用清晰、准确、自然的中文或用户提问语言直接作答。",
        modelOverride: String? = nil,
        timeout: TimeInterval = 45,
        disableThinking: Bool = false,
        numPredict: Int? = nil
    ) async -> (reply: String, model: String)? {
        if !isAvailable || selectedModel.isEmpty {
            let ok = await probeInstalledModels(timeout: 1.5)
            guard ok else { return nil }
        }

        let targetModel = (modelOverride?.isEmpty == false ? modelOverride! : selectedModel)
        guard !targetModel.isEmpty,
              let url = Self.endpointURL(path: "/api/chat") else { return nil }

        var payloadMessages: [[String: String]] = [["role": "system", "content": systemPrompt]]
        for item in history.suffix(8) {
            if let r = item["role"], let c = item["content"], !c.isEmpty, (r == "user" || r == "assistant") {
                payloadMessages.append(["role": r, "content": c])
            }
        }
        payloadMessages.append(["role": "user", "content": prompt])

        var body: [String: Any] = [
            "model": targetModel,
            "messages": payloadMessages,
            "stream": false,
            "keep_alive": "30m"
        ]
        if disableThinking && targetModel.lowercased().hasPrefix("qwen3") {
            body["think"] = false
        }
        if let maxTok = numPredict, maxTok > 0 {
            body["options"] = ["num_predict": maxTok, "temperature": 0.4]
        }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = max(timeout, 95)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        // Serialize Ollama GPU inference so concurrent callers never starve each other into timeout!
        await Self.serialGate.acquire()
        defer {
            Task { await Self.serialGate.release() }
        }

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let msg = json["message"] as? [String: Any],
                  let content = msg["content"] as? String else {
                return nil
            }
            let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return nil }
            return (trimmed, targetModel)
        } catch {
            return nil
        }
    }
}
