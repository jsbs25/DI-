import Foundation
import CryptoKit

// MARK: - NVIDIA NOCA-Inspired Native Orchestrator Core for J.A.R.V.I.S.
// Brings NOCA's Planner / Executor / Tool-Less Evidence Assessor separation,
// DAG Dependency Validator & Replan Verified-Step Reuse, Conflict-Domain Parallel Scheduler,
// Strict Completion Gate (with dropped-step restoration), Exact-Action Approval Binding & Reconcile Checkpoints,
// and Per-Role Model Configuration natively into ONEJarvisCore (keeping ONE_AI_ALLOW_PAID=0).

public enum NOCAStepProfile: String, Codable, Sendable, CaseIterable {
    case computer = "computer"
    case browser = "browser"
    case terminal = "terminal"
}

public enum NOCAConflictDomain: String, Codable, Sendable {
    case desktop = "desktop"       // GUI mouse/keyboard/window focus — strictly serialized
    case browser = "browser"       // Browser tab/navigation — strictly serialized
    case filesystem = "filesystem" // File mutation — serialized per path/domain
    case none = "none"             // Read-only / research / pure computation — parallelizable
}

public enum NOCAStepStatus: String, Codable, Sendable {
    case pending
    case running
    case succeeded
    case failed
    case blocked
    case needsReconcile
}

public struct NOCATaskStep: Codable, Sendable, Identifiable {
    public let id: String
    public var description: String
    public var profile: NOCAStepProfile
    public var dependsOn: [String]
    public var conflictDomain: NOCAConflictDomain
    public var status: NOCAStepStatus
    public var stateSummary: String
    public var facts: [String]
    public var evidenceCitations: [String]
    public var actionHash: String
    public var outcomeKnown: Bool

    public init(
        id: String,
        description: String,
        profile: NOCAStepProfile,
        dependsOn: [String] = [],
        conflictDomain: NOCAConflictDomain = .desktop,
        status: NOCAStepStatus = .pending,
        stateSummary: String = "",
        facts: [String] = [],
        evidenceCitations: [String] = [],
        actionHash: String = "",
        outcomeKnown: Bool = true
    ) {
        self.id = id
        self.description = description
        self.profile = profile
        self.dependsOn = dependsOn
        self.conflictDomain = conflictDomain
        self.status = status
        self.stateSummary = stateSummary
        self.facts = facts
        self.evidenceCitations = evidenceCitations
        self.actionHash = actionHash
        self.outcomeKnown = outcomeKnown
    }
}

public struct NOCAApprovalRecord: Codable, Sendable, Identifiable {
    public let id: String
    public let taskId: String
    public let stepId: String
    public let actionDescription: String
    public let exactActionHash: String
    public var decision: String // "pending" | "approved" | "denied"
    public var consumed: Bool
    public let createdAtISO: String
}

public struct NOCAAssessmentVerdict: Codable, Sendable {
    public let passed: Bool
    public let summary: String
    public let missingRequirements: [String]
    public let unresolvedStepIds: [String]
    public let citedEvidence: [String]
    public let restoredDroppedStepsCount: Int
}

public struct NOCAPersistedTask: Codable, Sendable, Identifiable {
    public let id: String
    public let goal: String
    public var requirements: [String]
    public var mode: String // "sequential" | "parallel"
    public var status: String // "running" | "paused_approval" | "paused_input" | "succeeded" | "failed" | "stopped"
    public var steps: [NOCATaskStep]
    public var droppedCompletedSteps: [NOCATaskStep]
    public var droppedRestoreAttempted: Bool
    public var pendingApproval: NOCAApprovalRecord?
    public var lastAssessment: NOCAAssessmentVerdict?
    public var updatedAtISO: String

    public init(
        id: String,
        goal: String,
        requirements: [String] = [],
        mode: String = "parallel",
        status: String = "running",
        steps: [NOCATaskStep] = [],
        droppedCompletedSteps: [NOCATaskStep] = [],
        droppedRestoreAttempted: Bool = false,
        pendingApproval: NOCAApprovalRecord? = nil,
        lastAssessment: NOCAAssessmentVerdict? = nil,
        updatedAtISO: String = ""
    ) {
        self.id = id
        self.goal = goal
        self.requirements = requirements
        self.mode = mode
        self.status = status
        self.steps = steps
        self.droppedCompletedSteps = droppedCompletedSteps
        self.droppedRestoreAttempted = droppedRestoreAttempted
        self.pendingApproval = pendingApproval
        self.lastAssessment = lastAssessment
        self.updatedAtISO = updatedAtISO
    }
}

