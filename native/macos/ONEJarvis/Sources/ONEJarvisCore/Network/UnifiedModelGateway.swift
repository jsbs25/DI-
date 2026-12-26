import Foundation

// MARK: - JARVIS ULTIMATE Section 15: Unified Model Gateway (Model-Independent & Zero Paid Services)
// Hard Invariant: ONE_PAID_SERVICES_ALLOWED = false
// Supports local models (Ollama), free ONE AI Gateway models, configurable free external endpoints,
// multi-model routing, automatic failover, capability evaluation, context budgeting, and difficulty routing.

public enum ModelTaskDifficulty: String, Codable, Sendable {
    case trivial = "TRIVIAL"
    case standard = "STANDARD"
    case complexPlanning = "COMPLEX_PLANNING"
    case deepResearch = "DEEP_RESEARCH"
    case codeArchitecture = "CODE_ARCHITECTURE"
}

public struct ModelGatewayEndpoint: Identifiable, Codable, Sendable {
    public let id: String
    public let providerName: String
    public let isLocal: Bool
    public let isPaid: Bool
    public let contextWindowTokens: Int
    public let reasoningScore: Double // 0.0...1.0
    public let toolUseScore: Double
    public let averageLatencyMs: Int
    public var isHealthy: Bool

    public init(
        id: String,
        providerName: String,
        isLocal: Bool,
        isPaid: Bool,
        contextWindowTokens: Int,
        reasoningScore: Double,
        toolUseScore: Double,
        averageLatencyMs: Int,
        isHealthy: Bool = true
    ) {
        self.id = id
        self.providerName = providerName
        self.isLocal = isLocal
        self.isPaid = isPaid
        self.contextWindowTokens = contextWindowTokens
        self.reasoningScore = reasoningScore
        self.toolUseScore = toolUseScore
        self.averageLatencyMs = averageLatencyMs
        self.isHealthy = isHealthy
    }
}

public struct ModelGatewayRouteResult: Codable, Sendable {
    public let selectedModelId: String
    public let providerName: String
    public let isLocal: Bool
    public let paidServicesAllowed: Bool
    public let failoverChain: [String]
    public let allocatedOutputTokenBudget: Int
    public let reason: String

    public init(
        selectedModelId: String,
        providerName: String,
        isLocal: Bool,
        paidServicesAllowed: Bool,
        failoverChain: [String],
        allocatedOutputTokenBudget: Int,
        reason: String
    ) {
        self.selectedModelId = selectedModelId
        self.providerName = providerName
        self.isLocal = isLocal
        self.paidServicesAllowed = paidServicesAllowed
        self.failoverChain = failoverChain
        self.allocatedOutputTokenBudget = allocatedOutputTokenBudget
        self.reason = reason
    }
}

public struct ModelGatewayStatus: Codable, Sendable {
    public let paidServicesAllowed: Bool
    public let activeProviders: [String]
    public let rejectedPaidEndpoints: Int
    public let modelIndependentRuntimeReady: Bool
}

public final class UnifiedModelGateway: @unchecked Sendable {
    public static let shared = UnifiedModelGateway()

    /// Hard non-negotiable cost invariant (Section 15): ONE_PAID_SERVICES_ALLOWED = false
    public let ONE_PAID_SERVICES_ALLOWED: Bool = false

    private let lock = NSLock()
    private var endpoints: [ModelGatewayEndpoint] = [
        ModelGatewayEndpoint(id: "symbolic-deterministic-core", providerName: "ONE Native Symbolic Core", isLocal: true, isPaid: false, contextWindowTokens: 128000, reasoningScore: 0.90, toolUseScore: 0.98, averageLatencyMs: 5, isHealthy: true),
        ModelGatewayEndpoint(id: "ollama/qwen2.5:14b", providerName: "Local Ollama (Apple Silicon)", isLocal: true, isPaid: false, contextWindowTokens: 32768, reasoningScore: 0.84, toolUseScore: 0.86, averageLatencyMs: 420, isHealthy: true),
        ModelGatewayEndpoint(id: "one-gateway/free-reasoning-pool", providerName: "ONE AI Gateway (Free Tier Pool)", isLocal: false, isPaid: false, contextWindowTokens: 65536, reasoningScore: 0.89, toolUseScore: 0.88, averageLatencyMs: 1100, isHealthy: true),
        ModelGatewayEndpoint(id: "configurable-free-open-endpoint", providerName: "Configurable Free Open Endpoint", isLocal: false, isPaid: false, contextWindowTokens: 32768, reasoningScore: 0.78, toolUseScore: 0.76, averageLatencyMs: 1450, isHealthy: true)
    ]
    private var rejectedPaidRegistrations: Int = 0

