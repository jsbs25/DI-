import Foundation

// MARK: - Unified Execution Governance Engine (Phase 5 P0.2)
// Authoritatively connects Nexus Autonomy Level (L0–L4) and Emergency Stop
// to local macOS execution in ONEJarvisCore and Engine A.
// Enforcement is deterministic and model-independent, evaluated immediately before tool execution.

public enum NexusAutonomyLevel: String, Codable, Sendable, CaseIterable {
    case l0 = "L0"
    case l1 = "L1"
    case l2 = "L2"
    case l3 = "L3"
    case l4 = "L4"
    case unknown = "UNKNOWN"

    public static func parse(_ raw: String?) -> NexusAutonomyLevel {
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased(),
              !trimmed.isEmpty else {
            return .unknown
        }
        switch trimmed {
        case "L0": return .l0
        case "L1": return .l1
        case "L2": return .l2
        case "L3": return .l3
        case "L4": return .l4
        default: return .unknown
        }
    }

    public var displayTitle: String {
        switch self {
        case .l0: return "L0 · 仅观察 (Observe Only)"
        case .l1: return "L1 · 仅规划 (Plan Only)"
        case .l2: return "L2 · 辅助执行 (Safe Local Write)"
        case .l3: return "L3 · 受监督自治 (Supervised Autonomous)"
        case .l4: return "L4 · 全自动 (Full Autonomous)"
        case .unknown: return "UNKNOWN · 故障安全拒绝 (Fail-Closed)"
        }
    }
}

public enum ActionGovernanceCategory: String, Codable, Sendable, CaseIterable {
    case observation = "observation"
    case planning = "planning"
    case localWrite = "local_write"
    case normalOperation = "normal_operation"
    case sensitiveHighRisk = "sensitive_high_risk"
    case irreversibleExternal = "irreversible_external"
}

public enum GovernanceDecisionKind: String, Codable, Sendable {
    case allow = "ALLOW"
    case requireApproval = "REQUIRE_APPROVAL"
    case deny = "DENY"
}

public struct GovernanceDecision: Codable, Sendable, Equatable {
    public let decision: GovernanceDecisionKind
    public let autonomyLevel: NexusAutonomyLevel
    public let category: ActionGovernanceCategory
    public let actionName: String
    public let reason: String
    public let emergencyStopActive: Bool
    public let timestamp: Date

    public init(
        decision: GovernanceDecisionKind,
        autonomyLevel: NexusAutonomyLevel,
        category: ActionGovernanceCategory,
        actionName: String,
        reason: String,
        emergencyStopActive: Bool,
        timestamp: Date = Date()
    ) {
        self.decision = decision
        self.autonomyLevel = autonomyLevel
        self.category = category
        self.actionName = actionName
        self.reason = reason
        self.emergencyStopActive = emergencyStopActive
        self.timestamp = timestamp
    }
}

public struct GovernanceAuditRecord: Identifiable, Codable, Sendable {
    public let id: String
    public let taskId: String
    public let entryPoint: String
    public let engine: String
    public let actionName: String
    public let category: ActionGovernanceCategory
    public let autonomyLevel: NexusAutonomyLevel
    public let decision: GovernanceDecisionKind
    public let reason: String
    public let timestamp: Date

    public init(
        id: String = UUID().uuidString,
        taskId: String,
        entryPoint: String,
        engine: String,
        actionName: String,
        category: ActionGovernanceCategory,
        autonomyLevel: NexusAutonomyLevel,
        decision: GovernanceDecisionKind,
        reason: String,
        timestamp: Date = Date()
    ) {
        self.id = id
        self.taskId = taskId
        self.entryPoint = entryPoint
        self.engine = engine
        self.actionName = actionName
        self.category = category
        self.autonomyLevel = autonomyLevel
        self.decision = decision
        self.reason = reason
        self.timestamp = timestamp
    }
}

@MainActor
public final class ExecutionGovernanceEngine: ObservableObject {
    public static let shared = ExecutionGovernanceEngine()

