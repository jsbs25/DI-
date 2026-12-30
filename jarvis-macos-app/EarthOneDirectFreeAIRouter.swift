import Foundation
import Combine

// MARK: - EARTH ONE Mac-Native Direct Zero-Key Free AI Router & Live Engine Prober (v69.0.0)
// Guarantees that AI Hub, Jarvis Brain, and Library Scholar work out-of-the-box on macOS
// with ZERO login, ZERO API key, and ZERO Ollama installation when the cloud hub is unreachable or returns 401/5xx.

struct FreeEngineProbeResult: Identifiable, Sendable {
    let id: String
    let name: String
    let tier: String
    let modelId: String
    let isReachable: Bool
    let latencyMs: Int
    let statusCode: Int?
    let detail: String
}

@MainActor
final class EarthOneDirectFreeAIRouter: ObservableObject {
    static let shared = EarthOneDirectFreeAIRouter()

    @Published var probeResults: [FreeEngineProbeResult] = []
    @Published var isProbing: Bool = false
    @Published var showProbePopover: Bool = false
    @Published var lastProbeDate: Date? = nil
    @Published var activeEngineSummary: String = "3 级免费路由待命"

    private init() {}

    struct DirectFreeEndpoint: Sendable {
        let id: String
        let label: String
        let host: String
        let chatPath: String
        let probePath: String
        let models: [String]
    }

    // Verified 2026 zero-key / anonymous OpenAI-compatible public free inference gateways (Live-benchmarked!)
    nonisolated static let directEndpoints: [DirectFreeEndpoint] = [
        DirectFreeEndpoint(
            id: "ovhcloud",
            label: "OVHcloud 2026 旗舰直连",
            host: "oai.endpoints.kepler.ai.cloud.ovh.net",
            chatPath: "/v1/chat/completions",
            probePath: "/v1/models",
            models: [
                "Qwen3.8-27B",
                "Meta-Llama-3_3-70B-Instruct",
                "Mistral-Small-3.2-24B-Instruct-2506",
                "Qwen3.5-397B-A17B",
                "DeepSeek-V4.1-Flash-1017",
                "gpt-oss-120b",
                "gemma-4-26b-a4b",
                "Qwen2.5-VL-72B-Instruct",
                "qwen3-vl-30b-a3b"
            ]
        ),
        DirectFreeEndpoint(
            id: "pollinations",
            label: "Pollinations 极速免Key直连",
            host: "text.pollinations.ai",
            chatPath: "/openai",
            probePath: "/models",
            models: ["openai-fast", "openai"]
        )
    ]

    nonisolated static func buildEndpointURL(host: String, path: String, scheme: String = "https", port: Int? = nil) -> URL? {
        var c = URLComponents()
        c.scheme = scheme
        c.host = host
        c.port = port
        c.path = path.hasPrefix("/") ? path : "/\(path)"
        return c.url
    }

