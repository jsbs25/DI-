import Foundation
import SwiftUI
import AppKit
import ONEJarvisCore

// MARK: - EARTH ONE v88.0.0 — Phase 5 Unified Runtime Integration
// ONE JARVIS. ONE DISPATCHER. ONE TASK LIFECYCLE. ONE GOVERNANCE SYSTEM. ONE MEMORY SERVICE.
// Preserves 100% of Engine A (jarvis-macos-app) and Engine B (ONEJarvisCore) capabilities.

enum JarvisEntryPoint: String, Codable, CaseIterable, Sendable {
    case console = "jarvis-console"
    case dynamicIsland = "dynamic-island"
    case wakeWord = "always-on-wake"
    case siriAppIntent = "siri-appintent"
    case aiHub = "ai-hub"
    case desktopRelay = "desktop-relay"
    case nativeVoice = "native-voice"
}

enum JarvisDispatchRoute: String, Codable, Sendable {
    case autonomousRuntime = "A:AgentRuntime"
    case musicEngine = "B:JarvisMusicEngine"
    case specializedNative = "C:SpecializedNative"
    case legacyEngineACompat = "D:LegacyEngineAAdapter"
    case governanceBlocked = "BLOCKED:Governance"
}

struct JarvisDispatchReceipt: Identifiable, Codable, Sendable {
    let id: String
    let taskId: String
    let entryPoint: JarvisEntryPoint
    let route: JarvisDispatchRoute
    let goal: String
    let accepted: Bool
    let summary: String
    let autonomyLevel: String
    let timestamp: Date
}

struct JarvisUnifiedAuditEntry: Identifiable, Codable, Sendable {
    let id: String
    let taskId: String
    let entryPoint: JarvisEntryPoint
    let route: JarvisDispatchRoute
    let goal: String
    let decision: String
    let autonomyLevel: String
    let state: String
    let summary: String
    let timestamp: Date
}

// MARK: - 1. Single Authoritative Unified Dispatcher (P0.1)

@MainActor
final class JarvisUnifiedDispatcher: ObservableObject {
    static let shared = JarvisUnifiedDispatcher()

    @Published private(set) var activeTaskId: String? = nil
    @Published private(set) var activeGoal: String = ""
    @Published private(set) var activeState: TaskLifecycleState = .completed
    @Published private(set) var lastEntryPoint: JarvisEntryPoint = .console
    @Published private(set) var lastRoute: JarvisDispatchRoute = .autonomousRuntime
    @Published private(set) var lastStatusSummary: String = "Unified JARVIS Runtime Ready"
    @Published private(set) var auditTrail: [JarvisUnifiedAuditEntry] = []
    @Published private(set) var isBootstrapped: Bool = false

    private let maxAuditEntries = 300

    private init() {}

    /// Initializes unified ownership across Engine A and Engine B exactly once at app startup.
    func bootstrapUnifiedRuntime() {
        guard !isBootstrapped else { return }
        isBootstrapped = true

        // P1.1.1: Single authoritative /ws/jarvis-desktop WebSocket owner
        JarvisUnifiedRelayCoordinator.shared.activateSingleOwner()

        // P1.1.3 & P1.1.4: Single authoritative microphone session + Engine B voice ducking
        JarvisMicrophoneSessionCoordinator.shared.wireVoiceServices()

        // P0.2: Sync Nexus autonomy level & Emergency Stop across both engines
        let initialLevel = JarvisNexusStore.shared.status.autonomyLevel
        ExecutionGovernanceEngine.shared.syncAutonomyLevel(raw: initialLevel, source: "nexus-boot")
        ExecutionGovernanceEngine.shared.onEmergencyStopChanged = { [weak self] active, reason in
            Task { @MainActor in
                guard let self else { return }
                if active {
                    self.haltBothEnginesForEmergencyStop(reason: reason)
                } else {
                    self.lastStatusSummary = "紧急停止已解除，双引擎恢复就绪"
                }
            }
        }

        // P0.1: Synchronize canonical task lifecycle from Engine B AgentRuntime back to unified state & Engine A UI
        AgentRuntime.shared.onTaskLifecycleChanged = { [weak self] task in
            Task { @MainActor in
                self?.syncCanonicalTaskState(task)
            }
        }

        // P1.2: Idempotent canonical memory migration (preserving all original stores untouched)
        JarvisMemoryUnificationAdapter.shared.runOneTimeMigrationIfNeeded()

        DiagnosticLogger.shared.log("JarvisUnifiedDispatcher bootstrapped (Engine A + Engine B unified)", category: "unified")
    }

