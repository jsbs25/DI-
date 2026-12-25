import Foundation
import SwiftUI
import AppKit

// MARK: - J.A.R.V.I.S. Independent AI Controller (Separate from AI Center; Controls Entire Mac + AI Center)

enum JarvisCommandDisposition {
    case delegateToAICenter(prompt: String, mode: SovereignTaskMode, openTabOnly: Bool)
    case directLocalMacAction(title: String, detail: String, execute: @Sendable () -> (Bool, String))
    case autonomousMacControl(goal: String)
}

enum JarvisUniversalRouter {
    /// Dynamic app name dictionary (Chinese + English -> macOS Application Name)
    private static let appAliases: [(keys: [String], appName: String, displayName: String)] = [
        (["微信", "wechat"], "WeChat", "微信"),
        (["safari", "自带浏览器", "苹果浏览器"], "Safari", "Safari 浏览器"),
        (["chrome", "谷歌浏览器", "google chrome"], "Google Chrome", "Chrome 浏览器"),
        (["浏览器"], "Safari", "浏览器"),
        (["备忘录", "笔记", "notes"], "Notes", "备忘录"),
        (["访达", "文件管理器", "finder"], "Finder", "访达"),
        (["终端", "命令行", "terminal"], "Terminal", "终端"),
        (["音乐", "apple music", "music"], "Music", "音乐"),
        (["日历", "calendar"], "Calendar", "日历"),
        (["邮件", "邮箱", "mail"], "Mail", "邮件"),
        (["计算器", "calculator"], "Calculator", "计算器"),
        (["系统设置", "设置", "偏好设置", "system settings"], "System Settings", "系统设置"),
        (["提醒事项", "reminders"], "Reminders", "提醒事项"),
        (["照片", "相册", "photos"], "Photos", "照片"),
        (["地图", "maps"], "Maps", "地图"),
        (["钉钉", "dingtalk"], "DingTalk", "钉钉"),
        (["飞书", "lark", "feishu"], "Lark", "飞书"),
        (["qq"], "QQ", "QQ"),
        (["wps"], "wpsoffice", "WPS Office"),
        (["vscode", "vs code"], "Visual Studio Code", "VS Code"),
        (["xcode"], "Xcode", "Xcode"),
        (["网易云音乐"], "NeteaseMusic", "网易云音乐"),
        (["腾讯会议"], "TencentMeeting", "腾讯会议")
    ]