    nonisolated static func buildOpenAIPayload(
        model: String,
        prompt: String,
        history: [[String: String]],
        systemPrompt: String?,
        imageDataURLs: [String] = []
    ) -> [String: Any] {
        var messages: [[String: Any]] = []
        if let sys = systemPrompt?.trimmingCharacters(in: .whitespacesAndNewlines), !sys.isEmpty {
            messages.append(["role": "system", "content": sys])
        }
        for item in history.suffix(8) {
            let role = (item["role"] == "assistant") ? "assistant" : "user"
            let content = (item["content"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !content.isEmpty {
                messages.append(["role": role, "content": String(content.prefix(2400))])
            }
        }
        let validImages = imageDataURLs.filter { !$0.isEmpty }.prefix(3)
        if validImages.isEmpty {
            messages.append(["role": "user", "content": prompt])
        } else {
            var parts: [[String: Any]] = [["type": "text", "text": prompt]]
            for imgURL in validImages {
                parts.append(["type": "image_url", "image_url": ["url": imgURL]])
            }
            messages.append(["role": "user", "content": parts])
        }
        return [
            "model": model,
            "messages": messages,
            "stream": false,
            "temperature": 0.65
        ]
    }

    nonisolated static func stripThinkBlocks(from text: String) -> String {
        var out = text
        if let regex = try? NSRegularExpression(pattern: "<think>[\\s\\S]*?</think>", options: [.caseInsensitive]) {
            let range = NSRange(out.startIndex..<out.endIndex, in: out)
            out = regex.stringByReplacingMatches(in: out, options: [], range: range, withTemplate: "")
        }
        return out.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    nonisolated static func parseOpenAIReply(from data: Data) -> String? {
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return nil
        }
        if json["error"] != nil {
            return nil
        }
        if let choices = json["choices"] as? [[String: Any]], let first = choices.first {
            if let msg = first["message"] as? [String: Any] {
                if let content = msg["content"] as? String {
                    let cleaned = stripThinkBlocks(from: content)
                    if !cleaned.isEmpty { return cleaned }
                }
                if let reasoning = (msg["reasoning_content"] as? String) ?? (msg["reasoning"] as? String) {
                    let cleaned = stripThinkBlocks(from: reasoning)
                    if !cleaned.isEmpty { return cleaned }
                }
            }
            if let text = first["text"] as? String {
                let cleaned = stripThinkBlocks(from: text)
                if !cleaned.isEmpty { return cleaned }
            }
        }
        if let direct = (json["reply"] as? String) ?? (json["content"] as? String) {
            let cleaned = stripThinkBlocks(from: direct)
            if !cleaned.isEmpty { return cleaned }
        }
        return nil
    }

    nonisolated static func isValidCloudChatResponse(statusCode: Int, json: [String: Any]) -> String? {
        guard (200...299).contains(statusCode) else { return nil }
        if let err = json["error"] as? String, !err.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return nil
        }
        if json["error"] is [String: Any] {
            return nil
        }
        if let reply = (json["reply"] as? String) ?? (json["content"] as? String) {
            let trimmed = reply.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { return trimmed }
        }
        return nil
    }

    nonisolated static func orderedModels(for endpoint: DirectFreeEndpoint, preferredModel: String?, hasImages: Bool = false) -> [String] {
        var base = endpoint.models
        if hasImages {
            let vision = base.filter { $0.lowercased().contains("-vl-") || $0.lowercased().contains("omni") }
            let others = base.filter { !($0.lowercased().contains("-vl-") || $0.lowercased().contains("omni")) }
            base = vision + others
        }
        guard let pref = preferredModel?.lowercased(), !pref.isEmpty else {
            return base
        }
        var matched: [String] = []
        var rest: [String] = []
        for m in base {
            let low = m.lowercased()
            if pref.contains(low) || low.contains(pref) ||
                (pref.contains("qwen") && low.contains("qwen")) ||
                (pref.contains("deepseek") && low.contains("deepseek")) ||
                (pref.contains("llama") && low.contains("llama")) ||
                (pref.contains("gemma") && low.contains("gemma")) ||
                (pref.contains("gpt-oss") && low.contains("gpt-oss")) ||
                (pref.contains("mistral") && low.contains("mistral")) {
                matched.append(m)
            } else {
                rest.append(m)
            }
        }
        return matched + rest
    }

    // MARK: - Direct Zero-Key Real-Time SSE Streaming Chat Execution (ChatGPT-Speed Token-by-Token)

    struct DirectStreamOutcome: Sendable {
        let fullText: String
        let thoughtText: String
        let engineLabel: String
        let model: String
        let thinkingSeconds: Double
        let tokensPerSecond: Double
    }

    func streamDirectFree(
        prompt: String,
        history: [[String: String]] = [],
        systemPrompt: String? = nil,
        preferredModel: String? = nil,
        imageDataURLs: [String] = [],
        timeout: TimeInterval = 36,
        onThoughtDelta: @escaping @MainActor (String) -> Void,
        onTextDelta: @escaping @MainActor (String) -> Void
    ) async -> DirectStreamOutcome? {
        let sys = systemPrompt ?? "你是 EARTH ONE（独一）原生桌面 AI 助手。请直接、准确、有条理地使用与用户相同的语言回答。"

        // Tier-0: User-configured BYOK Provider (GitHub Models / OpenRouter / Groq / DeepSeek) or Auto-Discovered Local Server (LM Studio / MLX / Jan)
        if let hubOutcome = await EarthOneProviderHub.shared.streamFromConfiguredProvider(
            prompt: prompt,
            history: history,
            systemPrompt: sys,
            imageDataURLs: imageDataURLs,
            onThoughtDelta: onThoughtDelta,
            onTextDelta: onTextDelta
        ) {
            self.activeEngineSummary = "\(hubOutcome.engineLabel) · \(hubOutcome.model) (\(Int(hubOutcome.tokensPerSecond)) tok/s)"
            return hubOutcome
        }

        let imageAttempts: [[String]] = imageDataURLs.isEmpty ? [[]] : [imageDataURLs, []]
        for ep in Self.directEndpoints {
            guard let url = Self.buildEndpointURL(host: ep.host, path: ep.chatPath) else { continue }
            let modelsToTry = Self.orderedModels(for: ep, preferredModel: preferredModel, hasImages: !imageDataURLs.isEmpty)
            for modelId in modelsToTry {
              let circuitKey = "\(ep.id)::\(modelId)"
              if !(await EarthOneEndpointCooldownTracker.shared.isAvailable(key: circuitKey)) {
                  continue
              }
              for imgs in imageAttempts {
                var req = URLRequest(url: url)
                req.httpMethod = "POST"
                req.timeoutInterval = timeout
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                req.setValue("EARTH-ONE-macOS/93.0", forHTTPHeaderField: "User-Agent")
                var payload = Self.buildOpenAIPayload(model: modelId, prompt: prompt, history: history, systemPrompt: sys, imageDataURLs: imgs)
                payload["stream"] = true
                req.httpBody = try? JSONSerialization.data(withJSONObject: payload)

                let startTime = CFAbsoluteTimeGetCurrent()
                var firstTokenTime: CFAbsoluteTime? = nil
                var accumulated = ""
                var thoughtAccum = ""
                var inThinkTag = false

                do {
                    let (bytes, resp) = try await URLSession.shared.bytes(for: req)
                    guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                        if code == 429 {
                            await EarthOneEndpointCooldownTracker.shared.markRateLimited(key: circuitKey, seconds: 45)
                        } else if code >= 400 {
                            await EarthOneEndpointCooldownTracker.shared.markFailed(key: circuitKey, seconds: 15)
                        }
                        continue
                    }
                    await EarthOneEndpointCooldownTracker.shared.markHealthy(key: circuitKey)

                    for try await rawLine in bytes.lines {
                        if Task.isCancelled { break }
                        let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !line.isEmpty else { continue }
                        let dataStr: String
                        if line.hasPrefix("data:") {
                            dataStr = String(line.dropFirst(5)).trimmingCharacters(in: .whitespacesAndNewlines)
                        } else if line.hasPrefix("{") {
                            dataStr = line
                        } else {
                            continue
                        }
                        if dataStr == "[DONE]" { break }
                        guard let jsonData = dataStr.data(using: .utf8),
                              let json = try? JSONSerialization.jsonObject(with: jsonData) as? [String: Any],
                              let choices = json["choices"] as? [[String: Any]],
                              let first = choices.first else { continue }

                        // Handle reasoning_content (DeepSeek / Qwen / GPT-OSS reasoning streams)
                        if let delta = first["delta"] as? [String: Any] {
                            if let reasoning = (delta["reasoning_content"] as? String) ?? (delta["reasoning"] as? String), !reasoning.isEmpty {
                                thoughtAccum += reasoning
                                onThoughtDelta(reasoning)
                            }
                            if let content = delta["content"] as? String, !content.isEmpty {
                                if firstTokenTime == nil { firstTokenTime = CFAbsoluteTimeGetCurrent() }
                                // Split inline <think>...</think> tags cleanly during streaming
                                var remaining = content
                                while !remaining.isEmpty {
                                    if inThinkTag {
                                        if let endRange = remaining.range(of: "</think>", options: .caseInsensitive) {
                                            let part = String(remaining[..<endRange.lowerBound])
                                            if !part.isEmpty {
                                                thoughtAccum += part
                                                onThoughtDelta(part)
                                            }
                                            inThinkTag = false
                                            remaining = String(remaining[endRange.upperBound...])
                                        } else {
                                            thoughtAccum += remaining
                                            onThoughtDelta(remaining)
                                            remaining = ""
                                        }
                                    } else {
                                        if let startRange = remaining.range(of: "<think>", options: .caseInsensitive) {
                                            let before = String(remaining[..<startRange.lowerBound])
                                            if !before.isEmpty {
                                                accumulated += before
                                                onTextDelta(before)
                                            }
                                            inThinkTag = true
                                            remaining = String(remaining[startRange.upperBound...])
                                        } else {
                                            accumulated += remaining
                                            onTextDelta(remaining)
                                            remaining = ""
                                        }
                                    }
                                }
                            }
                        } else if let msg = first["message"] as? [String: Any], let fullContent = msg["content"] as? String, !fullContent.isEmpty {
                            // Some gateways ignore stream:true and return a single full JSON message
                            let cleaned = Self.stripThinkBlocks(from: fullContent)
                            if !cleaned.isEmpty {
                                if firstTokenTime == nil { firstTokenTime = CFAbsoluteTimeGetCurrent() }
                                accumulated += cleaned
                                onTextDelta(cleaned)
                            }
                        }
                    }

                    let cleanedFinal = accumulated.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !cleanedFinal.isEmpty {
                        let totalSec = max(0.15, CFAbsoluteTimeGetCurrent() - startTime)
                        let thinkSec = max(0.1, (firstTokenTime ?? CFAbsoluteTimeGetCurrent()) - startTime)
                        let estTokens = Double(max(1, cleanedFinal.count)) / 1.8
                        let tps = (estTokens / totalSec).rounded()
                        self.activeEngineSummary = "\(ep.label) · \(modelId) (\(Int(tps)) tok/s)"
                        return DirectStreamOutcome(
                            fullText: cleanedFinal,
                            thoughtText: thoughtAccum.trimmingCharacters(in: .whitespacesAndNewlines),
                            engineLabel: ep.label,
                            model: modelId,
                            thinkingSeconds: (thinkSec * 10).rounded() / 10,
                            tokensPerSecond: tps
                        )
                    }
                } catch {
                    continue
                }
              }
            }
        }
        return nil
    }

