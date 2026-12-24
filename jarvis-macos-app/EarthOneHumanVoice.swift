import Foundation
import AppKit
import AVFoundation
import Carbon

// MARK: - Installed Voice Descriptor

struct InstalledHumanVoice: Identifiable, Hashable {
    let id: String // AVSpeechSynthesisVoice.identifier
    let name: String
    let language: String
    let qualityLabel: String
    let qualityRank: Int
}

// MARK: - Flagship Human-Like Voice Engine (Backend Neural TTS + Apple Premium/Siri Prosody Engine)

@MainActor
final class EarthOneHumanVoiceEngine: NSObject, ObservableObject, AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate {
    static let shared = EarthOneHumanVoiceEngine()

    @Published var isSpeaking: Bool = false
    @Published var isLoadingAudio: Bool = false
    @Published var selectedVoiceIdentifier: String = UserDefaults.standard.string(forKey: "one_selected_apple_voice_id") ?? "auto" {
        didSet { UserDefaults.standard.set(selectedVoiceIdentifier, forKey: "one_selected_apple_voice_id") }
    }
    @Published var installedVoices: [InstalledHumanVoice] = []
    @Published var hasPremiumOrEnhancedZhVoice: Bool = false
    @Published var activeVoiceDisplayName: String = "自动择优人声"

    private var audioPlayer: AVAudioPlayer?
    private let synth = AVSpeechSynthesizer()
    private var playbackTask: Task<Void, Never>?
    private var chunkContinuation: CheckedContinuation<Void, Never>?

    override init() {
        super.init()
        synth.delegate = self
        refreshInstalledVoices()
    }

    func refreshInstalledVoices() {
        let all = AVSpeechSynthesisVoice.speechVoices()
        var list: [InstalledHumanVoice] = []
        var foundHighQualityZh = false

        for v in all {
            let lang = v.language
            let lower = lang.lowercased()
            guard lower.hasPrefix("zh") || lower.hasPrefix("en") || lower.hasPrefix("ar") || lower.hasPrefix("ja") || lower.hasPrefix("fr") || lower.hasPrefix("de") || lower.hasPrefix("es") || lower.hasPrefix("ru") else {
                continue
            }
            let idLow = v.identifier.lowercased()
            // Skip novelty/robotic joke voices on macOS
            let noveltyNames = ["albert", "bad news", "bahh", "bells", "boing", "bubbles", "cellos", "wobble", "good news", "jester", "organ", "superstar", "trinoids", "whisper", "zarvox", "fred", "junior", "kathy", "ralph"]
            if noveltyNames.contains(v.name.lowercased()) { continue }

            let rank: Int
            let qLabel: String
            if v.quality == .premium || idLow.contains("premium") {
                rank = 100
                qLabel = "神经网络高清"
            } else if idLow.contains("siri") {
                rank = 90
                qLabel = "Siri 真人"
            } else if v.quality == .enhanced || idLow.contains("enhanced") {
                rank = 75
                qLabel = "增强拟真"
            } else {
                rank = 20
                qLabel = "标准"
            }

            if lower.hasPrefix("zh") && rank >= 75 {
                foundHighQualityZh = true
            }
            list.append(InstalledHumanVoice(id: v.identifier, name: v.name, language: lang, qualityLabel: qLabel, qualityRank: rank))
        }

        list.sort { a, b in
            if a.qualityRank != b.qualityRank { return a.qualityRank > b.qualityRank }
            let aZh = a.language.lowercased().hasPrefix("zh") ? 1 : 0
            let bZh = b.language.lowercased().hasPrefix("zh") ? 1 : 0
            if aZh != bZh { return aZh > bZh }
            return a.name < b.name
        }

        self.installedVoices = list
        self.hasPremiumOrEnhancedZhVoice = foundHighQualityZh
        if let best = pickBestVoice(for: "zh-CN") {
            let q = (best.quality == .premium || best.identifier.lowercased().contains("siri")) ? "高清拟真" : (best.quality == .enhanced ? "增强人声" : "基础语音")
            self.activeVoiceDisplayName = "\(best.name) (\(q))"
        }
    }

    func stop() {
        playbackTask?.cancel()
        playbackTask = nil
        audioPlayer?.stop()
        audioPlayer = nil
        if let cont = chunkContinuation {
            chunkContinuation = nil
            cont.resume()
        }
        if synth.isSpeaking {
            synth.stopSpeaking(at: .immediate)
        }
        isSpeaking = false
        isLoadingAudio = false
    }

