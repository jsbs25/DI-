import Foundation
import SwiftUI
import AppKit
import ONEJarvisCore

final class JarvisConfig {
    static func loadBridgeToken() -> String {
        return loadOrCreateBridgeToken()
    }

    static func loadOrCreateBridgeToken() -> String {
        let dir = (NSHomeDirectory() as NSString).appendingPathComponent(".one-jarvis")
        let path = (dir as NSString).appendingPathComponent("bridge-token.txt")
        if let raw = try? String(contentsOfFile: path, encoding: .utf8) {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.count >= 16 { return trimmed }
        }
        let chars = Array("0123456789abcdef")
        let generated = String((0..<40).map { _ in chars.randomElement()! })
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        try? generated.write(toFile: path, atomically: true, encoding: .utf8)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path)
        return generated
    }

    static func loadCloudHost() -> String {
        let logPath = (NSHomeDirectory() as NSString).appendingPathComponent(".one-jarvis/daemon.log")
        if let text = try? String(contentsOfFile: logPath, encoding: .utf8),
           let range = text.range(of: #"wss://([^/\s]+)/ws/jarvis-desktop"#, options: .regularExpression) {
            let matched = String(text[range])
            let stripped = matched.replacingOccurrences(of: "wss://", with: "").replacingOccurrences(of: "/ws/jarvis-desktop", with: "")
            if !stripped.isEmpty { return stripped }
        }
        return "www.xn--dqry4os3s3gb.com"
    }
}

final class JarvisRelayEngine: @unchecked Sendable {
    static let shared = JarvisRelayEngine()

    private let execQueue = DispatchQueue(label: "com.earthone.jarvis.exec", qos: .userInitiated)
    private var wsTask: URLSessionWebSocketTask?
    private let session = URLSession(configuration: .default)
    private var lastSentHash: String = ""
    private var lastSentAt: Double = 0
    private var isStopped = false

    var onConnectionChange: ((Bool, String) -> Void)?
    var onActionLog: ((String) -> Void)?

    func start() {
        isStopped = false
        connect()
    }

    func stop() {
        isStopped = true
        wsTask?.cancel(with: .goingAway, reason: nil)
        wsTask = nil
    }

    private func connect() {
        guard !isStopped else { return }
        let token = JarvisConfig.loadBridgeToken()
        let host = JarvisConfig.loadCloudHost()
        guard token.count >= 16,
              let url = URL(string: "wss://\(host)/ws/jarvis-desktop?token=\(token)") else {
            DispatchQueue.main.async { self.onConnectionChange?(false, "未找到本地配对令牌") }
            return
        }

        wsTask?.cancel(with: .goingAway, reason: nil)
        let task = session.webSocketTask(with: url)
        self.wsTask = task
        task.resume()

        sendJSON([
            "type": "hello",
            "version": "6.2.0-native-app",
            "platform": "darwin",
            "realBrowserReady": true,
            "ocuReady": true,
            "downloadsDir": (NSHomeDirectory() as NSString).appendingPathComponent("Downloads/ONE-Jarvis-Books"),
            "capabilities": [
                "computer_use", "observe_computer", "screen_snapshot", "screen_capture", "check_app", "open_app",
                "open_url", "browser_open", "real_browser_search", "browser_type", "browser_scroll", "browser_press_key",
                "mac_move", "mac_drag", "mac_click", "mac_scroll", "mac_type", "mac_hotkey", "mac_applescript",
                "system_control", "system_diagnostics", "cleanup_background_apps", "find_files", "open_file",
                "batch_actions", "ax_tree", "list_apps", "send_wechat_message", "wait"
            ]
        ])

        DispatchQueue.main.async { self.onConnectionChange?(false, "正在握手 \(host)…") }
        receiveLoop(task: task)
    }

