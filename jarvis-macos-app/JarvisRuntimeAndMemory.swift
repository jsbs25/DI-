import Foundation
import SwiftUI
import ONEJarvisCore

// MARK: - PROJECT: ONE JARVIS — 7-Domain Long-Term Memory (User-Isolated & Credential-Safe)

enum JarvisMemoryDomain: String, Codable, CaseIterable {
    case preference = "preference"          // 用户偏好记忆
    case project = "project"                // 项目记忆
    case appEnvironment = "app_environment" // 应用环境记忆
    case taskHistory = "task_history"       // 任务历史记忆
    case toolUsage = "tool_usage"           // 工具使用记忆
    case failureLesson = "failure_lesson"   // 失败经验记忆
    case workflow = "workflow"              // 工作流程记忆
}

struct JarvisMemoryEntry: Codable, Identifiable {
    let id: String
    let domain: JarvisMemoryDomain
    var key: String
    var value: String
    let createdAt: Date
    var updatedAt: Date
    var userId: String
}

final class JarvisMemoryStore {
    static let shared = JarvisMemoryStore()
    private let lock = NSLock()
    private var entries: [String: [JarvisMemoryEntry]] = [:]

    private init() {}

    private func filePath(for userId: String) -> String {
        let safeUser = userId.replacingOccurrences(of: "[^a-zA-Z0-9_-]", with: "_", options: .regularExpression)
        let dir = (NSHomeDirectory() as NSString).appendingPathComponent(".one-jarvis/memory")
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        return (dir as NSString).appendingPathComponent("memory_\(safeUser.isEmpty ? "default" : safeUser).json")
    }

    /// Blocks passwords, API keys, bearer tokens, and private keys from ever entering normal memory.
    static func containsSensitiveCredential(_ text: String) -> Bool {
        let patterns = [
            "(?i)(password|passwd|pwd)\\s*[:=]\\s*\\S+",
            "(?i)(api[_-]?key|secret|access[_-]?token|bearer)\\s*[:=]?\\s*[A-Za-z0-9_\\-\\.]{16,}",
            "-----BEGIN (RSA|EC|OPENSSH|PRIVATE) KEY-----",
            "sk-[A-Za-z0-9]{20,}",
            "ghp_[A-Za-z0-9]{20,}"
        ]
        return patterns.contains { text.range(of: $0, options: .regularExpression) != nil }
    }

    private func loadIfNeeded(userId: String) {
        guard entries[userId] == nil else { return }
        let path = filePath(for: userId)
        if let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
           let decoded = try? JSONDecoder().decode([JarvisMemoryEntry].self, from: data) {
            entries[userId] = decoded
        } else {
            entries[userId] = []
        }
    }

    private func persist(userId: String) {
        let path = filePath(for: userId)
        if let data = try? JSONEncoder().encode(entries[userId] ?? []) {
            try? data.write(to: URL(fileURLWithPath: path), options: .atomic)
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path)
        }
    }

    @discardableResult
    func save(userId: String, domain: JarvisMemoryDomain, key: String, value: String) -> Bool {
        if Self.containsSensitiveCredential(value) || Self.containsSensitiveCredential(key) {
            return false
        }
        lock.lock()
        defer { lock.unlock() }
        loadIfNeeded(userId: userId)
        var list = entries[userId] ?? []
        let now = Date()
        if let idx = list.firstIndex(where: { $0.domain == domain && $0.key.lowercased() == key.lowercased() }) {
            list[idx].value = value
            list[idx].updatedAt = now
        } else {
            list.append(JarvisMemoryEntry(
                id: UUID().uuidString,
                domain: domain,
                key: key,
                value: value,
                createdAt: now,
                updatedAt: now,
                userId: userId
            ))
        }
        entries[userId] = list
        persist(userId: userId)
        let mappedDomain = JarvisMemoryUnificationAdapter.mapEngineADomain(domain)
        let scope = userId.isEmpty ? "default" : userId
        Task { @MainActor in
            MemoryService.shared.remember(
                domain: mappedDomain,
                key: key,
                value: value,
                source: "engine-a",
                category: domain.rawValue,
                userScope: scope
            )
        }
        return true
    }

    func search(userId: String, query: String, domain: JarvisMemoryDomain? = nil) -> [JarvisMemoryEntry] {
        lock.lock()
        defer { lock.unlock() }
        loadIfNeeded(userId: userId)
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return (entries[userId] ?? []).filter { item in
            let domainOK = (domain == nil || item.domain == domain)
            let qOK = q.isEmpty || item.key.lowercased().contains(q) || item.value.lowercased().contains(q)
            return domainOK && qOK
        }
    }

    func forget(userId: String, domain: JarvisMemoryDomain, key: String) {
        lock.lock()
        defer { lock.unlock() }
        loadIfNeeded(userId: userId)
        entries[userId]?.removeAll { $0.domain == domain && $0.key.lowercased() == key.lowercased() }
        persist(userId: userId)
    }
}

// MARK: - Autonomous Task Runtime (Real States, Queue, Pause/Resume/Cancel, Retry & Logs)

