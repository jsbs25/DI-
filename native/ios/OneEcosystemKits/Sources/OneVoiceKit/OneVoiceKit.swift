import Foundation
import OneCoreKit
import OneSecurityKit

/// Honest Apple-platform voice session capabilities:
/// - macOS supports persistent always-on local voice & wake-word service while running.
/// - iOS complies strictly with Apple background execution limits (foreground AVAudioSession, AppIntents / Siri Shortcuts, and notifications — NEVER falsely claiming unrestricted iOS background always-on listening).
public struct OneVoicePlatformContract: Codable, Sendable {
    public let platform: OneApplePlatform
    public let persistentBackgroundWakeSupported: Bool
    public let supportedEntryPoints: [String]
    public let platformLimitationNote: String

    public static var current: OneVoicePlatformContract {
        #if os(macOS)
        return OneVoicePlatformContract(
            platform: .macOS,
            persistentBackgroundWakeSupported: true,
            supportedEntryPoints: ["Always-On Wake Word", "Full-Duplex LISTENING/PREPARING/EXECUTING", "Dynamic Island", "AppIntents"],
            platformLimitationNote: "Persistent while EARTH ONE.app is running with macOS Microphone & Speech TCC permissions."
        )
        #else
        return OneVoicePlatformContract(
            platform: .iOS,
            persistentBackgroundWakeSupported: false,
            supportedEntryPoints: ["Foreground Full-Duplex AudioSession", "Siri AppIntents", "Interactive Push Notifications"],
            platformLimitationNote: "iOS suspends background microphone capture per Apple sandbox policy; continuous listening operates in foreground or via explicit AppIntents."
        )
        #endif
    }
}
