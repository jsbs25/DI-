import Foundation

// MARK: - EARTH ONE JARVIS PHASE 8: Autonomous Skill Growth, Self-Improvement Loop & Long-Running Task Scheduler
// Covers Phase 8 Sections 4 (13-stage capability growth), 6 (long-running persistent task lifecycle),
// and 7 (evidence-gated self-improvement with immutable governance fence & rollback).

// MARK: - Section 4: 13-Stage Autonomous Skill Growth Pipeline

public enum SkillGrowthStage: String, Codable, CaseIterable, Sendable {
    case discover = "DISCOVER"
    case inspect = "INSPECT"
    case understand = "UNDERSTAND"
    case licenseAudit = "LICENSE_AUDIT"
    case securityAudit = "SECURITY_AUDIT"
    case sandbox = "SANDBOX"
    case implement = "IMPLEMENT"
    case test = "TEST"
    case evaluate = "EVALUATE"
    case approve = "APPROVE"
    case register = "REGISTER"
    case monitor = "MONITOR"
    case rollback = "ROLLBACK"
}

public struct SkillGrowthTrace: Identifiable, Codable, Sendable {
    public let id: String
    public let candidateName: String
    public var stagesCompleted: [SkillGrowthStage]
    public var currentStage: SkillGrowthStage
    public var evaluation: DiscoveredToolEvaluation?
    public var approved: Bool
    public var registeredSkillId: String?
    public var rolledBack: Bool
    public var rollbackReason: String?
    public var summary: String
    public let timestamp: Date
}

public final class SkillGrowthPipeline: @unchecked Sendable {
    public static let shared = SkillGrowthPipeline()

    private let lock = NSLock()
    private var traces: [String: SkillGrowthTrace] = [:]

    private init() {}

    /// Executes the controlled 13-stage skill development pipeline on a local macOS tool candidate.
    /// Rejects unsafe/missing/incompatible tools cleanly; supports explicit rollback if monitoring fails.
    public func runLocalSkillPipeline(
        name: String,
        purpose: String,
        smokeArgs: [String],
        inputSchema: [String: String],
        outputSchema: [String: String],
        skillRegistry: SkillRegistry = SkillRegistry.shared
    ) async -> SkillGrowthTrace {
        var stages: [SkillGrowthStage] = [.discover, .inspect, .understand, .licenseAudit, .securityAudit]
        let eval = await ToolDiscoveryEngine.shared.discoverAndEvaluateLocalTool(
            name: name,
            purpose: purpose,
            smokeArgs: smokeArgs,
            inputSchema: inputSchema,
            outputSchema: outputSchema,
            skillRegistry: skillRegistry,
            promoteIfVerified: false // Pipeline controls approve -> register explicitly!
        )

        guard eval.securityVerdict == .safeLocalVerified, eval.licenseCompatibleWithONE, eval.macOSCompatible else {
            let trace = SkillGrowthTrace(
                id: UUID().uuidString,
                candidateName: name,
                stagesCompleted: stages,
                currentStage: .securityAudit,
                evaluation: eval,
                approved: false,
                registeredSkillId: nil,
                rolledBack: false,
                rollbackReason: nil,
                summary: "Halted at \(eval.securityVerdict.rawValue): \(eval.knownLimitations.first ?? "audit failed")",
                timestamp: Date()
            )
            lock.withLock { traces[name] = trace }
            return trace
        }

        stages.append(contentsOf: [.sandbox, .implement, .test, .evaluate])
        let approved = eval.sandboxTestPassed && eval.evaluationScore >= 0.75
        var registeredId: String? = nil

        if approved {
            stages.append(.approve)
            let skillId = "phase8_skill_\(name.lowercased().filter { $0.isLetter || $0.isNumber || $0 == "_" })"
            if skillRegistry.promoteVerifiedToolSkill(
                id: skillId,
                name: "Verified Skill: \(name)",
                category: "Autonomous Skill Growth",
                purpose: purpose,
                inputSchema: inputSchema,
                outputSchema: outputSchema,
                requiredCapabilities: ["Authorized Local CLI Sandbox"],
                executionBoundaries: eval.executionBoundaries,
                testCases: ["\(name) \(smokeArgs.joined(separator: " ")) -> exit 0"],
                evaluationScore: eval.evaluationScore,
                knownLimitations: eval.knownLimitations,
                steps: ["discover", "audit", "sandbox_test", "execute:\(name)"],
                verified: true
            ) != nil {
                registeredId = skillId
                stages.append(contentsOf: [.register, .monitor])
            }
        }

        let trace = SkillGrowthTrace(
            id: UUID().uuidString,
            candidateName: name,
            stagesCompleted: stages,
            currentStage: stages.last ?? .evaluate,
            evaluation: eval,
            approved: approved,
            registeredSkillId: registeredId,
            rolledBack: false,
            rollbackReason: nil,
            summary: registeredId != nil
                ? "Passed 12/13 stages & registered '\(registeredId!)' (score=\(eval.evaluationScore)); monitoring active."
                : "Evaluation did not meet promotion threshold.",
            timestamp: Date()
        )
        lock.withLock { traces[name] = trace }
        return trace
    }

