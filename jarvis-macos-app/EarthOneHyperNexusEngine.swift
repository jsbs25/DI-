import Foundation
import SwiftUI
import AppKit
import Combine
import NaturalLanguage

// MARK: - EARTH ONE v93.0.0 Hyper-Nexus Engine
// Synthesizes the strongest open-source AI desktop architectures (Cherry Studio, Goose, AnythingLLM, Jan,
// NanoTeams, SwiftAgent, open_deep_research, Footbridge MCP, Raycast AI) natively in Swift for macOS.

// MARK: - 1. Per-Model 429 / Error Circuit Breaker (Zero Stall Routing)

actor EarthOneEndpointCooldownTracker {
    static let shared = EarthOneEndpointCooldownTracker()
    private var cooldownUntil: [String: Date] = [:]

    func markRateLimited(key: String, seconds: TimeInterval = 50) {
        cooldownUntil[key] = Date().addingTimeInterval(seconds)
    }

    func markFailed(key: String, seconds: TimeInterval = 18) {
        cooldownUntil[key] = Date().addingTimeInterval(seconds)
    }

    func markHealthy(key: String) {
        cooldownUntil.removeValue(forKey: key)
    }

    func isAvailable(key: String) -> Bool {
        guard let until = cooldownUntil[key] else { return true }
        if Date() >= until {
            cooldownUntil.removeValue(forKey: key)
            return true
        }
        return false
    }
}

// MARK: - 2. Multi-Provider BYOK + Auto-Discovery Local LLM Runtime Hub (Cherry Studio / Jan Benchmark)

struct SovereignProviderPreset: Identifiable, Codable, Equatable, Hashable, Sendable {
    let id: String
    var name: String
    var baseURL: String
    var chatPath: String
    var modelsPath: String
    var defaultModel: String
    var availableModels: [String]
    var isLocal: Bool
    var isEnabled: Bool
    var keyNote: String
    var requiresKey: Bool
}

struct DiscoveredLocalRuntime: Identifiable, Equatable, Sendable {
    let id: String
    let name: String
    let host: String
    let port: Int
    let chatPath: String
    let isReachable: Bool
    let latencyMs: Int
    let models: [String]
}

@MainActor
final class EarthOneProviderHub: ObservableObject {
    static let shared = EarthOneProviderHub()

    @Published var presets: [SovereignProviderPreset] = []
    @Published var discoveredLocalRuntimes: [DiscoveredLocalRuntime] = []
    @Published var activeProviderId: String = "auto" {
        didSet { UserDefaults.standard.set(activeProviderId, forKey: "earth_one_active_provider_id_v93") }
    }
    @Published var isScanningLocal: Bool = false
    @Published var statusMessage: String = ""

    // Draft key editing cache keyed by provider id (persisted securely in macOS Keychain!)
    @Published var apiKeyDrafts: [String: String] = [:]

    private let configURL: URL

