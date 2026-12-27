import Foundation
import SwiftUI
import AppKit
import AVFoundation
import Speech
import ONEJarvisCore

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

/// Phase 8 Section 13: Full real-time Dynamic Island state machine driven exclusively by real runtime events.
enum JarvisIslandPhase: String, CaseIterable {
    case hidden
    case idle
    case listening
    case understanding
    case researching
    case thinking
    case planning
    case executing
    case acting // backward-compatible alias for executing
    case observing
    case verifying
    case learning
    case speaking
    case music
    case paused
    case interrupted
    case blocked
    case failed
    case error
    case completed
    case done // backward-compatible alias for completed

    var displayBadge: String {
        switch self {
        case .hidden, .idle: return "待命"
        case .listening: return "听音"
        case .understanding: return "理解"
        case .researching: return "研究"
        case .thinking: return "思考"
        case .planning: return "规划"
        case .executing, .acting: return "执行"
        case .observing: return "观察"
        case .verifying: return "验证"
        case .learning: return "学习"
        case .speaking: return "播报"
        case .music: return "音乐"
        case .paused: return "暂停"
        case .interrupted: return "中断"
        case .blocked: return "拦截"
        case .failed: return "失败"
        case .error: return "异常"
        case .completed, .done: return "完成"
        }
    }

