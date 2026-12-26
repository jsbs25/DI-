import Foundation
import OneCoreKit
import OneSecurityKit

public struct OneToolContract: Identifiable, Codable, Sendable {
    public let id: String
    public let domain: String
    public let riskTier: OneSecurityRiskTier
    public let supportedPlatforms: [OneApplePlatform]

    public init(id: String, domain: String, riskTier: OneSecurityRiskTier, supportedPlatforms: [OneApplePlatform]) {
        self.id = id
        self.domain = domain
        self.riskTier = riskTier
        self.supportedPlatforms = supportedPlatforms
    }
}

public enum OneToolCatalog {
    public static let canonicalTools: [OneToolContract] = [
        OneToolContract(id: "desktop.observe", domain: "Computer Use", riskTier: .localAuthorized, supportedPlatforms: [.macOS]),
        OneToolContract(id: "web.search", domain: "Web Search", riskTier: .readOnlySafe, supportedPlatforms: [.iOS, .iPadOS, .macOS]),
        OneToolContract(id: "doc.read_pdf", domain: "Document & PDF", riskTier: .readOnlySafe, supportedPlatforms: [.iOS, .iPadOS, .macOS]),
        OneToolContract(id: "voice.status", domain: "Voice", riskTier: .readOnlySafe, supportedPlatforms: [.iOS, .iPadOS, .macOS]),
        OneToolContract(id: "fs.delete_file", domain: "FileSystem", riskTier: .highRequiresConfirmation, supportedPlatforms: [.macOS])
    ]
}
