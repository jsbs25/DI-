import Foundation
import AppKit
import SwiftUI
import ScreenCaptureKit
import CoreMedia
import CoreVideo
import CoreImage
import CryptoKit
import ApplicationServices

// ============================================================================
// EARTH ONE · J.A.R.V.I.S. Skydive Real-Time Architecture (v53.0.0)
// Pure Native macOS Swift — ZERO WebKit / ZERO Third-Party Dependencies
// Modules:
//   1. ScreenStreamManager (ScreenCaptureKit + Adaptive 2 FPS + 0..1000 Mapping)
//   2. ComputerActionExecutor (CGEvent + Compact AX Tree + Abortable Async Queue)
//   3. DuplexOrchestrator (Rolling 4-Frame Context + History Folding + Local VAD Barge-In)
//   4. SkydiveOverlayWindowController & ActionSafetyGuardrail (Click-Through HUD + Risk Confirm)
// ============================================================================

// MARK: - Live Telemetry Bridge (Main-UI Real-Time Status for Screen Stream, VAD Barge-In & Overlay)

@MainActor
final class SkydiveLiveTelemetry: ObservableObject {
    static let shared = SkydiveLiveTelemetry()

    @Published var isStreaming: Bool = false
    @Published var targetFPS: Double = 2.0
    @Published var totalFramesEmitted: Int = 0
    @Published var bufferedFrames: Int = 0
    @Published var vadSpeechActive: Bool = false
    @Published var bargeInCount: Int = 0
    @Published var lastBargeInReason: String = ""
    @Published var activeHighlightCount: Int = 0
    @Published var lastHighlightLabel: String = ""
    @Published var lastFoldedStepSummary: String = ""
    @Published var guardrailBlockedCount: Int = 0
    @Published var guardrailApprovedCount: Int = 0
    @Published var lastGuardrailEvent: String = ""

    private init() {}

    func updateStreamState(active: Bool, fps: Double) {
        self.isStreaming = active
        if active && fps > 0 { self.targetFPS = fps }
    }

    func recordFrameEmitted(bufferedCount: Int) {
        self.totalFramesEmitted += 1
        self.bufferedFrames = max(0, min(4, bufferedCount))
    }

    func updateVADState(active: Bool) {
        self.vadSpeechActive = active
    }

    func recordVADBargeIn(reason: String) {
        self.vadSpeechActive = true
        self.bargeInCount += 1
        self.lastBargeInReason = reason
    }

    func updateHighlightState(count: Int, label: String) {
        self.activeHighlightCount = max(0, count)
        self.lastHighlightLabel = label
    }

    func updateFoldedSummary(_ summary: String) {
        self.lastFoldedStepSummary = summary
    }

    func recordGuardrailDecision(category: String, approved: Bool) {
        if approved {
            self.guardrailApprovedCount += 1
            self.lastGuardrailEvent = "已批准高风险操作：\(category)"
        } else {
            self.guardrailBlockedCount += 1
            self.lastGuardrailEvent = "已拦截高风险操作：\(category)"
        }
    }

    func reset() {
        self.bufferedFrames = 0
        self.vadSpeechActive = false
        self.lastBargeInReason = ""
        self.lastFoldedStepSummary = ""
    }
}

// MARK: - Module 1: ScreenStreamManager

struct SkydiveFrame: Sendable {
    let jpegBase64: String
    let digest: String
    let mappedWidth: Int
    let mappedHeight: Int
    let displayBounds: CGRect
    let timestampMs: Int64
    let triggerReason: String // "adaptive_diff" | "post_action" | "initial"
}

enum SkydiveCoordinateMapper {
    /// Converts model normalized coordinates (0...1000) to macOS physical screen coordinates.
    static func normalizedToPhysical(nx: Double, ny: Double, displayBounds: CGRect) -> CGPoint {
        let clampedX = max(0.0, min(1000.0, nx))
        let clampedY = max(0.0, min(1000.0, ny))
        let px = displayBounds.origin.x + (clampedX / 1000.0) * displayBounds.width
        let py = displayBounds.origin.y + (clampedY / 1000.0) * displayBounds.height
        return CGPoint(x: px.rounded(), y: py.rounded())
    }

