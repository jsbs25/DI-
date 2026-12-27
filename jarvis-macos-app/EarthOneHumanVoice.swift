import Foundation
import AppKit
import AVFoundation
import Carbon

// MARK: - Installed Local Voice Descriptor

struct InstalledHumanVoice: Identifiable, Hashable {
    let id: String
    let name: String
    let language: String
    let qualityLabel: String
    let qualityRank: Int
}

// MARK: - Flagship Human-Like Voice Engine (LIVE Server POST /api/ai/tts audioBase64 -> AVAudioPlayer + Local Fallback)

@MainActor
final class EarthOneHumanVoiceEngine: NSObject, ObservableObject, AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate {
    static let shared = EarthOneHumanVoiceEngine()

    @Published var isSpeaking: Bool = false
    @Published var isLoadingAudio: Bool = false
    @Published var selectedVoiceGender: String = UserDefaults.standard.string(forKey: "one_tts_voice_gender") ?? "female" {
        didSet { UserDefaults.standard.set(selectedVoiceGender, forKey: "one_tts_voice_gender") }
    }
    @Published var selectedVoiceIdentifier: String = UserDefaults.standard.string(forKey: "one_selected_apple_voice_id") ?? "auto" {
        didSet { UserDefaults.standard.set(selectedVoiceIdentifier, forKey: "one_selected_apple_voice_id") }
    }
    @Published var installedVoices: [InstalledHumanVoice] = []
    @Published var hasPremiumOrEnhancedZhVoice: Bool = false
    @Published var activeVoiceDisplayName: String = "Gemini 2.5 真人神经语音"
    @Published var voiceStatusText: String = ""

    private var audioPlayer: AVAudioPlayer?
    private let avSynth = AVSpeechSynthesizer()
    private var sayProcess: Process?
    private var playbackTask: Task<Void, Never>?
    private var chunkContinuation: CheckedContinuation<Void, Never>?
    private var instantPhraseCache: [String: (Data, String)] = [:]

    override init() {
        super.init()
        avSynth.delegate = self
        refreshInstalledVoices()
        Task { await self.prewarmInstantPhrases() }
    }

    /// Pre-warms ultra-natural Gemini 2.5 Studio TTS audio for instant <50ms ChatGPT-grade responses
    func prewarmInstantPhrases() async {
        let origin = EarthOneLibraryStore.shared.baseURL
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")
        for phrase in ["我在", "好，马上办", "搞定了"] {
            if instantPhraseCache[phrase] != nil { continue }
            if let res = await fetchLiveServerHumanTTS(text: phrase, languageCode: "zh", apiOrigin: origin, authToken: token, module: "jarvis") {
                instantPhraseCache[phrase] = res
            }
        }
    }

