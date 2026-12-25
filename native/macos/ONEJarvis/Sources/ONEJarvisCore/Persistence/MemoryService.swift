import Foundation

public enum MemoryDomain: String, Codable, CaseIterable, Identifiable, Sendable {
    case preference = "Preference"
    case project = "Project"
    case appEnvironment = "App Environment"
    case taskHistory = "Task History"
    case toolUsage = "Tool Usage"
    case failureLesson = "Failure Lesson"
    case workflow = "Workflow"

    public var id: String { rawValue }
}

public struct MemoryItem: Identifiable, Codable, Sendable {
    public let id: String
    public let domain: MemoryDomain
    public var key: String
    public var value: String
    public let createdAt: Date
    public var updatedAt: Date

    public init(
        id: String = UUID().uuidString,
        domain: MemoryDomain,
        key: String,
        value: String,
        createdAt: Date = Date(),
        updatedAt: Date = Date()
    ) {
        self.id = id
        self.domain = domain
        self.key = key
        self.value = value
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

/// Local-first 7-domain persistent memory store with automatic credential blocking.
public final class MemoryService: @unchecked Sendable {
    public static let shared = MemoryService()

    private let lock = NSLock()
    private let fileURL: URL
    private var items: [MemoryItem] = []

    public init(storageURL: URL? = nil) {
        if let storageURL {
            self.fileURL = storageURL
        } else {
            let dir = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".one-jarvis/native-memory", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            self.fileURL = dir.appendingPathComponent("memories.json")
        }
        load()
    }

    public static func containsSensitiveSecret(_ text: String) -> Bool {
        let patterns = [
            "(?i)(password|passwd|pwd)\\s*[:=]\\s*\\S+",
            "(?i)(api[_-]?key|secret|access[_-]?token|bearer)\\s*[:=]?\\s*[A-Za-z0-9_\\-\\.]{12,}",
            "sk-[A-Za-z0-9]{16,}",
            "ghp_[A-Za-z0-9]{16,}",
            "-----BEGIN [A-Z ]+ PRIVATE KEY-----"
        ]
        return patterns.contains { text.range(of: $0, options: .regularExpression) != nil }
    }

    private func load() {
        guard let data = try? Data(contentsOf: fileURL),
              let decoded = try? JSONDecoder().decode([MemoryItem].self, from: data) else {
            items = []
            return
        }
        items = decoded
    }

    private func persistLocked() {
        let dir = fileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(items) {
            try? data.write(to: fileURL, options: .atomic)
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: fileURL.path)
        }
    }

    @discardableResult
    public func remember(domain: MemoryDomain, key: String, value: String) -> Bool {
        guard !Self.containsSensitiveSecret(key), !Self.containsSensitiveSecret(value) else {
            DiagnosticLogger.shared.log("Blocked sensitive secret from entering MemoryService", category: "memory", level: "WARN")
            return false
        }
        lock.withLock {
            let now = Date()
            if let idx = items.firstIndex(where: { $0.domain == domain && $0.key.caseInsensitiveCompare(key) == .orderedSame }) {
                items[idx].value = value
                items[idx].updatedAt = now
            } else {
                items.insert(MemoryItem(domain: domain, key: key, value: value, createdAt: now, updatedAt: now), at: 0)
            }
            if items.count > 200 {
                items = Array(items.prefix(200))
            }
            persistLocked()
        }
        return true
    }

    public func allItems(domain: MemoryDomain? = nil, query: String = "") -> [MemoryItem] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return lock.withLock {
            items.filter { item in
                let domainMatch = (domain == nil || item.domain == domain)
                let qMatch = q.isEmpty || item.key.lowercased().contains(q) || item.value.lowercased().contains(q)
                return domainMatch && qMatch
            }
        }
    }

    public func delete(id: String) {
        lock.withLock {
            items.removeAll { $0.id == id }
            persistLocked()
        }
    }
}
