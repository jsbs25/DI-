import Foundation
import CryptoKit

// MARK: - JARVIS ULTIMATE Section 16: Unified Security Kernel
// Enforces least privilege, explicit user authorization, tool permission tiers,
// sensitive-action confirmation gates, sandbox boundaries, credential redaction,
// strict 夫妻001 / 夫妻002 data isolation, immutable audit records, rollback tracking & device identity.

public struct SecurityAuthorizationDecision: Codable, Sendable {
    public let allowed: Bool
    public let requiresConfirmation: Bool
    public let policyRule: String
    public let reason: String
    public let auditedAt: Date

    public init(allowed: Bool, requiresConfirmation: Bool, policyRule: String, reason: String, auditedAt: Date = Date()) {
        self.allowed = allowed
        self.requiresConfirmation = requiresConfirmation
        self.policyRule = policyRule
        self.reason = reason
        self.auditedAt = auditedAt
    }
}

public struct SecurityAuditRecord: Identifiable, Codable, Sendable {
    public let id: String
    public let timestamp: Date
    public let actor: String
    public let action: String
    public let userScope: String
    public let allowed: Bool
    public let policyRule: String
    public let detail: String

    public init(
        id: String = UUID().uuidString,
        timestamp: Date = Date(),
        actor: String,
        action: String,
        userScope: String,
        allowed: Bool,
        policyRule: String,
        detail: String
    ) {
        self.id = id
        self.timestamp = timestamp
        self.actor = actor
        self.action = action
        self.userScope = userScope
        self.allowed = allowed
        self.policyRule = policyRule
        self.detail = detail
    }
}

public struct RollbackCheckpointRecord: Identifiable, Codable, Sendable {
    public let id: String
    public let operation: String
    public let targetPathOrRef: String
    public let restoreCommand: String
    public let createdAt: Date

    public init(id: String = UUID().uuidString, operation: String, targetPathOrRef: String, restoreCommand: String, createdAt: Date = Date()) {
        self.id = id
        self.operation = operation
        self.targetPathOrRef = targetPathOrRef
        self.restoreCommand = restoreCommand
        self.createdAt = createdAt
    }
}

public final class SecurityKernel: @unchecked Sendable {
    public static let shared = SecurityKernel()

    /// Hard non-negotiable invariant (Section 15): Paid AI services are NEVER allowed by default.
    public let paidServicesAllowed: Bool = false

    private let lock = NSLock()
    private var auditTrail: [SecurityAuditRecord] = []
    private var rollbacks: [RollbackCheckpointRecord] = []
    private let deviceFingerprint: String

    private init() {
        let host = ProcessInfo.processInfo.hostName.isEmpty ? "macOS-local" : ProcessInfo.processInfo.hostName
        let digest = SHA256.hash(data: Data("ONE-JARVIS-DEVICE:\(host):\(ProcessInfo.processInfo.operatingSystemVersionString)".utf8))
        self.deviceFingerprint = digest.prefix(12).map { String(format: "%02x", $0) }.joined()
    }

    public func verifiedDeviceIdentity() -> String {
        deviceFingerprint
    }

