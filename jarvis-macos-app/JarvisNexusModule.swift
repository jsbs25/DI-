import SwiftUI
import AppKit
import ONEJarvisCore

// MARK: - Nexus Sovereign Control Plane + Unified J.A.R.V.I.S. (ONE JARVIS Phase 3 × EARTH ONE 深度合一)

struct NexusStatusSnapshot {
    var version: String = "1.0.0-nexus-gen1"
    var autonomyLevel: String = "L2"
    var emergencyStopped: Bool = false
    var totalEnvelopes: Int = 0
    var injectionsDetected: Int = 0
    var rejectedAtFactory: Int = 0
    var verifiedExecutions: Int = 0
    var online: Bool = false
}

struct NexusTraceStageItem: Identifiable {
    let id = UUID()
    let stage: String
    let status: String
    let detail: String
}

struct NexusTraceItem: Identifiable {
    let id: String
    let input: String
    let grade: String
    let verdict: String
    let injectionDetected: Bool
    let qualityScore: Int
    let createdAt: String
    let stages: [NexusTraceStageItem]
}

struct JarvisOCUDiagnosticReport {
    var ok: Bool = false
    var checkedAt: String = ""
    var runningAppCount: Int = 0
    var sampleApps: [String] = []
    var frontmostApp: String = ""
    var axElementCount: Int = 0
    var hasScreenPerm: Bool = false
    var hasAxPerm: Bool = false
    var cloudRelayStatus: String = "未检测"
    var summary: String = ""
}

@MainActor
final class JarvisNexusStore: ObservableObject {
    static let shared = JarvisNexusStore()

    @Published var activeSubTab: JarvisConsoleSubTab = .console
    @Published var status = NexusStatusSnapshot()
    @Published var traces: [NexusTraceItem] = []
    @Published var expandedTraceIds: Set<String> = []
    @Published var submitInput: String = ""
    @Published var submitNotice: String = ""
    @Published var isSubmitting: Bool = false
    @Published var isLoadingNexus: Bool = false

    // OCU Real Control Path Diagnostics
    @Published var ocuReport: JarvisOCUDiagnosticReport? = nil
    @Published var isRunningOCU: Bool = false

    // Mac Pairing Ticket (/api/jarvis/console/pair-session)
    @Published var pairingCommand: String = ""
    @Published var pairingPhoneLink: String = ""
    @Published var pairingExpiresAt: Date? = nil
    @Published var pairingStatus: String = ""

    // Unified App Filter & Credential-Safe 7-Domain Memory Form
    @Published var appSearchText: String = ""
    @Published var newMemoryDomain: MemoryDomain = .preference
    @Published var newMemoryKey: String = ""
    @Published var newMemoryValue: String = ""
    @Published var memoryNotice: String = ""
    @Published var unifiedFeedbackBanner: String = ""

    // Phase 5 P2.1: Developer Diagnostics (ZERO @State; stored in ObservableObject)
    @Published var showDeveloperDiagnostics: Bool = false
    @Published var simulatedOutageAdminUnlocked: Bool = false
    @Published var gatewayURLDraft: String = ConnectionManager.shared.gatewayBaseURL

    static let autonomyLevels: [(code: String, title: String, desc: String)] = [
        ("L0", "L0 观察", "只读观测，禁止任何执行"),
        ("L1", "L1 建议", "仅生成计划，不自动落地"),
        ("L2", "L2 确认", "写操作需人工批准（推荐）"),
        ("L3", "L3 契约", "低风险自动，高风险契约拦截"),
        ("L4", "L4 全自治", "全链路自主闭环执行")
    ]

    private init() {}

    private func authorizedRequest(path: String, method: String = "GET") -> URLRequest? {
        let hub = EarthOneAIHubStore.shared
        guard let url = URL(string: "\(hub.baseURL)\(path)") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 20
        req.setValue(hub.baseURL, forHTTPHeaderField: "Origin")
        req.setValue("\(hub.baseURL)/", forHTTPHeaderField: "Referer")
        if !hub.authToken.isEmpty {
            req.setValue("Bearer \(hub.authToken)", forHTTPHeaderField: "Authorization")
        }
        let bt = hub.localBridgeToken
        if !bt.isEmpty {
            req.setValue(bt, forHTTPHeaderField: "X-Jarvis-Bridge-Token")
        }
        return req
    }

    func fetchNexusStatusAndTraces() async {
        isLoadingNexus = true
        defer { isLoadingNexus = false }

        if let req = authorizedRequest(path: "/api/nexus/status"),
           let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            var snap = NexusStatusSnapshot()
            snap.online = true
            snap.version = (json["version"] as? String) ?? "1.0.0-nexus-gen1"
            snap.autonomyLevel = (json["autonomyLevel"] as? String) ?? (json["autonomy"] as? String) ?? "L2"
            snap.emergencyStopped = (json["emergencyStopped"] as? Bool) ?? false
            let metrics = (json["metrics"] as? [String: Any]) ?? json
            snap.totalEnvelopes = (metrics["totalEnvelopes"] as? Int) ?? 0
            snap.injectionsDetected = (metrics["injectionsDetected"] as? Int) ?? 0
            snap.rejectedAtFactory = (metrics["rejectedAtFactory"] as? Int) ?? 0
            snap.verifiedExecutions = (metrics["verifiedExecutions"] as? Int) ?? 0
            status = snap
            ExecutionGovernanceEngine.shared.syncAutonomyLevel(raw: snap.autonomyLevel, source: "nexus-cloud")
            if snap.emergencyStopped && !ExecutionGovernanceEngine.shared.emergencyStopActive {
                JarvisUnifiedDispatcher.shared.triggerEmergencyStop(reason: "云端 Nexus 紧急停止同步", source: "nexus-cloud")
            }
        }

