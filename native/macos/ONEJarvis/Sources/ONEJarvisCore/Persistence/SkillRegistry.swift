import Foundation

public struct JarvisSkill: Identifiable, Codable, Sendable {
    public let id: String
    public let name: String
    public let category: String
    public var description: String
    public let examplePrompt: String
    public let requiredCapabilities: [String]
    public var enabled: Bool
    public var version: Int
    public var verified: Bool
    public var learnedFromExecution: Bool
    public var verifiedSteps: [String]
    public var successCount: Int
    public var lastVerifiedAt: Date?
    // Ultimate Evolution Section 5: Rich Skill Contract Metadata (backward-compatible)
    public var purpose: String
    public var inputSchema: [String: String]
    public var outputSchema: [String: String]
    public var executionBoundaries: [String]
    public var testCases: [String]
    public var evaluationScore: Double
    public var versionHistory: [String]
    public var knownLimitations: [String]
    public var prerequisites: [String]
    public var reproducibleRuns: Int

    enum CodingKeys: String, CodingKey {
        case id, name, category, description, examplePrompt, requiredCapabilities
        case enabled, version, verified, learnedFromExecution, verifiedSteps, successCount, lastVerifiedAt
        case purpose, inputSchema, outputSchema, executionBoundaries, testCases
        case evaluationScore, versionHistory, knownLimitations, prerequisites, reproducibleRuns
    }

    public init(
        id: String,
        name: String,
        category: String,
        description: String,
        examplePrompt: String,
        requiredCapabilities: [String],
        enabled: Bool = true,
        version: Int = 1,
        verified: Bool = true,
        learnedFromExecution: Bool = false,
        verifiedSteps: [String] = [],
        successCount: Int = 0,
        lastVerifiedAt: Date? = nil,
        purpose: String = "",
        inputSchema: [String: String] = [:],
        outputSchema: [String: String] = [:],
        executionBoundaries: [String] = ["Authorized local macOS sandbox"],
        testCases: [String] = [],
        evaluationScore: Double = 1.0,
        versionHistory: [String] = [],
        knownLimitations: [String] = [],
        prerequisites: [String] = [],
        reproducibleRuns: Int = 1
    ) {
        self.id = id
        self.name = name
        self.category = category
        self.description = description
        self.examplePrompt = examplePrompt
        self.requiredCapabilities = requiredCapabilities
        self.enabled = enabled
        self.version = version
        self.verified = verified
        self.learnedFromExecution = learnedFromExecution
        self.verifiedSteps = verifiedSteps
        self.successCount = successCount
        self.lastVerifiedAt = lastVerifiedAt
        self.purpose = purpose.isEmpty ? description : purpose
        self.inputSchema = inputSchema
        self.outputSchema = outputSchema
        self.executionBoundaries = executionBoundaries
        self.testCases = testCases
        self.evaluationScore = min(1.0, max(0.0, evaluationScore))
        self.versionHistory = versionHistory.isEmpty ? ["v\(version): initial verified registration"] : versionHistory
        self.knownLimitations = knownLimitations
        self.prerequisites = prerequisites
        self.reproducibleRuns = reproducibleRuns
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.name = try c.decode(String.self, forKey: .name)
        self.category = try c.decode(String.self, forKey: .category)
        self.description = try c.decode(String.self, forKey: .description)
        self.examplePrompt = try c.decode(String.self, forKey: .examplePrompt)
        self.requiredCapabilities = (try? c.decodeIfPresent([String].self, forKey: .requiredCapabilities)) ?? []
        self.enabled = (try? c.decodeIfPresent(Bool.self, forKey: .enabled)) ?? true
        self.version = (try? c.decodeIfPresent(Int.self, forKey: .version)) ?? 1
        self.verified = (try? c.decodeIfPresent(Bool.self, forKey: .verified)) ?? false
        self.learnedFromExecution = (try? c.decodeIfPresent(Bool.self, forKey: .learnedFromExecution)) ?? false
        self.verifiedSteps = (try? c.decodeIfPresent([String].self, forKey: .verifiedSteps)) ?? []
        self.successCount = (try? c.decodeIfPresent(Int.self, forKey: .successCount)) ?? 0
        self.lastVerifiedAt = try? c.decodeIfPresent(Date.self, forKey: .lastVerifiedAt)
        self.purpose = (try? c.decodeIfPresent(String.self, forKey: .purpose)) ?? self.description
        self.inputSchema = (try? c.decodeIfPresent([String: String].self, forKey: .inputSchema)) ?? [:]
        self.outputSchema = (try? c.decodeIfPresent([String: String].self, forKey: .outputSchema)) ?? [:]
        self.executionBoundaries = (try? c.decodeIfPresent([String].self, forKey: .executionBoundaries)) ?? ["Authorized local macOS sandbox"]
        self.testCases = (try? c.decodeIfPresent([String].self, forKey: .testCases)) ?? []
        self.evaluationScore = (try? c.decodeIfPresent(Double.self, forKey: .evaluationScore)) ?? 1.0
        self.versionHistory = (try? c.decodeIfPresent([String].self, forKey: .versionHistory)) ?? ["v\(self.version): loaded"]
        self.knownLimitations = (try? c.decodeIfPresent([String].self, forKey: .knownLimitations)) ?? []
        self.prerequisites = (try? c.decodeIfPresent([String].self, forKey: .prerequisites)) ?? []
        self.reproducibleRuns = (try? c.decodeIfPresent(Int.self, forKey: .reproducibleRuns)) ?? 1
    }
}