    static func classify(_ rawGoal: String) -> JarvisCommandDisposition {
        let goal = rawGoal.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = goal.lowercased()

        // 1. J.A.R.V.I.S. explicitly commanding AI Center
        if lower.contains("ai中心") || lower.contains("ai 中心") || lower.contains("人工智能中心") {
            let stripped = goal
                .replacingOccurrences(of: "让ai中心", with: "", options: .caseInsensitive)
                .replacingOccurrences(of: "叫ai中心", with: "", options: .caseInsensitive)
                .replacingOccurrences(of: "用ai中心", with: "", options: .caseInsensitive)
                .replacingOccurrences(of: "去ai中心", with: "", options: .caseInsensitive)
                .replacingOccurrences(of: "打开ai中心", with: "", options: .caseInsensitive)
                .replacingOccurrences(of: "ai中心", with: "", options: .caseInsensitive)
                .replacingOccurrences(of: "ai 中心", with: "", options: .caseInsensitive)
                .trimmingCharacters(in: CharacterSet(charactersIn: " ，,。:：帮我给我去"))
            if stripped.isEmpty {
                return .delegateToAICenter(prompt: "", mode: .auto, openTabOnly: true)
            }
            let mode: SovereignTaskMode
            if JarvisWakeMatcher.isDrawingIntent(stripped) { mode = .draw }
            else if stripped.contains("圆桌") || stripped.contains("辩论") { mode = .council }
            else if stripped.contains("未来") || stripped.contains("推演") { mode = .futures }
            else if stripped.contains("深研") || stripped.contains("研究") { mode = .research }
            else if stripped.contains("深度思考") { mode = .think }
            else { mode = .auto }
            return .delegateToAICenter(prompt: stripped, mode: mode, openTabOnly: false)
        }

        // 1.5. Instant WeChat Moments autonomous workflow ("打开微信发个朋友圈")
        if lower.contains("朋友圈") {
            let topic = JarvisMomentsComposer.extractTopic(from: goal)
            let caption = JarvisMomentsComposer.composeCaption(topic: topic)
            return .directLocalMacAction(
                title: "全机接管 · 微信朋友圈文案已就绪",
                detail: caption,
                execute: {
                    _ = MacNativeController.shared.openApp(named: "WeChat")
                    DispatchQueue.main.async {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(caption, forType: .string)
                    }
                    return (true, "已打开微信并为你写好朋友圈文案（已复制到剪贴板）：\(caption)")
                }
            )
        }

        // 2. Direct WeChat visible mouse-glide send
        if let wc = JarvisWakeMatcher.matchWeChatSendIntent(goal) {
            return .directLocalMacAction(
                title: "全机接管 · 微信直达",
                detail: "联系人：\(wc.contact) ｜ 消息：\(wc.message.isEmpty ? "打开聊天窗口" : wc.message)",
                execute: {
                    let res = MacNativeController.shared.sendWeChatMessage(
                        contact: wc.contact,
                        message: wc.message,
                        autoSend: wc.autoSend
                    )
                    let ok = (res["ok"] as? Bool) ?? false
                    let msg = (res["summary"] as? String) ?? (res["error"] as? String) ?? "已完成微信操控"
                    return (ok, msg)
                }
            )
        }

        // 3. Direct system volume / mute / lock / desktop / downloads / screenshot
        if lower.contains("调高音量") || lower.contains("音量大一点") || lower.contains("声音大一点") {
            return .directLocalMacAction(title: "系统控制 · 调高音量", detail: goal, execute: {
                _ = MacNativeController.shared.systemControl(action: "volume_up")
                return (true, "已为你调高 Mac 系统音量。")
            })
        }
        if lower.contains("调低音量") || lower.contains("音量小一点") || lower.contains("声音小一点") {
            return .directLocalMacAction(title: "系统控制 · 调低音量", detail: goal, execute: {
                _ = MacNativeController.shared.systemControl(action: "volume_down")
                return (true, "已为你调低 Mac 系统音量。")
            })
        }
        if lower == "静音" || lower.contains("电脑静音") || lower.contains("系统静音") {
            return .directLocalMacAction(title: "系统控制 · 静音", detail: goal, execute: {
                _ = MacNativeController.shared.systemControl(action: "volume_mute")
                return (true, "已将 Mac 设为静音。")
            })
        }

        // 4. Direct simple "打开某某软件" (only when no multi-step task follows)
        let isSimpleOpenOnly = (lower.hasPrefix("打开") || lower.hasPrefix("启动"))
            && !lower.contains("搜") && !lower.contains("查") && !lower.contains("发")
            && !lower.contains("写") && !lower.contains("新建") && !lower.contains("播放")
            && goal.count <= 14
        if isSimpleOpenOnly {
            for entry in appAliases {
                if entry.keys.contains(where: { lower.contains($0) }) {
                    let appName = entry.appName
                    let display = entry.displayName
                    return .directLocalMacAction(title: "启动应用 · \(display)", detail: "正在打开 \(appName)", execute: {
                        let p = Process()
                        p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
                        p.arguments = ["-a", appName]
                        try? p.run()
                        p.waitUntilExit()
                        return (p.terminationStatus == 0, p.terminationStatus == 0 ? "已为你打开 \(display)。" : "未在本机找到 \(display)。")
                    })
                }
            }
        }

        // 5. Everything else -> Full-Mac Autonomous Computer Use (Cloud Vision + AI-Planned Local Mac Executor)
        return .autonomousMacControl(goal: goal)
    }