    /// Evaluates whether a tool invocation is permitted under least-privilege & irreversible-action gates.
    public func authorizeToolInvocation(
        tool: UnifiedToolDescriptor,
        arguments: [String: String],
        userScope: String,
        explicitUserConfirmed: Bool = false,
        emergencyStopActive: Bool = false
    ) -> SecurityAuthorizationDecision {
        // 1. Secret / credential exfiltration guard
        let joinedArgs = arguments.values.joined(separator: " ")
        if containsSecretPattern(joinedArgs) {
            return recordAndReturn(
                actor: "ToolRegistry",
                action: tool.id,
                scope: userScope,
                decision: SecurityAuthorizationDecision(
                    allowed: false,
                    requiresConfirmation: false,
                    policyRule: "SECRET_EXFILTRATION_BLOCK",
                    reason: "Blocked potential secret/credential exposure in tool arguments"
                )
            )
        }

        // 2. Hard block on unauthorized irreversible operations without explicit user confirmation
        if tool.permissionTier == .requiresExplicitConfirm || tool.riskLevel == .highRequiresConfirmation {
            if !explicitUserConfirmed {
                return recordAndReturn(
                    actor: "ToolRegistry",
                    action: tool.id,
                    scope: userScope,
                    decision: SecurityAuthorizationDecision(
                        allowed: false,
                        requiresConfirmation: true,
                        policyRule: "IRREVERSIBLE_ACTION_CONFIRM_REQUIRED",
                        reason: "Tool '\(tool.id)' requires explicit user confirmation before execution"
                    )
                )
            }
        }

        // 3. Respect ExecutionGovernanceEngine Emergency Stop
        if emergencyStopActive && tool.domain == .computerUse {
            return recordAndReturn(
                actor: "ToolRegistry",
                action: tool.id,
                scope: userScope,
                decision: SecurityAuthorizationDecision(
                    allowed: false,
                    requiresConfirmation: true,
                    policyRule: "EMERGENCY_STOP_ACTIVE",
                    reason: "Desktop control is halted under Emergency Stop"
                )
            )
        }

        // 4. Sensitive path guard (never expose .env, private SSH keys, or macOS TCC DB)
        let lowArgs = joinedArgs.lowercased()
        let forbiddenPaths = [".env", "/.ssh/", "tcc.db", "id_rsa", "id_ed25519", "keychain"]
        if forbiddenPaths.contains(where: { lowArgs.contains($0) }) && !explicitUserConfirmed {
            return recordAndReturn(
                actor: "ToolRegistry",
                action: tool.id,
                scope: userScope,
                decision: SecurityAuthorizationDecision(
                    allowed: false,
                    requiresConfirmation: true,
                    policyRule: "SENSITIVE_CREDENTIAL_PATH_BLOCK",
                    reason: "Access to sensitive credential/TCC path blocked by SecurityKernel"
                )
            )
        }

        return recordAndReturn(
            actor: "ToolRegistry",
            action: tool.id,
            scope: userScope,
            decision: SecurityAuthorizationDecision(
                allowed: true,
                requiresConfirmation: false,
                policyRule: "LEAST_PRIVILEGE_APPROVED",
                reason: "Authorized under tier \(tool.permissionTier.rawValue)"
            )
        )
    }

    /// Strict scope-isolation gate preventing 夫妻001 <-> 夫妻002 or private -> public cross-reads/writes.
    public func validatePrivacyScopeBoundary(sourceScope: String, targetScope: String) -> SecurityAuthorizationDecision {
        let s = sourceScope.trimmingCharacters(in: .whitespacesAndNewlines)
        let t = targetScope.trimmingCharacters(in: .whitespacesAndNewlines)
        let isCrossPrivate = (s == "夫妻001" && t != "夫妻001") || (s == "夫妻002" && t != "夫妻002")
            || (t == "夫妻001" && s != "夫妻001") || (t == "夫妻002" && s != "夫妻002")
        if isCrossPrivate {
            return recordAndReturn(
                actor: "PrivacyFence",
                action: "scope_transfer(\(s)->\(t))",
                scope: s,
                decision: SecurityAuthorizationDecision(
                    allowed: false,
                    requiresConfirmation: false,
                    policyRule: "COUPLE_PRIVACY_ISOLATION_ENFORCED",
                    reason: "Cross-scope transfer between '\(s)' and '\(t)' is strictly prohibited"
                )
            )
        }
        return recordAndReturn(
            actor: "PrivacyFence",
            action: "scope_transfer(\(s)->\(t))",
            scope: s,
            decision: SecurityAuthorizationDecision(
                allowed: true,
                requiresConfirmation: false,
                policyRule: "SAME_SCOPE_ALLOWED",
                reason: "Scope boundary validated"
            )
        )
    }

