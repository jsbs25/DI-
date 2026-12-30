import Foundation
import SwiftUI
import AppKit
import Combine
import IOKit.ps
import Darwin

// MARK: - EARTH ONE v94.0.0 Isolated ⌘K Palette State, Real Apple Silicon Vitals, Raycast-Class Clipboard Vault & Cross-Module Bridge

/// Dedicated lightweight observable state ONLY for the global ⌘K Command Palette
/// so AI streaming tokens NEVER re-render the root window or cancel clicks on macOS 27!
@MainActor
final class EarthOneCommandPaletteState: ObservableObject {
    static let shared = EarthOneCommandPaletteState()
    @Published var isPresented: Bool = false
    @Published var query: String = ""
    private init() {}

    func toggle() {
        withAnimation(.easeInOut(duration: 0.16)) {
            isPresented.toggle()
            if isPresented {
                query = ""
                EarthOneHardwareVitalsEngine.shared.refreshNow()
            }
        }
    }

    func close() {
        withAnimation(.easeInOut(duration: 0.14)) {
            isPresented = false
            query = ""
        }
    }
}

/// Real Apple Silicon Hardware Telemetry (Mach host_statistics64 RAM, IOKit Battery, Thermal State, TCC Readiness).
@MainActor
final class EarthOneHardwareVitalsEngine: ObservableObject {
    static let shared = EarthOneHardwareVitalsEngine()

    @Published var usedMemoryGB: Double = 0
    @Published var totalMemoryGB: Double = Double(ProcessInfo.processInfo.physicalMemory) / 1_073_741_824.0
    @Published var batteryPercent: Int = -1
    @Published var batteryCharging: Bool = false
    @Published var thermalLabel: String = "冷静"
    @Published var accessibilityGranted: Bool = false
    @Published var screenRecordingGranted: Bool = false

    private var timer: Timer? = nil

    private init() {
        refreshNow()
        let t = Timer(timeInterval: 8.0, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.refreshNow()
            }
        }
        RunLoop.main.add(t, forMode: .common)
        self.timer = t
    }

    func refreshNow() {
        // 1. Real Mach Memory Usage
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

        // 3. Real Battery via IOKit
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

        // 4. Real TCC Readiness
        accessibilityGranted = AXIsProcessTrusted()
        screenRecordingGranted = CGPreflightScreenCaptureAccess()
    }

    var memorySummary: String {
        String(format: "%.1f/%.0fG", usedMemoryGB, totalMemoryGB)
    }

    var batterySummary: String {
        guard batteryPercent >= 0 else { return "电源" }
        return "\(batteryPercent)%\(batteryCharging ? "⚡" : "")"
    }
}

/// Sleek, zero-clutter Live Apple Silicon & Hyper-Nexus Status Strip (clickable to open Studio!).
struct EarthOneLiveVitalsPillBar: View {
    @ObservedObject private var vitals = EarthOneHardwareVitalsEngine.shared
    @ObservedObject private var rag = EarthOneLocalRAGStore.shared
    @ObservedObject private var mcp = EarthOneNativeMCPHub.shared
    @ObservedObject private var clip = EarthOneClipboardVault.shared
    let palette: EarthOnePalette
    var onTapStudio: () -> Void

    var body: some View {
        Button(action: onTapStudio) {
            HStack(spacing: 12) {
                vitalChip(icon: "memorychip", text: "内存 \(vitals.memorySummary)")
                vitalChip(icon: "battery.100", text: "\(vitals.batterySummary) · \(vitals.thermalLabel)")
                vitalChip(icon: "puzzlepiece.extension", text: "\(mcp.allAvailableTools.count) 工具")
                vitalChip(icon: "books.vertical", text: "RAG \(rag.chunks.count) 切片")
                vitalChip(icon: "doc.on.clipboard", text: "剪贴板 \(clip.items.count)")
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
            .earthOneGlassCapsule(palette: palette, interactive: false)
        }
        .buttonStyle(.plain)
        .help("点击打开 Hyper-Nexus 模型中枢、本机 MCP 与混合 RAG 工作室")
    }

    private func vitalChip(icon: String, text: String) -> some View {
        HStack(spacing: 4) {
            Image(systemName: icon)
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(palette.secondaryText)
            Text(text)
                .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                .foregroundStyle(palette.primaryText.opacity(0.84))
        }
    }
}

struct ClipboardVaultItem: Identifiable, Codable, Equatable, Hashable {
    let id: String
    var content: String
    var sourceApp: String
    var createdAt: Date
    var isPinned: Bool