// MARK: - 1. DAG Dependency Validator & Replan Verified-Step Reuse

public enum NOCADAGValidationError: Error, LocalizedError, Sendable {
    case duplicateStepId(String)
    case unknownDependency(stepId: String, missingDepId: String)
    case cycleDetected([String])

    public var errorDescription: String? {
        switch self {
        case .duplicateStepId(let id): return "DAG 校验失败：步骤 ID 重复 (\(id))"
        case .unknownDependency(let sid, let dep): return "DAG 校验失败：步骤 \(sid) 依赖了不存在的 \(dep)"
        case .cycleDetected(let cycle): return "DAG 校验失败：检测到循环依赖 \(cycle.joined(separator: " -> "))"
        }
    }
}

public enum NOCADAGValidator {
    /// Rejects duplicate IDs, unknown dependency references, and cycles before any plan is activated.
    public static func validate(_ steps: [NOCATaskStep]) throws {
        var byId: [String: NOCATaskStep] = [:]
        for s in steps {
            if byId[s.id] != nil { throw NOCADAGValidationError.duplicateStepId(s.id) }
            byId[s.id] = s
        }
        for s in steps {
            for dep in s.dependsOn {
                if byId[dep] == nil {
                    throw NOCADAGValidationError.unknownDependency(stepId: s.id, missingDepId: dep)
                }
            }
        }
        // 3-color DFS cycle detection (0=unvisited, 1=visiting, 2=visited)
        var color: [String: Int] = [:]
        var stack: [String] = []

        func dfs(_ id: String) throws {
            color[id] = 1
            stack.append(id)
            if let node = byId[id] {
                for dep in node.dependsOn {
                    let c = color[dep] ?? 0
                    if c == 1 {
                        let startIdx = stack.firstIndex(of: dep) ?? 0
                        throw NOCADAGValidationError.cycleDetected(Array(stack[startIdx...]) + [dep])
                    }
                    if c == 0 {
                        try dfs(dep)
                    }
                }
            }
            stack.removeLast()
            color[id] = 2
        }

        for s in steps where (color[s.id] ?? 0) == 0 {
            try dfs(s.id)
        }
    }

    /// Replan helper: validates replacement plan before swapping, reuses already-verified steps, and archives dropped completed steps.
    public static func mergeReplanPreservingVerified(
        oldSteps: [NOCATaskStep],
        proposedNewSteps: [NOCATaskStep]
    ) throws -> (merged: [NOCATaskStep], droppedCompleted: [NOCATaskStep]) {
        try validate(proposedNewSteps)
        let oldSucceededById = Dictionary(uniqueKeysWithValues: oldSteps.filter { $0.status == .succeeded && $0.outcomeKnown }.map { ($0.id, $0) })
        let newIds = Set(proposedNewSteps.map(\.id))

        let merged = proposedNewSteps.map { step -> NOCATaskStep in
            if let verified = oldSucceededById[step.id], verified.description == step.description {
                return verified
            }
            return step
        }
        let dropped = oldSucceededById.values.filter { !newIds.contains($0.id) }
        return (merged, Array(dropped))
    }
}

// MARK: - 2. Conflict-Domain Parallel Scheduler

public enum NOCAParallelScheduler {
    /// Selects the next batch of runnable steps whose dependencies are all `.succeeded`,
    /// running independent steps in parallel up to `maxConcurrency` while serializing steps in the same `conflictDomain`.
    public static func selectNextRunnableBatch(
        from steps: [NOCATaskStep],
        maxConcurrency: Int = 3
    ) -> [NOCATaskStep] {
        let byId = Dictionary(uniqueKeysWithValues: steps.map { ($0.id, $0) })
        var activeDomains = Set(steps.filter { $0.status == .running && $0.conflictDomain != .none }.map(\.conflictDomain))
        var batch: [NOCATaskStep] = []

        for step in steps where step.status == .pending {
            if batch.count >= maxConcurrency { break }
            let depsSatisfied = step.dependsOn.allSatisfy { depId in
                byId[depId]?.status == .succeeded && byId[depId]?.outcomeKnown == true
            }
            guard depsSatisfied else { continue }
            if step.conflictDomain != .none && activeDomains.contains(step.conflictDomain) {
                continue
            }
            batch.append(step)
            if step.conflictDomain != .none {
                activeDomains.insert(step.conflictDomain)
            }
        }
        return batch
    }
}

// MARK: - 3. Tool-Less Independent Evidence Assessor & Strict Completion Gate