    var badgeColor: Color {
        switch self {
        case .hidden, .idle: return Color.white.opacity(0.45)
        case .listening: return Color(red: 0.29, green: 0.87, blue: 0.95)
        case .understanding, .thinking: return Color(red: 0.74, green: 0.51, blue: 0.95)
        case .researching: return Color(red: 0.36, green: 0.78, blue: 0.98)
        case .planning: return Color(red: 0.55, green: 0.60, blue: 1.00)
        case .executing, .acting: return Color(red: 0.32, green: 0.72, blue: 1.00)
        case .observing: return Color(red: 0.30, green: 0.94, blue: 0.86)
        case .verifying: return Color(red: 0.45, green: 0.90, blue: 0.58)
        case .learning: return Color(red: 0.66, green: 0.86, blue: 0.42)
        case .paused: return Color(red: 0.95, green: 0.78, blue: 0.35)
        case .interrupted: return Color(red: 0.98, green: 0.56, blue: 0.32)
        case .blocked: return Color(red: 1.00, green: 0.62, blue: 0.22)
        case .speaking: return Color(red: 0.96, green: 0.73, blue: 0.92)
        case .music: return Color(red: 1.00, green: 0.73, blue: 0.44)
        case .failed, .error: return Color(red: 1.00, green: 0.40, blue: 0.47)
        case .completed, .done: return Color(red: 0.38, green: 0.88, blue: 0.56)
        }
    }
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
        let saved = UserDefaults.standard.string(forKey: "jarvis_avatar_style") ?? "aurora"
        let valid: Set<String> = ["aurora", "ocean", "sunset"]
        return valid.contains(saved) ? saved : "aurora"
    }() {
        didSet { UserDefaults.standard.set(avatarStyle, forKey: "jarvis_avatar_style") }
    }
    /// Phase 8.1: Retired Siri-style full-screen edge glow (kept as false no-op for UserDefaults compatibility).
    @Published var screenEdgeGlowEnabled: Bool = false {
        didSet {
            AppleIntelligenceScreenGlowController.shared.hide()
        }
    }
    @Published var preferCloudDuplex: Bool = UserDefaults.standard.bool(forKey: "jarvis_prefer_cloud_duplex") {
        didSet { UserDefaults.standard.set(preferCloudDuplex, forKey: "jarvis_prefer_cloud_duplex") }
    }
    @Published var pipelineBadge: String = "实时语音待命"

    private let audioFlags = JarvisDuplexAudioFlags()
    private let audioSendQueue = DispatchQueue(label: "com.earthone.jarvis.duplex.send", qos: .userInitiated)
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
        _ = JarvisMicrophoneSessionCoordinator.shared.acquire(for: .dynamicIsland)

        phase = .listening
        headline = initialCommand.isEmpty ? "我在听，请直接说…" : String(initialCommand.prefix(26))
        _ = FullDuplexVoiceAgent.shared.startSession(resetHistory: false)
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

        JarvisMicrophoneSessionCoordinator.shared.release(owner: .dynamicIsland)
        if resumeWakeStandby {
            phase = .hidden
            JarvisAlwaysOnWakeEngine.shared.resumeAfterDuplex()
        }
    }

    func interruptNow() {
        _ = FullDuplexVoiceAgent.shared.triggerBargeIn(reason: "User interrupted via Dynamic Island / voice")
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

        // Action intents run IMMEDIATELY through the Single Unified Dispatcher and ONLY report verified outcomes!
        switch JarvisUniversalRouter.classify(cmd) {
        case .directLocalMacAction(let title, _, _):
            phase = .acting
            headline = String(title.prefix(28))
            let receipt = JarvisUnifiedDispatcher.shared.submit(cmd, from: .dynamicIsland) { [weak self] ok, verifiedSummary in
                guard let self else { return }
                self.headline = String(verifiedSummary.prefix(28))
                self.phase = ok ? .listening : .thinking
                self.speakConciseReply(verifiedSummary)
            }
            if !receipt.accepted {
                headline = String(receipt.summary.prefix(28))
                speakConciseReply(receipt.summary)
            }
            return
        case .delegateToAICenter:
            let receipt = JarvisUnifiedDispatcher.shared.submit(cmd, from: .dynamicIsland)
            headline = String(receipt.summary.prefix(28))
            if !receipt.accepted { speakConciseReply(receipt.summary) }
            return
        case .autonomousMacControl:
            if isDuplexConnected && !JarvisWakeMatcher.isComputerUseIntent(cmd) &&
               !cmd.contains("打开") && !cmd.contains("微信") && !cmd.contains("清理") && !cmd.contains("检查") &&
               !cmd.lowercased().contains("youtube") && !cmd.contains("油管") && !cmd.contains("视频") {
                sendJSON(["type": "text", "text": cmd])
            } else {
                let receipt = JarvisUnifiedDispatcher.shared.submit(cmd, from: .dynamicIsland)
                headline = String(receipt.summary.prefix(28))
                if !receipt.accepted {
                    speakConciseReply(receipt.summary)
                }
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
            let receipt = JarvisUnifiedDispatcher.shared.submit(goal, from: .dynamicIsland)
            ok = receipt.accepted
            summary = receipt.summary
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

        JarvisAudioSessionArbiter.shared.claimMicrophone(owner: "duplex-voice") { [weak self] in
            Task { @MainActor in
                self?.stopDuplexAudioEngine()
            }
        }
        let flagsRef = self.audioFlags
        let sendQueue = self.audioSendQueue
        var lastLevelDispatchAt: Double = 0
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
            if !flagsRef.isMuted && !echoGated {
                _ = FullDuplexVoiceAgent.shared.ingestAudioLevel(rms: rms)
            }
            let monoNow = CFAbsoluteTimeGetCurrent()
            if monoNow - lastLevelDispatchAt >= 0.066 {
                lastLevelDispatchAt = monoNow
                let clamped = (flagsRef.isMuted || echoGated) ? Float(0) : level
                DispatchQueue.main.async { self.micLevel = clamped }
            }

            // Layer 2 Strict Half-Duplex Speaker Echo Gate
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
                // Offload Base64 + JSON + WebSocket send off the real-time CoreAudio tap thread
                sendQueue.async { [weak self] in
                    guard let self else { return }
                    let b64 = pcm.base64EncodedString()
                    let payload: [String: Any] = ["type": "audio", "mimeType": "audio/pcm;rate=16000", "data": b64]
                    if let d = try? JSONSerialization.data(withJSONObject: payload),
                       let s = String(data: d, encoding: .utf8) {
                        self.wsTask?.send(.string(s)) { _ in }
                    }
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
        JarvisAudioSessionArbiter.shared.releaseMicrophone(owner: "duplex-voice")
        audioEngine?.inputNode.removeTap(onBus: 0)
        playerNode?.stop()
        audioEngine?.stop()
        audioEngine = nil
        playerNode = nil
    }
}

// MARK: - Apple Intelligence Signature Palette & Full-Screen Click-Through Iridescent Edge Glow

enum AppleIntelligencePalette {
    static func colors(for style: String) -> [Color] {
        switch style {
        case "ocean":
            return [
                Color(red: 0.25, green: 0.85, blue: 1.00), // Luminous Cyan
                Color(red: 0.32, green: 0.52, blue: 1.00), // Electric Azure
                Color(red: 0.62, green: 0.42, blue: 1.00), // Deep Periwinkle
                Color(red: 0.30, green: 0.94, blue: 0.86), // Aqua Mint
                Color(red: 0.25, green: 0.85, blue: 1.00)
            ]
        case "sunset":
            return [
                Color(red: 1.00, green: 0.42, blue: 0.52), // Coral Rose
                Color(red: 1.00, green: 0.72, blue: 0.42), // Solar Peach
                Color(red: 0.96, green: 0.64, blue: 0.90), // Orchid Pink
                Color(red: 0.74, green: 0.48, blue: 0.98), // Soft Violet
                Color(red: 1.00, green: 0.42, blue: 0.52)
            ]
        default:
            // Authentic Apple Intelligence macOS/iOS iridescent spectrum
            return [
                Color(red: 0.74, green: 0.51, blue: 0.95), // #BC82F3 Iridescent Violet
                Color(red: 0.96, green: 0.73, blue: 0.92), // #F5B9EA Luminous Pink
                Color(red: 0.55, green: 0.60, blue: 1.00), // #8D99FF Periwinkle Indigo
                Color(red: 0.29, green: 0.87, blue: 0.95), // #4ADEE2 Siri Cyan
                Color(red: 1.00, green: 0.40, blue: 0.47), // #FF6778 Coral Magenta
                Color(red: 1.00, green: 0.73, blue: 0.44), // #FFBA71 Warm Peach
                Color(red: 0.74, green: 0.51, blue: 0.95)  // Seamless Loop
            ]
        }
    }
}

@MainActor
final class AppleIntelligenceScreenGlowController {
    static let shared = AppleIntelligenceScreenGlowController()
    private var window: NSWindow? = nil

    private init() {}

    func show() {
        guard JarvisDualVoicePipeline.shared.screenEdgeGlowEnabled,
              let screen = NSScreen.main else { return }
        if window == nil {
            let w = NSWindow(
                contentRect: screen.frame,
                styleMask: [.borderless],
                backing: .buffered,
                defer: false
            )
            w.isOpaque = false
            w.backgroundColor = .clear
            w.hasShadow = false
            w.ignoresMouseEvents = true // 100% click-through — NEVER blocks a single click or keystroke!
            w.level = .statusBar
            w.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle, .stationary]
            w.contentView = NSHostingView(
                rootView: AppleIntelligenceScreenEdgeView(
                    voice: JarvisDualVoicePipeline.shared,
                    hub: EarthOneAIHubStore.shared
                )
            )
            window = w
        }
        window?.setFrame(screen.frame, display: true)
        window?.alphaValue = 1.0
        window?.orderFrontRegardless()
    }

    func hide() {
        window?.orderOut(nil)
    }
}

private struct AppleIntelligenceScreenEdgeView: View {
    @ObservedObject var voice: JarvisDualVoicePipeline
    @ObservedObject var hub: EarthOneAIHubStore

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 24.0, paused: !hub.jarvisIsRunning && voice.phase == .idle)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            let speed: Double = (hub.jarvisIsRunning || voice.phase == .thinking || voice.phase == .acting) ? 1.15 : 0.58
            let angle = Angle(degrees: (t * 68.0 * speed).truncatingRemainder(dividingBy: 360.0))
            let mic = Double(min(1.0, max(0.0, voice.micLevel)))
            let breath = 0.5 + 0.5 * sin(t * 2.2)
            let palette = AppleIntelligencePalette.colors(for: voice.avatarStyle)
            let cornerR: CGFloat = 14

            ZStack {
                // Wide soft ambient inner screen edge wash
                RoundedRectangle(cornerRadius: cornerR, style: .continuous)
                    .stroke(
                        AngularGradient(colors: palette, center: .center, angle: angle),
                        lineWidth: CGFloat(14 + mic * 14 + breath * 4)
                    )
                    .blur(radius: 10)
                    .opacity(0.42 + mic * 0.28)

                // Mid liquid iridescent ribbon
                RoundedRectangle(cornerRadius: cornerR, style: .continuous)
                    .stroke(
                        AngularGradient(colors: palette, center: .center, angle: angle + .degrees(18)),
                        lineWidth: CGFloat(6.5 + mic * 5.0)
                    )
                    .blur(radius: 4)
                    .opacity(0.66 + mic * 0.24)

                // Crisp hairline Apple Intelligence HDR edge core
                RoundedRectangle(cornerRadius: cornerR, style: .continuous)
                    .stroke(
                        AngularGradient(colors: palette, center: .center, angle: angle),
                        lineWidth: 2.2
                    )
                    .opacity(0.82)
            }
            .ignoresSafeArea()
            .allowsHitTesting(false)
        }
    }
}