    /// Universal AI-Planned Local Mac Executor:
    /// When cloud `/api/jarvis/computer-use/stream` is unavailable (e.g. 401 not logged in or network hiccup),
    /// asks `/api/ai/chat` to translate ANY spoken/typed goal into concrete Mac actions and executes them locally!
    static func planAndExecuteLocally(
        goal: String,
        baseURL: String,
        authToken: String,
        onStep: @escaping @Sendable (String, String) -> Void
    ) async -> (Bool, String) {
        onStep("全机规划中", "正在为你的 Mac 规划实操步骤：\(goal)")
        guard let url = URL(string: "\(baseURL)/api/ai/chat") else {
            return (false, "无法连接规划大脑，请检查网络。")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 25
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !authToken.isEmpty { req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization") }

        let plannerPrompt = """
        You are J.A.R.V.I.S. controlling the user's macOS computer. Convert the user's command into a JSON array of executable Mac actions.
        Output ONLY a valid JSON array (no markdown fences, no explanation).
        Allowed actions:
        - {"action":"open_app","app":"Safari|WeChat|Notes|Finder|Terminal|Music|Calendar|Mail|Calculator|System Settings|Google Chrome"}
        - {"action":"open_url","url":"https://..."}
        - {"action":"send_wechat_message","contact":"name","message":"text","autoSend":true}
        - {"action":"mac_applescript","script":"AppleScript code"}
        - {"action":"mac_hotkey","keys":["command","space"]}
        - {"action":"mac_type","text":"text to type"}
        - {"action":"system_control","command":"volume_up|volume_down|volume_mute|spotlight"}
        - {"action":"wait","ms":800}

        User command: \(goal)
        """
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "prompt": plannerPrompt,
            "modelId": "one-ai",
            "mode": "fast",
            "channel": "hub"
        ])

        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return (false, "暂时无法连上云端规划服务，请稍后再试。")
        }

        let rawText = ((json["reply"] as? String) ?? (json["text"] as? String) ?? (json["content"] as? String) ?? "")
        guard let startIdx = rawText.firstIndex(of: "["),
              let endIdx = rawText.lastIndex(of: "]"),
              startIdx < endIdx else {
            return (false, "已理解指令，但未能生成可执行动作序列，请说得更具体一点。")
        }
        let jsonSlice = String(rawText[startIdx...endIdx])
        guard let arrData = jsonSlice.data(using: .utf8),
              let steps = try? JSONSerialization.jsonObject(with: arrData) as? [[String: Any]],
              !steps.isEmpty else {
            return (false, "动作解析失败，请再试一次。")
        }

        var executedCount = 0
        for (idx, step) in steps.prefix(8).enumerated() {
            let act = (step["action"] as? String) ?? ""
            onStep("执行步骤 \(idx + 1)/\(min(steps.count, 8))", act)

            let ok: Bool = await Task.detached(priority: .userInitiated) {
                switch act {
                case "open_app":
                    let app = (step["app"] as? String) ?? ""
                    guard !app.isEmpty else { return false }
                    let p = Process()
                    p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
                    p.arguments = ["-a", app]
                    try? p.run()
                    p.waitUntilExit()
                    return p.terminationStatus == 0

                case "open_url":
                    let u = (step["url"] as? String) ?? ""
                    guard !u.isEmpty else { return false }
                    let p = Process()
                    p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
                    p.arguments = [u]
                    try? p.run()
                    p.waitUntilExit()
                    return p.terminationStatus == 0

                case "send_wechat_message":
                    let contact = (step["contact"] as? String) ?? ""
                    let message = (step["message"] as? String) ?? ""
                    let autoSend = (step["autoSend"] as? Bool) ?? true
                    let res = MacNativeController.shared.sendWeChatMessage(contact: contact, message: message, autoSend: autoSend)
                    return (res["ok"] as? Bool) ?? false

                case "mac_applescript":
                    let script = (step["script"] as? String) ?? ""
                    guard !script.isEmpty else { return false }
                    let res = MacNativeController.shared.runAppleScript(script)
                    return (res["ok"] as? Bool) ?? false

                case "mac_hotkey":
                    let keys = (step["keys"] as? [String]) ?? []
                    guard !keys.isEmpty else { return false }
                    MacNativeController.shared.pressHotkey(keys.joined(separator: "+"))
                    return true

                case "mac_type":
                    let txt = (step["text"] as? String) ?? ""
                    guard !txt.isEmpty else { return false }
                    MacNativeController.shared.typeText(txt, pressEnter: (step["pressEnter"] as? Bool) ?? false)
                    return true

                case "system_control":
                    let cmd = (step["command"] as? String) ?? ""
                    let res = MacNativeController.shared.systemControl(action: cmd)
                    return (res["ok"] as? Bool) ?? false

                case "wait":
                    let ms = min(max((step["ms"] as? Int) ?? 600, 100), 3000)
                    usleep(useconds_t(ms * 1000))
                    return true

                default:
                    return false
                }
            }.value

            if ok { executedCount += 1 }
            try? await Task.sleep(nanoseconds: 250_000_000)
        }

