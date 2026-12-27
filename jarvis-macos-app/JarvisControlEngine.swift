import Foundation
import AppKit
import ApplicationServices

// MARK: - PROJECT: ONE JARVIS — Unified Computer Control Engine
// Multi-channel priority architecture:
//   1. nativeAPI      (NSWorkspace / Process / FileManager / NSPasteboard)
//   2. scriptOrIntent (AppleScript / osascript / Shortcuts / App Intents)
//   3. accessibility  (AXUIElement semantic press, value injection, snapshot/diff)
//   4. browserDOM     (JarvisBrowserAgent in-place tab reuse & DOM indexing)
//   5. visionInput    (ScreenCaptureKit + MacNativeController mouse/keyboard)

enum JarvisControlChannel: Int, Codable, CaseIterable, Comparable {
    case nativeAPI = 1
    case scriptOrIntent = 2
    case accessibility = 3
    case browserDOM = 4
    case visionInput = 5

    static func < (lhs: JarvisControlChannel, rhs: JarvisControlChannel) -> Bool {
        lhs.rawValue < rhs.rawValue
    }

    var displayName: String {
        switch self {
        case .nativeAPI: return "应用原生 API"
        case .scriptOrIntent: return "AppleScript / Intents"
        case .accessibility: return "Accessibility API"
        case .browserDOM: return "浏览器 DOM / 专用接口"
        case .visionInput: return "ScreenCaptureKit + 键鼠"
        }
    }
}

enum JarvisRiskLevel: Int, Codable {
    case low = 1    // Open app, read info, search, inspect UI -> auto-execute
    case medium = 2 // Edit/create/move file, settings, clipboard write, commit -> scope-checked
    case high = 3   // Delete data, send message, publish, payment, account security -> require confirmation

    var label: String {
        switch self {
        case .low: return "LEVEL 1 · 低风险"
        case .medium: return "LEVEL 2 · 中风险"
        case .high: return "LEVEL 3 · 高风险"
        }
    }
}

enum JarvisActionType: String, Codable {
    case listApps = "list_apps"
    case openApp = "open_app"
    case closeApp = "close_app"
    case switchApp = "switch_app"
    case listWindows = "list_windows"
    case observeState = "observe_state"
    case axPress = "ax_press"
    case axSetValue = "ax_set_value"
    case openURL = "open_url"
    case click = "click"
    case doubleClick = "double_click"
    case drag = "drag"
    case typeText = "type_text"
    case hotkey = "hotkey"
    case clipboardRead = "clipboard_read"
    case clipboardWrite = "clipboard_write"
    case fileSearch = "file_search"
    case fileRead = "file_read"
    case fileCreate = "file_create"
    case fileMove = "file_move"
    case fileDelete = "file_delete"
    case runAppleScript = "run_applescript"
    case runTerminal = "run_terminal"
    case sendMessage = "send_message"
    case systemControl = "system_control"
}

struct JarvisActionRequest {
    let id: String
    let type: JarvisActionType
    let targetApp: String?
    let args: [String: String]
    let userConfirmed: Bool

    init(
        id: String = UUID().uuidString,
        type: JarvisActionType,
        targetApp: String? = nil,
        args: [String: String] = [:],
        userConfirmed: Bool = false
    ) {
        self.id = id
        self.type = type
        self.targetApp = targetApp
        self.args = args
        self.userConfirmed = userConfirmed
    }
}

struct JarvisActionResult {
    let requestId: String
    let ok: Bool
    let channel: JarvisControlChannel
    let riskLevel: JarvisRiskLevel
    let requiresConfirmation: Bool
    let confirmationPrompt: String?
    let summary: String
    let error: String?
    let payload: [String: String]
    let durationMs: Int
    let stateChanged: Bool?
}

// MARK: - App Adapter Registry (17 Core macOS Apps + Generic Fallback)

struct JarvisAppAdapterInfo: Codable, Identifiable {
    var id: String { bundleId }
    let displayName: String
    let bundleId: String
    let preferredChannels: [JarvisControlChannel]
    let capabilities: [String]
}

final class JarvisAppAdapterRegistry {
    static let shared = JarvisAppAdapterRegistry()