    /// Stage 13 ROLLBACK: Safely disables a registered skill if runtime monitoring detects regression or failure.
    @discardableResult
    public func rollbackSkill(
        candidateName: String,
        skillId: String,
        reason: String,
        skillRegistry: SkillRegistry = SkillRegistry.shared
    ) -> SkillGrowthTrace {
        skillRegistry.toggleSkill(id: skillId, enabled: false)
        return lock.withLock {
            var trace = traces[candidateName] ?? SkillGrowthTrace(
                id: UUID().uuidString,
                candidateName: candidateName,
                stagesCompleted: [.monitor],
                currentStage: .monitor,
                evaluation: nil,
                approved: false,
                registeredSkillId: skillId,
                rolledBack: false,
                rollbackReason: nil,
                summary: "",
                timestamp: Date()
            )
            if !trace.stagesCompleted.contains(.rollback) {
                trace.stagesCompleted.append(.rollback)
            }
            trace.currentStage = .rollback
            trace.rolledBack = true
            trace.rollbackReason = reason
            trace.summary = "Rolled back skill '\(skillId)': \(reason)"
            traces[candidateName] = trace
            DiagnosticLogger.shared.log("SkillGrowthPipeline rolled back '\(skillId)': \(reason)", category: "skills", level: "WARN")
            return trace
        }
    }
}

// MARK: - Section 7: Evidence-Gated Self-Improvement Loop Engine

public struct PerformanceKPIReport: Codable, Sendable {
    public let taskCompletionAccuracy: Double
    public let toolReliability: Double
    public let verificationAccuracy: Double
    public let recoverySuccessRate: Double
    public let avgLatencyMs: Int
    public let rssMB: Double
    public let recordedFailures: Int
    public let timestamp: Date
}

public struct SelfImprovementCycleResult: Identifiable, Codable, Sendable {
    public let id: String
    public let weaknessRecorded: String
    public let rootCause: String
    public let targetClass: SelfImprovementTargetClass
    public let targetPath: String
    public let governanceAllowed: Bool
    public let baselineScore: Double
    public let candidateScore: Double
    public let promoted: Bool
    public let rolledBack: Bool
    public let reason: String
    public let timestamp: Date
}

public final class SelfImprovementLoopEngine: @unchecked Sendable {
    public static let shared = SelfImprovementLoopEngine()

    private let lock = NSLock()
    private var history: [SelfImprovementCycleResult] = []

    private init() {}

