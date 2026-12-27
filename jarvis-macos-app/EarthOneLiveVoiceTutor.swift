import Foundation
import SwiftUI
import AVFoundation

// MARK: - Native Live Voice Tutor (v38.0.0)
// 1:1 protocol parity with src/components/learning/RealtimeArabicVoiceTutor.tsx
// Direct wss://<host>/ws/ai-live (sessionMode: "world-tutor") + AVAudioEngine PCM16 16kHz uplink + PCM24k downlink
// Zero WebKit / Zero WKWebView

enum LiveTutorSessionStatus: String {
    case idle
    case connecting
    case listening
    case speaking
    case thinking
    case fallbackReady = "fallback_ready"

    var label: String {
        switch self {
        case .idle: return "待机 · 点击开始通话"
        case .connecting: return "正在接通实时语音…"
        case .listening: return "正在聆听 · 直接开口说"
        case .speaking: return "AI 导师说话中"
        case .thinking: return "正在思考回应…"
        case .fallbackReady: return "极速语音对练已就绪"
        }
    }

    var color: Color {
        switch self {
        case .idle: return .secondary
        case .connecting: return .orange
        case .listening: return .green
        case .speaking: return .blue
        case .thinking: return .purple
        case .fallbackReady: return .teal
        }
    }
}

struct LiveNextReplySuggestion: Identifiable {
    let id = UUID()
    let targetText: String
    let vocalizedText: String
    let romanization: String
    let translationZh: String
    let toneTagZh: String
}

struct LiveTutorCorrectionCard {
    let hasError: Bool
    let userSaid: String
    let correctedAr: String
    let correctedWithHarakat: String
    let romanization: String
    let meaningZh: String
    let gentleTipZh: String
    let praiseZh: String
}

struct LiveTutorDialogueTurn: Identifiable {
    let id: String
    let role: String // "user" | "assistant"
    var text: String
    var vocalizedText: String
    var romanization: String
    var translationZh: String
    var correction: LiveTutorCorrectionCard?
    let timestamp: String
}

struct LiveWorldLangPreset: Identifiable {
    let code: String
    let nameZh: String
    let speechLocale: String
    let isRtl: Bool
    let greetingText: String
    let greetingVocalized: String
    let greetingRomanization: String
    let greetingZh: String
    let initialSuggestions: [LiveNextReplySuggestion]
    var id: String { code }
}

