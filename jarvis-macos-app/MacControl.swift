import Foundation
import AppKit
import ApplicationServices
import Carbon.HIToolbox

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

    func smoothMove(to target: CGPoint, steps: Int = 10) {
        let start = CGEvent(source: nil)?.location ?? CGPoint(x: 640, y: 400)
        for i in 1...steps {
            let t = Double(i) / Double(steps)
            let x = start.x + (target.x - start.x) * t
            let y = start.y + (target.y - start.y) * t
            if let ev = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left) {
                ev.post(tap: .cghidEventTap)
            }
            usleep(8000)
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
        for i in 1...12 {
            let t = Double(i) / 12.0
            let p = CGPoint(x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t)
            CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
            usleep(12000)
        }
        CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: end, mouseButton: .left)?.post(tap: .cghidEventTap)
    }

    func scroll(deltaY: Int32) {
        if let ev = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: deltaY, wheel2: 0, wheel3: 0) {
            ev.post(tap: .cghidEventTap)
        }
    }

    func typeText(_ text: String, pressEnter: Bool = false) {
        DispatchQueue.main.sync {
            let pb = NSPasteboard.general
            pb.clearContents()
            pb.setString(text, forType: .string)
        }
        usleep(40000)
        pressHotkey("cmd+v")
        if pressEnter {
            usleep(90000)
            pressHotkey("return")
            usleep(900000)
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
        let aliasMap: [String: [String]] = [
            "微信": ["WeChat", "微信"],
            "wechat": ["WeChat", "微信"],
            "备忘录": ["Notes", "备忘录"],
            "notes": ["Notes", "备忘录"],
            "chrome": ["Google Chrome"],
            "谷歌浏览器": ["Google Chrome"],
            "safari": ["Safari"],
            "访达": ["Finder"],
            "finder": ["Finder"],
            "终端": ["Terminal"],
            "terminal": ["Terminal"],
            "音乐": ["Music", "音乐"],
            "微信读书": ["WeRead", "微信读书"]
        ]
        let lower = rawName.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let candidates = aliasMap[lower] ?? [rawName]

        // 1. Check already-running applications first & activate + unminimize + raise
        for cand in candidates {
            if let running = NSWorkspace.shared.runningApplications.first(where: {
                ($0.localizedName?.lowercased() == cand.lowercased()) ||
                ($0.bundleIdentifier?.lowercased().contains(cand.lowercased()) ?? false)
            }) {
                running.unhide()
                running.activate(options: [.activateAllWindows])
                // Un-minimize and AXRaise all windows of this app
                let axApp = AXUIElementCreateApplication(running.processIdentifier)
                var winsRef: CFTypeRef?
                if AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &winsRef) == .success,
                   let wins = winsRef as? [AXUIElement] {
                    for w in wins {
                        AXUIElementSetAttributeValue(w, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
                        AXUIElementPerformAction(w, kAXRaiseAction as CFString)
                    }
                }
                // Also run `open -a` to trigger applicationShouldHandleReopen (reopens closed WeChat main window!)
                let p = Process()
                p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
                p.arguments = ["-a", running.bundleURL?.path ?? cand]
                try? p.run()
                p.waitUntilExit()
                usleep(300000)
                return ["ok": true, "appName": running.localizedName ?? cand, "summary": "已原生唤起并置顶「\(running.localizedName ?? cand)」"]
            }
        }

        // 2. Not running yet: launch via /usr/bin/open -a
        for cand in candidates {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            p.arguments = ["-a", cand]
            try? p.run()
            p.waitUntilExit()
            if p.terminationStatus == 0 {
                usleep(450000)
                return ["ok": true, "appName": cand, "summary": "已打开「\(cand)」"]
            }
        }
        return ["ok": false, "error": "未在本机找到应用：\(rawName)"]
    }
}
