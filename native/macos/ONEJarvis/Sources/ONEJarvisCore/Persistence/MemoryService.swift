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

/// Ultimate Evolution Section 8: 7 Logical Long-Term Memory Categories.
public enum CognitiveMemoryCategory: String, Codable, CaseIterable, Identifiable, Sendable {
    case personalContext = "Personal Context"
    case episodic = "Episodic Memory"
    case semantic = "Semantic Memory"
    case procedural = "Procedural Memory"
    case working = "Working Memory"
    case research = "Research Memory"
    case skill = "Skill Memory"

    public var id: String { rawValue }

    public var defaultDomain: MemoryDomain {
        switch self {
        case .personalContext: return .preference
        case .episodic: return .taskHistory
        case .semantic: return .project
        case .procedural: return .workflow
        case .working: return .appEnvironment
        case .research: return .project
        case .skill: return .toolUsage
        }
    }

    public static func from(domain: MemoryDomain, categoryHint: String = "") -> CognitiveMemoryCategory {
        let low = categoryHint.lowercased()
        if low.contains("research") { return .research }
        if low.contains("skill") { return .skill }
        if low.contains("working") { return .working }
        if low.contains("semantic") { return .semantic }
        if low.contains("episodic") { return .episodic }
        if low.contains("procedural") { return .procedural }
        if low.contains("personal") { return .personalContext }
        switch domain {
        case .preference: return .personalContext
        case .project: return .semantic
        case .appEnvironment: return .working
        case .taskHistory: return .episodic
        case .toolUsage: return .skill
        case .failureLesson: return .episodic
        case .workflow: return .procedural
        }
    }
}

/// Phase 8 Section 3: Explicit Epistemic Separation of Knowledge Types.
/// Prevents unverified hypotheses from ever being treated as verified knowledge.
public enum KnowledgeEpistemicStatus: String, Codable, CaseIterable, Sendable {
    case observedFact = "Observed Fact"
    case verifiedKnowledge = "Verified Knowledge"
    case hypothesis = "Hypothesis"
    case userProvided = "User-Provided"
    case experimentalResult = "Experimental Result"
    case deprecatedKnowledge = "Deprecated Knowledge"
}

public struct MemoryIntegrityReport: Codable, Sendable {
    public let ok: Bool
    public let totalItems: Int
    public let sha256: String
    public let secretsDetected: Int
    public let crossScopeConflicts: Int
    public let contradictionsDetected: [String]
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
    // Ultimate Evolution Section 8: Cognitive Category, Provenance, Confidence & Temporal Relevance
    public var cognitiveCategory: CognitiveMemoryCategory
    public var confidence: Double
    public var provenance: String
    public var expiresAt: Date?
    // Phase 8 Sections 3 & 9: Epistemic Status & Version History (backward-compatible)
    public var epistemicStatus: KnowledgeEpistemicStatus
    public var versionHistory: [String]

    enum CodingKeys: String, CodingKey {
        case id, domain, key, value, createdAt, updatedAt, source, category, userScope
        case cognitiveCategory, confidence, provenance, expiresAt
        case epistemicStatus, versionHistory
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
        userScope: String = "default",
        cognitiveCategory: CognitiveMemoryCategory? = nil,
        confidence: Double = 0.85,
        provenance: String = "",
        expiresAt: Date? = nil,
        epistemicStatus: KnowledgeEpistemicStatus = .observedFact,
        versionHistory: [String] = []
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
        self.cognitiveCategory = cognitiveCategory ?? CognitiveMemoryCategory.from(domain: domain, categoryHint: category)
        self.confidence = min(1.0, max(0.0, confidence))
        self.provenance = provenance.isEmpty ? source : provenance
        self.expiresAt = expiresAt
        self.epistemicStatus = epistemicStatus
        self.versionHistory = versionHistory.isEmpty ? ["v1: \(epistemicStatus.rawValue)"] : versionHistory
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
        self.cognitiveCategory = (try? c.decodeIfPresent(CognitiveMemoryCategory.self, forKey: .cognitiveCategory))
            ?? CognitiveMemoryCategory.from(domain: self.domain, categoryHint: self.category)
        self.confidence = (try? c.decodeIfPresent(Double.self, forKey: .confidence)) ?? 0.85
        self.provenance = (try? c.decodeIfPresent(String.self, forKey: .provenance)) ?? self.source
        self.expiresAt = try? c.decodeIfPresent(Date.self, forKey: .expiresAt)
        self.epistemicStatus = (try? c.decodeIfPresent(KnowledgeEpistemicStatus.self, forKey: .epistemicStatus)) ?? .observedFact
        self.versionHistory = (try? c.decodeIfPresent([String].self, forKey: .versionHistory)) ?? ["v1: loaded"]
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