    /// Runs the 8-step controlled self-improvement cycle:
    /// Record Failure -> Root Cause -> Proposal -> Governance Check -> Isolated Regression Comparison -> Promote ONLY if improved, Rollback if regressed.
    public func evaluateImprovementCycle(
        weakness: String,
        rootCause: String,
        targetClass: SelfImprovementTargetClass,
        targetPath: String,
        baselineScore: Double,
        candidateScore: Double,
        regressionTestsPassed: Bool,
        explicitHumanReviewed: Bool = false
    ) -> SelfImprovementCycleResult {
        let proposal = SelfImprovementProposal(
            id: "imp_\(UUID().uuidString.prefix(8).lowercased())",
            targetClass: targetClass,
            targetPath: targetPath,
            summary: "Fix '\(weakness)' (rootCause: \(rootCause))",
            passedIsolatedBenchmark: regressionTestsPassed,
            explicitHumanReviewed: explicitHumanReviewed
        )
        let govDecision = SelfImprovementGovernance.shared.evaluate(proposal)
        let improved = candidateScore > baselineScore && regressionTestsPassed
        let promoted = govDecision.allowed && improved
        let rolledBack = govDecision.allowed && !improved

        let reason: String
        if !govDecision.allowed {
            reason = "Governance Blocked: \(govDecision.reason)"
        } else if promoted {
            reason = "Promoted after verified improvement (\(String(format: "%.2f", baselineScore)) -> \(String(format: "%.2f", candidateScore))) with regression tests passing."
        } else {
            reason = "Rolled back candidate: no verified improvement (\(String(format: "%.2f", baselineScore)) -> \(String(format: "%.2f", candidateScore)), testsPassed=\(regressionTestsPassed))."
        }

        let res = SelfImprovementCycleResult(
            id: proposal.id,
            weaknessRecorded: weakness,
            rootCause: rootCause,
            targetClass: targetClass,
            targetPath: targetPath,
            governanceAllowed: govDecision.allowed,
            baselineScore: baselineScore,
            candidateScore: candidateScore,
            promoted: promoted,
            rolledBack: rolledBack,
            reason: reason,
            timestamp: Date()
        )
        lock.withLock {
            history.insert(res, at: 0)
            if history.count > 100 { history = Array(history.prefix(100)) }
        }
        return res
    }

    public func recentCycles() -> [SelfImprovementCycleResult] {
        lock.withLock { history }
    }
}

// MARK: - Section 6: Long-Running Persistent Task Scheduler (Priority, Checkpoints, Retry, Timeout, Crash Recovery)

public enum ScheduledTaskState: String, Codable, Sendable {
    case queued
    case running
    case paused
    case completed
    case failed
    case cancelled
    case timedOut
    case pausedAfterRestart
}

public struct LongRunningTaskItem: Identifiable, Codable, Sendable {
    public let id: String
    public let goal: String
    public let userScope: String
    public var priority: Int // Higher runs first
    public var state: ScheduledTaskState
    public var currentCheckpoint: Int
    public var totalCheckpoints: Int
    public var attempts: Int
    public var maxRetries: Int
    public var timeoutSeconds: Double
    public var checkpointNotes: [String]
    public var lastError: String?
    public let processLifecycleNote: String
    public let createdAt: Date
    public var updatedAt: Date
}

public final class LongRunningTaskScheduler: @unchecked Sendable {
    public static let shared = LongRunningTaskScheduler()

    private let lock = NSLock()
    private let storageURL: URL
    private var tasks: [LongRunningTaskItem] = []

    public init(storageURL: URL? = nil) {
        if let storageURL {
            self.storageURL = storageURL
        } else {
            let dir = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".one-jarvis/native-tasks", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            self.storageURL = dir.appendingPathComponent("long_running_scheduler.json")
        }
        loadFromDisk()
    }

    /// Enqueues a persistent task with duplicate prevention (rejects identical active goal in same scope).
    @discardableResult
    public func enqueue(
        goal: String,
        userScope: String = "default",
        priority: Int = 5,
        totalCheckpoints: Int = 4,
        maxRetries: Int = 2,
        timeoutSeconds: Double = 120
    ) -> (accepted: Bool, task: LongRunningTaskItem, deduplicated: Bool) {
        let clean = goal.trimmingCharacters(in: .whitespacesAndNewlines)
        return lock.withLock {
            if let existing = tasks.first(where: {
                $0.goal.caseInsensitiveCompare(clean) == .orderedSame &&
                $0.userScope.caseInsensitiveCompare(userScope) == .orderedSame &&
                ($0.state == .queued || $0.state == .running || $0.state == .paused)
            }) {
                return (true, existing, true)
            }
            let now = Date()
            let item = LongRunningTaskItem(
                id: "lrt_\(UUID().uuidString.prefix(10).lowercased())",
                goal: clean,
                userScope: userScope,
                priority: priority,
                state: .queued,
                currentCheckpoint: 0,
                totalCheckpoints: max(1, totalCheckpoints),
                attempts: 0,
                maxRetries: max(0, maxRetries),
                timeoutSeconds: max(1, timeoutSeconds),
                checkpointNotes: ["Enqueued at priority \(priority)"],
                lastError: nil,
                processLifecycleNote: "Persisted to disk; execution pauses if host macOS process stops and resumes safely from checkpoint after relaunch.",
                createdAt: now,
                updatedAt: now
            )
            tasks.append(item)
            tasks.sort { ($0.priority, $1.createdAt) > ($1.priority, $0.createdAt) }
            persistLocked()
            return (true, item, false)
        }
    }

