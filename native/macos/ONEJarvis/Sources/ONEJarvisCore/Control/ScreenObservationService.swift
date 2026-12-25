import Foundation
import AppKit
@preconcurrency import ScreenCaptureKit
import CoreMedia
import CoreVideo
import CoreImage
import ImageIO
import UniformTypeIdentifiers
import CryptoKit

/// Real Apple ScreenCaptureKit display observation service.
/// Automatically excludes ONE JARVIS's own windows so screen inspection is never self-occluded.
public final class ScreenObservationService: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    public static let shared = ScreenObservationService()

    private let ciContext = CIContext(options: [.useSoftwareRenderer: false])
    private let lock = NSLock()
    private var stream: SCStream?
    private var lastEmitTime: Double = 0
    private var minIntervalSec: Double = 0.5
    private var targetMaxWidth: Int = 960
    private var _latestFrame: CapturedScreenFrame?
    private var _isRunning: Bool = false
    private var _statusMessage: String = "Idle"

    public var onFrameCaptured: (@Sendable (CapturedScreenFrame) -> Void)?
    public var onStatusChanged: (@Sendable (Bool, String) -> Void)?

    public var latestFrame: CapturedScreenFrame? {
        lock.withLock { _latestFrame }
    }

    public var isRunning: Bool {
        lock.withLock { _isRunning }
    }

    public var statusMessage: String {
        lock.withLock { _statusMessage }
    }

    public func hasPermission() -> Bool {
        CGPreflightScreenCaptureAccess()
    }

    public func start(intervalMs: Int = 500, maxWidth: Int = 960) {
        self.minIntervalSec = max(0.2, Double(intervalMs) / 1000.0)
        self.targetMaxWidth = max(480, min(1440, maxWidth))

        Task {
            await self.stopAsync()
            guard CGPreflightScreenCaptureAccess() else {
                self.updateStatus(running: false, message: "Screen Recording permission required")
                return
            }
            do {
                let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                guard let display = content.displays.first else {
                    self.updateStatus(running: false, message: "No display detected")
                    return
                }
                let myPid = ProcessInfo.processInfo.processIdentifier
                let ownWindows = content.windows.filter { $0.owningApplication?.processID == myPid }
                let filter = SCContentFilter(display: display, excludingWindows: ownWindows)

                let cfg = SCStreamConfiguration()
                let scale = Double(self.targetMaxWidth) / Double(max(1, display.width))
                cfg.width = self.targetMaxWidth
                cfg.height = max(240, Int((Double(display.height) * scale).rounded()))
                cfg.minimumFrameInterval = CMTime(seconds: self.minIntervalSec, preferredTimescale: 600)
                cfg.queueDepth = 2
                cfg.showsCursor = true
                cfg.pixelFormat = kCVPixelFormatType_32BGRA

                let s = SCStream(filter: filter, configuration: cfg, delegate: self)
                let queue = DispatchQueue(label: "com.earthone.onejarvis.sck", qos: .userInteractive)
                try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
                try await s.startCapture()

                self.lock.withLock {
                    self.stream = s
                    self._isRunning = true
                    self._statusMessage = "Streaming \(cfg.width)x\(cfg.height)"
                }
                self.notifyStatus(true, "ScreenCaptureKit live (\(cfg.width)x\(cfg.height))")
                DiagnosticLogger.shared.log("ScreenCaptureKit stream started (\(cfg.width)x\(cfg.height))", category: "vision")
            } catch {
                self.updateStatus(running: false, message: "Capture error: \(error.localizedDescription)")
            }
        }
    }

    public func stop() {
        Task { await self.stopAsync() }
    }

    public func stopAsync() async {
        let old: SCStream? = lock.withLock {
            let s = stream
            stream = nil
            _isRunning = false
            return s
        }
        if let old {
            try? await old.stopCapture()
        }
        notifyStatus(false, "Stopped")
    }

    /// Captures a single on-demand screenshot via SCScreenshotManager (or returns cached live stream frame).
    public func captureSingleFrame() async -> CapturedScreenFrame? {
        if let existing = latestFrame, Date().timeIntervalSince(existing.timestamp) < 1.5 {
            return existing
        }
        guard CGPreflightScreenCaptureAccess() else { return nil }
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            guard let display = content.displays.first else { return nil }
            let myPid = ProcessInfo.processInfo.processIdentifier
            let ownWindows = content.windows.filter { $0.owningApplication?.processID == myPid }
            let filter = SCContentFilter(display: display, excludingWindows: ownWindows)
            let cfg = SCStreamConfiguration()
            cfg.width = 960
            cfg.height = max(240, Int((Double(display.height) * 960.0 / Double(max(1, display.width))).rounded()))
            cfg.showsCursor = true
            let cgImage = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: cfg)
            if let frame = encodeFrame(cgImage: cgImage) {
                lock.withLock { _latestFrame = frame }
                onFrameCaptured?(frame)
                return frame
            }
        } catch {
            DiagnosticLogger.shared.log("Single-frame ScreenCaptureKit error: \(error.localizedDescription)", category: "vision", level: "WARN")
        }
        return latestFrame
    }

    private func encodeFrame(cgImage: CGImage) -> CapturedScreenFrame? {
        let mutableData = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(mutableData, UTType.jpeg.identifier as CFString, 1, nil) else {
            return nil
        }
        CGImageDestinationAddImage(dest, cgImage, [kCGImageDestinationLossyCompressionQuality: 0.72] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }

        let jpeg = mutableData as Data
        let b64 = jpeg.base64EncodedString()
        let digest = Insecure.SHA1.hash(data: Data(b64.prefix(4096).utf8))
        let hash = String(digest.map { String(format: "%02x", $0) }.joined().prefix(16))
        let img = NSImage(cgImage: cgImage, size: NSSize(width: cgImage.width, height: cgImage.height))

        return CapturedScreenFrame(
            base64JPEG: b64,
            sha1Prefix: hash,
            width: cgImage.width,
            height: cgImage.height,
            timestamp: Date(),
            previewImage: img
        )
    }

    private func updateStatus(running: Bool, message: String) {
        lock.withLock {
            _isRunning = running
            _statusMessage = message
        }
        notifyStatus(running, message)
    }

    private func notifyStatus(_ active: Bool, _ msg: String) {
        onStatusChanged?(active, msg)
    }

    public func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sampleBuffer.isValid else { return }
        let now = Date().timeIntervalSince1970
        let shouldEmit = lock.withLock { () -> Bool in
            if now - lastEmitTime < minIntervalSec * 0.85 { return false }
            lastEmitTime = now
            return true
        }
        guard shouldEmit, let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let ciImage = CIImage(cvImageBuffer: pixelBuffer)
        guard let cgImage = ciContext.createCGImage(ciImage, from: ciImage.extent),
              let frame = encodeFrame(cgImage: cgImage) else { return }

        lock.withLock { _latestFrame = frame }
        onFrameCaptured?(frame)
    }

    public func stream(_ stream: SCStream, didStopWithError error: Error) {
        lock.withLock {
            _isRunning = false
            self.stream = nil
            _statusMessage = "Stream interrupted"
        }
        notifyStatus(false, "Stream interrupted: \(error.localizedDescription)")
    }
}
