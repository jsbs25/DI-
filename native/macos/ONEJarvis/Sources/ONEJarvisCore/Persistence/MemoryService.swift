import Foundation
import CryptoKit

public enum MemoryDomain: String, Codable, CaseIterable, Identifiable, Sendable {
    case preference = "Preference"
    case project = "Project"
    case appEnvironment = "App Environment"
    case taskHistory = "Task History"
    case toolUsage = "Tool Usage"
    case failureLesson = "Failure Lesson"
    case workflow = "Workflow"

    public var id: String { rawValue }
}

public struct MemoryItem: Identifiable, Codable, Sendable, Equatable {
    public let id: String
    public let domain: MemoryDomain
    public var key: String
    public var value: String
    public let createdAt: Date
    public var updatedAt: Date
    // Phase 5 P1.2 Canonical Provenance & Multi-User Isolation Metadata (backward-compatible)
    public var source: String
    public var category: String
    public var userScope: String

    enum CodingKeys: String, CodingKey {
        case id, domain, key, value, createdAt, updatedAt, source, category, userScope
    }

    public init(
        id: String = UUID().uuidString,
        domain: MemoryDomain,
        key: String,
        value: String,
        createdAt: Date = Date(),
        updatedAt: Date = Date(),
        source: String = "native-core",
        category: String = "",
        userScope: String = "default"
    ) {
        self.id = id
        self.domain = domain
        self.key = key
        self.value = value
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.source = source
        self.category = category
        self.userScope = userScope
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.domain = try c.decode(MemoryDomain.self, forKey: .domain)
        self.key = try c.decode(String.self, forKey: .key)
        self.value = try c.decode(String.self, forKey: .value)
        self.createdAt = try c.decode(Date.self, forKey: .createdAt)
        self.updatedAt = try c.decode(Date.self, forKey: .updatedAt)
        self.source = (try? c.decodeIfPresent(String.self, forKey: .source)) ?? "native-core"
        self.category = (try? c.decodeIfPresent(String.self, forKey: .category)) ?? ""
        self.userScope = (try? c.decodeIfPresent(String.self, forKey: .userScope)) ?? "default"
    }
}

public struct MemoryMigrationReport: Codable, Sendable, Equatable {
    public let sourceName: String
    public let totalCandidates: Int
    public let importedCount: Int
    public let skippedDuplicates: Int
    public let conflictsResolved: Int
    public let blockedSecrets: Int
    public let totalItemsAfter: Int
    public let storeSHA256After: String
    public let timestamp: Date

    public init(
        sourceName: String,
        totalCandidates: Int,
        importedCount: Int,
        skippedDuplicates: Int,
        conflictsResolved: Int,
        blockedSecrets: Int,
        totalItemsAfter: Int,
        storeSHA256After: String,
        timestamp: Date = Date()
    ) {
        self.sourceName = sourceName
        self.totalCandidates = totalCandidates
        self.importedCount = importedCount
        self.skippedDuplicates = skippedDuplicates
        self.conflictsResolved = conflictsResolved
        self.blockedSecrets = blockedSecrets
        self.totalItemsAfter = totalItemsAfter
        self.storeSHA256After = storeSHA256After
        self.timestamp = timestamp
    }
}

/// Canonical Local-First 7-Domain Persistent Memory Store (Phase 5 P1.2)
/// - Automatic credential/secret blocking
/// - Multi-user scope isolation (e.g. "default", "夫妻001", "夫妻002")
/// - Provenance, category & timestamp preservation
/// - Deterministic deduplication & conflict resolution during migration
public final class MemoryService: @unchecked Sendable {
    public static let shared = MemoryService()

    private let lock = NSLock()
    private let fileURL: URL
    private var items: [MemoryItem] = []

    public init(storageURL: URL? = nil) {
        if let storageURL {
            self.fileURL = storageURL
        } else {
            let dir = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".one-jarvis/native-memory", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            self.fileURL = dir.appendingPathComponent("memories.json")
        }
        load()
    }

