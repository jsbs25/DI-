import Foundation
import Security
import CryptoKit

// MARK: - Device Pairing Ticket Manager (Phase 5 P0.3)
// Enforces real 10-minute expiration, cryptographically random tokens, single-use replay rejection,
// explicit revocation, and strict rejection of static bridge-token.txt.

public struct DevicePairingTicket: Identifiable, Codable, Sendable, Equatable {
    public let id: String
    public let deviceName: String
    public let tokenHash: String
    public let issuedAt: Date
    public let expiresAt: Date
    public var usedAt: Date?
    public var revokedAt: Date?

    public init(
        id: String,
        deviceName: String,
        tokenHash: String,
        issuedAt: Date,
        expiresAt: Date,
        usedAt: Date? = nil,
        revokedAt: Date? = nil
    ) {
        self.id = id
        self.deviceName = deviceName
        self.tokenHash = tokenHash
        self.issuedAt = issuedAt
        self.expiresAt = expiresAt
        self.usedAt = usedAt
        self.revokedAt = revokedAt
    }

    public func isExpired(at now: Date) -> Bool {
        now >= expiresAt
    }
}

public struct IssuedPairingSession: Sendable, Equatable {
    public let ticket: DevicePairingTicket
    /// Raw one-time pairing token (kept in memory for QR/deep-link presentation; NEVER written in plaintext to disk).
    public let rawToken: String
    public let deepLink: String

    public init(ticket: DevicePairingTicket, rawToken: String, deepLink: String) {
        self.ticket = ticket
        self.rawToken = rawToken
        self.deepLink = deepLink
    }
}

public enum PairingValidationFailure: String, Codable, Sendable, Equatable {
    case malformed = "MALFORMED_TOKEN"
    case staticBridgeTokenRejected = "STATIC_BRIDGE_TOKEN_REJECTED"
    case unknownToken = "UNKNOWN_TOKEN"
    case expired = "TOKEN_EXPIRED"
    case replayed = "TOKEN_ALREADY_USED"
    case revoked = "TOKEN_REVOKED"
}

public enum PairingValidationResult: Sendable, Equatable {
    case valid(DevicePairingTicket)
    case rejected(PairingValidationFailure, String)

    public var isValid: Bool {
        if case .valid = self { return true }
        return false
    }
}

@MainActor
public final class DevicePairingTicketManager: ObservableObject {
    public static let shared = DevicePairingTicketManager()
    public nonisolated static let defaultTTLSeconds: TimeInterval = 600 // 10 minutes

    @Published public private(set) var tickets: [DevicePairingTicket] = []

    /// Injectable clock for deterministic expiration testing.
    public var nowProvider: () -> Date

    private let storeURL: URL
    private let tokenPrefix = "e1p_"