    private init() {}

    /// Registers a configurable free external/local model endpoint; strictly REJECTS any paid endpoint!
    @discardableResult
    public func registerEndpoint(_ endpoint: ModelGatewayEndpoint) -> Bool {
        if endpoint.isPaid && !ONE_PAID_SERVICES_ALLOWED {
            lock.withLock { rejectedPaidRegistrations += 1 }
            DiagnosticLogger.shared.log("UnifiedModelGateway REJECTED paid model endpoint '\(endpoint.id)' (ONE_PAID_SERVICES_ALLOWED=false)", category: "gateway", level: "WARN")
            return false
        }
        lock.withLock {
            endpoints.removeAll { $0.id == endpoint.id }
            endpoints.append(endpoint)
        }
        return true
    }

    public func setEndpointHealth(id: String, healthy: Bool) {
        lock.withLock {
            if let idx = endpoints.firstIndex(where: { $0.id == id }) {
                endpoints[idx].isHealthy = healthy
            }
        }
    }

    /// Selects optimal free/local model based on difficulty, privacy scope, and live health with automatic failover chain.
    public func route(
        difficulty: ModelTaskDifficulty,
        privacySensitive: Bool = false,
        requiredContextTokens: Int = 4096
    ) -> ModelGatewayRouteResult {
        let budget: Int = {
            switch difficulty {
            case .trivial: return 384
            case .standard: return 1024
            case .complexPlanning: return 2048
            case .deepResearch: return 3072
            case .codeArchitecture: return 4096
            }
        }()

        let eligible: [ModelGatewayEndpoint] = lock.withLock {
            endpoints.filter { ep in
                guard !ep.isPaid else { return false } // Hard paid-service firewall
                guard ep.isHealthy else { return false }
                guard ep.contextWindowTokens >= requiredContextTokens else { return false }
                if privacySensitive && !ep.isLocal { return false }
                return true
            }
        }

        let ranked = eligible.sorted { a, b in
            switch difficulty {
            case .trivial:
                if a.isLocal != b.isLocal { return a.isLocal }
                return a.averageLatencyMs < b.averageLatencyMs
            case .standard:
                if a.isLocal != b.isLocal { return a.isLocal }
                return a.toolUseScore > b.toolUseScore
            case .complexPlanning, .deepResearch, .codeArchitecture:
                let scoreA = a.reasoningScore * 0.65 + a.toolUseScore * 0.35
                let scoreB = b.reasoningScore * 0.65 + b.toolUseScore * 0.35
                return scoreA > scoreB
            }
        }

        if let best = ranked.first {
            let chain = ranked.dropFirst().map(\.id)
            return ModelGatewayRouteResult(
                selectedModelId: best.id,
                providerName: best.providerName,
                isLocal: best.isLocal,
                paidServicesAllowed: ONE_PAID_SERVICES_ALLOWED,
                failoverChain: chain,
                allocatedOutputTokenBudget: budget,
                reason: "Selected '\(best.id)' for \(difficulty.rawValue) (privacyLocal=\(privacySensitive), failover=\(chain.count))"
            )
        }

        // Graceful model-independent offline fallback (JARVIS never stops functioning if remote models fail!)
        return ModelGatewayRouteResult(
            selectedModelId: "symbolic-deterministic-core",
            providerName: "ONE Native Symbolic Core",
            isLocal: true,
            paidServicesAllowed: ONE_PAID_SERVICES_ALLOWED,
            failoverChain: [],
            allocatedOutputTokenBudget: budget,
            reason: "Model-independent local symbolic fallback (all remote/LLM providers unavailable)"
        )
    }

    public func statusSummary() -> ModelGatewayStatus {
        lock.withLock {
            ModelGatewayStatus(
                paidServicesAllowed: ONE_PAID_SERVICES_ALLOWED,
                activeProviders: endpoints.filter { !$0.isPaid && $0.isHealthy }.map(\.providerName),
                rejectedPaidEndpoints: rejectedPaidRegistrations,
                modelIndependentRuntimeReady: true
            )
        }
    }
}