    /// Converts macOS physical screen coordinates to model normalized coordinates (0...1000).
    static func physicalToNormalized(point: CGPoint, displayBounds: CGRect) -> (nx: Double, ny: Double) {
        guard displayBounds.width > 0, displayBounds.height > 0 else { return (0, 0) }
        let nx = ((point.x - displayBounds.origin.x) / displayBounds.width) * 1000.0
        let ny = ((point.y - displayBounds.origin.y) / displayBounds.height) * 1000.0
        return (
            nx: max(0.0, min(1000.0, (nx * 10.0).rounded() / 10.0)),
            ny: max(0.0, min(1000.0, (ny * 10.0).rounded() / 10.0))
        )
    }
}

final class ScreenStreamManager: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    static let shared = ScreenStreamManager()

    let targetWidth: Int = 1280
    let targetHeight: Int = 720
    private let ciContext = CIContext(options: [.useSoftwareRenderer: false])
    private let lock = NSLock()

    private var stream: SCStream?
    private var defaultIntervalSec: Double = 0.5 // 2 FPS baseline
    private var lastEmitTime: Double = 0
    private var lastDigest: String = ""
    private var forceNextFrame: Bool = true
    private var activeDisplayBounds: CGRect = CGRect(x: 0, y: 0, width: 1440, height: 900)
    private var _latestFrame: SkydiveFrame?

    var onFrameEmitted: ((SkydiveFrame) -> Void)?

    var latestFrame: SkydiveFrame? {
        lock.lock()
        defer { lock.unlock() }
        return _latestFrame
    }

    /// Forces the very next captured frame to emit immediately (e.g., right after an action executes).
    func triggerImmediateFrame() {
        lock.lock()
        forceNextFrame = true
        lock.unlock()
    }

    func start(fps: Double = 2.0) {
        lock.lock()
        defaultIntervalSec = max(0.15, 1.0 / max(0.5, fps))
        forceNextFrame = true
        lock.unlock()

        Task {
            await stopAsync()
            do {
                let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                guard let display = content.displays.first else { return }
                lock.withLock {
                    activeDisplayBounds = CGRect(x: 0, y: 0, width: display.width, height: display.height)
                }

                let myPid = ProcessInfo.processInfo.processIdentifier
                let ownWindows = content.windows.filter { $0.owningApplication?.processID == myPid }
                let filter = SCContentFilter(display: display, excludingWindows: ownWindows)

                let cfg = SCStreamConfiguration()
                cfg.width = targetWidth
                cfg.height = targetHeight
                cfg.minimumFrameInterval = CMTime(seconds: 0.15, preferredTimescale: 600)
                cfg.queueDepth = 2
                cfg.showsCursor = true
                cfg.pixelFormat = kCVPixelFormatType_32BGRA

                let scStream = SCStream(filter: filter, configuration: cfg, delegate: self)
                let queue = DispatchQueue(label: "com.earthone.skydive.screenstream", qos: .userInitiated)
                try scStream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
                try await scStream.startCapture()
                lock.withLock {
                    self.stream = scStream
                }
                await MainActor.run {
                    SkydiveLiveTelemetry.shared.updateStreamState(active: true, fps: fps)
                }
            } catch {
                // ScreenCaptureKit permission or headless error; handled gracefully
            }
        }
    }

    func stopAsync() async {
        let existing: SCStream? = lock.withLock {
            let cur = stream
            stream = nil
            return cur
        }
        if let s = existing {
            try? await s.stopCapture()
        }
        await MainActor.run {
            SkydiveLiveTelemetry.shared.updateStreamState(active: false, fps: 0)
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let now = CFAbsoluteTimeGetCurrent()

        lock.lock()
        let forced = forceNextFrame
        let elapsed = now - lastEmitTime
        let interval = defaultIntervalSec
        let prevDigest = lastDigest
        let bounds = activeDisplayBounds
        lock.unlock()

        if !forced && elapsed < interval { return }

        let ciImage = CIImage(cvPixelBuffer: pixelBuffer)
        guard let cgImage = ciContext.createCGImage(ciImage, from: ciImage.extent) else { return }
        let rep = NSBitmapImageRep(cgImage: cgImage)
        guard let jpegData = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.62]) else { return }

        let digest = SHA256.hash(data: jpegData).compactMap { String(format: "%02x", $0) }.joined()
        // Adaptive skip: skip unchanged frames unless explicitly forced after an action
        if !forced && digest == prevDigest {
            return
        }

        let frame = SkydiveFrame(
            jpegBase64: jpegData.base64EncodedString(),
            digest: digest,
            mappedWidth: cgImage.width,
            mappedHeight: cgImage.height,
            displayBounds: bounds,
            timestampMs: Int64(Date().timeIntervalSince1970 * 1000),
            triggerReason: forced ? (prevDigest.isEmpty ? "initial" : "post_action") : "adaptive_diff"
        )

        lock.lock()
        _latestFrame = frame
        lastDigest = digest
        lastEmitTime = now
        forceNextFrame = false
        let cb = onFrameEmitted
        lock.unlock()

        cb?(frame)
    }
}

