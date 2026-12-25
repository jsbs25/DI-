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
    @Published var pipelineBadge: String = "双语音待命"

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

    /// Starts Pipeline 2 (Full-Duplex /ws/ai-live sessionMode:"jarvis") while cleanly pausing Pipeline 1 mic tap.
    func startDuplexSession(initialCommand: String = "") {
        stopDuplexSession(resumeWakeStandby: false)

        // Pause Pipeline 1 so there is ZERO AVAudioEngine microphone collision
        JarvisAlwaysOnWakeEngine.shared.pauseForDuplex()
        EarthOneHumanVoiceEngine.shared.stop()

        phase = .listening
        headline = initialCommand.isEmpty ? "我在" : String(initialCommand.prefix(24))
        pipelineBadge = "连接全双工…"
        isDuplexConnected = false
        isUsingLocalFallbackVoice = false
        audioFlags.isWsReady = false
        audioFlags.resetPlaybackCounters()

        let hub = EarthOneAIHubStore.shared
        let wsBase = hub.baseURL
            .replacingOccurrences(of: "https://", with: "wss://")
            .replacingOccurrences(of: "http://", with: "ws://")
        guard let url = URL(string: "\(wsBase)/ws/ai-live") else {
            activateLocalVoiceFallback(reason: "本地语音模式")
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

        // Exact server/aiLiveWs.ts `init` contract for sessionMode: "jarvis"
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
                        self.activateLocalVoiceFallback(reason: "本地语音接管")
                    }
                    break
                }
            }
        }

        // If cloud /ws/ai-live doesn't confirm ready within 3.8s, smoothly fall back to Pipeline 1 local live listening
        fallbackGuardTask?.cancel()
        fallbackGuardTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 3_800_000_000)
            await MainActor.run {
                guard let self, self.phase != .hidden, !self.isDuplexConnected, !self.isUsingLocalFallbackVoice else { return }
                self.activateLocalVoiceFallback(reason: "本地语音直连")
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

        // Action intents always run directly through the upgraded local/cloud Mac controller for instant speed
        switch JarvisUniversalRouter.classify(cmd) {
        case .directLocalMacAction, .delegateToAICenter:
            EarthOneAIHubStore.shared.startJarvisGoal(cmd)
            return
        case .autonomousMacControl:
            if isDuplexConnected && !JarvisWakeMatcher.isComputerUseIntent(cmd) &&
               !cmd.contains("打开") && !cmd.contains("微信") && !cmd.contains("清理") && !cmd.contains("检查") {
                sendJSON(["type": "text", "text": cmd])
            } else {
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
        // Layer 1 Hardware Acoustic Echo Cancellation (macOS CoreAudio Voice Processing DSP)
        try? input.setVoiceProcessingEnabled(true)
        let hwFormat = input.outputFormat(forBus: 0)
        guard hwFormat.sampleRate > 0, let converter = AVAudioConverter(from: hwFormat, to: fmt16) else { return }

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
                contentRect: NSRect(x: 0, y: 0, width: 400, height: 64),
                styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView],
                backing: .buffered,
                defer: false
            )
            p.isFloatingPanel = true
            p.level = .floating
            p.backgroundColor = .clear
            p.isOpaque = false
            p.hasShadow = true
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
        let targetWidth: CGFloat = showPowerConsole ? 820 : (showKeyboardInput || hasActionBanner ? 440 : 400)
        var targetHeight: CGFloat = 64
        if showKeyboardInput { targetHeight += 48 }
        if hasActionBanner { targetHeight += 54 }
        if showPowerConsole { targetHeight += 480 }

        let vf = screen.visibleFrame
        let x = vf.midX - targetWidth / 2
        let y = vf.maxY - targetHeight - 24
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

// MARK: - Animated Minimal Ink-Holographic Orb (60fps Pure SwiftUI Canvas)

struct JarvisLivingOrbView: View {
    let phase: JarvisIslandPhase
    let micLevel: Float
    let isRunning: Bool

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            let pulse = 0.5 + 0.5 * sin(t * (isRunning ? 5.0 : 2.6))
            let amp = CGFloat(max(0.15, min(1.0, Double(micLevel) + pulse * 0.35)))
            let colors: [Color] = {
                switch phase {
                case .speaking:
                    return [Color(red: 0.94, green: 0.72, blue: 0.34), Color(red: 0.85, green: 0.42, blue: 0.25)]
                case .acting:
                    return [Color(red: 0.16, green: 0.78, blue: 0.62), Color(red: 0.14, green: 0.56, blue: 0.92)]
                case .thinking:
                    return [Color(red: 0.56, green: 0.36, blue: 0.96), Color(red: 0.30, green: 0.46, blue: 0.98)]
                default:
                    return [Color(red: 0.22, green: 0.56, blue: 0.98), Color(red: 0.14, green: 0.80, blue: 0.88)]
                }
            }()

            ZStack {
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [colors[0].opacity(0.45 * Double(amp)), colors[1].opacity(0.05)],
                            center: .center,
                            startRadius: 4,
                            endRadius: 20 + amp * 5
                        )
                    )
                    .frame(width: 40, height: 40)

                Circle()
                    .fill(LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing))
                    .frame(width: 28, height: 28)
                    .shadow(color: colors[0].opacity(0.55), radius: 7, y: 1)

                // Live 3-bar harmonic voice wave inside the orb
                HStack(spacing: 2.5) {
                    ForEach(0..<3, id: \.self) { idx in
                        let barPhase = abs(sin(t * 6.0 + Double(idx) * 1.1))
                        let h = 5.0 + CGFloat(barPhase) * (6.0 + CGFloat(micLevel) * 9.0)
                        Capsule()
                            .fill(Color.white.opacity(0.95))
                            .frame(width: 2.4, height: min(15, h))
                    }
                }
            }
        }
        .frame(width: 40, height: 40)
    }
}

