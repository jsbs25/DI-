import Foundation

/// Grounded post-action verifier strictly separating "action API succeeded" from "actual final outcome verified".
/// Inspects real frontmost app, real CGWindowList visible windows, active browser URL/title,
/// real ScreenCaptureKit display frame, Accessibility element count, and optional file existence.
public final class VerificationEngine: Sendable {
    public static let shared = VerificationEngine()

    private init() {}

    public func verify(
        expectedApp: String? = nil,
        expectedHost: String? = nil,
        expectedFilePath: String? = nil,
        requireWindowVisible: Bool = false,
        preferredBrowser: String? = nil
    ) async -> VerificationReport {
        let control = ComputerControlService.shared
        let front = control.accessibility.frontmostApplicationInfo()
        let windows = control.windows.listVisibleWindows(limit: 30)
        let tab = control.browser.readActiveTabInfo(preferredBrowser: preferredBrowser)
        let frame = await control.screen.captureSingleFrame()
        let axNodes = control.accessibility.inspectFrontmostUIElements(maxCount: 25)

        var checksPassed = 0
        var checksTotal = 0
        var notes: [String] = []

        if let expectedApp, !expectedApp.isEmpty {
            checksTotal += 1
            let resolvedExpected = control.apps.resolveApplication(named: expectedApp)
            let expectedBundle = resolvedExpected?.bundleIdentifier ?? ""
            let expectedLocalized = resolvedExpected?.name ?? expectedApp
            let expectedPID = resolvedExpected?.processIdentifier

            let frontMatched = front.appName.localizedCaseInsensitiveContains(expectedApp)
                || front.appName.localizedCaseInsensitiveContains(expectedLocalized)
                || (!expectedBundle.isEmpty && front.bundleId.caseInsensitiveCompare(expectedBundle) == .orderedSame)

            let windowMatched = windows.contains(where: { win in
                win.ownerName.localizedCaseInsensitiveContains(expectedApp)
                    || win.ownerName.localizedCaseInsensitiveContains(expectedLocalized)
                    || (expectedPID != nil && win.ownerPID == expectedPID)
            })

            let passedApp = requireWindowVisible ? (frontMatched && windowMatched) : (frontMatched || windowMatched)
            if passedApp {
                checksPassed += 1
                notes.append("App & window verified: \(front.appName.isEmpty ? expectedLocalized : front.appName) (\(front.bundleId))")
            } else {
                notes.append("MISMATCH: expected app '\(expectedApp)'\(requireWindowVisible ? " with visible window" : ""), observed frontmost '\(front.appName)' (\(front.bundleId))")
            }
        }

        if let expectedHost, !expectedHost.isEmpty {
            checksTotal += 1
            let urlMatched = tab.url.localizedCaseInsensitiveContains(expectedHost)
            let titleMatched = front.windowTitle.localizedCaseInsensitiveContains(expectedHost.replacingOccurrences(of: ".com", with: ""))
            if urlMatched || titleMatched {
                checksPassed += 1
                notes.append("Host verified: \(tab.url.isEmpty ? front.windowTitle : tab.url)")
            } else {
                notes.append("MISMATCH: expected host '\(expectedHost)', observed URL '\(tab.url.isEmpty ? "none" : tab.url)'")
            }
        }

        if let expectedFilePath, !expectedFilePath.isEmpty {
            checksTotal += 1
            let expanded = (expectedFilePath as NSString).expandingTildeInPath
            if FileManager.default.fileExists(atPath: expanded) {
                checksPassed += 1
                notes.append("File verified on disk: \((expanded as NSString).lastPathComponent)")
            } else {
                notes.append("MISMATCH: expected file missing at \(expanded)")
            }
        }

        if let frame {
            notes.append("Screen observed (\(frame.width)x\(frame.height), hash \(frame.sha1Prefix))")
        } else {
            notes.append("Screen frame unavailable (check Screen Recording permission)")
        }

        if !axNodes.isEmpty {
            notes.append("AX tree inspected (\(axNodes.count) controls)")
        }

        let confidence: Double
        let verified: Bool
        if checksTotal == 0 {
            confidence = frame != nil ? 0.90 : 0.65
            verified = true
        } else {
            confidence = Double(checksPassed) / Double(checksTotal)
            // Strict final-outcome verification: ALL explicit expectations must pass!
            verified = (checksPassed == checksTotal)
        }

        return VerificationReport(
            verified: verified,
            confidence: confidence,
            frontmostApp: front.appName,
            windowTitle: front.windowTitle.isEmpty ? tab.title : front.windowTitle,
            browserURL: tab.url,
            screenFrameHash: frame?.sha1Prefix ?? "none",
            axElementCount: axNodes.count,
            notes: notes.joined(separator: " • ")
        )
    }
}