    private func receiveLoop(task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            guard let self = self else { return }
            switch result {
            case .failure:
                DispatchQueue.main.async { self.onConnectionChange?(false, "连接断开，重连中…") }
                if !self.isStopped {
                    DispatchQueue.global().asyncAfter(deadline: .now() + 2.5) { self.connect() }
                }
            case .success(let message):
                if case .string(let text) = message {
                    self.handleIncoming(text)
                } else if case .data(let data) = message, let text = String(data: data, encoding: .utf8) {
                    self.handleIncoming(text)
                }
                self.receiveLoop(task: task)
            }
        }
    }

    func pushLiveFrame(_ snap: LiveFrameSnapshot) {
        guard wsTask != nil else { return }
        let now = Date().timeIntervalSince1970
        if now - lastSentAt < 0.85 { return }
        if snap.hash == lastSentHash && now - lastSentAt < 3.5 { return }
        lastSentHash = snap.hash
        lastSentAt = now

        let front = MacNativeController.shared.frontmostInfo()
        sendJSON([
            "type": "screen_frame_update",
            "data": snap.base64,
            "mimeType": snap.mimeType,
            "hash": snap.hash,
            "frontmostApp": front.app,
            "frontmostWindowTitle": front.windowTitle,
            "source": "apple-screencapturekit-app",
            "ts": snap.timestampMs
        ])
    }

    private func sendJSON(_ obj: [String: Any]) {
        guard let task = wsTask,
              let data = try? JSONSerialization.data(withJSONObject: obj),
              let str = String(data: data, encoding: .utf8) else { return }
        task.send(.string(str)) { _ in }
    }

    private func handleIncoming(_ text: String) {
        guard let data = text.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = json["type"] as? String else { return }

        if type == "hello_ack" {
            let host = JarvisConfig.loadCloudHost()
            DispatchQueue.main.async { self.onConnectionChange?(true, "已连接 \(host)") }
            return
        }
        if type == "ping" {
            let host = JarvisConfig.loadCloudHost()
            DispatchQueue.main.async { self.onConnectionChange?(true, "已连接 \(host)") }
            sendJSON(["type": "pong", "ts": Int64(Date().timeIntervalSince1970 * 1000)])
            return
        }
        if type == "start_frame_stream" {
            let intervalMs = (json["intervalMs"] as? Int) ?? 900
            let maxWidth = (json["maxWidth"] as? Int) ?? 960
            if !NativeScreenEyes.shared.isRunning {
                NativeScreenEyes.shared.start(intervalMs: intervalMs, maxWidth: maxWidth)
            }
            return
        }
        if type == "stop_frame_stream" {
            // Keep live eyes hot while Jarvis.app is open!
            return
        }
        if type == "exec",
           let reqId = json["reqId"] as? String,
           let action = json["action"] as? String {
            let args = (json["args"] as? [String: Any]) ?? [:]
            let idem = json["idempotencyKey"] as? String
            DispatchQueue.main.async { self.onActionLog?("收到动作：\(action)") }
            execQueue.async {
                var strArgs: [String: String] = [:]
                for (k, v) in args { strArgs[k] = "\(v)" }
                let gov = DispatchQueue.main.sync {
                    MainActor.assumeIsolated {
                        let cat = ExecutionGovernanceEngine.classify(actionName: action, args: strArgs)
                        return ExecutionGovernanceEngine.shared.evaluate(
                            actionName: action,
                            category: cat,
                            taskId: reqId,
                            entryPoint: "desktop-relay",
                            engine: "JarvisRelayEngine"
                        )
                    }
                }
                let result: [String: Any]
                if gov.decision == .allow {
                    result = self.executeAction(action: action, args: args)
                } else {
                    DispatchQueue.main.async { self.onActionLog?("治理拦截 [\(gov.decision.rawValue)]：\(gov.reason)") }
                    result = [
                        "ok": false,
                        "blockedByGovernance": true,
                        "decision": gov.decision.rawValue,
                        "autonomyLevel": gov.autonomyLevel.rawValue,
                        "error": gov.reason
                    ]
                }
                var reply: [String: Any] = [
                    "type": "exec_result",
                    "reqId": reqId,
                    "result": result
                ]
                if let idem = idem { reply["idempotencyKey"] = idem }
                self.sendJSON(reply)
            }
        }
    }

    func executePublicAction(action: String, args: [String: Any]) -> [String: Any] {
        return executeAction(action: action, args: args)
    }

    private func executeAction(action: String, args: [String: Any]) -> [String: Any] {
        let ctrl = MacNativeController.shared
        switch action {
        case "observe_computer", "screen_snapshot":
            let front = ctrl.frontmostInfo()
            let disp = ctrl.displaySize()
            let ax = ctrl.collectAXElements(maxCount: 40).map {
                ["role": $0.role, "label": $0.label, "xPct": $0.xPct, "yPct": $0.yPct] as [String: Any]
            }
            let snap = NativeScreenEyes.shared.latestFrame
            var out: [String: Any] = [
                "ok": true,
                "frontmostApp": front.app,
                "frontmostWindowTitle": front.windowTitle,
                "displaySize": ["width": disp.width, "height": disp.height],
                "axElements": ax,
                "source": "apple-screencapturekit-app",
                "summary": "当前前台：\(front.app)\(front.windowTitle.isEmpty ? "" : "（\(front.windowTitle)）")"
            ]
            if let snap = snap {
                out["screenshotBase64"] = snap.base64
                out["screenshotMimeType"] = snap.mimeType
            } else if !NativeScreenEyes.shared.hasScreenRecordingPermission() {
                out["needsScreenRecordingPermission"] = true
            }
            return out

        case "open_app":
            let name = (args["appName"] as? String) ?? (args["name"] as? String) ?? ""
            return ctrl.openApp(named: name)

        case "check_app":
            let name = (args["appName"] as? String) ?? (args["name"] as? String) ?? ""
            let found = FileManager.default.fileExists(atPath: "/Applications/\(name).app")
            return ["ok": true, "installed": found, "appName": name]

        case "open_url", "browser_open":
            if let raw = args["url"] as? String, let url = URL(string: raw) {
                NSWorkspace.shared.open(url)
                let waitMs = min(2000, max(600, (args["waitMs"] as? Int) ?? 1000))
                usleep(useconds_t(waitMs * 1000))
                return ["ok": true, "url": raw, "summary": "已在浏览器打开：\(raw)"]
            }
            return ["ok": false, "error": "无效的网址"]

        case "browser_scroll":
            let dir = ((args["direction"] as? String) ?? "down").lowercased()
            let amount = Int32((args["amount"] as? Int) ?? 6)
            ctrl.scroll(deltaY: dir == "up" ? amount : -amount)
            usleep(250000)
            return ["ok": true, "summary": "已滚动页面"]

        case "browser_press_key":
            let key = ((args["key"] as? String) ?? "return").lowercased()
            ctrl.pressHotkey(key)
            usleep(450000)
            return ["ok": true, "summary": "已按键：\(key)"]

        case "ax_tree":
            let ax = ctrl.collectAXElements(maxCount: 40).map {
                ["role": $0.role, "label": $0.label, "xPct": $0.xPct, "yPct": $0.yPct] as [String: Any]
            }
            return ["ok": true, "axElements": ax, "count": ax.count]

        case "screen_capture":
            if let snap = NativeScreenEyes.shared.latestFrame {
                return ["ok": true, "screenshotBase64": snap.base64, "screenshotMimeType": snap.mimeType, "source": "apple-screencapturekit-app"]
            }
            return ["ok": false, "error": "实时屏幕流尚未就绪"]

        case "mac_move":
            guard let pt = ctrl.resolvePoint(args: args) else { return ["ok": false, "error": "缺少坐标"] }
            ctrl.smoothMove(to: pt)
            return ["ok": true, "actualX": pt.x, "actualY": pt.y, "summary": "已移动鼠标到 (\(Int(pt.x)), \(Int(pt.y)))"]

        case "mac_click":
            guard let pt = ctrl.resolvePoint(args: args) else { return ["ok": false, "error": "缺少点击坐标"] }
            let dbl = (args["doubleClick"] as? Bool) ?? false
            let rclick = (args["rightClick"] as? Bool) ?? false
            ctrl.click(at: pt, doubleClick: dbl, rightClick: rclick)
            return ["ok": true, "actualX": pt.x, "actualY": pt.y, "summary": "已原生点击 (\(Int(pt.x)), \(Int(pt.y)))"]

        case "mac_drag":
            guard let sx = (args["startXPct"] as? NSNumber)?.doubleValue,
                  let sy = (args["startYPct"] as? NSNumber)?.doubleValue,
                  let ex = (args["endXPct"] as? NSNumber)?.doubleValue,
                  let ey = (args["endYPct"] as? NSNumber)?.doubleValue,
                  let p1 = ctrl.resolvePoint(args: ["xPct": sx, "yPct": sy]),
                  let p2 = ctrl.resolvePoint(args: ["xPct": ex, "yPct": ey]) else {
                return ["ok": false, "error": "缺少拖拽坐标"]
            }
            ctrl.drag(from: p1, to: p2)
            return ["ok": true, "summary": "已完成鼠标拖拽"]

        case "mac_scroll":
            let dir = ((args["direction"] as? String) ?? "down").lowercased()
            let amount = Int32((args["amount"] as? Int) ?? 5)
            ctrl.scroll(deltaY: dir == "up" ? amount : -amount)
            return ["ok": true, "summary": "已滚动页面"]

        case "mac_type":
            let text = (args["text"] as? String) ?? ""
            let enter = (args["pressEnter"] as? Bool) ?? false
            ctrl.typeText(text, pressEnter: enter)
            return ["ok": true, "summary": "已原生输入：\(text)"]

        case "mac_hotkey":
            let keys = (args["keys"] as? String) ?? (args["key"] as? String) ?? ""
            ctrl.pressHotkey(keys)
            return ["ok": true, "summary": "已执行快捷键：\(keys)"]

        case "wait":
            let ms = min(3000, max(50, (args["ms"] as? Int) ?? 300))
            usleep(useconds_t(ms * 1000))
            return ["ok": true, "summary": "等待 \(ms)ms"]

        case "batch_actions":
            let list = (args["actions"] as? [[String: Any]]) ?? []
            var lastRes: [String: Any] = ["ok": true, "summary": "批量动作执行完成"]
            for item in list {
                let act = (item["action"] as? String) ?? ""
                let subArgs = (item["args"] as? [String: Any]) ?? [:]
                lastRes = executeAction(action: act, args: subArgs)
                usleep(120000)
            }
            return lastRes

        case "send_wechat_message":
            let contact = (args["contact"] as? String) ?? (args["recipient"] as? String) ?? (args["name"] as? String) ?? ""
            let msg = (args["message"] as? String) ?? (args["text"] as? String) ?? (args["content"] as? String) ?? ""
            let autoSend = (args["autoSend"] as? Bool) ?? !msg.isEmpty
            return ctrl.sendWeChatMessage(contact: contact, message: msg, autoSend: autoSend)

        case "mac_applescript":
            let script = (args["script"] as? String) ?? (args["code"] as? String) ?? ""
            return ctrl.runAppleScript(script)

        case "system_control":
            let sub = (args["subAction"] as? String) ?? (args["command"] as? String) ?? (args["type"] as? String) ?? ""
            let val = (args["value"] as? String) ?? (args["text"] as? String)
            return ctrl.systemControl(action: sub, value: val)

        case "browser_click":
            if let pt = ctrl.resolvePoint(args: args) {
                ctrl.click(at: pt)
                return ["ok": true, "actualX": pt.x, "actualY": pt.y, "summary": "已点击网页元素"]
            }
            return ["ok": false, "error": "缺少点击坐标"]

        case "list_apps":
            let res = JarvisControlEngine.shared.execute(JarvisActionRequest(type: .listApps))
            return [
                "ok": res.ok,
                "summary": res.summary,
                "count": Int(res.payload["count"] ?? "0") ?? 0,
                "apps": res.payload["apps"] ?? ""
            ]

        case "jarvis_telemetry":
            return ["ok": true, "telemetry": JarvisTelemetry.shared.snapshot()]

        case "jarvis_adapters":
            let list = JarvisAppAdapterRegistry.shared.builtInAdapters.map {
                ["displayName": $0.displayName, "bundleId": $0.bundleId, "capabilities": $0.capabilities] as [String: Any]
            }
            return ["ok": true, "count": list.count, "adapters": list]

        case "computer_use":
            let sub = ((args["op"] as? String) ?? (args["action"] as? String) ?? "get_app_state").lowercased()
            if sub == "list_apps" {
                let res = JarvisControlEngine.shared.execute(JarvisActionRequest(type: .listApps))
                return ["ok": res.ok, "apps": res.payload["apps"] ?? "", "count": Int(res.payload["count"] ?? "0") ?? 0, "summary": res.summary]
            }
            return executeAction(action: "observe_computer", args: args)

        case "system_diagnostics":
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/bin/sh")
            proc.arguments = ["-c", "vm_stat | head -n 6; echo '---'; pmset -g batt; echo '---'; df -h / | tail -n 1"]
            let pipe = Pipe()
            proc.standardOutput = pipe
            try? proc.run()
            proc.waitUntilExit()
            let out = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
            return ["ok": true, "summary": "本机系统诊断完成", "diagnostics": out]

        case "cleanup_background_apps":
            let keep: Set<String> = ["Finder", "Jarvis", "EARTH ONE", "Dock", "SystemUIServer", "WindowServer"]
            var closed: [String] = []
            for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular {
                let name = app.localizedName ?? ""
                if !name.isEmpty && !keep.contains(name) && app.isHidden {
                    if app.terminate() { closed.append(name) }
                }
            }
            return ["ok": true, "closed": closed, "summary": closed.isEmpty ? "当前没有隐藏的闲置后台软件" : "已安全退出 \(closed.count) 个后台软件：\(closed.joined(separator: "、"))"]

        case "real_browser_search":
            let q = (args["query"] as? String) ?? (args["q"] as? String) ?? ""
            if let enc = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
               let url = URL(string: "https://www.google.com/search?q=\(enc)") {
                NSWorkspace.shared.open(url)
                return ["ok": true, "url": url.absoluteString, "summary": "已在浏览器搜索：\(q)"]
            }
            return ["ok": false, "error": "缺少搜索词"]

        case "browser_type":
            let text = (args["text"] as? String) ?? ""
            let enter = (args["pressEnter"] as? Bool) ?? true
            ctrl.typeText(text, pressEnter: enter)
            return ["ok": true, "summary": "已在浏览器输入：\(text)"]

        case "find_files":
            let query = (args["query"] as? String) ?? (args["name"] as? String) ?? ""
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/mdfind")
            proc.arguments = ["-name", query]
            let pipe = Pipe()
            proc.standardOutput = pipe
            try? proc.run()
            proc.waitUntilExit()
            let out = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
            let files = Array(out.components(separatedBy: .newlines).filter { !$0.isEmpty }.prefix(20))
            return ["ok": true, "files": files, "count": files.count, "summary": "找到 \(files.count) 个匹配文件"]

        case "open_file":
            let path = (args["path"] as? String) ?? ""
            if !path.isEmpty && FileManager.default.fileExists(atPath: path) {
                NSWorkspace.shared.open(URL(fileURLWithPath: path))
                return ["ok": true, "path": path, "summary": "已打开文件：\(path)"]
            }
            return ["ok": false, "error": "文件不存在：\(path)"]

        default:
            return ["ok": false, "error": "原生客户端暂未实现该动作：\(action)"]
        }
    }
}

