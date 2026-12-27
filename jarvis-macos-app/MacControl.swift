import Foundation
import AppKit
import ApplicationServices
import Carbon.HIToolbox
import ONEJarvisCore

struct AXElementInfo: Codable {
    let role: String
    let label: String
    let xPct: Double
    let yPct: Double
}

final class MacNativeController {
    static let shared = MacNativeController()

    func isAccessibilityTrusted(prompt: Bool = false) -> Bool {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        let opts = [key: prompt] as CFDictionary
        return AXIsProcessTrustedWithOptions(opts)
    }

    func displaySize() -> (width: Double, height: Double) {
        if let screen = NSScreen.main {
            return (Double(screen.frame.width), Double(screen.frame.height))
        }
        return (1280, 832)
    }

    func frontmostInfo() -> (app: String, windowTitle: String) {
        guard let front = NSWorkspace.shared.frontmostApplication else {
            return ("", "")
        }
        let appName = front.localizedName ?? front.bundleIdentifier ?? ""
        var winTitle = ""
        let axApp = AXUIElementCreateApplication(front.processIdentifier)
        var focusedWin: CFTypeRef?
        if AXUIElementCopyAttributeValue(axApp, kAXFocusedWindowAttribute as CFString, &focusedWin) == .success,
           let win = focusedWin {
            var titleVal: CFTypeRef?
            if AXUIElementCopyAttributeValue(win as! AXUIElement, kAXTitleAttribute as CFString, &titleVal) == .success,
               let t = titleVal as? String {
                winTitle = t
            }
        }
        return (appName, winTitle)
    }

    func collectAXElements(maxCount: Int = 40) -> [AXElementInfo] {
        guard isAccessibilityTrusted(prompt: false),
              let front = NSWorkspace.shared.frontmostApplication else { return [] }
        let disp = displaySize()
        let axApp = AXUIElementCreateApplication(front.processIdentifier)
        var focusedWin: CFTypeRef?
        guard AXUIElementCopyAttributeValue(axApp, kAXFocusedWindowAttribute as CFString, &focusedWin) == .success,
              let rootWin = focusedWin else { return [] }

        var results: [AXElementInfo] = []
        var queue: [(AXUIElement, Int)] = [(rootWin as! AXUIElement, 0)]
        var visited = 0
        let maxVisit = 240

        while !queue.isEmpty && results.count < maxCount && visited < maxVisit {
            let (elem, depth) = queue.removeFirst()
            visited += 1

            var roleRef: CFTypeRef?
            AXUIElementCopyAttributeValue(elem, kAXRoleAttribute as CFString, &roleRef)
            let role = (roleRef as? String) ?? ""

            var titleRef: CFTypeRef?
            AXUIElementCopyAttributeValue(elem, kAXTitleAttribute as CFString, &titleRef)
            var descRef: CFTypeRef?
            AXUIElementCopyAttributeValue(elem, kAXDescriptionAttribute as CFString, &descRef)
            var valRef: CFTypeRef?
            AXUIElementCopyAttributeValue(elem, kAXValueAttribute as CFString, &valRef)

            let label = [titleRef as? String, descRef as? String, valRef as? String]
                .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
                .first { !$0.isEmpty } ?? ""

            if !label.isEmpty && ["AXButton", "AXTextField", "AXTextArea", "AXStaticText", "AXMenuItem", "AXLink", "AXRow", "AXCell", "AXCheckBox", "AXPopUpButton", "AXSearchField"].contains(role) {
                var posRef: CFTypeRef?
                var sizeRef: CFTypeRef?
                if AXUIElementCopyAttributeValue(elem, kAXPositionAttribute as CFString, &posRef) == .success,
                   AXUIElementCopyAttributeValue(elem, kAXSizeAttribute as CFString, &sizeRef) == .success,
                   let pVal = posRef, let sVal = sizeRef {
                    var pt = CGPoint.zero
                    var sz = CGSize.zero
                    if AXValueGetValue(pVal as! AXValue, .cgPoint, &pt),
                       AXValueGetValue(sVal as! AXValue, .cgSize, &sz),
                       sz.width >= 6, sz.height >= 6 {
                        let cx = Double(pt.x + sz.width / 2.0)
                        let cy = Double(pt.y + sz.height / 2.0)
                        let xPct = (max(0, min(disp.width, cx)) / disp.width * 1000).rounded() / 10.0
                        let yPct = (max(0, min(disp.height, cy)) / disp.height * 1000).rounded() / 10.0
                        results.append(AXElementInfo(role: role, label: String(label.prefix(80)), xPct: xPct, yPct: yPct))
                    }
                }
            }

            if depth < 7 {
                var childrenRef: CFTypeRef?
                if AXUIElementCopyAttributeValue(elem, kAXChildrenAttribute as CFString, &childrenRef) == .success,
                   let children = childrenRef as? [AXUIElement] {
                    for child in children.prefix(30) {
                        queue.append((child, depth + 1))
                    }
                }
            }
        }
        return results
    }

