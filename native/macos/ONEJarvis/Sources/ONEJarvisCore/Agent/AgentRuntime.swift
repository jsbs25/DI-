import Foundation
import AppKit
import UserNotifications

/// Top-level native macOS Agent Runtime coordinating:
/// - Real ONE AI Gateway connectivity + 6-state operational reporting
/// - Task Queue management + Pause / Resume / Steer / User Takeover / Emergency Stop
/// - P7 explicit confirmation gate for high-risk irreversible actions
/// - ScreenCaptureKit live observation, native VAD voice interaction, persistence, and 14-scenario evaluation.
@MainActor
public final class AgentRuntime: ObservableObject {
    public static let shared = AgentRuntime()

    @Published public var selectedSection: JarvisSidebarSection = .tasks
    @Published public var taskInput: String = ""
    @Published public var steerInput: String = ""
    @Published public var tasks: [JarvisTask] = []
    @Published public var queuedTaskIds: [String] = []
    @Published public var activeTaskId: String? = nil
    @Published public var pendingConfirmation: PendingActionConfirmation? = nil
    @Published public var liveScreenImage: NSImage? = nil
    @Published public var screenStreamActive: Bool = false
    @Published public var screenStatusText: String = "Idle"
    @Published public var discoveredApps: [DiscoveredApplication] = []
    @Published public var visibleWindows: [WindowDescriptor] = []
    @Published public var memories: [MemoryItem] = []
    @Published public var skills: [JarvisSkill] = []
    @Published public var logs: [DiagnosticLogEntry] = []
    @Published public var acceptanceResults: [AcceptanceCheckResult] = []
    @Published public var isRunningAcceptanceSuite: Bool = false
    @Published public var statusBanner: String = "Checking ONE AI Gateway…"

    public let permissions = PermissionManager.shared
    public let connection = ConnectionManager.shared
    public let voice = VoiceInteractionService.shared
    public let governance = ExecutionGovernanceEngine.shared

    /// When embedded inside EARTH ONE unified runtime, suppresses duplicate `/ws/jarvis-desktop` sockets.
    public var suppressStandaloneRelayConnection: Bool = false
    /// Notifies unified dispatcher whenever canonical task state changes.
    public var onTaskLifecycleChanged: (@MainActor (JarvisTask) -> Void)?

    private init() {
        restorePersistedState()
        wireServices()
        refreshApplicationsAndWindows()
        refreshMemoriesAndSkills()
        requestNotificationPermissionIfBundled()
        Task {
            let health = await connection.checkGatewayHealth()
            statusBanner = "\(health.state.rawValue) • \(health.detail)"
            if health.state == .gatewayConnected && !self.suppressStandaloneRelayConnection {
                connection.connectDesktopRelayIfAvailable()
            }
        }
    }

    public func setSuppressStandaloneRelay(_ suppress: Bool) {
        suppressStandaloneRelayConnection = suppress
        if suppress {
            connection.disconnectDesktopRelay()
        }
    }

    public var activeTask: JarvisTask? {
        guard let id = activeTaskId else { return tasks.first }
        return tasks.first(where: { $0.id == id })
    }

    private func restorePersistedState() {
        let restored = TaskPersistence.shared.loadTasksForRecovery()
        tasks = restored
        activeTaskId = restored.first?.id
        if restored.contains(where: { $0.interruptedByRestart }) {
            statusBanner = "Restored unfinished task safely after restart — click Resume to continue"
            DiagnosticLogger.shared.log("Restored \(restored.count) persisted tasks from disk", category: "persistence")
        }
    }

    private func wireServices() {
        ScreenObservationService.shared.onFrameCaptured = { [weak self] frame in
            Task { @MainActor [weak self] in
                self?.liveScreenImage = frame.previewImage
            }
        }
        ScreenObservationService.shared.onStatusChanged = { [weak self] active, msg in
            Task { @MainActor [weak self] in
                self?.screenStreamActive = active
                self?.screenStatusText = msg
            }
        }

        ComputerControlService.shared.onUserTakeover = { [weak self] reason in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.statusBanner = "User Takeover: \(reason)"
                self.voice.stopSpeaking()
                self.sendNativeNotification(title: "ONE JARVIS — User Takeover", body: reason)
            }
        }

        TaskExecutionEngine.shared.onConfirmationRequired = { [weak self] req in
            self?.pendingConfirmation = req
            self?.statusBanner = "Confirmation Required: \(req.summary)"
            self?.sendNativeNotification(title: "ONE JARVIS — Approval Required", body: req.summary)
        }

        TaskExecutionEngine.shared.onSpokenProgress = { [weak self] text in
            self?.voice.speak(text)
        }

