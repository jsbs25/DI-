import Foundation
import AppKit
import ApplicationServices
import CoreGraphics
import CryptoKit
import AVFoundation

// MARK: - Freefall-Inspired Native macOS Core Engine for J.A.R.V.I.S.
// Brings Freefall's 4 Input Modes (Dry-Run / Background / Drive / Guide),
// <1ms Zero-LLM Instant Command Grammar, Double-Esc Kill Switch + Human Input Pause,
// Password-Field & Duplicate-Send Safety Gate, Typed-Text Redaction,
// Six-Clocks JSONL Telemetry & Replay, Per-App Notes, and Readiness Doctor natively into ONEJarvisCore.

/// Four execution input modes modeled directly on Freefall's desktop control architecture.
public enum JarvisInputMode: String, Codable, CaseIterable, Sendable, Identifiable {
    case dryRun = "dry-run"
    case background = "background"
    case drive = "drive"
    case guide = "guide"

    public var id: String { rawValue }

    public var displayNameZH: String {
        switch self {
        case .dryRun: return "干跑预览"
        case .background: return "后台操控"
        case .drive: return "全权接管"
        case .guide: return "屏幕指引"
        }
    }

    public var descriptionZH: String {
        switch self {
        case .dryRun: return "仅规划并展示将执行的操作，不注入任何鼠标或键盘事件"
        case .background: return "优先通过 macOS 辅助功能在目标应用内执行，不抢占你的鼠标指针"
        case .drive: return "真实接管全局鼠标与键盘执行跨应用操作（双击 Esc 立即急停）"
        case .guide: return "在屏幕上圈出目标位置并讲解步骤，绝不代点"
        }
    }
}

// MARK: - 1. Instant Zero-LLM Command Grammar (<1ms)

public enum JarvisInstantAction: Sendable, Equatable {
    case scroll(deltaY: Int32)
    case repeatLast
    case nextTab
    case previousTab
    case closeTab
    case zoomIn
    case zoomOut
    case goBack
    case goForward
    case copy
    case paste
    case undo
    case refresh
    case openApp(name: String)
    case pressShortcut(key: String, modifiers: [String])

    public var labelZH: String {
        switch self {
        case .scroll(let dy): return dy < 0 ? "向下滚动" : "向上滚动"
        case .repeatLast: return "重复上一次即时操作"
        case .nextTab: return "切换下一个标签页"
        case .previousTab: return "切换上一个标签页"
        case .closeTab: return "关闭当前标签页"
        case .zoomIn: return "放大视图"
        case .zoomOut: return "缩小视图"
        case .goBack: return "后退"
        case .goForward: return "前进"
        case .copy: return "复制"
        case .paste: return "粘贴"
        case .undo: return "撤销"
        case .refresh: return "刷新页面"
        case .openApp(let name): return "打开应用：\(name)"
        case .pressShortcut(let k, let m): return "快捷键 \((m + [k]).joined(separator: "+"))"
        }
    }

    public var requiresConfirmation: Bool {
        if case .closeTab = self { return true }
        return false
    }
}

public struct JarvisInstantCommandResult: Sendable {
    public let matched: Bool
    public let action: JarvisInstantAction?
    public let executed: Bool
    public let mode: JarvisInputMode
    public let summary: String
    public let latencyMs: Double
}

public final class JarvisInstantCommandGrammar: @unchecked Sendable {
    public static let shared = JarvisInstantCommandGrammar()

    private let lock = NSLock()
    private var lastAction: JarvisInstantAction?

    private init() {}

    /// Parses bilingual (Chinese + English) zero-LLM instant commands in <1ms.
    public func parse(_ raw: String) -> JarvisInstantAction? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 48 else { return nil }
        let low = trimmed.lowercased()

        // Repeat / "again" / "a little more"
        if ["again", "a little more", "more", "再来一点", "再滚一点", "再往下一点", "重复", "继续滚"].contains(low) {
            return .repeatLast
        }

