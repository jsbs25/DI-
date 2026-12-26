import Foundation
import Network

// MARK: - JARVIS ULTIMATE Section 10: Event-Driven Proactive Agent Architecture
// Supports TaskEvent, live FileChangeEvent (DispatchSource), DeviceStateEvent,
// live NetworkStateEvent (NWPathMonitor), BackgroundTaskEvent, CalendarScheduleEvent,
// and AuthorizedMonitorEvent — strictly bounded by SecurityKernel confirmation gates.

public enum AgentEventKind: String, Codable, CaseIterable, Sendable {
    case taskEvent = "TASK_EVENT"
    case fileChangeEvent = "FILE_CHANGE_EVENT"
    case deviceStateEvent = "DEVICE_STATE_EVENT"
    case networkStateEvent = "NETWORK_STATE_EVENT"
    case backgroundTaskEvent = "BACKGROUND_TASK_EVENT"
    case calendarScheduleEvent = "CALENDAR_SCHEDULE_EVENT"
    case authorizedMonitorEvent = "AUTHORIZED_MONITOR_EVENT"
}

public struct ProactiveAgentEvent: Identifiable, Codable, Sendable {
    public let id: String
    public let kind: AgentEventKind
    public let source: String
    public let summary: String
    public let payload: [String: String]
    public let userScope: String
    public let timestamp: Date

    public init(
        id: String = UUID().uuidString,
        kind: AgentEventKind,
        source: String,
        summary: String,
        payload: [String: String] = [:],
        userScope: String = "default",
        timestamp: Date = Date()
    ) {
        self.id = id
        self.kind = kind
        self.source = source
        self.summary = summary
        self.payload = payload
        self.userScope = userScope
        self.timestamp = timestamp
    }
}

public struct ProactiveReactionRecord: Identifiable, Codable, Sendable {
    public let id: String
    public let eventId: String
    public let eventKind: AgentEventKind
    public let proposedAction: String
    public let autoExecuted: Bool
    public let requiresConfirmation: Bool
    public let securityRule: String
    public let detail: String
    public let timestamp: Date

    public init(
        id: String = UUID().uuidString,
        eventId: String,
        eventKind: AgentEventKind,
        proposedAction: String,
        autoExecuted: Bool,
        requiresConfirmation: Bool,
        securityRule: String,
        detail: String,
        timestamp: Date = Date()
    ) {
        self.id = id
        self.eventId = eventId
        self.eventKind = eventKind
        self.proposedAction = proposedAction
        self.autoExecuted = autoExecuted
        self.requiresConfirmation = requiresConfirmation
        self.securityRule = securityRule
        self.detail = detail
        self.timestamp = timestamp
    }
}

public final class EventDrivenAgentEngine: @unchecked Sendable {
    public static let shared = EventDrivenAgentEngine()

    private let lock = NSLock()
    private var eventHistory: [ProactiveAgentEvent] = []
    private var reactions: [ProactiveReactionRecord] = []
    private var fileWatchSources: [String: DispatchSourceFileSystemObject] = [:]
    private var fileDescriptors: [String: Int32] = [:]
    private var pathMonitor: NWPathMonitor?
    private let watchQueue = DispatchQueue(label: "com.earthone.jarvis.eventbus", qos: .utility)
    public var onEventProcessed: (@Sendable (ProactiveAgentEvent, ProactiveReactionRecord) -> Void)?

    private init() {}

    /// Starts real macOS live file watching on an explicitly authorized path using `DispatchSource.makeFileSystemObjectSource`.
    @discardableResult
    public func watchAuthorizedFile(atPath path: String, userScope: String = "default") -> Bool {
        let fd = open(path, O_EVTONLY)
        guard fd >= 0 else { return false }
        let source = DispatchSource.makeFileSystemObjectSource(
            fileDescriptor: fd,
            eventMask: [.write, .rename, .extend, .attrib],
            queue: watchQueue
        )
        source.setEventHandler { [weak self] in
            self?.publish(ProactiveAgentEvent(
                kind: .fileChangeEvent,
                source: "DispatchSource:\(path)",
                summary: "Detected file modification at \(URL(fileURLWithPath: path).lastPathComponent)",
                payload: ["path": path],
                userScope: userScope
            ))
        }
        source.setCancelHandler {
            close(fd)
        }
        lock.withLock {
            fileWatchSources[path]?.cancel()
            fileWatchSources[path] = source
            fileDescriptors[path] = fd
        }
        source.resume()
        return true
    }

    public func stopWatchingFile(atPath path: String) {
        lock.withLock {
            fileWatchSources[path]?.cancel()
            fileWatchSources.removeValue(forKey: path)
            fileDescriptors.removeValue(forKey: path)
        }
    }

    /// Starts real macOS `NWPathMonitor` network state monitoring.
    public func startNetworkMonitoring() {
        let shouldStart = lock.withLock { pathMonitor == nil }
        guard shouldStart else { return }
        let mon = NWPathMonitor()
        mon.pathUpdateHandler = { [weak self] path in
            let statusStr = (path.status == .satisfied) ? "online" : "offline"
            self?.publish(ProactiveAgentEvent(
                kind: .networkStateEvent,
                source: "NWPathMonitor",
                summary: "Network state changed: \(statusStr)",
                payload: ["status": statusStr]
            ))
        }
        lock.withLock { pathMonitor = mon }
        mon.start(queue: watchQueue)
    }

    /// Publishes an event onto the unified bus, computes a bounded proactive reaction,
    /// and strictly enforces SecurityKernel confirmation gates for any irreversible action.
    @discardableResult
    public func publish(_ event: ProactiveAgentEvent, proposedActionOverride: String? = nil) -> ProactiveReactionRecord {
        let proposed: String = proposedActionOverride ?? {
            switch event.kind {
            case .taskEvent: return "Inspect task state and resume safely if interrupted"
            case .fileChangeEvent: return "Index updated file metadata and prepare diff summary"
            case .deviceStateEvent: return "Record device health telemetry and adjust concurrency"
            case .networkStateEvent: return "Switch ModelGateway failover policy according to network reachability"
            case .backgroundTaskEvent: return "Checkpoint background progress and emit summary notification"
            case .calendarScheduleEvent: return "Prepare meeting context briefing for user"
            case .authorizedMonitorEvent: return "Log monitored anomaly and notify user"
            }
        }()

        let decision = SecurityKernel.shared.evaluateProposalSafety(
            actionDescription: proposed,
            actor: "EventDrivenAgentEngine",
            userScope: event.userScope,
            explicitUserConfirmed: false
        )

        let reaction = ProactiveReactionRecord(
            eventId: event.id,
            eventKind: event.kind,
            proposedAction: proposed,
            autoExecuted: decision.allowed && !decision.requiresConfirmation,
            requiresConfirmation: decision.requiresConfirmation,
            securityRule: decision.policyRule,
            detail: decision.allowed
                ? "Safely processed \(event.kind.rawValue): \(proposed)"
                : "Held pending confirmation (\(decision.policyRule)): \(decision.reason)"
        )

        lock.withLock {
            eventHistory.append(event)
            reactions.append(reaction)
            if eventHistory.count > 200 { eventHistory.removeFirst() }
            if reactions.count > 200 { reactions.removeFirst() }
        }
        onEventProcessed?(event, reaction)
        return reaction
    }

    public func recentEvents(limit: Int = 30) -> [ProactiveAgentEvent] {
        lock.withLock { Array(eventHistory.suffix(limit)) }
    }

    public func recentReactions(limit: Int = 30) -> [ProactiveReactionRecord] {
        lock.withLock { Array(reactions.suffix(limit)) }
    }
}
