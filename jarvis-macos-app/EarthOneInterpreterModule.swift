import Foundation
import SwiftUI
import AppKit
import AVFoundation
import Speech
import CoreImage.CIFilterBuiltins

// MARK: - Language Registry (Parity with server/interpreter/languages.ts)

struct InterpreterLanguageOption: Identifiable, Hashable {
    let code: String
    let nameZh: String
    let nameNative: String
    let speechLocale: String
    let isRTL: Bool
    var id: String { code }

    static let catalog: [InterpreterLanguageOption] = [
        .init(code: "zh", nameZh: "中文（普通话）", nameNative: "中文", speechLocale: "zh-CN", isRTL: false),
        .init(code: "zh-HK", nameZh: "粤语", nameNative: "粵語", speechLocale: "zh-HK", isRTL: false),
        .init(code: "zh-TW", nameZh: "繁体中文", nameNative: "繁體中文", speechLocale: "zh-TW", isRTL: false),
        .init(code: "ar", nameZh: "阿拉伯语", nameNative: "العربية", speechLocale: "ar-SA", isRTL: true),
        .init(code: "en", nameZh: "英语", nameNative: "English", speechLocale: "en-US", isRTL: false),
        .init(code: "es", nameZh: "西班牙语", nameNative: "Español", speechLocale: "es-ES", isRTL: false),
        .init(code: "fr", nameZh: "法语", nameNative: "Français", speechLocale: "fr-FR", isRTL: false),
        .init(code: "ru", nameZh: "俄语", nameNative: "Русский", speechLocale: "ru-RU", isRTL: false),
        .init(code: "ja", nameZh: "日语", nameNative: "日本語", speechLocale: "ja-JP", isRTL: false),
        .init(code: "ko", nameZh: "韩语", nameNative: "한국어", speechLocale: "ko-KR", isRTL: false),
        .init(code: "de", nameZh: "德语", nameNative: "Deutsch", speechLocale: "de-DE", isRTL: false),
        .init(code: "pt", nameZh: "葡萄牙语", nameNative: "Português", speechLocale: "pt-BR", isRTL: false),
        .init(code: "it", nameZh: "意大利语", nameNative: "Italiano", speechLocale: "it-IT", isRTL: false),
        .init(code: "tr", nameZh: "土耳其语", nameNative: "Türkçe", speechLocale: "tr-TR", isRTL: false),
        .init(code: "hi", nameZh: "印地语", nameNative: "हिन्दी", speechLocale: "hi-IN", isRTL: false),
        .init(code: "id", nameZh: "印尼语", nameNative: "Bahasa Indonesia", speechLocale: "id-ID", isRTL: false),
        .init(code: "vi", nameZh: "越南语", nameNative: "Tiếng Việt", speechLocale: "vi-VN", isRTL: false),
        .init(code: "th", nameZh: "泰语", nameNative: "ไทย", speechLocale: "th-TH", isRTL: false),
        .init(code: "fa", nameZh: "波斯语", nameNative: "فارسی", speechLocale: "fa-IR", isRTL: true),
        .init(code: "he", nameZh: "希伯来语", nameNative: "עברית", speechLocale: "he-IL", isRTL: true),
        .init(code: "ur", nameZh: "乌尔都语", nameNative: "اردو", speechLocale: "ur-PK", isRTL: true),
        .init(code: "ms", nameZh: "马来语", nameNative: "Bahasa Melayu", speechLocale: "ms-MY", isRTL: false),
        .init(code: "nl", nameZh: "荷兰语", nameNative: "Nederlands", speechLocale: "nl-NL", isRTL: false),
        .init(code: "pl", nameZh: "波兰语", nameNative: "Polski", speechLocale: "pl-PL", isRTL: false),
        .init(code: "uk", nameZh: "乌克兰语", nameNative: "Українська", speechLocale: "uk-UA", isRTL: false),
        .init(code: "sv", nameZh: "瑞典语", nameNative: "Svenska", speechLocale: "sv-SE", isRTL: false),
        .init(code: "no", nameZh: "挪威语", nameNative: "Norsk", speechLocale: "nb-NO", isRTL: false),
        .init(code: "da", nameZh: "丹麦语", nameNative: "Dansk", speechLocale: "da-DK", isRTL: false),
        .init(code: "fi", nameZh: "芬兰语", nameNative: "Suomi", speechLocale: "fi-FI", isRTL: false),
        .init(code: "el", nameZh: "希腊语", nameNative: "Ελληνικά", speechLocale: "el-GR", isRTL: false),
        .init(code: "cs", nameZh: "捷克语", nameNative: "Čeština", speechLocale: "cs-CZ", isRTL: false),
        .init(code: "ro", nameZh: "罗马尼亚语", nameNative: "Română", speechLocale: "ro-RO", isRTL: false),
        .init(code: "hu", nameZh: "匈牙利语", nameNative: "Magyar", speechLocale: "hu-HU", isRTL: false),
        .init(code: "bg", nameZh: "保加利亚语", nameNative: "Български", speechLocale: "bg-BG", isRTL: false),
        .init(code: "hr", nameZh: "克罗地亚语", nameNative: "Hrvatski", speechLocale: "hr-HR", isRTL: false),
        .init(code: "sr", nameZh: "塞尔维亚语", nameNative: "Српски", speechLocale: "sr-RS", isRTL: false),
        .init(code: "sk", nameZh: "斯洛伐克语", nameNative: "Slovenčina", speechLocale: "sk-SK", isRTL: false),
        .init(code: "sl", nameZh: "斯洛文尼亚语", nameNative: "Slovenščina", speechLocale: "sl-SI", isRTL: false),
        .init(code: "lt", nameZh: "立陶宛语", nameNative: "Lietuvių", speechLocale: "lt-LT", isRTL: false),
        .init(code: "lv", nameZh: "拉脱维亚语", nameNative: "Latviešu", speechLocale: "lv-LV", isRTL: false),
        .init(code: "et", nameZh: "爱沙尼亚语", nameNative: "Eesti", speechLocale: "et-EE", isRTL: false),
        .init(code: "bn", nameZh: "孟加拉语", nameNative: "বাংলা", speechLocale: "bn-BD", isRTL: false),
        .init(code: "ta", nameZh: "泰米尔语", nameNative: "தமிழ்", speechLocale: "ta-IN", isRTL: false),
        .init(code: "te", nameZh: "泰卢固语", nameNative: "తెలుగు", speechLocale: "te-IN", isRTL: false),
        .init(code: "mr", nameZh: "马拉地语", nameNative: "मराठी", speechLocale: "mr-IN", isRTL: false),
        .init(code: "gu", nameZh: "古吉拉特语", nameNative: "ગુજરાતી", speechLocale: "gu-IN", isRTL: false),
        .init(code: "kn", nameZh: "卡纳达语", nameNative: "ಕನ್ನಡ", speechLocale: "kn-IN", isRTL: false),
        .init(code: "ml", nameZh: "马拉雅拉姆语", nameNative: "മലയാളം", speechLocale: "ml-IN", isRTL: false),
        .init(code: "pa", nameZh: "旁遮普语", nameNative: "ਪੰਜਾਬੀ", speechLocale: "pa-IN", isRTL: false),
        .init(code: "tl", nameZh: "菲律宾语", nameNative: "Filipino", speechLocale: "fil-PH", isRTL: false),
        .init(code: "my", nameZh: "缅甸语", nameNative: "မြန်မာ", speechLocale: "my-MM", isRTL: false),
        .init(code: "km", nameZh: "高棉语", nameNative: "ខ្មែរ", speechLocale: "km-KH", isRTL: false),
        .init(code: "lo", nameZh: "老挝语", nameNative: "ລາວ", speechLocale: "lo-LA", isRTL: false),
        .init(code: "ne", nameZh: "尼泊尔语", nameNative: "नेपाली", speechLocale: "ne-NP", isRTL: false),
        .init(code: "si", nameZh: "僧伽罗语", nameNative: "සිංහල", speechLocale: "si-LK", isRTL: false),
        .init(code: "sw", nameZh: "斯瓦希里语", nameNative: "Kiswahili", speechLocale: "sw-KE", isRTL: false),
        .init(code: "am", nameZh: "阿姆哈拉语", nameNative: "አማርኛ", speechLocale: "am-ET", isRTL: false),
        .init(code: "af", nameZh: "南非荷兰语", nameNative: "Afrikaans", speechLocale: "af-ZA", isRTL: false),
        .init(code: "az", nameZh: "阿塞拜疆语", nameNative: "Azərbaycan", speechLocale: "az-AZ", isRTL: false),
        .init(code: "kk", nameZh: "哈萨克语", nameNative: "Қазақ", speechLocale: "kk-KZ", isRTL: false),
        .init(code: "uz", nameZh: "乌兹别克语", nameNative: "Oʻzbek", speechLocale: "uz-UZ", isRTL: false),
        .init(code: "ka", nameZh: "格鲁吉亚语", nameNative: "ქართული", speechLocale: "ka-GE", isRTL: false),
        .init(code: "hy", nameZh: "亚美尼亚语", nameNative: "Հայերեն", speechLocale: "hy-AM", isRTL: false),
        .init(code: "mn", nameZh: "蒙古语", nameNative: "Монгол", speechLocale: "mn-MN", isRTL: false),
        .init(code: "ca", nameZh: "加泰罗尼亚语", nameNative: "Català", speechLocale: "ca-ES", isRTL: false),
        .init(code: "gl", nameZh: "加利西亚语", nameNative: "Galego", speechLocale: "gl-ES", isRTL: false),
        .init(code: "eu", nameZh: "巴斯克语", nameNative: "Euskara", speechLocale: "eu-ES", isRTL: false),
        .init(code: "is", nameZh: "冰岛语", nameNative: "Íslenska", speechLocale: "is-IS", isRTL: false),
        .init(code: "ga", nameZh: "爱尔兰语", nameNative: "Gaeilge", speechLocale: "ga-IE", isRTL: false),
        .init(code: "cy", nameZh: "威尔士语", nameNative: "Cymraeg", speechLocale: "cy-GB", isRTL: false),
        .init(code: "sq", nameZh: "阿尔巴尼亚语", nameNative: "Shqip", speechLocale: "sq-AL", isRTL: false),
        .init(code: "mk", nameZh: "马其顿语", nameNative: "Македонски", speechLocale: "mk-MK", isRTL: false),
        .init(code: "ps", nameZh: "普什图语", nameNative: "پښتو", speechLocale: "ps-AF", isRTL: true),
        .init(code: "ku", nameZh: "库尔德语", nameNative: "کوردی", speechLocale: "ku-IQ", isRTL: true)
    ]

    static func find(_ code: String) -> InterpreterLanguageOption {
        catalog.first(where: { $0.code == code }) ?? catalog[0]
    }
}

enum InterpreterMode: String, CaseIterable, Identifiable {
    case realtime = "realtime"
    case faceToFace = "face_to_face"
    case classroom = "classroom"
    case meeting = "meeting"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .realtime: return "同传"
        case .faceToFace: return "面对面"
        case .classroom: return "课堂"
        case .meeting: return "会议"
        }
    }
}

enum AetherViewLayout: String, CaseIterable, Identifiable {
    case immersive = "immersive"
    case faceToFace = "face_to_face"
    case dualColumn = "dual_column"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .immersive: return "沉浸"
        case .faceToFace: return "面对面 180°"
        case .dualColumn: return "对照双栏"
        }
    }
    var icon: String {
        switch self {
        case .immersive: return "sparkles.rectangle.stack"
        case .faceToFace: return "person.2.wave.2"
        case .dualColumn: return "rectangle.split.2x1"
        }
    }
}

enum InterpreterTone: String, CaseIterable, Identifiable {
    case natural = "natural"
    case formal = "formal"
    case casual = "casual"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .natural: return "自然"
        case .formal: return "正式"
        case .casual: return "口语"
        }
    }
}

struct InterpreterSegmentItem: Identifiable {
    let id: String
    let direction: String // "A" or "B"
    let sourceLang: String
    let targetLang: String
    let sourceText: String
    let translatedText: String
    let provider: String
    let timestamp: Date
}

struct InterpreterGlossaryItem: Identifiable {
    let id: String
    let source: String
    let target: String
    let domainTag: String
}

struct InterpreterSessionItem: Identifiable {
    let id: String
    let title: String
    let mode: String
    let myLanguage: String
    let otherLanguage: String
    let updatedAt: String
}

enum InterpreterNativeStage: String {
    case idle = "待机就绪"
    case microphoneUnavailable = "未检测到麦克风"
    case permissionRequired = "需要麦克风 / 语音识别权限"
    case connectingMicrophone = "正在连接麦克风…"
    case listening = "正在聆听（真实帧已接通）"
    case speechDetected = "已检测到人声"
    case recognizingSpeech = "正在连续识别语音"
    case translating = "正在实时流式翻译"
    case translationReady = "译文已就绪"
    case reconnecting = "设备变更恢复中…"
    case recoverableError = "可恢复异常"
}

struct InterpreterNativeDiagnostics {
    var stage: InterpreterNativeStage = .idle
    var micPermission: String = "未检测"
    var speechPermission: String = "未检测"
    var activeInputDeviceName: String = "系统默认麦克风"
    var availableInputDevices: [String] = []
    var engineRunning: Bool = false
    var sampleRateHz: Int = 0
    var bufferSizeFrames: Int = 512
    var inputRms: Float = 0
    var inputPeak: Float = 0
    var clippingDetected: Bool = false
    var frameArrivalFps: Double = 0
    var framesCaptured: Int = 0
    var framesFedToAsr: Int = 0
    var silenceDetected: Bool = true
    var voiceActivityDetected: Bool = false
    var lastFrameAt: Date? = nil
    var timeToFirstFrameMs: Int? = nil
    var recognitionStatus: String = "待机"
    var interruptionsRecovered: Int = 0
    var lastError: String = ""
    var latencySamplesMs: [Int] = []

    var p50Ms: Int? { percentile(0.50) }
    var p95Ms: Int? { percentile(0.95) }
    var p99Ms: Int? { percentile(0.99) }

    private func percentile(_ q: Double) -> Int? {
        guard !latencySamplesMs.isEmpty else { return nil }
        let sorted = latencySamplesMs.sorted()
        let idx = min(sorted.count - 1, max(0, Int(ceil(q * Double(sorted.count))) - 1))
        return sorted[idx]
    }

    mutating func recordLatency(_ ms: Int) {
        guard ms > 0 else { return }
        latencySamplesMs.append(ms)
        if latencySamplesMs.count > 200 {
            latencySamplesMs.removeFirst()
        }
    }
}

/// Thread-safe audio-thread bridge for zero-latency CoreAudio -> Apple Neural SFSpeechRecognizer feed
final class InterpreterAudioTapBridge: @unchecked Sendable {
    private let lock = NSLock()
    private var reqA: SFSpeechAudioBufferRecognitionRequest?
    private var reqB: SFSpeechAudioBufferRecognitionRequest?
    private var suppressEcho: Bool = false
    private var frameCount: Int = 0
    private var fedCount: Int = 0

    func setRequests(_ a: SFSpeechAudioBufferRecognitionRequest?, _ b: SFSpeechAudioBufferRecognitionRequest?) {
        lock.lock()
        reqA = a
        reqB = b
        lock.unlock()
    }

    func setSuppressEcho(_ flag: Bool) {
        lock.lock()
        suppressEcho = flag
        lock.unlock()
    }

    func resetCounters() {
        lock.lock()
        frameCount = 0
        fedCount = 0
        lock.unlock()
    }

    func appendIfAllowed(_ buffer: AVAudioPCMBuffer) -> (suppressed: Bool, captured: Int, fed: Int) {
        lock.lock()
        frameCount += 1
        let suppressed = suppressEcho
        let a = reqA
        let b = reqB
        if !suppressed && (a != nil || b != nil) {
            fedCount += 1
        }
        let c = frameCount
        let f = fedCount
        lock.unlock()
        if !suppressed {
            a?.append(buffer)
            b?.append(buffer)
        }
        return (suppressed, c, f)
    }
}

// MARK: - Live Interpreter Store (Parity with server/interpreter/routes.ts & sovereign/routes.ts)

@MainActor
final class EarthOneInterpreterStore: ObservableObject {
    static let shared = EarthOneInterpreterStore()

    @Published var mode: InterpreterMode = .realtime
    @Published var aetherLayout: AetherViewLayout = {
        if let raw = UserDefaults.standard.string(forKey: "earth_one_aether_layout"),
           let parsed = AetherViewLayout(rawValue: raw) {
            return parsed
        }
        return .immersive
    }() {
        didSet {
            UserDefaults.standard.set(aetherLayout.rawValue, forKey: "earth_one_aether_layout")
        }
    }
    @Published var tone: InterpreterTone = .natural
    @Published var myLangCode: String = "zh" {
        didSet { if isListening && myLangCode != oldValue { restartOnDeviceASRForLanguageChange() } }
    }
    @Published var otherLangCode: String = "ar" {
        didSet { if isListening && otherLangCode != oldValue { restartOnDeviceASRForLanguageChange() } }
    }
    @Published var autoDetectSource: Bool = true
    @Published var activeSpeakerIsMe: Bool = true
    @Published var autoSpeakTarget: Bool = true

    @Published var textInput: String = ""
    @Published var liveSourceCaption: String = ""
    @Published var liveTargetCaption: String = ""
    @Published var stableTargetPrefix: String = ""
    @Published var provisionalTargetSuffix: String = ""
    @Published var detectedDialectBadge: String = ""
    @Published var lastLatencyMs: Int = 0
    @Published var isListening: Bool = false
    @Published var isTranslating: Bool = false
    @Published var statusMessage: String = ""

    @Published var segments: [InterpreterSegmentItem] = []
    @Published var glossary: [InterpreterGlossaryItem] = []
    @Published var sessions: [InterpreterSessionItem] = []
    @Published var activeSessionId: String? = nil

    @Published var showGlossaryDrawer: Bool = false
    @Published var showHistoryDrawer: Bool = false
    @Published var showCompanionDrawer: Bool = false
    @Published var showDiagnosticsDrawer: Bool = false
    @Published var chineseOnlyOutput: Bool = false
    @Published var diagnostics: InterpreterNativeDiagnostics = InterpreterNativeDiagnostics()
    private var engineConfigObserver: NSObjectProtocol?
    private var deviceDisconnectObserver: NSObjectProtocol?
    private var micStartRequestedAt: Date = Date()
    private var recentFrameTimestamps: [TimeInterval] = []
    private var lastNonSilentFrameAt: Date = .distantPast
    private var firstFrameObservedForSession: Bool = false
    @Published var companionShareURL: String = ""
    @Published var companionRoomMode: String = "pair_bidirectional"
    @Published var companionGuestCount: Int = 0
    @Published var companionBusy: Bool = false
    @Published var audioLevel: Float = 0.0
    @Published var newGlossarySource: String = ""
    @Published var newGlossaryTarget: String = ""

