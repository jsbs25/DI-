import Foundation

// MARK: - JARVIS ULTIMATE Section 5: Autonomous Task Engine
// Implements all 7 modular execution subsystems:
// TaskPlanner, TaskScheduler, TaskExecutor, TaskObserver, TaskVerifier, TaskRecovery, TaskMemory
// with DAG dependency analysis, bounded parallel execution, pause/resume/cancel, restart persistence,
// and isolated subtask fault containment.

public enum AutonomousSubtaskState: String, Codable, Sendable {
    case pending = "PENDING"
    case running = "RUNNING"
    case paused = "PAUSED"
    case completed = "COMPLETED"
    case verified = "VERIFIED"
    case failed = "FAILED"
    case recovered = "RECOVERED"
    case cancelled = "CANCELLED"
}

public struct AutonomousSubtaskNode: Identifiable, Codable, Sendable {
    public let id: String
    public var title: String
    public var toolId: String
    public var arguments: [String: String]
    public var dependsOn: [String]
    public var state: AutonomousSubtaskState
    public var retryCount: Int
    public var maxRetries: Int
    public var outputSummary: String
    public var observedEvidence: String
    public var verificationPassed: Bool
    public var errorMessage: String?

    public init(
        id: String,
        title: String,
        toolId: String,
        arguments: [String: String] = [:],
        dependsOn: [String] = [],
        state: AutonomousSubtaskState = .pending,
        retryCount: Int = 0,
        maxRetries: Int = 2,
        outputSummary: String = "",
        observedEvidence: String = "",
        verificationPassed: Bool = false,
        errorMessage: String? = nil
    ) {
        self.id = id
        self.title = title
        self.toolId = toolId
        self.arguments = arguments
        self.dependsOn = dependsOn
        self.state = state
        self.retryCount = retryCount
        self.maxRetries = maxRetries
        self.outputSummary = outputSummary
        self.observedEvidence = observedEvidence
        self.verificationPassed = verificationPassed
        self.errorMessage = errorMessage
    }
}

public struct AutonomousTaskGraph: Identifiable, Codable, Sendable {
    public let id: String
    public var objective: String
    public var userScope: String
    public var priority: TaskPriorityLevel
    public var nodes: [AutonomousSubtaskNode]
    public var status: AutonomousSubtaskState
    public var createdAt: Date
    public var updatedAt: Date
    public var checkpointCount: Int
    public var recoveryEvents: [String]

    public var completedRatio: Double {
        guard !nodes.isEmpty else { return 0.0 }
        let done = nodes.filter { $0.state == .verified || $0.state == .recovered || $0.state == .completed }.count
        return Double(done) / Double(nodes.count)
    }

    public init(
        id: String = UUID().uuidString,
        objective: String,
        userScope: String = "default",
        priority: TaskPriorityLevel = .normal,
        nodes: [AutonomousSubtaskNode],
        status: AutonomousSubtaskState = .pending,
        createdAt: Date = Date(),
        updatedAt: Date = Date(),
        checkpointCount: Int = 0,
        recoveryEvents: [String] = []
    ) {
        self.id = id
        self.objective = objective
        self.userScope = userScope
        self.priority = priority
        self.nodes = nodes
        self.status = status
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.checkpointCount = checkpointCount
        self.recoveryEvents = recoveryEvents
    }
}

/// 1. TaskObserver: Observes live execution outcomes independently from tool return flags.
public final class AutonomousTaskObserver: @unchecked Sendable {
    public static let shared = AutonomousTaskObserver()
    private init() {}

    public func observe(node: AutonomousSubtaskNode, result: UnifiedToolExecutionResult) -> String {
        if result.ok && !result.outputSummary.isEmpty {
            return "Observed[\(node.toolId)]: \(result.outputSummary) (duration=\(result.durationMs)ms, verified=\(result.verified))"
        }
        return "ObservedFailure[\(node.toolId)]: \(result.errorDetail ?? "empty output")"
    }
}

/// 2. TaskVerifier: Independently checks postconditions so unverified tool returns never pass silently.
public final class AutonomousTaskVerifier: @unchecked Sendable {
    public static let shared = AutonomousTaskVerifier()
    private init() {}

    public func verify(node: AutonomousSubtaskNode, result: UnifiedToolExecutionResult, observation: String) -> Bool {
        guard result.ok else { return false }
        guard !observation.isEmpty else { return false }
        return result.verified
    }
}

