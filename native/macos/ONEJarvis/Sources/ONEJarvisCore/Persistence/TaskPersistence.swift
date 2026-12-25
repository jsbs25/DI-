import Foundation

/// Atomic JSON task persistence store supporting restart recovery and network-disconnect state preservation.
public final class TaskPersistence: @unchecked Sendable {
    public static let shared = TaskPersistence()

    private let lock = NSLock()
    private let fileURL: URL

    public init(storageURL: URL? = nil) {
        if let storageURL {
            self.fileURL = storageURL
        } else {
            let dir = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".one-jarvis/native-tasks", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            self.fileURL = dir.appendingPathComponent("tasks.json")
        }
    }

    public func save(tasks: [JarvisTask]) {
        lock.withLock {
            let dir = fileURL.deletingLastPathComponent()
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let encoder = JSONEncoder()
            encoder.dateEncodingStrategy = .iso8601
            encoder.outputFormatting = [.prettyPrinted]
            if let data = try? encoder.encode(Array(tasks.prefix(100))) {
                try? data.write(to: fileURL, options: .atomic)
                try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: fileURL.path)
            }
        }
    }

    public func loadTasksForRecovery() -> [JarvisTask] {
        lock.withLock {
            guard let data = try? Data(contentsOf: fileURL) else { return [] }
            let decoder = JSONDecoder()
            decoder.dateDecodingStrategy = .iso8601
            guard var decoded = try? decoder.decode([JarvisTask].self, from: data) else { return [] }

            // Mark any previously active tasks as safely paused for restoration after app restart!
            for i in decoded.indices {
                if decoded[i].state.isActive {
                    decoded[i].state = .paused
                    decoded[i].interruptedByRestart = true
                    decoded[i].logs.append("[\(Self.timeStamp())] Restored safely after application restart (ready to resume)")
                }
            }
            return decoded
        }
    }

    private static func timeStamp() -> String {
        let f = DateFormatter()
        f.dateFormat = "HH:mm:ss"
        return f.string(from: Date())
    }
}
