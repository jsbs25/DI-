import Foundation
import OneCoreKit
import OneSecurityKit

public struct OneModelRouteRequest: Codable, Sendable {
    public let objective: String
    public let privacySensitive: Bool
    public let paidServicesAllowed: Bool

    public init(objective: String, privacySensitive: Bool = false) {
        self.objective = objective
        self.privacySensitive = privacySensitive
        self.paidServicesAllowed = OneSecurityPolicy.paidServicesAllowed
    }
}

public struct OneAIHubClient: Sendable {
    public let identity: OneEcosystemIdentity

    public init(identity: OneEcosystemIdentity = OneEcosystemIdentity()) {
        self.identity = identity
    }

    public func preferredRoute(for req: OneModelRouteRequest) -> String {
        if req.privacySensitive { return "local-on-device-or-ollama" }
        return "one-ai-gateway-free-pool"
    }
}