    func resolvePoint(args: [String: Any]) -> CGPoint? {
        let disp = displaySize()
        let xPx = (args["xPx"] as? NSNumber)?.doubleValue
        let yPx = (args["yPx"] as? NSNumber)?.doubleValue
        if let x = xPx, let y = yPx {
            return CGPoint(x: max(2, min(disp.width - 2, x)), y: max(2, min(disp.height - 2, y)))
        }
        guard let rawX = (args["xPct"] as? NSNumber)?.doubleValue ?? (args["x"] as? NSNumber)?.doubleValue,
              let rawY = (args["yPct"] as? NSNumber)?.doubleValue ?? (args["y"] as? NSNumber)?.doubleValue else {
            return nil
        }
        if rawX > 100 || rawY > 100 {
            return CGPoint(x: max(2, min(disp.width - 2, rawX)), y: max(2, min(disp.height - 2, rawY)))
        }
        if rawX > 0 && rawX <= 1 && rawY > 0 && rawY <= 1 {
            return CGPoint(x: rawX * disp.width, y: rawY * disp.height)
        }
        let px = max(0.5, min(99.5, rawX)) / 100.0 * disp.width
        let py = max(0.5, min(99.5, rawY)) / 100.0 * disp.height
        return CGPoint(x: px, y: py)
    }