        // Scroll
        if ["scroll down", "page down", "向下滚动", "往下滚", "滚下去", "下翻"].contains(low) {
            return .scroll(deltaY: -6)
        }
        if ["scroll up", "page up", "向上滚动", "往上滚", "滚上去", "上翻"].contains(low) {
            return .scroll(deltaY: 6)
        }

        // Tabs & browser nav
        if ["next tab", "下一个标签", "下一个标签页", "切到下个标签"].contains(low) { return .nextTab }
        if ["previous tab", "prev tab", "上一个标签", "上一个标签页", "切到上个标签"].contains(low) { return .previousTab }
        if ["close tab", "关闭标签", "关闭标签页"].contains(low) { return .closeTab }
        if ["zoom in", "放大", "放大一点"].contains(low) { return .zoomIn }
        if ["zoom out", "缩小", "缩小一点"].contains(low) { return .zoomOut }
        if ["go back", "back", "后退", "返回上一页"].contains(low) { return .goBack }
        if ["go forward", "forward", "前进", "下一页"].contains(low) { return .goForward }
        if ["copy", "复制"].contains(low) { return .copy }
        if ["paste", "粘贴"].contains(low) { return .paste }
        if ["undo", "撤销"].contains(low) { return .undo }
        if ["refresh", "reload", "刷新", "重新加载"].contains(low) { return .refresh }

        // "open Safari" / "打开 Safari" (only single clean app launch, no multi-step clause)
        if low.hasPrefix("open ") && !low.contains(" and ") && !low.contains(" then ") {
            let app = String(trimmed.dropFirst(5)).trimmingCharacters(in: .whitespacesAndNewlines)
            if !app.isEmpty && app.count <= 28 && !app.contains("http") && !app.contains(".") {
                return .openApp(name: app)
            }
        }
        if trimmed.hasPrefix("打开") && trimmed.count <= 14 && !trimmed.contains("并") && !trimmed.contains("然后") && !trimmed.contains("搜") && !trimmed.contains("发") {
            let app = String(trimmed.dropFirst(2)).trimmingCharacters(in: .whitespacesAndNewlines)
            if !app.isEmpty && !app.contains("http") && !app.contains("网页") {
                return .openApp(name: app)
            }
        }