    func refreshInstalledVoices() {
        let all = AVSpeechSynthesisVoice.speechVoices()
        var list: [InstalledHumanVoice] = []
        var foundHighQualityZh = false
        let noveltyNames = Set(["albert", "bad news", "bahh", "bells", "boing", "bubbles", "cellos", "wobble", "good news", "jester", "organ", "superstar", "trinoids", "whisper", "zarvox", "fred", "junior", "kathy", "ralph"])

        for v in all {
            let name = v.name
            let lang = v.language
            let lower = lang.lowercased()
            guard lower.hasPrefix("zh") || lower.hasPrefix("en") || lower.hasPrefix("ar") || lower.hasPrefix("ja") || lower.hasPrefix("fr") || lower.hasPrefix("de") || lower.hasPrefix("es") || lower.hasPrefix("ru") else {
                continue
            }
            if noveltyNames.contains(name.lowercased()) { continue }

            let idLow = v.identifier.lowercased()
            let rank: Int
            let qLabel: String
            if v.quality == .premium || idLow.contains("premium") { rank = 100; qLabel = "神经网络高清" }
            else if idLow.contains("siri") { rank = 92; qLabel = "Siri 真人" }
            else if v.quality == .enhanced || idLow.contains("enhanced") { rank = 75; qLabel = "增强拟真" }
            else { rank = 25; qLabel = "系统兜底" }

            if lower.hasPrefix("zh") && rank >= 75 { foundHighQualityZh = true }
            list.append(InstalledHumanVoice(id: v.identifier, name: name, language: lang, qualityLabel: qLabel, qualityRank: rank))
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
    }

    func stop() {
        playbackTask?.cancel()
        playbackTask = nil
        audioPlayer?.stop()
        audioPlayer = nil
        if avSynth.isSpeaking || avSynth.isPaused {
            avSynth.stopSpeaking(at: .immediate)
        }
        if let proc = sayProcess, proc.isRunning { proc.terminate() }
        sayProcess = nil
        if let cont = chunkContinuation {
            chunkContinuation = nil
            cont.resume()
        }
        isSpeaking = false
        isLoadingAudio = false
        voiceStatusText = ""
        JarvisMusicEngine.shared.restoreAfterVoice()
    }

    func testVoice(languageCode: String = "zh", rate: Float = 0.48, apiOrigin: String = "", authToken: String = "") {
        let sample = languageCode.lowercased().hasPrefix("en")
            ? "Hello! EARTH ONE Gemini studio human voice is now live and crystal clear."
            : "你好，我是 EARTH ONE 图书馆真人语音引擎，现在已直连你服务器的高清神经网络真人声音，祝你阅读愉快。"
        speak(text: sample, languageCode: languageCode, rate: rate, apiOrigin: apiOrigin, authToken: authToken, module: "library")
    }

    func toggleSpeak(text: String, languageCode: String = "zh", rate: Float = 0.48, apiOrigin: String = "", authToken: String = "", module: String = "library") {
        if isSpeaking || isLoadingAudio {
            stop()
            return
        }
        speak(text: text, languageCode: languageCode, rate: rate, apiOrigin: apiOrigin, authToken: authToken, module: module)
    }

    func speak(text: String, languageCode: String = "zh", rate: Float = 0.48, apiOrigin: String = "", authToken: String = "", module: String = "library") {
        stop()
        let cleaned = sanitizeForSpeech(text)
        guard !cleaned.isEmpty else { return }
        JarvisMusicEngine.shared.duckForVoice()

        // Zero-latency instant cache hit (< 20ms playback!)
        if let cached = instantPhraseCache[cleaned] {
            isSpeaking = true
            isLoadingAudio = false
            activeVoiceDisplayName = cached.1
            playbackTask = Task { [weak self] in
                guard let self else { return }
                let playbackSpeed = max(0.85, min(1.35, Float(rate / 0.48)))
                await self.playAudioDataAndWait(cached.0, playbackRate: playbackSpeed)
                if !Task.isCancelled {
                    self.isSpeaking = false
                    self.voiceStatusText = ""
                    JarvisMusicEngine.shared.restoreAfterVoice()
                }
            }
            return
        }

        // Server POST /api/ai/tts accepts up to 600 chars per call; chunk naturally around 260 chars for fast first-byte!
        let chunks = splitIntoNaturalChunks(cleaned, maxChars: 260)
        guard !chunks.isEmpty else { return }

        let origin = apiOrigin.isEmpty ? EarthOneLibraryStore.shared.baseURL : apiOrigin
        let token = authToken.isEmpty ? (EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")) : authToken

        isSpeaking = true
        isLoadingAudio = true
        voiceStatusText = "正在合成真人神经语音…"

        playbackTask = Task { [weak self] in
            guard let self else { return }
            var prefetched: (Data, String)? = nil

            for (idx, chunk) in chunks.enumerated() {
                if Task.isCancelled { break }

                let fetched: (Data, String)?
                if let ready = prefetched {
                    fetched = ready
                    prefetched = nil
                } else {
                    fetched = await self.fetchLiveServerHumanTTS(text: chunk, languageCode: languageCode, apiOrigin: origin, authToken: token, module: module)
                }

                if Task.isCancelled { break }

                if let (audioData, voiceLabel) = fetched, !audioData.isEmpty {
                    self.isLoadingAudio = false
                    self.activeVoiceDisplayName = voiceLabel
                    self.voiceStatusText = "真人语音朗读中 (\(idx + 1)/\(chunks.count))"

                    // Pre-fetch next chunk concurrently while current chunk plays for zero-gap audiobook flow!
                    var nextTask: Task<(Data, String)?, Never>? = nil
                    if idx + 1 < chunks.count {
                        let nextChunk = chunks[idx + 1]
                        nextTask = Task {
                            await self.fetchLiveServerHumanTTS(text: nextChunk, languageCode: languageCode, apiOrigin: origin, authToken: token, module: module)
                        }
                    }

                    let playbackSpeed = max(0.75, min(1.5, Float(rate / 0.48)))
                    await self.playAudioDataAndWait(audioData, playbackRate: playbackSpeed)
                    if let nt = nextTask { prefetched = await nt.value }
                } else {
                    // Offline / degraded fallback: AVFoundation AVSpeechSynthesizer -> /usr/bin/say
                    self.isLoadingAudio = false
                    let chosen = self.bestVoiceForLanguage(languageCode)
                    let voiceId = chosen?.id ?? ""
                    self.activeVoiceDisplayName = chosen != nil ? "\(chosen!.name) · 原生离线语音" : "系统原生语音"
                    self.voiceStatusText = "离线朗读中 (\(idx + 1)/\(chunks.count))"
                    let wpm = Float(max(145, min(250, Int(round(188.0 * (Double(rate) / 0.48))))))
                    let ok = await self.speakSentenceViaAVSpeech(sentence: chunk, voiceIdentifier: voiceId, languageCode: languageCode, wpm: wpm)
                    if !ok && !Task.isCancelled {
                        await self.speakSentenceViaMacSay(sentence: chunk, wpm: Int(wpm))
                    }
                }
            }

            if !Task.isCancelled {
                self.isSpeaking = false
                self.isLoadingAudio = false
                self.voiceStatusText = ""
                JarvisMusicEngine.shared.restoreAfterVoice()
            }
        }
    }

    // MARK: - Live Server POST /api/ai/tts (Decodes JSON audioBase64 + GET /api/ai/tts fallback)

    private func fetchLiveServerHumanTTS(text: String, languageCode: String, apiOrigin: String, authToken: String, module: String) async -> (Data, String)? {
        let shortLang = String(languageCode.prefix(2)).lowercased()
        let locale = EarthOneLibraryStore.speechLocale(for: languageCode)

        // 1. Primary: POST /api/ai/tts -> returns JSON { success: true, audioBase64, mimeType, voiceName, model }
        if let url = URL(string: "\(apiOrigin)/api/ai/tts") {
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 8.5
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if !authToken.isEmpty {
                req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
            }
            let body: [String: Any] = [
                "text": String(text.prefix(580)),
                "lang": shortLang,
                "locale": locale,
                "module": module,
                "voiceGender": selectedVoiceGender
            ]
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)

            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, http.statusCode == 200 {
                // Case A: JSON response with audioBase64 (exact contract of server.ts line 10094!)
                if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let b64 = json["audioBase64"] as? String,
                   let audioBytes = Data(base64Encoded: b64), !audioBytes.isEmpty {
                    let vName = (json["voiceName"] as? String) ?? (json["model"] as? String) ?? "Gemini 2.5 真人语音"
                    return (audioBytes, "云端真人 · \(vName)")
                }
                // Case B: Raw binary audio response
                if let mime = http.mimeType?.lowercased(), mime.contains("audio"), !data.isEmpty {
                    return (data, "云端真人神经语音")
                }
            }
        }

        // 2. Secondary: GET /api/ai/tts?text=...&lang=...&voiceGender=... -> returns raw audio/mpeg bytes!
        if var comps = URLComponents(string: "\(apiOrigin)/api/ai/tts") {
            comps.queryItems = [
                URLQueryItem(name: "text", value: String(text.prefix(210))),
                URLQueryItem(name: "lang", value: shortLang == "en" ? "en" : "zh"),
                URLQueryItem(name: "voiceGender", value: selectedVoiceGender)
            ]
            if let url = comps.url {
                var req = URLRequest(url: url)
                req.timeoutInterval = 12
                if !authToken.isEmpty { req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization") }
                if let (data, resp) = try? await URLSession.shared.data(for: req),
                   let http = resp as? HTTPURLResponse, http.statusCode == 200, data.count > 512 {
                    return (data, "云端真人神经语音")
                }
            }
        }

        return nil
    }

    private func playAudioDataAndWait(_ data: Data, playbackRate: Float) async {
        do {
            let player = try AVAudioPlayer(data: data)
            player.delegate = self
            player.volume = 1.0
            player.enableRate = true
            player.rate = playbackRate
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

    static func normalizedAVRate(fromWPM wpm: Float) -> Float {
        let clampedWPM = max(120.0, min(280.0, wpm))
        let ratio = clampedWPM / 188.0
        let raw = AVSpeechUtteranceDefaultSpeechRate * ratio
        return max(AVSpeechUtteranceMinimumSpeechRate, min(AVSpeechUtteranceMaximumSpeechRate, raw))
    }

    private func speakSentenceViaAVSpeech(sentence: String, voiceIdentifier: String, languageCode: String, wpm: Float) async -> Bool {
        let utterance = AVSpeechUtterance(string: sentence)
        if !voiceIdentifier.isEmpty, let matched = AVSpeechSynthesisVoice(identifier: voiceIdentifier) {
            utterance.voice = matched
        } else {
            let locale = languageCode.lowercased().hasPrefix("ar") ? "ar-SA"
                : (languageCode.lowercased().hasPrefix("en") ? "en-US" : "zh-CN")
            utterance.voice = AVSpeechSynthesisVoice(language: locale)
        }
        utterance.rate = Self.normalizedAVRate(fromWPM: wpm)
        utterance.volume = 1.0

        let startedAt = Date()
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            self.chunkContinuation = cont
            if self.avSynth.isSpeaking {
                self.avSynth.stopSpeaking(at: .immediate)
            }
            self.avSynth.speak(utterance)
        }
        return Date().timeIntervalSince(startedAt) > 0.10
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in
            if let cont = self.chunkContinuation {
                self.chunkContinuation = nil
                cont.resume()
            }
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        Task { @MainActor in
            if let cont = self.chunkContinuation {
                self.chunkContinuation = nil
                cont.resume()
            }
        }
    }

    private func speakSentenceViaMacSay(sentence: String, wpm: Int) async {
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
            do { try proc.run() } catch { self.sayProcess = nil; cont.resume() }
        }
    }

    private func bestVoiceForLanguage(_ languageCode: String) -> InstalledHumanVoice? {
        if selectedVoiceIdentifier != "auto",
           let match = installedVoices.first(where: { $0.id == selectedVoiceIdentifier || $0.name == selectedVoiceIdentifier }) {
            return match
        }
        let prefix = String(languageCode.prefix(2)).lowercased()
        return installedVoices.first(where: { $0.language.lowercased().hasPrefix(prefix) }) ?? installedVoices.first
    }

    func openAppleVoiceDownloadSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.Accessibility-Settings.extension?SpokenContent") {
            NSWorkspace.shared.open(url)
        }
    }

    private func sanitizeForSpeech(_ text: String) -> String {
        var s = text
        if let regex = try? NSRegularExpression(pattern: "<think>[\\s\\S]*?</think>", options: []) {
            s = regex.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: "")
        }
        for token in ["**", "##", "###", "#", "`", "•", "—"] {
            s = s.replacingOccurrences(of: token, with: "")
        }
        s = s.replacingOccurrences(of: "\r\n", with: "\n")
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func splitIntoNaturalChunks(_ text: String, maxChars: Int) -> [String] {
        let stopChars = CharacterSet(charactersIn: "。！？；!?;.\n")
        var out: [String] = []
        var buf = ""
        for ch in text {
            buf.append(ch)
            let isStop = ch.unicodeScalars.allSatisfy { stopChars.contains($0) }
            if (isStop && buf.count >= maxChars / 2) || buf.count >= maxChars {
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
        JarvisUnifiedIslandController.shared.toggle(startVoice: true)
    }
}
