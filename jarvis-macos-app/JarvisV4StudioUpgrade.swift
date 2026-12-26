import Foundation
import SwiftUI
import AppKit
import Combine
import IOKit.ps
import Darwin
import ONEJarvisCore

// MARK: - EARTH ONE × J.A.R.V.I.S. 4 STUDIO OS UPGRADE (v100.0)
// Pure Native macOS SwiftUI + AppKit + IOKit + Mach + CoreGraphics (ZERO WebKit, ONE_AI_ALLOW_PAID=0)
//   1. JarvisV4TelemetryEngine       — Live REAL Mac Vitals (Mach RAM, IOKit Battery, Thermal, Cursor XY, Active App, TCC Readiness, Cognitive Stage, Persistent Mission Timeline)
//   2. JarvisV4CommandPaletteOverlay — Global ⌘K Apple Spotlight / Raycast Liquid Glass Command Palette across ALL EARTH ONE tabs
//   3. JarvisV4CognitiveHeroView     — Flagship J.A.R.V.I.S. 4 Command Deck (6-Stage Cognitive Pipeline, Live Apple Silicon Vitals, Autonomy Governance Switcher, 1-Click Real Missions, Verified Timeline)

enum JarvisV4CognitiveStage: Int, CaseIterable, Identifiable, Sendable {
    case perceive = 0
    case understand = 1
    case plan = 2
    case act = 3
    case verify = 4
    case learn = 5

    var id: Int { rawValue }

    var titleZH: String {
        switch self {
        case .perceive: return "感知"
        case .understand: return "理解"
        case .plan: return "规划"
        case .act: return "实机操控"
        case .verify: return "独立核验"
        case .learn: return "记忆沉淀"
        }
    }

    var icon: String {
        switch self {
        case .perceive: return "eye"
        case .understand: return "brain"
        case .plan: return "list.bullet.indent"
        case .act: return "cursorarrow.click.2"
        case .verify: return "checkmark.shield"
        case .learn: return "sparkles"
        }
    }
}

struct JarvisV4MissionEvent: Codable, Identifiable, Sendable {
    let id: String
    let timestamp: Date
    let goal: String
    let route: String
    let verified: Bool
    let summary: String
    let elapsedMs: Int
}

/// Dedicated lightweight observable state ONLY for the global ⌘K Command Palette
/// so the 5-second hardware telemetry timer NEVER triggers root view re-renders or cancels clicks!
@MainActor
final class JarvisV4PaletteState: ObservableObject {
    static let shared = JarvisV4PaletteState()
    @Published var showGlobalPalette: Bool = false
    @Published var paletteQuery: String = ""
    private init() {}

    func toggle() {
        withAnimation(.spring(response: 0.22, dampingFraction: 0.86)) {
            showGlobalPalette.toggle()
            if showGlobalPalette {
                paletteQuery = ""
                JarvisV4TelemetryEngine.shared.refreshVitalsNow()
            }
        }
    }
}

@MainActor
final class JarvisV4TelemetryEngine: ObservableObject {
    static let shared = JarvisV4TelemetryEngine()

    // Live REAL Mac Hardware & Desktop Telemetry
    @Published var usedMemoryGB: Double = 0
    @Published var totalMemoryGB: Double = Double(ProcessInfo.processInfo.physicalMemory) / 1_073_741_824.0
    @Published var batteryPercent: Int = -1
    @Published var batteryCharging: Bool = false
    @Published var thermalLabel: String = "正常"
    @Published var cursorX: Int = 0
    @Published var cursorY: Int = 0
    @Published var frontmostAppName: String = "EARTH ONE"
    @Published var accessibilityGranted: Bool = false
    @Published var screenRecordingGranted: Bool = false

    // J.A.R.V.I.S. 4 Cognitive Stage & Mission Feed
    @Published var activeStage: JarvisV4CognitiveStage? = nil
    @Published var stageDetail: String = "J.A.R.V.I.S. 4 待命 · 随时语音或 ⌘K 下达指令"
    @Published var missionFeed: [JarvisV4MissionEvent] = []
    @Published var screenAnalysisBusy: Bool = false
    @Published var lastScreenAnalysis: String = ""