    var timeLabel: String {
        let df = DateFormatter()
        df.dateFormat = "HH:mm"
        return df.string(from: createdAt)
    }

    var previewLine: String {
        let single = content.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
        return String(single.prefix(96))
    }

    var isURL: Bool {
        let t = content.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return t.hasPrefix("http://") || t.hasPrefix("https://")
    }
}

@MainActor
final class EarthOneClipboardVault: ObservableObject {
    static let shared = EarthOneClipboardVault()

    @Published var items: [ClipboardVaultItem] = []
    @Published var searchQuery: String = ""
    @Published var isTrackingEnabled: Bool = true

    private let storeURL: URL
    private var lastChangeCount: Int = NSPasteboard.general.changeCount
    private var pollTimer: Timer? = nil

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/ai-center-vault", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.storeURL = dir.appendingPathComponent("clipboard_vault_v93.json")
        load()
        captureCurrentIfNew()
        startPolling()
    }

    private func startPolling() {
        pollTimer?.invalidate()
        let timer = Timer(timeInterval: 1.4, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.pollPasteboard()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.pollTimer = timer
    }

    private func pollPasteboard() {
        guard isTrackingEnabled else { return }
        let pb = NSPasteboard.general
        guard pb.changeCount != lastChangeCount else { return }
        lastChangeCount = pb.changeCount
        captureCurrentIfNew()
    }

    func captureCurrentIfNew() {
        let pb = NSPasteboard.general
        // Respect macOS password-manager concealed clipboard markers (1Password, Keychain, Bitwarden)
        let types = pb.types ?? []
        let concealedMarkers = [
            "org.nspasteboard.ConcealedType",
            "org.nspasteboard.TransientType",
            "com.agilebits.onepassword"
        ]
        if types.contains(where: { t in concealedMarkers.contains(t.rawValue) }) {
            return
        }
        guard let raw = pb.string(forType: .string) else { return }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 2, trimmed.count <= 32_000 else { return }

        if let existingIdx = items.firstIndex(where: { $0.content == trimmed }) {
            var existing = items.remove(at: existingIdx)
            existing.createdAt = Date()
            items.insert(existing, at: 0)
            save()
            return
        }

        let frontApp = NSWorkspace.shared.frontmostApplication?.localizedName ?? "macOS"
        let item = ClipboardVaultItem(
            id: UUID().uuidString,
            content: trimmed,
            sourceApp: frontApp,
            createdAt: Date(),
            isPinned: false
        )
        items.insert(item, at: 0)
        // Retain all pinned items + up to 100 unpinned items
        let pinned = items.filter(\.isPinned)
        let unpinned = Array(items.filter { !$0.isPinned }.prefix(100))
        items = (pinned + unpinned).sorted { a, b in
            if a.isPinned != b.isPinned { return a.isPinned }
            return a.createdAt > b.createdAt
        }
        save()
    }

    func copyBack(_ item: ClipboardVaultItem) {
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(item.content, forType: .string)
        lastChangeCount = pb.changeCount
    }

    func togglePin(_ id: String) {
        if let idx = items.firstIndex(where: { $0.id == id }) {
            items[idx].isPinned.toggle()
            items.sort { a, b in
                if a.isPinned != b.isPinned { return a.isPinned }
                return a.createdAt > b.createdAt
            }
            save()
        }
    }

    func delete(_ id: String) {
        items.removeAll { $0.id == id }
        save()
    }

    func clearUnpinned() {
        items.removeAll { !$0.isPinned }
        save()
    }

    private func load() {
        guard let data = try? Data(contentsOf: storeURL),
              let decoded = try? JSONDecoder().decode([ClipboardVaultItem].self, from: data) else { return }
        items = decoded
    }

    private func save() {
        if let data = try? JSONEncoder().encode(items) {
            try? data.write(to: storeURL, options: .atomic)
        }
    }
}

// MARK: - Cross-Module Super-Intelligence Bridge (Library ↔ Interpreter ↔ Language Center ↔ AI Center)

@MainActor
enum EarthOneCrossModuleBridge {
    /// Sends any text (e.g. Clipboard, Book excerpt, Interpreter transcript) straight into AI Center and runs immediately!
    static func launchAICenterPrompt(_ prompt: String, mode: SovereignTaskMode? = nil, personaId: String? = nil) {
        EarthOneAppStore.shared.selectedTab = .aihub
        let hub = EarthOneAIHubStore.shared
        hub.activeWorkspace = .chat
        if let pid = personaId, let p = EarthOneSovereignVault.shared.personas.first(where: { $0.id == pid }) {
            hub.applyPersona(p)
        }
        if let m = mode {
            hub.taskMode = m
        }
        hub.triggerSendPrompt(prompt, overrideMode: mode)
    }