        if let req = authorizedRequest(path: "/api/nexus/trace?limit=12"),
           let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let list = (json["traces"] as? [[String: Any]]) ?? (json["items"] as? [[String: Any]]) {
            traces = list.compactMap { row in
                let id = (row["id"] as? String) ?? (row["traceId"] as? String) ?? UUID().uuidString
                let input = (row["input"] as? String) ?? (row["goal"] as? String) ?? (row["prompt"] as? String) ?? "Nexus 指令"
                let grade = (row["grade"] as? String) ?? (row["sealGrade"] as? String) ?? "A"
                let verdict = (row["verdict"] as? String) ?? (row["decision"] as? String) ?? "APPROVED"
                let injected = (row["injectionDetected"] as? Bool) ?? false
                let score = (row["qualityScore"] as? Int) ?? Int((row["qualityScore"] as? Double) ?? 90)
                let created = Self.formatTimestamp(row["createdAt"])
                var parsedStages: [NexusTraceStageItem] = []
                if let rawStages = row["stages"] as? [[String: Any]] {
                    parsedStages = rawStages.map { st in
                        NexusTraceStageItem(
                            stage: (st["name"] as? String) ?? (st["stage"] as? String) ?? "Stage",
                            status: (st["status"] as? String) ?? "pass",
                            detail: (st["detail"] as? String) ?? (st["summary"] as? String) ?? ""
                        )
                    }
                }
                return NexusTraceItem(
                    id: id,
                    input: input,
                    grade: grade,
                    verdict: verdict,
                    injectionDetected: injected,
                    qualityScore: score,
                    createdAt: created,
                    stages: parsedStages
                )
            }
        }
    }

    func setAutonomyLevel(_ level: String) async {
        // Phase 5 P0.2: Immediately enforce locally in ExecutionGovernanceEngine (works offline & online)
        ExecutionGovernanceEngine.shared.syncAutonomyLevel(raw: level, source: "nexus-ui")
        status.autonomyLevel = ExecutionGovernanceEngine.shared.autonomyLevel.rawValue

        guard var req = authorizedRequest(path: "/api/nexus/autonomy", method: "POST") else {
            submitNotice = "已在本机切换治理自治等级至 \(status.autonomyLevel)"
            return
        }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["level": level, "autonomyLevel": level])
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
            submitNotice = "已同步 Nexus 与本机自治等级至 \(status.autonomyLevel)"
        } else {
            submitNotice = "已在本机强制切换自治等级至 \(status.autonomyLevel)（云端离线或待鉴权）"
        }
    }

    func toggleEmergencyStop() async {
        let next = !status.emergencyStopped
        status.emergencyStopped = next
        if next {
            JarvisUnifiedDispatcher.shared.triggerEmergencyStop(reason: "控制台触发全局急停", source: "nexus-console")
        } else {
            JarvisUnifiedDispatcher.shared.resumeFromEmergencyStop(authorizedBy: "nexus-console")
        }
        guard var req = authorizedRequest(path: "/api/nexus/emergency-stop", method: "POST") else {
            submitNotice = next ? "已触发本机全局急停：双引擎所有自主执行已立刻冻结" : "已解除急停，双引擎恢复受控执行"
            return
        }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["stopped": next, "enabled": next])
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
            submitNotice = next ? "已触发全局一键急停：云端与本机双引擎已全部冻结" : "已解除全局急停，恢复受控执行"
        } else {
            submitNotice = next ? "已触发本机全局急停（双引擎所有任务已终止并锁定）" : "已解除本机急停"
        }
    }

    func submitNexusEnvelope() async {
        let q = submitInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, var req = authorizedRequest(path: "/api/nexus/submit", method: "POST") else { return }
        isSubmitting = true
        defer { isSubmitting = false }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["input": q, "source": "macos-native-console"])
        if let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let grade = (json["grade"] as? String) ?? ((json["receipt"] as? [String: Any])?["grade"] as? String) ?? "A"
            let verdict = (json["verdict"] as? String) ?? ((json["decision"] as? [String: Any])?["verdict"] as? String) ?? "SIGNED"
            submitInput = ""
            submitNotice = "Nexus 六阶段精炼完成 · 评级 \(grade) · 裁决 \(verdict)"
            await fetchNexusStatusAndTraces()
        } else {
            submitNotice = "提交至 Nexus 失败（请确认已登录云端或服务在线）"
        }
    }

    func runOCUDiagnostics() async {
        isRunningOCU = true
        defer { isRunningOCU = false }

        let local = await Task.detached(priority: .userInitiated) { () -> JarvisOCUDiagnosticReport in
            let ctrl = MacNativeController.shared
            let appsRes = JarvisControlEngine.shared.execute(JarvisActionRequest(type: .listApps))
            let appNames = (appsRes.payload["apps"] ?? "")
                .components(separatedBy: ",")
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            let front = ctrl.frontmostInfo()
            let ax = ctrl.collectAXElements(maxCount: 40)
            let hasAx = ctrl.isAccessibilityTrusted(prompt: false)
            let hasScreen = NativeScreenEyes.shared.hasScreenRecordingPermission()
            let df = DateFormatter(); df.dateFormat = "HH:mm:ss"

            var rep = JarvisOCUDiagnosticReport()
            rep.checkedAt = df.string(from: Date())
            rep.runningAppCount = appNames.count
            rep.sampleApps = Array(appNames.prefix(8))
            rep.frontmostApp = front.app
            rep.axElementCount = ax.count
            rep.hasAxPerm = hasAx
            rep.hasScreenPerm = hasScreen
            rep.ok = hasAx && hasScreen && !appNames.isEmpty
            rep.summary = rep.ok
                ? "本机 OCU 真实控制链路畅通：识别到 \(appNames.count) 个应用，前台 \(front.app) 读取到 \(ax.count) 个 AX 语义节点。"
                : "本机 OCU 权限待补齐（录屏：\(hasScreen ? "已授" : "缺失") / 辅助功能：\(hasAx ? "已授" : "缺失")）。"
            return rep
        }.value

        var finalReport = local
        if let req = authorizedRequest(path: "/api/jarvis/desktop/status"),
           let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let connected = (json["connected"] as? Bool) ?? false
            let ocuReady = (json["ocuReady"] as? Bool) ?? false
            finalReport.cloudRelayStatus = connected ? (ocuReady ? "云端中继在线 · OCU 就绪" : "云端中继在线") : "云端中继离线"
        } else {
            finalReport.cloudRelayStatus = "本地独立模式（零付费离线可用）"
        }
        ocuReport = finalReport
    }

    func createPairingSession() async {
        pairingStatus = "正在签发 10 分钟加密一次性配对票据…"
        let base = EarthOneAIHubStore.shared.baseURL
        let df = DateFormatter(); df.dateFormat = "HH:mm:ss"

        if var req = authorizedRequest(path: "/api/jarvis/console/pair-session", method: "POST") {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try? JSONSerialization.data(withJSONObject: ["platform": "darwin"])
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let cloudToken = (json["pairToken"] as? String) ?? (json["token"] as? String),
               !cloudToken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let issued = DevicePairingTicketManager.shared.issueTicket(deviceName: "EARTH ONE Mac (darwin)", ttlSeconds: 600)
                pairingCommand = "curl -fsSL \"\(base)/api/jarvis/console/setup.sh?token=\(cloudToken)\" | bash"
                pairingPhoneLink = "\(base)/?jarvis_pair=\(cloudToken)"
                pairingExpiresAt = issued.ticket.expiresAt
                pairingStatus = "云端+本机配对票据已签发（严格 10 分钟有效，到期 \(df.string(from: issued.ticket.expiresAt))，单次消费）"
                return
            }
        }

        // Phase 5 P0.3: Real CSPRNG expiring ticket (NEVER static bridge-token.txt!)
        let issued = DevicePairingTicketManager.shared.issueTicket(deviceName: "EARTH ONE Mac (darwin)", ttlSeconds: 600)
        pairingCommand = "earthone-jarvis://connect?token=\(issued.rawToken)&origin=\(base)"
        pairingPhoneLink = "\(base)/?jarvis_pair=\(issued.rawToken)"
        pairingExpiresAt = issued.ticket.expiresAt
        pairingStatus = "已签发本机 CSPRNG 加密配对票据（严格 10 分钟有效，到期 \(df.string(from: issued.ticket.expiresAt))，单次消费，禁止静态令牌）"
    }

    /// Phase 5 P0.1: Single authoritative submission entry point -> JarvisUnifiedDispatcher.
    func dispatchUnifiedObjective(_ rawGoal: String) {
        let clean = rawGoal.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        let receipt = JarvisUnifiedDispatcher.shared.submit(clean, from: .console)
        unifiedFeedbackBanner = receipt.accepted ? "[\(receipt.route.rawValue)] \(receipt.summary)" : "⛔ \(receipt.summary)"
    }

    static func formatTimestamp(_ raw: Any?) -> String {
        if let str = raw as? String, !str.isEmpty {
            return String(str.prefix(16)).replacingOccurrences(of: "T", with: " ")
        }
        if let ms = raw as? Double, ms > 1_000_000_000 {
            let secs = ms > 10_000_000_000 ? ms / 1000.0 : ms
            let df = DateFormatter(); df.dateFormat = "MM-dd HH:mm"
            return df.string(from: Date(timeIntervalSince1970: secs))
        }
        if let ms = raw as? Int, ms > 1_000_000_000 {
            let secs = ms > 10_000_000_000 ? Double(ms) / 1000.0 : Double(ms)
            let df = DateFormatter(); df.dateFormat = "MM-dd HH:mm"
            return df.string(from: Date(timeIntervalSince1970: secs))
        }
        return ""
    }
}

// MARK: - Unified 5-Tab Navigation (100% Organic EARTH ONE Liquid Glass Style)

enum JarvisConsoleSubTab: String, CaseIterable, Identifiable {
    case console = "console"
    case apps = "apps"
    case tasks = "tasks"
    case memory = "memory"
    case diagnostics = "diagnostics"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .console: return "自主控机"
        case .apps: return "应用与窗口"
        case .tasks: return "任务队列"
        case .memory: return "记忆与技能"
        case .diagnostics: return "安全与体检"
        }
    }
    var icon: String {
        switch self {
        case .console: return "sparkles"
        case .apps: return "square.grid.2x2"
        case .tasks: return "checklist"
        case .memory: return "brain.head.profile"
        case .diagnostics: return "checkmark.shield"
        }
    }
}

// MARK: - Unified J.A.R.V.I.S. View (ONE JARVIS Phase 3 × EARTH ONE × Music × Siri Island)

struct JarvisUnifiedConsoleView: View {
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject var state: JarvisAppState
    @ObservedObject private var runtime = AgentRuntime.shared
    @ObservedObject private var connection = ConnectionManager.shared
    @ObservedObject private var permissions = PermissionManager.shared
    @ObservedObject private var voice = VoiceInteractionService.shared
    @ObservedObject private var nexus = JarvisNexusStore.shared
    @ObservedObject private var skydive = SkydiveLiveTelemetry.shared
    @ObservedObject private var wake = JarvisAlwaysOnWakeEngine.shared
    @ObservedObject private var music = JarvisMusicEngine.shared
    let palette: EarthOnePalette