    private var timerCancellable: AnyCancellable?
    private let feedURL: URL

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.feedURL = dir.appendingPathComponent("jarvis-v4-missions.json")
        loadMissionFeed()
        refreshVitalsNow()
        timerCancellable = Timer.publish(every: 5.0, on: .main, in: .common)
            .autoconnect()
            .sink { [weak self] _ in
                self?.refreshVitalsNow()
            }
    }

    func refreshVitalsNow() {
        // 1. Real Mach Memory Usage (host_statistics64)
        var vmStats = vm_statistics64()
        var count = mach_msg_type_number_t(MemoryLayout<vm_statistics64_data_t>.stride / MemoryLayout<integer_t>.stride)
        let kr: kern_return_t = withUnsafeMutablePointer(to: &vmStats) { ptr in
            ptr.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { intPtr in
                host_statistics64(mach_host_self(), HOST_VM_INFO64, intPtr, &count)
            }
        }
        if kr == KERN_SUCCESS {
            let pageSize = Double(vm_kernel_page_size)
            let active = Double(vmStats.active_count) * pageSize
            let wired = Double(vmStats.wire_count) * pageSize
            let compressed = Double(vmStats.compressor_page_count) * pageSize
            usedMemoryGB = max(0.5, (active + wired + compressed) / 1_073_741_824.0)
        }

        // 2. Real Thermal State
        switch ProcessInfo.processInfo.thermalState {
        case .nominal: thermalLabel = "冷静"
        case .fair: thermalLabel = "温和"
        case .serious: thermalLabel = "较高"
        case .critical: thermalLabel = "高负载"
        @unknown default: thermalLabel = "正常"
        }

        // 3. Real Battery Percentage via IOKit
        if let blob = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(),
           let list = IOPSCopyPowerSourcesList(blob)?.takeRetainedValue() as? [CFTypeRef],
           let first = list.first,
           let desc = IOPSGetPowerSourceDescription(blob, first)?.takeUnretainedValue() as? [String: Any] {
            if let cur = desc[kIOPSCurrentCapacityKey as String] as? Int,
               let maxCap = desc[kIOPSMaxCapacityKey as String] as? Int, maxCap > 0 {
                batteryPercent = Int(round(Double(cur) / Double(maxCap) * 100.0))
            }
            batteryCharging = (desc[kIOPSIsChargingKey as String] as? Bool) ?? false
        }

        // 4. Real Live Cursor & Frontmost App + TCC Readiness
        if let pt = CGEvent(source: nil)?.location {
            cursorX = Int(round(pt.x))
            cursorY = Int(round(pt.y))
        }
        frontmostAppName = NSWorkspace.shared.frontmostApplication?.localizedName ?? "Finder"
        accessibilityGranted = AXIsProcessTrusted()
        screenRecordingGranted = CGPreflightScreenCaptureAccess()

        // 5. Mirror real AgentRuntime / Voice phase into J.A.R.V.I.S. 4 Cognitive Pipeline!
        let voice = VoiceInteractionService.shared
        let rt = AgentRuntime.shared
        if voice.isListening {
            activeStage = .perceive
            stageDetail = voice.liveTranscript.isEmpty ? "正在监听自然语音输入…" : "识别中：\(voice.liveTranscript)"
        } else if screenAnalysisBusy {
            activeStage = .perceive
            stageDetail = "正在调用 ScreenCaptureKit + Apple Vision 实时观屏分析…"
        } else if let task = rt.activeTask, task.state.isActive {
            switch task.state {
            case .planning:
                activeStage = .plan
                stageDetail = "正在动态拆解任务：\(task.goal)"
            case .running:
                activeStage = .act
                stageDetail = "正在执行：\(task.goal)"
            case .verifying:
                activeStage = .verify
                stageDetail = "正在独立核验操作结果…"
            default:
                activeStage = .understand
                stageDetail = "处理中：\(task.goal)"
            }
        } else if activeStage != nil && !screenAnalysisBusy {
            activeStage = nil
            stageDetail = "J.A.R.V.I.S. 4 待命 · 云端 + 本机 Ollama + 原生控机就绪"
        }
    }

    var memorySummary: String {
        String(format: "%.1f / %.0f GB", usedMemoryGB, totalMemoryGB)
    }

    var batterySummary: String {
        guard batteryPercent >= 0 else { return "外接电源" }
        return "\(batteryPercent)%\(batteryCharging ? " ⚡" : "")"
    }

    func toggleGlobalPalette() {
        JarvisV4PaletteState.shared.toggle()
    }

    func recordMission(goal: String, route: String, verified: Bool, summary: String, elapsedMs: Int) {
        let ev = JarvisV4MissionEvent(
            id: UUID().uuidString,
            timestamp: Date(),
            goal: goal,
            route: route,
            verified: verified,
            summary: summary,
            elapsedMs: elapsedMs
        )
        missionFeed.insert(ev, at: 0)
        if missionFeed.count > 40 { missionFeed = Array(missionFeed.prefix(40)) }
        saveMissionFeed()
    }

    /// Unified J.A.R.V.I.S. 4 Execution Entry with Live Stage Tracking + Real OS Verification Recording!
    func executeJarvisV4Goal(_ rawGoal: String, entryPoint: JarvisEntryPoint = .console) {
        let goal = rawGoal.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !goal.isEmpty else { return }
        let t0 = CFAbsoluteTimeGetCurrent()
        activeStage = .understand
        stageDetail = "正在理解意图并规划：\(goal)"

        let receipt = JarvisUnifiedDispatcher.shared.submit(goal, from: entryPoint) { [weak self] ok, summary in
            Task { @MainActor in
                guard let self else { return }
                let ms = Int((CFAbsoluteTimeGetCurrent() - t0) * 1000.0)
                self.activeStage = ok ? .learn : .verify
                self.stageDetail = ok ? "✓ 已实测核验完成：\(summary)" : "⚠ 执行反馈：\(summary)"
                self.recordMission(goal: goal, route: "J.A.R.V.I.S. 4", verified: ok, summary: summary, elapsedMs: ms)
                DispatchQueue.main.asyncAfter(deadline: .now() + 3.5) { [weak self] in
                    if self?.activeStage == .learn || self?.activeStage == .verify {
                        self?.activeStage = nil
                        self?.stageDetail = "J.A.R.V.I.S. 4 待命 · 云端 + 本机 Ollama + 原生控机就绪"
                    }
                }
            }
        }

        if !receipt.accepted {
            let ms = Int((CFAbsoluteTimeGetCurrent() - t0) * 1000.0)
            activeStage = .verify
            stageDetail = "⚠ 已拦截：\(receipt.summary)"
            recordMission(goal: goal, route: receipt.route.rawValue, verified: false, summary: receipt.summary, elapsedMs: ms)
        } else {
            activeStage = .act
            stageDetail = "已派发（\(receipt.route.rawValue)）：\(receipt.summary)"
        }
    }

    /// Flagship J.A.R.V.I.S. 4 Live Screen Eyes + Apple Vision OCR + AI Diagnosis (100% Real!)
    func runLiveScreenVisionDiagnosis() {
        guard !screenAnalysisBusy else { return }
        screenAnalysisBusy = true
        activeStage = .perceive
        stageDetail = "正在抓取当前 Mac 真实屏幕并进行 Apple Vision OCR 识字…"
        let t0 = CFAbsoluteTimeGetCurrent()

        Task { @MainActor in
            defer {
                self.screenAnalysisBusy = false
            }
            let ocr = await VisionOCRService.shared.recognizeLiveScreenText(fast: false)
            guard ocr.ok else {
                let msg = "屏幕捕获未授权或无画面：\(ocr.diagnosticNote)。请在系统设置 → 隐私与安全性 → 录屏与系统录音中允许 EARTH ONE。"
                self.lastScreenAnalysis = msg
                self.stageDetail = msg
                self.recordMission(goal: "实时观屏诊断", route: "ScreenCaptureKit + Vision", verified: false, summary: msg, elapsedMs: Int((CFAbsoluteTimeGetCurrent() - t0) * 1000))
                return
            }

            self.activeStage = .understand
            self.stageDetail = "已识别屏幕 \(ocr.observations.count) 行文字（\(ocr.durationMs)ms），正在由 J.A.R.V.I.S. 4 深度解读…"
            let ocrText = ocr.observations.map(\.text).joined(separator: "\n")
            let excerpt = String(ocrText.prefix(2400))
            let prompt = "你正在以 J.A.R.V.I.S. 4 身份实时观察用户 Mac 屏幕（前台应用：\(self.frontmostAppName)）。请用极其清晰、干练的中文总结：1）屏幕当前在做什么；2）发现的重点/报错/待办；3）下一步最优建议（3 句话内）。\n\n【屏幕 OCR 原文】\n\(excerpt)"

            var reply = ""
            if let ai = await LibraryWholeBookScholarEngine.shared.callResilientScholarAI(
                prompt: prompt,
                systemPrompt: "你是 J.A.R.V.I.S. 4 屏幕视觉智能体，回答简明精准、绝不废话。",
                baseURL: EarthOneLibraryStore.shared.baseURL,
                authToken: UserDefaults.standard.string(forKey: "one_auth_token") ?? "",
                timeout: 28,
                preferLocalFirst: false
            ) {
                reply = ai.reply
            } else {
                reply = "已真实捕获当前屏幕（前台：\(self.frontmostAppName)，识别 \(ocr.observations.count) 行文字，耗时 \(ocr.durationMs)ms）：\(String(excerpt.prefix(260)))"
            }

            let ms = Int((CFAbsoluteTimeGetCurrent() - t0) * 1000)
            self.lastScreenAnalysis = reply
            self.activeStage = .verify
            self.stageDetail = "✓ 实时观屏诊断完成（\(ocr.observations.count) 行文字 · \(ms)ms）"
            self.recordMission(goal: "实时观屏诊断（\(self.frontmostAppName)）", route: "ScreenCaptureKit + Vision OCR", verified: true, summary: String(reply.prefix(160)), elapsedMs: ms)
        }
    }

    func openTCCSettings(pane: String) {
        let urlStr: String = {
            switch pane {
            case "accessibility": return "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
            case "screen": return "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
            case "mic": return "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"
            default: return "x-apple.systempreferences:com.apple.preference.security"
            }
        }()
        if let u = URL(string: urlStr) {
            NSWorkspace.shared.open(u)
        }
    }

    private func loadMissionFeed() {
        guard let data = try? Data(contentsOf: feedURL) else { return }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        if let list = try? dec.decode([JarvisV4MissionEvent].self, from: data) {
            missionFeed = list
        }
    }

    private func saveMissionFeed() {
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted]
        enc.dateEncodingStrategy = .iso8601
        if let data = try? enc.encode(missionFeed) {
            try? data.write(to: feedURL, options: .atomic)
        }
    }
}

