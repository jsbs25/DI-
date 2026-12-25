import Foundation

public struct OneUserProfile: Codable, Sendable, Equatable {
    public let id: String
    public let username: String?
    public let displayName: String?
    public let email: String?
    public let role: String?
}

public struct OneAuthResponse: Codable, Sendable {
    public let token: String?
    public let user: OneUserProfile?
}

public actor OneAuthService {
    private let api: OneAPIClient
    private let sessionStore: OneSessionStoring

    public init(api: OneAPIClient, sessionStore: OneSessionStoring) {
        self.api = api
        self.sessionStore = sessionStore
    }

    public func fetchCurrentUser() async throws -> OneUserProfile {
        let resp = try await api.sendJSON(path: "/api/auth/me", method: "GET", as: OneAuthResponse.self)
        guard let user = resp.user else { throw OneAPIError.unauthorized }
        return user
    }

    public func login(identifier: String, password: String) async throws -> OneUserProfile {
        let resp = try await api.sendJSON(
            path: "/api/auth/login",
            method: "POST",
            jsonBody: ["identifier": identifier, "password": password],
            as: OneAuthResponse.self
        )
        guard let user = resp.user else { throw OneAPIError.unauthorized }
        if let token = resp.token, !token.isEmpty {
            try sessionStore.save(OneSessionCredentials(userId: user.id, accessToken: token, isGuest: false))
        }
        return user
    }

    public func logout() async {
        _ = try? await api.sendJSON(path: "/api/auth/logout", method: "POST", as: OneAuthResponse.self)
        sessionStore.clear()
    }
}