/// Persistent, versioned Skill Registry (P4).
/// Learned skills are ONLY saved when backed by an actual verified execution (`verified == true` and real tool steps).
/// Unverified assumptions are strictly rejected from being stored as verified skills.
public final class SkillRegistry: @unchecked Sendable {
    public static let shared = SkillRegistry()

    private let lock = NSLock()
    private let storageURL: URL
    private var skills: [JarvisSkill]

    public init(storageURL: URL? = nil) {
        if let storageURL {
            self.storageURL = storageURL
        } else {
            let dir = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".one-jarvis/native-skills", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            self.storageURL = dir.appendingPathComponent("verified_skills.json")
        }
        self.skills = Self.defaultBuiltInSkills()
        loadPersistedLearnedSkills()
    }

    private static func defaultBuiltInSkills() -> [JarvisSkill] {
        [
            JarvisSkill(
                id: "youtube_8k_fullscreen",
                name: "YouTube 8K Fullscreen Autopilot",
                category: "Browser & Media",
                description: "Opens Safari/Chrome, searches YouTube, selects the highest-quality 8K/4K stream, plays it, enters fullscreen, and verifies visually.",
                examplePrompt: "Find an 8K video on YouTube and play it fullscreen.",
                requiredCapabilities: ["Automation", "Screen Recording", "Accessibility"],
                verifiedSteps: ["discoverApps", "openApp", "searchYouTube", "selectYouTubeVideo", "toggleFullscreen", "verifyResult"]
            ),
            JarvisSkill(
                id: "app_discovery_control",
                name: "macOS Application & Window Control",
                category: "Desktop Control",
                description: "Discovers installed and running Mac apps, launches or activates target applications, and focuses specific windows.",
                examplePrompt: "Discover installed apps and open Safari.",
                requiredCapabilities: ["Accessibility"],
                verifiedSteps: ["discoverApps", "openApp", "focusWindow", "verifyResult"]
            ),
            JarvisSkill(
                id: "screen_visual_audit",
                name: "ScreenCaptureKit Live Observation",
                category: "Visual Intelligence",
                description: "Captures real-time display frames via Apple ScreenCaptureKit alongside Accessibility UI trees to verify state transitions.",
                examplePrompt: "Observe my current Mac screen and summarize active windows.",
                requiredCapabilities: ["Screen Recording", "Accessibility"],
                verifiedSteps: ["observeScreen", "inspectAccessibility", "verifyResult"]
            ),
            JarvisSkill(
                id: "browser_recovery",
                name: "Resilient Browser Failover",
                category: "Recovery",
                description: "Automatically recovers from Safari/Chrome automation or tab failures by failing over cleanly to an alternate browser or NSWorkspace.",
                examplePrompt: "Open YouTube and recover automatically if the browser is unresponsive.",
                requiredCapabilities: ["Automation"],
                verifiedSteps: ["openURL", "verifyResult"]
            )
        ]
    }

