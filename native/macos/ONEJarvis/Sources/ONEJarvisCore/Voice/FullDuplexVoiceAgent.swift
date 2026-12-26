import Foundation

// MARK: - JARVIS ULTIMATE Sections 3 & 12: Real-Time Full-Duplex Bidirectional Voice Agent
// Explicit 3-phase operational state machine: LISTENING -> PREPARING -> EXECUTING
// Implements real RMS VAD, streaming Partial -> Final Transcript accumulation,
// semantic + silence Turn Detection, speculative zero-side-effect pre-warming, and instant Barge-in.

public enum FullDuplexVoicePhase: String, Codable, Sendable {
    case idle = "IDLE"
    case listening = "LISTENING"     // User is speaking; continuously transcribing & analyzing
    case preparing = "PREPARING"     // Clear early target identified; pre-warming tools/plans WITHOUT side effects
    case executing = "EXECUTING"     // Turn finalized & authorized; executing real actions
    case speaking = "SPEAKING"       // Low-latency TTS response active (interruptible via Barge-in)
    case interrupted = "INTERRUPTED" // Barge-in cancelled active speech or execution
}

public struct FullDuplexTurnState: Codable, Sendable {
    public let sessionId: String
    public let phase: FullDuplexVoicePhase
    public let partialTranscript: String
    public let finalTranscript: String
    public let vadSpeechActive: Bool
    public let currentRMS: Float
    public let silenceDurationMs: Int
    public let turnCompleted: Bool
    public let preparedTargets: [String]
    public let sideEffectsExecuted: Bool
    public let bargeInCount: Int
    public let responseLatencyMs: Int
    public let detectedLanguages: [String]
    public let statusNote: String

    public init(
        sessionId: String,
        phase: FullDuplexVoicePhase,
        partialTranscript: String,
        finalTranscript: String,
        vadSpeechActive: Bool,
        currentRMS: Float,
        silenceDurationMs: Int,
        turnCompleted: Bool,
        preparedTargets: [String],
        sideEffectsExecuted: Bool,
        bargeInCount: Int,
        responseLatencyMs: Int,
        detectedLanguages: [String],
        statusNote: String
    ) {
        self.sessionId = sessionId
        self.phase = phase
        self.partialTranscript = partialTranscript
        self.finalTranscript = finalTranscript
        self.vadSpeechActive = vadSpeechActive
        self.currentRMS = currentRMS
        self.silenceDurationMs = silenceDurationMs
        self.turnCompleted = turnCompleted
        self.preparedTargets = preparedTargets
        self.sideEffectsExecuted = sideEffectsExecuted
        self.bargeInCount = bargeInCount
        self.responseLatencyMs = responseLatencyMs
        self.detectedLanguages = detectedLanguages
        self.statusNote = statusNote
    }
}

public final class FullDuplexVoiceAgent: @unchecked Sendable {
    public static let shared = FullDuplexVoiceAgent()

    private let lock = NSLock()
    private var sessionId: String = UUID().uuidString
    private var phase: FullDuplexVoicePhase = .idle
    private var partialTranscript: String = ""
    private var finalTranscript: String = ""
    private var lastVoiceActivityAt: Date = Date()
    private var turnStartedAt: Date = Date()
    private var vadSpeechActive: Bool = false
    private var currentRMS: Float = 0.0
    private var preparedTargets: [String] = []
    private var sideEffectsExecuted: Bool = false
    private var bargeInCount: Int = 0
    private var lastLatencyMs: Int = 0
    private var lastLanguages: [String] = []

    /// RMS threshold for Voice Activity Detection (tuned for 48kHz macOS built-in/external mics)
    public let vadThresholdRMS: Float = 0.015
    /// Minimum trailing silence before Turn Detection declares a complete utterance ready to transition PREPARING -> EXECUTING
    public let turnEndSilenceMs: Int = 650

    public var onPhaseChanged: (@Sendable (FullDuplexTurnState) -> Void)?

    private init() {}

