import Foundation
import AppKit
import CoreGraphics
import ApplicationServices

// MARK: - Phase 6B: Unified Global Desktop Control Runtime (CoreGraphics + AX + ScreenCaptureKit + Governance)

public struct DesktopDisplayInfo: Identifiable, Codable, Sendable {
    public let id: Int
    public let name: String
    public let frameX: Double
    public let frameY: Double
    public let width: Double
    public let height: Double
    public let backingScaleFactor: Double
    public let isPrimary: Bool

    public var frame: CGRect {
        CGRect(x: frameX, y: frameY, width: width, height: height)
    }

    public init(id: Int, name: String, frame: CGRect, backingScaleFactor: Double, isPrimary: Bool) {
        self.id = id
        self.name = name
        self.frameX = frame.origin.x
        self.frameY = frame.origin.y
        self.width = frame.size.width
        self.height = frame.size.height
        self.backingScaleFactor = backingScaleFactor
        self.isPrimary = isPrimary
    }
}

public struct DesktopObservationSnapshot: Codable, Sendable {
    public let timestamp: Date
    public let frontmostAppName: String
    public let frontmostBundleId: String
    public let activeWindowTitle: String
    public let browserURL: String
    public let axElementCount: Int
    public let screenFrameHash: String
    public let screenCaptureAvailable: Bool
    public let accessibilityTrusted: Bool
    public let captureLatencyMs: Int

    public init(
        timestamp: Date = Date(),
        frontmostAppName: String,
        frontmostBundleId: String,
        activeWindowTitle: String,
        browserURL: String,
        axElementCount: Int,
        screenFrameHash: String,
        screenCaptureAvailable: Bool,
        accessibilityTrusted: Bool,
        captureLatencyMs: Int
    ) {
        self.timestamp = timestamp
        self.frontmostAppName = frontmostAppName
        self.frontmostBundleId = frontmostBundleId
        self.activeWindowTitle = activeWindowTitle
        self.browserURL = browserURL
        self.axElementCount = axElementCount
        self.screenFrameHash = screenFrameHash
        self.screenCaptureAvailable = screenCaptureAvailable
        self.accessibilityTrusted = accessibilityTrusted
        self.captureLatencyMs = captureLatencyMs
    }
}

public enum DesktopRuntimePhase: String, Codable, Sendable {
    case idle
    case observing
    case understanding
    case targeting
    case executing
    case verifying
    case completed
    case blocked
    case failed
}

public struct DesktopRuntimeEvent: Sendable {
    public let phase: DesktopRuntimePhase
    public let actionName: String
    public let targetApp: String
    public let detail: String
    public let timestamp: Date

    public init(phase: DesktopRuntimePhase, actionName: String, targetApp: String, detail: String, timestamp: Date = Date()) {
        self.phase = phase
        self.actionName = actionName
        self.targetApp = targetApp
        self.detail = detail
        self.timestamp = timestamp
    }
}

public enum DesktopActionKind: Sendable {
    case movePointer(CGPoint)
    case click(CGPoint, doubleClick: Bool = false, rightClick: Bool = false)
    case dragAndDrop(from: CGPoint, to: CGPoint)
    case selectText(from: CGPoint, to: CGPoint)
    case scroll(deltaY: Int32, deltaX: Int32 = 0, at: CGPoint? = nil)
    case typeText(String, pressEnter: Bool = false)
    case pressShortcut(String)
    case focusApplication(String)
    case openURL(String, browser: String? = nil)
    case clickAXElement(labelContains: String, role: String? = nil)
}

public struct DesktopActionVerification: Codable, Sendable {
    public let actionName: String
    public let executed: Bool
    public let verified: Bool
    public let blockedByPermission: Bool
    public let blockedByGovernance: Bool
    public let stateChanged: Bool
    public let latencyMs: Int
    public let preFrontmostApp: String
    public let postFrontmostApp: String
    public let preFrameHash: String
    public let postFrameHash: String
    public let summary: String

