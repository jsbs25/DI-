import Foundation
import SwiftUI
import AppKit
import AVFoundation
import Speech

// MARK: - J.A.R.V.I.S. Dual Voice Pipeline + Unified Minimal Dynamic Island (Zero WebKit, Zero @State)
//
// Architecture:
//   Pipeline 1: Always-On Local Wake Engine (SFSpeechRecognizer on-device, standby "贾维斯/独一/Hey ONE")
//   Pipeline 2: Full-Duplex Cloud Live Voice (/ws/ai-live sessionMode:"jarvis", 16kHz PCM uplink, 24kHz PCM downlink,
//               real-time VAD barge-in, live ScreenEyes vision frames, bidirectional Mac tool execution)
//               + Automatic Zero-Fail Local Voice Fallback (SFSpeechRecognizer + 4-Tier Brain + Anti-Echo TTS)
//
// UI/UX:
//   ONE single unified floating Dynamic Island for ALL Jarvis entry points (Wake word, Option+Space, TopBar pill, MenuBar, DeepLink).
//   Default state = ultra-clean 388x60 frosted capsule: animated holographic orb + strictly 1 concise line + 4 minimal icons.
//   Zero walls of text on pop-up; optional 1-line text input & expandable full Power/Nexus Console on demand.

enum JarvisIslandPhase: String {
    case hidden
    case listening
    case thinking
    case acting
    case speaking
    case done
}

final class JarvisDuplexAudioFlags: @unchecked Sendable {
    private let lock = NSLock()
    private var _muted = false
    private var _wsReady = false
    private var _scheduledBuffers = 0
    private var _ttsSpeaking = false
    private var _echoGateUntil: Double = 0

    var isMuted: Bool {
        get { lock.withLock { _muted } }
        set { lock.withLock { _muted = newValue } }
    }
    var isWsReady: Bool {
        get { lock.withLock { _wsReady } }
        set { lock.withLock { _wsReady = newValue } }
    }
    var isAssistantSpeaking: Bool {
        get {
            lock.withLock { _scheduledBuffers > 0 || _ttsSpeaking }
        }
        set {
            lock.withLock {
                _ttsSpeaking = newValue
                if !newValue {
                    _echoGateUntil = max(_echoGateUntil, Date().timeIntervalSince1970 + 0.95)
                }
            }
        }
    }
    func incrementScheduledBuffer() {
        lock.withLock {
            _scheduledBuffers += 1
        }
    }
    func decrementScheduledBuffer() {
        lock.withLock {
            _scheduledBuffers = max(0, _scheduledBuffers - 1)
            if _scheduledBuffers == 0 {
                // Keep mic gated for 950ms after last PCM buffer finishes playing so speaker echo tail NEVER leaks back!
                _echoGateUntil = max(_echoGateUntil, Date().timeIntervalSince1970 + 0.95)
            }
        }
    }
    func resetPlaybackCounters() {
        lock.withLock {
            _scheduledBuffers = 0
            _ttsSpeaking = false
            _echoGateUntil = Date().timeIntervalSince1970 + 0.35
        }
    }
    /// True while Jarvis is speaking OR within the 950ms acoustic echo tail window.
    func isEchoGated(now: Double = Date().timeIntervalSince1970) -> Bool {
        lock.withLock {
            _scheduledBuffers > 0 || _ttsSpeaking || now < _echoGateUntil
        }
    }
}

@MainActor
final class JarvisDualVoicePipeline: ObservableObject {
    static let shared = JarvisDualVoicePipeline()

    static let voices: [(id: String, label: String)] = [
        ("Charon", "Charon · 沉稳男声"),
        ("Fenrir", "Fenrir · 磁性低音"),
        ("Puck", "Puck · 敏捷男声"),
        ("Kore", "Kore · 温润女声"),
        ("Zephyr", "Zephyr · 自然中性"),
        ("Aoede", "Aoede · 清澈女声")
    ]

    @Published var phase: JarvisIslandPhase = .hidden
    @Published var headline: String = "我在"
    @Published var isDuplexConnected: Bool = false
    @Published var isUsingLocalFallbackVoice: Bool = false
    @Published var isMuted: Bool = false {
        didSet { audioFlags.isMuted = isMuted }
    }
    @Published var micLevel: Float = 0.0
    @Published var voiceReplyEnabled: Bool = {
        if UserDefaults.standard.object(forKey: "jarvis_voice_reply_enabled") == nil { return true }
        return UserDefaults.standard.bool(forKey: "jarvis_voice_reply_enabled")
    }() {
        didSet { UserDefaults.standard.set(voiceReplyEnabled, forKey: "jarvis_voice_reply_enabled") }
    }
    @Published var visionWithVoiceEnabled: Bool = {
        if UserDefaults.standard.object(forKey: "jarvis_vision_with_voice") == nil { return true }
        return UserDefaults.standard.bool(forKey: "jarvis_vision_with_voice")
    }() {
        didSet { UserDefaults.standard.set(visionWithVoiceEnabled, forKey: "jarvis_vision_with_voice") }
    }
    @Published var selectedVoice: String = UserDefaults.standard.string(forKey: "jarvis_duplex_voice") ?? "Charon" {
        didSet { UserDefaults.standard.set(selectedVoice, forKey: "jarvis_duplex_voice") }
    }
    @Published var avatarStyle: String = {
        let saved = UserDefaults.standard.string(forKey: "jarvis_avatar_style") ?? "cat"
        let valid: Set<String> = ["cat", "panda", "shiba"]
        return valid.contains(saved) ? saved : "cat"
    }() {
        didSet { UserDefaults.standard.set(avatarStyle, forKey: "jarvis_avatar_style") }
    }
    @Published var preferCloudDuplex: Bool = UserDefaults.standard.bool(forKey: "jarvis_prefer_cloud_duplex") {
        didSet { UserDefaults.standard.set(preferCloudDuplex, forKey: "jarvis_prefer_cloud_duplex") }
    }
    @Published var pipelineBadge: String = "实时语音待命"

    private let audioFlags = JarvisDuplexAudioFlags()
    private var wsTask: URLSessionWebSocketTask? = nil
    private var receiveTask: Task<Void, Never>? = nil
    private var fallbackGuardTask: Task<Void, Never>? = nil
    private var visionStreamTimer: Timer? = nil
    private var audioEngine: AVAudioEngine? = nil
    private var playerNode: AVAudioPlayerNode? = nil
    private var pcm24kFormat: AVAudioFormat? = nil
    private var speakingClearWork: DispatchWorkItem? = nil
    private var assistantBuffer: String = ""
    private var recentSpokenEntries: [(text: String, at: Date)] = []

    var isEchoGatedNow: Bool {
        audioFlags.isEchoGated() || EarthOneHumanVoiceEngine.shared.isSpeaking
    }

    func recordJarvisSpokenText(_ text: String) {
        let clean = normalizeEchoText(text)
        guard clean.count >= 2 else { return }
        let now = Date()
        recentSpokenEntries = recentSpokenEntries.filter { now.timeIntervalSince($0.at) < 15.0 }
        recentSpokenEntries.append((clean, now))
    }

    /// Returns true if an incoming transcript is likely acoustic self-echo from what Jarvis just said.
    func isLikelySelfEcho(_ transcript: String) -> Bool {
        if isEchoGatedNow { return true }
        let norm = normalizeEchoText(transcript)
        guard norm.count >= 2 else { return false }
        let now = Date()
        let active = recentSpokenEntries.filter { now.timeIntervalSince($0.at) < 14.0 }
        for entry in active {
            if entry.text.contains(norm) || norm.contains(entry.text) {
                return true
            }
            // Character overlap check for partial speaker echo bleed
            let normChars = Set(norm)
            let entryChars = Set(entry.text)
            if !normChars.isEmpty {
                let overlap = Double(normChars.intersection(entryChars).count) / Double(normChars.count)
                if overlap >= 0.58 && norm.count <= entry.text.count + 6 {
                    return true
                }
            }
        }
        return false
    }