        // "press cmd+t" / "按 cmd+t"
        for prefix in ["press ", "按 ", "按下 "] {
            if low.hasPrefix(prefix) {
                let expr = String(low.dropFirst(prefix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
                let parts = expr.split(separator: "+").map { String($0).trimmingCharacters(in: .whitespaces) }
                if let key = parts.last, !key.isEmpty {
                    let mods = Array(parts.dropLast())
                    return .pressShortcut(key: key, modifiers: mods)
                }
            }
        }

        return nil
    }

    /// Executes a parsed instant command through the active input mode and safety gate.
    public func execute(_ parsed: JarvisInstantAction, mode: JarvisInputMode) -> JarvisInstantCommandResult {
        let t0 = CFAbsoluteTimeGetCurrent()
        let resolved: JarvisInstantAction
        if case .repeatLast = parsed {
            guard let prev = lock.withLock({ lastAction }) else {
                return JarvisInstantCommandResult(matched: true, action: parsed, executed: false, mode: mode, summary: "暂无可重复的上一次即时操作", latencyMs: 0.1)
            }
            resolved = prev
        } else {
            resolved = parsed
        }

        // Respect Dry-Run & Guide modes (zero injection!)
        if mode == .dryRun {
            let ms = (CFAbsoluteTimeGetCurrent() - t0) * 1000.0
            JarvisSixClocksTelemetry.shared.record(
                actionName: "instant:\(resolved.labelZH)",
                mode: mode,
                observationMs: 0, transportMs: 0, inferenceMs: 0, dispatchMs: ms, appResponseMs: 0, feedbackMs: 0,
                outcome: "dry_run"
            )
            return JarvisInstantCommandResult(matched: true, action: resolved, executed: false, mode: mode, summary: "[干跑预览] 将执行：\(resolved.labelZH)（未注入真实键鼠）", latencyMs: ms)
        }
        if mode == .guide {
            let ms = (CFAbsoluteTimeGetCurrent() - t0) * 1000.0
            return JarvisInstantCommandResult(matched: true, action: resolved, executed: false, mode: mode, summary: "[屏幕指引] 建议操作：\(resolved.labelZH)（指引模式不自动点击）", latencyMs: ms)
        }

        let control = ComputerControlService.shared
        var ok = false
        var detail = resolved.labelZH

        switch resolved {
        case .scroll(let dy):
            control.mouse.scroll(deltaY: dy)
            ok = true
        case .nextTab:
            ok = control.keyboard.pressHotkey("cmd+shift+]")
        case .previousTab:
            ok = control.keyboard.pressHotkey("cmd+shift+[")
        case .closeTab:
            ok = control.keyboard.pressHotkey("cmd+w")
        case .zoomIn:
            ok = control.keyboard.pressHotkey("cmd+=")
        case .zoomOut:
            ok = control.keyboard.pressHotkey("cmd+-")
        case .goBack:
            ok = control.keyboard.pressHotkey("cmd+[")
        case .goForward:
            ok = control.keyboard.pressHotkey("cmd+]")
        case .copy:
            ok = control.keyboard.pressHotkey("cmd+c")
        case .paste:
            ok = control.keyboard.pressHotkey("cmd+v")
        case .undo:
            ok = control.keyboard.pressHotkey("cmd+z")
        case .refresh:
            ok = control.keyboard.pressHotkey("cmd+r")
        case .openApp(let name):
            let res = control.apps.launchOrActivate(appName: name)
            ok = res.ok
            detail = res.summary
        case .pressShortcut(let key, let mods):
            let combo = (mods + [key]).joined(separator: "+")
            ok = control.keyboard.pressHotkey(combo)
        case .repeatLast:
            ok = false
        }

        if ok {
            lock.withLock { lastAction = resolved }
        }
        let ms = (CFAbsoluteTimeGetCurrent() - t0) * 1000.0
        JarvisSixClocksTelemetry.shared.record(
            actionName: "instant:\(resolved.labelZH)",
            mode: mode,
            observationMs: 0, transportMs: 0, inferenceMs: 0, dispatchMs: ms, appResponseMs: 0, feedbackMs: 0,
            outcome: ok ? "ok" : "failed"
        )
        return JarvisInstantCommandResult(
            matched: true,
            action: resolved,
            executed: ok,
            mode: mode,
            summary: ok ? "⚡ 即时执行完成（\(String(format: "%.1f", ms))ms · 零模型调用）：\(detail)" : "即时执行失败：\(detail)",
            latencyMs: ms
        )
    }
}

// MARK: - 2. Freefall Safety & Privacy Gate (Double-Esc Kill Switch, Human Input Pause, Password Field Guard, Duplicate-Send Guard, Redaction)

public final class JarvisSafetyAndPrivacyGate: @unchecked Sendable {
    public static let shared = JarvisSafetyAndPrivacyGate()

    private let lock = NSLock()
    private var keyMonitor: Any?
    private var mouseMonitor: Any?
    private var lastEscTimestamp: TimeInterval = 0
    private var isAgentActivelyControlling: Bool = false
    private var _killSwitchActive: Bool = false
    private var _pausedByHuman: Bool = false
    private var _pauseReason: String = ""
    private var recentSendHashes: [String: Date] = [:]

    public var onDoubleEscKillSwitch: (@Sendable () -> Void)?
    public var onHumanInputAutoPause: (@Sendable (String) -> Void)?

    public var isKillSwitchActive: Bool {
        lock.withLock { _killSwitchActive }
    }

    public var isPausedByHuman: Bool {
        lock.withLock { _pausedByHuman }
    }

    public var lastPauseReason: String {
        lock.withLock { _pauseReason }
    }

    private init() {}

    /// Registers an Escape key press and returns true if pressed twice within 1.0s (triggering Kill Switch).
    @discardableResult
    public func registerEscapeKeyPress() -> Bool {
        let now = Date().timeIntervalSince1970
        var triggered = false
        lock.withLock {
            if now - lastEscTimestamp <= 1.0 {
                triggered = true
                lastEscTimestamp = 0
                _killSwitchActive = true
                isAgentActivelyControlling = false
            } else {
                lastEscTimestamp = now
            }
        }
        if triggered {
            DiagnosticLogger.shared.log("DOUBLE-ESC KILL SWITCH TRIGGERED (<1s)", category: "safety", level: "WARN")
            onDoubleEscKillSwitch?()
        }
        return triggered
    }