    public init(
        actionName: String,
        executed: Bool,
        verified: Bool,
        blockedByPermission: Bool = false,
        blockedByGovernance: Bool = false,
        stateChanged: Bool = false,
        latencyMs: Int,
        preFrontmostApp: String,
        postFrontmostApp: String,
        preFrameHash: String,
        postFrameHash: String,
        summary: String
    ) {
        self.actionName = actionName
        self.executed = executed
        self.verified = verified
        self.blockedByPermission = blockedByPermission
        self.blockedByGovernance = blockedByGovernance
        self.stateChanged = stateChanged
        self.latencyMs = latencyMs
        self.preFrontmostApp = preFrontmostApp
        self.postFrontmostApp = postFrontmostApp
        self.preFrameHash = preFrameHash
        self.postFrameHash = postFrameHash
        self.summary = summary
    }
}

public struct YouTubeQualityReport: Codable, Sendable {
    public let requestedResolution: String
    public let availableResolutions: [String]
    public let selectedResolution: String
    public let observedPlaybackQuality: String
    public let fullscreenVerified: Bool
    public let playbackActive: Bool
    public let adStatus: String
    public let limitationReason: String?

    public init(
        requestedResolution: String,
        availableResolutions: [String],
        selectedResolution: String,
        observedPlaybackQuality: String,
        fullscreenVerified: Bool,
        playbackActive: Bool,
        adStatus: String,
        limitationReason: String?
    ) {
        self.requestedResolution = requestedResolution
        self.availableResolutions = availableResolutions
        self.selectedResolution = selectedResolution
        self.observedPlaybackQuality = observedPlaybackQuality
        self.fullscreenVerified = fullscreenVerified
        self.playbackActive = playbackActive
        self.adStatus = adStatus
        self.limitationReason = limitationReason
    }
}

public struct YouTubeWorkflowStageResult: Codable, Sendable {
    public let stage: String
    public let status: String // "PASS" | "FAIL" | "BLOCKED" | "PARTIAL"
    public let detail: String
    public let durationMs: Int

    public init(stage: String, status: String, detail: String, durationMs: Int) {
        self.stage = stage
        self.status = status
        self.detail = detail
        self.durationMs = durationMs
    }
}

public struct YouTube8KWorkflowReport: Codable, Sendable {
    public let browserUsed: String
    public let selectedTitle: String
    public let selectedURL: String
    public let stages: [YouTubeWorkflowStageResult]
    public let qualityReport: YouTubeQualityReport
    public let overallStatus: String

    public init(
        browserUsed: String,
        selectedTitle: String,
        selectedURL: String,
        stages: [YouTubeWorkflowStageResult],
        qualityReport: YouTubeQualityReport,
        overallStatus: String
    ) {
        self.browserUsed = browserUsed
        self.selectedTitle = selectedTitle
        self.selectedURL = selectedURL
        self.stages = stages
        self.qualityReport = qualityReport
        self.overallStatus = overallStatus
    }
}

/// Global macOS Desktop Control Runtime shared by ALL JARVIS entry points, agents, tools, and skills.
/// Enforces OBSERVE -> UNDERSTAND -> TARGET -> MOVE -> INTERACT -> OBSERVE -> VERIFY with real CoreGraphics,
/// Accessibility, ScreenCaptureKit, multi-monitor coordinates, governance, and user-takeover protection.
public final class JarvisDesktopControlRuntime: @unchecked Sendable {
    public static let shared = JarvisDesktopControlRuntime()

    private let lock = NSLock()
    private var _eventListener: (@Sendable (DesktopRuntimeEvent) -> Void)?
    private var _lastObservation: DesktopObservationSnapshot?
    private var _actionMetricsMs: [Int] = []

    public var onRuntimeEvent: (@Sendable (DesktopRuntimeEvent) -> Void)? {
        get { lock.withLock { _eventListener } }
        set { lock.withLock { _eventListener = newValue } }
    }

    public var lastObservation: DesktopObservationSnapshot? {
        lock.withLock { _lastObservation }
    }

    public var averageActionLatencyMs: Int {
        lock.withLock {
            guard !_actionMetricsMs.isEmpty else { return 0 }
            return _actionMetricsMs.reduce(0, +) / _actionMetricsMs.count
        }
    }

    private init() {}

    private func emit(_ phase: DesktopRuntimePhase, action: String, app: String = "", detail: String) {
        let ev = DesktopRuntimeEvent(phase: phase, actionName: action, targetApp: app, detail: detail)
        onRuntimeEvent?(ev)
    }

    // MARK: - Multi-Monitor Discovery & Coordinate Mapping

