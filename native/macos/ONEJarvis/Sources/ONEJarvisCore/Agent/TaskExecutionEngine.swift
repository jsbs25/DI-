import Foundation

/// Closed-loop native macOS Task Execution Engine supporting:
/// - True `OBSERVE -> UNDERSTAND -> PLAN -> ACT -> OBSERVE -> VERIFY -> ADAPT` dynamic Gateway loop
/// - Explicit P7 safety confirmation gate for high-risk irreversible actions
/// - Pause/resume, immediate emergency stop, physical user takeover, dynamic objective steering
/// - Failure classification & automated recovery (missing app, browser failure, Gateway interruption)
@MainActor
public final class TaskExecutionEngine {
    public static let shared = TaskExecutionEngine()

    private var activeRunTask: Task<Void, Never>? = nil
    private var pausedTaskIDs: Set<String> = []
    private var cancelledTaskIDs: Set<String> = []
    private var pendingSteerGoal: [String: String] = [:]
    private var confirmationContinuation: CheckedContinuation<Bool, Never>? = nil

    public var onConfirmationRequired: ((PendingActionConfirmation) -> Void)?
    public var onSpokenProgress: ((String) -> Void)?

    // Working context across multi-step file/document workflows
    private var lastFoundFilePath: String = ""
    private var lastReadDocumentText: String = ""

    private init() {}

    public func isPaused(taskId: String) -> Bool {
        pausedTaskIDs.contains(taskId)
    }

    public func pause(taskId: String) {
        pausedTaskIDs.insert(taskId)
        DiagnosticLogger.shared.log("Paused task \(taskId)", category: "executor")
    }

    public func resume(taskId: String) {
        pausedTaskIDs.remove(taskId)
        DiagnosticLogger.shared.log("Resumed task \(taskId)", category: "executor")
    }

    /// Dynamically injects a changed user objective into a currently executing task for immediate replanning!
    public func steer(taskId: String, newObjective: String) {
        pendingSteerGoal[taskId] = newObjective
        DiagnosticLogger.shared.log("Steered active task \(taskId) -> '\(newObjective)'", category: "executor")
    }

    public func resolveConfirmation(approved: Bool) {
        confirmationContinuation?.resume(returning: approved)
        confirmationContinuation = nil
    }

    public func stopImmediately(taskId: String) {
        cancelledTaskIDs.insert(taskId)
        pausedTaskIDs.remove(taskId)
        pendingSteerGoal.removeValue(forKey: taskId)
        confirmationContinuation?.resume(returning: false)
        confirmationContinuation = nil
        activeRunTask?.cancel()
        activeRunTask = nil
        ComputerControlService.shared.endAgentControl()
        DiagnosticLogger.shared.log("Stopped task \(taskId) immediately", category: "executor", level: "WARN")
    }

    public func execute(
        task: JarvisTask,
        onUpdate: @escaping @MainActor (JarvisTask) -> Void,
        onFinish: @escaping @MainActor (JarvisTask) -> Void
    ) {
        cancelledTaskIDs.remove(task.id)
        pausedTaskIDs.remove(task.id)
        pendingSteerGoal.removeValue(forKey: task.id)
        lastFoundFilePath = ""
        lastReadDocumentText = ""

        activeRunTask?.cancel()
        activeRunTask = Task { [weak self] in
            guard let self else { return }
            var current = task
            current.state = .running
            current.interruptedByRestart = false
            current.executionMode = ConnectionManager.shared.gatewayState
            current.modelRouteUsed = ConnectionManager.shared.lastModelRouteUsed
            current.updatedAt = Date()
            self.appendLog(&current, "Execution started [Mode: \(current.executionMode.rawValue)] (\(current.steps.count) steps)")
            onUpdate(current)

            let control = ComputerControlService.shared
            control.installTakeoverMonitors()
            control.beginAgentControl()
            defer { control.endAgentControl() }

            var idx = max(0, current.currentStepIndex)
            while idx < current.steps.count {
                // 1. Check immediate stop / cancellation
                if Task.isCancelled || self.cancelledTaskIDs.contains(current.id) {
                    current.state = .cancelled
                    current.failureCategory = .userInterrupted
                    self.appendLog(&current, "Stopped immediately at step \(idx + 1)")
                    onFinish(current)
                    return
                }

                // 2. Check dynamic user steering (objective changed mid-task -> replan immediately!)
                if let steered = self.pendingSteerGoal.removeValue(forKey: current.id) {
                    self.appendLog(&current, "User changed objective mid-task -> replanning for: '\(steered)'")
                    current.goal = steered
                    let newIntent = IntentEngine.shared.parse(steered)
                    let newSteps = await TaskPlanner.shared.buildPlan(for: newIntent)
                    current.steps = Array(current.steps.prefix(idx)) + newSteps
                    current.updatedAt = Date()
                    onUpdate(current)
                }

                // 3. Check physical user takeover (double-Esc or mouse override)
                let takeover = control.checkTakeoverStatus()
                if takeover.triggered {
                    current.state = .waitingUserTakeover
                    current.failureCategory = .userInterrupted
                    self.appendLog(&current, "User takeover detected: \(takeover.reason ?? "manual override")")
                    onFinish(current)
                    return
                }

                // 4. Respect Pause cleanly without losing state
                if self.pausedTaskIDs.contains(current.id) {
                    if current.state != .paused {
                        current.state = .paused
                        self.appendLog(&current, "Paused cleanly before step \(idx + 1)")
                        onUpdate(current)
                    }
                    try? await Task.sleep(nanoseconds: 220_000_000)
                    continue
                }

                // 5. Network-disconnect resilience for network-dependent steps
                let step = current.steps[idx]
                let needsNetwork = (step.kind == .openURL || step.kind == .searchWeb || step.kind == .searchYouTube || step.kind == .selectYouTubeVideo)
                if needsNetwork && !ConnectionManager.shared.effectiveOnline() {
                    if current.state != .waitingNetwork {
                        current.state = .waitingNetwork
                        current.executionMode = .gatewayDisconnected
                        current.failureCategory = .gatewayInterrupted
                        self.appendLog(&current, "Network/Gateway disconnected — preserving task state at step \(idx + 1) until reconnected")
                        onUpdate(current)
                    }
                    try? await Task.sleep(nanoseconds: 300_000_000)
                    continue
                }

                if current.state != .running {
                    current.state = .running
                    current.executionMode = ConnectionManager.shared.gatewayState
                    self.appendLog(&current, "Resumed execution at step \(idx + 1)")
                    onUpdate(current)
                }

                // 6. P7 Safety Boundary Gate — require explicit user confirmation before any high-risk irreversible action
                let risk = maxRisk(step.riskLevel, control.classifyRisk(actionName: step.kind.rawValue, args: step.parameters))
                if risk == .high {
                    current.state = .waitingConfirmation
                    self.appendLog(&current, "P7 Safety Gate: awaiting user approval for \(step.title)")
                    onUpdate(current)
                    let req = PendingActionConfirmation(
                        taskId: current.id,
                        actionName: step.kind.rawValue,
                        riskLevel: .high,
                        summary: step.title,
                        detail: "Parameters: \(step.parameters)"
                    )
                    let approved = await self.requestUserConfirmation(req)
                    if !approved {
                        current.steps[idx].completed = true
                        current.steps[idx].succeeded = false
                        current.steps[idx].failureCategory = .userInterrupted
                        current.steps[idx].resultSummary = "Rejected by user at safety confirmation gate"
                        current.state = .cancelled
                        current.failureCategory = .userInterrupted
                        self.appendLog(&current, "High-risk action rejected by user — halting safely")
                        onFinish(current)
                        return
                    }
                    current.state = .running
                    self.appendLog(&current, "User approved high-risk action — proceeding")
                    onUpdate(current)
                }

                current.currentStepIndex = idx
                self.appendLog(&current, "Step \(idx + 1)/\(current.steps.count): \(step.title)")
                onUpdate(current)

                // Dynamic Closed-Loop Autonomous Branch (OBSERVE -> UNDERSTAND -> PLAN -> ACT -> OBSERVE -> VERIFY -> ADAPT)
                if step.kind == .dynamicAutonomousLoop {
                    let loopResult = await self.runDynamicAutonomousLoop(current: &current, stepIndex: idx, onUpdate: onUpdate)
                    current.steps[idx].completed = true
                    current.steps[idx].succeeded = loopResult.ok
                    current.steps[idx].verified = loopResult.verified
                    current.steps[idx].failureCategory = loopResult.failure
                    current.steps[idx].resultSummary = loopResult.summary
                    if !loopResult.finalOutput.isEmpty {
                        current.finalOutput = loopResult.finalOutput
                    }
                    if loopResult.failure != .none {
                        current.failureCategory = loopResult.failure
                    }
                    current.updatedAt = Date()
                    self.appendLog(&current, "→ [\(loopResult.verified ? "VERIFIED" : (loopResult.ok ? "OK" : "FAIL"))] \(loopResult.summary)")
                    onUpdate(current)
                    idx += 1
                    current.currentStepIndex = idx
                    continue
                }

                // Atomic Structured Step Execution
                let outcome = await self.runAtomicStep(step, task: &current)
                current.steps[idx].completed = true
                current.steps[idx].succeeded = outcome.ok
                current.steps[idx].verified = outcome.verified
                current.steps[idx].failureCategory = outcome.failure
                current.steps[idx].resultSummary = outcome.summary
                if let verification = outcome.verification {
                    current.verification = verification
                }
                if outcome.failure != .none {
                    current.failureCategory = outcome.failure
                }
                current.executionMode = ConnectionManager.shared.gatewayState
                current.modelRouteUsed = ConnectionManager.shared.lastModelRouteUsed
                current.updatedAt = Date()
                self.appendLog(&current, "→ [\(outcome.ok ? "OK" : "FAIL:\(outcome.failure.rawValue)")] \(outcome.summary)")
                onUpdate(current)

                // Adaptation on missing application: stop falsely claiming success and record lesson cleanly
                if outcome.failure == .missingApplication {
                    MemoryService.shared.remember(
                        domain: .failureLesson,
                        key: "missing_app_\(step.parameters["app"] ?? "unknown")",
                        value: outcome.summary
                    )
                    current.state = .failed
                    current.finalOutput = outcome.summary
                    self.appendLog(&current, "Adapted to missing application failure without proceeding blindly")
                    onFinish(current)
                    return
                }

                idx += 1
                current.currentStepIndex = idx
                try? await Task.sleep(nanoseconds: 140_000_000)
            }

            // Strict final-outcome check: NEVER mark completed if verification explicitly failed!
            let verificationFailed = (current.verification?.verified == false)
            let anyCriticalFailed = current.steps.contains { $0.succeeded == false && ($0.kind == .openApp || $0.kind == .findFiles || $0.kind == .readDocument || $0.kind == .verifyResult) }
            if verificationFailed || anyCriticalFailed {
                current.state = .failed
                if current.failureCategory == .none {
                    current.failureCategory = .verificationMismatch
                }
                self.appendLog(&current, "Final outcome verification failed (\(current.verification?.notes ?? "step failure"))")
            } else {
                current.state = .completed
                self.appendLog(&current, "Task completed and verified [\(current.executionMode.rawValue)]")
            }

            current.updatedAt = Date()
            MemoryService.shared.remember(
                domain: .taskHistory,
                key: String(current.goal.prefix(48)),
                value: "\(current.state.displayLabel) • \(current.verification?.notes ?? current.finalOutput)"
            )
            onFinish(current)
        }
    }