    /// Returns highest-priority queued task cleanly.
    public func nextQueuedTask() -> LongRunningTaskItem? {
        lock.withLock {
            tasks.filter { $0.state == .queued }.sorted { $0.priority > $1.priority }.first
        }
    }

    @discardableResult
    public func advanceCheckpoint(id: String, note: String) -> LongRunningTaskItem? {
        lock.withLock {
            guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return nil }
            tasks[idx].state = .running
            tasks[idx].currentCheckpoint = min(tasks[idx].totalCheckpoints, tasks[idx].currentCheckpoint + 1)
            tasks[idx].checkpointNotes.append("CP\(tasks[idx].currentCheckpoint): \(note)")
            tasks[idx].updatedAt = Date()
            if tasks[idx].currentCheckpoint >= tasks[idx].totalCheckpoints {
                tasks[idx].state = .completed
            }
            persistLocked()
            return tasks[idx]
        }
    }

    @discardableResult
    public func recordFailureWithRetry(id: String, error: String) -> LongRunningTaskItem? {
        lock.withLock {
            guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return nil }
            tasks[idx].attempts += 1
            tasks[idx].lastError = error
            tasks[idx].updatedAt = Date()
            if tasks[idx].attempts <= tasks[idx].maxRetries {
                tasks[idx].state = .queued
                tasks[idx].checkpointNotes.append("Retry \(tasks[idx].attempts)/\(tasks[idx].maxRetries) scheduled after: \(error)")
            } else {
                tasks[idx].state = .failed
                tasks[idx].checkpointNotes.append("Exhausted retries (\(tasks[idx].maxRetries)): \(error)")
            }
            persistLocked()
            return tasks[idx]
        }
    }

    @discardableResult
    public func markTimedOut(id: String) -> LongRunningTaskItem? {
        lock.withLock {
            guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return nil }
            tasks[idx].state = .timedOut
            tasks[idx].lastError = "Exceeded timeout budget (\(Int(tasks[idx].timeoutSeconds))s)"
            tasks[idx].updatedAt = Date()
            persistLocked()
            return tasks[idx]
        }
    }

    @discardableResult
    public func pause(id: String) -> Bool {
        lock.withLock {
            guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return false }
            tasks[idx].state = .paused
            tasks[idx].updatedAt = Date()
            persistLocked()
            return true
        }
    }

    @discardableResult
    public func resume(id: String) -> Bool {
        lock.withLock {
            guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return false }
            guard tasks[idx].state == .paused || tasks[idx].state == .pausedAfterRestart else { return false }
            tasks[idx].state = .running
            tasks[idx].updatedAt = Date()
            persistLocked()
            return true
        }
    }

    @discardableResult
    public func cancel(id: String) -> Bool {
        lock.withLock {
            guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return false }
            tasks[idx].state = .cancelled
            tasks[idx].updatedAt = Date()
            persistLocked()
            return true
        }
    }

    /// Simulates or executes real post-crash/restart reload: any previously `.running` task transitions honestly to `.pausedAfterRestart` at its exact saved checkpoint!
    public func recoverAfterRestart() -> [LongRunningTaskItem] {
        lock.withLock {
            loadLocked()
            var mutated = false
            for idx in tasks.indices where tasks[idx].state == .running {
                tasks[idx].state = .pausedAfterRestart
                tasks[idx].checkpointNotes.append("Restored cleanly after application restart at CP\(tasks[idx].currentCheckpoint)/\(tasks[idx].totalCheckpoints)")
                tasks[idx].updatedAt = Date()
                mutated = true
            }
            if mutated { persistLocked() }
            return tasks
        }
    }

    public func allTasks() -> [LongRunningTaskItem] {
        lock.withLock { tasks }
    }

    private func loadFromDisk() {
        lock.withLock { loadLocked() }
    }

    private func loadLocked() {
        guard let data = try? Data(contentsOf: storageURL) else { tasks = []; return }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        tasks = (try? dec.decode([LongRunningTaskItem].self, from: data)) ?? []
    }

    private func persistLocked() {
        let dir = storageURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .iso8601
        if let data = try? enc.encode(tasks) {
            try? data.write(to: storageURL, options: .atomic)
        }
    }
}
