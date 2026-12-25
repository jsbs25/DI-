import Foundation

public struct JarvisSkill: Identifiable, Codable, Sendable {
    public let id: String
    public let name: String
    public let category: String
    public let description: String
    public let examplePrompt: String
    public let requiredCapabilities: [String]
    public var enabled: Bool

    public init(
        id: String,
        name: String,
        category: String,
        description: String,
        examplePrompt: String,
        requiredCapabilities: [String],
        enabled: Bool = true
    ) {
        self.id = id
        self.name = name
        self.category = category
        self.description = description
        self.examplePrompt = examplePrompt
        self.requiredCapabilities = requiredCapabilities
        self.enabled = enabled
    }
}

/// Registry of modular native macOS skills available to TaskPlanner and TaskExecutionEngine.
public final class SkillRegistry: @unchecked Sendable {
    public static let shared = SkillRegistry()

    private let lock = NSLock()
    private var skills: [JarvisSkill]

    private init() {
        self.skills = [
            JarvisSkill(
                id: "youtube_8k_fullscreen",
                name: "YouTube 8K Fullscreen Autopilot",
                category: "Browser & Media",
                description: "Opens Safari/Chrome, searches YouTube, selects the highest-quality 8K/4K stream, plays it, enters fullscreen, and verifies visually.",
                examplePrompt: "Find an 8K video on YouTube and play it fullscreen.",
                requiredCapabilities: ["Automation", "Screen Recording", "Accessibility"]
            ),
            JarvisSkill(
                id: "app_discovery_control",
                name: "macOS Application & Window Control",
                category: "Desktop Control",
                description: "Discovers installed and running Mac apps, launches or activates target applications, and focuses specific windows.",
                examplePrompt: "Discover installed apps and open Safari.",
                requiredCapabilities: ["Accessibility"]
            ),
            JarvisSkill(
                id: "screen_visual_audit",
                name: "ScreenCaptureKit Live Observation",
                category: "Visual Intelligence",
                description: "Captures real-time display frames via Apple ScreenCaptureKit alongside Accessibility UI trees to verify state transitions.",
                examplePrompt: "Observe my current Mac screen and summarize active windows.",
                requiredCapabilities: ["Screen Recording", "Accessibility"]
            ),
            JarvisSkill(
                id: "browser_recovery",
                name: "Resilient Browser Failover",
                category: "Recovery",
                description: "Automatically recovers from Safari/Chrome automation or tab failures by failing over cleanly to an alternate browser or NSWorkspace.",
                examplePrompt: "Open YouTube and recover automatically if the browser is unresponsive.",
                requiredCapabilities: ["Automation"]
            ),
            JarvisSkill(
                id: "voice_intent_commander",
                name: "Streaming Native Voice Interaction",
                category: "Voice",
                description: "Streams spoken objectives via Apple Speech Recognition, waits for complete intent before consequential actions, and supports instant cancellation.",
                examplePrompt: "Speak naturally to launch, modify, or stop tasks hands-free.",
                requiredCapabilities: ["Microphone", "Speech Recognition"]
            ),
            JarvisSkill(
                id: "system_health_diagnostics",
                name: "Mac Diagnostics & Permission Audit",
                category: "System",
                description: "Checks macOS TCC permissions, ONE AI Gateway connectivity, network status, and sanitized diagnostic logs.",
                examplePrompt: "Run Mac diagnostics and verify Gateway connectivity.",
                requiredCapabilities: []
            )
        ]
    }

    public func allSkills() -> [JarvisSkill] {
        lock.withLock { skills }
    }

    public func toggleSkill(id: String, enabled: Bool) {
        lock.withLock {
            if let idx = skills.firstIndex(where: { $0.id == id }) {
                skills[idx].enabled = enabled
            }
        }
    }
}