    public func startSession(resetHistory: Bool = false) -> FullDuplexTurnState {
        let state = lock.withLock { () -> FullDuplexTurnState in
            if resetHistory { sessionId = UUID().uuidString }
            phase = .listening
            partialTranscript = ""
            finalTranscript = ""
            preparedTargets = []
            sideEffectsExecuted = false
            turnStartedAt = Date()
            lastVoiceActivityAt = Date()
            return buildSnapshotLocked(turnCompleted: false, note: "Full-duplex session listening (VAD active)")
        }
        onPhaseChanged?(state)
        return state
    }

    /// Processes a real audio buffer RMS energy sample for Voice Activity Detection & automatic Barge-in.
    @discardableResult
    public func ingestAudioLevel(rms: Float, now: Date = Date()) -> FullDuplexTurnState {
        var didBargeIn = false
        let state = lock.withLock { () -> FullDuplexTurnState in
            currentRMS = rms
            if rms >= vadThresholdRMS {
                vadSpeechActive = true
                lastVoiceActivityAt = now
                // Automatic Barge-in if user starts speaking while JARVIS is speaking or executing!
                if phase == .speaking || phase == .executing {
                    phase = .interrupted
                    bargeInCount += 1
                    didBargeIn = true
                    return buildSnapshotLocked(turnCompleted: false, note: "Barge-in detected via VAD (RMS=\(String(format: "%.3f", rms)))")
                }
            } else {
                vadSpeechActive = false
            }
            return buildSnapshotLocked(turnCompleted: false, note: vadSpeechActive ? "Speech active" : "Silence")
        }
        if didBargeIn {
            Task { @MainActor in
                VoiceInteractionService.shared.stopSpeaking()
                NativeCursorIntelligenceEngine.shared.releaseHeldInputStates()
            }
            DiagnosticLogger.shared.log("FullDuplexVoiceAgent barge-in cancelled active speech/execution", category: "voice")
        }
        return state
    }

    /// Streams an incremental partial transcript while the user is STILL speaking.
    /// Transitions LISTENING -> PREPARING when a clear early action target is detected (e.g., "打开 Chrome，搜索一下..."),
    /// while strictly guaranteeing `sideEffectsExecuted == false` until turn completion!
    @discardableResult
    public func ingestPartialTranscript(_ partial: String, userScope: String = "default") -> FullDuplexTurnState {
        let start = Date()
        let cleaned = partial.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = cleaned.lowercased()
        let und = IntentUnderstandingEngine.shared.understand(cleaned, userScope: userScope, recordTurn: false)

        // Identify early deterministic targets we can safely pre-warm (read-only app discovery / plan prep, zero side effects!)
        var warmTargets: [String] = []
        let appHints: [(String, String)] = [
            ("chrome", "Google Chrome"), ("safari", "Safari"), ("finder", "Finder"), ("访达", "Finder"),
            ("terminal", "Terminal"), ("终端", "Terminal"), ("textedit", "TextEdit"), ("youtube", "Safari")
        ]
        for (needle, app) in appHints where lower.contains(needle) {
            _ = ApplicationDiscoveryService.shared.resolveApplication(named: app) // Read-only pre-warm!
            warmTargets.append("Pre-warmed app metadata: \(app)")
            break
        }
        if let firstGoal = und.subgoals.first, !firstGoal.normalizedObjective.isEmpty {
            warmTargets.append("Prepared tentative plan: \(firstGoal.actionKind)")
        }

        let ms = max(1, Int(Date().timeIntervalSince(start) * 1000))
        let state = lock.withLock { () -> FullDuplexTurnState in
            partialTranscript = cleaned
            lastVoiceActivityAt = Date()
            vadSpeechActive = true
            preparedTargets = warmTargets
            sideEffectsExecuted = false // Hard invariant: NEVER execute side effects on partial transcripts!
            lastLatencyMs = ms
            lastLanguages = und.detectedLanguages
            phase = warmTargets.isEmpty ? .listening : .preparing
            return buildSnapshotLocked(
                turnCompleted: false,
                note: warmTargets.isEmpty
                    ? "LISTENING: accumulating partial transcript"
                    : "PREPARING: \(warmTargets.joined(separator: "; ")) (zero side effects until turn completes)"
            )
        }
        onPhaseChanged?(state)
        return state
    }