        if executedCount > 0 {
            return (true, "贾维斯已完成全机操控（共执行 \(executedCount) 步）：\(goal)")
        } else {
            return (false, "未完成操控，请确认已在系统设置中授予 EARTH ONE 辅助功能权限。")
        }
    }
}

// MARK: - Ultra-Minimal Floating Instant J.A.R.V.I.S. Command Pill (Zero Standalone Page)

@MainActor
final class JarvisQuickHUDController: NSObject, ObservableObject {
    static let shared = JarvisQuickHUDController()

    @Published var isVisible: Bool = false
    @Published var commandInput: String = ""
    @Published var statusLine: String = ""
    @Published var isExecuting: Bool = false

    private var panel: NSPanel?

    func toggle() {
        if isVisible { hide() } else { show() }
    }

    func show(initialStatus: String = "") {
        if !initialStatus.isEmpty { statusLine = initialStatus }
        if panel == nil {
            let p = NSPanel(
                contentRect: NSRect(x: 0, y: 0, width: 600, height: 112),
                styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView],
                backing: .buffered,
                defer: false
            )
            p.level = .floating
            p.isOpaque = false
            p.backgroundColor = .clear
            p.hasShadow = true
            p.isMovableByWindowBackground = true
            p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            p.contentView = NSHostingView(rootView: JarvisQuickPillHUDView(hud: self, hub: EarthOneAIHubStore.shared))
            panel = p
        }
        if let screen = NSScreen.main, let p = panel {
            let x = screen.visibleFrame.midX - 300
            let y = screen.visibleFrame.maxY - 190
            p.setFrameOrigin(NSPoint(x: x, y: y))
            p.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }
        isVisible = true
    }

    func hide() {
        panel?.orderOut(nil)
        isVisible = false
    }

    func submitCommand(_ overrideCmd: String? = nil) {
        let cmd = (overrideCmd ?? commandInput).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cmd.isEmpty else { return }
        commandInput = ""
        isExecuting = true
        statusLine = "正在执行：\(cmd)"
        EarthOneAIHubStore.shared.startJarvisGoal(cmd)
    }
}

struct JarvisQuickPillHUDView: View {
    @ObservedObject var hud: JarvisQuickHUDController
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject private var wakeEngine = JarvisAlwaysOnWakeEngine.shared