    /// Canonical submission entry point for ALL 7 surfaces:
    /// Console, Dynamic Island, Wake Word, Siri AppIntents, AI Hub, Desktop Relay, Native Voice.
    @discardableResult
    func submit(
        _ rawGoal: String,
        from entryPoint: JarvisEntryPoint,
        preferredMode: SovereignTaskMode? = nil
    ) -> JarvisDispatchReceipt {
        if !isBootstrapped {
            bootstrapUnifiedRuntime()
        }

        let goal = rawGoal.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !goal.isEmpty else {
            return makeReceipt(taskId: "", entryPoint: entryPoint, route: .governanceBlocked, goal: "", accepted: false, summary: "空指令已忽略")
        }

        lastEntryPoint = entryPoint
        let gov = ExecutionGovernanceEngine.shared

        // 0. Emergency Stop blocks ALL new executions across BOTH engines until explicitly resumed.
        if gov.emergencyStopActive {
            let dec = gov.evaluate(
                actionName: "unified_submit",
                category: .normalOperation,
                entryPoint: entryPoint.rawValue,
                engine: "UnifiedDispatcher"
            )
            lastRoute = .governanceBlocked
            lastStatusSummary = "紧急停止生效中：\(dec.reason)"
            recordAudit(taskId: "", entryPoint: entryPoint, route: .governanceBlocked, goal: goal, decision: dec.decision.rawValue, state: "BLOCKED", summary: dec.reason)
            return makeReceipt(taskId: "", entryPoint: entryPoint, route: .governanceBlocked, goal: goal, accepted: false, summary: dec.reason)
        }

        // Route B: Music Intents -> JarvisMusicEngine.shared (never forced through generic planning!)
        if let musicIntent = JarvisMusicIntentParser.parse(goal) {
            let musicGov = gov.evaluate(
                actionName: "music_intent",
                category: .localWrite,
                entryPoint: entryPoint.rawValue,
                engine: "JarvisMusicEngine"
            )
            if musicGov.decision == .deny {
                lastRoute = .governanceBlocked
                lastStatusSummary = musicGov.reason
                recordAudit(taskId: "", entryPoint: entryPoint, route: .governanceBlocked, goal: goal, decision: musicGov.decision.rawValue, state: "DENIED", summary: musicGov.reason)
                return makeReceipt(taskId: "", entryPoint: entryPoint, route: .governanceBlocked, goal: goal, accepted: false, summary: musicGov.reason)
            }

            let taskId = "music_\(UUID().uuidString.prefix(8).lowercased())"
            activeTaskId = taskId
            activeGoal = goal
            activeState = .running
            lastRoute = .musicEngine
            lastStatusSummary = "音乐引擎处理中：\(goal)"
            recordAudit(taskId: taskId, entryPoint: entryPoint, route: .musicEngine, goal: goal, decision: "ALLOW", state: "RUNNING", summary: "Routed to JarvisMusicEngine")

            Task { @MainActor in
                let res = await JarvisMusicEngine.shared.execute(intent: musicIntent)
                self.activeState = res.0 ? .completed : .failed
                self.lastStatusSummary = res.1
                EarthOneAIHubStore.shared.jarvisStatusLine = res.1
                self.recordAudit(taskId: taskId, entryPoint: entryPoint, route: .musicEngine, goal: goal, decision: "ALLOW", state: res.0 ? "COMPLETED" : "FAILED", summary: res.1)
            }
            return makeReceipt(taskId: taskId, entryPoint: entryPoint, route: .musicEngine, goal: goal, accepted: true, summary: "已路由至贾维斯全能音乐引擎")
        }

        // Route C: Specialized Native Operations (AI Center delegation, WeChat, instant hardware controls, YouTube/Bilibili autopilot)
        let disposition = JarvisUniversalRouter.classify(goal)
        switch disposition {
        case .delegateToAICenter(let prompt, let mode, let openTabOnly):
            let taskId = "aihub_\(UUID().uuidString.prefix(8).lowercased())"
            activeTaskId = taskId
            activeGoal = goal
            activeState = .running
            lastRoute = .specializedNative
            lastStatusSummary = openTabOnly ? "已切换至 AI 中心" : "已委派至 AI 中心处理"
            recordAudit(taskId: taskId, entryPoint: entryPoint, route: .specializedNative, goal: goal, decision: "ALLOW", state: "COMPLETED", summary: lastStatusSummary)
            EarthOneAppStore.shared.selectedTab = .aihub
            if !openTabOnly && !prompt.isEmpty {
                EarthOneAIHubStore.shared.taskMode = preferredMode ?? mode
                EarthOneAIHubStore.shared.triggerSendPrompt(prompt, forceVoiceReply: false)
            }
            activeState = .completed
            return makeReceipt(taskId: taskId, entryPoint: entryPoint, route: .specializedNative, goal: goal, accepted: true, summary: lastStatusSummary)

        case .directLocalMacAction(let title, let detail, let execute):
            let category = ExecutionGovernanceEngine.classify(actionName: title, args: ["goal": goal, "detail": detail])
            let govDecision = gov.evaluate(
                actionName: title,
                category: category,
                entryPoint: entryPoint.rawValue,
                engine: "SpecializedNative"
            )
            if govDecision.decision == .deny {
                lastRoute = .governanceBlocked
                lastStatusSummary = govDecision.reason
                recordAudit(taskId: "", entryPoint: entryPoint, route: .governanceBlocked, goal: goal, decision: govDecision.decision.rawValue, state: "DENIED", summary: govDecision.reason)
                return makeReceipt(taskId: "", entryPoint: entryPoint, route: .governanceBlocked, goal: goal, accepted: false, summary: govDecision.reason)
            }
            if govDecision.decision == .requireApproval {
                // Route high-risk local action through AgentRuntime confirmation gate so approval is never bypassed
                return routeToAutonomousRuntime(goal: goal, entryPoint: entryPoint)
            }

            let taskId = "spec_\(UUID().uuidString.prefix(8).lowercased())"
            activeTaskId = taskId
            activeGoal = goal
            activeState = .running
            lastRoute = .specializedNative
            lastStatusSummary = title
            EarthOneAIHubStore.shared.jarvisIsRunning = true
            EarthOneAIHubStore.shared.jarvisStatusLine = title
            recordAudit(taskId: taskId, entryPoint: entryPoint, route: .specializedNative, goal: goal, decision: "ALLOW", state: "RUNNING", summary: title)

            Task.detached(priority: .userInitiated) {
                let (ok, summary) = execute()
                await MainActor.run {
                    self.activeState = ok ? .completed : .failed
                    self.lastStatusSummary = summary
                    EarthOneAIHubStore.shared.jarvisIsRunning = false
                    EarthOneAIHubStore.shared.jarvisStatusLine = summary
                    self.recordAudit(taskId: taskId, entryPoint: entryPoint, route: .specializedNative, goal: goal, decision: "ALLOW", state: ok ? "COMPLETED" : "FAILED", summary: summary)
                }
            }
            return makeReceipt(taskId: taskId, entryPoint: entryPoint, route: .specializedNative, goal: goal, accepted: true, summary: title)

        case .autonomousMacControl:
            // Route A: Autonomous Objectives -> Canonical ONEJarvisCore AgentRuntime.shared
            return routeToAutonomousRuntime(goal: goal, entryPoint: entryPoint)
        }
    }