    public func triggerKillSwitch(reason: String = "manual_or_double_esc") {
        lock.withLock {
            _killSwitchActive = true
            _pauseReason = reason
            isAgentActivelyControlling = false
        }
        onDoubleEscKillSwitch?()
    }

    public func resetKillSwitch() {
        lock.withLock {
            _killSwitchActive = false
            _pausedByHuman = false
            _pauseReason = ""
        }
    }

    public func pauseForHumanTakeover(reason: String) {
        lock.withLock {
            _pausedByHuman = true
            _pauseReason = reason
            isAgentActivelyControlling = false
        }
        onHumanInputAutoPause?(reason)
    }

    public func resumeAutomation() {
        lock.withLock {
            _pausedByHuman = false
            _killSwitchActive = false
            _pauseReason = ""
        }
    }

    /// Installs global listen-only monitors for Double-Esc Kill Switch (<1s) and Human Input Auto-Pause.
    public func installGlobalSafetyMonitors() {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.lock.lock()
            let alreadyInstalled = (self.keyMonitor != nil)
            self.lock.unlock()
            if alreadyInstalled { return }

            let km = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown]) { [weak self] event in
                guard let self else { return }
                if event.keyCode == 53 { // Escape key
                    if self.registerEscapeKeyPress() { return }
                }
                let controlling = self.lock.withLock { self.isAgentActivelyControlling }
                if controlling {
                    self.pauseForHumanTakeover(reason: "检测到人工键盘输入，已自动暂停贾维斯操控")
                }
            }

            let mm = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
                guard let self else { return }
                let controlling = self.lock.withLock { self.isAgentActivelyControlling }
                if controlling {
                    self.pauseForHumanTakeover(reason: "检测到人工鼠标点击，已自动暂停贾维斯操控")
                }
            }

            self.lock.withLock {
                self.keyMonitor = km
                self.mouseMonitor = mm
            }
        }
    }

    public func setAgentControlling(_ active: Bool) {
        lock.withLock { isAgentActivelyControlling = active }
    }

    /// Detects whether the currently focused UI element is a macOS password field (AXSecureTextField).
    public func isFocusedElementPasswordField() -> Bool {
        guard AXIsProcessTrusted() else { return false }
        let sysWide = AXUIElementCreateSystemWide()
        var focusedRef: CFTypeRef?
        let err = AXUIElementCopyAttributeValue(sysWide, kAXFocusedUIElementAttribute as CFString, &focusedRef)
        guard err == .success, let focused = focusedRef else { return false }
        let el = focused as! AXUIElement

        var subroleRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(el, kAXSubroleAttribute as CFString, &subroleRef) == .success,
           let subrole = subroleRef as? String,
           subrole == "AXSecureTextField" {
            return true
        }
        var roleDescRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(el, kAXRoleDescriptionAttribute as CFString, &roleDescRef) == .success,
           let desc = (roleDescRef as? String)?.lowercased(),
           (desc.contains("secure") || desc.contains("password") || desc.contains("密码")) {
            return true
        }
        return false
    }

    /// Redacts typed text so secrets and user inputs are never written to logs or JSONL traces.
    public func redactTypedText(_ text: String, isPassword: Bool = false) -> String {
        let kind = isPassword ? "password" : "text"
        return "[typed \(text.count) chars: \(kind)]"
    }

    /// Duplicate-send guard: returns true if an identical send/submit action was already sent within `windowSec`.
    public func isDuplicateSend(target: String, payload: String, windowSec: TimeInterval = 15.0) -> Bool {
        let raw = "\(target.lowercased())::\(payload.trimmingCharacters(in: .whitespacesAndNewlines))"
        let hash = SHA256.hash(data: Data(raw.utf8)).map { String(format: "%02x", $0) }.joined()
        let now = Date()
        return lock.withLock {
            // Prune expired
            recentSendHashes = recentSendHashes.filter { now.timeIntervalSince($0.value) <= windowSec }
            if let prev = recentSendHashes[hash], now.timeIntervalSince(prev) <= windowSec {
                return true
            }
            recentSendHashes[hash] = now
            return false
        }
    }
}

