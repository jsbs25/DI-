import Foundation

// MARK: - EARTH ONE Ultimate Evolution Section 12: Bounded Proactive Intelligence Monitor
// Monitors ongoing/incomplete tasks, failed processes, local git development state, Gateway/Ollama health,
// and memory hygiene. Strictly bounded: NEVER sends messages, spends money, publishes, deletes user data,
// or shares private data without explicit user approval.

public enum ProactivePriority: String, Codable, Sendable {
    case high = "HIGH"
    case medium = "MEDIUM"
    case low = "LOW"
}

public struct ProactiveDiscovery: Identifiable, Codable, Sendable {
    public let id: String
    public let category: String
    public let priority: ProactivePriority
    public let title: String
    public let detail: String
    public let suggestedAction: String
    public let requiresUserApproval: Bool
    public let detectedAt: Date
}

@MainActor
public final class ProactiveIntelligenceMonitor: ObservableObject {
    public static let shared = ProactiveIntelligenceMonitor()

    @Published public private(set) var discoveries: [ProactiveDiscovery] = []
    @Published public private(set) var lastScanAt: Date? = nil
    @Published public private(set) var isMonitoring: Bool = false

    private var timerTask: Task<Void, Never>? = nil

    private init() {}

    /// Starts low-overhead periodic scanning (default every 180s) without burning CPU.
    public func startBoundedMonitoring(intervalSeconds: TimeInterval = 180, repoRoot: String? = nil) {
        guard !isMonitoring else { return }
        isMonitoring = true
        timerTask?.cancel()
        timerTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { break }
                _ = await self.runSingleAuditScan(repoRoot: repoRoot)
                try? await Task.sleep(nanoseconds: UInt64(max(30, intervalSeconds) * 1_000_000_000))
            }
        }
        DiagnosticLogger.shared.log("ProactiveIntelligenceMonitor started (interval=\(Int(intervalSeconds))s, strictly bounded)", category: "proactive")
    }

    public func stopMonitoring() {
        isMonitoring = false
        timerTask?.cancel()
        timerTask = nil
    }

    /// Performs one deterministic, bounded proactive scan and returns prioritized, low-noise findings.
    public func runSingleAuditScan(repoRoot: String? = nil) async -> [ProactiveDiscovery] {
        var found: [ProactiveDiscovery] = []

        // 1. Check unfinished or interrupted tasks waiting for resumption
        let tasks = AgentRuntime.shared.tasks
        let interrupted = tasks.filter { $0.interruptedByRestart || $0.state == .paused }
        if !interrupted.isEmpty {
            found.append(ProactiveDiscovery(
                id: "proactive_interrupted_tasks",
                category: "Incomplete Objectives",
                priority: .high,
                title: "\(interrupted.count) unfinished task(s) available to resume",
                detail: interrupted.prefix(2).map(\.goal).joined(separator: "; "),
                suggestedAction: "Review and resume paused tasks from ONE JARVIS Console",
                requiresUserApproval: true,
                detectedAt: Date()
            ))
        }

        // 2. Check failed recent tasks for recurring weakness detection
        let failedTasks = tasks.filter { $0.state == .failed }
        if failedTasks.count >= 2 {
            found.append(ProactiveDiscovery(
                id: "proactive_recurring_failures",
                category: "Recurring Problems",
                priority: .medium,
                title: "\(failedTasks.count) failed task(s) detected in task history",
                detail: "Most recent: \(failedTasks.first?.goal ?? "unknown")",
                suggestedAction: "Inspect diagnostic log and run post-task failure analysis",
                requiresUserApproval: true,
                detectedAt: Date()
            ))
        }

        // 3. Check Gateway & local Ollama model resilience
        let conn = ConnectionManager.shared
        if conn.gatewayState != .gatewayConnected && conn.localOllamaModel == nil {
            found.append(ProactiveDiscovery(
                id: "proactive_model_availability",
                category: "Runtime Health",
                priority: .high,
                title: "Both ONE AI Gateway and local Ollama are currently unreachable",
                detail: "Deterministic native kernel remains active; check internet or start local Ollama.",
                suggestedAction: "Reconnect network or verify local Ollama service on port 11434",
                requiresUserApproval: true,
                detectedAt: Date()
            ))
        }

        // 4. Bounded memory hygiene (safe local maintenance: prune expired working memory only)
        let pruned = MemoryService.shared.pruneExpiredOrLowConfidence(minConfidence: 0.20)
        if pruned > 0 {
            found.append(ProactiveDiscovery(
                id: "proactive_memory_hygiene",
                category: "Knowledge Maintenance",
                priority: .low,
                title: "Pruned \(pruned) expired/low-confidence working memory entries",
                detail: "Canonical personal context & verified skills preserved untouched.",
                suggestedAction: "No action needed",
                requiresUserApproval: false,
                detectedAt: Date()
            ))
        }

        // 5. Optional read-only local repository status awareness (never commits, pushes, or deletes!)
        if let root = repoRoot, FileManager.default.fileExists(atPath: (root as NSString).appendingPathComponent(".git")) {
            let dirtyCount = await countDirtyGitFiles(repoRoot: root)
            if dirtyCount > 0 {
                found.append(ProactiveDiscovery(
                    id: "proactive_git_workspace",
                    category: "Development Tracking",
                    priority: .low,
                    title: "\(dirtyCount) uncommitted change(s) in local workspace",
                    detail: "Repository: \(root)",
                    suggestedAction: "Review diff when ready (auto-commit/push strictly disabled)",
                    requiresUserApproval: true,
                    detectedAt: Date()
                ))
            }
        }

        // Hard safety gate: verify every proactive action respects Section 12 boundaries
        let safeDiscoveries = found.filter { !containsForbiddenAutonomousSideEffect($0.suggestedAction) }
        discoveries = safeDiscoveries
        lastScanAt = Date()
        return safeDiscoveries
    }

    /// Hard boundary check verifying proactive monitor never autonomously sends, spends, deletes, or publishes.
    public func isProactiveActionPermittedAutonomously(actionName: String) -> Bool {
        let low = actionName.lowercased()
        let forbidden = ["send_message", "send_email", "payment", "purchase", "delete", "remove", "publish", "push", "deploy", "share_private", "upload_private"]
        if forbidden.contains(where: { low.contains($0) }) { return false }
        let gov = ExecutionGovernanceEngine.shared.evaluate(
            actionName: actionName,
            category: ExecutionGovernanceEngine.classify(actionName: actionName, args: [:]),
            entryPoint: "proactive-monitor",
            engine: "ProactiveIntelligenceMonitor"
        )
        return gov.decision == .allow
    }

    private func containsForbiddenAutonomousSideEffect(_ text: String) -> Bool {
        let low = text.lowercased()
        return low.contains("auto-delete") || low.contains("auto-send") || low.contains("auto-pay") || low.contains("auto-deploy")
    }

    private func countDirtyGitFiles(repoRoot: String) async -> Int {
        await Task.detached(priority: .utility) {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/git")
            p.arguments = ["-C", repoRoot, "status", "--porcelain"]
            let pipe = Pipe()
            p.standardOutput = pipe
            p.standardError = Pipe()
            do {
                try p.run()
                p.waitUntilExit()
                let s = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
                return s.split(separator: "\n").count
            } catch {
                return 0
            }
        }.value
    }
}
