import Foundation
import OSLog

public struct DiagnosticLogEntry: Identifiable, Sendable {
    public let id = UUID()
    public let timestamp: Date
    public let level: String
    public let category: String
    public let message: String
}

/// Sanitized native diagnostic logger backed by Apple unified logging (os.Logger) and a local ring buffer.
/// Automatically redacts bearer tokens, API keys, passwords, and private key blocks before storing or emitting logs.
public final class DiagnosticLogger: @unchecked Sendable {
    public static let shared = DiagnosticLogger()

    private let logger = Logger(subsystem: "com.earthone.onejarvis.macos", category: "runtime")
    private let lock = NSLock()
    private var ring: [DiagnosticLogEntry] = []
    private let maxEntries = 250
    private let logFileURL: URL

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/logs", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.logFileURL = dir.appendingPathComponent("one-jarvis-native.log")
    }

    public static func sanitize(_ raw: String) -> String {
        var text = raw
        let redactionPatterns: [(String, String)] = [
            ("(?i)(bearer\\s+)[A-Za-z0-9._\\-]{8,}", "$1[REDACTED]"),
            ("(?i)(\"(?:api[_-]?key|token|secret|password|passwd|pwd)\"\\s*:\\s*)\"[^\"]+\"", "$1\"[REDACTED]\""),
            ("(?i)(api[_-]?key|token|secret|password|passwd|pwd)\\s*[:=]\\s*[^\\s,;\"']+", "$1=[REDACTED]"),
            ("sk-[A-Za-z0-9]{12,}", "sk-[REDACTED]"),
            ("ghp_[A-Za-z0-9]{12,}", "ghp_[REDACTED]"),
            ("-----BEGIN [A-Z ]+ PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]+ PRIVATE KEY-----", "[REDACTED_PRIVATE_KEY]")
        ]
        for (pattern, replacement) in redactionPatterns {
            text = text.replacingOccurrences(of: pattern, with: replacement, options: .regularExpression)
        }
        return text
    }

    public func log(_ message: String, category: String = "core", level: String = "INFO") {
        let clean = Self.sanitize(message)
        let entry = DiagnosticLogEntry(timestamp: Date(), level: level, category: category, message: clean)

        switch level {
        case "ERROR":
            logger.error("[\(category, privacy: .public)] \(clean, privacy: .public)")
        case "WARN":
            logger.warning("[\(category, privacy: .public)] \(clean, privacy: .public)")
        default:
            logger.info("[\(category, privacy: .public)] \(clean, privacy: .public)")
        }

        let df = ISO8601DateFormatter()
        let line = "[\(df.string(from: entry.timestamp))] [\(level)] [\(category)] \(clean)\n"

        lock.lock()
        ring.append(entry)
        if ring.count > maxEntries {
            ring.removeFirst(ring.count - maxEntries)
        }
        if let data = line.data(using: .utf8) {
            if FileManager.default.fileExists(atPath: logFileURL.path),
               let handle = try? FileHandle(forWritingTo: logFileURL) {
                _ = try? handle.seekToEnd()
                try? handle.write(contentsOf: data)
                try? handle.close()
            } else {
                try? data.write(to: logFileURL, options: .atomic)
                try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: logFileURL.path)
            }
        }
        lock.unlock()
    }

    public func recentEntries(limit: Int = 100) -> [DiagnosticLogEntry] {
        lock.lock()
        defer { lock.unlock() }
        return Array(ring.suffix(limit))
    }

    public var logPath: String {
        logFileURL.path
    }
}
