import Foundation
import AppKit
import AVFoundation
import Carbon

// MARK: - Installed Voice Descriptor

struct InstalledHumanVoice: Identifiable, Hashable {
    let id: String // Voice identifier or name
    let name: String
    let language: String
    let qualityLabel: String
    let qualityRank: Int
}

// MARK: - Flagship Human-Like Voice Engine (Backend Gemini Neural TTS + Guaranteed-Audio AppKit NSSpeechSynthesizer + say Fallback)

@MainActor
final class EarthOneHumanVoiceEngine: NSObject, ObservableObject, AVAudioPlayerDelegate, NSSpeechSynthesizerDelegate {
    static let shared = EarthOneHumanVoiceEngine()

    @Published var isSpeaking: Bool = false
    @Published var isLoadingAudio: Bool = false
    @Published var selectedVoiceIdentifier: String = UserDefaults.standard.string(forKey: "one_selected_apple_voice_id") ?? "auto" {
        didSet { UserDefaults.standard.set(selectedVoiceIdentifier, forKey: "one_selected_apple_voice_id") }
    }
    @Published var installedVoices: [InstalledHumanVoice] = []
    @Published var hasPremiumOrEnhancedZhVoice: Bool = false
    @Published var activeVoiceDisplayName: String = "自动择优人声"
    @Published var voiceStatusText: String = ""

    private var audioPlayer: AVAudioPlayer?
    private var nsSynth: NSSpeechSynthesizer?
    private var sayProcess: Process?
    private var playbackTask: Task<Void, Never>?
    private var chunkContinuation: CheckedContinuation<Void, Never>?
    private var backendTtsKnownUnavailable: Bool = false

    override init() {
        super.init()
        refreshInstalledVoices()
    }

    func refreshInstalledVoices() {
        let all = NSSpeechSynthesizer.availableVoices
        var list: [InstalledHumanVoice] = []
        var foundHighQualityZh = false
        let noveltyNames = Set(["albert", "bad news", "bahh", "bells", "boing", "bubbles", "cellos", "wobble", "good news", "jester", "organ", "superstar", "trinoids", "whisper", "zarvox", "fred", "junior", "kathy", "ralph"])

        for v in all {
            let attrs = NSSpeechSynthesizer.attributes(forVoice: v)
            let name = (attrs[.name] as? String) ?? v.rawValue
            let lang = (attrs[.localeIdentifier] as? String) ?? ""
            let lower = lang.lowercased()
            guard lower.hasPrefix("zh") || lower.hasPrefix("en") || lower.hasPrefix("ar") || lower.hasPrefix("ja") || lower.hasPrefix("fr") || lower.hasPrefix("de") || lower.hasPrefix("es") || lower.hasPrefix("ru") else {
                continue
            }
            if noveltyNames.contains(name.lowercased()) { continue }

            let idLow = v.rawValue.lowercased()
            let rank: Int
            let qLabel: String
            if idLow.contains("premium") {
                rank = 100; qLabel = "神经网络高清"
            } else if idLow.contains("siri") {
                rank = 92; qLabel = "Siri 真人"
            } else if idLow.contains("enhanced") {
                rank = 75; qLabel = "增强拟真"
            } else {
                rank = 25; qLabel = "系统人声"
            }

            if lower.hasPrefix("zh") && rank >= 75 {
                foundHighQualityZh = true
            }
            list.append(InstalledHumanVoice(id: v.rawValue, name: name, language: lang, qualityLabel: qLabel, qualityRank: rank))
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
        if let best = bestVoiceForLanguage("zh") {
            self.activeVoiceDisplayName = "\(best.name) · \(best.qualityLabel)"
        }
    }

    func stop() {
        playbackTask?.cancel()
        playbackTask = nil
        audioPlayer?.stop()
        audioPlayer = nil
        nsSynth?.stopSpeaking()
        nsSynth = nil
        if let proc = sayProcess, proc.isRunning {
            proc.terminate()
        }
        sayProcess = nil
        if let cont = chunkContinuation {
            chunkContinuation = nil
            cont.resume()
        }
        isSpeaking = false
        isLoadingAudio = false
        voiceStatusText = ""
    }

    func testVoice(languageCode: String = "zh", rate: Float = 0.48, apiOrigin: String = "", authToken: String = "") {
        let sample = languageCode.lowercased().hasPrefix("en")
            ? "Hello! EARTH ONE voice reading engine is working clearly."
            : "你好，我是 EARTH ONE 图书馆朗读助手，现在声音已经正常播放了，祝你阅读愉快。"
        speak(text: sample, languageCode: languageCode, rate: rate, apiOrigin: apiOrigin, authToken: authToken)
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

        let sentences = splitIntoNaturalSentences(cleaned)
        guard !sentences.isEmpty else { return }

        isSpeaking = true
        isLoadingAudio = !backendTtsKnownUnavailable && !apiOrigin.isEmpty
        voiceStatusText = isLoadingAudio ? "连接云端真人语音…" : "正在朗读…"

        playbackTask = Task { [weak self] in
            guard let self else { return }

            // Tier 1: Backend Gemini Studio Neural TTS (/api/ai/tts) — fast 2.5s timeout, cached on 404
            if !self.backendTtsKnownUnavailable && !apiOrigin.isEmpty {
                let firstBatch = String(cleaned.prefix(900))
                if let audioData = await self.fetchBackendNeuralTTS(text: firstBatch, languageCode: languageCode, apiOrigin: apiOrigin, authToken: authToken),
                   !audioData.isEmpty, !Task.isCancelled {
                    self.isLoadingAudio = false
                    self.activeVoiceDisplayName = "EARTH ONE 云端真人神经语音"
                    self.voiceStatusText = "正在用云端真人语音朗读…"
                    await self.playAudioDataAndWait(audioData)
                    if !Task.isCancelled {
                        self.isSpeaking = false
                        self.voiceStatusText = ""
                    }
                    return
                }
            }

            if Task.isCancelled { return }
            self.isLoadingAudio = false

            // Tier 2: Direct AppKit NSSpeechSynthesizer (CoreAudio direct, zero sandbox subprocess failure)
            let chosen = self.bestVoiceForLanguage(languageCode)
            let voiceId = chosen?.id ?? NSSpeechSynthesizer.defaultVoice.rawValue
            let voiceName = chosen?.name ?? "系统默认人声"
            self.activeVoiceDisplayName = chosen != nil ? "\(chosen!.name) · \(chosen!.qualityLabel)" : voiceName
            let wpm = Float(max(145, min(250, Int(round(188.0 * (Double(rate) / 0.48))))))

            for (idx, sentence) in sentences.enumerated() {
                if Task.isCancelled { break }
                self.voiceStatusText = "正在朗读 (\(idx + 1)/\(sentences.count))"
                let ok = await self.speakSentenceViaNSSynth(sentence: sentence, voiceIdentifier: voiceId, wpm: wpm)
                if !ok && !Task.isCancelled {
                    // Tier 3: /usr/bin/say fallback
                    await self.speakSentenceViaMacSay(sentence: sentence, voiceName: voiceName, wpm: Int(wpm))
                }
                if Task.isCancelled { break }
                try? await Task.sleep(nanoseconds: 130_000_000)
            }

            if !Task.isCancelled {
                self.isSpeaking = false
                self.voiceStatusText = ""
            }
        }
    }

    private func speakSentenceViaNSSynth(sentence: String, voiceIdentifier: String, wpm: Float) async -> Bool {
        let synth = NSSpeechSynthesizer(voice: NSSpeechSynthesizer.VoiceName(rawValue: voiceIdentifier)) ?? NSSpeechSynthesizer()
        synth.delegate = self
        synth.rate = wpm
        synth.volume = 1.0
        self.nsSynth = synth

        let startedAt = Date()
        var started = false
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            self.chunkContinuation = cont
            started = synth.startSpeaking(sentence)
            if !started {
                self.chunkContinuation = nil
                cont.resume()
            }
        }
        let elapsed = Date().timeIntervalSince(startedAt)
        return started && elapsed > 0.12
    }