    var body: some View {
        VStack(spacing: 0) {
            // Global Emergency Stop Banner
            if nexus.status.emergencyStopped {
                HStack(spacing: 10) {
                    Image(systemName: "hand.raised.fill").foregroundStyle(.white)
                    Text("全局一键急停已激活：所有写操作与自主控机已冻结")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(.white)
                    Spacer()
                    Button("解除急停") { Task { await nexus.toggleEmergencyStop() } }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                }
                .padding(.horizontal, 22)
                .padding(.vertical, 9)
                .background(Color.red)
            }

            // Unified P7 High-Risk Confirmation Gate (across all sub-tabs!)
            if let pending = runtime.pendingConfirmation {
                HStack(spacing: 12) {
                    Image(systemName: "exclamationmark.shield.fill")
                        .font(.system(size: 18))
                        .foregroundStyle(.orange)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("高风险操作等待批准 · \(pending.riskLevel.rawValue)")
                            .font(.system(size: 12.5, weight: .bold))
                            .foregroundStyle(palette.primaryText)
                        Text("\(pending.summary) — \(pending.detail)")
                            .font(.system(size: 11.5))
                            .foregroundStyle(palette.secondaryText)
                            .lineLimit(2)
                    }
                    Spacer()
                    Button("批准执行") { runtime.resolveConfirmation(approved: true) }
                        .buttonStyle(.borderedProminent)
                        .tint(.orange)
                    Button("拒绝拦截") { runtime.resolveConfirmation(approved: false) }
                        .buttonStyle(.bordered)
                }
                .padding(.horizontal, 22)
                .padding(.vertical, 10)
                .background(Color.orange.opacity(0.14))
                Divider().overlay(Color.orange.opacity(0.35))
            }

            // Organic EARTH ONE Floating Glass Sub-Navigation Bar
            HStack(spacing: 10) {
                HStack(spacing: 6) {
                    ForEach(JarvisConsoleSubTab.allCases) { tab in
                        let active = nexus.activeSubTab == tab
                        Button {
                            withAnimation(.spring(response: 0.24, dampingFraction: 0.86)) {
                                nexus.activeSubTab = tab
                            }
                            if tab == .apps { runtime.refreshApplicationsAndWindows() }
                            if tab == .tasks { Task { await hub.fetchJarvisTasks() } }
                            if tab == .memory { runtime.refreshMemoriesAndSkills() }
                            if tab == .diagnostics {
                                runtime.refreshLogs()
                                permissions.refreshAll()
                                Task { await nexus.fetchNexusStatusAndTraces() }
                            }
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: tab.icon).font(.system(size: 11.5))
                                Text(tab.label).font(.system(size: 12.5, weight: active ? .semibold : .regular))
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .foregroundStyle(active ? palette.inkButtonText : palette.primaryText)
                            .earthOneGlassCapsule(palette: palette, interactive: true, emphasized: active)
                        }
                        .buttonStyle(.plain)
                    }
                }

                Spacer()

                // Right: Live Gateway Pill + Siri Island + Emergency Stop
                HStack(spacing: 8) {
                    HStack(spacing: 5) {
                        Circle().fill(gatewayColor(connection.gatewayState)).frame(width: 7, height: 7)
                        Text(gatewayShortLabel(connection.gatewayState))
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(palette.primaryText)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .earthOneGlassCapsule(palette: palette, interactive: false)
                    .help(connection.lastHealthSummary)

                    Button {
                        JarvisUnifiedIslandController.shared.toggle(startVoice: true)
                    } label: {
                        Label("灵动岛", systemImage: "waveform.circle")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(palette.primaryText)
                            .padding(.horizontal, 11)
                            .padding(.vertical, 6)
                            .earthOneGlassCapsule(palette: palette, interactive: true)
                    }
                    .buttonStyle(.plain)
                    .help("呼出 Apple Intelligence 液态玻璃极光灵动岛（⌥ Space）")

                    Button {
                        Task { await nexus.toggleEmergencyStop() }
                    } label: {
                        Label(nexus.status.emergencyStopped ? "解除急停" : "急停", systemImage: "octagon.fill")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 11)
                            .padding(.vertical, 6)
                            .background(nexus.status.emergencyStopped ? Color.orange : Color.red.opacity(0.88), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .help("立即冻结所有自主操控与写操作（⌘.）")
                }
            }
            .padding(.horizontal, 26)
            .padding(.vertical, 12)

            Divider().overlay(palette.border.opacity(0.55))

            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    switch nexus.activeSubTab {
                    case .console:
                        unifiedAutonomousConsolePanel
                    case .apps:
                        applicationsAndWindowsPanel
                    case .tasks:
                        unifiedTasksQueuePanel
                    case .memory:
                        memorySkillsPairingPanel
                    case .diagnostics:
                        securityAndDiagnosticsPanel
                    }
                }
                .padding(.horizontal, 28)
                .padding(.vertical, 20)
                .frame(maxWidth: 1020, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
        }
        .background(Color.clear)
        .task {
            runtime.refreshApplicationsAndWindows()
            runtime.refreshMemoriesAndSkills()
            await hub.fetchJarvisTasks()
            await nexus.fetchNexusStatusAndTraces()
        }
    }

    // MARK: - 1. Unified Autonomous Console (ONE JARVIS Phase 3 + Live Screen + Music + Voice)

    private var unifiedAutonomousConsolePanel: some View {
        VStack(alignment: .leading, spacing: 16) {
            // Editorial Header
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("J.A.R.V.I.S.")
                        .font(.system(size: 28, weight: .regular, design: .serif))
                        .tracking(1.6)
                        .foregroundStyle(palette.primaryText)
                    Text("自主规划 · 实时观屏 · 文件读写 · 联网检索 · 全能听歌 · 零付费本机与云端双引擎")
                        .font(.system(size: 12.5))
                        .foregroundStyle(palette.secondaryText)
                }
                Spacer()
                if voice.isListening {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(voice.voiceActivityDetected ? Color.green : Color.purple)
                            .frame(width: 7, height: 7)
                        Text(voice.liveTranscript.isEmpty ? voice.statusLabel : voice.liveTranscript)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(palette.primaryText)
                            .lineLimit(1)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .earthOneGlassCapsule(palette: palette, interactive: false)
                }
            }

            // Unified Liquid Glass Command Pill with Live Luminous Orb
            HStack(spacing: 12) {
                EarthOneLuminousOrb(
                    phase: voice.pipelinePhase,
                    micLevel: voice.micLevel,
                    isSpeaking: voice.isSpeaking
                )

                TextField("说一句话或输入任意目标（例：放一首周杰伦 / 找桌面 README 并总结 / 打开 Safari 查最新天气）…", text: $runtime.taskInput)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
                    .foregroundStyle(palette.primaryText)
                    .onSubmit {
                        let q = runtime.taskInput
                        runtime.taskInput = ""
                        nexus.dispatchUnifiedObjective(q)
                    }

                Button {
                    if voice.isListening { voice.stopListening() } else { voice.startListening() }
                } label: {
                    Image(systemName: voice.isListening ? "mic.fill" : "mic")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(voice.isListening ? .purple : palette.secondaryText)
                        .frame(width: 30, height: 30)
                }
                .buttonStyle(.plain)
                .help(voice.isListening ? "停止语音监听" : "开始原生语音指令")

                if let active = runtime.activeTask, active.state.isActive {
                    Button {
                        JarvisUnifiedDispatcher.shared.cancelActiveTask(reason: "控制台停止")
                    } label: {
                        Text("停止")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 7)
                            .background(Color.red, in: Capsule())
                    }
                    .buttonStyle(.plain)
                } else {
                    Button {
                        let q = runtime.taskInput
                        runtime.taskInput = ""
                        nexus.dispatchUnifiedObjective(q)
                    } label: {
                        HStack(spacing: 4) {
                            Text("执行")
                            Image(systemName: "arrow.right")
                        }
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(palette.inkButtonText)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .earthOneGlassCapsule(palette: palette, interactive: true, emphasized: true)
                    }
                    .buttonStyle(.plain)
                    .disabled(runtime.taskInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || nexus.status.emergencyStopped)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .earthOneLiquidGlass(cornerRadius: 18, palette: palette, interactive: true)

            // Instant Feedback Banner (e.g. Music Engine)
            if !nexus.unifiedFeedbackBanner.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: "music.note").foregroundStyle(palette.accent)
                    Text(nexus.unifiedFeedbackBanner)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(palette.primaryText)
                    Spacer()
                    Button { nexus.unifiedFeedbackBanner = "" } label: {
                        Image(systemName: "xmark").font(.system(size: 10.5)).foregroundStyle(palette.secondaryText)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .earthOneLiquidGlass(cornerRadius: 12, palette: palette)
            }

