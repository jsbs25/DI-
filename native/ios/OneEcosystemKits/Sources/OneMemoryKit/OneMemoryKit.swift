import Foundation
import OneCoreKit
import OneSecurityKit

public enum OneMemoryTier: String, Codable, CaseIterable, Sendable {
    case working, episodic, semantic, procedural, project, userPreference, knowledge
}

public struct OneScopedMemoryRecord: Identifiable, Codable, Sendable {
    public let id: String
    public let tier: OneMemoryTier
    public let key: String
    public var value: String
    public let userScope: String
    public let provenance: String
    public var updatedAt: Date

    public init(id: String = UUID().uuidString, tier: OneMemoryTier, key: String, value: String, userScope: String, provenance: String, updatedAt: Date = Date()) {
        self.id = id
        self.tier = tier
        self.key = key
        self.value = value
        self.userScope = userScope
        self.provenance = provenance
        self.updatedAt = updatedAt
    }
}

public actor OneMemoryStore {
    private var records: [OneScopedMemoryRecord] = []

    public init() {}

    public func upsert(_ record: OneScopedMemoryRecord) -> Bool {
        guard OneSecurityPolicy.validateScopeIsolation(source: record.userScope, target: record.userScope) else { return false }
        records.removeAll { $0.key == record.key && $0.userScope == record.userScope }
        records.append(record)
        return true
    }

    public func query(userScope: String, tier: OneMemoryTier? = nil) -> [OneScopedMemoryRecord] {
        records.filter { rec in
            guard OneSecurityPolicy.validateScopeIsolation(source: rec.userScope, target: userScope) else { return false }
            guard rec.userScope == userScope else { return false }
            return tier == nil || rec.tier == tier
        }
    }
}
