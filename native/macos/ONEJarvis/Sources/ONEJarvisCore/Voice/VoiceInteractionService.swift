import Foundation
import AVFoundation
import Speech

public enum VoicePipelinePhase: String, Sendable {
    case idle = "Idle"
    case listening = "Listening"
    case thinking = "Thinking"
    case executing = "Executing"
    case speaking = "Speaking"
}

public struct VoiceInteractionEvent: Identifiable, Codable, Sendable {
    public let id: String
    public let timestamp: Date
    public let eventType: String
    public let detail: String

    public init(id: String = UUID().uuidString, timestamp: Date = Date(), eventType: String, detail: String) {
        self.id = id
        self.timestamp = timestamp
        self.eventType = eventType
        self.detail = detail
    }
}

public struct PhysicalMicrophoneProbeResult: Codable, Sendable {
    public let microphoneAuthorized: Bool
    public let speechAuthorized: Bool
    public let inputDeviceSampleRate: Double
    public let inputChannelCount: Int
    public let buffersCaptured: Int
    public let peakRMS: Float
    public let averageRMS: Float
    public let speechRecognizerAvailable: Bool
    public let ttsVoiceAvailable: Bool
    public let humanSpeechVerified: Bool
    public let pendingHumanStep: String
    public let eventLogPath: String
    public let notes: String
}

/// Native macOS Voice Interaction Service with:
/// - Explicit state machine (`idle -> listening -> thinking -> executing -> speaking`)
/// - Real physical microphone audio capture & hardware diagnostics
/// - Continuous streaming speech recognition + partial live transcription + VAD
/// - Completeness gate so unfinished spoken utterances NEVER trigger side-effect actions
/// - Instant barge-in speech interruption, mid-sentence corrections, and cancellation
@MainActor
public final class VoiceInteractionService: NSObject, ObservableObject {
    public static let shared = VoiceInteractionService()

    @Published public var pipelinePhase: VoicePipelinePhase = .idle
    @Published public private(set) var isListening: Bool = false
    @Published public private(set) var isSpeaking: Bool = false
    @Published public private(set) var voiceActivityDetected: Bool = false
    @Published public private(set) var liveTranscript: String = ""
    @Published public private(set) var micLevel: Float = 0.0
    @Published public private(set) var statusLabel: String = "Voice standby"
    @Published public var voiceRepliesEnabled: Bool = true
    @Published public var continuousModeEnabled: Bool = true
    @Published public private(set) var humanSpeechTestedCount: Int = 0
    @Published public private(set) var voiceEvents: [VoiceInteractionEvent] = []

    private let voiceEventLogURL: URL = {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis/logs", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("voice-validation-events.json")
    }()

    private func recordVoiceEvent(_ type: String, _ detail: String) {
        let ev = VoiceInteractionEvent(eventType: type, detail: DiagnosticLogger.sanitize(detail))
        voiceEvents.append(ev)
        if voiceEvents.count > 120 { voiceEvents.removeFirst(voiceEvents.count - 120) }
        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .iso8601
        if let d = try? enc.encode(voiceEvents) {
            try? d.write(to: voiceEventLogURL, options: .atomic)
        }
    }

    public var onIncrementalTranscript: ((String) -> Void)?
    public var onCompleteUtterance: ((String) -> Void)?
    public var onCorrectionUtterance: ((String) -> Void)?
    public var onCancelRequested: (() -> Void)?

    private var audioEngine: AVAudioEngine?
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    private var silenceCommitWork: DispatchWorkItem?
    private let synthesizer = AVSpeechSynthesizer()
    private let vadThreshold: Float = 0.055

    private override init() {
        super.init()
    }

    public func setAgentPhase(_ phase: VoicePipelinePhase) {
        if phase == .idle && isListening {
            pipelinePhase = .listening
        } else {
            pipelinePhase = phase
        }
    }

