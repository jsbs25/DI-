import Foundation
import AppKit
import ApplicationServices
import AVFoundation
import Speech
import CoreGraphics

/// Inspects and guides authorization for all macOS TCC capabilities required by ONE JARVIS.
/// Strictly respects Apple's security model — never bypasses or defeats permission checks.
@MainActor
public final class PermissionManager: ObservableObject {
    public static let shared = PermissionManager()

    @Published public private(set) var statuses: [PermissionStatusItem] = []
    @Published public private(set) var lastCheckedAt: Date? = nil

    private init() {
        refreshAll()
    }

    public func refreshAll() {
        let ax = checkAccessibility(prompt: false)
        let screen = checkScreenRecording()
        let auto = checkAutomation(targetBundleId: "com.apple.Safari", prompt: false)
        let mic = checkMicrophone()
        let speech = checkSpeechRecognition()

        statuses = [ax, screen, auto, mic, speech]
        lastCheckedAt = Date()
    }

    public func isAccessibilityGranted(prompt: Bool = false) -> Bool {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        return AXIsProcessTrustedWithOptions([key: prompt] as CFDictionary)
    }

    public func isScreenRecordingGranted() -> Bool {
        CGPreflightScreenCaptureAccess()
    }

    public func checkAccessibility(prompt: Bool = false) -> PermissionStatusItem {
        let granted = isAccessibilityGranted(prompt: prompt)
        return PermissionStatusItem(
            capability: .accessibility,
            state: granted ? .granted : .denied,
            detail: granted
                ? "Accessibility trusted for AXUIElement & CGEvent input"
                : "Enable ONE JARVIS in System Settings → Privacy & Security → Accessibility"
        )
    }

    public func checkScreenRecording() -> PermissionStatusItem {
        let granted = isScreenRecordingGranted()
        return PermissionStatusItem(
            capability: .screenRecording,
            state: granted ? .granted : .denied,
            detail: granted
                ? "ScreenCaptureKit display observation authorized"
                : "Enable ONE JARVIS in System Settings → Privacy & Security → Screen & System Audio Recording"
        )
    }

    public func checkAutomation(targetBundleId: String = "com.apple.Safari", prompt: Bool = false) -> PermissionStatusItem {
        var targetDesc = AEAddressDesc()
        let createStatus = targetBundleId.withCString { cstr in
            AECreateDesc(
                DescType(typeApplicationBundleID),
                cstr,
                strlen(cstr),
                &targetDesc
            )
        }
        guard createStatus == noErr else {
            return PermissionStatusItem(capability: .automation, state: .notDetermined, detail: "Unable to query Automation status")
        }
        defer { AEDisposeDesc(&targetDesc) }

        let status = AEDeterminePermissionToAutomateTarget(
            &targetDesc,
            typeWildCard,
            typeWildCard,
            prompt
        )
        switch status {
        case noErr:
            return PermissionStatusItem(
                capability: .automation,
                state: .granted,
                detail: "Apple Events authorized for \(targetBundleId)"
            )
        case OSStatus(errAEEventNotPermitted):
            return PermissionStatusItem(
                capability: .automation,
                state: .denied,
                detail: "Automation denied for \(targetBundleId). Re-enable in System Settings → Privacy & Security → Automation"
            )
        case OSStatus(errAEEventWouldRequireUserConsent):
            return PermissionStatusItem(
                capability: .automation,
                state: .requiresPrompt,
                detail: "macOS will prompt for consent on first Apple Events automation call"
            )
        case OSStatus(procNotFound):
            return PermissionStatusItem(
                capability: .automation,
                state: .notDetermined,
                detail: "Target app (\(targetBundleId)) is not currently running; native URL & launch fallback remain ready"
            )
        default:
            return PermissionStatusItem(
                capability: .automation,
                state: .notDetermined,
                detail: "Automation status code \(status)"
            )
        }
    }

    public func checkMicrophone() -> PermissionStatusItem {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized:
            return PermissionStatusItem(capability: .microphone, state: .granted, detail: "Microphone access authorized")
        case .notDetermined:
            return PermissionStatusItem(capability: .microphone, state: .notDetermined, detail: "Will request microphone access when voice starts")
        case .denied, .restricted:
            return PermissionStatusItem(capability: .microphone, state: .denied, detail: "Enable in System Settings → Privacy & Security → Microphone")
        @unknown default:
            return PermissionStatusItem(capability: .microphone, state: .notDetermined, detail: "Unknown microphone status")
        }
    }

    public func checkSpeechRecognition() -> PermissionStatusItem {
        switch SFSpeechRecognizer.authorizationStatus() {
        case .authorized:
            return PermissionStatusItem(capability: .speechRecognition, state: .granted, detail: "Apple Speech Recognition authorized")
        case .notDetermined:
            return PermissionStatusItem(capability: .speechRecognition, state: .notDetermined, detail: "Will request Speech Recognition on first voice start")
        case .denied, .restricted:
            return PermissionStatusItem(capability: .speechRecognition, state: .denied, detail: "Enable in System Settings → Privacy & Security → Speech Recognition")
        @unknown default:
            return PermissionStatusItem(capability: .speechRecognition, state: .notDetermined, detail: "Unknown speech recognition status")
        }
    }

    public func requestCapability(_ capability: SystemCapabilityKind) {
        DiagnosticLogger.shared.log("Requesting user authorization for \(capability.rawValue)", category: "permissions")
        switch capability {
        case .accessibility:
            _ = isAccessibilityGranted(prompt: true)
            openSystemSettings(for: .accessibility)
        case .screenRecording:
            _ = CGRequestScreenCaptureAccess()
            openSystemSettings(for: .screenRecording)
        case .automation:
            _ = checkAutomation(targetBundleId: "com.apple.Safari", prompt: true)
            openSystemSettings(for: .automation)
        case .microphone:
            AVCaptureDevice.requestAccess(for: .audio) { _ in
                Task { @MainActor in self.refreshAll() }
            }
        case .speechRecognition:
            SFSpeechRecognizer.requestAuthorization { _ in
                Task { @MainActor in self.refreshAll() }
            }
        }
        refreshAll()
    }

    public func openSystemSettings(for capability: SystemCapabilityKind) {
        if let url = URL(string: capability.systemSettingsURL) {
            NSWorkspace.shared.open(url)
        }
    }
}