// MARK: - Unified Minimal Floating Dynamic Island View

struct JarvisUnifiedIslandView: View {
    @ObservedObject var island: JarvisUnifiedIslandController
    @ObservedObject var voice: JarvisDualVoicePipeline
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject var wake: JarvisAlwaysOnWakeEngine
    @ObservedObject var state: JarvisAppState

    private var crispSingleLine: String {
        if hub.jarvisIsRunning {
            let s = hub.jarvisStatusLine.trimmingCharacters(in: .whitespacesAndNewlines)
            return s.isEmpty ? "执行中…" : s
        }
        if voice.phase == .speaking || voice.phase == .acting || voice.phase == .thinking {
            return voice.headline.isEmpty ? "处理中…" : voice.headline
        }
        if !wake.liveHeardText.isEmpty && voice.isUsingLocalFallbackVoice {
            return wake.liveHeardText
        }
        if !voice.headline.isEmpty {
            return voice.headline
        }
        return "我在"
    }

    var body: some View {
        let p = EarthOneAppStore.shared.palette
        VStack(spacing: 8) {
            // 1. Primary Minimal Dynamic Island Capsule (ZERO walls of text!)
            HStack(spacing: 12) {
                Button {
                    if voice.phase == .speaking {
                        voice.interruptNow()
                    } else if voice.isDuplexConnected {
                        voice.isMuted.toggle()
                    } else {
                        voice.startDuplexSession()
                    }
                } label: {
                    JarvisLivingOrbView(
                        phase: hub.jarvisIsRunning ? .acting : voice.phase,
                        micLevel: voice.micLevel,
                        isRunning: hub.jarvisIsRunning
                    )
                }
                .buttonStyle(.plain)
                .help(voice.phase == .speaking ? "点击立即打断" : "点击切换全双工语音")

                Text(crispSingleLine)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.95))
                    .lineLimit(1)
                    .truncationMode(.tail)
                    .frame(maxWidth: .infinity, alignment: .leading)

                // Subtle dual-pipeline dot indicator (no noisy text!)
                Circle()
                    .fill(voice.isDuplexConnected ? Color.green : (voice.isUsingLocalFallbackVoice ? Color.cyan : Color.white.opacity(0.35)))
                    .frame(width: 6, height: 6)
                    .help(voice.pipelineBadge)

                HStack(spacing: 6) {
                    if hub.jarvisIsRunning {
                        islandIconButton("stop.fill", tint: .red, help: "停止执行") {
                            Task { await hub.cancelJarvisTask() }
                        }
                    } else {
                        islandIconButton(voice.isMuted ? "mic.slash.fill" : "mic.fill", tint: voice.isMuted ? .orange : .white.opacity(0.88), help: voice.isMuted ? "取消静音" : "静音 / 语音") {
                            if voice.isDuplexConnected {
                                voice.isMuted.toggle()
                            } else {
                                voice.startDuplexSession()
                            }
                        }
                    }

                    islandIconButton("keyboard", tint: island.showKeyboardInput ? .cyan : .white.opacity(0.82), help: "键盘输入") {
                        island.showKeyboardInput.toggle()
                        if island.showKeyboardInput { NSApp.activate(ignoringOtherApps: true) }
                    }

                    islandIconButton("slider.horizontal.3", tint: island.showPowerConsole ? .cyan : .white.opacity(0.82), help: "展开贾维斯全能控制台 & Nexus") {
                        island.showPowerConsole.toggle()
                        if island.showPowerConsole { NSApp.activate(ignoringOtherApps: true) }
                    }

                    islandIconButton("xmark", tint: .white.opacity(0.62), help: "收起并回到待命") {
                        island.hide()
                    }
                }
            }
            .padding(.leading, 10)
            .padding(.trailing, 12)
            .frame(height: 56)
            .background(
                ZStack {
                    EarthOneVibrancyView(material: .hudWindow, blendingMode: .behindWindow, emphasized: true)
                    LinearGradient(
                        colors: [
                            Color(red: 0.14, green: 0.18, blue: 0.26).opacity(0.46),
                            Color(red: 0.05, green: 0.07, blue: 0.11).opacity(0.56)
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                }
                .clipShape(Capsule())
            )
            .overlay(
                Capsule()
                    .stroke(
                        LinearGradient(
                            colors: [
                                Color.white.opacity(0.58),
                                Color(red: 0.45, green: 0.80, blue: 1.0).opacity(0.28),
                                Color.black.opacity(0.42)
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        ),
                        lineWidth: 1.0
                    )
            )
            .shadow(color: Color.black.opacity(0.44), radius: 22, y: 10)

            // 2. Optional 1-Line Keyboard Input Pill (Apple Liquid Titanium Glass)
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
                            .foregroundStyle(.white)
                            .frame(width: 26, height: 26)
                            .background(
                                LinearGradient(
                                    colors: [Color(red: 0.04, green: 0.52, blue: 1.0), Color(red: 0.39, green: 0.82, blue: 1.0)],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                ),
                                in: Circle()
                            )
                    }
                    .buttonStyle(.plain)
                    .disabled(island.commandInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding(.horizontal, 15)
                .frame(height: 42)
                .background(
                    ZStack {
                        EarthOneVibrancyView(material: .hudWindow, blendingMode: .behindWindow, emphasized: true)
                        Color(red: 0.08, green: 0.10, blue: 0.15).opacity(0.54)
                    }
                    .clipShape(Capsule())
                )
                .overlay(
                    Capsule().stroke(
                        LinearGradient(
                            colors: [Color.white.opacity(0.45), Color.white.opacity(0.12)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        ),
                        lineWidth: 0.9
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
                    // Dual Voice Pipeline Mini Strip
                    HStack(spacing: 12) {
                        Label("双语音管道：\(voice.pipelineBadge)", systemImage: "waveform.and.mic")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(p.primaryText)
                        Toggle("语音播报", isOn: $voice.voiceReplyEnabled)
                            .font(.system(size: 11.5))
                        Toggle("看屏对话", isOn: $voice.visionWithVoiceEnabled)
                            .font(.system(size: 11.5))
                        Picker("音色", selection: $voice.selectedVoice) {
                            ForEach(JarvisDualVoicePipeline.voices, id: \.id) { v in
                                Text(v.label).tag(v.id)
                            }
                        }
                        .frame(width: 145)
                        Spacer()
                        Button("重连全双工") { voice.startDuplexSession() }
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
