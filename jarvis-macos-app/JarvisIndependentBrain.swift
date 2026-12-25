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
        let explicitAICenterSend =
            lower.contains("给ai中心发") || lower.contains("给ai 中心发") ||
            lower.contains("发给ai中心") || lower.contains("发到ai中心") ||
            lower.contains("让ai中心") || lower.contains("叫ai中心") ||
            lower.contains("打开ai中心") || lower.contains("去ai中心") ||
            lower.contains("用ai中心") || lower.contains("给人工智能中心发")
        if explicitAICenterSend {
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

        // 1.2 Instant Zero-Lag YouTube / Bilibili Media Autopilot (Zero-Permission Direct Resolver!)
        // e.g. "我想在YouTube看8K视频" -> opens search & caches real video IDs
        // e.g. "打开YouTube，搜索8K视频，播放第二个视频，全屏" -> opens exact 2nd video directly!
        if let mediaSpec = JarvisMediaAutopilot.parse(goal) {
            let detailText: String = mediaSpec.videoIndex > 0
                ? "搜索「\(mediaSpec.query)」· 直达第 \(mediaSpec.videoIndex) 个\(mediaSpec.fullscreen ? " · 全屏" : "")"
                : "搜索「\(mediaSpec.query)」· 已缓存直达列表，想看第几个直接说"
            return .directLocalMacAction(
                title: "全自动影音操控 · \(mediaSpec.platformName)",
                detail: detailText,
                execute: {
                    JarvisMediaAutopilot.execute(spec: mediaSpec)
                }
            )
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

        // 2. Direct WeChat visible mouse-glide send (routed through unified JarvisControlEngine)
        if let wc = JarvisWakeMatcher.matchWeChatSendIntent(goal) {
            return .directLocalMacAction(
                title: "全机接管 · 微信直达",
                detail: "联系人：\(wc.contact) ｜ 消息：\(wc.message.isEmpty ? "打开聊天窗口" : wc.message)",
                execute: {
                    let res = JarvisControlEngine.shared.execute(JarvisActionRequest(
                        type: .sendMessage,
                        targetApp: "WeChat",
                        args: ["contact": wc.contact, "message": wc.message],
                        userConfirmed: true
                    ))
                    JarvisMemoryStore.shared.save(
                        userId: "default",
                        domain: res.ok ? .taskHistory : .failureLesson,
                        key: "wechat_\(wc.contact)",
                        value: "\(res.summary) (\(res.durationMs)ms)"
                    )
                    return (res.ok, res.summary)
                }
            )
        }

        // 3. Direct system volume / mute via unified JarvisControlEngine
        if lower.contains("调高音量") || lower.contains("音量大一点") || lower.contains("声音大一点") {
            return .directLocalMacAction(title: "系统控制 · 调高音量", detail: goal, execute: {
                let res = JarvisControlEngine.shared.execute(JarvisActionRequest(type: .systemControl, args: ["action": "volume_up"]))
                return (res.ok, res.ok ? "已调高音量" : res.summary)
            })
        }
        if lower.contains("调低音量") || lower.contains("音量小一点") || lower.contains("声音小一点") {
            return .directLocalMacAction(title: "系统控制 · 调低音量", detail: goal, execute: {
                let res = JarvisControlEngine.shared.execute(JarvisActionRequest(type: .systemControl, args: ["action": "volume_down"]))
                return (res.ok, res.ok ? "已调低音量" : res.summary)
            })
        }
        if lower == "静音" || lower.contains("电脑静音") || lower.contains("系统静音") {
            return .directLocalMacAction(title: "系统控制 · 静音", detail: goal, execute: {
                let res = JarvisControlEngine.shared.execute(JarvisActionRequest(type: .systemControl, args: ["action": "volume_mute"]))
                return (res.ok, res.ok ? "已静音" : res.summary)
            })
        }

        // 3.5 Native Mac Super-Skills: System Diagnostics (RAM/CPU/Battery/Disk), Cleanup, Media, Notes, Spotlight File Search
        if lower.contains("检查内存") || lower.contains("内存占用") || lower.contains("检查电量") || lower.contains("检查缓存") || lower.contains("磁盘空间") || lower.contains("电脑状态") {
            return .directLocalMacAction(title: "本机系统诊断", detail: goal, execute: {
                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: "/bin/sh")
                proc.arguments = ["-c", "BATT=$(pmset -g batt | grep -oE '[0-9]+%' | head -n1); DISK=$(df -h / | awk 'NR==2{print $4 \" 可用 / 共 \" $2}'); MEM=$(memory_pressure 2>/dev/null | grep -oE 'System-wide memory free percentage: [0-9]+%' | head -n1); echo \"电量 ${BATT:-外接电源} ｜ 磁盘 ${DISK} ｜ ${MEM:-内存正常}\""]
                let pipe = Pipe()
                proc.standardOutput = pipe
                try? proc.run()
                proc.waitUntilExit()
                let out = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "系统状态正常"
                return (true, out.isEmpty ? "本机运行状态良好" : out)
            })
        }
        if lower.contains("清理后台") || lower.contains("清理闲置") {
            return .directLocalMacAction(title: "智能清理后台", detail: goal, execute: {
                let res = JarvisRelayEngine.shared.executePublicAction(action: "cleanup_background_apps", args: [:])
                return ((res["ok"] as? Bool) ?? true, (res["summary"] as? String) ?? "已清理闲置后台软件")
            })
        }
        if lower.contains("记个备忘录") || lower.contains("新建备忘录") || lower.hasPrefix("帮我记下") || lower.hasPrefix("记一下") {
            let noteBody = goal
                .replacingOccurrences(of: "^(?:帮我)?(?:记个备忘录|新建备忘录|记下|记一下)[：:，, ]*", with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !noteBody.isEmpty {
                return .directLocalMacAction(title: "新建苹果备忘录", detail: noteBody, execute: {
                    let esc = noteBody.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
                    let script = """
                    tell application "Notes"
                        activate
                        make new note at folder "Notes" with properties {body:"\(esc)"}
                    end tell
                    """
                    let res = MacNativeController.shared.runAppleScript(script)
                    return ((res["ok"] as? Bool) ?? true, "已记入备忘录：\(noteBody)")
                })
            }
        }
        if lower.hasPrefix("找文件") || lower.hasPrefix("搜索文件") || lower.hasPrefix("查找文件") {
            let query = goal.replacingOccurrences(of: "^(?:找文件|搜索文件|查找文件)[：:，, ]*", with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !query.isEmpty {
                return .directLocalMacAction(title: "全盘搜索文件", detail: query, execute: {
                    let res = JarvisRelayEngine.shared.executePublicAction(action: "find_files", args: ["query": query])
                    if let files = res["files"] as? [String], let first = files.first {
                        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: first)])
                        return (true, "找到 \(files.count) 个文件，已在访达定位：\((first as NSString).lastPathComponent)")
                    }
                    return (false, "未在本机找到包含「\(query)」的文件")
                })
            }
        }

        // 3.6 Level-5 Native Mac Super-Skills (Zero-Latency Instant Hardware, Reminders, Media, Desktop Organizer, Timer, Quick Web)
        if lower.contains("暗黑模式") || lower.contains("深色模式") || lower.contains("浅色模式") || lower.contains("明亮模式") {
            let wantDark = lower.contains("暗黑") || lower.contains("深色")
            let toggleOnly = lower.contains("切换") && !lower.contains("浅色") && !lower.contains("明亮") && !lower.contains("开启暗黑") && !lower.contains("开启深色")
            return .directLocalMacAction(title: "系统外观 · 暗黑/浅色切换", detail: goal, execute: {
                let script = toggleOnly
                    ? "tell application \"System Events\" to tell appearance preferences to set dark mode to not dark mode"
                    : "tell application \"System Events\" to tell appearance preferences to set dark mode to \(wantDark ? "true" : "false")"
                let res = MacNativeController.shared.runAppleScript(script)
                return ((res["ok"] as? Bool) ?? true, toggleOnly ? "已切换 macOS 系统深浅色模式" : (wantDark ? "已切换为 macOS 深色模式" : "已切换为 macOS 浅色模式"))
            })
        }

        if lower.contains("截个图") || lower.contains("截个屏") || lower == "截图" || lower == "截屏" {
            return .directLocalMacAction(title: "Retina 高清截屏", detail: "保存到桌面", execute: {
                let df = DateFormatter(); df.dateFormat = "yyyyMMdd_HHmmss"
                let name = "EARTH_ONE_截屏_\(df.string(from: Date())).png"
                let dst = (NSHomeDirectory() as NSString).appendingPathComponent("Desktop/\(name)")
                let p = Process()
                p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
                p.arguments = ["-x", dst]
                try? p.run(); p.waitUntilExit()
                let ok = FileManager.default.fileExists(atPath: dst)
                return (ok, ok ? "已高清截屏并保存到桌面：\(name)" : "截屏失败，请检查屏幕录制权限")
            })
        }

        if lower.contains("暂停音乐") || lower.contains("停止音乐") || lower.contains("播放音乐") || lower.contains("继续播放") || lower.contains("下一首歌") || lower.contains("下一首") || lower.contains("上一首歌") || lower.contains("上一首") {
            let cmd: String
            let label: String
            if lower.contains("下一首") { cmd = "next track"; label = "已切换到下一首" }
            else if lower.contains("上一首") { cmd = "previous track"; label = "已切换到上一首" }
            else if lower.contains("暂停") || lower.contains("停止") { cmd = "pause"; label = "已暂停音乐播放" }
            else { cmd = "play"; label = "已开始播放音乐" }
            return .directLocalMacAction(title: "音乐控制 · \(label)", detail: goal, execute: {
                let script = "tell application \"Music\" to \(cmd)"
                let res = MacNativeController.shared.runAppleScript(script)
                return ((res["ok"] as? Bool) ?? true, label)
            })
        }

        if lower.contains("整理桌面") || lower.contains("桌面文件分类") {
            return .directLocalMacAction(title: "智能整理桌面文件", detail: "按文档 / 图片 / 视频 / 压缩包安全归类", execute: {
                let fm = FileManager.default
                let desktop = fm.homeDirectoryForCurrentUser.appendingPathComponent("Desktop")
                guard let items = try? fm.contentsOfDirectory(at: desktop, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles]) else {
                    return (false, "无法读取桌面目录")
                }
                let categories: [(folder: String, exts: Set<String>)] = [
                    ("文档资料", ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md", "csv", "pages", "numbers", "key"]),
                    ("图片素材", ["png", "jpg", "jpeg", "webp", "heic", "gif", "svg", "tiff"]),
                    ("影音文件", ["mp4", "mov", "mkv", "avi", "mp3", "wav", "m4a", "flac"]),
                    ("压缩与安装包", ["zip", "rar", "7z", "tar", "gz", "dmg", "pkg"])
                ]
                var movedCount = 0
                for item in items {
                    let isDir = (try? item.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
                    if isDir || item.pathExtension.lowercased() == "app" { continue }
                    let ext = item.pathExtension.lowercased()
                    guard let cat = categories.first(where: { $0.exts.contains(ext) }) else { continue }
                    let dstDir = desktop.appendingPathComponent(cat.folder, isDirectory: true)
                    try? fm.createDirectory(at: dstDir, withIntermediateDirectories: true)
                    let dstFile = dstDir.appendingPathComponent(item.lastPathComponent)
                    if !fm.fileExists(atPath: dstFile.path), (try? fm.moveItem(at: item, to: dstFile)) != nil {
                        movedCount += 1
                    }
                }
                return (true, movedCount > 0 ? "桌面已整理完成：共安全归类 \(movedCount) 个零散文件到分类文件夹" : "桌面已经非常整洁，没有需要归类的零散文件")
            })
        }

        if lower.contains("新建提醒") || lower.contains("加个提醒") || lower.contains("提醒我") {
            let reminderTitle = goal
                .replacingOccurrences(of: "^(?:帮我|请)?(?:新建提醒|加个提醒|提醒我)[：:，, ]*", with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !reminderTitle.isEmpty {
                return .directLocalMacAction(title: "苹果提醒事项 · 已创建", detail: reminderTitle, execute: {
                    let esc = reminderTitle.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
                    let script = """
                    tell application "Reminders"
                        make new reminder with properties {name:"\(esc)"}
                    end tell
                    """
                    let res = MacNativeController.shared.runAppleScript(script)
                    return ((res["ok"] as? Bool) ?? true, "已为你写入苹果「提醒事项」：\(reminderTitle)")
                })
            }
        }

        if lower.contains("倒计时") || (lower.contains("分钟后") && lower.contains("提醒")) {
            let digits = goal.components(separatedBy: CharacterSet.decimalDigits.inverted).joined()
            if let mins = Int(digits), mins >= 1 && mins <= 180 {
                let isSeconds = lower.contains("秒") && !lower.contains("分")
                let totalSec = isSeconds ? mins : mins * 60
                let label = isSeconds ? "\(mins) 秒" : "\(mins) 分钟"
                return .directLocalMacAction(title: "智能倒计时 · \(label)", detail: "到点将语音播报提醒", execute: {
                    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + .seconds(totalSec)) {
                        Task { @MainActor in
                            JarvisDualVoicePipeline.shared.headline = "倒计时 \(label) 时间到！"
                            JarvisUnifiedIslandController.shared.show(startVoice: false, initialHeadline: "倒计时 \(label) 时间到！")
                            EarthOneHumanVoiceEngine.shared.speak(text: "倒计时 \(label) 时间到了。")
                        }
                    }
                    return (true, "已开启 \(label) 倒计时，到点我会语音提醒你")
                })
            }
        }

        if lower == "锁屏" || lower.contains("锁定屏幕") {
            return .directLocalMacAction(title: "安全锁屏", detail: "立即锁定 Mac 屏幕", execute: {
                let p = Process()
                p.executableURL = URL(fileURLWithPath: "/usr/bin/pmset")
                p.arguments = ["displaysleepnow"]
                try? p.run()
                return (true, "已为你锁屏")
            })
        }

        // Quick zero-lag web destination shortcuts
        let quickSites: [(keys: [String], url: String, name: String)] = [
            (["打开github", "打开 github"], "https://github.com", "GitHub"),
            (["打开b站", "打开bilibili", "打开哔哩哔哩"], "https://www.bilibili.com", "哔哩哔哩"),
            (["打开知乎"], "https://www.zhihu.com", "知乎"),
            (["打开百度"], "https://www.baidu.com", "百度"),
            (["打开谷歌", "打开google"], "https://www.google.com", "Google"),
            (["打开小红书"], "https://www.xiaohongshu.com", "小红书"),
            (["打开淘宝"], "https://www.taobao.com", "淘宝")
        ]
        if goal.count <= 14 {
            for site in quickSites where site.keys.contains(where: { lower.contains($0) }) {
                if let u = URL(string: site.url) {
                    return .directLocalMacAction(title: "直达网页 · \(site.name)", detail: site.url, execute: {
                        NSWorkspace.shared.open(u)
                        return (true, "已为你打开 \(site.name)")
                    })
                }
            }
        }

        // 4. Direct simple "打开某某软件" via unified JarvisControlEngine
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
                        let res = JarvisControlEngine.shared.execute(JarvisActionRequest(type: .openApp, targetApp: appName, args: ["app": appName]))
                        return (res.ok, res.ok ? "已打开 \(display)" : "未在本机找到 \(display)")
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
    /// Collects a compact live macOS perception snapshot (frontmost app, window, running apps, top AX elements)
    /// so the planner is grounded in real screen state rather than blind guessing.
    private static func captureLivePerceptionSummary() -> String {
        let ctrl = MacNativeController.shared
        let front = ctrl.frontmostInfo()
        let running = JarvisAppAdapterRegistry.shared.discoverRunningApps()
            .compactMap { $0["name"] }
            .prefix(18)
            .joined(separator: ", ")
        let screenW = Double(NSScreen.main?.frame.width ?? 1440)
        let screenH = Double(NSScreen.main?.frame.height ?? 900)
        let axItems = ctrl.collectAXElements(maxCount: 35).compactMap { el -> String? in
            let title = el.label.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty else { return nil }
            let x = Int((el.xPct / 100.0) * screenW)
            let y = Int((el.yPct / 100.0) * screenH)
            return "[\(el.role)] \"\(String(title.prefix(40)))\" @(\(x),\(y))"
        }
        let axBlock = axItems.isEmpty ? "(no AX elements readable)" : axItems.joined(separator: "; ")

        // Also inspect active Safari/Chrome page URL & title so Jarvis understands web context directly!
        var browserInfo = ""
        let lowerFront = front.app.lowercased()
        if lowerFront.contains("safari") {
            let r = ctrl.runAppleScript("tell application \"Safari\" to if (count of documents) > 0 then return (name of front document) & \" | \" & (URL of front document)")
            if let s = r["output"] as? String, !s.isEmpty { browserInfo = "Active Safari Tab: \(s)\n" }
        } else if lowerFront.contains("chrome") {
            let r = ctrl.runAppleScript("tell application \"Google Chrome\" to if (count of windows) > 0 then return (title of active tab of front window) & \" | \" & (URL of active tab of front window)")
            if let s = r["output"] as? String, !s.isEmpty { browserInfo = "Active Chrome Tab: \(s)\n" }
        }

        return """
        Frontmost App: \(front.app)
        Window Title: \(front.windowTitle)
        \(browserInfo)Screen Size: \(Int(screenW))x\(Int(screenH))
        Running Apps: \(running)
        Visible UI Controls (Accessibility): \(axBlock)
        """
    }

    private struct ReasoningTurnPlan {
        let ok: Bool
        let thought: String
        let done: Bool
        let nextStepSummary: String
        let finalSummary: String
        let steps: [[String: Any]]
        let error: String?
    }

    private static func requestReasoningTurn(
        goal: String,
        round: Int,
        maxRounds: Int,
        perception: String,
        workingMemory: [String],
        baseURL: String,
        authToken: String
    ) async -> ReasoningTurnPlan {
        guard let url = URL(string: "\(baseURL)/api/ai/chat") else {
            return ReasoningTurnPlan(ok: false, thought: "", done: false, nextStepSummary: "", finalSummary: "", steps: [], error: "无法连接规划大脑")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 45
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !authToken.isEmpty { req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization") }

        let historyBlock = workingMemory.isEmpty
            ? "No actions executed yet. This is Round 1."
            : workingMemory.suffix(12).joined(separator: "\n")

        let memoryContext: String = {
            let dir = (NSHomeDirectory() as NSString).appendingPathComponent(".one-jarvis/memory")
            var lines: [String] = []
            for dom in ["contacts", "preferences", "workflows"] {
                let f = (dir as NSString).appendingPathComponent("\(dom).json")
                if let d = try? Data(contentsOf: URL(fileURLWithPath: f)),
                   let arr = try? JSONSerialization.jsonObject(with: d) as? [[String: Any]] {
                    for row in arr.prefix(5) {
                        if let c = (row["content"] as? String) ?? (row["value"] as? String), !c.isEmpty {
                            lines.append("[\(dom)] \(c)")
                        }
                    }
                }
            }
            return lines.isEmpty ? "" : "\nUser Long-Term Memory:\n" + lines.joined(separator: "\n") + "\n"
        }()

        let cachedMediaContext = JarvisMediaAutopilot.cachedResultsSummary()

        let plannerPrompt = """
        You are J.A.R.V.I.S. — an elite, OpenAI-CUA / ChatGPT-Operator-grade autonomous macOS reasoning agent.
        You operate in an iterative Observe -> Think -> Act -> Verify loop (Round \(round)/\(maxRounds)).
        Analyze the live macOS state, screenshot, cached media/search items, and previous step results, then output ONLY a valid JSON object (no markdown fences):

        {
          "thought": "Your concise internal reasoning about what you observe and how to reach the goal",
          "done": false,
          "nextStepSummary": "A crisp 6-14 Chinese character status for the user (e.g. 正在打开网页并搜索)",
          "finalSummary": "When done=true, concise Chinese answer/result summarizing what was accomplished",
          "steps": [ ... 1 to 3 atomic macOS actions to run in THIS round before re-observing ... ]
        }

        Live macOS State:
        \(perception)
        \(cachedMediaContext)\(memoryContext)
        Completed Steps & Observations So Far:
        \(historyBlock)

        Allowed atomic actions (prefer zero-permission Native API / direct open_url / AppleScript / Accessibility over browser_js or raw coordinates):
        - {"action":"open_app","app":"Safari|Google Chrome|WeChat|Notes|Finder|Terminal|Music|Calendar|Mail|Calculator|System Settings|Visual Studio Code"}
        - {"action":"open_url","url":"https://..."}
        - {"action":"youtube_autopilot","query":"search query","index":2,"fullscreen":false,"skipAds":true}
        - {"action":"browser_get_page"}
        - {"action":"browser_js","code":"JavaScript returning a string in active Safari/Chrome tab (click/fill/read DOM)"}
        - {"action":"send_wechat_message","contact":"name","message":"text","autoSend":true}
        - {"action":"ax_press","target":"exact button/control label from Visible UI Controls"}
        - {"action":"ax_set_value","target":"field label","value":"text"}
        - {"action":"click","x":500,"y":300,"label":"what we are clicking"}
        - {"action":"double_click","x":500,"y":300}
        - {"action":"right_click","x":500,"y":300}
        - {"action":"scroll","direction":"down|up","amount":6}
        - {"action":"mac_applescript","script":"AppleScript code"}
        - {"action":"mac_hotkey","keys":["command","space"]}
        - {"action":"mac_type","text":"text to type","pressEnter":false}
        - {"action":"clipboard_read"}
        - {"action":"clipboard_write","text":"text"}
        - {"action":"shell_read","cmd":"safe read-only shell command (ls/mdfind/pmset/df/date/ps/head)"}
        - {"action":"run_python","code":"Python 3 script to compute/analyze data/process files safely in local sandbox"}
        - {"action":"web_search","query":"live web search query to retrieve latest 2026 facts & URLs"}
        - {"action":"create_reminder","title":"Apple Reminders task title"}
        - {"action":"export_pdf","title":"Report title","content":"Full Markdown report body to export as A4 PDF on Desktop and open in Preview"}
        - {"action":"file_create","path":"/Users/.../Desktop/...","content":"text"}
        - {"action":"system_control","command":"volume_up|volume_down|volume_mute|spotlight"}
        - {"action":"wait","ms":600}

        Rules:
        1. Break complex user goals into gradual 1-3 step turns so you can SEE the real result before deciding the next step.
        2. When the user's goal is completely achieved and verified in the observation, set "done": true, "steps": [], and provide a crisp Chinese "finalSummary".
        3. If the user asks to write an essay/report/note/code, write complete high-quality content directly into Apple Notes or a Desktop file.
        4. NEVER tell the user to enable browser JavaScript permissions — if a Cached Media/Search item matches what the user wants (by index or title/topic), immediately use `open_url` with its direct URL or use `youtube_autopilot`.
        5. Output ONLY raw JSON.

        User Goal: \(goal)
        """

        let cloudCandidates: [(modelId: String, mode: String)] = [
            ("gemini-helium", "reasoning"),
            ("gemini-3.5-flash-lite", "fast"),
            ("one-ai", "fast")
        ]

        let liveScreenAttachment: [[String: Any]] = {
            if let snap = NativeScreenEyes.shared.latestFrame {
                return [["type": "image_url", "imageUrl": "data:\(snap.mimeType);base64,\(snap.base64)"]]
            }
            return []
        }()

        for candidate in cloudCandidates {
            var payload: [String: Any] = [
                "prompt": plannerPrompt,
                "modelId": candidate.modelId,
                "mode": candidate.mode,
                "channel": "hub"
            ]
            if !liveScreenAttachment.isEmpty {
                payload["attachments"] = liveScreenAttachment
            }
            req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                let rawText = ((json["reply"] as? String) ?? (json["text"] as? String) ?? (json["content"] as? String) ?? "")
                if let parsed = Self.extractReasoningTurn(from: rawText) {
                    return parsed
                }
            }
        }

        // Tier-2 Local Ollama
        if let localRes = await EarthOneOllamaClient.shared.chat(
            prompt: plannerPrompt,
            history: [],
            systemPrompt: "You are J.A.R.V.I.S. autonomous macOS agent. Output ONLY valid JSON.",
            timeout: 35
        ), let parsed = Self.extractReasoningTurn(from: localRes.reply) {
            return parsed
        }

        // Tier-3 Zero-Key Direct Free AI Router (OVHcloud / Pollinations / LLM7)
        if let freeRes = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
            prompt: plannerPrompt,
            history: [],
            systemPrompt: "You are J.A.R.V.I.S. autonomous macOS agent. Output ONLY valid JSON."
        ), let parsed = Self.extractReasoningTurn(from: freeRes.reply) {
            return parsed
        }

        return ReasoningTurnPlan(ok: false, thought: "", done: false, nextStepSummary: "", finalSummary: "", steps: [], error: "规划引擎暂不可达，请检查网络")
    }

    private static func extractReasoningTurn(from rawText: String) -> ReasoningTurnPlan? {
        var cleaned = rawText
            .replacingOccurrences(of: "<think>[\\s\\S]*?</think>", with: "", options: .regularExpression)
            .replacingOccurrences(of: "```json", with: "")
            .replacingOccurrences(of: "```", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)

        // Try structured JSON object first
        if let objStart = cleaned.firstIndex(of: "{"),
           let objEnd = cleaned.lastIndex(of: "}"),
           objStart < objEnd,
           let data = String(cleaned[objStart...objEnd]).data(using: .utf8),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let done = (obj["done"] as? Bool) ?? false
            let thought = (obj["thought"] as? String) ?? ""
            let nextSummary = (obj["nextStepSummary"] as? String) ?? ""
            let finalSummary = (obj["finalSummary"] as? String) ?? ""
            let steps = (obj["steps"] as? [[String: Any]]) ?? []
            if done || !steps.isEmpty {
                return ReasoningTurnPlan(ok: true, thought: thought, done: done, nextStepSummary: nextSummary, finalSummary: finalSummary, steps: steps, error: nil)
            }
        }
        // Fallback: plain JSON array of steps
        if let steps = extractActionPlan(from: cleaned) {
            return ReasoningTurnPlan(ok: true, thought: "", done: false, nextStepSummary: "正在执行计划…", finalSummary: "", steps: steps, error: nil)
        }
        return nil
    }

    /// Deterministically parses a Jarvis JSON action array from cloud or local Ollama (qwen3/deepseek-r1) replies,
    /// stripping <think>...</think> blocks and markdown fences safely.
    static func extractActionPlan(from rawText: String) -> [[String: Any]]? {
        var cleaned = rawText
        // Strip <think>...</think> reasoning blocks emitted by qwen3 / deepseek-r1
        cleaned = cleaned.replacingOccurrences(
            of: "<think>[\\s\\S]*?</think>",
            with: "",
            options: .regularExpression
        )
        cleaned = cleaned.replacingOccurrences(of: "```json", with: "")
            .replacingOccurrences(of: "```", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)

        guard let startIdx = cleaned.firstIndex(of: "["),
              let endIdx = cleaned.lastIndex(of: "]"),
              startIdx < endIdx else {
            return nil
        }
        let jsonSlice = String(cleaned[startIdx...endIdx])
        guard let arrData = jsonSlice.data(using: .utf8),
              let steps = try? JSONSerialization.jsonObject(with: arrData) as? [[String: Any]],
              !steps.isEmpty else {
            return nil
        }
        return steps
    }

    /// Evaluates a local Jarvis step against ActionSafetyGuardrail before execution.
    /// Blocks destructive hotkeys, payment/delete/send/system actions unless explicitly approved.
    static func guardLocalStep(actionName: String, step: [String: Any], goal: String) async -> (allowed: Bool, category: HighRiskCategory?) {
        let label = (step["label"] as? String)
            ?? (step["target"] as? String)
            ?? (step["command"] as? String)
            ?? (step["script"] as? String)
            ?? ""
        let skydiveAction: SkydiveAction
        switch actionName {
        case "mac_hotkey":
            let keys = (step["keys"] as? [String]) ?? []
            skydiveAction = .hotkey(keys)
        case "mac_type":
            skydiveAction = .typeText((step["text"] as? String) ?? "")
        case "click":
            let x = (step["x"] as? Double) ?? Double((step["x"] as? Int) ?? 0)
            let y = (step["y"] as? Double) ?? Double((step["y"] as? Int) ?? 0)
            skydiveAction = .click(nx: x, ny: y)
        default:
            skydiveAction = .typeText(label)
        }
        let intentText = [actionName, label].filter { !$0.isEmpty }.joined(separator: " ")
        guard let cat = ActionSafetyGuardrail.shared.classifyRisk(intentText: intentText, action: skydiveAction) else {
            return (true, nil)
        }
        let approved = await ActionSafetyGuardrail.shared.requestUserApproval(
            title: "高风险动作拦截 · \(cat.rawValue)",
            detail: "动作：\(actionName)（\(label.isEmpty ? goal : label)）\n请确认是否允许贾维斯继续执行。",
            category: cat
        )
        return (approved, cat)
    }

    static func planAndExecuteLocally(
        goal: String,
        baseURL: String,
        authToken: String,
        onStep: @escaping @Sendable (String, String) -> Void
    ) async -> (Bool, String) {
        JarvisSkydiveSafetyMonitor.shared.installGlobalMonitorIfNeeded()
        JarvisSkydiveSafetyMonitor.shared.resetForNewRun()

        // Wire Skydive live screen stream (2 FPS adaptive diff) + Duplex 4-frame context window
        DuplexOrchestrator.shared.resetSession()
        ScreenStreamManager.shared.onFrameEmitted = { frame in
            DuplexOrchestrator.shared.ingestFrame(frame)
        }
        ScreenStreamManager.shared.start(fps: 2.0)
        defer {
            Task { await ScreenStreamManager.shared.stopAsync() }
            Task { @MainActor in SkydiveOverlayWindowController.shared.clear() }
        }

        var executedCount = 0
        var workingMemory: [String] = []
        let maxRounds = 16

        // Iterative Multi-Turn Reasoning Loop (ChatGPT Operator / Claude Computer Use Architecture)
        for round in 1...maxRounds {
            if JarvisSkydiveSafetyMonitor.shared.checkShouldAbort().0 {
                return (false, "已停止（用户接管控制）")
            }

            onStep("推理第 \(round) 步", round == 1 ? goal : "观察结果并规划下一步…")
            let perception = await Task.detached(priority: .userInitiated) {
                captureLivePerceptionSummary()
            }.value

            let turn = await requestReasoningTurn(
                goal: goal,
                round: round,
                maxRounds: maxRounds,
                perception: perception,
                workingMemory: workingMemory,
                baseURL: baseURL,
                authToken: authToken
            )
            guard turn.ok else {
                return (executedCount > 0, executedCount > 0 ? "已完成 \(executedCount) 步操作" : (turn.error ?? "规划失败"))
            }

            if !turn.nextStepSummary.isEmpty {
                await MainActor.run {
                    JarvisDualVoicePipeline.shared.phase = .acting
                    JarvisDualVoicePipeline.shared.headline = String(turn.nextStepSummary.prefix(26))
                }
            }

            if turn.done && turn.steps.isEmpty {
                let doneMsg = turn.finalSummary.isEmpty ? "已完成：\(goal)" : turn.finalSummary
                return (true, doneMsg)
            }

            let capped = Array(turn.steps.prefix(4))
            for (idx, step) in capped.enumerated() {
                if JarvisSkydiveSafetyMonitor.shared.checkShouldAbort().0 {
                    return (false, "已立即停止（用户接管控制）")
                }

                let act = (step["action"] as? String) ?? ""
                onStep("R\(round)·\(idx + 1)/\(capped.count)", act)

                let stepResult: (ok: Bool, summary: String, aborted: Bool) = await Task.detached(priority: .userInitiated) {
                    let engine = JarvisControlEngine.shared
                    let ctrl = MacNativeController.shared
                    let guardCheck = await Self.guardLocalStep(actionName: act, step: step, goal: goal)
                    if !guardCheck.allowed {
                        let catName = guardCheck.category?.rawValue ?? "高风险操作"
                        return (false, "已安全拦截：\(catName)", false)
                    }
                    switch act {
                    case "open_app":
                        let app = (step["app"] as? String) ?? ""
                        guard !app.isEmpty else { return (false, "missing app", false) }
                        let res = engine.execute(JarvisActionRequest(type: .openApp, targetApp: app, args: ["app": app]))
                        return (res.ok, res.summary, res.error?.contains("takeover") == true)

                    case "open_url":
                        let u = (step["url"] as? String) ?? ""
                        guard let targetURL = URL(string: u) else { return (false, "invalid url", false) }
                        let hostHint = targetURL.host
                        await MainActor.run {
                            _ = JarvisBrowserAgent.shared.navigateInPlace(to: targetURL, hostHint: hostHint)
                        }
                        usleep(600000)
                        return (true, "opened \(u)", false)

                    case "browser_get_page":
                        let front = ctrl.frontmostInfo().app.lowercased()
                        let script = front.contains("chrome")
                            ? "tell application \"Google Chrome\" to if (count of windows) > 0 then return (title of active tab of front window) & \" | \" & (URL of active tab of front window) & \" | \" & (execute active tab of front window javascript \"(document.body.innerText||'').slice(0,900)\")"
                            : "tell application \"Safari\" to if (count of documents) > 0 then return (name of front document) & \" | \" & (URL of front document) & \" | \" & (do JavaScript \"(document.body.innerText||'').slice(0,900)\" in front document)"
                        let res = ctrl.runAppleScript(script)
                        let out = (res["output"] as? String) ?? ""
                        return (!out.isEmpty, out.isEmpty ? "无法读取浏览器页面" : String(out.prefix(900)), false)

                    case "browser_js":
                        let code = (step["code"] as? String) ?? ""
                        guard !code.isEmpty else { return (false, "empty js", false) }
                        let esc = code.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
                        let front = ctrl.frontmostInfo().app.lowercased()
                        let script = front.contains("chrome")
                            ? "tell application \"Google Chrome\" to execute active tab of front window javascript \"\(esc)\""
                            : "tell application \"Safari\" to do JavaScript \"\(esc)\" in front document"
                        let res = ctrl.runAppleScript(script)
                        let out = (res["output"] as? String) ?? "JS executed"
                        return ((res["ok"] as? Bool) ?? true, String(out.prefix(500)), false)

                    case "double_click":
                        let x = (step["x"] as? Double) ?? Double((step["x"] as? Int) ?? 500)
                        let y = (step["y"] as? Double) ?? Double((step["y"] as? Int) ?? 300)
                        ctrl.click(at: CGPoint(x: x, y: y), doubleClick: true)
                        return (true, "double_clicked (\(Int(x)), \(Int(y)))", false)

                    case "right_click":
                        let x = (step["x"] as? Double) ?? Double((step["x"] as? Int) ?? 500)
                        let y = (step["y"] as? Double) ?? Double((step["y"] as? Int) ?? 300)
                        ctrl.click(at: CGPoint(x: x, y: y), rightClick: true)
                        return (true, "right_clicked (\(Int(x)), \(Int(y)))", false)

                    case "scroll":
                        let dir = ((step["direction"] as? String) ?? "down").lowercased()
                        let amt = Int32((step["amount"] as? Int) ?? 6)
                        ctrl.scroll(deltaY: dir == "up" ? amt : -amt)
                        return (true, "scrolled \(dir)", false)

                    case "clipboard_read":
                        let res = engine.execute(JarvisActionRequest(type: .clipboardRead))
                        return (res.ok, String((res.payload["text"] ?? "").prefix(500)), false)

                    case "shell_read":
                        let cmd = (step["cmd"] as? String) ?? ""
                        let allowedPrefixes = ["ls ", "ls", "mdfind ", "pmset ", "df ", "date", "ps ", "head ", "wc ", "sw_vers", "uptime", "whoami"]
                        guard allowedPrefixes.contains(where: { cmd.hasPrefix($0) }),
                              !cmd.contains("rm "), !cmd.contains("sudo"), !cmd.contains(">"), !cmd.contains(";") else {
                            return (false, "仅允许只读诊断命令", false)
                        }
                        let p = Process()
                        p.executableURL = URL(fileURLWithPath: "/bin/sh")
                        p.arguments = ["-c", cmd]
                        let pipe = Pipe(); p.standardOutput = pipe
                        try? p.run(); p.waitUntilExit()
                        let out = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
                        return (true, String(out.prefix(600)), false)

                    case "run_python":
                        let code = (step["code"] as? String) ?? ""
                        guard !code.isEmpty else { return (false, "empty python code", false) }
                        let res = await EarthOneCodeInterpreter.shared.execute(
                            key: "jarvis_py_\(UUID().uuidString.prefix(6))",
                            language: "python",
                            code: code
                        )
                        let out = res.succeeded ? (res.stdout.isEmpty ? "Python 执行完成" : res.stdout) : res.stderr
                        return (res.succeeded, String(out.prefix(700)), false)

                    case "web_search":
                        let q = (step["query"] as? String) ?? ""
                        guard !q.isEmpty else { return (false, "empty query", false) }
                        let hits = await EarthOneNativeWebSearch.search(query: q, maxResults: 4)
                        let summary = hits.enumerated().map { "[\($0.offset + 1)] \($0.element.title): \($0.element.snippet)" }.joined(separator: "\n")
                        return (!hits.isEmpty, summary.isEmpty ? "未检索到网页结果" : String(summary.prefix(900)), false)

                    case "create_reminder":
                        let title = (step["title"] as? String) ?? ""
                        guard !title.isEmpty else { return (false, "missing reminder title", false) }
                        let esc = title.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
                        let res = ctrl.runAppleScript("tell application \"Reminders\" to make new reminder with properties {name:\"\(esc)\"}")
                        return ((res["ok"] as? Bool) ?? true, "已创建提醒事项：\(title)", false)

                    case "export_pdf":
                        let title = (step["title"] as? String) ?? "贾维斯研究报告"
                        let body = (step["content"] as? String) ?? ""
                        guard !body.isEmpty else { return (false, "empty pdf content", false) }
                        let brand = await MainActor.run { EarthOneSovereignVault.shared.effectiveBrandName }
                        let pdfURL = EarthOneDeliverableExporter.exportMarkdownToDesktopPDF(title: title, body: body, brandName: brand)
                        return (pdfURL != nil, pdfURL != nil ? "已导出 A4 出版级 PDF 到桌面并打开：\(pdfURL!.lastPathComponent)" : "PDF 生成失败", false)

                    case "send_wechat_message":
                        let contact = (step["contact"] as? String) ?? ""
                        let message = (step["message"] as? String) ?? ""
                        let autoSend = (step["autoSend"] as? Bool) ?? true
                        let res = engine.execute(JarvisActionRequest(
                            type: .sendMessage,
                            targetApp: "WeChat",
                            args: ["contact": contact, "message": message, "autoSend": autoSend ? "true" : "false"],
                            userConfirmed: true
                        ))
                        return (res.ok, res.summary, res.error?.contains("takeover") == true)

                    case "ax_press":
                        let target = (step["target"] as? String) ?? (step["query"] as? String) ?? ""
                        guard !target.isEmpty else { return (false, "missing target", false) }
                        let res = engine.execute(JarvisActionRequest(type: .axPress, args: ["query": target, "target": target]))
                        return (res.ok, res.summary, res.error?.contains("takeover") == true)

                    case "ax_set_value":
                        let target = (step["target"] as? String) ?? (step["query"] as? String) ?? ""
                        let value = (step["value"] as? String) ?? ""
                        let res = engine.execute(JarvisActionRequest(type: .axSetValue, args: ["query": target, "target": target, "value": value]))
                        return (res.ok, res.summary, res.error?.contains("takeover") == true)

                    case "click":
                        var x = (step["x"] as? Int) ?? Int((step["x"] as? Double) ?? 0)
                        var y = (step["y"] as? Int) ?? Int((step["y"] as? Double) ?? 0)
                        var label = (step["label"] as? String) ?? "点击目标"
                        let bounds = await MainActor.run { NSScreen.main?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900) }
                        let normPt = SkydiveCoordinateMapper.physicalToNormalized(point: CGPoint(x: x, y: y), displayBounds: bounds)
                        let uiTree = ComputerActionExecutor.shared.extractCompactUITree(maxCount: 30, displayBounds: bounds)
                        let snapped = ComputerActionExecutor.refineNormalizedTarget(nx: normPt.nx, ny: normPt.ny, intentLabel: label, uiTree: uiTree)
                        if let matched = snapped.matchedElement {
                            let phys = SkydiveCoordinateMapper.normalizedToPhysical(nx: snapped.nx, ny: snapped.ny, displayBounds: bounds)
                            x = Int(phys.x.rounded())
                            y = Int(phys.y.rounded())
                            label = "AX精准对齐: \(matched.label)"
                        }
                        let finalX = x
                        let finalY = y
                        let finalLabel = label
                        await MainActor.run {
                            SkydiveOverlayWindowController.shared.highlightBox(
                                x: Double(finalX) - 24, y: Double(finalY) - 24, w: 48, h: 48,
                                text: finalLabel, duration: 1.8
                            )
                        }
                        let xPct = max(0.0, min(100.0, (Double(finalX) / max(1.0, Double(bounds.width))) * 100.0))
                        let yPct = max(0.0, min(100.0, (Double(finalY) / max(1.0, Double(bounds.height))) * 100.0))
                        let res = engine.execute(JarvisActionRequest(type: .click, args: ["xPct": String(format: "%.2f", xPct), "yPct": String(format: "%.2f", yPct), "x": "\(finalX)", "y": "\(finalY)"]))
                        return (res.ok, res.summary, res.error?.contains("takeover") == true)

                    case "highlight_box":
                        let nx = (step["nx"] as? Double) ?? Double((step["nx"] as? Int) ?? 500)
                        let ny = (step["ny"] as? Double) ?? Double((step["ny"] as? Int) ?? 500)
                        let nw = (step["nw"] as? Double) ?? Double((step["nw"] as? Int) ?? 120)
                        let nh = (step["nh"] as? Double) ?? Double((step["nh"] as? Int) ?? 60)
                        let text = (step["text"] as? String) ?? "视觉引导"
                        await MainActor.run {
                            SkydiveOverlayWindowController.shared.highlightBoxNormalized(
                                nx: nx, ny: ny, nw: nw, nh: nh, text: text, duration: 3.5
                            )
                        }
                        return (true, "highlighted \(text)", false)

                    case "mac_applescript":
                        let script = (step["script"] as? String) ?? ""
                        guard !script.isEmpty else { return (false, "empty script", false) }
                        let res = engine.execute(JarvisActionRequest(type: .runAppleScript, args: ["script": script]))
                        return (res.ok, res.summary, res.error?.contains("takeover") == true)

                    case "mac_hotkey":
                        let keys = (step["keys"] as? [String]) ?? []
                        guard !keys.isEmpty else { return (false, "empty keys", false) }
                        let res = engine.execute(JarvisActionRequest(type: .hotkey, args: ["keys": keys.joined(separator: "+")]))
                        return (res.ok, res.summary, res.error?.contains("takeover") == true)

                    case "mac_type":
                        let txt = (step["text"] as? String) ?? ""
                        guard !txt.isEmpty else { return (false, "empty text", false) }
                        let enter = (step["pressEnter"] as? Bool) ?? false
                        let res = engine.execute(JarvisActionRequest(type: .typeText, args: ["text": txt, "pressEnter": enter ? "true" : "false"]))
                        return (res.ok, res.summary, res.error?.contains("takeover") == true)

                    case "clipboard_write":
                        let txt = (step["text"] as? String) ?? ""
                        let res = engine.execute(JarvisActionRequest(type: .clipboardWrite, args: ["text": txt]))
                        return (res.ok, res.summary, res.error?.contains("takeover") == true)

                    case "file_create":
                        let path = (step["path"] as? String) ?? ""
                        let content = (step["content"] as? String) ?? ""
                        let res = engine.execute(JarvisActionRequest(type: .fileCreate, args: ["path": path, "content": content]))
                        return (res.ok, res.summary, res.error?.contains("takeover") == true)

                    case "system_control":
                        let cmd = (step["command"] as? String) ?? (step["action"] as? String) ?? ""
                        let val = (step["value"] as? String) ?? ""
                        var sysArgs: [String: String] = ["action": cmd, "command": cmd]
                        if !val.isEmpty { sysArgs["value"] = val }
                        let res = engine.execute(JarvisActionRequest(type: .systemControl, args: sysArgs))
                        return (res.ok, res.summary, res.error?.contains("takeover") == true)

                    case "wait":
                        let ms = min(max((step["ms"] as? Int) ?? 500, 100), 3000)
                        usleep(useconds_t(ms * 1000))
                        return (true, "waited \(ms)ms", false)

                    case "youtube_autopilot":
                        let q = (step["query"] as? String) ?? goal
                        let idx = (step["index"] as? Int) ?? 1
                        let fs = (step["fullscreen"] as? Bool) ?? true
                        let skip = (step["skipAds"] as? Bool) ?? true
                        let spec = JarvisMediaAutopilotSpec(platform: .youtube, query: q, videoIndex: max(1, idx), fullscreen: fs, skipAds: skip)
                        let r = JarvisMediaAutopilot.execute(spec: spec)
                        return (r.0, r.1, false)

                    case "browser_click_selector":
                        let sel = (step["selector"] as? String) ?? ""
                        guard !sel.isEmpty else { return (false, "missing selector", false) }
                        let ok = JarvisMediaAutopilot.runBrowserJS("(() => { const el = document.querySelector(\(JarvisMediaAutopilot.jsQuote(sel))); if (el) { el.click(); return 'CLICKED'; } return 'NOT_FOUND'; })()")
                        return (ok.contains("CLICKED"), ok, false)

                    default:
                        return (false, "unsupported action: \(act)", false)
                    }
                }.value

                if stepResult.aborted {
                    return (false, "已立即停止（用户接管控制）")
                }
                let resultTag = stepResult.ok ? "OK" : "FAIL"
                let compactOut = String(stepResult.summary.prefix(240))
                workingMemory.append("R\(round)S\(idx + 1) \(act) -> [\(resultTag)] \(compactOut)")
                if workingMemory.count > 24 {
                    workingMemory = Array(workingMemory.suffix(24))
                }
                DuplexOrchestrator.shared.recordStep("R\(round)S\(idx + 1): \(act) [\(resultTag)]")
                ScreenStreamManager.shared.triggerImmediateFrame()
                if stepResult.ok {
                    executedCount += 1
                } else {
                    break
                }
                try? await Task.sleep(nanoseconds: 70_000_000)
            }

            if turn.done {
                let doneMsg = turn.finalSummary.isEmpty ? "已完成：\(goal)" : turn.finalSummary
                JarvisMemoryStore.shared.save(userId: "default", domain: .taskHistory, key: "last_goal", value: "\(goal) (\(executedCount)步)")
                return (true, doneMsg)
            }

            // Ultra-responsive settle pause (200ms) before next perception round
            try? await Task.sleep(nanoseconds: 200_000_000)
        }

        if executedCount > 0 {
            JarvisMemoryStore.shared.save(userId: "default", domain: .taskHistory, key: "last_goal", value: "\(goal) (\(executedCount)步)")
            let isWrite = goal.contains("写") || goal.contains("文章") || goal.contains("文案")
            return (true, isWrite ? "写好了，觉得怎么样？要改或换角度直接说。" : "已完成 \(executedCount) 步推理操控")
        } else {
            return (false, "未完成，请确认已开启辅助功能权限")
        }
    }
}