private let kLiveWorldLangPresets: [LiveWorldLangPreset] = [
    LiveWorldLangPreset(
        code: "ar",
        nameZh: "阿拉伯语",
        speechLocale: "ar-SA",
        isRtl: true,
        greetingText: "السلام عليكم، أهلاً بك يا صديقي! كيف حالك اليوم؟",
        greetingVocalized: "السَّلَامُ عَلَيْكُمْ، أَهْلاً بِكَ يَا صَدِيقِي! كَيْفَ حَالُكَ الْيَوْمَ؟",
        greetingRomanization: "as-salāmu ʿalaykum, ahlan bika yā ṣadīqī! kayfa ḥāluka al-yawm?",
        greetingZh: "你好呀（愿你平安），欢迎你朋友！你今天过得怎么样？",
        initialSuggestions: [
            LiveNextReplySuggestion(targetText: "وعليكم السلام، أنا بخير والحمد لله، وأنت؟", vocalizedText: "وَعَلَيْكُمُ السَّلَامُ، أَنَا بِخَيْرٍ وَالْحَمْدُ لِلَّهِ، وَأَنْتَ؟", romanization: "wa ʿalaykum as-salām, anā bi-khayr wa-l-ḥamdu lillāh, wa anta?", translationZh: "你也好，我很好，谢谢，你呢？", toneTagZh: "最自然接话"),
            LiveNextReplySuggestion(targetText: "أهلاً بك، أريد أن أتدرب على اللغة العربية معك", vocalizedText: "أَهْلاً بِكَ، أُرِيدُ أَنْ أَتَدَرَّبَ عَلَى اللُّغَةِ الْعَرَبِيَّةِ مَعَكَ", romanization: "ahlan bika, urīdu an atadarraba ʿalā al-lughati al-ʿarabiyyati maʿak", translationZh: "你好呀，我想和你一起练习阿拉伯语。", toneTagZh: "开启练习")
        ]
    ),
    LiveWorldLangPreset(
        code: "en",
        nameZh: "英语",
        speechLocale: "en-US",
        isRtl: false,
        greetingText: "Hey there! It is so lovely to talk with you today. How are you feeling?",
        greetingVocalized: "Hey there! It is so lovely to talk with you today. How are you feeling?",
        greetingRomanization: "Hey there · so lovely to talk with you today",
        greetingZh: "嗨，今天能和你聊天真开心！你现在感觉怎么样？",
        initialSuggestions: [
            LiveNextReplySuggestion(targetText: "I am doing great, thank you! How has your day been?", vocalizedText: "I am doing great, thank you! How has your day been?", romanization: "I'm doing great, thank you!", translationZh: "我挺好的，谢谢你！你今天过得怎么样？", toneTagZh: "最自然接话"),
            LiveNextReplySuggestion(targetText: "I want to practice speaking naturally with you.", vocalizedText: "I want to practice speaking naturally with you.", romanization: "practice speaking naturally", translationZh: "我想和你练习自然流畅地开口。", toneTagZh: "开启练习")
        ]
    ),
    LiveWorldLangPreset(
        code: "fr",
        nameZh: "法语",
        speechLocale: "fr-FR",
        isRtl: false,
        greetingText: "Bonjour ! Je suis ravi de discuter avec toi aujourd’hui. Comment ça va ?",
        greetingVocalized: "Bonjour ! Je suis ravi de discuter avec toi aujourd’hui. Comment ça va ?",
        greetingRomanization: "Bon-zhoor! Zhe swee ra-vee de dis-ku-tay a-vek twa.",
        greetingZh: "你好呀！今天能和你聊天我好开心，你过得怎么样？",
        initialSuggestions: [
            LiveNextReplySuggestion(targetText: "Bonjour ! Ça va très bien, merci, et toi ?", vocalizedText: "Bonjour ! Ça va très bien, merci, et toi ?", romanization: "Bon-zhoor! Sa va tray byan, mer-see!", translationZh: "你好！我非常好，谢谢，你呢？", toneTagZh: "最自然接话")
        ]
    ),
    LiveWorldLangPreset(
        code: "es",
        nameZh: "西班牙语",
        speechLocale: "es-ES",
        isRtl: false,
        greetingText: "¡Hola! Qué alegría hablar contigo hoy. ¿Cómo estás?",
        greetingVocalized: "¡Hola! Qué alegría hablar contigo hoy. ¿Cómo estás?",
        greetingRomanization: "O-la! Ke a-le-gri-a a-blar kon-ti-go oy.",
        greetingZh: "你好！今天能和你聊天真高兴，你怎么样？",
        initialSuggestions: [
            LiveNextReplySuggestion(targetText: "¡Hola! Estoy muy bien, gracias. ¿Y tú?", vocalizedText: "¡Hola! Estoy muy bien, gracias. ¿Y tú?", romanization: "O-la! Es-toy muy byen, gra-syas.", translationZh: "你好！我很好，谢谢，你呢？", toneTagZh: "最自然接话")
        ]
    ),
    LiveWorldLangPreset(
        code: "ru",
        nameZh: "俄语",
        speechLocale: "ru-RU",
        isRtl: false,
        greetingText: "Привет! Очень рад поговорить с тобой сегодня. Как дела?",
        greetingVocalized: "Привет! Очень рад поговорить с тобой сегодня. Как дела?",
        greetingRomanization: "Pri-vyet! O-chen rad po-go-vo-rit s to-boy.",
        greetingZh: "嗨！今天很高兴和你聊天，你最近怎么样？",
        initialSuggestions: [
            LiveNextReplySuggestion(targetText: "Привет! Всё отлично, спасибо. А у тебя?", vocalizedText: "Привет! Всё отлично, спасибо. А у тебя?", romanization: "Pri-vyet! Vsyo ot-lich-no, spa-si-bo.", translationZh: "嗨！一切都很好，谢谢，你呢？", toneTagZh: "最自然接话")
        ]
    ),
    LiveWorldLangPreset(
        code: "ja",
        nameZh: "日语",
        speechLocale: "ja-JP",
        isRtl: false,
        greetingText: "こんにちは！今日お話しできて嬉しいです。調子はどうですか？",
        greetingVocalized: "こんにちは！きょう おはなし できて うれしいです。",
        greetingRomanization: "Konnichiwa! Kyō ohanashi dekite ureshii desu.",
        greetingZh: "你好！今天能和你聊天很开心，最近怎么样？",
        initialSuggestions: [
            LiveNextReplySuggestion(targetText: "こんにちは！とても元気です。よろしくお願いします。", vocalizedText: "こんにちは！とても げんき です。", romanization: "Konnichiwa! Totemo genki desu.", translationZh: "你好！我很有精神，请多关照。", toneTagZh: "最自然接话")
        ]
    ),
    LiveWorldLangPreset(
        code: "ko",
        nameZh: "韩语",
        speechLocale: "ko-KR",
        isRtl: false,
        greetingText: "안녕하세요! 오늘 같이 이야기하게 되어 반가워요. 오늘 기분 어때요?",
        greetingVocalized: "안녕하세요! 오늘 같이 이야기하게 되어 반가워요.",
        greetingRomanization: "Annyeonghaseyo! Oneul gachi iyagihage doeeo bangawoyo.",
        greetingZh: "你好！很高兴今天一起聊天，你今天心情怎么样？",
        initialSuggestions: [
            LiveNextReplySuggestion(targetText: "안녕하세요! 아주 좋아요. 한국어 회화를 연습하고 싶어요.", vocalizedText: "안녕하세요! 아주 좋아요.", romanization: "Annyeonghaseyo! Aju joayo.", translationZh: "你好！非常好，我想练习韩语口语。", toneTagZh: "开启练习")
        ]
    ),
    LiveWorldLangPreset(
        code: "de",
        nameZh: "德语",
        speechLocale: "de-DE",
        isRtl: false,
        greetingText: "Hallo! Schön, heute mit dir zu sprechen. Wie geht es dir?",
        greetingVocalized: "Hallo! Schön, heute mit dir zu sprechen.",
        greetingRomanization: "Ha-lo! Shön, hoy-te mit deer tsu shpre-khen.",
        greetingZh: "你好！很高兴今天和你聊天，你最近好吗？",
        initialSuggestions: [
            LiveNextReplySuggestion(targetText: "Hallo! Mir geht es sehr gut, danke. Und dir?", vocalizedText: "Hallo! Mir geht es sehr gut, danke.", romanization: "Meer gayt es zair goot, dan-ke.", translationZh: "你好！我很好，谢谢，你呢？", toneTagZh: "最自然接话")
        ]
    ),
    LiveWorldLangPreset(
        code: "it",
        nameZh: "意大利语",
        speechLocale: "it-IT",
        isRtl: false,
        greetingText: "Ciao! Che piacere parlare con te oggi. Come stai?",
        greetingVocalized: "Ciao! Che piacere parlare con te oggi.",
        greetingRomanization: "Chao! Ke pya-che-re par-la-re kon te od-ji.",
        greetingZh: "嗨！今天能和你聊天真愉快，你好吗？",
        initialSuggestions: [
            LiveNextReplySuggestion(targetText: "Ciao! Tutto bene, grazie. E tu come stai?", vocalizedText: "Ciao! Tutto bene, grazie.", romanization: "Toot-to be-ne, grat-sye.", translationZh: "嗨！一切都好，谢谢，你呢？", toneTagZh: "最自然接话")
        ]
    ),
    LiveWorldLangPreset(
        code: "zh",
        nameZh: "中文精修",
        speechLocale: "zh-CN",
        isRtl: false,
        greetingText: "你好！今天想练习哪方面的口语表达、演讲或商务沟通呢？",
        greetingVocalized: "你好！今天想练习哪方面的口语表达？",
        greetingRomanization: "Nǐ hǎo! Jīntiān xiǎng liànxí nǎ fāngmiàn de kǒuyǔ biǎodá?",
        greetingZh: "你好！我们可以进行结构化表达、即兴问答或商务沟通对练。",
        initialSuggestions: [
            LiveNextReplySuggestion(targetText: "我想练习更凝练、有说服力的即兴表达。", vocalizedText: "我想练习更有说服力的表达。", romanization: "Wǒ xiǎng liànxí gèng yǒu shuōfúlì de biǎodá.", translationZh: "我想练习更凝练有说服力的即兴表达。", toneTagZh: "开启练习")
        ]
    )
]

