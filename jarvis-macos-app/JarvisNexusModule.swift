import SwiftUI
import AppKit

// MARK: - Nexus Sovereign Control Plane + Unified J.A.R.V.I.S. Mac Console (Zero WebKit)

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

    // Local 7-Domain Memory Viewer
    @Published var selectedMemoryDomain: String = "preferences"
    @Published var memoryEntries: [(id: String, summary: String)] = []
    @Published var newLocalMemoryText: String = ""

    static let autonomyLevels: [(code: String, title: String, desc: String)] = [
        ("L0", "L0 观察", "只读观测，禁止任何执行"),
        ("L1", "L1 建议", "仅生成计划，不自动落地"),
        ("L2", "L2 确认", "写操作需人工批准（推荐）"),
        ("L3", "L3 契约", "低风险自动，高风险契约拦截"),
        ("L4", "L4 全自治", "全链路自主闭环执行")
    ]

    static let memoryDomains: [(id: String, label: String)] = [
        ("preferences", "偏好"),
        ("contacts", "联系人"),
        ("workflows", "工作流"),
        ("apps", "常用应用"),
        ("facts", "事实"),
        ("goals", "长期目标"),
        ("safety", "安全规则")
    ]

    private init() {
        reloadLocalMemories()
    }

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
        guard var req = authorizedRequest(path: "/api/nexus/autonomy", method: "POST") else { return }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["level": level, "autonomyLevel": level])
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
            status.autonomyLevel = level
            submitNotice = "已将 Nexus 自治等级切换至 \(level)"
        } else {
            submitNotice = "切换自治等级需要 Boss 权限或云端在线"
        }
    }

    func toggleEmergencyStop() async {
        let next = !status.emergencyStopped
        guard var req = authorizedRequest(path: "/api/nexus/emergency-stop", method: "POST") else { return }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["stopped": next, "enabled": next])
        if next {
            await EarthOneAIHubStore.shared.cancelJarvisTask()
        }
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
            status.emergencyStopped = next
            submitNotice = next ? "已触发全局一键急停：所有写操作已冻结" : "已解除全局急停，恢复受控执行"
        } else {
            status.emergencyStopped = next
            submitNotice = next ? "已触发本机急停（云端同步需 Boss 登录）" : "已解除本机急停"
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
            finalReport.cloudRelayStatus = "本地独立模式（无云端中继）"
        }
        ocuReport = finalReport
    }

    func createPairingSession() async {
        pairingStatus = "正在申请 10 分钟加密配对票据…"
        guard var req = authorizedRequest(path: "/api/jarvis/console/pair-session", method: "POST") else { return }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["platform": "darwin"])
        if let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let token = (json["pairToken"] as? String) ?? (json["token"] as? String) ?? JarvisConfig.loadBridgeToken()
            let base = EarthOneAIHubStore.shared.baseURL
            pairingCommand = "curl -fsSL \"\(base)/api/jarvis/console/setup.sh?token=\(token)\" | bash"
            pairingPhoneLink = "\(base)/?jarvis_pair=\(token)"
            pairingExpiresAt = Date().addingTimeInterval(600)
            pairingStatus = "配对票据已生成（10 分钟内有效）"
        } else {
            let localToken = JarvisConfig.loadBridgeToken()
            let base = EarthOneAIHubStore.shared.baseURL
            pairingCommand = "earthone-jarvis://connect?token=\(localToken)&origin=\(base)"
            pairingPhoneLink = "\(base)/?jarvis_pair=\(localToken)"
            pairingExpiresAt = Date().addingTimeInterval(600)
            pairingStatus = "已生成本机令牌配对链接（云端登录态刷新后可自动续签）"
        }
    }

    func reloadLocalMemories() {
        let dir = (NSHomeDirectory() as NSString).appendingPathComponent(".one-jarvis/memory")
        let file = (dir as NSString).appendingPathComponent("\(selectedMemoryDomain).json")
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: file)),
              let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            memoryEntries = []
            return
        }
        memoryEntries = arr.compactMap { row in
            let id = (row["id"] as? String) ?? UUID().uuidString
            let text = (row["content"] as? String) ?? (row["summary"] as? String) ?? (row["value"] as? String) ?? ""
            guard !text.isEmpty else { return nil }
            return (id: id, summary: text)
        }
    }

    func addLocalMemoryEntry() {
        let txt = newLocalMemoryText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !txt.isEmpty else { return }
        let dir = (NSHomeDirectory() as NSString).appendingPathComponent(".one-jarvis/memory")
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let file = (dir as NSString).appendingPathComponent("\(selectedMemoryDomain).json")
        var arr: [[String: Any]] = []
        if let data = try? Data(contentsOf: URL(fileURLWithPath: file)),
           let existing = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
            arr = existing
        }
        arr.insert(["id": UUID().uuidString, "content": txt, "createdAt": ISO8601DateFormatter().string(from: Date())], at: 0)
        if let out = try? JSONSerialization.data(withJSONObject: arr, options: [.prettyPrinted]) {
            try? out.write(to: URL(fileURLWithPath: file))
        }
        newLocalMemoryText = ""
        reloadLocalMemories()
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

