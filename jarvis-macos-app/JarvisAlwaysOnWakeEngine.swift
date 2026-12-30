import Foundation
import SwiftUI
import AppKit
import AVFoundation

/// Unified microphone ownership arbiter preventing AVAudioEngine contention across Wake, Duplex, Tutor, and Interpreter.
final class JarvisAudioSessionArbiter: @unchecked Sendable {
    static let shared = JarvisAudioSessionArbiter()

    private let lock = NSLock()
    private var activeOwner: String? = nil
    private var revokeHandler: (() -> Void)? = nil

    private init() {}

    func claimMicrophone(owner: String, onRevoke: @escaping () -> Void) {
        var previousRevoke: (() -> Void)? = nil
        lock.lock()
        if let prev = activeOwner, prev != owner {
            previousRevoke = revokeHandler
        }
        activeOwner = owner
        revokeHandler = onRevoke
        lock.unlock()
        previousRevoke?()
    }

    func releaseMicrophone(owner: String) {
        lock.lock()
        if activeOwner == owner {
            activeOwner = nil
            revokeHandler = nil
        }
        lock.unlock()
    }
}


import Speech
import ONEJarvisCore

// MARK: - Notification Extensions for Always-On Wake & Draw Dispatch

extension Notification.Name {
    static let earthOneAIHubDraw = Notification.Name("earthOneAIHubDraw")
    static let earthOneSwitchMainTab = Notification.Name("earthOneSwitchMainTab")
}

// MARK: - Canonical Wake-Word & Instant Command Matcher (Parity with wakeWordEngine.ts & instantCommandRouter.ts)

struct JarvisWakeMatch {
    let wakePhrase: String
    let trailingCommand: String
}

enum JarvisWakeMatcher {
    private static let wakePatterns: [String] = [
        "(?:嘿|嗨|喂|你好|您好|hey|hi|ok|okay)?\\s*(贾维斯|嘉维斯|加维斯|假维斯|乔威斯|乔维斯|贾卫斯|贾伟斯|加维|家维|嘉威|找一次|加V4|小贾|j\\.?a\\.?r\\.?v\\.?i\\.?s\\.?)",
        "(?:你好|嘿|嗨|喂)?\\s*(独一|读一|都一|杜一|小独)",
        "(?:hey|hi|ok|hello|你好|嘿)\\s*(one|万)\\b"
    ]

    private static let sleepPattern =
        "^(?:好了|行了|可以了|先这样|先退下|退下吧?|休眠吧?|待命吧?|去待命|闭嘴|安静|不用了|没事了|谢谢(?:你)?(?:贾维斯)?|再见(?:贾维斯)?|拜拜(?:贾维斯)?|standby|go to sleep|sleep jarvis|goodbye jarvis|bye jarvis)[。！？!.,\\s]*$"

    static func matchWake(_ raw: String) -> JarvisWakeMatch? {
        let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean.count >= 2 else { return nil }
        let ns = clean as NSString
        let fullRange = NSRange(location: 0, length: ns.length)

        for pat in wakePatterns {
            guard let regex = try? NSRegularExpression(pattern: pat, options: [.caseInsensitive]) else { continue }
            guard let m = regex.firstMatch(in: clean, options: [], range: fullRange) else { continue }
            let phrase = m.numberOfRanges > 1 ? ns.substring(with: m.range(at: 1)) : ns.substring(with: m.range)
            let afterIdx = m.range.location + m.range.length
            var trailing = ""
            if afterIdx < ns.length {
                trailing = ns.substring(from: afterIdx)
                    .trimmingCharacters(in: CharacterSet(charactersIn: " \t\n,，。.:：!！?？、~～-"))
            }
            return JarvisWakeMatch(wakePhrase: phrase, trailingCommand: trailing)
        }
        return nil
    }

    static func isSleepPhrase(_ raw: String) -> Bool {
        let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, clean.count <= 28 else { return false }
        return clean.range(of: sleepPattern, options: [.regularExpression, .caseInsensitive]) != nil
    }