    public func displays() -> [DesktopDisplayInfo] {
        let screens = NSScreen.screens
        guard !screens.isEmpty else {
            return [DesktopDisplayInfo(id: 0, name: "Primary Display", frame: CGRect(x: 0, y: 0, width: 1440, height: 900), backingScaleFactor: 2.0, isPrimary: true)]
        }
        return screens.enumerated().map { idx, screen in
            DesktopDisplayInfo(
                id: idx,
                name: screen.localizedName,
                frame: screen.frame,
                backingScaleFactor: Double(screen.backingScaleFactor),
                isPrimary: idx == 0
            )
        }
    }

    /// Converts normalized (0...1, 0...1) coordinates on a specific display into global CoreGraphics screen coordinates.
    public func globalPoint(normalizedX: Double, normalizedY: Double, displayIndex: Int = 0) -> CGPoint {
        let all = displays()
        let chosen = all.indices.contains(displayIndex) ? all[displayIndex] : all[0]
        let cx = max(0.0, min(1.0, normalizedX))
        let cy = max(0.0, min(1.0, normalizedY))
        return CGPoint(
            x: chosen.frameX + chosen.width * cx,
            y: chosen.frameY + chosen.height * cy
        )
    }

    public func clampToDisplays(_ point: CGPoint) -> CGPoint {
        let all = displays()
        for d in all where d.frame.contains(point) {
            return point
        }
        let primary = all[0].frame
        return CGPoint(
            x: max(primary.minX + 1, min(primary.maxX - 1, point.x)),
            y: max(primary.minY + 1, min(primary.maxY - 1, point.y))
        )
    }

    // MARK: - Live Desktop Observation (OBSERVE)

    /// Queries WindowServer live via AXUIElementCreateSystemWide (avoiding stale NSWorkspace RunLoop cache in async/CLI contexts).
    public func liveFrontmostApplication() -> (name: String, bundleId: String) {
        let sysWide = AXUIElementCreateSystemWide()
        var focusedRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(sysWide, kAXFocusedApplicationAttribute as CFString, &focusedRef) == .success,
           let axApp = focusedRef {
            var pid: pid_t = 0
            if AXUIElementGetPid(axApp as! AXUIElement, &pid) == .success, pid > 0,
               let running = NSRunningApplication(processIdentifier: pid) {
                return (running.localizedName ?? "Unknown", running.bundleIdentifier ?? "")
            }
        }
        let front = NSWorkspace.shared.frontmostApplication
        return (front?.localizedName ?? "Unknown", front?.bundleIdentifier ?? "")
    }

    public func observeDesktop(captureScreen: Bool = true) async -> DesktopObservationSnapshot {
        let start = Date()
        let liveFront = liveFrontmostApplication()
        let appName = liveFront.name
        let bundleId = liveFront.bundleId
        emit(.observing, action: "observe_desktop", app: appName, detail: "Observing \(appName)")

        let axTrusted = AccessibilityService.shared.isTrusted(prompt: false)
        let axNodes = axTrusted ? AccessibilityService.shared.inspectFrontmostUIElements(maxCount: 40) : []
        let windows = WindowManagementService.shared.listVisibleWindows(limit: 12)
        let matchingWin = windows.first { $0.ownerName.caseInsensitiveCompare(appName) == .orderedSame }
        let activeWinTitle = matchingWin?.title ?? windows.first?.title ?? ""

        var browserURL = ""
        if appName == "Safari" || appName == "Google Chrome" {
            browserURL = BrowserControlService.shared.readActiveTabInfo(preferredBrowser: appName).url
        }

        var frameHash = "no-frame"
        var screenOK = false
        if captureScreen && CGPreflightScreenCaptureAccess() {
            if let frame = await ScreenObservationService.shared.captureSingleFrame() {
                frameHash = frame.sha1Prefix
                screenOK = true
            }
        }

        let latency = Int(Date().timeIntervalSince(start) * 1000)
        let snap = DesktopObservationSnapshot(
            frontmostAppName: appName,
            frontmostBundleId: bundleId,
            activeWindowTitle: activeWinTitle,
            browserURL: browserURL,
            axElementCount: axNodes.count,
            screenFrameHash: frameHash,
            screenCaptureAvailable: screenOK,
            accessibilityTrusted: axTrusted,
            captureLatencyMs: latency
        )
        lock.withLock { _lastObservation = snap }
        return snap
    }

    // MARK: - Closed-Loop Human-Like Desktop Interaction
    // OBSERVE -> UNDERSTAND -> TARGET -> MOVE -> INTERACT -> OBSERVE -> VERIFY