final class LiveTutorAudioTapFlags: @unchecked Sendable {
    private let lock = NSLock()
    private var _muted = false
    private var _liveReady = false
    var isMuted: Bool {
        get { lock.withLock { _muted } }
        set { lock.withLock { _muted = newValue } }
    }
    var liveReady: Bool {
        get { lock.withLock { _liveReady } }
        set { lock.withLock { _liveReady = newValue } }
    }
}

@MainActor
final class LiveVoiceTutorSession: ObservableObject {
    @Published var status: LiveTutorSessionStatus = .idle
    @Published var selectedLangCode: String = "ar"
    @Published var scenario: String = "约旦日常对话"
    @Published var level: String = "beginner"
    @Published var accent: String = "jordanian"
    @Published var speed: String = "normal"
    @Published var voiceName: String = "Charon"
    @Published var isMuted: Bool = false {
        didSet { audioTapFlags.isMuted = isMuted }
    }
    @Published var micLevel: Float = 0.0
    @Published var notice: String = "点击“开始语音通话”即可直连实时口语导师，支持开口即答、随时打断与带标音纠错。"
    @Published var draftReply: String = ""
    @Published var textInput: String = ""
    @Published var turns: [LiveTutorDialogueTurn] = []
    @Published var suggestions: [LiveNextReplySuggestion] = []
    @Published var isBusy: Bool = false
    @Published var suggestionsLoading: Bool = false