    static func isDrawingIntent(_ raw: String) -> Bool {
        let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return false }
        if clean.lowercased().hasPrefix("/draw") || clean.hasPrefix("/画图") || clean.hasPrefix("/绘图") { return true }
        let pat = "(画一只|画一幅|画一张|画幅|画张|画个|画一个|帮我画|给我画|请画|画一下|绘制|生成图片|生成一张图|生成一幅|生成海报|生成壁纸|生成封面|文生图|图生图|设计一张海报|做张壁纸|draw\\s+a|generate\\s+.*image)"
        return clean.range(of: pat, options: [.regularExpression, .caseInsensitive]) != nil
    }

    static func isScreenVisionIntent(_ raw: String) -> Bool {
        let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let pat = "(看.*屏幕|屏幕.*(?:是什么|在干嘛|什么页面|内容)|我现在在哪个页面|当前在哪个应用|你看到我屏幕|分析.*屏幕|帮我看看这个页面)"
        return clean.range(of: pat, options: [.regularExpression, .caseInsensitive]) != nil
    }

    struct WeChatSendIntent {
        let contact: String
        let message: String
        let autoSend: Bool
    }

    /// Matches natural Chinese WeChat commands like:
    /// "打开微信给我老婆发个你好", "给微信给老婆发消息", "给老婆发微信说我晚上回去", "微信告诉妈妈我到了", "打开微信给老婆发消息"
    static func matchWeChatSendIntent(_ raw: String) -> WeChatSendIntent? {
        let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return nil }
        // Never hijack inquiry/debugging questions ("为什么发不了微信...")
        if clean.range(of: "(为什么|为何|怎么回事|做不到|发不了|查.*代码|审查)", options: .regularExpression) != nil {
            return nil
        }
        // Normalize noisy double-preposition phrasing like "给微信给老婆发消息" -> "微信给老婆发消息"
        let normalized = clean
            .replacingOccurrences(of: "^(?:帮我|给我|请)?(?:打开|去|在|用|给|让|叫)?(?:我的)?(?:微信|wechat)(?:里面|里|上)?(?:然后|并|再)?", with: "微信", options: [.regularExpression, .caseInsensitive])
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let patterns: [String] = [
            "^微信(?:给|向|对)(?:我的|我)?([^\\s，,。！？:：]{1,14}?)(?:发(?:一?[条个份])?(?:微信|信息|消息)(?:一下)?|告诉(?:她|他)?)(?:说|内容是|发|[:：])?(.*)$",
            "^微信(?:给|向|对)(?:我的|我)?([^\\s，,。！？:：]{1,12}?)(?:发(?:一个|一条|个|条)|说)(.*)$",
            "(?:给|向|对)(?:我的|我)?([^\\s，,。！？:：]{1,14}?)(?:发(?:一?[条个份])?(?:微信|信息|消息)(?:一下)?|告诉(?:她|他)?)(?:说|内容是|发|[:：])?(.*)$",
            "(?:发(?:一?[条个])?(?:微信|消息)|微信(?:消息|通知))(?:给|发给)(?:我的|我)?([^\\s，,。！？:：]{1,14}?)(?:说|内容是|[:：])(.*)$"
        ]
        let candidateStrings = [normalized, clean]
        for target in candidateStrings {
            let ns = target as NSString
            let range = NSRange(location: 0, length: ns.length)
            for pat in patterns {
                guard let rx = try? NSRegularExpression(pattern: pat, options: [.caseInsensitive]),
                      let m = rx.firstMatch(in: target, options: [], range: range),
                      m.numberOfRanges >= 3 else { continue }
                var contact = ns.substring(with: m.range(at: 1)).trimmingCharacters(in: .whitespacesAndNewlines)
                contact = contact.replacingOccurrences(of: "^(?:微信|wechat)?(?:给|向|对)?(?:我的|我)?", with: "", options: [.regularExpression, .caseInsensitive])
                contact = contact.replacingOccurrences(of: "(?:发个|发条|发一下|发消息|发微信)$", with: "", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
                var msg = ns.substring(with: m.range(at: 2))
                    .trimmingCharacters(in: CharacterSet(charactersIn: " \t\n,，。！？:："))
                msg = msg.replacingOccurrences(of: "^(?:说|内容是|发|[:：])\\s*", with: "", options: .regularExpression)
                    .trimmingCharacters(in: CharacterSet(charactersIn: " \t\n,，。！？:："))
                if msg == "一下" || msg == "吧" || msg == "啊" { msg = "" }
                if !contact.isEmpty && contact != "微信" && !contact.contains("微信给")
                    && (clean.contains("微信") || clean.lowercased().contains("wechat") || clean.contains("发消息") || clean.contains("发个")) {
                    return WeChatSendIntent(contact: contact, message: msg, autoSend: !msg.isEmpty)
                }
            }
        }
        return nil
    }

    static func isComputerUseIntent(_ raw: String) -> Bool {
        let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let pat = "(帮我在电脑|操作电脑|操控电脑|帮我发微信|给.*发微信|给.*发消息|打开网页并|自动操作|点击屏幕|帮我填表|帮我下单|帮我查机票|截屏并|看下屏幕|看看我屏幕)"
        return clean.range(of: pat, options: [.regularExpression, .caseInsensitive]) != nil
    }
}

// MARK: - Always-On macOS Native Wake-Word Engine ("随时喊贾维斯")

/// Action voice feedback is controlled dynamically by `JarvisDualVoicePipeline.shared.voiceReplyEnabled` (default ON).
let kJarvisSilentActionOnly: Bool = false

enum JarvisWakeState: String {
    case off = "已关闭"
    case standby = "随时喊「贾维斯」"
    case awakeListening = "正在聆听指令…"
    case executing = "正在执行…"
    case permissionNeeded = "需麦克风/语音权限"
}

@MainActor
final class JarvisAlwaysOnWakeEngine: ObservableObject {
    static let shared = JarvisAlwaysOnWakeEngine()

    @Published var isEnabled: Bool {
        didSet {
            UserDefaults.standard.set(isEnabled, forKey: "jarvis_always_on_wake_enabled")
        }
    }
    @Published var wakeState: JarvisWakeState = .off
    @Published var isContinuousLiveMode: Bool = false
    @Published var liveHeardText: String = ""
    @Published var lastActionBadge: String = ""
    @Published var statusNote: String = ""

    private var audioEngine: AVAudioEngine?
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    private var rollingRestartTimer: Timer?
    private var commandSilenceTimer: Timer?
    private var voiceResumeTimer: Timer?
    private var lastTriggerTime: Date = .distantPast
    private var isRestarting: Bool = false
    private var isPausedForDuplex: Bool = false