    private func loadPersistedLearnedSkills() {
        guard let data = try? Data(contentsOf: storageURL) else { return }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        guard let learned = try? decoder.decode([JarvisSkill].self, from: data) else { return }
        for item in learned where item.verified && !item.verifiedSteps.isEmpty {
            if let idx = skills.firstIndex(where: { $0.id == item.id }) {
                skills[idx] = item
            } else {
                skills.append(item)
            }
        }
    }

    private func persistLearnedLocked() {
        let learned = skills.filter { $0.learnedFromExecution && $0.verified }
        let dir = storageURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.prettyPrinted]
        if let data = try? encoder.encode(learned) {
            try? data.write(to: storageURL, options: .atomic)
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: storageURL.path)
        }
    }

    /// Promotes a reusable procedure into a versioned verified skill ONLY when backed by real verified execution.
    @discardableResult
    public func recordVerifiedSkill(
        id: String,
        name: String,
        category: String,
        description: String,
        examplePrompt: String,
        steps: [String],
        verified: Bool
    ) -> JarvisSkill? {
        guard verified, !steps.isEmpty, !MemoryService.containsSensitiveSecret(description), !MemoryService.containsSensitiveSecret(examplePrompt) else {
            DiagnosticLogger.shared.log("Rejected unverified or secret-containing skill candidate '\(name)'", category: "skills", level: "WARN")
            return nil
        }

        return lock.withLock {
            let now = Date()
            if let idx = skills.firstIndex(where: { $0.id == id }) {
                skills[idx].version += 1
                skills[idx].verified = true
                skills[idx].learnedFromExecution = true
                skills[idx].verifiedSteps = steps
                skills[idx].description = description
                skills[idx].successCount += 1
                skills[idx].lastVerifiedAt = now
                persistLearnedLocked()
                return skills[idx]
            } else {
                let skill = JarvisSkill(
                    id: id,
                    name: name,
                    category: category,
                    description: description,
                    examplePrompt: examplePrompt,
                    requiredCapabilities: [],
                    enabled: true,
                    version: 1,
                    verified: true,
                    learnedFromExecution: true,
                    verifiedSteps: steps,
                    successCount: 1,
                    lastVerifiedAt: now
                )
                skills.append(skill)
                persistLearnedLocked()
                DiagnosticLogger.shared.log("Promoted verified learned skill '\(name)' v1 (\(steps.count) steps)", category: "skills")
                return skill
            }
        }
    }

    public func relevantVerifiedSkillHints(for goal: String, limit: Int = 3) -> [String] {
        let tokens = Set(goal.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init).filter { $0.count >= 3 })
        return lock.withLock {
            skills
                .filter { $0.enabled && $0.verified && !$0.verifiedSteps.isEmpty }
                .map { skill -> (JarvisSkill, Int) in
                    let hay = (skill.name + " " + skill.description + " " + skill.examplePrompt).lowercased()
                    let score = tokens.reduce(0) { $0 + (hay.contains($1) ? 1 : 0) }
                    return (skill, score)
                }
                .filter { $0.1 > 0 }
                .sorted { ($0.1, $0.0.successCount) > ($1.1, $1.0.successCount) }
                .prefix(limit)
                .map { "\($0.0.name) (v\($0.0.version)): steps=\($0.0.verifiedSteps.joined(separator: " -> "))" }
        }
    }

    public func allSkills() -> [JarvisSkill] {
        lock.withLock { skills }
    }

    public func toggleSkill(id: String, enabled: Bool) {
        lock.withLock {
            if let idx = skills.firstIndex(where: { $0.id == id }) {
                skills[idx].enabled = enabled
                persistLearnedLocked()
            }
        }
    }

    /// Ultimate Evolution Section 5: Promotes a discovered, security-checked, sandbox-tested tool adapter
    /// into a fully specified versioned skill (requires purpose, schemas, permissions, boundaries, tests & limitations).
    @discardableResult
    public func promoteVerifiedToolSkill(
        id: String,
        name: String,
        category: String,
        purpose: String,
        inputSchema: [String: String],
        outputSchema: [String: String],
        requiredCapabilities: [String],
        executionBoundaries: [String],
        testCases: [String],
        evaluationScore: Double,
        knownLimitations: [String],
        steps: [String],
        verified: Bool
    ) -> JarvisSkill? {
        guard verified,
              !purpose.isEmpty,
              !inputSchema.isEmpty,
              !outputSchema.isEmpty,
              !executionBoundaries.isEmpty,
              !testCases.isEmpty,
              !knownLimitations.isEmpty,
              !steps.isEmpty,
              evaluationScore >= 0.7,
              !MemoryService.containsSensitiveSecret(purpose) else {
            DiagnosticLogger.shared.log("Rejected incomplete or unverified tool skill '\(name)' (score=\(evaluationScore))", category: "skills", level: "WARN")
            return nil
        }

        return lock.withLock {
            let now = Date()
            if let idx = skills.firstIndex(where: { $0.id == id }) {
                let nextVer = skills[idx].version + 1
                skills[idx].version = nextVer
                skills[idx].verified = true
                skills[idx].learnedFromExecution = true
                skills[idx].purpose = purpose
                skills[idx].description = purpose
                skills[idx].inputSchema = inputSchema
                skills[idx].outputSchema = outputSchema
                skills[idx].executionBoundaries = executionBoundaries
                skills[idx].testCases = testCases
                skills[idx].evaluationScore = evaluationScore
                skills[idx].knownLimitations = knownLimitations
                skills[idx].verifiedSteps = steps
                skills[idx].reproducibleRuns += 1
                skills[idx].successCount += 1
                skills[idx].lastVerifiedAt = now
                skills[idx].versionHistory.append("v\(nextVer) (\(ISO8601DateFormatter().string(from: now))): score=\(String(format: "%.2f", evaluationScore))")
                persistLearnedLocked()
                return skills[idx]
            } else {
                let skill = JarvisSkill(
                    id: id,
                    name: name,
                    category: category,
                    description: purpose,
                    examplePrompt: "Use \(name) (\(purpose))",
                    requiredCapabilities: requiredCapabilities,
                    enabled: true,
                    version: 1,
                    verified: true,
                    learnedFromExecution: true,
                    verifiedSteps: steps,
                    successCount: 1,
                    lastVerifiedAt: now,
                    purpose: purpose,
                    inputSchema: inputSchema,
                    outputSchema: outputSchema,
                    executionBoundaries: executionBoundaries,
                    testCases: testCases,
                    evaluationScore: evaluationScore,
                    versionHistory: ["v1 (\(ISO8601DateFormatter().string(from: now))): promoted after verified evaluation score=\(String(format: "%.2f", evaluationScore))"],
                    knownLimitations: knownLimitations,
                    prerequisites: requiredCapabilities,
                    reproducibleRuns: 1
                )
                skills.append(skill)
                persistLearnedLocked()
                DiagnosticLogger.shared.log("Promoted full-contract tool skill '\(name)' v1 (tests=\(testCases.count), score=\(String(format: "%.2f", evaluationScore)))", category: "skills")
                return skill
            }
        }
    }
}
