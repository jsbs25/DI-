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

// MARK: - Independent Sovereign J.A.R.V.I.S. Workspace View (Top-Level, Separate from AI Center)

struct JarvisIndependentWorkspaceView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject private var wakeEngine = JarvisAlwaysOnWakeEngine.shared

    var body: some View {
        let p = store.palette
        VStack(spacing: 0) {
            // Sovereign J.A.R.V.I.S. Top Header
            HStack(spacing: 14) {
                HStack(spacing: 10) {
                    ZStack {
                        Circle()
                            .fill(
                                LinearGradient(
                                    colors: [Color(red: 0.72, green: 0.58, blue: 0.36), Color(red: 0.28, green: 0.25, blue: 0.22)],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                            )
                            .frame(width: 34, height: 34)
                        Image(systemName: "cpu")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(.white)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 8) {
                            Text("J.A.R.V.I.S.")
                                .font(.system(size: 18, weight: .bold, design: .serif))
                                .foregroundStyle(p.primaryText)
                            Text("独立全机人工智能")
                                .font(.system(size: 11, weight: .medium))
                                .padding(.horizontal, 8).padding(.vertical, 2)
                                .background(p.surfaceElevated, in: Capsule())
                                .overlay(Capsule().stroke(p.border, lineWidth: 0.8))
                                .foregroundStyle(p.secondaryText)
                        }
                        Text("独立于 AI 中心 · 可随时语音或文字接管整台 Mac，并可调度 AI 中心为你工作")
                            .font(.system(size: 11.5))
                            .foregroundStyle(p.secondaryText)
                    }
                }

                Spacer()

                // Permission & Wake Status Pills
                HStack(spacing: 8) {
                    Button {
                        wakeEngine.toggle()
                    } label: {
                        HStack(spacing: 5) {
                            Circle().fill(wakeEngine.isEnabled ? Color.green : Color.gray).frame(width: 7, height: 7)
                            Text(wakeEngine.isEnabled ? "随时喊「贾维斯」已开" : "开启语音唤醒")
                                .font(.system(size: 11.5, weight: .medium))
                        }
                        .padding(.horizontal, 10).padding(.vertical, 6)
                        .background(p.surfaceElevated, in: Capsule())
                        .overlay(Capsule().stroke(p.border, lineWidth: 0.8))
                        .foregroundStyle(p.primaryText)
                    }
                    .buttonStyle(.plain)

                    Button {
                        state.openAccessibilitySettings()
                    } label: {
                        Text(state.hasAxPerm ? "✓ 操控鼠标已授权" : "⚠ 授控鼠标权限")
                            .font(.system(size: 11.5, weight: .medium))
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(state.hasAxPerm ? p.surfaceElevated : Color.orange.opacity(0.16), in: Capsule())
                            .overlay(Capsule().stroke(state.hasAxPerm ? p.border : Color.orange.opacity(0.5), lineWidth: 0.8))
                            .foregroundStyle(state.hasAxPerm ? p.secondaryText : Color.orange)
                    }
                    .buttonStyle(.plain)

                    Button {
                        state.openScreenRecordingSettings()
                    } label: {
                        Text(state.hasScreenPerm ? "✓ 屏幕视觉已开" : "开启看屏权限")
                            .font(.system(size: 11.5, weight: .medium))
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(p.surfaceElevated, in: Capsule())
                            .overlay(Capsule().stroke(p.border, lineWidth: 0.8))
                            .foregroundStyle(p.secondaryText)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 14)

            Rectangle().fill(p.border).frame(height: 1)

            // Main J.A.R.V.I.S. Autonomous Control Console
            JarvisConsoleView(hub: hub, palette: p)
        }
        .background(p.canvas)
    }
}