    let builtInAdapters: [JarvisAppAdapterInfo] = [
        .init(displayName: "Finder", bundleId: "com.apple.finder", preferredChannels: [.scriptOrIntent, .nativeAPI, .accessibility], capabilities: ["list_files", "search", "move", "open", "window_state"]),
        .init(displayName: "Safari", bundleId: "com.apple.Safari", preferredChannels: [.browserDOM, .scriptOrIntent, .accessibility], capabilities: ["open_url", "tab_reuse", "dom_click", "read_url"]),
        .init(displayName: "Google Chrome", bundleId: "com.google.Chrome", preferredChannels: [.browserDOM, .scriptOrIntent, .accessibility], capabilities: ["open_url", "tab_reuse", "dom_click", "multi_tab"]),
        .init(displayName: "Xcode", bundleId: "com.apple.dt.Xcode", preferredChannels: [.nativeAPI, .scriptOrIntent, .accessibility], capabilities: ["open_project", "build", "status"]),
        .init(displayName: "Visual Studio Code", bundleId: "com.microsoft.VSCode", preferredChannels: [.nativeAPI, .accessibility, .visionInput], capabilities: ["open_file", "edit", "switch"]),
        .init(displayName: "Terminal", bundleId: "com.apple.Terminal", preferredChannels: [.nativeAPI, .scriptOrIntent, .accessibility], capabilities: ["run_command", "read_output"]),
        .init(displayName: "Notes", bundleId: "com.apple.Notes", preferredChannels: [.scriptOrIntent, .accessibility], capabilities: ["create_note", "edit_note", "read_note"]),
        .init(displayName: "Calendar", bundleId: "com.apple.iCal", preferredChannels: [.scriptOrIntent, .accessibility], capabilities: ["create_event", "list_events"]),
        .init(displayName: "Mail", bundleId: "com.apple.mail", preferredChannels: [.scriptOrIntent, .accessibility], capabilities: ["read_mail", "compose_mail", "send_mail"]),
        .init(displayName: "Messages", bundleId: "com.apple.MobileSMS", preferredChannels: [.scriptOrIntent, .accessibility, .visionInput], capabilities: ["send_message", "open_chat"]),
        .init(displayName: "WeChat", bundleId: "com.tencent.xinWeChat", preferredChannels: [.accessibility, .visionInput], capabilities: ["open_chat", "send_message"]),
        .init(displayName: "Photos", bundleId: "com.apple.Photos", preferredChannels: [.scriptOrIntent, .accessibility], capabilities: ["browse", "open_album"]),
        .init(displayName: "Preview", bundleId: "com.apple.Preview", preferredChannels: [.scriptOrIntent, .accessibility], capabilities: ["open_file", "scroll", "export"]),
        .init(displayName: "System Settings", bundleId: "com.apple.systempreferences", preferredChannels: [.nativeAPI, .scriptOrIntent, .accessibility], capabilities: ["open_pane", "inspect"]),
        .init(displayName: "Numbers", bundleId: "com.apple.iWork.Numbers", preferredChannels: [.scriptOrIntent, .accessibility], capabilities: ["open_doc", "edit"]),
        .init(displayName: "Pages", bundleId: "com.apple.iWork.Pages", preferredChannels: [.scriptOrIntent, .accessibility], capabilities: ["open_doc", "edit"]),
        .init(displayName: "Keynote", bundleId: "com.apple.iWork.Keynote", preferredChannels: [.scriptOrIntent, .accessibility], capabilities: ["open_doc", "present"])
    ]

