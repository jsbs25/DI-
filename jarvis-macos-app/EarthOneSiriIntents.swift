import Foundation
import AppKit
import AVFoundation
import Speech
import AppIntents
import ONEJarvisCore

// MARK: - Apple Native Speech Recognition Engine (SFSpeechRecognizer + AVAudioEngine)

@MainActor
final class LibraryVoiceRecognizer: ObservableObject {
    static let shared = LibraryVoiceRecognizer()

    @Published var isListening: Bool = false
    @Published var liveTranscript: String = ""
    @Published var statusMessage: String = ""

    private let audioEngine = AVAudioEngine()
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    private var onFinalCompletion: ((String) -> Void)?

    func startListening(localeIdentifier: String, onComplete: @escaping (String) -> Void) {
        if isListening {
            stopListening(submit: true)
            return
        }
        statusMessage = ""
        liveTranscript = ""
        onFinalCompletion = onComplete

        SFSpeechRecognizer.requestAuthorization { [weak self] authStatus in
            Task { @MainActor in
                guard let self else { return }
                switch authStatus {
                case .authorized:
                    self.beginAudioCapture(localeIdentifier: localeIdentifier)
                case .denied:
                    self.statusMessage = "请在「系统设置 → 隐私与安全性 → 语音识别」中允许 EARTH ONE。"
                case .restricted:
                    self.statusMessage = "当前设备限制了语音识别功能。"
                case .notDetermined:
                    self.statusMessage = "等待语音识别权限授权。"
                @unknown default:
                    self.statusMessage = "语音识别权限未知。"
                }
            }
        }
    }

    private func beginAudioCapture(localeIdentifier: String) {
        stopInternalEngine()

        let locale = Locale(identifier: localeIdentifier)
        guard let recognizer = SFSpeechRecognizer(locale: locale) ?? SFSpeechRecognizer(locale: Locale(identifier: "zh-CN")),
              recognizer.isAvailable else {
            statusMessage = "语音识别服务暂不可用，请检查系统听写设置。"
            return
        }

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        self.recognitionRequest = request

        let inputNode = audioEngine.inputNode
        let format = inputNode.outputFormat(forBus: 0)
        inputNode.removeTap(onBus: 0)
        inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            request.append(buffer)
        }

        audioEngine.prepare()
        do {
            try audioEngine.start()
            isListening = true
            statusMessage = "正在聆听… 说完后再次点击即可发送"
        } catch {
            statusMessage = "麦克风启动失败：\(error.localizedDescription)"
            stopInternalEngine()
            return
        }

        recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
            Task { @MainActor in
                guard let self else { return }
                if let result {
                    self.liveTranscript = result.bestTranscription.formattedString
                    if result.isFinal {
                        self.finishAndSubmit()
                    }
                } else if let error, self.isListening {
                    let text = self.liveTranscript.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !text.isEmpty {
                        self.finishAndSubmit()
                    } else {
                        self.statusMessage = "语音识别中断：\(error.localizedDescription)"
                        self.stopInternalEngine()
                    }
                }
            }
        }
    }

    func stopListening(submit: Bool) {
        if submit {
            finishAndSubmit()
        } else {
            onFinalCompletion = nil
            stopInternalEngine()
        }
    }

    private func finishAndSubmit() {
        let text = liveTranscript.trimmingCharacters(in: .whitespacesAndNewlines)
        let cb = onFinalCompletion
        onFinalCompletion = nil
        stopInternalEngine()
        if !text.isEmpty {
            cb?(text)
        }
    }

    private func stopInternalEngine() {
        if audioEngine.isRunning {
            audioEngine.stop()
            audioEngine.inputNode.removeTap(onBus: 0)
        }
        recognitionRequest?.endAudio()
        recognitionRequest = nil
        recognitionTask?.cancel()
        recognitionTask = nil
        isListening = false
    }
}

// MARK: - Deep Link Router (earthone://library/...)

