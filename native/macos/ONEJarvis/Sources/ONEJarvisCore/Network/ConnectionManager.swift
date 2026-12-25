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

            do {
                let (bytes, resp) = try await URLSession.shared.bytes(for: req)
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                if code == 401 || code == 403 {
                    gatewayState = .authenticationFailure
                } else if (200...299).contains(code) {
                    var accumulated = ""
                    var reportedModel = "ONE AI Gateway (free)"
                    for try await line in bytes.lines {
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

    private func callLocalOllama(model: String, prompt: String, expectJSON: Bool) async -> String? {
        guard let url = URL(string: "\(Self.localOllamaBaseURL)/api/chat") else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 20.0)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var payload: [String: Any] = [
            "model": model,
            "think": false,
            "stream": false,
            "messages": [
                ["role": "user", "content": prompt]
            ]
        ]
        if expectJSON {
            payload["format"] = "json"
        }
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let msg = json["message"] as? [String: Any],
              let content = msg["content"] as? String else {
            return nil
        }
        return content.trimmingCharacters(in: .whitespacesAndNewlines)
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