    private func routeToAutonomousRuntime(goal: String, entryPoint: JarvisEntryPoint) -> JarvisDispatchReceipt {
        let taskId = AgentRuntime.shared.submitObjective(goal, source: entryPoint.rawValue) ?? ""
        let accepted = !taskId.isEmpty
        if accepted {
            activeTaskId = taskId
            activeGoal = goal
            activeState = .queued
            lastRoute = .autonomousRuntime
            lastStatusSummary = "已派发至统一自主引擎：\(goal)"
            EarthOneAIHubStore.shared.jarvisIsRunning = true
            EarthOneAIHubStore.shared.jarvisStatusLine = "执行中：\(goal)"
        } else {
            lastRoute = .governanceBlocked
            lastStatusSummary = AgentRuntime.shared.statusBanner
        }
        recordAudit(
            taskId: taskId,
            entryPoint: entryPoint,
            route: accepted ? .autonomousRuntime : .governanceBlocked,
            goal: goal,
            decision: accepted ? "ALLOW" : "DENY",
            state: accepted ? "QUEUED" : "REJECTED",
            summary: lastStatusSummary
        )
        return makeReceipt(taskId: taskId, entryPoint: entryPoint, route: accepted ? .autonomousRuntime : .governanceBlocked, goal: goal, accepted: accepted, summary: lastStatusSummary)
    }