    /// Indexes a book or chapter from Digital Library directly into AI Center Hybrid RAG & opens deep discussion!
    static func syncBookToAICenterRAG(title: String, author: String, content: String, openChat: Bool = true) {
        let vault = EarthOneSovereignVault.shared
        let projectId = vault.activeProjectId ?? "earth_one_library_rag"
        EarthOneLocalRAGStore.shared.ingestRawDocument(
            title: "\(title)（\(author)）",
            sourcePath: "earthone://library/\(title)",
            content: content,
            projectId: projectId
        )
        if openChat {
            let prompt = "我已将《\(title)》（作者：\(author)）的核心内容同步到本机知识库。请先为我提炼本书的 5 大核心思想框架、关键金句，以及 3 个值得深入研讨的问题。"
            launchAICenterPrompt(prompt, mode: .think)
        }
    }

    /// Generates an executive meeting brief, action items & bilingual key points from Live Interpreter segments!
    static func summarizeInterpreterSession(segments: [(source: String, translated: String)]) {
        guard !segments.isEmpty else { return }
        let transcript = segments.suffix(60).enumerated().map { idx, seg in
            "[\(idx + 1)] 原文：\(seg.source)\n译文：\(seg.translated)"
        }.joined(separator: "\n\n")
        let prompt = """
请根据以下实时同传转录内容，生成一份**高管级双语会议纪要**：
1. **核心议题与关键结论（3-5 条）**；
2. **明确待办行动项（Action Items，含负责人/时间节点表格）**；
3. **关键专业术语中英/多语对照表**；
4. **潜在风险与待确认事项**。

【同传记录】
\(String(transcript.prefix(12_000)))
"""
        launchAICenterPrompt(prompt, mode: .think)
    }

    /// Sends a word or phrase from Language Center to AI Center's Arabic/Language Master persona for deep etymology & usage!
    static func deepDiveWordInAICenter(word: String, context: String = "") {
        let ctxPart = context.isEmpty ? "" : "\n语境：\(context)"
        let prompt = "请深度剖析词条「\(word)」：包括精确发音/音标、三母词根与词态演变（如为阿拉伯语）、核心义项辨析、3 个地道高频双语例句，以及易混淆近义词对比。\(ctxPart)"
        launchAICenterPrompt(prompt, mode: .think, personaId: "arabic-scholar")
    }

    /// Runs a 1-click Raycast-style AI Quick Action on clipboard text!
    static func runClipboardAIAction(kind: String, text: String) {
        let clipped = String(text.prefix(10_000))
        switch kind {
        case "summarize":
            launchAICenterPrompt("请用极简结构提炼以下内容的核心要点、关键数据与可执行结论：\n\n\(clipped)", mode: .fast)
        case "trilingual":
            launchAICenterPrompt("请将以下内容精准译为「中文 / 英文 / 现代标准阿拉伯语（带音标）」三语对照版本，并保留专业信达雅水准：\n\n\(clipped)", mode: .writing)
        case "polish":
            launchAICenterPrompt("请以顶级出版与商业写作水准润色改写以下文字，去除冗余与机械感，给出「简洁版」和「高阶专业版」两个版本：\n\n\(clipped)", mode: .writing)
        case "code":
            launchAICenterPrompt("请深度解释以下代码/报错的根因，找出潜在 Bug 与性能瓶颈，并直接给出优化后的完整可运行代码：\n\n```\n\(clipped)\n```", mode: .build)
        case "rag":
            let pid = EarthOneSovereignVault.shared.activeProjectId ?? "clipboard_knowledge"
            EarthOneLocalRAGStore.shared.ingestRawDocument(
                title: "剪贴板摘录_\(Int(Date().timeIntervalSince1970))",
                sourcePath: "clipboard://snippet",
                content: clipped,
                projectId: pid
            )
        default:
            launchAICenterPrompt(clipped, mode: .auto)
        }
    }
}

// MARK: - App-Wide Raycast-Class Global Command & Clipboard Palette (⌘K Anywhere in EARTH ONE!)

struct EarthOneGlobalCommandPaletteView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject private var paletteState = EarthOneCommandPaletteState.shared
    @ObservedObject private var vitals = EarthOneHardwareVitalsEngine.shared
    @ObservedObject private var vault = EarthOneSovereignVault.shared
    @ObservedObject private var clipVault = EarthOneClipboardVault.shared
    @ObservedObject private var mcpHub = EarthOneNativeMCPHub.shared
    let palette: EarthOnePalette