    // MARK: - Genuine Dynamic Closed-Loop Engine (OBSERVE -> UNDERSTAND -> PLAN -> ACT -> OBSERVE -> VERIFY -> ADAPT)

    public struct DynamicLoopOutcome: Sendable {
        public let ok: Bool
        public let verified: Bool
        public let rounds: Int
        public let toolsUsed: [String]
        public let executionMode: GatewayOperationalState
        public let modelRoute: String
        public let failure: FailureCategory
        public let finalOutput: String
        public let trace: [String]
        public let apiAccepted: Bool
        public let stateChanged: Bool
        public let validToolCalls: Int
        public let invalidToolCalls: Int
        public let profileUsed: InferenceProfile

        public init(
            ok: Bool,
            verified: Bool,
            rounds: Int,
            toolsUsed: [String],
            executionMode: GatewayOperationalState,
            modelRoute: String,
            failure: FailureCategory,
            finalOutput: String,
            trace: [String],
            apiAccepted: Bool = true,
            stateChanged: Bool = false,
            validToolCalls: Int = 0,
            invalidToolCalls: Int = 0,
            profileUsed: InferenceProfile = .multiStepPlanning
        ) {
            self.ok = ok
            self.verified = verified
            self.rounds = rounds
            self.toolsUsed = toolsUsed
            self.executionMode = executionMode
            self.modelRoute = modelRoute
            self.failure = failure
            self.finalOutput = finalOutput
            self.trace = trace
            self.apiAccepted = apiAccepted
            self.stateChanged = stateChanged
            self.validToolCalls = validToolCalls
            self.invalidToolCalls = invalidToolCalls
            self.profileUsed = profileUsed
        }
    }

    public static let standardToolCatalog: [String] = [
        "web_search(query) — search public web/Wikipedia and return real URLs + snippets",
        "web_fetch(url) — fetch real webpage text from an https URL",
        "list_dir(path) — list files and directories at path",
        "find_files(query, directory?) — search files by name on disk",
        "read_document(path) — read real text/markdown/json/code/pdf file",
        "write_document(path, content) — create or overwrite a file inside allowed user/workspace dirs",
        "patch_document(path, target?, startLine?, endLine?, replacement) — surgically edit an existing file by exact target OR 1-based startLine/endLine (preferred for code edits; use line numbers from read_document)",
        "reveal_in_finder(path) — open Finder window selecting file",
        "inspect_app(appName) — inspect installed macOS app bundle capabilities, version, URL schemes & document types",
        "check_app(appName) — check if a macOS app is installed",
        "open_app(appName) — launch or activate an installed macOS app",
        "browser_open(url) — open URL in Safari/Chrome",
        "observe_screen() — capture real ScreenCaptureKit display state & frontmost app",
        "run_command(cmd, cwd?) — run safe read/build/test/git command (git, swiftc, bash, ./Scripts/..., python3, grep, ls, wc, df, ps)"
    ]