// MARK: - Module 2: ComputerActionExecutor (CGEvent + Compact AX Tree + Abortable Async Queue)

struct CompactUIElement: Codable, Sendable {
    let role: String
    let label: String
    let x: Double
    let y: Double
    let nx: Double // 0..1000 normalized
    let ny: Double // 0..1000 normalized
}

enum SkydiveAction: Sendable {
    case move(nx: Double, ny: Double)
    case click(nx: Double, ny: Double)
    case doubleClick(nx: Double, ny: Double)
    case drag(fromNX: Double, fromNY: Double, toNX: Double, toNY: Double)
    case scroll(deltaY: Int32)
    case typeText(String)
    case hotkey([String])
    case highlightBox(nx: Double, ny: Double, nw: Double, nh: Double, text: String)
    case wait(ms: Int)

    var descriptionText: String {
        switch self {
        case .move(let x, let y): return "move(\(Int(x)),\(Int(y)))"
        case .click(let x, let y): return "click(\(Int(x)),\(Int(y)))"
        case .doubleClick(let x, let y): return "double_click(\(Int(x)),\(Int(y)))"
        case .drag(let fx, let fy, let tx, let ty): return "drag(\(Int(fx)),\(Int(fy))->\(Int(tx)),\(Int(ty)))"
        case .scroll(let dy): return "scroll(\(dy))"
        case .typeText(let s): return "type(\(s.prefix(24)))"
        case .hotkey(let k): return "hotkey(\(k.joined(separator: "+")))"
        case .highlightBox(_, _, _, _, let t): return "highlight(\(t))"
        case .wait(let ms): return "wait(\(ms)ms)"
        }
    }
}

struct SkydiveQueuedTask: Sendable {
    let id: String
    let action: SkydiveAction
    let intentLabel: String
}

final class ComputerActionExecutor: @unchecked Sendable {
    static let shared = ComputerActionExecutor()

    private let lock = NSLock()
    private var queue: [SkydiveQueuedTask] = []
    private var isAborted: Bool = false
    private var isProcessing: Bool = false
    private(set) var executedLog: [String] = []

    var guardrail: ActionSafetyGuardrail = ActionSafetyGuardrail.shared

    private init() {}