            // Mid-Task Live Steering Bar (when an autonomous task is running)
            if let active = runtime.activeTask, active.state.isActive {
                HStack(spacing: 10) {
                    Image(systemName: "arrow.triangle.branch").foregroundStyle(palette.accent)
                    TextField("执行中实时纠偏或追加要求（动态重规划）…", text: $runtime.steerInput)
                        .textFieldStyle(.plain)
                        .font(.system(size: 13))
                        .foregroundStyle(palette.primaryText)
                        .onSubmit { runtime.steerActiveTask(newObjective: runtime.steerInput) }
                    Button("实时纠偏") { runtime.steerActiveTask(newObjective: runtime.steerInput) }
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(palette.inkButtonText)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .earthOneGlassCapsule(palette: palette, interactive: true, emphasized: true)
                        .buttonStyle(.plain)
                        .disabled(runtime.steerInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .earthOneLiquidGlass(cornerRadius: 14, palette: palette)
            }

            // Quick Action Chips (Fusing Mac Control + Music + Autonomous Search)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    quickUnifiedChip("放一首放松的轻音乐", icon: "music.note")
                    quickUnifiedChip("帮我检查电脑内存和磁盘空间", icon: "cpu")
                    quickUnifiedChip("打开系统设置并查看当前窗口", icon: "gearshape")
                    quickUnifiedChip("在访达中查找 README.md", icon: "folder")
                    quickUnifiedChip("搜索 Apple ScreenCaptureKit 文档", icon: "safari")
                    ForEach(EarthOneQuickCommand.presets.prefix(3)) { preset in
                        quickUnifiedChip(preset.cmd, title: preset.labelZH, icon: preset.icon)
                    }
                }
            }

            // Unified Dual-Column Workspace: Live Screen Eyes (Left) + Active Autonomous Task & Verification (Right)
            HStack(alignment: .top, spacing: 14) {
                // Left: ScreenCaptureKit Live Screen
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Label("实时屏幕视觉", systemImage: "display")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(palette.primaryText)
                        Spacer()
                        Button(runtime.screenStreamActive ? "暂停视觉流" : "开启视觉流") {
                            JarvisScreenObservationCoordinator.shared.toggleCoreLiveScreenObservation()
                        }
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(palette.primaryText)
                        .padding(.horizontal, 10).padding(.vertical, 4)
                        .earthOneGlassCapsule(palette: palette, interactive: true)
                        .buttonStyle(.plain)

                        Button("抓帧") {
                            Task { _ = await ScreenObservationService.shared.captureSingleFrame() }
                        }
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(palette.primaryText)
                        .padding(.horizontal, 10).padding(.vertical, 4)
                        .earthOneGlassCapsule(palette: palette, interactive: true)
                        .buttonStyle(.plain)
                    }