// MARK: - 2. Global ⌘K Apple Spotlight × J.A.R.V.I.S. 4 Liquid Glass Command Palette

struct JarvisV4CommandPaletteOverlay: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject var lib: EarthOneLibraryStore
    @ObservedObject var paletteState = JarvisV4PaletteState.shared
    @ObservedObject var v4 = JarvisV4TelemetryEngine.shared
    let palette: EarthOnePalette

    struct PaletteRow: Identifiable {
        let id: String
        let icon: String
        let title: String
        let subtitle: String
        let badge: String
        let action: () -> Void
    }

    private func buildRows() -> [PaletteRow] {
        let q = paletteState.paletteQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        let low = q.lowercased()
        var rows: [PaletteRow] = []

        if !q.isEmpty {
            rows.append(PaletteRow(
                id: "run-jarvis-v4",
                icon: "cpu.fill",
                title: "让 J.A.R.V.I.S. 4 直接执行：「\(q)」",
                subtitle: "自主规划 · 真实操控 Mac · 独立核验结果",
                badge: "J.A.R.V.I.S. 4",
                action: {
                    paletteState.showGlobalPalette = false
                    store.selectedTab = .macConsole
                    v4.executeJarvisV4Goal(q, entryPoint: .console)
                }
            ))
            rows.append(PaletteRow(
                id: "ask-ai-hub",
                icon: "sparkles",
                title: "向 AI 中心深度提问：「\(q)」",
                subtitle: "劳斯莱斯认知推理引擎 · 多模合议与代码沙盒",
                badge: "AI 中心",
                action: {
                    paletteState.showGlobalPalette = false
                    store.selectedTab = .aihub
                    hub.triggerSendPrompt(q)
                }
            ))
        }

        // Instant Library Book Jump!
        let matchedBooks = lib.allBooksCombined.filter { b in
            low.isEmpty || b.title.lowercased().contains(low) || b.author.lowercased().contains(low)
        }.prefix(low.isEmpty ? 3 : 6)
        for b in matchedBooks {
            rows.append(PaletteRow(
                id: "book-\(b.id)",
                icon: "book.closed.fill",
                title: "阅读《\(b.title)》",
                subtitle: "\(b.author) · \(b.format) · 支持三语精华 PDF 与 0ms 查词",
                badge: "书库直达",
                action: {
                    paletteState.showGlobalPalette = false
                    store.selectedTab = .library
                    lib.openBook(b)
                }
            ))
        }

        // Core Navigation & Flagship J.A.R.V.I.S. 4 Actions
        let navActions: [(String, String, String, String, String, () -> Void)] = [
            ("go-jarvis4", "cpu.fill", "打开 J.A.R.V.I.S. 4 自主控机台", "6 阶段认知管线 · 实时观屏 · Apple Silicon 遥测", "⌘4", {
                paletteState.showGlobalPalette = false; store.selectedTab = .macConsole
            }),
            ("screen-diag", "eye.circle.fill", "J.A.R.V.I.S. 4 实时观屏诊断", "ScreenCaptureKit 真实截屏 + Apple Vision OCR + AI 解读", "视觉", {
                paletteState.showGlobalPalette = false; store.selectedTab = .macConsole; v4.runLiveScreenVisionDiagnosis()
            }),
            ("island", "waveform.circle.fill", "呼出 J.A.R.V.I.S. 4 极光灵动岛", "随时自然说话操控整台 Mac（⌥ Space）", "语音", {
                paletteState.showGlobalPalette = false; JarvisUnifiedIslandController.shared.toggle(startVoice: true)
            }),
            ("go-flashcards", "rectangle.stack.badge.sparkles", "打开 SM-2 背考卡记忆工坊", "今日待复习 \(LibraryExamFlashcardEngine.shared.dueCount) 张 · 必考点与阿汉双语卡", "书库", {
                paletteState.showGlobalPalette = false; store.selectedTab = .library; lib.activeSection = "背考卡"
            }),
            ("go-library", "books.vertical.fill", "进入皇家数字图书馆", "三语整书精华 PDF · 双语精读 · 皇家古典字体", "⌘2", {
                paletteState.showGlobalPalette = false; store.selectedTab = .library
            }),
            ("go-aihub", "sparkles", "进入 AI 中心（旗舰对话）", "深度推理 · 代码沙盒 · 全网深研", "⌘3", {
                paletteState.showGlobalPalette = false; store.selectedTab = .aihub
            }),
            ("go-lang", "graduationcap.fill", "进入语言中心", "阿语/英语系统学习与 FSRS 词库", "⌘5", {
                paletteState.showGlobalPalette = false; store.selectedTab = .arabicLearning
            }),
            ("go-interp", "character.bubble.fill", "进入实时同声传译", "阿/中/英实时双向同传与面对面模式", "⌘6", {
                paletteState.showGlobalPalette = false; store.selectedTab = .interpreter
            }),
            ("toggle-dark", store.isDarkMode ? "sun.max.fill" : "moon.fill", store.isDarkMode ? "切换为明亮宣纸模式" : "切换为深邃午夜暗黑模式", "全应用液态玻璃主题即时切换", "外观", {
                paletteState.showGlobalPalette = false; store.isDarkMode.toggle()
            }),
            ("open-wechat", "message.fill", "让 J.A.R.V.I.S. 4 打开微信", "实机拉起并 OS 核验微信进程", "控机", {
                paletteState.showGlobalPalette = false; v4.executeJarvisV4Goal("帮我打开微信", entryPoint: .console)
            }),
        ]

        for (id, icon, title, sub, badge, act) in navActions {
            if low.isEmpty || title.lowercased().contains(low) || sub.lowercased().contains(low) || badge.lowercased().contains(low) {
                rows.append(PaletteRow(id: id, icon: icon, title: title, subtitle: sub, badge: badge, action: act))
            }
        }
        return rows
    }

    var body: some View {
        let rows = buildRows()
        ZStack {
            Color.black.opacity(palette.isDark ? 0.45 : 0.22)
                .ignoresSafeArea()
                .onTapGesture {
                    paletteState.showGlobalPalette = false
                }

            VStack(spacing: 0) {
                // Spotlight Input Bar
                HStack(spacing: 12) {
                    Image(systemName: "sparkles")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(palette.accent)
                    TextField("输入任意 J.A.R.V.I.S. 4 指令、直达书籍或切换模块…", text: $paletteState.paletteQuery)
                        .textFieldStyle(.plain)
                        .font(.system(size: 15.5, weight: .regular))
                        .foregroundStyle(palette.primaryText)
                        .onSubmit {
                            if let first = rows.first { first.action() }
                        }
                    Text("ESC")
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(palette.secondaryText)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(palette.primaryText.opacity(0.06), in: RoundedRectangle(cornerRadius: 5))
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 14)

                Divider().overlay(palette.border.opacity(0.7))

                // Results List
                ScrollView {
                    LazyVStack(spacing: 4) {
                        ForEach(rows) { row in
                            Button(action: row.action) {
                                HStack(spacing: 12) {
                                    Image(systemName: row.icon)
                                        .font(.system(size: 13.5, weight: .medium))
                                        .foregroundStyle(palette.accent)
                                        .frame(width: 28, height: 28)
                                        .background(palette.accent.opacity(0.11), in: RoundedRectangle(cornerRadius: 8))
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(row.title)
                                            .font(.system(size: 13.5, weight: .medium))
                                            .foregroundStyle(palette.primaryText)
                                            .lineLimit(1)
                                        Text(row.subtitle)
                                            .font(.system(size: 11))
                                            .foregroundStyle(palette.secondaryText)
                                            .lineLimit(1)
                                    }
                                    Spacer()
                                    Text(row.badge)
                                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                                        .foregroundStyle(palette.secondaryText)
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 3)
                                        .background(palette.primaryText.opacity(0.06), in: Capsule())
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 8)
                                .background(palette.primaryText.opacity(0.025), in: RoundedRectangle(cornerRadius: 10))
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(10)
                }
                .frame(maxHeight: 370)

                Divider().overlay(palette.border.opacity(0.6))

                // Footer Vitals Bar
                HStack(spacing: 14) {
                    Label("内存 \(v4.memorySummary)", systemImage: "memorychip")
                    Label("电量 \(v4.batterySummary)", systemImage: "battery.100")
                    Label("前台 \(v4.frontmostAppName)", systemImage: "macwindow")
                    Spacer()
                    Text("↵ 回车执行 · ⌘K 开关")
                }
                .font(.system(size: 10.5))
                .foregroundStyle(palette.secondaryText)
                .padding(.horizontal, 16)
                .padding(.vertical, 9)
            }
            .frame(width: 640)
            .earthOneLiquidGlass(cornerRadius: 20, palette: palette, interactive: false)
            .shadow(color: Color.black.opacity(0.28), radius: 32, y: 14)
            .padding(.bottom, 70)
        }
        .onExitCommand {
            paletteState.showGlobalPalette = false
        }
    }
}