    func toggleSpeak(text: String, languageCode: String = "zh", rate: Float = 0.48, apiOrigin: String = "", authToken: String = "") {
        if isSpeaking || isLoadingAudio {
            stop()
            return
        }
        speak(text: text, languageCode: languageCode, rate: rate, apiOrigin: apiOrigin, authToken: authToken)
    }

    func speak(text: String, languageCode: String = "zh", rate: Float = 0.48, apiOrigin: String = "", authToken: String = "") {
        stop()
        let cleaned = sanitizeForSpeech(text)
        guard !cleaned.isEmpty else { return }

        // If user's own EARTH ONE server provides /api/ai/tts, try it first; otherwise play immediately with Apple Natural Prosody Engine
        if !apiOrigin.isEmpty && !authToken.isEmpty {
            isSpeaking = true
            isLoadingAudio = true
            playbackTask = Task { [weak self] in
                guard let self else { return }
                if let audioData = await self.fetchBackendNeuralTTS(text: String(cleaned.prefix(1200)), languageCode: languageCode, apiOrigin: apiOrigin, authToken: authToken),
                   !audioData.isEmpty, !Task.isCancelled {
                    self.isLoadingAudio = false
                    await self.playAudioDataAndWait(audioData)
                    if !Task.isCancelled { self.isSpeaking = false }
                    return
                }
                if Task.isCancelled { return }
                self.isLoadingAudio = false
                self.speakWithHumanProsody(cleaned, languageCode: languageCode, rate: rate)
            }
        } else {
            speakWithHumanProsody(cleaned, languageCode: languageCode, rate: rate)
        }
    }