                    ZStack {
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(palette.surface.opacity(0.65))
                            .frame(height: 250)
                        if let img = runtime.liveScreenImage ?? state.previewImage {
                            Image(nsImage: img)
                                .resizable()
                                .aspectRatio(contentMode: .fit)
                                .frame(height: 238)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        } else {
                            let coreStatus = ScreenObservationService.shared.statusMessage
                            let statusHint: String = {
                                if !coreStatus.isEmpty && coreStatus != "Idle" && coreStatus != "Stopped" {
                                    return coreStatus
                                }
                                if !state.screenStatus.isEmpty && state.screenStatus != "待命" {
                                    return state.screenStatus
                                }
                                return "点击「开启视觉流」实时观看你的 Mac 屏幕"
                            }()
                            VStack(spacing: 8) {
                                Image(systemName: CGPreflightScreenCaptureAccess() ? "eye" : "eye.slash")
                                    .font(.system(size: 26, weight: .light))
                                    .foregroundStyle(CGPreflightScreenCaptureAccess() ? palette.secondaryText : Color.orange)
                                Text(statusHint)
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(palette.secondaryText)
                                    .multilineTextAlignment(.center)
                                    .padding(.horizontal, 16)
                                HStack(spacing: 8) {
                                    Button("去授权录屏") {
                                        state.openScreenRecordingSettings()
                                    }
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(palette.primaryText)
                                    .padding(.horizontal, 10).padding(.vertical, 4)
                                    .earthOneGlassCapsule(palette: palette, interactive: true)
                                    .buttonStyle(.plain)

                                    Button("重置并重新授权") {
                                        NativeScreenEyes.shared.resetScreenRecordingTCCAndOpenSettings()
                                    }
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(Color.orange)
                                    .padding(.horizontal, 10).padding(.vertical, 4)
                                    .earthOneGlassCapsule(palette: palette, interactive: true)
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    .overlay(alignment: .topLeading) {
                        Text(runtime.screenStreamActive ? "LIVE · ScreenCaptureKit" : (state.screenActive ? "LIVE · \(state.frameCount) 帧" : (CGPreflightScreenCaptureAccess() ? "待命" : "需要录屏权限")))
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(palette.primaryText)
                            .padding(.horizontal, 9).padding(.vertical, 4)
                            .background(palette.surfaceElevated.opacity(0.9), in: Capsule())
                            .padding(10)
                    }

                    HStack(spacing: 8) {
                        Text("路由：\(connection.lastModelRouteUsed)")
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(palette.secondaryText)
                            .lineLimit(1)
                        Spacer()
                        Text("队列：\(runtime.queuedTaskIds.count)")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(palette.secondaryText)
                    }

                    // Freefall × NOCA Super-Core Control Strip (4 Input Modes + Privacy Blackout + Readiness Doctor + Six-Clocks)
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 6) {
                            Label("Freefall × NOCA 超级内核", systemImage: "shield.lefthalf.filled")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(palette.primaryText)
                            Spacer()
                            Button(JarvisUnifiedDispatcher.shared.hidePasswordManagers ? "密码库已黑屏保护" : "密码库保护已关") {
                                JarvisUnifiedDispatcher.shared.hidePasswordManagers.toggle()
                            }
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(JarvisUnifiedDispatcher.shared.hidePasswordManagers ? Color.green : Color.orange)
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .earthOneGlassCapsule(palette: palette, interactive: true)
                            .buttonStyle(.plain)

                            Button("系统体检") {
                                JarvisUnifiedDispatcher.shared.runReadinessDoctorNow()
                            }
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(palette.primaryText)
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .earthOneGlassCapsule(palette: palette, interactive: true)
                            .buttonStyle(.plain)
                        }

                        HStack(spacing: 6) {
                            ForEach(JarvisInputMode.allCases) { mode in
                                let active = JarvisUnifiedDispatcher.shared.inputMode == mode
                                Button(mode.displayNameZH) {
                                    JarvisUnifiedDispatcher.shared.inputMode = mode
                                }
                                .font(.system(size: 10.5, weight: active ? .semibold : .regular))
                                .foregroundStyle(active ? palette.inkButtonText : palette.secondaryText)
                                .padding(.horizontal, 9).padding(.vertical, 4)
                                .background(active ? palette.inkButton : palette.surface.opacity(0.6), in: Capsule())
                                .buttonStyle(.plain)
                                .help(mode.descriptionZH)
                            }
                        }

                        HStack(spacing: 8) {
                            Text("双击 Esc 急停 · 人工键鼠自动暂停 · NOCA 无工具实证门禁")
                                .font(.system(size: 10))
                                .foregroundStyle(palette.secondaryText)
                                .lineLimit(1)
                            Spacer()
                            if let lastClock = JarvisUnifiedDispatcher.shared.lastSixClocksEntries.first {
                                Text("最近耗时 \(String(format: "%.1f", lastClock.totalMs))ms")
                                    .font(.system(size: 10, design: .monospaced))
                                    .foregroundStyle(palette.secondaryText)
                            }
                        }
                    }
                    .padding(10)
                    .background(palette.surface.opacity(0.45), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .padding(16)
                .frame(maxWidth: .infinity)
                .earthOneLiquidGlass(cornerRadius: 18, palette: palette)

                // Right: Live Autonomous Execution Plan, Output & Verification
                VStack(alignment: .leading, spacing: 10) {
                    if let task = runtime.activeTask {
                        HStack(alignment: .center, spacing: 8) {
                            taskStateBadge(task.state)
                            Text(task.goal)
                                .font(.system(size: 13.5, weight: .semibold))
                                .foregroundStyle(palette.primaryText)
                                .lineLimit(1)
                            Spacer()
                            if task.state == .paused || task.state == .waitingUserTakeover {
                                Button("继续") { JarvisUnifiedDispatcher.shared.resumeActiveTask() }
                                    .buttonStyle(.borderedProminent).controlSize(.mini)
                            } else if task.state.isActive {
                                Button("暂停") { JarvisUnifiedDispatcher.shared.pauseActiveTask() }
                                    .buttonStyle(.bordered).controlSize(.mini)
                                Button("接管") { runtime.triggerUserTakeover() }
                                    .buttonStyle(.bordered).tint(.orange).controlSize(.mini)
                            }
                        }

                        if !task.finalOutput.isEmpty {
                            Text(task.finalOutput)
                                .font(.system(size: 12.5))
                                .foregroundStyle(palette.primaryText)
                                .textSelection(.enabled)
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(palette.accent.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
                        }

                        ScrollView {
                            VStack(alignment: .leading, spacing: 6) {
                                ForEach(Array(task.steps.enumerated()), id: \.element.id) { idx, step in
                                    let isCurrent = (idx == task.currentStepIndex && task.state == .running)
                                    HStack(alignment: .top, spacing: 8) {
                                        Image(systemName: isCurrent ? "arrow.triangle.2.circlepath.circle.fill" : (step.completed ? ((step.succeeded == true) ? "checkmark.circle.fill" : "exclamationmark.circle.fill") : "circle"))
                                            .foregroundStyle(isCurrent ? .cyan : (step.completed ? ((step.succeeded == true) ? .green : .orange) : palette.secondaryText))
                                            .font(.system(size: 12))
                                        VStack(alignment: .leading, spacing: 1) {
                                            Text("\(idx + 1). \(step.title)")
                                                .font(.system(size: 12, weight: .medium))
                                                .foregroundStyle(palette.primaryText)
                                            if !step.resultSummary.isEmpty {
                                                Text(step.resultSummary)
                                                    .font(.system(size: 11))
                                                    .foregroundStyle(palette.secondaryText)
                                                    .lineLimit(2)
                                            }
                                        }
                                        Spacer()
                                    }
                                    .padding(8)
                                    .background(palette.surface.opacity(0.55), in: RoundedRectangle(cornerRadius: 8))
                                }

                                if let v = task.verification {
                                    HStack(spacing: 6) {
                                        Image(systemName: v.verified ? "checkmark.seal.fill" : "xmark.octagon.fill")
                                            .foregroundStyle(v.verified ? .green : .red)
                                        Text("\(v.verified ? "结果已实机核验" : "核验未通过") · 置信度 \(Int(v.confidence * 100))% · AX \(v.axElementCount)")
                                            .font(.system(size: 11.5, weight: .semibold))
                                            .foregroundStyle(v.verified ? .green : .red)
                                    }
                                    .padding(8)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background((v.verified ? Color.green : Color.red).opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
                                }
                            }
                        }
                        .frame(height: 220)
                    } else {
                        VStack(alignment: .leading, spacing: 8) {
                            Label("贾维斯已就绪", systemImage: "sparkles")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(palette.primaryText)
                            Text("在上方输入一句话，或点击快捷指令、或直接喊「贾维斯」。支持多步自主控机、网页检索、读写文档、终端命令与全能听歌。")
                                .font(.system(size: 12.5))
                                .lineSpacing(4)
                                .foregroundStyle(palette.secondaryText)
                            Spacer()
                            if music.isPlaying, let track = music.currentTrack {
                                HStack(spacing: 8) {
                                    Image(systemName: "waveform").foregroundStyle(palette.accent)
                                    Text("正在播放：\(track.title) · \(track.artist)")
                                        .font(.system(size: 12, weight: .medium))
                                        .foregroundStyle(palette.primaryText)
                                        .lineLimit(1)
                                }
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(palette.surface.opacity(0.6), in: RoundedRectangle(cornerRadius: 10))
                            }
                        }
                        .frame(height: 274)
                    }
                }
                .padding(16)
                .frame(width: 430)
                .earthOneLiquidGlass(cornerRadius: 18, palette: palette)
            }
        }
    }

    private func quickUnifiedChip(_ cmd: String, title: String? = nil, icon: String) -> some View {
        Button {
            nexus.dispatchUnifiedObjective(cmd)
        } label: {
            Label(title ?? cmd, systemImage: icon)
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(palette.primaryText)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .earthOneGlassCapsule(palette: palette, interactive: true)
        }
        .buttonStyle(.plain)
    }

    // MARK: - 2. Applications & Visible Windows (Native Discovery & Control)

    private var applicationsAndWindowsPanel: some View {
        let q = nexus.appSearchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let apps = q.isEmpty ? runtime.discoveredApps : runtime.discoveredApps.filter {
            $0.name.lowercased().contains(q) || $0.bundleIdentifier.lowercased().contains(q)
        }

        return VStack(alignment: .leading, spacing: 16) {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text("本机应用与可见窗口")
                        .font(.system(size: 20, weight: .semibold, design: .serif))
                        .foregroundStyle(palette.primaryText)
                    Text("已发现 \(runtime.discoveredApps.count) 个应用 · \(runtime.discoveredApps.filter(\.isRunning).count) 个运行中 · \(runtime.visibleWindows.count) 个桌面窗口")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.secondaryText)
                }
                Spacer()
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass").foregroundStyle(palette.secondaryText).font(.system(size: 12))
                    TextField("搜索本机应用…", text: $nexus.appSearchText)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12.5))
                        .frame(width: 170)
                }
                .padding(.horizontal, 12).padding(.vertical, 6)
                .earthOneGlassCapsule(palette: palette, interactive: false)

                Button("刷新") { runtime.refreshApplicationsAndWindows() }
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(palette.primaryText)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .earthOneGlassCapsule(palette: palette, interactive: true)
                    .buttonStyle(.plain)
            }

            // Running & Visible Windows
            if !runtime.visibleWindows.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("当前桌面窗口")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(palette.secondaryText)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 270), spacing: 10)], spacing: 10) {
                        ForEach(runtime.visibleWindows.prefix(12)) { win in
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(win.ownerName).font(.system(size: 13, weight: .semibold)).foregroundStyle(palette.primaryText)
                                    Text(win.title.isEmpty ? "（无标题窗口）" : win.title)
                                        .font(.system(size: 11.5)).foregroundStyle(palette.secondaryText).lineLimit(1)
                                }
                                Spacer()
                                Button("聚焦") {
                                    _ = WindowManagementService.shared.focusWindow(ownerName: win.ownerName, titleContains: win.title)
                                }
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(palette.inkButtonText)
                                .padding(.horizontal, 10).padding(.vertical, 4)
                                .earthOneGlassCapsule(palette: palette, interactive: true, emphasized: true)
                                .buttonStyle(.plain)
                            }
                            .padding(12)
                            .earthOneLiquidGlass(cornerRadius: 14, palette: palette)
                        }
                    }
                }
            }

            // Installed Applications
            VStack(alignment: .leading, spacing: 8) {
                Text("已安装应用（\(apps.count)）")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(palette.secondaryText)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 270), spacing: 10)], spacing: 10) {
                    ForEach(apps.prefix(48)) { app in
                        HStack(spacing: 10) {
                            Circle()
                                .fill(app.isActive ? Color.green : (app.isRunning ? Color.cyan : palette.secondaryText.opacity(0.3)))
                                .frame(width: 8, height: 8)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(app.name).font(.system(size: 13, weight: .medium)).foregroundStyle(palette.primaryText).lineLimit(1)
                                Text(app.bundleIdentifier.isEmpty ? app.path : app.bundleIdentifier)
                                    .font(.system(size: 10.5, design: .monospaced))
                                    .foregroundStyle(palette.secondaryText)
                                    .lineLimit(1)
                            }
                            Spacer()
                            Button(app.isRunning ? "切换" : "启动") {
                                _ = ApplicationDiscoveryService.shared.launchOrActivate(appName: app.name)
                                runtime.refreshApplicationsAndWindows()
                            }
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(palette.primaryText)
                            .padding(.horizontal, 10).padding(.vertical, 4)
                            .earthOneGlassCapsule(palette: palette, interactive: true)
                            .buttonStyle(.plain)
                        }
                        .padding(11)
                        .earthOneLiquidGlass(cornerRadius: 14, palette: palette)
                    }
                }
            }
        }
    }

    // MARK: - 3. Unified Persistent Task History & Cloud Queue

    private var unifiedTasksQueuePanel: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text("持久任务队列与历史记录")
                        .font(.system(size: 20, weight: .semibold, design: .serif))
                        .foregroundStyle(palette.primaryText)
                    Text("本机原子持久化（重启可续跑）与云端持久任务统一管理")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.secondaryText)
                }
                Spacer()
                Button("刷新") { Task { await hub.fetchJarvisTasks() } }
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(palette.primaryText)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .earthOneGlassCapsule(palette: palette, interactive: true)
                    .buttonStyle(.plain)
            }

            if runtime.tasks.isEmpty && hub.jarvisTasks.isEmpty {
                Text("暂无任务记录。前往「自主控机」输入指令即可开始。")
                    .font(.system(size: 13))
                    .foregroundStyle(palette.secondaryText)
                    .padding(20)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .earthOneLiquidGlass(cornerRadius: 16, palette: palette)
            } else {
                ForEach(runtime.tasks) { task in
                    HStack(spacing: 12) {
                        taskStateBadge(task.state)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(task.goal).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(palette.primaryText)
                            Text("\(task.executionMode.rawValue) · 步骤 \(task.steps.filter(\.completed).count)/\(task.steps.count) · \(task.updatedAt.formatted(date: .omitted, time: .standard))")
                                .font(.system(size: 11.5)).foregroundStyle(palette.secondaryText)
                        }
                        Spacer()
                        Button("查看") {
                            runtime.activeTaskId = task.id
                            nexus.activeSubTab = .console
                        }
                        .buttonStyle(.bordered).controlSize(.small)

                        if task.state == .paused || task.state == .waitingNetwork || task.state == .waitingUserTakeover {
                            Button("继续执行") {
                                runtime.resumeTask(id: task.id)
                                nexus.activeSubTab = .console
                            }
                            .buttonStyle(.borderedProminent).controlSize(.small)
                        }
                    }
                    .padding(14)
                    .earthOneLiquidGlass(cornerRadius: 14, palette: palette)
                }

                ForEach(hub.jarvisTasks) { t in
                    HStack(spacing: 12) {
                        Text(t.status.uppercased())
                            .font(.system(size: 10, weight: .bold, design: .monospaced))
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(Color.blue.opacity(0.14), in: Capsule())
                            .foregroundStyle(.blue)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(t.goal).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(palette.primaryText)
                            if !t.summary.isEmpty {
                                Text(t.summary).font(.system(size: 11.5)).foregroundStyle(palette.secondaryText).lineLimit(2)
                            }
                        }
                        Spacer()
                        if t.status.contains("paused") || t.status.contains("takeover") {
                            Button("恢复") { Task { await hub.resumeJarvisTask(taskId: t.id) } }
                                .buttonStyle(.borderedProminent).controlSize(.small)
                        }
                    }
                    .padding(14)
                    .earthOneLiquidGlass(cornerRadius: 14, palette: palette)
                }
            }
        }
    }

    // MARK: - 4. Unified Memory, Skills, Voice Wake & Mac Pairing

    private var memorySkillsPairingPanel: some View {
        VStack(alignment: .leading, spacing: 18) {
            // Voice Wake + Spoken Progress
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Label("语音唤醒与播报", systemImage: "waveform")
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(palette.primaryText)
                    Spacer()
                }
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("随时喊「贾维斯」免动手唤醒").font(.system(size: 13, weight: .medium)).foregroundStyle(palette.primaryText)
                        Text("当前状态：\(wake.wakeState.rawValue) · 支持直接喊「贾维斯，放一首周杰伦」或「贾维斯，检查内存」")
                            .font(.system(size: 11.5)).foregroundStyle(palette.secondaryText)
                    }
                    Spacer()
                    Toggle("", isOn: Binding(
                        get: { wake.isEnabled },
                        set: { on in if on { wake.startAlwaysOn() } else { wake.stopAlwaysOn() } }
                    )).labelsHidden()
                }
                Divider().overlay(palette.border.opacity(0.5))
                HStack {
                    Text("自主任务语音播报进度与结果").font(.system(size: 13, weight: .medium)).foregroundStyle(palette.primaryText)
                    Spacer()
                    Toggle("", isOn: $voice.voiceRepliesEnabled).labelsHidden()
                }
            }
            .padding(16)
            .earthOneLiquidGlass(cornerRadius: 16, palette: palette)

            // Native Skills Registry
            VStack(alignment: .leading, spacing: 10) {
                Text("内置原生技能（\(runtime.skills.count)）")
                    .font(.system(size: 14.5, weight: .semibold))
                    .foregroundStyle(palette.primaryText)
                ForEach(runtime.skills) { skill in
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 8) {
                                Text(skill.name).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(palette.primaryText)
                                Text(skill.category)
                                    .font(.system(size: 10.5))
                                    .padding(.horizontal, 7).padding(.vertical, 2)
                                    .background(palette.accent.opacity(0.14), in: Capsule())
                                    .foregroundStyle(palette.accent)
                            }
                            Text(skill.description).font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                        }
                        Spacer()
                        Button("运行") {
                            nexus.activeSubTab = .console
                            runtime.submitObjective(skill.examplePrompt)
                        }
                        .buttonStyle(.bordered).controlSize(.small)
                        Toggle("", isOn: Binding(
                            get: { skill.enabled },
                            set: { runtime.toggleSkill(id: skill.id, enabled: $0) }
                        )).labelsHidden()
                    }
                    .padding(12)
                    .background(palette.surface.opacity(0.55), in: RoundedRectangle(cornerRadius: 12))
                }
            }
            .padding(16)
            .earthOneLiquidGlass(cornerRadius: 16, palette: palette)

            // 7-Domain Credential-Safe Memory
            VStack(alignment: .leading, spacing: 10) {
                Text("7 域长期记忆（自动拦截密码与 API Key 防泄密）")
                    .font(.system(size: 14.5, weight: .semibold))
                    .foregroundStyle(palette.primaryText)

                HStack(spacing: 8) {
                    Picker("域", selection: $nexus.newMemoryDomain) {
                        ForEach(MemoryDomain.allCases) { d in Text(d.rawValue).tag(d) }
                    }
                    .frame(width: 140)
                    TextField("标题 / 键", text: $nexus.newMemoryKey).textFieldStyle(.roundedBorder).frame(width: 140)
                    TextField("内容（自动拦截敏感密钥与密码）", text: $nexus.newMemoryValue).textFieldStyle(.roundedBorder)
                    Button("保存") {
                        let ok = runtime.addMemory(domain: nexus.newMemoryDomain, key: nexus.newMemoryKey, value: nexus.newMemoryValue)
                        nexus.memoryNotice = ok ? "已安全写入长期记忆" : "已自动拦截：检测到敏感密钥或密码"
                        if ok { nexus.newMemoryKey = ""; nexus.newMemoryValue = "" }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(nexus.newMemoryKey.isEmpty || nexus.newMemoryValue.isEmpty)
                }

                if !nexus.memoryNotice.isEmpty {
                    Text(nexus.memoryNotice)
                        .font(.system(size: 11.5))
                        .foregroundStyle(nexus.memoryNotice.contains("拦截") ? .red : .green)
                }

                ForEach(runtime.memories) { item in
                    HStack(spacing: 10) {
                        Text(item.domain.rawValue)
                            .font(.system(size: 10.5, weight: .medium))
                            .padding(.horizontal, 7).padding(.vertical, 2)
                            .background(palette.surface, in: Capsule())
                        Text(item.key).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(palette.primaryText)
                        Text(item.value).font(.system(size: 12)).foregroundStyle(palette.secondaryText).lineLimit(1)
                        Spacer()
                        Button(role: .destructive) { runtime.deleteMemory(id: item.id) } label: {
                            Image(systemName: "trash").font(.system(size: 12))
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(10)
                    .background(palette.surface.opacity(0.55), in: RoundedRectangle(cornerRadius: 10))
                }
            }
            .padding(16)
            .earthOneLiquidGlass(cornerRadius: 16, palette: palette)

            // Mac Pairing Ticket
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Label("Mac 配对票据与手机遥控连接", systemImage: "link.badge.plus")
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(palette.primaryText)
                    Spacer()
                    Button("生成 10 分钟加密配对") { Task { await nexus.createPairingSession() } }
                        .buttonStyle(.borderedProminent).controlSize(.small)
                }
                if !nexus.pairingStatus.isEmpty {
                    Text(nexus.pairingStatus).font(.system(size: 11.5)).foregroundStyle(.green)
                }
                if !nexus.pairingCommand.isEmpty {
                    HStack {
                        Text(nexus.pairingCommand).font(.system(size: 11, design: .monospaced)).lineLimit(1)
                        Spacer()
                        Button("复制命令") {
                            NSPasteboard.general.clearContents()
                            NSPasteboard.general.setString(nexus.pairingCommand, forType: .string)
                        }
                        .buttonStyle(.bordered).controlSize(.mini)
                    }
                    .padding(8).background(palette.surface.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
                }
            }
            .padding(16)
            .earthOneLiquidGlass(cornerRadius: 16, palette: palette)
        }
    }

    // MARK: - 5. Security, TCC Permissions, Gateway Diagnostics, 14-Scenario Eval & Nexus

    private var securityAndDiagnosticsPanel: some View {
        VStack(alignment: .leading, spacing: 18) {
            // macOS System Permissions
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Label("macOS 系统权限体检（Apple TCC）", systemImage: "checkmark.shield")
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(palette.primaryText)
                    Spacer()
                    Button("重新检测") { permissions.refreshAll() }
                        .buttonStyle(.bordered).controlSize(.small)
                }
                ForEach(permissions.statuses) { item in
                    HStack(spacing: 12) {
                        Image(systemName: item.isGranted ? "checkmark.shield.fill" : "exclamationmark.shield.fill")
                            .foregroundStyle(item.isGranted ? .green : .orange)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(item.capability.rawValue) · \(item.state.rawValue)")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(palette.primaryText)
                            Text(item.capability.purpose)
                                .font(.system(size: 11.5))
                                .foregroundStyle(palette.secondaryText)
                        }
                        Spacer()
                        Button(item.isGranted ? "系统设置" : "去授权") {
                            if item.isGranted { permissions.openSystemSettings(for: item.capability) }
                            else { permissions.requestCapability(item.capability) }
                        }
                        .buttonStyle(.bordered).controlSize(.small)
                    }
                    .padding(10)
                    .background(palette.surface.opacity(0.55), in: RoundedRectangle(cornerRadius: 10))
                }
            }
            .padding(16)
            .earthOneLiquidGlass(cornerRadius: 16, palette: palette)

            // Gateway Telemetry + OCU + 14-Scenario Evaluation
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("ONE AI 网关诊断与 14 项真机验收")
                            .font(.system(size: 14.5, weight: .semibold))
                            .foregroundStyle(palette.primaryText)
                        Text("状态：\(connection.gatewayState.rawValue) · 本地 Ollama：\(connection.localOllamaModel ?? "未检测") · Skydive 拦截 \(skydive.guardrailBlockedCount) 次")
                            .font(.system(size: 11.5))
                            .foregroundStyle(palette.secondaryText)
                    }
                    Spacer()
                    Button("测网关") { Task { _ = await connection.checkGatewayHealth() } }
                        .buttonStyle(.bordered).controlSize(.small)
                    Button(nexus.isRunningOCU ? "检测中…" : "OCU 链路检测") {
                        Task { await nexus.runOCUDiagnostics() }
                    }
                    .buttonStyle(.bordered).controlSize(.small)
                    Button(runtime.isRunningAcceptanceSuite ? "验收中…" : "运行 14 项验收") {
                        Task { _ = await runtime.runEvaluationSuite() }
                    }
                    .buttonStyle(.borderedProminent).controlSize(.small)
                    .disabled(runtime.isRunningAcceptanceSuite)
                }

                if let rep = nexus.ocuReport {
                    Text("\(rep.ok ? "✓" : "⚠") [\(rep.checkedAt)] \(rep.summary)（\(rep.cloudRelayStatus)）")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.primaryText)
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(palette.surface.opacity(0.6), in: RoundedRectangle(cornerRadius: 10))
                }

                if !runtime.acceptanceResults.isEmpty {
                    let passedCount = runtime.acceptanceResults.filter(\.passed).count
                    VStack(alignment: .leading, spacing: 6) {
                        Text("14 项真机验收结果（\(passedCount)/\(runtime.acceptanceResults.count) 通过）")
                            .font(.system(size: 12.5, weight: .semibold))
                        ForEach(runtime.acceptanceResults) { res in
                            HStack(spacing: 8) {
                                Image(systemName: res.passed ? "checkmark.circle.fill" : "xmark.circle.fill")
                                    .foregroundStyle(res.passed ? .green : .red)
                                Text("#\(res.id) \(res.name)").font(.system(size: 12, weight: .medium))
                                Spacer()
                                Text("\(res.durationMs)ms").font(.system(size: 11, design: .monospaced)).foregroundStyle(palette.secondaryText)
                            }
                            .padding(8)
                            .background(palette.surface.opacity(0.55), in: RoundedRectangle(cornerRadius: 8))
                        }
                    }
                }
            }
            .padding(16)
            .earthOneLiquidGlass(cornerRadius: 16, palette: palette)

            // Nexus Sovereign Control Plane (L0-L4 Autonomy + Audit Traces)
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Nexus 零信任主权工厂 · 自治等级 \(nexus.status.autonomyLevel)")
                            .font(.system(size: 14.5, weight: .semibold))
                            .foregroundStyle(palette.primaryText)
                        Text("总信封 \(nexus.status.totalEnvelopes) · 注入拦截 \(nexus.status.injectionsDetected) · 已验执行 \(nexus.status.verifiedExecutions)")
                            .font(.system(size: 11.5))
                            .foregroundStyle(palette.secondaryText)
                    }
                    Spacer()
                    Button("刷新") { Task { await nexus.fetchNexusStatusAndTraces() } }
                        .buttonStyle(.bordered).controlSize(.small)
                }

                HStack(spacing: 8) {
                    ForEach(JarvisNexusStore.autonomyLevels, id: \.code) { lv in
                        let selected = nexus.status.autonomyLevel == lv.code
                        Button {
                            Task { await nexus.setAutonomyLevel(lv.code) }
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(lv.title).font(.system(size: 12, weight: .semibold))
                                Text(lv.desc).font(.system(size: 10)).lineLimit(2)
                            }
                            .padding(9)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(selected ? palette.inkButton : palette.surface.opacity(0.6), in: RoundedRectangle(cornerRadius: 10))
                            .foregroundStyle(selected ? palette.inkButtonText : palette.primaryText)
                        }
                        .buttonStyle(.plain)
                    }
                }
                if !nexus.submitNotice.isEmpty {
                    Text(nexus.submitNotice)
                        .font(.system(size: 11.5))
                        .foregroundStyle(palette.secondaryText)
                }
            }
            .padding(16)
            .earthOneLiquidGlass(cornerRadius: 16, palette: palette)

            // Phase 5 P2.1: Collapsible Developer Diagnostics (Restores all 3 advanced controls without clutter)
            VStack(alignment: .leading, spacing: 12) {
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) {
                        nexus.showDeveloperDiagnostics.toggle()
                    }
                } label: {
                    HStack {
                        Label("开发者诊断（Developer Diagnostics）", systemImage: "wrench.and.screwdriver")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(palette.primaryText)
                        if connection.isSimulatedOffline {
                            Text("SIMULATED OUTAGE")
                                .font(.system(size: 10, weight: .bold, design: .monospaced))
                                .padding(.horizontal, 7).padding(.vertical, 2)
                                .background(Color.orange.opacity(0.22), in: Capsule())
                                .foregroundStyle(.orange)
                        }
                        Spacer()
                        Image(systemName: nexus.showDeveloperDiagnostics ? "chevron.up" : "chevron.down")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(palette.secondaryText)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                if nexus.showDeveloperDiagnostics {
                    Divider().overlay(palette.border.opacity(0.5))

                    // Control 1: Gateway Base URL + Simulated Network-Outage Toggle (Admin-Locked & Logged)
                    VStack(alignment: .leading, spacing: 8) {
                        Text("1. 网关地址与模拟断网演练（Gateway Base URL & Simulated Outage）")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(palette.primaryText)
                        HStack(spacing: 8) {
                            TextField("Gateway Base URL", text: $nexus.gatewayURLDraft)
                                .textFieldStyle(.roundedBorder)
                                .font(.system(size: 12, design: .monospaced))
                            Button("应用网关地址") {
                                let cleaned = nexus.gatewayURLDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                                if !cleaned.isEmpty {
                                    connection.gatewayBaseURL = cleaned
                                    DiagnosticLogger.shared.log("Developer Diagnostics updated Gateway Base URL to \(connection.gatewayBaseURL)", category: "diagnostics")
                                    Task { _ = await connection.checkGatewayHealth() }
                                }
                            }
                            .buttonStyle(.bordered).controlSize(.small)
                        }
                        HStack(spacing: 10) {
                            Toggle("解锁本地管理员演练开关", isOn: $nexus.simulatedOutageAdminUnlocked)
                                .font(.system(size: 11.5))
                            Spacer()
                            Toggle(isOn: Binding(
                                get: { connection.isSimulatedOffline },
                                set: { enabled in
                                    connection.setSimulatedNetworkDisconnect(enabled)
                                    DiagnosticLogger.shared.log("Developer Diagnostics SIMULATED network outage toggled: \(enabled ? "ON" : "OFF")", category: "diagnostics", level: "WARN")
                                    Task { _ = await connection.checkGatewayHealth() }
                                }
                            )) {
                                HStack(spacing: 5) {
                                    Text("模拟云端断网")
                                        .font(.system(size: 12, weight: .medium))
                                    Text("SIMULATED")
                                        .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                                        .padding(.horizontal, 5).padding(.vertical, 1)
                                        .background(Color.orange.opacity(0.2), in: Capsule())
                                        .foregroundStyle(.orange)
                                }
                            }
                            .disabled(!nexus.simulatedOutageAdminUnlocked)
                        }
                    }
                    .padding(10)
                    .background(palette.surface.opacity(0.55), in: RoundedRectangle(cornerRadius: 10))

                    // Control 2: Nexus Manual Audit Submission & 6-Stage Trace Inspection
                    VStack(alignment: .leading, spacing: 8) {
                        Text("2. Nexus 手动审计信封提交与六阶段链路追踪")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(palette.primaryText)
                        HStack(spacing: 8) {
                            TextField("输入待提交至 Nexus 六阶段精炼审计的测试指令…", text: $nexus.submitInput)
                                .textFieldStyle(.roundedBorder)
                                .font(.system(size: 12))
                                .onSubmit { Task { await nexus.submitNexusEnvelope() } }
                            Button(nexus.isSubmitting ? "提交中…" : "提交审计") {
                                Task { await nexus.submitNexusEnvelope() }
                            }
                            .buttonStyle(.borderedProminent).controlSize(.small)
                            .disabled(nexus.isSubmitting || nexus.submitInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        }
                        if nexus.traces.isEmpty {
                            Text("暂无六阶段追踪记录（点击刷新或提交测试信封获取）。")
                                .font(.system(size: 11.5))
                                .foregroundStyle(palette.secondaryText)
                        } else {
                            ForEach(nexus.traces.prefix(6)) { tr in
                                let isExpanded = nexus.expandedTraceIds.contains(tr.id)
                                VStack(alignment: .leading, spacing: 5) {
                                    Button {
                                        if isExpanded { nexus.expandedTraceIds.remove(tr.id) }
                                        else { nexus.expandedTraceIds.insert(tr.id) }
                                    } label: {
                                        HStack(spacing: 8) {
                                            Text(tr.grade)
                                                .font(.system(size: 10.5, weight: .bold, design: .monospaced))
                                                .padding(.horizontal, 6).padding(.vertical, 2)
                                                .background(palette.accent.opacity(0.18), in: Capsule())
                                            Text(tr.input).font(.system(size: 12, weight: .medium)).lineLimit(1)
                                            Spacer()
                                            Text("\(tr.verdict) · \(tr.qualityScore)分")
                                                .font(.system(size: 10.5, design: .monospaced))
                                                .foregroundStyle(tr.injectionDetected ? .red : palette.secondaryText)
                                            Image(systemName: isExpanded ? "chevron.up" : "chevron.down").font(.system(size: 10))
                                        }
                                        .foregroundStyle(palette.primaryText)
                                    }
                                    .buttonStyle(.plain)
                                    if isExpanded {
                                        ForEach(tr.stages) { st in
                                            HStack(spacing: 6) {
                                                Text("• \(st.stage) [\(st.status)]")
                                                    .font(.system(size: 11, weight: .semibold, design: .monospaced))
                                                Text(st.detail).font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                                            }
                                        }
                                    }
                                }
                                .padding(8)
                                .background(palette.surfaceElevated.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
                            }
                        }
                    }
                    .padding(10)
                    .background(palette.surface.opacity(0.55), in: RoundedRectangle(cornerRadius: 10))

                    // Control 3: Legacy Engine A Jarvis Speed-Profile Selector
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("3. Engine A 经典控机节奏档位（Jarvis Speed Profile）")
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(palette.primaryText)
                            Spacer()
                            Picker("节奏", selection: $hub.jarvisSpeedMode) {
                                ForEach(JarvisSpeedMode.allCases) { s in Text(s.label).tag(s) }
                            }
                            .pickerStyle(.segmented)
                            .frame(width: 190)
                            .controlSize(.small)
                        }
                        Text("保留 Engine A 传统节奏配置（标准 / 极速 / 谨慎），用于兼容适配器与云端 Computer-Use 节奏控制。")
                            .font(.system(size: 11))
                            .foregroundStyle(palette.secondaryText)
                    }
                    .padding(10)
                    .background(palette.surface.opacity(0.55), in: RoundedRectangle(cornerRadius: 10))
                }
            }
            .padding(16)
            .earthOneLiquidGlass(cornerRadius: 16, palette: palette)

            // Sanitized Diagnostic Logs
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("脱敏诊断日志（自动隐藏密钥与令牌）")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(palette.primaryText)
                    Spacer()
                    Button("刷新日志") { runtime.refreshLogs() }
                        .buttonStyle(.bordered).controlSize(.small)
                }
                ForEach(runtime.logs.suffix(15).reversed()) { entry in
                    Text("[\(entry.timestamp.formatted(date: .omitted, time: .standard))] [\(entry.level)] [\(entry.category)] \(entry.message)")
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(palette.secondaryText)
                        .textSelection(.enabled)
                }
            }
            .padding(16)
            .earthOneLiquidGlass(cornerRadius: 16, palette: palette)
        }
    }

    // MARK: - Helpers

    private func gatewayColor(_ st: GatewayOperationalState) -> Color {
        switch st {
        case .gatewayConnected: return .green
        case .localExecutionMode: return .cyan
        case .modelUnavailable, .requestTimeout: return .orange
        case .gatewayDisconnected, .authenticationFailure: return .red
        }
    }

    private func gatewayShortLabel(_ st: GatewayOperationalState) -> String {
        switch st {
        case .gatewayConnected: return "云端网关在线 (\(connection.lastLatencyMs)ms)"
        case .localExecutionMode: return "本机离线模式"
        case .requestTimeout: return "网关超时"
        case .modelUnavailable: return "模型暂不可用"
        case .authenticationFailure: return "鉴权失败"
        case .gatewayDisconnected: return "本机自主模式"
        }
    }

    private func taskStateBadge(_ st: TaskLifecycleState) -> some View {
        let color: Color = {
            switch st {
            case .completed: return .green
            case .running, .planning, .verifying: return .cyan
            case .paused, .waitingNetwork, .waitingUserTakeover, .waitingConfirmation: return .orange
            case .failed, .cancelled: return .red
            case .queued: return .secondary
            }
        }()
        return Text(st.displayLabel)
            .font(.system(size: 10.5, weight: .semibold))
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(color.opacity(0.16), in: Capsule())
            .foregroundStyle(color)
    }
}