    /// Silky-smooth human-like cursor glide using Quadratic Bézier micro-arc + Cubic Ease-Out at ~60fps.
    func smoothMove(to target: CGPoint, steps requestedSteps: Int = 0) {
        let start = CGEvent(source: nil)?.location ?? CGPoint(x: 640, y: 400)
        let dx = target.x - start.x
        let dy = target.y - start.y
        let dist = hypot(dx, dy)
        if dist < 2.0 {
            if let ev = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: target, mouseButton: .left) {
                ev.post(tap: .cghidEventTap)
            }
            return
        }
        let steps = requestedSteps > 0 ? requestedSteps : max(14, min(32, Int(dist / 26.0)))
        // Gentle perpendicular micro-arc so cursor glides naturally like a human hand
        let arcOffset = min(22.0, dist * 0.06)
        let invDist = 1.0 / dist
        let ctrl = CGPoint(
            x: (start.x + target.x) * 0.5 - dy * invDist * arcOffset,
            y: (start.y + target.y) * 0.5 + dx * invDist * arcOffset
        )
        for i in 1...steps {
            let raw = Double(i) / Double(steps)
            // Cubic ease-out: crisp launch, silky landing
            let t = 1.0 - pow(1.0 - raw, 3.0)
            let omt = 1.0 - t
            let x = omt * omt * start.x + 2.0 * omt * t * ctrl.x + t * t * target.x
            let y = omt * omt * start.y + 2.0 * omt * t * ctrl.y + t * t * target.y
            if let ev = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left) {
                ev.post(tap: .cghidEventTap)
            }
            usleep(6500)
        }
    }

    func click(at pt: CGPoint, doubleClick: Bool = false, rightClick: Bool = false) {
        smoothMove(to: pt, steps: 8)
        usleep(25000)
        let downType: CGEventType = rightClick ? .rightMouseDown : .leftMouseDown
        let upType: CGEventType = rightClick ? .rightMouseUp : .leftMouseUp
        let btn: CGMouseButton = rightClick ? .right : .left
        let clicks = doubleClick ? 2 : 1
        for c in 1...clicks {
            if let down = CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: pt, mouseButton: btn) {
                down.setIntegerValueField(.mouseEventClickState, value: Int64(c))
                down.post(tap: .cghidEventTap)
            }
            usleep(35000)
            if let up = CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: pt, mouseButton: btn) {
                up.setIntegerValueField(.mouseEventClickState, value: Int64(c))
                up.post(tap: .cghidEventTap)
            }
            if c < clicks { usleep(50000) }
        }
    }

    func drag(from start: CGPoint, to end: CGPoint) {
        smoothMove(to: start, steps: 6)
        usleep(30000)
        CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: start, mouseButton: .left)?.post(tap: .cghidEventTap)
        usleep(30000)
        let dSteps = max(16, min(30, Int(hypot(end.x - start.x, end.y - start.y) / 24.0)))
        for i in 1...dSteps {
            let raw = Double(i) / Double(dSteps)
            let t = 1.0 - pow(1.0 - raw, 3.0)
            let p = CGPoint(x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t)
            CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
            usleep(8000)
        }
        CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: end, mouseButton: .left)?.post(tap: .cghidEventTap)
    }

    func scroll(deltaY: Int32) {
        if let ev = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: deltaY, wheel2: 0, wheel3: 0) {
            ev.post(tap: .cghidEventTap)
        }
    }

    func typeText(_ text: String, pressEnter: Bool = false) {
        var previousClipboard: String? = nil
        let writePasteboard = {
            let pb = NSPasteboard.general
            previousClipboard = pb.string(forType: .string)
            pb.clearContents()
            pb.setString(text, forType: .string)
        }
        if Thread.isMainThread {
            writePasteboard()
        } else {
            DispatchQueue.main.sync(execute: writePasteboard)
        }
        usleep(40_000)
        pressHotkey("cmd+v")
        usleep(140_000)
        if let saved = previousClipboard {
            let restorePasteboard = {
                let pb = NSPasteboard.general
                if pb.string(forType: .string) == text {
                    pb.clearContents()
                    pb.setString(saved, forType: .string)
                }
            }
            if Thread.isMainThread {
                restorePasteboard()
            } else {
                DispatchQueue.main.async(execute: restorePasteboard)
            }
        }
        if pressEnter {
            usleep(90_000)
            pressHotkey("return")
            usleep(180_000)
        }
    }

    func pressHotkey(_ combo: String) {
        let parts = combo.lowercased().split(separator: "+").map { String($0).trimmingCharacters(in: .whitespaces) }
        var flags: CGEventFlags = []
        var keyName = ""
        for p in parts {
            switch p {
            case "cmd", "command", "meta": flags.insert(.maskCommand)
            case "ctrl", "control": flags.insert(.maskControl)
            case "alt", "opt", "option": flags.insert(.maskAlternate)
            case "shift": flags.insert(.maskShift)
            default: keyName = p
            }
        }
        guard let code = keyCode(for: keyName) else { return }
        if let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true) {
            down.flags = flags
            down.post(tap: .cghidEventTap)
        }
        usleep(30000)
        if let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) {
            up.flags = flags
            up.post(tap: .cghidEventTap)
        }
    }

    private func keyCode(for name: String) -> CGKeyCode? {
        let map: [String: CGKeyCode] = [
            "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
            "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19,
            "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28,
            "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "return": 36, "enter": 36,
            "l": 37, "j": 38, "k": 40, "n": 45, "m": 46, "tab": 48, "space": 49, "backspace": 51,
            "delete": 51, "esc": 53, "escape": 53, "left": 123, "right": 124, "down": 125, "up": 126
        ]
        return map[name]
    }

    func openApp(named rawName: String) -> [String: Any] {
        let aliasMap: [String: (names: [String], bundleId: String?)] = [
            "微信": (["WeChat", "微信"], "com.tencent.xinWeChat"),
            "wechat": (["WeChat", "微信"], "com.tencent.xinWeChat"),
            "备忘录": (["Notes", "备忘录"], "com.apple.Notes"),
            "notes": (["Notes", "备忘录"], "com.apple.Notes"),
            "chrome": (["Google Chrome"], "com.google.Chrome"),
            "谷歌浏览器": (["Google Chrome"], "com.google.Chrome"),
            "safari": (["Safari"], "com.apple.Safari"),
            "访达": (["Finder"], "com.apple.finder"),
            "finder": (["Finder"], "com.apple.finder"),
            "终端": (["Terminal"], "com.apple.Terminal"),
            "terminal": (["Terminal"], "com.apple.Terminal"),
            "音乐": (["Music", "音乐"], "com.apple.Music"),
            "微信读书": (["WeRead", "微信读书"], nil),
            "系统设置": (["System Settings", "系统设置"], "com.apple.systempreferences"),
            "设置": (["System Settings", "系统设置"], "com.apple.systempreferences"),
            "计算器": (["Calculator", "计算器"], "com.apple.calculator"),
            "日历": (["Calendar", "日历"], "com.apple.iCal"),
            "邮件": (["Mail", "邮件"], "com.apple.mail"),
            "文本编辑": (["TextEdit", "文本编辑"], "com.apple.TextEdit"),
            "提醒事项": (["Reminders", "提醒事项"], "com.apple.reminders"),
            "照片": (["Photos", "照片"], "com.apple.Photos"),
            "vscode": (["Visual Studio Code"], "com.microsoft.VSCode"),
            "vs code": (["Visual Studio Code"], "com.microsoft.VSCode"),
            "xcode": (["Xcode"], "com.apple.dt.Xcode")
        ]
        let trimmed = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = trimmed.lowercased()
        guard !trimmed.isEmpty else {
            return ["ok": false, "error": "应用名称为空"]
        }

        let resolvedApp = ApplicationDiscoveryService.shared.resolveApplication(named: trimmed)
        let aliasEntry = aliasMap[lower]
        let targetBundleId = (resolvedApp?.bundleIdentifier.isEmpty == false ? resolvedApp?.bundleIdentifier : nil) ?? aliasEntry?.bundleId
        var candidates = aliasEntry?.names ?? [trimmed]
        if let r = resolvedApp {
            if !candidates.contains(where: { $0.caseInsensitiveCompare(r.name) == .orderedSame }) {
                candidates.insert(r.name, at: 0)
            }
        }

        func findRunningMatch() -> NSRunningApplication? {
            let apps = NSWorkspace.shared.runningApplications.filter { !$0.isTerminated && $0.processIdentifier > 0 }
            if let bid = targetBundleId, !bid.isEmpty {
                if let exactBid = apps.first(where: { $0.bundleIdentifier?.caseInsensitiveCompare(bid) == .orderedSame }) {
                    return exactBid
                }
            }
            for cand in candidates {
                let cl = cand.lowercased()
                if let hit = apps.first(where: {
                    let loc = ($0.localizedName ?? "").lowercased()
                    let stem = $0.bundleURL?.deletingPathExtension().lastPathComponent.lowercased() ?? ""
                    return loc == cl || stem == cl
                }) {
                    return hit
                }
            }
            return nil
        }

        func raiseAllWindows(of app: NSRunningApplication) {
            if app.isHidden { app.unhide() }
            _ = app.activate(options: [.activateAllWindows])
            let axApp = AXUIElementCreateApplication(app.processIdentifier)
            var winsRef: CFTypeRef?
            if AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &winsRef) == .success,
               let wins = winsRef as? [AXUIElement] {
                for w in wins {
                    AXUIElementSetAttributeValue(w, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
                    AXUIElementPerformAction(w, kAXRaiseAction as CFString)
                }
            }
        }

        // 1. Launch or reopen via LaunchServices (`open -b` / `open -a` triggers applicationShouldHandleReopen for WeChat!)
        var launchAttempted = false
        var lastExit: Int32 = -1
        if let bid = targetBundleId, !bid.isEmpty {
            let r = Self.runProcessWithTimeout(executable: "/usr/bin/open", arguments: ["-b", bid], timeoutSec: 4.0)
            launchAttempted = true
            lastExit = r.exitCode
        }
        if !launchAttempted || lastExit != 0 {
            if let path = resolvedApp?.path, !path.isEmpty {
                let r = Self.runProcessWithTimeout(executable: "/usr/bin/open", arguments: ["-a", path], timeoutSec: 4.0)
                launchAttempted = true
                lastExit = r.exitCode
            }
        }
        if !launchAttempted || lastExit != 0 {
            for cand in candidates {
                let r = Self.runProcessWithTimeout(executable: "/usr/bin/open", arguments: ["-a", cand], timeoutSec: 4.0)
                lastExit = r.exitCode
                if lastExit == 0 {
                    launchAttempted = true
                    break
                }
            }
        }

        // 2. MANDATORY REAL OS VERIFICATION: Never claim success unless the process is ACTUALLY running on macOS!
        let deadline = Date().addingTimeInterval(3.2)
        var verifiedApp: NSRunningApplication? = nil
        var isFrontmost = false

        while Date() < deadline {
            if let running = findRunningMatch() {
                verifiedApp = running
                raiseAllWindows(of: running)
                let front = NSWorkspace.shared.frontmostApplication
                if front?.processIdentifier == running.processIdentifier ||
                   (targetBundleId != nil && front?.bundleIdentifier?.caseInsensitiveCompare(targetBundleId!) == .orderedSame) {
                    isFrontmost = true
                    break
                }
            }
            usleep(120_000)
        }

        guard let running = verifiedApp, !running.isTerminated else {
            return [
                "ok": false,
                "verified": false,
                "error": "未能打开「\(trimmed)」：系统未检测到该应用进程启动（exit=\(lastExit)）",
                "summary": "打开「\(trimmed)」失败：未检测到应用进程启动"
            ]
        }

        let displayName = running.localizedName ?? candidates.first ?? trimmed
        let summary = isFrontmost
            ? "已打开并置顶「\(displayName)」(PID \(running.processIdentifier))"
            : "已启动「\(displayName)」(PID \(running.processIdentifier))，但窗口尚未处于最前"
        return [
            "ok": true,
            "verified": true,
            "frontmost": isFrontmost,
            "pid": Int(running.processIdentifier),
            "bundleId": running.bundleIdentifier ?? (targetBundleId ?? ""),
            "appName": displayName,
            "summary": summary
        ]
    }

    // MARK: - Full-Computer Window Bounds, Visible Mouse-Glide WeChat Automation, AppleScript & System Control

    func windowBounds(forAppNames names: [String]) -> CGRect? {
        let lowerNames = names.map { $0.lowercased() }
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            return nil
        }
        var best: CGRect? = nil
        var bestArea: CGFloat = 0
        for info in list {
            let owner = ((info[kCGWindowOwnerName as String] as? String) ?? "").lowercased()
            let layer = (info[kCGWindowLayer as String] as? Int) ?? 0
            guard layer == 0 else { continue }
            guard lowerNames.contains(where: { owner.contains($0) }) else { continue }
            guard let boundsDict = info[kCGWindowBounds as String] as? [String: Any],
                  let x = (boundsDict["X"] as? NSNumber)?.doubleValue,
                  let y = (boundsDict["Y"] as? NSNumber)?.doubleValue,
                  let w = (boundsDict["Width"] as? NSNumber)?.doubleValue,
                  let h = (boundsDict["Height"] as? NSNumber)?.doubleValue,
                  w >= 360, h >= 280 else { continue }
            let area = CGFloat(w * h)
            if area > bestArea {
                bestArea = area
                best = CGRect(x: x, y: y, width: w, height: h)
            }
        }
        return best
    }

    /// True visible mouse-glide + Unicode-safe clipboard paste WeChat messaging (parity with jarvis-desktop/daemon.mjs).
    func sendWeChatMessage(contact rawContact: String, message rawMessage: String, autoSend: Bool = true) -> [String: Any] {
        let contact = rawContact.trimmingCharacters(in: .whitespacesAndNewlines)
        let message = rawMessage.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !contact.isEmpty else {
            return ["ok": false, "error": "缺少微信联系人名称"]
        }

        if !isAccessibilityTrusted(prompt: true) {
            return ["ok": false, "needsAccessibility": true, "error": "请先在「系统设置 → 隐私与安全性 → 辅助功能」勾选允许 EARTH ONE，这样贾维斯才能帮你操控鼠标和键盘"]
        }

        // 1. Launch, unminimize & bring WeChat to the very front
        let openRes = openApp(named: "WeChat")
        guard (openRes["ok"] as? Bool) == true else {
            return ["ok": false, "error": "未在本机找到微信（WeChat）"]
        }
        usleep(950_000)
        // Ensure WeChat is truly frontmost & active on macOS Sequoia/Sonoma
        if let wcApp = NSWorkspace.shared.runningApplications.first(where: {
            let n = ($0.localizedName ?? "").lowercased()
            let b = ($0.bundleIdentifier ?? "").lowercased()
            return b == "com.tencent.xinwechat" || n == "wechat" || n == "微信"
        }) {
            wcApp.activate(options: [.activateAllWindows])
            usleep(350_000)
        }

        // Resolve saved contact alias (e.g. "老婆" -> custom WeChat remark name if configured)
        let aliases = UserDefaults.standard.dictionary(forKey: "jarvis_wechat_contact_aliases_v1") as? [String: String] ?? [:]
        let resolvedContact = aliases[contact] ?? contact

        // 2. Locate WeChat's real on-screen window bounds
        let disp = displaySize()
        let win = windowBounds(forAppNames: ["wechat", "微信"]) ?? CGRect(
            x: disp.width * 0.14,
            y: disp.height * 0.12,
            width: min(980, disp.width * 0.72),
            height: min(680, disp.height * 0.74)
        )

        // 3. Visibly glide real mouse cursor to WeChat top-left search box & focus via Cmd+F
        let searchPt = CGPoint(x: win.minX + 152, y: win.minY + 46)
        smoothMove(to: searchPt, steps: 14)
        click(at: searchPt)
        usleep(160_000)
        pressHotkey("cmd+f")
        usleep(200_000)
        pressHotkey("cmd+a")
        usleep(70_000)
        pressHotkey("delete")
        usleep(110_000)

        // 4. Paste contact name (100% immune to Chinese Pinyin IME) — works across WeChat 3.x & 4.x
        typeText(resolvedContact, pressEnter: false)
        usleep(820_000)

        // Single clean selection: Down arrow highlights top match, Return opens that chat directly.
        // Do NOT blind-click a hardcoded row afterwards (that clicks back into the chat list on WeChat 3.x/4.x).
        pressHotkey("down")
        usleep(150_000)
        pressHotkey("return")
        usleep(480_000)

        if JarvisSkydiveSafetyMonitor.shared.checkShouldAbort().0 {
            return ["ok": false, "aborted": true, "error": "用户已接管操作，已中止微信发送"]
        }

        // 4.5 Grounded verification before touching the send box: confirm WeChat is logged in and target chat matches
        var verifiedTarget = false
        let groundedCtx = NativeScreenEyes.shared.extractGroundedScreenContext()
        let lowerCtx = groundedCtx.lowercased()
        if lowerCtx.contains("扫码登录") || lowerCtx.contains("微信登录") || lowerCtx.contains("请使用微信扫描二维码") {
            return ["ok": false, "needsLogin": true, "error": "检测到微信尚未登录或处于锁屏状态，已取消发送"]
        }
        let contactTokens = [resolvedContact, contact]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
            .filter { !$0.isEmpty }
        if contactTokens.contains(where: { lowerCtx.contains($0) }) {
            verifiedTarget = true
        }

        // 5. Visibly glide real mouse cursor to WeChat's bottom-right message input area & click once
        let inputPt = CGPoint(x: win.minX + win.width * 0.62, y: win.maxY - 82)
        smoothMove(to: inputPt, steps: 14)
        click(at: inputPt)
        usleep(200_000)

        // 6. Paste message and only auto-press Return when target contact is verified
        if !message.isEmpty {
            let safeAutoSend = autoSend && verifiedTarget
            typeText(message, pressEnter: safeAutoSend)
            usleep(160_000)
            if autoSend && !verifiedTarget {
                return [
                    "ok": false,
                    "needsConfirmation": true,
                    "contact": contact,
                    "message": message,
                    "sent": false,
                    "error": "安全保护：未能通过屏幕校验确认当前已切到「\(contact)」聊天窗口，已仅填入草稿未自动发送，请核对后手动按回车"
                ]
            }
            let summary = safeAutoSend
                ? "已核对目标并发送给「\(contact)」"
                : "已填好发给「\(contact)」的消息"
            return [
                "ok": true,
                "verifiedTarget": verifiedTarget,
                "contact": contact,
                "message": message,
                "sent": safeAutoSend,
                "summary": summary
            ]
        }

        return [
            "ok": true,
            "contact": contact,
            "sent": false,
            "summary": "已打开「\(contact)」聊天"
        ]
    }

    static func escapeAppleScriptString(_ raw: String) -> String {
        let stripped = raw
            .replacingOccurrences(of: "\r", with: " ")
            .replacingOccurrences(of: "\n", with: " ")
            .unicodeScalars.filter { $0.value >= 0x20 || $0 == "\t" }
        return String(String.UnicodeScalarView(stripped))
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
    }

    static func isDangerousAppleScript(_ script: String) -> Bool {
        let lower = script.lowercased()
        let blockedPatterns = [
            "do shell script",
            "bridge-token",
            ".jarvis-master-secret",
            ".ssh/",
            "keychain",
            "security find-generic-password",
            "security find-internet-password",
            "rm -rf",
            "diskutil erase",
            "nvram ",
            "csrutil "
        ]
        return blockedPatterns.contains { lower.contains($0) }
    }

    /// Runs an external process with concurrent pipe draining (no 64KB POSIX pipe deadlock) and a hard timeout.
    static func runProcessWithTimeout(
        executable: String,
        arguments: [String],
        timeoutSec: TimeInterval = 12.0,
        maxBytes: Int = 512 * 1024
    ) -> (ok: Bool, exitCode: Int32, stdout: String, stderr: String, timedOut: Bool) {
        let proc = Process()
        let outPipe = Pipe()
        let errPipe = Pipe()
        proc.executableURL = URL(fileURLWithPath: executable)
        proc.arguments = arguments
        proc.standardOutput = outPipe
        proc.standardError = errPipe

        var outData = Data()
        var errData = Data()
        let ioGroup = DispatchGroup()
        let ioQueue = DispatchQueue.global(qos: .userInitiated)

        do {
            try proc.run()
        } catch {
            return (false, -1, "", error.localizedDescription, false)
        }

        ioGroup.enter()
        ioQueue.async {
            outData = outPipe.fileHandleForReading.readDataToEndOfFile()
            ioGroup.leave()
        }
        ioGroup.enter()
        ioQueue.async {
            errData = errPipe.fileHandleForReading.readDataToEndOfFile()
            ioGroup.leave()
        }

        let exitSem = DispatchSemaphore(value: 0)
        proc.terminationHandler = { _ in exitSem.signal() }
        let waitResult = exitSem.wait(timeout: .now() + max(0.5, timeoutSec))
        var timedOut = false
        if waitResult == .timedOut {
            timedOut = true
            if proc.isRunning { proc.terminate() }
            _ = exitSem.wait(timeout: .now() + 0.6)
        }
        _ = ioGroup.wait(timeout: .now() + 1.0)

        let outStr = String(data: outData.prefix(maxBytes), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let errStr = String(data: errData.prefix(maxBytes), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let code = timedOut ? Int32(-2) : proc.terminationStatus
        return (!timedOut && code == 0, code, outStr, timedOut ? "命令执行超时（已自动终止）" : errStr, timedOut)
    }

    func runAppleScript(_ script: String, timeoutSec: TimeInterval = 10.0) -> [String: Any] {
        let clean = script.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return ["ok": false, "error": "AppleScript 为空"] }
        guard clean.count <= 4000 else { return ["ok": false, "error": "AppleScript 过长，已拒绝执行"] }
        if Self.isDangerousAppleScript(clean) {
            return ["ok": false, "blockedByPolicy": true, "error": "安全策略已拦截含高危操作或 Shell 绕过的 AppleScript 指令"]
        }
        let res = Self.runProcessWithTimeout(executable: "/usr/bin/osascript", arguments: ["-e", clean], timeoutSec: timeoutSec)
        if res.ok {
            return ["ok": true, "output": res.stdout, "summary": res.stdout.isEmpty ? "已执行 AppleScript" : res.stdout]
        }
        return ["ok": false, "timedOut": res.timedOut, "error": res.stderr.isEmpty ? "AppleScript 执行失败" : res.stderr]
    }

    func systemControl(action rawAction: String, value: String? = nil) -> [String: Any] {
        let act = rawAction.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        switch act {
        case "volume_up":
            return runAppleScript("set volume output volume (output volume of (get volume settings) + 15)")
        case "volume_down":
            return runAppleScript("set volume output volume (output volume of (get volume settings) - 15)")
        case "volume_mute":
            return runAppleScript("set volume with output muted")
        case "volume_unmute":
            return runAppleScript("set volume without output muted")
        case "clipboard_write":
            let text = value ?? ""
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
            return ["ok": true, "summary": "已写入剪贴板"]
        case "clipboard_read":
            let text = NSPasteboard.general.string(forType: .string) ?? ""
            return ["ok": true, "text": text, "summary": "已读取剪贴板"]
        case "spotlight":
            pressHotkey("cmd+space")
            return ["ok": true, "summary": "已打开聚焦搜索"]
        default:
            return ["ok": false, "error": "未知系统控制动作：\(act)"]
        }
    }
}