// MARK: - Unified Flagship J.A.R.V.I.S. Console View (Mac Console + Durable Tasks + Nexus + Memory)

enum JarvisConsoleSubTab: String, CaseIterable, Identifiable {
    case console = "console"
    case tasks = "tasks"
    case nexus = "nexus"
    case memory = "memory"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .console: return "自主控机台"
        case .tasks: return "持久任务队列"
        case .nexus: return "Nexus 主权工厂"
        case .memory: return "记忆 · 配对 · 遥测"
        }
    }
    var icon: String {
        switch self {
        case .console: return "cpu"
        case .tasks: return "checklist"
        case .nexus: return "shield.lefthalf.filled"
        case .memory: return "brain.head.profile"
        }
    }
}

struct JarvisUnifiedConsoleView: View {
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject var state: JarvisAppState
    @ObservedObject private var nexus = JarvisNexusStore.shared
    @ObservedObject private var skydive = SkydiveLiveTelemetry.shared
    @ObservedObject private var wake = JarvisAlwaysOnWakeEngine.shared
    let palette: EarthOnePalette

    var body: some View {
        VStack(spacing: 0) {
            // Top Sub-Navigation & Emergency Stop Banner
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
                .padding(.horizontal, 20)
                .padding(.vertical, 9)
                .background(Color.red)
            }

            HStack(spacing: 12) {
                HStack(spacing: 6) {
                    ForEach(JarvisConsoleSubTab.allCases) { tab in
                        let active = nexus.activeSubTab == tab
                        Button {
                            withAnimation(.easeOut(duration: 0.14)) { nexus.activeSubTab = tab }
                            if tab == .nexus { Task { await nexus.fetchNexusStatusAndTraces() } }
                            if tab == .tasks { Task { await hub.fetchJarvisTasks() } }
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: tab.icon).font(.system(size: 11.5))
                                Text(tab.label).font(.system(size: 12.5, weight: active ? .semibold : .regular))
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(active ? palette.inkButton : palette.surfaceElevated, in: Capsule())
                            .foregroundStyle(active ? palette.inkButtonText : palette.primaryText)
                            .overlay(Capsule().stroke(palette.border, lineWidth: active ? 0 : 0.8))
                        }
                        .buttonStyle(.plain)
                    }
                }

                Spacer()

                // Quick Live Status & One-Button Emergency Stop
                HStack(spacing: 8) {
                    HStack(spacing: 5) {
                        Circle().fill(state.cloudConnected ? Color.green : Color.orange).frame(width: 7, height: 7)
                        Text(state.cloudConnected ? "云端已连" : "本机自主")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(palette.secondaryText)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(palette.surfaceElevated, in: Capsule())

                    Button {
                        Task { await nexus.toggleEmergencyStop() }
                    } label: {
                        Label(nexus.status.emergencyStopped ? "解除急停" : "一键急停", systemImage: "stop.circle.fill")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 11)
                            .padding(.vertical, 5.5)
                            .background(nexus.status.emergencyStopped ? Color.orange : Color.red.opacity(0.88), in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 28)
            .padding(.vertical, 12)
            .background(palette.canvas)

            Divider().overlay(palette.border.opacity(0.75))

            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    switch nexus.activeSubTab {
                    case .console:
                        consoleMainPanel
                    case .tasks:
                        durableTasksPanel
                    case .nexus:
                        nexusControlPanel
                    case .memory:
                        memoryPairingPanel
                    }
                }
                .padding(.horizontal, 32)
                .padding(.vertical, 22)
                .frame(maxWidth: 960, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
        }
        .background(palette.canvas)
        .task {
            await hub.fetchJarvisTasks()
            await nexus.fetchNexusStatusAndTraces()
        }
    }

    // MARK: - 1. Autonomous Mac Console Panel

    private var consoleMainPanel: some View {
        VStack(alignment: .leading, spacing: 16) {
            // Permission & Real OCU Diagnostic Bar
            HStack(spacing: 8) {
                Button(state.hasScreenPerm ? "✓ 屏幕录制已授" : "开启屏幕录制") {
                    state.openScreenRecordingSettings()
                }
                .font(.system(size: 11.5, weight: .medium))
                .padding(.horizontal, 11).padding(.vertical, 6)
                .background(palette.surfaceElevated, in: Capsule())
                .overlay(Capsule().stroke(state.hasScreenPerm ? Color.green.opacity(0.45) : Color.orange.opacity(0.6), lineWidth: 1))
                .buttonStyle(.plain)

                Button(state.hasAxPerm ? "✓ 辅助功能已授" : "开启辅助功能") {
                    state.openAccessibilitySettings()
                }
                .font(.system(size: 11.5, weight: .medium))
                .padding(.horizontal, 11).padding(.vertical, 6)
                .background(palette.surfaceElevated, in: Capsule())
                .overlay(Capsule().stroke(state.hasAxPerm ? Color.green.opacity(0.45) : Color.orange.opacity(0.6), lineWidth: 1))
                .buttonStyle(.plain)

                Button {
                    Task { await nexus.runOCUDiagnostics() }
                } label: {
                    HStack(spacing: 5) {
                        if nexus.isRunningOCU { ProgressView().controlSize(.mini) }
                        Image(systemName: "checkmark.shield")
                        Text("验证真实 OCU 链路")
                    }
                    .font(.system(size: 11.5, weight: .medium))
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(palette.surfaceElevated, in: Capsule())
                    .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                }
                .buttonStyle(.plain)

                Spacer()

                Picker("速度", selection: $hub.jarvisSpeedMode) {
                    ForEach(JarvisSpeedMode.allCases) { m in Text(m.label).tag(m) }
                }
                .pickerStyle(.segmented)
                .frame(width: 175)
            }

            // OCU Diagnostic Receipt Card
            if let rep = nexus.ocuReport {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Image(systemName: rep.ok ? "checkmark.seal.fill" : "exclamationmark.triangle.fill")
                            .foregroundStyle(rep.ok ? Color.green : Color.orange)
                        Text("OCU 实机诊断回执 · \(rep.checkedAt)")
                            .font(.system(size: 12.5, weight: .semibold))
                        Spacer()
                        Text(rep.cloudRelayStatus)
                            .font(.system(size: 11))
                            .foregroundStyle(palette.secondaryText)
                    }
                    Text(rep.summary).font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                    if !rep.sampleApps.isEmpty {
                        Text("已识别运行中应用（\(rep.runningAppCount)）：\(rep.sampleApps.joined(separator: "、"))")
                            .font(.system(size: 11))
                            .foregroundStyle(palette.secondaryText)
                    }
                }
                .padding(12)
                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(rep.ok ? Color.green.opacity(0.35) : Color.orange.opacity(0.45), lineWidth: 1))
            }