    private func fetchBackendNeuralTTS(text: String, languageCode: String, apiOrigin: String, authToken: String) async -> Data? {
        guard let url = URL(string: "\(apiOrigin)/api/ai/tts") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 4
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["text": text, "language": languageCode])
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse,
              http.statusCode == 200,
              let mime = http.mimeType?.lowercased(),
              (mime.contains("audio") || mime.contains("octet-stream")) else {
            return nil
        }
        return data
    }

    private func playAudioDataAndWait(_ data: Data) async {
        do {
            let player = try AVAudioPlayer(data: data)
            player.delegate = self
            player.prepareToPlay()
            self.audioPlayer = player
            await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
                self.chunkContinuation = cont
                if !player.play() {
                    self.chunkContinuation = nil
                    cont.resume()
                }
            }
        } catch {
            // Fall through cleanly
        }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in
            if let cont = self.chunkContinuation {
                self.chunkContinuation = nil
                cont.resume()
            }
        }
    }

    // MARK: - Apple Natural Human Prosody Engine (Sentence Breathing + Best Premium/Siri Voice)

    private func speakWithHumanProsody(_ text: String, languageCode: String, rate: Float) {
        let locale = EarthOneLibraryStore.speechLocale(for: languageCode)
        let voice = pickBestVoice(for: locale)
        if let v = voice {
            let q = (v.quality == .premium || v.identifier.lowercased().contains("siri")) ? "高清拟真" : (v.quality == .enhanced ? "增强人声" : "标准")
            activeVoiceDisplayName = "\(v.name) (\(q))"
        }

        let sentences = splitIntoNaturalSentences(text)
        guard !sentences.isEmpty else { return }
        isSpeaking = true

        // Natural human cadence: slight breathing pause between sentences, gentle pitch contour for questions
        let clampedRate = min(0.58, max(0.40, rate))
        for (idx, sentence) in sentences.enumerated() {
            let u = AVSpeechUtterance(string: sentence)
            u.voice = voice
            u.rate = clampedRate
            if sentence.hasSuffix("？") || sentence.hasSuffix("?") {
                u.pitchMultiplier = 1.03
            } else if sentence.hasSuffix("！") || sentence.hasSuffix("!") {
                u.pitchMultiplier = 1.02
            } else {
                u.pitchMultiplier = 0.99
            }
            u.preUtteranceDelay = idx == 0 ? 0.0 : 0.06
            u.postUtteranceDelay = (sentence.hasSuffix("\n") || sentence.count > 45) ? 0.22 : 0.12
            synth.speak(u)
        }
    }

    private func pickBestVoice(for locale: String) -> AVSpeechSynthesisVoice? {
        if selectedVoiceIdentifier != "auto",
           let explicit = AVSpeechSynthesisVoice(identifier: selectedVoiceIdentifier) {
            return explicit
        }
        let prefix = String(locale.prefix(2)).lowercased()
        let noveltyNames = ["albert", "bad news", "bahh", "bells", "boing", "bubbles", "cellos", "wobble", "good news", "jester", "organ", "superstar", "trinoids", "whisper", "zarvox", "fred", "junior", "kathy", "ralph"]
        let candidates = AVSpeechSynthesisVoice.speechVoices().filter {
            $0.language.lowercased().hasPrefix(prefix) && !noveltyNames.contains($0.name.lowercased())
        }
        let sorted = candidates.sorted { a, b in
            voiceScore(a, targetLocale: locale) > voiceScore(b, targetLocale: locale)
        }
        return sorted.first ?? AVSpeechSynthesisVoice(language: locale) ?? AVSpeechSynthesisVoice(language: "zh-CN")
    }

    private func voiceScore(_ v: AVSpeechSynthesisVoice, targetLocale: String) -> Int {
        var score = 0
        if v.language.lowercased() == targetLocale.lowercased() { score += 30 }
        let idLow = v.identifier.lowercased()
        if v.quality == .premium || idLow.contains("premium") { score += 120 }
        else if idLow.contains("siri") { score += 105 }
        else if v.quality == .enhanced || idLow.contains("enhanced") { score += 80 }
        // Prefer warm female/male standard Mandarin voices over legacy robotic ones
        if v.name.lowercased().contains("lili") || v.name.lowercased().contains("yating") || v.name.lowercased().contains("meijia") || v.name.lowercased().contains("zoe") || v.name.lowercased().contains("ava") {
            score += 15
        }
        return score
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in
            if !synthesizer.isSpeaking {
                self.isSpeaking = false
            }
        }
    }

    func openAppleVoiceDownloadSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.Accessibility-Settings.extension?SpokenContent") {
            NSWorkspace.shared.open(url)
        }
    }

    private func sanitizeForSpeech(_ text: String) -> String {
        var s = text
        for token in ["**", "##", "###", "#", "`", "•", "—"] {
            s = s.replacingOccurrences(of: token, with: "")
        }
        s = s.replacingOccurrences(of: "\r\n", with: "\n")
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func splitIntoNaturalSentences(_ text: String) -> [String] {
        let stopChars = CharacterSet(charactersIn: "。！？；!?;.\n")
        var out: [String] = []
        var buf = ""
        for ch in text {
            buf.append(ch)
            let isStop = ch.unicodeScalars.allSatisfy { stopChars.contains($0) }
            if (isStop && buf.count >= 12) || buf.count >= 140 {
                let t = buf.trimmingCharacters(in: .whitespacesAndNewlines)
                if !t.isEmpty { out.append(t) }
                buf = ""
            }
        }
        let rem = buf.trimmingCharacters(in: .whitespacesAndNewlines)
        if !rem.isEmpty { out.append(rem) }
        return out
    }
}

// MARK: - Global System Hotkey (Option + Space Anywhere on macOS — Zero Siri Setup Needed!)

@MainActor
final class EarthOneGlobalHotkey {
    static let shared = EarthOneGlobalHotkey()
    private var hotKeyRef: EventHotKeyRef?
    private var handlerRef: EventHandlerRef?

    func registerOptionSpace() {
        guard hotKeyRef == nil else { return }
        var eventType = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, _ -> OSStatus in
            Task { @MainActor in
                EarthOneGlobalHotkey.triggerVoiceCompanion()
            }
            return noErr
        }, 1, &eventType, nil, &handlerRef)

        let hotKeyID = EventHotKeyID(signature: OSType(0x454F4E45), id: 1) // 'EONE'
        RegisterEventHotKey(UInt32(49), UInt32(optionKey), hotKeyID, GetApplicationEventTarget(), 0, &hotKeyRef)
    }

    static func triggerVoiceCompanion() {
        NSApp.activate(ignoringOtherApps: true)
        if let win = NSApp.windows.first(where: { $0.title.contains("EARTH ONE") }) {
            win.makeKeyAndOrderFront(nil)
        }
        EarthOneAppStore.shared.selectedTab = .library
        let lib = EarthOneLibraryStore.shared
        lib.voiceAutoSpeakReply = true
        if lib.activeReaderBook != nil {
            lib.showAIPanel = true
            lib.readerSideTab = 0
            lib.toggleVoiceForReader()
        } else {
            lib.showScholarSheet = true
            lib.toggleVoiceForScholar()
        }
    }
}