/// Native Luminous Orb bound to real Agent voice & execution phase, styled seamlessly for EARTH ONE Liquid Glass.
struct EarthOneLuminousOrb: View {
    let phase: VoicePipelinePhase
    let micLevel: Float
    let isSpeaking: Bool

    var body: some View {
        let isIdle = (phase == .idle && !isSpeaking)
        TimelineView(.animation(minimumInterval: 1.0 / 24.0, paused: isIdle)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            let mic = Double(min(1.0, max(0.0, micLevel)))
            let speed: Double = (phase == .executing || phase == .thinking) ? 2.2 : (isSpeaking ? 1.8 : 0.75)
            let angle = Angle(degrees: (t * 75.0 * speed).truncatingRemainder(dividingBy: 360.0))
            let scale = 1.0 + mic * 0.22 + (isSpeaking ? abs(sin(t * 9.0)) * 0.14 : 0.0)
            let colors: [Color] = {
                switch phase {
                case .listening:
                    return [Color(red: 0.28, green: 0.92, blue: 0.78), Color(red: 0.36, green: 0.64, blue: 1.0), Color(red: 0.74, green: 0.51, blue: 0.95), Color(red: 0.28, green: 0.92, blue: 0.78)]
                case .thinking:
                    return [Color(red: 0.74, green: 0.51, blue: 0.95), Color(red: 0.96, green: 0.68, blue: 0.92), Color(red: 0.42, green: 0.62, blue: 1.0), Color(red: 0.74, green: 0.51, blue: 0.95)]
                case .executing:
                    return [Color(red: 1.0, green: 0.68, blue: 0.34), Color(red: 1.0, green: 0.40, blue: 0.47), Color(red: 0.74, green: 0.51, blue: 0.95), Color(red: 1.0, green: 0.68, blue: 0.34)]
                case .speaking:
                    return [Color(red: 0.29, green: 0.87, blue: 0.95), Color(red: 0.62, green: 0.52, blue: 1.0), Color(red: 1.0, green: 0.52, blue: 0.78), Color(red: 0.29, green: 0.87, blue: 0.95)]
                case .idle:
                    return [Color(red: 0.74, green: 0.51, blue: 0.95), Color(red: 0.29, green: 0.87, blue: 0.95), Color(red: 1.0, green: 0.40, blue: 0.47), Color(red: 0.74, green: 0.51, blue: 0.95)]
                }
            }()

            ZStack {
                Circle()
                    .fill(AngularGradient(colors: colors, center: .center, angle: angle))
                    .frame(width: 22, height: 22)
                    .blur(radius: 4 + CGFloat(mic * 4))
                    .opacity(phase == .idle ? 0.45 : 0.85)
                Circle()
                    .fill(AngularGradient(colors: colors, center: .center, angle: -angle))
                    .frame(width: 18, height: 18)
                    .overlay(Circle().stroke(Color.white.opacity(0.65), lineWidth: 0.8))
            }
            .scaleEffect(scale)
        }
        .frame(width: 24, height: 24)
        .help("贾维斯实时状态：\(phase.rawValue)")
    }
}
