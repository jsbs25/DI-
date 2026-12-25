import Foundation
import AppKit

/// Unified macOS Computer Control Facade coordinating all authorized native control services,
/// explicit P7 action risk classification, and global safety takeover monitoring (double-Esc or physical mouse override).
public final class ComputerControlService: @unchecked Sendable {
    public static let shared = ComputerControlService()

    public let apps = ApplicationDiscoveryService.shared
    public let windows = WindowManagementService.shared
    public let mouse = MouseControlService.shared
    public let keyboard = KeyboardControlService.shared
    public let accessibility = AccessibilityService.shared
    public let screen = ScreenObservationService.shared
    public let browser = BrowserControlService.shared
    public let files = FileSystemService.shared

    private let lock = NSLock()
    private var isExecuting = false
    private var userTakeoverTriggered = false
    private var takeoverReason: String? = nil
    private var lastEscAt: Date? = nil
    private var lastSyntheticMouseAt: Date = .distantPast
    private var lastMouseLoc: NSPoint? = nil
    private var keyMonitor: Any? = nil
    private var mouseMonitor: Any? = nil

    public var onUserTakeover: (@Sendable (String) -> Void)?

    private init() {
        mouse.onSyntheticMove = { [weak self] in
            self?.recordSyntheticMouseActivity()
        }
    }

    /// Explicit P7 Safety Boundary Classifier:
    /// Low-risk: open app, search, navigate, observe, read document.
    /// High-risk (confirmation required): send messages, delete files, payments, uploads, security/account changes.
    public func classifyRisk(actionName: String, args: [String: String]) -> ActionRiskLevel {
        let act = actionName.lowercased()
        let combined = ([act] + args.values).joined(separator: " ").lowercased()

        let highRiskActions: Set<String> = [
            "send_message", "send_wechat_message", "send_email", "delete_file", "file_delete",
            "remove_file", "payment", "purchase", "checkout", "upload_file", "upload_private_data",
            "publish", "post_public", "mac_shell"
        ]
        if highRiskActions.contains(act) {
            return .high
        }

        let highRiskKeywords = [
            "rm -rf", "delete", "删除", "清空废纸篓", "付款", "支付", "转账", "payment", "purchase",
            "发送消息", "发微信", "发邮件", "send message", "upload", "上传隐私", "password", "密码"
        ]
        if highRiskKeywords.contains(where: { combined.contains($0) }) {
            return .high
        }

        let mediumRiskActions: Set<String> = ["mac_type", "typeText", "mac_applescript", "file_create", "clickPoint", "mac_click"]
        if mediumRiskActions.contains(act) {
            return .medium
        }
        return .low
    }

    public func installTakeoverMonitors() {
        let alreadyInstalled = lock.withLock { keyMonitor != nil }
        guard !alreadyInstalled else { return }

        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let km = NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { [weak self] event in
                if event.keyCode == 53 { // Escape
                    self?.handleEscapeKey()
                }
            }
            let mm = NSEvent.addGlobalMonitorForEvents(matching: .mouseMoved) { [weak self] _ in
                self?.handlePhysicalMouseMove(NSEvent.mouseLocation)
            }
            self.lock.withLock {
                self.keyMonitor = km
                self.mouseMonitor = mm
            }
        }
    }

    public func beginAgentControl() {
        lock.withLock {
            isExecuting = true
            userTakeoverTriggered = false
            takeoverReason = nil
            lastMouseLoc = NSEvent.mouseLocation
        }
    }

    public func endAgentControl() {
        lock.withLock {
            isExecuting = false
        }
    }

    public func triggerManualTakeover(reason: String = "User requested immediate takeover") {
        lock.withLock {
            userTakeoverTriggered = true
            takeoverReason = reason
            isExecuting = false
        }
        DiagnosticLogger.shared.log("User takeover triggered: \(reason)", category: "safety", level: "WARN")
        onUserTakeover?(reason)
    }

    public func checkTakeoverStatus() -> (triggered: Bool, reason: String?) {
        lock.withLock { (userTakeoverTriggered, takeoverReason) }
    }

    private func recordSyntheticMouseActivity() {
        lock.withLock {
            lastSyntheticMouseAt = Date()
            lastMouseLoc = NSEvent.mouseLocation
        }
    }

    private func handleEscapeKey() {
        let reasonToNotify: String? = lock.withLock {
            guard isExecuting else { return nil }
            let now = Date()
            if let prev = lastEscAt, now.timeIntervalSince(prev) <= 1.0 {
                userTakeoverTriggered = true
                takeoverReason = "Double-Esc emergency stop"
                isExecuting = false
                lastEscAt = nil
                return takeoverReason
            }
            lastEscAt = now
            return nil
        }
        if let reasonToNotify {
            onUserTakeover?(reasonToNotify)
        }
    }

    private func handlePhysicalMouseMove(_ loc: NSPoint) {
        let reasonToNotify: String? = lock.withLock {
            guard isExecuting else { return nil }
            if Date().timeIntervalSince(lastSyntheticMouseAt) < 0.25 {
                lastMouseLoc = loc
                return nil
            }
            if let prev = lastMouseLoc, hypot(loc.x - prev.x, loc.y - prev.y) >= 48 {
                userTakeoverTriggered = true
                takeoverReason = "Physical mouse movement takeover"
                isExecuting = false
                return takeoverReason
            }
            lastMouseLoc = loc
            return nil
        }
        if let reasonToNotify {
            onUserTakeover?(reasonToNotify)
        }
    }
}