    /// Finalizes the spoken turn after silence / endpointing or explicit commit.
    /// Transitions PREPARING -> EXECUTING ONLY when intent is complete, unambiguous, and authorized.
    @discardableResult
    public func finalizeTurn(
        finalText: String,
        silenceDurationMs: Int = 700,
        userScope: String = "default",
        allowExecution: Bool = true
    ) -> (state: FullDuplexTurnState, understanding: UnifiedIntentUnderstanding, authorizedToExecute: Bool) {
        let start = Date()
        let cleaned = finalText.trimmingCharacters(in: .whitespacesAndNewlines)
        let und = IntentUnderstandingEngine.shared.understand(cleaned, userScope: userScope, recordTurn: true)
        let silenceOK = silenceDurationMs >= turnEndSilenceMs
        let completeAndSafe = und.isSufficientlyComplete && silenceOK && und.ambiguityScore < 0.65 && !und.requiresUserConfirmation
        let canExecute = allowExecution && completeAndSafe

        let ms = max(1, Int(Date().timeIntervalSince(start) * 1000))
        let state = lock.withLock { () -> FullDuplexTurnState in
            finalTranscript = cleaned
            partialTranscript = cleaned
            vadSpeechActive = false
            lastLatencyMs = ms
            lastLanguages = und.detectedLanguages
            if canExecute {
                phase = .executing
                sideEffectsExecuted = false // Execution caller flips after actual tool runs
            } else if !und.isSufficientlyComplete {
                phase = .listening
            } else {
                phase = .preparing
            }
            let note: String
            if canExecute {
                note = "EXECUTING: Turn complete (\(silenceDurationMs)ms silence), \(und.subgoals.count) subgoal(s) cleared"
            } else if und.requiresUserConfirmation {
                note = "PREPARING (Awaiting confirmation): \(und.confirmationReason ?? "Sensitive action")"
            } else {
                note = "LISTENING/PREPARING: Waiting for complete unambiguous instruction"
            }
            return buildSnapshotLocked(turnCompleted: silenceOK && und.isSufficientlyComplete, silenceOverrideMs: silenceDurationMs, note: note)
        }
        onPhaseChanged?(state)
        return (state, und, canExecute)
    }

    /// Explicit user barge-in / spoken interruption ("停", "Stop", "توقف", or speaking over output).
    @discardableResult
    public func triggerBargeIn(reason: String = "User voice interruption") -> FullDuplexTurnState {
        Task { @MainActor in
            VoiceInteractionService.shared.stopSpeaking()
            NativeCursorIntelligenceEngine.shared.releaseHeldInputStates()
        }
        let state = lock.withLock { () -> FullDuplexTurnState in
            phase = .interrupted
            bargeInCount += 1
            sideEffectsExecuted = false
            return buildSnapshotLocked(turnCompleted: false, note: "Barge-in: \(reason)")
        }
        onPhaseChanged?(state)
        return state
    }

    public func currentState() -> FullDuplexTurnState {
        lock.withLock { buildSnapshotLocked(turnCompleted: phase == .executing, note: "Snapshot") }
    }

    private func buildSnapshotLocked(turnCompleted: Bool, silenceOverrideMs: Int? = nil, note: String) -> FullDuplexTurnState {
        let silMs = silenceOverrideMs ?? (vadSpeechActive ? 0 : Int(Date().timeIntervalSince(lastVoiceActivityAt) * 1000))
        return FullDuplexTurnState(
            sessionId: sessionId,
            phase: phase,
            partialTranscript: partialTranscript,
            finalTranscript: finalTranscript,
            vadSpeechActive: vadSpeechActive,
            currentRMS: currentRMS,
            silenceDurationMs: max(0, silMs),
            turnCompleted: turnCompleted,
            preparedTargets: preparedTargets,
            sideEffectsExecuted: sideEffectsExecuted,
            bargeInCount: bargeInCount,
            responseLatencyMs: lastLatencyMs,
            detectedLanguages: lastLanguages,
            statusNote: note
        )
    }
}
