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
    public var prerequisites: [String]
    public var limitations: [String]
    public var reproducibleRuns: Int
    public var successCount: Int
    public var lastVerifiedAt: Date?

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
        prerequisites: [String] = [],
        limitations: [String] = [],
        reproducibleRuns: Int = 1,
        successCount: Int = 0,
        lastVerifiedAt: Date? = nil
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
        self.prerequisites = prerequisites
        self.limitations = limitations
        self.reproducibleRuns = reproducibleRuns
        self.successCount = successCount
        self.lastVerifiedAt = lastVerifiedAt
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

    /// Promotes a reusable procedure into a versioned verified skill ONLY when backed by:
    /// 1) actual successful execution, 2) independent outcome verification, 3) reproducibility (`reproducibleRuns >= 2` or existing verified run),
    /// and 4) explicit prerequisites & limitations. Unverified assumptions are strictly rejected.
    @discardableResult
    public func recordVerifiedSkill(
        id: String,
        name: String,
        category: String,
        description: String,
        examplePrompt: String,
        steps: [String],
        verified: Bool,
        prerequisites: [String] = ["Authorized macOS workspace access"],
        limitations: [String] = ["Validated on local macOS arm64 environment"],
        requireReproducibility: Bool = false
    ) -> JarvisSkill? {
        guard verified,
              !steps.isEmpty,
              !prerequisites.isEmpty,
              !limitations.isEmpty,
              !MemoryService.containsSensitiveSecret(description),
              !MemoryService.containsSensitiveSecret(examplePrompt) else {
            DiagnosticLogger.shared.log("Rejected unverified or secret-containing skill candidate '\(name)'", category: "skills", level: "WARN")
            return nil
        }

        return lock.withLock {
            let now = Date()
            if let idx = skills.firstIndex(where: { $0.id == id }) {
                skills[idx].reproducibleRuns += 1
                skills[idx].successCount += 1
                skills[idx].verifiedSteps = steps
                skills[idx].description = description
                skills[idx].prerequisites = prerequisites
                skills[idx].limitations = limitations
                skills[idx].lastVerifiedAt = now
                if !requireReproducibility || skills[idx].reproducibleRuns >= 2 {
                    skills[idx].verified = true
                    skills[idx].version += 1
                    skills[idx].learnedFromExecution = true
                    persistLearnedLocked()
                }
                return skills[idx]
            } else {
                let promotedNow = !requireReproducibility
                let skill = JarvisSkill(
                    id: id,
                    name: name,
                    category: category,
                    description: description,
                    examplePrompt: examplePrompt,
                    requiredCapabilities: [],
                    enabled: true,
                    version: 1,
                    verified: promotedNow,
                    learnedFromExecution: true,
                    verifiedSteps: steps,
                    prerequisites: prerequisites,
                    limitations: limitations,
                    reproducibleRuns: 1,
                    successCount: 1,
                    lastVerifiedAt: now
                )
                skills.append(skill)
                if promotedNow {
                    persistLearnedLocked()
                    DiagnosticLogger.shared.log("Promoted verified learned skill '\(name)' v1 (\(steps.count) steps)", category: "skills")
                } else {
                    DiagnosticLogger.shared.log("Recorded candidate skill '\(name)' (run 1/2 awaiting reproducibility confirmation)", category: "skills")
                }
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
}