    private let audioTapFlags = LiveTutorAudioTapFlags()
    private var wsTask: URLSessionWebSocketTask?
    private var receiveTask: Task<Void, Never>?
    private var fallbackTimerTask: Task<Void, Never>?
    private var audioEngine: AVAudioEngine?
    private var playerNode: AVAudioPlayerNode?
    private let pcm24kFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 24000, channels: 1, interleaved: false)!
    private let synthesizer = AVSpeechSynthesizer()
    private var liveReadyHandled = false {
        didSet { audioTapFlags.liveReady = liveReadyHandled }
    }
    private var activeTurnId: String = ""
    private var accumulatedDraft: String = ""
    private var lastSentFingerprint: (text: String, at: Date)? = nil
    private var seenAssistantReplies: Set<String> = []

    var currentPreset: LiveWorldLangPreset {
        kLiveWorldLangPresets.first(where: { $0.code == selectedLangCode }) ?? kLiveWorldLangPresets[0]
    }

    init() {
        suggestions = kLiveWorldLangPresets[0].initialSuggestions
    }

    private func baseHTTP() -> String {
        let b = EarthOneLibraryStore.shared.baseURL.trimmingCharacters(in: .whitespacesAndNewlines)
        if !b.isEmpty { return b.hasSuffix("/") ? String(b.dropLast()) : b }
        let h = JarvisConfig.loadCloudHost().trimmingCharacters(in: .whitespacesAndNewlines)
        if h.hasPrefix("http://") || h.hasPrefix("https://") { return h.hasSuffix("/") ? String(h.dropLast()) : h }
        return "https://\(h)"
    }

    private func wsURL() -> URL? {
        let http = baseHTTP()
        let ws = http.replacingOccurrences(of: "https://", with: "wss://").replacingOccurrences(of: "http://", with: "ws://")
        return URL(string: "\(ws)/ws/ai-live")
    }

    private func clockStr() -> String {
        let f = DateFormatter()
        f.dateFormat = "HH:mm"
        return f.string(from: Date())
    }

    // MARK: - Start / Stop Call
    func startCall() {
        stopCall(silent: true)
        status = .connecting
        liveReadyHandled = false
        notice = "正在连接实时语音通道 /ws/ai-live…"

        guard let url = wsURL() else {
            activateFallback("地址配置无效，已切换到极速语音对练模式")
            return
        }

        var req = URLRequest(url: url, timeoutInterval: 15)
        let origin = baseHTTP()
        req.setValue(origin, forHTTPHeaderField: "Origin")
        req.setValue("\(origin)/", forHTTPHeaderField: "Referer")
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token"); if !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        let task = URLSession.shared.webSocketTask(with: req)
        wsTask = task
        task.resume()

        let initPayload: [String: Any] = [
            "type": "init",
            "sessionMode": "world-tutor",
            "tutorLang": currentPreset.code,
            "voiceName": voiceName,
            "tutorScenario": scenario,
            "tutorLevel": level,
            "tutorAccent": accent,
            "tutorSpeed": speed,
            "lang": currentPreset.code
        ]
        sendJSON(initPayload)

        receiveTask = Task { [weak self] in
            await self?.listenWebSocket(task: task)
        }

        fallbackTimerTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 6_500_000_000)
            guard let self = self, self.status == .connecting && !self.liveReadyHandled else { return }
            self.activateFallback("语音对练已就绪：可直接开口或点选下方建议句，说完我立刻回复并给出带标音纠错。")
        }

        startAudioEngine()
    }

    func stopCall(silent: Bool = false) {
        fallbackTimerTask?.cancel()
        fallbackTimerTask = nil
        receiveTask?.cancel()
        receiveTask = nil
        wsTask?.cancel(with: .normalClosure, reason: nil)
        wsTask = nil
        stopAudioEngine()
        if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
        liveReadyHandled = false
        micLevel = 0
        draftReply = ""
        if !silent {
            status = .idle
            notice = "通话已结束，随时可以重新开始。"
        }
    }

    func toggleMute() {
        isMuted.toggle()
        notice = isMuted ? "麦克风已静音" : "麦克风已开启，请直接开口"
    }

    func interruptAssistant() {
        sendJSON(["type": "interrupt"])
        playerNode?.stop()
        playerNode?.play()
        if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
        if status == .speaking { status = .listening }
        notice = "已打断，请继续说…"
    }

    func resetConversation() {
        turns = []
        draftReply = ""
        suggestions = currentPreset.initialSuggestions
        notice = "对话已清空，点击“开始语音通话”或选择开场建议句。"
    }

    func switchLanguage(_ code: String) {
        selectedLangCode = code
        suggestions = currentPreset.initialSuggestions
        if status != .idle {
            stopCall(silent: true)
            startCall()
        }
    }

    private func activateFallback(_ reason: String) {
        status = .fallbackReady
        notice = reason
        if turns.isEmpty {
            let p = currentPreset
            turns.append(LiveTutorDialogueTurn(
                id: "welcome_\(Date().timeIntervalSince1970)",
                role: "assistant",
                text: p.greetingText,
                vocalizedText: p.greetingVocalized,
                romanization: p.greetingRomanization,
                translationZh: p.greetingZh,
                correction: nil,
                timestamp: clockStr()
            ))
            suggestions = p.initialSuggestions
            speakLocal(p.greetingText)
        }
    }

    // MARK: - WebSocket Messaging
    private func sendJSON(_ obj: [String: Any]) {
        guard let ws = wsTask,
              let data = try? JSONSerialization.data(withJSONObject: obj),
              let str = String(data: data, encoding: .utf8) else { return }
        ws.send(.string(str)) { _ in }
    }

    private func listenWebSocket(task: URLSessionWebSocketTask) async {
        while !Task.isCancelled {
            do {
                let message = try await task.receive()
                switch message {
                case .string(let text):
                    if let data = text.data(using: .utf8),
                       let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                        handleWSMessage(json)
                    }
                case .data(let raw):
                    if let json = try? JSONSerialization.jsonObject(with: raw) as? [String: Any] {
                        handleWSMessage(json)
                    }
                @unknown default:
                    break
                }
            } catch {
                if status == .connecting {
                    activateFallback("实时语音暂不可用，已自动切换到极速语音对练模式。")
                }
                break
            }
        }
    }

    private func handleWSMessage(_ msg: [String: Any]) {
        let type = (msg["type"] as? String) ?? ""

        if type == "live_unavailable" {
            fallbackTimerTask?.cancel()
            activateFallback("已自动切换到预测式极速语音对练：每句配标音、中文翻译与温柔纠错。")
            return
        }

        if type == "ready" {
            let engine = (msg["engine"] as? String) ?? ""
            if engine == "deepseek" {
                fallbackTimerTask?.cancel()
                activateFallback("已自动切换到真人级语音对练模式。")
                return
            }
            if engine == "hybrid-live" { return }
            if liveReadyHandled { return }
            liveReadyHandled = true
            fallbackTimerTask?.cancel()
            status = .listening
            notice = "已接通，直接开口说。"
            return
        }

        if type == "audio", let b64 = msg["data"] as? String, !b64.isEmpty {
            status = .speaking
            enqueuePCM24k(base64: b64)
            return
        }

        if type == "tutor_stream_start" {
            accumulatedDraft = ""
            draftReply = ""
            status = .thinking
            return
        }

        if type == "tutor_text_delta", let delta = msg["delta"] as? String {
            accumulatedDraft += delta
            draftReply = accumulatedDraft.trimmingCharacters(in: .whitespacesAndNewlines)
            return
        }

        if type == "tutor_text_done" {
            let final = ((msg["text"] as? String) ?? accumulatedDraft).trimmingCharacters(in: .whitespacesAndNewlines)
            draftReply = ""
            if !final.isEmpty {
                turns.append(LiveTutorDialogueTurn(
                    id: UUID().uuidString,
                    role: "assistant",
                    text: final,
                    vocalizedText: (msg["vocalizedText"] as? String) ?? "",
                    romanization: (msg["romanization"] as? String) ?? "",
                    translationZh: (msg["translationZh"] as? String) ?? "",
                    correction: nil,
                    timestamp: clockStr()
                ))
                refreshNextReplySuggestions(lastTutorText: final)
            }
            isBusy = false
            return
        }

        if type == "tutor_turn_meta" {
            if let corrDict = msg["correction"] as? [String: Any] {
                let card = LiveTutorCorrectionCard(
                    hasError: (corrDict["hasError"] as? Bool) ?? false,
                    userSaid: (corrDict["userSaid"] as? String) ?? "",
                    correctedAr: (corrDict["correctedAr"] as? String) ?? "",
                    correctedWithHarakat: (corrDict["correctedWithHarakat"] as? String) ?? "",
                    romanization: (corrDict["romanization"] as? String) ?? "",
                    meaningZh: (corrDict["meaningZh"] as? String) ?? "",
                    gentleTipZh: (corrDict["gentleTipZh"] as? String) ?? "",
                    praiseZh: (corrDict["praiseZh"] as? String) ?? ""
                )
                if let userIdx = turns.lastIndex(where: { $0.role == "user" }) {
                    turns[userIdx].correction = card
                } else if let lastIdx = turns.indices.last {
                    turns[lastIdx].correction = card
                }
            }
            if let arr = msg["nextReplySuggestions"] as? [[String: Any]], !arr.isEmpty {
                suggestions = arr.compactMap { s in
                    let target = (s["targetText"] as? String) ?? ""
                    guard !target.isEmpty else { return nil }
                    return LiveNextReplySuggestion(
                        targetText: target,
                        vocalizedText: (s["vocalizedText"] as? String) ?? "",
                        romanization: (s["romanization"] as? String) ?? "",
                        translationZh: (s["translationZh"] as? String) ?? "",
                        toneTagZh: (s["toneTagZh"] as? String) ?? "推荐接话"
                    )
                }
            }
            return
        }

        if type == "tutor_audio_end" {
            if status == .speaking { status = .listening }
            return
        }

        if (type == "user_transcript" || type == "input_transcript"), let txt = msg["text"] as? String, !txt.isEmpty {
            turns.append(LiveTutorDialogueTurn(
                id: UUID().uuidString,
                role: "user",
                text: txt,
                vocalizedText: "",
                romanization: "",
                translationZh: "",
                correction: nil,
                timestamp: clockStr()
            ))
        }
    }

    // MARK: - Send Text / Suggestion Turn
    func sendTextTurn(_ overrideText: String? = nil) {
        let msg = (overrideText ?? textInput).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !msg.isEmpty else { return }
        // Instant double-tap / duplicate send guard (within 1.5s)
        let now = Date()
        if let prev = lastSentFingerprint, prev.text == msg, now.timeIntervalSince(prev.at) < 1.5 {
            return
        }
        lastSentFingerprint = (msg, now)
        if overrideText == nil { textInput = "" }
        // Immediately refresh context-matched suggestions so user never sees stale repeated chips
        suggestions = Self.contextualSuggestions(
            lastAssistantText: turns.last(where: { $0.role == "assistant" })?.text ?? "",
            userText: msg,
            langCode: selectedLangCode,
            level: level,
            usedTexts: Set(turns.filter { $0.role == "user" }.map { $0.text } + [msg])
        )

        turns.append(LiveTutorDialogueTurn(
            id: UUID().uuidString,
            role: "user",
            text: msg,
            vocalizedText: "",
            romanization: "",
            translationZh: "",
            correction: nil,
            timestamp: clockStr()
        ))

        if wsTask != nil && liveReadyHandled {
            sendJSON(["type": "text", "text": msg])
            status = .thinking
            return
        }

        // REST fallback to /api/learning/world-live/turn
        isBusy = true
        status = .thinking
        Task {
            defer {
                isBusy = false
                if status == .thinking { status = (wsTask != nil ? .fallbackReady : .idle) }
            }
            guard let url = URL(string: "\(baseHTTP())/api/learning/world-live/turn") else { return }
            var req = URLRequest(url: url, timeoutInterval: 35)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            let origin = baseHTTP()
            req.setValue(origin, forHTTPHeaderField: "Origin")
            req.setValue("\(origin)/", forHTTPHeaderField: "Referer")
            let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token"); if !token.isEmpty {
                req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            }
            let history = turns.suffix(8).map { ["role": $0.role, "text": $0.text, "content": $0.text] }
            let body: [String: Any] = [
                "userText": msg,
                "text": msg,
                "targetLang": selectedLangCode,
                "language": selectedLangCode,
                "scenario": scenario,
                "level": level,
                "accent": accent,
                "speed": speed,
                "history": history
            ]
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                let turnObj = (json["turn"] as? [String: Any]) ?? json
                let reply = (turnObj["replyAr"] as? String) ?? (turnObj["reply"] as? String) ?? (turnObj["assistantText"] as? String) ?? (turnObj["text"] as? String) ?? ""
                let replyNorm = reply.trimmingCharacters(in: .whitespacesAndNewlines)
                if let corrDict = turnObj["correction"] as? [String: Any],
                   let userIdx = turns.lastIndex(where: { $0.role == "user" }) {
                    turns[userIdx].correction = LiveTutorCorrectionCard(
                        hasError: (corrDict["hasError"] as? Bool) ?? false,
                        userSaid: (corrDict["userSaid"] as? String) ?? msg,
                        correctedAr: (corrDict["correctedAr"] as? String) ?? "",
                        correctedWithHarakat: (corrDict["correctedWithHarakat"] as? String) ?? "",
                        romanization: (corrDict["romanization"] as? String) ?? "",
                        meaningZh: (corrDict["meaningZh"] as? String) ?? "",
                        gentleTipZh: (corrDict["gentleTipZh"] as? String) ?? "",
                        praiseZh: (corrDict["praiseZh"] as? String) ?? ""
                    )
                }
                if !replyNorm.isEmpty && turns.last?.text.trimmingCharacters(in: .whitespacesAndNewlines) != replyNorm {
                    seenAssistantReplies.insert(replyNorm)
                    turns.append(LiveTutorDialogueTurn(
                        id: UUID().uuidString,
                        role: "assistant",
                        text: reply,
                        vocalizedText: (turnObj["replyWithHarakat"] as? String) ?? (turnObj["vocalizedText"] as? String) ?? "",
                        romanization: (turnObj["replyRomanization"] as? String) ?? (turnObj["romanization"] as? String) ?? "",
                        translationZh: (turnObj["replyZh"] as? String) ?? (turnObj["translationZh"] as? String) ?? (turnObj["translation"] as? String) ?? "",
                        correction: nil,
                        timestamp: clockStr()
                    ))
                    speakLocal(reply)
                    if let arr = turnObj["nextReplySuggestions"] as? [[String: Any]], !arr.isEmpty {
                        suggestions = arr.compactMap { s in
                            let t = (s["targetText"] as? String) ?? (s["text"] as? String) ?? ""
                            guard !t.isEmpty else { return nil }
                            return LiveNextReplySuggestion(
                                targetText: t,
                                vocalizedText: (s["vocalizedText"] as? String) ?? "",
                                romanization: (s["romanization"] as? String) ?? "",
                                translationZh: (s["translationZh"] as? String) ?? (s["zh"] as? String) ?? "",
                                toneTagZh: (s["toneTagZh"] as? String) ?? "推荐接话"
                            )
                        }
                    } else {
                        refreshNextReplySuggestions(lastTutorText: reply)
                    }
                }
            }
        }
    }

    // MARK: - AVAudioEngine Mic Capture (PCM16 16kHz uplink) + PCM24k Playback
    private func startAudioEngine() {
        let engine = AVAudioEngine()
        let player = AVAudioPlayerNode()
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: pcm24kFormat)

        let input = engine.inputNode
        let hwFormat = input.outputFormat(forBus: 0)
        guard let targetFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: hwFormat, to: targetFormat) else {
            return
        }

        let tapFlags = self.audioTapFlags
        input.removeTap(onBus: 0)
        input.installTap(onBus: 0, bufferSize: 512, format: hwFormat) { [weak self] buffer, _ in
            guard let self = self else { return }
            let mutedNow = tapFlags.isMuted
            let liveReadyNow = tapFlags.liveReady
            // RMS meter
            if let ch = buffer.floatChannelData?[0] {
                let n = Int(buffer.frameLength)
                var sum: Float = 0
                for i in 0..<n { sum += ch[i] * ch[i] }
                let rms = min(1.0, sqrt(sum / max(1, Float(n))) * 6.0)
                Task { @MainActor in self.micLevel = mutedNow ? 0 : rms }
            }

            guard !mutedNow, liveReadyNow else { return }
            let capacity = AVAudioFrameCount(Double(buffer.frameLength) * (16000.0 / hwFormat.sampleRate)) + 16
            guard let outBuf = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: capacity) else { return }
            var err: NSError?
            var provided = false
            converter.convert(to: outBuf, error: &err) { _, statusOut in
                if provided { statusOut.pointee = .noDataNow; return nil }
                provided = true
                statusOut.pointee = .haveData
                return buffer
            }
            if err == nil, let int16Ptr = outBuf.int16ChannelData?[0] {
                let byteCount = Int(outBuf.frameLength) * 2
                let data = Data(bytes: int16Ptr, count: byteCount)
                let b64 = data.base64EncodedString()
                Task { @MainActor in
                    self.sendJSON(["type": "audio", "data": b64])
                }
            }
        }

        do {
            try engine.start()
            player.play()
            audioEngine = engine
            playerNode = player
        } catch {
            notice = "麦克风启动失败，请检查系统麦克风权限。"
        }
    }

    private func stopAudioEngine() {
        audioEngine?.inputNode.removeTap(onBus: 0)
        playerNode?.stop()
        audioEngine?.stop()
        audioEngine = nil
        playerNode = nil
    }

    private func enqueuePCM24k(base64: String) {
        guard let data = Data(base64Encoded: base64), let player = playerNode else { return }
        let sampleCount = data.count / 2
        guard sampleCount > 0, let buf = AVAudioPCMBuffer(pcmFormat: pcm24kFormat, frameCapacity: AVAudioFrameCount(sampleCount)) else { return }
        buf.frameLength = AVAudioFrameCount(sampleCount)
        data.withUnsafeBytes { raw in
            guard let src = raw.bindMemory(to: Int16.self).baseAddress,
                  let dst = buf.floatChannelData?[0] else { return }
            for i in 0..<sampleCount {
                dst[i] = Float(src[i]) / 32768.0
            }
        }
        player.scheduleBuffer(buf, completionHandler: nil)
    }

    // MARK: - Instant Parallel Next-Reply Rhythm Scheduler (fast-next-instant + coach)
    func refreshNextReplySuggestions(lastTutorText: String) {
        let trimmed = lastTutorText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        suggestionsLoading = true
        Task { [weak self] in
            guard let self = self else { return }
            defer { self.suggestionsLoading = false }
            let origin = self.baseHTTP()
            let lastUser = self.turns.last(where: { $0.role == "user" })?.text ?? ""
            let payload: [String: Any] = [
                "tutorDraftText": trimmed,
                "tutorText": trimmed,
                "lastUserText": lastUser,
                "targetLang": self.selectedLangCode,
                "scenario": self.scenario,
                "level": self.level,
                "accent": self.accent
            ]
            let endpoints = ["/api/learning/world-live/fast-next-instant", "/api/learning/world-live/coach"]
            for ep in endpoints {
                guard let url = URL(string: "\(origin)\(ep)") else { continue }
                var req = URLRequest(url: url, timeoutInterval: 10)
                req.httpMethod = "POST"
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                req.setValue(origin, forHTTPHeaderField: "Origin")
                req.setValue("\(origin)/", forHTTPHeaderField: "Referer")
                let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token"); if !token.isEmpty {
                    req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
                }
                req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
                if let (data, resp) = try? await URLSession.shared.data(for: req),
                   let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
                   let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    let coach = (json["coach"] as? [String: Any]) ?? json
                    if let arr = (coach["nextReplySuggestions"] as? [[String: Any]]) ?? (json["nextReplySuggestions"] as? [[String: Any]]) ?? (json["suggestions"] as? [[String: Any]]), !arr.isEmpty {
                        let parsed = arr.compactMap { s -> LiveNextReplySuggestion? in
                            let t = (s["targetText"] as? String) ?? (s["text"] as? String) ?? ""
                            guard !t.isEmpty else { return nil }
                            return LiveNextReplySuggestion(
                                targetText: t,
                                vocalizedText: (s["vocalizedText"] as? String) ?? "",
                                romanization: (s["romanization"] as? String) ?? "",
                                translationZh: (s["translationZh"] as? String) ?? (s["zh"] as? String) ?? "",
                                toneTagZh: (s["toneTagZh"] as? String) ?? "推荐接话"
                            )
                        }
                        if !parsed.isEmpty {
                            self.suggestions = parsed
                            break
                        }
                    } else if let strArr = (json["options"] as? [String]) ?? (json["suggestions"] as? [String]), !strArr.isEmpty {
                        self.suggestions = strArr.map {
                            LiveNextReplySuggestion(targetText: $0, vocalizedText: $0, romanization: "", translationZh: "", toneTagZh: "实时接话")
                        }
                        break
                    }
                }
            }
        }
    }

    /// Maps accent + language code to a real macOS AVSpeechSynthesisVoice BCP-47 identifier.
    static func resolvedVoiceLocale(langCode: String, accent: String) -> String {
        let acc = accent.lowercased()
        switch langCode.lowercased() {
        case "ar":
            if acc.contains("egypt") { return "ar-EG" }
            return "ar-SA"
        case "en":
            if acc.contains("uk") || acc.contains("brit") { return "en-GB" }
            if acc.contains("au") { return "en-AU" }
            return "en-US"
        case "zh":
            return acc.contains("tw") ? "zh-TW" : "zh-CN"
        case "fr": return "fr-FR"
        case "es": return "es-ES"
        case "ja": return "ja-JP"
        case "ko": return "ko-KR"
        case "ru": return "ru-RU"
        case "de": return "de-DE"
        case "it": return "it-IT"
        default: return "en-US"
        }
    }

    /// Maps user speed preference to native AVSpeechUtterance rate.
    static func resolvedSpeechRate(speed: String) -> Float {
        switch speed.lowercased() {
        case "slow": return 0.38
        case "fast": return 0.58
        default: return 0.48
        }
    }

    /// Generates context-matched, non-repeating next reply suggestions tailored to active conversation & proficiency level.
    static func contextualSuggestions(
        lastAssistantText: String,
        userText: String,
        langCode: String,
        level: String,
        usedTexts: Set<String>
    ) -> [LiveNextReplySuggestion] {
        let ctx = (lastAssistantText + " " + userText).lowercased()
        let isAr = langCode.lowercased() == "ar"
        let isAdvanced = level.lowercased() == "advanced" || level.lowercased() == "intermediate"

        var pool: [LiveNextReplySuggestion] = []
        if isAr {
            if ctx.contains("قهوة") || ctx.contains("مطعم") || ctx.contains("أكل") || ctx.contains("咖啡") || ctx.contains("吃") {
                pool = [
                    LiveNextReplySuggestion(targetText: isAdvanced ? "ممكن قهوة سادة بدون سكر لو سمحت؟" : "بدي قهوة بدون سكر", vocalizedText: "مُمْكِن قَهْوَة سَادَة بِدُون سُكَّر؟", romanization: "mumkin qahwa sada bidun sukkar?", translationZh: "请问可以来一杯不加糖的黑咖啡吗？", toneTagZh: "自然点单"),
                    LiveNextReplySuggestion(targetText: "كم الحساب من فضلك؟", vocalizedText: "كَمْ الْحِسَاب مِنْ فَضْلَك؟", romanization: "kam il-hisab min fadlak?", translationZh: "请问一共多少钱？", toneTagZh: "礼貌结账"),
                    LiveNextReplySuggestion(targetText: "الأكل كثير زاكي، يسلمو إيديك", vocalizedText: "الْأَكْل كْتِير زَاكِي", romanization: "il-akl ktir zaki, yislamu idek", translationZh: "饭菜非常好吃，辛苦了", toneTagZh: "地道夸赞")
                ]
            } else if ctx.contains("طريق") || ctx.contains("فين") || ctx.contains("وين") || ctx.contains("路") || ctx.contains("去") {
                pool = [
                    LiveNextReplySuggestion(targetText: "وين أقرب محطة أو تاكسي من هون؟", vocalizedText: "وِين أَقْرَب مَحَطَّة؟", romanization: "wen aqrab mahatta min hon?", translationZh: "请问离这里最近的车站或出租车在哪？", toneTagZh: "问路出行"),
                    LiveNextReplySuggestion(targetText: "كم دقيقة مشي من هون؟", vocalizedText: "كَم دَقِيقَة مَشِي؟", romanization: "kam daqiqa mashi min hon?", translationZh: "从这里走过去要几分钟？", toneTagZh: "确认距离"),
                    LiveNextReplySuggestion(targetText: "شكراً كثير على المساعدة", vocalizedText: "شُكْراً كْتِير عَلَى الْمُسَاعَدَة", romanization: "shukran ktir ala il-musaada", translationZh: "非常感谢你的帮忙", toneTagZh: "礼貌致谢")
                ]
            } else {
                pool = [
                    LiveNextReplySuggestion(targetText: isAdvanced ? "ممكن تشرحلي هذه النقطة بمثال من الحياة اليومية؟" : "ممكن مثال بسيط؟", vocalizedText: "مُمْكِن مِثَال بَسِيط؟", romanization: "mumkin mithal basit?", translationZh: "可以给我举个日常例子吗？", toneTagZh: "追问例句"),
                    LiveNextReplySuggestion(targetText: "كيف بقولها باللهجة الأردنية الطبيعية؟", vocalizedText: "كِيف بَقُولْهَا بِاللَّهْجَة الْأُرْدُنِيَّة؟", romanization: "kif baqulha bil-lahja il-urduniyya?", translationZh: "这句话用自然的约旦口语怎么说？", toneTagZh: "约旦变体"),
                    LiveNextReplySuggestion(targetText: "تمام فهمت، خلينا نكمل الموضوع", vocalizedText: "تَمَام فِهِمْت، خَلِّينَا نْكَمِّل", romanization: "tamam fihimt, khallina nkammil", translationZh: "明白啦，我们继续聊这个话题", toneTagZh: "推进对话")
                ]
            }
        } else {
            pool = [
                LiveNextReplySuggestion(targetText: isAdvanced ? "Could you give me a more idiomatic phrasing for that?" : "Can you say that more simply?", vocalizedText: "", romanization: "", translationZh: isAdvanced ? "能给我一个更地道的表达吗？" : "能用更简单的话说一遍吗？", toneTagZh: "地道表达"),
                LiveNextReplySuggestion(targetText: "Let's practice a follow-up question on this topic.", vocalizedText: "", romanization: "", translationZh: "我们接着这个话题再练一轮追问吧。", toneTagZh: "深入追问"),
                LiveNextReplySuggestion(targetText: "How would a native speaker reply in this situation?", vocalizedText: "", romanization: "", translationZh: "母语者在这种场景下通常会怎么回？", toneTagZh: "母语视角")
            ]
        }
        let filtered = pool.filter { !usedTexts.contains($0.targetText) }
        return filtered.isEmpty ? pool : filtered
    }

    func speakLocal(_ text: String) {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
        let utt = AVSpeechUtterance(string: clean)
        let locale = Self.resolvedVoiceLocale(langCode: selectedLangCode, accent: accent)
        utt.voice = AVSpeechSynthesisVoice(language: locale) ?? AVSpeechSynthesisVoice(language: currentPreset.speechLocale)
        utt.rate = Self.resolvedSpeechRate(speed: speed)
        synthesizer.speak(utt)
    }
}