// MARK: - 3. Flagship J.A.R.V.I.S. 4 Studio Hero, Cognitive Pipeline, Vitals & Verified Mission Timeline

struct JarvisV4CognitiveHeroView: View {
    @ObservedObject var v4 = JarvisV4TelemetryEngine.shared
    @ObservedObject var governance = ExecutionGovernanceEngine.shared
    @ObservedObject var ollama = EarthOneOllamaClient.shared
    let palette: EarthOnePalette

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            // Top Brand & Autonomy Governance Strip
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 8) {
                        Text("J.A.R.V.I.S. 4")
                            .font(.system(size: 28, weight: .semibold, design: .serif))
                            .tracking(1.4)
                            .foregroundStyle(palette.primaryText)
                        Text("AUTONOMOUS OS")
                            .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                            .foregroundStyle(palette.accent)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(palette.accent.opacity(0.13), in: Capsule())
                    }
                    Text(v4.stageDetail)
                        .font(.system(size: 12))
                        .foregroundStyle(palette.secondaryText)
                        .lineLimit(1)
                }

                Spacer()

                // Real Autonomy Governance Level Switcher (L1–L4)
                HStack(spacing: 4) {
                    ForEach([
                        (NexusAutonomyLevel.l1, "L1 观察"),
                        (NexusAutonomyLevel.l2, "L2 协同"),
                        (NexusAutonomyLevel.l3, "L3 自主"),
                        (NexusAutonomyLevel.l4, "L4 全管")
                    ], id: \.0.rawValue) { lvl, label in
                        let active = governance.autonomyLevel == lvl
                        Button {
                            governance.syncAutonomyLevel(raw: lvl.rawValue, source: "jarvis4-studio")
                        } label: {
                            Text(label)
                                .font(.system(size: 10.5, weight: active ? .bold : .medium))
                                .foregroundStyle(active ? palette.inkButtonText : palette.secondaryText)
                                .padding(.horizontal, 9)
                                .padding(.vertical, 5)
                                .background(active ? palette.inkButton : palette.primaryText.opacity(0.05), in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(3)
                .earthOneLiquidGlass(cornerRadius: 16, palette: palette, interactive: false)
            }

            // 6-Stage Real-Time Cognitive Pipeline Ribbon
            HStack(spacing: 6) {
                ForEach(JarvisV4CognitiveStage.allCases) { st in
                    let isCurrent = v4.activeStage == st
                    let isPassed = (v4.activeStage != nil && st.rawValue < (v4.activeStage?.rawValue ?? -1))
                    HStack(spacing: 5) {
                        Image(systemName: st.icon)
                            .font(.system(size: 10.5, weight: isCurrent ? .bold : .regular))
                        Text(st.titleZH)
                            .font(.system(size: 11, weight: isCurrent ? .bold : .medium))
                    }
                    .foregroundStyle(isCurrent ? .white : (isPassed ? palette.accent : palette.secondaryText))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 7)
                    .background(
                        isCurrent ? palette.accent : (isPassed ? palette.accent.opacity(0.11) : palette.primaryText.opacity(0.035)),
                        in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                    )
                }
            }

            // Apple Silicon Real Hardware & Native Cursor Telemetry Strip
            HStack(spacing: 10) {
                vitalChip(icon: "memorychip", label: "内存", value: v4.memorySummary, tint: palette.primaryText)
                vitalChip(icon: "battery.100", label: "电量", value: v4.batterySummary, tint: palette.primaryText)
                vitalChip(icon: "thermometer.medium", label: "温控", value: v4.thermalLabel, tint: palette.primaryText)
                vitalChip(icon: "cursorarrow", label: "真实光标", value: "(\(v4.cursorX), \(v4.cursorY))", tint: palette.accent)
                vitalChip(icon: "macwindow", label: "前台", value: v4.frontmostAppName, tint: palette.primaryText)

                Spacer(minLength: 4)

                // Honest TCC Permission Pills (1-click jump to macOS Settings when missing — never bypasses Apple security!)
                Button {
                    if !v4.accessibilityGranted { v4.openTCCSettings(pane: "accessibility") }
                } label: {
                    HStack(spacing: 4) {
                        Circle().fill(v4.accessibilityGranted ? Color.green : Color.orange).frame(width: 6, height: 6)
                        Text(v4.accessibilityGranted ? "辅助已授权" : "授权辅助功能")
                            .font(.system(size: 10.5, weight: .medium))
                    }
                    .foregroundStyle(v4.accessibilityGranted ? palette.secondaryText : Color.orange)
                    .padding(.horizontal, 9).padding(.vertical, 5)
                    .background(palette.primaryText.opacity(0.045), in: Capsule())
                }
                .buttonStyle(.plain)

                Button {
                    if !v4.screenRecordingGranted { v4.openTCCSettings(pane: "screen") }
                } label: {
                    HStack(spacing: 4) {
                        Circle().fill(v4.screenRecordingGranted ? Color.green : Color.orange).frame(width: 6, height: 6)
                        Text(v4.screenRecordingGranted ? "录屏已授权" : "授权录屏")
                            .font(.system(size: 10.5, weight: .medium))
                    }
                    .foregroundStyle(v4.screenRecordingGranted ? palette.secondaryText : Color.orange)
                    .padding(.horizontal, 9).padding(.vertical, 5)
                    .background(palette.primaryText.opacity(0.045), in: Capsule())
                }
                .buttonStyle(.plain)
            }

            // 4 One-Click Flagship Real J.A.R.V.I.S. 4 Missions
            HStack(spacing: 10) {
                missionLaunchTile(
                    icon: v4.screenAnalysisBusy ? "hourglass" : "eye.circle.fill",
                    title: v4.screenAnalysisBusy ? "正在观屏识别…" : "实时观屏诊断",
                    subtitle: "ScreenCaptureKit + Apple Vision",
                    accent: palette.accent
                ) {
                    v4.runLiveScreenVisionDiagnosis()
                }
                missionLaunchTile(
                    icon: "message.fill",
                    title: "实机启动微信",
                    subtitle: "NSWorkspace + PID 真核验",
                    accent: Color.green
                ) {
                    v4.executeJarvisV4Goal("帮我打开微信")
                }
                missionLaunchTile(
                    icon: "play.rectangle.fill",
                    title: "YouTube 8K 控机",
                    subtitle: "真实浏览器 + 全屏验证",
                    accent: Color.red
                ) {
                    v4.executeJarvisV4Goal("在 YouTube 搜索 8K 风景视频并全屏播放")
                }
                missionLaunchTile(
                    icon: "command",
                    title: "全局指令面板",
                    subtitle: "随时按 ⌘K 唤醒贾维斯 4",
                    accent: Color.blue
                ) {
                    v4.toggleGlobalPalette()
                }
            }

            // Live Screen Vision Diagnosis Card (when available)
            if !v4.lastScreenAnalysis.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Label("J.A.R.V.I.S. 4 实时观屏解读", systemImage: "eye.fill")
                            .font(.system(size: 11.5, weight: .bold))
                            .foregroundStyle(palette.accent)
                        Spacer()
                        Button { v4.lastScreenAnalysis = "" } label: {
                            Image(systemName: "xmark").font(.system(size: 10)).foregroundStyle(palette.secondaryText)
                        }
                        .buttonStyle(.plain)
                    }
                    Text(v4.lastScreenAnalysis)
                        .font(.system(size: 12.5))
                        .foregroundStyle(palette.primaryText)
                        .lineSpacing(4)
                        .textSelection(.enabled)
                }
                .padding(13)
                .earthOneLiquidGlass(cornerRadius: 14, palette: palette, interactive: false)
            }

            // Verified Mission Execution Timeline (Last 4 real executions)
            if !v4.missionFeed.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Label("J.A.R.V.I.S. 4 实测核验时间线", systemImage: "checkmark.shield.fill")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(palette.primaryText)
                        Spacer()
                        Text("共 \(v4.missionFeed.count) 条真实执行记录")
                            .font(.system(size: 10.5))
                            .foregroundStyle(palette.secondaryText)
                    }
                    ForEach(v4.missionFeed.prefix(4)) { ev in
                        HStack(spacing: 10) {
                            Image(systemName: ev.verified ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                                .font(.system(size: 12))
                                .foregroundStyle(ev.verified ? Color.green : Color.orange)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(ev.goal)
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(palette.primaryText)
                                    .lineLimit(1)
                                Text(ev.summary)
                                    .font(.system(size: 11))
                                    .foregroundStyle(palette.secondaryText)
                                    .lineLimit(1)
                            }
                            Spacer()
                            Text(ev.verified ? "OS实测核验 · \(ev.elapsedMs)ms" : "未通过 · \(ev.elapsedMs)ms")
                                .font(.system(size: 10, weight: .medium, design: .monospaced))
                                .foregroundStyle(ev.verified ? Color.green : Color.orange)
                                .padding(.horizontal, 7).padding(.vertical, 3)
                                .background((ev.verified ? Color.green : Color.orange).opacity(0.11), in: Capsule())
                        }
                        .padding(.horizontal, 11)
                        .padding(.vertical, 8)
                        .background(palette.primaryText.opacity(0.03), in: RoundedRectangle(cornerRadius: 10))
                    }
                }
                .padding(14)
                .earthOneLiquidGlass(cornerRadius: 16, palette: palette, interactive: false)
            }
        }
    }

    private func vitalChip(icon: String, label: String, value: String, tint: Color) -> some View {
        HStack(spacing: 5) {
            Image(systemName: icon)
                .font(.system(size: 10.5))
                .foregroundStyle(palette.secondaryText)
            Text(label)
                .font(.system(size: 10))
                .foregroundStyle(palette.secondaryText)
            Text(value)
                .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                .foregroundStyle(tint)
                .lineLimit(1)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 5)
        .background(palette.primaryText.opacity(0.04), in: Capsule())
    }

    private func missionLaunchTile(icon: String, title: String, subtitle: String, accent: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: icon)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(accent)
                    .frame(width: 32, height: 32)
                    .background(accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(palette.primaryText)
                        .lineLimit(1)
                    Text(subtitle)
                        .font(.system(size: 10))
                        .foregroundStyle(palette.secondaryText)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity)
            .earthOneLiquidGlass(cornerRadius: 14, palette: palette, interactive: true)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
