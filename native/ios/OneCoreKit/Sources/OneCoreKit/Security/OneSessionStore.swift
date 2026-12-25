import Foundation
import Security

public struct OneSessionCredentials: Codable, Sendable, Equatable {
    public let userId: String
    public let accessToken: String
    public let isGuest: Bool
    public let updatedAt: Date

    public init(userId: String, accessToken: String, isGuest: Bool = false, updatedAt: Date = Date()) {
        self.userId = userId
        self.accessToken = accessToken
        self.isGuest = isGuest
        self.updatedAt = updatedAt
    }

    /// Strict privacy-isolated storage namespace per user (prevents cross-account or guest leakage).
    public var privacyNamespace: String {
        let safeId = userId.replacingOccurrences(of: "[^A-Za-z0-9_-]", with: "_", options: .regularExpression)
        return isGuest ? "guest_\(safeId)" : "user_\(safeId)"
    }
}

public protocol OneSessionStoring: Sendable {
    func save(_ credentials: OneSessionCredentials) throws
    func load() -> OneSessionCredentials?
    func clear()
}

public final class OneKeychainSessionStore: OneSessionStoring {
    private let service: String
    private let account: String
    private let accessGroup: String?

    public init(
        service: String = "com.earthone.ios.session",
        account: String = "primary-session",
        accessGroup: String? = nil
    ) {
        self.service = service
        self.account = account
        self.accessGroup = accessGroup
    }

    public func save(_ credentials: OneSessionCredentials) throws {
        let data = try JSONEncoder().encode(credentials)
        var query = baseQuery()
        SecItemDelete(query as CFDictionary)
        query[kSecValueData as String] = data
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status), userInfo: [
                NSLocalizedDescriptionKey: "Keychain session save failed (\(status))"
            ])
        }
    }

    public func load() -> OneSessionCredentials? {
        var query = baseQuery()
        query[kSecReturnData as String] = kCFBooleanTrue
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(OneSessionCredentials.self, from: data)
    }

    public func clear() {
        SecItemDelete(baseQuery() as CFDictionary)
    }

    private func baseQuery() -> [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        if let accessGroup {
            q[kSecAttrAccessGroup as String] = accessGroup
        }
        return q
    }
}

public final class OneInMemorySessionStore: OneSessionStoring, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: OneSessionCredentials?

    public init(initial: OneSessionCredentials? = nil) {
        self.stored = initial
    }

    public func save(_ credentials: OneSessionCredentials) throws {
        lock.lock(); defer { lock.unlock() }
        stored = credentials
    }

    public func load() -> OneSessionCredentials? {
        lock.lock(); defer { lock.unlock() }
        return stored
    }

    public func clear() {
        lock.lock(); defer { lock.unlock() }
        stored = nil
    }
}