@MainActor
enum EarthOneDeepLinkRouter {
    static func handle(_ url: URL) {
        let scheme = (url.scheme ?? "").lowercased()
        guard scheme == "earthone" || scheme == "earthone-jarvis" else { return }
        let host = (url.host ?? "").lowercased()
        let path = url.path.lowercased()
        let comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
        let q = comps?.queryItems?.first(where: { $0.name == "q" || $0.name == "query" || $0.name == "text" })?.value?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

        NSApp.activate(ignoringOtherApps: true)

        // Handle earthone-jarvis://connect?token=...&origin=... pairing deep link (P0.3 real 10-min TTL validation)
        if scheme == "earthone-jarvis" {
            let rawToken = comps?.queryItems?.first(where: { $0.name == "token" })?.value ?? ""
            let validation = DevicePairingTicketManager.shared.validateAndConsume(rawToken: rawToken)
            switch validation {
            case .valid(let ticket):
                JarvisRelayEngine.shared.stop()
                JarvisRelayEngine.shared.start()
                JarvisUnifiedIslandController.shared.show(
                    startVoice: false,
                    showInput: false,
                    expandPower: true,
                    initialHeadline: "配对已验证（会话 \(ticket.id.prefix(8))）"
                )
            case .rejected(let reason, let message):
                DiagnosticLogger.shared.log("Deep-link pairing rejected [\(reason.rawValue)]: \(message)", category: "pairing", level: "WARN")
                JarvisUnifiedIslandController.shared.show(
                    startVoice: false,
                    showInput: false,
                    expandPower: true,
                    initialHeadline: "配对拒绝：\(message)"
                )
            }
            return
        }

        let goalParam = comps?.queryItems?.first(where: { $0.name == "goal" || $0.name == "q" || $0.name == "query" || $0.name == "text" })?.value?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

        if host == "jarvis" || host == "console" || host == "mac-console" || path.contains("jarvis") {
            if !goalParam.isEmpty {
                JarvisUnifiedIslandController.shared.show(startVoice: false, initialHeadline: goalParam)
                let receipt = JarvisUnifiedDispatcher.shared.submit(goalParam, from: .siriAppIntent)
                if !receipt.accepted {
                    JarvisDualVoicePipeline.shared.headline = receipt.summary
                }
            } else {
                JarvisUnifiedIslandController.shared.show(startVoice: true, initialHeadline: "我在")
            }
            return
        }

        if host == "interpreter" || host == "translate" {
            EarthOneAppStore.shared.selectedTab = .interpreter
            return
        }

        if host == "language" || host == "arabic-learning" {
            EarthOneAppStore.shared.selectedTab = .arabicLearning
            return
        }

        if host == "ai" || host == "ask" || host == "aihub" || path.contains("/ai") {
            EarthOneAppStore.shared.selectedTab = .aihub
            EarthOneAIHubStore.shared.activeWorkspace = .chat
            if !goalParam.isEmpty {
                Task { await EarthOneAIHubStore.shared.sendPrompt(goalParam, forceVoiceReply: true) }
            }
            return
        }

        EarthOneAppStore.shared.selectedTab = .library
        let lib = EarthOneLibraryStore.shared

        if host == "library" || path.contains("library") {
            if path.contains("ask") {
                if lib.activeReaderBook != nil {
                    lib.showAIPanel = true
                    lib.readerSideTab = 0
                    if !q.isEmpty {
                        Task { await lib.sendReaderFollowUp(q, modeLabel: "Siri 提问") }
                    }
                } else {
                    lib.showScholarSheet = true
                    if !q.isEmpty {
                        Task { await lib.askLibraryScholar(q, viaSiri: true) }
                    }
                }
            } else if path.contains("search") {
                lib.activeReaderBook = nil
                lib.activeSection = "全球检索"
                if !q.isEmpty {
                    lib.searchQuery = q
                    Task { await lib.performSearch() }
                }
            } else if path.contains("summary") {
                if lib.activeReaderBook != nil {
                    lib.showAIPanel = true
                    lib.readerSideTab = 0
                    Task { await lib.runDeepReadingAction(.chapterSummary) }
                } else {
                    lib.showScholarSheet = true
                    Task { await lib.askLibraryScholar("请根据我书架上的书籍，总结我当前正在阅读的重点书单与下一步建议。", viaSiri: true) }
                }
            } else if path.contains("read-aloud") || path.contains("read") {
                lib.triggerQuickReadAloud()
            } else if path.contains("voice") {
                if lib.activeReaderBook != nil {
                    lib.showAIPanel = true
                    lib.readerSideTab = 0
                    lib.toggleVoiceForReader()
                } else {
                    lib.showScholarSheet = true
                    lib.toggleVoiceForScholar()
                }
            } else if path.contains("siri") {
                lib.showSiriSheet = true
            }
        }
    }
}

// MARK: - Apple Native Siri & Shortcuts AppIntents (macOS 13+)

@available(macOS 13.0, *)
struct AskLibraryAIIntent: AppIntent {
    static var title: LocalizedStringResource = "问 EARTH ONE 图书馆 AI"
    static var description = IntentDescription("通过 Siri 或快捷指令向 EARTH ONE 图书馆 AI 提问，支持针对当前阅读书籍深度点读或全库咨询。")
    static var openAppWhenRun: Bool = true

    @Parameter(title: "你的问题", requestValueDialog: IntentDialog("你想问 EARTH ONE 图书馆什么问题？"))
    var question: String

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        EarthOneAppStore.shared.selectedTab = .library
        let lib = EarthOneLibraryStore.shared
        let reply: String
        if lib.activeReaderBook != nil {
            lib.showAIPanel = true
            lib.readerSideTab = 0
            reply = await lib.sendReaderFollowUp(question, modeLabel: "Siri 提问")
        } else {
            lib.showScholarSheet = true
            reply = await lib.askLibraryScholar(question, viaSiri: true)
        }
        let spoken = reply.count > 260 ? String(reply.prefix(260)) + "……完整解析已在 EARTH ONE 图书馆中展开。" : reply
        return .result(dialog: IntentDialog(stringLiteral: spoken))
    }
}