@MainActor
final class JarvisAppState: ObservableObject {
    @Published var cloudConnected: Bool = false
    @Published var cloudStatus: String = "连接云端中…"
    @Published var screenActive: Bool = false
    @Published var screenStatus: String = "正在启动苹果原生 ScreenCaptureKit…"
    @Published var hasScreenPerm: Bool = false
    @Published var hasAxPerm: Bool = false
    @Published var previewImage: NSImage? = nil
    @Published var frameCount: Int = 0
    @Published var commandText: String = ""
    @Published var isExecuting: Bool = false
    @Published var logs: [String] = ["J.A.R.V.I.S. 原生客户端已就绪"]

    private var activeTask: Task<Void, Never>?

    init() {
        refreshPermissions()
        NativeScreenEyes.shared.onStatusChange = { [weak self] active, msg in
            Task { @MainActor in
                self?.screenActive = active
                self?.screenStatus = msg
                self?.refreshPermissions()
            }
        }
        NativeScreenEyes.shared.onFrame = { [weak self] snap in
            JarvisRelayEngine.shared.pushLiveFrame(snap)
            Task { @MainActor in
                self?.previewImage = snap.previewImage
                self?.frameCount += 1
                self?.screenActive = true
            }
        }
        JarvisRelayEngine.shared.onConnectionChange = { [weak self] ok, msg in
            Task { @MainActor in
                self?.cloudConnected = ok
                self?.cloudStatus = msg
            }
        }
        JarvisRelayEngine.shared.onActionLog = { [weak self] line in
            Task { @MainActor in
                self?.appendLog(line)
            }
        }

        JarvisUnifiedDispatcher.shared.bootstrapUnifiedRuntime()
        JarvisRelayEngine.shared.start()
        JarvisScreenObservationCoordinator.shared.startSharedObservation(intervalMs: 900, maxWidth: 960)
    }