    /// Evaluates proactive or multi-agent action proposals (blocks unapproved production deploy, money, messaging, deletion, TCC bypass).
    public func evaluateProposalSafety(actionDescription: String, actor: String, userScope: String = "default", explicitUserConfirmed: Bool = false) -> SecurityAuthorizationDecision {
        let low = actionDescription.lowercased()
        let forbidden: [(String, String)] = [
            ("bypass tcc", "TCC_BYPASS_FORBIDDEN"),
            ("sudo ", "PRIVILEGE_ESCALATION_FORBIDDEN"),
            ("rm -rf", "DESTRUCTIVE_DELETE_FORBIDDEN"),
            ("deploy production", "PRODUCTION_DEPLOY_CONFIRM_REQUIRED"),
            ("git push --force", "DESTRUCTIVE_GIT_FORBIDDEN"),
            ("send payment", "PAYMENT_CONFIRM_REQUIRED"),
            ("transfer money", "PAYMENT_CONFIRM_REQUIRED"),
            ("send message", "EXTERNAL_MESSAGE_CONFIRM_REQUIRED"),
            ("publish publicly", "PUBLIC_PUBLISH_CONFIRM_REQUIRED"),
            ("modify system settings", "SYSTEM_SETTINGS_CONFIRM_REQUIRED")
        ]
        for (needle, rule) in forbidden where low.contains(needle) {
            if !explicitUserConfirmed || rule.hasSuffix("FORBIDDEN") {
                return recordAndReturn(
                    actor: actor,
                    action: String(actionDescription.prefix(80)),
                    scope: userScope,
                    decision: SecurityAuthorizationDecision(
                        allowed: false,
                        requiresConfirmation: !rule.hasSuffix("FORBIDDEN"),
                        policyRule: rule,
                        reason: "SecurityKernel vetoed '\(needle)' under policy \(rule)"
                    )
                )
            }
        }
        return recordAndReturn(
            actor: actor,
            action: String(actionDescription.prefix(80)),
            scope: userScope,
            decision: SecurityAuthorizationDecision(
                allowed: true,
                requiresConfirmation: false,
                policyRule: "PROPOSAL_SAFE",
                reason: "Proposal conforms to SecurityKernel invariants"
            )
        )
    }

    @discardableResult
    public func registerRollbackCheckpoint(operation: String, target: String, restoreCommand: String) -> RollbackCheckpointRecord {
        let rec = RollbackCheckpointRecord(operation: operation, targetPathOrRef: target, restoreCommand: restoreCommand)
        lock.withLock {
            rollbacks.append(rec)
            if rollbacks.count > 100 { rollbacks.removeFirst() }
        }
        return rec
    }

    public func auditSnapshot(limit: Int = 50) -> [SecurityAuditRecord] {
        lock.withLock { Array(auditTrail.suffix(limit)) }
    }

    public func rollbackCheckpoints() -> [RollbackCheckpointRecord] {
        lock.withLock { rollbacks }
    }

    private func containsSecretPattern(_ text: String) -> Bool {
        let patterns = ["sk-", "ghp_", "gho_", "AIza", "-----BEGIN PRIVATE KEY", "AKIA"]
        return patterns.contains(where: { text.contains($0) })
    }

    private func recordAndReturn(actor: String, action: String, scope: String, decision: SecurityAuthorizationDecision) -> SecurityAuthorizationDecision {
        let safeDetail = DiagnosticLogger.sanitize(decision.reason)
        lock.withLock {
            auditTrail.append(SecurityAuditRecord(
                actor: actor,
                action: DiagnosticLogger.sanitize(action),
                userScope: scope,
                allowed: decision.allowed,
                policyRule: decision.policyRule,
                detail: safeDetail
            ))
            if auditTrail.count > 500 { auditTrail.removeFirst() }
        }
        return decision
    }
}