// MARK: - ONE Unified Floating Apple Intelligence Siri Window Controller

@MainActor
final class JarvisUnifiedIslandController: ObservableObject {
    static let shared = JarvisUnifiedIslandController()

    @Published var isVisible: Bool = false
    @Published var showKeyboardInput: Bool = false {
        didSet { updatePanelGeometry(animated: true) }
    }
    @Published var showContextualDrawer: Bool = false {
        didSet { updatePanelGeometry(animated: true) }
    }
    @Published var showPowerConsole: Bool = false {
        didSet { updatePanelGeometry(animated: true) }
    }
    @Published var commandInput: String = ""
    @Published var liveRuntimePhase: JarvisIslandPhase = .idle
    @Published var liveTargetApp: String = ""
    @Published var liveRuntimeDetail: String = ""

    private var panel: NSPanel? = nil
    private var appStateRef: JarvisAppState? = nil
    private var autoHideWork: DispatchWorkItem? = nil

    private init() {
        bindRealRuntimeEvents()
    }

    /// Binds the Dynamic Island directly to real JarvisDesktopControlRuntime & CognitiveIntelligenceCore events (zero fake timers).
    func bindRealRuntimeEvents() {
        JarvisDesktopControlRuntime.shared.onRuntimeEvent = { [weak self] ev in
            Task { @MainActor in
                guard let self else { return }
                self.liveTargetApp = ev.targetApp
                self.liveRuntimeDetail = ev.detail
                switch ev.phase {
                case .idle: self.liveRuntimePhase = .idle
                case .observing: self.liveRuntimePhase = .observing
                case .understanding: self.liveRuntimePhase = .understanding
                case .targeting: self.liveRuntimePhase = .planning
                case .executing: self.liveRuntimePhase = .executing
                case .verifying: self.liveRuntimePhase = .verifying
                case .completed: self.liveRuntimePhase = .completed
                case .blocked: self.liveRuntimePhase = .blocked
                case .failed: self.liveRuntimePhase = .failed
                }
            }
        }
        CognitiveIntelligenceCore.shared.onCognitiveStageChanged = { [weak self] stage, detail in
            Task { @MainActor in
                guard let self else { return }
                self.liveRuntimeDetail = detail
                switch stage {
                case .perceive, .observe: self.liveRuntimePhase = .observing
                case .understand, .contextualize: self.liveRuntimePhase = .understanding
                case .research: self.liveRuntimePhase = .researching
                case .plan: self.liveRuntimePhase = .planning
                case .execute: self.liveRuntimePhase = .executing
                case .verify: self.liveRuntimePhase = .verifying
                case .reflect, .learn, .improve: self.liveRuntimePhase = .learning
                }
            }
        }
        FullDuplexVoiceAgent.shared.onPhaseChanged = { [weak self] turnState in
            Task { @MainActor in
                guard let self else { return }
                self.liveRuntimeDetail = turnState.statusNote
                switch turnState.phase {
                case .idle: self.liveRuntimePhase = .idle
                case .listening: self.liveRuntimePhase = .listening
                case .preparing: self.liveRuntimePhase = .planning
                case .executing: self.liveRuntimePhase = .executing
                case .speaking: self.liveRuntimePhase = .speaking
                case .interrupted: self.liveRuntimePhase = .interrupted
                }
            }
        }
    }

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
                contentRect: NSRect(x: 0, y: 0, width: 444, height: 100),
                styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView],
                backing: .buffered,
                defer: false
            )
            p.isFloatingPanel = true
            p.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.statusWindow)) + 1)
            p.backgroundColor = .clear
            p.isOpaque = false
            p.hasShadow = false
            p.isMovableByWindowBackground = false
            p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            let root = JarvisUnifiedIslandView(
                island: self,
                voice: JarvisDualVoicePipeline.shared,
                hub: EarthOneAIHubStore.shared,
                wake: JarvisAlwaysOnWakeEngine.shared,
                state: appStateRef ?? JarvisAppState.shared
            )
            p.contentView = NSHostingView(rootView: root)
            panel = p
        }

        isVisible = true
        // Phase 8.1: Siri full-screen edge glow retired; native macOS cursor is JARVIS's primary visual embodiment.
        AppleIntelligenceScreenGlowController.shared.hide()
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
        AppleIntelligenceScreenGlowController.shared.hide()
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
        let targetWidth: CGFloat = showPowerConsole ? 836 : 464
        var targetHeight: CGFloat = 100
        if showContextualDrawer && !showPowerConsole { targetHeight += 116 }
        if hasActionBanner { targetHeight += 54 }
        if showPowerConsole { targetHeight += 488 }

        let vf = screen.visibleFrame
        // Authentic macOS Apple Intelligence Siri placement: sleek top-right under menu bar (centers cleanly when expanded)
        let x: CGFloat = showPowerConsole
            ? (vf.midX - targetWidth / 2)
            : (vf.maxX - targetWidth - 10)
        let y = vf.maxY - targetHeight - 6
        let rect = NSRect(x: x, y: y, width: targetWidth, height: targetHeight)
        p.setFrame(rect, display: true, animate: animated)
    }

    func submitTextCommand() {
        let cmd = commandInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cmd.isEmpty else { return }
        commandInput = ""
        showKeyboardInput = false
        JarvisDualVoicePipeline.shared.sendTextToDuplexOrBrain(cmd)
    }
}