    /// Refines raw model normalized coordinates (0..1000) by magnetically snapping to the best nearby
    /// Accessibility UI element within `snapRadius`, preferring label overlap with `intentLabel`.
    static func refineNormalizedTarget(
        nx: Double,
        ny: Double,
        intentLabel: String,
        uiTree: [CompactUIElement],
        snapRadius: Double = 45.0
    ) -> (nx: Double, ny: Double, matchedElement: CompactUIElement?) {
        let clampedX = max(0, min(1000, nx))
        let clampedY = max(0, min(1000, ny))
        let intentLower = intentLabel.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        var bestEl: CompactUIElement? = nil
        var bestScore: Double = .greatestFiniteMagnitude

        for el in uiTree {
            let dx = el.nx - clampedX
            let dy = el.ny - clampedY
            let dist = hypot(dx, dy)
            guard dist <= snapRadius else { continue }

            let labelLower = el.label.lowercased()
            let labelHit = !intentLower.isEmpty && !labelLower.isEmpty &&
                (intentLower.contains(labelLower) || labelLower.contains(intentLower))
            // Strong preference for intent-matching UI controls within snap radius
            let score = labelHit ? (dist * 0.25) : dist
            if score < bestScore {
                bestScore = score
                bestEl = el
            }
        }

        if let matched = bestEl {
            return (matched.nx, matched.ny, matched)
        }
        return (clampedX, clampedY, nil)
    }