    /// Route D: Preserved Legacy Engine A Compatibility Adapter (gated by unified ExecutionGovernanceEngine).
    /// Allows invoking Engine A's `JarvisUniversalRouter.planAndExecuteLocally` on demand without creating a competing scheduler.
    @discardableResult
    func executeLegacyEngineAAdapter(
        goal: String,
        from entryPoint: JarvisEntryPoint = .console
    ) -> JarvisDispatchReceipt {
        let gov = ExecutionGovernanceEngine.shared.evaluate(
            actionName: "legacy_engine_a_plan",
            category: .normalOperation,
            entryPoint: entryPoint.rawValue,
            engine: "LegacyEngineA"
        )
        guard gov.decision == .allow else {
            lastRoute = .governanceBlocked
            lastStatusSummary = gov.reason
            recordAudit(taskId: "", entryPoint: entryPoint, route: .governanceBlocked, goal: goal, decision: gov.decision.rawValue, state: "DENIED", summary: gov.reason)
            return makeReceipt(taskId: "", entryPoint: entryPoint, route: .governanceBlocked, goal: goal, accepted: false, summary: gov.reason)
        }
        let taskId = "legacy_\(UUID().uuidString.prefix(8).lowercased())"
        activeTaskId = taskId
        activeGoal = goal
        activeState = .running
        lastRoute = .legacyEngineACompat
        lastStatusSummary = "Engine A 兼容适配器运行中：\(goal)"
        recordAudit(taskId: taskId, entryPoint: entryPoint, route: .legacyEngineACompat, goal: goal, decision: "ALLOW", state: "RUNNING", summary: lastStatusSummary)

        let baseURL = EarthOneAIHubStore.shared.baseURL
        let token = EarthOneAIHubStore.shared.authToken
        Task {
            let (ok, summary) = await JarvisUniversalRouter.planAndExecuteLocally(
                goal: goal,
                baseURL: baseURL,
                authToken: token,
                onStep: { stepTitle, detail in
                    Task { @MainActor in
                        self.lastStatusSummary = "\(stepTitle) · \(detail)"
                        EarthOneAIHubStore.shared.jarvisStatusLine = self.lastStatusSummary
                    }
                }
            )
            await MainActor.run {
                self.activeState = ok ? .completed : .failed
                self.lastStatusSummary = summary
                EarthOneAIHubStore.shared.jarvisIsRunning = false
                EarthOneAIHubStore.shared.jarvisStatusLine = summary
                self.recordAudit(taskId: taskId, entryPoint: entryPoint, route: .legacyEngineACompat, goal: goal, decision: "ALLOW", state: ok ? "COMPLETED" : "FAILED", summary: summary)
            }
        }
        return makeReceipt(taskId: taskId, entryPoint: entryPoint, route: .legacyEngineACompat, goal: goal, accepted: true, summary: lastStatusSummary)
    }