    var body: some View {
        let isDark = EarthOneAppStore.shared.isDarkMode
        VStack(spacing: 8) {
            HStack(spacing: 12) {
                // Luminous Gemini/Apple-grade Orb
                ZStack {
                    Circle()
                        .fill(
                            LinearGradient(
                                colors: [
                                    Color(red: 0.31, green: 0.43, blue: 0.97),
                                    Color(red: 0.55, green: 0.36, blue: 0.96),
                                    Color(red: 0.14, green: 0.78, blue: 0.88)
                                ],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                        .frame(width: 28, height: 28)
                        .shadow(color: Color(red: 0.38, green: 0.45, blue: 0.97).opacity(0.45), radius: 8, y: 2)
                    Image(systemName: hub.jarvisIsRunning ? "waveform" : "sparkles")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.white)
                }

                TextField("吩咐贾维斯掌控电脑或调度 AI 中心…", text: $hud.commandInput)
                    .textFieldStyle(.plain)
                    .font(.system(size: 15, weight: .regular))
                    .foregroundStyle(isDark ? Color.white.opacity(0.95) : Color(red: 0.08, green: 0.09, blue: 0.12))
                    .onSubmit { hud.submitCommand() }

                Button {
                    wakeEngine.toggle()
                } label: {
                    Image(systemName: wakeEngine.isEnabled ? "mic.fill" : "mic")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(wakeEngine.isEnabled ? Color(red: 0.31, green: 0.43, blue: 0.97) : Color.secondary)
                        .frame(width: 28, height: 28)
                        .background(Color.primary.opacity(0.06), in: Circle())
                }
                .buttonStyle(.plain)
                .help(wakeEngine.isEnabled ? "随时喊「贾维斯」已开启" : "开启随时语音唤醒")

                Button {
                    hud.submitCommand()
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 28, height: 28)
                        .background(
                            LinearGradient(
                                colors: [Color(red: 0.31, green: 0.43, blue: 0.97), Color(red: 0.55, green: 0.36, blue: 0.96)],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            ),
                            in: Circle()
                        )
                }
                .buttonStyle(.plain)
                .disabled(hud.commandInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

                Button {
                    hud.hide()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(Color.secondary)
                        .frame(width: 24, height: 24)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 13)
            .background(.ultraThinMaterial, in: Capsule())
            .overlay(
                Capsule()
                    .stroke(
                        LinearGradient(
                            colors: [Color(red: 0.31, green: 0.43, blue: 0.97).opacity(0.35), Color.primary.opacity(0.08)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        ),
                        lineWidth: 1
                    )
            )
            .shadow(color: Color.black.opacity(isDark ? 0.45 : 0.14), radius: 22, y: 10)

            // Discreet 1-line live execution feedback (only shown when active)
            if hub.jarvisIsRunning || !hub.jarvisStatusLine.isEmpty && hub.jarvisStatusLine != "等待指令..." {
                HStack(spacing: 8) {
                    if hub.jarvisIsRunning {
                        ProgressView().controlSize(.mini)
                    } else {
                        Circle().fill(Color.green).frame(width: 6, height: 6)
                    }
                    Text(hub.jarvisStatusLine)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(isDark ? Color.white.opacity(0.85) : Color.primary.opacity(0.8))
                        .lineLimit(1)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 7)
                .background(.ultraThinMaterial, in: Capsule())
                .overlay(Capsule().stroke(Color.primary.opacity(0.08), lineWidth: 0.8))
                .frame(maxWidth: 520)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .frame(width: 600)
    }
}


// MARK: - Active Context Tracker (ChatGPT Live + Operator Multi-Turn Continuity)

enum JarvisActiveTarget: String {
    case none
    case youtube = "YouTube"
    case bilibili = "B站"
    case google = "Google"
    case github = "GitHub"
    case wechat = "微信"
    case safari = "Safari"
    case chrome = "Chrome"
    case music = "音乐"
    case notes = "备忘录"
    case finder = "访达"
}

@MainActor
final class JarvisContextRouter {
    static let shared = JarvisContextRouter()

    private(set) var activeTarget: JarvisActiveTarget = .none
    private(set) var lastUpdated: Date = .distantPast
    private let ttlSeconds: TimeInterval = 300 // 5 minutes rolling context

    func setActive(_ target: JarvisActiveTarget) {
        activeTarget = target
        lastUpdated = Date()
    }

    func currentTarget() -> JarvisActiveTarget {
        if Date().timeIntervalSince(lastUpdated) > ttlSeconds {
            return .none
        }
        return activeTarget
    }

    func clear() {
        activeTarget = .none
        lastUpdated = .distantPast
    }

    private func makeSearchURL(host: String, path: String, queryName: String, queryValue: String) -> URL? {
        var c = URLComponents()
        c.scheme = "https"
        c.host = host
        c.path = path
        c.queryItems = [URLQueryItem(name: queryName, value: queryValue)]
        return c.url
    }

    private func extractFollowUpQuery(from raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: CharacterSet(charactersIn: " \t\n,，。！？!?"))
        guard trimmed.count >= 2 else { return nil }
        // Ignore pure meta/AI Center questions
        let aiOnlyHints = ["ai中心", "ai 中心", "写代码", "写一段代码", "解释一下", "什么是", "为什么", "圆桌", "辩论", "深度研究", "画一只", "画一幅", "画张", "生成图片", "海报"]
        let lower = trimmed.lowercased()
        if aiOnlyHints.contains(where: { lower.contains($0) }) { return nil }

        let prefixes = [
            "我想看", "我要看", "帮我找", "帮我搜", "给我找", "给我搜", "帮我播", "帮我放",
            "给我播", "给我放", "搜一下", "搜索一下", "查一下", "查找一下", "找一下", "播一下",
            "放一下", "看下", "看一下", "来点", "来个", "来一首", "播放", "打开看", "搜个", "找个",
            "我想听", "我要听", "帮我放个", "给我来个", "搜索", "搜", "找", "看"
        ]
        var cleaned = trimmed
        for p in prefixes {
            if cleaned.hasPrefix(p) {
                cleaned = String(cleaned.dropFirst(p.count)).trimmingCharacters(in: CharacterSet(charactersIn: " \t\n,，。！？!?个条首部"))
                break
            }
        }
        // Strip leading "在youtube上" / "在b站" etc.
        for noise in ["在youtube上", "在youtube", "在油管上", "在油管", "在b站上", "在b站", "在谷歌上", "在谷歌", "上搜索", "里搜", "里面搜", "里面找"] {
            if cleaned.lowercased().hasPrefix(noise) {
                cleaned = String(cleaned.dropFirst(noise.count)).trimmingCharacters(in: .whitespacesAndNewlines)
            }
        }
        return cleaned.count >= 1 ? cleaned : nil
    }

    private func sendKey(keyCode: CGKeyCode, flags: CGEventFlags = []) {
        let src = CGEventSource(stateID: .hidSystemState)
        guard let down = CGEvent(keyboardEventSource: src, virtualKey: keyCode, keyDown: true),
              let up = CGEvent(keyboardEventSource: src, virtualKey: keyCode, keyDown: false) else { return }
        down.flags = flags
        up.flags = flags
        down.post(tap: .cghidEventTap)
        up.post(tap: .cghidEventTap)
    }

    /// Handles contextual follow-up commands INSIDE the active app/site without ever jumping back to AI Center!
    /// Returns (handled, feedbackBadge, spokenReply).
    func tryHandleFollowUp(_ raw: String) -> (Bool, String, String) {
        let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = clean.lowercased()
        let target = currentTarget()

        // 0. If user explicitly asks for AI Center / chat / draw, do NOT hijack
        if lower.contains("ai中心") || lower.contains("ai 中心") || lower.contains("回到earth one") || lower.contains("打开首页") {
            return (false, "", "")
        }

        // 1. Direct playback & navigation controls inside active browser/video/music app
        if target == .youtube || target == .bilibili || target == .safari || target == .chrome || target == .music {
            if lower == "暂停" || lower.contains("暂停一下") || lower.contains("暂停播放") || lower == "停" {
                sendKey(keyCode: 49) // Space
                lastUpdated = Date()
                return (true, "⏸ 已暂停\(target.rawValue)", "已暂停")
            }
            if lower.contains("继续播放") || lower == "继续" || lower == "播放" || lower.contains("接着看") {
                sendKey(keyCode: 49) // Space
                lastUpdated = Date()
                return (true, "▶ 已继续播放", "继续播放")
            }
            if lower.contains("全屏") {
                sendKey(keyCode: 3) // 'f' on YouTube/Bilibili
                lastUpdated = Date()
                return (true, "⛶ 已切换全屏", "已切换全屏")
            }
            if lower.contains("往下滑") || lower.contains("向下滑") || lower.contains("往下翻") || lower.contains("往下滚") {
                sendKey(keyCode: 121) // PageDown
                lastUpdated = Date()
                return (true, "↓ 已向下滑动", "好的")
            }
            if lower.contains("往上滑") || lower.contains("向上滑") || lower.contains("往上翻") || lower.contains("往上滚") {
                sendKey(keyCode: 116) // PageUp
                lastUpdated = Date()
                return (true, "↑ 已向上滑动", "好的")
            }
            if lower.contains("返回上一页") || lower == "返回" || lower == "后退" {
                sendKey(keyCode: 33, flags: .maskCommand) // Cmd+[
                lastUpdated = Date()
                return (true, "← 已返回上一页", "已返回")
            }
        }

        // 2. Explicit "打开YouTube" / "打开B站" / "打开谷歌" / "打开GitHub" (with optional inline query!)
        let inlineSites: [(triggers: [String], target: JarvisActiveTarget, host: String, searchPath: String, qName: String)] = [
            (["youtube", "油管"], .youtube, "www.youtube.com", "/results", "search_query"),
            (["b站", "bilibili", "哔哩哔哩"], .bilibili, "search.bilibili.com", "/all", "keyword"),
            (["谷歌", "google"], .google, "www.google.com", "/search", "q"),
            (["github"], .github, "github.com", "/search", "q")
        ]
        for site in inlineSites {
            if site.triggers.contains(where: { lower.contains($0) }) {
                setActive(site.target)
                // If user only said "打开YouTube", keep them on YouTube without stealing focus back
                let stripped = clean.replacingOccurrences(of: "(?:帮我|给我|请)?(?:打开|去|上|打个)?\\s*(?:youtube|油管|b站|bilibili|哔哩哔哩|谷歌|google|github)", with: "", options: [.regularExpression, .caseInsensitive])
                    .trimmingCharacters(in: CharacterSet(charactersIn: " \t\n,，。！？!?"))
                if stripped.count >= 2, let q = extractFollowUpQuery(from: stripped),
                   let url = makeSearchURL(host: site.host, path: site.searchPath, queryName: site.qName, queryValue: q) {
                    NSWorkspace.shared.open(url)
                    return (true, "▶ \(site.target.rawValue) · 搜索「\(q)」", "好的，正在 \(site.target.rawValue) 帮你找 \(q)")
                }
                if stripped.isEmpty {
                    return (true, "⚡ \(site.target.rawValue) 已就绪，请继续说想看什么", "已打开 \(site.target.rawValue)，想看什么直接说")
                }
            }
        }

        // 3. Follow-up intent INSIDE active context! (e.g., after "打开YouTube", user says "我想看8K视频")
        let hasActionPrefix = ["我想看", "我要看", "帮我找", "帮我搜", "给我找", "给我搜", "搜一下", "搜索", "找一下", "来点", "来个", "看下", "看一下", "我想听", "我要听", "播放", "播一下", "放一下"].contains(where: { lower.hasPrefix($0) })
        let hasVideoHint = lower.contains("视频") || lower.contains("电影") || lower.contains("演唱会") || lower.contains("教程") || lower.contains("评测") || lower.contains("8k") || lower.contains("4k") || lower.contains("mv") || lower.contains("vlog") || lower.contains("直播")

        // Route to active context or smartly infer YouTube for video requests!
        let effectiveTarget: JarvisActiveTarget = {
            if target != .none { return target }
            if hasVideoHint { return .youtube }
            return .none
        }()

        if effectiveTarget != .none && (hasActionPrefix || hasVideoHint) {
            if let q = extractFollowUpQuery(from: clean) {
                switch effectiveTarget {
                case .youtube:
                    if let url = makeSearchURL(host: "www.youtube.com", path: "/results", queryName: "search_query", queryValue: q) {
                        setActive(.youtube)
                        NSWorkspace.shared.open(url)
                        return (true, "▶ YouTube · 搜索「\(q)」", "好的，正在 YouTube 帮你找 \(q)")
                    }
                case .bilibili:
                    if let url = makeSearchURL(host: "search.bilibili.com", path: "/all", queryName: "keyword", queryValue: q) {
                        setActive(.bilibili)
                        NSWorkspace.shared.open(url)
                        return (true, "▶ B站 · 搜索「\(q)」", "好的，正在 B站 帮你找 \(q)")
                    }
                case .google, .safari, .chrome:
                    if let url = makeSearchURL(host: "www.google.com", path: "/search", queryName: "q", queryValue: q) {
                        setActive(effectiveTarget)
                        NSWorkspace.shared.open(url)
                        return (true, "🔍 已搜索「\(q)」", "好的，正在帮你搜 \(q)")
                    }
                case .github:
                    if let url = makeSearchURL(host: "github.com", path: "/search", queryName: "q", queryValue: q) {
                        setActive(.github)
                        NSWorkspace.shared.open(url)
                        return (true, "⌥ GitHub · 搜索「\(q)」", "好的，正在 GitHub 帮你搜 \(q)")
                    }
                default:
                    break
                }
            }
        }

        return (false, "", "")
    }
}

// MARK: - Speculative Real-Time Executor ("边说边干 · 零等待瞬时执行")

@MainActor
final class JarvisSpeculativeExecutor {
    static let shared = JarvisSpeculativeExecutor()
    private var firedKeysForUtterance: Set<String> = []

    func resetUtterance() {
        firedKeysForUtterance.removeAll()
    }

    private func makeHTTPSURL(host: String, path: String = "") -> URL? {
        var c = URLComponents()
        c.scheme = "https"
        c.host = host
        c.path = path
        return c.url
    }

    /// Runs synchronously on every partial speech transcript while the user is STILL talking.
    /// Returns a short instant feedback badge if a speculative action fired.
    func preExecutePartial(_ rawTranscript: String) -> String? {
        let lower = rawTranscript.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        guard lower.count >= 3 else { return nil }

        // 1. Instant Web Targets (mid-sentence launch — zero wait!)
        let webRules: [(key: String, triggers: [String], host: String, label: String)] = [
            ("web_youtube", ["youtube", "油管", "打个you", "打开you"], "www.youtube.com", "YouTube"),
            ("web_bilibili", ["b站", "bilibili", "哔哩哔哩"], "www.bilibili.com", "B站"),
            ("web_google", ["打开google", "打开谷歌", "上谷歌"], "www.google.com", "Google"),
            ("web_github", ["打开github", "上github"], "github.com", "GitHub")
        ]
        for rule in webRules {
            if !firedKeysForUtterance.contains(rule.key),
               rule.triggers.contains(where: { lower.contains($0) }),
               let url = makeHTTPSURL(host: rule.host) {
                firedKeysForUtterance.insert(rule.key)
                switch rule.key {
                case "web_youtube": JarvisContextRouter.shared.setActive(.youtube)
                case "web_bilibili": JarvisContextRouter.shared.setActive(.bilibili)
                case "web_google": JarvisContextRouter.shared.setActive(.google)
                case "web_github": JarvisContextRouter.shared.setActive(.github)
                default: break
                }
                NSWorkspace.shared.open(url)
                return "⚡ 已立即打开 \(rule.label)"
            }
        }

        // 2. Instant App Pre-Launch (e.g., opens WeChat WHILE user is still saying "给我老婆发个消息...")
        let appRules: [(key: String, triggers: [String], appName: String, displayName: String)] = [
            ("app_wechat", ["打开微信", "开微信", "打个微信", "微信"], "WeChat", "微信"),
            ("app_safari", ["打开safari", "打开浏览器", "开浏览器"], "Safari", "Safari 浏览器"),
            ("app_chrome", ["打开chrome", "谷歌浏览器"], "Google Chrome", "Chrome 浏览器"),
            ("app_notes", ["打开备忘录", "开备忘录", "记个笔记"], "Notes", "备忘录"),
            ("app_music", ["打开音乐", "放首歌", "放点音乐"], "Music", "音乐"),
            ("app_calc", ["打开计算器"], "Calculator", "计算器"),
            ("app_cal", ["打开日历"], "Calendar", "日历"),
            ("app_settings", ["打开设置", "打开系统设置"], "System Settings", "系统设置"),
            ("app_terminal", ["打开终端"], "Terminal", "终端"),
            ("app_finder", ["打开访达"], "Finder", "访达")
        ]
        for rule in appRules {
            if !firedKeysForUtterance.contains(rule.key),
               rule.triggers.contains(where: { lower.contains($0) }) {
                firedKeysForUtterance.insert(rule.key)
                switch rule.key {
                case "app_wechat": JarvisContextRouter.shared.setActive(.wechat)
                case "app_safari": JarvisContextRouter.shared.setActive(.safari)
                case "app_chrome": JarvisContextRouter.shared.setActive(.chrome)
                case "app_notes": JarvisContextRouter.shared.setActive(.notes)
                case "app_music": JarvisContextRouter.shared.setActive(.music)
                case "app_finder": JarvisContextRouter.shared.setActive(.finder)
                default: break
                }
                DispatchQueue.global(qos: .userInteractive).async {
                    _ = MacNativeController.shared.openApp(named: rule.appName)
                }
                return "⚡ 已先为你打开 \(rule.displayName)，继续听你说…"
            }
        }

        return nil
    }
}

enum JarvisMomentsComposer {
    static func extractTopic(from goal: String) -> String? {
        let lower = goal.lowercased()
        guard lower.contains("朋友圈") else { return nil }
        var cleaned = goal
        for phrase in ["帮我打开微信", "打开微信", "给我", "帮我", "发个朋友圈", "发朋友圈", "发一条朋友圈", "编一套", "写一段", "写个", "说", "文案", "文字", "然后", "，", ",", "。"] {
            cleaned = cleaned.replacingOccurrences(of: phrase, with: " ")
        }
        let trimmed = cleaned.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    static func composeCaption(topic: String?) -> String {
        if let t = topic, !t.isEmpty {
            return "\(t)。愿今天的每一份小确幸，都被温柔记录下来 ✨"
        }
        let hour = Calendar.current.component(.hour, from: Date())
        switch hour {
        case 5..<11:
            return "早安新的一天。阳光刚好，心情明朗，愿一切美好都如期而至 ☀️"
        case 11..<18:
            return "忙里偷闲的一刻，抬头看看天，慢下来感受生活里的光与风 🌿"
        default:
            return "夜色温柔，把今天的琐碎放下，给明天留一点期待。晚安 ✨"
        }
    }
}