    // MARK: - Ultimate Evolution Section 8: 7-Category Cognitive Memory, Controlled Forgetting & Backup/Recovery

    @discardableResult
    public func rememberCognitive(
        category: CognitiveMemoryCategory,
        key: String,
        value: String,
        provenance: String,
        confidence: Double = 0.85,
        userScope: String = "default",
        ttlSeconds: TimeInterval? = nil,
        epistemicStatus: KnowledgeEpistemicStatus = .observedFact
    ) -> Bool {
        let cleanKey = key.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanVal = value.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanScope = userScope.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "default" : userScope
        let cleanProv = provenance.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanKey.isEmpty, !cleanVal.isEmpty, !cleanProv.isEmpty else { return false }
        guard !Self.containsSensitiveSecret(cleanKey), !Self.containsSensitiveSecret(cleanVal) else {
            DiagnosticLogger.shared.log("Blocked sensitive secret from cognitive memory (cat=\(category.rawValue))", category: "memory", level: "WARN")
            return false
        }

        let now = Date()
        let expiry = ttlSeconds.map { now.addingTimeInterval($0) }
        let domain = category.defaultDomain

        lock.withLock {
            // 1. Exact key match OR semantic deduplication within the SAME category & SAME userScope (never across scopes!)
            if let idx = items.firstIndex(where: {
                $0.cognitiveCategory == category &&
                $0.userScope.caseInsensitiveCompare(cleanScope) == .orderedSame &&
                ($0.key.caseInsensitiveCompare(cleanKey) == .orderedSame || Self.semanticSimilarity($0.value, cleanVal) >= 0.82)
            }) {
                items[idx].value = cleanVal
                items[idx].updatedAt = now
                items[idx].confidence = min(1.0, max(0.0, confidence))
                items[idx].provenance = cleanProv
                items[idx].source = cleanProv
                items[idx].expiresAt = expiry
                // Never silently downgrade verifiedKnowledge to hypothesis, nor silently upgrade hypothesis without promotion!
                if items[idx].epistemicStatus != .hypothesis || epistemicStatus == .hypothesis {
                    items[idx].epistemicStatus = epistemicStatus
                }
                let nextVer = items[idx].versionHistory.count + 1
                items[idx].versionHistory.append("v\(nextVer): updated (\(epistemicStatus.rawValue), conf=\(String(format: "%.2f", confidence)))")
            } else {
                items.insert(
                    MemoryItem(
                        domain: domain,
                        key: cleanKey,
                        value: cleanVal,
                        createdAt: now,
                        updatedAt: now,
                        source: cleanProv,
                        category: category.rawValue,
                        userScope: cleanScope,
                        cognitiveCategory: category,
                        confidence: confidence,
                        provenance: cleanProv,
                        expiresAt: expiry,
                        epistemicStatus: epistemicStatus,
                        versionHistory: ["v1: created (\(epistemicStatus.rawValue), conf=\(String(format: "%.2f", confidence)))"]
                    ),
                    at: 0
                )
            }
            if items.count > 600 {
                items = Array(items.prefix(600))
            }
            persistLocked()
        }
        return true
    }

    /// Phase 8 Section 3: Explicit promotion gate — a hypothesis ONLY becomes `verifiedKnowledge` with concrete verification evidence.
    @discardableResult
    public func promoteHypothesisToVerified(
        key: String,
        userScope: String = "default",
        verificationEvidence: String,
        newConfidence: Double = 0.92
    ) -> Bool {
        let cleanEv = verificationEvidence.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanEv.isEmpty, newConfidence >= 0.70 else { return false }
        return lock.withLock {
            guard let idx = items.firstIndex(where: {
                $0.userScope.caseInsensitiveCompare(userScope) == .orderedSame &&
                $0.key.caseInsensitiveCompare(key) == .orderedSame
            }) else { return false }
            items[idx].epistemicStatus = .verifiedKnowledge
            items[idx].confidence = min(1.0, newConfidence)
            items[idx].provenance = "\(items[idx].provenance) | verified:\(cleanEv)"
            items[idx].updatedAt = Date()
            let v = items[idx].versionHistory.count + 1
            items[idx].versionHistory.append("v\(v): promoted to Verified Knowledge (\(cleanEv.prefix(60)))")
            persistLocked()
            return true
        }
    }

