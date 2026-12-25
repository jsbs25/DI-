import Foundation
import AppKit
import ApplicationServices

/// macOS Accessibility (AXUIElement) inspection & semantic interaction service.
/// Never bypasses macOS Accessibility trust requirements.
public final class AccessibilityService: @unchecked Sendable {
    public static let shared = AccessibilityService()

    private init() {}

    public func isTrusted(prompt: Bool = false) -> Bool {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        return AXIsProcessTrustedWithOptions([key: prompt] as CFDictionary)
    }

    public func frontmostApplicationInfo() -> (appName: String, bundleId: String, windowTitle: String) {
        guard let front = NSWorkspace.shared.frontmostApplication else {
            return ("", "", "")
        }
        let appName = front.localizedName ?? ""
        let bundleId = front.bundleIdentifier ?? ""
        var title = ""

        if isTrusted(prompt: false) {
            let axApp = AXUIElementCreateApplication(front.processIdentifier)
            var focusedWin: CFTypeRef?
            if AXUIElementCopyAttributeValue(axApp, kAXFocusedWindowAttribute as CFString, &focusedWin) == .success,
               let win = focusedWin {
                var titleRef: CFTypeRef?
                if AXUIElementCopyAttributeValue(win as! AXUIElement, kAXTitleAttribute as CFString, &titleRef) == .success,
                   let t = titleRef as? String {
                    title = t
                }
            }
        }
        return (appName, bundleId, title)
    }

    public func inspectFrontmostUIElements(maxCount: Int = 40) -> [AXNodeDescriptor] {
        guard isTrusted(prompt: false),
              let front = NSWorkspace.shared.frontmostApplication else {
            return []
        }

        let bounds = NSScreen.main?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
        let axApp = AXUIElementCreateApplication(front.processIdentifier)
        var focusedWin: CFTypeRef?
        guard AXUIElementCopyAttributeValue(axApp, kAXFocusedWindowAttribute as CFString, &focusedWin) == .success,
              let root = focusedWin else {
            return []
        }

        let allowedRoles: Set<String> = [
            "AXButton", "AXTextField", "AXTextArea", "AXStaticText", "AXMenuItem",
            "AXLink", "AXRow", "AXCell", "AXCheckBox", "AXPopUpButton", "AXSearchField", "AXWebArea"
        ]

        var results: [AXNodeDescriptor] = []
        var queue: [(AXUIElement, Int)] = [(root as! AXUIElement, 0)]
        var visited = 0

        while !queue.isEmpty && results.count < maxCount && visited < 220 {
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

            if !label.isEmpty && allowedRoles.contains(role) {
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
                        let cx = Double(pt.x + sz.width * 0.5)
                        let cy = Double(pt.y + sz.height * 0.5)
                        let xPct = (max(0, min(Double(bounds.width), cx)) / max(1, Double(bounds.width)) * 1000).rounded() / 10.0
                        let yPct = (max(0, min(Double(bounds.height), cy)) / max(1, Double(bounds.height)) * 1000).rounded() / 10.0
                        results.append(AXNodeDescriptor(
                            role: role,
                            label: String(label.prefix(80)),
                            xPercent: xPct,
                            yPercent: yPct,
                            width: Double(sz.width),
                            height: Double(sz.height)
                        ))
                    }
                }
            }

            if depth < 7 {
                var childrenRef: CFTypeRef?
                if AXUIElementCopyAttributeValue(elem, kAXChildrenAttribute as CFString, &childrenRef) == .success,
                   let children = childrenRef as? [AXUIElement] {
                    for child in children.prefix(28) {
                        queue.append((child, depth + 1))
                    }
                }
            }
        }
        return results
    }

    @discardableResult
    public func pressElement(matching query: String) -> (ok: Bool, summary: String) {
        guard isTrusted(prompt: false),
              let front = NSWorkspace.shared.frontmostApplication else {
            return (false, "Accessibility permission required to press UI elements")
        }
        let targetLower = query.lowercased()
        let axApp = AXUIElementCreateApplication(front.processIdentifier)
        var focusedWin: CFTypeRef?
        guard AXUIElementCopyAttributeValue(axApp, kAXFocusedWindowAttribute as CFString, &focusedWin) == .success,
              let root = focusedWin else {
            return (false, "No focused window found")
        }

        var queue: [(AXUIElement, Int)] = [(root as! AXUIElement, 0)]
        var visited = 0
        while !queue.isEmpty && visited < 240 {
            let (elem, depth) = queue.removeFirst()
            visited += 1

            var titleRef: CFTypeRef?
            AXUIElementCopyAttributeValue(elem, kAXTitleAttribute as CFString, &titleRef)
            var descRef: CFTypeRef?
            AXUIElementCopyAttributeValue(elem, kAXDescriptionAttribute as CFString, &descRef)
            let label = [titleRef as? String, descRef as? String]
                .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
                .first { !$0.isEmpty } ?? ""

            if !label.isEmpty && label.lowercased().contains(targetLower) {
                if AXUIElementPerformAction(elem, kAXPressAction as CFString) == .success {
                    return (true, "Pressed AX element '\(label)'")
                }
            }

            if depth < 7 {
                var childrenRef: CFTypeRef?
                if AXUIElementCopyAttributeValue(elem, kAXChildrenAttribute as CFString, &childrenRef) == .success,
                   let children = childrenRef as? [AXUIElement] {
                    for c in children.prefix(28) { queue.append((c, depth + 1)) }
                }
            }
        }
        return (false, "No AX element matching '\(query)'")
    }
}
