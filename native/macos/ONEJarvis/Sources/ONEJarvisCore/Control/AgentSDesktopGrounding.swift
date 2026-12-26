import Foundation
import CoreGraphics

// MARK: - ONE Native Intelligence Engine — Agent S Grounding & Reflection Layer (Absorbed from simular-ai/Agent-S, Apache-2.0)
// Fuses Agent S3's Worker Trajectory Reflection (`_generate_reflection`) and ACI (`OSWorldACI`:
// dual AXUIElement + VisionOCR grounding + `resize_coordinates` + `save_to_knowledge`)
// directly onto ONE's canonical `JarvisDesktopControlRuntime.shared` (real macOS CoreGraphics HID).

public enum GroundingSourceKind: String, Codable, Sendable {
    case accessibilitySemantic = "AXUIElement_Semantic"
    case appleVisionOCR = "AppleVisionOCR_Visual"
    case keyboardShortcutFallback = "KeyboardShortcut_Deterministic"
    case unresolved = "UNRESOLVED"
}

public struct AgentSGroundingTarget: Codable, Sendable {
    public let query: String
    public let source: GroundingSourceKind
    public let matchedLabel: String
    public let globalX: Double
    public let globalY: Double
    public let ocrElementsScanned: Int
    public let axElementsScanned: Int
    public let durationMs: Int
}

public struct AgentSTrajectoryReflection: Codable, Sendable {
    public let actionSummary: String
    public let preApp: String
    public let postApp: String
    public let stateProgressed: Bool
    public let stalledDetected: Bool
    public let reflectionNote: String
    public let proceduralLessonSaved: Bool
}

public final class AgentSDesktopGrounding: @unchecked Sendable {
    public static let shared = AgentSDesktopGrounding()

    private init() {}

    /// Absorbed from `gui_agents/s3/agents/grounding.py` (`resize_coordinates` + `get_ocr_elements` + `generate_text_coords`):
    /// Grounds a semantic UI target via AXUIElement first, then live Apple Vision OCR (`~25ms`) for Electron/Canvas apps.
    public func groundTarget(matching query: String) async -> AgentSGroundingTarget {
        let start = Date()
        let desk = JarvisDesktopControlRuntime.shared
        let axNodes = AccessibilityService.shared.inspectFrontmostUIElements(maxCount: 60)

        // 1. Accessibility semantic grounding (highest precision when app exposes AX tree)
        if let hit = axNodes.first(where: { $0.label.localizedCaseInsensitiveContains(query) }) {
            let pt = desk.globalPoint(normalizedX: hit.xPercent / 100.0, normalizedY: hit.yPercent / 100.0)
            return AgentSGroundingTarget(
                query: query, source: .accessibilitySemantic,
                matchedLabel: "\(hit.role) '\(hit.label)'",
                globalX: Double(pt.x), globalY: Double(pt.y),
                ocrElementsScanned: 0, axElementsScanned: axNodes.count,
                durationMs: max(1, Int(Date().timeIntervalSince(start) * 1000))
            )
        }

        // 2. Live Apple Vision OCR visual grounding (essential for Electron apps like VS Code or web canvases!)
        let ocr = await VisionOCRService.shared.locateTextOnLiveScreen(matching: query)
        if ocr.found, let pt = ocr.point {
            return AgentSGroundingTarget(
                query: query, source: .appleVisionOCR,
                matchedLabel: "OCR '\(ocr.matchedText)'",
                globalX: Double(pt.x), globalY: Double(pt.y),
                ocrElementsScanned: ocr.ocrCount, axElementsScanned: axNodes.count,
                durationMs: max(1, Int(Date().timeIntervalSince(start) * 1000))
            )
        }

        return AgentSGroundingTarget(
            query: query, source: .unresolved,
            matchedLabel: "Target '\(query)' not found in AX (\(axNodes.count)) or Vision OCR (\(ocr.ocrCount))",
            globalX: 0, globalY: 0,
            ocrElementsScanned: ocr.ocrCount, axElementsScanned: axNodes.count,
            durationMs: max(1, Int(Date().timeIntervalSince(start) * 1000))
        )
    }

    /// Absorbed from `gui_agents/s3/agents/worker.py` (`_generate_reflection`) + `grounding.py` (`save_to_knowledge`):
    /// Compares pre/post desktop observations, detects stalled unchanged states, and saves verified GUI lessons into procedural memory!
    public func reflectOnAction(
        verification: DesktopActionVerification,
        saveVerifiedLesson: Bool = true,
        userScope: String = "default"
    ) -> AgentSTrajectoryReflection {
        let progressed = verification.verified && (verification.stateChanged || verification.postFrontmostApp != verification.preFrontmostApp || verification.executed)
        let stalled = verification.executed && !verification.stateChanged && verification.preFrameHash == verification.postFrameHash && verification.preFrontmostApp == verification.postFrontmostApp

        var saved = false
        if saveVerifiedLesson && verification.verified {
            let lessonKey = "gui_lesson_\(verification.postFrontmostApp.lowercased().filter { $0.isLetter || $0.isNumber })_\(abs(verification.actionName.hashValue) % 1000)"
            let rec = MemoryService.shared.reconcileFactWithMem0Protocol(
                key: lessonKey,
                candidateFact: "Verified GUI action '\(verification.actionName)' on '\(verification.postFrontmostApp)' (\(verification.latencyMs)ms)",
                tier: .procedural,
                provenance: "AgentSDesktopGrounding",
                userScope: userScope
            )
            saved = (rec.action == .add || rec.action == .update || rec.action == .noop)
        }

        let note: String
        if verification.blockedByPermission {
            note = "Reflected BLOCKED: macOS TCC permission missing; do not retry blindly."
        } else if !verification.verified {
            note = "Reflected FAILED: target verification failed on '\(verification.postFrontmostApp)'; recommend Vision OCR re-grounding or shortcut fallback."
        } else if stalled {
            note = "Reflected STALL_WATCH: action executed on '\(verification.postFrontmostApp)' with identical frame hash; re-observe before repeating."
        } else {
            note = "Reflected PROGRESSED: verified transition '\(verification.preFrontmostApp)' -> '\(verification.postFrontmostApp)' in \(verification.latencyMs)ms."
        }

        return AgentSTrajectoryReflection(
            actionSummary: verification.summary,
            preApp: verification.preFrontmostApp,
            postApp: verification.postFrontmostApp,
            stateProgressed: progressed,
            stalledDetected: stalled,
            reflectionNote: note,
            proceduralLessonSaved: saved
        )
    }
}