    private func normalizeEchoText(_ raw: String) -> String {
        raw.lowercased()
            .replacingOccurrences(of: "[\\s\\p{P}]+", with: "", options: .regularExpression)
    }

    private init() {}

    /// Starts Instant Zero-Fail Voice Listening (Native macOS Speech Recognition FIRST in <150ms, OR Cloud Duplex when explicitly enabled).
    func startDuplexSession(initialCommand: String = "") {
        stopDuplexSession(resumeWakeStandby: false)
        EarthOneHumanVoiceEngine.shared.stop()

        phase = .listening
        headline = initialCommand.isEmpty ? "我在听，请直接说…" : String(initialCommand.prefix(26))
        isDuplexConnected = false
        audioFlags.isWsReady = false
        audioFlags.resetPlaybackCounters()

        // DEFAULT FAST & RELIABLE PATH: Native macOS Live Speech Recognition (<150ms startup, live RMS, live Chinese words!)
        if !preferCloudDuplex {
            isUsingLocalFallbackVoice = true
            pipelineBadge = "本地实时听音"
            JarvisAlwaysOnWakeEngine.shared.enterLocalAwakeListeningFromIsland()
            if !initialCommand.isEmpty {
                sendTextToDuplexOrBrain(initialCommand)
            }
            return
        }

        // Optional Cloud Full-Duplex WebSocket path
        JarvisAlwaysOnWakeEngine.shared.pauseForDuplex()
        pipelineBadge = "连接全双工…"
        isUsingLocalFallbackVoice = false

        let hub = EarthOneAIHubStore.shared
        let wsBase = hub.baseURL
            .replacingOccurrences(of: "https://", with: "wss://")
            .replacingOccurrences(of: "http://", with: "ws://")
        guard let url = URL(string: "\(wsBase)/ws/ai-live") else {
            activateLocalVoiceFallback(reason: "本地实时听音")
            return
        }

        var req = URLRequest(url: url)
        req.timeoutInterval = 12
        req.setValue(hub.baseURL, forHTTPHeaderField: "Origin")
        if !hub.authToken.isEmpty {
            req.setValue("Bearer \(hub.authToken)", forHTTPHeaderField: "Authorization")
        }

        let task = URLSession.shared.webSocketTask(with: req)
        wsTask = task
        task.resume()

        var initPayload: [String: Any] = [
            "type": "init",
            "sessionMode": "jarvis",
            "lang": "zh",
            "aiName": "贾维斯",
            "voiceName": selectedVoice,
            "ownerVerified": true,
            "visionActive": visionWithVoiceEnabled,
            "profileKey": hub.persistentProfileKey
        ]
        let bt = JarvisConfig.loadBridgeToken()
        if bt.count >= 16 { initPayload["bridgeToken"] = bt }
        if !initialCommand.isEmpty { initPayload["initialCommand"] = initialCommand }
        sendJSON(initPayload)

        startDuplexAudioEngine()
        startVisionFrameRelayIfEnabled()

        receiveTask = Task { [weak self] in
            guard let self else { return }
            while !Task.isCancelled {
                do {
                    let msg = try await task.receive()
                    await self.handleServerMessage(msg)
                } catch {
                    await MainActor.run {
                        guard self.wsTask === task else { return }
                        self.isDuplexConnected = false
                        self.audioFlags.isWsReady = false
                        self.activateLocalVoiceFallback(reason: "本地实时听音")
                    }
                    break
                }
            }
        }

        // Fast 2.5s guard fallback to instant native local listening
        fallbackGuardTask?.cancel()
        fallbackGuardTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            await MainActor.run {
                guard let self, self.phase != .hidden, !self.isDuplexConnected, !self.isUsingLocalFallbackVoice else { return }
                self.activateLocalVoiceFallback(reason: "本地实时听音")
            }
        }
    }

    func stopDuplexSession(resumeWakeStandby: Bool = true) {
        fallbackGuardTask?.cancel()
        fallbackGuardTask = nil
        receiveTask?.cancel()
        receiveTask = nil
        visionStreamTimer?.invalidate()
        visionStreamTimer = nil
        wsTask?.cancel(with: .normalClosure, reason: nil)
        wsTask = nil
        isDuplexConnected = false
        isUsingLocalFallbackVoice = false
        audioFlags.isWsReady = false
        audioFlags.resetPlaybackCounters()
        stopDuplexAudioEngine()
        EarthOneHumanVoiceEngine.shared.stop()
        assistantBuffer = ""
        micLevel = 0
        pipelineBadge = "双语音待命"

        if resumeWakeStandby {
            phase = .hidden
            JarvisAlwaysOnWakeEngine.shared.resumeAfterDuplex()
        }
    }

    func interruptNow() {
        sendJSON(["type": "interrupt"])
        playerNode?.stop()
        playerNode?.play()
        EarthOneHumanVoiceEngine.shared.stop()
        audioFlags.resetPlaybackCounters()
        assistantBuffer = ""
        phase = .listening
        headline = "我在，请说"
    }

    func sendTextToDuplexOrBrain(_ text: String) {
        let cmd = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cmd.isEmpty else { return }
        headline = String(cmd.prefix(26))
        phase = .thinking

        // Action intents run IMMEDIATELY in parallel with an instant <50ms ChatGPT-grade voice ack!
        switch JarvisUniversalRouter.classify(cmd) {
        case .directLocalMacAction, .delegateToAICenter:
            speakConciseReply("好，马上办")
            EarthOneAIHubStore.shared.startJarvisGoal(cmd)
            return
        case .autonomousMacControl:
            if isDuplexConnected && !JarvisWakeMatcher.isComputerUseIntent(cmd) &&
               !cmd.contains("打开") && !cmd.contains("微信") && !cmd.contains("清理") && !cmd.contains("检查") &&
               !cmd.lowercased().contains("youtube") && !cmd.contains("油管") && !cmd.contains("视频") {
                sendJSON(["type": "text", "text": cmd])
            } else {
                speakConciseReply("好，马上办")
                EarthOneAIHubStore.shared.startJarvisGoal(cmd)
            }
        }
    }

    /// Speaks a short, crisp confirmation when voice replies are enabled (with speaker anti-echo gating).
    func speakConciseReply(_ raw: String) {
        guard voiceReplyEnabled else { return }
        let clean = raw
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        let short = String(clean.prefix(90))
        recordJarvisSpokenText(short)
        if isDuplexConnected {
            // Let Gemini Live voice speak the desktop receipt in the same human timbre!
            sendJSON([
                "type": "jarvis_desktop_result",
                "ok": true,
                "summary": short
            ])
            return
        }
        audioFlags.isAssistantSpeaking = true
        phase = .speaking
        headline = String(short.prefix(28))
        EarthOneHumanVoiceEngine.shared.speak(
            text: short,
            languageCode: "zh-CN",
            rate: 0.50,
            apiOrigin: EarthOneAIHubStore.shared.baseURL,
            authToken: EarthOneAIHubStore.shared.authToken
        )
        let est = max(1.8, min(10.0, Double(short.count) * 0.16))
        speakingClearWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            Task { @MainActor in
                self?.audioFlags.isAssistantSpeaking = false
                if self?.phase == .speaking { self?.phase = .listening }
            }
        }
        speakingClearWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + est, execute: work)
    }

    private func activateLocalVoiceFallback(reason: String) {
        stopDuplexAudioEngine()
        wsTask?.cancel(with: .normalClosure, reason: nil)
        wsTask = nil
        isDuplexConnected = false
        isUsingLocalFallbackVoice = true
        pipelineBadge = reason
        if phase == .hidden { return }
        phase = .listening
        if headline.isEmpty || headline == "连接全双工…" { headline = "我在" }
        // Hand mic back cleanly to Pipeline 1 in continuous awake command mode
        JarvisAlwaysOnWakeEngine.shared.enterLocalAwakeListeningFromIsland()
    }

    private func sendJSON(_ obj: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: obj),
              let str = String(data: data, encoding: .utf8) else { return }
        wsTask?.send(.string(str)) { _ in }
    }

    private func startVisionFrameRelayIfEnabled() {
        visionStreamTimer?.invalidate()
        guard visionWithVoiceEnabled else { return }
        visionStreamTimer = Timer.scheduledTimer(withTimeInterval: 2.6, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.isDuplexConnected, self.visionWithVoiceEnabled,
                      let snap = NativeScreenEyes.shared.latestFrame else { return }
                self.sendJSON([
                    "type": "vision_frame",
                    "mimeType": snap.mimeType,
                    "data": snap.base64
                ])
            }
        }
    }

    private func handleServerMessage(_ msg: URLSessionWebSocketTask.Message) async {
        switch msg {
        case .data(let raw):
            playPCM24k(raw)
        case .string(let text):
            guard let data = text.data(using: .utf8),
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            let type = (json["type"] as? String) ?? ""
            switch type {
            case "ready", "live_ready", "session.ready":
                isDuplexConnected = true
                isUsingLocalFallbackVoice = false
                audioFlags.isWsReady = true
                pipelineBadge = "全双工在线"
                if phase == .listening || phase == .hidden {
                    phase = .listening
                    headline = "我在"
                }

            case "audio", "audio_chunk":
                if let b64 = (json["data"] as? String) ?? (json["audio"] as? String),
                   let raw = Data(base64Encoded: b64) {
                    playPCM24k(raw)
                }

            case "input_transcript", "user_transcript":
                if let t = (json["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty {
                    // Drop any acoustic self-echo that matches Jarvis's own recent voice!
                    if isLikelySelfEcho(t) { return }
                    if JarvisWakeMatcher.isSleepPhrase(t) {
                        JarvisUnifiedIslandController.shared.hide()
                        return
                    }
                    headline = String(t.prefix(28))
                    phase = .thinking
                }

            case "text_delta", "assistant_delta", "delta":
                let chunk = (json["text"] as? String) ?? (json["delta"] as? String) ?? ""
                if !chunk.isEmpty {
                    assistantBuffer += chunk
                    let compact = assistantBuffer.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
                    headline = String(compact.suffix(30))
                    phase = .speaking
                }

            case "turn_complete", "assistant_done", "response_done":
                if !assistantBuffer.isEmpty {
                    recordJarvisSpokenText(assistantBuffer)
                }
                assistantBuffer = ""
                // Do NOT clear scheduled buffer echo gate prematurely — playback callback handles exact tail!
                if !audioFlags.isEchoGated() && (phase == .speaking || phase == .thinking) {
                    phase = .listening
                }

            case "interrupted":
                playerNode?.stop()
                playerNode?.play()
                audioFlags.resetPlaybackCounters()
                assistantBuffer = ""
                phase = .listening
                headline = "我在"

            case "jarvis_status":
                if let t = (json["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty {
                    phase = .acting
                    headline = String(t.prefix(28))
                }

            case "jarvis_tool_event":
                let label = (json["summary"] as? String) ?? (json["label"] as? String) ?? (json["name"] as? String) ?? "执行中…"
                phase = .acting
                headline = String(label.prefix(28))

            case "tool_call":
                if let calls = json["calls"] as? [[String: Any]] {
                    for call in calls {
                        await executeIncomingClientToolCall(call)
                    }
                }

            case "error":
                let msgText = (json["message"] as? String) ?? (json["error"] as? String) ?? ""
                if !isDuplexConnected {
                    activateLocalVoiceFallback(reason: msgText.isEmpty ? "本地语音接管" : "本地语音模式")
                }

            default:
                break
            }
        @unknown default:
            break
        }
    }

    private func executeIncomingClientToolCall(_ call: [String: Any]) async {
        let callId = (call["id"] as? String) ?? UUID().uuidString
        let name = (call["name"] as? String) ?? ""
        let args = (call["args"] as? [String: Any]) ?? [:]
        phase = .acting
        headline = "执行 \(name)…"

        var summary = "已完成"
        var ok = true
        if name == "navigate_tab" || name == "switch_tab", let tab = (args["tab"] as? String) ?? (args["target"] as? String) {
            NSApp.activate(ignoringOtherApps: true)
            NotificationCenter.default.post(name: .earthOneSwitchMainTab, object: nil, userInfo: ["tab": tab])
            summary = "已切换到 \(tab)"
        } else if name == "open_app" || name == "send_wechat_message" || name == "system_control" || name == "system_diagnostics" || name == "cleanup_background_apps" || name == "observe_computer" {
            let res = await Task.detached(priority: .userInitiated) {
                JarvisRelayEngine.shared.executePublicAction(action: name, args: args)
            }.value
            ok = (res["ok"] as? Bool) ?? true
            summary = (res["summary"] as? String) ?? (res["error"] as? String) ?? "已完成 \(name)"
        } else if let goal = (args["goal"] as? String) ?? (args["command"] as? String), !goal.isEmpty {
            EarthOneAIHubStore.shared.startJarvisGoal(goal)
            summary = "已启动本机执行：\(goal)"
        }

        headline = String(summary.prefix(28))
        sendJSON([
            "type": "tool_response",
            "responses": [
                ["id": callId, "name": name, "response": ["ok": ok, "summary": summary]]
            ]
        ])
    }

    private func startDuplexAudioEngine() {
        stopDuplexAudioEngine()
        let engine = AVAudioEngine()
        let player = AVAudioPlayerNode()
        guard let fmt24 = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 24000, channels: 1, interleaved: true),
              let fmt16 = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true) else { return }
        pcm24kFormat = fmt24
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: fmt24)

        let input = engine.inputNode
        // Avoid macOS setVoiceProcessingEnabled(true) graph break that silently zeros mic input!
        let hwFormat = input.outputFormat(forBus: 0)
        guard hwFormat.sampleRate > 0, let converter = AVAudioConverter(from: hwFormat, to: fmt16) else {
            activateLocalVoiceFallback(reason: "本地实时听音")
            return
        }

        let flagsRef = self.audioFlags
        input.removeTap(onBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: hwFormat) { [weak self] buffer, _ in
            guard let self else { return }
            let now = Date().timeIntervalSince1970
            let echoGated = flagsRef.isEchoGated(now: now)

            var rms: Float = 0
            if let ch = buffer.floatChannelData?[0] {
                let n = Int(buffer.frameLength)
                var sum: Float = 0
                for i in 0..<n { sum += ch[i] * ch[i] }
                rms = sqrt(sum / Float(max(1, n)))
            }
            let level = min(1.0, rms * 14.0)
            DispatchQueue.main.async { self.micLevel = (flagsRef.isMuted || echoGated) ? 0 : level }

            // Layer 2 Strict Half-Duplex Speaker Echo Gate:
            // NEVER stream mic audio back to server while Jarvis is speaking or within 950ms echo tail!
            // User can always click the glowing orb or press ⌥Space to interrupt instantly.
            guard !flagsRef.isMuted, flagsRef.isWsReady, !echoGated else { return }

            let ratio = 16000.0 / hwFormat.sampleRate
            let outFrames = AVAudioFrameCount(Double(buffer.frameLength) * ratio + 32)
            guard let outBuf = AVAudioPCMBuffer(pcmFormat: fmt16, frameCapacity: outFrames) else { return }
            var err: NSError?
            var consumed = false
            converter.convert(to: outBuf, error: &err) { _, status in
                if consumed { status.pointee = .noDataNow; return nil }
                consumed = true
                status.pointee = .haveData
                return buffer
            }
            if err == nil, outBuf.frameLength > 0, let ptr = outBuf.int16ChannelData?[0] {
                let pcm = Data(bytes: ptr, count: Int(outBuf.frameLength) * 2)
                let b64 = pcm.base64EncodedString()
                let payload: [String: Any] = ["type": "audio", "mimeType": "audio/pcm;rate=16000", "data": b64]
                if let d = try? JSONSerialization.data(withJSONObject: payload),
                   let s = String(data: d, encoding: .utf8) {
                    self.wsTask?.send(.string(s)) { _ in }
                }
            }
        }

        do {
            try engine.start()
            player.play()
            audioEngine = engine
            playerNode = player
        } catch {
            activateLocalVoiceFallback(reason: "本地语音模式")
        }
    }

    private func playPCM24k(_ data: Data) {
        guard let fmt = pcm24kFormat, let player = playerNode, data.count >= 2 else { return }
        let frameCount = AVAudioFrameCount(data.count / 2)
        guard let buf = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: frameCount) else { return }
        buf.frameLength = frameCount
        data.withUnsafeBytes { raw in
            if let dst = buf.int16ChannelData?[0], let src = raw.baseAddress {
                memcpy(dst, src, Int(frameCount) * 2)
            }
        }
        audioFlags.incrementScheduledBuffer()
        phase = .speaking
        let flagsRef = self.audioFlags
        player.scheduleBuffer(buf) { [weak self] in
            flagsRef.decrementScheduledBuffer()
            if !flagsRef.isEchoGated() {
                DispatchQueue.main.async {
                    if self?.phase == .speaking { self?.phase = .listening }
                }
            }
        }
    }

    private func stopDuplexAudioEngine() {
        audioEngine?.inputNode.removeTap(onBus: 0)
        playerNode?.stop()
        audioEngine?.stop()
        audioEngine = nil
        playerNode = nil
    }
}

