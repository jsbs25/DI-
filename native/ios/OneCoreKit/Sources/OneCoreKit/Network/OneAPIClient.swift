import Foundation

public enum OneAPIError: Error, LocalizedError, Sendable {
    case invalidResponse
    case unauthorized
    case httpStatus(Int, String)
    case decodingFailed(String)

    public var errorDescription: String? {
        switch self {
        case .invalidResponse: return "Invalid server response"
        case .unauthorized: return "Authentication required (401)"
        case .httpStatus(let code, let body): return "HTTP \(code): \(body)"
        case .decodingFailed(let detail): return "Decoding failed: \(detail)"
        }
    }
}

public struct OnePlanStep: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let label: String
    public let status: String
    public let detail: String?

    public init(id: String, label: String, status: String, detail: String? = nil) {
        self.id = id
        self.label = label
        self.status = status
        self.detail = detail
    }
}

public enum OneSSEEvent: Sendable, Equatable {
    case plan([OnePlanStep])
    case step(id: String, status: String, detail: String)
    case thinkingDelta(String)
    case textDelta(String)
    case clientAction(type: String, target: String)
    case done
    case error(String)
    case unknown(String)
}

public enum OneSSEParser {
    /// Parses a single `data: {...}` SSE line emitted by `server/ai/hubOrchestrator.ts`.
    public static func parseLine(_ line: String) -> OneSSEEvent? {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("data:") else { return nil }
        let payload = trimmed.dropFirst(5).trimmingCharacters(in: .whitespaces)
        if payload.isEmpty || payload == "[DONE]" { return .done }
        guard let data = payload.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return .unknown(payload)
        }

        let type = (obj["type"] as? String) ?? ""
        switch type {
        case "plan":
            let rawSteps = (obj["steps"] as? [[String: Any]]) ?? []
            let steps = rawSteps.compactMap { s -> OnePlanStep? in
                guard let id = s["id"] as? String else { return nil }
                return OnePlanStep(
                    id: id,
                    label: (s["label"] as? String) ?? id,
                    status: (s["status"] as? String) ?? "running",
                    detail: s["detail"] as? String
                )
            }
            return .plan(steps)
        case "step":
            return .step(
                id: (obj["id"] as? String) ?? "step",
                status: (obj["status"] as? String) ?? "running",
                detail: (obj["detail"] as? String) ?? ""
            )
        case "thinking_delta", "thought":
            return .thinkingDelta((obj["delta"] as? String) ?? (obj["text"] as? String) ?? "")
        case "delta", "token":
            return .textDelta((obj["delta"] as? String) ?? (obj["text"] as? String) ?? "")
        case "client_action":
            if let act = obj["action"] as? [String: Any] {
                let actType = (act["type"] as? String) ?? ""
                let target = (act["url"] as? String) ?? (act["tab"] as? String) ?? ""
                return .clientAction(type: actType, target: target)
            }
            return .unknown(type)
        case "done":
            return .done
        case "error":
            return .error((obj["message"] as? String) ?? (obj["error"] as? String) ?? "Unknown error")
        default:
            return .unknown(type)
        }
    }
}

public final class OneAPIClient: Sendable {
    public let environment: OneEnvironment
    private let sessionStore: OneSessionStoring
    private let urlSession: URLSession

    public init(
        environment: OneEnvironment = .production(),
        sessionStore: OneSessionStoring = OneKeychainSessionStore(),
        urlSession: URLSession = .shared
    ) {
        self.environment = environment
        self.sessionStore = sessionStore
        self.urlSession = urlSession
    }

    public func makeRequest(
        path: String,
        method: String = "GET",
        jsonBody: [String: Any]? = nil,
        acceptSSE: Bool = false
    ) throws -> URLRequest {
        var req = URLRequest(url: environment.endpoint(path))
        req.httpMethod = method
        req.setValue(acceptSSE ? "text/event-stream" : "application/json", forHTTPHeaderField: "Accept")
        req.setValue("ONE-iOS-Native/1.0", forHTTPHeaderField: "X-One-Client")

        if let creds = sessionStore.load(), !creds.accessToken.isEmpty {
            req.setValue("Bearer \(creds.accessToken)", forHTTPHeaderField: "Authorization")
            req.setValue(creds.privacyNamespace, forHTTPHeaderField: "X-One-Privacy-Namespace")
        }

        if let jsonBody {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: jsonBody)
        }
        return req
    }

    public func sendJSON<T: Decodable>(
        path: String,
        method: String = "GET",
        jsonBody: [String: Any]? = nil,
        as type: T.Type
    ) async throws -> T {
        let req = try makeRequest(path: path, method: method, jsonBody: jsonBody)
        let (data, resp) = try await urlSession.data(for: req)
        guard let http = resp as? HTTPURLResponse else { throw OneAPIError.invalidResponse }
        if http.statusCode == 401 { throw OneAPIError.unauthorized }
        guard (200...299).contains(http.statusCode) else {
            throw OneAPIError.httpStatus(http.statusCode, String(data: data, encoding: .utf8) ?? "")
        }
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw OneAPIError.decodingFailed(error.localizedDescription)
        }
    }

    public func streamSSE(
        path: String,
        jsonBody: [String: Any]
    ) throws -> AsyncThrowingStream<OneSSEEvent, Error> {
        let req = try makeRequest(path: path, method: "POST", jsonBody: jsonBody, acceptSSE: true)
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let (bytes, resp) = try await urlSession.bytes(for: req)
                    guard let http = resp as? HTTPURLResponse else {
                        continuation.finish(throwing: OneAPIError.invalidResponse)
                        return
                    }
                    if http.statusCode == 401 {
                        continuation.finish(throwing: OneAPIError.unauthorized)
                        return
                    }
                    guard (200...299).contains(http.statusCode) else {
                        continuation.finish(throwing: OneAPIError.httpStatus(http.statusCode, "SSE stream rejected"))
                        return
                    }
                    for try await line in bytes.lines {
                        if let event = OneSSEParser.parseLine(line) {
                            continuation.yield(event)
                            if event == .done { break }
                        }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
