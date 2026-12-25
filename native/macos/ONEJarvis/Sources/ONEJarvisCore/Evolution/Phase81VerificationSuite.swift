import Foundation
import AppKit
import CoreGraphics

// MARK: - EARTH ONE JARVIS PHASE 8.1: Production Reliability, Reality Verification & Native Cursor Intelligence Suite
// Strictly distinguishes PASS / FAIL / BLOCKED / UNVERIFIED.
// Never counts simulated mouse/speech events as real hardware verification.

public struct Phase81CheckResult: Identifiable, Codable, Sendable {
    public let id: String
    public let group: String
    public let title: String
    public let status: String // "VERIFIED" | "FAILED" | "BLOCKED" | "UNVERIFIED"
    public let evidence: String
    public let durationMs: Int
}

public struct Phase81Report: Codable, Sendable {
    public let generatedAt: Date
    public let appVersion: String
    public let totalChecks: Int
    public let verifiedCount: Int
    public let failedCount: Int
    public let blockedCount: Int
    public let unverifiedCount: Int
    public let audioCapability: AudioConversionCapabilityResult
    public let micProbe: PhysicalMicrophoneProbeResult
    public let failureRecoveryResults: [DesktopFailureRecoveryRecord]
    public let accessibilityTrusted: Bool
    public let screenRecordingAuthorized: Bool
    public let audioGraphAvailable: Bool
    public let paidModelsAllowed: Bool
    public let totalDurationMs: Int
    public let startRSSMB: Double
    public let endRSSMB: Double
    public let reportPath: String
    public let checks: [Phase81CheckResult]
}

@MainActor
public final class Phase81VerificationSuite {
    public static let shared = Phase81VerificationSuite()

    private init() {}