// MARK: - ONE Unified Floating Dynamic Island Window Controller

@MainActor
final class JarvisUnifiedIslandController: ObservableObject {
    static let shared = JarvisUnifiedIslandController()

    @Published var isVisible: Bool = false
    @Published var showKeyboardInput: Bool = false {
        didSet { updatePanelGeometry(animated: true) }
    }
    @Published var showPowerConsole: Bool = false {
        didSet { updatePanelGeometry(animated: true) }
    }
    @Published var commandInput: String = ""

    private var panel: NSPanel? = nil
    private var appStateRef: JarvisAppState? = nil
    private var autoHideWork: DispatchWorkItem? = nil

    private init() {}

    func attachAppState(_ state: JarvisAppState) {
        self.appStateRef = state
    }

    func toggle(startVoice: Bool = true) {
        if isVisible { hide() } else { show(startVoice: startVoice) }
    }

    func show(startVoice: Bool = false, showInput: Bool = false, expandPower: Bool = false, initialHeadline: String? = nil) {
        autoHideWork?.cancel()
        if let h = initialHeadline, !h.isEmpty {
            JarvisDualVoicePipeline.shared.headline = String(h.prefix(28))
        }
        showKeyboardInput = showInput
        showPowerConsole = expandPower

        if panel == nil {
            let p = NSPanel(
                contentRect: NSRect(x: 0, y: 0, width: 416, height: 96),
                styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView],
                backing: .buffered,
                defer: false
            )
            p.isFloatingPanel = true
            p.level = .floating
            p.backgroundColor = .clear
            p.isOpaque = false
            p.hasShadow = false
            p.isMovableByWindowBackground = true
            p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            let root = JarvisUnifiedIslandView(
                island: self,
                voice: JarvisDualVoicePipeline.shared,
                hub: EarthOneAIHubStore.shared,
                wake: JarvisAlwaysOnWakeEngine.shared,
                state: appStateRef ?? JarvisAppState()
            )
            p.contentView = NSHostingView(rootView: root)
            panel = p
        }