    public func executeClosedLoop(
        _ action: DesktopActionKind,
        expectedApp: String? = nil,
        expectedURLSubstring: String? = nil,
        entryPoint: String = "desktop-runtime",
        taskId: String = ""
    ) async -> DesktopActionVerification {
        let started = Date()
        let actionLabel = describe(action)

        // 1. Governance & Emergency Stop Check
        let govDecision = await MainActor.run {
            ExecutionGovernanceEngine.shared.evaluate(
                actionName: actionLabel,
                category: governanceCategory(for: action),
                taskId: taskId,
                entryPoint: entryPoint
            )
        }
        if govDecision.decision != .allow {
            emit(.blocked, action: actionLabel, detail: govDecision.reason)
            return DesktopActionVerification(
                actionName: actionLabel,
                executed: false,
                verified: false,
                blockedByGovernance: true,
                latencyMs: Int(Date().timeIntervalSince(started) * 1000),
                preFrontmostApp: NSWorkspace.shared.frontmostApplication?.localizedName ?? "",
                postFrontmostApp: NSWorkspace.shared.frontmostApplication?.localizedName ?? "",
                preFrameHash: "blocked",
                postFrameHash: "blocked",
                summary: "Blocked by governance (\(govDecision.autonomyLevel.rawValue)): \(govDecision.reason)"
            )
        }

        // 2. Check User Takeover (Physical Mouse / Double-Esc)
        let takeover = ComputerControlService.shared.checkTakeoverStatus()
        if takeover.triggered {
            emit(.blocked, action: actionLabel, detail: takeover.reason ?? "User takeover active")
            return DesktopActionVerification(
                actionName: actionLabel,
                executed: false,
                verified: false,
                latencyMs: Int(Date().timeIntervalSince(started) * 1000),
                preFrontmostApp: "",
                postFrontmostApp: "",
                preFrameHash: "takeover",
                postFrameHash: "takeover",
                summary: "Paused for user takeover: \(takeover.reason ?? "user control")"
            )
        }

        // 3. OBSERVE (Pre-Action)
        let pre = await observeDesktop(captureScreen: true)

        // 4. Permission Gate for HID Input Actions
        if requiresAccessibility(action) && !pre.accessibilityTrusted {
            emit(.blocked, action: actionLabel, app: pre.frontmostAppName, detail: "Accessibility TCC permission required")
            return DesktopActionVerification(
                actionName: actionLabel,
                executed: false,
                verified: false,
                blockedByPermission: true,
                latencyMs: Int(Date().timeIntervalSince(started) * 1000),
                preFrontmostApp: pre.frontmostAppName,
                postFrontmostApp: pre.frontmostAppName,
                preFrameHash: pre.screenFrameHash,
                postFrameHash: pre.screenFrameHash,
                summary: "BLOCKED: macOS Accessibility permission is not granted for \(actionLabel). Open System Settings → Privacy & Security → Accessibility."
            )
        }

        // 5. TARGET -> MOVE -> INTERACT
        emit(.executing, action: actionLabel, app: expectedApp ?? pre.frontmostAppName, detail: "Executing \(actionLabel)")
        var executed = false
        var execNote = ""

        switch action {
        case .movePointer(let pt):
            let clamped = clampToDisplays(pt)
            MouseControlService.shared.moveSmoothly(to: clamped)
            executed = true
            execNote = "Moved pointer to (\(Int(clamped.x)), \(Int(clamped.y)))"

        case .click(let pt, let dbl, let right):
            let clamped = clampToDisplays(pt)
            MouseControlService.shared.click(at: clamped, doubleClick: dbl, rightClick: right)
            executed = true
            execNote = "\(right ? "Right-clicked" : (dbl ? "Double-clicked" : "Clicked")) (\(Int(clamped.x)), \(Int(clamped.y)))"

        case .dragAndDrop(let from, let to):
            let f = clampToDisplays(from)
            let t = clampToDisplays(to)
            MouseControlService.shared.drag(from: f, to: t)
            executed = true
            execNote = "Dragged (\(Int(f.x)),\(Int(f.y))) -> (\(Int(t.x)),\(Int(t.y)))"

        case .selectText(let from, let to):
            let f = clampToDisplays(from)
            let t = clampToDisplays(to)
            MouseControlService.shared.drag(from: f, to: t)
            executed = true
            execNote = "Selected text region (\(Int(f.x)),\(Int(f.y))) -> (\(Int(t.x)),\(Int(t.y)))"

        case .scroll(let dy, let dx, let at):
            let gate = UnifiedComputerControlKernel.shared.preflightControlGate(action: "desktop_scroll(dy:\(dy),dx:\(dx))")
            guard gate.allowed else {
                executed = false
                execNote = gate.reason
                break
            }
            if let pt = at {
                MouseControlService.shared.moveSmoothly(to: clampToDisplays(pt), steps: 6)
            }
            CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0)?.post(tap: .cghidEventTap)
            executed = true
            execNote = "Scrolled (dy=\(dy), dx=\(dx))"

        case .typeText(let text, let pressEnter):
            KeyboardControlService.shared.typeText(text, pressEnter: pressEnter)
            executed = true
            execNote = "Typed \(text.count) chars\(pressEnter ? " + Enter" : "")"

        case .pressShortcut(let combo):
            executed = KeyboardControlService.shared.pressHotkey(combo)
            execNote = executed ? "Pressed shortcut \(combo)" : "Unknown shortcut \(combo)"

        case .focusApplication(let appName):
            // On macOS 14+, cooperative activation ignores NSRunningApplication.activate() from non-frontmost processes.
            // Always invoke LaunchServices (`open -b` via launchOrActivate) first so WindowServer actually switches frontmost focus,
            // then raise the front window via AX/WindowManagementService.
            let launched = ApplicationDiscoveryService.shared.launchOrActivate(appName: appName)
            let focused = WindowManagementService.shared.focusWindow(ownerName: appName)
            executed = launched.ok || focused.ok
            execNote = launched.ok ? launched.summary : focused.summary

        case .openURL(let url, let browser):
            let res = BrowserControlService.shared.openURL(url, preferredBrowser: browser)
            executed = res.ok
            execNote = "\(res.browserUsed): \(res.summary)"

        case .clickAXElement(let labelContains, let role):
            let nodes = AccessibilityService.shared.inspectFrontmostUIElements(maxCount: 80)
            if let match = nodes.first(where: { node in
                let labelHit = node.label.localizedCaseInsensitiveContains(labelContains)
                let roleHit = role == nil || node.role.localizedCaseInsensitiveContains(role!)
                return labelHit && roleHit
            }) {
                let pt = globalPoint(normalizedX: match.xPercent / 100.0, normalizedY: match.yPercent / 100.0)
                MouseControlService.shared.click(at: pt)
                executed = true
                execNote = "Clicked AX element '\(match.label)' (\(match.role)) at (\(Int(pt.x)),\(Int(pt.y)))"
            } else {
                executed = false
                execNote = "AX element matching '\(labelContains)' not found in \(pre.frontmostAppName)"
            }
        }