    func refreshPermissions() {
        hasScreenPerm = NativeScreenEyes.shared.hasScreenRecordingPermission()
        hasAxPerm = MacNativeController.shared.isAccessibilityTrusted(prompt: false)
    }

    func openScreenRecordingSettings() {
        NativeScreenEyes.shared.requestScreenRecordingPermission()
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
            NSWorkspace.shared.open(url)
        }
    }

    func openAccessibilitySettings() {
        _ = MacNativeController.shared.isAccessibilityTrusted(prompt: true)
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
            NSWorkspace.shared.open(url)
        }
    }

    func restartLiveEyes() {
        refreshPermissions()
        JarvisScreenObservationCoordinator.shared.startSharedObservation(intervalMs: 900, maxWidth: 960)
        appendLog("已重启苹果 ScreenCaptureKit 实时屏幕流")
    }

    func openEarthOneWeb() {
        let host = JarvisConfig.loadCloudHost()
        if let url = URL(string: "https://\(host)") {
            NSWorkspace.shared.open(url)
        }
    }

    func appendLog(_ text: String) {
        logs.append(text)
        if logs.count > 12 { logs.removeFirst(logs.count - 12) }
    }

    func stopCommand() {
        activeTask?.cancel()
        activeTask = nil
        isExecuting = false
        appendLog("已手动停止任务")
    }

    func runCommand() {
        let goal = commandText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !goal.isEmpty, !isExecuting else { return }
        let token = JarvisConfig.loadBridgeToken()
        let host = JarvisConfig.loadCloudHost()
        guard let url = URL(string: "https://\(host)/api/jarvis/computer-use/stream") else { return }

        isExecuting = true
        appendLog("▶ 指令：\(goal)")
        activeTask = Task {
            defer { Task { @MainActor in self.isExecuting = false } }
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue(token, forHTTPHeaderField: "X-Jarvis-Bridge-Token")
            req.httpBody = try? JSONSerialization.data(withJSONObject: ["goal": goal, "maxSteps": 8])

            do {
                let (bytes, _) = try await URLSession.shared.bytes(for: req)
                for try await line in bytes.lines {
                    if Task.isCancelled { break }
                    if line.hasPrefix("data:") {
                        let jsonStr = String(line.dropFirst(5)).trimmingCharacters(in: .whitespaces)
                        if let d = jsonStr.data(using: .utf8),
                           let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
                            let t = (obj["type"] as? String) ?? ""
                            if t == "vision" { continue }
                            let msg = (obj["summary"] as? String) ?? (obj["text"] as? String) ?? ""
                            if !msg.isEmpty {
                                await MainActor.run { self.appendLog("• \(msg)") }
                            }
                        }
                    }
                }
            } catch {
                await MainActor.run { self.appendLog("执行中断：\(error.localizedDescription)") }
            }
        }
    }
}