// MARK: - Zero-Permission Native YouTube / Bilibili Compound Media Autopilot (OpenAI CUA Speed!)

enum JarvisMediaPlatform: Sendable {
    case youtube
    case bilibili
}

struct JarvisCachedMediaItem: Sendable {
    let title: String
    let url: String
}

final class JarvisMediaSearchCache: @unchecked Sendable {
    static let shared = JarvisMediaSearchCache()
    private let lock = NSLock()
    private var _platform: JarvisMediaPlatform = .youtube
    private var _query: String = ""
    private var _items: [JarvisCachedMediaItem] = []
    private var _lastOpenedIndex: Int = 0
    private var _updatedAt: Date = .distantPast

    func store(platform: JarvisMediaPlatform, query: String, items: [JarvisCachedMediaItem]) {
        lock.withLock {
            _platform = platform
            _query = query
            _items = items
            _lastOpenedIndex = 0
            _updatedAt = Date()
        }
    }

    func snapshot() -> (platform: JarvisMediaPlatform, query: String, items: [JarvisCachedMediaItem], lastOpenedIndex: Int, age: TimeInterval) {
        lock.withLock {
            (_platform, _query, _items, _lastOpenedIndex, Date().timeIntervalSince(_updatedAt))
        }
    }

    func setLastOpenedIndex(_ idx: Int) {
        lock.withLock { _lastOpenedIndex = idx }
    }
}