enum JarvisTaskStatus: String, Codable {
    case queued = "queued"
    case running = "running"
    case waitingConfirmation = "waiting_confirmation"
    case waitingExternal = "waiting_external"
    case paused = "paused"
    case completed = "completed"
    case failed = "failed"
    case cancelled = "cancelled"
}

struct JarvisTaskRecord: Identifiable, Codable {
    let id: String
    let goal: String
    var status: JarvisTaskStatus
    var priority: Int
    var attempts: Int
    var maxAttempts: Int
    var logs: [String]
    var createdAt: Date
    var updatedAt: Date
}

@MainActor
final class JarvisTaskRuntime: ObservableObject {
    static let shared = JarvisTaskRuntime()
    @Published var tasks: [JarvisTaskRecord] = []
    private var activeTasks: [String: Task<Void, Never>] = [:]

    private init() {}

    @discardableResult
    func enqueue(goal: String, priority: Int = 1, maxAttempts: Int = 2) -> String {
        let now = Date()
        let id = UUID().uuidString
        let record = JarvisTaskRecord(
            id: id,
            goal: goal,
            status: .queued,
            priority: priority,
            attempts: 0,
            maxAttempts: maxAttempts,
            logs: ["[\(Self.timeStr(now))] 已加入任务队列"],
            createdAt: now,
            updatedAt: now
        )
        tasks.insert(record, at: 0)
        return id
    }

    func updateStatus(id: String, status: JarvisTaskStatus, log: String? = nil) {
        guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return }
        tasks[idx].status = status
        tasks[idx].updatedAt = Date()
        if let log = log, !log.isEmpty {
            tasks[idx].logs.append("[\(Self.timeStr(Date()))] \(log)")
        }
    }

    func pause(id: String) {
        activeTasks[id]?.cancel()
        activeTasks[id] = nil
        updateStatus(id: id, status: .paused, log: "任务已暂停")
    }

    func cancel(id: String) {
        let start = Date()
        activeTasks[id]?.cancel()
        activeTasks[id] = nil
        updateStatus(id: id, status: .cancelled, log: "任务已取消")
        JarvisTelemetry.shared.recordCancel(latencyMs: Int(Date().timeIntervalSince(start) * 1000))
    }

    func resume(id: String, operation: @escaping @Sendable () async -> (Bool, String)) {
        guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return }
        tasks[idx].status = .running
        tasks[idx].attempts += 1
        tasks[idx].updatedAt = Date()
        tasks[idx].logs.append("[\(Self.timeStr(Date()))] 开始执行（第 \(tasks[idx].attempts) 次）")

        let handle = Task {
            let (ok, msg) = await operation()
            if Task.isCancelled { return }
            await MainActor.run {
                self.activeTasks[id] = nil
                self.updateStatus(id: id, status: ok ? .completed : .failed, log: msg)
                JarvisTelemetry.shared.recordTaskOutcome(ok: ok)
            }
        }
        activeTasks[id] = handle
    }

    private static func timeStr(_ d: Date) -> String {
        let f = DateFormatter()
        f.dateFormat = "HH:mm:ss"
        return f.string(from: d)
    }
}

// MARK: - Real Performance Telemetry (Zero Fabricated Metrics)

final class JarvisTelemetry {
    static let shared = JarvisTelemetry()
    private let lock = NSLock()

    private(set) var toolCallCount: Int = 0
    private(set) var toolSuccessCount: Int = 0
    private(set) var totalToolDurationMs: Int = 0
    private(set) var taskCount: Int = 0
    private(set) var taskSuccessCount: Int = 0
    private(set) var cancelLatenciesMs: [Int] = []

    private init() {}

    func recordToolCall(durationMs: Int, ok: Bool) {
        lock.lock()
        defer { lock.unlock() }
        toolCallCount += 1
        if ok { toolSuccessCount += 1 }
        totalToolDurationMs += max(0, durationMs)
    }

    func recordTaskOutcome(ok: Bool) {
        lock.lock()
        defer { lock.unlock() }
        taskCount += 1
        if ok { taskSuccessCount += 1 }
    }

    func recordCancel(latencyMs: Int) {
        lock.lock()
        defer { lock.unlock() }
        cancelLatenciesMs.append(max(0, latencyMs))
    }

    func snapshot() -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        let avgToolMs = toolCallCount > 0 ? totalToolDurationMs / toolCallCount : 0
        let toolRate = toolCallCount > 0 ? Double(toolSuccessCount) / Double(toolCallCount) : 0
        let taskRate = taskCount > 0 ? Double(taskSuccessCount) / Double(taskCount) : 0
        let avgCancel = cancelLatenciesMs.isEmpty ? 0 : cancelLatenciesMs.reduce(0, +) / cancelLatenciesMs.count
        return [
            "toolCallCount": toolCallCount,
            "toolSuccessRate": toolRate,
            "avgToolDurationMs": avgToolMs,
            "taskCount": taskCount,
            "taskSuccessRate": taskRate,
            "avgCancelLatencyMs": avgCancel
        ]
    }
}
