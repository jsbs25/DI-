import Foundation
import OneCoreKit
import OneSecurityKit

/// Strict platform boundary:
/// - macOS executes real local Computer Use (CGEvent / AXUIElement / ScreenCaptureKit / Vision OCR).
/// - iOS / iPadOS NEVER imports macOS HID APIs; instead it dispatches authorized remote relay requests to the user's paired Mac.
public struct OneComputerUseCapability: Codable, Sendable {
    public let localHIDSupported: Bool
    public let modeDescription: String

    public static var current: OneComputerUseCapability {
        #if os(macOS)
        return OneComputerUseCapability(
            localHIDSupported: true,
            modeDescription: "Native macOS local HID (JarvisDesktopControlRuntime + AXUIElement + ScreenCaptureKit + Vision OCR)"
        )
        #else
        return OneComputerUseCapability(
            localHIDSupported: false,
            modeDescription: "iOS/iPadOS remote task controller delegating authorized desktop actions to paired Mac via OneSyncKit"
        )
        #endif
    }
}