    private init() {
        if UserDefaults.standard.object(forKey: "jarvis_always_on_wake_enabled") == nil {
            // Opt-in on fresh Macs so cold launch never stalls on hidden Speech/Mic TCC prompts
            self.isEnabled = false
            UserDefaults.standard.set(false, forKey: "jarvis_always_on_wake_enabled")
        } else {
            self.isEnabled = UserDefaults.standard.bool(forKey: "jarvis_always_on_wake_enabled")
        }
    }

    func bootstrapIfEnabled() {
        guard isEnabled else {
            wakeState = .off
            return
        }
        let speechAuth = SFSpeechRecognizer.authorizationStatus()
        let micAuth = AVCaptureDevice.authorizationStatus(for: .audio)
        if speechAuth == .authorized && micAuth == .authorized {
            self.wakeState = .standby
            self.statusNote = ""
            self.startRecognitionSession(forCommand: false)
        } else {
            self.wakeState = .permissionNeeded
            self.statusNote = "点击麦克风或灵动岛以授权语音识别与麦克风"
        }
    }

    func toggle() {
        if isEnabled {
            stopAlwaysOn()
        } else {
            isEnabled = true
            startAlwaysOn()
        }
    }

    func startAlwaysOn() {
        isEnabled = true
        guard Bundle.main.object(forInfoDictionaryKey: "NSSpeechRecognitionUsageDescription") != nil else {
            self.wakeState = .permissionNeeded
            self.statusNote = "当前运行环境缺少语音识别描述配置，请通过「EARTH ONE.app」打开"
            return
        }
        SFSpeechRecognizer.requestAuthorization { [weak self] authStatus in
            DispatchQueue.main.async {
                guard let self = self else { return }
                guard authStatus == .authorized else {
                    self.wakeState = .permissionNeeded
                    self.statusNote = "请在「系统设置 → 隐私与安全性 → 语音识别与麦克风」允许 EARTH ONE"
                    return
                }
                AVCaptureDevice.requestAccess(for: .audio) { granted in
                    DispatchQueue.main.async {
                        guard granted else {
                            self.wakeState = .permissionNeeded
                            self.statusNote = "请在「系统设置 → 隐私与安全性 → 麦克风」允许 EARTH ONE"
                            return
                        }
                        self.wakeState = .standby
                        self.statusNote = ""
                        self.startRecognitionSession(forCommand: false)
                    }
                }
            }
        }
    }

    func stopAlwaysOn() {
        isEnabled = false
        tearDownSession()
        wakeState = .off
        liveHeardText = ""
        JarvisFloatingWakeHUDController.shared.hide()
    }

    func pauseForDuplex() {
        isPausedForDuplex = true
        isContinuousLiveMode = false
        tearDownSession()
        if isEnabled { wakeState = .awakeListening }
    }

    func resumeAfterDuplex() {
        isPausedForDuplex = false
        isContinuousLiveMode = false
        liveHeardText = ""
        if isEnabled {
            wakeState = .standby
            scheduleResumeAfterVoice(delay: 0.45)
        } else {
            wakeState = .off
        }
    }

    func pauseForInteractiveSession() {
        pauseForDuplex()
    }

    func resumeAfterInteractiveSession() {
        resumeAfterDuplex()
    }

    func enterLocalAwakeListeningFromIsland() {
        isPausedForDuplex = false
        isContinuousLiveMode = true
        wakeState = .awakeListening
        liveHeardText = ""
        isEnabled = true

        // Always verify both Speech Recognition & Microphone permissions before tapping mic!
        let speechStatus = SFSpeechRecognizer.authorizationStatus()
        let micStatus = AVCaptureDevice.authorizationStatus(for: .audio)
        if speechStatus != .authorized || micStatus != .authorized {
            SFSpeechRecognizer.requestAuthorization { [weak self] authStatus in
                DispatchQueue.main.async {
                    guard let self else { return }
                    guard authStatus == .authorized else {
                        self.wakeState = .permissionNeeded
                        self.statusNote = "请在系统设置 → 隐私与安全性 → 语音识别 中允许 EARTH ONE"
                        JarvisDualVoicePipeline.shared.headline = "需授权语音识别权限（点击下方打开设置）"
                        return
                    }
                    AVCaptureDevice.requestAccess(for: .audio) { granted in
                        DispatchQueue.main.async {
                            guard granted else {
                                self.wakeState = .permissionNeeded
                                self.statusNote = "请在系统设置 → 隐私与安全性 → 麦克风 中允许 EARTH ONE"
                                JarvisDualVoicePipeline.shared.headline = "需授权麦克风权限（点击下方打开设置）"
                                return
                            }
                            self.statusNote = ""
                            self.wakeState = .awakeListening
                            self.startRecognitionSession(forCommand: true)
                        }
                    }
                }
            }
            return
        }

        statusNote = ""
        startRecognitionSession(forCommand: true)
    }

    func triggerManualWake() {
        JarvisMusicEngine.shared.duckForVoice()
        playWakeChime()
        JarvisUnifiedIslandController.shared.show(startVoice: true)
    }

    func dismissHUDAndResumeStandby() {
        commandSilenceTimer?.invalidate()
        isContinuousLiveMode = false
        isPausedForDuplex = false
        JarvisMusicEngine.shared.restoreAfterVoice()
        JarvisUnifiedIslandController.shared.hide()
        liveHeardText = ""
        if isEnabled {
            wakeState = .standby
            scheduleResumeAfterVoice(delay: 0.45)
        } else {
            wakeState = .off
        }
    }

