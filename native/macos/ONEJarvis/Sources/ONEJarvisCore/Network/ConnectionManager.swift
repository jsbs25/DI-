import Foundation
import Network

public struct GatewayHealthResult: Sendable {
    public let state: GatewayOperationalState
    public let endpoint: String
    public let httpStatus: Int
    public let bridgeAuthenticated: Bool
    public let latencyMs: Int
    public let detail: String
}

/// Real ONE AI Gateway Connection Manager traced directly against `server.ts` and `server/ai/`:
/// - Production Gateway: `https://www.xn--dqry4os3s3gb.com`
/// - Development Gateway: `http://127.0.0.1:3000`
/// - Verified endpoints:
///   - `GET /api/health` (`{"ok":true,"status":"ready"}`)
///   - `GET /api/jarvis/desktop/status` (`X-Jarvis-Bridge-Token` auth verification)
///   - `POST /api/jarvis/autonomous-step` (multimodal OBSERVE->PLAN->ACT planner)
///   - `POST /api/ai/chat` (NDJSON streaming with `stream: true`, `ONE_AI_ALLOW_PAID=0` free routing)
/// - Local zero-cost Ollama fallback (`http://127.0.0.1:11434/api/chat`, `qwen3:8b-8k`) explicitly surfaced as `.localExecutionMode`
/// - Never embeds paid API keys or internal server secrets.
@MainActor
public final class ConnectionManager: ObservableObject {
    public static let shared = ConnectionManager()

    public static let defaultProductionGateway = "https://www.xn--dqry4os3s3gb.com"
    public static let defaultDevelopmentGateway = "http://127.0.0.1:3000"
    public static let localOllamaBaseURL = "http://127.0.0.1:11434"