        // Post-action settle: for app activation/cold launch, poll live WindowServer focus (up to 1.8s)
        if case .focusApplication(let targetAppName) = action {
            let expectedBundle = ApplicationDiscoveryService.shared.resolveApplication(named: expectedApp ?? targetAppName)?.bundleIdentifier ?? ""
            let matchKey = (expectedApp ?? targetAppName)
            for _ in 0..<15 {
                let liveFront = liveFrontmostApplication()
                let fName = liveFront.name
                let fBundle = liveFront.bundleId
                let matched = fName.localizedCaseInsensitiveContains(matchKey)
                    || (!expectedBundle.isEmpty && fBundle.caseInsensitiveCompare(expectedBundle) == .orderedSame)
                    || (!fBundle.isEmpty && fBundle.localizedCaseInsensitiveContains(matchKey))
                if matched { break }
                try? await Task.sleep(nanoseconds: 120_000_000)
            }
        } else {
            try? await Task.sleep(nanoseconds: 180_000_000)
        }

        // 6. OBSERVE & VERIFY (Post-Action)
        emit(.verifying, action: actionLabel, app: expectedApp ?? pre.frontmostAppName, detail: "Verifying \(actionLabel)")
        let post = await observeDesktop(captureScreen: true)

        let frameChanged = pre.screenCaptureAvailable && post.screenCaptureAvailable && (pre.screenFrameHash != post.screenFrameHash)
        let appChanged = pre.frontmostAppName != post.frontmostAppName
        let winChanged = pre.activeWindowTitle != post.activeWindowTitle
        let urlChanged = !post.browserURL.isEmpty && (pre.browserURL != post.browserURL)
        let stateChanged = frameChanged || appChanged || winChanged || urlChanged