    public static func containsSensitiveSecret(_ text: String) -> Bool {
        let patterns = [
            "(?i)(password|passwd|pwd)\\s*[:=]\\s*\\S+",
            "(?i)(api[_-]?key|secret|access[_-]?token|bearer)\\s*[:=]?\\s*[A-Za-z0-9_\\-\\.]{12,}",
            "sk-[A-Za-z0-9]{16,}",
            "ghp_[A-Za-z0-9]{16,}",
            "e1p_[A-Za-z0-9]{32,}",
            "-----BEGIN [A-Z ]+ PRIVATE KEY-----"
        ]
        return patterns.contains { text.range(of: $0, options: .regularExpression) != nil }
    }

    private func load() {
        guard let data = try? Data(contentsOf: fileURL),
              let decoded = try? JSONDecoder().decode([MemoryItem].self, from: data) else {
            items = []
            return
        }
        items = decoded
    }

    private func persistLocked() {
        let dir = fileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(items) {
            try? data.write(to: fileURL, options: .atomic)
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: fileURL.path)
        }
    }

    /// Preserved 3-argument signature for full backward compatibility.
    @discardableResult
    public func remember(domain: MemoryDomain, key: String, value: String) -> Bool {
        remember(domain: domain, key: key, value: value, source: "native-core", category: "", userScope: "default")
    }

    /// Extended canonical remember with provenance, category, and userScope isolation.
    @discardableResult
    public func remember(
        domain: MemoryDomain,
        key: String,
        value: String,
        source: String,
        category: String = "",
        userScope: String = "default"
    ) -> Bool {
        let cleanKey = key.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanVal = value.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanScope = userScope.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "default" : userScope
        guard !cleanKey.isEmpty, !cleanVal.isEmpty else { return false }
        guard !Self.containsSensitiveSecret(cleanKey), !Self.containsSensitiveSecret(cleanVal) else {
            DiagnosticLogger.shared.log("Blocked sensitive secret from entering MemoryService (source=\(source))", category: "memory", level: "WARN")
            return false
        }
        lock.withLock {
            let now = Date()
            if let idx = items.firstIndex(where: {
                $0.domain == domain &&
                $0.userScope.caseInsensitiveCompare(cleanScope) == .orderedSame &&
                $0.key.caseInsensitiveCompare(cleanKey) == .orderedSame
            }) {
                items[idx].value = cleanVal
                items[idx].updatedAt = now
                if !source.isEmpty { items[idx].source = source }
                if !category.isEmpty { items[idx].category = category }
            } else {
                items.insert(
                    MemoryItem(
                        domain: domain,
                        key: cleanKey,
                        value: cleanVal,
                        createdAt: now,
                        updatedAt: now,
                        source: source,
                        category: category,
                        userScope: cleanScope
                    ),
                    at: 0
                )
            }
            if items.count > 400 {
                items = Array(items.prefix(400))
            }
            persistLocked()
        }
        return true
    }

    /// Preserved 2-argument query signature for backward compatibility.
    public func allItems(domain: MemoryDomain? = nil, query: String = "") -> [MemoryItem] {
        allItems(domain: domain, query: query, userScope: nil)
    }

    /// Scope-aware retrieval preserving user isolation (e.g., 夫妻001 vs 夫妻002).
    public func allItems(domain: MemoryDomain? = nil, query: String = "", userScope: String?) -> [MemoryItem] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let scopeFilter = userScope?.trimmingCharacters(in: .whitespacesAndNewlines)
        return lock.withLock {
            items.filter { item in
                let domainMatch = (domain == nil || item.domain == domain)
                let scopeMatch = (scopeFilter == nil || scopeFilter!.isEmpty || item.userScope.caseInsensitiveCompare(scopeFilter!) == .orderedSame)
                let qMatch = q.isEmpty || item.key.lowercased().contains(q) || item.value.lowercased().contains(q) || item.category.lowercased().contains(q)
                return domainMatch && scopeMatch && qMatch
            }
        }
    }

    public func delete(id: String) {
        lock.withLock {
            items.removeAll { $0.id == id }
            persistLocked()
        }
    }

    public func delete(userScope: String, domain: MemoryDomain, key: String) {
        lock.withLock {
            items.removeAll {
                $0.userScope.caseInsensitiveCompare(userScope) == .orderedSame &&
                $0.domain == domain &&
                $0.key.caseInsensitiveCompare(key) == .orderedSame
            }
            persistLocked()
        }
    }

    /// Safe, idempotent migration of external memory entries (Engine A / AI Center Vault) into canonical MemoryService.
    /// - Blocks secrets
    /// - Detects exact duplicates
    /// - Resolves key conflicts deterministically (newest `updatedAt` wins, original `createdAt` & provenance preserved)
    public func migrateExternalItems(_ incoming: [MemoryItem], sourceName: String) -> MemoryMigrationReport {
        var imported = 0
        var skippedDuplicates = 0
        var conflictsResolved = 0
        var blockedSecrets = 0
        var totalAfter = 0

        lock.withLock {
            for candidate in incoming {
                if Self.containsSensitiveSecret(candidate.key) || Self.containsSensitiveSecret(candidate.value) {
                    blockedSecrets += 1
                    DiagnosticLogger.shared.log("Migration [\(sourceName)] blocked secret entry key=\(candidate.key.prefix(24))", category: "memory", level: "WARN")
                    continue
                }

                let scope = candidate.userScope.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "default" : candidate.userScope
                if let idx = items.firstIndex(where: {
                    $0.domain == candidate.domain &&
                    $0.userScope.caseInsensitiveCompare(scope) == .orderedSame &&
                    $0.key.caseInsensitiveCompare(candidate.key) == .orderedSame
                }) {
                    let existing = items[idx]
                    if existing.value == candidate.value {
                        skippedDuplicates += 1
                    } else {
                        // Conflict resolution: newest updatedAt wins; preserve earliest createdAt & provenance
                        if candidate.updatedAt > existing.updatedAt {
                            let earliestCreated = min(existing.createdAt, candidate.createdAt)
                            items[idx] = MemoryItem(
                                id: existing.id,
                                domain: candidate.domain,
                                key: candidate.key,
                                value: candidate.value,
                                createdAt: earliestCreated,
                                updatedAt: candidate.updatedAt,
                                source: candidate.source.isEmpty ? sourceName : candidate.source,
                                category: candidate.category.isEmpty ? existing.category : candidate.category,
                                userScope: scope
                            )
                        }
                        conflictsResolved += 1
                    }
                } else {
                    var copy = candidate
                    if copy.source.isEmpty { copy.source = sourceName }
                    copy.userScope = scope
                    items.insert(copy, at: 0)
                    imported += 1
                }
            }
            if items.count > 400 {
                items = Array(items.prefix(400))
            }
            persistLocked()
            totalAfter = items.count
        }

        let sha = storeSHA256()
        let report = MemoryMigrationReport(
            sourceName: sourceName,
            totalCandidates: incoming.count,
            importedCount: imported,
            skippedDuplicates: skippedDuplicates,
            conflictsResolved: conflictsResolved,
            blockedSecrets: blockedSecrets,
            totalItemsAfter: totalAfter,
            storeSHA256After: sha
        )
        DiagnosticLogger.shared.log(
            "Memory migration [\(sourceName)] complete: imported=\(imported) dupes=\(skippedDuplicates) conflicts=\(conflictsResolved) blockedSecrets=\(blockedSecrets) total=\(totalAfter) sha256=\(sha.prefix(12))",
            category: "memory"
        )
        return report
    }

    public func storeSHA256() -> String {
        guard let data = try? Data(contentsOf: fileURL) else { return "" }
        let digest = SHA256.hash(data: data)
        return digest.map { String(format: "%02x", $0) }.joined()
    }
}