    nonisolated func speechSynthesizer(_ sender: NSSpeechSynthesizer, didFinishSpeaking finishedSpeaking: Bool) {
        Task { @MainActor in
            if let cont = self.chunkContinuation {
                self.chunkContinuation = nil
                cont.resume()
            }
        }
    }

    private func speakSentenceViaMacSay(sentence: String, voiceName: String, wpm: Int) async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/say")
            proc.arguments = ["-r", "\(wpm)", sentence]
            proc.standardOutput = Pipe()
            proc.standardError = Pipe()
            proc.terminationHandler = { _ in
                Task { @MainActor in
                    if self.sayProcess === proc { self.sayProcess = nil }
                    cont.resume()
                }
            }
            self.sayProcess = proc
            do {
                try proc.run()
            } catch {
                self.sayProcess = nil
                cont.resume()
            }
        }
    }

    private func bestVoiceForLanguage(_ languageCode: String) -> InstalledHumanVoice? {
        if selectedVoiceIdentifier != "auto",
           let match = installedVoices.first(where: { $0.id == selectedVoiceIdentifier || $0.name == selectedVoiceIdentifier }) {
            return match
        }
        let prefix = String(languageCode.prefix(2)).lowercased()
        let matches = installedVoices.filter { $0.language.lowercased().hasPrefix(prefix) }
        return matches.first ?? installedVoices.first
    }

    private func fetchBackendNeuralTTS(text: String, languageCode: String, apiOrigin: String, authToken: String) async -> Data? {
        guard let url = URL(string: "\(apiOrigin)/api/ai/tts") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 3.0
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !authToken.isEmpty {
            req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
        }
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["text": text, "language": languageCode])
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse else {
            return nil
        }
        if http.statusCode == 404 || http.statusCode == 501 {
            backendTtsKnownUnavailable = true
            return nil
        }
        guard http.statusCode == 200,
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
            player.volume = 1.0
            player.prepareToPlay()
            self.audioPlayer = player
            await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
                self.chunkContinuation = cont
                if !player.play() {
                    self.chunkContinuation = nil
                    cont.resume()
                }
            }
        } catch {}
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in
            if let cont = self.chunkContinuation {
                self.chunkContinuation = nil
                cont.resume()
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
        // Strip DeepSeek <think>...</think> blocks before speaking
        if let regex = try? NSRegularExpression(pattern: "<think>[\\s\\S]*?</think>", options: []) {
            s = regex.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: "")
        }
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

// MARK: - Global System Hotkey (Option + Space Anywhere on macOS)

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

        let hotKeyID = EventHotKeyID(signature: OSType(0x454F4E45), id: 1)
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
