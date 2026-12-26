import Foundation

public enum OneApplePlatform: String, Codable, Sendable {
    case iOS = "iOS"
    case iPadOS = "iPadOS"
    case macOS = "macOS"

    public static var current: OneApplePlatform {
        #if os(macOS)
        return .macOS
        #else
        return .iOS
        #endif
    }
}

public struct OneEcosystemIdentity: Codable, Sendable {
    public static let canonicalAssistantId = "com.earthone.jarvis.canonical"
    public static let ecosystemVersion = "90.0.0"
    public static let paidServicesAllowed = false

    public let platform: OneApplePlatform
    public let gatewayBaseURL: URL

    public init(
        platform: OneApplePlatform = .current,
        gatewayBaseURL: URL = URL(string: "https://www.xn--dqry4os3s3gb.com")!
    ) {
        self.platform = platform
        self.gatewayBaseURL = gatewayBaseURL
    }
}