    var body: some View {
        let q = paletteState.query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let liveClip = clipVault.items.first?.content ?? (NSPasteboard.general.string(forType: .string) ?? "")

        VStack(spacing: 0) {
            // Search & Instant Ask Header
            HStack(spacing: 10) {
                Image(systemName: "sparkle.magnifyingglass")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(palette.accent)
                TextField("全局命令 · 直接输入问题回车问 AI，或搜模块 / 剪贴板 / 分身 / MCP / 对话…", text: $paletteState.query)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14.5))
                    .foregroundStyle(palette.primaryText)
                    .onSubmit {
                        let raw = paletteState.query.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !raw.isEmpty else { return }
                        paletteState.close()
                        EarthOneCrossModuleBridge.launchAICenterPrompt(raw)
                    }
                if !q.isEmpty {
                    Button("直接问 AI ↵") {
                        let raw = paletteState.query.trimmingCharacters(in: .whitespacesAndNewlines)
                        paletteState.close()
                        EarthOneCrossModuleBridge.launchAICenterPrompt(raw)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                }
                Button("ESC") {
                    paletteState.close()
                }
                .buttonStyle(.plain)
                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                .foregroundStyle(palette.secondaryText)
                .padding(.horizontal, 7).padding(.vertical, 3)
                .background(palette.surface, in: RoundedRectangle(cornerRadius: 5))
                .contentShape(Rectangle())
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 13)

            // Real Apple Silicon Hardware Vitals Bar
            HStack(spacing: 12) {
                Label("内存 \(vitals.memorySummary)", systemImage: "memorychip")
                Label("\(vitals.batterySummary) · \(vitals.thermalLabel)", systemImage: "battery.100")
                Label("AX \(vitals.accessibilityGranted ? "✓" : "待授权")", systemImage: "hand.raised")
                Label("录屏 \(vitals.screenRecordingGranted ? "✓" : "待授权")", systemImage: "rectangle.dashed.badge.record")
                Spacer()
                Text("⌘1-6 瞬切空间")
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(palette.secondaryText.opacity(0.8))
            }
            .font(.system(size: 10.5, weight: .medium, design: .monospaced))
            .foregroundStyle(palette.secondaryText)
            .padding(.horizontal, 16)
            .padding(.bottom, 8)

            Divider().overlay(palette.border.opacity(0.7))

            ScrollView {
                VStack(alignment: .leading, spacing: 13) {
                    // 1. Raycast-Style Instant Clipboard AI Quick Actions
                    if !liveClip.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (q.isEmpty || "剪贴板 总结 翻译 润色 代码 知识库 clip".contains(q)) {
                        VStack(alignment: .leading, spacing: 7) {
                            HStack(spacing: 6) {
                                Image(systemName: "doc.on.clipboard.fill").font(.system(size: 10.5)).foregroundStyle(palette.accent)
                                Text("剪贴板瞬时 AI 动作")
                                    .font(.system(size: 10.5, weight: .semibold))
                                    .foregroundStyle(palette.secondaryText)
                                Text("「\(String(liveClip.replacingOccurrences(of: "\n", with: " ").prefix(34)))…」")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(palette.secondaryText.opacity(0.75))
                                    .lineLimit(1)
                            }
                            .padding(.horizontal, 6)

                            HStack(spacing: 6) {
                                clipQuickBtn("精炼总结", icon: "text.alignleft", kind: "summarize", text: liveClip)
                                clipQuickBtn("中英阿三语译", icon: "globe", kind: "trilingual", text: liveClip)
                                clipQuickBtn("大师润色", icon: "wand.and.stars", kind: "polish", text: liveClip)
                                clipQuickBtn("代码排错", icon: "chevron.left.forwardslash.chevron.right", kind: "code", text: liveClip)
                                clipQuickBtn("存入 RAG", icon: "tray.and.arrow.down.fill", kind: "rag", text: liveClip)
                            }
                        }
                    }

                    // 2. Super-Actions & Mode Triggers
                    let actions: [(String, String, String, () -> Void)] = [
                        ("新对话 (⌘N)", "开启空白旗舰对话", "square.and.pencil", { store.selectedTab = .aihub; hub.resetMessages() }),
                        ("全网 GitHub + 学术 5路深研", "Web + GitHub + arXiv + HN 并行调研报告", "globe.asia.australia.fill", { store.selectedTab = .aihub; hub.taskMode = .research; hub.webSearchPref = "always" }),
                        ("多模旗舰合议 PK", "3 套 2026 旗舰智核并行对决 + 一键融合终稿", "bolt.shield.fill", { store.selectedTab = .aihub; hub.taskMode = .arena }),
                        ("圆桌多智能体辩论", "架构师 × 红队质疑官 × 执行官三方交锋裁决", "person.3.fill", { store.selectedTab = .aihub; hub.taskMode = .council }),
                        ("未来沙盘多线推演", "乐观 / 基准 / 黑天鹅 1-5 年量化情景", "chart.xyaxis.line", { store.selectedTab = .aihub; hub.taskMode = .futures }),
                        ("代码工程 + 沙盒自愈验跑", "写代码并在 Mac 本地沙盒实跑、自动修错与出图", "terminal.fill", { store.selectedTab = .aihub; hub.taskMode = .build }),
                        ("看当前 Mac 屏幕", "瞬时截取屏幕并交由 72B 视觉模型分析", "eye.fill", { store.selectedTab = .aihub; hub.attachLiveScreenCapture() }),
                        ("多源模型 Hub（Ollama / LM Studio / GitHub Models）", "自动扫描本机引擎与配置全球 API 节点", "cpu.fill", { store.selectedTab = .aihub; hub.studioTab = .advanced; hub.showStudioSheet = true }),
                        ("本机 MCP 工具链（HTTP + Stdio + Mac 桥接）", "管理 \(mcpHub.allAvailableTools.count) 个原生与外部 MCP 工具", "puzzlepiece.extension.fill", { store.selectedTab = .aihub; hub.studioTab = .skillsMcp; hub.showStudioSheet = true }),
                        ("定制专属 AI 品牌 / 分身 / 混合 RAG 知识库", "挂载文件夹、网页 URL 或 GitHub 仓库到知识库", "crown.fill", { store.selectedTab = .aihub; hub.studioTab = .sovereign; hub.showStudioSheet = true })
                    ].filter { q.isEmpty || $0.0.lowercased().contains(q) || $0.1.lowercased().contains(q) }

                    if !actions.isEmpty {
                        sectionHeader("Hyper-Nexus 超级指令")
                        ForEach(Array(actions.enumerated()), id: \.offset) { _, act in
                            Button {
                                paletteState.close()
                                act.3()
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: act.2).font(.system(size: 12.5)).foregroundStyle(palette.primaryText).frame(width: 20)
                                    Text(act.0).font(.system(size: 13, weight: .medium)).foregroundStyle(palette.primaryText)
                                    Text(act.1).font(.system(size: 11.5)).foregroundStyle(palette.secondaryText).lineLimit(1)
                                    Spacer()
                                }
                                .padding(.horizontal, 10).padding(.vertical, 7)
                                .background(palette.surface.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    // 3. Cross-Module Instant Navigation
                    let modules: [(EarthOneTab, String, String)] = [
                        (.aihub, "sparkles", "AI 智能中枢"),
                        (.macConsole, "cpu", "贾维斯 Mac 总控台"),
                        (.library, "books.vertical", "世界经典数字图书馆"),
                        (.interpreter, "waveform.and.mic", "实时同传工作台"),
                        (.arabicLearning, "character.book.closed", "阿拉伯语与语言学习中心"),
                        (.globe, "house", "ONE 首页总览"),
                        (.settings, "gearshape", "系统设置")
                    ].filter { q.isEmpty || $0.2.lowercased().contains(q) }

                    if !modules.isEmpty {
                        sectionHeader("跨模块瞬移")
                        LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 6) {
                            ForEach(modules, id: \.0.id) { tab, icon, title in
                                Button {
                                    store.selectedTab = tab
                                    paletteState.close()
                                } label: {
                                    HStack(spacing: 8) {
                                        Image(systemName: icon).font(.system(size: 12)).foregroundStyle(store.selectedTab == tab ? palette.accent : palette.secondaryText)
                                        Text(title).font(.system(size: 12.5, weight: .medium)).foregroundStyle(palette.primaryText)
                                        Spacer()
                                    }
                                    .padding(.horizontal, 10).padding(.vertical, 7)
                                    .background(palette.surface.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    // 4. Clipboard History Vault Matches
                    let matchingClips = clipVault.items.filter { q.isEmpty || $0.content.lowercased().contains(q) || $0.sourceApp.lowercased().contains(q) }.prefix(5)
                    if !matchingClips.isEmpty {
                        sectionHeader("剪贴板历史保险库（点击复制 · 右侧一键发给 AI）")
                        ForEach(Array(matchingClips)) { item in
                            HStack(spacing: 8) {
                                Button {
                                    clipVault.copyBack(item)
                                    paletteState.close()
                                } label: {
                                    HStack(spacing: 8) {
                                        Image(systemName: item.isPinned ? "pin.fill" : (item.isURL ? "link" : "doc.on.clipboard"))
                                            .font(.system(size: 11)).foregroundStyle(item.isPinned ? palette.accent : palette.secondaryText).frame(width: 18)
                                        Text(item.previewLine)
                                            .font(.system(size: 12)).foregroundStyle(palette.primaryText).lineLimit(1)
                                        Spacer()
                                        Text("\(item.sourceApp) · \(item.timeLabel)")
                                            .font(.system(size: 10)).foregroundStyle(palette.secondaryText)
                                    }
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)

                                Button("问 AI") {
                                    paletteState.close()
                                    EarthOneCrossModuleBridge.runClipboardAIAction(kind: "summarize", text: item.content)
                                }
                                .buttonStyle(.bordered).controlSize(.mini)
                            }
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(palette.surface.opacity(0.45), in: RoundedRectangle(cornerRadius: 8))
                        }
                    }

                    // 5. Personas (Gems)
                    let matchingPersonas = vault.personas.filter { q.isEmpty || $0.name.lowercased().contains(q) || $0.roleTag.lowercased().contains(q) }
                    if !matchingPersonas.isEmpty {
                        sectionHeader("切换专属 AI 分身")
                        ForEach(matchingPersonas) { p in
                            Button {
                                store.selectedTab = .aihub
                                hub.applyPersona(p)
                                paletteState.close()
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: p.icon).font(.system(size: 12.5)).foregroundStyle(palette.accent).frame(width: 20)
                                    Text(p.name).font(.system(size: 13, weight: .medium)).foregroundStyle(palette.primaryText)
                                    Text(p.roleTag).font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                                    Spacer()
                                    if vault.activePersonaId == p.id {
                                        Text("当前").font(.system(size: 10, weight: .semibold)).foregroundStyle(.green)
                                    }
                                }
                                .padding(.horizontal, 10).padding(.vertical, 6)
                                .background(palette.surface.opacity(0.45), in: RoundedRectangle(cornerRadius: 8))
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    // 6. Local Vault Sessions
                    let matchingSessions = vault.localSessions.filter {
                        q.isEmpty || $0.title.lowercased().contains(q) || $0.messages.contains(where: { $0.content.lowercased().contains(q) })
                    }.prefix(6)
                    if !matchingSessions.isEmpty {
                        sectionHeader("历史永久存档")
                        ForEach(Array(matchingSessions)) { rec in
                            Button {
                                store.selectedTab = .aihub
                                hub.openLocalSession(rec)
                                paletteState.close()
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: rec.isPinned ? "pin.fill" : "bubble.left.and.bubble.right")
                                        .font(.system(size: 11.5)).foregroundStyle(palette.secondaryText).frame(width: 20)
                                    Text(rec.title).font(.system(size: 12.5)).foregroundStyle(palette.primaryText).lineLimit(1)
                                    Spacer()
                                    Text("\(rec.messages.count) 条").font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                                }
                                .padding(.horizontal, 10).padding(.vertical, 6)
                                .background(palette.surface.opacity(0.45), in: RoundedRectangle(cornerRadius: 8))
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(14)
            }
            .frame(maxHeight: 440)
        }
        .frame(width: 620)
        .earthOneLiquidGlass(cornerRadius: 20, palette: palette, interactive: false, clearStyle: false)
    }

    private func sectionHeader(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 10.5, weight: .semibold))
            .foregroundStyle(palette.secondaryText)
            .padding(.horizontal, 6)
    }

    private func clipQuickBtn(_ title: String, icon: String, kind: String, text: String) -> some View {
        Button {
            paletteState.close()
            EarthOneCrossModuleBridge.runClipboardAIAction(kind: kind, text: text)
        } label: {
            Label(title, systemImage: icon)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(palette.primaryText)
                .padding(.horizontal, 9).padding(.vertical, 5.5)
                .background(palette.surfaceElevated, in: Capsule())
                .overlay(Capsule().stroke(palette.border.opacity(0.75), lineWidth: 0.8))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Hyper-Nexus Studio Extension Panels (Multi-Provider Hub, Native MCP, URL/GitHub RAG Ingest)

struct EarthOneHyperProviderHubPanel: View {
    @ObservedObject private var providerHub = EarthOneProviderHub.shared
    @ObservedObject private var router = EarthOneDirectFreeAIRouter.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("Hyper-Nexus 多源模型与本机引擎中枢（Cherry Studio / Jan 级）", systemImage: "cpu.fill")
                    .font(.system(size: 13.5, weight: .semibold))
                Spacer()
                Button {
                    Task { _ = await providerHub.scanLocalRuntimes() }
                } label: {
                    Label(providerHub.isScanningLocal ? "扫描中…" : "扫描本机引擎", systemImage: "antenna.radiowaves.left.and.right")
                        .font(.system(size: 11))
                }
                .buttonStyle(.bordered).controlSize(.small)
                .disabled(providerHub.isScanningLocal)
            }

            if !providerHub.statusMessage.isEmpty {
                Text(providerHub.statusMessage)
                    .font(.system(size: 11))
                    .foregroundStyle(.green)
            }

            // Local Auto-Discovered Runtimes Strip
            if !providerHub.discoveredLocalRuntimes.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("本机自动发现引擎（Ollama / LM Studio / MLX / Jan）")
                        .font(.system(size: 11.5, weight: .medium)).foregroundStyle(.secondary)
                    ForEach(providerHub.discoveredLocalRuntimes) { rt in
                        HStack(spacing: 8) {
                            Circle().fill(rt.isReachable ? Color.green : Color.gray.opacity(0.45)).frame(width: 7, height: 7)
                            Text(rt.name).font(.system(size: 12, weight: .medium))
                            Spacer()
                            if rt.isReachable {
                                Text("\(rt.models.count) 模型 · \(rt.latencyMs)ms").font(.system(size: 10.5)).foregroundStyle(.green)
                                Button(providerHub.activeProviderId == rt.id ? "优先中" : "设为优先") {
                                    providerHub.activeProviderId = (providerHub.activeProviderId == rt.id) ? "auto" : rt.id
                                }
                                .buttonStyle(.bordered).controlSize(.mini)
                            } else {
                                Text("未启动 (:\(rt.port))").font(.system(size: 10.5)).foregroundStyle(.secondary)
                            }
                        }
                        .padding(7)
                        .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                    }
                }
            }

            // Global BYOK Presets (Keychain Encrypted)
            VStack(alignment: .leading, spacing: 7) {
                HStack {
                    Text("全球主流 API 节点预设（密钥加密存于 macOS Keychain，留空则自动使用 2026 免Key 旗舰路由）")
                        .font(.system(size: 11.5, weight: .medium)).foregroundStyle(.secondary)
                    Spacer()
                    if providerHub.activeProviderId != "auto" {
                        Button("恢复自动路由") { providerHub.activeProviderId = "auto" }
                            .buttonStyle(.plain).font(.system(size: 11)).foregroundStyle(.blue)
                    }
                }

                ForEach(providerHub.presets) { preset in
                    let hasKey = !providerHub.apiKey(for: preset.id).isEmpty
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            Circle().fill(hasKey ? Color.green : Color.secondary.opacity(0.35)).frame(width: 7, height: 7)
                            Text(preset.name).font(.system(size: 12.5, weight: .semibold))
                            Text(preset.defaultModel).font(.system(size: 10.5, design: .monospaced)).foregroundStyle(.secondary)
                            Spacer()
                            if hasKey {
                                Button(providerHub.activeProviderId == preset.id ? "当前优先" : "设为优先") {
                                    providerHub.activeProviderId = (providerHub.activeProviderId == preset.id) ? "auto" : preset.id
                                }
                                .buttonStyle(.bordered).controlSize(.mini)
                            }
                        }
                        HStack(spacing: 8) {
                            SecureField(preset.keyNote, text: Binding(
                                get: { providerHub.apiKeyDrafts[preset.id] ?? "" },
                                set: { providerHub.apiKeyDrafts[preset.id] = $0 }
                            ))
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 11.5))

                            Picker("", selection: Binding(
                                get: { preset.defaultModel },
                                set: { providerHub.updateDefaultModel($0, for: preset.id) }
                            )) {
                                ForEach(preset.availableModels, id: \.self) { m in Text(m).tag(m) }
                            }
                            .frame(width: 170)

                            Button("保存") {
                                providerHub.saveApiKey(providerHub.apiKeyDrafts[preset.id] ?? "", for: preset.id)
                            }
                            .buttonStyle(.borderedProminent).controlSize(.small)
                        }
                    }
                    .padding(9)
                    .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 9))
                }
            }
        }
        .task {
            if providerHub.discoveredLocalRuntimes.isEmpty {
                _ = await providerHub.scanLocalRuntimes()
            }
        }
    }
}