// MARK: - 2026 Top-Tier Action-First AXUIElement Engine (v39.0.0)
// Semantic role+title actions (10x faster than screenshot-only), UI snapshot/diff verification, and background postToPid.
extension MacNativeController {
    /// Captures a lightweight semantic snapshot of the frontmost app's UI tree for before/after verification.
    func snapshotAXTree(maxCount: Int = 60) -> [String] {
        return collectAXElements(maxCount: maxCount).map { el in
            let title = el.label.trimmingCharacters(in: .whitespacesAndNewlines)
            return "\(el.role)|\(title)|\(Int(el.xPct * 10)),\(Int(el.yPct * 10))"
        }
    }

    /// Computes added/removed UI elements between two AX snapshots to verify whether an action changed the screen.
    func diffAXSnapshots(before: [String], after: [String]) -> [String: Any] {
        let bSet = Set(before)
        let aSet = Set(after)
        let added = Array(aSet.subtracting(bSet)).prefix(12)
        let removed = Array(bSet.subtracting(aSet)).prefix(12)
        return [
            "changed": !added.isEmpty || !removed.isEmpty,
            "addedCount": added.count,
            "removedCount": removed.count,
            "added": Array(added),
            "removed": Array(removed)
        ]
    }

    /// Recursively locates an AXUIElement in the frontmost application by title substring and optional role.
    private func findAXElement(in root: AXUIElement, titleQuery: String, roleFilter: String? = nil, depth: Int = 0, maxDepth: Int = 6) -> AXUIElement? {
        if depth > maxDepth { return nil }
        var roleRef: CFTypeRef?
        var titleRef: CFTypeRef?
        var descRef: CFTypeRef?
        AXUIElementCopyAttributeValue(root, kAXRoleAttribute as CFString, &roleRef)
        AXUIElementCopyAttributeValue(root, kAXTitleAttribute as CFString, &titleRef)
        AXUIElementCopyAttributeValue(root, kAXDescriptionAttribute as CFString, &descRef)

        let role = (roleRef as? String) ?? ""
        let title = ((titleRef as? String) ?? "") + " " + ((descRef as? String) ?? "")
        let q = titleQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        let roleOK = (roleFilter == nil || roleFilter!.isEmpty || role.lowercased().contains(roleFilter!.lowercased()))
        if roleOK && !q.isEmpty && title.lowercased().contains(q) {
            return root
        }

        var childrenRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(root, kAXChildrenAttribute as CFString, &childrenRef) == .success,
           let children = childrenRef as? [AXUIElement] {
            for child in children.prefix(60) {
                if let hit = findAXElement(in: child, titleQuery: titleQuery, roleFilter: roleFilter, depth: depth + 1, maxDepth: maxDepth) {
                    return hit
                }
            }
        }
        return nil
    }