    /// Extracts only interactive UI controls (buttons, text fields, links, checkboxes, menu items) from the focused window.
    func extractCompactUITree(maxCount: Int = 35, displayBounds: CGRect? = nil) -> [CompactUIElement] {
        let bounds = displayBounds ?? (NSScreen.main?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900))
        let interactiveRoles: Set<String> = [
            "AXButton", "AXTextField", "AXTextArea", "AXSearchField",
            "AXLink", "AXMenuItem", "AXCheckBox", "AXRadioButton", "AXPopUpButton"
        ]
        let raw = MacNativeController.shared.collectAXElements(maxCount: maxCount * 2)
        var out: [CompactUIElement] = []
        for el in raw {
            if !interactiveRoles.isEmpty && !interactiveRoles.contains(el.role) { continue }
            let clean = el.label.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !clean.isEmpty else { continue }
            let px = (el.xPct / 100.0) * bounds.width
            let py = (el.yPct / 100.0) * bounds.height
            let norm = SkydiveCoordinateMapper.physicalToNormalized(point: CGPoint(x: px, y: py), displayBounds: bounds)
            out.append(CompactUIElement(role: el.role, label: String(clean.prefix(48)), x: px.rounded(), y: py.rounded(), nx: norm.nx, ny: norm.ny))
            if out.count >= maxCount { break }
        }
        return out
    }

    func enqueue(_ task: SkydiveQueuedTask) {
        lock.lock()
        isAborted = false
        queue.append(task)
        lock.unlock()
    }

    func pendingCount() -> Int {
        lock.lock()
        defer { lock.unlock() }
        return queue.count
    }

    /// Immediately clears all pending actions and flags the running loop to abort.
    func abort(reason: String = "manual_abort") {
        lock.lock()
        isAborted = true
        queue.removeAll()
        executedLog.append("ABORT:\(reason)")
        lock.unlock()
    }

    func resetAbortFlag() {
        lock.lock()
        isAborted = false
        lock.unlock()
    }

    /// Executes all queued actions sequentially with guardrail checks and instant abort support.
    func drainQueue(displayBounds: CGRect? = nil, dryRun: Bool = false) async -> (completed: Int, aborted: Bool) {
        let bounds = displayBounds ?? (NSScreen.main?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900))
        var completed = 0

        while true {
            let popped: (task: SkydiveQueuedTask?, abortedNow: Bool) = lock.withLock {
                if isAborted || queue.isEmpty {
                    isProcessing = false
                    return (nil, isAborted)
                }
                isProcessing = true
                return (queue.removeFirst(), false)
            }
            guard let next = popped.task else {
                return (completed, popped.abortedNow)
            }

            // Safety Guardrail check before executing high-risk operations
            if guardrail.requiresConfirmation(intentText: next.intentLabel, action: next.action) {
                let approved = await guardrail.requestUserApproval(
                    title: "安全确认",
                    detail: "即将执行高风险操作：\(next.intentLabel)（\(next.action.descriptionText)）"
                )
                if !approved {
                    abort(reason: "guardrail_denied")
                    return (completed, true)
                }
            }

            if !dryRun {
                executeSingle(next.action, displayBounds: bounds)
                ScreenStreamManager.shared.triggerImmediateFrame()
            }

            let abortedAfter: Bool = lock.withLock {
                executedLog.append("OK:\(next.action.descriptionText)")
                return isAborted
            }

            completed += 1
            if abortedAfter { return (completed, true) }
        }
    }

    private func executeSingle(_ action: SkydiveAction, displayBounds: CGRect) {
        let safety = JarvisSkydiveSafetyMonitor.shared
        switch action {
        case .move(let nx, let ny):
            let pt = SkydiveCoordinateMapper.normalizedToPhysical(nx: nx, ny: ny, displayBounds: displayBounds)
            safety.markSyntheticMouseActivity()
            CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)

        case .click(let nx, let ny):
            let pt = SkydiveCoordinateMapper.normalizedToPhysical(nx: nx, ny: ny, displayBounds: displayBounds)
            safety.markSyntheticMouseActivity()
            CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)
            CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left)?.post(tap: .cghidEventTap)

        case .doubleClick(let nx, let ny):
            let pt = SkydiveCoordinateMapper.normalizedToPhysical(nx: nx, ny: ny, displayBounds: displayBounds)
            safety.markSyntheticMouseActivity()
            for clickCount in 1...2 {
                let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left)
                let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left)
                down?.setIntegerValueField(.mouseEventClickState, value: Int64(clickCount))
                up?.setIntegerValueField(.mouseEventClickState, value: Int64(clickCount))
                down?.post(tap: .cghidEventTap)
                up?.post(tap: .cghidEventTap)
            }

        case .drag(let fx, let fy, let tx, let ty):
            let p1 = SkydiveCoordinateMapper.normalizedToPhysical(nx: fx, ny: fy, displayBounds: displayBounds)
            let p2 = SkydiveCoordinateMapper.normalizedToPhysical(nx: tx, ny: ty, displayBounds: displayBounds)
            safety.markSyntheticMouseActivity()
            CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: p1, mouseButton: .left)?.post(tap: .cghidEventTap)
            usleep(60_000)
            CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: p2, mouseButton: .left)?.post(tap: .cghidEventTap)
            usleep(60_000)
            CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: p2, mouseButton: .left)?.post(tap: .cghidEventTap)

        case .scroll(let deltaY):
            CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: deltaY, wheel2: 0, wheel3: 0)?.post(tap: .cghidEventTap)

        case .typeText(let text):
            MacNativeController.shared.typeText(text, pressEnter: false)

        case .hotkey(let keys):
            MacNativeController.shared.pressHotkey(keys.joined(separator: "+"))

        case .highlightBox(let nx, let ny, let nw, let nh, let text):
            Task { @MainActor in
                SkydiveOverlayWindowController.shared.highlightBoxNormalized(nx: nx, ny: ny, nw: nw, nh: nh, text: text)
            }

        case .wait(let ms):
            usleep(useconds_t(min(max(ms, 50), 3000) * 1000))
        }
    }
}

// MARK: - Module 3: DuplexOrchestrator (Rolling 4-Frame Context + History Folding + Local VAD Barge-In)

final class LocalVoiceActivityDetector {
    let rmsThreshold: Float
    let minActiveFrames: Int
    private var consecutiveActive: Int = 0

    init(rmsThreshold: Float = 0.035, minActiveFrames: Int = 2) {
        self.rmsThreshold = rmsThreshold
        self.minActiveFrames = minActiveFrames
    }