        isVisible = true
        updatePanelGeometry(animated: false)
        if showInput || expandPower {
            panel?.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        } else {
            panel?.orderFrontRegardless()
        }

        if startVoice {
            JarvisDualVoicePipeline.shared.startDuplexSession()
        }
    }

    func hide() {
        autoHideWork?.cancel()
        showKeyboardInput = false
        showPowerConsole = false
        isVisible = false
        panel?.orderOut(nil)
        JarvisDualVoicePipeline.shared.stopDuplexSession(resumeWakeStandby: true)
    }

    func scheduleGentleAutoHide(after seconds: TimeInterval = 4.2) {
        autoHideWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            Task { @MainActor in
                guard let self else { return }
                let hub = EarthOneAIHubStore.shared
                let voice = JarvisDualVoicePipeline.shared
                guard !self.showKeyboardInput, !self.showPowerConsole,
                      !hub.jarvisIsRunning,
                      hub.jarvisPendingConfirmText == nil,
                      hub.jarvisTakeoverMessage == nil,
                      !voice.isDuplexConnected else { return }
                self.hide()
            }
        }
        autoHideWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }

    func updatePanelGeometry(animated: Bool) {
        guard let p = panel, let screen = NSScreen.main else { return }
        let hub = EarthOneAIHubStore.shared
        let hasActionBanner = (hub.jarvisPendingConfirmText != nil || hub.jarvisTakeoverMessage != nil)
        let targetWidth: CGFloat = showPowerConsole ? 820 : (showKeyboardInput || hasActionBanner ? 448 : 416)
        var targetHeight: CGFloat = 96
        if showKeyboardInput { targetHeight += 48 }
        if hasActionBanner { targetHeight += 54 }
        if showPowerConsole { targetHeight += 484 }

        let vf = screen.visibleFrame
        let x = vf.midX - targetWidth / 2
        let y = vf.maxY - targetHeight - 20
        let rect = NSRect(x: x, y: y, width: targetWidth, height: targetHeight)
        p.setFrame(rect, display: true, animate: animated)
    }

    func submitTextCommand() {
        let cmd = commandInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cmd.isEmpty else { return }
        commandInput = ""
        JarvisDualVoicePipeline.shared.sendTextToDuplexOrBrain(cmd)
    }
}

// MARK: - 60fps Adorable Kawaii Animal Pet Companion (Mochi Cat / Baby Panda / Mochi Shiba — Blinking Boba Eyes, Ear Wiggle, Bounce & Lip-Sync!)

