import SwiftUI
import AppKit
import ONEJarvisCore

@MainActor
public final class MainWindowViewModel: ObservableObject {
    @Published public var newMemoryDomain: MemoryDomain = .preference
    @Published public var newMemoryKey: String = ""
    @Published public var newMemoryValue: String = ""
    @Published public var appSearchText: String = ""
    @Published public var memoryNotice: String = ""
    public init() {}
}

/// Premium native macOS desktop interface for ONE JARVIS Phase 2:
/// - Explicit 6-state ONE AI Gateway operational badge (never hides local fallback as cloud!)
/// - Always-visible red Emergency Stop button (⌘.) + P7 High-Risk Confirmation Banner
/// - Dynamic Steering input, Task Queue badge, VAD Voice indicator, and 14-Scenario Evaluation Runner
public struct MainWindow: View {
    @ObservedObject var runtime: AgentRuntime
    @ObservedObject var permissions: PermissionManager
    @ObservedObject var connection: ConnectionManager
    @ObservedObject var voice: VoiceInteractionService
    @ObservedObject var vm: MainWindowViewModel

    @MainActor
    public init(runtime: AgentRuntime, vm: MainWindowViewModel) {
        self.runtime = runtime
        self.permissions = runtime.permissions
        self.connection = runtime.connection
        self.voice = runtime.voice
        self.vm = vm
    }