    /// Evaluates an audio RMS level and returns true when sustained human speech is detected.
    func ingest(rms: Float) -> Bool {
        if rms >= rmsThreshold {
            consecutiveActive += 1
        } else {
            consecutiveActive = 0
        }
        return consecutiveActive >= minActiveFrames
    }

    func reset() {
        consecutiveActive = 0
    }
}

struct DuplexDecisionPacket: Sendable {
    let userTranscript: String
    let recentFrames: [SkydiveFrame]
    let foldedHistorySummary: String
    let activeUITree: [CompactUIElement]
    let wasBargeIn: Bool
}

final class DuplexOrchestrator: @unchecked Sendable {
    static let shared = DuplexOrchestrator()

    let maxImageFrames: Int = 4
    private let lock = NSLock()
    private var frameBuffer: [SkydiveFrame] = []
    private var stepHistory: [String] = []
    private var foldedSummary: String = ""
    private let vad = LocalVoiceActivityDetector()

    var onDecisionPacketReady: ((DuplexDecisionPacket) -> Void)?

    private init() {}

    /// Appends a new screen frame while strictly retaining only the latest 4 frames.
    func ingestFrame(_ frame: SkydiveFrame) {
        lock.lock()
        frameBuffer.append(frame)
        if frameBuffer.count > maxImageFrames {
            frameBuffer.removeFirst(frameBuffer.count - maxImageFrames)
        }
        let count = frameBuffer.count
        lock.unlock()
        Task { @MainActor in
            SkydiveLiveTelemetry.shared.recordFrameEmitted(bufferedCount: count)
        }
    }

    /// Records completed actions and automatically folds older steps into a compact text summary.
    func recordStep(_ summary: String) {
        lock.lock()
        stepHistory.append(summary)
        if stepHistory.count > 6 {
            let overflow = stepHistory.prefix(stepHistory.count - 4)
            let chunk = overflow.joined(separator: " → ")
            foldedSummary = foldedSummary.isEmpty ? chunk : "\(foldedSummary) | \(chunk)"
            stepHistory = Array(stepHistory.suffix(4))
        }
        let recent = stepHistory.joined(separator: " → ")
        let merged = foldedSummary.isEmpty ? recent : (recent.isEmpty ? foldedSummary : "\(foldedSummary) | 最近：\(recent)")
        lock.unlock()
        Task { @MainActor in
            SkydiveLiveTelemetry.shared.updateFoldedSummary(merged)
        }
    }

    func currentFrameCount() -> Int {
        lock.lock()
        defer { lock.unlock() }
        return frameBuffer.count
    }

    func currentFoldedSummary() -> String {
        lock.lock()
        defer { lock.unlock() }
        let recent = stepHistory.joined(separator: " → ")
        if foldedSummary.isEmpty { return recent }
        return recent.isEmpty ? foldedSummary : "\(foldedSummary) | 最近：\(recent)"
    }

    /// Local VAD hook: if user starts speaking mid-execution, immediately aborts queued actions and forces a fresh frame.
    @discardableResult
    func processAudioRMS(_ rms: Float, executor: ComputerActionExecutor = .shared) -> Bool {
        let active = vad.ingest(rms: rms)
        Task { @MainActor in
            SkydiveLiveTelemetry.shared.updateVADState(active: active)
        }
        guard active else { return false }
        if executor.pendingCount() > 0 {
            executor.abort(reason: "vad_user_barge_in")
            ScreenStreamManager.shared.triggerImmediateFrame()
            Task { @MainActor in
                SkydiveLiveTelemetry.shared.recordVADBargeIn(reason: "vad_user_barge_in")
            }
            return true
        }
        return false
    }

