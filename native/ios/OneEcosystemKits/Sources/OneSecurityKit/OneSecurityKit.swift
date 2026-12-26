import Foundation
import OneCoreKit

public enum OneSecurityRiskTier: String, Codable, Sendable {
    case readOnlySafe = "READ_ONLY_SAFE"
    case localAuthorized = "LOCAL_AUTHORIZED"
    case highRequiresConfirmation = "HIGH_REQUIRES_CONFIRMATION"
}

public struct OneSecurityPolicy: Sendable {
    public static let paidServicesAllowed: Bool = OneEcosystemIdentity.paidServicesAllowed

    public static func validateScopeIsolation(source: String, target: String) -> Bool {
        let priv = Set(["夫妻001", "夫妻002"])
        if priv.contains(source) || priv.contains(target) {
            return source == target
        }
        return true
    }

    public static func requiresConfirmation(for tier: OneSecurityRiskTier) -> Bool {
        tier == .highRequiresConfirmation
    }
}