// MARK: - Authentic 60fps Apple Intelligence Siri Fluid Glass Orb (Pure Luminous Glass — Zero Cartoon!)

struct AppleIntelligenceSiriOrbView: View {
    let phase: JarvisIslandPhase
    let micLevel: Float
    let isRunning: Bool
    let style: String // "aurora" | "ocean" | "sunset"

    var body: some View {
        let isActiveAnim = isRunning || phase == .acting || phase == .thinking || phase == .speaking || phase == .listening
        TimelineView(.animation(minimumInterval: isActiveAnim ? (1.0 / 24.0) : (1.0 / 8.0))) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            let mic = Double(min(1.0, max(0.0, micLevel)))
            let speed: Double = (isRunning || phase == .acting || phase == .thinking) ? 2.4 : (phase == .speaking ? 1.85 : 1.0)
            let phaseT = t * speed
            let pulse = 1.0 + mic * 0.14 + sin(phaseT * 2.1) * 0.03
            let colors = AppleIntelligencePalette.colors(for: style)

            ZStack {
                // Soft outer refractive aura
                Circle()
                    .fill(
                        AngularGradient(colors: colors, center: .center, angle: .degrees((phaseT * 52).truncatingRemainder(dividingBy: 360)))
                    )
                    .frame(width: 34, height: 34)
                    .blur(radius: 6 + CGFloat(mic * 5))
                    .opacity(0.62 + mic * 0.34)

                // Deep refractive crystal sphere core
                ZStack {
                    Circle()
                        .fill(
                            RadialGradient(
                                colors: [Color(red: 0.12, green: 0.09, blue: 0.24), Color(red: 0.03, green: 0.03, blue: 0.08)],
                                center: .center,
                                startRadius: 1,
                                endRadius: 18
                            )
                        )

                    // 4 Overlapping Translucent Swirling Siri Energy Petals (Screen Blend)
                    ForEach(0..<4, id: \.self) { idx in
                        let offsetAngle = Double(idx) * 90.0 + phaseT * (idx % 2 == 0 ? 74.0 : -58.0)
                        let w: CGFloat = 24 + CGFloat(mic * 6.0)
                        let h: CGFloat = 13 + CGFloat(sin(phaseT * 2.6 + Double(idx)) * 3.0 + mic * 4.5)
                        Ellipse()
                            .fill(
                                LinearGradient(
                                    colors: [
                                        colors[idx % max(1, colors.count - 1)].opacity(0.92),
                                        colors[(idx + 2) % max(1, colors.count - 1)].opacity(0.55)
                                    ],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                            )
                            .frame(width: w, height: h)
                            .blur(radius: 2.2)
                            .rotationEffect(.degrees(offsetAngle))
                            .blendMode(.screen)
                    }

                    // Luminous center plasma spark
                    Circle()
                        .fill(
                            RadialGradient(
                                colors: [Color.white.opacity(0.92), colors[1].opacity(0.45), Color.clear],
                                center: .center,
                                startRadius: 0.5,
                                endRadius: 9 + CGFloat(mic * 4)
                            )
                        )
                        .frame(width: 18, height: 18)
                        .blendMode(.plusLighter)

                    // Top-left crisp Apple Liquid Glass specular reflection arc
                    Circle()
                        .stroke(
                            LinearGradient(
                                colors: [Color.white.opacity(0.88), Color.white.opacity(0.18), Color.clear],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            ),
                            lineWidth: 1.2
                        )
                }
                .frame(width: 34, height: 34)
                .clipShape(Circle())
                .scaleEffect(pulse)
            }
        }
        .frame(width: 40, height: 40)
    }
}