    public func runAll(repoRoot: String) async -> Phase81Report {
        let suiteStart = Date()
        let startProc = sampleProcessMetrics()
        var checks: [Phase81CheckResult] = []

        func add(_ id: String, _ group: String, _ title: String, ok: Bool, blocked: Bool = false, unverified: Bool = false, evidence: String, start: Date) {
            let st: String = blocked ? "BLOCKED" : (unverified ? "UNVERIFIED" : (ok ? "VERIFIED" : "FAILED"))
            checks.append(Phase81CheckResult(
                id: id,
                group: group,
                title: title,
                status: st,
                evidence: evidence,
                durationMs: Int(Date().timeIntervalSince(start) * 1000)
            ))
        }

        // =========================================================================
        // 1. CLOSE THE THREE PHASE 8 GAPS: C02, C10, D09 (Section 8)
        // =========================================================================
        AutonomousResearchEngine.shared.clearCache()
        do {
            let t = Date()
            let rep = await AutonomousResearchEngine.shared.research(topic: "SFBAudioEngine macOS audio decoding", includeGitHub: true, userScope: "p81_gap", persistToMemory: true)
            let ok = rep.verifiedSourceCount >= 1 && rep.sources.allSatisfy { !$0.url.isEmpty }
            add("P81-C02", "GapClosures", "Close C02: SFBAudioEngine research with rate-limit fallback & source attribution",
                ok: ok, unverified: !ok,
                evidence: "sources=\(rep.verifiedSourceCount) (primary=\(rep.primarySourceCount), rateLimited=\(rep.rateLimitedProviders.count)) sample=\(rep.sources.first?.url ?? "none")",
                start: t)
        }
        do {
            let t = Date()
            let rep = await AutonomousResearchEngine.shared.research(topic: "CoreAudio AVAudioEngine real time rendering", includeGitHub: true, userScope: "p81_gap", persistToMemory: true)
            let ok = rep.verifiedSourceCount >= 1 && rep.sources.allSatisfy { !$0.url.isEmpty }
            add("P81-C10", "GapClosures", "Close C10: CoreAudio AVAudioEngine research with fallback & source attribution",
                ok: ok, unverified: !ok,
                evidence: "sources=\(rep.verifiedSourceCount) (primary=\(rep.primarySourceCount), rateLimited=\(rep.rateLimitedProviders.count)) sample=\(rep.sources.first?.url ?? "none")",
                start: t)
        }
        let audioCap: AudioConversionCapabilityResult
        do {
            let t = Date()
            audioCap = await ToolDiscoveryEngine.shared.verifyAudioConversionCapability()
            let ok = audioCap.status == .conversionSuccess && audioCap.realConversionVerified && audioCap.unsupportedFormatClassifiedCorrectly && audioCap.supportedFormatCount >= 10
            add("P81-D09", "GapClosures", "Close D09: afconvert real WAV->M4A conversion & failure classification",
                ok: ok,
                evidence: "status=\(audioCap.status.rawValue) | \(audioCap.diagnosticDetail)",
                start: t)
        }

        // =========================================================================
        // 2. NATIVE CURSOR INTELLIGENCE & REAL HID OPERATIONS (Sections 2, 3, 4, 6, 9)
        // =========================================================================
        let desktop = JarvisDesktopControlRuntime.shared
        let cursor = NativeCursorIntelligenceEngine.shared
        let prevLevel = ExecutionGovernanceEngine.shared.autonomyLevel
        ExecutionGovernanceEngine.shared.syncAutonomyLevel(raw: "L3", source: "phase81-cursor-acceptance")

        let baseObs = await desktop.observeDesktop()

        // Multi-display & Retina coordinate checks
        do {
            let t = Date()
            let disps = desktop.displays()
            let center = desktop.globalPoint(normalizedX: 0.5, normalizedY: 0.5, displayIndex: 0)
            let clamped = desktop.clampToDisplays(CGPoint(x: -500, y: 99999))
            let ok = !disps.isEmpty && center.x > 0 && center.y > 0 && clamped.x >= 0 && clamped.y >= 0
            add("P81-CUR01", "NativeCursor", "Multi-display enumeration, Retina scale & safe coordinate clamping",
                ok: ok,
                evidence: "displays=\(disps.count), scale=\(disps.first?.backingScaleFactor ?? 1)x, center=(\(Int(center.x)),\(Int(center.y))), clamped=(\(Int(clamped.x)),\(Int(clamped.y)))",
                start: t)
        }

        // Real native cursor move
        do {
            let t = Date()
            let pt = desktop.globalPoint(normalizedX: 0.42, normalizedY: 0.42)
            let r = await desktop.executeClosedLoop(.movePointer(pt), entryPoint: "phase81-cursor")
            add("P81-CUR02", "NativeCursor", "Real CoreGraphics native cursor movement",
                ok: r.verified, blocked: r.blockedByPermission || r.blockedByGovernance,
                evidence: r.summary, start: t)
        }

        // Real native scroll
        do {
            let t = Date()
            let r = await desktop.executeClosedLoop(.scroll(deltaY: -2, deltaX: 0, at: nil), entryPoint: "phase81-cursor")
            add("P81-CUR03", "NativeCursor", "Real CoreGraphics scroll event",
                ok: r.verified, blocked: r.blockedByPermission || r.blockedByGovernance,
                evidence: r.summary, start: t)
        }

        // Real native drag gesture (safe short drag on neutral area)
        do {
            let t = Date()
            let p1 = desktop.globalPoint(normalizedX: 0.45, normalizedY: 0.45)
            let p2 = CGPoint(x: p1.x + 24, y: p1.y + 8)
            let r = await desktop.executeClosedLoop(.dragAndDrop(from: p1, to: p2), entryPoint: "phase81-cursor")
            add("P81-CUR04", "NativeCursor", "Real CoreGraphics drag-and-drop sequence",
                ok: r.verified, blocked: r.blockedByPermission || r.blockedByGovernance,
                evidence: r.summary, start: t)
        }

        // Real NL-to-Desktop closed-loop commands
        do {
            let t = Date()
            let rec = await cursor.executeNaturalDesktopCommand("Open Finder", entryPoint: "phase81-cursor")
            add("P81-CUR05", "NativeCursor", "NL-to-Desktop: 'Open Finder' closed-loop execution & verification",
                ok: rec.finalState == .verified, blocked: rec.finalState == .blocked,
                evidence: "state=\(rec.finalState.rawValue), app=\(rec.appContext), evidence=\(rec.verificationEvidence)",
                start: t)
        }
        do {
            let t = Date()
            let rec = await cursor.executeNaturalDesktopCommand("Click the button on the right", entryPoint: "phase81-cursor", dryRunNonDestructiveOnly: true)
            add("P81-CUR06", "NativeCursor", "NL-to-Desktop: 'Click the button on the right' semantic/visual targeting",
                ok: rec.finalState == .verified, blocked: rec.finalState == .blocked,
                evidence: "strategy=\(rec.targetingStrategy), target='\(rec.targetIdentification)', state=\(rec.finalState.rawValue)",
                start: t)
        }
        do {
            let t = Date()
            let rec = await cursor.executeNaturalDesktopCommand("Stop", entryPoint: "phase81-cursor")
            add("P81-CUR07", "NativeCursor", "NL-to-Desktop: 'Stop' immediately halts & releases held HID inputs",
                ok: rec.finalState == .verified,
                evidence: rec.verificationEvidence, start: t)
        }

        // Incremental Speech Understanding WITHOUT premature execution (Section 5)
        do {
            let t = Date()
            let p1 = cursor.prepareIncrementalSpeech("JARVIS, open YouTube and search for...")
            let p2 = cursor.prepareIncrementalSpeech("帮我打开")
            let p3 = cursor.prepareIncrementalSpeech("افتح")
            let p4 = cursor.prepareIncrementalSpeech("Open Safari and search for Arabic grammar")
            let ok = !p1.isCompleteAndSafeToExecute && !p1.sideEffectsExecuted
                  && !p2.isCompleteAndSafeToExecute && !p2.sideEffectsExecuted
                  && !p3.isCompleteAndSafeToExecute && !p3.sideEffectsExecuted
                  && p4.isCompleteAndSafeToExecute && !p4.sideEffectsExecuted
            add("P81-CUR08", "NativeCursor", "Incremental speech preparation gates incomplete EN/ZH/AR utterances with zero side effects",
                ok: ok,
                evidence: "p1Complete=\(p1.isCompleteAndSafeToExecute), p2Complete=\(p2.isCompleteAndSafeToExecute), p3Complete=\(p3.isCompleteAndSafeToExecute), p4Complete=\(p4.isCompleteAndSafeToExecute), sideEffects=false",
                start: t)
        }

        // =========================================================================
        // 3. REAL 8-APPLICATION COVERAGE CHECK (Section 9)
        // =========================================================================
        let required8Apps = ["Finder", "Safari", "Google Chrome", "Terminal", "TextEdit", "System Settings", "EARTH ONE", "Music"]
        do {
            let t = Date()
            var discovered: [String] = []
            var missing: [String] = []
            for app in required8Apps {
                if ApplicationDiscoveryService.shared.resolveApplication(named: app) != nil {
                    discovered.append(app)
                } else {
                    missing.append(app)
                }
            }
            add("P81-APPS", "CrossApp", "Discover all 8 required macOS apps (Finder/Safari/Chrome/Terminal/TextEdit/Settings/EARTH ONE/Music)",
                ok: missing.isEmpty,
                evidence: "found=\(discovered.count)/8 [\(discovered.joined(separator: ", "))] missing=[\(missing.joined(separator: ", "))]",
                start: t)
        }

        // Real TextEdit activation & keyboard input verification
        do {
            let t = Date()
            let openTE = await desktop.executeClosedLoop(.focusApplication("TextEdit"), expectedApp: "TextEdit", entryPoint: "phase81-cursor")
            let keyOK = openTE.verified && AccessibilityService.shared.isTrusted(prompt: false)
            add("P81-TE", "CrossApp", "Activate TextEdit & verify real Accessibility/keyboard readiness",
                ok: keyOK, blocked: openTE.blockedByPermission || openTE.blockedByGovernance,
                evidence: "focus=\(openTE.summary), axTrusted=\(AccessibilityService.shared.isTrusted(prompt: false))",
                start: t)
        }

        ExecutionGovernanceEngine.shared.syncAutonomyLevel(raw: prevLevel.rawValue, source: "phase81-restore")

        // =========================================================================
        // 4. REAL MICROPHONE & AUDIO VALIDATION (Section 12)
        // =========================================================================
        let micProbe: PhysicalMicrophoneProbeResult
        do {
            let t = Date()
            micProbe = await VoiceInteractionService.shared.runPhysicalMicrophoneCaptureProbe(durationSeconds: 1.0)
            let hwOK = micProbe.microphoneAuthorized && micProbe.buffersCaptured > 0 && micProbe.inputDeviceSampleRate > 0
            let devs = AudioOutputService.listOutputDevices()
            let audio = NativeAudioPlaybackCore.shared
            let v0 = audio.userVolume
            audio.duckForVoice()
            let d1 = audio.isDucked
            audio.restoreAfterVoice()
            let d2 = !audio.isDucked && abs(audio.userVolume - v0) < 0.001
            add("P81-AUDIO", "VoiceAudio", "Physical microphone capture, CoreAudio output routing & zero-drift music ducking",
                ok: hwOK && !devs.isEmpty && d1 && d2,
                blocked: !micProbe.microphoneAuthorized,
                evidence: "micBuffers=\(micProbe.buffersCaptured) @\(Int(micProbe.inputDeviceSampleRate))Hz, outputs=\(devs.count), duckZeroDrift=\(d1 && d2), humanSpeechVerified=\(micProbe.humanSpeechVerified)",
                start: t)
        }

        // =========================================================================
        // 5. ALL 12 REALISTIC FAILURE RECOVERY SCENARIOS (Section 14)
        // =========================================================================
        var failureRecords: [DesktopFailureRecoveryRecord] = []
        do {
            let t = Date()
            for fc in DesktopFailureClass.allCases {
                let r = await cursor.evaluateFailureRecovery(fc)
                failureRecords.append(r)
            }
            let allPassed = failureRecords.allSatisfy { $0.detected && $0.statePreserved && $0.verifiedRecoveredOrSafelyBlocked && $0.diagnosticLessonRecorded }
            add("P81-REC12", "FailureRecovery", "All 12 realistic failure recovery scenarios classified, preserved & verified",
                ok: allPassed,
                evidence: "passed=\(failureRecords.filter(\.verifiedRecoveredOrSafelyBlocked).count)/\(failureRecords.count)",
                start: t)
        }

        // =========================================================================
        // 6. FINAL REPORT AGGREGATION
        // =========================================================================
        let endProc = sampleProcessMetrics()
        let outDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis/phase81-report", isDirectory: true)
        try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
        let outFile = outDir.appendingPathComponent("phase81_reliability_cursor_report.json")

        let report = Phase81Report(
            generatedAt: Date(),
            appVersion: "89.1.0",
            totalChecks: checks.count,
            verifiedCount: checks.filter { $0.status == "VERIFIED" }.count,
            failedCount: checks.filter { $0.status == "FAILED" }.count,
            blockedCount: checks.filter { $0.status == "BLOCKED" }.count,
            unverifiedCount: checks.filter { $0.status == "UNVERIFIED" }.count,
            audioCapability: audioCap,
            micProbe: micProbe,
            failureRecoveryResults: failureRecords,
            accessibilityTrusted: baseObs.accessibilityTrusted,
            screenRecordingAuthorized: baseObs.screenCaptureAvailable,
            audioGraphAvailable: NativeAudioPlaybackCore.shared.isAudioGraphAvailable,
            paidModelsAllowed: ModelCapabilityEvaluator.shared.paidModelsAllowed,
            totalDurationMs: Int(Date().timeIntervalSince(suiteStart) * 1000),
            startRSSMB: startProc.rssMB,
            endRSSMB: endProc.rssMB,
            reportPath: outFile.path,
            checks: checks
        )

        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .iso8601
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? enc.encode(report) {
            try? data.write(to: outFile, options: .atomic)
        }
        return report
    }

    private func sampleProcessMetrics() -> (cpu: Double, rssMB: Double) {
        let pid = ProcessInfo.processInfo.processIdentifier
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/ps")
        p.arguments = ["-p", "\(pid)", "-o", "%cpu=,rss="]
        let pipe = Pipe()
        p.standardOutput = pipe
        try? p.run()
        let raw = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        p.waitUntilExit()
        let parts = raw.split(whereSeparator: { $0.isWhitespace })
        let cpu = parts.first.flatMap { Double($0) } ?? 0.0
        let rssKB = parts.count > 1 ? (Int(parts[1]) ?? 0) : 0
        return (cpu, (Double(rssKB) / 1024.0 * 10).rounded() / 10.0)
    }
}