    static let defaultPresets: [SovereignProviderPreset] = [
        SovereignProviderPreset(
            id: "github-models",
            name: "GitHub Models（免费额度）",
            baseURL: "https://models.inference.ai.azure.com",
            chatPath: "/chat/completions",
            modelsPath: "/models",
            defaultModel: "gpt-4o",
            availableModels: ["gpt-4o", "gpt-4o-mini", "DeepSeek-R1", "Llama-3.3-70B-Instruct", "Phi-4"],
            isLocal: false,
            isEnabled: true,
            keyNote: "填写 GitHub PAT（Models: Read），免费直连 GPT-4o / DeepSeek-R1",
            requiresKey: true
        ),
        SovereignProviderPreset(
            id: "openrouter",
            name: "OpenRouter（全球聚合）",
            baseURL: "https://openrouter.ai/api/v1",
            chatPath: "/chat/completions",
            modelsPath: "/models",
            defaultModel: "deepseek/deepseek-r1:free",
            availableModels: ["deepseek/deepseek-r1:free", "qwen/qwen3-235b-a22b:free", "google/gemini-2.5-pro", "anthropic/claude-sonnet-4", "openai/gpt-4o"],
            isLocal: false,
            isEnabled: true,
            keyNote: "支持众多 :free 免费模型及全球旗舰模型",
            requiresKey: true
        ),
        SovereignProviderPreset(
            id: "groq",
            name: "Groq（LPU 毫秒极速）",
            baseURL: "https://api.groq.com/openai/v1",
            chatPath: "/chat/completions",
            modelsPath: "/models",
            defaultModel: "llama-3.3-70b-versatile",
            availableModels: ["llama-3.3-70b-versatile", "qwen-qwq-32b", "deepseek-r1-distill-llama-70b", "llama-3.1-8b-instant"],
            isLocal: false,
            isEnabled: true,
            keyNote: "免费开发者额度，500+ tok/s 极速吐字",
            requiresKey: true
        ),
        SovereignProviderPreset(
            id: "deepseek",
            name: "DeepSeek 官方",
            baseURL: "https://api.deepseek.com/v1",
            chatPath: "/chat/completions",
            modelsPath: "/models",
            defaultModel: "deepseek-chat",
            availableModels: ["deepseek-chat", "deepseek-reasoner"],
            isLocal: false,
            isEnabled: true,
            keyNote: "DeepSeek V3 / R1 深度推理直连",
            requiresKey: true
        ),
        SovereignProviderPreset(
            id: "siliconflow",
            name: "SiliconFlow 硅基流动",
            baseURL: "https://api.siliconflow.cn/v1",
            chatPath: "/chat/completions",
            modelsPath: "/models",
            defaultModel: "Qwen/Qwen3-32B",
            availableModels: ["Qwen/Qwen3-32B", "deepseek-ai/DeepSeek-R1", "deepseek-ai/DeepSeek-V3", "THUDM/GLM-4-9B-0414"],
            isLocal: false,
            isEnabled: true,
            keyNote: "国内低延迟高速开源模型节点",
            requiresKey: true
        ),
        SovereignProviderPreset(
            id: "nvidia-nim",
            name: "NVIDIA NIM",
            baseURL: "https://integrate.api.nvidia.com/v1",
            chatPath: "/chat/completions",
            modelsPath: "/models",
            defaultModel: "meta/llama-3.3-70b-instruct",
            availableModels: ["meta/llama-3.3-70b-instruct", "deepseek-ai/deepseek-r1", "nvidia/llama-3.1-nemotron-70b-instruct"],
            isLocal: false,
            isEnabled: true,
            keyNote: "NVIDIA 免费开发者积分节点",
            requiresKey: true
        ),
        SovereignProviderPreset(
            id: "openai",
            name: "OpenAI 官方",
            baseURL: "https://api.openai.com/v1",
            chatPath: "/chat/completions",
            modelsPath: "/models",
            defaultModel: "gpt-4o",
            availableModels: ["gpt-4o", "gpt-4o-mini", "o3-mini", "o1"],
            isLocal: false,
            isEnabled: true,
            keyNote: "直连 OpenAI 官方 API",
            requiresKey: true
        )
    ]

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/ai-center-vault", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.configURL = dir.appendingPathComponent("provider_hub_v93.json")
        self.activeProviderId = UserDefaults.standard.string(forKey: "earth_one_active_provider_id_v93") ?? "auto"
        load()
    }

    func keychainAccount(for providerId: String) -> String {
        "one_provider_key_\(providerId)"
    }

    func apiKey(for providerId: String) -> String {
        if let cached = apiKeyDrafts[providerId], !cached.isEmpty { return cached }
        return EarthOneKeychainStore.shared.loadSecret(forKey: keychainAccount(for: providerId))
    }

    func saveApiKey(_ value: String, for providerId: String) {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        apiKeyDrafts[providerId] = trimmed
        _ = EarthOneKeychainStore.shared.saveSecret(trimmed, forKey: keychainAccount(for: providerId))
        statusMessage = trimmed.isEmpty ? "已从钥匙串清除该节点密钥" : "已安全加密写入 macOS 钥匙串（Keychain）"
    }

    func updateDefaultModel(_ model: String, for providerId: String) {
        if let idx = presets.firstIndex(where: { $0.id == providerId }) {
            presets[idx].defaultModel = model
            save()
        }
    }

    func configuredProviders() -> [SovereignProviderPreset] {
        presets.filter { p in
            p.isEnabled && (!p.requiresKey || !apiKey(for: p.id).isEmpty)
        }
    }

    /// Auto-discovers Ollama (11434), LM Studio (1234), MLX-LM / llama.cpp (8080, 8000), Jan (1337) in parallel (< 1.5s)!
    func scanLocalRuntimes() async -> [DiscoveredLocalRuntime] {
        isScanningLocal = true
        defer { isScanningLocal = false }

        let targets: [(id: String, name: String, port: Int, modelsPath: String, chatPath: String)] = [
            ("ollama-v1", "Ollama（本机离线）", 11434, "/v1/models", "/v1/chat/completions"),
            ("lmstudio", "LM Studio（本机）", 1234, "/v1/models", "/v1/chat/completions"),
            ("mlx-8080", "MLX-LM / llama.cpp（8080）", 8080, "/v1/models", "/v1/chat/completions"),
            ("vllm-8000", "MLX / vLLM（8000）", 8000, "/v1/models", "/v1/chat/completions"),
            ("jan-local", "Jan Local API（1337）", 1337, "/v1/models", "/v1/chat/completions")
        ]

        let results = await withTaskGroup(of: DiscoveredLocalRuntime.self) { group in
            for t in targets {
                group.addTask {
                    await Self.probeLocalServer(id: t.id, name: t.name, port: t.port, modelsPath: t.modelsPath, chatPath: t.chatPath)
                }
            }
            var out: [DiscoveredLocalRuntime] = []
            for await r in group { out.append(r) }
            return out
        }

        let order = targets.map(\.id)
        let sorted = results.sorted { (order.firstIndex(of: $0.id) ?? 99) < (order.firstIndex(of: $1.id) ?? 99) }
        discoveredLocalRuntimes = sorted
        let live = sorted.filter(\.isReachable)
        if !live.isEmpty {
            statusMessage = "已自动发现 \(live.count) 个本机 AI 引擎：\(live.map(\.name).joined(separator: " / "))"
        } else {
            statusMessage = "当前未运行本机引擎（已自动启用云端与 2026 免Key 旗舰路由）"
        }
        return sorted
    }

    private nonisolated static func probeLocalServer(id: String, name: String, port: Int, modelsPath: String, chatPath: String) async -> DiscoveredLocalRuntime {
        var c = URLComponents()
        c.scheme = "http"
        c.host = "127.0.0.1"
        c.port = port
        c.path = modelsPath
        guard let url = c.url else {
            return DiscoveredLocalRuntime(id: id, name: name, host: "127.0.0.1", port: port, chatPath: chatPath, isReachable: false, latencyMs: 0, models: [])
        }
        var req = URLRequest(url: url)
        req.timeoutInterval = 1.2
        let start = CFAbsoluteTimeGetCurrent()
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            let ms = max(1, Int((CFAbsoluteTimeGetCurrent() - start) * 1000))
            guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                return DiscoveredLocalRuntime(id: id, name: name, host: "127.0.0.1", port: port, chatPath: chatPath, isReachable: false, latencyMs: ms, models: [])
            }
            var models: [String] = []
            if let dataArr = json["data"] as? [[String: Any]] {
                models = dataArr.compactMap { $0["id"] as? String }
            }
            return DiscoveredLocalRuntime(id: id, name: name, host: "127.0.0.1", port: port, chatPath: chatPath, isReachable: !models.isEmpty, latencyMs: ms, models: models)
        } catch {
            return DiscoveredLocalRuntime(id: id, name: name, host: "127.0.0.1", port: port, chatPath: chatPath, isReachable: false, latencyMs: 0, models: [])
        }
    }

    /// Streams from a user-configured BYOK provider or auto-discovered local runtime (LM Studio / MLX / Jan).
    func streamFromConfiguredProvider(
        prompt: String,
        history: [[String: String]],
        systemPrompt: String?,
        imageDataURLs: [String] = [],
        onThoughtDelta: @escaping @MainActor (String) -> Void,
        onTextDelta: @escaping @MainActor (String) -> Void
    ) async -> EarthOneDirectFreeAIRouter.DirectStreamOutcome? {
        // 1. If user explicitly selected a local runtime
        if let local = discoveredLocalRuntimes.first(where: { $0.id == activeProviderId && $0.isReachable }),
           let model = local.models.first,
           let url = URL(string: "http://\(local.host):\(local.port)\(local.chatPath)") {
            return await Self.executeOpenAIStream(
                url: url,
                apiKey: "",
                model: model,
                label: local.name,
                prompt: prompt,
                history: history,
                systemPrompt: systemPrompt,
                imageDataURLs: imageDataURLs,
                onThoughtDelta: onThoughtDelta,
                onTextDelta: onTextDelta
            )
        }

        // 2. If user selected a specific BYOK provider or has configured BYOK providers
        let candidates: [SovereignProviderPreset]
        if activeProviderId != "auto", let exact = presets.first(where: { $0.id == activeProviderId }) {
            let key = apiKey(for: exact.id)
            candidates = (!exact.requiresKey || !key.isEmpty) ? [exact] : []
        } else {
            candidates = configuredProviders()
        }

        for provider in candidates {
            let key = apiKey(for: provider.id)
            let base = provider.baseURL.hasSuffix("/") ? String(provider.baseURL.dropLast()) : provider.baseURL
            let path = provider.chatPath.hasPrefix("/") ? provider.chatPath : "/\(provider.chatPath)"
            guard let url = URL(string: "\(base)\(path)") else { continue }
            if let outcome = await Self.executeOpenAIStream(
                url: url,
                apiKey: key,
                model: provider.defaultModel,
                label: provider.name,
                prompt: prompt,
                history: history,
                systemPrompt: systemPrompt,
                imageDataURLs: imageDataURLs,
                onThoughtDelta: onThoughtDelta,
                onTextDelta: onTextDelta
            ) {
                return outcome
            }
        }
        return nil
    }

    nonisolated static func executeOpenAIStream(
        url: URL,
        apiKey: String,
        model: String,
        label: String,
        prompt: String,
        history: [[String: String]],
        systemPrompt: String?,
        imageDataURLs: [String] = [],
        timeout: TimeInterval = 42,
        onThoughtDelta: @escaping @MainActor (String) -> Void,
        onTextDelta: @escaping @MainActor (String) -> Void
    ) async -> EarthOneDirectFreeAIRouter.DirectStreamOutcome? {
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = timeout
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        req.setValue("EARTH-ONE-macOS/93.0", forHTTPHeaderField: "User-Agent")
        if !apiKey.isEmpty {
            req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        }
        var payload = EarthOneDirectFreeAIRouter.buildOpenAIPayload(
            model: model,
            prompt: prompt,
            history: history,
            systemPrompt: systemPrompt,
            imageDataURLs: imageDataURLs
        )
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
                return nil
            }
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

                if let delta = first["delta"] as? [String: Any] {
                    if let reasoning = (delta["reasoning_content"] as? String) ?? (delta["reasoning"] as? String), !reasoning.isEmpty {
                        thoughtAccum += reasoning
                        await onThoughtDelta(reasoning)
                    }
                    if let content = delta["content"] as? String, !content.isEmpty {
                        if firstTokenTime == nil { firstTokenTime = CFAbsoluteTimeGetCurrent() }
                        var remaining = content
                        while !remaining.isEmpty {
                            if inThinkTag {
                                if let endRange = remaining.range(of: "</think>", options: .caseInsensitive) {
                                    let part = String(remaining[..<endRange.lowerBound])
                                    if !part.isEmpty { thoughtAccum += part; await onThoughtDelta(part) }
                                    inThinkTag = false
                                    remaining = String(remaining[endRange.upperBound...])
                                } else {
                                    thoughtAccum += remaining; await onThoughtDelta(remaining); remaining = ""
                                }
                            } else {
                                if let startRange = remaining.range(of: "<think>", options: .caseInsensitive) {
                                    let before = String(remaining[..<startRange.lowerBound])
                                    if !before.isEmpty { accumulated += before; await onTextDelta(before) }
                                    inThinkTag = true
                                    remaining = String(remaining[startRange.upperBound...])
                                } else {
                                    accumulated += remaining; await onTextDelta(remaining); remaining = ""
                                }
                            }
                        }
                    }
                }
            }
            let final = accumulated.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !final.isEmpty else { return nil }
            let totalSec = max(0.15, CFAbsoluteTimeGetCurrent() - startTime)
            let thinkSec = max(0.1, (firstTokenTime ?? CFAbsoluteTimeGetCurrent()) - startTime)
            let tps = (Double(max(1, final.count)) / 1.8 / totalSec).rounded()
            return EarthOneDirectFreeAIRouter.DirectStreamOutcome(
                fullText: final,
                thoughtText: thoughtAccum.trimmingCharacters(in: .whitespacesAndNewlines),
                engineLabel: label,
                model: model,
                thinkingSeconds: (thinkSec * 10).rounded() / 10,
                tokensPerSecond: tps
            )
        } catch {
            return nil
        }
    }

    private func load() {
        if let data = try? Data(contentsOf: configURL),
           let decoded = try? JSONDecoder().decode([SovereignProviderPreset].self, from: data),
           !decoded.isEmpty {
            presets = decoded
        } else {
            presets = Self.defaultPresets
        }
        for p in presets {
            let k = EarthOneKeychainStore.shared.loadSecret(forKey: keychainAccount(for: p.id))
            if !k.isEmpty { apiKeyDrafts[p.id] = k }
        }
    }

    private func save() {
        if let data = try? JSONEncoder().encode(presets) {
            try? data.write(to: configURL, options: .atomic)
        }
    }
}