// MARK: - Studio-Grade Native Live Voice Tutor View
struct EarthOneLiveVoiceTutorView: View {
    @ObservedObject var store: EarthOneAppStore
    @StateObject private var session = LiveVoiceTutorSession()

    var body: some View {
        let p = store.palette
        VStack(spacing: 0) {
            // Top Controls Bar: Language, Level, Accent, Speed, Voice
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    Picker("语种", selection: Binding(
                        get: { session.selectedLangCode },
                        set: { session.switchLanguage($0) }
                    )) {
                        ForEach(kLiveWorldLangPresets) { lang in
                            Text(lang.nameZh).tag(lang.code)
                        }
                    }.frame(width: 130)

                    Picker("等级", selection: $session.level) {
                        Text("初级 Beginner").tag("beginner")
                        Text("中级 Intermediate").tag("intermediate")
                        Text("高级 Advanced").tag("advanced")
                    }.frame(width: 155)

                    Picker("口音", selection: $session.accent) {
                        Text("约旦方言").tag("jordanian")
                        Text("标准语 MSA").tag("msa")
                        Text("埃及方言").tag("egyptian")
                        Text("美式英语").tag("american")
                        Text("英式英语").tag("british")
                    }.frame(width: 135)

                    Picker("语速", selection: $session.speed) {
                        Text("慢速").tag("slow")
                        Text("正常").tag("normal")
                        Text("较快").tag("fast")
                    }.frame(width: 105)

                    Picker("音色", selection: $session.voiceName) {
                        Text("Charon").tag("Charon")
                        Text("Aoede").tag("Aoede")
                        Text("Puck").tag("Puck")
                    }.frame(width: 115)

                    Picker("场景", selection: $session.scenario) {
                        ForEach(["约旦日常对话", "机场入境", "咖啡馆点单", "商务谈判", "医院沟通"], id: \.self) { s in
                            Text(s).tag(s)
                        }
                    }.frame(width: 150)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
            }
            .background(p.surface.opacity(0.6))

            // Live Call Stage Card
            HStack(spacing: 16) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 8) {
                        Circle().fill(session.status.color).frame(width: 10, height: 10)
                        Text(session.status.label).font(.system(size: 13.5, weight: .semibold)).foregroundColor(p.primaryText)
                    }
                    Text(session.notice).font(.system(size: 11.5)).foregroundColor(p.secondaryText).lineLimit(2)
                }

                Spacer()

                // Live Waveform Bars
                HStack(spacing: 3) {
                    ForEach(0..<10, id: \.self) { i in
                        let h = session.status == .idle ? 4 : max(4, CGFloat(session.micLevel) * 28 * CGFloat(0.5 + 0.5 * sin(Double(i) * 1.1)))
                        RoundedRectangle(cornerRadius: 2)
                            .fill(session.status == .listening ? Color.green : p.accent)
                            .frame(width: 4, height: h)
                            .animation(.easeOut(duration: 0.12), value: session.micLevel)
                    }
                }
                .frame(height: 30)

                // Call Controls
                if session.status == .idle {
                    Button(action: { session.startCall() }) {
                        Label("开始语音通话", systemImage: "phone.fill")
                            .padding(.horizontal, 12).padding(.vertical, 6)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.green)
                } else {
                    Button(action: { session.toggleMute() }) {
                        Image(systemName: session.isMuted ? "mic.slash.fill" : "mic.fill")
                            .foregroundColor(session.isMuted ? .red : p.primaryText)
                    }.buttonStyle(.bordered)
                    Button("打断") { session.interruptAssistant() }.buttonStyle(.bordered)
                    Button(action: { session.stopCall() }) {
                        Label("挂断", systemImage: "phone.down.fill")
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.red)
                }

                Button(action: { session.resetConversation() }) {
                    Image(systemName: "arrow.counterclockwise")
                }.buttonStyle(.bordered)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(p.surfaceElevated.opacity(0.8))

            Divider().opacity(0.25)

            // Dialogue Stream (with Vocalized Text + Romanization + Translation + Correction Card)
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(session.turns) { turn in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(turn.role == "user" ? "我 · \(turn.timestamp)" : "AI 口语导师 · \(turn.timestamp)")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundColor(turn.role == "user" ? p.accent : .green)
                                Spacer()
                                Button(action: { session.speakLocal(turn.text) }) {
                                    Image(systemName: "speaker.wave.2.fill").font(.system(size: 11))
                                }.buttonStyle(.plain)
                            }
                            Text(turn.vocalizedText.isEmpty ? turn.text : turn.vocalizedText)
                                .font(.system(size: 15.5, weight: .medium))
                                .foregroundColor(p.primaryText)
                                .textSelection(.enabled)
                            if !turn.romanization.isEmpty {
                                Text(turn.romanization).font(.system(size: 12)).foregroundColor(p.secondaryText).italic()
                            }
                            if !turn.translationZh.isEmpty {
                                Text(turn.translationZh).font(.system(size: 12.5)).foregroundColor(p.primaryText.opacity(0.85))
                            }
                            if let corr = turn.correction {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(corr.hasError ? "温柔纠错" : "表达很地道")
                                        .font(.system(size: 11, weight: .semibold))
                                        .foregroundColor(corr.hasError ? .orange : .green)
                                    if !corr.correctedWithHarakat.isEmpty {
                                        Text(corr.correctedWithHarakat).font(.system(size: 13.5, weight: .medium)).foregroundColor(p.primaryText)
                                    }
                                    if !corr.gentleTipZh.isEmpty {
                                        Text(corr.gentleTipZh).font(.system(size: 11.5)).foregroundColor(p.secondaryText)
                                    }
                                    if !corr.praiseZh.isEmpty {
                                        Text(corr.praiseZh).font(.system(size: 11.5)).foregroundColor(.green)
                                    }
                                }
                                .padding(9)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background((corr.hasError ? Color.orange : Color.green).opacity(0.1))
                                .cornerRadius(8)
                            }
                        }
                        .padding(12)
                        .background(turn.role == "user" ? p.accent.opacity(0.08) : p.surfaceElevated)
                        .cornerRadius(12)
                    }

                    if !session.draftReply.isEmpty {
                        Text(session.draftReply)
                            .font(.system(size: 14))
                            .foregroundColor(p.secondaryText)
                            .padding(10)
                            .background(p.surfaceElevated.opacity(0.6))
                            .cornerRadius(10)
                    }
                }
                .padding(16)
            }

            // Dynamic Next-Reply Suggestions (tap to send & speak immediately)
            if !session.suggestions.isEmpty {
                VStack(alignment: .leading, spacing: 5) {
                    Text(session.suggestionsLoading ? "正在同步下一句推荐（紧跟对话节奏）…" : "下一句你可以这样说（点击直接接话）：")
                        .font(.system(size: 11)).foregroundColor(p.secondaryText)
                        .padding(.horizontal, 16)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(session.suggestions) { s in
                                Button(action: { session.sendTextTurn(s.targetText) }) {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(s.toneTagZh).font(.system(size: 10, weight: .semibold)).foregroundColor(p.accent)
                                        Text(s.vocalizedText.isEmpty ? s.targetText : s.vocalizedText)
                                            .font(.system(size: 12.5, weight: .medium)).foregroundColor(p.primaryText).lineLimit(1)
                                        Text(s.translationZh).font(.system(size: 11)).foregroundColor(p.secondaryText).lineLimit(1)
                                    }
                                    .padding(.horizontal, 11).padding(.vertical, 7)
                                    .background(p.surfaceElevated).cornerRadius(10)
                                }.buttonStyle(.plain)
                            }
                        }
                        .padding(.horizontal, 16)
                    }
                }
                .padding(.vertical, 6)
            }

            // Optional Text Fallback Input
            HStack(spacing: 8) {
                TextField("也可以直接打字练习（或点击上方推荐接话）…", text: $session.textInput)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { session.sendTextTurn() }
                Button(session.isBusy ? "思考中…" : "发送") { session.sendTextTurn() }
                    .buttonStyle(.borderedProminent)
                    .disabled(session.isBusy)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
        }
        .onDisappear { session.stopCall(silent: true) }
    }
}