@available(macOS 13.0, *)
struct SearchLibraryIntent: AppIntent {
    static var title: LocalizedStringResource = "在 EARTH ONE 图书馆搜书"
    static var description = IntentDescription("通过 Siri 在 EARTH ONE 图书馆的 14 个全球学术与古籍来源中搜索书籍。")
    static var openAppWhenRun: Bool = true

    @Parameter(title: "书名、作者或主题", requestValueDialog: IntentDialog("你想在 EARTH ONE 图书馆搜索什么书？"))
    var keyword: String

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        EarthOneAppStore.shared.selectedTab = .library
        let lib = EarthOneLibraryStore.shared
        lib.activeReaderBook = nil
        lib.activeSection = "全球检索"
        lib.searchQuery = keyword
        await lib.performSearch()
        let count = lib.searchResults.count
        if count > 0 {
            return .result(dialog: "已在 EARTH ONE 图书馆为你找到 \(count) 本与「\(keyword)」相关的书籍。")
        }
        return .result(dialog: "已在 EARTH ONE 图书馆发起「\(keyword)」的全球检索。")
    }
}

@available(macOS 13.0, *)
struct SummarizeCurrentChapterIntent: AppIntent {
    static var title: LocalizedStringResource = "用 EARTH ONE 总结当前章节"
    static var description = IntentDescription("让 EARTH ONE 图书馆 AI 生成当前阅读章节的核心导读与结构总结。")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        EarthOneAppStore.shared.selectedTab = .library
        let lib = EarthOneLibraryStore.shared
        if let book = lib.activeReaderBook {
            lib.showAIPanel = true
            lib.readerSideTab = 0
            let summary = await lib.runDeepReadingAction(.chapterSummary)
            let spoken = summary.count > 240 ? String(summary.prefix(240)) + "……完整章节导读已在 EARTH ONE 中显示。" : summary
            return .result(dialog: IntentDialog(stringLiteral: "《\(book.title)》当前章节导读：\(spoken)"))
        }
        return .result(dialog: "你目前还没有在 EARTH ONE 图书馆打开书籍，请先打开一本书后再让我总结章节。")
    }
}

@available(macOS 13.0, *)
struct ReadAloudCurrentBookIntent: AppIntent {
    static var title: LocalizedStringResource = "用 EARTH ONE 朗读当前书籍"
    static var description = IntentDescription("使用 EARTH ONE 10 语种原生语音引擎朗读当前打开的书籍或选段。")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        EarthOneAppStore.shared.selectedTab = .library
        let lib = EarthOneLibraryStore.shared
        let started = lib.triggerQuickReadAloud()
        if started {
            return .result(dialog: "已开始为你朗读当前书籍。")
        }
        return .result(dialog: "请先在 EARTH ONE 图书馆打开一本书再开启朗读。")
    }
}

@available(macOS 13.0, *)
struct StartVoiceReadingCompanionIntent: AppIntent {
    static var title: LocalizedStringResource = "打开 EARTH ONE 语音伴读"
    static var description = IntentDescription("唤醒 EARTH ONE 图书馆原生实时语音伴读模式，直接开口与 AI 讨论书籍。")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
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
        return .result(dialog: "EARTH ONE 语音伴读已就绪，请直接说出你的问题。")
    }
}

@available(macOS 13.0, *)
struct EarthOneAppShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AskLibraryAIIntent(),
            phrases: [
                "用 \(.applicationName) 问图书馆",
                "向 \(.applicationName) 图书馆提问",
                "Ask \(.applicationName) Library"
            ],
            shortTitle: "问图书馆 AI",
            systemImageName: "sparkles"
        )
        AppShortcut(
            intent: SearchLibraryIntent(),
            phrases: [
                "用 \(.applicationName) 搜书",
                "在 \(.applicationName) 找书",
                "Search \(.applicationName) Library"
            ],
            shortTitle: "搜书",
            systemImageName: "magnifyingglass"
        )
        AppShortcut(
            intent: SummarizeCurrentChapterIntent(),
            phrases: [
                "用 \(.applicationName) 总结这一章",
                "让 \(.applicationName) 导读当前章节",
                "Summarize chapter in \(.applicationName)"
            ],
            shortTitle: "章节导读",
            systemImageName: "doc.text.magnifyingglass"
        )
        AppShortcut(
            intent: ReadAloudCurrentBookIntent(),
            phrases: [
                "用 \(.applicationName) 朗读当前书籍",
                "Read aloud in \(.applicationName)"
            ],
            shortTitle: "朗读当前书",
            systemImageName: "speaker.wave.2"
        )
        AppShortcut(
            intent: StartVoiceReadingCompanionIntent(),
            phrases: [
                "打开 \(.applicationName) 语音伴读",
                "Start \(.applicationName) Voice Reader"
            ],
            shortTitle: "语音伴读",
            systemImageName: "mic.fill"
        )
    }
}