    func adapter(for appNameOrBundle: String?) -> JarvisAppAdapterInfo {
        let q = (appNameOrBundle ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let hit = builtInAdapters.first(where: {
            $0.displayName.lowercased() == q || $0.bundleId.lowercased() == q || ($0.displayName.lowercased().contains(q) && !q.isEmpty)
        }) {
            return hit
        }
        return JarvisAppAdapterInfo(
            displayName: appNameOrBundle ?? "Unknown App",
            bundleId: "generic.accessibility.fallback",
            preferredChannels: [.accessibility, .visionInput],
            capabilities: ["observe_state", "ax_press", "ax_set_value", "click", "type_text", "hotkey"]
        )
    }

    func discoverRunningApps() -> [[String: String]] {
        NSWorkspace.shared.runningApplications
            .filter { $0.activationPolicy == .regular }
            .compactMap { app in
                guard let name = app.localizedName, !name.isEmpty else { return nil }
                return [
                    "name": name,
                    "bundleId": app.bundleIdentifier ?? "",
                    "pid": String(app.processIdentifier),
                    "active": app.isActive ? "true" : "false"
                ]
            }
    }
}

// MARK: - Unified Control Engine (Wraps Existing MacNativeController & JarvisBrowserAgent)


// MARK: - OpenAI Skydive–Aligned Takeover & Pre-Action Pause (v50.0.0)

final class JarvisSkydiveSafetyMonitor {
    static let shared = JarvisSkydiveSafetyMonitor()
    private let lock = NSLock()
    private var lastEscAt: Date? = nil
    private var aborted: Bool = false
    private var monitor: Any? = nil
    private var mouseMonitor: Any? = nil
    private var lastSyntheticMouseAt: Date = .distantPast
    private var lastMouseLoc: NSPoint? = nil
    private var isAgentExecuting: Bool = false
    private(set) var lastAbortReason: String? = nil

    /// Default brief review pause before irreversible actions (sendMessage / fileDelete), aligned with OpenAI Skydive.
    var highRiskReviewPauseMs: UInt32 = 1200

    private init() {}

    func installGlobalMonitorIfNeeded() {
        lock.lock()
        defer { lock.unlock() }
        guard monitor == nil else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.monitor = NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { [weak self] event in
                guard event.keyCode == 53 else { return } // Esc key
                self?.recordEscapePress()
            }
            self.mouseMonitor = NSEvent.addGlobalMonitorForEvents(matching: .mouseMoved) { [weak self] _ in
                self?.recordPhysicalMouseMove(NSEvent.mouseLocation)
            }
        }
    }

    func markSyntheticMouseActivity() {
        lock.lock()
        lastSyntheticMouseAt = Date()
        lastMouseLoc = NSEvent.mouseLocation
        lock.unlock()
    }

    func setAgentExecuting(_ active: Bool) {
        lock.lock()
        isAgentExecuting = active
        if active {
            lastMouseLoc = NSEvent.mouseLocation
        }
        lock.unlock()
    }

    private func recordPhysicalMouseMove(_ loc: NSPoint) {
        lock.lock()
        defer { lock.unlock() }
        guard isAgentExecuting else { return }
        if Date().timeIntervalSince(lastSyntheticMouseAt) < 0.25 {
            lastMouseLoc = loc
            return
        }
        if let prev = lastMouseLoc {
            let dist = hypot(loc.x - prev.x, loc.y - prev.y)
            if dist >= 32 {
                aborted = true
                lastAbortReason = "physical_mouse_takeover"
            }
        }
        lastMouseLoc = loc
    }

    func recordEscapePress() {
        lock.lock()
        defer { lock.unlock() }
        let now = Date()
        if let prev = lastEscAt, now.timeIntervalSince(prev) <= 1.0 {
            aborted = true
            lastAbortReason = "double_esc_takeover"
            lastEscAt = nil
        } else {
            lastEscAt = now
        }
    }

    func resetForNewRun() {
        lock.lock()
        defer { lock.unlock() }
        aborted = false
        lastAbortReason = nil
        lastEscAt = nil
    }

    func checkShouldAbort() -> (Bool, String?) {
        lock.lock()
        defer { lock.unlock() }
        return (aborted, lastAbortReason)
    }

    /// Pauses briefly before high-risk operations while polling for double-Esc cancellation.
    /// Returns true if allowed to proceed, false if aborted by user.
    func waitHighRiskPause() -> Bool {
        let totalMs = highRiskReviewPauseMs
        let stepMs: UInt32 = 100
        var elapsed: UInt32 = 0
        while elapsed < totalMs {
            if checkShouldAbort().0 {
                return false
            }
            usleep(stepMs * 1000)
            elapsed += stepMs
        }
        return !checkShouldAbort().0
    }
}

final class JarvisControlEngine {
    static let shared = JarvisControlEngine()
    private init() {}

    func classifyRisk(for req: JarvisActionRequest) -> JarvisRiskLevel {
        switch req.type {
        case .listApps, .openApp, .switchApp, .listWindows, .observeState,
             .openURL, .clipboardRead, .fileSearch, .fileRead:
            return .low
        case .closeApp, .axPress, .axSetValue, .click, .doubleClick, .drag,
             .typeText, .hotkey, .clipboardWrite, .fileCreate, .systemControl:
            return .medium
        case .fileMove, .fileDelete, .runAppleScript, .runTerminal, .sendMessage:
            return .high
        }
    }