        voice.onCompleteUtterance = { [weak self] utterance in
            Task { @MainActor [weak self] in
                self?.handleVoiceObjective(utterance)
            }
        }
        voice.onCorrectionUtterance = { [weak self] correction in
            Task { @MainActor [weak self] in
                self?.steerActiveTask(newObjective: correction)
            }
        }
        voice.onCancelRequested = { [weak self] in
            Task { @MainActor [weak self] in
                self?.stopActiveTaskImmediately()
                self?.voice.speak("Stopped immediately.")
            }
        }
    }

    public func handleVoiceObjective(_ utterance: String) {
        let parsed = IntentEngine.shared.parse(utterance)
        guard parsed.isSufficientlyComplete else {
            statusBanner = "Waiting for complete instruction: \"\(utterance)\""
            return
        }
        submitObjective(utterance, source: "native-voice")
    }

    /// Enqueues an objective cleanly. If a task is already running, queues it in order; otherwise starts immediately.
    @discardableResult
    public func submitObjective(_ rawGoal: String, source: String = "native-ui") -> String? {
        let clean = rawGoal.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return nil }
        if source == "native-ui" { taskInput = "" }

        if governance.emergencyStopActive {
            _ = governance.evaluate(actionName: "submit_objective", category: .normalOperation, entryPoint: source, engine: "ONEJarvisCore")
            statusBanner = "Emergency Stop active — resume before submitting new tasks"
            return nil
        }

        let intent = IntentEngine.shared.parse(clean)
        guard intent.isSufficientlyComplete else {
            statusBanner = "Incomplete instruction — waiting for more detail before acting"
            return nil
        }

        var newTask = JarvisTask(
            goal: clean,
            source: source,
            state: .queued,
            executionMode: connection.gatewayState
        )
        newTask.logs.append("[\(Self.timeStr())] Intent: \(intent.summary)")
        tasks.insert(newTask, at: 0)
        persistTasks()
        onTaskLifecycleChanged?(newTask)

        if let current = activeTask, current.state.isActive {
            queuedTaskIds.append(newTask.id)
            statusBanner = "Queued task (\(queuedTaskIds.count) in queue): \(clean)"
            return newTask.id
        }

        activeTaskId = newTask.id
        startPlannedExecution(taskId: newTask.id, intent: intent, source: source)
        return newTask.id
    }

    public func steerActiveTask(newObjective: String) {
        let clean = newObjective.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        steerInput = ""
        guard let active = activeTask, active.state.isActive else {
            submitObjective(clean, source: "native-steer")
            return
        }
        TaskExecutionEngine.shared.steer(taskId: active.id, newObjective: clean)
        statusBanner = "Adapting active task -> \(clean)"
    }

    public func resolveConfirmation(approved: Bool) {
        pendingConfirmation = nil
        TaskExecutionEngine.shared.resolveConfirmation(approved: approved)
        statusBanner = approved ? "Approved — continuing task" : "Rejected — halted safely"
    }

    private func startPlannedExecution(taskId: String, intent: ParsedIntent, source: String) {
        statusBanner = "Planning: \(intent.rawText)"
        Task { [weak self] in
            guard let self else { return }
            let plan = await TaskPlanner.shared.buildPlan(for: intent)
            guard let idx = self.tasks.firstIndex(where: { $0.id == taskId }) else { return }
            self.tasks[idx].steps = plan
            self.tasks[idx].state = .queued
            self.tasks[idx].updatedAt = Date()
            let prepared = self.tasks[idx]
            self.persistTasks()

            TaskExecutionEngine.shared.execute(
                task: prepared,
                onUpdate: { [weak self] updated in
                    self?.applyTaskUpdate(updated)
                },
                onFinish: { [weak self] finished in
                    guard let self else { return }
                    self.pendingConfirmation = nil
                    self.applyTaskUpdate(finished)
                    self.refreshMemoriesAndSkills()
                    self.refreshLogs()
                    self.statusBanner = "\(finished.state.displayLabel) [\(finished.executionMode.rawValue)]: \(finished.goal)"
                    self.sendNativeNotification(
                        title: "ONE JARVIS • \(finished.state.displayLabel)",
                        body: finished.verification?.notes ?? finished.finalOutput
                    )
                    if source == "native-voice" {
                        self.voice.speak(finished.state == .completed ? "Completed. \(finished.goal)" : "Task \(finished.state.displayLabel).")
                    }
                    self.dequeueNextTaskIfAny()
                }
            )
        }
    }

    private func dequeueNextTaskIfAny() {
        guard !queuedTaskIds.isEmpty else { return }
        let nextId = queuedTaskIds.removeFirst()
        guard let nextTask = tasks.first(where: { $0.id == nextId }) else { return }
        activeTaskId = nextId
        let intent = IntentEngine.shared.parse(nextTask.goal)
        startPlannedExecution(taskId: nextId, intent: intent, source: nextTask.source)
    }

    public func pauseActiveTask() {
        guard let id = activeTaskId else { return }
        TaskExecutionEngine.shared.pause(taskId: id)
        if let idx = tasks.firstIndex(where: { $0.id == id }) {
            tasks[idx].state = .paused
            persistTasks()
        }
        statusBanner = "Task paused"
    }

    public func resumeTask(id: String) {
        guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return }
        activeTaskId = id
        if TaskExecutionEngine.shared.isPaused(taskId: id) {
            TaskExecutionEngine.shared.resume(taskId: id)
            statusBanner = "Resuming task…"
            return
        }
        let taskToResume = tasks[idx]
        TaskExecutionEngine.shared.execute(
            task: taskToResume,
            onUpdate: { [weak self] updated in self?.applyTaskUpdate(updated) },
            onFinish: { [weak self] finished in
                self?.applyTaskUpdate(finished)
                self?.statusBanner = "\(finished.state.displayLabel): \(finished.goal)"
                self?.dequeueNextTaskIfAny()
            }
        )
    }

    public func stopActiveTaskImmediately() {
        pendingConfirmation = nil
        queuedTaskIds.removeAll()
        voice.stopSpeaking()
        guard let id = activeTaskId else {
            statusBanner = "Emergency Stop executed — all control halted"
            return
        }
        TaskExecutionEngine.shared.stopImmediately(taskId: id)
        if let idx = tasks.firstIndex(where: { $0.id == id }) {
            tasks[idx].state = .cancelled
            persistTasks()
            onTaskLifecycleChanged?(tasks[idx])
        }
        statusBanner = "Emergency Stop executed — all control halted"
    }

    public func emergencyStop(reason: String = "Emergency Stop", source: String = "AgentRuntime") {
        governance.triggerEmergencyStop(reason: reason, source: source)
        stopActiveTaskImmediately()
        voice.stopListening(clearTranscript: false)
    }

    public func resumeFromEmergencyStop(authorizedBy: String = "user") {
        governance.resumeFromEmergencyStop(authorizedBy: authorizedBy)
        statusBanner = "Emergency Stop cleared — ready"
    }

    public func triggerUserTakeover() {
        ComputerControlService.shared.triggerManualTakeover(reason: "User Takeover button activated")
        stopActiveTaskImmediately()
    }

    public func toggleLiveScreenObservation() {
        if screenStreamActive {
            ScreenObservationService.shared.stop()
        } else {
            ScreenObservationService.shared.start(intervalMs: 650, maxWidth: 960)
        }
    }

    public func refreshApplicationsAndWindows() {
        Task.detached(priority: .userInitiated) {
            let apps = ApplicationDiscoveryService.shared.discoverInstalledApplications()
            let wins = WindowManagementService.shared.listVisibleWindows(limit: 25)
            await MainActor.run {
                self.discoveredApps = apps
                self.visibleWindows = wins
            }
        }
    }

    public func refreshMemoriesAndSkills() {
        memories = MemoryService.shared.allItems()
        skills = SkillRegistry.shared.allSkills()
    }

    public func refreshLogs() {
        logs = DiagnosticLogger.shared.recentEntries(limit: 120)
    }

    public func addMemory(domain: MemoryDomain, key: String, value: String) -> Bool {
        let ok = MemoryService.shared.remember(domain: domain, key: key, value: value)
        refreshMemoriesAndSkills()
        return ok
    }

    public func deleteMemory(id: String) {
        MemoryService.shared.delete(id: id)
        refreshMemoriesAndSkills()
    }

    public func toggleSkill(id: String, enabled: Bool) {
        SkillRegistry.shared.toggleSkill(id: id, enabled: enabled)
        refreshMemoriesAndSkills()
    }

    private func applyTaskUpdate(_ updated: JarvisTask) {
        if let idx = tasks.firstIndex(where: { $0.id == updated.id }) {
            tasks[idx] = updated
        } else {
            tasks.insert(updated, at: 0)
        }
        persistTasks()
        onTaskLifecycleChanged?(updated)
    }

    public func persistTasks() {
        TaskPersistence.shared.save(tasks: tasks)
    }

    private func requestNotificationPermissionIfBundled() {
        guard Bundle.main.bundleIdentifier != nil,
              Bundle.main.bundleURL.pathExtension == "app" else { return }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    public func sendNativeNotification(title: String, body: String) {
        guard Bundle.main.bundleIdentifier != nil,
              Bundle.main.bundleURL.pathExtension == "app" else { return }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        let req = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req) { _ in }
    }

    /// Runs the Phase 2 Real-Mac 14-Scenario Evaluation Suite.
    public func runEvaluationSuite() async -> [AcceptanceCheckResult] {
        isRunningAcceptanceSuite = true
        acceptanceResults = []
        defer { isRunningAcceptanceSuite = false }
        return await EvaluationSuite.shared.runAll(runtime: self)
    }

    private static func timeStr() -> String {
        let f = DateFormatter()
        f.dateFormat = "HH:mm:ss"
        return f.string(from: Date())
    }
}