        var verified = executed
        if let expApp = expectedApp, !expApp.isEmpty {
            let nameMatch = post.frontmostAppName.localizedCaseInsensitiveContains(expApp)
            let resolvedBundle = ApplicationDiscoveryService.shared.resolveApplication(named: expApp)?.bundleIdentifier ?? ""
            let bundleMatch = !resolvedBundle.isEmpty && post.frontmostBundleId.caseInsensitiveCompare(resolvedBundle) == .orderedSame
            let bundleSubMatch = !post.frontmostBundleId.isEmpty && post.frontmostBundleId.localizedCaseInsensitiveContains(expApp)
            verified = verified && (nameMatch || bundleMatch || bundleSubMatch)
        }
        if let expURL = expectedURLSubstring, !expURL.isEmpty {
            verified = verified && post.browserURL.localizedCaseInsensitiveContains(expURL)
        }

        let latencyMs = Int(Date().timeIntervalSince(started) * 1000)
        lock.withLock {
            _actionMetricsMs.append(latencyMs)
            if _actionMetricsMs.count > 200 { _actionMetricsMs.removeFirst() }
        }

        emit(verified ? .completed : .failed, action: actionLabel, app: post.frontmostAppName, detail: execNote)
        return DesktopActionVerification(
            actionName: actionLabel,
            executed: executed,
            verified: verified,
            stateChanged: stateChanged,
            latencyMs: latencyMs,
            preFrontmostApp: pre.frontmostAppName,
            postFrontmostApp: post.frontmostAppName,
            preFrameHash: pre.screenFrameHash,
            postFrameHash: post.screenFrameHash,
            summary: "\(execNote) | frontmost=\(post.frontmostAppName) | stateChanged=\(stateChanged)"
        )
    }

    // MARK: - Part 5: Real YouTube 8K End-to-End Control Workflow (Built on Global Desktop Runtime)

    /// Executes the full YouTube 8K workflow through JarvisDesktopControlRuntime:
    /// Browser launch -> YouTube search -> 8K candidate selection -> Legitimate Skip-Ad inspection ->
    /// Highest available quality menu inspection -> Fullscreen & playback verification.
    public func runYouTube8KWorkflow(
        query: String = "8K HDR nature",
        preferredBrowser: String? = nil,
        entryPoint: String = "desktop-runtime",
        taskId: String = ""
    ) async -> YouTube8KWorkflowReport {
        var stages: [YouTubeWorkflowStageResult] = []
        let browser = BrowserControlService.shared.preferredBrowser(override: preferredBrowser)

        // Stage 1: Open & focus browser
        let s1Start = Date()
        let focusRes = await executeClosedLoop(.focusApplication(browser), expectedApp: browser, entryPoint: entryPoint, taskId: taskId)
        stages.append(YouTubeWorkflowStageResult(
            stage: "1. Open & Focus Browser",
            status: focusRes.blockedByGovernance ? "BLOCKED" : (focusRes.executed ? "PASS" : "FAIL"),
            detail: focusRes.summary,
            durationMs: Int(Date().timeIntervalSince(s1Start) * 1000)
        ))

        // Stage 2: Search YouTube catalog / navigate
        let s2Start = Date()
        _ = await BrowserControlService.shared.searchYouTubeCatalog(query: query)
        let chosen = BrowserControlService.shared.selectVideo(index: 1, preferHighQuality: true)
        let targetURL = chosen?.url ?? "https://www.youtube.com/results?search_query=\(query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "8K")"
        let targetTitle = chosen?.title ?? query
        stages.append(YouTubeWorkflowStageResult(
            stage: "2. Search & Select 8K Video",
            status: chosen != nil ? "PASS" : "PARTIAL",
            detail: chosen != nil ? "Selected [\(chosen!.qualityHint)] \(chosen!.title) (\(chosen!.url))" : "Catalog search offline/unavailable; prepared direct search URL \(targetURL)",
            durationMs: Int(Date().timeIntervalSince(s2Start) * 1000)
        ))

        // Stage 3: Navigate browser to selected video
        let s3Start = Date()
        let navRes = await executeClosedLoop(.openURL(targetURL, browser: browser), expectedURLSubstring: "youtube.com", entryPoint: entryPoint, taskId: taskId)
        stages.append(YouTubeWorkflowStageResult(
            stage: "3. Open YouTube Video",
            status: navRes.executed ? (navRes.verified ? "PASS" : "PARTIAL") : "FAIL",
            detail: navRes.summary,
            durationMs: Int(Date().timeIntervalSince(s3Start) * 1000)
        ))

        // Stage 4: Legitimate Official Skip-Ad Inspection (Never bypasses restrictions)
        let s4Start = Date()
        let adCheck = inspectAndHandleYouTubeAd(browser: browser)
        stages.append(YouTubeWorkflowStageResult(
            stage: "4. Official Skip-Ad Check",
            status: adCheck.status,
            detail: adCheck.detail,
            durationMs: Int(Date().timeIntervalSince(s4Start) * 1000)
        ))

        // Stage 5: Inspect Quality Menu & Select Highest Available Resolution
        let s5Start = Date()
        let qCheck = selectHighestAvailableYouTubeQuality(browser: browser)
        stages.append(YouTubeWorkflowStageResult(
            stage: "5. Highest Quality Selection",
            status: qCheck.status,
            detail: qCheck.detail,
            durationMs: Int(Date().timeIntervalSince(s5Start) * 1000)
        ))

        // Stage 6: Enter Fullscreen & Independently Verify Playback State
        let s6Start = Date()
        let fsRes = BrowserControlService.shared.enterVideoFullscreen(browser: browser)
        let pbVerify = verifyYouTubePlaybackAndFullscreen(browser: browser)
        stages.append(YouTubeWorkflowStageResult(
            stage: "6. Fullscreen & Playback Verification",
            status: pbVerify.fullscreen && pbVerify.playing ? "PASS" : (fsRes.ok ? "PARTIAL" : "BLOCKED"),
            detail: "method=\(fsRes.method), fullscreen=\(pbVerify.fullscreen), playing=\(pbVerify.playing), quality=\(pbVerify.quality)",
            durationMs: Int(Date().timeIntervalSince(s6Start) * 1000)
        ))

        let qualityReport = YouTubeQualityReport(
            requestedResolution: "4320p (8K)",
            availableResolutions: qCheck.available,
            selectedResolution: qCheck.selected,
            observedPlaybackQuality: pbVerify.quality,
            fullscreenVerified: pbVerify.fullscreen,
            playbackActive: pbVerify.playing,
            adStatus: adCheck.detail,
            limitationReason: pbVerify.limitation
        )

        let allPass = stages.allSatisfy { $0.status == "PASS" }
        let anyBlocked = stages.contains { $0.status == "BLOCKED" }
        let overall = allPass ? "PASS" : (anyBlocked ? "BLOCKED" : "PARTIAL")

        return YouTube8KWorkflowReport(
            browserUsed: browser,
            selectedTitle: targetTitle,
            selectedURL: targetURL,
            stages: stages,
            qualityReport: qualityReport,
            overallStatus: overall
        )
    }

    private func inspectAndHandleYouTubeAd(browser: String) -> (status: String, detail: String) {
        let js = """
        (() => {
          const adShowing = document.querySelector('.ad-showing');
          if (!adShowing) return 'NO_AD';
          const skipBtn = document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button');
          if (skipBtn && skipBtn.offsetParent !== null && !skipBtn.disabled) {
            skipBtn.click();
            return 'OFFICIAL_SKIP_CLICKED';
          }
          return 'NON_SKIPPABLE_OR_COUNTDOWN';
        })()
        """
        let res = runBrowserJS(browser: browser, js: js)
        if !res.ok {
            return ("BLOCKED", "Browser Apple Events / JavaScript inspection unavailable (\(res.error.prefix(80)))")
        }
        switch res.output {
        case "NO_AD": return ("PASS", "No active advertisement detected")
        case "OFFICIAL_SKIP_CLICKED": return ("PASS", "Clicked official Skip Ad button")
        default: return ("PARTIAL", "Non-skippable ad or countdown active; waiting legitimately without bypass")
        }
    }

    private func selectHighestAvailableYouTubeQuality(browser: String) -> (status: String, detail: String, available: [String], selected: String) {
        let js = """
        (() => {
          const p = document.getElementById('movie_player');
          if (p && typeof p.getAvailableQualityLevels === 'function') {
            const levels = p.getAvailableQualityLevels() || [];
            if (levels.length > 0) {
              const best = levels[0];
              if (typeof p.setPlaybackQualityRange === 'function') { p.setPlaybackQualityRange(best, best); }
              else if (typeof p.setPlaybackQuality === 'function') { p.setPlaybackQuality(best); }
              return levels.join(',') + '|||' + best;
            }
          }
          return 'UNAVAILABLE|||unknown';
        })()
        """
        let res = runBrowserJS(browser: browser, js: js)
        guard res.ok, !res.output.isEmpty else {
            return ("BLOCKED", "Cannot inspect player quality menu without browser JS/Accessibility authorization", [], "unknown")
        }
        let parts = res.output.components(separatedBy: "|||")
        let avail = (parts.first ?? "").split(separator: ",").map(String.init).filter { $0 != "UNAVAILABLE" && !$0.isEmpty }
        let selected = parts.count > 1 ? parts[1] : "unknown"
        if avail.isEmpty {
            return ("PARTIAL", "YouTube player quality list not yet populated", [], selected)
        }
        return ("PASS", "Available=[\(avail.joined(separator: ", "))], selected=\(selected)", avail, selected)
    }

    private func verifyYouTubePlaybackAndFullscreen(browser: String) -> (fullscreen: Bool, playing: Bool, quality: String, limitation: String?) {
        let js = """
        (() => {
          const v = document.querySelector('video');
          const p = document.getElementById('movie_player');
          const fs = Boolean(document.fullscreenElement || (document.querySelector('.html5-video-player.ytp-fullscreen')));
          const playing = Boolean(v && !v.paused && v.readyState >= 2);
          const q = (p && typeof p.getPlaybackQuality === 'function') ? p.getPlaybackQuality() : (v ? (v.videoHeight + 'p') : 'unknown');
          return (fs ? '1' : '0') + '|' + (playing ? '1' : '0') + '|' + q;
        })()
        """
        let res = runBrowserJS(browser: browser, js: js)
        guard res.ok else {
            return (false, false, "unverified", "Browser Apple Events / JS execution not authorized or offline sandbox")
        }
        let parts = res.output.split(separator: "|").map(String.init)
        let fs = parts.indices.contains(0) && parts[0] == "1"
        let playing = parts.indices.contains(1) && parts[1] == "1"
        let q = parts.indices.contains(2) ? parts[2] : "unknown"
        let lim: String? = (q != "highres" && !q.contains("4320")) ? "Observed quality is \(q); 8K depends on source video, hardware VP9/AV1 decoder, and bandwidth." : nil
        return (fs, playing, q, lim)
    }

    private func runBrowserJS(browser: String, js: String) -> (ok: Bool, output: String, error: String) {
        let escJS = js
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
            .replacingOccurrences(of: "\n", with: " ")
        let script = browser == "Safari"
            ? "tell application \"Safari\" to do JavaScript \"\(escJS)\" in front document"
            : "tell application \"\(browser)\" to execute active tab of front window javascript \"\(escJS)\""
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
        let out = String(data: outPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let err = String(data: errPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return (proc.terminationStatus == 0, out, err)
    }

    // MARK: - Helpers

    private func describe(_ action: DesktopActionKind) -> String {
        switch action {
        case .movePointer: return "desktop_mouse_move"
        case .click(_, let dbl, let right): return right ? "desktop_right_click" : (dbl ? "desktop_double_click" : "desktop_click")
        case .dragAndDrop: return "desktop_drag_drop"
        case .selectText: return "desktop_select_text"
        case .scroll: return "desktop_scroll"
        case .typeText: return "desktop_type_text"
        case .pressShortcut(let combo): return "desktop_shortcut_\(combo)"
        case .focusApplication(let app): return "desktop_focus_\(app)"
        case .openURL: return "desktop_open_url"
        case .clickAXElement(let label, _): return "desktop_ax_click_\(label)"
        }
    }

    private func requiresAccessibility(_ action: DesktopActionKind) -> Bool {
        switch action {
        case .focusApplication, .openURL: return false
        default: return true
        }
    }

    private func governanceCategory(for action: DesktopActionKind) -> ActionGovernanceCategory {
        switch action {
        case .focusApplication, .openURL, .movePointer, .scroll:
            return .normalOperation
        case .click, .dragAndDrop, .selectText, .typeText, .pressShortcut, .clickAXElement:
            return .normalOperation
        }
    }
}
