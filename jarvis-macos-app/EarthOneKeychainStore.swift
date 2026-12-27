import Foundation
import Security

/// Thread-safe macOS Keychain credential store for auth tokens and third-party API keys.
/// Automatically migrates legacy plaintext UserDefaults keys into Keychain on first launch.
final class EarthOneKeychainStore: @unchecked Sendable {
    static let shared = EarthOneKeychainStore()

    private let service = "com.earthone.jarvis.credentials"
    private let lock = NSLock()
    private var migrated = false

    private static let legacySecretKeys: [String] = [
        "one_auth_token",
        "one_ai_custom_key",
        "one_own_img_gemini_key",
        "one_own_img_openai_key",
        "one_own_img_bfl_key"
    ]

    private init() {}

    func migrateLegacyCredentialsIfNeeded() {
        lock.lock()
        if migrated {
            lock.unlock()
            return
        }
        migrated = true
        lock.unlock()

        for key in Self.legacySecretKeys {
            if let legacy = UserDefaults.standard.string(forKey: key),
               !legacy.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                if loadSecret(forKey: key).isEmpty {
                    _ = saveSecret(legacy, forKey: key)
                }
                UserDefaults.standard.removeObject(forKey: key)
            }
        }
    }

    func loadSecret(forKey account: String) -> String {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecSuccess,
           let data = item as? Data,
           let str = String(data: data, encoding: .utf8),
           !str.isEmpty {
            return str
        }
        // Fallback read for unmigrated callers before removing legacy key
        if let legacy = UserDefaults.standard.string(forKey: account), !legacy.isEmpty {
            _ = saveSecret(legacy, forKey: account)
            UserDefaults.standard.removeObject(forKey: account)
            return legacy
        }
        return ""
    }

    @discardableResult
    func saveSecret(_ value: String, forKey account: String) -> Bool {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            deleteSecret(forKey: account)
            return true
        }
        guard let data = trimmed.data(using: .utf8) else { return false }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock
        ]
        let updateStatus = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if updateStatus == errSecSuccess {
            UserDefaults.standard.removeObject(forKey: account)
            return true
        }
        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
        if addStatus == errSecSuccess {
            UserDefaults.standard.removeObject(forKey: account)
            return true
        }
        return false
    }

    func deleteSecret(forKey account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(query as CFDictionary)
        UserDefaults.standard.removeObject(forKey: account)
    }
}
