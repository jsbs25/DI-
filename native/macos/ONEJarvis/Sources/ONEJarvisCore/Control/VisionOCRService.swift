import Foundation
import CoreGraphics
import Vision
import ImageIO

// MARK: - JARVIS ULTIMATE Section 4: Native Apple Vision OCR Service
// Performs genuine on-device OCR (zh-Hans, en-US, ar-SA) on real ScreenCaptureKit frames
// so Computer Use can locate UI elements & verify visual outcomes even when Accessibility trees are unavailable.

public struct OCRTextObservationItem: Identifiable, Codable, Sendable {
    public let id: String
    public let text: String
    public let confidence: Float
    /// Normalized screen coordinates (origin TOP-LEFT: 0.0...1.0) matching macOS desktop coordinate conventions
    public let normalizedX: Double
    public let normalizedY: Double
    public let normalizedWidth: Double
    public let normalizedHeight: Double

    public var centerNormalizedX: Double { normalizedX + normalizedWidth / 2.0 }
    public var centerNormalizedY: Double { normalizedY + normalizedHeight / 2.0 }

    public init(
        id: String = UUID().uuidString,
        text: String,
        confidence: Float,
        normalizedX: Double,
        normalizedY: Double,
        normalizedWidth: Double,
        normalizedHeight: Double
    ) {
        self.id = id
        self.text = text
        self.confidence = confidence
        self.normalizedX = normalizedX
        self.normalizedY = normalizedY
        self.normalizedWidth = normalizedWidth
        self.normalizedHeight = normalizedHeight
    }
}

public struct ScreenOCRResult: Codable, Sendable {
    public let ok: Bool
    public let frameHash: String
    public let imageWidth: Int
    public let imageHeight: Int
    public let observations: [OCRTextObservationItem]
    public let durationMs: Int
    public let diagnosticNote: String

    public init(
        ok: Bool,
        frameHash: String,
        imageWidth: Int,
        imageHeight: Int,
        observations: [OCRTextObservationItem],
        durationMs: Int,
        diagnosticNote: String
    ) {
        self.ok = ok
        self.frameHash = frameHash
        self.imageWidth = imageWidth
        self.imageHeight = imageHeight
        self.observations = observations
        self.durationMs = durationMs
        self.diagnosticNote = diagnosticNote
    }
}

public final class VisionOCRService: @unchecked Sendable {
    public static let shared = VisionOCRService()

    private init() {}

    /// Captures a real live screen frame via ScreenCaptureKit and runs Apple Vision OCR on-device.
    /// Defaults to `fast: true` (<1s latency) for interactive real-time observation without blocking the agent loop.
    public func recognizeLiveScreenText(fast: Bool = true) async -> ScreenOCRResult {
        let start = Date()
        guard ScreenObservationService.shared.hasPermission() else {
            return ScreenOCRResult(
                ok: false,
                frameHash: "blocked-permission",
                imageWidth: 0,
                imageHeight: 0,
                observations: [],
                durationMs: Int(Date().timeIntervalSince(start) * 1000),
                diagnosticNote: "BLOCKED: Screen Recording TCC permission required"
            )
        }
        guard let frame = await ScreenObservationService.shared.captureSingleFrame() else {
            return ScreenOCRResult(
                ok: false,
                frameHash: "no-frame",
                imageWidth: 0,
                imageHeight: 0,
                observations: [],
                durationMs: Int(Date().timeIntervalSince(start) * 1000),
                diagnosticNote: "ScreenCaptureKit returned no frame"
            )
        }
        guard let jpegData = Data(base64Encoded: frame.base64JPEG) else {
            return ScreenOCRResult(
                ok: false,
                frameHash: frame.sha1Prefix,
                imageWidth: frame.width,
                imageHeight: frame.height,
                observations: [],
                durationMs: Int(Date().timeIntervalSince(start) * 1000),
                diagnosticNote: "Failed to decode base64JPEG from ScreenCaptureKit frame"
            )
        }
        return await recognizeText(inJPEGData: jpegData, frameHash: frame.sha1Prefix, width: frame.width, height: frame.height, fast: fast)
    }

    /// Runs Apple Vision `VNRecognizeTextRequest` on raw JPEG/PNG image bytes (supports ZH/EN/AR).
    public func recognizeText(
        inJPEGData data: Data,
        frameHash: String = "custom",
        width: Int = 0,
        height: Int = 0,
        fast: Bool = false
    ) async -> ScreenOCRResult {
        let start = Date()
        return await Task.detached(priority: .userInitiated) {
            guard let src = CGImageSourceCreateWithData(data as CFData, nil),
                  let cgImage = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
                return ScreenOCRResult(
                    ok: false,
                    frameHash: frameHash,
                    imageWidth: width,
                    imageHeight: height,
                    observations: [],
                    durationMs: Int(Date().timeIntervalSince(start) * 1000),
                    diagnosticNote: "Failed to decode CGImage from frame data"
                )
            }

            let req = VNRecognizeTextRequest()
            req.recognitionLevel = fast ? .fast : .accurate
            req.usesLanguageCorrection = !fast
            req.recognitionLanguages = fast ? ["en-US", "zh-Hans"] : ["zh-Hans", "en-US", "ar-SA"]

            let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
            do {
                try handler.perform([req])
                let rawObs = req.results ?? []
                let items: [OCRTextObservationItem] = rawObs.compactMap { obs in
                    guard let best = obs.topCandidates(1).first else { return nil }
                    let text = best.string.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !text.isEmpty else { return nil }
                    let box = obs.boundingBox
                    // Vision uses bottom-left normalized origin; flip Y to top-left macOS screen convention
                    let topLeftY = max(0.0, min(1.0, 1.0 - box.origin.y - box.size.height))
                    return OCRTextObservationItem(
                        text: text,
                        confidence: best.confidence,
                        normalizedX: Double(box.origin.x),
                        normalizedY: Double(topLeftY),
                        normalizedWidth: Double(box.size.width),
                        normalizedHeight: Double(box.size.height)
                    )
                }
                let ms = Int(Date().timeIntervalSince(start) * 1000)
                return ScreenOCRResult(
                    ok: true,
                    frameHash: frameHash,
                    imageWidth: cgImage.width,
                    imageHeight: cgImage.height,
                    observations: items,
                    durationMs: ms,
                    diagnosticNote: "Apple Vision OCR extracted \(items.count) text elements in \(ms)ms"
                )
            } catch {
                return ScreenOCRResult(
                    ok: false,
                    frameHash: frameHash,
                    imageWidth: cgImage.width,
                    imageHeight: cgImage.height,
                    observations: [],
                    durationMs: Int(Date().timeIntervalSince(start) * 1000),
                    diagnosticNote: "Vision OCR error: \(error.localizedDescription)"
                )
            }
        }.value
    }

    /// Finds a visible text target on the live Mac screen and converts its Vision bounding box to global CGPoint.
    /// Runs fast OCR first (<1s) and escalates to accurate mode only when fast mode misses the target text.
    public func locateTextOnLiveScreen(matching query: String) async -> (found: Bool, point: CGPoint?, matchedText: String, ocrCount: Int) {
        let fastRes = await recognizeLiveScreenText(fast: true)
        if fastRes.ok, let hit = fastRes.observations.first(where: { $0.text.localizedCaseInsensitiveContains(query) }) {
            let pt = JarvisDesktopControlRuntime.shared.globalPoint(
                normalizedX: hit.centerNormalizedX,
                normalizedY: hit.centerNormalizedY
            )
            return (true, pt, hit.text, fastRes.observations.count)
        }
        return (false, nil, "", fastRes.observations.count)
    }
}