    func execute(_ req: JarvisActionRequest) -> JarvisActionResult {
        let start = Date()
        let risk = classifyRisk(for: req)
        let ctrl = MacNativeController.shared
        let safety = JarvisSkydiveSafetyMonitor.shared
        safety.installGlobalMonitorIfNeeded()

        // Instant user-takeover check (double-Esc within 1s aborts immediately)
        safety.setAgentExecuting(true)
        defer { safety.setAgentExecuting(false) }
        if safety.checkShouldAbort().0 {
            return JarvisActionResult(
                requestId: req.id,
                ok: false,
                channel: .nativeAPI,
                riskLevel: risk,
                requiresConfirmation: false,
                confirmationPrompt: nil,
                summary: "已立即停止（用户连按两次 Esc 接管控制）",
                error: "user_takeover_abort",
                payload: ["reason": "double_esc_takeover"],
                durationMs: Int(Date().timeIntervalSince(start) * 1000),
                stateChanged: false
            )
        }

        // Safety gate: LEVEL 3 high-risk operations require explicit confirmation
        if risk == .high && !req.userConfirmed {
            let targetDesc = req.args["target"] ?? req.args["contact"] ?? req.args["path"] ?? (req.targetApp ?? "未知对象")
            return JarvisActionResult(
                requestId: req.id,
                ok: false,
                channel: .nativeAPI,
                riskLevel: risk,
                requiresConfirmation: true,
                confirmationPrompt: "高风险操作（\(req.type.rawValue)）目标：\(targetDesc)。确认后才会执行。",
                summary: "等待用户确认（\(risk.label)）",
                error: "confirmation_required",
                payload: [:],
                durationMs: Int(Date().timeIntervalSince(start) * 1000),
                stateChanged: false
            )
        }

        // Pre-action review pause on confirmed high-risk actions (user can press Esc twice to cancel)
        if risk == .high && req.userConfirmed {
            if !safety.waitHighRiskPause() {
                return JarvisActionResult(
                    requestId: req.id,
                    ok: false,
                    channel: .nativeAPI,
                    riskLevel: risk,
                    requiresConfirmation: false,
                    confirmationPrompt: nil,
                    summary: "已在执行前取消（高风险停顿期间检测到接管）",
                    error: "user_takeover_during_pause",
                    payload: [:],
                    durationMs: Int(Date().timeIntervalSince(start) * 1000),
                    stateChanged: false
                )
            }
        }

        let beforeSnap = (req.type == .axPress || req.type == .axSetValue) ? ctrl.snapshotAXTree(maxCount: 40) : nil
        var ok = false
        var channel: JarvisControlChannel = .nativeAPI
        var summary = ""
        var error: String? = nil
        var payload: [String: String] = [:]

        switch req.type {
        case .listApps:
            channel = .nativeAPI
            let apps = JarvisAppAdapterRegistry.shared.discoverRunningApps()
            ok = true
            summary = "发现 \(apps.count) 个运行中的应用"
            payload["count"] = String(apps.count)
            payload["apps"] = apps.compactMap { $0["name"] }.joined(separator: ", ")

        case .openApp, .switchApp:
            channel = .nativeAPI
            let name = req.args["app"] ?? req.targetApp ?? ""
            let res = ctrl.openApp(named: name)
            ok = (res["ok"] as? Bool) ?? false
            summary = (res["summary"] as? String) ?? (res["error"] as? String) ?? ""
            error = ok ? nil : (res["error"] as? String)

        case .closeApp:
            channel = .nativeAPI
            let name = (req.args["app"] ?? req.targetApp ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let lowerName = name.lowercased()
            let protectedApps: Set<String> = ["finder", "dock", "windowserver", "loginwindow", "systemuiserver", "jarvis", "earth one"]
            if lowerName.isEmpty || protectedApps.contains(lowerName) {
                ok = false
                error = "禁止关闭系统核心或空应用"
                summary = "安全拦截：不允许关闭 \(name)"
            } else if let target = NSWorkspace.shared.runningApplications.first(where: {
                let loc = ($0.localizedName ?? "").lowercased()
                let bid = ($0.bundleIdentifier ?? "").lowercased()
                return loc == lowerName || bid == lowerName
            }) {
                ok = target.terminate()
                summary = ok ? "已安全关闭 \(target.localizedName ?? name)" : "关闭 \(name) 失败"
                error = ok ? nil : "terminate_failed"
            } else {
                ok = false
                error = "app_not_running"
                summary = "未找到正在运行的应用：\(name)"
            }

        case .listWindows:
            channel = .nativeAPI
            let front = ctrl.frontmostInfo()
            ok = true
            summary = "当前窗口：\(front.app) \(front.windowTitle)"
            payload["frontmostApp"] = front.app
            payload["windowTitle"] = front.windowTitle

        case .observeState:
            channel = .accessibility
            let front = ctrl.frontmostInfo()
            let ax = ctrl.collectAXElements(maxCount: 30)
            ok = true
            summary = "已读取 \(front.app) 状态（\(ax.count) 个控件）"
            payload["frontmostApp"] = front.app
            payload["windowTitle"] = front.windowTitle
            payload["axCount"] = String(ax.count)
            payload["hasAccessibility"] = ctrl.isAccessibilityTrusted(prompt: false) ? "true" : "false"
            payload["hasScreenRecording"] = NativeScreenEyes.shared.hasScreenRecordingPermission() ? "true" : "false"

        case .axPress:
            channel = .accessibility
            let q = req.args["query"] ?? req.args["target"] ?? ""
            let res = ctrl.axPress(titleQuery: q, roleFilter: req.args["role"])
            ok = (res["ok"] as? Bool) ?? false
            summary = ok ? "AX 点击：\(q)" : "AX 未找到控件：\(q)"
            error = ok ? nil : (res["error"] as? String)

        case .axSetValue:
            channel = .accessibility
            let q = req.args["query"] ?? req.args["target"] ?? ""
            let val = req.args["value"] ?? ""
            let res = ctrl.axSetValue(val, titleQuery: q)
            ok = (res["ok"] as? Bool) ?? false
            summary = ok ? "AX 写入：\(q)" : "AX 写入失败：\(q)"
            error = ok ? nil : (res["error"] as? String)

        case .openURL:
            channel = .browserDOM
            if let raw = req.args["url"], let url = URL(string: raw) {
                let host = url.host
                if Thread.isMainThread {
                    MainActor.assumeIsolated {
                        _ = JarvisBrowserAgent.shared.navigateInPlace(to: url, hostHint: host)
                    }
                } else {
                    DispatchQueue.main.sync {
                        MainActor.assumeIsolated {
                            _ = JarvisBrowserAgent.shared.navigateInPlace(to: url, hostHint: host)
                        }
                    }
                }
                ok = true
                summary = "已打开网页：\(raw)"
            } else {
                error = "invalid_url"
                summary = "网址无效"
            }

        case .clipboardRead:
            channel = .nativeAPI
            let res = ctrl.systemControl(action: "clipboard_read")
            ok = (res["ok"] as? Bool) ?? false
            payload["text"] = (res["text"] as? String) ?? ""
            summary = "已读取剪贴板"

        case .clipboardWrite:
            channel = .nativeAPI
            let res = ctrl.systemControl(action: "clipboard_write", value: req.args["text"] ?? "")
            ok = (res["ok"] as? Bool) ?? false
            summary = "已写入剪贴板"

        case .fileSearch:
            channel = .nativeAPI
            let dir = req.args["dir"] ?? NSHomeDirectory()
            let kw = (req.args["query"] ?? "").lowercased()
            let fm = FileManager.default
            if let items = try? fm.contentsOfDirectory(atPath: dir) {
                let matched = items.filter { kw.isEmpty || $0.lowercased().contains(kw) }.prefix(30)
                ok = true
                payload["matches"] = matched.joined(separator: "\n")
                payload["count"] = String(matched.count)
                summary = "找到 \(matched.count) 个匹配项"
            } else {
                error = "dir_read_failed"
                summary = "无法读取目录：\(dir)"
            }

        case .fileRead:
            channel = .nativeAPI
            let path = req.args["path"] ?? ""
            if let text = try? String(contentsOfFile: path, encoding: .utf8) {
                ok = true
                payload["content"] = String(text.prefix(8000))
                summary = "已读取文件：\(path)"
            } else {
                error = "file_read_failed"
                summary = "读取失败：\(path)"
            }

        case .fileCreate:
            channel = .nativeAPI
            let path = req.args["path"] ?? ""
            let content = req.args["content"] ?? ""
            do {
                try content.write(toFile: path, atomically: true, encoding: .utf8)
                ok = true
                summary = "已写入文件：\(path)"
            } catch let e {
                error = e.localizedDescription
                summary = "写入失败：\(e.localizedDescription)"
            }

        case .fileMove:
            channel = .nativeAPI
            let src = req.args["src"] ?? ""
            let dst = req.args["dst"] ?? ""
            if !Self.isAllowedFileMutationPath(src) || !Self.isAllowedFileMutationPath(dst) {
                ok = false
                error = "安全边界拦截：文件移动仅允许在桌面、下载、文稿或临时目录内操作"
                summary = error!
            } else {
                do {
                    try FileManager.default.moveItem(atPath: src, toPath: dst)
                    ok = true
                    summary = "已移动文件到：\(dst)"
                } catch let e {
                    error = e.localizedDescription
                    summary = "移动失败：\(e.localizedDescription)"
                }
            }

        case .fileDelete:
            channel = .nativeAPI
            let path = req.args["path"] ?? ""
            if !Self.isAllowedFileMutationPath(path) {
                ok = false
                error = "安全边界拦截：禁止删除系统目录、隐藏凭据或非工作区路径"
                summary = error!
            } else {
                do {
                    try FileManager.default.trashItem(at: URL(fileURLWithPath: path), resultingItemURL: nil)
                    ok = true
                    summary = "已移入废纸篓：\(path)"
                } catch let e {
                    error = e.localizedDescription
                    summary = "删除失败：\(e.localizedDescription)"
                }
            }

        case .runAppleScript:
            channel = .scriptOrIntent
            let res = ctrl.runAppleScript(req.args["script"] ?? "")
            ok = (res["ok"] as? Bool) ?? false
            payload["output"] = (res["output"] as? String) ?? ""
            summary = (res["summary"] as? String) ?? ""
            error = ok ? nil : (res["error"] as? String)

        case .runTerminal:
            channel = .nativeAPI
            let cmd = (req.args["command"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if cmd.isEmpty || cmd.count > 1200 {
                ok = false
                error = "命令为空或超过安全长度限制"
                summary = error!
            } else if Self.isDangerousShellCommand(cmd) {
                ok = false
                error = "安全护栏已阻止高危破坏性、远程管道或敏感凭据读取命令"
                summary = error!
            } else {
                let res = MacNativeController.runProcessWithTimeout(
                    executable: "/bin/zsh",
                    arguments: ["-lc", cmd],
                    timeoutSec: 15.0,
                    maxBytes: 256 * 1024
                )
                ok = res.ok
                payload["exitCode"] = String(res.exitCode)
                payload["stdout"] = String(res.stdout.prefix(4000))
                payload["stderr"] = String(res.stderr.prefix(2000))
                summary = ok ? "命令执行成功" : (res.timedOut ? "命令超时已自动终止" : "命令失败（exit \(res.exitCode)）")
                error = ok ? nil : res.stderr
            }

        case .sendMessage:
            channel = .accessibility
            let contact = req.args["contact"] ?? ""
            let message = req.args["message"] ?? ""
            let res = ctrl.sendWeChatMessage(contact: contact, message: message, autoSend: true)
            ok = (res["ok"] as? Bool) ?? false
            summary = (res["summary"] as? String) ?? (res["error"] as? String) ?? ""
            error = ok ? nil : (res["error"] as? String)

        case .click, .doubleClick:
            channel = .visionInput
            let x = Double(req.args["xPct"] ?? "") ?? 50
            let y = Double(req.args["yPct"] ?? "") ?? 50
            if let pt = ctrl.resolvePoint(args: ["xPct": x, "yPct": y]) {
                ctrl.click(at: pt, doubleClick: req.type == .doubleClick)
                ok = true
                summary = "已点击 (\(Int(pt.x)), \(Int(pt.y)))"
            } else {
                error = "invalid_point"
                summary = "坐标无效"
            }

        case .drag:
            safety.markSyntheticMouseActivity()
            channel = .visionInput
            if let p1 = ctrl.resolvePoint(args: ["xPct": Double(req.args["sx"] ?? "") ?? 50, "yPct": Double(req.args["sy"] ?? "") ?? 50]),
               let p2 = ctrl.resolvePoint(args: ["xPct": Double(req.args["ex"] ?? "") ?? 50, "yPct": Double(req.args["ey"] ?? "") ?? 50]) {
                ctrl.drag(from: p1, to: p2)
                ok = true
                summary = "已拖拽"
            } else {
                error = "invalid_drag_points"
                summary = "拖拽坐标无效"
            }

        case .typeText:
            channel = .visionInput
            ctrl.typeText(req.args["text"] ?? "", pressEnter: req.args["pressEnter"] == "true")
            ok = true
            summary = "已输入文本"

        case .hotkey:
            channel = .visionInput
            ctrl.pressHotkey(req.args["keys"] ?? "")
            ok = true
            summary = "已执行快捷键：\(req.args["keys"] ?? "")"

        case .systemControl:
            channel = .scriptOrIntent
            let act = req.args["action"] ?? req.args["command"] ?? ""
            let res = ctrl.systemControl(action: act, value: req.args["value"])
            ok = (res["ok"] as? Bool) ?? false
            summary = (res["summary"] as? String) ?? ""
            error = ok ? nil : (res["error"] as? String)
        }

        let afterSnap = (beforeSnap != nil) ? ctrl.snapshotAXTree(maxCount: 40) : nil
        let changed: Bool? = {
            if let b = beforeSnap, let a = afterSnap {
                let d = ctrl.diffAXSnapshots(before: b, after: a)
                return d["changed"] as? Bool
            }
            return nil
        }()

        let duration = Int(Date().timeIntervalSince(start) * 1000)
        JarvisTelemetry.shared.recordToolCall(durationMs: duration, ok: ok)

        return JarvisActionResult(
            requestId: req.id,
            ok: ok,
            channel: channel,
            riskLevel: risk,
            requiresConfirmation: false,
            confirmationPrompt: nil,
            summary: summary,
            error: error,
            payload: payload,
            durationMs: duration,
            stateChanged: changed
        )
    }
}


extension JarvisControlEngine {
    /// Restricts file move/trash operations to standard user workspaces and blocks sensitive paths.
    static func isAllowedFileMutationPath(_ rawPath: String) -> Bool {
        let trimmed = rawPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        let expanded = (trimmed as NSString).expandingTildeInPath
        let resolved = URL(fileURLWithPath: expanded).standardizedFileURL.resolvingSymlinksInPath().path
        let lower = resolved.lowercased()
        let forbiddenFragments = ["/.ssh", "/.one-jarvis", "/.gnupg", "/.aws", "/keychains", "/.env", "/system/", "/library/"]
        if forbiddenFragments.contains(where: { lower.contains($0) }) { return false }

        let home = FileManager.default.homeDirectoryForCurrentUser.standardizedFileURL.resolvingSymlinksInPath().path
        let allowedRoots = [
            home + "/Desktop/",
            home + "/Downloads/",
            home + "/Documents/",
            "/tmp/",
            "/private/tmp/"
        ]
        return allowedRoots.contains(where: { resolved.hasPrefix($0) })
    }

    static func isDangerousShellCommand(_ cmd: String) -> Bool {
        let pattern = #"(?:\brm\s+(?:-[a-z]*\s+)*(?:-[a-z]*r[a-z]*|-[a-z]*f[a-z]*|--recursive|--force)|\bmkfs\b|\bdd\s+if=|\bdiskutil\s+erase\b|:\(\)\s*\{|\bsudo\b|\bsu\s+-|\bshutdown\b|\breboot\b|\bhalt\b|\bnvram\b|\bcsrutil\b|\bpasswd\b|\bchmod\s+777\b|(?:curl|wget)\b[^\n|]*\|\s*(?:sh|bash|zsh|node|python)|base64\s+(?:-d|--decode)[^\n|]*\|\s*(?:sh|bash|zsh|node|python)|(?:\.ssh\/|\.one-jarvis\/bridge-token|\.jarvis-master-secret|\.env\b|keychain|security\s+find-(?:generic|internet)-password|\/etc\/shadow|id_rsa|id_ed25519)|\b(?:nc|netcat|ncat|socat)\b)"#
        return cmd.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
    }
}