    public init(storageURL: URL? = nil, nowProvider: @escaping () -> Date = Date.init) {
        self.nowProvider = nowProvider
        let defaultDir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/security", isDirectory: true)
        if let storageURL {
            try? FileManager.default.createDirectory(at: storageURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            self.storeURL = storageURL
        } else {
            try? FileManager.default.createDirectory(at: defaultDir, withIntermediateDirectories: true)
            self.storeURL = defaultDir.appendingPathComponent("pairing-tickets.json")
        }
        load()
    }

    /// Generates a cryptographically random 256-bit pairing token with a real 10-minute expiration.
    public func issueTicket(
        deviceName: String,
        ttlSeconds: TimeInterval = DevicePairingTicketManager.defaultTTLSeconds
    ) -> IssuedPairingSession {
        let now = nowProvider()
        let clampedTTL = max(1, ttlSeconds)
        let rawToken = generateSecureToken()
        let hash = Self.sha256Hex(rawToken)
        let ticket = DevicePairingTicket(
            id: "pair_\(UUID().uuidString.prefix(12).lowercased())",
            deviceName: deviceName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "EARTH ONE Device" : deviceName,
            tokenHash: hash,
            issuedAt: now,
            expiresAt: now.addingTimeInterval(clampedTTL)
        )
        tickets.insert(ticket, at: 0)
        pruneHistory()
        save()

        var comps = URLComponents()
        comps.scheme = "earthone"
        comps.host = "pair"
        comps.queryItems = [
            URLQueryItem(name: "ticketId", value: ticket.id),
            URLQueryItem(name: "token", value: rawToken),
            URLQueryItem(name: "exp", value: String(Int(ticket.expiresAt.timeIntervalSince1970)))
        ]
        let deepLink = comps.url?.absoluteString ?? "earthone://pair?ticketId=\(ticket.id)&token=\(rawToken)"
        DiagnosticLogger.shared.log("Issued pairing ticket \(ticket.id) for \(ticket.deviceName), expires in \(Int(clampedTTL))s", category: "pairing")
        return IssuedPairingSession(ticket: ticket, rawToken: rawToken, deepLink: deepLink)
    }

    /// Authoritative receiving-side validation.
    /// Rejects malformed, static bridge-token.txt, unknown, revoked, replayed, and expired tokens.
    public func validateAndConsume(
        rawToken: String,
        staticBridgeToken: String? = nil
    ) -> PairingValidationResult {
        let trimmed = rawToken.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            return reject(.malformed, "Pairing token is empty.")
        }

        // Explicitly reject static bridge-token.txt — never treat static bridge tokens as expiring pairing tickets.
        let bridgeCandidate = staticBridgeToken?.trimmingCharacters(in: .whitespacesAndNewlines) ?? Self.loadStaticBridgeToken()
        if let bridge = bridgeCandidate, !bridge.isEmpty, trimmed == bridge {
            return reject(.staticBridgeTokenRejected, "Static bridge-token.txt cannot be used as an expiring pairing ticket.")
        }

        guard trimmed.hasPrefix(tokenPrefix), trimmed.count >= 48 else {
            return reject(.malformed, "Malformed pairing token format.")
        }

        let hash = Self.sha256Hex(trimmed)
        guard let idx = tickets.firstIndex(where: { $0.tokenHash == hash }) else {
            return reject(.unknownToken, "Pairing ticket not found or unrecognized.")
        }

        var ticket = tickets[idx]
        let now = nowProvider()

        if ticket.revokedAt != nil {
            return reject(.revoked, "Pairing ticket \(ticket.id) has been revoked.")
        }
        if ticket.usedAt != nil {
            return reject(.replayed, "Pairing ticket \(ticket.id) has already been consumed (replay blocked).")
        }
        if ticket.isExpired(at: now) {
            return reject(.expired, "Pairing ticket \(ticket.id) expired at \(ISO8601DateFormatter().string(from: ticket.expiresAt)).")
        }

        // Consume single-use ticket atomically
        ticket.usedAt = now
        tickets[idx] = ticket
        save()
        DiagnosticLogger.shared.log("Validated and consumed pairing ticket \(ticket.id) for \(ticket.deviceName)", category: "pairing")
        return .valid(ticket)
    }

    public func revokeTicket(id: String) -> Bool {
        guard let idx = tickets.firstIndex(where: { $0.id == id }) else { return false }
        tickets[idx].revokedAt = nowProvider()
        save()
        DiagnosticLogger.shared.log("Revoked pairing ticket \(id)", category: "pairing")
        return true
    }

    public func revokeAllActiveTickets() {
        let now = nowProvider()
        var changed = false
        for i in tickets.indices where tickets[i].revokedAt == nil && tickets[i].usedAt == nil {
            tickets[i].revokedAt = now
            changed = true
        }
        if changed {
            save()
            DiagnosticLogger.shared.log("Revoked all active pairing tickets", category: "pairing")
        }
    }

    public func activeTicketsCount() -> Int {
        let now = nowProvider()
        return tickets.filter { $0.revokedAt == nil && $0.usedAt == nil && !$0.isExpired(at: now) }.count
    }

    private func reject(_ code: PairingValidationFailure, _ message: String) -> PairingValidationResult {
        DiagnosticLogger.shared.log("Rejected pairing: \(code.rawValue) - \(message)", category: "pairing", level: "WARN")
        return .rejected(code, message)
    }

    private func generateSecureToken() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        if status == errSecSuccess {
            return tokenPrefix + bytes.map { String(format: "%02x", $0) }.joined()
        }
        let key = SymmetricKey(size: .bits256)
        let hex = key.withUnsafeBytes { ptr in
            ptr.map { String(format: "%02x", $0) }.joined()
        }
        return tokenPrefix + hex
    }

    public static func sha256Hex(_ input: String) -> String {
        let digest = SHA256.hash(data: Data(input.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    private static func loadStaticBridgeToken() -> String? {
        let url = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/bridge-token.txt")
        guard let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    private func pruneHistory() {
        if tickets.count > 100 {
            tickets = Array(tickets.prefix(100))
        }
    }

    private func load() {
        guard let data = try? Data(contentsOf: storeURL) else { return }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        if let decoded = try? dec.decode([DevicePairingTicket].self, from: data) {
            tickets = decoded
        }
    }

    private func save() {
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted]
        enc.dateEncodingStrategy = .iso8601
        if let data = try? enc.encode(tickets) {
            try? data.write(to: storeURL, options: .atomic)
        }
    }
}