    // MARK: - Canonical Lifecycle Controls (Pause / Resume / Cancel / Emergency Stop)

    func pauseActiveTask() {
        AgentRuntime.shared.pauseActiveTask()
        activeState = .paused
        lastStatusSummary = "任务已暂停（状态已持久化）"
        recordAudit(taskId: activeTaskId ?? "", entryPoint: lastEntryPoint, route: lastRoute, goal: activeGoal, decision: "PAUSE", state: "PAUSED", summary: lastStatusSummary)
    }

    func resumeActiveTask() {
        guard !ExecutionGovernanceEngine.shared.emergencyStopActive else {
            lastStatusSummary = "请先解除紧急停止后再恢复任务"
            return
        }
        if let id = activeTaskId ?? AgentRuntime.shared.activeTaskId {
            AgentRuntime.shared.resumeTask(id: id)
            activeState = .running
            lastStatusSummary = "任务已恢复执行"
            recordAudit(taskId: id, entryPoint: lastEntryPoint, route: lastRoute, goal: activeGoal, decision: "RESUME", state: "RUNNING", summary: lastStatusSummary)
        }
    }

    func cancelActiveTask(reason: String = "用户取消") {
        let tid = activeTaskId ?? AgentRuntime.shared.activeTaskId ?? ""
        AgentRuntime.shared.stopActiveTaskImmediately()
        Task { await EarthOneAIHubStore.shared.cancelJarvisTask() }
        JarvisDualVoicePipeline.shared.interruptNow()
        activeState = .cancelled
        lastStatusSummary = "已取消：\(reason)"
        recordAudit(taskId: tid, entryPoint: lastEntryPoint, route: lastRoute, goal: activeGoal, decision: "CANCEL", state: "CANCELLED", summary: lastStatusSummary)
    }

    func triggerEmergencyStop(reason: String = "用户触发紧急停止", source: String = "UnifiedDispatcher") {
        ExecutionGovernanceEngine.shared.triggerEmergencyStop(reason: reason, source: source)
    }

    func resumeFromEmergencyStop(authorizedBy: String = "user") {
        AgentRuntime.shared.resumeFromEmergencyStop(authorizedBy: authorizedBy)
        lastStatusSummary = "紧急停止已解除，双引擎恢复待命"
    }

    private func haltBothEnginesForEmergencyStop(reason: String) {
        AgentRuntime.shared.stopActiveTaskImmediately()
        AgentRuntime.shared.voice.stopListening(clearTranscript: false)
        AgentRuntime.shared.voice.stopSpeaking()
        Task { await EarthOneAIHubStore.shared.cancelJarvisTask() }
        JarvisDualVoicePipeline.shared.stopDuplexSession(resumeWakeStandby: false)
        EarthOneHumanVoiceEngine.shared.stop()
        activeState = .cancelled
        lastStatusSummary = "紧急停止已拦截全部执行：\(reason)"
        recordAudit(taskId: activeTaskId ?? "", entryPoint: lastEntryPoint, route: .governanceBlocked, goal: activeGoal, decision: "EMERGENCY_STOP", state: "HALTED", summary: reason)
    }

    private func syncCanonicalTaskState(_ task: JarvisTask) {
        activeTaskId = task.id
        activeGoal = task.goal
        activeState = task.state
        lastStatusSummary = "\(task.state.displayLabel): \(task.goal)"
        EarthOneAIHubStore.shared.jarvisIsRunning = task.state.isActive
        EarthOneAIHubStore.shared.jarvisStatusLine = task.verification?.notes.isEmpty == false
            ? task.verification!.notes
            : (task.finalOutput.isEmpty ? lastStatusSummary : String(task.finalOutput.prefix(120)))
    }