struct EarthOneNativeMCPStudioPanel: View {
    @ObservedObject private var mcpHub = EarthOneNativeMCPHub.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("本机原生 MCP 工具链（JSON-RPC 2.0 HTTP + Stdio · 零云端依赖）", systemImage: "puzzlepiece.extension.fill")
                .font(.system(size: 13.5, weight: .semibold))

            // Add Local/Remote Native MCP Server
            VStack(alignment: .leading, spacing: 7) {
                HStack(spacing: 8) {
                    TextField("节点名称（如 Context7 / Filesystem）", text: $mcpHub.draftName)
                        .textFieldStyle(.roundedBorder).frame(width: 175)
                    Picker("传输", selection: $mcpHub.draftTransport) {
                        ForEach(NativeMCPTransport.allCases) { t in Text(t.label).tag(t) }
                    }
                    .frame(width: 145)
                    Button(mcpHub.isWorking ? "连接中…" : "本地挂载") {
                        Task { await mcpHub.addServer() }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(mcpHub.isWorking)
                }
                HStack(spacing: 8) {
                    TextField(mcpHub.draftTransport == .http ? "Streamable HTTP URL（https://...）" : "命令（如 npx / python3 / uvx）", text: $mcpHub.draftEndpointOrCommand)
                        .textFieldStyle(.roundedBorder)
                    if mcpHub.draftTransport == .stdio {
                        TextField("参数（如 -y @modelcontextprotocol/server-filesystem ~/Desktop）", text: $mcpHub.draftArgs)
                            .textFieldStyle(.roundedBorder)
                    }
                }
                if !mcpHub.statusBanner.isEmpty {
                    Text(mcpHub.statusBanner).font(.system(size: 11)).foregroundStyle(.green)
                }
            }

            if !mcpHub.servers.isEmpty {
                ForEach(mcpHub.servers) { srv in
                    HStack(spacing: 8) {
                        Circle().fill(srv.enabled ? Color.green : Color.gray).frame(width: 7, height: 7)
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(srv.name).font(.system(size: 12.5, weight: .semibold))
                                Text(srv.transport.label).font(.system(size: 9.5)).padding(.horizontal, 5).padding(.vertical, 1).background(Color.secondary.opacity(0.14), in: Capsule())
                            }
                            Text(srv.lastStatus).font(.system(size: 11)).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button("发现工具") { Task { await mcpHub.discoverTools(for: srv.id) } }
                            .buttonStyle(.bordered).controlSize(.mini)
                        Button(srv.enabled ? "已启用" : "已停用") { mcpHub.toggleServer(srv.id) }
                            .buttonStyle(.bordered).controlSize(.mini)
                        Button { mcpHub.deleteServer(srv.id) } label: { Image(systemName: "trash").font(.system(size: 11)) }
                            .buttonStyle(.plain)
                    }
                    .padding(8)
                    .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                }
            }