struct JarvisCutePetMascotView: View {
    let phase: JarvisIslandPhase
    let micLevel: Float
    let isRunning: Bool
    let style: String // "cat" (default) | "panda" | "shiba"

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60.0)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            let mic = Double(min(1.0, max(0.0, micLevel)))

            // Soft squishy mochi breathing + joyful bounce when hearing voice or speaking
            let breath = sin(t * 2.6)
            let excited = (phase == .speaking || phase == .acting || mic > 0.08)
            let hopY: CGFloat = excited ? CGFloat(-abs(sin(t * 7.2)) * (2.6 + mic * 4.5)) : CGFloat(breath * 1.4)
            let squashX: CGFloat = excited ? CGFloat(1.0 + sin(t * 7.2) * 0.035) : CGFloat(1.0 - breath * 0.015)
            let squashY: CGFloat = excited ? CGFloat(1.0 - sin(t * 7.2) * 0.035) : CGFloat(1.0 + breath * 0.015)

            // Cute organic blinking every ~3.4 seconds + happy ^ ^ eyes when speaking joyfully
            let blinkCycle = t.truncatingRemainder(dividingBy: 3.4)
            let isBlinking = (blinkCycle > 3.24 && blinkCycle < 3.38)
            let earWiggle: Double = (mic > 0.06 || phase == .listening) ? sin(t * 9.5) * 4.2 : sin(t * 2.2) * 1.4
            let headTilt: Double = (phase == .thinking) ? (5.5 + sin(t * 2.0) * 2.0) : (sin(t * 1.9) * 2.2)

            // Expressive mouth openness for cute lip-sync when speaking
            let mouthOpen: CGFloat = (phase == .speaking)
                ? CGFloat(0.25 + 0.75 * abs(sin(t * 13.8) * cos(t * 5.2)))
                : 0.0

            // Soft pastel reactive aura halo
            let haloColor: Color = {
                if phase == .acting || isRunning { return Color(red: 1.0, green: 0.78, blue: 0.36) }
                if phase == .speaking { return Color(red: 0.44, green: 0.88, blue: 1.0) }
                if phase == .thinking { return Color(red: 0.76, green: 0.62, blue: 1.0) }
                return Color(red: 0.42, green: 0.94, blue: 0.72) // Soft mint listening halo
            }()

            let petKind: String = (style == "panda" || style == "shiba") ? style : "cat"

            ZStack {
                // 1. Soft Luminous Pastel Voice Halo (expands smoothly with your voice!)
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [haloColor.opacity(0.34 + mic * 0.36), haloColor.opacity(0.06), Color.clear],
                            center: .center,
                            startRadius: 16,
                            endRadius: 40 + CGFloat(mic * 8)
                        )
                    )
                    .frame(width: 82, height: 82)

                Circle()
                    .stroke(haloColor.opacity(0.32 + mic * 0.55), lineWidth: 1.8)
                    .frame(width: 68 + CGFloat(mic * 11), height: 68 + CGFloat(mic * 11))

                // 2. Soft Translucent Pearl-Cloud Bubble Backdrop (bright & cheerful, NOT dark!)
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [
                                Color(red: 0.98, green: 0.97, blue: 1.0).opacity(0.28),
                                Color(red: 0.85, green: 0.92, blue: 1.0).opacity(0.14)
                            ],
                            center: UnitPoint(x: 0.35, y: 0.25),
                            startRadius: 4,
                            endRadius: 34
                        )
                    )
                    .frame(width: 66, height: 66)
                    .overlay(
                        Circle().stroke(
                            LinearGradient(
                                colors: [Color.white.opacity(0.85), haloColor.opacity(0.55), Color.white.opacity(0.25)],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            ),
                            lineWidth: 1.4
                        )
                    )
                    .shadow(color: Color.black.opacity(0.22), radius: 10, y: 5)

                // 3. 60fps Adorable Mochi Little Animal (Canvas!)
                Canvas { ctx, size in
                    let cx = size.width * 0.5
                    let cy = size.height * 0.56 + hopY
                    let earShift = CGFloat(earWiggle * 0.32)

                    if petKind == "cat" {
                        // === 奶白糯米猫 (Mochi Milk Cat) ===
                        // Cute Perked Rounded Cat Ears (Left & Right)
                        for side in [-1.0, 1.0] {
                            let s = CGFloat(side)
                            var ear = Path()
                            ear.move(to: CGPoint(x: cx + s * 20, y: cy - 8))
                            ear.addQuadCurve(
                                to: CGPoint(x: cx + s * (21 + earShift * s), y: cy - 29),
                                control: CGPoint(x: cx + s * 25, y: cy - 22)
                            )
                            ear.addQuadCurve(
                                to: CGPoint(x: cx + s * 6, y: cy - 20),
                                control: CGPoint(x: cx + s * 13, y: cy - 28)
                            )
                            ear.closeSubpath()
                            ctx.fill(ear, with: .color(Color(red: 1.0, green: 0.985, blue: 0.96)))
                            ctx.stroke(ear, with: .color(Color(red: 0.88, green: 0.81, blue: 0.76)), lineWidth: 1.0)

                            // Sakura-pink inner ear triangle
                            var innerEar = Path()
                            innerEar.move(to: CGPoint(x: cx + s * 17.5, y: cy - 11.5))
                            innerEar.addQuadCurve(
                                to: CGPoint(x: cx + s * (18.2 + earShift * s * 0.7), y: cy - 23.5),
                                control: CGPoint(x: cx + s * 20.5, y: cy - 19.5)
                            )
                            innerEar.addQuadCurve(
                                to: CGPoint(x: cx + s * 9.5, y: cy - 17.5),
                                control: CGPoint(x: cx + s * 13.5, y: cy - 23)
                            )
                            innerEar.closeSubpath()
                            ctx.fill(innerEar, with: .color(Color(red: 1.0, green: 0.75, blue: 0.80)))
                        }

                        // Chubby Squishy Mochi Head (wide soft cheeks!)
                        let headRect = CGRect(x: cx - 25, y: cy - 22, width: 50, height: 42)
                        ctx.fill(
                            Path(roundedRect: headRect, cornerRadius: 21),
                            with: .radialGradient(
                                Gradient(colors: [Color(red: 1.0, green: 0.995, blue: 0.98), Color(red: 0.98, green: 0.945, blue: 0.905)]),
                                center: CGPoint(x: cx - 4, y: cy - 10),
                                startRadius: 4,
                                endRadius: 30
                            )
                        )
                        ctx.stroke(Path(roundedRect: headRect, cornerRadius: 21), with: .color(Color(red: 0.86, green: 0.79, blue: 0.74).opacity(0.85)), lineWidth: 1.1)

                        // 3 Tiny Soft Caramel Forehead Tabby Wisps
                        let stripeColor = Color(red: 0.86, green: 0.74, blue: 0.64).opacity(0.75)
                        for dx in [-4.5, 0.0, 4.5] {
                            let h: CGFloat = (dx == 0) ? 5.2 : 3.8
                            var st = Path()
                            st.move(to: CGPoint(x: cx + CGFloat(dx), y: cy - 21.2))
                            st.addLine(to: CGPoint(x: cx + CGFloat(dx) * 0.85, y: cy - 21.2 + h))
                            ctx.stroke(st, with: .color(stripeColor), style: StrokeStyle(lineWidth: 2.0, lineCap: .round))
                        }

                        // Tiny Pastel Collar + Gleaming Golden Bell
                        var collar = Path()
                        collar.move(to: CGPoint(x: cx - 12, y: cy + 18))
                        collar.addQuadCurve(to: CGPoint(x: cx + 12, y: cy + 18), control: CGPoint(x: cx, y: cy + 22))
                        ctx.stroke(collar, with: .color(Color(red: 1.0, green: 0.56, blue: 0.64)), style: StrokeStyle(lineWidth: 3.4, lineCap: .round))
                        ctx.fill(Path(ellipseIn: CGRect(x: cx - 3.6, y: cy + 17.5, width: 7.2, height: 7.2)), with: .color(Color(red: 1.0, green: 0.83, blue: 0.30)))
                        ctx.stroke(Path(ellipseIn: CGRect(x: cx - 3.6, y: cy + 17.5, width: 7.2, height: 7.2)), with: .color(Color(red: 0.85, green: 0.62, blue: 0.14)), lineWidth: 0.8)

                        // Tiny Cute Curved Whiskers
                        let whiskerColor = Color(red: 0.76, green: 0.68, blue: 0.63).opacity(0.85)
                        for side in [-1.0, 1.0] {
                            let s = CGFloat(side)
                            for row in [-1.0, 1.0] {
                                var w = Path()
                                w.move(to: CGPoint(x: cx + s * 17, y: cy + 1.5 + CGFloat(row) * 2.8))
                                w.addQuadCurve(
                                    to: CGPoint(x: cx + s * 26.5, y: cy + 0.5 + CGFloat(row) * 4.2),
                                    control: CGPoint(x: cx + s * 22, y: cy + 0.5 + CGFloat(row) * 3.0)
                                )
                                ctx.stroke(w, with: .color(whiskerColor), style: StrokeStyle(lineWidth: 1.1, lineCap: .round))
                            }
                        }

                        // Two Little Round Mochi Paws Tucked at the Bottom!
                        for side in [-1.0, 1.0] {
                            let px = cx + CGFloat(side * 12.5)
                            let py = cy + 18.5 + CGFloat(sin(t * 3.5 + side) * 0.8)
                            let paw = CGRect(x: px - 5.2, y: py - 3.8, width: 10.4, height: 7.6)
                            ctx.fill(Path(ellipseIn: paw), with: .color(Color(red: 1.0, green: 0.99, blue: 0.97)))
                            ctx.stroke(Path(ellipseIn: paw), with: .color(Color(red: 0.86, green: 0.79, blue: 0.74)), lineWidth: 0.9)
                        }

                    } else if petKind == "panda" {
                        // === 呆萌小熊猫 (Mochi Baby Panda) ===
                        // Cute Round Velvety Charcoal Ears
                        for side in [-1.0, 1.0] {
                            let s = CGFloat(side)
                            let earRect = CGRect(x: cx + s * 16 - 8.5 + earShift * s * 0.4, y: cy - 27, width: 17, height: 17)
                            ctx.fill(Path(ellipseIn: earRect), with: .color(Color(red: 0.17, green: 0.17, blue: 0.20)))
                        }

                        // Tiny Fresh Green Bamboo Sprout on Top!
                        var stem = Path()
                        stem.move(to: CGPoint(x: cx, y: cy - 21))
                        stem.addQuadCurve(to: CGPoint(x: cx + 1.5, y: cy - 28.5), control: CGPoint(x: cx - 1, y: cy - 25))
                        ctx.stroke(stem, with: .color(Color(red: 0.34, green: 0.78, blue: 0.36)), style: StrokeStyle(lineWidth: 1.8, lineCap: .round))
                        ctx.fill(Path(ellipseIn: CGRect(x: cx + 0.5, y: cy - 31.5, width: 7.5, height: 4.2)), with: .color(Color(red: 0.40, green: 0.84, blue: 0.40)))

                        // Snowy Round Mochi Panda Head
                        let headRect = CGRect(x: cx - 25, y: cy - 22, width: 50, height: 42)
                        ctx.fill(
                            Path(roundedRect: headRect, cornerRadius: 21),
                            with: .radialGradient(
                                Gradient(colors: [Color.white, Color(red: 0.94, green: 0.95, blue: 0.97)]),
                                center: CGPoint(x: cx - 4, y: cy - 10),
                                startRadius: 4,
                                endRadius: 30
                            )
                        )
                        ctx.stroke(Path(roundedRect: headRect, cornerRadius: 21), with: .color(Color(red: 0.76, green: 0.78, blue: 0.82)), lineWidth: 1.0)

                        // Soft Tilted Charcoal Eye Patches
                        for side in [-1.0, 1.0] {
                            let s = CGFloat(side)
                            var patchCtx = ctx
                            patchCtx.translateBy(x: cx + s * 10.2, y: cy - 2.0)
                            patchCtx.rotate(by: .degrees(side * -18))
                            patchCtx.fill(Path(ellipseIn: CGRect(x: -7.5, y: -6.2, width: 15, height: 12.4)), with: .color(Color(red: 0.19, green: 0.19, blue: 0.22)))
                        }

                        // Cute Little Black Paws
                        for side in [-1.0, 1.0] {
                            let px = cx + CGFloat(side * 13.0)
                            let py = cy + 18.5 + CGFloat(sin(t * 3.5 + side) * 0.8)
                            ctx.fill(Path(ellipseIn: CGRect(x: px - 5.4, y: py - 3.8, width: 10.8, height: 7.6)), with: .color(Color(red: 0.18, green: 0.18, blue: 0.21)))
                        }

                    } else {
                        // === 团子小柴犬 (Mochi Shiba Inu) ===
                        // Pointed Honey-Golden Twitching Shiba Ears
                        for side in [-1.0, 1.0] {
                            let s = CGFloat(side)
                            var ear = Path()
                            ear.move(to: CGPoint(x: cx + s * 20, y: cy - 9))
                            ear.addQuadCurve(
                                to: CGPoint(x: cx + s * (22 + earShift * s), y: cy - 29),
                                control: CGPoint(x: cx + s * 25, y: cy - 22)
                            )
                            ear.addQuadCurve(
                                to: CGPoint(x: cx + s * 7, y: cy - 20),
                                control: CGPoint(x: cx + s * 14, y: cy - 28)
                            )
                            ear.closeSubpath()
                            ctx.fill(ear, with: .color(Color(red: 0.94, green: 0.67, blue: 0.36)))
                            ctx.stroke(ear, with: .color(Color(red: 0.80, green: 0.52, blue: 0.24)), lineWidth: 1.0)

                            var innerEar = Path()
                            innerEar.move(to: CGPoint(x: cx + s * 17, y: cy - 12))
                            innerEar.addLine(to: CGPoint(x: cx + s * (18.5 + earShift * s * 0.7), y: cy - 23))
                            innerEar.addLine(to: CGPoint(x: cx + s * 10, y: cy - 17.5))
                            innerEar.closeSubpath()
                            ctx.fill(innerEar, with: .color(Color(red: 1.0, green: 0.93, blue: 0.84)))
                        }

                        // Honey-Apricot Chubby Head
                        let headRect = CGRect(x: cx - 25, y: cy - 22, width: 50, height: 42)
                        ctx.fill(
                            Path(roundedRect: headRect, cornerRadius: 21),
                            with: .radialGradient(
                                Gradient(colors: [Color(red: 0.98, green: 0.75, blue: 0.44), Color(red: 0.91, green: 0.62, blue: 0.30)]),
                                center: CGPoint(x: cx - 3, y: cy - 12),
                                startRadius: 4,
                                endRadius: 30
                            )
                        )

                        // Creamy-White Shiba Lower Cheeks & Snout Mask
                        var mask = Path()
                        mask.addEllipse(in: CGRect(x: cx - 22.5, y: cy - 4.5, width: 45, height: 24.5))
                        ctx.fill(mask, with: .color(Color(red: 1.0, green: 0.97, blue: 0.92)))

                        // Iconic Cute White Bean Eyebrows!
                        for side in [-1.0, 1.0] {
                            let s = CGFloat(side)
                            ctx.fill(Path(ellipseIn: CGRect(x: cx + s * 8.5 - 3.2, y: cy - 12.2, width: 6.4, height: 3.8)), with: .color(Color(red: 1.0, green: 0.97, blue: 0.92)))
                        }

                        // Cute Red Bandana Collar + Gold Bell
                        var scarf = Path()
                        scarf.move(to: CGPoint(x: cx - 13, y: cy + 17.5))
                        scarf.addQuadCurve(to: CGPoint(x: cx + 13, y: cy + 17.5), control: CGPoint(x: cx, y: cy + 22.5))
                        ctx.stroke(scarf, with: .color(Color(red: 0.92, green: 0.28, blue: 0.28)), style: StrokeStyle(lineWidth: 4.0, lineCap: .round))
                        ctx.fill(Path(ellipseIn: CGRect(x: cx - 3.5, y: cy + 17.5, width: 7.0, height: 7.0)), with: .color(Color(red: 1.0, green: 0.84, blue: 0.30)))
                    }

                    // === SHARED KAWAII FACIAL FEATURES (Oversized Glossy Boba Eyes + Rosy Cheeks + Cute 'w' Mouth!) ===
                    let eyeY = cy - 2.0
                    let eyeSpan: CGFloat = 10.2
                    for side in [-1.0, 1.0] {
                        let ex = cx + CGFloat(side) * eyeSpan
                        if isBlinking {
                            // Adorable happy curved '^' blink arc!
                            var arc = Path()
                            arc.move(to: CGPoint(x: ex - 4.0, y: eyeY + 0.8))
                            arc.addQuadCurve(to: CGPoint(x: ex + 4.0, y: eyeY + 0.8), control: CGPoint(x: ex, y: eyeY - 3.6))
                            ctx.stroke(
                                arc,
                                with: .color(petKind == "panda" ? Color.white : Color(red: 0.20, green: 0.14, blue: 0.13)),
                                style: StrokeStyle(lineWidth: 2.1, lineCap: .round)
                            )
                        } else {
                            // Big Glossy Espresso Boba Eye!
                            let eyeRadius: CGFloat = (petKind == "panda") ? 3.8 : 4.6
                            let eyeRect = CGRect(x: ex - eyeRadius, y: eyeY - eyeRadius, width: eyeRadius * 2, height: eyeRadius * 2)
                            ctx.fill(Path(ellipseIn: eyeRect), with: .color(Color(red: 0.14, green: 0.10, blue: 0.11)))

                            // Soft colored lower iris shimmer
                            let shimmer = CGRect(x: ex - eyeRadius * 0.55, y: eyeY + eyeRadius * 0.12, width: eyeRadius * 1.1, height: eyeRadius * 0.65)
                            ctx.fill(Path(ellipseIn: shimmer), with: .color(haloColor.opacity(0.45)))

                            // Big Starry Specular Catchlight (Top-Left) + Tiny Sparkle Dot (Bottom-Right)
                            let bigGlint = CGRect(x: ex - eyeRadius * 0.56, y: eyeY - eyeRadius * 0.62, width: eyeRadius * 0.68, height: eyeRadius * 0.68)
                            ctx.fill(Path(ellipseIn: bigGlint), with: .color(Color.white.opacity(0.98)))
                            let miniGlint = CGRect(x: ex + eyeRadius * 0.18, y: eyeY + eyeRadius * 0.18, width: eyeRadius * 0.34, height: eyeRadius * 0.34)
                            ctx.fill(Path(ellipseIn: miniGlint), with: .color(Color.white.opacity(0.90)))
                        }

                        // Soft Rosy Peach Blush Cheeks!
                        let blushX = cx + CGFloat(side) * 15.2
                        let blushY = cy + 4.4
                        ctx.fill(
                            Path(ellipseIn: CGRect(x: blushX - 4.4, y: blushY - 2.6, width: 8.8, height: 5.2)),
                            with: .color(Color(red: 1.0, green: 0.62, blue: 0.68).opacity(0.62))
                        )
                    }

                    // Tiny Cute Nose (pink triangle for cat, dark button for panda/shiba)
                    let noseColor: Color = (petKind == "cat")
                        ? Color(red: 1.0, green: 0.62, blue: 0.68)
                        : Color(red: 0.20, green: 0.15, blue: 0.14)
                    ctx.fill(Path(ellipseIn: CGRect(x: cx - 2.4, y: cy + 1.8, width: 4.8, height: 3.3)), with: .color(noseColor))

                    // Adorable 'w' Mouth / Cute Lip-Sync ':o' when Speaking!
                    let mouthStroke = Color(red: 0.36, green: 0.24, blue: 0.22)
                    if mouthOpen > 0.14 {
                        let mh = 2.6 + mouthOpen * 4.2
                        let mw = 5.4 + mouthOpen * 2.0
                        let mRect = CGRect(x: cx - mw * 0.5, y: cy + 5.6, width: mw, height: mh)
                        ctx.fill(Path(ellipseIn: mRect), with: .color(Color(red: 1.0, green: 0.54, blue: 0.60)))
                        ctx.stroke(Path(ellipseIn: mRect), with: .color(mouthStroke), lineWidth: 1.1)
                    } else {
                        var wMouth = Path()
                        wMouth.move(to: CGPoint(x: cx - 4.8, y: cy + 6.4))
                        wMouth.addQuadCurve(to: CGPoint(x: cx, y: cy + 6.2), control: CGPoint(x: cx - 2.4, y: cy + 9.4))
                        wMouth.addQuadCurve(to: CGPoint(x: cx + 4.8, y: cy + 6.4), control: CGPoint(x: cx + 2.4, y: cy + 9.4))
                        ctx.stroke(wMouth, with: .color(mouthStroke), style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
                    }
                }
                .scaleEffect(x: squashX, y: squashY, anchor: .bottom)
                .rotationEffect(.degrees(headTilt))
                .frame(width: 78, height: 78)
            }
        }
        .frame(width: 82, height: 82)
    }
}

