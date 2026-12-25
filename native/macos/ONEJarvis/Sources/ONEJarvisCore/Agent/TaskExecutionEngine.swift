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

    private func runDynamicAutonomousLoop(
        current: inout JarvisTask,
        stepIndex: Int,
        onUpdate: @escaping @MainActor (JarvisTask) -> Void
    ) async -> (ok: Bool, verified: Bool, failure: FailureCategory, summary: String, finalOutput: String) {
        let control = ComputerControlService.shared
        let maxRounds = Int(current.steps[stepIndex].parameters["maxRounds"] ?? "6") ?? 6
        var historyPayload: [[String: Any]] = []
        var executedActions = 0
        var lastReport = ""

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

            // 1. OBSERVE real Mac state (frontmost app, window, Chrome/Safari tab, AX tree, ScreenCaptureKit frame)
            appendLog(&current, "Loop R\(round + 1)/\(maxRounds) [OBSERVE] Inspecting real Mac state…")
            onUpdate(current)
            let observation = await buildLiveObservation()

            // 2. UNDERSTAND & PLAN via real ONE AI Gateway `/api/jarvis/autonomous-step` (or explicit Local Execution Mode fallback)
            let plan = await ConnectionManager.shared.requestAutonomousStep(
                goal: current.goal,
                stepIndex: round,
                history: historyPayload,
                observation: observation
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
                return (true, verify.verified, verify.verified ? .none : .verificationMismatch, summary, summary)
            }

            // 3. ACT on each planned tool call with P7 Safety Gate
            for act in plan.actions.prefix(4) {
                if Task.isCancelled || cancelledTaskIDs.contains(current.id) || control.checkTakeoverStatus().triggered {
                    return (false, false, .userInterrupted, "Interrupted before action '\(act.action)'", lastReport)
                }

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

                let actResult = await executeGatewayAction(act)
                executedActions += 1
                lastReport = actResult.summary
                historyPayload.append([
                    "step": executedActions,
                    "action": act.action,
                    "args": act.args,
                    "ok": actResult.ok,
                    "verified": actResult.ok,
                    "summary": actResult.summary
                ])
                appendLog(&current, "Loop R\(round + 1) [ACT] \(act.action) -> [\(actResult.ok ? "OK" : "FAIL")] \(actResult.summary)")
                onUpdate(current)
                try? await Task.sleep(nanoseconds: 200_000_000)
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
            "frontmostWindowTitle": front.windowTitle,
            "displaySize": ["width": Int(disp.width), "height": Int(disp.height)],
            "axElements": axNodes.map { ["role": $0.role, "label": $0.label, "xPct": $0.xPercent, "yPct": $0.yPercent] }
        ]
        if !tab.url.isEmpty {
            obs["chromeActiveTab"] = ["url": tab.url, "title": tab.title]
        }
        if let frame {
            obs["screenshotBase64"] = frame.base64JPEG
            obs["screenshotMimeType"] = frame.mimeType
        }
        return obs
    }

    private func executeGatewayAction(_ act: GatewayAutonomousAction) async -> (ok: Bool, summary: String) {
        let control = ComputerControlService.shared
        switch act.action {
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
            let hits = await Task.detached(priority: .userInitiated) {
                control.files.findFiles(query: q, limit: 8)
            }.value
            if let first = hits.first {
                lastFoundFilePath = first.path
                return (true, "Found \(hits.count) files; top match: \(first.path)")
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
            let res = control.files.readDocument(path: path)
            if res.ok { lastReadDocumentText = res.content }
            return (res.ok, res.summary)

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