            // One-Sentence Autonomous Goal Input
            HStack(spacing: 10) {
                Image(systemName: "terminal.fill")
                    .font(.system(size: 13))
                    .foregroundStyle(palette.accent)
                TextField("输入一句话让贾维斯接管整台 Mac（例：打开微信给老婆发消息 / 检查内存与缓存 / 看看我屏幕）", text: $hub.jarvisGoalInput)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13.5))
                    .foregroundStyle(palette.primaryText)
                    .onSubmit { hub.startJarvisGoal() }

                if hub.jarvisIsRunning {
                    Button("停止") { Task { await hub.cancelJarvisTask() } }
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 16).padding(.vertical, 8)
                        .background(Color.red, in: Capsule())
                        .buttonStyle(.plain)
                } else {
                    Button { hub.startJarvisGoal() } label: {
                        HStack(spacing: 4) { Text("执行"); Image(systemName: "arrow.right") }
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(palette.inkButtonText)
                            .padding(.horizontal, 16).padding(.vertical, 8)
                            .background(palette.inkButton, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(hub.jarvisGoalInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || nexus.status.emergencyStopped)
                }
            }
            .padding(.leading, 16).padding(.trailing, 8).padding(.vertical, 8)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(palette.border, lineWidth: 1))

            // Quick Presets
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(EarthOneQuickCommand.presets) { preset in
                        Button {
                            hub.startJarvisGoal(preset.cmd)
                        } label: {
                            Label(preset.labelZH, systemImage: preset.icon)
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(palette.primaryText)
                                .padding(.horizontal, 11).padding(.vertical, 6)
                                .background(palette.surfaceElevated, in: Capsule())
                                .overlay(Capsule().stroke(palette.border, lineWidth: 0.8))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // High-Risk Confirm Banner
            if let confirmText = hub.jarvisPendingConfirmText {
                HStack(spacing: 12) {
                    Image(systemName: "exclamationmark.shield.fill").foregroundStyle(.orange).font(.system(size: 18))
                    VStack(alignment: .leading, spacing: 2) {
                        Text("高风险操作等待确认").font(.system(size: 12.5, weight: .bold))
                        Text(confirmText).font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                    }
                    Spacer()
                    Button("批准并继续") { Task { await hub.confirmJarvisAction(approved: true) } }
                        .buttonStyle(.borderedProminent)
                    Button("拒绝拦截") { Task { await hub.confirmJarvisAction(approved: false) } }
                        .buttonStyle(.bordered)
                }
                .padding(14)
                .background(Color.orange.opacity(0.10), in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.orange.opacity(0.45), lineWidth: 1))
            }

            // Human Takeover Resume Banner
            if let takeover = hub.jarvisTakeoverMessage {
                HStack(spacing: 12) {
                    Image(systemName: "person.fill.checkmark").foregroundStyle(palette.accent).font(.system(size: 18))
                    VStack(alignment: .leading, spacing: 2) {
                        Text("人工接管检查点").font(.system(size: 12.5, weight: .bold))
                        Text(takeover).font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                    }
                    Spacer()
                    if let tid = hub.jarvisActiveTaskId {
                        Button("我已处理完毕，恢复执行") {
                            Task { await hub.resumeJarvisTask(taskId: tid) }
                        }
                        .buttonStyle(.borderedProminent)
                    }
                }
                .padding(14)
                .background(palette.accent.opacity(0.10), in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.accent.opacity(0.45), lineWidth: 1))
            }

            // Mid-Flight Steer Bar (while running)
            if hub.jarvisIsRunning, hub.jarvisActiveTaskId != nil {
                HStack(spacing: 8) {
                    Image(systemName: "arrow.triangle.turn.up.right.circle.fill").foregroundStyle(palette.accent)
                    TextField("执行中实时纠偏（例：改点第二个结果 / 先别发送）…", text: $hub.jarvisSteerInput)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12.5))
                        .onSubmit { Task { await hub.steerJarvisTask() } }
                    Button("实时注入") { Task { await hub.steerJarvisTask() } }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.accent.opacity(0.35), lineWidth: 1))
            }

            // Live ScreenCaptureKit Preview + Skydive Telemetry
            HStack(alignment: .top, spacing: 14) {
                ZStack {
                    RoundedRectangle(cornerRadius: 14)
                        .fill(palette.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
                        .frame(height: 230)
                    if let img = state.previewImage {
                        Image(nsImage: img)
                            .resizable()
                            .aspectRatio(contentMode: .fit)
                            .frame(height: 214)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                    } else {
                        VStack(spacing: 8) {
                            Image(systemName: "display").font(.system(size: 24, weight: .light)).foregroundStyle(palette.secondaryText)
                            Text("点击刷新开启 ScreenCaptureKit 实时画面").font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                            Button("启动屏幕视觉流") { state.restartLiveEyes() }
                                .buttonStyle(.bordered).controlSize(.small)
                        }
                    }
                }
                .overlay(alignment: .topLeading) {
                    Text(state.screenActive ? "LIVE · \(state.frameCount) 帧 · AX 拦截 \(skydive.guardrailBlockedCount)" : "视觉待命")
                        .font(.system(size: 10.5, weight: .medium))
                        .padding(.horizontal, 9).padding(.vertical, 4)
                        .background(palette.surface.opacity(0.92), in: Capsule())
                        .padding(10)
                }

                // Live Step Timeline
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("执行时间线").font(.system(size: 12.5, weight: .semibold))
                        Spacer()
                        Text(hub.jarvisStatusLine).font(.system(size: 11)).foregroundStyle(palette.secondaryText).lineLimit(1)
                    }
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 6) {
                            if hub.jarvisEvents.isEmpty {
                                Text("等待指令… 在上方输入一句话，或直接喊「贾维斯」。")
                                    .font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                            } else {
                                ForEach(hub.jarvisEvents.reversed()) { ev in
                                    VStack(alignment: .leading, spacing: 2) {
                                        HStack {
                                            Text(ev.title).font(.system(size: 11.5, weight: .semibold)).foregroundStyle(palette.primaryText)
                                            Spacer()
                                            Text(ev.timestamp).font(.system(size: 10, design: .monospaced)).foregroundStyle(palette.secondaryText)
                                        }
                                        if !ev.detail.isEmpty {
                                            Text(ev.detail).font(.system(size: 11)).foregroundStyle(palette.secondaryText).lineLimit(3)
                                        }
                                    }
                                    .padding(8)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
                                }
                            }
                        }
                    }
                    .frame(height: 192)
                }
                .padding(12)
                .frame(width: 340)
                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
            }
        }
    }

    // MARK: - 2. Durable Tasks Queue Panel

    private var durableTasksPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("持久任务队列（Durable Tasks）").font(.system(size: 16, weight: .bold))
                    Text("支持跨断线恢复、高风险人工审批、人工接管继续与实时中止").font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                }
                Spacer()
                Button("刷新列表") { Task { await hub.fetchJarvisTasks() } }
                    .buttonStyle(.bordered)
            }

            if hub.jarvisTasks.isEmpty {
                Text("暂无云端持久任务记录。执行自主控机任务后将自动同步到这里。")
                    .font(.system(size: 12.5)).foregroundStyle(palette.secondaryText)
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            } else {
                ForEach(hub.jarvisTasks) { t in
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) {
                            Text(t.status.uppercased())
                                .font(.system(size: 10, weight: .bold, design: .monospaced))
                                .padding(.horizontal, 7).padding(.vertical, 3)
                                .background(statusColor(t.status).opacity(0.16), in: Capsule())
                                .foregroundStyle(statusColor(t.status))
                            Text(t.goal).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(palette.primaryText)
                            Spacer()
                            if !t.updatedAt.isEmpty {
                                Text(t.updatedAt).font(.system(size: 11, design: .monospaced)).foregroundStyle(palette.secondaryText)
                            }
                        }
                        if !t.summary.isEmpty {
                            Text(t.summary).font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                        }
                        HStack(spacing: 8) {
                            if t.status.contains("confirm") || t.status.contains("awaiting") {
                                Button("批准继续") { Task { await hub.confirmJarvisAction(taskId: t.id, approved: true) } }
                                    .buttonStyle(.borderedProminent).controlSize(.small)
                                Button("拒绝") { Task { await hub.confirmJarvisAction(taskId: t.id, approved: false) } }
                                    .buttonStyle(.bordered).controlSize(.small)
                            }
                            if t.status.contains("takeover") || t.status.contains("paused") {
                                Button("恢复执行") { Task { await hub.resumeJarvisTask(taskId: t.id) } }
                                    .buttonStyle(.borderedProminent).controlSize(.small)
                            }
                            if t.status == "running" || t.status.contains("awaiting") || t.status.contains("paused") {
                                Button("中止任务") { Task { await hub.cancelJarvisTask(taskId: t.id) } }
                                    .buttonStyle(.bordered).foregroundStyle(.red).controlSize(.small)
                            }
                        }
                    }
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 0.8))
                }
            }
        }
    }

    private func statusColor(_ st: String) -> Color {
        let s = st.lowercased()
        if s.contains("complete") || s.contains("done") { return .green }
        if s.contains("confirm") || s.contains("takeover") || s.contains("pause") { return .orange }
        if s.contains("fail") || s.contains("error") || s.contains("cancel") { return .red }
        return .blue
    }

    // MARK: - 3. Nexus Sovereign Control Plane Panel

    private var nexusControlPanel: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Nexus 零信任主权工厂 · \(nexus.status.version)").font(.system(size: 16, weight: .bold))
                    Text("6 阶段净污精炼（防注入 / 信任锚定 / Prompt DNA / 异家议会 / 契约铸造 / HMAC 封签）")
                        .font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                }
                Spacer()
                Button(nexus.isLoadingNexus ? "同步中…" : "刷新状态") {
                    Task { await nexus.fetchNexusStatusAndTraces() }
                }
                .buttonStyle(.bordered)
            }

            // 4-KPI Strip
            HStack(spacing: 10) {
                kpiCard(title: "总处理信封", value: "\(nexus.status.totalEnvelopes)", color: palette.accent)
                kpiCard(title: "注入拦截", value: "\(nexus.status.injectionsDetected)", color: .orange)
                kpiCard(title: "工厂拒签", value: "\(nexus.status.rejectedAtFactory)", color: .red)
                kpiCard(title: "已验执行", value: "\(nexus.status.verifiedExecutions)", color: .green)
            }

            // L0-L4 Autonomy Dial
            VStack(alignment: .leading, spacing: 8) {
                Text("自治度等级旋钮（当前：\(nexus.status.autonomyLevel)）").font(.system(size: 13, weight: .semibold))
                HStack(spacing: 8) {
                    ForEach(JarvisNexusStore.autonomyLevels, id: \.code) { lv in
                        let selected = nexus.status.autonomyLevel == lv.code
                        Button {
                            Task { await nexus.setAutonomyLevel(lv.code) }
                        } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(lv.title).font(.system(size: 12, weight: .semibold))
                                Text(lv.desc).font(.system(size: 10)).lineLimit(2)
                            }
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(selected ? palette.inkButton : palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10))
                            .foregroundStyle(selected ? palette.inkButtonText : palette.primaryText)
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: selected ? 0 : 0.8))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // Submit to Nexus Refinery
            HStack(spacing: 8) {
                TextField("向 Nexus 精炼工厂提交零信任指令进行 6 阶段审计裁决…", text: $nexus.submitInput)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { Task { await nexus.submitNexusEnvelope() } }
                Button(nexus.isSubmitting ? "精炼中…" : "提交审计") {
                    Task { await nexus.submitNexusEnvelope() }
                }
                .buttonStyle(.borderedProminent)
                .disabled(nexus.isSubmitting || nexus.submitInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            if !nexus.submitNotice.isEmpty {
                Text(nexus.submitNotice).font(.system(size: 12)).foregroundStyle(palette.accent)
            }

            // 6-Stage Refinery Audit Trace Replay
            VStack(alignment: .leading, spacing: 8) {
                Text("精炼审计轨迹回放（最新 12 条）").font(.system(size: 13.5, weight: .semibold))
                if nexus.traces.isEmpty {
                    Text("暂无 Nexus 审计轨迹（登录后或提交指令后将自动展示 6 阶段精炼封签）。")
                        .font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10))
                } else {
                    ForEach(nexus.traces) { tr in
                        let expanded = nexus.expandedTraceIds.contains(tr.id)
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 8) {
                                Text(tr.grade)
                                    .font(.system(size: 11, weight: .bold, design: .monospaced))
                                    .padding(.horizontal, 8).padding(.vertical, 3)
                                    .background((tr.grade == "REJECT" ? Color.red : Color.green).opacity(0.16), in: Capsule())
                                    .foregroundStyle(tr.grade == "REJECT" ? .red : .green)
                                Text(tr.input).font(.system(size: 12.5, weight: .medium)).lineLimit(1)
                                Spacer()
                                if tr.injectionDetected {
                                    Text("⚠ 注入拦截").font(.system(size: 10.5, weight: .semibold)).foregroundStyle(.red)
                                }
                                Text("\(tr.verdict) · \(tr.qualityScore)分").font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                                Button(expanded ? "收起" : "详情") {
                                    if expanded { nexus.expandedTraceIds.remove(tr.id) } else { nexus.expandedTraceIds.insert(tr.id) }
                                }
                                .buttonStyle(.plain).font(.system(size: 11)).foregroundStyle(palette.accent)
                            }
                            if expanded && !tr.stages.isEmpty {
                                ForEach(tr.stages) { st in
                                    HStack(spacing: 6) {
                                        Circle().fill(st.status == "reject" ? Color.red : Color.green).frame(width: 6, height: 6)
                                        Text(st.stage).font(.system(size: 11, weight: .semibold))
                                        Text(st.detail).font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                                    }
                                    .padding(.leading, 8)
                                }
                            }
                        }
                        .padding(11)
                        .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 0.8))
                    }
                }
            }
        }
    }

    private func kpiCard(title: String, value: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.system(size: 11)).foregroundStyle(palette.secondaryText)
            Text(value).font(.system(size: 22, weight: .bold, design: .rounded)).foregroundStyle(color)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 0.8))
    }

    // MARK: - 4. 7-Domain Local Memory + Mac Pairing + Telemetry

    private var memoryPairingPanel: some View {
        VStack(alignment: .leading, spacing: 18) {
            // Pairing Ticket
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Label("Mac 配对票据与手机遥控连接", systemImage: "link.badge.plus")
                        .font(.system(size: 14, weight: .semibold))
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
                    .padding(8).background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
                }
                if !nexus.pairingPhoneLink.isEmpty {
                    HStack {
                        Text("手机遥控链接：\(nexus.pairingPhoneLink)").font(.system(size: 11, design: .monospaced)).lineLimit(1)
                        Spacer()
                        Button("复制链接") {
                            NSPasteboard.general.clearContents()
                            NSPasteboard.general.setString(nexus.pairingPhoneLink, forType: .string)
                        }
                        .buttonStyle(.bordered).controlSize(.mini)
                    }
                    .padding(8).background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
                }
            }
            .padding(14)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 0.8))

            // 7-Domain Local Memory Ledger
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Label("贾维斯本机 7 域长期记忆（~/.one-jarvis/memory/）", systemImage: "brain")
                        .font(.system(size: 14, weight: .semibold))
                    Spacer()
                    Picker("记忆域", selection: $nexus.selectedMemoryDomain) {
                        ForEach(JarvisNexusStore.memoryDomains, id: \.id) { d in Text(d.label).tag(d.id) }
                    }
                    .frame(width: 130)
                    .onChange(of: nexus.selectedMemoryDomain) { _, _ in nexus.reloadLocalMemories() }
                }
                HStack(spacing: 8) {
                    TextField("写入一条贾维斯本机记忆（例：微信联系人别名、常用工作流）…", text: $nexus.newLocalMemoryText)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit { nexus.addLocalMemoryEntry() }
                    Button("保存记忆") { nexus.addLocalMemoryEntry() }.buttonStyle(.borderedProminent)
                }
                if nexus.memoryEntries.isEmpty {
                    Text("当前记忆域暂无条目。").font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                } else {
                    ForEach(nexus.memoryEntries.prefix(15), id: \.id) { item in
                        Text("• \(item.summary)").font(.system(size: 12)).foregroundStyle(palette.primaryText)
                            .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                            .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
                    }
                }
            }
            .padding(14)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 0.8))

            // Always-On Wake & Local Telemetry
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Label("随时喊「贾维斯」常驻语音唤醒", systemImage: "waveform")
                        .font(.system(size: 14, weight: .semibold))
                    Spacer()
                    Toggle("", isOn: Binding(
                        get: { wake.isEnabled },
                        set: { on in if on { wake.startAlwaysOn() } else { wake.stopAlwaysOn() } }
                    ))
                    .labelsHidden()
                }
                Text("状态：\(wake.wakeState.rawValue) · Skydive 安全护栏拦截：\(skydive.guardrailBlockedCount) 次 · 支持一气呵成指令（如「贾维斯，打开实时翻译」或「贾维斯，帮我检查电脑内存」）。")
                    .font(.system(size: 12)).foregroundStyle(palette.secondaryText)
            }
            .padding(14)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.border, lineWidth: 0.8))
        }
    }
}