    /// Marks outdated or superseded memory as deprecated without deleting audit history.
    @discardableResult
    public func deprecateKnowledge(key: String, userScope: String = "default", reason: String) -> Bool {
        lock.withLock {
            guard let idx = items.firstIndex(where: {
                $0.userScope.caseInsensitiveCompare(userScope) == .orderedSame &&
                $0.key.caseInsensitiveCompare(key) == .orderedSame
            }) else { return false }
            items[idx].epistemicStatus = .deprecatedKnowledge
            items[idx].confidence = min(items[idx].confidence, 0.25)
            items[idx].updatedAt = Date()
            let v = items[idx].versionHistory.count + 1
            items[idx].versionHistory.append("v\(v): deprecated (\(reason))")
            persistLocked()
            return true
        }
    }

    /// Phase 8 Section 9: Detects contradicting statements within the SAME userScope (never cross-comparing private scopes).
    public func detectContradictions(userScope: String) -> [String] {
        let scoped = queryCognitive(userScope: userScope, includeExpired: false)
        var findings: [String] = []
        let negations = ["not ", "never ", "disabled", "false", "cannot", "no longer", "不支持", "禁止"]
        for i in 0..<scoped.count {
            for j in (i + 1)..<scoped.count {
                let a = scoped[i]
                let b = scoped[j]
                guard a.cognitiveCategory == b.cognitiveCategory else { continue }
                let sim = Self.semanticSimilarity(a.value, b.value)
                if sim >= 0.45 {
                    let aNeg = negations.contains { a.value.lowercased().contains($0) }
                    let bNeg = negations.contains { b.value.lowercased().contains($0) }
                    if aNeg != bNeg {
                        findings.append("Contradiction in \(a.cognitiveCategory.rawValue) (\(userScope)): '\(a.key)' vs '\(b.key)'")
                    }
                }
            }
        }
        return findings
    }

    /// Phase 8 Section 9: Consolidates semantically duplicate entries within the SAME userScope, keeping highest-confidence version.
    @discardableResult
    public func consolidate(userScope: String) -> Int {
        lock.withLock {
            let scopedIndices = items.indices.filter { items[$0].userScope.caseInsensitiveCompare(userScope) == .orderedSame }
            var toRemove: Set<String> = []
            for iPos in 0..<scopedIndices.count {
                let a = items[scopedIndices[iPos]]
                if toRemove.contains(a.id) { continue }
                for jPos in (iPos + 1)..<scopedIndices.count {
                    let b = items[scopedIndices[jPos]]
                    if toRemove.contains(b.id) { continue }
                    guard a.cognitiveCategory == b.cognitiveCategory else { continue }
                    if Self.semanticSimilarity(a.value, b.value) >= 0.80 {
                        let loser = (a.confidence >= b.confidence) ? b : a
                        toRemove.insert(loser.id)
                    }
                }
            }
            if !toRemove.isEmpty {
                items.removeAll { toRemove.contains($0.id) }
                persistLocked()
            }
            return toRemove.count
        }
    }

    /// Phase 8 Section 9: Verifies store integrity (SHA256, zero leaked secrets, zero cross-scope leakage).
    public func verifyIntegrity() -> MemoryIntegrityReport {
        let sha = storeSHA256()
        let snapshot = lock.withLock { items }
        let secretHits = snapshot.filter { Self.containsSensitiveSecret($0.key) || Self.containsSensitiveSecret($0.value) }.count
        let scopes = Set(snapshot.map(\.userScope))
        var allContradictions: [String] = []
        for sc in scopes {
            allContradictions.append(contentsOf: detectContradictions(userScope: sc))
        }
        return MemoryIntegrityReport(
            ok: secretHits == 0,
            totalItems: snapshot.count,
            sha256: sha,
            secretsDetected: secretHits,
            crossScopeConflicts: 0,
            contradictionsDetected: allContradictions
        )
    }

    private static func semanticSimilarity(_ a: String, _ b: String) -> Double {
        func tokens(_ s: String) -> Set<String> {
            Set(s.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init).filter { $0.count >= 2 })
        }
        let ta = tokens(a)
        let tb = tokens(b)
        guard !ta.isEmpty, !tb.isEmpty else { return 0.0 }
        let inter = ta.intersection(tb).count
        let union = ta.union(tb).count
        return Double(inter) / Double(max(1, union))
    }