    private func recordAudit(
        taskId: String,
        entryPoint: JarvisEntryPoint,
        route: JarvisDispatchRoute,
        goal: String,
        decision: String,
        state: String,
        summary: String
    ) {
        let entry = JarvisUnifiedAuditEntry(
            id: UUID().uuidString,
            taskId: taskId,
            entryPoint: entryPoint,
            route: route,
            goal: goal,
            decision: decision,
            autonomyLevel: ExecutionGovernanceEngine.shared.autonomyLevel.rawValue,
            state: state,
            summary: summary,
            timestamp: Date()
        )
        auditTrail.insert(entry, at: 0)
        if auditTrail.count > maxAuditEntries {
            auditTrail = Array(auditTrail.prefix(maxAuditEntries))
        }
    }

    private func makeReceipt(
        taskId: String,
        entryPoint: JarvisEntryPoint,
        route: JarvisDispatchRoute,
        goal: String,
        accepted: Bool,
        summary: String
    ) -> JarvisDispatchReceipt {
        JarvisDispatchReceipt(
            id: UUID().uuidString,
            taskId: taskId,
            entryPoint: entryPoint,
            route: route,
            goal: goal,
            accepted: accepted,
            summary: summary,
            autonomyLevel: ExecutionGovernanceEngine.shared.autonomyLevel.rawValue,
            timestamp: Date()
        )
    }
}

// MARK: - 2. Single Authoritative Desktop Relay WebSocket Coordinator (P1.1.1)

@MainActor
final class JarvisUnifiedRelayCoordinator: ObservableObject {
    static let shared = JarvisUnifiedRelayCoordinator()

    @Published private(set) var authoritativeOwner: String = "JarvisRelayEngine"
    @Published private(set) var standaloneSocketSuppressed: Bool = false

    private init() {}

    /// Ensures ONLY ONE `/ws/jarvis-desktop` WebSocket connection exists across Engine A & Engine B.
    func activateSingleOwner() {
        AgentRuntime.shared.setSuppressStandaloneRelay(true)
        standaloneSocketSuppressed = true
        authoritativeOwner = "JarvisRelayEngine"
        DiagnosticLogger.shared.log("Single /ws/jarvis-desktop owner activated: JarvisRelayEngine (ConnectionManager standalone WS suppressed)", category: "relay")
    }

    /// Evaluates incoming remote relay commands through the unified ExecutionGovernanceEngine before execution.
    func authorizeIncomingRelayAction(action: String, args: [String: Any]) -> GovernanceDecision {
        var strArgs: [String: String] = [:]
        for (k, v) in args { strArgs[k] = "\(v)" }
        let cat = ExecutionGovernanceEngine.classify(actionName: action, args: strArgs)
        return ExecutionGovernanceEngine.shared.evaluate(
            actionName: action,
            category: cat,
            taskId: "relay_\(action)",
            entryPoint: JarvisEntryPoint.desktopRelay.rawValue,
            engine: "JarvisRelayEngine"
        )
    }
}

// MARK: - 3. Shared Screen Observation Coordinator (P1.1.2)

@MainActor
final class JarvisScreenObservationCoordinator: ObservableObject {
    static let shared = JarvisScreenObservationCoordinator()

    enum ActiveCaptureOwner: String {
        case none = "Idle"
        case nativeScreenEyes = "NativeScreenEyes (Engine A)"
        case coreScreenObservation = "ScreenObservationService (Engine B)"
    }

    @Published private(set) var activeOwner: ActiveCaptureOwner = .none

    private init() {}

    /// Starts Engine A's `NativeScreenEyes` while ensuring Engine B's `ScreenObservationService` does not run a competing loop.
    func startSharedObservation(intervalMs: Int = 900, maxWidth: Int = 960) {
        if ScreenObservationService.shared.isRunning {
            ScreenObservationService.shared.stop()
        }
        NativeScreenEyes.shared.start(intervalMs: intervalMs, maxWidth: maxWidth)
        activeOwner = .nativeScreenEyes
        DiagnosticLogger.shared.log("Screen observation coordinated under NativeScreenEyes (single SCStream)", category: "screen")
    }