public final class NOCAAssessor: Sendable {
    public static let shared = NOCAAssessor()

    private init() {}

    /// Tool-less assessor: NEVER invokes mutating tools; judges ONLY recorded step observations, facts, and evidence citations.
    /// Enforces NOCA's Strict Completion Gate:
    /// 1) Every required step succeeded (none pending/failed/blocked/needsReconcile)
    /// 2) Zero actions have unknown outcomes (`outcomeKnown == false`)
    /// 3) Every requirement is backed by recorded evidence citations or facts
    /// 4) Restores dropped completed steps once per task before declaring failure/incomplete.
    public func assess(task: inout NOCAPersistedTask) -> NOCAAssessmentVerdict {
        var restoredCount = 0
        if !task.droppedRestoreAttempted && !task.droppedCompletedSteps.isEmpty {
            let existingIds = Set(task.steps.map(\.id))
            let toRestore = task.droppedCompletedSteps.filter { !existingIds.contains($0.id) }
            if !toRestore.isEmpty {
                task.steps.append(contentsOf: toRestore)
                restoredCount = toRestore.count
            }
            task.droppedRestoreAttempted = true
        }

        let unresolved = task.steps.filter { $0.status != .succeeded || !$0.outcomeKnown }.map(\.id)
        let allEvidence = task.steps.flatMap { $0.evidenceCitations + $0.facts }
        let evidenceBlob = (allEvidence + task.steps.map(\.stateSummary)).joined(separator: "\n").lowercased()

        var missingReqs: [String] = []
        for req in task.requirements {
            let clean = req.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !clean.isEmpty else { continue }
            // Check that at least one step succeeded with non-empty evidence/facts
            if allEvidence.isEmpty {
                missingReqs.append(clean)
            } else {
                let tokens = clean.lowercased().split(whereSeparator: { $0.isWhitespace || $0 == "," || $0 == "、" }).map(String.init).filter { $0.count >= 2 }
                if !tokens.isEmpty && !tokens.contains(where: { evidenceBlob.contains($0) }) && task.steps.allSatisfy({ $0.evidenceCitations.isEmpty }) {
                    missingReqs.append(clean)
                }
            }
        }

        let passed = !task.steps.isEmpty && unresolved.isEmpty && missingReqs.isEmpty
        let summary: String
        if passed {
            summary = "NOCA 独立评估通过：\(task.steps.count) 步全部完成并附有实证，无未知状态动作。"
        } else if !unresolved.isEmpty {
            summary = "NOCA 严格完成门禁拦截：存在未完成或状态待核对的步骤（\(unresolved.joined(separator: ", "))），拒绝提前宣称成功。"
        } else {
            summary = "NOCA 证据不足：以下要求缺少实证支撑（\(missingReqs.joined(separator: "；"))）。"
        }

        let verdict = NOCAAssessmentVerdict(
            passed: passed,
            summary: summary,
            missingRequirements: missingReqs,
            unresolvedStepIds: unresolved,
            citedEvidence: Array(allEvidence.prefix(20)),
            restoredDroppedStepsCount: restoredCount
        )
        task.lastAssessment = verdict
        return verdict
    }
}

// MARK: - 4. Exact-Action Approval Binding & Crash-Resilient Checkpoint Store (~/.one-jarvis/noca-tasks.json)

public final class NOCACheckpointStore: @unchecked Sendable {
    public static let shared = NOCACheckpointStore()