    @Published public private(set) var autonomyLevel: NexusAutonomyLevel = .l3
    @Published public private(set) var emergencyStopActive: Bool = false
    @Published public private(set) var emergencyStopReason: String = ""
    @Published public private(set) var lastUpdatedSource: String = "default-boot"
    @Published public private(set) var auditTrail: [GovernanceAuditRecord] = []

    public var onEmergencyStopChanged: (@MainActor (Bool, String) -> Void)?

    private let auditFileURL: URL
    private let maxAuditRecords = 400

    public init(storageDirectory: URL? = nil) {
        let baseDir = storageDirectory
            ?? FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".one-jarvis/native-logs", isDirectory: true)
        try? FileManager.default.createDirectory(at: baseDir, withIntermediateDirectories: true)
        self.auditFileURL = baseDir.appendingPathComponent("governance-audit.json")
        loadAuditTrail()
    }

    /// Synchronizes autonomy level from Nexus Store. Passing nil or unrecognized strings
    /// transitions to `.unknown` (fail-closed) rather than silently permitting execution.
    public func syncAutonomyLevel(raw: String?, source: String = "nexus") {
        let parsed = NexusAutonomyLevel.parse(raw)
        autonomyLevel = parsed
        lastUpdatedSource = source
        DiagnosticLogger.shared.log("Autonomy level synced to \(parsed.rawValue) from \(source)", category: "governance")
    }

    public func setAutonomyLevel(_ level: NexusAutonomyLevel, source: String = "local") {
        autonomyLevel = level
        lastUpdatedSource = source
        DiagnosticLogger.shared.log("Autonomy level set to \(level.rawValue) from \(source)", category: "governance")
    }

    public func triggerEmergencyStop(reason: String, source: String = "user") {
        emergencyStopActive = true
        emergencyStopReason = reason.isEmpty ? "Emergency Stop activated" : reason
        let rec = GovernanceAuditRecord(
            taskId: "",
            entryPoint: source,
            engine: "UnifiedGovernance",
            actionName: "EMERGENCY_STOP",
            category: .irreversibleExternal,
            autonomyLevel: autonomyLevel,
            decision: .deny,
            reason: "Emergency Stop triggered: \(emergencyStopReason)"
        )
        appendAudit(rec)
        DiagnosticLogger.shared.log("EMERGENCY STOP TRIGGERED by \(source): \(emergencyStopReason)", category: "governance", level: "WARN")
        onEmergencyStopChanged?(true, emergencyStopReason)
    }

    public func resumeFromEmergencyStop(authorizedBy: String = "user") {
        guard emergencyStopActive else { return }
        emergencyStopActive = false
        emergencyStopReason = ""
        let rec = GovernanceAuditRecord(
            taskId: "",
            entryPoint: authorizedBy,
            engine: "UnifiedGovernance",
            actionName: "EMERGENCY_STOP_RESUME",
            category: .normalOperation,
            autonomyLevel: autonomyLevel,
            decision: .allow,
            reason: "Emergency Stop explicitly cleared by \(authorizedBy)"
        )
        appendAudit(rec)
        DiagnosticLogger.shared.log("Emergency Stop cleared by \(authorizedBy)", category: "governance")
        onEmergencyStopChanged?(false, "")
    }

    /// Pure deterministic policy evaluation table (L0–L4 + Unknown fail-closed + Emergency Stop).
    public static func evaluatePolicy(
        level: NexusAutonomyLevel,
        category: ActionGovernanceCategory,
        emergencyStopActive: Bool,
        actionName: String
    ) -> GovernanceDecision {
        if emergencyStopActive {
            return GovernanceDecision(
                decision: .deny,
                autonomyLevel: level,
                category: category,
                actionName: actionName,
                reason: "Blocked: Emergency Stop is active across both engines until explicitly resumed.",
                emergencyStopActive: true
            )
        }

        switch level {
        case .unknown:
            return GovernanceDecision(
                decision: .deny,
                autonomyLevel: level,
                category: category,
                actionName: actionName,
                reason: "Fail-closed: Nexus autonomy level cannot be determined; refusing execution.",
                emergencyStopActive: false
            )

        case .l0:
            if category == .observation {
                return GovernanceDecision(
                    decision: .allow,
                    autonomyLevel: level,
                    category: category,
                    actionName: actionName,
                    reason: "Allowed at L0 (Observe Only): read-only observation permitted.",
                    emergencyStopActive: false
                )
            }
            return GovernanceDecision(
                decision: .deny,
                autonomyLevel: level,
                category: category,
                actionName: actionName,
                reason: "Denied at L0 (Observe Only): \(category.rawValue) is prohibited.",
                emergencyStopActive: false
            )

        case .l1:
            if category == .observation || category == .planning {
                return GovernanceDecision(
                    decision: .allow,
                    autonomyLevel: level,
                    category: category,
                    actionName: actionName,
                    reason: "Allowed at L1 (Plan Only): observation and planning permitted.",
                    emergencyStopActive: false
                )
            }
            return GovernanceDecision(
                decision: .deny,
                autonomyLevel: level,
                category: category,
                actionName: actionName,
                reason: "Denied at L1 (Plan Only): execution action \(category.rawValue) is prohibited.",
                emergencyStopActive: false
            )

        case .l2:
            switch category {
            case .observation, .planning, .localWrite:
                return GovernanceDecision(
                    decision: .allow,
                    autonomyLevel: level,
                    category: category,
                    actionName: actionName,
                    reason: "Allowed at L2 (Safe Local Write): \(category.rawValue) permitted.",
                    emergencyStopActive: false
                )
            case .normalOperation:
                return GovernanceDecision(
                    decision: .requireApproval,
                    autonomyLevel: level,
                    category: category,
                    actionName: actionName,
                    reason: "Approval required at L2: interactive desktop operation requires user confirmation.",
                    emergencyStopActive: false
                )
            case .sensitiveHighRisk, .irreversibleExternal:
                return GovernanceDecision(
                    decision: .deny,
                    autonomyLevel: level,
                    category: category,
                    actionName: actionName,
                    reason: "Denied at L2: \(category.rawValue) is blocked at this autonomy level.",
                    emergencyStopActive: false
                )
            }

        case .l3:
            switch category {
            case .observation, .planning, .localWrite, .normalOperation:
                return GovernanceDecision(
                    decision: .allow,
                    autonomyLevel: level,
                    category: category,
                    actionName: actionName,
                    reason: "Allowed at L3 (Supervised Autonomous): \(category.rawValue) permitted.",
                    emergencyStopActive: false
                )
            case .sensitiveHighRisk, .irreversibleExternal:
                return GovernanceDecision(
                    decision: .requireApproval,
                    autonomyLevel: level,
                    category: category,
                    actionName: actionName,
                    reason: "Approval required at L3: \(category.rawValue) requires explicit user confirmation.",
                    emergencyStopActive: false
                )
            }

        case .l4:
            switch category {
            case .observation, .planning, .localWrite, .normalOperation, .sensitiveHighRisk:
                return GovernanceDecision(
                    decision: .allow,
                    autonomyLevel: level,
                    category: category,
                    actionName: actionName,
                    reason: "Allowed at L4 (Full Autonomous): \(category.rawValue) permitted with audit logging.",
                    emergencyStopActive: false
                )
            case .irreversibleExternal:
                return GovernanceDecision(
                    decision: .requireApproval,
                    autonomyLevel: level,
                    category: category,
                    actionName: actionName,
                    reason: "Approval required at L4: irreversible external action requires final confirmation.",
                    emergencyStopActive: false
                )
            }
        }
    }

    /// Authoritative runtime gate called immediately prior to tool execution.
    @discardableResult
    public func evaluate(
        actionName: String,
        category: ActionGovernanceCategory,
        taskId: String = "",
        entryPoint: String = "runtime",
        engine: String = "ONEJarvisCore"
    ) -> GovernanceDecision {
        let result = Self.evaluatePolicy(
            level: autonomyLevel,
            category: category,
            emergencyStopActive: emergencyStopActive,
            actionName: actionName
        )
        let record = GovernanceAuditRecord(
            taskId: taskId,
            entryPoint: entryPoint,
            engine: engine,
            actionName: actionName,
            category: category,
            autonomyLevel: autonomyLevel,
            decision: result.decision,
            reason: result.reason,
            timestamp: result.timestamp
        )
        appendAudit(record)
        DiagnosticLogger.shared.log(
            "[\(result.decision.rawValue)] \(engine)/\(entryPoint) action=\(actionName) cat=\(category.rawValue) level=\(autonomyLevel.rawValue) reason=\(result.reason)",
            category: "governance",
            level: result.decision == .deny ? "WARN" : "INFO"
        )
        return result
    }

    // MARK: - Action Classification Helpers

    public static func classify(
        stepKind: PlannedStepKind,
        riskLevel: ActionRiskLevel,
        parameters: [String: String] = [:]
    ) -> ActionGovernanceCategory {
        let joined = parameters.values.joined(separator: " ").lowercased()
        let irreversibleHints = ["rm -rf", "format disk", "wire transfer", "deploy production", "git push --force", "delete account", "永久删除", "转账", "发布生产"]
        if irreversibleHints.contains(where: { joined.contains($0) }) {
            return .irreversibleExternal
        }
        if riskLevel == .high {
            return .sensitiveHighRisk
        }

        switch stepKind {
        case .discoverApps, .findFiles, .readDocument, .observeScreen, .inspectAccessibility, .verifyResult:
            return .observation
        case .summarizeDocument:
            return .planning
        case .openApp, .focusWindow, .openURL, .searchWeb, .searchYouTube, .selectYouTubeVideo, .toggleFullscreen, .revealInFinder, .wait:
            return .localWrite
        case .axPress, .clickPoint, .typeText, .pressHotkey, .scrollPage, .dynamicAutonomousLoop, .customGatewayStep:
            return .normalOperation
        }
    }

    public static func classify(actionName: String, args: [String: String] = [:]) -> ActionGovernanceCategory {
        let lowerName = actionName.lowercased()
        let lowerArgs = args.values.joined(separator: " ").lowercased()
        let combined = "\(lowerName) \(lowerArgs)"

        let irreversibleHints = ["rm -rf", "sudo", "deploy_prod", "delete_all", "transfer", "wire", "payment", "pay ", "付款", "支付", "转账", "永久删除", "清空废纸篓"]
        if irreversibleHints.contains(where: { combined.contains($0) }) {
            return .irreversibleExternal
        }

        let highRiskHints = ["send_message", "send_wechat", "send_email", "delete", "trash", "remove", "password", "credential", "keychain", "token", "shell", "mac_shell", "run_python", "发送消息", "发微信", "删除"]
        if highRiskHints.contains(where: { combined.contains($0) }) {
            return .sensitiveHighRisk
        }

        let observationHints = ["observe", "screenshot", "capture", "discover", "list_apps", "frontmost", "read", "find_files", "clipboard_read", "inspect", "verify", "status", "health", "now_playing"]
        if observationHints.contains(where: { lowerName.contains($0) }) {
            return .observation
        }

        let localWriteHints = [
            "open_app", "open_url", "focus", "search", "youtube", "music", "wait", "reveal",
            "clipboard_write", "volume", "brightness", "dark_mode",
            "启动应用", "打开应用", "直达网页", "系统控制", "全自动影音", "系统外观",
            "截屏", "截图", "倒计时", "提醒事项", "整理桌面", "备忘录", "本机系统诊断", "找文件", "搜索文件", "音乐引擎"
        ]
        if localWriteHints.contains(where: { lowerName.contains($0) }) {
            return .localWrite
        }

        return .normalOperation
    }

    private func appendAudit(_ record: GovernanceAuditRecord) {
        auditTrail.insert(record, at: 0)
        if auditTrail.count > maxAuditRecords {
            auditTrail = Array(auditTrail.prefix(maxAuditRecords))
        }
        saveAuditTrail()
    }

    private func loadAuditTrail() {
        guard let data = try? Data(contentsOf: auditFileURL) else { return }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        if let items = try? dec.decode([GovernanceAuditRecord].self, from: data) {
            auditTrail = items
        }
    }

    private func saveAuditTrail() {
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted]
        enc.dateEncodingStrategy = .iso8601
        if let data = try? enc.encode(auditTrail) {
            try? data.write(to: auditFileURL, options: .atomic)
        }
    }
}