    /// Action-first semantic click: tries native kAXPressAction first, returns snapshot diff verification.
    func axPress(titleQuery: String, roleFilter: String? = nil) -> [String: Any] {
        guard let app = NSWorkspace.shared.frontmostApplication else {
            return ["ok": false, "error": "no_frontmost_app"]
        }
        let before = snapshotAXTree()
        let appEl = AXUIElementCreateApplication(app.processIdentifier)
        guard let target = findAXElement(in: appEl, titleQuery: titleQuery, roleFilter: roleFilter) else {
            return ["ok": false, "error": "ax_element_not_found", "query": titleQuery]
        }
        let err = AXUIElementPerformAction(target, kAXPressAction as CFString)
        usleep(180_000)
        let after = snapshotAXTree()
        let diff = diffAXSnapshots(before: before, after: after)
        return [
            "ok": err == .success,
            "method": "kAXPressAction",
            "query": titleQuery,
            "app": app.localizedName ?? "",
            "verification": diff
        ]
    }

    /// Semantic direct text injection via kAXValueAttribute without hijacking the keyboard/cursor.
    func axSetValue(_ value: String, titleQuery: String) -> [String: Any] {
        guard let app = NSWorkspace.shared.frontmostApplication else {
            return ["ok": false, "error": "no_frontmost_app"]
        }
        let appEl = AXUIElementCreateApplication(app.processIdentifier)
        guard let target = findAXElement(in: appEl, titleQuery: titleQuery, roleFilter: nil) else {
            return ["ok": false, "error": "ax_element_not_found", "query": titleQuery]
        }
        let err = AXUIElementSetAttributeValue(target, kAXValueAttribute as CFString, value as CFTypeRef)
        return ["ok": err == .success, "method": "kAXValueAttribute", "query": titleQuery]
    }

    /// Background-safe key event sent directly to a process ID via CGEvent.postToPid without stealing focus.
    func postKeyToPid(_ pid: pid_t, keyCode: CGKeyCode, flags: CGEventFlags = []) -> [String: Any] {
        guard let down = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: true),
              let up = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: false) else {
            return ["ok": false, "error": "cgevent_create_failed"]
        }
        down.flags = flags
        up.flags = flags
        down.postToPid(pid)
        usleep(20_000)
        up.postToPid(pid)
        return ["ok": true, "method": "postToPid", "pid": Int(pid)]
    }
}