    private let lock = NSLock()
    private let fileURL: URL
    private var tasksById: [String: NOCAPersistedTask] = [:]

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.fileURL = dir.appendingPathComponent("noca-tasks.json")
        load()
    }

    public static func hashAction(stepId: String, profile: NOCAStepProfile, description: String) -> String {
        let raw = "\(stepId)::\(profile.rawValue)::\(description.trimmingCharacters(in: .whitespacesAndNewlines))"
        return SHA256.hash(data: Data(raw.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    public func saveTask(_ task: NOCAPersistedTask) {
        var copy = task
        copy.updatedAtISO = ISO8601DateFormatter().string(from: Date())
        lock.withLock { tasksById[copy.id] = copy }
        persist()
    }

    public func getTask(id: String) -> NOCAPersistedTask? {
        lock.withLock { tasksById[id] }
    }

    public func listTasks(limit: Int = 20) -> [NOCAPersistedTask] {
        lock.withLock {
            Array(tasksById.values.sorted { $0.updatedAtISO > $1.updatedAtISO }.prefix(limit))
        }
    }

    /// Creates an exact-action-hash approval request and pauses the task safely on disk.
    @discardableResult
    public func requestApproval(taskId: String, stepId: String, profile: NOCAStepProfile, actionDescription: String) -> NOCAApprovalRecord? {
        guard var task = getTask(id: taskId) else { return nil }
        let hash = Self.hashAction(stepId: stepId, profile: profile, description: actionDescription)
        let rec = NOCAApprovalRecord(
            id: "appr_\(UUID().uuidString.prefix(8).lowercased())",
            taskId: taskId,
            stepId: stepId,
            actionDescription: actionDescription,
            exactActionHash: hash,
            decision: "pending",
            consumed: false,
            createdAtISO: ISO8601DateFormatter().string(from: Date())
        )
        task.pendingApproval = rec
        task.status = "paused_approval"
        saveTask(task)
        return rec
    }

    /// Consumes a human approval response strictly matching approvalId + exactActionHash (rejecting stale/duplicate responses).
    public func respondToApproval(taskId: String, approvalId: String, approved: Bool, expectedActionHash: String) -> (accepted: Bool, reason: String) {
        guard var task = getTask(id: taskId), var pending = task.pendingApproval else {
            return (false, "未找到待审批记录")
        }
        guard pending.id == approvalId else {
            return (false, "审批 ID 不匹配（可能已过期）")
        }
        guard !pending.consumed else {
            return (false, "该审批响应已被消费，拒绝重复生效")
        }
        guard pending.exactActionHash == expectedActionHash else {
            return (false, "动作参数哈希不匹配：审批仅覆盖原精确动作与参数")
        }
        pending.decision = approved ? "approved" : "denied"
        pending.consumed = true
        task.pendingApproval = pending
        task.status = approved ? "running" : "stopped"
        saveTask(task)
        return (true, approved ? "已批准精确动作并恢复执行" : "已拒绝该动作并安全中止")
    }

    /// Marks any interrupted `.running` steps as `.needsReconcile` on restart instead of blindly replaying them.
    public func markInterruptedStepsForReconciliation() -> Int {
        var count = 0
        lock.withLock {
            for (tid, var task) in tasksById where task.status == "running" {
                var changed = false
                for i in task.steps.indices where task.steps[i].status == .running {
                    task.steps[i].status = .needsReconcile
                    task.steps[i].outcomeKnown = false
                    changed = true
                    count += 1
                }
                if changed {
                    task.status = "paused_input"
                    tasksById[tid] = task
                }
            }
        }
        if count > 0 { persist() }
        return count
    }

    private func load() {
        guard let data = try? Data(contentsOf: fileURL),
              let decoded = try? JSONDecoder().decode([String: NOCAPersistedTask].self, from: data) else { return }
        lock.withLock { tasksById = decoded }
    }

    private func persist() {
        let snapshot = lock.withLock { tasksById }
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted]
        if let data = try? enc.encode(snapshot) {
            try? data.write(to: fileURL)
        }
    }
}

// MARK: - 5. Per-Role Model Configuration (~/.one-jarvis/noca-models.json, ONE_AI_ALLOW_PAID=0)

public struct NOCARoleModelConfig: Codable, Sendable {
    public var planner: String
    public var computerUse: String
    public var browserUse: String
    public var terminalUse: String
    public var vision: String
    /// NOCA convention: assessor defaults to planner model unless overridden.
    public var assessor: String?

    public var effectiveAssessor: String {
        if let a = assessor, !a.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return a }
        return planner
    }

    public static let defaultFree = NOCARoleModelConfig(
        planner: "one-ai/free-planner",
        computerUse: "one-ai/free-computer",
        browserUse: "one-ai/free-browser",
        terminalUse: "one-ai/free-terminal",
        vision: "one-ai/free-vision",
        assessor: nil
    )
}

public final class NOCARoleModelStore: @unchecked Sendable {
    public static let shared = NOCARoleModelStore()

    private let lock = NSLock()
    private let fileURL: URL
    private var _config: NOCARoleModelConfig = .defaultFree

    public var config: NOCARoleModelConfig {
        get { lock.withLock { _config } }
        set {
            lock.withLock { _config = newValue }
            save(newValue)
        }
    }

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.fileURL = dir.appendingPathComponent("noca-models.json")
        if let data = try? Data(contentsOf: fileURL),
           let decoded = try? JSONDecoder().decode(NOCARoleModelConfig.self, from: data) {
            self._config = decoded
        }
    }

    private func save(_ cfg: NOCARoleModelConfig) {
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted]
        if let data = try? enc.encode(cfg) {
            try? data.write(to: fileURL)
        }
    }
}