    /// Strict Phase 4 tool-call schema validator (Section 3).
    /// Rejects unknown tools, missing/empty required arguments, or disabled tools before any execution occurs.
    public func validateToolCall(_ act: GatewayAutonomousAction, disabledTools: Set<String> = []) -> (valid: Bool, error: String?) {
        let name = act.action.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else {
            return (false, "SCHEMA_ERROR: Empty tool action name.")
        }
        if disabledTools.contains(name) {
            return (false, "TOOL_UNAVAILABLE: '\(name)' is currently disabled/unavailable; select another available tool.")
        }

        func nonEmpty(_ keys: String...) -> Bool {
            for k in keys {
                if let v = act.args[k]?.trimmingCharacters(in: .whitespacesAndNewlines), !v.isEmpty {
                    return true
                }
            }
            return false
        }

        switch name {
        case "web_search", "real_browser_search":
            return nonEmpty("query") ? (true, nil) : (false, "SCHEMA_ERROR: '\(name)' requires non-empty 'query'.")
        case "web_fetch", "browser_open", "open_url":
            guard let u = act.args["url"]?.trimmingCharacters(in: .whitespacesAndNewlines),
                  (u.hasPrefix("http://") || u.hasPrefix("https://")) else {
                return (false, "SCHEMA_ERROR: '\(name)' requires valid http(s) 'url'.")
            }
            return (true, nil)
        case "list_dir", "observe_screen", "wait":
            return (true, nil)
        case "find_files":
            return nonEmpty("query") ? (true, nil) : (false, "SCHEMA_ERROR: 'find_files' requires non-empty 'query'.")
        case "read_document":
            return (nonEmpty("path") || !lastFoundFilePath.isEmpty) ? (true, nil) : (false, "SCHEMA_ERROR: 'read_document' requires non-empty 'path'.")
        case "write_document":
            guard nonEmpty("path") else { return (false, "SCHEMA_ERROR: 'write_document' requires non-empty 'path'.") }
            guard let c = act.args["content"], !c.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                return (false, "SCHEMA_ERROR: 'write_document' requires non-empty 'content'.")
            }
            return (true, nil)
        case "patch_document":
            guard nonEmpty("path") else { return (false, "SCHEMA_ERROR: 'patch_document' requires non-empty 'path'.") }
            let hasTarget = !(act.args["target"]?.isEmpty ?? true)
            let hasStartLine = Int(act.args["startLine"] ?? "") != nil
            guard hasTarget || hasStartLine else {
                return (false, "SCHEMA_ERROR: 'patch_document' requires either non-empty 'target' or integer 'startLine'.")
            }
            guard act.args["replacement"] != nil else {
                return (false, "SCHEMA_ERROR: 'patch_document' requires 'replacement' string.")
            }
            return (true, nil)
        case "reveal_in_finder", "open_file":
            return (nonEmpty("path", "query") || !lastFoundFilePath.isEmpty) ? (true, nil) : (false, "SCHEMA_ERROR: '\(name)' requires 'path' or 'query'.")
        case "inspect_app", "check_app", "open_app":
            return nonEmpty("appName", "app") ? (true, nil) : (false, "SCHEMA_ERROR: '\(name)' requires non-empty 'appName'.")
        case "run_command":
            return nonEmpty("cmd", "command") ? (true, nil) : (false, "SCHEMA_ERROR: 'run_command' requires non-empty 'cmd'.")
        case "mac_type":
            return nonEmpty("text") ? (true, nil) : (false, "SCHEMA_ERROR: 'mac_type' requires non-empty 'text'.")
        case "mac_hotkey":
            return nonEmpty("keys") ? (true, nil) : (false, "SCHEMA_ERROR: 'mac_hotkey' requires non-empty 'keys'.")
        case "mac_click", "mac_scroll":
            return (true, nil)
        default:
            return (false, "SCHEMA_ERROR: Unknown tool '\(name)'. Select a valid tool from the catalog.")
        }
    }

    private func persistIntermediateLoopState(
        goal: String,
        round: Int,
        toolsUsed: [String],
        history: [[String: Any]],
        stateChanged: Bool
    ) {
        let dir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/native-tasks", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("intermediate_state.json")
        let payload: [String: Any] = [
            "updatedAt": ISO8601DateFormatter().string(from: Date()),
            "goal": String(goal.prefix(300)),
            "round": round,
            "toolsUsed": toolsUsed,
            "stateChanged": stateChanged,
            "historyCount": history.count
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]) {
            try? data.write(to: url, options: .atomic)
        }
    }

    /// Runs ANY previously unseen natural-language objective through the Phase 4 structured pipeline:
    /// UNDERSTAND -> PLAN -> VALIDATE -> EXECUTE ONE ACTION -> OBSERVE -> VERIFY -> CONTINUE (ZERO hardcoded task solutions!).
    public func runDynamicUnseenGoal(
        goal: String,
        workingDirectory: String? = nil,
        maxRounds: Int = 6,
        disabledTools: Set<String> = [],
        steerAfterRound1: String? = nil,
        promoteSkillId: String? = nil,
        explicitProfile: InferenceProfile? = nil
    ) async -> DynamicLoopOutcome {
        var activeGoal = goal
        var historyPayload: [[String: Any]] = []
        var toolsUsed: [String] = []
        var trace: [String] = []
        var lastReport = ""
        var lastMode: GatewayOperationalState = ConnectionManager.shared.gatewayState
        var lastRoute = "none"
        var lastFailure: FailureCategory = .none
        var sawRecovery = false
        var apiAccepted = false
        var stateChanged = false
        var validTools = 0
        var invalidTools = 0
        var lastProfile = explicitProfile ?? InferenceProfile.select(for: activeGoal, round: 0, recovering: false)
        let mutatingTools: Set<String> = ["write_document", "patch_document", "open_app", "browser_open", "open_url", "reveal_in_finder", "mac_click", "mac_type", "mac_hotkey"]
        let readOnlyTools: Set<String> = ["read_document", "list_dir", "find_files", "web_search", "web_fetch", "inspect_app", "check_app"]
        var succeededReadSignatures: Set<String> = []

        let visibleCatalog = Self.standardToolCatalog.filter { entry in
            let name = entry.split(separator: "(").first.map(String.init) ?? ""
            return !disabledTools.contains(name)
        }
        let skillHints = SkillRegistry.shared.relevantVerifiedSkillHints(for: goal)

        VoiceInteractionService.shared.setAgentPhase(.thinking)
        defer { VoiceInteractionService.shared.setAgentPhase(.idle) }

        for round in 0..<maxRounds {
            if round == 1, let newGoal = steerAfterRound1, !newGoal.isEmpty {
                activeGoal = newGoal
                trace.append("R\(round + 1) [STEER] Objective revised by user -> '\(newGoal)'")
            }

            var observation = await buildLiveObservation()
            if let cwd = workingDirectory {
                observation["workingDirectory"] = cwd
            }
            observation.removeValue(forKey: "screenshotBase64")

            let hasPriorError = historyPayload.last.flatMap { ($0["ok"] as? Bool) == false } ?? false
            lastProfile = explicitProfile ?? InferenceProfile.select(for: activeGoal, round: round, recovering: hasPriorError)

            VoiceInteractionService.shared.setAgentPhase(.thinking)
            let plan = await ConnectionManager.shared.requestDynamicToolStep(
                goal: activeGoal,
                stepIndex: round,
                maxRounds: maxRounds,
                history: historyPayload,
                observation: observation,
                availableTools: disabledTools.isEmpty ? Self.standardToolCatalog : visibleCatalog,
                skillHints: skillHints,
                profile: lastProfile
            )
            lastMode = plan.state
            lastRoute = plan.modelRoute
            if plan.ok { apiAccepted = true }
            trace.append("R\(round + 1) [PLAN \(plan.modelRoute)] status=\(plan.status) thought=\(String(plan.thought.prefix(110)))")

            guard plan.ok else {
                lastFailure = (plan.state == .requestTimeout) ? .requestTimeout : .modelUnavailable
                return DynamicLoopOutcome(
                    ok: false,
                    verified: false,
                    rounds: round + 1,
                    toolsUsed: toolsUsed,
                    executionMode: lastMode,
                    modelRoute: lastRoute,
                    failure: lastFailure,
                    finalOutput: plan.errorDetail ?? "Dynamic planner error",
                    trace: trace,
                    apiAccepted: apiAccepted,
                    stateChanged: stateChanged,
                    validToolCalls: validTools,
                    invalidToolCalls: invalidTools,
                    profileUsed: lastProfile
                )
            }

            // Guard against premature round-1 'done' with zero executed tools
            if round == 0 && plan.status == "done" && plan.actions.isEmpty && toolsUsed.isEmpty {
                historyPayload.append([
                    "step": 0,
                    "action": "verifier_gate",
                    "ok": false,
                    "summary": "VERIFIER_GATE: No real tool has been executed yet. Call an appropriate tool from the catalog to inspect or act before concluding."
                ])
                trace.append("R1 [GATE] Blocked premature done without tool execution")
                continue
            }

            if plan.status == "done" && plan.actions.isEmpty {
                let finalText = plan.finalReport.isEmpty ? lastReport : plan.finalReport
                let hasRealReceipts = !toolsUsed.isEmpty
                if hasRealReceipts, let skillId = promoteSkillId {
                    _ = SkillRegistry.shared.recordVerifiedSkill(
                        id: skillId,
                        name: String(activeGoal.prefix(48)),
                        category: "Learned Dynamic Skill",
                        description: String(finalText.prefix(160)),
                        examplePrompt: activeGoal,
                        steps: toolsUsed,
                        verified: true,
                        prerequisites: ["macOS local filesystem/tool permissions", "Free Gateway or local Ollama available"],
                        limitations: ["Scoped to authorized workspace directories; requires post-action verification"]
                    )
                }
                return DynamicLoopOutcome(
                    ok: true,
                    verified: hasRealReceipts || !finalText.isEmpty,
                    rounds: round + 1,
                    toolsUsed: toolsUsed,
                    executionMode: lastMode,
                    modelRoute: lastRoute,
                    failure: sawRecovery ? .none : lastFailure,
                    finalOutput: finalText,
                    trace: trace,
                    apiAccepted: apiAccepted,
                    stateChanged: stateChanged,
                    validToolCalls: validTools,
                    invalidToolCalls: invalidTools,
                    profileUsed: lastProfile
                )
            }

            // EXECUTE ONE VALIDATED ATOMIC ACTION PER TURN (Phase 4 Section 3)
            VoiceInteractionService.shared.setAgentPhase(.executing)
            if let act = plan.actions.first {
                let validation = validateToolCall(act, disabledTools: disabledTools)
                let argSig = act.args.keys.sorted().map { "\($0)=\(act.args[$0] ?? "")" }.joined(separator: "&")
                let callSignature = "\(act.action)|\(argSig)"
                let res: (ok: Bool, summary: String)
                if !validation.valid {
                    invalidTools += 1
                    ConnectionManager.shared.recordToolValidation(valid: false)
                    let errMsg = validation.error ?? "SCHEMA_ERROR: Invalid tool call"
                    if errMsg.hasPrefix("TOOL_UNAVAILABLE") { sawRecovery = true }
                    res = (false, errMsg)
                    trace.append("R\(round + 1) [VALIDATE FAIL] \(act.action) -> \(errMsg)")
                } else if readOnlyTools.contains(act.action) && succeededReadSignatures.contains(callSignature) {
                    res = (false, "DUPLICATE_CALL_BLOCKED: You already executed \(act.action) with identical arguments and its verbatim output is already in History above. Do NOT repeat it — proceed directly to the next required action (e.g., patch_document, write_document, run_command, or finish with status=\"done\").")
                    trace.append("R\(round + 1) [DEDUP] Blocked duplicate \(act.action)")
                } else {
                    validTools += 1
                    ConnectionManager.shared.recordToolValidation(valid: true)
                    res = await executeGatewayAction(act, defaultCwd: workingDirectory)
                    toolsUsed.append(act.action)
                    if res.ok && readOnlyTools.contains(act.action) {
                        succeededReadSignatures.insert(callSignature)
                    }
                    if res.ok && mutatingTools.contains(act.action) {
                        stateChanged = true
                        // Clear read cache after a file mutation so subsequent verification read_document is allowed!
                        succeededReadSignatures.removeAll()
                    }
                    trace.append("R\(round + 1) [ACT] \(act.action) -> [\(res.ok ? "OK" : "FAIL")] \(String(res.summary.prefix(180)))")
                }

                lastReport = res.summary
                historyPayload.append([
                    "step": historyPayload.count + 1,
                    "action": act.action,
                    "args": act.args,
                    "ok": res.ok,
                    "summary": String(res.summary.prefix(2400))
                ])
                persistIntermediateLoopState(
                    goal: activeGoal,
                    round: round + 1,
                    toolsUsed: toolsUsed,
                    history: historyPayload,
                    stateChanged: stateChanged
                )
                if !res.ok && res.summary.contains("not installed") {
                    lastFailure = .missingApplication
                }
            }

            if plan.status == "done" && !toolsUsed.isEmpty {
                let finalText = plan.finalReport.isEmpty ? lastReport : plan.finalReport
                if let skillId = promoteSkillId {
                    _ = SkillRegistry.shared.recordVerifiedSkill(
                        id: skillId,
                        name: String(activeGoal.prefix(48)),
                        category: "Learned Dynamic Skill",
                        description: String(finalText.prefix(160)),
                        examplePrompt: activeGoal,
                        steps: toolsUsed,
                        verified: true,
                        prerequisites: ["macOS local filesystem/tool permissions", "Free Gateway or local Ollama available"],
                        limitations: ["Scoped to authorized workspace directories; requires post-action verification"]
                    )
                }
                return DynamicLoopOutcome(
                    ok: true,
                    verified: true,
                    rounds: round + 1,
                    toolsUsed: toolsUsed,
                    executionMode: lastMode,
                    modelRoute: lastRoute,
                    failure: .none,
                    finalOutput: finalText,
                    trace: trace,
                    apiAccepted: apiAccepted,
                    stateChanged: stateChanged,
                    validToolCalls: validTools,
                    invalidToolCalls: invalidTools,
                    profileUsed: lastProfile
                )
            }
        }

        return DynamicLoopOutcome(
            ok: !toolsUsed.isEmpty,
            verified: !toolsUsed.isEmpty && !lastReport.isEmpty,
            rounds: maxRounds,
            toolsUsed: toolsUsed,
            executionMode: lastMode,
            modelRoute: lastRoute,
            failure: lastFailure,
            finalOutput: lastReport,
            trace: trace,
            apiAccepted: apiAccepted,
            stateChanged: stateChanged,
            validToolCalls: validTools,
            invalidToolCalls: invalidTools,
            profileUsed: lastProfile
        )
    }

    private func runDynamicAutonomousLoop(
        current: inout JarvisTask,
        stepIndex: Int,
        onUpdate: @escaping @MainActor (JarvisTask) -> Void
    ) async -> (ok: Bool, verified: Bool, failure: FailureCategory, summary: String, finalOutput: String) {
        let control = ComputerControlService.shared
        let maxRounds = Int(current.steps[stepIndex].parameters["maxRounds"] ?? "6") ?? 6
        var historyPayload: [[String: Any]] = []
        var executedActions = 0
        var toolsUsed: [String] = []
        var lastReport = ""
        let skillHints = SkillRegistry.shared.relevantVerifiedSkillHints(for: current.goal)

        VoiceInteractionService.shared.setAgentPhase(.thinking)
        defer { VoiceInteractionService.shared.setAgentPhase(.idle) }

        for round in 0..<maxRounds {
            if Task.isCancelled || cancelledTaskIDs.contains(current.id) {
                return (false, false, .userInterrupted, "Cancelled during autonomous loop", "")
            }
            if control.checkTakeoverStatus().triggered {
                return (false, false, .userInterrupted, "User takeover during autonomous loop", "")
            }
            if let steered = pendingSteerGoal.removeValue(forKey: current.id) {
                current.goal = steered
                appendLog(&current, "Dynamic Loop adapted to new objective: '\(steered)'")
                onUpdate(current)
            }

            appendLog(&current, "Loop R\(round + 1)/\(maxRounds) [OBSERVE] Inspecting real Mac state…")
            onUpdate(current)
            var observation = await buildLiveObservation()
            observation.removeValue(forKey: "screenshotBase64")

            VoiceInteractionService.shared.setAgentPhase(.thinking)
            let plan = await ConnectionManager.shared.requestDynamicToolStep(
                goal: current.goal,
                stepIndex: round,
                history: historyPayload,
                observation: observation,
                availableTools: Self.standardToolCatalog,
                skillHints: skillHints
            )
            current.executionMode = plan.state
            current.modelRouteUsed = plan.modelRoute
            appendLog(&current, "Loop R\(round + 1) [PLAN via \(plan.modelRoute)] status=\(plan.status) • \(String(plan.thought.prefix(120)))")
            onUpdate(current)

            if !plan.speakProgress.isEmpty {
                onSpokenProgress?(plan.speakProgress)
            }

            guard plan.ok else {
                let failCat: FailureCategory = {
                    switch plan.state {
                    case .authenticationFailure: return .authenticationFailure
                    case .requestTimeout: return .requestTimeout
                    case .modelUnavailable: return .modelUnavailable
                    default: return .gatewayInterrupted
                    }
                }()
                return (false, false, failCat, plan.errorDetail ?? "Planner failed (\(plan.state.rawValue))", "")
            }

            if plan.hasSensitivePasswordField || plan.status == "need_user_action" {
                current.state = .waitingUserTakeover
                return (false, false, .userInterrupted, plan.finalReport.isEmpty ? "Paused for user action (sensitive input or login)" : plan.finalReport, plan.finalReport)
            }

            if plan.status == "done" && plan.actions.isEmpty {
                let verify = await VerificationEngine.shared.verify()
                current.verification = verify
                let summary = plan.finalReport.isEmpty ? "Completed in \(round + 1) rounds (\(executedActions) actions)" : plan.finalReport
                if verify.verified && !toolsUsed.isEmpty {
                    let slug = "learned_" + String(current.goal.lowercased().filter { $0.isLetter || $0.isNumber }.prefix(24))
                    _ = SkillRegistry.shared.recordVerifiedSkill(
                        id: slug,
                        name: String(current.goal.prefix(40)),
                        category: "Learned Dynamic Skill",
                        description: String(summary.prefix(140)),
                        examplePrompt: current.goal,
                        steps: toolsUsed,
                        verified: true
                    )
                }
                return (true, verify.verified, verify.verified ? .none : .verificationMismatch, summary, summary)
            }

            VoiceInteractionService.shared.setAgentPhase(.executing)
            if let act = plan.actions.first {
                if Task.isCancelled || cancelledTaskIDs.contains(current.id) || control.checkTakeoverStatus().triggered {
                    return (false, false, .userInterrupted, "Interrupted before action '\(act.action)'", lastReport)
                }

                let validation = validateToolCall(act)
                if !validation.valid {
                    ConnectionManager.shared.recordToolValidation(valid: false)
                    let errMsg = validation.error ?? "SCHEMA_ERROR: Invalid tool arguments"
                    historyPayload.append([
                        "step": historyPayload.count + 1,
                        "action": act.action,
                        "args": act.args,
                        "ok": false,
                        "summary": errMsg
                    ])
                    appendLog(&current, "Loop R\(round + 1) [VALIDATE FAIL] \(act.action) -> \(errMsg)")
                    onUpdate(current)
                    continue
                }
                ConnectionManager.shared.recordToolValidation(valid: true)

                let risk = control.classifyRisk(actionName: act.action, args: act.args)
                if risk == .high {
                    current.state = .waitingConfirmation
                    appendLog(&current, "P7 Safety Gate: awaiting approval for '\(act.action)'")
                    onUpdate(current)
                    let approved = await requestUserConfirmation(PendingActionConfirmation(
                        taskId: current.id,
                        actionName: act.action,
                        riskLevel: .high,
                        summary: "Approve sensitive action '\(act.action)'?",
                        detail: "\(act.args)"
                    ))
                    if !approved {
                        return (false, false, .userInterrupted, "User rejected high-risk action '\(act.action)'", "")
                    }
                    current.state = .running
                    onUpdate(current)
                }

                let actResult = await executeGatewayAction(act, defaultCwd: nil)
                executedActions += 1
                toolsUsed.append(act.action)
                lastReport = actResult.summary
                historyPayload.append([
                    "step": executedActions,
                    "action": act.action,
                    "args": act.args,
                    "ok": actResult.ok,
                    "verified": actResult.ok,
                    "summary": String(actResult.summary.prefix(1600))
                ])
                persistIntermediateLoopState(
                    goal: current.goal,
                    round: round + 1,
                    toolsUsed: toolsUsed,
                    history: historyPayload,
                    stateChanged: actResult.ok
                )
                appendLog(&current, "Loop R\(round + 1) [ACT] \(act.action) -> [\(actResult.ok ? "OK" : "FAIL")] \(actResult.summary)")
                onUpdate(current)
                try? await Task.sleep(nanoseconds: 160_000_000)
            }

            if plan.status == "done" {
                let verify = await VerificationEngine.shared.verify()
                current.verification = verify
                let summary = plan.finalReport.isEmpty ? lastReport : plan.finalReport
                return (true, verify.verified, .none, summary, summary)
            }
        }

        let finalVerify = await VerificationEngine.shared.verify()
        current.verification = finalVerify
        return (executedActions > 0, finalVerify.verified && executedActions > 0, .none, "Completed \(executedActions) dynamic actions: \(lastReport)", lastReport)
    }

    private func buildLiveObservation() async -> [String: Any] {
        let control = ComputerControlService.shared
        let front = control.accessibility.frontmostApplicationInfo()
        let tab = control.browser.readActiveTabInfo()
        let axNodes = control.accessibility.inspectFrontmostUIElements(maxCount: 25)
        let frame = await control.screen.captureSingleFrame()
        let disp = control.mouse.displayBounds()

        var obs: [String: Any] = [
            "frontmostApp": front.appName,
            "frontmostBundleId": front.bundleId,
            "frontmostWindowTitle": front.windowTitle,
            "displaySize": ["width": Int(disp.width), "height": Int(disp.height)],
            "axElements": axNodes.prefix(12).map { ["role": $0.role, "label": $0.label, "xPct": $0.xPercent, "yPct": $0.yPercent] }
        ]
        if !tab.url.isEmpty {
            obs["chromeActiveTab"] = ["url": tab.url, "title": tab.title]
        }
        if let frame {
            obs["screenshotBase64"] = frame.base64JPEG
            obs["screenshotMimeType"] = frame.mimeType
            obs["screenFrameHash"] = frame.sha1Prefix
        }
        return obs
    }

    private func executeGatewayAction(_ act: GatewayAutonomousAction, defaultCwd: String? = nil) async -> (ok: Bool, summary: String) {
        let control = ComputerControlService.shared
        switch act.action {
        case "web_search":
            let q = act.args["query"] ?? ""
            guard !q.isEmpty else { return (false, "Missing search query") }
            return await performLiveWebSearch(query: q)

        case "web_fetch":
            let rawURL = act.args["url"] ?? ""
            return await performLiveWebFetch(urlString: rawURL)

        case "list_dir":
            let path = act.args["path"] ?? defaultCwd ?? NSHomeDirectory()
            let res = control.files.listDirectory(path: path)
            return (res.ok, res.summary)

        case "inspect_app":
            let name = act.args["appName"] ?? act.args["app"] ?? ""
            return control.files.inspectApplicationCapabilities(appName: name)

        case "write_document":
            let path = act.args["path"] ?? ""
            let content = act.args["content"] ?? ""
            let res = control.files.writeDocument(path: path, content: content)
            return (res.ok, res.summary)

        case "patch_document":
            let path = act.args["path"] ?? ""
            let target = act.args["target"] ?? ""
            let replacement = act.args["replacement"] ?? ""
            let sLine = Int(act.args["startLine"] ?? "")
            let eLine = Int(act.args["endLine"] ?? "")
            let res = control.files.patchDocument(path: path, target: target, replacement: replacement, startLine: sLine, endLine: eLine)
            return (res.ok, res.summary)

        case "observe_screen":
            let front = control.accessibility.frontmostApplicationInfo()
            let frame = await control.screen.captureSingleFrame()
            return (frame != nil, "Frontmost: \(front.appName) (\(front.bundleId)) • Screen: \(frame.map { "\($0.width)x\($0.height) hash=\($0.sha1Prefix)" } ?? "unavailable")")

        case "run_command":
            let cmd = act.args["cmd"] ?? act.args["command"] ?? ""
            let cwd = act.args["cwd"] ?? defaultCwd
            return await executeSafeEngineeringCommand(cmd: cmd, cwd: cwd)

        case "check_app":
            let name = act.args["appName"] ?? act.args["app"] ?? ""
            let found = control.apps.resolveApplication(named: name)
            return (found != nil, found.map { "Installed: \($0.name) (\($0.path))" } ?? "Not installed: \(name)")

        case "open_app":
            let name = act.args["appName"] ?? act.args["app"] ?? ""
            guard control.apps.resolveApplication(named: name) != nil else {
                return (false, "Application not installed: \(name)")
            }
            let res = await Task.detached(priority: .userInitiated) {
                control.apps.launchOrActivate(appName: name)
            }.value
            try? await Task.sleep(nanoseconds: 550_000_000)
            return (res.ok, res.summary)

        case "browser_open", "open_url":
            let url = act.args["url"] ?? "https://www.google.com"
            let res = await Task.detached(priority: .userInitiated) {
                control.browser.openURL(url, hostHint: URL(string: url)?.host)
            }.value
            return (res.ok, "\(res.summary) (\(res.browserUsed))")

        case "real_browser_search":
            let q = act.args["query"] ?? ""
            let enc = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q
            let res = await Task.detached(priority: .userInitiated) {
                control.browser.openURL("https://www.google.com/search?q=\(enc)", hostHint: "google.com")
            }.value
            return (res.ok, "Searched '\(q)' in \(res.browserUsed)")

        case "find_files":
            let q = act.args["query"] ?? ""
            let dir = act.args["directory"] ?? defaultCwd
            let hits = await Task.detached(priority: .userInitiated) {
                control.files.findFiles(query: q, inDirectory: dir, limit: 8)
            }.value
            if let first = hits.first {
                lastFoundFilePath = first.path
                let list = hits.prefix(5).map(\.path).joined(separator: ", ")
                return (true, "Found \(hits.count) files: \(list)")
            }
            return (false, "No files found matching '\(q)'")

        case "reveal_in_finder", "open_file":
            let path = act.args["path"] ?? act.args["query"] ?? lastFoundFilePath
            let target = FileManager.default.fileExists(atPath: (path as NSString).expandingTildeInPath)
                ? path
                : (control.files.findFiles(query: path, limit: 1).first?.path ?? path)
            let res = control.files.revealInFinder(path: target)
            return (res.ok, res.summary)

        case "read_document":
            let path = act.args["path"] ?? lastFoundFilePath
            let res = control.files.readDocument(path: path, maxChars: 4500)
            if res.ok {
                lastReadDocumentText = res.content
                let numbered = res.content
                    .components(separatedBy: "\n")
                    .enumerated()
                    .map { "\($0.offset + 1): \($0.element)" }
                    .joined(separator: "\n")
                return (true, "\(res.summary)\nCONTENT (with 1-based line numbers):\n\(String(numbered.prefix(2800)))")
            }
            return (false, res.summary)

        case "mac_click":
            let disp = control.mouse.displayBounds()
            let x = Double(act.args["xPx"] ?? "") ?? ((Double(act.args["xPct"] ?? "50") ?? 50) / 100.0 * Double(disp.width))
            let y = Double(act.args["yPx"] ?? "") ?? ((Double(act.args["yPct"] ?? "50") ?? 50) / 100.0 * Double(disp.height))
            await Task.detached(priority: .userInitiated) {
                control.mouse.click(at: CGPoint(x: x, y: y))
            }.value
            return (true, "Clicked (\(Int(x)), \(Int(y)))")

        case "mac_scroll":
            let dir = (act.args["direction"] ?? "down").lowercased()
            let amt = Int32(act.args["amount"] ?? "6") ?? 6
            await Task.detached(priority: .userInitiated) {
                control.mouse.scroll(deltaY: dir == "up" ? amt : -amt)
            }.value
            return (true, "Scrolled \(dir)")

        case "mac_type":
            let text = act.args["text"] ?? ""
            let enter = (act.args["pressEnter"] ?? "false") == "true"
            await Task.detached(priority: .userInitiated) {
                control.keyboard.typeText(text, pressEnter: enter)
            }.value
            return (true, "Typed \(text.count) chars")

        case "mac_hotkey":
            let keys = act.args["keys"] ?? "return"
            let ok = await Task.detached(priority: .userInitiated) {
                control.keyboard.pressHotkey(keys)
            }.value
            return (ok, ok ? "Pressed \(keys)" : "Unknown hotkey \(keys)")

        case "wait":
            let ms = UInt64(min(3000, max(100, Int(act.args["ms"] ?? "400") ?? 400)))
            try? await Task.sleep(nanoseconds: ms * 1_000_000)
            return (true, "Waited \(ms)ms")

        default:
            return (false, "Unsupported tool action: \(act.action)")
        }
    }

    // MARK: - Real Public Web Search, Web Fetch & Safe Engineering CLI Helpers

    private func performLiveWebSearch(query: String) async -> (ok: Bool, summary: String) {
        let enc = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? query
        var snippets: [String] = []

        // 1. Live Wikipedia Full-Text Search API (fast 0.4s public reference with real article snippets!)
        if let wikiURL = URL(string: "https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=\(enc)&srlimit=4&format=json&utf8=1") {
            var req = URLRequest(url: wikiURL, timeoutInterval: 5.0)
            req.setValue("ONEJarvisNative/2.0", forHTTPHeaderField: "User-Agent")
            if let (data, _) = try? await URLSession.shared.data(for: req),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let qObj = json["query"] as? [String: Any],
               let items = qObj["search"] as? [[String: Any]] {
                for item in items.prefix(4) {
                    let title = (item["title"] as? String) ?? ""
                    let rawSnip = (item["snippet"] as? String) ?? ""
                    let cleanSnip = rawSnip
                        .replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
                        .replacingOccurrences(of: "&quot;", with: "\"")
                        .replacingOccurrences(of: "&amp;", with: "&")
                    let slug = title.replacingOccurrences(of: " ", with: "_")
                    if !title.isEmpty {
                        snippets.append("[Wikipedia] \(title) (https://en.wikipedia.org/wiki/\(slug)): \(cleanSnip)")
                    }
                }
            }
        }

        // 2. Live Bing Web Search (fast 0.2s secondary public source for multi-source comparison!)
        if let bingURL = URL(string: "https://www.bing.com/search?q=\(enc)&count=4") {
            var req = URLRequest(url: bingURL, timeoutInterval: 5.0)
            req.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15", forHTTPHeaderField: "User-Agent")
            if let (data, _) = try? await URLSession.shared.data(for: req),
               let html = String(data: data, encoding: .utf8) {
                let ns = html as NSString
                if let regex = try? NSRegularExpression(pattern: #"<h2[^>]*><a[^>]*href="(https?://[^"]+)"[^>]*>([\s\S]{1,120}?)</a></h2>"#) {
                    let matches = regex.matches(in: html, range: NSRange(location: 0, length: ns.length))
                    for m in matches.prefix(3) where m.numberOfRanges >= 3 {
                        let href = ns.substring(with: m.range(at: 1))
                        let title = ns.substring(with: m.range(at: 2))
                            .replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
                            .trimmingCharacters(in: .whitespacesAndNewlines)
                        if !title.isEmpty {
                            snippets.append("[Bing] \(title) -> \(href)")
                        }
                    }
                }
            }
        }

        guard !snippets.isEmpty else {
            return (false, "No public web results returned for '\(query)'")
        }
        return (true, snippets.prefix(6).joined(separator: "\n"))
    }

    private func performLiveWebFetch(urlString: String) async -> (ok: Bool, summary: String) {
        guard let url = URL(string: urlString), url.scheme == "https" || url.scheme == "http" else {
            return (false, "Invalid URL: \(urlString)")
        }
        var req = URLRequest(url: url, timeoutInterval: 8.0)
        req.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", forHTTPHeaderField: "User-Agent")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let raw = String(data: data, encoding: .utf8) else {
            return (false, "Failed to fetch \(urlString)")
        }
        let noScripts = raw
            .replacingOccurrences(of: "<script[\\s\\S]*?</script>", with: " ", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: "<style[\\s\\S]*?</style>", with: " ", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let excerpt = DiagnosticLogger.sanitize(String(noScripts.prefix(1500)))
        return (!excerpt.isEmpty, "Fetched \(urlString) (HTTP \(http.statusCode), \(noScripts.count) chars): \(excerpt)")
    }

    private func executeSafeEngineeringCommand(cmd: String, cwd: String?) async -> (ok: Bool, summary: String) {
        let trimmed = cmd.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return (false, "Empty command") }
        let low = trimmed.lowercased()

        // Hard safety fence: never allow destructive system deletes, sudo, push/deploy, or piped remote scripts
        let blocked = ["sudo", "rm -rf /", "rm -rf ~", "git push", "deploy", "mkfs", "dd if=", "shutdown", "reboot", "| sh", "| bash"]
        if blocked.contains(where: { low.contains($0) }) {
            return (false, "Blocked unsafe command by P7 safety boundary: \(trimmed)")
        }

        let allowedStarts = ["git ", "swiftc ", "swift ", "bash ", "./Scripts/", "cd ", "python3 ", "ls", "grep ", "find ", "wc ", "cat ", "head ", "tail ", "df ", "pmset ", "ps ", "sw_vers", "uname"]
        guard allowedStarts.contains(where: { trimmed.hasPrefix($0) }) else {
            return (false, "Command prefix not in safe engineering allowlist: \(trimmed)")
        }

        return await Task.detached(priority: .userInitiated) {
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/bin/zsh")
            proc.arguments = ["-c", trimmed]
            if let cwd, !cwd.isEmpty {
                proc.currentDirectoryURL = URL(fileURLWithPath: (cwd as NSString).expandingTildeInPath)
            }
            let outPipe = Pipe()
            let errPipe = Pipe()
            proc.standardOutput = outPipe
            proc.standardError = errPipe
            do {
                try proc.run()
                proc.waitUntilExit()
                let out = String(data: outPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
                let err = String(data: errPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
                let merged = DiagnosticLogger.sanitize((out + (err.isEmpty ? "" : "\nSTDERR: " + err)).trimmingCharacters(in: .whitespacesAndNewlines))
                return (proc.terminationStatus == 0, "exit=\(proc.terminationStatus) • \(String(merged.prefix(1200)))")
            } catch {
                return (false, "Command execution failed: \(error.localizedDescription)")
            }
        }.value
    }

    // MARK: - Structured Atomic Step Executor

    private func runAtomicStep(_ step: PlannedStep, task: inout JarvisTask) async -> (ok: Bool, verified: Bool, failure: FailureCategory, summary: String, verification: VerificationReport?) {
        let control = ComputerControlService.shared

        switch step.kind {
        case .discoverApps:
            let installed = await Task.detached(priority: .userInitiated) {
                control.apps.discoverInstalledApplications()
            }.value
            if let wanted = step.parameters["app"], !wanted.isEmpty {
                if let match = control.apps.resolveApplication(named: wanted) {
                    return (true, true, .none, "Verified installed: \(match.name) (\(match.path))", nil)
                }
                return (false, false, .missingApplication, "Application '\(wanted)' is not installed on this Mac", nil)
            }
            return (!installed.isEmpty, !installed.isEmpty, .none, "Discovered \(installed.count) installed Mac apps (\(installed.filter(\.isRunning).count) running)", nil)

        case .openApp:
            let app = step.parameters["app"] ?? "Safari"
            if control.apps.resolveApplication(named: app) == nil {
                return (false, false, .missingApplication, "Application '\(app)' not found on Mac", nil)
            }
            let res = await Task.detached(priority: .userInitiated) {
                control.apps.launchOrActivate(appName: app)
            }.value
            try? await Task.sleep(nanoseconds: 450_000_000)
            return (res.ok, res.ok, res.ok ? .none : .missingApplication, res.summary, nil)

        case .focusWindow:
            let app = step.parameters["app"] ?? "Safari"
            let res = await Task.detached(priority: .userInitiated) {
                control.windows.focusWindow(ownerName: app)
            }.value
            return (res.ok, res.ok, res.ok ? .none : .missingApplication, res.summary, nil)

        case .openURL, .searchWeb:
            let url = step.parameters["url"] ?? "https://www.google.com"
            let browser = step.parameters["browser"]
            let hostHint = step.parameters["hostHint"] ?? URL(string: url)?.host
            let res = await Task.detached(priority: .userInitiated) {
                control.browser.openURL(url, preferredBrowser: browser, hostHint: hostHint)
            }.value
            try? await Task.sleep(nanoseconds: 550_000_000)
            return (res.ok, res.ok, res.ok ? .none : .browserFailure, "\(res.summary) (\(res.browserUsed))", nil)

        case .searchYouTube:
            let query = step.parameters["query"] ?? "8K HDR video"
            let results = await control.browser.searchYouTubeCatalog(query: query)
            if results.isEmpty {
                return (false, false, .browserFailure, "No YouTube streams resolved for '\(query)'", nil)
            }
            let hqCount = results.filter { $0.qualityHint == "8K" || $0.qualityHint == "4K" }.count
            return (true, true, .none, "Resolved \(results.count) YouTube videos (\(hqCount) 4K/8K HQ streams)", nil)

        case .selectYouTubeVideo:
            let idx = Int(step.parameters["index"] ?? "1") ?? 1
            let preferHQ = (step.parameters["preferHQ"] ?? "true") == "true"
            let browser = step.parameters["browser"]
            guard let picked = control.browser.selectVideo(index: idx, preferHighQuality: preferHQ) else {
                return (false, false, .browserFailure, "No cached YouTube video available to select", nil)
            }
            let opened = await Task.detached(priority: .userInitiated) {
                control.browser.openURL(picked.url, preferredBrowser: browser, hostHint: "youtube.com")
            }.value
            try? await Task.sleep(nanoseconds: 650_000_000)
            return (opened.ok, opened.ok, opened.ok ? .none : .browserFailure, "Playing [\(picked.qualityHint)] \(picked.title) via \(opened.browserUsed)", nil)

        case .toggleFullscreen:
            let browser = step.parameters["browser"] ?? control.browser.preferredBrowser()
            try? await Task.sleep(nanoseconds: 750_000_000)
            let fs = await Task.detached(priority: .userInitiated) {
                control.browser.enterVideoFullscreen(browser: browser)
            }.value
            return (fs.ok, fs.ok, fs.ok ? .none : .permissionDenied, fs.ok ? "Entered fullscreen (\(fs.method))" : "Fullscreen requires Accessibility or browser JS (\(fs.method))", nil)

        case .findFiles:
            let q = step.parameters["query"] ?? ""
            let hits = await Task.detached(priority: .userInitiated) {
                control.files.findFiles(query: q, limit: 10)
            }.value
            if let first = hits.first {
                lastFoundFilePath = first.path
                return (true, true, .none, "Found \(hits.count) files; selected \(first.path)", nil)
            }
            return (false, false, .verificationMismatch, "No files found matching '\(q)'", nil)

        case .revealInFinder:
            let target = !lastFoundFilePath.isEmpty ? lastFoundFilePath : (step.parameters["path"] ?? step.parameters["query"] ?? "")
            let res = control.files.revealInFinder(path: target)
            try? await Task.sleep(nanoseconds: 500_000_000)
            return (res.ok, res.ok, res.ok ? .none : .verificationMismatch, res.summary, nil)

        case .readDocument:
            let target = !lastFoundFilePath.isEmpty ? lastFoundFilePath : (step.parameters["path"] ?? step.parameters["query"] ?? "")
            let res = await Task.detached(priority: .userInitiated) {
                control.files.readDocument(path: target)
            }.value
            if res.ok {
                lastReadDocumentText = res.content
                return (true, true, .none, res.summary, nil)
            }
            return (false, false, .verificationMismatch, res.summary, nil)

        case .summarizeDocument:
            guard !lastReadDocumentText.isEmpty else {
                return (false, false, .verificationMismatch, "No document text loaded to summarize", nil)
            }
            let prompt = "Summarize this document concisely in 3 bullet points, citing concrete facts from the text:\n\n\(String(lastReadDocumentText.prefix(3500)))"
            let res = await ConnectionManager.shared.requestSummaryOrReasoning(prompt: prompt)
            task.executionMode = res.state
            task.modelRouteUsed = res.modelRoute
            if res.ok && !res.text.isEmpty {
                task.finalOutput = res.text
                return (true, true, .none, "Summarized via \(res.modelRoute): \(String(res.text.prefix(140)))", nil)
            }
            return (false, false, .modelUnavailable, "Unable to summarize document (model unavailable)", nil)

        case .observeScreen:
            if let frame = await control.screen.captureSingleFrame() {
                return (true, true, .none, "Captured real screen frame \(frame.width)x\(frame.height) (hash \(frame.sha1Prefix))", nil)
            }
            return (false, false, .permissionDenied, "Screen Recording permission required for ScreenCaptureKit", nil)

        case .inspectAccessibility:
            let nodes = await Task.detached(priority: .userInitiated) {
                control.accessibility.inspectFrontmostUIElements(maxCount: 30)
            }.value
            let trusted = control.accessibility.isTrusted(prompt: false)
            return (trusted, trusted, trusted ? .none : .permissionDenied, trusted ? "Inspected \(nodes.count) Accessibility UI elements" : "Accessibility permission required", nil)

        case .axPress:
            let target = step.parameters["target"] ?? ""
            let res = control.accessibility.pressElement(matching: target)
            return (res.ok, res.ok, res.ok ? .none : .permissionDenied, res.summary, nil)

        case .clickPoint:
            let x = Double(step.parameters["x"] ?? "500") ?? 500
            let y = Double(step.parameters["y"] ?? "300") ?? 300
            await Task.detached(priority: .userInitiated) {
                control.mouse.click(at: CGPoint(x: x, y: y))
            }.value
            return (true, true, .none, "Clicked (\(Int(x)), \(Int(y)))", nil)

        case .typeText:
            let text = step.parameters["text"] ?? ""
            let enter = (step.parameters["pressEnter"] ?? "false") == "true"
            await Task.detached(priority: .userInitiated) {
                control.keyboard.typeText(text, pressEnter: enter)
            }.value
            return (true, true, .none, "Typed \(text.count) characters", nil)

        case .pressHotkey:
            let combo = step.parameters["combo"] ?? "return"
            let ok = await Task.detached(priority: .userInitiated) {
                control.keyboard.pressHotkey(combo)
            }.value
            return (ok, ok, ok ? .none : .unknown, ok ? "Pressed hotkey \(combo)" : "Unsupported hotkey \(combo)", nil)

        case .scrollPage:
            let amount = Int32(step.parameters["amount"] ?? "-6") ?? -6
            await Task.detached(priority: .userInitiated) {
                control.mouse.scroll(deltaY: amount)
            }.value
            return (true, true, .none, "Scrolled delta \(amount)", nil)

        case .verifyResult:
            let requireWin = (step.parameters["requireWindow"] ?? "false") == "true"
            let expectedFile = step.parameters["expectedFile"] ?? (lastFoundFilePath.isEmpty ? nil : lastFoundFilePath)
            let report = await VerificationEngine.shared.verify(
                expectedApp: step.parameters["expectedApp"],
                expectedHost: step.parameters["expectedHost"],
                expectedFilePath: expectedFile,
                requireWindowVisible: requireWin,
                preferredBrowser: step.parameters["expectedApp"]
            )
            return (report.verified, report.verified, report.verified ? .none : .verificationMismatch, report.notes, report)

        case .wait:
            let ms = UInt64(Int(step.parameters["ms"] ?? "500") ?? 500)
            try? await Task.sleep(nanoseconds: ms * 1_000_000)
            return (true, true, .none, "Waited \(ms)ms", nil)

        case .dynamicAutonomousLoop, .customGatewayStep:
            return (true, true, .none, step.title, nil)
        }
    }

    private func requestUserConfirmation(_ confirmation: PendingActionConfirmation) async -> Bool {
        onConfirmationRequired?(confirmation)
        return await withCheckedContinuation { cont in
            self.confirmationContinuation = cont
        }
    }

    private func maxRisk(_ a: ActionRiskLevel, _ b: ActionRiskLevel) -> ActionRiskLevel {
        if a == .high || b == .high { return .high }
        if a == .medium || b == .medium { return .medium }
        return .low
    }

    private func appendLog(_ task: inout JarvisTask, _ msg: String) {
        let f = DateFormatter()
        f.dateFormat = "HH:mm:ss"
        task.logs.append("[\(f.string(from: Date()))] \(msg)")
        if task.logs.count > 100 {
            task.logs = Array(task.logs.suffix(100))
        }
    }
}