// MARK: - 3. GitHub + arXiv + HackerNews + Deep URL Intelligence Search Engine

enum EarthOneGitHubAndAcademicSearch {
    /// Live GitHub Repository Search via public GitHub REST API (zero key required; uses PAT if configured for higher rate limit)
    static func searchGitHubRepos(query: String, limit: Int = 5) async -> [NativeWebSearchResult] {
        let cleaned = query
            .replacingOccurrences(of: "(github|开源项目|仓库|搜一下|搜索|帮我找)", with: "", options: [.regularExpression, .caseInsensitive])
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let q = cleaned.isEmpty ? query : cleaned
        guard let encoded = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let url = URL(string: "https://api.github.com/search/repositories?q=\(encoded)&sort=stars&order=desc&per_page=\(limit)") else {
            return []
        }
        var req = URLRequest(url: url)
        req.timeoutInterval = 7
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("EARTH-ONE-macOS/93.0", forHTTPHeaderField: "User-Agent")
        let pat = EarthOneKeychainStore.shared.loadSecret(forKey: "one_provider_key_github-models")
        if !pat.isEmpty {
            req.setValue("Bearer \(pat)", forHTTPHeaderField: "Authorization")
        }

        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let items = json["items"] as? [[String: Any]] else {
            return []
        }

        return items.compactMap { repo in
            guard let fullName = repo["full_name"] as? String,
                  let htmlURL = repo["html_url"] as? String else { return nil }
            let stars = repo["stargazers_count"] as? Int ?? 0
            let lang = (repo["language"] as? String) ?? "Multi"
            let desc = (repo["description"] as? String) ?? "无简介"
            let topics = (repo["topics"] as? [String])?.prefix(4).joined(separator: ", ") ?? ""
            let updated = String(((repo["updated_at"] as? String) ?? "").prefix(10))
            let snippet = "★ \(stars) · 语言: \(lang) · 更新: \(updated)\(topics.isEmpty ? "" : " · 标签: \(topics)")\n\(desc)"
            return NativeWebSearchResult(id: htmlURL, title: "GitHub: \(fullName) (★\(stars))", url: htmlURL, snippet: snippet)
        }
    }

    /// Fetches a GitHub repo's raw README (e.g., "owner/repo") for deep analysis or RAG ingestion!
    static func fetchGitHubReadme(ownerRepo: String) async -> (title: String, url: String, content: String)? {
        let clean = ownerRepo
            .replacingOccurrences(of: "https://github.com/", with: "")
            .replacingOccurrences(of: "http://github.com/", with: "")
            .trimmingCharacters(in: CharacterSet(charactersIn: "/ \n\t"))
        let comps = clean.split(separator: "/")
        guard comps.count >= 2 else { return nil }
        let slug = "\(comps[0])/\(comps[1])"

        for branch in ["main", "master"] {
            for name in ["README.md", "readme.md", "README.MD"] {
                guard let url = URL(string: "https://raw.githubusercontent.com/\(slug)/\(branch)/\(name)") else { continue }
                var req = URLRequest(url: url)
                req.timeoutInterval = 7
                if let (data, resp) = try? await URLSession.shared.data(for: req),
                   let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
                   let text = String(data: data, encoding: .utf8), text.count > 40 {
                    return ("GitHub README: \(slug)", "https://github.com/\(slug)", String(text.prefix(24_000)))
                }
            }
        }
        return nil
    }