    /// Runs a real physical microphone hardware capture probe on this Mac (NO simulated audio!).
    /// Explicitly reports `humanSpeechVerified = false` unless real spoken words are transcribed by a human.
    public func runPhysicalMicrophoneCaptureProbe(durationSeconds: Double = 1.5) async -> PhysicalMicrophoneProbeResult {
        let micAuth = AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
        let speechAuth = SFSpeechRecognizer.authorizationStatus() == .authorized
        let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "zh-CN")) ?? SFSpeechRecognizer()
        let recognizerReady = recognizer?.isAvailable ?? false
        let ttsReady = AVSpeechSynthesisVoice(language: "zh-CN") != nil || AVSpeechSynthesisVoice(language: "en-US") != nil

        guard micAuth else {
            recordVoiceEvent("error", "Microphone TCC not authorized")
            return PhysicalMicrophoneProbeResult(
                microphoneAuthorized: false,
                speechAuthorized: speechAuth,
                inputDeviceSampleRate: 0,
                inputChannelCount: 0,
                buffersCaptured: 0,
                peakRMS: 0,
                averageRMS: 0,
                speechRecognizerAvailable: recognizerReady,
                ttsVoiceAvailable: ttsReady,
                humanSpeechVerified: false,
                pendingHumanStep: "Grant Microphone + Speech Recognition in macOS System Settings, open ONE JARVIS, click Voice, speak a natural command, correct it mid-sentence, and interrupt the spoken response.",
                eventLogPath: voiceEventLogURL.path,
                notes: "Microphone TCC permission not yet granted to ONE JARVIS binary; audio capture skipped honestly."
            )
        }

        final class CaptureStats: @unchecked Sendable {
            let lock = NSLock()
            var buffers = 0
            var peak: Float = 0
            var sum: Float = 0
            func record(rms: Float) {
                lock.withLock {
                    buffers += 1
                    if rms > peak { peak = rms }
                    sum += rms
                }
            }
            func snapshot() -> (Int, Float, Float) {
                lock.withLock { (buffers, peak, buffers > 0 ? sum / Float(buffers) : 0) }
            }
        }

        let stats = CaptureStats()
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        var notes = ""

        if format.sampleRate > 0 {
            input.removeTap(onBus: 0)
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
                var rms: Float = 0
                if let ch = buffer.floatChannelData?[0] {
                    let n = Int(buffer.frameLength)
                    var s: Float = 0
                    for i in 0..<n { s += ch[i] * ch[i] }
                    rms = sqrt(s / Float(max(1, n)))
                }
                stats.record(rms: rms)
            }
            do {
                engine.prepare()
                try engine.start()
                try? await Task.sleep(nanoseconds: UInt64(durationSeconds * 1_000_000_000))
                input.removeTap(onBus: 0)
                engine.stop()
                let snap = stats.snapshot()
                notes = "Captured \(snap.0) real audio buffers at \(Int(format.sampleRate))Hz (\(format.channelCount)ch), peakRMS=\(String(format: "%.5f", snap.1)). Human spoken conversation requires physical user speech test."
            } catch {
                notes = "AVAudioEngine start error: \(error.localizedDescription)"
            }
        } else {
            notes = "No valid microphone sample rate reported by AVAudioEngine"
        }

        let snap = stats.snapshot()
        recordVoiceEvent("mic_sample", "buffers=\(snap.0) sampleRate=\(Int(format.sampleRate))Hz peakRMS=\(String(format: "%.5f", snap.1)) avgRMS=\(String(format: "%.5f", snap.2))")
        let pendingStep = !speechAuth
            ? "Approve Speech Recognition permission for ONE JARVIS in System Settings → Privacy & Security → Speech Recognition, then speak live into the Voice button to complete human speech validation."
            : "Click Voice in ONE JARVIS, speak a natural command, test a mid-sentence correction, and interrupt the spoken reply (barge-in)."
        return PhysicalMicrophoneProbeResult(
            microphoneAuthorized: micAuth,
            speechAuthorized: speechAuth,
            inputDeviceSampleRate: format.sampleRate,
            inputChannelCount: Int(format.channelCount),
            buffersCaptured: snap.0,
            peakRMS: snap.1,
            averageRMS: snap.2,
            speechRecognizerAvailable: recognizerReady,
            ttsVoiceAvailable: ttsReady,
            humanSpeechVerified: humanSpeechTestedCount > 0,
            pendingHumanStep: pendingStep,
            eventLogPath: voiceEventLogURL.path,
            notes: notes
        )
    }

    public func startListening() {
        if isSpeaking {
            stopSpeaking()
        }
        stopListening(clearTranscript: false)

        guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized,
              SFSpeechRecognizer.authorizationStatus() == .authorized else {
            statusLabel = "Microphone / Speech permission required"
            PermissionManager.shared.requestCapability(.microphone)
            PermissionManager.shared.requestCapability(.speechRecognition)
            return
        }

        let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "zh-CN")) ?? SFSpeechRecognizer()
        guard let recognizer, recognizer.isAvailable else {
            statusLabel = "Speech recognizer unavailable"
            return
        }

        let engine = AVAudioEngine()
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true

        let inputNode = engine.inputNode
        let format = inputNode.outputFormat(forBus: 0)
        guard format.sampleRate > 0 else {
            statusLabel = "No active microphone input"
            return
        }

        let threshold = vadThreshold
        inputNode.removeTap(onBus: 0)
        inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            request.append(buffer)
            var rms: Float = 0
            if let ch = buffer.floatChannelData?[0] {
                let n = Int(buffer.frameLength)
                var sum: Float = 0
                for i in 0..<n { sum += ch[i] * ch[i] }
                rms = sqrt(sum / Float(max(1, n)))
            }
            let level = min(1.0, rms * 16.0)
            let active = level >= threshold
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.micLevel = level
                self.voiceActivityDetected = active
                if active && self.isSpeaking && level > 0.22 {
                    self.recordVoiceEvent("barge_in_interrupt", "User speech RMS=\(String(format: "%.3f", level)) interrupted TTS playback")
                    self.stopSpeaking()
                }
            }
        }

        do {
            engine.prepare()
            try engine.start()
            self.audioEngine = engine
            self.recognitionRequest = request
            self.isListening = true
            self.pipelinePhase = .listening
            self.liveTranscript = ""
            self.statusLabel = "Listening (VAD active)…"
            DiagnosticLogger.shared.log("Native streaming voice recognition + VAD started", category: "voice")
        } catch {
            statusLabel = "Audio engine failed: \(error.localizedDescription)"
            return
        }

        recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
            Task { @MainActor [weak self] in
                guard let self else { return }
                if let result {
                    let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !text.isEmpty else { return }
                    self.liveTranscript = text
                    self.recordVoiceEvent(result.isFinal ? "final_transcript" : "partial_transcript", text)
                    self.onIncrementalTranscript?(text)

                    let low = text.lowercased()
                    if low == "stop" || low == "cancel" || low == "停止" || low == "取消" || low.contains("立即停止") || low.contains("停下来") {
                        self.silenceCommitWork?.cancel()
                        self.statusLabel = "Cancelled by voice"
                        self.onCancelRequested?()
                        self.stopListening(clearTranscript: false)
                        return
                    }

                    self.silenceCommitWork?.cancel()
                    let parsedPreview = IntentEngine.shared.parse(text)
                    let pauseWait: TimeInterval = result.isFinal ? 0.18 : (parsedPreview.isSufficientlyComplete ? 1.15 : 2.0)

                    let work = DispatchWorkItem { [weak self] in
                        Task { @MainActor [weak self] in
                            guard let self, !self.liveTranscript.isEmpty else { return }
                            let finalUtterance = self.liveTranscript
                            let finalIntent = IntentEngine.shared.parse(finalUtterance)
                            guard finalIntent.isSufficientlyComplete else {
                                self.statusLabel = "Waiting for complete instruction…"
                                return
                            }
                            self.humanSpeechTestedCount += 1
                            self.pipelinePhase = .thinking
                            self.recordVoiceEvent(finalIntent.isCorrection ? "mid_sentence_correction" : "intent_extracted", "\(finalIntent.category.rawValue): \(finalUtterance)")
                            self.stopListening(clearTranscript: false)
                            if finalIntent.isCorrection {
                                self.onCorrectionUtterance?(finalUtterance)
                            } else {
                                self.onCompleteUtterance?(finalUtterance)
                            }
                        }
                    }
                    self.silenceCommitWork = work
                    DispatchQueue.main.asyncAfter(deadline: .now() + pauseWait, execute: work)
                }

                if error != nil && self.isListening {
                    self.stopListening(clearTranscript: false)
                }
            }
        }
    }

    public func stopListening(clearTranscript: Bool = false) {
        silenceCommitWork?.cancel()
        silenceCommitWork = nil
        recognitionTask?.cancel()
        recognitionTask = nil
        recognitionRequest?.endAudio()
        recognitionRequest = nil
        audioEngine?.inputNode.removeTap(onBus: 0)
        audioEngine?.stop()
        audioEngine = nil
        isListening = false
        voiceActivityDetected = false
        micLevel = 0
        if pipelinePhase == .listening { pipelinePhase = .idle }
        if clearTranscript { liveTranscript = "" }
        if statusLabel.hasPrefix("Listening") { statusLabel = "Voice standby" }
    }

    public func speak(_ text: String) {
        guard voiceRepliesEnabled else { return }
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }

        stopSpeaking()
        let utterance = AVSpeechUtterance(string: clean)
        let hasCJK = clean.unicodeScalars.contains { $0.value >= 0x4E00 && $0.value <= 0x9FFF }
        utterance.voice = AVSpeechSynthesisVoice(language: hasCJK ? "zh-CN" : "en-US")
        utterance.rate = 0.50
        isSpeaking = true
        pipelinePhase = .speaking
        recordVoiceEvent("spoken_response", String(clean.prefix(120)))
        synthesizer.speak(utterance)

        let estSeconds = max(1.4, min(10.0, Double(clean.count) * 0.11))
        DispatchQueue.main.asyncAfter(deadline: .now() + estSeconds) { [weak self] in
            guard let self else { return }
            if !self.synthesizer.isSpeaking {
                self.isSpeaking = false
                if self.pipelinePhase == .speaking {
                    self.pipelinePhase = self.isListening ? .listening : .idle
                }
            }
        }
    }

    public func stopSpeaking() {
        if synthesizer.isSpeaking {
            synthesizer.stopSpeaking(at: .immediate)
        }
        isSpeaking = false
        if pipelinePhase == .speaking {
            pipelinePhase = isListening ? .listening : .idle
        }
    }
}