// MARK: - 3. Six-Clocks Telemetry & Local JSONL Replay

public struct JarvisSixClocksEntry: Codable, Sendable, Identifiable {
    public let id: String
    public let timestampISO: String
    public let actionName: String
    public let mode: String
    public let observationMs: Double
    public let transportMs: Double
    public let inferenceMs: Double
    public let dispatchMs: Double
    public let appResponseMs: Double
    public let feedbackMs: Double
    public let totalMs: Double
    public let outcome: String
}

public final class JarvisSixClocksTelemetry: @unchecked Sendable {
    public static let shared = JarvisSixClocksTelemetry()

    private let lock = NSLock()
    private var recentEntries: [JarvisSixClocksEntry] = []
    private let runsDir: URL

    private init() {
        let home = FileManager.default.homeDirectoryForCurrentUser
        self.runsDir = home.appendingPathComponent(".one-jarvis/runs", isDirectory: true)
        try? FileManager.default.createDirectory(at: runsDir, withIntermediateDirectories: true)
    }

    public func record(
        actionName: String,
        mode: JarvisInputMode,
        observationMs: Double,
        transportMs: Double,
        inferenceMs: Double,
        dispatchMs: Double,
        appResponseMs: Double,
        feedbackMs: Double,
        outcome: String
    ) {
        let total = observationMs + transportMs + inferenceMs + dispatchMs + appResponseMs + feedbackMs
        let entry = JarvisSixClocksEntry(
            id: UUID().uuidString.prefix(8).lowercased(),
            timestampISO: ISO8601DateFormatter().string(from: Date()),
            actionName: actionName,
            mode: mode.rawValue,
            observationMs: (observationMs * 10).rounded() / 10,
            transportMs: (transportMs * 10).rounded() / 10,
            inferenceMs: (inferenceMs * 10).rounded() / 10,
            dispatchMs: (dispatchMs * 10).rounded() / 10,
            appResponseMs: (appResponseMs * 10).rounded() / 10,
            feedbackMs: (feedbackMs * 10).rounded() / 10,
            totalMs: (total * 10).rounded() / 10,
            outcome: outcome
        )
        lock.withLock {
            recentEntries.insert(entry, at: 0)
            if recentEntries.count > 100 { recentEntries = Array(recentEntries.prefix(100)) }
        }
        appendToJSONL(entry)
    }

    public func recent(limit: Int = 20) -> [JarvisSixClocksEntry] {
        lock.withLock { Array(recentEntries.prefix(limit)) }
    }

    private func appendToJSONL(_ entry: JarvisSixClocksEntry) {
        let df = DateFormatter()
        df.dateFormat = "yyyy-MM-dd"
        let fileURL = runsDir.appendingPathComponent("\(df.string(from: Date())).jsonl")
        guard let data = try? JSONEncoder().encode(entry),
              var line = String(data: data, encoding: .utf8) else { return }
        line += "\n"
        if FileManager.default.fileExists(atPath: fileURL.path) {
            if let fh = try? FileHandle(forWritingTo: fileURL) {
                defer { try? fh.close() }
                _ = try? fh.seekToEnd()
                try? fh.write(contentsOf: Data(line.utf8))
            }
        } else {
            try? Data(line.utf8).write(to: fileURL)
        }
    }
}

// MARK: - 4. Per-App Notes (~/.one-jarvis/app-notes.json)

public final class JarvisPerAppNotesStore: @unchecked Sendable {
    public static let shared = JarvisPerAppNotesStore()