// MARK: - Unified Living J.A.R.V.I.S. Character Companion HUD View

struct JarvisUnifiedIslandView: View {
    @ObservedObject var island: JarvisUnifiedIslandController
    @ObservedObject var voice: JarvisDualVoicePipeline
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject var wake: JarvisAlwaysOnWakeEngine
    @ObservedObject var state: JarvisAppState

    private var statusTagText: String {
        if wake.wakeState == .permissionNeeded { return "需授权麦克风" }
        if hub.jarvisIsRunning { return "操控 Mac 中" }
        switch voice.phase {
        case .listening: return voice.micLevel > 0.08 ? "正在听你说话…" : "聆听中 · 请说话"
        case .thinking: return "思考中…"
        case .acting: return "执行中…"
        case .speaking: return "回复中"
        default: return "随时待命"
        }
    }

    private var statusDotColor: Color {
        if wake.wakeState == .permissionNeeded { return .orange }
        if hub.jarvisIsRunning || voice.phase == .acting { return .yellow }
        if voice.phase == .speaking { return .cyan }
        if voice.phase == .thinking { return .purple }
        return .green
    }

    private var crispSingleLine: String {
        if wake.wakeState == .permissionNeeded {
            return "请授权麦克风与语音识别，贾维斯才能听见你"
        }
        if hub.jarvisIsRunning {
            let s = hub.jarvisStatusLine.trimmingCharacters(in: .whitespacesAndNewlines)
            return s.isEmpty ? "正在本机执行…" : s
        }
        if !wake.liveHeardText.isEmpty && (voice.phase == .listening || voice.isUsingLocalFallbackVoice) {
            return wake.liveHeardText
        }
        if !voice.headline.isEmpty {
            return voice.headline
        }
        return "我在听，直接说话就行"
    }