    /// Switches live continuous observation cleanly to Engine B's `ScreenObservationService` when requested by Console Live Screen.
    func toggleCoreLiveScreenObservation() {
        if ScreenObservationService.shared.isRunning {
            ScreenObservationService.shared.stop()
            activeOwner = .none
        } else {
            NativeScreenEyes.shared.stop()
            ScreenObservationService.shared.start(intervalMs: 650, maxWidth: 960)
            activeOwner = .coreScreenObservation
            DiagnosticLogger.shared.log("Screen observation switched cleanly to ScreenObservationService (single SCStream)", category: "screen")
        }
    }

    func stopAllObservation() {
        NativeScreenEyes.shared.stop()
        ScreenObservationService.shared.stop()
        activeOwner = .none
    }
}

// MARK: - 4. Single Authoritative Microphone Session & Music Ducking Coordinator (P1.1.3 & P1.1.4)

@MainActor
final class JarvisMicrophoneSessionCoordinator: ObservableObject {
    static let shared = JarvisMicrophoneSessionCoordinator()

    enum MicOwner: String {
        case none = "Idle"
        case wakeWord = "AlwaysOnWakeWord"
        case dynamicIsland = "DynamicIsland"
        case nativeVoice = "ONEJarvisCore.VoiceInteractionService"
        case humanVoice = "EarthOneHumanVoice"
    }

    @Published private(set) var currentOwner: MicOwner = .none
    private var resumeWakeAfterInteractive: Bool = false

    private init() {}

    func wireVoiceServices() {
        let coreVoice = VoiceInteractionService.shared
        coreVoice.onWillAcquireMicrophone = { [weak self] _ in
            guard let self else { return true }
            return self.acquire(for: .nativeVoice)
        }
        coreVoice.onDidReleaseMicrophone = { [weak self] _ in
            self?.release(owner: .nativeVoice)
        }
        coreVoice.onVoiceDuckingChanged = { shouldDuck in
            if shouldDuck {
                JarvisMusicEngine.shared.duckForVoice()
            } else {
                JarvisMusicEngine.shared.restoreAfterVoice()
            }
        }
    }

    @discardableResult
    func acquire(for owner: MicOwner) -> Bool {
        if currentOwner == owner { return true }

        // Interactive voice always preempts passive Always-On Wake Word cleanly
        if owner != .wakeWord && JarvisAlwaysOnWakeEngine.shared.isEnabled {
            resumeWakeAfterInteractive = true
            JarvisAlwaysOnWakeEngine.shared.pauseForInteractiveSession()
        }
        if owner != .nativeVoice && VoiceInteractionService.shared.isListening {
            VoiceInteractionService.shared.stopListening(clearTranscript: false)
        }

        currentOwner = owner
        if owner != .wakeWord {
            JarvisMusicEngine.shared.duckForVoice()
        }
        DiagnosticLogger.shared.log("Microphone session acquired by \(owner.rawValue)", category: "audio")
        return true
    }

    func release(owner: MicOwner) {
        guard currentOwner == owner || owner == .none else { return }
        currentOwner = .none
        if !VoiceInteractionService.shared.isSpeaking && !VoiceInteractionService.shared.isListening {
            JarvisMusicEngine.shared.restoreAfterVoice()
        }
        if resumeWakeAfterInteractive && owner != .wakeWord {
            resumeWakeAfterInteractive = false
            JarvisAlwaysOnWakeEngine.shared.resumeAfterInteractiveSession()
        }
        DiagnosticLogger.shared.log("Microphone session released by \(owner.rawValue)", category: "audio")
    }
}

// MARK: - 5. Canonical Memory Unification Adapter (P1.2)

@MainActor
final class JarvisMemoryUnificationAdapter {
    static let shared = JarvisMemoryUnificationAdapter()

    private(set) var lastMigrationReports: [MemoryMigrationReport] = []
    private var didMigrateThisSession = false

    private init() {}