    /// Live arXiv Academic Paper Search (zero key)
    static func searchArxivPapers(query: String, limit: Int = 4) async -> [NativeWebSearchResult] {
        let cleaned = query
            .replacingOccurrences(of: "(arxiv|论文|paper|学术)", with: "", options: [.regularExpression, .caseInsensitive])
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let q = cleaned.isEmpty ? query : cleaned
        guard let encoded = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let url = URL(string: "https://export.arxiv.org/api/query?search_query=all:\(encoded)&start=0&max_results=\(limit)&sortBy=relevance") else {
            return []
        }
        var req = URLRequest(url: url)
        req.timeoutInterval = 7
        req.setValue("EARTH-ONE-macOS/93.0", forHTTPHeaderField: "User-Agent")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let xml = String(data: data, encoding: .utf8) else {
            return []
        }

        let entries = xml.components(separatedBy: "<entry>").dropFirst()
        var out: [NativeWebSearchResult] = []
        for entry in entries.prefix(limit) {
            let title = extractXMLTag("title", in: entry)?.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression) ?? ""
            let summary = extractXMLTag("summary", in: entry)?.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression) ?? ""
            let idURL = extractXMLTag("id", in: entry)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let published = String((extractXMLTag("published", in: entry) ?? "").prefix(10))
            guard !title.isEmpty, !idURL.isEmpty else { continue }
            out.append(NativeWebSearchResult(
                id: idURL,
                title: "arXiv (\(published)): \(title)",
                url: idURL,
                snippet: String(summary.prefix(420))
            ))
        }
        return out
    }

    /// Live HackerNews Algolia Tech Search (zero key)
    static func searchHackerNews(query: String, limit: Int = 4) async -> [NativeWebSearchResult] {
        guard let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let url = URL(string: "https://hn.algolia.com/api/v1/search?query=\(encoded)&tags=story&hitsPerPage=\(limit)") else {
            return []
        }
        var req = URLRequest(url: url)
        req.timeoutInterval = 6
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let hits = json["hits"] as? [[String: Any]] else {
            return []
        }
        return hits.compactMap { h in
            guard let title = h["title"] as? String else { return nil }
            let objId = (h["objectID"] as? String) ?? UUID().uuidString
            let link = (h["url"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "https://news.ycombinator.com/item?id=\(objId)"
            let points = h["points"] as? Int ?? 0
            let comments = h["num_comments"] as? Int ?? 0
            return NativeWebSearchResult(
                id: link,
                title: "HN (▲\(points) · \(comments)评): \(title)",
                url: link,
                snippet: "Hacker News 热门技术讨论：\(title)（赞同 \(points)，讨论 \(comments) 条）"
            )
        }
    }

    private static func extractXMLTag(_ tag: String, in text: String) -> String? {
        guard let start = text.range(of: "<\(tag)>"),
              let end = text.range(of: "</\(tag)>", range: start.upperBound..<text.endIndex) else { return nil }
        return String(text[start.upperBound..<end.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

// MARK: - 4. Apple Native Semantic Vector + RRF Hybrid RAG Helper (NaturalLanguage NLEmbedding)

enum EarthOneSemanticVectorEngine {
    /// Computes an on-device semantic similarity score (0...1) using Apple's native NLEmbedding framework (zero network, <2ms).
    nonisolated static func semanticSimilarity(query: String, document: String) -> Double {
        let isCJK = query.unicodeScalars.contains { $0.value >= 0x4E00 && $0.value <= 0x9FFF }
        let lang: NLLanguage = isCJK ? .simplifiedChinese : .english
        guard let emb = NLEmbedding.sentenceEmbedding(for: lang) ?? NLEmbedding.sentenceEmbedding(for: .english) else {
            return 0
        }
        let qClean = String(query.prefix(240))
        let dClean = String(document.prefix(480))
        let dist = emb.distance(between: qClean, and: dClean, distanceType: .cosine)
        guard dist.isFinite, dist >= 0, dist <= 2.0 else { return 0 }
        // Cosine distance 0 = identical (sim 1.0), 1 = orthogonal (sim 0.5), 2 = opposite (sim 0)
        return max(0, min(1.0, 1.0 - dist / 2.0))
    }

    /// Merges BM25 lexical rankings and Semantic rankings using Reciprocal Rank Fusion (RRF, k=60).
    nonisolated static func reciprocalRankFusion(bm25RankedIds: [String], semanticRankedIds: [String], k: Double = 60.0) -> [String: Double] {
        var scores: [String: Double] = [:]
        for (idx, id) in bm25RankedIds.enumerated() {
            scores[id, default: 0] += 1.0 / (k + Double(idx + 1))
        }
        for (idx, id) in semanticRankedIds.enumerated() {
            scores[id, default: 0] += 1.0 / (k + Double(idx + 1))
        }
        return scores
    }
}

// MARK: - 5. True Native Swift MCP Client (HTTP Streamable + Local Stdio JSON-RPC 2.0) + Built-in Footbridge Mac Tool Suite

enum NativeMCPTransport: String, Codable, CaseIterable, Identifiable, Sendable {
    case http = "http"
    case stdio = "stdio"
    var id: String { rawValue }
    var label: String { self == .http ? "Streamable HTTP" : "本机 Stdio 命令" }
}

struct NativeMCPToolSpec: Identifiable, Codable, Equatable, Hashable, Sendable {
    let id: String
    let serverId: String
    let serverName: String
    let name: String
    let description: String
    let isBuiltin: Bool
}

struct NativeMCPServerConfig: Identifiable, Codable, Equatable, Hashable, Sendable {
    let id: String
    var name: String
    var transport: NativeMCPTransport
    var endpointOrCommand: String
    var arguments: [String]
    var enabled: Bool
    var discoveredTools: [NativeMCPToolSpec]
    var lastStatus: String
}

struct NativeToolCallRecord: Identifiable, Equatable, Sendable {
    let id: String
    let toolName: String
    let summary: String
    let output: String
    let citations: [NativeWebSearchResult]
    let succeeded: Bool
}

@MainActor
final class EarthOneNativeMCPHub: ObservableObject {
    static let shared = EarthOneNativeMCPHub()

    @Published var servers: [NativeMCPServerConfig] = []
    @Published var draftName: String = ""
    @Published var draftTransport: NativeMCPTransport = .http
    @Published var draftEndpointOrCommand: String = ""
    @Published var draftArgs: String = ""
    @Published var statusBanner: String = ""
    @Published var isWorking: Bool = false

    static let builtinTools: [NativeMCPToolSpec] = [
        NativeMCPToolSpec(id: "builtin_github", serverId: "builtin", serverName: "ONE Native", name: "github_search_repos", description: "实时检索全 GitHub 高星开源仓库、语言、标签与 README", isBuiltin: true),
        NativeMCPToolSpec(id: "builtin_arxiv", serverId: "builtin", serverName: "ONE Native", name: "arxiv_search_papers", description: "实时检索 arXiv 前沿学术论文与摘要", isBuiltin: true),
        NativeMCPToolSpec(id: "builtin_hn", serverId: "builtin", serverName: "ONE Native", name: "hn_search_tech", description: "检索 Hacker News 全球开发者前沿趋势讨论", isBuiltin: true),
        NativeMCPToolSpec(id: "builtin_spotlight", serverId: "builtin", serverName: "ONE Native", name: "mac_spotlight_search", description: "使用 macOS Spotlight (mdfind) 毫秒级检索本机文件", isBuiltin: true),
        NativeMCPToolSpec(id: "builtin_notes", serverId: "builtin", serverName: "ONE Native", name: "mac_notes_bridge", description: "读取或新建 Apple 备忘录（Notes.app）笔记", isBuiltin: true),
        NativeMCPToolSpec(id: "builtin_calendar", serverId: "builtin", serverName: "ONE Native", name: "mac_calendar_today", description: "查询今日 Apple 日历日程与提醒事项", isBuiltin: true),
        NativeMCPToolSpec(id: "builtin_clipboard", serverId: "builtin", serverName: "ONE Native", name: "mac_clipboard_vault", description: "读取当前剪贴板或检索历史剪贴板记录", isBuiltin: true),
        NativeMCPToolSpec(id: "builtin_sandbox", serverId: "builtin", serverName: "ONE Native", name: "code_sandbox_run", description: "在 Mac 安全沙盒执行 Python/JS/Bash/Swift 并自动出图", isBuiltin: true),
        NativeMCPToolSpec(id: "builtin_rag", serverId: "builtin", serverName: "ONE Native", name: "hybrid_rag_search", description: "混合 BM25 + Apple NLEmbedding 语义向量检索本地知识库", isBuiltin: true)
    ]

    private let storeURL: URL

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/ai-center-vault", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.storeURL = dir.appendingPathComponent("native_mcp_servers_v93.json")
        load()
    }

    var allAvailableTools: [NativeMCPToolSpec] {
        let external = servers.filter(\.enabled).flatMap(\.discoveredTools)
        return Self.builtinTools + external
    }

    func addServer() async {
        let name = draftName.trimmingCharacters(in: .whitespacesAndNewlines)
        let target = draftEndpointOrCommand.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !target.isEmpty else {
            statusBanner = "请填写 MCP 节点名称与地址/命令"
            return
        }
        let args = draftArgs
            .split(separator: " ")
            .map { String($0).trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        let item = NativeMCPServerConfig(
            id: "mcp-\(UUID().uuidString.prefix(8).lowercased())",
            name: name,
            transport: draftTransport,
            endpointOrCommand: target,
            arguments: args,
            enabled: true,
            discoveredTools: [],
            lastStatus: "已添加，正在发现工具…"
        )
        servers.append(item)
        draftName = ""
        draftEndpointOrCommand = ""
        draftArgs = ""
        save()
        await discoverTools(for: item.id)
    }

    func deleteServer(_ id: String) {
        servers.removeAll { $0.id == id }
        save()
        statusBanner = "已移除本地 MCP 节点"
    }

    func toggleServer(_ id: String) {
        if let idx = servers.firstIndex(where: { $0.id == id }) {
            servers[idx].enabled.toggle()
            save()
        }
    }

    /// Performs real MCP JSON-RPC 2.0 handshake (`initialize` + `tools/list`) over HTTP or local Stdio!
    func discoverTools(for serverId: String) async {
        guard let idx = servers.firstIndex(where: { $0.id == serverId }) else { return }
        let cfg = servers[idx]
        isWorking = true
        defer { isWorking = false }

        let result: (tools: [NativeMCPToolSpec], status: String)
        switch cfg.transport {
        case .http:
            result = await Self.discoverHTTPTools(server: cfg)
        case .stdio:
            result = await Task.detached(priority: .userInitiated) {
                Self.discoverStdioTools(server: cfg)
            }.value
        }

        if let currentIdx = servers.firstIndex(where: { $0.id == serverId }) {
            servers[currentIdx].discoveredTools = result.tools
            servers[currentIdx].lastStatus = result.status
            save()
        }
        statusBanner = "\(cfg.name)：\(result.status)"
    }

    func callExternalMCPTool(server: NativeMCPServerConfig, toolName: String, arguments: [String: Any]) async -> String? {
        switch server.transport {
        case .http:
            return await Self.callHTTPMCPTool(server: server, toolName: toolName, arguments: arguments)
        case .stdio:
            let argsJSON = (try? JSONSerialization.data(withJSONObject: arguments)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
            return await Task.detached(priority: .userInitiated) {
                Self.callStdioMCPTool(server: server, toolName: toolName, argsJSON: argsJSON)
            }.value
        }
    }

    // MARK: HTTP Streamable JSON-RPC 2.0
    private nonisolated static func discoverHTTPTools(server: NativeMCPServerConfig) async -> ([NativeMCPToolSpec], String) {
        guard let url = URL(string: server.endpointOrCommand) else {
            return ([], "URL 格式无效")
        }
        // Step 1: initialize
        _ = await sendHTTPJSONRPC(url: url, method: "initialize", params: [
            "protocolVersion": "2025-03-26",
            "capabilities": [:],
            "clientInfo": ["name": "EARTH ONE", "version": "93.0.0"]
        ], id: 1)

        // Step 2: tools/list
        guard let json = await sendHTTPJSONRPC(url: url, method: "tools/list", params: [:], id: 2),
              let result = json["result"] as? [String: Any],
              let rawTools = result["tools"] as? [[String: Any]] else {
            return ([], "连接失败或服务端未返回 MCP tools/list")
        }

        let specs = rawTools.compactMap { t -> NativeMCPToolSpec? in
            guard let name = t["name"] as? String else { return nil }
            let desc = (t["description"] as? String) ?? ""
            return NativeMCPToolSpec(id: "\(server.id)_\(name)", serverId: server.id, serverName: server.name, name: name, description: desc, isBuiltin: false)
        }
        return (specs, "连接成功 · 发现 \(specs.count) 个 MCP 工具")
    }

    private nonisolated static func callHTTPMCPTool(server: NativeMCPServerConfig, toolName: String, arguments: [String: Any]) async -> String? {
        guard let url = URL(string: server.endpointOrCommand) else { return nil }
        guard let json = await sendHTTPJSONRPC(url: url, method: "tools/call", params: ["name": toolName, "arguments": arguments], id: 3),
              let result = json["result"] as? [String: Any] else { return nil }
        if let contentArr = result["content"] as? [[String: Any]] {
            let texts = contentArr.compactMap { $0["text"] as? String }
            if !texts.isEmpty { return texts.joined(separator: "\n") }
        }
        if let raw = try? JSONSerialization.data(withJSONObject: result), let s = String(data: raw, encoding: .utf8) {
            return s
        }
        return nil
    }

    private nonisolated static func sendHTTPJSONRPC(url: URL, method: String, params: [String: Any], id: Int) async -> [String: Any]? {
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 10
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
        let body: [String: Any] = ["jsonrpc": "2.0", "id": id, "method": method, "params": params]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) else { return nil }
        if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            return obj
        }
        // Handle SSE-wrapped JSON-RPC response (Streamable HTTP)
        if let text = String(data: data, encoding: .utf8) {
            for line in text.components(separatedBy: .newlines) where line.hasPrefix("data:") {
                let payload = String(line.dropFirst(5)).trimmingCharacters(in: .whitespacesAndNewlines)
                if let pData = payload.data(using: .utf8),
                   let obj = try? JSONSerialization.jsonObject(with: pData) as? [String: Any] {
                    return obj
                }
            }
        }
        return nil
    }

    // MARK: Local Stdio Subprocess JSON-RPC 2.0
    private nonisolated static func discoverStdioTools(server: NativeMCPServerConfig) -> ([NativeMCPToolSpec], String) {
        let initReq = #"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"EARTH ONE","version":"93.0.0"}}}"#
        let notifReq = #"{"jsonrpc":"2.0","method":"notifications/initialized","params":{}}"#
        let listReq = #"{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}"#
        let lines = runStdioLines(command: server.endpointOrCommand, args: server.arguments, stdinLines: [initReq, notifReq, listReq], timeoutSec: 8)
        for line in lines {
            guard let data = line.data(using: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (obj["id"] as? Int) == 2,
                  let result = obj["result"] as? [String: Any],
                  let rawTools = result["tools"] as? [[String: Any]] else { continue }
            let specs = rawTools.compactMap { t -> NativeMCPToolSpec? in
                guard let name = t["name"] as? String else { return nil }
                return NativeMCPToolSpec(id: "\(server.id)_\(name)", serverId: server.id, serverName: server.name, name: name, description: (t["description"] as? String) ?? "", isBuiltin: false)
            }
            return (specs, "Stdio 就绪 · 发现 \(specs.count) 个工具")
        }
        return ([], "未收到 Stdio tools/list 响应（请检查命令路径）")
    }

    private nonisolated static func callStdioMCPTool(server: NativeMCPServerConfig, toolName: String, argsJSON: String) -> String? {
        let initReq = #"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"EARTH ONE","version":"93.0.0"}}}"#
        let notifReq = #"{"jsonrpc":"2.0","method":"notifications/initialized","params":{}}"#
        let callReq = #"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"\#(toolName)","arguments":\#(argsJSON)}}"#
        let lines = runStdioLines(command: server.endpointOrCommand, args: server.arguments, stdinLines: [initReq, notifReq, callReq], timeoutSec: 12)
        for line in lines {
            guard let data = line.data(using: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (obj["id"] as? Int) == 3,
                  let result = obj["result"] as? [String: Any] else { continue }
            if let contentArr = result["content"] as? [[String: Any]] {
                let texts = contentArr.compactMap { $0["text"] as? String }
                if !texts.isEmpty { return texts.joined(separator: "\n") }
            }
        }
        return nil
    }

    private nonisolated static func runStdioLines(command: String, args: [String], stdinLines: [String], timeoutSec: Double) -> [String] {
        let proc = Process()
        let resolvedCmd: String
        if FileManager.default.isExecutableFile(atPath: command) {
            resolvedCmd = command
            proc.arguments = args
        } else {
            resolvedCmd = "/usr/bin/env"
            proc.arguments = [command] + args
        }
        proc.executableURL = URL(fileURLWithPath: resolvedCmd)
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
        proc.environment = env

        let inPipe = Pipe()
        let outPipe = Pipe()
        let errPipe = Pipe()
        proc.standardInput = inPipe
        proc.standardOutput = outPipe
        proc.standardError = errPipe

        let sem = DispatchSemaphore(value: 0)
        proc.terminationHandler = { _ in sem.signal() }

        do {
            try proc.run()
            let payload = stdinLines.joined(separator: "\n") + "\n"
            if let data = payload.data(using: .utf8) {
                inPipe.fileHandleForWriting.write(data)
            }
            try? inPipe.fileHandleForWriting.close()
        } catch {
            return []
        }

        if sem.wait(timeout: .now() + timeoutSec) == .timedOut {
            proc.terminate()
            _ = sem.wait(timeout: .now() + 0.5)
        }
        let outData = outPipe.fileHandleForReading.readDataToEndOfFile()
        let outStr = String(data: outData, encoding: .utf8) ?? ""
        return outStr.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    }

    // MARK: Built-in Footbridge Native Mac Tools
    nonisolated static func runSpotlightSearch(query: String, limit: Int = 12) -> String {
        let cleaned = query
            .replacingOccurrences(of: "(找一下|找文件|搜文件|spotlight|本机文件|电脑里的)", with: "", options: [.regularExpression, .caseInsensitive])
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { return "" }
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/mdfind")
        proc.arguments = ["-onlyin", NSHomeDirectory(), cleaned]
        let outPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = Pipe()
        let sem = DispatchSemaphore(value: 0)
        proc.terminationHandler = { _ in sem.signal() }
        guard (try? proc.run()) != nil else { return "" }
        if sem.wait(timeout: .now() + 3.5) == .timedOut { proc.terminate() }
        let data = outPipe.fileHandleForReading.readDataToEndOfFile()
        let lines = (String(data: data, encoding: .utf8) ?? "")
            .components(separatedBy: .newlines)
            .filter { !$0.isEmpty && !$0.contains("/Library/") && !$0.contains("/.Trash/") && !$0.contains("/node_modules/") }
            .prefix(limit)
        guard !lines.isEmpty else { return "本机 Spotlight 未检索到匹配「\(cleaned)」的文件。" }
        return "本机 Spotlight 检索到以下 \(lines.count) 个文件：\n" + lines.map { "- \($0)" }.joined(separator: "\n")
    }

    nonisolated static func runAppleScriptQuery(_ script: String, timeout: Double = 4.0) -> String {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        proc.arguments = ["-e", script]
        let outPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = Pipe()
        let sem = DispatchSemaphore(value: 0)
        proc.terminationHandler = { _ in sem.signal() }
        guard (try? proc.run()) != nil else { return "" }
        if sem.wait(timeout: .now() + timeout) == .timedOut { proc.terminate() }
        let data = outPipe.fileHandleForReading.readDataToEndOfFile()
        return (String(data: data, encoding: .utf8) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    nonisolated static func fetchRecentAppleNotes(limit: Int = 8) -> String {
        let script = """
        tell application "Notes"
            set outList to {}
            set nCount to count of notes
            if nCount > \(limit) then set nCount to \(limit)
            repeat with i from 1 to nCount
                set end of outList to (name of note i)
            end repeat
            set AppleScript's text item delimiters to "\\n"
            return outList as text
        end tell
        """
        let res = runAppleScriptQuery(script)
        return res.isEmpty ? "暂未读取到 Apple 备忘录（可能未授权或暂无备忘录）。" : "最近 Apple 备忘录标题：\n" + res
    }

    nonisolated static func fetchTodayCalendarAndReminders() -> String {
        let calScript = """
        tell application "Calendar"
            set todayStart to (current date)
            set hours of todayStart to 0
            set minutes of todayStart to 0
            set seconds of todayStart to 0
            set todayEnd to todayStart + (24 * 60 * 60)
            set evList to {}
            repeat with c in calendars
                try
                    set evs to (every event of c whose start date >= todayStart and start date < todayEnd)
                    repeat with e in evs
                        set end of evList to (summary of e) & " (" & (time string of start date of e) & ")"
                    end repeat
                end try
            end repeat
            set AppleScript's text item delimiters to "\\n"
            return evList as text
        end tell
        """
        let res = runAppleScriptQuery(calScript, timeout: 4.5)
        return res.isEmpty ? "今日 Apple 日历暂无日程安排。" : "今日 Apple 日历日程：\n" + res
    }

    private func load() {
        guard let data = try? Data(contentsOf: storeURL),
              let decoded = try? JSONDecoder().decode([NativeMCPServerConfig].self, from: data) else { return }
        servers = decoded
    }

    private func save() {
        if let data = try? JSONEncoder().encode(servers) {
            try? data.write(to: storeURL, options: .atomic)
        }
    }
}

// MARK: - 6. Autonomous Agentic Tool-Calling Loop (Auto-Routes to GitHub / arXiv / HN / Spotlight / Notes / Calendar / Clipboard / MCP)

enum EarthOneAgenticToolLoop {
    struct AgenticGroundingBundle: Sendable {
        let contextText: String
        let records: [NativeToolCallRecord]
        let citations: [NativeWebSearchResult]
    }

    static func runRelevantTools(
        prompt: String,
        mode: SovereignTaskMode
    ) async -> AgenticGroundingBundle {
        let low = prompt.lowercased()
        var records: [NativeToolCallRecord] = []
        var citations: [NativeWebSearchResult] = []

        let wantsGitHub = low.contains("github") || low.contains("开源项目") || low.contains("开源仓库") || low.contains("开源库") || low.hasPrefix("/github")
        let wantsArxiv = low.contains("arxiv") || low.contains("学术论文") || low.contains("最新论文") || low.hasPrefix("/arxiv")
        let wantsHN = low.contains("hacker news") || low.contains("hackernews") || (mode == .research && (low.contains("开源") || low.contains("框架") || low.contains("ai")))
        let wantsSpotlight = low.hasPrefix("/files") || low.contains("我电脑里") || low.contains("本机文件") || low.contains("帮我找文件")
        let wantsNotes = low.hasPrefix("/notes") || low.contains("我的备忘录") || low.contains("看下备忘录") || low.contains("查一下备忘录")
        let wantsCalendar = low.contains("今日日程") || low.contains("今天的日程") || low.contains("今天有什么安排") || low.contains("日历安排")
        let wantsClipboard = low.hasPrefix("/clip") || low.contains("剪贴板") || low.contains("刚才复制的")

        // Parallel network tools (GitHub + arXiv + HN)
        async let ghTask: [NativeWebSearchResult] = wantsGitHub ? EarthOneGitHubAndAcademicSearch.searchGitHubRepos(query: prompt, limit: 5) : []
        async let arxivTask: [NativeWebSearchResult] = wantsArxiv ? EarthOneGitHubAndAcademicSearch.searchArxivPapers(query: prompt, limit: 4) : []
        async let hnTask: [NativeWebSearchResult] = wantsHN ? EarthOneGitHubAndAcademicSearch.searchHackerNews(query: prompt, limit: 3) : []

        let (ghRes, arxivRes, hnRes) = await (ghTask, arxivTask, hnTask)

        if !ghRes.isEmpty {
            let body = ghRes.enumerated().map { "[\($0.offset + 1)] \($0.element.title)\n\($0.element.url)\n\($0.element.snippet)" }.joined(separator: "\n\n")
            records.append(NativeToolCallRecord(id: "tool_github", toolName: "GitHub 开源雷达", summary: "命中 \(ghRes.count) 个高星仓库", output: body, citations: ghRes, succeeded: true))
            citations.append(contentsOf: ghRes)
        }
        if !arxivRes.isEmpty {
            let body = arxivRes.enumerated().map { "[\($0.offset + 1)] \($0.element.title)\n\($0.element.url)\n\($0.element.snippet)" }.joined(separator: "\n\n")
            records.append(NativeToolCallRecord(id: "tool_arxiv", toolName: "arXiv 论文检索", summary: "命中 \(arxivRes.count) 篇论文", output: body, citations: arxivRes, succeeded: true))
            citations.append(contentsOf: arxivRes)
        }
        if !hnRes.isEmpty {
            let body = hnRes.enumerated().map { "[\($0.offset + 1)] \($0.element.title)\n\($0.element.url)" }.joined(separator: "\n")
            records.append(NativeToolCallRecord(id: "tool_hn", toolName: "Hacker News 趋势", summary: "命中 \(hnRes.count) 条技术讨论", output: body, citations: hnRes, succeeded: true))
            citations.append(contentsOf: hnRes)
        }

        // Local Mac tools
        if wantsSpotlight {
            let out = await Task.detached(priority: .userInitiated) {
                EarthOneNativeMCPHub.runSpotlightSearch(query: prompt)
            }.value
            if !out.isEmpty {
                records.append(NativeToolCallRecord(id: "tool_spotlight", toolName: "Mac Spotlight 文件检索", summary: "已完成全盘快速检索", output: out, citations: [], succeeded: true))
            }
        }
        if wantsNotes {
            let out = await Task.detached(priority: .userInitiated) {
                EarthOneNativeMCPHub.fetchRecentAppleNotes()
            }.value
            records.append(NativeToolCallRecord(id: "tool_notes", toolName: "Apple 备忘录桥接", summary: "已读取最近备忘录", output: out, citations: [], succeeded: true))
        }
        if wantsCalendar {
            let out = await Task.detached(priority: .userInitiated) {
                EarthOneNativeMCPHub.fetchTodayCalendarAndReminders()
            }.value
            records.append(NativeToolCallRecord(id: "tool_calendar", toolName: "Apple 日历桥接", summary: "已读取今日日程", output: out, citations: [], succeeded: true))
        }
        if wantsClipboard {
            let clipText = await MainActor.run { () -> String in
                let live = NSPasteboard.general.string(forType: .string) ?? ""
                let recent = EarthOneClipboardVault.shared.items.prefix(5).map { "- [\($0.timeLabel)] \(String($0.content.prefix(200)))" }.joined(separator: "\n")
                return "当前剪贴板内容：\n\(String(live.prefix(2000)))\n\n最近剪贴板历史：\n\(recent)"
            }
            records.append(NativeToolCallRecord(id: "tool_clipboard", toolName: "剪贴板保险库", summary: "已读取当前与历史剪贴板", output: clipText, citations: [], succeeded: true))
        }

        guard !records.isEmpty else {
            return AgenticGroundingBundle(contextText: "", records: [], citations: [])
        }

        let context = records.map { rec in
            "【本机工具实测返回 · \(rec.toolName)】\n\(rec.output)"
        }.joined(separator: "\n\n---\n\n")

        return AgenticGroundingBundle(contextText: context, records: records, citations: citations)
    }
}

// MARK: - 7. Native Multi-Agent Council (圆桌辩论) & Futures Sandbox (未来沙盘) Orchestrator (100% Zero-Cloud Capable!)

enum EarthOneMultiAgentOrchestrator {
    struct CouncilOutcome: Sendable {
        let turns: [AIHubCouncilTurn]
        let synthesis: String
    }

    struct FuturesOutcome: Sendable {
        let branches: [AIHubFutureBranch]
        let summaryMarkdown: String
    }

    /// Runs 3 specialized expert personas in parallel + a Master Chairman synthesis -> real AIHubCouncilTurn cards!
    static func runNativeCouncil(
        prompt: String,
        brandName: String,
        onStep: @escaping @MainActor (String, String, String) -> Void
    ) async -> CouncilOutcome? {
        let panelists: [(name: String, role: String, stance: String, sys: String)] = [
            ("首席架构与增长官", "正面突破派", "建设性", "你是顶级首席架构师与增长官。请用 180-260 字直击核心，提出最具想象力和高杠杆的落地方案，给出关键路径与护城河。"),
            ("红队魔鬼代言人", "反方风控派", "批判性", "你是世界最严苛的红队风险审计专家。请用 180-260 字犀利揭露该议题中 3 个最容易被忽略的致命盲点、隐性成本或失败前提，拒绝客套。"),
            ("务实落地执行官", "一线实战派", "务实性", "你是久经沙场的 COO 与工程落地总监。请用 180-260 字给出现实资源约束下「明天就能启动」的最小可行闭环（MVP）与验证指标。")
        ]

        await onStep("council_debate", "圆桌多智能体独立交锋", "3 位专家并发推演中…")

        let turns: [AIHubCouncilTurn] = await withTaskGroup(of: (Int, AIHubCouncilTurn?).self) { group in
            for (idx, p) in panelists.enumerated() {
                group.addTask {
                    let userMsg = "圆桌议题：「\(prompt)」\n请严格从你的专业立场发表独立、犀利、高密度的专家意见。"
                    guard let res = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
                        prompt: userMsg,
                        history: [],
                        systemPrompt: p.sys,
                        timeout: 26
                    ) else {
                        return (idx, nil)
                    }
                    let clean = EarthOneSovereignVault.applySovereignBrandShield(res.reply, brandName: brandName)
                    return (idx, AIHubCouncilTurn(id: UUID().uuidString, speaker: p.name, text: clean, roleZh: p.role, stance: p.stance))
                }
            }
            var collected: [(Int, AIHubCouncilTurn)] = []
            for await (i, item) in group {
                if let item { collected.append((i, item)) }
            }
            return collected.sorted { $0.0 < $1.0 }.map(\.1)
        }

        guard !turns.isEmpty else { return nil }
        await onStep("council_verdict", "总控主席裁决综合", "正在融合 \(turns.count) 位专家交锋结论…")

        let transcript = turns.map { "【\($0.speaker)（\($0.roleZh)）】\n\($0.text)" }.joined(separator: "\n\n")
        let synthPrompt = """
你是「\(brandName)」圆桌主席。围绕议题「\(prompt)」，三位专家已发表如下针锋相对的意见：

\(transcript)

请你给出最终主席裁决报告：
1. **核心共识与最大分歧**（用 1 张精炼对比表呈现）；
2. **终极最优决策建议**（吸纳突破派杠杆、堵住红队死穴、落实务实路径）；
3. **未来 7 天立即可执行的 3 步行动清单**。
"""
        let synthRes = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
            prompt: synthPrompt,
            history: [],
            systemPrompt: "你是 \(brandName) 圆桌总控主席，输出清晰、权威、可落地的最终裁决。",
            timeout: 30
        )
        let finalText = EarthOneSovereignVault.applySovereignBrandShield(
            synthRes?.reply ?? turns.map { "### \($0.speaker)\n\($0.text)" }.joined(separator: "\n\n"),
            brandName: brandName
        )
        return CouncilOutcome(turns: turns, synthesis: finalText)
    }

    /// Generates 3 structured multi-horizon future scenario branches (乐观突破 / 基准演进 / 黑天鹅危机) -> real AIHubFutureBranch cards!
    static func runNativeFuturesSandbox(
        prompt: String,
        brandName: String,
        onStep: @escaping @MainActor (String, String, String) -> Void
    ) async -> FuturesOutcome? {
        await onStep("futures_sim", "未来沙盘多时间线推演", "构建乐观 / 基准 / 风险 3 条分支…")

        let simPrompt = """
你是「\(brandName)」战略未来学家与沙盘推演引擎。请针对议题：「\(prompt)」进行 1 年与 5 年多时间线情景推演。
请严格输出如下 JSON（不要包含任何 Markdown 代码块以外的多余文字）：
```json
{
  "summary": "用 2-3 句话概括未来演进的核心主轴与最关键转折变量",
  "branches": [
    {
      "label": "乐观突破线",
      "headline": "一句话概括最佳情景",
      "tippingPoint": "触发该情景的最关键引爆点",
      "upsideScore": 90,
      "riskScore": 25,
      "oneYearOutcome": "1年后的具体局势",
      "fiveYearOutcome": "5年后的终局格局",
      "firstMove": "当下应提前下注的第一步"
    },
    {
      "label": "基准演进线",
      "headline": "一句话概括大概率演进路径",
      "tippingPoint": "决定节奏快慢的核心变量",
      "upsideScore": 68,
      "riskScore": 45,
      "oneYearOutcome": "1年后的具体局势",
      "fiveYearOutcome": "5年后的终局格局",
      "firstMove": "最稳健的第一步"
    },
    {
      "label": "黑天鹅风险线",
      "headline": "一句话概括极端逆风情景",
      "tippingPoint": "触发系统性风险的导火索",
      "upsideScore": 22,
      "riskScore": 86,
      "oneYearOutcome": "1年内的冲击表现",
      "fiveYearOutcome": "5年后的防线重构",
      "firstMove": "现在必须立刻设置的对冲与止损方案"
    }
  ]
}
```
"""
        guard let res = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
            prompt: simPrompt,
            history: [],
            systemPrompt: "你是 \(brandName) 未来沙盘推演系统，严格返回有效 JSON。",
            timeout: 32
        ) else { return nil }

        let raw = res.reply
        var jsonString = raw
        if let start = raw.firstIndex(of: "{"), let end = raw.lastIndex(of: "}") {
            jsonString = String(raw[start...end])
        }
        guard let data = jsonString.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let rawBranches = obj["branches"] as? [[String: Any]] else {
            return nil
        }

        let branches: [AIHubFutureBranch] = rawBranches.map { b in
            AIHubFutureBranch(
                id: UUID().uuidString,
                label: (b["label"] as? String) ?? "情景分支",
                headline: (b["headline"] as? String) ?? "",
                tippingPoint: (b["tippingPoint"] as? String) ?? "",
                upsideScore: (b["upsideScore"] as? Int) ?? 65,
                riskScore: (b["riskScore"] as? Int) ?? 40,
                oneYearOutcome: (b["oneYearOutcome"] as? String) ?? "",
                fiveYearOutcome: (b["fiveYearOutcome"] as? String) ?? "",
                firstMove: (b["firstMove"] as? String) ?? ""
            )
        }
        guard !branches.isEmpty else { return nil }

        let summary = (obj["summary"] as? String) ?? "已完成多时间线未来沙盘推演。"
        var md = "## 未来沙盘推演总览\n\n\(summary)\n\n"
        md += "| 情景分支 | 收益指数 | 风险指数 | 核心转折点 | 立即行动 |\n|---|---|---|---|---|\n"
        for b in branches {
            md += "| **\(b.label)** | \(b.upsideScore)/100 | \(b.riskScore)/100 | \(b.tippingPoint) | \(b.firstMove) |\n"
        }
        await onStep("futures_done", "沙盘推演完成", "已生成 \(branches.count) 条量化未来分支")
        return FuturesOutcome(branches: branches, summaryMarkdown: EarthOneSovereignVault.applySovereignBrandShield(md, brandName: brandName))
    }
}