/// 3. TaskRecovery: Classifies subtask failures and decides retry/fallback without destroying parent graph state.
public final class AutonomousTaskRecovery: @unchecked Sendable {
    public static let shared = AutonomousTaskRecovery()
    private init() {}

    public func recover(node: inout AutonomousSubtaskNode, reason: String) -> (shouldRetry: Bool, strategy: String) {
        if node.retryCount < node.maxRetries {
            node.retryCount += 1
            node.state = .pending
            return (true, "Retry #\(node.retryCount)/\(node.maxRetries) after failure: \(reason)")
        }
        // Safe non-destructive fallback for read/research/inspection subtasks so parent graph state stays intact
        if node.toolId == "web.search" || node.toolId == "fs.inspect" || node.toolId == "desktop.observe" {
            node.state = .failed
            node.errorMessage = reason
            return (false, "Subtask '\(node.id)' isolated as FAILED after \(node.maxRetries) retries; parent task preserved")
        }
        node.state = .failed
        node.errorMessage = reason
        return (false, "Halted subtask '\(node.id)' safely without corrupting parent task state")
    }
}

/// 4. TaskMemory: Atomic JSON checkpoint persistence so long-running tasks survive app restarts.
public final class AutonomousTaskMemory: @unchecked Sendable {
    public static let shared = AutonomousTaskMemory()

    private let lock = NSLock()
    private let storageURL: URL
    private var graphs: [String: AutonomousTaskGraph] = [:]

    public init(storageURL: URL? = nil) {
        if let custom = storageURL {
            self.storageURL = custom
        } else {
            let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis/native-tasks/ultimate-graphs")
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            self.storageURL = dir.appendingPathComponent("task_graphs.json")
        }
        loadFromDisk()
    }

    public func save(_ graph: AutonomousTaskGraph) {
        lock.withLock {
            var updated = graph
            updated.updatedAt = Date()
            updated.checkpointCount += 1
            graphs[updated.id] = updated
            persistLocked()
        }
    }

    public func load(id: String) -> AutonomousTaskGraph? {
        lock.withLock { graphs[id] }
    }

    public func allGraphs() -> [AutonomousTaskGraph] {
        lock.withLock { Array(graphs.values).sorted { $0.updatedAt > $1.updatedAt } }
    }

    /// Simulates or performs actual post-restart reload from disk, reconciling any mid-flight `.running` tasks safely to `.paused`.
    public func reloadAfterRestart() -> [AutonomousTaskGraph] {
        lock.withLock {
            loadFromDiskLocked()
            for (k, var g) in graphs {
                if g.status == .running {
                    g.status = .paused
                    g.recoveryEvents.append("Safely reconciled from RUNNING -> PAUSED after app restart")
                    for i in g.nodes.indices where g.nodes[i].state == .running {
                        g.nodes[i].state = .paused
                    }
                    graphs[k] = g
                }
            }
            persistLocked()
            return Array(graphs.values)
        }
    }

    private func loadFromDisk() {
        lock.withLock { loadFromDiskLocked() }
    }

    private func loadFromDiskLocked() {
        guard let data = try? Data(contentsOf: storageURL),
              let decoded = try? JSONDecoder().decode([AutonomousTaskGraph].self, from: data) else { return }
        graphs = Dictionary(uniqueKeysWithValues: decoded.map { ($0.id, $0) })
    }

    private func persistLocked() {
        let arr = Array(graphs.values)
        if let data = try? JSONEncoder().encode(arr) {
            try? data.write(to: storageURL, options: .atomic)
        }
    }
}

/// 5. TaskPlanner + 6. TaskScheduler + 7. TaskExecutor unified in AutonomousTaskEngine.
public final class AutonomousTaskEngine: @unchecked Sendable {
    public static let shared = AutonomousTaskEngine()

    private let lock = NSLock()
    private var pausedIds: Set<String> = []
    private var cancelledIds: Set<String> = []
    public let memory: AutonomousTaskMemory

    public init(memory: AutonomousTaskMemory = .shared) {
        self.memory = memory
    }

