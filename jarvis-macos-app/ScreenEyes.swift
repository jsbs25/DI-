import Foundation
import AppKit
import ScreenCaptureKit
import CoreMedia
import CoreVideo
import CoreImage
import ImageIO
import UniformTypeIdentifiers
import CryptoKit
import Vision
import ONEJarvisCore

struct LiveFrameSnapshot {
    let base64: String
    let mimeType: String
    let hash: String
    let width: Int
    let height: Int
    let timestampMs: Int64
    let previewImage: NSImage
}

final class NativeScreenEyes: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    static let shared = NativeScreenEyes()

    private let ciContext = CIContext(options: [.useSoftwareRenderer: false])
    private let lock = NSLock()
    private var stream: SCStream?
    private var lastEmitTime: Double = 0
    private var minIntervalSec: Double = 0.25
    private var targetMaxWidth: Int = 960
    private var _latestFrame: LiveFrameSnapshot?
    private var _isRunning: Bool = false

    var onFrame: ((LiveFrameSnapshot) -> Void)?
    var onStatusChange: ((Bool, String) -> Void)?

    var latestFrame: LiveFrameSnapshot? {
        lock.lock()
        defer { lock.unlock() }
        return _latestFrame
    }

    /// Returns the freshest available screen frame from either Engine A (`NativeScreenEyes`) or Engine B (`ScreenObservationService`).
    func latestAvailableFrame() -> LiveFrameSnapshot? {
        if let local = latestFrame {
            return local
        }
        if let core = ScreenObservationService.shared.latestFrame {
            return LiveFrameSnapshot(
                base64: core.base64JPEG,
                mimeType: core.mimeType,
                hash: core.sha1Prefix,
                width: core.width,
                height: core.height,
                timestampMs: Int64(core.timestamp.timeIntervalSince1970 * 1000),
                previewImage: core.previewImage
            )
        }
        return nil
    }

    var isRunning: Bool {
        lock.lock()
        defer { lock.unlock() }
        return _isRunning
    }

    func hasScreenRecordingPermission() -> Bool {
        return CGPreflightScreenCaptureAccess()
    }

    func requestScreenRecordingPermission() {
        _ = CGRequestScreenCaptureAccess()
    }

    /// Resets stale macOS TCC ScreenCapture entry (common after ad-hoc app rebuilds), re-requests access, and opens System Settings.
    func resetScreenRecordingTCCAndOpenSettings() {
        let bundleId = Bundle.main.bundleIdentifier ?? "com.earthone.jarvis.app"
        _ = MacNativeController.runProcessWithTimeout(
            executable: "/usr/bin/tccutil",
            arguments: ["reset", "ScreenCapture", bundleId],
            timeoutSec: 5.0
        )
        _ = CGRequestScreenCaptureAccess()
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
            NSWorkspace.shared.open(url)
        }
    }

    /// Extracts grounded on-screen context using Frontmost App + Window Title + AX UI Tree + Apple Vision on-device OCR (zh-Hans + en-US).
    /// Ensures JARVIS can accurately read every word on screen even when falling back to text-only models.
    func extractGroundedScreenContext(from image: NSImage? = nil) -> String {
        let front = MacNativeController.shared.frontmostInfo()
        let axNodes = MacNativeController.shared.collectAXElements(maxCount: 25)
        var lines: [String] = []
        lines.append("【当前 Mac 实时屏幕上下文】")
        lines.append("前台应用：\(front.app)\(front.windowTitle.isEmpty ? "" : " · 窗口：\(front.windowTitle)")")
        if !axNodes.isEmpty {
            let uiLabels = axNodes.prefix(18).map { "[\($0.role)] \($0.label)" }.joined(separator: " | ")
            lines.append("界面控件：\(uiLabels)")
        }
        let targetImage = image ?? latestAvailableFrame()?.previewImage
        if let nsImg = targetImage,
           let cgImg = nsImg.cgImage(forProposedRect: nil, context: nil, hints: nil) {
            let ocr = Self.recognizeTextSync(cgImage: cgImg)
            if !ocr.isEmpty {
                lines.append("屏幕文字识别（Apple Vision OCR）：\n\(String(ocr.prefix(3500)))")
            }
        }
        return lines.joined(separator: "\n")
    }

    static func recognizeTextSync(cgImage: CGImage) -> String {
        var collected: [String] = []
        let request = VNRecognizeTextRequest { req, _ in
            guard let obs = req.results as? [VNRecognizedTextObservation] else { return }
            for item in obs {
                if let top = item.topCandidates(1).first?.string.trimmingCharacters(in: .whitespacesAndNewlines),
                   !top.isEmpty {
                    collected.append(top)
                }
            }
        }
        request.recognitionLevel = .fast
        request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
        request.usesLanguageCorrection = true
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        try? handler.perform([request])
        return collected.joined(separator: "\n")
    }

    func start(intervalMs: Int = 250, maxWidth: Int = 960) {
        self.minIntervalSec = max(0.15, Double(intervalMs) / 1000.0)
        self.targetMaxWidth = max(480, min(1280, maxWidth))

        Task {
            await self.stopAsync()
            do {
                let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                // Multi-monitor aware: pick the display containing the current mouse pointer, fallback to primary display
                let mouseLoc = await MainActor.run { NSEvent.mouseLocation }
                let primaryHeight = CGFloat(CGDisplayPixelsHigh(CGMainDisplayID()))
                let cgMouse = CGPoint(x: mouseLoc.x, y: primaryHeight - mouseLoc.y)
                guard let display = content.displays.first(where: { $0.frame.contains(cgMouse) }) ?? content.displays.first else {
                    self.notifyStatus(false, "未检测到显示器")
                    return
                }
                // Exclude Jarvis.app's own floating HUD so Jarvis never blocks its own view!
                let myPid = ProcessInfo.processInfo.processIdentifier
                let ownWindows = content.windows.filter { $0.owningApplication?.processID == myPid }
                let filter = SCContentFilter(display: display, excludingWindows: ownWindows)

                let config = SCStreamConfiguration()
                let scale = Double(self.targetMaxWidth) / Double(max(1, display.width))
                config.width = self.targetMaxWidth
                config.height = max(240, Int((Double(display.height) * scale).rounded()))
                config.minimumFrameInterval = CMTime(seconds: self.minIntervalSec, preferredTimescale: 600)
                config.queueDepth = 2
                config.showsCursor = true
                config.pixelFormat = kCVPixelFormatType_32BGRA

                let s = SCStream(filter: filter, configuration: config, delegate: self)
                let queue = DispatchQueue(label: "com.earthone.jarvis.app.sck", qos: .userInteractive)
                try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
                try await s.startCapture()

                self.setStreamState(stream: s, running: true)

                self.notifyStatus(true, "ScreenCaptureKit 实时流运行中 (\(config.width)x\(config.height))")
            } catch {
                self.setStreamState(stream: nil, running: false)
                self.notifyStatus(false, "需要开启屏幕录制权限（若已勾选请点「重置并重新授权」）：\(error.localizedDescription)")
            }
        }
    }

    func stop() {
        Task { await self.stopAsync() }
    }

    private func setStreamState(stream: SCStream?, running: Bool) {
        lock.lock()
        self.stream = stream
        self._isRunning = running
        lock.unlock()
    }

    private func takeStreamForStop() -> SCStream? {
        lock.lock()
        let old = self.stream
        self.stream = nil
        self._isRunning = false
        lock.unlock()
        return old
    }

    private func stopAsync() async {
        if let old = takeStreamForStop() {
            try? await old.stopCapture()
        }
    }

    private func notifyStatus(_ active: Bool, _ msg: String) {
        DispatchQueue.main.async {
            self.onStatusChange?(active, msg)
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sampleBuffer.isValid else { return }
        let now = Date().timeIntervalSince1970
        if now - lastEmitTime < minIntervalSec * 0.85 { return }
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }

        let ciImage = CIImage(cvImageBuffer: pixelBuffer)
        guard let cgImage = ciContext.createCGImage(ciImage, from: ciImage.extent) else { return }

        let mutableData = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(mutableData, UTType.jpeg.identifier as CFString, 1, nil) else { return }
        let opts: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: 0.72]
        CGImageDestinationAddImage(dest, cgImage, opts as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return }

        lastEmitTime = now
        let jpegData = mutableData as Data
        let b64 = jpegData.base64EncodedString()
        let digest = SHA256.hash(data: jpegData)
        let hashStr = digest.prefix(8).map { String(format: "%02x", $0) }.joined()
        let nsImg = NSImage(cgImage: cgImage, size: NSSize(width: cgImage.width, height: cgImage.height))

        let snap = LiveFrameSnapshot(
            base64: b64,
            mimeType: "image/jpeg",
            hash: String(hashStr),
            width: cgImage.width,
            height: cgImage.height,
            timestampMs: Int64(now * 1000),
            previewImage: nsImg
        )

        lock.lock()
        _latestFrame = snap
        lock.unlock()

        onFrame?(snap)
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        lock.lock()
        _isRunning = false
        self.stream = nil
        lock.unlock()
        notifyStatus(false, "屏幕流已中断：\(error.localizedDescription)")
    }
}