    @Published public var gatewayBaseURL: String = {
        if let saved = UserDefaults.standard.string(forKey: "onejarvis_gateway_url"),
           !saved.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return saved
        }
        return ConnectionManager.defaultProductionGateway
    }() {
        didSet {
            UserDefaults.standard.set(gatewayBaseURL, forKey: "onejarvis_gateway_url")
        }
    }

    @Published public var preferredModelRoute: String = {
        UserDefaults.standard.string(forKey: "onejarvis_model_route") ?? "one-ai"
    }() {
        didSet {
            UserDefaults.standard.set(preferredModelRoute, forKey: "onejarvis_model_route")
        }
    }

    @Published public private(set) var isNetworkReachable: Bool = true
    @Published public private(set) var gatewayState: GatewayOperationalState = .gatewayDisconnected
    @Published public private(set) var bridgeAuthenticated: Bool = false
    @Published public private(set) var localOllamaModel: String? = nil
    @Published public private(set) var lastHealthSummary: String = "Not checked yet"
    @Published public private(set) var lastModelRouteUsed: String = "None"
    @Published public private(set) var lastLatencyMs: Int = 0
    @Published public private(set) var isSimulatedOffline: Bool = false

    // Real Phase 4 Gateway, Inference Budget & Truncation Telemetry (zero fabricated numbers)
    public private(set) var gatewayCallCount: Int = 0
    public private(set) var gatewaySuccessCount: Int = 0
    public private(set) var gatewayTimeoutCount: Int = 0
    public private(set) var localFallbackCount: Int = 0
    public private(set) var totalGatewayLatencyMs: Int = 0
    public private(set) var totalModelTurns: Int = 0
    public private(set) var jsonTruncationCount: Int = 0
    public private(set) var jsonRetryRecoveredCount: Int = 0
    public private(set) var validToolCallCount: Int = 0
    public private(set) var invalidToolCallCount: Int = 0
    private var consecutiveGatewayTimeouts: Int = 0
    private var gatewayCircuitOpenUntil: Date = .distantPast

    public func resetTelemetry() {
        gatewayCallCount = 0
        gatewaySuccessCount = 0
        gatewayTimeoutCount = 0
        localFallbackCount = 0
        totalGatewayLatencyMs = 0
        totalModelTurns = 0
        jsonTruncationCount = 0
        jsonRetryRecoveredCount = 0
        validToolCallCount = 0
        invalidToolCallCount = 0
        consecutiveGatewayTimeouts = 0
        gatewayCircuitOpenUntil = .distantPast
    }

    public func recordToolValidation(valid: Bool) {
        if valid { validToolCallCount += 1 } else { invalidToolCallCount += 1 }
    }

    public func telemetrySummary() -> [String: Any] {
        let rate = gatewayCallCount > 0 ? Double(gatewaySuccessCount) / Double(gatewayCallCount) : 0.0
        let avgMs = gatewaySuccessCount > 0 ? totalGatewayLatencyMs / gatewaySuccessCount : 0
        let truncRate = totalModelTurns > 0 ? Double(jsonTruncationCount) / Double(totalModelTurns) * 100.0 : 0.0
        let totalTools = validToolCallCount + invalidToolCallCount
        let toolValidity = totalTools > 0 ? Double(validToolCallCount) / Double(totalTools) * 100.0 : 100.0
        return [
            "gatewayCalls": gatewayCallCount,
            "gatewaySuccesses": gatewaySuccessCount,
            "gatewayTimeouts": gatewayTimeoutCount,
            "localFallbacks": localFallbackCount,
            "gatewaySuccessRatePct": (rate * 1000).rounded() / 10.0,
            "avgGatewayLatencyMs": avgMs,
            "totalModelTurns": totalModelTurns,
            "jsonTruncations": jsonTruncationCount,
            "jsonTruncationRatePct": (truncRate * 10).rounded() / 10.0,
            "jsonRetryRecoveries": jsonRetryRecoveredCount,
            "validToolCalls": validToolCallCount,
            "invalidToolCalls": invalidToolCallCount,
            "toolCallValidityPct": (toolValidity * 10).rounded() / 10.0
        ]
    }

    private let monitor = NWPathMonitor()
    private let monitorQueue = DispatchQueue(label: "com.earthone.onejarvis.netmonitor")
    private var wsTask: URLSessionWebSocketTask? = nil

    public var onNetworkAvailabilityChanged: ((Bool) -> Void)?

    private init() {
        startNetworkMonitor()
    }

    public func effectiveOnline() -> Bool {
        isNetworkReachable && !isSimulatedOffline
    }

    public func setSimulatedNetworkDisconnect(_ disconnected: Bool) {
        isSimulatedOffline = disconnected
        if disconnected {
            gatewayState = .gatewayDisconnected
            bridgeAuthenticated = false
            lastHealthSummary = "Gateway disconnected (network unavailable)"
            DiagnosticLogger.shared.log("Gateway disconnected (simulated network interruption)", category: "network", level: "WARN")
        } else {
            DiagnosticLogger.shared.log("Network restored; re-verifying ONE AI Gateway", category: "network")
            Task { _ = await checkGatewayHealth() }
        }
        onNetworkAvailabilityChanged?(effectiveOnline())
    }

    private func startNetworkMonitor() {
        monitor.pathUpdateHandler = { [weak self] path in
            let online = (path.status == .satisfied)
            Task { @MainActor in
                guard let self else { return }
                let changed = (self.isNetworkReachable != online)
                self.isNetworkReachable = online
                if !online {
                    self.gatewayState = .gatewayDisconnected
                    self.bridgeAuthenticated = false
                    self.lastHealthSummary = "macOS network offline — Gateway disconnected"
                } else if changed {
                    Task { _ = await self.checkGatewayHealth() }
                }
                if changed {
                    self.onNetworkAvailabilityChanged?(self.effectiveOnline())
                }
            }
        }
        monitor.start(queue: monitorQueue)
    }

    /// Reads the paired local bridge token from `~/.one-jarvis/bridge-token.txt` without logging it.
    public func loadLocalBridgeToken() -> String {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis", isDirectory: true)
        let path = dir.appendingPathComponent("bridge-token.txt")
        if let raw = try? String(contentsOf: path, encoding: .utf8) {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.count >= 16 { return trimmed }
        }
        let hex = Array("0123456789abcdef")
        let token = String((0..<40).map { _ in hex.randomElement()! })
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try? token.write(to: path, atomically: true, encoding: .utf8)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path.path)
        return token
    }

    /// Probes real ONE AI Gateway `/api/health` AND authenticated `/api/jarvis/desktop/status`,
    /// plus local Ollama discovery, accurately distinguishing all 6 operational states.
    @discardableResult
    public func checkGatewayHealth() async -> GatewayHealthResult {
        _ = await discoverLocalOllamaModel()

        guard effectiveOnline() else {
            gatewayState = .gatewayDisconnected
            bridgeAuthenticated = false
            lastHealthSummary = "Gateway disconnected (offline)"
            return GatewayHealthResult(
                state: .gatewayDisconnected,
                endpoint: gatewayBaseURL,
                httpStatus: 0,
                bridgeAuthenticated: false,
                latencyMs: 0,
                detail: lastHealthSummary
            )
        }

        let candidates = uniqueCandidateEndpoints()
        var lastErrorDetail = "No reachable ONE AI Gateway"
        var lastStatus = 0
        var timedOut = false

        for base in candidates {
            guard let healthURL = URL(string: "\(base)/api/health") else { continue }
            var req = URLRequest(url: healthURL, timeoutInterval: 5.5)
            req.httpMethod = "GET"
            let start = Date()
            do {
                let (data, resp) = try await URLSession.shared.data(for: req)
                guard let http = resp as? HTTPURLResponse else { continue }
                lastStatus = http.statusCode
                if (200...299).contains(http.statusCode),
                   let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   (json["ok"] as? Bool) == true {
                    let ms = Int(Date().timeIntervalSince(start) * 1000)

                    // Verify real Jarvis Bridge authentication via GET /api/jarvis/desktop/status
                    let authCheck = await verifyBridgeAuthentication(baseURL: base)
                    gatewayBaseURL = base
                    lastLatencyMs = ms
                    bridgeAuthenticated = authCheck.authenticated

                    if authCheck.statusCode == 401 || authCheck.statusCode == 403 {
                        gatewayState = .authenticationFailure
                        lastHealthSummary = "Gateway reachable at \(base) (\(ms)ms), but bridge token authentication failed (HTTP \(authCheck.statusCode))"
                        DiagnosticLogger.shared.log(lastHealthSummary, category: "network", level: "WARN")
                        return GatewayHealthResult(
                            state: .authenticationFailure,
                            endpoint: base,
                            httpStatus: authCheck.statusCode,
                            bridgeAuthenticated: false,
                            latencyMs: ms,
                            detail: lastHealthSummary
                        )
                    }

                    gatewayState = .gatewayConnected
                    lastHealthSummary = "Connected to \(base) (\(ms)ms) • Auth \(authCheck.authenticated ? "verified" : "guest") • ONE_AI_ALLOW_PAID=0"
                    DiagnosticLogger.shared.log(lastHealthSummary, category: "network")
                    return GatewayHealthResult(
                        state: .gatewayConnected,
                        endpoint: base,
                        httpStatus: http.statusCode,
                        bridgeAuthenticated: authCheck.authenticated,
                        latencyMs: ms,
                        detail: lastHealthSummary
                    )
                }
            } catch let urlErr as URLError where urlErr.code == .timedOut {
                timedOut = true
                lastErrorDetail = "Request timed out contacting \(base)"
            } catch {
                lastErrorDetail = "Unreachable: \(base)"
            }
        }

        bridgeAuthenticated = false
        if timedOut {
            gatewayState = .requestTimeout
            lastHealthSummary = "\(lastErrorDetail)\(localOllamaModel != nil ? " • Local Ollama (\(localOllamaModel!)) available" : "")"
        } else if localOllamaModel != nil {
            gatewayState = .localExecutionMode
            lastHealthSummary = "Gateway disconnected — Local Execution Mode ready via Ollama (\(localOllamaModel!))"
        } else {
            gatewayState = .gatewayDisconnected
            lastHealthSummary = "Gateway disconnected (\(lastErrorDetail))"
        }

        DiagnosticLogger.shared.log(lastHealthSummary, category: "network", level: "WARN")
        return GatewayHealthResult(
            state: gatewayState,
            endpoint: gatewayBaseURL,
            httpStatus: lastStatus,
            bridgeAuthenticated: false,
            latencyMs: 0,
            detail: lastHealthSummary
        )
    }

    private func verifyBridgeAuthentication(baseURL: String) async -> (authenticated: Bool, statusCode: Int) {
        guard let url = URL(string: "\(baseURL)/api/jarvis/desktop/status") else { return (false, 0) }
        var req = URLRequest(url: url, timeoutInterval: 5.5)
        req.httpMethod = "GET"
        req.setValue(loadLocalBridgeToken(), forHTTPHeaderField: "X-Jarvis-Bridge-Token")
        req.setValue(baseURL, forHTTPHeaderField: "Origin")
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if (200...299).contains(code),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               (json["success"] as? Bool) == true {
                return (true, code)
            }
            return (false, code)
        } catch {
            return (false, 0)
        }
    }

    /// Calls the real authenticated ONE AI Gateway multimodal planner:
    /// `POST /api/jarvis/autonomous-step` (with 1 automatic retry + strict timeout + explicit 6-state classification).
    /// Falls back transparently to local Ollama (`qwen3:8b-8k`, `.localExecutionMode`) ONLY if cloud Gateway fails.
    public func requestAutonomousStep(
        goal: String,
        stepIndex: Int,
        history: [[String: Any]],
        observation: [String: Any]
    ) async -> GatewayAutonomousPlan {
        if !effectiveOnline() {
            gatewayState = .gatewayDisconnected
            return await requestLocalOllamaAutonomousStep(goal: goal, stepIndex: stepIndex, history: history, observation: observation, reason: "Gateway disconnected")
        }

        let base = gatewayBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
        guard let url = URL(string: "\(base)/api/jarvis/autonomous-step") else {
            return GatewayAutonomousPlan(ok: false, state: .gatewayDisconnected, modelRoute: "none", errorDetail: "Invalid Gateway URL")
        }

        let payload: [String: Any] = [
            "goal": goal,
            "stepIndex": stepIndex,
            "history": history,
            "observation": observation
        ]
        let bodyData = try? JSONSerialization.data(withJSONObject: payload)

        // Retry policy: up to 2 attempts on transient timeout / 5xx
        for attempt in 1...2 {
            var req = URLRequest(url: url, timeoutInterval: 18.0)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue(loadLocalBridgeToken(), forHTTPHeaderField: "X-Jarvis-Bridge-Token")
            req.setValue(base, forHTTPHeaderField: "Origin")
            req.setValue("\(base)/", forHTTPHeaderField: "Referer")
            req.httpBody = bodyData

            let start = Date()
            do {
                let (data, resp) = try await URLSession.shared.data(for: req)
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                let ms = Int(Date().timeIntervalSince(start) * 1000)

                if code == 401 || code == 403 {
                    gatewayState = .authenticationFailure
                    bridgeAuthenticated = false
                    lastModelRouteUsed = "none (auth rejected)"
                    DiagnosticLogger.shared.log("Gateway /api/jarvis/autonomous-step returned HTTP \(code)", category: "gateway", level: "WARN")
                    return GatewayAutonomousPlan(
                        ok: false,
                        state: .authenticationFailure,
                        modelRoute: "none",
                        errorDetail: "Authentication failed (HTTP \(code))"
                    )
                }

                if code == 429 || code == 502 || code == 503 {
                    if attempt == 1 {
                        try? await Task.sleep(nanoseconds: 500_000_000)
                        continue
                    }
                    gatewayState = .modelUnavailable
                    lastModelRouteUsed = "gateway-model-unavailable (HTTP \(code))"
                    return await requestLocalOllamaAutonomousStep(goal: goal, stepIndex: stepIndex, history: history, observation: observation, reason: "Gateway model unavailable (HTTP \(code))")
                }

                if (200...299).contains(code),
                   let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   (json["success"] as? Bool) == true,
                   let planObj = json["plan"] as? [String: Any] {
                    gatewayState = .gatewayConnected
                    bridgeAuthenticated = true
                    lastLatencyMs = ms
                    lastModelRouteUsed = "ONE AI Gateway (/api/jarvis/autonomous-step • \(ms)ms)"
                    return parsePlanDict(planObj, state: .gatewayConnected, modelRoute: lastModelRouteUsed)
                }
            } catch let err as URLError where err.code == .timedOut {
                if attempt == 1 { continue }
                gatewayState = .requestTimeout
                DiagnosticLogger.shared.log("Gateway /api/jarvis/autonomous-step timed out after retry", category: "gateway", level: "WARN")
                return await requestLocalOllamaAutonomousStep(goal: goal, stepIndex: stepIndex, history: history, observation: observation, reason: "Gateway request timeout")
            } catch {
                if attempt == 1 { continue }
                gatewayState = .gatewayDisconnected
                return await requestLocalOllamaAutonomousStep(goal: goal, stepIndex: stepIndex, history: history, observation: observation, reason: error.localizedDescription)
            }
        }

        return await requestLocalOllamaAutonomousStep(goal: goal, stepIndex: stepIndex, history: history, observation: observation, reason: "Gateway unreachable")
    }

    /// Streams text/summarization completions via ONE AI Gateway `POST /api/ai/chat` (NDJSON `stream: true`, `ONE_AI_ALLOW_PAID=0`),
    /// transparently falling back to local free Ollama (`qwen3:8b-8k`) if cloud streaming times out or is unavailable.
    public func requestSummaryOrReasoning(
        prompt: String,
        onDelta: (@MainActor (String) -> Void)? = nil
    ) async -> (ok: Bool, text: String, state: GatewayOperationalState, modelRoute: String) {
        if effectiveOnline(),
           let url = URL(string: "\(gatewayBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/ ")))/api/ai/chat") {
            var req = URLRequest(url: url, timeoutInterval: 20.0)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue(gatewayBaseURL, forHTTPHeaderField: "Origin")
            req.setValue("\(gatewayBaseURL)/", forHTTPHeaderField: "Referer")
            let body: [String: Any] = [
                "prompt": prompt,
                "mode": "fast",
                "modelId": preferredModelRoute,
                "channel": "hub",
                "stream": true,
                "maxTokens": 450
            ]
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)

            let cfg = URLSessionConfiguration.ephemeral
            cfg.timeoutIntervalForRequest = 10.0
            cfg.timeoutIntervalForResource = 15.0
            let boundedSession = URLSession(configuration: cfg)
            defer { boundedSession.invalidateAndCancel() }
            let deadline = Date().addingTimeInterval(14.5)

            do {
                let (bytes, resp) = try await boundedSession.bytes(for: req)
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                if code == 401 || code == 403 {
                    gatewayState = .authenticationFailure
                } else if (200...299).contains(code) {
                    var accumulated = ""
                    var reportedModel = "ONE AI Gateway (free)"
                    for try await line in bytes.lines {
                        if Date() > deadline { break }
                        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !trimmed.isEmpty,
                              let d = trimmed.data(using: .utf8),
                              let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { continue }
                        if (obj["ping"] as? Bool) == true { continue }
                        if let delta = obj["delta"] as? String, !delta.isEmpty {
                            accumulated += delta
                            onDelta?(delta)
                        }
                        if let reply = obj["reply"] as? String, accumulated.isEmpty, !reply.isEmpty {
                            accumulated = reply
                            onDelta?(reply)
                        }
                        if let m = obj["model"] as? String, !m.isEmpty {
                            reportedModel = "ONE AI Gateway (\(m))"
                        }
                        if (obj["done"] as? Bool) == true { break }
                    }
                    if !accumulated.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        gatewayState = .gatewayConnected
                        lastModelRouteUsed = reportedModel
                        return (true, accumulated.trimmingCharacters(in: .whitespacesAndNewlines), .gatewayConnected, reportedModel)
                    }
                }
            } catch {
                DiagnosticLogger.shared.log("Gateway /api/ai/chat stream fallback triggered: \(error.localizedDescription)", category: "gateway", level: "WARN")
            }
        }

        // Local free Ollama fallback (strictly ONE_AI_ALLOW_PAID=0)
        if let model = await discoverLocalOllamaModel(),
           let reply = await callLocalOllama(model: model, prompt: prompt, expectJSON: false) {
            lastModelRouteUsed = "Local Ollama (\(model))"
            let state: GatewayOperationalState = (gatewayState == .gatewayConnected) ? .localExecutionMode : gatewayState
            return (true, reply, state, "Local Ollama (\(model))")
        }

        return (false, "", .modelUnavailable, "none")
    }

    // MARK: - Local Free Ollama Tier-2 Fallback (Strictly Zero-Cost, Explicitly Labeled Local Execution Mode)

    @discardableResult
    public func discoverLocalOllamaModel() async -> String? {
        guard let url = URL(string: "\(Self.localOllamaBaseURL)/api/tags") else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 2.0)
        req.httpMethod = "GET"
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let models = json["models"] as? [[String: Any]],
              let first = models.first?["name"] as? String else {
            localOllamaModel = nil
            return nil
        }
        localOllamaModel = first
        return first
    }

    private func callLocalOllamaDetailed(
        model: String,
        prompt: String,
        expectJSON: Bool,
        numPredict: Int,
        numCtx: Int,
        timeoutSec: TimeInterval
    ) async -> (content: String?, truncated: Bool) {
        guard let url = URL(string: "\(Self.localOllamaBaseURL)/api/chat") else { return (nil, false) }
        var req = URLRequest(url: url, timeoutInterval: timeoutSec)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var payload: [String: Any] = [
            "model": model,
            "think": false,
            "stream": false,
            "keep_alive": "10m",
            "options": [
                "temperature": 0.1,
                "num_ctx": numCtx,
                "num_predict": numPredict
            ],
            "messages": [
                ["role": "user", "content": prompt]
            ]
        ]
        if expectJSON {
            payload["format"] = "json"
        }
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = timeoutSec
        cfg.timeoutIntervalForResource = timeoutSec + 10.0
        let session = URLSession(configuration: cfg)
        defer { session.invalidateAndCancel() }
        guard let (data, resp) = try? await session.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let msg = json["message"] as? [String: Any],
              let content = msg["content"] as? String else {
            return (nil, false)
        }
        let doneReason = (json["done_reason"] as? String) ?? ""
        let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
        // Rely on real Ollama done_reason == "length" (not naive { vs } char counts, which false-positive on regexes like `\\}` inside JSON strings!)
        let truncated = (doneReason == "length")
        return (trimmed, truncated)
    }

    private func callLocalOllama(model: String, prompt: String, expectJSON: Bool) async -> String? {
        await callLocalOllamaDetailed(model: model, prompt: prompt, expectJSON: expectJSON, numPredict: 512, numCtx: 4096, timeoutSec: 45.0).content
    }

    private func requestLocalOllamaAutonomousStep(
        goal: String,
        stepIndex: Int,
        history: [[String: Any]],
        observation: [String: Any],
        reason: String
    ) async -> GatewayAutonomousPlan {
        guard let model = await discoverLocalOllamaModel() else {
            return GatewayAutonomousPlan(
                ok: false,
                state: gatewayState == .gatewayConnected ? .modelUnavailable : gatewayState,
                modelRoute: "none",
                errorDetail: "\(reason); no local Ollama model available"
            )
        }

        let obsJSON = (try? JSONSerialization.data(withJSONObject: observation)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        let histJSON = (try? JSONSerialization.data(withJSONObject: history)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
        let prompt = """
        You are ONE JARVIS local macOS autonomous planner (step \(stepIndex)).
        Allowed actions: open_app(appName), browser_open(url), real_browser_search(query), find_files(query), read_document(path), reveal_in_finder(path), mac_hotkey(keys), wait(ms).
        Return ONLY valid JSON: {"thought":"...","status":"continue|done|need_user_action","speakProgress":"...","actions":[{"action":"...","args":{}}],"finalReport":"..."}
        Goal: \(goal)
        Observation: \(String(obsJSON.prefix(1500)))
        History: \(String(histJSON.prefix(1200)))
        """

        guard let raw = await callLocalOllama(model: model, prompt: prompt, expectJSON: true),
              let data = raw.data(using: .utf8),
              let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return GatewayAutonomousPlan(ok: false, state: .modelUnavailable, modelRoute: "Local Ollama (\(model))", errorDetail: "Local model JSON parse failed")
        }

        let route = "Local Ollama (\(model)) [Fallback: \(reason)]"
        lastModelRouteUsed = route
        return parsePlanDict(dict, state: .localExecutionMode, modelRoute: route)
    }

    /// General-purpose dynamic tool-planning turn using task-aware InferenceProfile budgets (Phase 4 Section 2).
    /// Detects incomplete/truncated JSON (`done_reason == "length"` or malformed object), NEVER silently accepts truncated tool calls,
    /// and executes 1 bounded targeted retry with elevated token budget before reporting failure honestly.
    public func requestDynamicToolStep(
        goal: String,
        stepIndex: Int,
        maxRounds: Int = 6,
        history: [[String: Any]],
        observation: [String: Any],
        availableTools: [String],
        skillHints: [String] = [],
        profile explicitProfile: InferenceProfile? = nil
    ) async -> GatewayAutonomousPlan {
        totalModelTurns += 1
        let hasFailureInHistory = history.last.flatMap { ($0["ok"] as? Bool) == false } ?? false
        let profile = explicitProfile ?? InferenceProfile.select(for: goal, round: stepIndex, recovering: hasFailureInHistory)

        let obsCompact = (try? JSONSerialization.data(withJSONObject: [
            "app": observation["frontmostApp"] ?? "",
            "cwd": observation["workingDirectory"] ?? ""
        ])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        // Format recent history as clean verbatim text (NOT double-JSON-escaped) so source code & regexes stay exact.
        let histText: String = {
            if history.isEmpty { return "(none)" }
            let recent = Array(history.suffix(5))
            let formatted = recent.map { entry -> String in
                let st = entry["step"] ?? "?"
                let act = (entry["action"] as? String) ?? "?"
                let ok = (entry["ok"] as? Bool) ?? false
                let sum = (entry["summary"] as? String) ?? ""
                let cap = (act == "read_document") ? 1700 : 700
                return "[Step \(st)] \(act) [\(ok ? "OK" : "FAIL")]:\n\(String(sum.prefix(cap)))"
            }.joined(separator: "\n---\n")
            return String(formatted.prefix(3200))
        }()
        let toolList = availableTools.joined(separator: "\n")
        let skillHintLine = skillHints.isEmpty ? "" : "\nVerified Skills: \(skillHints.prefix(2).joined(separator: " | "))"
        let finalRoundNote = (stepIndex >= maxRounds - 1 && !history.isEmpty)
            ? "\nFINAL ROUND (\(stepIndex + 1)/\(maxRounds)): Do NOT repeat searches or reads. Set status=\"done\", actions=[], and write a complete, grounded finalReport citing exact facts/root causes from History."
            : ""

        let prompt = """
        You are ONE JARVIS (profile=\(profile.rawValue), round=\(stepIndex + 1)/\(maxRounds)).
        Output ONLY one valid JSON object:
        {"thought":"concise","status":"continue"|"done","actions":[{"action":"<tool>","args":{}}],"finalReport":"grounded summary citing actual tool output"}

        Tools (emit AT MOST ONE atomic action per turn):
        \(toolList)\(skillHintLine)

        Strict Rules:
        1. Emit AT MOST 1 action in "actions" per round so each step is verified before continuing.
        2. NEVER invent tool results. If editing code/text, prefer patch_document(path,target,replacement) or write_document(path,content) with complete valid content.
        3. Always directly answer what the Goal asked in finalReport (including exact root causes/values from History). Do NOT edit files if the Goal only asks to diagnose or explain.
        4. Only set status="done" with actions=[] AFTER every requested artifact/file/check is verified in History.
        5. NEVER repeat an identical read_document/list_dir/web_search call whose output is already in History; advance immediately to the next step.\(finalRoundNote)

        Goal: \(goal)
        Obs: \(obsCompact)
        History:
        \(histText)
        """

        // Tier 1: Real ONE AI Gateway streaming (`/api/ai/chat`, free-only ONE_AI_ALLOW_PAID=0)
        // Respects circuit breaker (opens 300s after timeout so execution stays responsive)
        if effectiveOnline(),
           Date() >= gatewayCircuitOpenUntil,
           let url = URL(string: "\(gatewayBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/ ")))/api/ai/chat") {
            gatewayCallCount += 1
            var req = URLRequest(url: url, timeoutInterval: 8.0)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue(gatewayBaseURL, forHTTPHeaderField: "Origin")
            req.setValue("\(gatewayBaseURL)/", forHTTPHeaderField: "Referer")
            let body: [String: Any] = [
                "prompt": prompt,
                "mode": "fast",
                "modelId": preferredModelRoute,
                "channel": "hub",
                "stream": true,
                "maxTokens": profile.cloudMaxTokens
            ]
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)

            let start = Date()
            let deadline = start.addingTimeInterval(6.5)
            let cfg = URLSessionConfiguration.ephemeral
            cfg.timeoutIntervalForRequest = 5.5
            cfg.timeoutIntervalForResource = 7.0
            let boundedSession = URLSession(configuration: cfg)
            defer { boundedSession.invalidateAndCancel() }

            do {
                let (bytes, resp) = try await boundedSession.bytes(for: req)
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                if code == 401 || code == 403 {
                    gatewayState = .authenticationFailure
                } else if (200...299).contains(code) {
                    var accumulated = ""
                    var modelLabel = "ONE AI"
                    for try await line in bytes.lines {
                        if Date() > deadline {
                            gatewayTimeoutCount += 1
                            consecutiveGatewayTimeouts += 1
                            gatewayCircuitOpenUntil = Date().addingTimeInterval(300.0)
                            gatewayState = .requestTimeout
                            break
                        }
                        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !trimmed.isEmpty,
                              let d = trimmed.data(using: .utf8),
                              let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { continue }
                        if (obj["ping"] as? Bool) == true { continue }
                        if let delta = obj["delta"] as? String { accumulated += delta }
                        if let reply = obj["reply"] as? String, accumulated.isEmpty { accumulated = reply }
                        if let m = obj["model"] as? String, !m.isEmpty { modelLabel = m }
                        if (obj["done"] as? Bool) == true { break }
                    }
                    let ms = Int(Date().timeIntervalSince(start) * 1000)
                    if let parsed = extractValidPlanJSON(from: accumulated) {
                        gatewaySuccessCount += 1
                        consecutiveGatewayTimeouts = 0
                        totalGatewayLatencyMs += ms
                        gatewayState = .gatewayConnected
                        lastLatencyMs = ms
                        let route = "ONE AI Gateway (\(modelLabel) • \(profile.rawValue) • \(ms)ms)"
                        lastModelRouteUsed = route
                        return parsePlanDict(parsed, state: .gatewayConnected, modelRoute: route)
                    } else if !accumulated.isEmpty {
                        jsonTruncationCount += 1
                        DiagnosticLogger.shared.log("Rejected truncated/malformed cloud JSON plan (\(accumulated.count) chars)", category: "gateway", level: "WARN")
                    }
                }
            } catch let err as URLError where err.code == .timedOut {
                gatewayTimeoutCount += 1
                consecutiveGatewayTimeouts += 1
                gatewayCircuitOpenUntil = Date().addingTimeInterval(300.0)
                gatewayState = .requestTimeout
                DiagnosticLogger.shared.log("Gateway dynamic tool turn timed out -> local Ollama (\(profile.rawValue))", category: "gateway", level: "WARN")
            } catch {
                DiagnosticLogger.shared.log("Gateway dynamic tool turn error: \(error.localizedDescription)", category: "gateway", level: "WARN")
            }
        }

        // Tier 2: Local Free Ollama (`qwen3:8b-8k`, zero-cost) with Task-Aware Budget + Truncation Detection + Bounded Targeted Retry!
        if let model = await discoverLocalOllamaModel() {
            var budget = profile.localNumPredict
            let ctx = profile.localNumCtx
            for attempt in 1...2 {
                let effectivePrompt = attempt == 1
                    ? prompt
                    : "\(prompt)\n\nRETRY NOTICE: Previous JSON output was incomplete/truncated. Emit ONE complete, valid JSON object with AT MOST ONE atomic action."
                let res = await callLocalOllamaDetailed(
                    model: model,
                    prompt: effectivePrompt,
                    expectJSON: true,
                    numPredict: budget,
                    numCtx: ctx,
                    timeoutSec: profile.localTimeoutSec
                )
                if res.truncated {
                    jsonTruncationCount += 1
                    DiagnosticLogger.shared.log("Detected truncated local JSON (attempt \(attempt), budget=\(budget)) — retrying with expanded budget", category: "inference", level: "WARN")
                    budget = min(1536, budget + 320)
                    continue
                }
                if let raw = res.content, let parsed = extractValidPlanJSON(from: raw) {
                    localFallbackCount += 1
                    if attempt > 1 { jsonRetryRecoveredCount += 1 }
                    let route = "Local Ollama (\(model) • \(profile.rawValue) • budget=\(budget))"
                    lastModelRouteUsed = route
                    return parsePlanDict(parsed, state: .localExecutionMode, modelRoute: route)
                }
                jsonTruncationCount += 1
                budget = min(1536, budget + 320)
            }
        }

        return GatewayAutonomousPlan(
            ok: false,
            state: effectiveOnline() ? .modelUnavailable : .gatewayDisconnected,
            modelRoute: "none",
            errorDetail: "Model output incomplete or invalid JSON after bounded retry (\(profile.rawValue))"
        )
    }

    /// Strict plan JSON validator: rejects truncated/incomplete JSON, missing `status`, or non-object action payloads.
    /// Repairs ONLY illegal non-JSON backslash escapes (e.g. regex `\s`, `\d`, `\}` inside code patches) on brace-balanced objects.
    private func extractValidPlanJSON(from raw: String) -> [String: Any]? {
        let cleaned = raw
            .replacingOccurrences(of: "<think>[\\s\\S]*?</think>", with: "", options: .regularExpression)
            .replacingOccurrences(of: "```json", with: "")
            .replacingOccurrences(of: "```", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard let start = cleaned.firstIndex(of: "{"),
              let end = cleaned.lastIndex(of: "}"),
              start < end else {
            return nil
        }
        let candidate = String(cleaned[start...end])
        let parsedObj: [String: Any]? = {
            if let data = candidate.data(using: .utf8),
               let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                return dict
            }
            let repaired = Self.repairIllegalJSONEscapes(candidate)
            if let data = repaired.data(using: .utf8),
               let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                return dict
            }
            return nil
        }()
        guard let dict = parsedObj,
              let status = dict["status"] as? String,
              ["continue", "done", "need_user_action"].contains(status) else {
            return nil
        }
        if let rawActions = dict["actions"] {
            guard rawActions is [[String: Any]] else { return nil }
        }
        return dict
    }

    /// Escapes illegal single backslashes inside JSON strings (such as regex `\s`, `\d`, `\}` in code patches)
    /// while preserving all valid JSON escapes (`\"`, `\\`, `\/`, `\b`, `\f`, `\n`, `\r`, `\t`, `\u`).
    private static func repairIllegalJSONEscapes(_ input: String) -> String {
        let validEscapes: Set<Character> = ["\"", "\\", "/", "b", "f", "n", "r", "t", "u"]
        var out = ""
        out.reserveCapacity(input.count + 16)
        let chars = Array(input)
        var i = 0
        while i < chars.count {
            let c = chars[i]
            if c == "\\" && i + 1 < chars.count {
                let next = chars[i + 1]
                if validEscapes.contains(next) {
                    out.append(c)
                    out.append(next)
                    i += 2
                } else {
                    out.append("\\")
                    out.append("\\")
                    out.append(next)
                    i += 2
                }
            } else {
                out.append(c)
                i += 1
            }
        }
        return out
    }

    private func parsePlanDict(_ dict: [String: Any], state: GatewayOperationalState, modelRoute: String) -> GatewayAutonomousPlan {
        let thought = (dict["thought"] as? String) ?? ""
        let status = (dict["status"] as? String) ?? "continue"
        let speak = (dict["speakProgress"] as? String) ?? ""
        let report = (dict["finalReport"] as? String) ?? ""
        let sensitive = (dict["hasSensitivePasswordField"] as? Bool) ?? false

        var parsedActions: [GatewayAutonomousAction] = []
        if let rawList = dict["actions"] as? [[String: Any]] {
            for item in rawList {
                if let name = item["action"] as? String, !name.isEmpty {
                    let rawArgs = (item["args"] as? [String: Any]) ?? [:]
                    var stringArgs: [String: String] = [:]
                    for (k, v) in rawArgs { stringArgs[k] = "\(v)" }
                    parsedActions.append(GatewayAutonomousAction(action: name, args: stringArgs))
                }
            }
        } else if let single = dict["nextAction"] as? [String: Any], let name = single["action"] as? String, !name.isEmpty {
            let rawArgs = (single["args"] as? [String: Any]) ?? [:]
            var stringArgs: [String: String] = [:]
            for (k, v) in rawArgs { stringArgs[k] = "\(v)" }
            parsedActions.append(GatewayAutonomousAction(action: name, args: stringArgs))
        }

        return GatewayAutonomousPlan(
            ok: true,
            state: state,
            modelRoute: modelRoute,
            thought: thought,
            status: status,
            speakProgress: speak,
            actions: parsedActions,
            finalReport: report,
            hasSensitivePasswordField: sensitive
        )
    }

    public func connectDesktopRelayIfAvailable() {
        guard effectiveOnline() else { return }
        let wsBase = gatewayBaseURL
            .replacingOccurrences(of: "https://", with: "wss://")
            .replacingOccurrences(of: "http://", with: "ws://")
        let token = loadLocalBridgeToken()
        guard let url = URL(string: "\(wsBase)/ws/jarvis-desktop?token=\(token)") else { return }

        wsTask?.cancel(with: .goingAway, reason: nil)
        let task = URLSession.shared.webSocketTask(with: url)
        wsTask = task
        task.resume()
        let hello: [String: Any] = [
            "type": "hello",
            "version": "2.0.0-one-jarvis-native",
            "platform": "darwin",
            "nativeApp": true,
            "allowPaid": false
        ]
        if let data = try? JSONSerialization.data(withJSONObject: hello),
           let str = String(data: data, encoding: .utf8) {
            task.send(.string(str)) { _ in }
        }
    }

    private func uniqueCandidateEndpoints() -> [String] {
        var list = [gatewayBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/ "))]
        let defaults = [Self.defaultProductionGateway, Self.defaultDevelopmentGateway]
        for d in defaults where !list.contains(d) {
            list.append(d)
        }
        return list.filter { !$0.isEmpty }
    }
}