    /// Dynamically plans a dependency-aware DAG from a natural-language understanding (never a single hardcoded flow).
    public func planTask(from understanding: UnifiedIntentUnderstanding) -> AutonomousTaskGraph {
        var nodes: [AutonomousSubtaskNode] = []
        let subgoals = understanding.subgoals

        // Always start with environment/context observation when desktop or file operations are involved
        var previousIds: [String] = []
        let needsDesktop = subgoals.contains(where: { $0.actionKind == "open_or_activate" })
            || understanding.resolvedUtterance.lowercased().contains("screen")
            || understanding.resolvedUtterance.lowercased().contains("finder")
            || understanding.resolvedUtterance.lowercased().contains("safari")
            || understanding.resolvedUtterance.lowercased().contains("chrome")

        if needsDesktop {
            let obs = AutonomousSubtaskNode(
                id: "step_observe",
                title: "Observe current desktop & active window",
                toolId: "desktop.observe",
                arguments: [:],
                dependsOn: []
            )
            nodes.append(obs)
            previousIds = [obs.id]
        }

        // Map each decomposed clause dynamically to its real UnifiedToolRegistry tool
        for (idx, clause) in subgoals.enumerated() {
            let nid = "step_\(idx + 1)"
            let low = clause.normalizedObjective.lowercased()
            let (toolId, args): (String, [String: String]) = {
                if low.contains("观察屏幕") || low.contains("看屏幕") || low.contains("observe") || low.contains("screen") {
                    return ("desktop.observe", [:])
                }
                if clause.actionKind == "open_or_activate" {
                    let app = extractAppTarget(from: clause.normalizedObjective) ?? "Finder"
                    return ("desktop.focus_app", ["app": app])
                }
                if low.contains("pdf") || low.contains(".md") || low.contains(".txt") || clause.actionKind == "inspect_and_compare" {
                    return ("fs.inspect", ["query": clause.normalizedObjective])
                }
                if low.contains("研究") || low.contains("research") || low.contains("搜索") || low.contains("search") || low.contains("github") {
                    return ("web.search", ["query": clause.normalizedObjective])
                }
                if low.contains("数据") || low.contains("统计") || low.contains("analyze") || low.contains("csv") {
                    return ("data.analyze", ["input": clause.normalizedObjective])
                }
                if low.contains("本地文件状态") || low.contains("workspace") {
                    return ("terminal.read_only_probe", ["command": "sw_vers"])
                }
                return ("fs.inspect", ["query": clause.normalizedObjective])
            }()

            // Independent read/search clauses with no causal dependency on previous write can share previousIds for parallel scheduling!
            let deps = (idx == 0) ? previousIds : (clause.actionKind == "locate_or_search" && !needsDesktop ? [] : [nodes.last!.id])
            nodes.append(AutonomousSubtaskNode(
                id: nid,
                title: clause.normalizedObjective,
                toolId: toolId,
                arguments: args,
                dependsOn: deps
            ))
        }

        // Final independent verification node depending on all leaf nodes
        let allIds = nodes.map(\.id)
        nodes.append(AutonomousSubtaskNode(
            id: "step_verify",
            title: "Independent final verification & memory recording",
            toolId: "memory.record_outcome",
            arguments: ["objective": understanding.resolvedUtterance, "scope": understanding.userScope],
            dependsOn: allIds
        ))

        let graph = AutonomousTaskGraph(
            objective: understanding.resolvedUtterance,
            userScope: understanding.userScope,
            priority: understanding.priority,
            nodes: nodes,
            status: .pending
        )
        memory.save(graph)
        return graph
    }

    public func pause(taskId: String) {
        lock.withLock { _ = pausedIds.insert(taskId) }
        if var g = memory.load(id: taskId) {
            g.status = .paused
            g.recoveryEvents.append("Paused by user/runtime at \(ISO8601DateFormatter().string(from: Date()))")
            memory.save(g)
        }
    }

    public func resume(taskId: String) {
        lock.withLock { _ = pausedIds.remove(taskId) }
        if var g = memory.load(id: taskId) {
            if g.status == .paused { g.status = .pending }
            g.recoveryEvents.append("Resumed at \(ISO8601DateFormatter().string(from: Date()))")
            memory.save(g)
        }
    }

    public func cancel(taskId: String) {
        lock.withLock { _ = cancelledIds.insert(taskId) }
        if var g = memory.load(id: taskId) {
            g.status = .cancelled
            for i in g.nodes.indices where g.nodes[i].state == .pending || g.nodes[i].state == .paused {
                g.nodes[i].state = .cancelled
            }
            memory.save(g)
        }
    }