    private let lock = NSLock()
    private let fileURL: URL
    private var notesByApp: [String: [String]] = [:]

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.fileURL = dir.appendingPathComponent("app-notes.json")
        load()
    }

    public func listAll() -> [String: [String]] {
        lock.withLock { notesByApp }
    }

    @discardableResult
    public func addNote(appName: String, note: String) -> Bool {
        let app = appName.trimmingCharacters(in: .whitespacesAndNewlines)
        let text = note.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !app.isEmpty, !text.isEmpty else { return false }
        let ok = lock.withLock { () -> Bool in
            if notesByApp[app] == nil && notesByApp.count >= 10 { return false }
            var list = notesByApp[app] ?? []
            if list.count >= 5 { return false }
            if !list.contains(text) { list.append(text) }
            notesByApp[app] = list
            return true
        }
        if ok { save() }
        return ok
    }

    public func removeNotes(for appName: String) {
        _ = lock.withLock { notesByApp.removeValue(forKey: appName) }
        save()
    }

    /// Returns instructions ONLY for the currently active/target app; never disables safety confirmations.
    public func promptBlock(forApp appName: String) -> String {
        let notes = lock.withLock { () -> [String] in
            if let exact = notesByApp[appName] { return exact }
            for (k, v) in notesByApp where k.localizedCaseInsensitiveCompare(appName) == .orderedSame {
                return v
            }
            return []
        }
        guard !notes.isEmpty else { return "" }
        let body = notes.map { "- \($0)" }.joined(separator: "\n")
        return "【当前应用专属指令（\(appName)，不可关闭安全确认）】\n\(body)"
    }

    private func load() {
        guard let data = try? Data(contentsOf: fileURL),
              let decoded = try? JSONDecoder().decode([String: [String]].self, from: data) else { return }
        lock.withLock { notesByApp = decoded }
    }

    private func save() {
        let snapshot = lock.withLock { notesByApp }
        if let data = try? JSONEncoder().encode(snapshot) {
            try? data.write(to: fileURL)
        }
    }
}

// MARK: - 5. Readiness Doctor (~/.one-jarvis/readiness.json)

public struct JarvisReadinessReport: Codable, Sendable {
    public let generatedAtISO: String
    public let bundleId: String
    public let screenRecordingOK: Bool
    public let accessibilityOK: Bool
    public let microphoneOK: Bool
    public let hidePasswordManagers: Bool
    public let inputMode: String
    public let problems: [String]
    public let fixHints: [String]
}

public final class JarvisReadinessDoctor: @unchecked Sendable {
    public static let shared = JarvisReadinessDoctor()

    private let fileURL: URL

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.fileURL = dir.appendingPathComponent("readiness.json")
    }

    @discardableResult
    public func runAndSave(currentInputMode: JarvisInputMode) -> JarvisReadinessReport {
        let screenOK = CGPreflightScreenCaptureAccess()
        let axOK = AXIsProcessTrusted()
        let micOK = AVCaptureDevice.authorizationStatus(for: .audio) == .authorized

        var problems: [String] = []
        var hints: [String] = []

        if !screenOK {
            problems.append("未获得录屏与系统录音权限（Screen Recording）")
            hints.append("请前往「系统设置 → 隐私与安全性 → 录屏与系统录音」勾选 EARTH ONE 并重启，或点击「重置并重新授权」。")
        }
        if !axOK {
            problems.append("未获得辅助功能权限（Accessibility）")
            hints.append("请前往「系统设置 → 隐私与安全性 → 辅助功能」勾选 EARTH ONE 以启用后台操控和键鼠控制。")
        }
        if !micOK {
            problems.append("未获得麦克风权限（Microphone）")
            hints.append("请前往「系统设置 → 隐私与安全性 → 麦克风」允许 EARTH ONE 使用麦克风。")
        }

        let report = JarvisReadinessReport(
            generatedAtISO: ISO8601DateFormatter().string(from: Date()),
            bundleId: Bundle.main.bundleIdentifier ?? "com.earthone.jarvis.app",
            screenRecordingOK: screenOK,
            accessibilityOK: axOK,
            microphoneOK: micOK,
            hidePasswordManagers: ScreenObservationService.shared.hidePasswordManagers,
            inputMode: currentInputMode.rawValue,
            problems: problems,
            fixHints: hints
        )

        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? enc.encode(report) {
            try? data.write(to: fileURL)
        }
        return report
    }
}