    /// Maps Engine A's `JarvisMemoryDomain` cleanly into canonical `ONEJarvisCore.MemoryDomain`.
    nonisolated static func mapEngineADomain(_ domain: JarvisMemoryDomain) -> MemoryDomain {
        switch domain {
        case .preference: return .preference
        case .project: return .project
        case .appEnvironment: return .appEnvironment
        case .taskHistory: return .taskHistory
        case .toolUsage: return .toolUsage
        case .failureLesson: return .failureLesson
        case .workflow: return .workflow
        }
    }

    /// Maps AI Center `SovereignLocalMemory.category` cleanly into canonical `ONEJarvisCore.MemoryDomain`.
    nonisolated static func mapAICenterCategory(_ category: String) -> MemoryDomain {
        let low = category.lowercased()
        if low.contains("project") || low.contains("项目") { return .project }
        if low.contains("workflow") || low.contains("流程") { return .workflow }
        if low.contains("task") || low.contains("任务") { return .taskHistory }
        return .preference
    }

    /// Safely migrates existing Engine A (`~/.one-jarvis/memory/*.json`) and AI Center (`~/.one-jarvis/ai-center-vault/memories.json`)
    /// into canonical `ONEJarvisCore.MemoryService.shared` without deleting or modifying the original files.
    @discardableResult
    func runOneTimeMigrationIfNeeded() -> [MemoryMigrationReport] {
        guard !didMigrateThisSession else { return lastMigrationReports }
        didMigrateThisSession = true
        return migrateAllLegacyStores()
    }

    @discardableResult
    func migrateAllLegacyStores() -> [MemoryMigrationReport] {
        var reports: [MemoryMigrationReport] = []
        let home = FileManager.default.homeDirectoryForCurrentUser

        // 1. Engine A legacy JSON files (~/.one-jarvis/memory/<domain>.json)
        let engineADir = home.appendingPathComponent(".one-jarvis/memory", isDirectory: true)
        var engineAItems: [MemoryItem] = []
        if let files = try? FileManager.default.contentsOfDirectory(at: engineADir, includingPropertiesForKeys: nil) {
            let dec = JSONDecoder()
            for file in files where file.pathExtension == "json" {
                if let data = try? Data(contentsOf: file),
                   let entries = try? dec.decode([JarvisMemoryEntry].self, from: data) {
                    for e in entries {
                        let mappedDomain = Self.mapEngineADomain(e.domain)
                        engineAItems.append(MemoryItem(
                            id: e.id,
                            domain: mappedDomain,
                            key: e.key,
                            value: e.value,
                            createdAt: e.createdAt,
                            updatedAt: e.updatedAt,
                            source: "engine-a",
                            category: e.domain.rawValue,
                            userScope: e.userId.isEmpty ? "default" : e.userId
                        ))
                    }
                }
            }
        }
        reports.append(MemoryService.shared.migrateExternalItems(engineAItems, sourceName: "engine-a"))

        // 2. AI Center Sovereign Vault (~/.one-jarvis/ai-center-vault/memories.json)
        let vaultFile = home.appendingPathComponent(".one-jarvis/ai-center-vault/memories.json")
        var vaultItems: [MemoryItem] = []
        if let data = try? Data(contentsOf: vaultFile) {
            let dec = JSONDecoder()
            dec.dateDecodingStrategy = .iso8601
            if let entries = try? dec.decode([SovereignLocalMemory].self, from: data) {
                for e in entries {
                    vaultItems.append(MemoryItem(
                        id: e.id,
                        domain: Self.mapAICenterCategory(e.category),
                        key: "\(e.category)_\(e.id.prefix(8))",
                        value: e.content,
                        createdAt: e.createdAt,
                        updatedAt: e.createdAt,
                        source: "ai-center-vault",
                        category: e.category,
                        userScope: "default"
                    ))
                }
            }
        }
        reports.append(MemoryService.shared.migrateExternalItems(vaultItems, sourceName: "ai-center-vault"))

        lastMigrationReports = reports
        AgentRuntime.shared.refreshMemoriesAndSkills()
        return reports
    }
}
