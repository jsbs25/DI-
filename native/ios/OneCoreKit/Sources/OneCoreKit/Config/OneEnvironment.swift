import Foundation

public struct OneEnvironment: Sendable, Equatable {
    public let apiBaseURL: URL
    public let appGroupIdentifier: String
    public let keychainService: String

    public init(
        apiBaseURL: URL,
        appGroupIdentifier: String = "group.com.earthone.app",
        keychainService: String = "com.earthone.ios.session"
    ) {
        self.apiBaseURL = apiBaseURL
        self.appGroupIdentifier = appGroupIdentifier
        self.keychainService = keychainService
    }

    public static func production(host: String = "www.xn--dqry4os3s3gb.com") -> OneEnvironment {
        var comps = URLComponents()
        comps.scheme = "https"
        comps.host = host
        let url = comps.url ?? URL(fileURLWithPath: "/")
        return OneEnvironment(apiBaseURL: url)
    }

    public func endpoint(_ path: String) -> URL {
        let trimmed = path.hasPrefix("/") ? String(path.dropFirst()) : path
        return apiBaseURL.appendingPathComponent(trimmed)
    }
}
