import Foundation
import AVFoundation
import Speech

/// Native macOS Voice Interaction Service with:
/// - Continuous microphone input + real-time Voice Activity Detection (VAD)
/// - Streaming Apple Speech Recognition with partial live transcription
/// - Completeness gate so unfinished spoken utterances NEVER trigger side-effect actions
/// - Instant barge-in speech interruption, voice corrections ("actually...", "改成..."), and cancellation ("stop"/"停止")
@MainActor
public final class VoiceInteractionService: NSObject, ObservableObject {
    public static let shared = VoiceInteractionService()

    @Published public private(set) var isListening: Bool = false
    @Published public private(set) var isSpeaking: Bool = false
    @Published public private(set) var voiceActivityDetected: Bool = false
    @Published public private(set) var liveTranscript: String = ""
    @Published public private(set) var micLevel: Float = 0.0
    @Published public private(set) var statusLabel: String = "Voice standby"
    @Published public var voiceRepliesEnabled: Bool = true
    @Published public var continuousModeEnabled: Bool = true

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
                // Barge-in: if user speaks loudly while assistant is talking, interrupt TTS immediately
                if active && self.isSpeaking && level > 0.22 {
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
                    self.onIncrementalTranscript?(text)

                    // 1. Immediate voice cancellation detection
                    let low = text.lowercased()
                    if low == "stop" || low == "cancel" || low == "停止" || low == "取消" || low.contains("立即停止") || low.contains("停下来") {
                        self.silenceCommitWork?.cancel()
                        self.statusLabel = "Cancelled by voice"
                        self.onCancelRequested?()
                        self.stopListening(clearTranscript: false)
                        return
                    }

                    // 2. Completeness & VAD silence commit gate — NEVER execute consequential actions on unfinished speech!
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
        synthesizer.speak(utterance)

        let estSeconds = max(1.4, min(10.0, Double(clean.count) * 0.11))
        DispatchQueue.main.asyncAfter(deadline: .now() + estSeconds) { [weak self] in
            if self?.synthesizer.isSpeaking == false {
                self?.isSpeaking = false
            }
        }
    }

    public func stopSpeaking() {
        if synthesizer.isSpeaking {
            synthesizer.stopSpeaking(at: .immediate)
        }
        isSpeaking = false
    }
}