    /// Handles live partial or final user speech, aborting stale work on barge-in and packaging latest 4 frames + summary.
    func handleUserSpeech(
        transcript: String,
        bargeIn: Bool,
        executor: ComputerActionExecutor = .shared,
        uiTree: [CompactUIElement] = []
    ) -> DuplexDecisionPacket {
        if bargeIn {
            executor.abort(reason: "speech_barge_in")
            ScreenStreamManager.shared.triggerImmediateFrame()
            Task { @MainActor in
                SkydiveLiveTelemetry.shared.recordVADBargeIn(reason: "speech_barge_in")
            }
        }

        lock.lock()
        let frames = frameBuffer
        let summary = foldedSummary.isEmpty
            ? stepHistory.joined(separator: " → ")
            : "\(foldedSummary) | 最近：\(stepHistory.joined(separator: " → "))"
        let cb = onDecisionPacketReady
        lock.unlock()

        let packet = DuplexDecisionPacket(
            userTranscript: transcript,
            recentFrames: frames,
            foldedHistorySummary: summary,
            activeUITree: uiTree,
            wasBargeIn: bargeIn
        )
        cb?(packet)
        return packet
    }

    func resetSession() {
        lock.lock()
        frameBuffer.removeAll()
        stepHistory.removeAll()
        foldedSummary = ""
        vad.reset()
        lock.unlock()
        Task { @MainActor in
            SkydiveLiveTelemetry.shared.reset()
        }
    }
}

// MARK: - Module 4: Transparent Visual Guidance Overlay & Safety Guardrails

struct SkydiveHighlightItem: Identifiable {
    let id = UUID()
    let rect: CGRect
    let label: String
}

final class SkydiveOverlayViewModel: ObservableObject {
    @Published var highlights: [SkydiveHighlightItem] = []
}

struct SkydiveOverlayCanvasView: View {
    @ObservedObject var vm: SkydiveOverlayViewModel

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear
            ForEach(vm.highlights) { item in
                ZStack(alignment: .topLeading) {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .stroke(Color(red: 0.85, green: 0.25, blue: 0.20), lineWidth: 2.5)
                        .background(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .fill(Color(red: 0.85, green: 0.25, blue: 0.20).opacity(0.10))
                        )
                        .frame(width: item.rect.width, height: item.rect.height)

                    if !item.label.isEmpty {
                        Text(item.label)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4)
                            .background(Color(red: 0.14, green: 0.14, blue: 0.15).opacity(0.92), in: Capsule())
                            .offset(y: -28)
                    }
                }
                .offset(x: item.rect.origin.x, y: item.rect.origin.y)
            }
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
    }
}

@MainActor
final class SkydiveOverlayWindowController {
    static let shared = SkydiveOverlayWindowController()

    private var window: NSWindow?
    private let vm = SkydiveOverlayViewModel()
    private var clearWorkItem: DispatchWorkItem?

    private init() {}

    private func ensureWindow() {
        guard window == nil, let screen = NSScreen.main else { return }
        let win = NSWindow(
            contentRect: screen.frame,
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        win.level = .screenSaver
        win.backgroundColor = .clear
        win.isOpaque = false
        win.hasShadow = false
        win.ignoresMouseEvents = true // Full click-through!
        win.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        win.contentView = NSHostingView(rootView: SkydiveOverlayCanvasView(vm: vm))
        win.orderFrontRegardless()
        window = win
    }

    /// Highlights a region using normalized 0..1000 coordinates.
    func highlightBoxNormalized(nx: Double, ny: Double, nw: Double, nh: Double, text: String, duration: Double = 3.5) {
        let frame = NSScreen.main?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
        let x = (max(0, min(1000, nx)) / 1000.0) * frame.width
        let y = (max(0, min(1000, ny)) / 1000.0) * frame.height
        let w = max(24, (max(0, min(1000, nw)) / 1000.0) * frame.width)
        let h = max(24, (max(0, min(1000, nh)) / 1000.0) * frame.height)
        highlightBox(x: x, y: y, w: w, h: h, text: text, duration: duration)
    }

    /// Highlights a region using direct screen coordinates.
    func highlightBox(x: Double, y: Double, w: Double, h: Double, text: String, duration: Double = 3.5) {
        ensureWindow()
        let item = SkydiveHighlightItem(rect: CGRect(x: x, y: y, width: w, height: h), label: text)
        vm.highlights = [item]
        SkydiveLiveTelemetry.shared.updateHighlightState(count: vm.highlights.count, label: text)
        window?.orderFrontRegardless()

        clearWorkItem?.cancel()
        let work = DispatchWorkItem { [weak self] in
            self?.vm.highlights = []
            SkydiveLiveTelemetry.shared.updateHighlightState(count: 0, label: "")
        }
        clearWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + duration, execute: work)
    }