    // Post-Session AI Dossier, Publication PDF & Copilot
    @Published var showAIDossierDrawer: Bool = false
    @Published var dossierBusy: Bool = false
    @Published var pdfBusy: Bool = false
    @Published var dossierTitle: String = ""
    @Published var dossierSummary: String = ""
    @Published var dossierHighlights: [String] = []
    @Published var dossierTerms: [String] = []
    @Published var lastExportedPDFPath: String = ""
    @Published var copilotQuestion: String = ""
    @Published var copilotAnswer: String = ""
    @Published var copilotBusy: Bool = false

    // Single-in-flight trailing-dirty fast caption scheduler (zero self-abort, instant while speaking)
    private var fastCaptionInFlight: Bool = false

    func selectMode(_ newMode: InterpreterMode) {
        mode = newMode
        if newMode == .faceToFace {
            aetherLayout = .faceToFace
        } else if aetherLayout == .faceToFace {
            aetherLayout = .immersive
        }
    }

    func applyZhArBidirectionalPreset() {
        myLangCode = "zh"
        otherLangCode = "ar"
        autoDetectSource = true
        activeSpeakerIsMe = true
        statusMessage = "毫秒同传已就绪：中 ⇄ 阿双向自动识别"
        if isListening {
            restartOnDeviceASRForLanguageChange()
        }
    }

    static func microphonePermissionStatusDescription(_ status: AVAuthorizationStatus) -> String {
        switch status {
        case .authorized: return "麦克风已授权，实时语音可用"
        case .notDetermined: return "正在请求麦克风权限…"
        case .denied, .restricted: return "未获得麦克风权限，请在 系统设置 → 隐私与安全性 → 麦克风 中允许 EARTH ONE"
        @unknown default: return "麦克风状态未知"
        }
    }
    private var fastCaptionPendingText: String = ""
    private var fastCaptionLastDispatched: String = ""
    private var fastCaptionLastTime: Date = .distantPast
    private var fastCaptionCache: [String: String] = [:]
    private var fastCaptionCacheOrder: [String] = []
    private var hasReceivedAuthoritativeOutputForTurn: Bool = false
    private var lastLiveTargetFullText: String = ""
    private var turnAudioFirstDetectedAt: Date? = nil

    // Ported directly from server/interpreter/v3/subtitleStateMachine.ts (LocalAgreement-2)
    private func isWordBoundary(_ ch: Character) -> Bool {
        " .,!?;:，。！？；：、؟،-—()[]«»\"'".contains(ch)
    }

    private func isCJK(_ text: String) -> Bool {
        text.unicodeScalars.contains { sc in
            (0x3040...0x30FF).contains(sc.value) ||
            (0x3400...0x4DBF).contains(sc.value) ||
            (0x4E00...0x9FFF).contains(sc.value) ||
            (0xAC00...0xD7AF).contains(sc.value)
        }
    }

    private func computeStablePrefixBoundary(_ prev: String, _ next: String) -> String {
        let a = Array(prev.trimmingCharacters(in: .whitespacesAndNewlines))
        let b = Array(next.trimmingCharacters(in: .whitespacesAndNewlines))
        if a.isEmpty || b.isEmpty { return "" }
        let maxLen = min(a.count, b.count)
        var i = 0
        while i < maxLen && a[i] == b[i] { i += 1 }
        if i == 0 { return "" }
        let raw = String(b[0..<i])
        if isCJK(raw) {
            return raw.trimmingCharacters(in: .whitespaces)
        }
        var cut = i
        while cut > 0 && !isWordBoundary(b[cut - 1]) { cut -= 1 }
        return String(b[0..<cut]).trimmingCharacters(in: .whitespaces)
    }

    private func applyLiveTargetUpdate(_ nextFull: String) {
        let clean = nextFull.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        if lastLatencyMs == 0, let started = turnAudioFirstDetectedAt {
            lastLatencyMs = max(1, Int(Date().timeIntervalSince(started) * 1000))
        }
        let agreed = computeStablePrefixBoundary(lastLiveTargetFullText, clean)
        var nextStable = stableTargetPrefix
        if !nextStable.isEmpty && clean.hasPrefix(nextStable) {
            if agreed.count > nextStable.count && clean.hasPrefix(agreed) {
                nextStable = agreed
            }
        } else if agreed.count >= 2 && clean.hasPrefix(agreed) {
            nextStable = agreed
        } else if !nextStable.isEmpty {
            nextStable = computeStablePrefixBoundary(nextStable, clean)
        }
        lastLiveTargetFullText = clean
        liveTargetCaption = clean
        stableTargetPrefix = nextStable
        if !nextStable.isEmpty && clean.hasPrefix(nextStable) {
            provisionalTargetSuffix = String(clean.dropFirst(nextStable.count))
        } else {
            provisionalTargetSuffix = clean
        }
    }

    private func resetLiveTargetState() {
        liveTargetCaption = ""
        stableTargetPrefix = ""
        provisionalTargetSuffix = ""
        lastLiveTargetFullText = ""
        turnAudioFirstDetectedAt = nil
        lastLatencyMs = 0
    }

    // Ported from server/interpreter/v3/arabicLinguistics.ts (0ms on-device dialect & register detection)
    private func detectDialectBadge(for text: String) {
        let joTokens = ["هسا", "هسع", "بدي", "بدنا", "بدكم", "عشان هيك", "عشان", "شو", "ليش", "وين", "قديش", "لسا", "لسه", "فش", "هلق", "كرمال"]
        for tok in joTokens {
            if text.contains(tok) {
                detectedDialectBadge = "约旦/黎凡特口语 · 已自然意译"
                return
            }
        }
        if text.unicodeScalars.contains(where: { (0x0600...0x06FF).contains($0.value) }) {
            detectedDialectBadge = "标准阿拉伯语 (MSA)"
        } else {
            detectedDialectBadge = ""
        }
    }

    private var audioRecorder: AVAudioRecorder?
    private var vadTimer: Timer?
    private var currentChunkURL: URL?
    private var chunkStartedAt: Date = Date()
    private var lastVoiceAt: Date = .distantPast
    private var hasSpeechInChunk: Bool = false
    private var isUploadingChunk: Bool = false
    private var partialDebounceTask: Task<Void, Never>?
    private var finalizeTimer: Timer?
    private var lastCommittedUtterance: String = ""

    // Instant Millisecond On-Device Apple Neural ASR (Zero Cloud Wait, Dual-Channel Auto-Detect!)
    private var speechRecognizerA: SFSpeechRecognizer?
    private var speechRecognizerB: SFSpeechRecognizer?
    private var speechRequestA: SFSpeechAudioBufferRecognitionRequest?
    private var speechRequestB: SFSpeechAudioBufferRecognitionRequest?
    private var speechTaskA: SFSpeechRecognitionTask?
    private var speechTaskB: SFSpeechRecognitionTask?
    private var activeSpeechChannel: String = "A" // "A" = myLang -> otherLang, "B" = otherLang -> myLang
    private var speechGeneration: Int = 0
    private var lastSpeechDeltaAt: Date = .distantPast
    private var silenceCommitTimer: Timer?
    private var isRestartingOnDeviceASR: Bool = false
    private let audioTapBridge = InterpreterAudioTapBridge()