    var body: some View {
        let p = EarthOneAppStore.shared.palette
        VStack(spacing: 8) {
            // 1. Living Character Companion Bar (Expressive 60fps J.A.R.V.I.S. Character + Minimal Liquid Glass Speech Card!)
            HStack(spacing: 10) {
                Button {
                    if voice.phase == .speaking {
                        voice.interruptNow()
                        wake.enterLocalAwakeListeningFromIsland()
                    } else if wake.wakeState == .permissionNeeded {
                        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") {
                            NSWorkspace.shared.open(url)
                        }
                    } else {
                        voice.startDuplexSession()
                    }
                } label: {
                    JarvisCutePetMascotView(
                        phase: hub.jarvisIsRunning ? .acting : voice.phase,
                        micLevel: voice.micLevel,
                        isRunning: hub.jarvisIsRunning,
                        style: voice.avatarStyle
                    )
                }
                .buttonStyle(.plain)
                .help("点击可爱小宠立即听你说话 / 打断播报")

                // Frosted Glass Speech Bubble beside the Character
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Text("贾维斯")
                                .font(.system(size: 11.5, weight: .bold))
                                .foregroundStyle(.white.opacity(0.92))
                            Circle()
                                .fill(statusDotColor)
                                .frame(width: 6, height: 6)
                            Text(statusTagText)
                                .font(.system(size: 10.5, weight: .medium))
                                .foregroundStyle(.white.opacity(0.68))

                            // Live miniature 4-bar voice level proof so user immediately sees mic is hearing them!
                            if voice.phase == .listening && wake.wakeState != .permissionNeeded {
                                HStack(spacing: 1.8) {
                                    ForEach(0..<4, id: \.self) { i in
                                        let h = max(3.0, min(11.0, CGFloat(voice.micLevel) * (10.0 + CGFloat(i % 2) * 4.0) + 3.0))
                                        Capsule()
                                            .fill(Color.green.opacity(0.9))
                                            .frame(width: 2, height: h)
                                    }
                                }
                                .animation(.easeOut(duration: 0.08), value: voice.micLevel)
                            }
                        }

                        if wake.wakeState == .permissionNeeded {
                            HStack(spacing: 8) {
                                Text("需要麦克风/语音识别权限")
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(.orange)
                                Button("去授权") {
                                    if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") {
                                        NSWorkspace.shared.open(url)
                                    }
                                }
                                .buttonStyle(.borderedProminent)
                                .controlSize(.mini)
                            }
                        } else {
                            Text(crispSingleLine)
                                .font(.system(size: 13.5, weight: .medium))
                                .foregroundStyle(Color.white.opacity(0.96))
                                .lineLimit(2)
                                .truncationMode(.tail)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)