struct JarvisMediaAutopilotSpec {
    let platform: JarvisMediaPlatform
    let query: String
    let videoIndex: Int // 0 = browse search page & cache list; 1..10 = open N-th video directly!
    let fullscreen: Bool
    let skipAds: Bool

    var platformName: String {
        switch platform {
        case .youtube: return "YouTube"
        case .bilibili: return "哔哩哔哩"
        }
    }
}

enum JarvisMediaAutopilot {
    static func parse(_ goal: String) -> JarvisMediaAutopilotSpec? {
        let lower = goal.lowercased()
        let isYT = lower.contains("youtube") || lower.contains("油管") || lower.contains("ytb")
        let isBili = lower.contains("bilibili") || lower.contains("b站") || lower.contains("哔哩哔哩")
        guard isYT || isBili else { return nil }

        // Require an actionable media intent (search / play / watch / fullscreen / skip ad)
        let hasAction = lower.contains("搜") || lower.contains("播") || lower.contains("看") ||
            lower.contains("全屏") || lower.contains("跳过广告") || lower.contains("跳广告") ||
            lower.contains("视频") || lower.contains("search") || lower.contains("play") ||
            lower.contains("8k") || lower.contains("4k")
        guard hasAction else { return nil }

        // 1. Parse explicit ordinal video index (0 = browse search page & prefetch list; 1..10 = open N-th directly!)
        var index = 0
        let ordinalMap: [(String, Int)] = [
            ("第一个", 1), ("第1个", 1), ("第一条", 1), ("第一", 1), ("首个", 1), ("first", 1),
            ("第二个", 2), ("第2个", 2), ("第二条", 2), ("第二", 2), ("second", 2),
            ("第三个", 3), ("第3个", 3), ("第三条", 3), ("第三", 3), ("third", 3),
            ("第四个", 4), ("第4个", 4), ("第四条", 4), ("第四", 4), ("fourth", 4),
            ("第五个", 5), ("第5个", 5), ("第五条", 5), ("第五", 5), ("fifth", 5),
            ("第六个", 6), ("第6个", 6),
            ("第七个", 7), ("第7个", 7),
            ("第八个", 8), ("第8个", 8)
        ]
        for (tok, idx) in ordinalMap {
            if lower.contains(tok) { index = idx; break }
        }

        // 2. Parse fullscreen & ad-skip flags
        let fullscreen = lower.contains("全屏") || lower.contains("fullscreen")
        let skipAds = lower.contains("跳过广告") || lower.contains("跳广告") || lower.contains("去广告") || lower.contains("skip ad") || isYT
        let wantsDirectPlay = lower.contains("直接播") || lower.contains("直接放") || lower.contains("帮我播") || lower.contains("播放") || fullscreen
        if index == 0 && wantsDirectPlay {
            index = 1
        }

        // 3. Extract clean search query (handles natural casual phrasing like "我想在YouTube看8K视频")
        var q = goal
        let patterns = [
            "^(?:我?想|我?要|请|帮我|给我|马上|立即|现在|能不能|可以)?(?:我?想|我?要|帮我|给我)?(?:打开|去|进入|上|在)?\\s*(?:youtube|油管|ytb|bilibili|b站|哔哩哔哩)(?:上|里|上面|里面)?[，,、 ]*",
            "(?:然后|并|并且|再|顺便)?(?:播放|点开|打开|看|点击)?(?:第[一二三四五六七八1-8][个条部]?|首[个条])?(?:视频)?(?:并|并且|然后)?(?:全屏|跳过广告|跳广告|去广告).*$"
        ]
        for pat in patterns {
            q = q.replacingOccurrences(of: pat, with: "", options: [.regularExpression, .caseInsensitive])
        }
        q = q.replacingOccurrences(of: "^(?:我?想|我?要)?(?:搜索|搜一下|搜|查|找|看一看|看下|看一下|看看|看|播放|放一下|播一下)[：:，, ]*", with: "", options: .regularExpression)
            .replacingOccurrences(of: "(?:然后|并|并且|播放|点开|第[一二三四五六七八1-8][个条]?|全屏|跳过广告|跳广告).*$", with: "", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: " ，,。、:：的吧呢啊嘛"))