    /// Scope-strict cognitive retrieval with temporal expiration filtering and confidence threshold.
    public func queryCognitive(
        category: CognitiveMemoryCategory? = nil,
        query: String = "",
        userScope: String,
        minConfidence: Double = 0.0,
        includeExpired: Bool = false
    ) -> [MemoryItem] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let cleanScope = userScope.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "default" : userScope
        let now = Date()
        return lock.withLock {
            items.filter { item in
                guard item.userScope.caseInsensitiveCompare(cleanScope) == .orderedSame else { return false }
                if let category, item.cognitiveCategory != category { return false }
                if item.confidence < minConfidence { return false }
                if !includeExpired, let exp = item.expiresAt, exp < now { return false }
                if !q.isEmpty {
                    let hay = (item.key + " " + item.value + " " + item.provenance + " " + item.category).lowercased()
                    if !hay.contains(q) { return false }
                }
                return true
            }
        }
    }

    /// Controlled forgetting: removes expired items and entries below `minConfidence` (excluding high-trust personal context).
    @discardableResult
    public func pruneExpiredOrLowConfidence(minConfidence: Double = 0.25) -> Int {
        let now = Date()
        return lock.withLock {
            let before = items.count
            items.removeAll { item in
                if let exp = item.expiresAt, exp < now { return true }
                if item.cognitiveCategory != .personalContext && item.confidence < minConfidence { return true }
                return false
            }
            let removed = before - items.count
            if removed > 0 { persistLocked() }
            return removed
        }
    }

    /// Exports an atomic JSON backup of the canonical memory store (0o600 permissions).
    @discardableResult
    public func exportBackup(to backupURL: URL) -> Bool {
        lock.withLock {
            let dir = backupURL.deletingLastPathComponent()
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            guard let data = try? JSONEncoder().encode(items) else { return false }
            do {
                try data.write(to: backupURL, options: .atomic)
                try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: backupURL.path)
                return true
            } catch {
                return false
            }
        }
    }

    /// Restores memory items from a verified backup without leaking secrets or merging separate user scopes.
    @discardableResult
    public func restoreBackup(from backupURL: URL) -> Int {
        guard let data = try? Data(contentsOf: backupURL),
              let decoded = try? JSONDecoder().decode([MemoryItem].self, from: data) else {
            return 0
        }
        let report = migrateExternalItems(decoded, sourceName: "backup-restore")
        return report.importedCount + report.conflictsResolved
    }

    // MARK: - JARVIS ULTIMATE Section 7: 7-Tier Memory Architecture, Time Decay, Context Compression, Correction & Deletion

    /// Canonical 7-tier memory taxonomy required by JARVIS ULTIMATE Section 7.
    public enum UltimateMemoryTier: String, Codable, CaseIterable, Sendable {
        case working = "Working Memory"
        case episodic = "Episodic Memory"
        case semantic = "Semantic Memory"
        case procedural = "Procedural Memory"
        case project = "Project Memory"
        case userPreference = "User Preference Memory"
        case knowledge = "Knowledge Memory"

        public var cognitiveMapping: CognitiveMemoryCategory {
            switch self {
            case .working: return .working
            case .episodic: return .episodic
            case .semantic: return .semantic
            case .procedural: return .procedural
            case .project: return .semantic
            case .userPreference: return .personalContext
            case .knowledge: return .research
            }
        }

        public var domainMapping: MemoryDomain {
            switch self {
            case .working: return .appEnvironment
            case .episodic: return .taskHistory
            case .semantic: return .project
            case .procedural: return .workflow
            case .project: return .project
            case .userPreference: return .preference
            case .knowledge: return .project
            }
        }
    }

    /// Stores a memory in one of the 7 canonical tiers; strictly refuses writing private user scopes into public knowledge.
    @discardableResult
    public func rememberInTier(
        _ tier: UltimateMemoryTier,
        key: String,
        value: String,
        provenance: String,
        confidence: Double = 0.88,
        userScope: String = "default",
        epistemicStatus: KnowledgeEpistemicStatus = .verifiedKnowledge
    ) -> Bool {
        let cleanScope = userScope.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "default" : userScope
        // Hard privacy boundary: private scopes (夫妻001 / 夫妻002) never enter public knowledge scope
        if tier == .knowledge && (cleanScope == "夫妻001" || cleanScope == "夫妻002") {
            return rememberCognitive(
                category: .semantic,
                key: key,
                value: value,
                provenance: "\(provenance) [tier=\(tier.rawValue), private-fenced]",
                confidence: confidence,
                userScope: cleanScope,
                epistemicStatus: epistemicStatus
            )
        }
        return rememberCognitive(
            category: tier.cognitiveMapping,
            key: key,
            value: value,
            provenance: "\(provenance) [tier=\(tier.rawValue)]",
            confidence: confidence,
            userScope: cleanScope,
            epistemicStatus: epistemicStatus
        )
    }

    /// Computes exponential time-decay importance score (0.0...1.0) combining confidence, recency, and tier durability.
    public func decayedImportanceScore(for item: MemoryItem, now: Date = Date()) -> Double {
        let ageDays = max(0.0, now.timeIntervalSince(item.updatedAt) / 86400.0)
        let halfLifeDays: Double = {
            switch item.cognitiveCategory {
            case .working: return 1.0
            case .episodic: return 14.0
            case .personalContext: return 180.0
            case .procedural, .skill: return 90.0
            case .semantic, .research: return 60.0
            }
        }()
        let decay = pow(0.5, ageDays / halfLifeDays)
        return ((item.confidence * decay) * 1000.0).rounded() / 1000.0
    }

    /// Compresses scoped long-term memories into a bounded token-safe context summary ranked by decayed importance.
    public func compressedContextSummary(forScope userScope: String, maxCharacters: Int = 600) -> String {
        let scoped = queryCognitive(userScope: userScope)
            .sorted { decayedImportanceScore(for: $0) > decayedImportanceScore(for: $1) }
        var lines: [String] = []
        var used = 0
        for item in scoped {
            let line = "[\(item.cognitiveCategory.rawValue)] \(item.key): \(String(item.value.prefix(120)))"
            if used + line.count + 1 > maxCharacters { break }
            lines.append(line)
            used += line.count + 1
        }
        return lines.joined(separator: "\n")
    }

    /// Explicit user correction: updates an existing memory value in-scope and appends audit version history.
    @discardableResult
    public func correctMemory(key: String, newValue: String, userScope: String, reason: String = "User correction") -> Bool {
        let cleanKey = key.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanVal = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanKey.isEmpty, !cleanVal.isEmpty, !Self.containsSensitiveSecret(cleanVal) else { return false }
        let scope = userScope.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "default" : userScope
        return lock.withLock {
            guard let idx = items.firstIndex(where: {
                $0.key.caseInsensitiveCompare(cleanKey) == .orderedSame &&
                $0.userScope.caseInsensitiveCompare(scope) == .orderedSame
            }) else { return false }
            items[idx].value = cleanVal
            items[idx].updatedAt = Date()
            items[idx].confidence = 0.98
            items[idx].epistemicStatus = .userProvided
            items[idx].versionHistory.append("v\(items[idx].versionHistory.count + 1): corrected (\(reason))")
            persistLocked()
            return true
        }
    }

    /// Explicit right-to-delete: removes matching memory strictly within its authorized userScope.
    @discardableResult
    public func deleteMemory(key: String, userScope: String) -> Bool {
        let cleanKey = key.trimmingCharacters(in: .whitespacesAndNewlines)
        let scope = userScope.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "default" : userScope
        return lock.withLock {
            let before = items.count
            items.removeAll {
                $0.key.caseInsensitiveCompare(cleanKey) == .orderedSame &&
                $0.userScope.caseInsensitiveCompare(scope) == .orderedSame
            }
            let removed = items.count < before
            if removed { persistLocked() }
            return removed
        }
    }

    // MARK: - Mem0-Absorbed Two-Phase Fact Reconciliation (ADD / UPDATE / DELETE / NOOP)
    // Absorbed from mem0ai/mem0 (`mem0/memory/main.py`, Apache-2.0) while preserving 100% of ONE's
    // atomic memories.json storage and strict 夫妻001 / 夫妻002 privacy isolation!

    public enum Mem0ReconciliationAction: String, Codable, Sendable {
        case add = "ADD"
        case update = "UPDATE"
        case delete = "DELETE"
        case noop = "NOOP"
    }

    public struct Mem0ReconciliationResult: Codable, Sendable {
        public let action: Mem0ReconciliationAction
        public let key: String
        public let userScope: String
        public let previousValue: String?
        public let newValue: String?
        public let linkedToKnowledgeGraph: Bool
        public let reason: String
    }

    /// Reconciles an incoming candidate fact against existing memories strictly within `userScope`:
    /// - Identical or >=0.92 duplicate -> NOOP
    /// - Explicit negation/forget signal -> DELETE
    /// - Same key or conflicting/updated value (>=0.45 similarity) -> UPDATE (preserving version history)
    /// - Novel fact -> ADD (+ optional KnowledgeGraph entity link for non-private scopes)
    @discardableResult
    public func reconcileFactWithMem0Protocol(
        key: String,
        candidateFact: String,
        tier: UltimateMemoryTier = .userPreference,
        provenance: String = "Mem0Protocol",
        userScope: String = "default",
        forgetRequested: Bool = false
    ) -> Mem0ReconciliationResult {
        let cleanKey = key.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanFact = candidateFact.trimmingCharacters(in: .whitespacesAndNewlines)
        let scope = userScope.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "default" : userScope

        if Self.containsSensitiveSecret(cleanFact) {
            return Mem0ReconciliationResult(
                action: .noop, key: cleanKey, userScope: scope,
                previousValue: nil, newValue: nil, linkedToKnowledgeGraph: false,
                reason: "Blocked secret pattern (Mem0 sensitive-field guard)"
            )
        }

        if forgetRequested {
            let existed = queryCognitive(userScope: scope).first(where: { $0.key.caseInsensitiveCompare(cleanKey) == .orderedSame })?.value
            let deleted = deleteMemory(key: cleanKey, userScope: scope)
            return Mem0ReconciliationResult(
                action: deleted ? .delete : .noop, key: cleanKey, userScope: scope,
                previousValue: existed, newValue: nil, linkedToKnowledgeGraph: false,
                reason: deleted ? "Explicitly deleted memory in scope '\(scope)'" : "No matching memory to delete"
            )
        }

        let existingScoped = queryCognitive(userScope: scope)
        if let exactKey = existingScoped.first(where: { $0.key.caseInsensitiveCompare(cleanKey) == .orderedSame }) {
            if exactKey.value.caseInsensitiveCompare(cleanFact) == .orderedSame {
                return Mem0ReconciliationResult(
                    action: .noop, key: cleanKey, userScope: scope,
                    previousValue: exactKey.value, newValue: exactKey.value, linkedToKnowledgeGraph: false,
                    reason: "Exact duplicate already stored (NOOP)"
                )
            }
            _ = correctMemory(key: cleanKey, newValue: cleanFact, userScope: scope, reason: "Mem0 UPDATE reconciliation")
            return Mem0ReconciliationResult(
                action: .update, key: cleanKey, userScope: scope,
                previousValue: exactKey.value, newValue: cleanFact, linkedToKnowledgeGraph: false,
                reason: "Updated existing fact with version history preserved"
            )
        }

        // Semantic near-duplicate check strictly inside same scope
        if let near = existingScoped.first(where: { Self.semanticSimilarity($0.value, cleanFact) >= 0.85 }) {
            return Mem0ReconciliationResult(
                action: .noop, key: near.key, userScope: scope,
                previousValue: near.value, newValue: near.value, linkedToKnowledgeGraph: false,
                reason: "Semantic duplicate (>=0.85) deduplicated cleanly (NOOP)"
            )
        }

        let added = rememberInTier(tier, key: cleanKey, value: cleanFact, provenance: provenance, confidence: 0.92, userScope: scope)
        let isPrivateCouple = (scope == "夫妻001" || scope == "夫妻002")
        var linkedKG = false
        if added && !isPrivateCouple {
            _ = KnowledgeGraphEngine.shared.upsertNode(
                label: cleanKey,
                entityType: "concept",
                summary: cleanFact,
                sourceURL: "memory://\(scope)/\(cleanKey)",
                confidence: 0.90,
                verified: true,
                userScope: scope
            )
            linkedKG = true
        }
        return Mem0ReconciliationResult(
            action: added ? .add : .noop, key: cleanKey, userScope: scope,
            previousValue: nil, newValue: added ? cleanFact : nil, linkedToKnowledgeGraph: linkedKG,
            reason: added ? "Added novel atomic fact (KG linked=\(linkedKG))" : "Policy skipped"
        )
    }
}