            // Built-in Footbridge Mac + GitHub + Academic MCP Tools
            VStack(alignment: .leading, spacing: 6) {
                Text("已内置原生 Mac & 全网工具集（\(EarthOneNativeMCPHub.builtinTools.count) 项 · 对话自动触发）")
                    .font(.system(size: 12, weight: .semibold))
                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 6) {
                    ForEach(EarthOneNativeMCPHub.builtinTools) { tool in
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 5) {
                                Circle().fill(Color.green).frame(width: 6, height: 6)
                                Text(tool.name).font(.system(size: 11, weight: .semibold, design: .monospaced))
                            }
                            Text(tool.description).font(.system(size: 10.5)).foregroundStyle(.secondary).lineLimit(2)
                        }
                        .padding(7)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.secondary.opacity(0.05), in: RoundedRectangle(cornerRadius: 8))
                    }
                }
            }
        }
    }
}

struct EarthOneWebAndGitHubRAGIngestBar: View {
    @ObservedObject private var rag = EarthOneLocalRAGStore.shared
    @ObservedObject private var vault = EarthOneSovereignVault.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("混合 RAG 2.0 极速入库（BM25 + Apple NLEmbedding 语义向量融合 · 支持网页 URL 或 GitHub owner/repo）")
                .font(.system(size: 11.5, weight: .medium)).foregroundStyle(.secondary)
            HStack(spacing: 8) {
                TextField("粘贴网页链接 https://... 或 GitHub 仓库如 block/goose", text: $rag.webIngestInput)
                    .textFieldStyle(.roundedBorder)
                    .font(.system(size: 12))
                Button(rag.isIndexing ? "入库中…" : "一键抓取入库") {
                    let target = rag.webIngestInput.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !target.isEmpty else { return }
                    let pid = vault.activeProjectId ?? "global_hybrid_rag"
                    rag.webIngestInput = ""
                    Task { await rag.ingestWebOrGitHub(target, projectId: pid) }
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .disabled(rag.isIndexing)
            }
        }
        .padding(10)
        .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 9))
    }
}