                    // Only 3 Minimal Controls (Keyboard, Expand/Settings, Dismiss — ZERO button spam!)
                    HStack(spacing: 5) {
                        if hub.jarvisIsRunning {
                            islandIconButton("stop.fill", tint: .red, help: "停止执行") {
                                Task { await hub.cancelJarvisTask() }
                            }
                        }
                        islandIconButton("keyboard", tint: island.showKeyboardInput ? .cyan : .white.opacity(0.80), help: "打字给贾维斯") {
                            island.showKeyboardInput.toggle()
                            if island.showKeyboardInput { NSApp.activate(ignoringOtherApps: true) }
                        }
                        islandIconButton("ellipsis", tint: island.showPowerConsole ? .cyan : .white.opacity(0.80), help: "更换人物形象 & 展开全能控制台") {
                            island.showPowerConsole.toggle()
                            if island.showPowerConsole { NSApp.activate(ignoringOtherApps: true) }
                        }
                        islandIconButton("xmark", tint: .white.opacity(0.58), help: "收起人物并回到待命") {
                            island.hide()
                        }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 11)
                .background(
                    ZStack {
                        EarthOneVibrancyView(material: .hudWindow, blendingMode: .behindWindow, emphasized: false)
                        LinearGradient(
                            colors: [
                                Color(white: 0.14).opacity(0.62),
                                Color(white: 0.06).opacity(0.72)
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .stroke(
                            LinearGradient(
                                colors: [Color.white.opacity(0.55), Color.white.opacity(0.14)],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            ),
                            lineWidth: 0.9
                        )
                )
                .shadow(color: Color.black.opacity(0.30), radius: 18, y: 8)
            }

            // 2. Optional 1-Line Keyboard Input Pill (Neutral Monochrome Liquid Glass)
            if island.showKeyboardInput {
                HStack(spacing: 8) {
                    TextField("说或输入一句话给贾维斯…", text: $island.commandInput)
                        .textFieldStyle(.plain)
                        .font(.system(size: 13.5))
                        .foregroundStyle(.white)
                        .onSubmit { island.submitTextCommand() }
                    Button {
                        island.submitTextCommand()
                    } label: {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 11.5, weight: .bold))
                            .foregroundStyle(.black)
                            .frame(width: 26, height: 26)
                            .background(Color.white, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .disabled(island.commandInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding(.horizontal, 15)
                .frame(height: 42)
                .background(
                    ZStack {
                        EarthOneVibrancyView(material: .hudWindow, blendingMode: .behindWindow, emphasized: false)
                        Color(white: 0.09).opacity(0.62)
                    }
                    .clipShape(Capsule())
                )
                .overlay(
                    Capsule().stroke(
                        LinearGradient(
                            colors: [Color.white.opacity(0.48), Color.white.opacity(0.12)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        ),
                        lineWidth: 0.85
                    )
                )
            }

            // 3. Optional Compact High-Risk Confirm / Takeover Pill (ONLY when needed)
            if let confirmText = hub.jarvisPendingConfirmText {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.shield.fill").foregroundStyle(.orange)
                    Text(confirmText).font(.system(size: 12)).foregroundStyle(.white).lineLimit(1)
                    Spacer()
                    Button("批准") { Task { await hub.confirmJarvisAction(approved: true) } }
                        .buttonStyle(.borderedProminent).controlSize(.mini)
                    Button("拒绝") { Task { await hub.confirmJarvisAction(approved: false) } }
                        .buttonStyle(.bordered).controlSize(.mini)
                }
                .padding(.horizontal, 14)
                .frame(height: 42)
                .background(Color.black.opacity(0.82), in: Capsule())
                .overlay(Capsule().stroke(Color.orange.opacity(0.5), lineWidth: 1))
            } else if let takeover = hub.jarvisTakeoverMessage, let tid = hub.jarvisActiveTaskId {
                HStack(spacing: 8) {
                    Image(systemName: "person.fill.checkmark").foregroundStyle(.cyan)
                    Text(takeover).font(.system(size: 12)).foregroundStyle(.white).lineLimit(1)
                    Spacer()
                    Button("已处理，继续") { Task { await hub.resumeJarvisTask(taskId: tid) } }
                        .buttonStyle(.borderedProminent).controlSize(.mini)
                }
                .padding(.horizontal, 14)
                .frame(height: 42)
                .background(Color.black.opacity(0.82), in: Capsule())
                .overlay(Capsule().stroke(Color.cyan.opacity(0.5), lineWidth: 1))
            }

            // 4. Optional Expandable Full Power Console (ONLY when slider icon toggled — zero separate sidebar tab!)
            if island.showPowerConsole {
                VStack(spacing: 0) {
                    // Cute Pet Style + Voice Mode Mini Strip
                    HStack(spacing: 12) {
                        Picker("萌宠", selection: $voice.avatarStyle) {
                            Text("奶白小猫").tag("cat")
                            Text("呆萌熊猫").tag("panda")
                            Text("团子柴犬").tag("shiba")
                        }
                        .pickerStyle(.segmented)
                        .frame(width: 210)
                        Toggle("语音播报", isOn: $voice.voiceReplyEnabled)
                            .font(.system(size: 11.5))
                        Toggle("云端全双工", isOn: $voice.preferCloudDuplex)
                            .font(.system(size: 11.5))
                        Picker("音色", selection: $voice.selectedVoice) {
                            ForEach(JarvisDualVoicePipeline.voices, id: \.id) { v in
                                Text(v.label).tag(v.id)
                            }
                        }
                        .frame(width: 140)
                        Spacer()
                        Button("重新听音") { voice.startDuplexSession() }
                            .buttonStyle(.bordered).controlSize(.mini)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .background(p.surface)

                    Divider().overlay(p.border)

                    JarvisUnifiedConsoleView(hub: hub, state: state, palette: p)
                }
                .frame(height: 472)
                .background(p.canvas)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(p.border, lineWidth: 1))
                .shadow(color: Color.black.opacity(0.32), radius: 22, y: 10)
            }
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 4)
        .onChange(of: hub.jarvisPendingConfirmText) { _, _ in island.updatePanelGeometry(animated: true) }
        .onChange(of: hub.jarvisTakeoverMessage) { _, _ in island.updatePanelGeometry(animated: true) }
    }

    private func islandIconButton(_ symbol: String, tint: Color, help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 26, height: 26)
                .background(Color.white.opacity(0.10), in: Circle())
        }
        .buttonStyle(.plain)
        .help(help)
    }
}