    public var body: some View {
        NavigationSplitView {
            sidebar
        } detail: {
            VStack(spacing: 0) {
                // P7 High-Risk Action Confirmation Gate Banner (visible across all tabs!)
                if let pending = runtime.pendingConfirmation {
                    HStack(spacing: 12) {
                        Image(systemName: "exclamationmark.shield.fill")
                            .font(.system(size: 18))
                            .foregroundStyle(.orange)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Confirmation Required • \(pending.riskLevel.rawValue)")
                                .font(.system(size: 12.5, weight: .bold))
                            Text("\(pending.summary) — \(pending.detail)")
                                .font(.system(size: 11.5))
                                .foregroundStyle(.secondary)
                                .lineLimit(2)
                        }
                        Spacer()
                        Button("Approve") { runtime.resolveConfirmation(approved: true) }
                            .buttonStyle(.borderedProminent)
                            .tint(.orange)
                        Button("Reject", role: .cancel) { runtime.resolveConfirmation(approved: false) }
                            .buttonStyle(.bordered)
                    }
                    .padding(.horizontal, 18)
                    .padding(.vertical, 10)
                    .background(Color.orange.opacity(0.14))
                    Divider()
                }

                detailContent
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color(nsColor: .windowBackgroundColor))
            }
        }
        .navigationSplitViewStyle(.balanced)
        .frame(minWidth: 1020, minHeight: 660)
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                gatewayStatusPill

                Button {
                    if voice.isListening { voice.stopListening() } else { voice.startListening() }
                } label: {
                    Label(voice.isListening ? (voice.voiceActivityDetected ? "Voice Active" : "Listening") : "Voice", systemImage: voice.isListening ? "waveform.circle.fill" : "mic.fill")
                }
                .tint(voice.isListening ? .purple : .accentColor)

                if let active = runtime.activeTask, active.state.isActive || active.state == .paused {
                    if active.state == .paused {
                        Button { runtime.resumeTask(id: active.id) } label: {
                            Label("Resume", systemImage: "play.fill")
                        }
                    } else {
                        Button { runtime.pauseActiveTask() } label: {
                            Label("Pause", systemImage: "pause.fill")
                        }
                    }

                    Button { runtime.triggerUserTakeover() } label: {
                        Label("Takeover", systemImage: "hand.raised.fill")
                    }
                    .tint(.orange)
                }

                // P7 Always-visible Emergency Stop
                Button(role: .destructive) {
                    runtime.stopActiveTaskImmediately()
                } label: {
                    Label("Emergency Stop", systemImage: "octagon.fill")
                }
                .tint(.red)
                .help("Immediately halt all autonomous actions (⌘.)")
            }
        }
    }

    // MARK: - Sidebar

    private var sidebar: some View {
        List(JarvisSidebarSection.allCases, selection: $runtime.selectedSection) { section in
            NavigationLink(value: section) {
                HStack(spacing: 10) {
                    Image(systemName: section.symbol)
                        .font(.system(size: 14, weight: .medium))
                        .frame(width: 20)
                        .foregroundStyle(section == runtime.selectedSection ? Color.accentColor : Color.secondary)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(section.rawValue)
                            .font(.system(size: 13, weight: .medium))
                        Text(section.subtitle)
                            .font(.system(size: 10.5))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
                .padding(.vertical, 3)
            }
        }
        .listStyle(.sidebar)
        .navigationSplitViewColumnWidth(min: 220, ideal: 240, max: 275)
        .safeAreaInset(edge: .bottom) {
            VStack(alignment: .leading, spacing: 6) {
                Divider()
                HStack(spacing: 8) {
                    Circle()
                        .fill(gatewayColor(connection.gatewayState))
                        .frame(width: 8, height: 8)
                    Text(connection.gatewayState.rawValue)
                        .font(.system(size: 11.5, weight: .semibold))
                    Spacer()
                    if !runtime.queuedTaskIds.isEmpty {
                        Text("Queue: \(runtime.queuedTaskIds.count)")
                            .font(.system(size: 10.5, weight: .semibold))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color.accentColor.opacity(0.18), in: Capsule())
                    }
                }
                Text("Route: \(connection.lastModelRouteUsed)")
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                Text(runtime.statusBanner)
                    .font(.system(size: 10.5))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
            .padding(12)
            .background(.ultraThinMaterial)
        }
    }

    private var gatewayStatusPill: some View {
        HStack(spacing: 6) {
            Circle()
                .fill(gatewayColor(connection.gatewayState))
                .frame(width: 7, height: 7)
            Text(connection.gatewayState == .gatewayConnected
                 ? "Gateway Connected (\(connection.lastLatencyMs)ms)"
                 : connection.gatewayState.rawValue)
                .font(.system(size: 11.5, weight: .medium))
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .background(.ultraThinMaterial, in: Capsule())
    }

    private func gatewayColor(_ state: GatewayOperationalState) -> Color {
        switch state {
        case .gatewayConnected: return .green
        case .localExecutionMode: return .cyan
        case .modelUnavailable, .requestTimeout: return .orange
        case .gatewayDisconnected, .authenticationFailure: return .red
        }
    }

    // MARK: - Detail Switcher

    @ViewBuilder
    private var detailContent: some View {
        switch runtime.selectedSection {
        case .tasks: tasksWorkspaceView
        case .liveScreen: liveScreenView
        case .applications: applicationsView
        case .history: historyView
        case .memorySkills: memoryAndSkillsView
        case .permissions: permissionsView
        case .diagnostics: diagnosticsView
        case .settings: settingsView
        }
    }

    // MARK: - 1. Native Autonomous Task Workspace

    private var tasksWorkspaceView: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("ONE JARVIS • Autonomous Agent")
                            .font(.system(size: 21, weight: .semibold, design: .rounded))
                        Text("OBSERVE → UNDERSTAND → PLAN → ACT → VERIFY → ADAPT • ONE_AI_ALLOW_PAID=0")
                            .font(.system(size: 11.5))
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    if voice.isListening {
                        HStack(spacing: 6) {
                            Circle()
                                .fill(voice.voiceActivityDetected ? Color.green : Color.purple)
                                .frame(width: 7, height: 7)
                            Text(voice.liveTranscript.isEmpty ? voice.statusLabel : voice.liveTranscript)
                                .font(.system(size: 12, weight: .medium))
                                .lineLimit(1)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Color.purple.opacity(0.14), in: Capsule())
                    }
                }

                // Apple Intelligence Liquid Glass Objective Input Pill with Live State Luminous Orb (P5)
                HStack(spacing: 10) {
                    LuminousJarvisOrb(
                        phase: voice.pipelinePhase,
                        micLevel: voice.micLevel,
                        isSpeaking: voice.isSpeaking
                    )
                    TextField("State any natural-language Mac objective (e.g. Find a file in Finder, summarize a document, or open Safari)…", text: $runtime.taskInput)
                        .textFieldStyle(.plain)
                        .font(.system(size: 14))
                        .onSubmit { runtime.submitObjective(runtime.taskInput) }

                    Button {
                        if voice.isListening { voice.stopListening() } else { voice.startListening() }
                    } label: {
                        Image(systemName: voice.isListening ? "mic.fill" : "mic")
                            .foregroundStyle(voice.isListening ? .purple : .secondary)
                    }
                    .buttonStyle(.plain)

                    Button {
                        runtime.submitObjective(runtime.taskInput)
                    } label: {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.system(size: 22))
                            .foregroundStyle(runtime.taskInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? Color.secondary.opacity(0.4) : Color.accentColor)
                    }
                    .buttonStyle(.plain)
                    .disabled(runtime.taskInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 11)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .stroke(
                            LinearGradient(
                                colors: [
                                    Color(red: 0.74, green: 0.51, blue: 0.95).opacity(0.75),
                                    Color(red: 0.29, green: 0.87, blue: 0.95).opacity(0.65),
                                    Color(red: 1.00, green: 0.40, blue: 0.47).opacity(0.70)
                                ],
                                startPoint: .leading,
                                endPoint: .trailing
                            ),
                            lineWidth: 1.4
                        )
                )

                // Mid-task Live Steering bar (only when a task is active)
                if let active = runtime.activeTask, active.state.isActive {
                    HStack(spacing: 8) {
                        Image(systemName: "arrow.triangle.branch")
                            .foregroundStyle(.cyan)
                        TextField("Change objective mid-task (replan dynamically)…", text: $runtime.steerInput)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 12.5))
                            .onSubmit { runtime.steerActiveTask(newObjective: runtime.steerInput) }
                        Button("Steer / Replan") {
                            runtime.steerActiveTask(newObjective: runtime.steerInput)
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        .disabled(runtime.steerInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        quickObjectiveChip("Open System Settings and observe the window")
                        quickObjectiveChip("Find README.md in Finder")
                        quickObjectiveChip("Search for Apple ScreenCaptureKit in a browser")
                        quickObjectiveChip("Find an 8K video on YouTube and play it fullscreen.")
                    }
                }
            }
            .padding(20)

            Divider()

            if let task = runtime.activeTask {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        HStack(alignment: .center, spacing: 12) {
                            VStack(alignment: .leading, spacing: 4) {
                                HStack(spacing: 8) {
                                    stateBadge(task.state)
                                    Text(task.executionMode.rawValue)
                                        .font(.system(size: 10.5, weight: .semibold))
                                        .padding(.horizontal, 7)
                                        .padding(.vertical, 2)
                                        .background(gatewayColor(task.executionMode).opacity(0.16), in: Capsule())
                                        .foregroundStyle(gatewayColor(task.executionMode))
                                    if task.failureCategory != .none {
                                        Text("Failure: \(task.failureCategory.rawValue)")
                                            .font(.system(size: 10.5, weight: .semibold))
                                            .padding(.horizontal, 7)
                                            .padding(.vertical, 2)
                                            .background(Color.red.opacity(0.14), in: Capsule())
                                            .foregroundStyle(.red)
                                    }
                                    if task.interruptedByRestart {
                                        Text("Restored after restart")
                                            .font(.system(size: 10.5, weight: .semibold))
                                            .padding(.horizontal, 7)
                                            .padding(.vertical, 2)
                                            .background(Color.orange.opacity(0.18), in: Capsule())
                                            .foregroundStyle(.orange)
                                    }
                                }
                                Text(task.goal)
                                    .font(.system(size: 16, weight: .semibold))
                                Text("Model Route: \(task.modelRouteUsed)")
                                    .font(.system(size: 11, design: .monospaced))
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            HStack(spacing: 8) {
                                if task.state == .paused || task.state == .waitingUserTakeover {
                                    Button("Resume") { runtime.resumeTask(id: task.id) }
                                        .buttonStyle(.borderedProminent)
                                } else if task.state.isActive {
                                    Button("Pause") { runtime.pauseActiveTask() }
                                        .buttonStyle(.bordered)
                                    Button("Takeover") { runtime.triggerUserTakeover() }
                                        .buttonStyle(.bordered)
                                        .tint(.orange)
                                    Button("Stop", role: .destructive) { runtime.stopActiveTaskImmediately() }
                                        .buttonStyle(.borderedProminent)
                                        .tint(.red)
                                }
                            }
                        }
                        .padding(16)
                        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 12, style: .continuous))

                        if !task.finalOutput.isEmpty {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("Agent Output")
                                    .font(.system(size: 12.5, weight: .semibold))
                                    .foregroundStyle(.secondary)
                                Text(task.finalOutput)
                                    .font(.system(size: 13))
                                    .textSelection(.enabled)
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.accentColor.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
                        }

                        VStack(alignment: .leading, spacing: 10) {
                            Text("Structured Plan (\(task.steps.filter(\.completed).count)/\(task.steps.count))")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(.secondary)

                            ForEach(Array(task.steps.enumerated()), id: \.element.id) { idx, step in
                                HStack(alignment: .top, spacing: 10) {
                                    Image(systemName: stepIcon(step: step, isCurrent: idx == task.currentStepIndex && task.state == .running))
                                        .foregroundStyle(stepColor(step: step, isCurrent: idx == task.currentStepIndex && task.state == .running))
                                        .frame(width: 18)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("\(idx + 1). \(step.title)")
                                            .font(.system(size: 13, weight: .medium))
                                        if !step.resultSummary.isEmpty {
                                            Text(step.resultSummary)
                                                .font(.system(size: 11.5))
                                                .foregroundStyle(.secondary)
                                        }
                                    }
                                    Spacer()
                                    Text(step.kind.rawValue)
                                        .font(.system(size: 10.5, design: .monospaced))
                                        .foregroundStyle(.tertiary)
                                }
                                .padding(10)
                                .background(Color(nsColor: .controlBackgroundColor).opacity(0.65), in: RoundedRectangle(cornerRadius: 9))
                            }
                        }

                        if let v = task.verification {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Label(v.verified ? "Final Outcome Verified" : "Final Outcome NOT Verified", systemImage: v.verified ? "checkmark.seal.fill" : "xmark.octagon.fill")
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(v.verified ? .green : .red)
                                    Spacer()
                                    Text("Confidence \(Int(v.confidence * 100))% • AX=\(v.axElementCount)")
                                        .font(.system(size: 11.5, weight: .medium))
                                        .foregroundStyle(.secondary)
                                }
                                Text(v.notes)
                                    .font(.system(size: 12))
                                    .foregroundStyle(.secondary)
                            }
                            .padding(14)
                            .background((v.verified ? Color.green : Color.red).opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
                        }

                        VStack(alignment: .leading, spacing: 6) {
                            Text("Closed-Loop Execution Trace")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(.secondary)
                            ForEach(Array(task.logs.suffix(22).enumerated()), id: \.offset) { _, line in
                                Text(line)
                                    .font(.system(size: 11.5, design: .monospaced))
                                    .foregroundStyle(.secondary)
                                    .textSelection(.enabled)
                            }
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 12))
                    }
                    .padding(20)
                }
            } else {
                ContentUnavailableView(
                    "Ready for Autonomous Execution",
                    systemImage: "sparkles",
                    description: Text("Enter any natural-language Mac objective or press Voice to begin.")
                )
            }
        }
    }

    private func quickObjectiveChip(_ text: String) -> some View {
        Button { runtime.submitObjective(text) } label: {
            Text(text)
                .font(.system(size: 11.5, weight: .medium))
                .padding(.horizontal, 11)
                .padding(.vertical, 5)
                .background(Color(nsColor: .controlBackgroundColor), in: Capsule())
                .overlay(Capsule().stroke(Color.primary.opacity(0.1), lineWidth: 0.8))
        }
        .buttonStyle(.plain)
    }

    // MARK: - 2. Live Mac Screen Preview

    private var liveScreenView: some View {
        VStack(spacing: 14) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Live Mac Screen Observation")
                        .font(.system(size: 18, weight: .semibold))
                    Text("Powered by Apple ScreenCaptureKit (excludes ONE JARVIS windows automatically)")
                        .font(.system(size: 12))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button(runtime.screenStreamActive ? "Stop Live Stream" : "Start Live Stream") {
                    runtime.toggleLiveScreenObservation()
                }
                .buttonStyle(.borderedProminent)
                Button("Capture Frame") {
                    Task { _ = await ScreenObservationService.shared.captureSingleFrame() }
                }
                .buttonStyle(.bordered)
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)

            HStack {
                Circle()
                    .fill(runtime.screenStreamActive ? Color.green : Color.secondary)
                    .frame(width: 8, height: 8)
                Text(runtime.screenStatusText)
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
                Spacer()
                if !permissions.isScreenRecordingGranted() {
                    Button("Grant Screen Recording") {
                        permissions.requestCapability(.screenRecording)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                }
            }
            .padding(.horizontal, 20)

            ZStack {
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(Color.black.opacity(0.88))
                if let img = runtime.liveScreenImage {
                    Image(nsImage: img)
                        .resizable()
                        .aspectRatio(contentMode: .fit)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .padding(10)
                } else {
                    VStack(spacing: 10) {
                        Image(systemName: "display").font(.system(size: 38)).foregroundStyle(.secondary)
                        Text("Click \"Start Live Stream\" or \"Capture Frame\" to observe your Mac display")
                            .font(.system(size: 13)).foregroundStyle(.secondary)
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 20)
        }
    }

    // MARK: - 3. Applications & Windows

    private var applicationsView: some View {
        VStack(spacing: 12) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Installed & Running Mac Applications")
                        .font(.system(size: 18, weight: .semibold))
                    Text("\(runtime.discoveredApps.count) discovered • \(runtime.discoveredApps.filter(\.isRunning).count) running • \(runtime.visibleWindows.count) visible windows")
                        .font(.system(size: 12)).foregroundStyle(.secondary)
                }
                Spacer()
                TextField("Filter apps…", text: $vm.appSearchText)
                    .textFieldStyle(.roundedBorder)
                    .frame(width: 210)
                Button("Refresh") { runtime.refreshApplicationsAndWindows() }
                    .buttonStyle(.bordered)
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)

            List {
                Section("Applications") {
                    ForEach(filteredApps) { app in
                        HStack(spacing: 10) {
                            Circle()
                                .fill(app.isActive ? Color.green : (app.isRunning ? Color.cyan : Color.secondary.opacity(0.3)))
                                .frame(width: 8, height: 8)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(app.name).font(.system(size: 13, weight: .medium))
                                Text(app.bundleIdentifier.isEmpty ? app.path : app.bundleIdentifier)
                                    .font(.system(size: 11, design: .monospaced)).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button(app.isRunning ? "Activate" : "Launch") {
                                _ = ApplicationDiscoveryService.shared.launchOrActivate(appName: app.name)
                                runtime.refreshApplicationsAndWindows()
                            }
                            .buttonStyle(.bordered).controlSize(.small)
                        }
                    }
                }

                Section("Visible Desktop Windows") {
                    ForEach(runtime.visibleWindows) { win in
                        HStack {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(win.ownerName).font(.system(size: 13, weight: .medium))
                                Text(win.title.isEmpty ? "(Untitled Window)" : win.title)
                                    .font(.system(size: 11.5)).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Text("\(Int(win.bounds.width))×\(Int(win.bounds.height))")
                                .font(.system(size: 11, design: .monospaced)).foregroundStyle(.tertiary)
                            Button("Focus") {
                                _ = WindowManagementService.shared.focusWindow(ownerName: win.ownerName, titleContains: win.title)
                            }
                            .buttonStyle(.bordered).controlSize(.small)
                        }
                    }
                }
            }
        }
    }

    private var filteredApps: [DiscoveredApplication] {
        let q = vm.appSearchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if q.isEmpty { return runtime.discoveredApps }
        return runtime.discoveredApps.filter {
            $0.name.lowercased().contains(q) || $0.bundleIdentifier.lowercased().contains(q)
        }
    }

    // MARK: - 4. Persistent Task History

    private var historyView: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Persistent Task History & Queue")
                        .font(.system(size: 18, weight: .semibold))
                    Text("Tasks persist atomically to disk and restore safely across restarts and Gateway interruptions")
                        .font(.system(size: 12)).foregroundStyle(.secondary)
                }
                Spacer()
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)

            List(runtime.tasks) { task in
                HStack(spacing: 12) {
                    stateBadge(task.state)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(task.goal).font(.system(size: 13.5, weight: .medium))
                        Text("\(task.executionMode.rawValue) • Steps \(task.steps.filter(\.completed).count)/\(task.steps.count) • \(task.updatedAt.formatted(date: .omitted, time: .standard))")
                            .font(.system(size: 11.5)).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Inspect") {
                        runtime.activeTaskId = task.id
                        runtime.selectedSection = .tasks
                    }
                    .buttonStyle(.bordered).controlSize(.small)

                    if task.state == .paused || task.state == .waitingNetwork || task.state == .waitingUserTakeover {
                        Button("Resume") {
                            runtime.resumeTask(id: task.id)
                            runtime.selectedSection = .tasks
                        }
                        .buttonStyle(.borderedProminent).controlSize(.small)
                    }
                }
                .padding(.vertical, 4)
            }
        }
    }

    // MARK: - 5. Memory & Skills

    private var memoryAndSkillsView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("Agent Memory & Native Skills")
                    .font(.system(size: 18, weight: .semibold))

                VStack(alignment: .leading, spacing: 10) {
                    Text("Registered Native Skills").font(.system(size: 14, weight: .semibold)).foregroundStyle(.secondary)
                    ForEach(runtime.skills) { skill in
                        HStack(alignment: .top, spacing: 12) {
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 8) {
                                    Text(skill.name).font(.system(size: 13.5, weight: .semibold))
                                    Text(skill.category).font(.system(size: 10.5))
                                        .padding(.horizontal, 7).padding(.vertical, 2)
                                        .background(Color.accentColor.opacity(0.14), in: Capsule())
                                }
                                Text(skill.description).font(.system(size: 12)).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("Run") {
                                runtime.selectedSection = .tasks
                                runtime.submitObjective(skill.examplePrompt)
                            }
                            .buttonStyle(.bordered).controlSize(.small)
                            Toggle("", isOn: Binding(get: { skill.enabled }, set: { runtime.toggleSkill(id: skill.id, enabled: $0) }))
                                .labelsHidden()
                        }
                        .padding(12)
                        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 10))
                    }
                }

                VStack(alignment: .leading, spacing: 10) {
                    Text("7-Domain Local Memory (Credential-Safe)").font(.system(size: 14, weight: .semibold)).foregroundStyle(.secondary)

                    HStack(spacing: 8) {
                        Picker("Domain", selection: $vm.newMemoryDomain) {
                            ForEach(MemoryDomain.allCases) { d in Text(d.rawValue).tag(d) }
                        }
                        .frame(width: 150)
                        TextField("Key", text: $vm.newMemoryKey).textFieldStyle(.roundedBorder).frame(width: 150)
                        TextField("Value (passwords & tokens automatically blocked)", text: $vm.newMemoryValue).textFieldStyle(.roundedBorder)
                        Button("Save") {
                            let ok = runtime.addMemory(domain: vm.newMemoryDomain, key: vm.newMemoryKey, value: vm.newMemoryValue)
                            vm.memoryNotice = ok ? "Saved memory safely" : "Blocked: sensitive secret detected"
                            if ok { vm.newMemoryKey = ""; vm.newMemoryValue = "" }
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(vm.newMemoryKey.isEmpty || vm.newMemoryValue.isEmpty)
                    }

                    if !vm.memoryNotice.isEmpty {
                        Text(vm.memoryNotice).font(.system(size: 11.5))
                            .foregroundStyle(vm.memoryNotice.contains("Blocked") ? .red : .green)
                    }

                    ForEach(runtime.memories) { item in
                        HStack {
                            Text(item.domain.rawValue).font(.system(size: 10.5, weight: .medium))
                                .padding(.horizontal, 7).padding(.vertical, 2)
                                .background(Color.secondary.opacity(0.15), in: Capsule())
                            Text(item.key).font(.system(size: 12.5, weight: .semibold))
                            Text(item.value).font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(1)
                            Spacer()
                            Button(role: .destructive) { runtime.deleteMemory(id: item.id) } label: {
                                Image(systemName: "trash")
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(10)
                        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 8))
                    }
                }
            }
            .padding(20)
        }
    }

    // MARK: - 6. Permissions

    private var permissionsView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("macOS System Permissions").font(.system(size: 18, weight: .semibold))
                        Text("Strictly uses authorized Apple TCC APIs — never bypasses macOS privacy controls")
                            .font(.system(size: 12)).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Re-Check All") { permissions.refreshAll() }.buttonStyle(.bordered)
                }

                ForEach(permissions.statuses) { item in
                    HStack(spacing: 14) {
                        Image(systemName: item.isGranted ? "checkmark.shield.fill" : "exclamationmark.shield.fill")
                            .font(.system(size: 22)).foregroundStyle(item.isGranted ? .green : .orange).frame(width: 28)
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 8) {
                                Text(item.capability.rawValue).font(.system(size: 14, weight: .semibold))
                                Text(item.state.rawValue).font(.system(size: 11, weight: .medium))
                                    .padding(.horizontal, 8).padding(.vertical, 2)
                                    .background((item.isGranted ? Color.green : Color.orange).opacity(0.16), in: Capsule())
                                    .foregroundStyle(item.isGranted ? .green : .orange)
                            }
                            Text(item.capability.purpose).font(.system(size: 12)).foregroundStyle(.secondary)
                            Text(item.detail).font(.system(size: 11)).foregroundStyle(.tertiary)
                        }
                        Spacer()
                        Button(item.isGranted ? "Settings" : "Authorize") {
                            if item.isGranted { permissions.openSystemSettings(for: item.capability) }
                            else { permissions.requestCapability(item.capability) }
                        }
                        .buttonStyle(.bordered)
                    }
                    .padding(14)
                    .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 12))
                }
            }
            .padding(20)
        }
    }

    // MARK: - 7. Gateway Diagnostics & 14-Scenario Phase 2 Evaluation Suite

    private var diagnosticsView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Gateway Diagnostics & 14-Scenario Real Evaluation")
                            .font(.system(size: 18, weight: .semibold))
                        Text("Log file: \(DiagnosticLogger.shared.logPath) (credentials automatically redacted)")
                            .font(.system(size: 11.5, design: .monospaced)).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Verify Gateway & Auth") {
                        Task { _ = await connection.checkGatewayHealth() }
                    }
                    .buttonStyle(.bordered)

                    Button(runtime.isRunningAcceptanceSuite ? "Running 14 Scenarios…" : "Run 14-Scenario Evaluation") {
                        Task { _ = await runtime.runEvaluationSuite() }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(runtime.isRunningAcceptanceSuite)
                }

                // Explicit 6-State Gateway Telemetry Card
                HStack(spacing: 16) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 8) {
                            Text("Operational State:").font(.system(size: 12, weight: .semibold)).foregroundStyle(.secondary)
                            Text(connection.gatewayState.rawValue)
                                .font(.system(size: 12, weight: .bold))
                                .foregroundStyle(gatewayColor(connection.gatewayState))
                        }
                        Text("Endpoint: \(connection.gatewayBaseURL) • Auth: \(connection.bridgeAuthenticated ? "Verified" : "Unverified") • Policy: ONE_AI_ALLOW_PAID=0")
                            .font(.system(size: 12, design: .monospaced))
                        Text("Last Model Route: \(connection.lastModelRouteUsed) • Local Ollama: \(connection.localOllamaModel ?? "Not detected")")
                            .font(.system(size: 11.5)).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Toggle("Simulate Gateway Outage", isOn: Binding(
                        get: { connection.isSimulatedOffline },
                        set: { connection.setSimulatedNetworkDisconnect($0) }
                    ))
                }
                .padding(14)
                .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 12))

                if !runtime.acceptanceResults.isEmpty {
                    let passedCount = runtime.acceptanceResults.filter(\.passed).count
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Evaluation Suite Results (\(passedCount)/\(runtime.acceptanceResults.count) Passed)")
                            .font(.system(size: 14, weight: .semibold))
                        ForEach(runtime.acceptanceResults) { res in
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 10) {
                                    Image(systemName: res.passed ? "checkmark.circle.fill" : "xmark.circle.fill")
                                        .foregroundStyle(res.passed ? .green : .red)
                                    Text("#\(res.id) \(res.name)").font(.system(size: 12.5, weight: .semibold))
                                    Spacer()
                                    Text("\(res.durationMs)ms").font(.system(size: 11, design: .monospaced)).foregroundStyle(.tertiary)
                                }
                                if !res.finalAssertion.isEmpty {
                                    Text("Assertion: \(res.finalAssertion)")
                                        .font(.system(size: 11, weight: .medium)).foregroundStyle(.secondary)
                                }
                                Text(res.detail)
                                    .font(.system(size: 11, design: .monospaced)).foregroundStyle(.tertiary).lineLimit(2)
                            }
                            .padding(9)
                            .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 8))
                        }
                    }
                }

                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("Sanitized Diagnostic Logs").font(.system(size: 14, weight: .semibold))
                        Spacer()
                        Button("Refresh Logs") { runtime.refreshLogs() }.buttonStyle(.bordered).controlSize(.small)
                    }
                    ForEach(runtime.logs.suffix(25).reversed()) { entry in
                        Text("[\(entry.timestamp.formatted(date: .omitted, time: .standard))] [\(entry.level)] [\(entry.category)] \(entry.message)")
                            .font(.system(size: 11, design: .monospaced)).foregroundStyle(.secondary).textSelection(.enabled)
                    }
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 12))
            }
            .padding(20)
        }
        .onAppear { runtime.refreshLogs() }
    }

    // MARK: - 8. Settings

    private var settingsView: some View {
        Form {
            Section("ONE AI Gateway Configuration (ONE_AI_ALLOW_PAID=0)") {
                TextField("Gateway Base URL", text: $connection.gatewayBaseURL)
                HStack(spacing: 8) {
                    Button("Use Production Gateway") {
                        connection.gatewayBaseURL = ConnectionManager.defaultProductionGateway
                        Task { _ = await connection.checkGatewayHealth() }
                    }
                    Button("Use Local Dev Gateway (:3000)") {
                        connection.gatewayBaseURL = ConnectionManager.defaultDevelopmentGateway
                        Task { _ = await connection.checkGatewayHealth() }
                    }
                }
                Picker("Free Model Routing", selection: $connection.preferredModelRoute) {
                    Text("ONE AI Free Auto Router (one-ai)").tag("one-ai")
                    Text("Fast Free Route (deepseek-v3)").tag("deepseek-v3")
                }
                Text("Preserves ONE_AI_ALLOW_PAID=0. No paid model services required. Internal credentials are never bundled.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section("Native Voice Interaction") {
                Toggle("Spoken Voice Progress & Replies", isOn: $voice.voiceRepliesEnabled)
                Toggle("Continuous Microphone Listening", isOn: $voice.continuousModeEnabled)
            }

            Section("Safety Boundaries & Persistence") {
                Text("Irreversible actions (sending messages, deleting files, payments, uploading private data) always pause for explicit user confirmation. Unfinished tasks persist atomically to ~/.one-jarvis/native-tasks and restore safely after restart.")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
        .padding(12)
    }

    // MARK: - Helpers

    private func stateBadge(_ state: TaskLifecycleState) -> some View {
        let color: Color = {
            switch state {
            case .completed: return .green
            case .running, .planning, .verifying: return .cyan
            case .paused, .waitingNetwork, .waitingUserTakeover, .waitingConfirmation: return .orange
            case .failed, .cancelled: return .red
            case .queued: return .secondary
            }
        }()
        return Text(state.displayLabel)
            .font(.system(size: 10.5, weight: .semibold))
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(color.opacity(0.16), in: Capsule())
            .foregroundStyle(color)
    }

    private func stepIcon(step: PlannedStep, isCurrent: Bool) -> String {
        if isCurrent { return "arrow.triangle.2.circlepath.circle.fill" }
        if step.completed { return (step.succeeded == true) ? "checkmark.circle.fill" : "exclamationmark.circle.fill" }
        return "circle"
    }

    private func stepColor(step: PlannedStep, isCurrent: Bool) -> Color {
        if isCurrent { return .cyan }
        if step.completed { return (step.succeeded == true) ? .green : .orange }
        return .secondary
    }
}

/// P5 Native Luminous Visualization connected directly to real agent state (`idle/listening/thinking/executing/speaking`),
/// actual live microphone RMS (`micLevel`), and real speech output (`isSpeaking`).
private struct LuminousJarvisOrb: View {
    let phase: VoicePipelinePhase
    let micLevel: Float
    let isSpeaking: Bool

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            let mic = Double(min(1.0, max(0.0, micLevel)))
            let speed: Double = (phase == .executing || phase == .thinking) ? 2.2 : (isSpeaking ? 1.8 : 0.75)
            let angle = Angle(degrees: (t * 75.0 * speed).truncatingRemainder(dividingBy: 360.0))
            let scale = 1.0 + mic * 0.22 + (isSpeaking ? abs(sin(t * 9.0)) * 0.14 : 0.0)
            let palette: [Color] = {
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
                    .fill(AngularGradient(colors: palette, center: .center, angle: angle))
                    .frame(width: 22, height: 22)
                    .blur(radius: 4 + CGFloat(mic * 4))
                    .opacity(phase == .idle ? 0.42 : 0.82)
                Circle()
                    .fill(AngularGradient(colors: palette, center: .center, angle: -angle))
                    .frame(width: 18, height: 18)
                    .overlay(Circle().stroke(Color.white.opacity(0.65), lineWidth: 0.8))
            }
            .scaleEffect(scale)
        }
        .frame(width: 24, height: 24)
        .help("State: \(phase.rawValue)")
    }
}