    // Persistent HTTP/2 Keep-Alive URLSession for sub-150ms streaming partial translation
    private let fastTranslateSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 4.0
        cfg.timeoutIntervalForResource = 6.0
        cfg.httpMaximumConnectionsPerHost = 6
        cfg.waitsForConnectivity = false
        return URLSession(configuration: cfg)
    }()

    // Primary WebSocket V3 Live Streaming Engine (/ws/interpreter -> optional cloud companion sync)
    private var wsTask: URLSessionWebSocketTask?
    private var wsReceiveTask: Task<Void, Never>?
    private var wsPingTimer: Timer?
    private var wsConnected: Bool = false
    private var wsReady: Bool = false
    private var wsUsingFallback: Bool = false
    private var wsFallbackCheckTask: Task<Void, Never>?
    private var liveAudioEngine: AVAudioEngine?
    private var audioConverter: AVAudioConverter?
    private var targetPCMFormat: AVAudioFormat?
    @Published var historySearchQuery: String = ""
    @Published var isSpeakingTTS: Bool = false {
        didSet {
            audioTapBridge.setSuppressEcho(isSpeakingTTS && EarthOneInterpreterCognitiveStore.shared.speakerAntiEcho)
        }
    }
    private var pcmAccumulator = Data()
    // BIN_UP_AUTO=0x01 when autoDetectSource is active; otherwise BIN_UP_A=0x02 / BIN_UP_B=0x03
    private var wsBinaryHeaderByte: UInt8 {
        if autoDetectSource { return 0x01 }
        return activeSpeakerIsMe ? 0x02 : 0x03
    }

    private init() {
        Task {
            await loadGlossary()
            await loadSessions()
        }
    }

    var currentSourceLang: InterpreterLanguageOption {
        InterpreterLanguageOption.find(activeSpeakerIsMe ? myLangCode : otherLangCode)
    }

    var currentTargetLang: InterpreterLanguageOption {
        InterpreterLanguageOption.find(activeSpeakerIsMe ? otherLangCode : myLangCode)
    }

    // MARK: - Authenticated API Helper

    private func requestJSON(path: String, method: String = "GET", jsonBody: [String: Any]? = nil) async -> (Int, Data)? {
        let base = EarthOneAppStore.shared.baseURL
        guard let url = URL(string: "\(base)\(path)") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 12
        req.httpShouldHandleCookies = true
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue(base, forHTTPHeaderField: "Origin")
        req.setValue("\(base)/", forHTTPHeaderField: "Referer")
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token"); if !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body = jsonBody {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            return (code, data)
        } catch {
            return nil
        }
    }

    // MARK: - Session Management

    func ensureActiveSession() async -> String? {
        if let existing = activeSessionId { return existing }
        let serverMode = (mode == .realtime) ? "face_to_face" : mode.rawValue
        let body: [String: Any] = [
            "mode": serverMode,
            "myLanguage": myLangCode,
            "otherLanguage": otherLangCode,
            "sourceLanguage": autoDetectSource ? "auto" : currentSourceLang.code,
            "targetLanguage": currentTargetLang.code,
            "arabicDialect": EarthOneInterpreterCognitiveStore.shared.arabicDialect.rawValue,
            "bidirectional": true
        ]
        guard let (code, data) = await requestJSON(path: "/api/interpreter/sessions", method: "POST", jsonBody: body),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let sess = obj["session"] as? [String: Any],
              let sid = sess["id"] as? String else {
            return nil
        }
        activeSessionId = sid
        await loadSessions()
        return sid
    }

    func openHistorySession(id: String) async {
        stopListening()
        guard let (code, data) = await requestJSON(path: "/api/interpreter/sessions/\(id)"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            statusMessage = "加载历史会话失败"
            return
        }
        let sess = (obj["session"] as? [String: Any]) ?? obj
        activeSessionId = id
        if let ml = sess["myLanguage"] as? String, !ml.isEmpty { myLangCode = ml }
        if let ol = sess["otherLanguage"] as? String, !ol.isEmpty { otherLangCode = ol }
        let rawSegs = (obj["segments"] as? [[String: Any]]) ?? (sess["segments"] as? [[String: Any]]) ?? []
        segments = rawSegs.compactMap { row in
            let sText = (row["sourceText"] as? String) ?? ""
            let tText = (row["translatedText"] as? String) ?? ""
            guard !sText.isEmpty || !tText.isEmpty else { return nil }
            return InterpreterSegmentItem(
                id: (row["id"] as? String) ?? UUID().uuidString,
                direction: (row["direction"] as? String) ?? "A",
                sourceLang: (row["sourceLanguage"] as? String) ?? myLangCode,
                targetLang: (row["targetLanguage"] as? String) ?? otherLangCode,
                sourceText: sText,
                translatedText: tText,
                provider: (row["provider"] as? String) ?? "archive",
                timestamp: Date()
            )
        }
        showHistoryDrawer = false
        statusMessage = "已载入历史会话（\(segments.count) 条双语记录）"
    }

    func startNewSession() async {
        stopListening()
        segments.removeAll()
        liveSourceCaption = ""
        liveTargetCaption = ""
        activeSessionId = nil
        statusMessage = "已开启新同传会话"
        _ = await ensureActiveSession()
    }

    func loadSessions() async {
        guard let (code, data) = await requestJSON(path: "/api/interpreter/sessions"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = obj["sessions"] as? [[String: Any]] else { return }
        sessions = list.compactMap { row in
            guard let id = row["id"] as? String else { return nil }
            return InterpreterSessionItem(
                id: id,
                title: (row["title"] as? String) ?? "同传会话",
                mode: (row["mode"] as? String) ?? "realtime",
                myLanguage: (row["myLanguage"] as? String) ?? "zh",
                otherLanguage: (row["otherLanguage"] as? String) ?? "ar",
                updatedAt: String(((row["updatedAt"] as? String) ?? "").prefix(16)).replacingOccurrences(of: "T", with: " ")
            )
        }
    }

    func deleteSession(id: String) async {
        _ = await requestJSON(path: "/api/interpreter/sessions/\(id)", method: "DELETE")
        sessions.removeAll(where: { $0.id == id })
        if activeSessionId == id { activeSessionId = nil }
    }

    // MARK: - Cross-Device QR Companion Share Room

    func createOrRefreshCompanionRoom(roomMode: String? = nil) async {
        companionBusy = true
        defer { companionBusy = false }
        let targetMode = roomMode ?? companionRoomMode
        companionRoomMode = targetMode
        guard let sid = await ensureActiveSession() else {
            statusMessage = "请先登录或检查网络后再开启同伴扫码房间"
            return
        }
        guard let (code, data) = await requestJSON(
            path: "/api/interpreter/sessions/\(sid)/companion-token",
            method: "POST",
            jsonBody: ["roomMode": targetMode]
        ) else {
            statusMessage = "网络异常，无法生成同伴扫码链接"
            return
        }
        let obj = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        guard (200..<300).contains(code), let sharePath = obj["sharePath"] as? String else {
            statusMessage = (obj["error"] as? String) ?? "开启同伴房间失败（HTTP \(code)）"
            return
        }
        let base = EarthOneAppStore.shared.baseURL
        companionShareURL = sharePath.hasPrefix("http") ? sharePath : "\(base)\(sharePath)"
        companionGuestCount = (obj["guestCount"] as? Int) ?? 0
        statusMessage = "同伴扫码房间已就绪（\(targetMode == "broadcast_multilingual" ? "多语广播" : "双向对讲")）"
    }

    func switchCompanionMode(_ nextMode: String) async {
        companionRoomMode = nextMode
        guard let sid = activeSessionId else {
            await createOrRefreshCompanionRoom(roomMode: nextMode)
            return
        }
        _ = await requestJSON(
            path: "/api/interpreter/sessions/\(sid)/companion-mode",
            method: "PATCH",
            jsonBody: ["roomMode": nextMode]
        )
        statusMessage = "已切换房间模式：\(nextMode == "broadcast_multilingual" ? "多语广播" : "双向对讲")"
    }

    // MARK: - Glossary Memory

    func loadGlossary() async {
        guard let (code, data) = await requestJSON(path: "/api/interpreter/sovereign/glossary"),
              (200..<300).contains(code),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = obj["terms"] as? [[String: Any]] else { return }
        glossary = list.compactMap { row in
            guard let id = row["id"] as? String,
                  let s = row["source"] as? String,
                  let t = row["target"] as? String else { return nil }
            return InterpreterGlossaryItem(id: id, source: s, target: t, domainTag: (row["domainTag"] as? String) ?? "")
        }
    }

    func addGlossaryTerm() async {
        let s = newGlossarySource.trimmingCharacters(in: .whitespacesAndNewlines)
        let t = newGlossaryTarget.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty, !t.isEmpty else { return }
        newGlossarySource = ""
        newGlossaryTarget = ""
        if let (code, _) = await requestJSON(
            path: "/api/interpreter/sovereign/glossary",
            method: "POST",
            jsonBody: ["source": s, "target": t, "domainTag": "custom"]
        ), (200..<300).contains(code) {
            await loadGlossary()
            statusMessage = "已记住术语：\(s) → \(t)"
        }
    }

    func deleteGlossaryTerm(id: String) async {
        _ = await requestJSON(path: "/api/interpreter/sovereign/glossary/\(id)", method: "DELETE")
        glossary.removeAll(where: { $0.id == id })
    }

    // MARK: - Dual-Speed Translation Engine

    private func recentTurnsPayload() -> [[String: String]] {
        segments.suffix(4).map { ["source": $0.sourceText, "target": $0.translatedText] }
    }

    private func glossaryPayload() -> [[String: String]] {
        glossary.prefix(20).map { ["source": $0.source, "target": $0.target] }
    }

    func translateText(_ raw: String, lane: String = "semantic_speech", commitSegment: Bool = true, speak: Bool = true) async {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        if commitSegment { isTranslating = true }
        defer { if commitSegment { isTranslating = false } }

        let srcCode = autoDetectSource ? "auto" : currentSourceLang.code
        let tgtCode = currentTargetLang.code
        let tgtNameZh = currentTargetLang.nameZh

        // 1. Primary: Sovereign Dual-Speed Translate (/api/interpreter/sovereign/translate)
        let sovBody: [String: Any] = [
            "text": text,
            "sourceLanguage": srcCode,
            "targetLanguage": tgtCode,
            "lane": lane,
            "mode": mode == .faceToFace ? "realtime" : mode.rawValue,
            "tone": tone.rawValue,
            "glossary": glossaryPayload(),
            "previousTurns": recentTurnsPayload()
        ]
        var translated: String? = nil
        var detectedSrc = srcCode
        var providerLabel = "ONE Sovereign"
        var lastError = ""

        if let (code, data) = await requestJSON(path: "/api/interpreter/sovereign/translate", method: "POST", jsonBody: sovBody) {
            let obj = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
            if (200..<300).contains(code) {
                translated = (obj["translatedText"] as? String) ?? (obj["translation"] as? String)
                detectedSrc = (obj["detectedSourceLanguage"] as? String) ?? detectedSrc
                providerLabel = (obj["provider"] as? String) ?? (obj["engine"] as? String) ?? providerLabel
            } else {
                lastError = "Sovereign HTTP \(code): \((obj["error"] as? String) ?? "rejected")"
            }
        } else {
            lastError = "Sovereign 网络不可达"
        }

        // 2. Fallback: Universal Interpreter Translate (/api/interpreter/translate-text)
        if translated == nil || translated?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == true {
            var uniBody: [String: Any] = [
                "text": text,
                "sourceLanguage": srcCode,
                "targetLanguage": tgtCode,
                "direction": activeSpeakerIsMe ? "A" : "B",
                "saveSegment": commitSegment
            ]
            if let sid = activeSessionId { uniBody["sessionId"] = sid }
            if let (code, data) = await requestJSON(path: "/api/interpreter/translate-text", method: "POST", jsonBody: uniBody) {
                let obj = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
                if (200..<300).contains(code) {
                    translated = (obj["translatedText"] as? String) ?? (obj["translation"] as? String)
                    detectedSrc = (obj["detectedSourceLanguage"] as? String) ?? detectedSrc
                    providerLabel = (obj["provider"] as? String) ?? "ONE Universal"
                } else {
                    lastError = "Universal HTTP \(code): \((obj["error"] as? String) ?? "rejected")"
                }
            }
        }

        // 3. Legacy Fallback: /api/ai/translate
        if translated == nil || translated?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == true {
            if let (code, data) = await requestJSON(path: "/api/ai/translate", method: "POST", jsonBody: ["text": text, "targetLang": tgtNameZh]) {
                let obj = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
                if (200..<300).contains(code), let tr = obj["translation"] as? String {
                    translated = tr
                    providerLabel = "ONE AI"
                } else {
                    lastError = "AI HTTP \(code): \((obj["error"] as? String) ?? "rejected")"
                }
            }
        }

        // 4. Last-resort direct neural fallback if all 3 ONE endpoints are unreachable/rejected
        if translated == nil || translated?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == true {
            var c = URLComponents()
            c.scheme = "https"
            c.host = "translate.googleapis.com"
            c.path = "/translate_a/single"
            c.queryItems = [
                URLQueryItem(name: "client", value: "gtx"),
                URLQueryItem(name: "sl", value: srcCode == "auto" ? "auto" : currentSourceLang.speechLocale),
                URLQueryItem(name: "tl", value: tgtCode),
                URLQueryItem(name: "dt", value: "t"),
                URLQueryItem(name: "q", value: text)
            ]
            if let gUrl = c.url {
                var gReq = URLRequest(url: gUrl)
                gReq.timeoutInterval = 8
                if let (gData, gResp) = try? await URLSession.shared.data(for: gReq),
                   let gCode = (gResp as? HTTPURLResponse)?.statusCode, (200..<300).contains(gCode),
                   let arr = try? JSONSerialization.jsonObject(with: gData) as? [Any],
                   let sentences = arr.first as? [Any] {
                    let joined = sentences.compactMap { ($0 as? [Any])?.first as? String }.joined()
                    if !joined.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        translated = joined
                        providerLabel = "实时直连备用"
                    }
                }
            }
        }

        guard let finalText = translated?.trimmingCharacters(in: .whitespacesAndNewlines), !finalText.isEmpty else {
            statusMessage = lastError.isEmpty ? "翻译接口未返回内容，请检查网络或证书" : lastError
            return
        }

        if commitSegment {
            let item = InterpreterSegmentItem(
                id: UUID().uuidString,
                direction: activeSpeakerIsMe ? "A" : "B",
                sourceLang: detectedSrc,
                targetLang: tgtCode,
                sourceText: text,
                translatedText: finalText,
                provider: providerLabel,
                timestamp: Date()
            )
            segments.append(item)
            liveSourceCaption = ""
            liveTargetCaption = ""
            statusMessage = "\(InterpreterLanguageOption.find(detectedSrc == "auto" ? currentSourceLang.code : detectedSrc).nameZh) → \(tgtNameZh) · \(providerLabel)"
            if speak && autoSpeakTarget {
                EarthOneHumanVoiceEngine.shared.speak(text: finalText, languageCode: currentTargetLang.speechLocale)
            }
            if let sid = activeSessionId {
                Task {
                    _ = await requestJSON(
                        path: "/api/interpreter/sessions/\(sid)/segments",
                        method: "POST",
                        jsonBody: [
                            "direction": item.direction,
                            "sourceLanguage": item.sourceLang,
                            "targetLanguage": item.targetLang,
                            "sourceText": item.sourceText,
                            "translatedText": item.translatedText,
                            "status": "finalized",
                            "provider": item.provider
                        ]
                    )
                }
            }
        } else {
            liveTargetCaption = finalText
        }
    }

    func sendTypedText() {
        let txt = textInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !txt.isEmpty else { return }
        textInput = ""
        // Frame-0 instant centered display so the stage never looks frozen
        liveSourceCaption = txt
        liveTargetCaption = ""
        statusMessage = "正在翻译…"
        Task {
            Task { _ = await self.ensureActiveSession() }
            await translateText(txt, lane: "semantic_speech", commitSegment: true, speak: true)
        }
    }

    func swapSpeakers() {
        activeSpeakerIsMe.toggle()
        activeSpeechChannel = activeSpeakerIsMe ? "A" : "B"
        if isListening {
            restartOnDeviceASRForLanguageChange()
        }
        statusMessage = "已切换发言方：\(currentSourceLang.nameZh) → \(currentTargetLang.nameZh)"
    }

    // MARK: - Millisecond Zero-Latency On-Device Apple Neural ASR + Instant Streaming NMT Engine
    //         Starts at t = 0ms with ZERO cloud handshake wait, ZERO .m4a file chunking delay!

    func toggleListening() {
        if isListening {
            stopListening()
        } else {
            startListening()
        }
    }

    func prewarmIfNeeded() {
        Task {
            // Pre-warm TLS/HTTP2 socket to fast NMT engine so the very first spoken syllable translates in ~120ms!
            if let url = URL(string: "https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-CN&tl=ar&dt=t&q=ok") {
                var req = URLRequest(url: url)
                req.timeoutInterval = 3.0
                _ = try? await fastTranslateSession.data(for: req)
            }
        }
        guard !isListening, wsTask == nil else { return }
        Task {
            _ = await self.ensureActiveSession()
        }
    }

    func startListening() {
        statusMessage = "毫秒同传启动中…"
        AVCaptureDevice.requestAccess(for: .audio) { [weak self] micGranted in
            guard micGranted else {
                Task { @MainActor in
                    self?.statusMessage = "请在系统设置 → 隐私与安全性 → 麦克风 中允许 EARTH ONE"
                }
                return
            }
            SFSpeechRecognizer.requestAuthorization { [weak self] speechStatus in
                Task { @MainActor in
                    guard let self = self else { return }
                    guard speechStatus == .authorized else {
                        self.statusMessage = "请在系统设置 → 隐私与安全性 → 语音识别 中允许 EARTH ONE"
                        return
                    }
                    self.isListening = true
                    self.wsUsingFallback = false
                    self.wsReady = true
                    self.hasReceivedAuthoritativeOutputForTurn = false
                    self.fastCaptionLastDispatched = ""
                    self.fastCaptionPendingText = ""
                    self.lastCommittedUtterance = ""
                    self.liveSourceCaption = ""
                    self.resetLiveTargetState()
                    // Start millisecond on-device neural audio + ASR IMMEDIATELY at t=0ms (NEVER block on HTTP!)
                    self.startInstantOnDeviceEngine()
                    // Silently ensure cloud session in background for optional history persistence
                    Task { _ = await self.ensureActiveSession() }
                }
            }
        }
    }

    private func scriptMatchesLang(_ text: String, langCode: String) -> Bool {
        let base = langCode.split(separator: "-").first.map(String.init) ?? langCode
        switch base {
        case "ar":
            return text.unicodeScalars.contains { (0x0600...0x06FF).contains($0.value) || (0x0750...0x077F).contains($0.value) }
        case "zh":
            return text.unicodeScalars.contains { (0x4E00...0x9FFF).contains($0.value) }
        case "ja":
            return text.unicodeScalars.contains { (0x3040...0x30FF).contains($0.value) || (0x4E00...0x9FFF).contains($0.value) }
        case "ko":
            return text.unicodeScalars.contains { (0xAC00...0xD7AF).contains($0.value) }
        case "ru":
            return text.unicodeScalars.contains { (0x0400...0x04FF).contains($0.value) }
        default:
            return text.unicodeScalars.contains { (0x0041...0x024F).contains($0.value) }
        }
    }

    func refreshNativeInputDevices() {
        let discovery = AVCaptureDevice.DiscoverySession(
            deviceTypes: [.microphone],
            mediaType: .audio,
            position: .unspecified
        )
        let names = discovery.devices.map(\.localizedName)
        diagnostics.availableInputDevices = names
        if let def = AVCaptureDevice.default(for: .audio) {
            diagnostics.activeInputDeviceName = def.localizedName
        } else if let first = names.first {
            diagnostics.activeInputDeviceName = first
        } else {
            diagnostics.activeInputDeviceName = "未检测到麦克风"
        }
        let micStatus = AVCaptureDevice.authorizationStatus(for: .audio)
        diagnostics.micPermission = Self.microphonePermissionStatusDescription(micStatus)
        switch SFSpeechRecognizer.authorizationStatus() {
        case .authorized: diagnostics.speechPermission = "已授权"
        case .denied: diagnostics.speechPermission = "已拒绝"
        case .restricted: diagnostics.speechPermission = "系统受限"
        case .notDetermined: diagnostics.speechPermission = "待授权"
        @unknown default: diagnostics.speechPermission = "未知"
        }
    }

    private func installAudioHardwareRecoveryObservers(for engine: AVAudioEngine) {
        removeAudioHardwareRecoveryObservers()
        engineConfigObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange,
            object: engine,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                guard let self = self, self.isListening else { return }
                self.diagnostics.stage = .reconnecting
                self.diagnostics.interruptionsRecovered += 1
                self.refreshNativeInputDevices()
                self.statusMessage = "检测到音频输入设备变化，正在自动恢复采集…"
                try? await Task.sleep(nanoseconds: 250_000_000)
                if self.isListening {
                    self.startInstantOnDeviceEngine()
                }
            }
        }
        deviceDisconnectObserver = NotificationCenter.default.addObserver(
            forName: AVCaptureDevice.wasDisconnectedNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                guard let self = self else { return }
                self.refreshNativeInputDevices()
                if self.isListening {
                    self.diagnostics.stage = .reconnecting
                    self.diagnostics.interruptionsRecovered += 1
                    self.statusMessage = "麦克风设备断开，已自动切换系统默认输入并恢复…"
                    self.startInstantOnDeviceEngine()
                }
            }
        }
    }

    private func removeAudioHardwareRecoveryObservers() {
        if let obs = engineConfigObserver {
            NotificationCenter.default.removeObserver(obs)
            engineConfigObserver = nil
        }
        if let obs = deviceDisconnectObserver {
            NotificationCenter.default.removeObserver(obs)
            deviceDisconnectObserver = nil
        }
    }

    private func startInstantOnDeviceEngine() {
        stopOnDeviceASROnly()
        stopPCM16AudioCapture()
        refreshNativeInputDevices()
        micStartRequestedAt = Date()
        firstFrameObservedForSession = false
        recentFrameTimestamps.removeAll(keepingCapacity: true)
        audioTapBridge.resetCounters()
        diagnostics.stage = .connectingMicrophone
        diagnostics.engineRunning = false
        diagnostics.framesCaptured = 0
        diagnostics.framesFedToAsr = 0
        diagnostics.timeToFirstFrameMs = nil
        diagnostics.lastError = ""

        if diagnostics.availableInputDevices.isEmpty && AVCaptureDevice.default(for: .audio) == nil {
            diagnostics.stage = .microphoneUnavailable
            diagnostics.lastError = "未检测到可用麦克风，请连接麦克风或检查音频输入设置。"
            statusMessage = diagnostics.lastError
            isListening = false
            return
        }

        let engine = AVAudioEngine()
        let inputNode = engine.inputNode
        let inputFormat = inputNode.outputFormat(forBus: 0)
        guard inputFormat.sampleRate > 0, inputFormat.channelCount > 0 else {
            diagnostics.stage = .microphoneUnavailable
            diagnostics.lastError = "未检测到可用麦克风输入流（采样率为 0）"
            statusMessage = diagnostics.lastError
            isListening = false
            return
        }

        self.liveAudioEngine = engine
        diagnostics.sampleRateHz = Int(inputFormat.sampleRate)
        diagnostics.bufferSizeFrames = 512
        self.speechGeneration += 1
        let gen = self.speechGeneration

        setupOnDeviceRecognizers(generation: gen)
        installAudioHardwareRecoveryObservers(for: engine)

        // Single ultra-low-latency 512-frame (~10ms) hardware tap feeding BOTH real diagnostics AND neural ASR directly!
        let bridge = self.audioTapBridge
        bridge.setSuppressEcho(self.isSpeakingTTS && EarthOneInterpreterCognitiveStore.shared.speakerAntiEcho)
        inputNode.removeTap(onBus: 0)
        inputNode.installTap(onBus: 0, bufferSize: 512, format: inputFormat) { [weak self] buffer, _ in
            // Compute real-time RMS & peak clipping directly from real PCM samples
            var rms: Float = 0
            var peak: Float = 0
            var clipCount = 0
            if let ch = buffer.floatChannelData?[0] {
                let n = Int(buffer.frameLength)
                var sum: Float = 0
                for i in 0..<n {
                    let s = ch[i]
                    let a = abs(s)
                    if a > peak { peak = a }
                    if a >= 0.99 { clipCount += 1 }
                    sum += s * s
                }
                rms = sqrtf(sum / max(1, Float(n)))
            }
            let level = min(1.0, max(0.0, rms * 8.0))
            let clipped = clipCount >= 3

            // Feed raw PCM buffer directly into Apple Neural Speech Recognizer(s) on the audio callback (ZERO MainActor hop delay!)
            let tapRes = bridge.appendIfAllowed(buffer)
            let nowTs = Date().timeIntervalSince1970

            Task { @MainActor [weak self] in
                guard let self = self, self.isListening else { return }
                let nowDate = Date()
                if !self.firstFrameObservedForSession {
                    self.firstFrameObservedForSession = true
                    self.diagnostics.timeToFirstFrameMs = max(1, Int(nowDate.timeIntervalSince(self.micStartRequestedAt) * 1000))
                    self.diagnostics.stage = .listening
                    self.diagnostics.recognitionStatus = self.speechRequestA != nil ? "Apple 端侧神经识别就绪" : "语音识别未初始化"
                }
                self.diagnostics.framesCaptured = tapRes.captured
                self.diagnostics.framesFedToAsr = tapRes.fed
                self.diagnostics.lastFrameAt = nowDate
                self.diagnostics.inputRms = tapRes.suppressed ? 0 : rms
                self.diagnostics.inputPeak = tapRes.suppressed ? 0 : peak
                self.diagnostics.clippingDetected = !tapRes.suppressed && clipped
                self.recentFrameTimestamps.append(nowTs)
                while let first = self.recentFrameTimestamps.first, nowTs - first > 2.0 {
                    self.recentFrameTimestamps.removeFirst()
                }
                if self.recentFrameTimestamps.count >= 2, let first = self.recentFrameTimestamps.first {
                    let span = max(0.25, nowTs - first)
                    self.diagnostics.frameArrivalFps = (Double(self.recentFrameTimestamps.count) / span * 10).rounded() / 10
                }
                self.audioLevel = tapRes.suppressed ? 0 : level
                let isSpeech = !tapRes.suppressed && rms > 0.008
                if isSpeech {
                    self.lastNonSilentFrameAt = nowDate
                    self.diagnostics.voiceActivityDetected = true
                    self.diagnostics.silenceDetected = false
                    if self.diagnostics.stage == .listening || self.diagnostics.stage == .translationReady {
                        self.diagnostics.stage = .speechDetected
                    }
                    if self.turnAudioFirstDetectedAt == nil {
                        self.turnAudioFirstDetectedAt = nowDate
                    }
                } else {
                    self.diagnostics.voiceActivityDetected = false
                    self.diagnostics.silenceDetected = nowDate.timeIntervalSince(self.lastNonSilentFrameAt) >= 0.9
                    if self.diagnostics.stage == .speechDetected && self.diagnostics.silenceDetected {
                        self.diagnostics.stage = .listening
                    }
                }
            }
        }

        do {
            engine.prepare()
            try engine.start()
            diagnostics.engineRunning = engine.isRunning
            let srcLabel = autoDetectSource
                ? "\(InterpreterLanguageOption.find(myLangCode).nameZh) ⇄ \(InterpreterLanguageOption.find(otherLangCode).nameZh) 自动识别"
                : "\(currentSourceLang.nameZh) → \(currentTargetLang.nameZh)"
            statusMessage = "正在确认真实麦克风音频帧（\(srcLabel)）…"
            startSilenceFinalizeMonitor()
        } catch {
            diagnostics.stage = .recoverableError
            diagnostics.lastError = "麦克风引擎启动失败：\(error.localizedDescription)"
            statusMessage = diagnostics.lastError
            isListening = false
        }
    }

    private func setupOnDeviceRecognizers(generation gen: Int) {
        speechTaskA?.cancel(); speechTaskA = nil
        speechTaskB?.cancel(); speechTaskB = nil
        speechRequestA?.endAudio(); speechRequestA = nil
        speechRequestB?.endAudio(); speechRequestB = nil

        let langA = InterpreterLanguageOption.find(myLangCode)
        let langB = InterpreterLanguageOption.find(otherLangCode)

        // Channel A: Primary speaker (myLang -> otherLang)
        let recA = SFSpeechRecognizer(locale: Locale(identifier: langA.speechLocale)) ?? SFSpeechRecognizer()
        self.speechRecognizerA = recA
        if let recA, recA.isAvailable {
            let reqA = SFSpeechAudioBufferRecognitionRequest()
            reqA.shouldReportPartialResults = true
            reqA.taskHint = .dictation
            if #available(macOS 13.0, *) { reqA.addsPunctuation = true }
            if recA.supportsOnDeviceRecognition { reqA.requiresOnDeviceRecognition = true }
            self.speechRequestA = reqA
            self.speechTaskA = recA.recognitionTask(with: reqA) { [weak self] result, error in
                Task { @MainActor in
                    guard let self = self, self.isListening, self.speechGeneration == gen else { return }
                    if let result = result {
                        let txt = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
                        self.handleOnDeviceTranscript(channel: "A", text: txt, isFinal: result.isFinal)
                    } else if error != nil {
                        // Quietly ignore cancellation/no-speech errors; keep engine alive
                    }
                }
            }
        }

        // Channel B: Simultaneous partner recognizer (otherLang -> myLang) when autoDetectSource is enabled!
        if autoDetectSource && langB.code != langA.code {
            let recB = SFSpeechRecognizer(locale: Locale(identifier: langB.speechLocale))
            self.speechRecognizerB = recB
            if let recB, recB.isAvailable {
                let reqB = SFSpeechAudioBufferRecognitionRequest()
                reqB.shouldReportPartialResults = true
                reqB.taskHint = .dictation
                if #available(macOS 13.0, *) { reqB.addsPunctuation = true }
                if recB.supportsOnDeviceRecognition { reqB.requiresOnDeviceRecognition = true }
                self.speechRequestB = reqB
                self.speechTaskB = recB.recognitionTask(with: reqB) { [weak self] result, error in
                    Task { @MainActor in
                        guard let self = self, self.isListening, self.speechGeneration == gen else { return }
                        if let result = result {
                            let txt = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
                            self.handleOnDeviceTranscript(channel: "B", text: txt, isFinal: result.isFinal)
                        }
                    }
                }
            }
        }
        audioTapBridge.setRequests(self.speechRequestA, self.speechRequestB)
    }

    private func handleOnDeviceTranscript(channel: String, text: String, isFinal: Bool) {
        guard !text.isEmpty else { return }
        if isSpeakingTTS && EarthOneInterpreterCognitiveStore.shared.speakerAntiEcho { return }

        let langA = InterpreterLanguageOption.find(myLangCode)
        let langB = InterpreterLanguageOption.find(otherLangCode)

        // Smart dual-channel script arbitration:
        // If autoDetectSource is on, lock to whichever channel genuinely matches the spoken language script!
        if autoDetectSource && langA.code != langB.code {
            let aMatch = (channel == "A") && scriptMatchesLang(text, langCode: langA.code)
            let bMatch = (channel == "B") && scriptMatchesLang(text, langCode: langB.code)
            if channel == "B" && !bMatch && !liveSourceCaption.isEmpty && activeSpeechChannel == "A" {
                return
            }
            if channel == "A" && !aMatch && !liveSourceCaption.isEmpty && activeSpeechChannel == "B" {
                return
            }
            if bMatch && activeSpeechChannel != "B" {
                activeSpeechChannel = "B"
                activeSpeakerIsMe = false
            } else if aMatch && activeSpeechChannel != "A" {
                activeSpeechChannel = "A"
                activeSpeakerIsMe = true
            } else if liveSourceCaption.isEmpty {
                activeSpeechChannel = channel
                activeSpeakerIsMe = (channel == "A")
            } else if channel != activeSpeechChannel {
                return
            }
        } else {
            // Single-direction mode: only listen to active speaker's channel
            let desired = activeSpeakerIsMe ? "A" : "B"
            if channel != desired && speechRequestB != nil { return }
        }

        if turnAudioFirstDetectedAt == nil {
            turnAudioFirstDetectedAt = Date()
        }
        lastSpeechDeltaAt = Date()
        liveSourceCaption = text
        diagnostics.stage = .recognizingSpeech
        diagnostics.recognitionStatus = "正在输出实时识别字流"
        detectDialectBadge(for: text)

        // Fire INSTANT sub-150ms parallel live translation on EVERY partial syllable!
        scheduleParallelFastCaption(text)

        if isFinal || text.count >= 68 {
            commitCurrentOnDeviceUtteranceAndRecycle()
        }
    }

    private func startSilenceFinalizeMonitor() {
        silenceCommitTimer?.invalidate()
        silenceCommitTimer = Timer.scheduledTimer(withTimeInterval: 0.10, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self = self, self.isListening else { return }
                let clean = self.liveSourceCaption.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !clean.isEmpty, clean != "正在听你说话…", clean != "已捕捉人声…" else { return }
                let silence = Date().timeIntervalSince(self.lastSpeechDeltaAt)
                // Natural 0.72s breath pause -> finalize cleanly and recycle recognizer for next turn!
                if silence >= 0.72 {
                    self.commitCurrentOnDeviceUtteranceAndRecycle()
                }
            }
        }
    }

    private func commitCurrentOnDeviceUtteranceAndRecycle() {
        guard !isRestartingOnDeviceASR else { return }
        let srcText = liveSourceCaption.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !srcText.isEmpty, srcText != lastCommittedUtterance else { return }
        isRestartingOnDeviceASR = true
        lastCommittedUtterance = srcText

        let srcLang = currentSourceLang.code
        let tgtLang = currentTargetLang.code
        let tgtLocale = currentTargetLang.speechLocale
        let dir = activeSpeakerIsMe ? "A" : "B"
        let currentDraft = liveTargetCaption.trimmingCharacters(in: .whitespacesAndNewlines)

        // Immediately reset live stage & recycle Apple Neural ASR so the NEXT sentence has 0ms lag!
        liveSourceCaption = ""
        resetLiveTargetState()
        fastCaptionLastDispatched = ""
        fastCaptionPendingText = ""
        speechGeneration += 1
        let nextGen = speechGeneration
        if isListening {
            setupOnDeviceRecognizers(generation: nextGen)
        }
        isRestartingOnDeviceASR = false

        Task {
            // If fast caption already translated this exact utterance, commit INSTANTLY (0ms wait!)
            var finalTranslated = currentDraft
            let cacheKey = "\(tgtLang)::\(srcText.lowercased())"
            if let cached = self.fastCaptionCache[cacheKey], !cached.isEmpty {
                finalTranslated = cached
            } else if finalTranslated.isEmpty || srcText.count > 6 {
                if let fast = await self.directFastTranslate(text: srcText, srcCode: srcLang, tgtCode: tgtLang) {
                    finalTranslated = fast
                }
            }
            guard !finalTranslated.isEmpty else { return }

            let seg = InterpreterSegmentItem(
                id: UUID().uuidString,
                direction: dir,
                sourceLang: srcLang,
                targetLang: tgtLang,
                sourceText: srcText,
                translatedText: finalTranslated,
                provider: "Apple Neural + Fast NMT",
                timestamp: Date()
            )
            self.segments.append(seg)
            self.diagnostics.stage = .translationReady
            self.statusMessage = "\(InterpreterLanguageOption.find(srcLang).nameZh) → \(InterpreterLanguageOption.find(tgtLang).nameZh) · 实时同传"

            if self.autoSpeakTarget {
                self.speakTargetWithAntiEcho(text: finalTranslated, langCode: tgtLang)
            }

            // Silently sync finalized turn to cloud session if signed in
            if let sid = self.activeSessionId {
                _ = await self.requestJSON(
                    path: "/api/interpreter/sessions/\(sid)/segments",
                    method: "POST",
                    jsonBody: [
                        "direction": dir,
                        "sourceLanguage": srcLang,
                        "targetLanguage": tgtLang,
                        "sourceText": srcText,
                        "translatedText": finalTranslated,
                        "status": "finalized",
                        "provider": "Apple Neural + Fast NMT"
                    ]
                )
            }
            _ = tgtLocale
        }
    }

    private func restartOnDeviceASRForLanguageChange() {
        guard isListening else { return }
        speechGeneration += 1
        liveSourceCaption = ""
        resetLiveTargetState()
        setupOnDeviceRecognizers(generation: speechGeneration)
    }

    private func stopOnDeviceASROnly() {
        removeAudioHardwareRecoveryObservers()
        silenceCommitTimer?.invalidate()
        silenceCommitTimer = nil
        audioTapBridge.setRequests(nil, nil)
        speechTaskA?.cancel(); speechTaskA = nil
        speechTaskB?.cancel(); speechTaskB = nil
        speechRequestA?.endAudio(); speechRequestA = nil
        speechRequestB?.endAudio(); speechRequestB = nil
        speechRecognizerA = nil
        speechRecognizerB = nil
        diagnostics.engineRunning = false
        if !isListening {
            diagnostics.stage = .idle
            diagnostics.frameArrivalFps = 0
            diagnostics.inputRms = 0
        }
    }

    private func directFastTranslate(text: String, srcCode: String, tgtCode: String) async -> String? {
        let sl: String
        if srcCode == "auto" {
            sl = "auto"
        } else if srcCode == "zh" {
            sl = "zh-CN"
        } else {
            sl = srcCode
        }
        let tl = (tgtCode == "zh") ? "zh-CN" : tgtCode

        var comps = URLComponents()
        comps.scheme = "https"
        comps.host = "translate.googleapis.com"
        comps.path = "/translate_a/single"
        comps.queryItems = [
            URLQueryItem(name: "client", value: "gtx"),
            URLQueryItem(name: "sl", value: sl),
            URLQueryItem(name: "tl", value: tl),
            URLQueryItem(name: "dt", value: "t"),
            URLQueryItem(name: "q", value: text)
        ]
        guard let url = comps.url else { return nil }
        var req = URLRequest(url: url)
        req.timeoutInterval = 3.5
        req.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
        guard let (data, resp) = try? await fastTranslateSession.data(for: req),
              let code = (resp as? HTTPURLResponse)?.statusCode, (200..<300).contains(code),
              let arr = try? JSONSerialization.jsonObject(with: data) as? [Any],
              let sentences = arr.first as? [Any] else {
            return nil
        }
        let joined = sentences.compactMap { ($0 as? [Any])?.first as? String }.joined()
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return joined.isEmpty ? nil : joined
    }

    private func buildInterpreterWebSocketURL() -> URL? {
        let base = EarthOneAppStore.shared.baseURL
        guard var comps = URLComponents(string: base) else { return nil }
        comps.scheme = (comps.scheme == "http") ? "ws" : "wss"
        comps.path = "/ws/interpreter"
        comps.query = nil
        return comps.url
    }

    private func startLiveWebSocketEngine(sessionId: String?) {
        stopLiveWebSocketEngineOnly()
        guard let wsURL = buildInterpreterWebSocketURL() else {
            fallbackToSovereignChunkEngine(reason: "WebSocket 地址无效，已切换云端分段同传")
            return
        }

        let base = EarthOneAppStore.shared.baseURL
        var req = URLRequest(url: wsURL)
        req.timeoutInterval = 10
        req.setValue(base, forHTTPHeaderField: "Origin")
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token"); if !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        let task = URLSession.shared.webSocketTask(with: req)
        self.wsTask = task
        self.wsConnected = true
        self.wsReady = false
        task.resume()

        // Initialize BOTH Channel A (myLang -> otherLang) AND Channel B (otherLang -> myLang)
        // so swapSpeakers() and BIN_UP_AUTO (0x01) work seamlessly without dropping Channel B frames!
        let cog = EarthOneInterpreterCognitiveStore.shared
        for (ch, src, tgt) in [("A", myLangCode, otherLangCode), ("B", otherLangCode, myLangCode)] {
            var initPayload: [String: Any] = [
                "type": "session.init",
                "channel": ch,
                "sourceLanguage": src,
                "targetLanguage": tgt,
                "myLanguage": myLangCode,
                "otherLanguage": otherLangCode,
                "arabicDialect": cog.arabicDialect.rawValue,
                "tone": tone.rawValue,
                "glossary": glossaryPayload(),
                "engineMode": cog.engineMode,
                "preferProvider": cog.preferProvider,
                "binaryAudio": false
            ]
            if let sid = sessionId, !sid.isEmpty {
                initPayload["sessionId"] = sid
            }
            if !token.isEmpty {
                initPayload["authToken"] = token
            }
            sendWsJSON(initPayload)
        }
        // Send 20ms warm-up primer frame so upstream VAD wakes immediately on the very first syllable
        var primer = Data([wsBinaryHeaderByte])
        primer.append(Data(count: 640))
        task.send(.data(primer)) { _ in }

        // Start ping keepalive every 20s
        wsPingTimer?.invalidate()
        wsPingTimer = Timer.scheduledTimer(withTimeInterval: 20.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self = self, self.wsConnected else { return }
                self.sendWsJSON(["type": "ping"])
            }
        }

        // Start live receive loop
        wsReceiveTask = Task { [weak self] in
            await self?.runWsReceiveLoop(task: task)
        }

        // Start live 16kHz PCM16 LE microphone streaming
        startPCM16AudioCapture()

        // Fallback safety guard: if WS fails to confirm readiness within 4.5s, fall back cleanly
        wsFallbackCheckTask?.cancel()
        wsFallbackCheckTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 4_500_000_000)
            await MainActor.run {
                guard let self = self, self.isListening, !self.wsReady, !self.wsUsingFallback else { return }
                if !self.wsConnected {
                    self.fallbackToSovereignChunkEngine(reason: "实时流未连通，已自动切换云端分段同传")
                }
            }
        }
    }

    private func sendWsJSON(_ obj: [String: Any]) {
        guard let task = wsTask,
              let data = try? JSONSerialization.data(withJSONObject: obj),
              let text = String(data: data, encoding: .utf8) else { return }
        task.send(.string(text)) { _ in }
    }

    private func sendWsSessionUpdate() {
        var payload: [String: Any] = [
            "type": "session.update",
            "channel": activeSpeakerIsMe ? "A" : "B",
            "sourceLanguage": autoDetectSource ? "auto" : currentSourceLang.code,
            "targetLanguage": currentTargetLang.code,
            "tone": tone.rawValue,
            "glossary": glossaryPayload(),
            "engineMode": "v3"
        ]
        if let sid = activeSessionId {
            payload["sessionId"] = sid
        }
        sendWsJSON(payload)
    }

    private func startPCM16AudioCapture() {
        stopPCM16AudioCapture()
        let micStatus = AVCaptureDevice.authorizationStatus(for: .audio)
        if micStatus == .denied || micStatus == .restricted {
            self.isListening = false
            self.statusMessage = Self.microphonePermissionStatusDescription(micStatus)
            return
        }
        if micStatus == .notDetermined {
            self.statusMessage = Self.microphonePermissionStatusDescription(micStatus)
            AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
                Task { @MainActor in
                    guard let self = self else { return }
                    if granted {
                        self.statusMessage = Self.microphonePermissionStatusDescription(.authorized)
                        if self.isListening { self.startPCM16AudioCapture() }
                    } else {
                        self.isListening = false
                        self.statusMessage = Self.microphonePermissionStatusDescription(.denied)
                    }
                }
            }
            return
        }
        let engine = AVAudioEngine()
        let inputNode = engine.inputNode
        let inputFormat = inputNode.outputFormat(forBus: 0)

        guard inputFormat.sampleRate > 0, inputFormat.channelCount > 0,
              let targetFmt = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: inputFormat, to: targetFmt) else {
            fallbackToSovereignChunkEngine(reason: "音频转换器不可用，已切换云端分段同传")
            return
        }

        self.liveAudioEngine = engine
        self.targetPCMFormat = targetFmt
        self.audioConverter = converter
        self.pcmAccumulator = Data()

        let ratio = 16000.0 / inputFormat.sampleRate
        inputNode.removeTap(onBus: 0)
        inputNode.installTap(onBus: 0, bufferSize: 512, format: inputFormat) { [weak self] buffer, _ in
            guard let self = self else { return }
            let outCapacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio + 32)
            guard let outBuf = AVAudioPCMBuffer(pcmFormat: targetFmt, frameCapacity: outCapacity) else { return }
            var err: NSError?
            var fed = false
            converter.convert(to: outBuf, error: &err) { _, outStatus in
                if fed {
                    outStatus.pointee = .noDataNow
                    return nil
                }
                fed = true
                outStatus.pointee = .haveData
                return buffer
            }
            guard err == nil, outBuf.frameLength > 0,
                  let chData = outBuf.int16ChannelData?[0] else { return }

            let sampleCount = Int(outBuf.frameLength)
            var sumSq: Double = 0
            for i in 0..<sampleCount {
                let s = Double(chData[i]) / 32768.0
                sumSq += s * s
            }
            let rms = sqrt(sumSq / max(1.0, Double(sampleCount)))
            let level = Float(max(0, min(1, rms * 6.5)))

            let rawBytes = Data(bytes: chData, count: sampleCount * 2)
            Task { @MainActor in
                guard self.isListening, self.wsConnected, !self.wsUsingFallback else { return }
                // Speaker Anti-Echo Gate: pause mic uplink while TTS is actively speaking over speakers
                if EarthOneInterpreterCognitiveStore.shared.speakerAntiEcho && self.isSpeakingTTS {
                    self.audioLevel = 0
                    self.pcmAccumulator.removeAll(keepingCapacity: true)
                    return
                }
                self.audioLevel = level
                if level > 0.04 {
                    if self.turnAudioFirstDetectedAt == nil {
                        self.turnAudioFirstDetectedAt = Date()
                    }
                    if self.liveSourceCaption.isEmpty {
                        self.liveSourceCaption = "已捕捉人声…"
                    }
                }
                self.pcmAccumulator.append(rawBytes)
                // Send ultra-low-latency 40ms chunks (640 samples * 2B = 1280B) for instant first-syllable pickup
                if self.pcmAccumulator.count >= 1280 {
                    var frame = Data([self.wsBinaryHeaderByte])
                    frame.append(self.pcmAccumulator)
                    self.pcmAccumulator.removeAll(keepingCapacity: true)
                    self.wsTask?.send(.data(frame)) { _ in }
                }
            }
        }

        do {
            engine.prepare()
            try engine.start()
            statusMessage = "ONE V3 实时流已开启（\(autoDetectSource ? "自动识别" : currentSourceLang.nameZh) → \(currentTargetLang.nameZh)）请直接说话…"
        } catch {
            fallbackToSovereignChunkEngine(reason: "实时音频引擎启动失败：\(error.localizedDescription)")
        }
    }

    private func runWsReceiveLoop(task: URLSessionWebSocketTask) async {
        while !Task.isCancelled && isListening && wsTask === task {
            do {
                let message = try await task.receive()
                switch message {
                case .string(let text):
                    await handleWsServerJSON(text)
                case .data:
                    break
                @unknown default:
                    break
                }
            } catch {
                await MainActor.run {
                    if self.isListening && self.wsTask === task && !self.wsUsingFallback {
                        self.wsConnected = false
                        self.fallbackToSovereignChunkEngine(reason: "实时流断开（\(error.localizedDescription)），已切换云端分段同传")
                    }
                }
                return
            }
        }
    }

    private func handleWsServerJSON(_ text: String) async {
        guard let data = text.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = obj["type"] as? String else { return }

        await MainActor.run {
            switch type {
            case "session.ready", "session.updated":
                self.wsReady = true
                let provider = (obj["provider"] as? String) ?? "ONE V3 Live"
                self.statusMessage = "已连接 \(provider)（\(self.autoDetectSource ? "自动识别" : self.currentSourceLang.nameZh) → \(self.currentTargetLang.nameZh)）"

            case "session.input_transcript.delta":
                let full = ((obj["fullText"] as? String) ?? (obj["previewSourceText"] as? String) ?? (obj["delta"] as? String) ?? "")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if !full.isEmpty {
                    self.liveSourceCaption = full
                    self.detectDialectBadge(for: full)
                    self.wsReady = true
                    // Trigger parallel fast-lane translation IMMEDIATELY while still speaking!
                    if !self.hasReceivedAuthoritativeOutputForTurn && full.count >= 2 {
                        self.scheduleParallelFastCaption(full)
                    }
                }

            case "session.output_transcript.delta":
                let full = ((obj["fullText"] as? String) ?? (obj["delta"] as? String) ?? "")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if !full.isEmpty {
                    self.hasReceivedAuthoritativeOutputForTurn = true
                    self.applyLiveTargetUpdate(full)
                    self.wsReady = true
                }
                if let src = (obj["sourceText"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !src.isEmpty {
                    self.liveSourceCaption = src
                }

            case "session.segment.finalized":
                self.wsReady = true
                let segObj = (obj["segment"] as? [String: Any]) ?? obj
                let sourceText = ((segObj["sourceText"] as? String) ?? self.liveSourceCaption).trimmingCharacters(in: .whitespacesAndNewlines)
                let translatedText = ((segObj["translatedText"] as? String) ?? self.liveTargetCaption).trimmingCharacters(in: .whitespacesAndNewlines)
                guard !sourceText.isEmpty || !translatedText.isEmpty else { return }
                let segId = (segObj["id"] as? String) ?? UUID().uuidString
                let dir = (segObj["direction"] as? String) ?? (self.activeSpeakerIsMe ? "A" : "B")
                let srcLang = (segObj["sourceLanguage"] as? String) ?? self.currentSourceLang.code
                let tgtLang = (segObj["targetLanguage"] as? String) ?? self.currentTargetLang.code
                let provider = (segObj["provider"] as? String) ?? "ONE V3 Live"
                let isRevision = (obj["isRevision"] as? Bool) ?? false

                if isRevision, let idx = self.segments.firstIndex(where: { $0.id == segId }) {
                    self.segments[idx] = InterpreterSegmentItem(
                        id: segId,
                        direction: dir,
                        sourceLang: srcLang,
                        targetLang: tgtLang,
                        sourceText: sourceText,
                        translatedText: translatedText,
                        provider: provider,
                        timestamp: self.segments[idx].timestamp
                    )
                } else {
                    self.segments.append(InterpreterSegmentItem(
                        id: segId,
                        direction: dir,
                        sourceLang: srcLang,
                        targetLang: tgtLang,
                        sourceText: sourceText.isEmpty ? "（语音）" : sourceText,
                        translatedText: translatedText.isEmpty ? sourceText : translatedText,
                        provider: provider,
                        timestamp: Date()
                    ))
                    self.liveSourceCaption = ""
                    self.resetLiveTargetState()
                    self.hasReceivedAuthoritativeOutputForTurn = false
                    self.fastCaptionLastDispatched = ""
                    self.fastCaptionPendingText = ""
                    if self.autoSpeakTarget && !translatedText.isEmpty {
                        self.speakTargetWithAntiEcho(text: translatedText, langCode: tgtLang)
                    }
                }
                let srcLabel = InterpreterLanguageOption.find(srcLang == "auto" ? self.currentSourceLang.code : srcLang).nameZh
                let tgtLabel = InterpreterLanguageOption.find(tgtLang).nameZh
                self.statusMessage = "\(srcLabel) → \(tgtLabel) · \(provider)"

            case "companion.presence":
                let count = (obj["guestCount"] as? Int) ?? (obj["count"] as? Int) ?? ((obj["guests"] as? [[String: Any]])?.count ?? 0)
                self.companionGuestCount = count

            case "session.segment.update":
                let segId = (obj["segmentId"] as? String) ?? ""
                let sourceText = ((obj["sourceText"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let translatedText = ((obj["translatedText"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if let idx = self.segments.firstIndex(where: { $0.id == segId }), !translatedText.isEmpty {
                    let old = self.segments[idx]
                    self.segments[idx] = InterpreterSegmentItem(
                        id: old.id,
                        direction: old.direction,
                        sourceLang: (obj["sourceLanguage"] as? String) ?? old.sourceLang,
                        targetLang: (obj["targetLanguage"] as? String) ?? old.targetLang,
                        sourceText: sourceText.isEmpty ? old.sourceText : sourceText,
                        translatedText: translatedText,
                        provider: (obj["provider"] as? String) ?? old.provider,
                        timestamp: old.timestamp
                    )
                }

            case "session.error":
                let msg = (obj["message"] as? String) ?? (obj["code"] as? String) ?? "未知错误"
                self.statusMessage = "V3 实时流提示：\(msg)"
                if !self.wsUsingFallback {
                    self.fallbackToSovereignChunkEngine(reason: "实时流异常（\(msg)），已切换云端分段同传")
                }

            default:
                break
            }
        }
    }

    private func fallbackToSovereignChunkEngine(reason: String) {
        guard isListening else { return }
        wsUsingFallback = true
        stopLiveWebSocketEngineOnly()
        statusMessage = reason
        startNextAudioChunk()
    }

    private func stopPCM16AudioCapture() {
        if let engine = liveAudioEngine {
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
        }
        liveAudioEngine = nil
        audioConverter = nil
        targetPCMFormat = nil
        pcmAccumulator.removeAll(keepingCapacity: false)
    }

    private func stopLiveWebSocketEngineOnly() {
        wsFallbackCheckTask?.cancel()
        wsFallbackCheckTask = nil
        wsPingTimer?.invalidate()
        wsPingTimer = nil
        wsReceiveTask?.cancel()
        wsReceiveTask = nil
        stopPCM16AudioCapture()
        if let task = wsTask {
            sendWsJSON(["type": "session.close"])
            task.cancel(with: .normalClosure, reason: nil)
        }
        wsTask = nil
        wsConnected = false
        wsReady = false
    }

    private func startNextAudioChunk() {
        guard isListening else { return }
        stopChunkRecorderOnly()

        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("one_interp_chunk_\(UUID().uuidString).m4a")
        currentChunkURL = url

        let settings: [String: Any] = [
            AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
            AVSampleRateKey: 16000.0,
            AVNumberOfChannelsKey: 1,
            AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue
        ]

        do {
            let recorder = try AVAudioRecorder(url: url, settings: settings)
            recorder.isMeteringEnabled = true
            guard recorder.prepareToRecord(), recorder.record() else {
                statusMessage = "无法启动麦克风录音，请检查输入设备"
                isListening = false
                return
            }
            self.audioRecorder = recorder
            self.chunkStartedAt = Date()
            self.lastVoiceAt = .distantPast
            self.hasSpeechInChunk = false
            self.statusMessage = "实时同传已开启（\(autoDetectSource ? "自动识别语种" : currentSourceLang.nameZh) → \(currentTargetLang.nameZh)）请直接说话…"
            startVADTimer()
        } catch {
            statusMessage = "麦克风启动失败：\(error.localizedDescription)"
            isListening = false
        }
    }

    private func startVADTimer() {
        vadTimer?.invalidate()
        vadTimer = Timer.scheduledTimer(withTimeInterval: 0.08, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self = self, self.isListening, let rec = self.audioRecorder, rec.isRecording else { return }
                rec.updateMeters()
                let power = rec.averagePower(forChannel: 0) // -160 dB to 0 dB
                let normalized = max(0, min(1, (power + 52.0) / 42.0))
                self.audioLevel = Float(normalized)

                let now = Date()
                if normalized > 0.16 {
                    self.hasSpeechInChunk = true
                    self.lastVoiceAt = now
                    if self.liveSourceCaption.isEmpty {
                        self.liveSourceCaption = "正在听你说话…"
                    }
                }

                let chunkAge = now.timeIntervalSince(self.chunkStartedAt)
                let silenceSinceVoice = now.timeIntervalSince(self.lastVoiceAt)

                // Flush immediately after a natural 0.95s pause OR every 6.5s of continuous speech
                if self.hasSpeechInChunk && ((silenceSinceVoice >= 0.95 && chunkAge >= 1.1) || chunkAge >= 6.5) {
                    self.flushCurrentChunkAndContinue()
                } else if !self.hasSpeechInChunk && chunkAge >= 10.0 {
                    // Recycle silent buffer quietly so temp files never grow
                    self.startNextAudioChunk()
                }
            }
        }
    }

    private func flushCurrentChunkAndContinue() {
        guard let url = currentChunkURL else {
            startNextAudioChunk()
            return
        }
        let hadSpeech = hasSpeechInChunk
        stopChunkRecorderOnly()
        currentChunkURL = nil

        // Immediately start recording the next chunk so ZERO spoken words are ever dropped!
        if isListening {
            startNextAudioChunk()
        }

        guard hadSpeech else {
            try? FileManager.default.removeItem(at: url)
            return
        }

        Task {
            await transcribeAndTranslateChunk(fileURL: url)
        }
    }

    private func transcribeAndTranslateChunk(fileURL: URL) async {
        defer { try? FileManager.default.removeItem(at: fileURL) }
        guard let audioData = try? Data(contentsOf: fileURL), audioData.count >= 800 else {
            return
        }
        isTranslating = true
        statusMessage = "正在识别并同传（Sovereign 语音引擎）…"
        defer { isTranslating = false }

        let b64 = audioData.base64EncodedString()
        let srcCode = autoDetectSource ? "auto" : currentSourceLang.code
        let tgtCode = currentTargetLang.code

        let body: [String: Any] = [
            "audioBase64": b64,
            "mimeType": "audio/mp4",
            "sourceLanguage": srcCode,
            "targetLanguage": tgtCode,
            "mode": mode == .faceToFace ? "realtime" : mode.rawValue,
            "tone": tone.rawValue,
            "glossary": glossaryPayload(),
            "speakAudio": false
        ]

        guard let (code, data) = await requestJSON(
            path: "/api/interpreter/sovereign/transcribe-translate",
            method: "POST",
            jsonBody: body
        ) else {
            statusMessage = "语音识别请求失败（网络或证书不可达），请检查网络"
            return
        }

        let obj = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        guard (200..<300).contains(code) else {
            statusMessage = "语音引擎 HTTP \(code)：\((obj["error"] as? String) ?? "识别失败")"
            return
        }

        let transcript = ((obj["transcript"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let translated = ((obj["translatedText"] as? String) ?? (obj["translation"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let detectedLang = (obj["detectedSourceLanguage"] as? String) ?? srcCode
        let provider = (obj["provider"] as? String) ?? "Sovereign ASR"
        let latencyMs = (obj["latencyMs"] as? Int) ?? 0

        if transcript.isEmpty && translated.isEmpty {
            if isListening {
                statusMessage = "未检测到清晰人声，继续聆听中…"
            }
            return
        }

        let item = InterpreterSegmentItem(
            id: UUID().uuidString,
            direction: activeSpeakerIsMe ? "A" : "B",
            sourceLang: detectedLang,
            targetLang: tgtCode,
            sourceText: transcript.isEmpty ? "（语音片段）" : transcript,
            translatedText: translated.isEmpty ? transcript : translated,
            provider: provider,
            timestamp: Date()
        )
        segments.append(item)
        liveSourceCaption = ""
        liveTargetCaption = ""
        let srcLabel = InterpreterLanguageOption.find(detectedLang == "auto" ? currentSourceLang.code : detectedLang).nameZh
        statusMessage = "\(srcLabel) → \(currentTargetLang.nameZh) · \(provider)\(latencyMs > 0 ? " · \(latencyMs)ms" : "")"

        if autoSpeakTarget && !item.translatedText.isEmpty {
            EarthOneHumanVoiceEngine.shared.speak(text: item.translatedText, languageCode: currentTargetLang.speechLocale)
        }
        if let sid = activeSessionId {
            Task {
                _ = await requestJSON(
                    path: "/api/interpreter/sessions/\(sid)/segments",
                    method: "POST",
                    jsonBody: [
                        "direction": item.direction,
                        "sourceLanguage": item.sourceLang,
                        "targetLanguage": item.targetLang,
                        "sourceText": item.sourceText,
                        "translatedText": item.translatedText,
                        "status": "finalized",
                        "provider": item.provider
                    ]
                )
            }
        }
    }

    private func stopChunkRecorderOnly() {
        vadTimer?.invalidate()
        vadTimer = nil
        if let rec = audioRecorder {
            if rec.isRecording { rec.stop() }
        }
        audioRecorder = nil
        audioLevel = 0
    }

    func stopListening() {
        isListening = false
        wsUsingFallback = false
        stopOnDeviceASROnly()
        stopLiveWebSocketEngineOnly()
        finalizeTimer?.invalidate()
        finalizeTimer = nil
        partialDebounceTask?.cancel()
        partialDebounceTask = nil
        let pendingURL = currentChunkURL
        let hadSpeech = hasSpeechInChunk
        stopChunkRecorderOnly()
        currentChunkURL = nil
        if let url = pendingURL {
            if hadSpeech {
                Task { await transcribeAndTranslateChunk(fileURL: url) }
            } else {
                try? FileManager.default.removeItem(at: url)
            }
        }
        if !liveSourceCaption.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            liveSourceCaption != "正在听你说话…" && liveSourceCaption != "已捕捉人声…" {
            commitCurrentOnDeviceUtteranceAndRecycle()
        } else {
            liveSourceCaption = ""
        }
        statusMessage = "已暂停同传"
    }

    // MARK: - Single-In-Flight Millisecond Fast-Caption Scheduler (Translate While Still Speaking!)

    private func scheduleParallelFastCaption(_ text: String) {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean.count >= 1, clean != fastCaptionLastDispatched else { return }
        if fastCaptionInFlight {
            fastCaptionPendingText = clean
            return
        }
        let tgtCodeNow = currentTargetLang.code
        let srcCodeNow = currentSourceLang.code
        let cacheKey = "\(tgtCodeNow)::\(clean.lowercased())"
        if let cached = fastCaptionCache[cacheKey] {
            lastLatencyMs = 1
            applyLiveTargetUpdate(cached)
            return
        }
        let elapsed = Date().timeIntervalSince(fastCaptionLastTime)
        if elapsed < 0.055 {
            fastCaptionPendingText = clean
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 55_000_000)
                if !self.fastCaptionInFlight && !self.fastCaptionPendingText.isEmpty && self.isListening {
                    let next = self.fastCaptionPendingText
                    self.fastCaptionPendingText = ""
                    self.scheduleParallelFastCaption(next)
                }
            }
            return
        }
        fastCaptionInFlight = true
        fastCaptionLastDispatched = clean
        fastCaptionLastTime = Date()
        let reqStart = Date()
        Task {
            defer {
                Task { @MainActor in
                    self.fastCaptionInFlight = false
                    if !self.fastCaptionPendingText.isEmpty && self.isListening {
                        let next = self.fastCaptionPendingText
                        self.fastCaptionPendingText = ""
                        self.scheduleParallelFastCaption(next)
                    }
                }
            }
            // Ultra-fast direct HTTP/2 keep-alive NMT (zero auth wait, ~100-200ms!) with Sovereign fallback
            var tr = await self.directFastTranslate(text: clean, srcCode: srcCodeNow, tgtCode: tgtCodeNow)
            if tr == nil {
                let body: [String: Any] = [
                    "text": clean,
                    "sourceLanguage": self.autoDetectSource ? "auto" : srcCodeNow,
                    "targetLanguage": tgtCodeNow,
                    "lane": "fast_caption",
                    "mode": self.mode == .faceToFace ? "realtime" : self.mode.rawValue,
                    "tone": self.tone.rawValue,
                    "glossary": self.glossaryPayload()
                ]
                if let (code, data) = await self.requestJSON(path: "/api/interpreter/sovereign/translate", method: "POST", jsonBody: body),
                   (200..<300).contains(code),
                   let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    tr = (obj["translatedText"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
                }
            }
            if let tr, !tr.isEmpty {
                let ms = max(1, Int(Date().timeIntervalSince(reqStart) * 1000))
                await MainActor.run {
                    self.lastLatencyMs = ms
                    self.diagnostics.recordLatency(ms)
                    self.diagnostics.stage = .translating
                    self.fastCaptionCache[cacheKey] = tr
                    self.fastCaptionCacheOrder.append(cacheKey)
                    if self.fastCaptionCacheOrder.count > 220 {
                        let evicted = self.fastCaptionCacheOrder.removeFirst()
                        self.fastCaptionCache.removeValue(forKey: evicted)
                    }
                    if self.isListening {
                        self.applyLiveTargetUpdate(tr)
                    }
                }
            }
        }
    }

    // MARK: - Post-Session AI Dossier, Publication PDF & Copilot

    private func serializedSegmentsPayload() -> [[String: Any]] {
        segments.enumerated().map { idx, seg in
            [
                "id": seg.id,
                "direction": seg.direction,
                "speakerId": seg.direction == "A" ? "spk_a" : "spk_b",
                "speakerLabel": seg.direction == "A" ? "我方" : "对方",
                "sourceLanguage": seg.sourceLang,
                "targetLanguage": seg.targetLang,
                "sourceText": seg.sourceText,
                "translatedText": seg.translatedText,
                "startMs": idx * 4000,
                "endMs": (idx + 1) * 4000,
                "provider": seg.provider
            ]
        }
    }

    func generateAIDossier() async {
        guard !segments.isEmpty else {
            statusMessage = "请先完成至少一句同传后再生成 AI 整理报告"
            return
        }
        dossierBusy = true
        defer { dossierBusy = false }
        statusMessage = "正在调用 AI 生成结构化纪要与重点导图…"

        let sid = await ensureActiveSession()
        if let sid = sid {
            let body: [String: Any] = [
                "fallbackSegments": serializedSegmentsPayload(),
                "sceneType": mode == .faceToFace ? "realtime" : mode.rawValue,
                "forceRegenerate": true
            ]
            if let (code, data) = await requestJSON(path: "/api/interpreter/sovereign/sessions/\(sid)/dossier", method: "POST", jsonBody: body),
               (200..<300).contains(code),
               let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let dossier = obj["dossier"] as? [String: Any] {
                dossierTitle = (dossier["title"] as? String) ?? "同传智能纪要"
                if let arr = dossier["executiveSummary"] as? [String] {
                    dossierSummary = arr.joined(separator: "\n• ")
                } else {
                    dossierSummary = (dossier["executiveSummary"] as? String) ?? (dossier["summary"] as? String) ?? ""
                }
                var highlights: [String] = []
                if let mm = dossier["mindMap"] as? [String: Any],
                   let branches = mm["branches"] as? [[String: Any]] {
                    for b in branches {
                        let t = (b["title"] as? String) ?? ""
                        let kids = (b["children"] as? [String]) ?? []
                        if !t.isEmpty {
                            highlights.append(kids.isEmpty ? t : "\(t)：\(kids.joined(separator: "、"))")
                        }
                    }
                }
                if highlights.isEmpty, let hs = (dossier["coreTakeaways"] as? [String]) ?? (dossier["highlights"] as? [String]) {
                    highlights = hs
                }
                dossierHighlights = highlights
                if let terms = dossier["glossary"] as? [[String: Any]] {
                    dossierTerms = terms.compactMap { row in
                        let s = (row["term"] as? String) ?? (row["source"] as? String) ?? ""
                        let t = (row["translation"] as? String) ?? (row["target"] as? String) ?? ""
                        guard !s.isEmpty && !t.isEmpty else { return nil }
                        return "\(s) → \(t)"
                    }
                }
                if let qas = dossier["qaPairs"] as? [[String: Any]] {
                    EarthOneInterpreterCognitiveStore.shared.dossierQA = qas.compactMap { row in
                        let q = (row["question"] as? String) ?? (row["q"] as? String) ?? ""
                        let a = (row["answer"] as? String) ?? (row["a"] as? String) ?? ""
                        guard !q.isEmpty else { return nil }
                        return (q: q, a: a)
                    }
                }
                if let acts = dossier["actionTimeline"] as? [[String: Any]] {
                    EarthOneInterpreterCognitiveStore.shared.dossierActions = acts.compactMap { row in
                        (row["action"] as? String) ?? (row["title"] as? String) ?? (row["text"] as? String)
                    }
                }
                statusMessage = "AI 纪要整理完成（云端引擎）"
                return
            }
        }

        // Instant local structured summary fallback so user always gets value
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd HH:mm"
        dossierTitle = "同传双语纪要（\(formatter.string(from: Date()))）"
        dossierSummary = "共记录 \(segments.count) 段双语同传（\(InterpreterLanguageOption.find(myLangCode).nameZh) ⇄ \(InterpreterLanguageOption.find(otherLangCode).nameZh)）。点击下方「导出 PDF」即可保存完整排版文件。"
        dossierHighlights = segments.prefix(6).map { "\($0.translatedText)" }
        dossierTerms = glossary.prefix(8).map { "\($0.source) → \($0.target)" }
        statusMessage = "已生成本地结构化纪要（可直接导出 PDF）"
    }

    func exportDossierPDF() async {
        guard !segments.isEmpty else {
            statusMessage = "请先完成至少一句同传后再导出 PDF"
            return
        }
        pdfBusy = true
        defer { pdfBusy = false }
        statusMessage = "正在生成出版级 PDF 报告…"

        let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Downloads")
        let df = DateFormatter()
        df.dateFormat = "yyyyMMdd-HHmmss"
        let outURL = downloads.appendingPathComponent("EARTH-ONE-同传纪要-\(df.string(from: Date())).pdf")

        // 1. Try server-rendered vector publication PDF first
        if let sid = await ensureActiveSession() {
            let base = EarthOneAppStore.shared.baseURL
            if let url = URL(string: "\(base)/api/interpreter/sovereign/sessions/\(sid)/dossier/pdf") {
                var req = URLRequest(url: url)
                req.httpMethod = "POST"
                req.timeoutInterval = 30
                req.httpShouldHandleCookies = true
                req.setValue("application/pdf", forHTTPHeaderField: "Accept")
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                req.setValue(base, forHTTPHeaderField: "Origin")
                req.setValue("\(base)/", forHTTPHeaderField: "Referer")
                let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token"); if !token.isEmpty {
                    req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
                }
                req.httpBody = try? JSONSerialization.data(withJSONObject: ["forceRegenerate": false])
                if let (data, resp) = try? await URLSession.shared.data(for: req),
                   let code = (resp as? HTTPURLResponse)?.statusCode, (200..<300).contains(code),
                   data.count > 1000 {
                    do {
                        try data.write(to: outURL, options: .atomic)
                        lastExportedPDFPath = outURL.path
                        statusMessage = "已导出云端出版级 PDF：\(outURL.lastPathComponent)"
                        NSWorkspace.shared.open(outURL)
                        return
                    } catch {}
                }
            }
        }

        // 2. Guaranteed native local A4 bilingual PDF fallback via CoreGraphics
        if renderLocalBilingualPDF(to: outURL) {
            lastExportedPDFPath = outURL.path
            statusMessage = "已导出本地双语 PDF：\(outURL.lastPathComponent)"
            NSWorkspace.shared.open(outURL)
        } else {
            statusMessage = "PDF 导出失败，请检查磁盘写入权限"
        }
    }

    private func renderLocalBilingualPDF(to url: URL) -> Bool {
        let pageRect = CGRect(x: 0, y: 0, width: 595, height: 842) // A4
        var mediaBox = pageRect
        guard let ctx = CGContext(url as CFURL, mediaBox: &mediaBox, nil) else { return false }

        let margin: CGFloat = 46
        let contentWidth = pageRect.width - margin * 2
        var y: CGFloat = pageRect.height - margin

        func beginPage() {
            ctx.beginPDFPage(nil)
            y = pageRect.height - margin
        }
        func endPage() {
            ctx.endPDFPage()
        }
        func drawText(_ text: String, font: NSFont, color: NSColor, spacingAfter: CGFloat = 8) {
            let attrs: [NSAttributedString.Key: Any] = [
                .font: font,
                .foregroundColor: color
            ]
            let attrStr = NSAttributedString(string: text, attributes: attrs)
            let framesetter = CTFramesetterCreateWithAttributedString(attrStr)
            let maxSize = CGSize(width: contentWidth, height: 4000)
            let suggested = CTFramesetterSuggestFrameSizeWithConstraints(framesetter, CFRange(location: 0, length: attrStr.length), nil, maxSize, nil)
            let h = ceil(suggested.height) + 4
            if y - h < margin {
                endPage()
                beginPage()
            }
            let frameRect = CGRect(x: margin, y: y - h, width: contentWidth, height: h)
            let path = CGPath(rect: frameRect, transform: nil)
            let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: 0, length: attrStr.length), path, nil)
            CTFrameDraw(frame, ctx)
            y -= (h + spacingAfter)
        }

        beginPage()
        let title = dossierTitle.isEmpty ? "EARTH ONE · 实时同传双语纪要" : dossierTitle
        drawText(title, font: .boldSystemFont(ofSize: 20), color: .black, spacingAfter: 6)
        let df = DateFormatter()
        df.dateFormat = "yyyy-MM-dd HH:mm"
        drawText("生成时间：\(df.string(from: Date()))  ·  共 \(segments.count) 段双语记录", font: .systemFont(ofSize: 10.5), color: .darkGray, spacingAfter: 18)

        if !dossierSummary.isEmpty {
            drawText("AI 核心摘要", font: .boldSystemFont(ofSize: 13), color: .black, spacingAfter: 4)
            drawText(dossierSummary, font: .systemFont(ofSize: 11), color: .darkGray, spacingAfter: 14)
        }
        if !dossierHighlights.isEmpty {
            drawText("重点要点", font: .boldSystemFont(ofSize: 13), color: .black, spacingAfter: 4)
            for h in dossierHighlights {
                drawText("• \(h)", font: .systemFont(ofSize: 11), color: .black, spacingAfter: 4)
            }
            y -= 8
        }

        drawText("双语对照全文", font: .boldSystemFont(ofSize: 13), color: .black, spacingAfter: 8)
        for (idx, seg) in segments.enumerated() {
            let speaker = seg.direction == "A" ? "我方" : "对方"
            drawText("[\(idx + 1)] \(speaker) · \(seg.sourceLang) → \(seg.targetLang)", font: .boldSystemFont(ofSize: 9.5), color: .gray, spacingAfter: 2)
            drawText(seg.sourceText, font: .systemFont(ofSize: 10.5), color: .darkGray, spacingAfter: 3)
            drawText(seg.translatedText, font: .systemFont(ofSize: 12), color: .black, spacingAfter: 12)
        }

        endPage()
        ctx.closePDF()
        return FileManager.default.fileExists(atPath: url.path)
    }

    func speakTargetWithAntiEcho(text: String, langCode: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        isSpeakingTTS = true
        let locale = InterpreterLanguageOption.find(langCode).speechLocale
        EarthOneHumanVoiceEngine.shared.speak(
            text: trimmed,
            languageCode: locale,
            rate: 0.48,
            apiOrigin: EarthOneAppStore.shared.baseURL,
            authToken: EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token")
        )
        let estSeconds = max(1.4, min(14.0, Double(trimmed.count) * 0.14))
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(estSeconds * 1_000_000_000))
            await MainActor.run { self?.isSpeakingTTS = false }
        }
    }

    func askSessionCopilot() async {
        let q = copilotQuestion.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        copilotBusy = true
        defer { copilotBusy = false }
        let body: [String: Any] = [
            "question": q,
            "mode": mode == .faceToFace ? "realtime" : mode.rawValue,
            "targetLanguage": currentTargetLang.code,
            "segments": serializedSegmentsPayload()
        ]
        if let (code, data) = await requestJSON(path: "/api/interpreter/sovereign/ask", method: "POST", jsonBody: body),
           (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let ans = (obj["answer"] as? String) ?? (obj["reply"] as? String) {
            copilotAnswer = ans
        } else {
            copilotAnswer = "暂未连上云端 AI 助教，请检查网络或先点击「生成 AI 纪要」。"
        }
    }
}

// MARK: - Museum-Grade Minimal Centered Live Subtitle Stage (Parity with MinimalCenteredSubtitleStage.tsx)

struct EarthOneInterpreterStudioView: View {
    @ObservedObject var store: EarthOneAppStore
    @StateObject private var interp = EarthOneInterpreterStore.shared

    var body: some View {
        let p = store.palette
        ZStack(alignment: .trailing) {
            ZStack {
                // Soft ambient glow behind the centered subtitle when listening
                if interp.isListening {
                    RadialGradient(
                        colors: [
                            p.accent.opacity(p.isDark ? 0.16 : 0.08),
                            .clear
                        ],
                        center: .center,
                        startRadius: 20,
                        endRadius: 340 + CGFloat(interp.audioLevel) * 140
                    )
                    .allowsHitTesting(false)
                    .animation(.easeOut(duration: 0.18), value: interp.audioLevel)
                }

                VStack(spacing: 0) {
                    floatingTopBar(p)

                    // Center stage: AETHER 3-view layout (沉浸 / 面对面 180° / 对照双栏)
                    Group {
                        switch interp.aetherLayout {
                        case .immersive:
                            aetherImmersiveStage(p)
                        case .faceToFace:
                            aetherFaceToFace180Stage(p)
                        case .dualColumn:
                            aetherDualColumnStage(p)
                        }
                    }

                    if !interp.statusMessage.isEmpty {
                        Text(interp.statusMessage)
                            .font(.system(size: 11.5))
                            .foregroundStyle(p.secondaryText.opacity(0.85))
                            .padding(.horizontal, 16)
                            .padding(.vertical, 4)
                            .lineLimit(1)
                    }

                    floatingGlassControlDock(p)
                }
            }

            if EarthOneInterpreterCognitiveStore.shared.showCognitiveDrawer {
                InterpreterCognitiveDrawerView(palette: p)
                    .transition(.move(edge: .trailing))
            } else if EarthOneInterpreterCognitiveStore.shared.showSettingsDrawer {
                InterpreterSettingsDrawerView(palette: p)
                    .transition(.move(edge: .trailing))
            } else if interp.showAIDossierDrawer {
                aiDossierDrawer(p)
                    .transition(.move(edge: .trailing))
            } else if interp.showCompanionDrawer {
                companionDrawer(p)
                    .transition(.move(edge: .trailing))
            } else if interp.showGlossaryDrawer {
                glossaryDrawer(p)
                    .transition(.move(edge: .trailing))
            } else if interp.showDiagnosticsDrawer {
                diagnosticsDrawer(p)
                    .transition(.move(edge: .trailing))
            } else if interp.showHistoryDrawer {
                historyDrawer(p)
                    .transition(.move(edge: .trailing))
            }
        }
        .onAppear { interp.prewarmIfNeeded() }
        .animation(.spring(response: 0.30, dampingFraction: 0.86), value: interp.showAIDossierDrawer)
        .animation(.spring(response: 0.30, dampingFraction: 0.86), value: interp.showGlossaryDrawer)
        .animation(.spring(response: 0.30, dampingFraction: 0.86), value: interp.showHistoryDrawer)
        .animation(.spring(response: 0.30, dampingFraction: 0.86), value: interp.showCompanionDrawer)
    }

    // MARK: - AETHER 3-View Stages (沉浸 / 面对面 180° / 对照双栏)

    private func aetherImmersiveStage(_ p: EarthOnePalette) -> some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                VStack(spacing: 28) {
                    if interp.segments.isEmpty && interp.liveSourceCaption.isEmpty {
                        minimalWelcomeStage(p)
                    } else {
                        if interp.segments.count > 1 || !interp.liveSourceCaption.isEmpty {
                            let history = interp.liveSourceCaption.isEmpty ? Array(interp.segments.dropLast()) : interp.segments
                            VStack(spacing: 20) {
                                ForEach(history) { seg in
                                    quietHistoryRow(seg, p: p)
                                        .id(seg.id)
                                }
                            }
                            .padding(.top, 28)
                            .opacity(0.68)
                        }

                        if !interp.liveSourceCaption.isEmpty {
                            heroLiveSubtitle(p)
                                .id("hero_active")
                        } else if let latest = interp.segments.last {
                            heroCommittedSubtitle(latest, p: p)
                                .id("hero_active")
                        }
                    }
                }
                .padding(.horizontal, 44)
                .padding(.bottom, 32)
                .frame(maxWidth: 860)
                .frame(maxWidth: .infinity)
            }
            .onChange(of: interp.segments.count) {
                withAnimation(.easeOut(duration: 0.28)) {
                    proxy.scrollTo("hero_active", anchor: .center)
                }
            }
            .onChange(of: interp.liveTargetCaption) {
                withAnimation(.easeOut(duration: 0.18)) {
                    proxy.scrollTo("hero_active", anchor: .center)
                }
            }
        }
    }

    private func aetherFaceToFace180Stage(_ p: EarthOnePalette) -> some View {
        let partnerLang = InterpreterLanguageOption.find(interp.otherLangCode)
        let myLang = InterpreterLanguageOption.find(interp.myLangCode)
        let rawSource = !interp.liveSourceCaption.isEmpty ? interp.liveSourceCaption : (interp.segments.last?.sourceText ?? "")
        let rawTarget = !interp.liveTargetCaption.isEmpty ? interp.liveTargetCaption : (interp.segments.last?.translatedText ?? "")
        // Respect activeSpeakerIsMe so partner ALWAYS reads partnerLang upright and I ALWAYS read myLang upright!
        let partnerDisplay = interp.activeSpeakerIsMe ? rawTarget : rawSource
        let myDisplay = interp.activeSpeakerIsMe ? rawSource : rawTarget
        let mySubDisplay = interp.activeSpeakerIsMe ? rawTarget : rawSource

        return VStack(spacing: 12) {
            // Top half: Partner side rotated 180° so opposite person reads upright
            VStack(spacing: 12) {
                HStack(spacing: 6) {
                    Circle().fill(p.primaryText.opacity(0.65)).frame(width: 6, height: 6)
                    Text("对方视角 · \(partnerLang.nameNative) (180°)")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(p.secondaryText)
                }
                Spacer(minLength: 8)
                Text(partnerDisplay.isEmpty ? "تحدث الآن — 面对面实时同传已就绪" : partnerDisplay)
                    .font(.system(size: 30, weight: .medium, design: .serif))
                    .foregroundStyle(partnerDisplay.isEmpty ? p.secondaryText.opacity(0.55) : p.primaryText)
                    .multilineTextAlignment(.center)
                    .lineSpacing(6)
                    .textSelection(.enabled)
                    .environment(\.layoutDirection, partnerLang.isRTL ? .rightToLeft : .leftToRight)
                    .padding(.horizontal, 36)
                Spacer(minLength: 8)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.vertical, 20)
            .earthOneLiquidGlass(cornerRadius: 22, palette: p, interactive: false, clearStyle: true)
            .rotationEffect(.degrees(180))

            // Center interactive swap capsule
            Button { interp.swapSpeakers() } label: {
                HStack(spacing: 7) {
                    Image(systemName: "arrow.up.arrow.down")
                        .font(.system(size: 11, weight: .semibold))
                    Text("\(myLang.nameZh) ⇄ \(partnerLang.nameZh)")
                        .font(.system(size: 12, weight: .semibold))
                }
                .foregroundStyle(p.inkButtonText)
                .padding(.horizontal, 16)
                .frame(height: 32)
                .earthOneGlassCapsule(palette: p, interactive: true, emphasized: true)
            }
            .buttonStyle(.plain)

            // Bottom half: My upright side
            VStack(spacing: 12) {
                HStack(spacing: 6) {
                    Circle().fill(interp.isListening ? Color.red : p.secondaryText.opacity(0.5)).frame(width: 6, height: 6)
                    Text("我方视角 · \(myLang.nameZh)")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(p.secondaryText)
                }
                Spacer(minLength: 8)
                Text(myDisplay.isEmpty ? "轻点下方麦克风开始说话，边说边译" : myDisplay)
                    .font(.system(size: 28, weight: .medium))
                    .foregroundStyle(myDisplay.isEmpty ? p.secondaryText.opacity(0.55) : p.primaryText)
                    .multilineTextAlignment(.center)
                    .lineSpacing(6)
                    .textSelection(.enabled)
                    .environment(\.layoutDirection, myLang.isRTL ? .rightToLeft : .leftToRight)
                    .padding(.horizontal, 36)
                if !mySubDisplay.isEmpty && mySubDisplay != myDisplay {
                    Text(mySubDisplay)
                        .font(.system(size: 15.5, weight: .regular))
                        .foregroundStyle(p.secondaryText)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 36)
                }
                Spacer(minLength: 8)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.vertical, 20)
            .earthOneLiquidGlass(cornerRadius: 22, palette: p, interactive: false, clearStyle: true)
        }
        .padding(.horizontal, 26)
        .padding(.vertical, 10)
    }

    private func aetherDualColumnStage(_ p: EarthOnePalette) -> some View {
        let srcLang = InterpreterLanguageOption.find(interp.myLangCode)
        let tgtLang = InterpreterLanguageOption.find(interp.otherLangCode)

        return HStack(spacing: 16) {
            // Left Column: Source transcript
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("原声 · \(srcLang.nameZh)")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(p.secondaryText)
                    Spacer()
                    if interp.autoDetectSource {
                        Text("自动识别")
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(p.accent)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(p.accent.opacity(0.10), in: Capsule())
                    }
                }
                Divider()
                ScrollView(.vertical, showsIndicators: true) {
                    LazyVStack(alignment: srcLang.isRTL ? .trailing : .leading, spacing: 14) {
                        ForEach(interp.segments) { seg in
                            Text(seg.sourceText)
                                .font(.system(size: 15, weight: .regular))
                                .foregroundStyle(p.primaryText.opacity(0.88))
                                .frame(maxWidth: .infinity, alignment: srcLang.isRTL ? .trailing : .leading)
                                .textSelection(.enabled)
                        }
                        if !interp.liveSourceCaption.isEmpty {
                            Text(interp.liveSourceCaption)
                                .font(.system(size: 18, weight: .semibold))
                                .foregroundStyle(p.primaryText)
                                .frame(maxWidth: .infinity, alignment: srcLang.isRTL ? .trailing : .leading)
                        } else if interp.segments.isEmpty {
                            Text("开始说话或输入文字，左侧实时呈现原声记录")
                                .font(.system(size: 14))
                                .foregroundStyle(p.secondaryText.opacity(0.6))
                                .padding(.top, 20)
                        }
                    }
                    .padding(.vertical, 6)
                }
                .environment(\.layoutDirection, srcLang.isRTL ? .rightToLeft : .leftToRight)
            }
            .padding(22)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .earthOneLiquidGlass(cornerRadius: 22, palette: p, interactive: false, clearStyle: true)

            // Right Column: Target translation
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("实时译文 · \(tgtLang.nameZh) (\(tgtLang.nameNative))")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(p.primaryText)
                    Spacer()
                    if interp.lastLatencyMs > 0 {
                        Text("\(interp.lastLatencyMs) ms")
                            .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(p.secondaryText)
                    }
                }
                Divider().opacity(0.5)
                ScrollView(.vertical, showsIndicators: true) {
                    LazyVStack(alignment: tgtLang.isRTL ? .trailing : .leading, spacing: 16) {
                        ForEach(interp.segments) { seg in
                            let segRTL = InterpreterLanguageOption.find(seg.targetLang).isRTL
                            VStack(alignment: segRTL ? .trailing : .leading, spacing: 6) {
                                Text(seg.translatedText)
                                    .font(.system(size: 16.5, weight: .medium))
                                    .foregroundStyle(p.primaryText)
                                    .frame(maxWidth: .infinity, alignment: segRTL ? .trailing : .leading)
                                    .environment(\.layoutDirection, segRTL ? .rightToLeft : .leftToRight)
                                    .textSelection(.enabled)
                                HStack(spacing: 10) {
                                    Button { interp.speakTargetWithAntiEcho(text: seg.translatedText, langCode: seg.targetLang) } label: {
                                        Image(systemName: "speaker.wave.2").font(.system(size: 10.5))
                                    }.buttonStyle(.plain).foregroundStyle(p.secondaryText).help("朗读译文")
                                    Button { Task { await EarthOneInterpreterCognitiveStore.shared.addBookmark(segment: seg, kind: "highlight") } } label: {
                                        Image(systemName: "bookmark").font(.system(size: 10.5))
                                    }.buttonStyle(.plain).foregroundStyle(p.secondaryText).help("加入书签")
                                    Button { Task { await EarthOneInterpreterCognitiveStore.shared.saveSegmentToVocab(seg) } } label: {
                                        Image(systemName: "text.badge.plus").font(.system(size: 10.5))
                                    }.buttonStyle(.plain).foregroundStyle(p.secondaryText).help("存入生词本")
                                    Button { Task { await EarthOneInterpreterCognitiveStore.shared.retranslateSegment(seg) } } label: {
                                        Image(systemName: "arrow.clockwise").font(.system(size: 10.5))
                                    }.buttonStyle(.plain).foregroundStyle(p.secondaryText).help("重新精译")
                                }
                            }
                        }
                        if !interp.liveTargetCaption.isEmpty {
                            Text(interp.liveTargetCaption)
                                .font(.system(size: 20, weight: .semibold))
                                .foregroundStyle(p.primaryText)
                                .frame(maxWidth: .infinity, alignment: tgtLang.isRTL ? .trailing : .leading)
                        } else if interp.segments.isEmpty {
                            Text(tgtLang.isRTL ? "ستظهر الترجمة الفورية هنا لحظة بلحظة" : "右侧实时对照显示流畅译文")
                                .font(.system(size: 14.5))
                                .foregroundStyle(p.secondaryText.opacity(0.6))
                                .padding(.top, 20)
                        }
                    }
                    .padding(.vertical, 6)
                }
                .environment(\.layoutDirection, tgtLang.isRTL ? .rightToLeft : .leftToRight)
            }
            .padding(22)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .earthOneLiquidGlass(cornerRadius: 22, palette: p, interactive: false, clearStyle: true)
        }
        .padding(.horizontal, 26)
        .padding(.vertical, 12)
    }

    // MARK: - Swiss Liquid Glass Minimal Top Bar (3 Clean Zones — Zero Button Clutter!)

    private func floatingTopBar(_ p: EarthOnePalette) -> some View {
        HStack(spacing: 12) {
            // Left Zone: Compact 3-View Liquid Glass Segment Pill (沉浸 / 面对面 / 双栏)
            HStack(spacing: 2) {
                ForEach(AetherViewLayout.allCases) { layout in
                    let active = interp.aetherLayout == layout
                    Button {
                        withAnimation(.spring(response: 0.28, dampingFraction: 0.86)) {
                            interp.aetherLayout = layout
                        }
                    } label: {
                        Text(layout.label)
                            .font(.system(size: 11.5, weight: active ? .semibold : .regular))
                            .foregroundStyle(active ? p.inkButtonText : p.secondaryText)
                            .padding(.horizontal, 11)
                            .frame(height: 28)
                            .background(active ? p.inkButton : .clear, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(3)
            .earthOneGlassCapsule(palette: p, interactive: false)

            Spacer()

            // Center Zone: Hero Apple Liquid Glass Language Pair Capsule
            HStack(spacing: 6) {
                Menu {
                    ForEach(InterpreterLanguageOption.catalog) { l in
                        Button("\(l.nameZh) · \(l.nameNative)") { interp.myLangCode = l.code }
                    }
                } label: {
                    Text(InterpreterLanguageOption.find(interp.myLangCode).nameZh)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(p.primaryText)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 5)
                }
                .menuStyle(.borderlessButton)
                .fixedSize()

                Button { interp.swapSpeakers() } label: {
                    Image(systemName: "arrow.left.arrow.right")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(p.primaryText)
                        .frame(width: 24, height: 24)
                        .background(p.surface, in: Circle())
                }
                .buttonStyle(.plain)
                .help("互换发言语种")

                Menu {
                    ForEach(InterpreterLanguageOption.catalog) { l in
                        Button("\(l.nameZh) · \(l.nameNative)") { interp.otherLangCode = l.code }
                    }
                } label: {
                    Text(InterpreterLanguageOption.find(interp.otherLangCode).nameZh)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(p.primaryText)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 5)
                }
                .menuStyle(.borderlessButton)
                .fixedSize()

                Divider().frame(height: 14).opacity(0.4)

                Button {
                    interp.applyZhArBidirectionalPreset()
                } label: {
                    let isZhAr = (interp.myLangCode == "zh" && interp.otherLangCode == "ar") || (interp.myLangCode == "ar" && interp.otherLangCode == "zh")
                    Text("中⇄阿")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(isZhAr && interp.autoDetectSource ? p.inkButtonText : p.secondaryText)
                        .padding(.horizontal, 9)
                        .frame(height: 24)
                        .background(isZhAr && interp.autoDetectSource ? p.inkButton : .clear, in: Capsule())
                }
                .buttonStyle(.plain)
                .help("一键中阿双向自动识别")
            }
            .padding(.horizontal, 5)
            .padding(.vertical, 3)
            .earthOneGlassCapsule(palette: p, interactive: false)

            Spacer()

            // Right Zone: Only 3 Crisp Liquid Glass Controls (All Power Tools Neatly in '···' Menu!)
            HStack(spacing: 8) {
                topIconBtn(interp.autoSpeakTarget ? "speaker.wave.2.fill" : "speaker.slash", active: interp.autoSpeakTarget, help: "自动语音播报", p: p) {
                    interp.autoSpeakTarget.toggle()
                }

                topIconBtn("sparkles", active: interp.showAIDossierDrawer, help: "AI 纪要与导出 PDF", p: p) {
                    EarthOneInterpreterCognitiveStore.shared.showCognitiveDrawer = false
                    EarthOneInterpreterCognitiveStore.shared.showSettingsDrawer = false
                    interp.showCompanionDrawer = false
                    interp.showGlossaryDrawer = false
                    interp.showHistoryDrawer = false
                    interp.showAIDossierDrawer.toggle()
                }

                Menu {
                    Section("同传场景") {
                        ForEach(InterpreterMode.allCases) { m in
                            Button {
                                interp.selectMode(m)
                            } label: {
                                HStack {
                                    Text(m.label)
                                    if interp.mode == m { Image(systemName: "checkmark") }
                                }
                            }
                        }
                    }

                    Section("译文风格") {
                        ForEach(InterpreterTone.allCases) { t in
                            Button {
                                interp.tone = t
                            } label: {
                                HStack {
                                    Text(t.label)
                                    if interp.tone == t { Image(systemName: "checkmark") }
                                }
                            }
                        }
                    }

                    Divider()

                    Button {
                        interp.showAIDossierDrawer = false
                        interp.showCompanionDrawer = false
                        interp.showGlossaryDrawer = false
                        interp.showHistoryDrawer = false
                        EarthOneInterpreterCognitiveStore.shared.showSettingsDrawer = false
                        EarthOneInterpreterCognitiveStore.shared.showCognitiveDrawer.toggle()
                    } label: {
                        Label("认知工作区（笔记 / 导图 / 书签）", systemImage: "brain.head.profile")
                    }

                    Button {
                        EarthOneInterpreterCognitiveStore.shared.showCognitiveDrawer = false
                        EarthOneInterpreterCognitiveStore.shared.showSettingsDrawer = false
                        interp.showAIDossierDrawer = false
                        interp.showGlossaryDrawer = false
                        interp.showHistoryDrawer = false
                        interp.showCompanionDrawer.toggle()
                        if interp.showCompanionDrawer && interp.companionShareURL.isEmpty {
                            Task { await interp.createOrRefreshCompanionRoom() }
                        }
                    } label: {
                        Label("同伴扫码共享房间", systemImage: "qrcode")
                    }

                    Button {
                        EarthOneInterpreterCognitiveStore.shared.showCognitiveDrawer = false
                        EarthOneInterpreterCognitiveStore.shared.showSettingsDrawer = false
                        interp.showCompanionDrawer = false
                        interp.showHistoryDrawer = false
                        interp.showGlossaryDrawer.toggle()
                    } label: {
                        Label("个人术语库", systemImage: "book.closed")
                    }

                    Button {
                        EarthOneInterpreterCognitiveStore.shared.showCognitiveDrawer = false
                        EarthOneInterpreterCognitiveStore.shared.showSettingsDrawer = false
                        interp.showCompanionDrawer = false
                        interp.showGlossaryDrawer = false
                        interp.showHistoryDrawer.toggle()
                    } label: {
                        Label("会话历史记录", systemImage: "clock.arrow.circlepath")
                    }

                    Button {
                        EarthOneInterpreterCognitiveStore.shared.showCognitiveDrawer = false
                        interp.showAIDossierDrawer = false
                        interp.showCompanionDrawer = false
                        interp.showGlossaryDrawer = false
                        interp.showHistoryDrawer = false
                        EarthOneInterpreterCognitiveStore.shared.showSettingsDrawer.toggle()
                    } label: {
                        Label("方言与防回声高级设置", systemImage: "slider.horizontal.3")
                    }

                    Button {
                        EarthOneInterpreterCognitiveStore.shared.showCognitiveDrawer = false
                        EarthOneInterpreterCognitiveStore.shared.showSettingsDrawer = false
                        interp.showAIDossierDrawer = false
                        interp.showCompanionDrawer = false
                        interp.showGlossaryDrawer = false
                        interp.showHistoryDrawer = false
                        interp.refreshNativeInputDevices()
                        interp.showDiagnosticsDrawer.toggle()
                    } label: {
                        Label("实时音频诊断中心（不中断同传）", systemImage: "waveform.path.ecg")
                    }

                    Button {
                        interp.chineseOnlyOutput.toggle()
                    } label: {
                        HStack {
                            Label("仅显示中文译文模式", systemImage: "character.zh")
                            if interp.chineseOnlyOutput { Image(systemName: "checkmark") }
                        }
                    }

                    Divider()

                    Button {
                        Task { await interp.startNewSession() }
                    } label: {
                        Label("开启新同传会话", systemImage: "plus")
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(p.primaryText)
                        .frame(width: 30, height: 30)
                        .earthOneGlassCapsule(palette: p, interactive: true)
                }
                .menuStyle(.borderlessButton)
                .fixedSize()
                .help("更多同传功能与设置")
            }
        }
        .padding(.horizontal, 26)
        .padding(.top, 12)
        .padding(.bottom, 8)
    }

    private func topIconBtn(_ symbol: String, active: Bool, help: String, p: EarthOnePalette, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(active ? p.inkButtonText : p.primaryText)
                .frame(width: 30, height: 30)
                .earthOneGlassCapsule(palette: p, interactive: true, emphasized: active)
        }
        .buttonStyle(.plain)
        .help(help)
    }

    // MARK: - Centered Monumental Stage (Unobstructed Halftone Fish + Sharkode Editorial Typography)

    private func minimalWelcomeStage(_ p: EarthOnePalette) -> some View {
        VStack(spacing: 14) {
            Spacer(minLength: 270)

            HStack(alignment: .firstTextBaseline, spacing: 10) {
                ViewfinderFocusBracket(palette: p) {
                    Text("LIVE")
                        .font(.system(size: 24, weight: .regular, design: .serif))
                        .foregroundStyle(p.primaryText)
                }
                Text("listen deeply,")
                    .font(.system(size: 24, weight: .light, design: .serif))
                    .italic()
                    .foregroundStyle(p.primaryText.opacity(0.60))
                Text("speak freely.")
                    .font(.system(size: 24, weight: .regular, design: .serif))
                    .foregroundStyle(p.primaryText.opacity(0.86))
            }

            HStack(spacing: 8) {
                Circle()
                    .fill(interp.isListening ? Color.red : p.primaryText.opacity(0.35))
                    .frame(width: 6, height: 6)
                Text("\(InterpreterLanguageOption.find(interp.myLangCode).nameZh)  ⇄  \(InterpreterLanguageOption.find(interp.otherLangCode).nameZh)")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(p.primaryText.opacity(0.82))
                Text("·")
                    .foregroundStyle(p.secondaryText)
                Text(interp.mode.label)
                    .font(.system(size: 12))
                    .foregroundStyle(p.secondaryText)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 6)
            .earthOneGlassCapsule(palette: p, interactive: false)
        }
        .frame(maxWidth: .infinity)
    }

    private func heroLiveSubtitle(_ p: EarthOnePalette) -> some View {
        let srcRTL = interp.currentSourceLang.isRTL
        let tgtRTL = interp.currentTargetLang.isRTL
        return VStack(spacing: 16) {
            HStack(spacing: 10) {
                HStack(spacing: 6) {
                    Circle()
                        .fill(.red)
                        .frame(width: 7, height: 7)
                    Text("正在实时同传")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.red.opacity(0.9))
                }
                if !interp.detectedDialectBadge.isEmpty {
                    Text(interp.detectedDialectBadge)
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(p.accent)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2.5)
                        .background(p.accent.opacity(p.isDark ? 0.18 : 0.10), in: Capsule())
                }
                if interp.lastLatencyMs > 0 {
                    Text("\(interp.lastLatencyMs)ms")
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(p.secondaryText.opacity(0.8))
                }
            }

            if !interp.chineseOnlyOutput {
                Text(interp.liveSourceCaption)
                    .font(.system(size: 17, weight: .regular))
                    .foregroundStyle(p.secondaryText)
                    .multilineTextAlignment(.center)
                    .environment(\.layoutDirection, srcRTL ? .rightToLeft : .leftToRight)
                    .frame(maxWidth: 740)
            }

            Group {
                if interp.liveTargetCaption.isEmpty {
                    Text("正在生成译文…")
                        .foregroundStyle(p.secondaryText.opacity(0.42))
                } else {
                    Text("\(Text(interp.stableTargetPrefix).foregroundColor(p.primaryText))\(Text(interp.provisionalTargetSuffix).foregroundColor(p.primaryText.opacity(0.56)))")
                }
            }
            .font(.system(size: 34, weight: .medium))
            .multilineTextAlignment(.center)
            .lineSpacing(8)
            .textSelection(.enabled)
            .environment(\.layoutDirection, tgtRTL ? .rightToLeft : .leftToRight)
            .frame(maxWidth: 780)
            .animation(.easeOut(duration: 0.14), value: interp.liveTargetCaption)
        }
        .padding(.vertical, 36)
        .padding(.horizontal, 24)
        .frame(maxWidth: .infinity)
    }

    private func heroCommittedSubtitle(_ seg: InterpreterSegmentItem, p: EarthOnePalette) -> some View {
        let srcOpt = InterpreterLanguageOption.find(seg.sourceLang)
        let tgtOpt = InterpreterLanguageOption.find(seg.targetLang)
        return VStack(spacing: 16) {
            Text("\(seg.direction == "A" ? "我方" : "对方") · \(srcOpt.nameZh) → \(tgtOpt.nameZh)")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(p.secondaryText.opacity(0.75))

            if !interp.chineseOnlyOutput {
                Text(seg.sourceText)
                    .font(.system(size: 16.5, weight: .regular))
                    .foregroundStyle(p.secondaryText)
                    .multilineTextAlignment(.center)
                    .textSelection(.enabled)
                    .environment(\.layoutDirection, srcOpt.isRTL ? .rightToLeft : .leftToRight)
                    .frame(maxWidth: 740)
            }

            Text(seg.translatedText)
                .font(.system(size: 36, weight: .medium))
                .foregroundStyle(p.primaryText)
                .multilineTextAlignment(.center)
                .lineSpacing(8)
                .textSelection(.enabled)
                .environment(\.layoutDirection, tgtOpt.isRTL ? .rightToLeft : .leftToRight)
                .frame(maxWidth: 780)

            HStack(spacing: 18) {
                Button {
                    EarthOneHumanVoiceEngine.shared.speak(text: seg.translatedText, languageCode: tgtOpt.speechLocale)
                } label: {
                    Label("朗读", systemImage: "speaker.wave.2")
                        .font(.system(size: 12))
                        .foregroundStyle(p.secondaryText)
                }
                .buttonStyle(.plain)

                Button {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(seg.translatedText, forType: .string)
                    interp.statusMessage = "已复制译文"
                } label: {
                    Label("复制", systemImage: "doc.on.doc")
                        .font(.system(size: 12))
                        .foregroundStyle(p.secondaryText)
                }
                .buttonStyle(.plain)
            }
            .padding(.top, 4)
        }
        .padding(.vertical, 32)
        .padding(.horizontal, 24)
        .frame(maxWidth: .infinity)
    }

    private func quietHistoryRow(_ seg: InterpreterSegmentItem, p: EarthOnePalette) -> some View {
        let tgtOpt = InterpreterLanguageOption.find(seg.targetLang)
        return VStack(spacing: 6) {
            Text(seg.sourceText)
                .font(.system(size: 13))
                .foregroundStyle(p.secondaryText.opacity(0.8))
                .multilineTextAlignment(.center)
            Text(seg.translatedText)
                .font(.system(size: 19, weight: .regular))
                .foregroundStyle(p.primaryText.opacity(0.86))
                .multilineTextAlignment(.center)
                .textSelection(.enabled)
                .environment(\.layoutDirection, tgtOpt.isRTL ? .rightToLeft : .leftToRight)
        }
        .frame(maxWidth: 720)
        .frame(maxWidth: .infinity)
    }

    // MARK: - Bottom Breathing Orb + Floating Apple Liquid Glass Dock

    private func floatingGlassControlDock(_ p: EarthOnePalette) -> some View {
        HStack(spacing: 12) {
            Button { interp.toggleListening() } label: {
                ZStack {
                    if interp.isListening {
                        Circle()
                            .stroke(Color.red.opacity(0.32), lineWidth: 1.5)
                            .frame(width: 52, height: 52)
                            .scaleEffect(1.0 + CGFloat(interp.audioLevel) * 0.28)
                            .animation(.easeOut(duration: 0.12), value: interp.audioLevel)
                    }
                    Circle()
                        .fill(interp.isListening ? Color.red : p.inkButton)
                        .frame(width: 42, height: 42)
                        .scaleEffect(interp.isListening ? (1.0 + CGFloat(interp.audioLevel) * 0.14) : 1.0)
                        .animation(.easeOut(duration: 0.09), value: interp.audioLevel)
                    Image(systemName: interp.isListening ? "stop.fill" : "mic.fill")
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(interp.isListening ? Color.white : p.inkButtonText)
                }
            }
            .buttonStyle(.plain)
            .help(interp.isListening ? "停止实时同传" : "开启实时同传")

            TextField("直接说话，或输入文字回车即译成\(interp.currentTargetLang.nameZh)…", text: $interp.textInput)
                .textFieldStyle(.plain)
                .font(.system(size: 14.5))
                .foregroundStyle(p.primaryText)
                .onSubmit { interp.sendTypedText() }

            Button { interp.sendTypedText() } label: {
                if interp.isTranslating {
                    ProgressView().controlSize(.small).frame(width: 34)
                } else {
                    let canSend = !interp.textInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    Image(systemName: "arrow.up")
                        .font(.system(size: 13.5, weight: .bold))
                        .foregroundStyle(canSend ? p.inkButtonText : p.secondaryText.opacity(0.6))
                        .frame(width: 34, height: 34)
                        .background(canSend ? p.inkButton : p.surface, in: Circle())
                }
            }
            .buttonStyle(.plain)
            .disabled(interp.isTranslating || interp.textInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .padding(.leading, 8)
        .padding(.trailing, 8)
        .padding(.vertical, 7)
        .frame(maxWidth: 660)
        .earthOneGlassCapsule(palette: p, interactive: false)
        .padding(.horizontal, 28)
        .padding(.top, 6)
        .padding(.bottom, 24)
    }

    // MARK: - Slide-Over Drawers (Glossary / History / Native CoreImage QR Companion)

    private func glossaryDrawer(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("个人术语库")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                Spacer()
                Button { interp.showGlossaryDrawer = false } label: {
                    Image(systemName: "xmark").font(.system(size: 12))
                }
                .buttonStyle(.plain)
            }
            HStack(spacing: 6) {
                TextField("原文", text: $interp.newGlossarySource).textFieldStyle(.roundedBorder)
                TextField("译文", text: $interp.newGlossaryTarget).textFieldStyle(.roundedBorder)
                Button("添加") { Task { await interp.addGlossaryTerm() } }
            }
            ScrollView {
                VStack(spacing: 8) {
                    ForEach(interp.glossary) { term in
                        HStack {
                            Text("\(term.source) → \(term.target)")
                                .font(.system(size: 12.5))
                                .foregroundStyle(p.primaryText)
                            Spacer()
                            Button { Task { await interp.deleteGlossaryTerm(id: term.id) } } label: {
                                Image(systemName: "trash").font(.system(size: 11)).foregroundStyle(p.secondaryText)
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(10)
                        .background(p.surface, in: RoundedRectangle(cornerRadius: 10))
                    }
                }
            }
        }
        .padding(18)
        .frame(width: 300)
        .frame(maxHeight: .infinity)
        .earthOneLiquidGlass(cornerRadius: 22, palette: p, interactive: false, clearStyle: true)
        .padding(10)
    }

    private func historyDrawer(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("同传会话历史")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                Spacer()
                Button { interp.showHistoryDrawer = false } label: {
                    Image(systemName: "xmark").font(.system(size: 12))
                }
                .buttonStyle(.plain)
            }
            TextField("搜索历史会话…", text: $interp.historySearchQuery)
                .textFieldStyle(.roundedBorder)
                .font(.system(size: 11.5))
            ScrollView {
                VStack(spacing: 8) {
                    let q = interp.historySearchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                    let filtered = q.isEmpty ? interp.sessions : interp.sessions.filter { $0.title.lowercased().contains(q) }
                    ForEach(filtered) { sess in
                        HStack {
                            Button {
                                Task { await interp.openHistorySession(id: sess.id) }
                            } label: {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(sess.title)
                                        .font(.system(size: 12.5, weight: sess.id == interp.activeSessionId ? .bold : .medium))
                                        .foregroundStyle(p.primaryText)
                                        .lineLimit(1)
                                    Text("\(sess.myLanguage) ⇄ \(sess.otherLanguage) · \(sess.updatedAt)")
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(p.secondaryText)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            Button { Task { await interp.deleteSession(id: sess.id) } } label: {
                                Image(systemName: "trash").font(.system(size: 11)).foregroundStyle(p.secondaryText)
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(10)
                        .background(sess.id == interp.activeSessionId ? p.accent.opacity(0.12) : p.surface, in: RoundedRectangle(cornerRadius: 10))
                    }
                }
            }
        }
        .padding(18)
        .frame(width: 300)
        .frame(maxHeight: .infinity)
        .earthOneLiquidGlass(cornerRadius: 22, palette: p, interactive: false, clearStyle: true)
        .padding(10)
    }

    private func makeQRImage(_ text: String) -> NSImage? {
        guard !text.isEmpty, let data = text.data(using: .utf8) else { return nil }
        let filter = CIFilter.qrCodeGenerator()
        filter.message = data
        filter.correctionLevel = "M"
        guard let output = filter.outputImage else { return nil }
        let scaled = output.transformed(by: CGAffineTransform(scaleX: 8, y: 8))
        let rep = NSCIImageRep(ciImage: scaled)
        let nsImage = NSImage(size: rep.size)
        nsImage.addRepresentation(rep)
        return nsImage
    }

    private func companionDrawer(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("同伴扫码共享房间")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                Spacer()
                Button { interp.showCompanionDrawer = false } label: {
                    Image(systemName: "xmark").font(.system(size: 12))
                }
                .buttonStyle(.plain)
            }

            HStack(spacing: 6) {
                Button("双向对讲") {
                    Task { await interp.switchCompanionMode("pair_bidirectional") }
                }
                .font(.system(size: 11.5, weight: interp.companionRoomMode == "pair_bidirectional" ? .semibold : .regular))
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(interp.companionRoomMode == "pair_bidirectional" ? p.accent.opacity(0.18) : p.surface, in: Capsule())
                .buttonStyle(.plain)

                Button("多语广播") {
                    Task { await interp.switchCompanionMode("broadcast_multilingual") }
                }
                .font(.system(size: 11.5, weight: interp.companionRoomMode == "broadcast_multilingual" ? .semibold : .regular))
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(interp.companionRoomMode == "broadcast_multilingual" ? p.accent.opacity(0.18) : p.surface, in: Capsule())
                .buttonStyle(.plain)
            }

            if interp.companionBusy {
                ProgressView("正在生成安全扫码房间…")
                    .frame(maxWidth: .infinity, alignment: .center)
                    .padding(.vertical, 32)
            } else if let qr = makeQRImage(interp.companionShareURL) {
                Image(nsImage: qr)
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 196, height: 196)
                    .padding(10)
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 14))
                    .frame(maxWidth: .infinity, alignment: .center)

                Text("对方用手机扫码即可实时同步双语字幕，无需安装 App（当前在线同伴：\(interp.companionGuestCount) 人）")
                    .font(.system(size: 11.5))
                    .foregroundStyle(p.secondaryText)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)

                HStack(spacing: 8) {
                    Button("复制链接") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(interp.companionShareURL, forType: .string)
                        interp.statusMessage = "已复制同伴扫码链接"
                    }
                    .buttonStyle(.borderedProminent)
                    Button("刷新") {
                        Task { await interp.createOrRefreshCompanionRoom() }
                    }
                    .buttonStyle(.bordered)
                }
                .frame(maxWidth: .infinity, alignment: .center)
            } else {
                Text("点击下方按钮生成同伴扫码房间二维码")
                    .font(.system(size: 12))
                    .foregroundStyle(p.secondaryText)
                Button("生成扫码房间") {
                    Task { await interp.createOrRefreshCompanionRoom() }
                }
                .buttonStyle(.borderedProminent)
            }

            Spacer()
        }
        .padding(18)
        .frame(width: 300)
        .frame(maxHeight: .infinity)
        .earthOneLiquidGlass(cornerRadius: 22, palette: p, interactive: false, clearStyle: true)
        .padding(10)
    }

    private func diagnosticsDrawer(_ p: EarthOnePalette) -> some View {
        let d = interp.diagnostics
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("实时音频诊断中心", systemImage: "waveform.path.ecg")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                Spacer()
                Button { interp.showDiagnosticsDrawer = false } label: {
                    Image(systemName: "xmark").font(.system(size: 12))
                }
                .buttonStyle(.plain)
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    diagRow("链路状态", d.stage.rawValue, p)
                    diagRow("麦克风权限", d.micPermission, p)
                    diagRow("语音识别权限", d.speechPermission, p)
                    diagRow("当前输入设备", d.activeInputDeviceName, p)
                    diagRow("采集引擎", d.engineRunning ? "运行中 (\(d.sampleRateHz) Hz)" : "未启动", p)
                    diagRow("首帧耗时", d.timeToFirstFrameMs.map { "\($0) ms" } ?? "待采集", p)
                    diagRow("帧到达率", String(format: "%.1f fps (采集 %d / 识别 %d)", d.frameArrivalFps, d.framesCaptured, d.framesFedToAsr), p)
                    diagRow("真实 RMS / 削波", String(format: "%.4f%@", d.inputRms, d.clippingDetected ? " · CLIP" : ""), p)
                    diagRow("VAD 语音检测", d.voiceActivityDetected ? "检测到人声" : (d.silenceDetected ? "静默" : "环境声"), p)
                    diagRow("设备中断恢复次数", "\(d.interruptionsRecovered) 次", p)
                    if let p50 = d.p50Ms, let p95 = d.p95Ms, let p99 = d.p99Ms {
                        diagRow("实测延迟 P50/P95/P99", "\(p50) / \(p95) / \(p99) ms (n=\(d.latencySamplesMs.count))", p)
                    } else {
                        diagRow("实测延迟 P50/P95/P99", "等待真实语音测量", p)
                    }
                    if !d.lastError.isEmpty {
                        Text(d.lastError)
                            .font(.system(size: 11))
                            .foregroundStyle(.red)
                            .padding(8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.red.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
                    }
                }
            }

            Button {
                interp.refreshNativeInputDevices()
            } label: {
                Text("刷新麦克风设备与权限状态")
                    .font(.system(size: 11.5, weight: .medium))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 7)
                    .background(p.inkButton, in: Capsule())
                    .foregroundStyle(p.inkButtonText)
            }
            .buttonStyle(.plain)
        }
        .padding(18)
        .frame(width: 320)
        .frame(maxHeight: .infinity)
        .earthOneLiquidGlass(cornerRadius: 22, palette: p, interactive: false, clearStyle: true)
        .padding(10)
    }

    private func diagRow(_ key: String, _ value: String, _ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(key)
                .font(.system(size: 10.5))
                .foregroundStyle(p.secondaryText)
            Text(value)
                .font(.system(size: 12, weight: .medium, design: .monospaced))
                .foregroundStyle(p.primaryText)
                .textSelection(.enabled)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(p.surface, in: RoundedRectangle(cornerRadius: 10))
    }

    private func aiDossierDrawer(_ p: EarthOnePalette) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Label("AI 纪要与导出 PDF", systemImage: "sparkles")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                Spacer()
                Button { interp.showAIDossierDrawer = false } label: {
                    Image(systemName: "xmark").font(.system(size: 12))
                }
                .buttonStyle(.plain)
            }

            HStack(spacing: 8) {
                Button {
                    Task { await interp.generateAIDossier() }
                } label: {
                    if interp.dossierBusy {
                        ProgressView().controlSize(.small)
                    } else {
                        Label("AI 智能整理", systemImage: "wand.and.stars")
                    }
                }
                .buttonStyle(.borderedProminent)
                .disabled(interp.dossierBusy || interp.segments.isEmpty)

                Button {
                    Task { await interp.exportDossierPDF() }
                } label: {
                    if interp.pdfBusy {
                        ProgressView().controlSize(.small)
                    } else {
                        Label("导出 PDF", systemImage: "doc.richtext")
                    }
                }
                .buttonStyle(.bordered)
                .disabled(interp.pdfBusy || interp.segments.isEmpty)
            }

            Button {
                let pairs = interp.segments.map { ($0.sourceText, $0.translatedText) }
                interp.showAIDossierDrawer = false
                EarthOneCrossModuleBridge.summarizeInterpreterSession(segments: pairs)
            } label: {
                Label("送入 AI 中心生成高管会议纪要 & 行动项", systemImage: "sparkles.rectangle.stack")
                    .font(.system(size: 11.5))
            }
            .buttonStyle(.bordered)
            .disabled(interp.segments.isEmpty)

            Button {
                Task { await EarthOneInterpreterCognitiveStore.shared.importDossierFlashcards() }
            } label: {
                Label(EarthOneInterpreterCognitiveStore.shared.isImportingFlashcards ? "正在导入…" : "一键导入术语到 FSRS 闪卡", systemImage: "rectangle.stack.badge.plus")
                    .font(.system(size: 11.5))
            }
            .buttonStyle(.bordered)
            .disabled(EarthOneInterpreterCognitiveStore.shared.isImportingFlashcards || interp.activeSessionId == nil)

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if !interp.dossierTitle.isEmpty {
                        Text(interp.dossierTitle)
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(p.primaryText)
                    }
                    if !interp.dossierSummary.isEmpty {
                        Text(interp.dossierSummary)
                            .font(.system(size: 12))
                            .foregroundStyle(p.secondaryText)
                            .lineSpacing(3)
                    }
                    if !interp.dossierHighlights.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("重点导图")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(p.accent)
                            ForEach(interp.dossierHighlights, id: \.self) { h in
                                Text("• \(h)")
                                    .font(.system(size: 12))
                                    .foregroundStyle(p.primaryText)
                                    .textSelection(.enabled)
                            }
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.surface, in: RoundedRectangle(cornerRadius: 10))
                    }
                    if !interp.dossierTerms.isEmpty {
                        VStack(alignment: .leading, spacing: 5) {
                            Text("核心术语")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(p.accent)
                            ForEach(interp.dossierTerms, id: \.self) { t in
                                Text(t)
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(p.secondaryText)
                            }
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.surface, in: RoundedRectangle(cornerRadius: 10))
                    }
                    if !interp.lastExportedPDFPath.isEmpty {
                        Text("已保存至：\(URL(fileURLWithPath: interp.lastExportedPDFPath).lastPathComponent)")
                            .font(.system(size: 11))
                            .foregroundStyle(.green)
                    }
                }
            }

            Divider()

            VStack(alignment: .leading, spacing: 8) {
                Text("AI 随堂 / 会议问答")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                HStack(spacing: 6) {
                    TextField("问刚才讲了什么重点…", text: $interp.copilotQuestion)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit { Task { await interp.askSessionCopilot() } }
                    Button("问") { Task { await interp.askSessionCopilot() } }
                        .disabled(interp.copilotBusy)
                }
                if !interp.copilotAnswer.isEmpty {
                    ScrollView {
                        Text(interp.copilotAnswer)
                            .font(.system(size: 12))
                            .foregroundStyle(p.primaryText)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(maxHeight: 110)
                    .padding(8)
                    .background(p.surface, in: RoundedRectangle(cornerRadius: 8))
                }
            }
        }
        .padding(18)
        .frame(width: 320)
        .frame(maxHeight: .infinity)
        .earthOneLiquidGlass(cornerRadius: 22, palette: p, interactive: false, clearStyle: true)
        .padding(10)
    }
}