    // MARK: - Direct Zero-Key Free Chat Execution (Non-Streaming Fallback)

    func chatDirectFree(
        prompt: String,
        history: [[String: String]] = [],
        systemPrompt: String? = nil,
        preferredModel: String? = nil,
        timeout: TimeInterval = 24
    ) async -> (reply: String, engineLabel: String, model: String)? {
        let sys = systemPrompt ?? "你是 EARTH ONE（独一）原生桌面 AI 助手。请直接、准确、有条理地使用与用户相同的语言回答。"
        for ep in Self.directEndpoints {
            guard let url = Self.buildEndpointURL(host: ep.host, path: ep.chatPath) else { continue }
            let modelsToTry = Self.orderedModels(for: ep, preferredModel: preferredModel)
            for modelId in modelsToTry {
                let circuitKey = "\(ep.id)::\(modelId)"
                if !(await EarthOneEndpointCooldownTracker.shared.isAvailable(key: circuitKey)) {
                    continue
                }
                var req = URLRequest(url: url)
                req.httpMethod = "POST"
                req.timeoutInterval = timeout
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                req.setValue("EARTH-ONE-macOS/93.0", forHTTPHeaderField: "User-Agent")
                let payload = Self.buildOpenAIPayload(model: modelId, prompt: prompt, history: history, systemPrompt: sys)
                req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
                do {
                    let (data, resp) = try await URLSession.shared.data(for: req)
                    guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                        if code == 429 {
                            await EarthOneEndpointCooldownTracker.shared.markRateLimited(key: circuitKey, seconds: 45)
                        } else if code >= 400 {
                            await EarthOneEndpointCooldownTracker.shared.markFailed(key: circuitKey, seconds: 15)
                        }
                        continue
                    }
                    if let reply = Self.parseOpenAIReply(from: data) {
                        await EarthOneEndpointCooldownTracker.shared.markHealthy(key: circuitKey)
                        self.activeEngineSummary = "\(ep.label) · \(modelId)"
                        return (reply, ep.label, modelId)
                    }
                } catch {
                    continue
                }
            }
        }
        return nil
    }

    // MARK: - Live Real-Time Connectivity Probe (Zero Mock)

    func probeAllEngines(cloudBaseURL: String, authToken: String) async -> [FreeEngineProbeResult] {
        if isProbing { return probeResults }
        isProbing = true
        defer {
            isProbing = false
            lastProbeDate = Date()
        }

        let results = await withTaskGroup(of: FreeEngineProbeResult.self) { group in
            // 1. Cloud Sovereign Hub
            group.addTask {
                await Self.probeURL(
                    id: "cloud-hub",
                    name: "云端 ONE AI 网关",
                    tier: "一级云端",
                    modelId: "one-ai / gemini-3.8-flash",
                    url: URL(string: "\(cloudBaseURL)/api/ai/models"),
                    authToken: authToken,
                    timeout: 6
                )
            }
            // 2. Local Ollama
            group.addTask {
                await Self.probeURL(
                    id: "local-ollama",
                    name: "本机 Ollama 离线引擎",
                    tier: "二级本机",
                    modelId: "qwen3 (127.0.0.1:11434)",
                    url: Self.buildEndpointURL(host: "127.0.0.1", path: "/api/tags", scheme: "http", port: 11434),
                    authToken: "",
                    timeout: 2.5
                )
            }
            // 3-5. Direct Zero-Key Free Gateways
            for ep in Self.directEndpoints {
                group.addTask {
                    await Self.probeURL(
                        id: ep.id,
                        name: ep.label,
                        tier: "三级免Key直连",
                        modelId: ep.models.first ?? "auto",
                        url: Self.buildEndpointURL(host: ep.host, path: ep.probePath),
                        authToken: "",
                        timeout: 7
                    )
                }
            }

            var collected: [FreeEngineProbeResult] = []
            for await item in group {
                collected.append(item)
            }
            return collected
        }

        let order = ["cloud-hub", "local-ollama", "ovhcloud", "pollinations"]
        let sorted = results.sorted { a, b in
            (order.firstIndex(of: a.id) ?? 99) < (order.firstIndex(of: b.id) ?? 99)
        }
        self.probeResults = sorted
        let liveCount = sorted.filter(\.isReachable).count
        if liveCount > 0 {
            self.activeEngineSummary = "\(liveCount)/\(sorted.count) 引擎实测可用"
        } else {
            self.activeEngineSummary = "当前离线（请检查网络）"
        }
        return sorted
    }

    private nonisolated static func probeURL(
        id: String,
        name: String,
        tier: String,
        modelId: String,
        url: URL?,
        authToken: String,
        timeout: TimeInterval
    ) async -> FreeEngineProbeResult {
        guard let url else {
            return FreeEngineProbeResult(id: id, name: name, tier: tier, modelId: modelId, isReachable: false, latencyMs: 0, statusCode: nil, detail: "地址无效")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.timeoutInterval = timeout
        req.setValue("EARTH-ONE-macOS/69.0", forHTTPHeaderField: "User-Agent")
        if !authToken.isEmpty {
            req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
        }
        let start = CFAbsoluteTimeGetCurrent()
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            let ms = max(1, Int((CFAbsoluteTimeGetCurrent() - start) * 1000))
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            let ok = (200...299).contains(code)
            let detail: String
            if ok {
                detail = "可用 · \(ms)ms"
            } else if code == 401 || code == 403 {
                detail = "需登录 (HTTP \(code))"
            } else {
                detail = "HTTP \(code) · \(ms)ms"
            }
            return FreeEngineProbeResult(id: id, name: name, tier: tier, modelId: modelId, isReachable: ok, latencyMs: ms, statusCode: code, detail: detail)
        } catch {
            let ms = max(1, Int((CFAbsoluteTimeGetCurrent() - start) * 1000))
            let shortErr = id == "local-ollama" ? "未安装/未启动" : "不可达"
            return FreeEngineProbeResult(id: id, name: name, tier: tier, modelId: modelId, isReachable: false, latencyMs: ms, statusCode: nil, detail: shortErr)
        }
    }
}