// MARK: - Unified macOS Apple Intelligence Siri Floating Liquid Glass Pill View

struct JarvisUnifiedIslandView: View {
    @ObservedObject var island: JarvisUnifiedIslandController
    @ObservedObject var voice: JarvisDualVoicePipeline
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject var wake: JarvisAlwaysOnWakeEngine
    @ObservedObject var state: JarvisAppState
    @ObservedObject private var music = JarvisMusicEngine.shared
    @ObservedObject private var governance = ExecutionGovernanceEngine.shared

    /// Real-time 12-state resolution from actual runtime, desktop controller, music engine, and voice pipeline.
    private var resolvedAdaptivePhase: JarvisIslandPhase {
        if governance.emergencyStopActive { return .error }
        if island.liveRuntimePhase == .observing || island.liveRuntimePhase == .verifying || island.liveRuntimePhase == .planning || island.liveRuntimePhase == .executing {
            return island.liveRuntimePhase
        }
        if hub.jarvisIsRunning { return .executing }
        if voice.phase == .speaking { return .speaking }
        if voice.phase == .listening { return .listening }
        if voice.phase == .thinking || voice.phase == .understanding { return voice.phase }
        if music.isPlaying && music.currentTrack != nil { return .music }
        if island.liveRuntimePhase == .error { return .error }
        if island.liveRuntimePhase == .completed || voice.phase == .done || voice.phase == .completed { return .completed }
        return .idle
    }