    func continueLiveConversation(delay: TimeInterval = 0.55) {
        commandSilenceTimer?.invalidate()
        liveHeardText = ""
        guard isEnabled && isContinuousLiveMode else {
            dismissHUDAndResumeStandby()
            return
        }
        JarvisFloatingWakeHUDController.shared.show()
        wakeState = .awakeListening
        lastActionBadge = "继续说，我一直在线…"
        voiceResumeTimer?.invalidate()
        voiceResumeTimer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self = self, self.isEnabled, self.isContinuousLiveMode else { return }
                self.startRecognitionSession(forCommand: true)
            }
        }
    }

    private func tearDownSession() {
        JarvisAudioSessionArbiter.shared.releaseMicrophone(owner: "always-on-wake")
        rollingRestartTimer?.invalidate()
        rollingRestartTimer = nil
        commandSilenceTimer?.invalidate()
        commandSilenceTimer = nil
        voiceResumeTimer?.invalidate()
        voiceResumeTimer = nil

        if let engine = audioEngine {
            if engine.isRunning { engine.stop() }
            engine.inputNode.removeTap(onBus: 0)
        }
        recognitionRequest?.endAudio()
        recognitionTask?.cancel()
        audioEngine = nil
        recognitionRequest = nil
        recognitionTask = nil
    }

    private func scheduleResumeAfterVoice(delay: TimeInterval) {
        voiceResumeTimer?.invalidate()
        voiceResumeTimer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self = self, self.isEnabled else { return }
                if EarthOneHumanVoiceEngine.shared.isSpeaking || LibraryVoiceRecognizer.shared.isListening {
                    self.scheduleResumeAfterVoice(delay: 0.9)
                    return
                }
                if self.wakeState != .awakeListening {
                    self.wakeState = .standby
                }
                self.startRecognitionSession(forCommand: self.wakeState == .awakeListening)
            }
        }
    }

    private func startRecognitionSession(forCommand: Bool) {
        guard isEnabled, !isPausedForDuplex else { return }
        // Avoid microphone collision ONLY when TTS is actively speaking or cloud duplex is live
        if EarthOneHumanVoiceEngine.shared.isSpeaking || LibraryVoiceRecognizer.shared.isListening || JarvisDualVoicePipeline.shared.isDuplexConnected {
            tearDownSession()
            scheduleResumeAfterVoice(delay: 0.75)
            return
        }

        tearDownSession()

        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "zh-CN")), recognizer.isAvailable else {
            statusNote = "苹果语音识别引擎暂不可用"
            JarvisDualVoicePipeline.shared.headline = "语音识别引擎暂不可用"
            scheduleResumeAfterVoice(delay: 2.5)
            return
        }

        let engine = AVAudioEngine()
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        // CRITICAL FIX: Do NOT force requiresOnDeviceRecognition = true!
        // On macOS, supportsOnDeviceRecognition can return true even when offline zh-CN models fail silently.
        request.requiresOnDeviceRecognition = false

        let inputNode = engine.inputNode
        let format = inputNode.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            statusNote = "未检测到可用麦克风输入设备"
            JarvisDualVoicePipeline.shared.headline = "未检测到麦克风输入"
            scheduleResumeAfterVoice(delay: 2.0)
            return
        }

        JarvisAudioSessionArbiter.shared.claimMicrophone(owner: "always-on-wake") { [weak self] in
            Task { @MainActor in
                self?.tearDownSession()
            }
        }
        var lastLevelDispatchAt: Double = 0
        inputNode.removeTap(onBus: 0)
        inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            request.append(buffer)
            // Only publish micLevel during active command listening (never spam Main Thread in standby!)
            guard forCommand else { return }
            let now = CFAbsoluteTimeGetCurrent()
            guard now - lastLevelDispatchAt >= 0.10 else { return }
            lastLevelDispatchAt = now
            if let ch = buffer.floatChannelData?[0] {
                let n = Int(buffer.frameLength)
                var sum: Float = 0
                for i in 0..<n { sum += ch[i] * ch[i] }
                let rms = sqrt(sum / Float(max(1, n)))
                let level = min(1.0, rms * 18.0)
                DispatchQueue.main.async {
                    JarvisDualVoicePipeline.shared.micLevel = level
                }
            }
        }

        do {
            engine.prepare()
            try engine.start()
        } catch {
            statusNote = "麦克风启动失败：\(error.localizedDescription)"
            JarvisDualVoicePipeline.shared.headline = "麦克风启动失败，请检查权限"
            scheduleResumeAfterVoice(delay: 2.5)
            return
        }

        self.audioEngine = engine
        self.recognitionRequest = request
        self.wakeState = forCommand ? .awakeListening : .standby
        if forCommand {
            JarvisDualVoicePipeline.shared.phase = .listening
            JarvisDualVoicePipeline.shared.isUsingLocalFallbackVoice = true
            JarvisDualVoicePipeline.shared.pipelineBadge = "实时语音已开启"
            if JarvisDualVoicePipeline.shared.headline.isEmpty || JarvisDualVoicePipeline.shared.headline.contains("连接") {
                JarvisDualVoicePipeline.shared.headline = "我在听，请直接说…"
            }
        }

        // Rolling 42-second restart so Apple's 60-second speech cap is never hit
        rollingRestartTimer = Timer.scheduledTimer(withTimeInterval: 42.0, repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self = self, self.isEnabled else { return }
                if self.wakeState == .standby {
                    self.startRecognitionSession(forCommand: false)
                } else if self.wakeState == .awakeListening && self.isContinuousLiveMode {
                    self.startRecognitionSession(forCommand: true)
                }
            }
        }

        if forCommand {
            resetCommandSilenceTimer(seconds: 4.5)
        }

        recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
            Task { @MainActor in
                guard let self = self, self.isEnabled else { return }

                if let res = result {
                    let transcript = res.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
                    if self.wakeState == .standby {
                        self.handleStandbyTranscript(transcript, isFinal: res.isFinal)
                    } else if self.wakeState == .awakeListening {
                        self.handleCommandTranscript(transcript, isFinal: res.isFinal)
                    }
                }

                if error != nil || (result?.isFinal == true) {
                    let keepAliveCommand = (self.wakeState == .awakeListening && self.isContinuousLiveMode)
                    if (self.wakeState == .standby || keepAliveCommand) && !self.isRestarting {
                        self.isRestarting = true
                        let resumeAsCommand = keepAliveCommand
                        self.tearDownSession()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
                            self.isRestarting = false
                            guard self.isEnabled else { return }
                            if resumeAsCommand && self.isContinuousLiveMode {
                                self.startRecognitionSession(forCommand: true)
                            } else if !resumeAsCommand && self.wakeState == .standby {
                                self.startRecognitionSession(forCommand: false)
                            }
                        }
                    }
                }
            }
        }
    }

    private func handleStandbyTranscript(_ transcript: String, isFinal: Bool) {
        guard !transcript.isEmpty else { return }
        guard !JarvisDualVoicePipeline.shared.isLikelySelfEcho(transcript) else { return }
        guard Date().timeIntervalSince(lastTriggerTime) > 2.2 else { return }

        guard let hit = JarvisWakeMatcher.matchWake(transcript) else { return }

        // If user is mid-sentence right after wake word, wait briefly for more words or final result
        if !isFinal && !hit.trailingCommand.isEmpty && hit.trailingCommand.count < 5 {
            return
        }

        lastTriggerTime = Date()
        JarvisMusicEngine.shared.duckForVoice()
        playWakeChime()

        JarvisSpeculativeExecutor.shared.resetUtterance()
        if hit.trailingCommand.count >= 2 {
            // One-breath execution! Show ultra-minimal 1-line Island & execute immediately
            liveHeardText = hit.trailingCommand
            JarvisUnifiedIslandController.shared.show(startVoice: false, initialHeadline: hit.trailingCommand)
            executeSpokenCommand(hit.trailingCommand)
        } else {
            // Wake-only ("贾维斯") -> Open ONE minimal Dynamic Island & connect Full-Duplex Dual Voice Pipeline!
            liveHeardText = ""
            lastActionBadge = "我在"
            JarvisUnifiedIslandController.shared.show(startVoice: true, initialHeadline: "我在")
        }
    }

    private func handleCommandTranscript(_ transcript: String, isFinal: Bool) {
        guard !transcript.isEmpty else { return }
        // Block acoustic self-echo so Jarvis NEVER answers his own spoken reply!
        guard !JarvisDualVoicePipeline.shared.isLikelySelfEcho(transcript) else { return }
        if JarvisWakeMatcher.isSleepPhrase(transcript) {
            lastActionBadge = "好的，我先待命"
            dismissHUDAndResumeStandby()
            return
        }
        // Strip accidental repeated wake word at start
        let cleaned = JarvisWakeMatcher.matchWake(transcript)?.trailingCommand ?? transcript
        let effective = cleaned.isEmpty ? transcript : cleaned
        liveHeardText = effective
        // Mirror live recognized Chinese words immediately onto the J.A.R.V.I.S. character speech bubble!
        JarvisDualVoicePipeline.shared.phase = .listening
        JarvisDualVoicePipeline.shared.headline = String(effective.prefix(34))

        // Full-Duplex Voice PREPARING phase: understand & pre-warm read-only app metadata WHILE user speaks,
        // strictly guaranteeing ZERO premature side effects until turn completes!
        let prepState = FullDuplexVoiceAgent.shared.ingestPartialTranscript(effective)
        if !prepState.preparedTargets.isEmpty {
            lastActionBadge = "准备中: \(prepState.preparedTargets.first ?? "")"
        }

        if isFinal {
            let (_, _, authorized) = FullDuplexVoiceAgent.shared.finalizeTurn(finalText: effective, silenceDurationMs: 700)
            if authorized {
                executeSpokenCommand(effective)
            } else {
                lastActionBadge = "等待完整指令或确认…"
                resetCommandSilenceTimer(seconds: 1.5)
            }
        } else {
            resetCommandSilenceTimer(seconds: 1.25)
        }
    }

    private func resetCommandSilenceTimer(seconds: TimeInterval) {
        commandSilenceTimer?.invalidate()
        commandSilenceTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self = self, self.wakeState == .awakeListening else { return }
                let text = self.liveHeardText.trimmingCharacters(in: .whitespacesAndNewlines)
                if text.count >= 2 {
                    self.executeSpokenCommand(text)
                } else if self.isContinuousLiveMode {
                    self.lastActionBadge = "实时在线中，随时继续说…"
                    self.resetCommandSilenceTimer(seconds: 6.0)
                } else {
                    self.dismissHUDAndResumeStandby()
                }
            }
        }
    }

    func executeSpokenCommand(_ command: String) {
        let cmd = command.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cmd.isEmpty else {
            if isContinuousLiveMode { continueLiveConversation(delay: 0.35) } else { dismissHUDAndResumeStandby() }
            return
        }

        tearDownSession()
        wakeState = .executing
        liveHeardText = cmd

        // 0. Full-Mouse Visible WeChat Message Automation -> Routed through Canonical Unified Dispatcher
        if let wc = JarvisWakeMatcher.matchWeChatSendIntent(cmd) {
            lastActionBadge = wc.message.isEmpty ? "正在微信打开「\(wc.contact)」…" : "正在给「\(wc.contact)」发微信…"
            let receipt = JarvisUnifiedDispatcher.shared.submit(cmd, from: .wakeWord)
            lastActionBadge = receipt.summary
            if !kJarvisSilentActionOnly && !receipt.summary.isEmpty {
                JarvisDualVoicePipeline.shared.speakConciseReply(receipt.summary)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
                self.continueLiveConversation(delay: 0.55)
            }
            return
        }

        // 1. Sub-30ms Instant Local Mac & App Controls
        if handleInstantLocalCommand(cmd) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
                self.continueLiveConversation(delay: 0.45)
            }
            return
        }

        // 1.2 ChatGPT-Live-Grade Active Context Follow-Up (stays INSIDE YouTube/B站/Google/GitHub/Music, NEVER steals focus to AI Center!)
        let followUp = JarvisContextRouter.shared.tryHandleFollowUp(cmd)
        if followUp.0 {
            lastActionBadge = followUp.1
            if !followUp.2.isEmpty {
                if !kJarvisSilentActionOnly { EarthOneHumanVoiceEngine.shared.speak(text: followUp.2, languageCode: "zh-CN") }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
                self.continueLiveConversation(delay: 0.45)
            }
            return
        }

        // Bring EARTH ONE to front cleanly
        NSApp.activate(ignoringOtherApps: true)
        if let mainWin = NSApp.windows.first(where: { $0.title.contains("EARTH ONE") }) {
            mainWin.makeKeyAndOrderFront(nil)
        }

        // 1.5 Live Screen Vision Intent ("贾维斯，看看我屏幕" / "我现在在哪个页面")
        if JarvisWakeMatcher.isScreenVisionIntent(cmd) {
            lastActionBadge = "正在查看你的 Mac 屏幕…"
            NotificationCenter.default.post(name: .earthOneSwitchMainTab, object: nil, userInfo: ["tab": "aihub"])
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                EarthOneAIHubStore.shared.activeWorkspace = .chat
                EarthOneAIHubStore.shared.attachLiveScreenCapture()
                EarthOneAIHubStore.shared.triggerSendPrompt(cmd, forceVoiceReply: true)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.2) {
                self.continueLiveConversation(delay: 0.55)
            }
            return
        }

        // 2. AI Image Generation Intent ("画一只..." / "生成海报...")
        if JarvisWakeMatcher.isDrawingIntent(cmd) {
            lastActionBadge = "正在为你绘制画面…"
            NotificationCenter.default.post(name: .earthOneSwitchMainTab, object: nil, userInfo: ["tab": "aihub"])
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                NotificationCenter.default.post(name: .earthOneAIHubDraw, object: nil, userInfo: ["prompt": cmd])
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.2) {
                self.continueLiveConversation(delay: 0.55)
            }
            return
        }

        // 2.5 J.A.R.V.I.S. explicitly commanding AI Center -> Unified Dispatcher
        if cmd.lowercased().contains("ai中心") || cmd.lowercased().contains("ai 中心") {
            lastActionBadge = "贾维斯正在调度 AI 中心…"
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
                _ = JarvisUnifiedDispatcher.shared.submit(cmd, from: .wakeWord)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.2) {
                self.continueLiveConversation(delay: 0.55)
            }
            return
        }

        // 2.8 Direct Level-5 Local Mac Skills -> Unified Dispatcher (governed; speak ONLY verified outcome!)
        if case .directLocalMacAction(let title, _, _) = JarvisUniversalRouter.classify(cmd) {
            lastActionBadge = "正在执行：\(title)"
            JarvisDualVoicePipeline.shared.phase = .acting
            JarvisDualVoicePipeline.shared.headline = title
            let receipt = JarvisUnifiedDispatcher.shared.submit(cmd, from: .wakeWord) { [weak self] ok, verifiedSummary in
                guard let self else { return }
                self.lastActionBadge = verifiedSummary
                JarvisDualVoicePipeline.shared.headline = String(verifiedSummary.prefix(28))
                if !kJarvisSilentActionOnly && !verifiedSummary.isEmpty {
                    JarvisDualVoicePipeline.shared.speakConciseReply(verifiedSummary)
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) {
                    self.continueLiveConversation(delay: 0.45)
                }
            }
            if !receipt.accepted {
                lastActionBadge = receipt.summary
                JarvisDualVoicePipeline.shared.headline = String(receipt.summary.prefix(28))
                if !kJarvisSilentActionOnly && !receipt.summary.isEmpty {
                    JarvisDualVoicePipeline.shared.speakConciseReply(receipt.summary)
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) {
                    self.continueLiveConversation(delay: 0.45)
                }
            }
            return
        }

        // 3. Independent J.A.R.V.I.S. Full-Mac Autonomous Control -> Unified Dispatcher
        let actionKeywords = ["打开", "启动", "关闭", "退出", "搜索", "搜一下", "查一下", "发微信", "发消息", "发邮件", "新建", "创建", "播放", "暂停", "切歌", "音量", "静音", "截图", "截屏", "点击", "输入", "滚", "桌面", "文件", "备忘录", "浏览器", "微信", "音乐", "日历", "访达", "终端", "去", "帮我把", "给我把", "控制", "提醒", "整理", "倒计时", "锁屏", "暗黑", "浅色"]
        let isPureQA = cmd.contains("什么意思") || cmd.contains("为什么") || cmd.contains("介绍一下") || cmd.contains("解释一下") || cmd.contains("翻译")
        if JarvisWakeMatcher.isComputerUseIntent(cmd) || (!isPureQA && actionKeywords.contains(where: { cmd.contains($0) })) {
            lastActionBadge = "正在执行…"
            JarvisDualVoicePipeline.shared.phase = .acting
            JarvisDualVoicePipeline.shared.headline = String(cmd.prefix(26))
            let receipt = JarvisUnifiedDispatcher.shared.submit(cmd, from: .wakeWord)
            if !receipt.accepted {
                lastActionBadge = receipt.summary
                JarvisDualVoicePipeline.shared.headline = receipt.summary
            }
            return
        }

        // 4. Direct Conversational Reply right inside the Living J.A.R.V.I.S. Character Companion (zero window hijack!)
        lastActionBadge = "贾维斯正在思考…"
        JarvisDualVoicePipeline.shared.phase = .thinking
        JarvisDualVoicePipeline.shared.headline = "让我想想…"
        Task {
            let brand = EarthOneSovereignVault.shared.effectiveBrandName
            let sysPrompt = "你是用户的专属智能管家「贾维斯」（属于 \(brand)）。你正在通过桌面的悬浮人物伴侣和用户语音对话。请用自然、聪明、有温度、像真人管家一样的简短中文直接回答（控制在 1~3 句，最多 80 字，不要用 Markdown 符号）。"
            let replyText: String
            if let res = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
                prompt: cmd,
                history: [],
                systemPrompt: sysPrompt,
                timeout: 18
            ) {
                replyText = EarthOneSovereignVault.applySovereignBrandShield(res.reply, brandName: "贾维斯")
            } else {
                replyText = "我听到了你的话：\(cmd)。当前网络稍忙，你可以再说一次或点键盘输入。"
            }
            await MainActor.run {
                self.lastActionBadge = replyText
                JarvisDualVoicePipeline.shared.speakConciseReply(replyText)
                let waitSec = max(2.2, min(9.0, Double(replyText.count) * 0.16 + 0.6))
                DispatchQueue.main.asyncAfter(deadline: .now() + waitSec) {
                    self.continueLiveConversation(delay: 0.35)
                }
            }
        }
    }

    private func handleInstantLocalCommand(_ cmd: String) -> Bool {
        let lower = cmd.lowercased()
        // 0. J.A.R.V.I.S. Universal Music Engine -> Routed through Canonical Unified Dispatcher
        if JarvisMusicIntentParser.parse(cmd) != nil {
            let receipt = JarvisUnifiedDispatcher.shared.submit(cmd, from: .wakeWord)
            lastActionBadge = receipt.summary
            JarvisDualVoicePipeline.shared.headline = receipt.summary
            if !kJarvisSilentActionOnly && !receipt.summary.isEmpty {
                JarvisDualVoicePipeline.shared.speakConciseReply(receipt.summary)
            }
            return true
        }
        if lower.contains("调高音量") || lower.contains("声音大一点") || lower.contains("音量大一点") ||
           lower.contains("调低音量") || lower.contains("声音小一点") || lower.contains("音量小一点") ||
           lower == "静音" || lower.contains("电脑静音") || lower.contains("系统静音") {
            let receipt = JarvisUnifiedDispatcher.shared.submit(cmd, from: .wakeWord)
            lastActionBadge = receipt.summary
            return true
        }
        if lower.contains("停止朗读") || lower.contains("别读了") || lower.contains("安静") {
            EarthOneHumanVoiceEngine.shared.stop()
            lastActionBadge = "已停止朗读"
            return true
        }
        if (lower.contains("打开微信") || lower.contains("启动微信") || lower.contains("把微信打开")) && !lower.contains("发") && !lower.contains("朋友圈") {
            JarvisContextRouter.shared.setActive(.wechat)
            lastActionBadge = "正在打开微信并核验…"
            JarvisDualVoicePipeline.shared.headline = "正在打开微信…"
            let receipt = JarvisUnifiedDispatcher.shared.submit(cmd, from: .wakeWord) { [weak self] ok, verifiedSummary in
                self?.lastActionBadge = verifiedSummary
                JarvisDualVoicePipeline.shared.headline = String(verifiedSummary.prefix(28))
                if !kJarvisSilentActionOnly {
                    JarvisDualVoicePipeline.shared.speakConciseReply(verifiedSummary)
                }
            }
            if !receipt.accepted {
                lastActionBadge = receipt.summary
                if !kJarvisSilentActionOnly { JarvisDualVoicePipeline.shared.speakConciseReply(receipt.summary) }
            }
            return true
        }
        if lower.contains("打开safari") || lower.contains("打开浏览器") {
            JarvisContextRouter.shared.setActive(.safari)
            lastActionBadge = "正在打开浏览器并核验…"
            let receipt = JarvisUnifiedDispatcher.shared.submit(cmd, from: .wakeWord) { [weak self] _, verifiedSummary in
                self?.lastActionBadge = verifiedSummary
                JarvisDualVoicePipeline.shared.headline = String(verifiedSummary.prefix(28))
                if !kJarvisSilentActionOnly { JarvisDualVoicePipeline.shared.speakConciseReply(verifiedSummary) }
            }
            if !receipt.accepted {
                lastActionBadge = receipt.summary
                if !kJarvisSilentActionOnly { JarvisDualVoicePipeline.shared.speakConciseReply(receipt.summary) }
            }
            return true
        }
        if lower.contains("打开备忘录") {
            JarvisContextRouter.shared.setActive(.notes)
            lastActionBadge = "正在打开备忘录并核验…"
            let receipt = JarvisUnifiedDispatcher.shared.submit(cmd, from: .wakeWord) { [weak self] _, verifiedSummary in
                self?.lastActionBadge = verifiedSummary
                JarvisDualVoicePipeline.shared.headline = String(verifiedSummary.prefix(28))
                if !kJarvisSilentActionOnly { JarvisDualVoicePipeline.shared.speakConciseReply(verifiedSummary) }
            }
            if !receipt.accepted {
                lastActionBadge = receipt.summary
                if !kJarvisSilentActionOnly { JarvisDualVoicePipeline.shared.speakConciseReply(receipt.summary) }
            }
            return true
        }
        if lower.contains("打开访达") || lower.contains("打开finder") {
            JarvisContextRouter.shared.setActive(.finder)
            lastActionBadge = "正在打开访达并核验…"
            let receipt = JarvisUnifiedDispatcher.shared.submit(cmd, from: .wakeWord) { [weak self] _, verifiedSummary in
                self?.lastActionBadge = verifiedSummary
                JarvisDualVoicePipeline.shared.headline = String(verifiedSummary.prefix(28))
            }
            if !receipt.accepted {
                lastActionBadge = receipt.summary
            }
            return true
        }
        if lower.contains("打开图书馆") || lower.contains("去图书馆") {
            NSApp.activate(ignoringOtherApps: true)
            NotificationCenter.default.post(name: .earthOneSwitchMainTab, object: nil, userInfo: ["tab": "library"])
            lastActionBadge = "已打开图书馆"
            if !kJarvisSilentActionOnly { EarthOneHumanVoiceEngine.shared.speak(text: "已为你打开数字图书馆", languageCode: "zh-CN") }
            return true
        }
        if lower.contains("打开ai中心") || lower.contains("去ai中心") {
            NSApp.activate(ignoringOtherApps: true)
            NotificationCenter.default.post(name: .earthOneSwitchMainTab, object: nil, userInfo: ["tab": "aihub"])
            lastActionBadge = "已打开 AI 中心"
            return true
        }
        if lower.contains("打开实时翻译") || lower.contains("去翻译") || lower.contains("打开同传") || lower.contains("开始同传") {
            NSApp.activate(ignoringOtherApps: true)
            NotificationCenter.default.post(name: .earthOneSwitchMainTab, object: nil, userInfo: ["tab": "interpreter"])
            lastActionBadge = "已打开实时翻译"
            return true
        }
        if lower.contains("打开语言中心") || lower.contains("学阿拉伯语") || lower.contains("学英语") || lower.contains("练口语") {
            NSApp.activate(ignoringOtherApps: true)
            NotificationCenter.default.post(name: .earthOneSwitchMainTab, object: nil, userInfo: ["tab": "arabic-learning"])
            lastActionBadge = "已打开语言中心"
            return true
        }
        if lower.contains("打开控机台") || lower.contains("打开贾维斯") || lower.contains("nexus") {
            JarvisUnifiedIslandController.shared.show(startVoice: false, showInput: false, expandPower: true)
            lastActionBadge = "已展开贾维斯控制台"
            return true
        }
        if lower.contains("切换深色") || lower.contains("深色模式") || lower.contains("浅色模式") {
            _ = MacNativeController.shared.runAppleScript("tell application \"System Events\" to tell appearance preferences to set dark mode to not dark mode")
            lastActionBadge = "已切换外观模式"
            JarvisDualVoicePipeline.shared.speakConciseReply("已为你切换系统外观模式")
            return true
        }
        if lower.contains("回首页") || lower.contains("打开首页") {
            NSApp.activate(ignoringOtherApps: true)
            NotificationCenter.default.post(name: .earthOneSwitchMainTab, object: nil, userInfo: ["tab": "globe"])
            lastActionBadge = "已返回首页"
            return true
        }
        return false
    }

    private func openMacApp(named appName: String) {
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        task.arguments = ["-a", appName]
        try? task.run()
    }

    private func playWakeChime() {
        NSSound(named: NSSound.Name("Tink"))?.play()
    }
}

// MARK: - Floating Luminous Jarvis Orb HUD Panel (Appears Above All macOS Apps)

@MainActor
final class JarvisFloatingWakeHUDController {
    static let shared = JarvisFloatingWakeHUDController()

    func show() {
        JarvisUnifiedIslandController.shared.show(startVoice: false)
    }

    func hide() {
        JarvisUnifiedIslandController.shared.hide()
    }
}

// Note: Legacy `JarvisFloatingWakeHUDView` retired during Unified Identity Migration.
// All wake-word interactions render through the single unified `JarvisUnifiedIslandController`.