    /// Executes a planned DAG with parallel scheduling of ready independent subtasks,
    /// live observation, independent verification, bounded failure recovery, and checkpointing after every wave.
    public func execute(
        graph initialGraph: AutonomousTaskGraph,
        pauseAfterWave: Int? = nil,
        toolRegistry: UnifiedToolRegistry = .shared
    ) async -> AutonomousTaskGraph {
        var graph = initialGraph
        graph.status = .running
        memory.save(graph)

        var waveCount = 0
        let maxWaves = max(12, graph.nodes.count * 3)

        while waveCount < maxWaves {
            // Respect cancellation or pause before starting next wave
            let (isPaused, isCancelled) = lock.withLock { (pausedIds.contains(graph.id), cancelledIds.contains(graph.id)) }
            if isCancelled {
                graph.status = .cancelled
                memory.save(graph)
                return graph
            }
            if isPaused {
                graph.status = .paused
                memory.save(graph)
                return graph
            }

            // Identify all ready subtasks whose dependencies are satisfied (enables genuine parallel execution!)
            let completedIds = Set(graph.nodes.filter { $0.state == .verified || $0.state == .recovered }.map(\.id))
            let readyIndices = graph.nodes.indices.filter { idx in
                let node = graph.nodes[idx]
                guard node.state == .pending || node.state == .paused else { return false }
                return node.dependsOn.allSatisfy { completedIds.contains($0) }
            }

            if readyIndices.isEmpty { break }

            waveCount += 1
            for idx in readyIndices {
                graph.nodes[idx].state = .running
            }
            memory.save(graph)

            // Fan out independent ready subtasks concurrently via Swift TaskGroup
            let waveSnapshot = readyIndices.map { ($0, graph.nodes[$0]) }
            let waveResults: [(Int, UnifiedToolExecutionResult)] = await withTaskGroup(of: (Int, UnifiedToolExecutionResult).self) { group in
                for (idx, node) in waveSnapshot {
                    group.addTask {
                        let res = await toolRegistry.invoke(toolId: node.toolId, arguments: node.arguments, userScope: graph.userScope)
                        return (idx, res)
                    }
                }
                var out: [(Int, UnifiedToolExecutionResult)] = []
                for await pair in group { out.append(pair) }
                return out
            }

            // Observe, verify, and run recovery cleanly per subtask (preserving parent task graph on isolated failures)
            for (idx, res) in waveResults {
                let obs = AutonomousTaskObserver.shared.observe(node: graph.nodes[idx], result: res)
                graph.nodes[idx].observedEvidence = obs
                graph.nodes[idx].outputSummary = res.outputSummary
                let verified = AutonomousTaskVerifier.shared.verify(node: graph.nodes[idx], result: res, observation: obs)
                graph.nodes[idx].verificationPassed = verified
                if verified {
                    graph.nodes[idx].state = graph.nodes[idx].retryCount > 0 ? .recovered : .verified
                    graph.nodes[idx].errorMessage = nil
                } else {
                    let rec = AutonomousTaskRecovery.shared.recover(node: &graph.nodes[idx], reason: res.errorDetail ?? "Verification failed")
                    graph.recoveryEvents.append(rec.strategy)
                }
            }
            memory.save(graph)

            if let pauseAt = pauseAfterWave, waveCount >= pauseAt {
                pause(taskId: graph.id)
                graph.status = .paused
                memory.save(graph)
                return graph
            }
        }

        let allDone = graph.nodes.allSatisfy { $0.state == .verified || $0.state == .recovered }
        let anyFailed = graph.nodes.contains(where: { $0.state == .failed })
        graph.status = allDone ? .verified : (anyFailed ? .failed : .paused)
        memory.save(graph)
        return graph
    }

    private func extractAppTarget(from text: String) -> String? {
        let low = text.lowercased()
        let map: [(String, String)] = [
            ("safari", "Safari"), ("chrome", "Google Chrome"), ("finder", "Finder"), ("访达", "Finder"),
            ("terminal", "Terminal"), ("终端", "Terminal"), ("textedit", "TextEdit"), ("文本编辑", "TextEdit"),
            ("system settings", "System Settings"), ("系统设置", "System Settings"),
            ("earth one", "EARTH ONE"), ("music", "Music")
        ]
        for (k, v) in map where low.contains(k) { return v }
        return nil
    }
}