    func clear() {
        clearWorkItem?.cancel()
        vm.highlights = []
        SkydiveLiveTelemetry.shared.updateHighlightState(count: 0, label: "")
    }
}

enum HighRiskCategory: String, Sendable {
    case send = "发送/提交外联"
    case delete = "删除/清空数据"
    case payment = "付款/转账交易"
    case system = "系统设置/敏感权限"
    case destructiveShortcut = "高危系统快捷键"
}

final class ActionSafetyGuardrail: @unchecked Sendable {
    static let shared = ActionSafetyGuardrail()

    /// Optional test hook to auto-approve or auto-deny in automated unit tests without showing UI.
    var testDecisionOverride: Bool? = nil

    private let categoryKeywords: [(HighRiskCategory, [String])] = [
        (.payment, ["付款", "支付", "转账", "下单", "pay", "checkout", "purchase", "wire transfer"]),
        (.delete, ["删除", "清空", "抹掉", "移到废纸篓", "delete", "remove", "rm ", "erase", "empty trash"]),
        (.send, ["发送", "发消息", "群发", "提交订单", "send", "submit", "publish"]),
        (.system, ["系统设置", "system settings", "偏好设置", "隐私", "密码", "keychain", "sudo"])
    ]

    private init() {}

    func classifyRisk(intentText: String, action: SkydiveAction) -> HighRiskCategory? {
        if case .hotkey(let keys) = action {
            let norm = Set(keys.map { $0.lowercased().trimmingCharacters(in: .whitespacesAndNewlines) })
            let hasCmd = norm.contains("cmd") || norm.contains("command") || norm.contains("⌘")
            if hasCmd && (norm.contains("backspace") || norm.contains("delete") || norm.contains("q")) {
                return .destructiveShortcut
            }
        }
        let lowered = (intentText + " " + action.descriptionText).lowercased()
        for (cat, words) in categoryKeywords {
            if words.contains(where: { lowered.contains($0) }) {
                return cat
            }
        }
        return nil
    }

    func requiresConfirmation(intentText: String, action: SkydiveAction) -> Bool {
        return classifyRisk(intentText: intentText, action: action) != nil
    }

    func requestUserApproval(title: String, detail: String, category: HighRiskCategory? = nil) async -> Bool {
        let catLabel = category?.rawValue ?? title
        if let override = testDecisionOverride {
            await MainActor.run {
                SkydiveLiveTelemetry.shared.recordGuardrailDecision(category: catLabel, approved: override)
            }
            return override
        }
        let approved = await withCheckedContinuation { cont in
            DispatchQueue.main.async {
                let alert = NSAlert()
                alert.messageText = title
                alert.informativeText = detail
                alert.alertStyle = .warning
                alert.addButton(withTitle: "确认执行")
                alert.addButton(withTitle: "取消")
                NSApp.activate(ignoringOtherApps: true)
                let resp = alert.runModal()
                cont.resume(returning: resp == .alertFirstButtonReturn)
            }
        }
        await MainActor.run {
            SkydiveLiveTelemetry.shared.recordGuardrailDecision(category: catLabel, approved: approved)
        }
        return approved
    }
}