struct JarvisHUDView: View {
    @ObservedObject var state: JarvisAppState

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Image(systemName: "eye.circle.fill")
                    .font(.title2)
                    .foregroundStyle(state.screenActive ? .green : .orange)
                VStack(alignment: .leading, spacing: 2) {
                    Text("J.A.R.V.I.S. 原生版")
                        .font(.headline)
                    Text(state.cloudConnected ? "🟢 \(state.cloudStatus)" : "🟠 \(state.cloudStatus)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("EARTH ONE") { state.openEarthOneWeb() }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
            }

            HStack(spacing: 8) {
                Button(action: { state.openScreenRecordingSettings() }) {
                    Label(state.hasScreenPerm ? "屏幕录制 已授权" : "开启屏幕录制", systemImage: state.hasScreenPerm ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                        .font(.caption)
                }
                .buttonStyle(.bordered)
                .tint(state.hasScreenPerm ? .green : .red)

                Button(action: { state.openAccessibilitySettings() }) {
                    Label(state.hasAxPerm ? "辅助功能 已授权" : "开启辅助功能", systemImage: state.hasAxPerm ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                        .font(.caption)
                }
                .buttonStyle(.bordered)
                .tint(state.hasAxPerm ? .green : .red)

                Spacer()
                Button(action: { state.restartLiveEyes() }) {
                    Image(systemName: "arrow.clockwise")
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .help("刷新权限并重启实时屏幕流")
            }

            ZStack {
                RoundedRectangle(cornerRadius: 10)
                    .fill(Color.black.opacity(0.85))
                    .frame(height: 170)
                if let img = state.previewImage {
                    Image(nsImage: img)
                        .resizable()
                        .aspectRatio(contentMode: .fit)
                        .frame(height: 166)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                } else {
                    VStack(spacing: 6) {
                        Image(systemName: "video.slash")
                            .font(.title2)
                            .foregroundStyle(.secondary)
                        Text(state.screenStatus)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal)
                    }
                }
            }
            .overlay(alignment: .topLeading) {
                Text(state.screenActive ? "LIVE · 实时眼睛 (\(state.frameCount)帧)" : "未开启实时画面")
                    .font(.caption2.bold())
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .background(state.screenActive ? Color.green.opacity(0.85) : Color.orange.opacity(0.85))
                    .foregroundStyle(.white)
                    .clipShape(Capsule())
                    .padding(6)
            }

            HStack(spacing: 6) {
                TextField("直接给贾维斯下指令（如：打开微信找老婆）", text: $state.commandText)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { state.runCommand() }
                if state.isExecuting {
                    Button("停止") { state.stopCommand() }
                        .buttonStyle(.borderedProminent)
                        .tint(.red)
                } else {
                    Button("执行") { state.runCommand() }
                        .buttonStyle(.borderedProminent)
                }
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(Array(state.logs.enumerated()), id: \.offset) { _, line in
                        Text(line)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
            .frame(height: 80)
            .padding(6)
            .background(Color.black.opacity(0.08))
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
        .padding(14)
        .frame(width: 400)
    }
}

struct EarthOneMainWindowView: View {
    @ObservedObject var state: JarvisAppState

    var body: some View {
        EarthOneNativeRootView(state: state)
            .onOpenURL { url in
                EarthOneDeepLinkRouter.handle(url)
            }
            .onAppear {
                JarvisUnifiedIslandController.shared.attachAppState(state)
                EarthOneGlobalHotkey.shared.registerOptionSpace()
                JarvisAlwaysOnWakeEngine.shared.bootstrapIfEnabled()
            }
    }
}

@main
struct JarvisNativeApp: App {
    @StateObject private var state = JarvisAppState()
    @ObservedObject private var wake = JarvisAlwaysOnWakeEngine.shared

    init() {
        if CommandLine.arguments.contains("--run-phase6-acceptance") {
            let sem = DispatchSemaphore(value: 0)
            Task { @MainActor in
                let report = await Phase6EvaluationSuite.runInteractiveAppAcceptance()
                let m = report.evaluationReport.stageMetrics
                print("=== PHASE 6 REAL-WORLD ACCEPTANCE COMPLETE ===")
                print("Bundle: \(report.bundlePath)")
                print("Permissions: AX=\(report.accessibilityTrusted), ScreenRec=\(report.screenRecordingAuthorized), AudioGraph=\(report.audioGraphAvailable)")
                print("Finder Discovery: \(report.finderDiscoveryStatus) (\(report.finderResolvedPath), localized=\(report.finderLocalizedResolved))")
                print("7-App Acceptance: PASS=\(report.appAcceptance.filter { $0.status == "PASS" }.count), BLOCKED=\(report.appAcceptance.filter { $0.status == "BLOCKED" }.count), FAIL=\(report.appAcceptance.filter { $0.status == "FAIL" }.count)")
                print("Music Acceptance: \(report.musicAcceptance.status) | \(report.musicAcceptance.detail)")
                print("36-Case Suite: PASS=\(report.evaluationReport.passed), FAIL=\(report.evaluationReport.failed), BLOCKED=\(report.evaluationReport.blocked), UNVERIFIED=\(report.evaluationReport.unverified)")
                print("6-Stage Metrics: intent=\(m.intentRecognitionCount)/\(report.evaluationReport.totalCases), plan=\(m.planningSuccessCount)/\(report.evaluationReport.totalCases), exec=\(m.toolExecutionSuccessCount)/\(report.evaluationReport.totalCases), visible=\(m.actualVisibleResultCount)/\(report.evaluationReport.totalCases), indep=\(m.independentVerificationCount)/\(report.evaluationReport.totalCases), fullComplete=\(m.fullyVerifiedTaskCompletionCount)/\(report.evaluationReport.totalCases)")
                print("Report written to: ~/.one-jarvis/phase6-acceptance-report/phase6_acceptance_report.json")
                sem.signal()
            }
            while sem.wait(timeout: .now()) == .timedOut {
                RunLoop.current.run(mode: .default, before: Date(timeIntervalSinceNow: 0.05))
            }
            Foundation.exit(0)
        }
    }

    var body: some Scene {
        Window("EARTH ONE", id: "main") {
            EarthOneMainWindowView(state: state)
                .onAppear {
                    DispatchQueue.main.async {
                        if let win = NSApplication.shared.windows.first(where: { !$0.title.contains("悬浮") && $0.canBecomeMain }) {
                            win.titleVisibility = .hidden
                            win.titlebarAppearsTransparent = true
                            win.styleMask.insert(.fullSizeContentView)
                            win.isMovableByWindowBackground = true
                            win.backgroundColor = .clear
                            win.isOpaque = false
                        }
                    }
                }
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1260, height: 820)

        Window("J.A.R.V.I.S. 悬浮控制条", id: "hud") {
            JarvisHUDView(state: state)
                .onAppear {
                    if let win = NSApplication.shared.windows.first(where: { $0.title.contains("悬浮") }) {
                        win.level = .floating
                        win.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
                    }
                }
        }
        .windowResizability(.contentSize)

        MenuBarExtra("J.A.R.V.I.S.", systemImage: state.screenActive ? "eye.circle.fill" : "eye.slash") {
            Text(state.cloudConnected ? "云端：已连接" : "云端：连接中")
            Text(state.screenActive ? "眼睛：ScreenCaptureKit 实时中" : "眼睛：待授权")
            Divider()
            Button("呼出贾维斯灵动岛 (⌥Space)") {
                JarvisUnifiedIslandController.shared.show(startVoice: true)
            }
            Button("展开贾维斯控制台 & Nexus") {
                JarvisUnifiedIslandController.shared.show(startVoice: false, showInput: false, expandPower: true)
            }
            Button(wake.isEnabled ? "随时喊「贾维斯」：已开启（点此关闭）" : "随时喊「贾维斯」：已关闭（点此开启）") {
                wake.toggle()
            }
            Button("运行 Phase 6 真机验收") {
                state.appendLog("▶ 开始执行 Phase 6 真机验收（含7应用截图、音乐、灵动岛）…")
                Task { @MainActor in
                    let report = await Phase6EvaluationSuite.runInteractiveAppAcceptance()
                    let passApps = report.appAcceptance.filter { $0.status == "PASS" }.count
                    state.appendLog("✓ 验收完成：Finder=\(report.finderDiscoveryStatus), 7应用=\(passApps)/7, 音乐=\(report.musicAcceptance.status)")
                    let outDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis/phase6-acceptance-report", isDirectory: true)
                    NSWorkspace.shared.open(outDir)
                }
            }
            Button("重启实时屏幕流") { state.restartLiveEyes() }
            Button("打开屏幕录制设置") { state.openScreenRecordingSettings() }
            Button("打开辅助功能设置") { state.openAccessibilitySettings() }
            Button("打开 EARTH ONE 网页") { state.openEarthOneWeb() }
            Divider()
            Button("退出 J.A.R.V.I.S.") {
                NativeScreenEyes.shared.stop()
                JarvisRelayEngine.shared.stop()
                NSApplication.shared.terminate(nil)
            }
        }
    }
}