    private var crispSingleLine: String {
        if governance.emergencyStopActive {
            return "紧急制动已生效 · 点击展开恢复"
        }
        if wake.wakeState == .permissionNeeded {
            return "需要麦克风与语音识别权限"
        }
        if !island.liveRuntimeDetail.isEmpty && (resolvedAdaptivePhase == .observing || resolvedAdaptivePhase == .verifying || resolvedAdaptivePhase == .executing) {
            return island.liveRuntimeDetail
        }
        if hub.jarvisIsRunning {
            let s = hub.jarvisStatusLine.trimmingCharacters(in: .whitespacesAndNewlines)
            return s.isEmpty ? "正在为你操控 Mac…" : s
        }
        if resolvedAdaptivePhase == .music, let track = music.currentTrack {
            return "\(track.title)\(track.artist.isEmpty ? "" : " · \(track.artist)")"
        }
        if !wake.liveHeardText.isEmpty && (voice.phase == .listening || voice.isUsingLocalFallbackVoice) {
            return wake.liveHeardText
        }
        if !voice.headline.isEmpty && voice.headline != "我在" {
            return voice.headline
        }
        return "向贾维斯提问或直接说话…"
    }

    var body: some View {
        let p = EarthOneAppStore.shared.palette
        let activePhase = resolvedAdaptivePhase
        let isPausedState = (JarvisUnifiedDispatcher.shared.activeState == .paused)
        let statusIcon: String = {
            switch activePhase {
            case .executing, .acting, .observing: return "cursorarrow.motionlines"
            case .listening: return "waveform"
            case .speaking: return "speaker.wave.2.fill"
            case .music: return "music.note"
            case .researching: return "magnifyingglass"
            case .paused: return "pause.circle.fill"
            case .blocked, .interrupted: return "hand.raised.fill"
            case .failed, .error: return "exclamationmark.triangle.fill"
            case .completed, .done: return "checkmark.circle.fill"
            default: return "cursorarrow"
            }
        }()

        VStack(spacing: 10) {
            // 1. Phase 8.1 Compact Operational Status Surface (Siri Orb & 60fps Rainbow Glow Retired!)
            HStack(spacing: 10) {
                // Left: Crisp Native Cursor / Operational State Indicator (Tap to listen or interrupt speech)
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
                    ZStack {
                        Circle()
                            .fill(activePhase.badgeColor.opacity(0.18))
                            .frame(width: 28, height: 28)
                        Image(systemName: statusIcon)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(activePhase.badgeColor)
                    }
                }
                .buttonStyle(.plain)
                .help("原生光标控制状态 · 点击听音或打断播报")

                // Center: Current Task / Application / Operational Status OR Inline Command Input
                if island.showKeyboardInput {
                    TextField("输入指令给贾维斯，回车执行…", text: $island.commandInput)
                        .textFieldStyle(.plain)
                        .font(.system(size: 13.5, weight: .regular))
                        .foregroundStyle(.white)
                        .onSubmit { island.submitTextCommand() }
                } else if wake.wakeState == .permissionNeeded {
                    HStack(spacing: 8) {
                        Text("需要麦克风/语音权限")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(.white.opacity(0.92))
                        Button("去授权") {
                            if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") {
                                NSWorkspace.shared.open(url)
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.mini)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(crispSingleLine)
                            .font(.system(size: 13.5, weight: .medium))
                            .foregroundStyle(
                                (crispSingleLine == "向贾维斯提问或直接说话…")
                                ? Color.white.opacity(0.64)
                                : Color.white.opacity(0.96)
                            )
                            .lineLimit(1)
                            .truncationMode(.tail)
                        if !island.liveTargetApp.isEmpty {
                            Text("目标应用：\(island.liveTargetApp)")
                                .font(.system(size: 10, weight: .regular))
                                .foregroundStyle(.white.opacity(0.55))
                                .lineLimit(1)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }

                // Right: Real Runtime State Badge + Operational Controls (Pause / Resume / Stop / Take Control)
                HStack(spacing: 4) {
                    Button {
                        island.showContextualDrawer.toggle()
                    } label: {
                        HStack(spacing: 4) {
                            Circle()
                                .fill(activePhase.badgeColor)
                                .frame(width: 6, height: 6)
                            Text(activePhase.displayBadge)
                                .font(.system(size: 10.5, weight: .semibold))
                                .foregroundStyle(.white.opacity(0.92))
                        }
                        .padding(.horizontal, 7)
                        .padding(.vertical, 4)
                        .background(Color.white.opacity(0.10), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .help("展开实时状态与控制抽屉")

                    if hub.jarvisIsRunning || isPausedState {
                        islandIconButton(isPausedState ? "play.fill" : "pause.fill", tint: Color(red: 0.95, green: 0.78, blue: 0.35), help: isPausedState ? "继续任务" : "暂停任务") {
                            if isPausedState {
                                JarvisUnifiedDispatcher.shared.resumeActiveTask()
                            } else {
                                JarvisUnifiedDispatcher.shared.pauseActiveTask()
                            }
                        }
                        islandIconButton("hand.raised.fill", tint: Color(red: 1.0, green: 0.62, blue: 0.22), help: "人工接管并释放鼠标键盘控制") {
                            NativeCursorIntelligenceEngine.shared.releaseHeldInputStates()
                            AgentRuntime.shared.triggerUserTakeover()
                            JarvisUnifiedDispatcher.shared.cancelActiveTask(reason: "用户接管控制")
                        }
                        islandIconButton("stop.fill", tint: Color(red: 1.0, green: 0.42, blue: 0.44), help: "停止并取消任务") {
                            NativeCursorIntelligenceEngine.shared.releaseHeldInputStates()
                            JarvisUnifiedDispatcher.shared.cancelActiveTask(reason: "状态栏停止")
                        }
                    }
                    if island.showKeyboardInput && !island.commandInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        Button {
                            island.submitTextCommand()
                        } label: {
                            Image(systemName: "arrow.up")
                                .font(.system(size: 11, weight: .bold))
                                .foregroundStyle(.black)
                                .frame(width: 24, height: 24)
                                .background(Color.white.opacity(0.94), in: Circle())
                        }
                        .buttonStyle(.plain)
                    } else {
                        islandIconButton("keyboard", tint: island.showKeyboardInput ? .white : .white.opacity(0.72), help: "键入指令") {
                            island.showKeyboardInput.toggle()
                            if island.showKeyboardInput { NSApp.activate(ignoringOtherApps: true) }
                        }
                    }
                    islandIconButton("ellipsis", tint: island.showPowerConsole ? .white : .white.opacity(0.72), help: "展开统一控制台") {
                        island.showPowerConsole.toggle()
                        if island.showPowerConsole { NSApp.activate(ignoringOtherApps: true) }
                    }
                    islandIconButton("xmark", tint: .white.opacity(0.54), help: "收起状态栏") {
                        island.hide()
                    }
                }
            }
            .padding(.leading, 10)
            .padding(.trailing, 12)
            .frame(height: 52)
            .background(
                ZStack {
                    EarthOneVibrancyView(material: .hudWindow, blendingMode: .behindWindow, emphasized: false)
                    Color(red: 0.08, green: 0.09, blue: 0.11).opacity(0.84)
                }
                .clipShape(Capsule())
            )
            .overlay(
                Capsule()
                    .stroke(Color.white.opacity(0.16), lineWidth: 1.0)
                    .allowsHitTesting(false)
            )
            .shadow(color: Color.black.opacity(0.26), radius: 12, y: 5)
            .padding(.horizontal, 16)
            .padding(.top, 14)

            // 1.5 Phase 6D Contextual Adaptive Drawer (Music / Autonomous Task / Voice — driven by real runtime state)
            if island.showContextualDrawer && !island.showPowerConsole {
                contextualAdaptiveDrawer
            }

            // 2. Optional Compact High-Risk Confirm / Takeover Pill (ONLY when needed)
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
                .frame(height: 40)
                .background(Color.black.opacity(0.84), in: Capsule())
                .overlay(Capsule().stroke(Color.orange.opacity(0.55), lineWidth: 1))
                .padding(.horizontal, 16)
            } else if let takeover = hub.jarvisTakeoverMessage, let tid = hub.jarvisActiveTaskId {
                HStack(spacing: 8) {
                    Image(systemName: "person.fill.checkmark").foregroundStyle(.cyan)
                    Text(takeover).font(.system(size: 12)).foregroundStyle(.white).lineLimit(1)
                    Spacer()
                    Button("已处理，继续") { Task { await hub.resumeJarvisTask(taskId: tid) } }
                        .buttonStyle(.borderedProminent).controlSize(.mini)
                }
                .padding(.horizontal, 14)
                .frame(height: 40)
                .background(Color.black.opacity(0.84), in: Capsule())
                .overlay(Capsule().stroke(Color.cyan.opacity(0.55), lineWidth: 1))
                .padding(.horizontal, 16)
            }

            // 3. Optional Expandable Full Power Console (ONLY when ••• toggled)
            if island.showPowerConsole {
                VStack(spacing: 0) {
                    // Phase 8.1 Native Cursor Operational Control + Voice Strip (Siri Glow Theme Picker Retired!)
                    HStack(spacing: 10) {
                        Label("原生光标操控", systemImage: "cursorarrow.motionlines")
                            .font(.system(size: 11.5, weight: .semibold))
                        Button("暂停") { JarvisUnifiedDispatcher.shared.pauseActiveTask() }
                            .buttonStyle(.bordered).controlSize(.mini)
                        Button("恢复") { JarvisUnifiedDispatcher.shared.resumeActiveTask() }
                            .buttonStyle(.bordered).controlSize(.mini)
                        Button("人工接管") {
                            NativeCursorIntelligenceEngine.shared.releaseHeldInputStates()
                            AgentRuntime.shared.triggerUserTakeover()
                        }
                        .buttonStyle(.bordered).controlSize(.mini)
                        Toggle("语音播报", isOn: $voice.voiceReplyEnabled)
                            .font(.system(size: 11.5))
                        Picker("音色", selection: $voice.selectedVoice) {
                            ForEach(JarvisDualVoicePipeline.voices, id: \.id) { v in
                                Text(v.label).tag(v.id)
                            }
                        }
                        .frame(width: 132)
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
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(p.border, lineWidth: 1))
                .shadow(color: Color.black.opacity(0.32), radius: 22, y: 10)
                .padding(.horizontal, 12)
            }
        }
        .padding(.bottom, 12)
        .onChange(of: hub.jarvisPendingConfirmText) { _, _ in island.updatePanelGeometry(animated: true) }
        .onChange(of: hub.jarvisTakeoverMessage) { _, _ in island.updatePanelGeometry(animated: true) }
    }

    @ViewBuilder
    private var contextualAdaptiveDrawer: some View {
        VStack(alignment: .leading, spacing: 8) {
            if resolvedAdaptivePhase == .music || music.currentTrack != nil {
                HStack(spacing: 10) {
                    Image(systemName: "waveform.circle.fill")
                        .font(.system(size: 20))
                        .foregroundStyle(Color(red: 1.0, green: 0.73, blue: 0.44))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(music.currentTrack?.title ?? "未播放曲目")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        Text(music.activeLyricLine.isEmpty ? (music.currentTrack?.artist ?? "原生音乐引擎") : music.activeLyricLine)
                            .font(.system(size: 11))
                            .foregroundStyle(.white.opacity(0.72))
                            .lineLimit(1)
                    }
                    Spacer()
                    islandIconButton("backward.fill", tint: .white.opacity(0.85), help: "上一首") { music.previousTrack() }
                    islandIconButton(music.isPlaying ? "pause.fill" : "play.fill", tint: .white, help: "播放/暂停") { music.togglePlayPause() }
                    islandIconButton("forward.fill", tint: .white.opacity(0.85), help: "下一首") { music.nextTrack() }
                }
                HStack(spacing: 8) {
                    Text(music.isUsingLocalLosslessCore ? "AVAudioEngine · 10段EQ" : "系统音乐控制")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(.white.opacity(0.65))
                    Spacer()
                    Text("EQ: \(music.eqPreset.rawValue)")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(.cyan.opacity(0.85))
                }
            } else if hub.jarvisIsRunning || !island.liveTargetApp.isEmpty {
                HStack(spacing: 8) {
                    Circle().fill(resolvedAdaptivePhase.badgeColor).frame(width: 8, height: 8)
                    Text("阶段：\(resolvedAdaptivePhase.displayBadge)\(island.liveTargetApp.isEmpty ? "" : " · 目标：\(island.liveTargetApp)")")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                    Spacer()
                    Button("暂停") { JarvisUnifiedDispatcher.shared.pauseActiveTask() }
                        .buttonStyle(.bordered).controlSize(.mini)
                    Button("急停") { JarvisUnifiedDispatcher.shared.triggerEmergencyStop(reason: "灵动岛急停", source: "DynamicIsland") }
                        .buttonStyle(.borderedProminent).tint(.red).controlSize(.mini)
                }
                Text(island.liveRuntimeDetail.isEmpty ? hub.jarvisStatusLine : island.liveRuntimeDetail)
                    .font(.system(size: 11))
                    .foregroundStyle(.white.opacity(0.76))
                    .lineLimit(2)
            } else {
                HStack(spacing: 8) {
                    Image(systemName: "mic.fill").foregroundStyle(.cyan)
                    Text("语音管线：\(voice.pipelineBadge) · 治理等级：\(governance.autonomyLevel.rawValue)")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.white.opacity(0.88))
                        .lineLimit(1)
                    Spacer()
                    Button(governance.emergencyStopActive ? "解除急停" : "全能台") {
                        if governance.emergencyStopActive {
                            JarvisUnifiedDispatcher.shared.resumeFromEmergencyStop(authorizedBy: "DynamicIsland")
                        } else {
                            island.showPowerConsole = true
                        }
                    }
                    .buttonStyle(.bordered).controlSize(.mini)
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Color(red: 0.08, green: 0.08, blue: 0.12).opacity(0.90), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Color.white.opacity(0.14), lineWidth: 1))
        .padding(.horizontal, 16)
    }

    private func islandIconButton(_ symbol: String, tint: Color, help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 24, height: 24)
                .background(Color.white.opacity(0.08), in: Circle())
        }
        .buttonStyle(.plain)
        .help(help)
    }
}