        if q.isEmpty && (lower.contains("8k") || lower.contains("4k")) {
            q = lower.contains("8k") ? "8K HDR video" : "4K HDR video"
        }

        return JarvisMediaAutopilotSpec(
            platform: isYT ? .youtube : .bilibili,
            query: q,
            videoIndex: index,
            fullscreen: fullscreen,
            skipAds: skipAds
        )
    }

    static func cachedResultsSummary() -> String {
        let snap = JarvisMediaSearchCache.shared.snapshot()
        guard !snap.items.isEmpty, snap.age < 900 else { return "" }
        let platName = snap.platform == .youtube ? "YouTube" : "Bilibili"
        let lines = snap.items.prefix(8).enumerated().map { "  #\($0.offset + 1): \($0.element.title) -> \($0.element.url)" }
        return "Cached \(platName) Search Results (query: \"\(snap.query)\", lastOpened: #\(snap.lastOpenedIndex)):\n" + lines.joined(separator: "\n") + "\n"
    }

    /// Zero-Permission Direct HTML Resolver: fetches YouTube/Bilibili search results via native URLSession
    /// and caches real ordered video URLs (#1..#15) so picking "第N个视频" NEVER requires Safari/Chrome JS permissions!
    @discardableResult
    static func fetchAndCacheSearchResults(platform: JarvisMediaPlatform, query: String) -> [JarvisCachedMediaItem] {
        let cleanQ = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanQ.isEmpty else { return [] }
        let encoded = cleanQ.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? cleanQ
        let searchURLStr = platform == .youtube
            ? "https://www.youtube.com/results?search_query=\(encoded)"
            : "https://search.bilibili.com/all?keyword=\(encoded)"
        guard let url = URL(string: searchURLStr) else { return [] }

        var req = URLRequest(url: url, timeoutInterval: 7.5)
        req.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15", forHTTPHeaderField: "User-Agent")
        req.setValue("zh-CN,zh;q=0.9,en;q=0.8", forHTTPHeaderField: "Accept-Language")

        let sem = DispatchSemaphore(value: 0)
        var fetchedHTML = ""
        URLSession.shared.dataTask(with: req) { data, _, _ in
            if let data, let s = String(data: data, encoding: .utf8) {
                fetchedHTML = s
            }
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 8.0)

        guard !fetchedHTML.isEmpty else { return [] }

        var results: [JarvisCachedMediaItem] = []
        var seen = Set<String>()
        let nsHTML = fetchedHTML as NSString

        if platform == .youtube {
            // Verified against live YouTube ytInitialData: extracts ordered videoId + title
            let pattern = #""videoRenderer":\{"videoId":"([A-Za-z0-9_-]{11})"[\s\S]{0,900}?"title":\{"runs":\[\{"text":"([^"]{1,140})""#
            if let regex = try? NSRegularExpression(pattern: pattern, options: []) {
                let matches = regex.matches(in: fetchedHTML, range: NSRange(location: 0, length: nsHTML.length))
                for m in matches {
                    guard m.numberOfRanges >= 3 else { continue }
                    let vid = nsHTML.substring(with: m.range(at: 1))
                    guard !seen.contains(vid) else { continue }
                    seen.insert(vid)
                    var title = nsHTML.substring(with: m.range(at: 2))
                    title = title
                        .replacingOccurrences(of: "\\u0026", with: "&")
                        .replacingOccurrences(of: "\\\"", with: "\"")
                        .replacingOccurrences(of: "\\/", with: "/")
                    results.append(JarvisCachedMediaItem(title: title, url: "https://www.youtube.com/watch?v=\(vid)"))
                    if results.count >= 15 { break }
                }
            }
            // Fallback simpler videoId pattern if layout shifted
            if results.isEmpty, let regex = try? NSRegularExpression(pattern: #""videoId":"([A-Za-z0-9_-]{11})""#, options: []) {
                let matches = regex.matches(in: fetchedHTML, range: NSRange(location: 0, length: nsHTML.length))
                for m in matches {
                    let vid = nsHTML.substring(with: m.range(at: 1))
                    guard !seen.contains(vid) else { continue }
                    seen.insert(vid)
                    results.append(JarvisCachedMediaItem(title: "YouTube 视频 #\(results.count + 1)", url: "https://www.youtube.com/watch?v=\(vid)"))
                    if results.count >= 15 { break }
                }
            }
        } else {
            // Bilibili BV id extraction
            if let regex = try? NSRegularExpression(pattern: #"(BV[0-9A-Za-z]{10})"#, options: []) {
                let matches = regex.matches(in: fetchedHTML, range: NSRange(location: 0, length: nsHTML.length))
                for m in matches {
                    let bvid = nsHTML.substring(with: m.range(at: 1))
                    guard !seen.contains(bvid) else { continue }
                    seen.insert(bvid)
                    results.append(JarvisCachedMediaItem(title: "B站视频 #\(results.count + 1) (\(bvid))", url: "https://www.bilibili.com/video/\(bvid)"))
                    if results.count >= 15 { break }
                }
            }
        }

        if !results.isEmpty {
            JarvisMediaSearchCache.shared.store(platform: platform, query: cleanQ, items: results)
        }
        return results
    }

    /// Zero-Permission Direct Video Opener: opens the N-th (or keyword-matched or next) cached video URL directly!
    static func openCachedVideoDirect(
        platform: JarvisMediaPlatform? = nil,
        index oneBasedIndex: Int? = nil,
        keyword: String? = nil,
        nextVideo: Bool = false,
        fullscreen: Bool = false
    ) -> (ok: Bool, title: String, url: String) {
        var snap = JarvisMediaSearchCache.shared.snapshot()
        if snap.items.isEmpty {
            // Emergency warm-fetch if user went directly to YouTube without going through search first
            let fallbackPlatform = platform ?? .youtube
            let fallbackQuery = snap.query.isEmpty ? "8K HDR video" : snap.query
            _ = fetchAndCacheSearchResults(platform: fallbackPlatform, query: fallbackQuery)
            snap = JarvisMediaSearchCache.shared.snapshot()
        }
        guard !snap.items.isEmpty else { return (false, "", "") }

        var chosenIdx0 = 0
        if let kw = keyword?.lowercased(), !kw.isEmpty {
            if let found = snap.items.firstIndex(where: { $0.title.lowercased().contains(kw) }) {
                chosenIdx0 = found
            }
        } else if nextVideo {
            chosenIdx0 = min(snap.items.count - 1, max(0, snap.lastOpenedIndex))
        } else if let idx = oneBasedIndex {
            chosenIdx0 = min(snap.items.count - 1, max(0, idx - 1))
        }

        let picked = snap.items[chosenIdx0]
        JarvisMediaSearchCache.shared.setLastOpenedIndex(chosenIdx0 + 1)
        let browser = preferredBrowser()
        navigateBrowser(to: picked.url, browser: browser)

        if fullscreen {
            usleep(1_200_000)
            MacNativeController.shared.pressHotkey("f")
        }
        return (true, picked.title, picked.url)
    }

    static func jsQuote(_ raw: String) -> String {
        if let d = try? JSONSerialization.data(withJSONObject: [raw]),
           let s = String(data: d, encoding: .utf8),
           s.count >= 2 {
            return String(s.dropFirst().dropLast())
        }
        return "\"\(raw.replacingOccurrences(of: "\"", with: "\\\""))\""
    }

    private static func preferredBrowser() -> String {
        let running = NSWorkspace.shared.runningApplications.compactMap { $0.localizedName }
        if running.contains("Google Chrome") { return "Google Chrome" }
        if running.contains("Safari") { return "Safari" }
        if FileManager.default.fileExists(atPath: "/Applications/Google Chrome.app") { return "Google Chrome" }
        return "Safari"
    }

    @discardableResult
    static func runBrowserJS(_ js: String, browser: String? = nil) -> String {
        let targetBrowser = browser ?? preferredBrowser()
        let escaped = js
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
            .replacingOccurrences(of: "\n", with: " ")
        let script: String
        if targetBrowser == "Google Chrome" {
            script = """
            tell application "Google Chrome"
                if (count of windows) > 0 then
                    return execute active tab of front window javascript "\(escaped)"
                end if
            end tell
            """
        } else {
            script = """
            tell application "Safari"
                if (count of documents) > 0 then
                    return do JavaScript "\(escaped)" in front document
                end if
            end tell
            """
        }
        let res = MacNativeController.shared.runAppleScript(script)
        return ((res["output"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func navigateBrowser(to urlStr: String, browser: String) {
        let esc = urlStr.replacingOccurrences(of: "\"", with: "\\\"")
        let script: String
        if browser == "Google Chrome" {
            script = """
            tell application "Google Chrome"
                activate
                if (count of windows) = 0 then
                    make new window
                end if
                set URL of active tab of front window to "\(esc)"
            end tell
            """
        } else {
            script = """
            tell application "Safari"
                activate
                if (count of documents) = 0 then
                    make new document with properties {URL:"\(esc)"}
                else
                    set URL of front document to "\(esc)"
                end if
            end tell
            """
        }
        let res = MacNativeController.shared.runAppleScript(script)
        if (res["ok"] as? Bool) != true, let u = URL(string: urlStr) {
            // Zero-permission native fallback if Automation/AppleScript isn't granted yet!
            NSWorkspace.shared.open(u)
        }
    }

    static func execute(spec: JarvisMediaAutopilotSpec) -> (Bool, String) {
        let browser = preferredBrowser()
        let encoded = spec.query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? spec.query
        let searchURL: String
        if spec.query.isEmpty {
            searchURL = spec.platform == .youtube ? "https://www.youtube.com" : "https://www.bilibili.com"
        } else {
            searchURL = spec.platform == .youtube
                ? "https://www.youtube.com/results?search_query=\(encoded)"
                : "https://search.bilibili.com/all?keyword=\(encoded)"
        }

        // Remember active site context for follow-up commands ("打开第二个视频", "全屏", "换一个")
        let targetSite: JarvisActiveTarget = (spec.platform == .youtube) ? .youtube : .bilibili
        DispatchQueue.main.async {
            JarvisContextRouter.shared.setActive(targetSite)
        }

        // CASE A: User wants to browse search results first ("我想在YouTube看8K视频")
        // -> Instantly open search page AND prefetch/cache 15 real video URLs with ZERO permissions!
        if spec.videoIndex == 0 {
            navigateBrowser(to: searchURL, browser: browser)
            if !spec.query.isEmpty {
                DispatchQueue.global(qos: .userInitiated).async {
                    _ = fetchAndCacheSearchResults(platform: spec.platform, query: spec.query)
                }
            }
            let summary = spec.query.isEmpty
                ? "已为你打开 \(spec.platformName)，想看什么直接说"
                : "已在 \(spec.platformName) 搜好「\(spec.query)」，想看第几个视频直接告诉我"
            return (true, summary)
        }

        // CASE B: User specified a video index ("播放第二个视频" / "打开第3个全屏")
        // -> Zero-Permission Direct URL Resolution FIRST (never blocked by Safari/Chrome JS toggles!)
        var clickedTitle = ""
        if !spec.query.isEmpty {
            let items = fetchAndCacheSearchResults(platform: spec.platform, query: spec.query)
            if !items.isEmpty {
                let idx0 = min(items.count - 1, max(0, spec.videoIndex - 1))
                let picked = items[idx0]
                JarvisMediaSearchCache.shared.setLastOpenedIndex(idx0 + 1)
                navigateBrowser(to: picked.url, browser: browser)
                clickedTitle = picked.title
            }
        }

        // Fallback to search page + optional JS click only if direct fetch returned empty
        if clickedTitle.isEmpty {
            navigateBrowser(to: searchURL, browser: browser)
            let targetIdx0 = max(0, spec.videoIndex - 1)
            let clickVideoJS = spec.platform == .youtube ? """
            (() => {
              const items = Array.from(document.querySelectorAll('ytd-video-renderer a#video-title'))
                .filter(a => a && a.href && a.href.includes('/watch') && a.offsetParent !== null);
              if (items.length <= \(targetIdx0)) return 'WAIT:' + items.length;
              const picked = items[\(targetIdx0)];
              const title = (picked.getAttribute('title') || picked.innerText || '').trim();
              picked.scrollIntoView({block:'center'});
              picked.click();
              return 'CLICKED:' + title;
            })()
            """ : """
            (() => {
              const items = Array.from(document.querySelectorAll('a[href*="/video/BV"]'))
                .filter(a => a && a.offsetParent !== null && (a.innerText || '').trim().length > 2);
              const uniq = []; const seen = new Set();
              for (const a of items) { const k = a.href.split('?')[0]; if (!seen.has(k)) { seen.add(k); uniq.push(a); } }
              if (uniq.length <= \(targetIdx0)) return 'WAIT:' + uniq.length;
              const picked = uniq[\(targetIdx0)];
              window.location.href = picked.href;
              return 'CLICKED:' + (picked.innerText || '').trim();
            })()
            """
            for _ in 0..<12 {
                usleep(260_000)
                let out = runBrowserJS(clickVideoJS, browser: browser)
                if out.hasPrefix("CLICKED:") {
                    clickedTitle = String(out.dropFirst("CLICKED:".count)).trimmingCharacters(in: .whitespacesAndNewlines)
                    break
                }
                if out.isEmpty { break } // JS disabled — don't waste time polling
            }
        }

        // Step 3: Silent opportunistic ad-skip & fullscreen (never nags if JS is off!)
        if spec.platform == .youtube {
            let autoPilotJS = """
            (() => {
              if (window.__earthOneYTAutopilot) clearInterval(window.__earthOneYTAutopilot);
              let ticks = 0;
              const wantFS = \(spec.fullscreen ? "true" : "false");
              const wantSkip = \(spec.skipAds ? "true" : "false");
              let fsDone = false;
              const runTick = () => {
                ticks++;
                const v = document.querySelector('video');
                const player = document.querySelector('#movie_player');
                const isAd = !!(player && (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting')));
                if (wantSkip) {
                  const skipBtn = document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, button[id^="skip-button"]');
                  if (skipBtn) { skipBtn.click(); }
                  if (isAd && v && isFinite(v.duration) && v.duration > 0) { v.muted = true; v.currentTime = Math.max(0, v.duration - 0.05); }
                  else if (!isAd && v && v.muted && ticks < 40) { v.muted = false; }
                }
                if (v && v.paused && ticks < 15) { v.play().catch(() => {}); }
                if (wantFS && !fsDone && !document.fullscreenElement) {
                  const fsBtn = document.querySelector('.ytp-fullscreen-button');
                  if (fsBtn) { fsBtn.click(); fsDone = true; }
                }
                if (ticks > 320) { clearInterval(window.__earthOneYTAutopilot); }
              };
              runTick();
              window.__earthOneYTAutopilot = setInterval(runTick, 320);
              return document.fullscreenElement ? 'FS_OK' : 'INJECTED';
            })()
            """
            usleep(900_000)
            let injectOut = runBrowserJS(autoPilotJS, browser: browser)
            if spec.fullscreen && injectOut != "FS_OK" {
                usleep(350_000)
                MacNativeController.shared.pressHotkey("f")
            }
        } else if spec.fullscreen {
            usleep(1_100_000)
            _ = runBrowserJS("document.querySelector('.bpx-player-ctrl-full')?.click();", browser: browser)
            usleep(250_000)
            MacNativeController.shared.pressHotkey("f")
        }

        let shortTitle = clickedTitle.isEmpty ? "第 \(spec.videoIndex) 个视频" : "《\(String(clickedTitle.prefix(26)))》"
        let extras = [spec.fullscreen ? "已全屏" : nil].compactMap { $0 }.joined(separator: "、")
        let summary = "已在 \(spec.platformName) 直接打开\(shortTitle)\(extras.isEmpty ? "" : "，\(extras)")"
        return (true, summary)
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
        JarvisUnifiedIslandController.shared.toggle(startVoice: true)
    }

    func show(initialStatus: String = "") {
        if !initialStatus.isEmpty { statusLine = initialStatus }
        isVisible = true
        JarvisUnifiedIslandController.shared.show(startVoice: false, initialHeadline: initialStatus.isEmpty ? nil : initialStatus)
    }

    func hide() {
        isVisible = false
        JarvisUnifiedIslandController.shared.hide()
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


// MARK: - In-Place Browser Agent & Active Context Router (OpenAI Operator / browser-use Architecture)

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

    var hostSubstring: String? {
        switch self {
        case .youtube: return "youtube.com"
        case .bilibili: return "bilibili.com"
        case .google: return "google.com"
        case .github: return "github.com"
        default: return nil
        }
    }
}

@MainActor
final class JarvisBrowserAgent {
    static let shared = JarvisBrowserAgent()

    private let chromiumBrowsers = ["Google Chrome", "Arc", "Brave Browser", "Microsoft Edge"]

    private func runAppleScript(_ script: String) -> (ok: Bool, output: String, error: String) {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        proc.arguments = ["-e", script]
        let outPipe = Pipe()
        let errPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = errPipe
        do {
            try proc.run()
            proc.waitUntilExit()
        } catch {
            return (false, "", error.localizedDescription)
        }
        let outStr = String(data: outPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let errStr = String(data: errPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return (proc.terminationStatus == 0, outStr, errStr)
    }

    private func runningBrowserApp() -> String? {
        let runningNames = Set(NSWorkspace.shared.runningApplications.compactMap { $0.localizedName })
        for b in chromiumBrowsers where runningNames.contains(b) { return b }
        if runningNames.contains("Safari") { return "Safari" }
        return nil
    }

    private func escapeAS(_ s: String) -> String {
        s.replacingOccurrences(of: "\\", with: "\\\\")
         .replacingOccurrences(of: "\"", with: "\\\"")
    }

    /// Reuses an existing tab matching `hostHint` (or the active tab) in place — NEVER opens duplicate tabs!
    @discardableResult
    func navigateInPlace(to url: URL, hostHint: String?) -> String {
        let urlStr = escapeAS(url.absoluteString)
        let host = escapeAS(hostHint ?? "")

        if let browser = runningBrowserApp() {
            if browser == "Safari" {
                let script: String
                if !host.isEmpty {
                    script = """
                    tell application "Safari"
                        activate
                        if (count of windows) = 0 then
                            make new document with properties {URL:"\(urlStr)"}
                            return "new_window"
                        end if
                        repeat with w in windows
                            repeat with t in tabs of w
                                try
                                    if (URL of t as text) contains "\(host)" then
                                        set current tab of w to t
                                        set index of w to 1
                                        set URL of t to "\(urlStr)"
                                        return "reused_tab"
                                    end if
                                end try
                            end repeat
                        end repeat
                        set URL of current tab of front window to "\(urlStr)"
                        return "reused_active"
                    end tell
                    """
                } else {
                    script = """
                    tell application "Safari"
                        activate
                        if (count of windows) = 0 then
                            make new document with properties {URL:"\(urlStr)"}
                            return "new_window"
                        end if
                        set URL of current tab of front window to "\(urlStr)"
                        return "reused_active"
                    end tell
                    """
                }
                let res = runAppleScript(script)
                if res.ok { return res.output }
            } else {
                // Chromium family (Google Chrome, Arc, Brave, Edge)
                let script: String
                if !host.isEmpty {
                    script = """
                    tell application "\(browser)"
                        activate
                        if (count of windows) = 0 then
                            make new window
                            set URL of active tab of front window to "\(urlStr)"
                            return "new_window"
                        end if
                        repeat with w in windows
                            set tabIdx to 1
                            repeat with t in tabs of w
                                try
                                    if (URL of t as text) contains "\(host)" then
                                        set active tab index of w to tabIdx
                                        set index of w to 1
                                        set URL of t to "\(urlStr)"
                                        return "reused_tab"
                                    end if
                                end try
                                set tabIdx to tabIdx + 1
                            end repeat
                        end repeat
                        set URL of active tab of front window to "\(urlStr)"
                        return "reused_active"
                    end tell
                    """
                } else {
                    script = """
                    tell application "\(browser)"
                        activate
                        if (count of windows) = 0 then
                            make new window
                        end if
                        set URL of active tab of front window to "\(urlStr)"
                        return "reused_active"
                    end tell
                    """
                }
                let res = runAppleScript(script)
                if res.ok { return res.output }
            }
        }

        // Explicitly launch a native macOS desktop browser (Safari/Chrome) to avoid iPhone Mirroring / Handoff prompts
        let preferredBrowsers = ["/Applications/Google Chrome.app", "/Applications/Safari.app", "/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app"]
        if let appPath = preferredBrowsers.first(where: { FileManager.default.fileExists(atPath: $0) }) {
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            proc.arguments = ["-a", appPath, url.absoluteString]
            try? proc.run()
            return "opened_desktop_browser"
        }
        NSWorkspace.shared.open(url)
        return "opened_fresh"
    }

    /// Detects which known site is currently open in the active browser tab.
    func detectCurrentSiteInActiveTab() -> JarvisActiveTarget {
        guard let browser = runningBrowserApp() else { return .none }
        let script: String
        if browser == "Safari" {
            script = "tell application \"Safari\" to try\nreturn URL of current tab of front window\non error\nreturn \"\"\nend try"
        } else {
            script = "tell application \"\(browser)\" to try\nreturn URL of active tab of front window\non error\nreturn \"\"\nend try"
        }
        let res = runAppleScript(script)
        guard res.ok else { return .none }
        let u = res.output.lowercased()
        if u.contains("youtube.com") { return .youtube }
        if u.contains("bilibili.com") { return .bilibili }
        if u.contains("google.com") { return .google }
        if u.contains("github.com") { return .github }
        return .none
    }

    /// OpenAI Operator / browser-use style DOM Element Indexing:
    /// Finds all visible candidate links in the active tab, picks the N-th (1-based), scrolls it into view, and clicks it IN PLACE!
    func clickNthResult(index oneBasedIndex: Int, site: JarvisActiveTarget) -> (ok: Bool, title: String, needsJSEnable: Bool, browserName: String) {
        let browser = runningBrowserApp() ?? "Safari"
        let idx = max(0, oneBasedIndex - 1)
        let js: String
        switch site {
        case .youtube:
            js = """
            (function(){
              var selectors = [
                'ytd-video-renderer a#video-title',
                'ytd-rich-item-renderer a#video-title-link',
                'ytd-grid-video-renderer a#video-title',
                'a#thumbnail[href*="/watch?v="]'
              ];
              var seen = new Set();
              var items = [];
              for (var s = 0; s < selectors.length; s++) {
                var els = Array.from(document.querySelectorAll(selectors[s]));
                for (var i = 0; i < els.length; i++) {
                  var el = els[i];
                  var href = el.getAttribute('href') || '';
                  if (!href.includes('/watch?v=')) continue;
                  var key = href.split('&')[0];
                  if (seen.has(key)) continue;
                  var rect = el.getBoundingClientRect();
                  if (rect.width === 0 || rect.height === 0) continue;
                  seen.add(key);
                  items.push(el);
                }
                if (items.length >= \(idx + 1)) break;
              }
              if (items.length <= \(idx)) return 'ERR_COUNT:' + items.length;
              var target = items[\(idx)];
              target.scrollIntoView({behavior:'smooth', block:'center'});
              var title = (target.getAttribute('title') || target.innerText || '第\(oneBasedIndex)个视频').trim().slice(0, 48);
              target.click();
              return 'OK:' + title;
            })();
            """
        case .bilibili:
            js = """
            (function(){
              var els = Array.from(document.querySelectorAll('.bili-video-card a[href*="/video/"]')).filter(function(el){
                var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0;
              });
              if (els.length <= \(idx)) return 'ERR_COUNT:' + els.length;
              var target = els[\(idx)];
              target.scrollIntoView({behavior:'smooth', block:'center'});
              var title = (target.getAttribute('title') || target.innerText || '第\(oneBasedIndex)个视频').trim().slice(0, 48);
              target.click();
              return 'OK:' + title;
            })();
            """
        case .google:
            js = """
            (function(){
              var hs = Array.from(document.querySelectorAll('#search a h3')).filter(function(el){
                var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0;
              });
              if (hs.length <= \(idx)) return 'ERR_COUNT:' + hs.length;
              var a = hs[\(idx)].closest('a') || hs[\(idx)];
              a.scrollIntoView({behavior:'smooth', block:'center'});
              var title = (hs[\(idx)].innerText || '第\(oneBasedIndex)个结果').trim().slice(0, 48);
              a.click();
              return 'OK:' + title;
            })();
            """
        default:
            js = """
            (function(){
              var els = Array.from(document.querySelectorAll('main a[href], article a[href], a[href*="/watch?v="]')).filter(function(el){
                var r = el.getBoundingClientRect(); return r.width > 20 && r.height > 12;
              });
              if (els.length <= \(idx)) return 'ERR_COUNT:' + els.length;
              var target = els[\(idx)];
              target.scrollIntoView({behavior:'smooth', block:'center'});
              var title = (target.innerText || target.getAttribute('title') || '第\(oneBasedIndex)项').trim().slice(0, 48);
              target.click();
              return 'OK:' + title;
            })();
            """
        }

        let compactJS = js.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }.joined(separator: " ")
        let escapedJS = escapeAS(compactJS)
        let script: String
        if browser == "Safari" {
            script = "tell application \"Safari\" to do JavaScript \"\(escapedJS)\" in current tab of front window"
        } else {
            script = "tell application \"\(browser)\" to execute active tab of front window javascript \"\(escapedJS)\""
        }

        let res = runAppleScript(script)
        if !res.ok {
            let errLow = res.error.lowercased()
            let needsJS = errLow.contains("apple event") || errLow.contains("javascript") || errLow.contains("turned off") || errLow.contains("允许来自")
            return (false, "", needsJS, browser)
        }
        if res.output.hasPrefix("OK:") {
            return (true, String(res.output.dropFirst(3)), false, browser)
        }
        return (false, "", false, browser)
    }
}

@MainActor
final class JarvisContextRouter {
    static let shared = JarvisContextRouter()

    private(set) var activeTarget: JarvisActiveTarget = .none
    private(set) var lastUpdated: Date = .distantPast
    private let ttlSeconds: TimeInterval = 300

    func setActive(_ target: JarvisActiveTarget) {
        activeTarget = target
        lastUpdated = Date()
    }

    func currentTarget() -> JarvisActiveTarget {
        if Date().timeIntervalSince(lastUpdated) <= ttlSeconds, activeTarget != .none {
            return activeTarget
        }
        let detected = JarvisBrowserAgent.shared.detectCurrentSiteInActiveTab()
        if detected != .none {
            setActive(detected)
            return detected
        }
        return .none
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

    /// Parses ordinal click commands: "我要看第二个", "看第二个", "点第三个", "打开第1个", "第二个", "first", "second"
    private func matchOrdinalIndex(from raw: String) -> Int? {
        let lower = raw.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: " \t\n,，。！？!?"))
        let map: [(String, Int)] = [
            ("第一", 1), ("第1", 1), ("1个", 1), ("first", 1), ("1st", 1),
            ("第二", 2), ("第2", 2), ("2个", 2), ("second", 2), ("2nd", 2),
            ("第三", 3), ("第3", 3), ("3个", 3), ("third", 3), ("3rd", 3),
            ("第四", 4), ("第4", 4), ("4个", 4), ("fourth", 4), ("4th", 4),
            ("第五", 5), ("第5", 5), ("5个", 5), ("fifth", 5), ("5th", 5),
            ("第六", 6), ("第6", 6), ("6个", 6),
            ("第七", 7), ("第7", 7), ("7个", 7),
            ("第八", 8), ("第8", 8), ("8个", 8),
            ("第九", 9), ("第9", 9), ("9个", 9),
            ("第十", 10), ("第10", 10), ("10个", 10)
        ]
        // Only trigger when it's clearly referring to selecting an item on screen
        if lower.count <= 18 {
            for (k, v) in map {
                if lower.contains(k) { return v }
            }
        }
        return nil
    }

    private func extractFollowUpQuery(from raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: CharacterSet(charactersIn: " \t\n,，。！？!?"))
        guard trimmed.count >= 2 else { return nil }
        let aiOnlyHints = ["ai中心", "ai 中心", "写代码", "写一段代码", "解释一下", "什么是", "为什么", "圆桌", "辩论", "深度研究", "画一只", "画一幅", "画张", "生成图片", "海报"]
        let lower = trimmed.lowercased()
        if aiOnlyHints.contains(where: { lower.contains($0) }) { return nil }

        var cleaned = trimmed
        let stripNoise = [
            "我想看", "我要看", "帮我找", "帮我搜", "给我找", "给我搜", "帮我播", "帮我放",
            "给我播", "给我放", "搜索视频", "搜一下视频", "搜视频", "搜一下", "搜索一下",
            "查一下", "查找一下", "找一下", "播一下", "放一下", "看下", "看一下", "来点",
            "来个", "来一首", "播放", "打开看", "搜个", "找个", "我想听", "我要听",
            "在youtube上", "在youtube", "在油管上", "在油管", "在b站上", "在b站", "搜索", "搜", "找"
        ]
        for _ in 0..<3 {
            let before = cleaned
            for p in stripNoise {
                if cleaned.lowercased().hasPrefix(p) {
                    cleaned = String(cleaned.dropFirst(p.count)).trimmingCharacters(in: CharacterSet(charactersIn: " \t\n,，。！？!?个条首部"))
                }
            }
            if cleaned == before { break }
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

    /// Handles follow-up commands IN PLACE inside the existing browser tab!
    /// Returns (handled, feedbackBadge, spokenReply).
    func tryHandleFollowUp(_ raw: String) -> (Bool, String, String) {
        let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = clean.lowercased()
        let target = currentTarget()

        // 0. Never hijack explicit AI Center / Home requests
        if lower.contains("ai中心") || lower.contains("ai 中心") || lower.contains("回到earth one") || lower.contains("打开首页") {
            return (false, "", "")
        }

        // 1. ORDINAL IN-PAGE CLICK FIRST! ("我要看第二个", "点第三个", "第二个", "打开第2个视频")
        // ZERO-PERMISSION GUARANTEE: if browser JS click isn't enabled, instantly resolve & open the exact cached video URL!
        if let idx = matchOrdinalIndex(from: clean) {
            let site: JarvisActiveTarget = (target == .none) ? .youtube : target
            let clicked = JarvisBrowserAgent.shared.clickNthResult(index: idx, site: site)
            if clicked.ok {
                setActive(site)
                let label = clicked.title.isEmpty ? "第\(idx)个结果" : clicked.title
                return (true, "▶ 已点开第\(idx)个：\(label)", "好的，已为你点开第\(idx)个")
            }
            // Zero-permission direct video resolver — NEVER nags user for Safari/Chrome JS permissions!
            let mediaPlat: JarvisMediaPlatform = (site == .bilibili) ? .bilibili : .youtube
            let wantFS = lower.contains("全屏")
            let direct = JarvisMediaAutopilot.openCachedVideoDirect(platform: mediaPlat, index: idx, keyword: nil, nextVideo: false, fullscreen: wantFS)
            if direct.ok {
                setActive(site)
                let label = direct.title.isEmpty ? "第\(idx)个视频" : String(direct.title.prefix(28))
                return (true, "▶ 已直接打开第\(idx)个：\(label)", "好的，已为你打开第\(idx)个视频")
            }
            return (true, "正在为你查找第\(idx)个视频…", "好的，马上帮你找第\(idx)个视频")
        }

        // 1.5 NEXT / ANOTHER VIDEO ("下一个视频", "换一个", "看下一个") -> Zero-permission direct next cached video!
        if (target == .youtube || target == .bilibili || !JarvisMediaSearchCache.shared.snapshot().items.isEmpty) &&
            (lower == "换一个" || lower.contains("换个视频") || lower.contains("下一个视频") || lower == "下一个" || lower.contains("看下一个")) {
            let site: JarvisActiveTarget = (target == .bilibili) ? .bilibili : .youtube
            let direct = JarvisMediaAutopilot.openCachedVideoDirect(platform: site == .bilibili ? .bilibili : .youtube, nextVideo: true, fullscreen: lower.contains("全屏"))
            if direct.ok {
                setActive(site)
                let label = direct.title.isEmpty ? "下一个视频" : String(direct.title.prefix(28))
                return (true, "▶ 已切换：\(label)", "好的，换下一个视频")
            }
        }

        // 2. Direct playback & navigation controls inside active browser/video/music app
        if target == .youtube || target == .bilibili || target == .safari || target == .chrome || target == .music {
            if lower == "暂停" || lower.contains("暂停一下") || lower.contains("暂停播放") || lower == "停" {
                sendKey(keyCode: 49)
                lastUpdated = Date()
                return (true, "⏸ 已暂停\(target.rawValue)", "已暂停")
            }
            if lower.contains("继续播放") || lower == "继续" || lower == "播放" || lower.contains("接着看") {
                sendKey(keyCode: 49)
                lastUpdated = Date()
                return (true, "▶ 已继续播放", "继续播放")
            }
            if lower.contains("全屏") {
                sendKey(keyCode: 3)
                lastUpdated = Date()
                return (true, "⛶ 已切换全屏", "已切换全屏")
            }
            if lower.contains("往下滑") || lower.contains("向下滑") || lower.contains("往下翻") || lower.contains("往下滚") {
                sendKey(keyCode: 121)
                lastUpdated = Date()
                return (true, "↓ 已向下滑动", "好的")
            }
            if lower.contains("往上滑") || lower.contains("向上滑") || lower.contains("往上翻") || lower.contains("往上滚") {
                sendKey(keyCode: 116)
                lastUpdated = Date()
                return (true, "↑ 已向上滑动", "好的")
            }
            if lower.contains("返回上一页") || lower == "返回" || lower == "后退" {
                sendKey(keyCode: 33, flags: .maskCommand)
                lastUpdated = Date()
                return (true, "← 已返回上一页", "已返回")
            }
        }

        // 3. Explicit site command (reuses existing tab IN PLACE via JarvisBrowserAgent!)
        let inlineSites: [(triggers: [String], target: JarvisActiveTarget, host: String, searchPath: String, qName: String)] = [
            (["youtube", "油管"], .youtube, "www.youtube.com", "/results", "search_query"),
            (["b站", "bilibili", "哔哩哔哩"], .bilibili, "search.bilibili.com", "/all", "keyword"),
            (["谷歌", "google"], .google, "www.google.com", "/search", "q"),
            (["github"], .github, "github.com", "/search", "q")
        ]
        for site in inlineSites {
            if site.triggers.contains(where: { lower.contains($0) }) {
                setActive(site.target)
                let stripped = clean.replacingOccurrences(of: "(?:帮我|给我|请)?(?:打开|去|上|打个)?\\s*(?:youtube|油管|b站|bilibili|哔哩哔哩|谷歌|google|github)", with: "", options: [.regularExpression, .caseInsensitive])
                    .trimmingCharacters(in: CharacterSet(charactersIn: " \t\n,，。！？!?"))
                if stripped.count >= 2, let q = extractFollowUpQuery(from: stripped),
                   let url = makeSearchURL(host: site.host, path: site.searchPath, queryName: site.qName, queryValue: q) {
                    JarvisBrowserAgent.shared.navigateInPlace(to: url, hostHint: site.target.hostSubstring)
                    if site.target == .youtube || site.target == .bilibili {
                        let plat: JarvisMediaPlatform = (site.target == .youtube) ? .youtube : .bilibili
                        DispatchQueue.global(qos: .userInitiated).async {
                            _ = JarvisMediaAutopilot.fetchAndCacheSearchResults(platform: plat, query: q)
                        }
                    }
                    return (true, "▶ \(site.target.rawValue)（同标签）· 搜索「\(q)」", "好的，已在 \(site.target.rawValue) 帮你搜 \(q)，想看第几个直接说")
                }
                if stripped.isEmpty {
                    return (true, "⚡ \(site.target.rawValue) 已就绪，请继续说想看什么", "已打开 \(site.target.rawValue)，想看什么直接说")
                }
            }
        }

        // 4. Follow-up search INSIDE existing active tab (NEVER opens duplicate tabs!)
        let hasActionPrefix = ["我想看", "我要看", "帮我找", "帮我搜", "给我找", "给我搜", "搜一下", "搜索", "找一下", "来点", "来个", "看下", "看一下", "我想听", "我要听", "播放", "播一下", "放一下"].contains(where: { lower.hasPrefix($0) })
        let hasVideoHint = lower.contains("视频") || lower.contains("电影") || lower.contains("演唱会") || lower.contains("教程") || lower.contains("评测") || lower.contains("8k") || lower.contains("4k") || lower.contains("mv") || lower.contains("vlog") || lower.contains("直播")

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
                        JarvisBrowserAgent.shared.navigateInPlace(to: url, hostHint: "youtube.com")
                        DispatchQueue.global(qos: .userInitiated).async {
                            _ = JarvisMediaAutopilot.fetchAndCacheSearchResults(platform: .youtube, query: q)
                        }
                        return (true, "▶ YouTube（同标签）· 搜索「\(q)」", "好的，已在当前 YouTube 帮你搜 \(q)，想看第几个直接说")
                    }
                case .bilibili:
                    if let url = makeSearchURL(host: "search.bilibili.com", path: "/all", queryName: "keyword", queryValue: q) {
                        setActive(.bilibili)
                        JarvisBrowserAgent.shared.navigateInPlace(to: url, hostHint: "bilibili.com")
                        DispatchQueue.global(qos: .userInitiated).async {
                            _ = JarvisMediaAutopilot.fetchAndCacheSearchResults(platform: .bilibili, query: q)
                        }
                        return (true, "▶ B站（同标签）· 搜索「\(q)」", "好的，已在当前 B站 帮你搜 \(q)，想看第几个直接说")
                    }
                case .google, .safari, .chrome:
                    if let url = makeSearchURL(host: "www.google.com", path: "/search", queryName: "q", queryValue: q) {
                        setActive(effectiveTarget)
                        JarvisBrowserAgent.shared.navigateInPlace(to: url, hostHint: "google.com")
                        return (true, "🔍 已在当前标签搜索「\(q)」", "好的，正在帮你搜 \(q)")
                    }
                case .github:
                    if let url = makeSearchURL(host: "github.com", path: "/search", queryName: "q", queryValue: q) {
                        setActive(.github)
                        JarvisBrowserAgent.shared.navigateInPlace(to: url, hostHint: "github.com")
                        return (true, "⌥ GitHub（同标签）· 搜索「\(q)」", "好的，正在 GitHub 帮你搜 \(q)")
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
                JarvisBrowserAgent.shared.navigateInPlace(to: url, hostHint: rule.host)
                return "⚡ 已立即切到 \(rule.label)"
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
