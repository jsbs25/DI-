import Foundation
import AppKit
import CoreGraphics
import ApplicationServices

/// Discovers on-screen macOS windows via CoreGraphics CGWindowList and raises/focuses windows via AppKit & AXUIElement.
public final class WindowManagementService: @unchecked Sendable {
    public static let shared = WindowManagementService()

    private init() {}

    public func listVisibleWindows(limit: Int = 30) -> [WindowDescriptor] {
        guard let infoList = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            return []
        }

        var descriptors: [WindowDescriptor] = []
        for entry in infoList {
            let layer = (entry[kCGWindowLayer as String] as? Int) ?? 0
            guard layer == 0 else { continue }

            let owner = (entry[kCGWindowOwnerName as String] as? String) ?? ""
            guard !owner.isEmpty else { continue }
            let pid = (entry[kCGWindowOwnerPID as String] as? Int32) ?? 0
            let winId = (entry[kCGWindowNumber as String] as? Int) ?? 0
            let title = (entry[kCGWindowName as String] as? String) ?? ""
            var bounds = CGRect.zero
            if let dict = entry[kCGWindowBounds as String] as? NSDictionary {
                CGRectMakeWithDictionaryRepresentation(dict, &bounds)
            }
            guard bounds.width >= 80, bounds.height >= 60 else { continue }

            descriptors.append(WindowDescriptor(
                id: winId,
                ownerName: owner,
                ownerPID: pid,
                title: title,
                bounds: bounds,
                layer: layer
            ))
            if descriptors.count >= limit { break }
        }
        return descriptors
    }

    @discardableResult
    public func focusWindow(ownerName: String, titleContains: String? = nil) -> (ok: Bool, summary: String) {
        let lowerOwner = ownerName.lowercased()
        let resolvedBundle = ApplicationDiscoveryService.shared.resolveApplication(named: ownerName)?.bundleIdentifier.lowercased() ?? ""
        guard let running = NSWorkspace.shared.runningApplications.first(where: {
            ($0.localizedName ?? "").lowercased().contains(lowerOwner) ||
            ($0.bundleIdentifier ?? "").lowercased().contains(lowerOwner) ||
            (!resolvedBundle.isEmpty && ($0.bundleIdentifier ?? "").lowercased() == resolvedBundle)
        }) else {
            return (false, "Running application not found: \(ownerName)")
        }

        running.activate(options: [.activateAllWindows])

        if AXIsProcessTrusted() {
            let axApp = AXUIElementCreateApplication(running.processIdentifier)
            var windowsRef: CFTypeRef?
            if AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &windowsRef) == .success,
               let windows = windowsRef as? [AXUIElement] {
                for win in windows {
                    var titleRef: CFTypeRef?
                    AXUIElementCopyAttributeValue(win, kAXTitleAttribute as CFString, &titleRef)
                    let title = (titleRef as? String) ?? ""
                    if let filter = titleContains, !filter.isEmpty {
                        if title.localizedCaseInsensitiveContains(filter) {
                            AXUIElementPerformAction(win, kAXRaiseAction as CFString)
                            return (true, "Focused window '\(title)' in \(running.localizedName ?? ownerName)")
                        }
                    } else {
                        AXUIElementPerformAction(win, kAXRaiseAction as CFString)
                        return (true, "Focused front window in \(running.localizedName ?? ownerName)")
                    }
                }
            }
        }

        return (true, "Activated \(running.localizedName ?? ownerName)")
    }
}
