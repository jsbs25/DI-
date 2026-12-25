import Foundation
import AppKit

// MARK: - Core Navigation & App Sections

public enum JarvisSidebarSection: String, CaseIterable, Identifiable, Sendable {
    case tasks = "Tasks"
    case liveScreen = "Live Screen"
    case applications = "Applications"
    case history = "Task History"
    case memorySkills = "Memory & Skills"
    case permissions = "Permissions"
    case diagnostics = "Diagnostics"
    case settings = "Settings"

    public var id: String { rawValue }

    public var symbol: String {
        switch self {
        case .tasks: return "sparkles"
        case .liveScreen: return "display"
        case .applications: return "square.grid.2x2"
        case .history: return "clock.arrow.circlepath"
        case .memorySkills: return "brain.head.profile"
        case .permissions: return "hand.raised.shield"
        case .diagnostics: return "waveform.path.ecg"
        case .settings: return "gearshape"
        }
    }

    public var subtitle: String {
        switch self {
        case .tasks: return "Autonomous Mac agent"
        case .liveScreen: return "ScreenCaptureKit live feed"
        case .applications: return "Installed & running Mac apps"
        case .history: return "Persistent tasks & queue"
        case .memorySkills: return "7-domain memory & skills"
        case .permissions: return "macOS TCC authorization"
        case .diagnostics: return "Gateway, evals & logs"
        case .settings: return "Gateway, voice & safety"
        }
    }
}

// MARK: - Task-Aware Dynamic Inference Profiles (Phase 4 Section 2)

public enum InferenceProfile: String, Codable, Sendable {
    case simpleLookup = "simple_lookup"
    case searchAndResearch = "search_and_research"
    case multiStepPlanning = "multi_step_planning"
    case documentCreation = "document_creation"
    case codeModification = "code_modification"
    case multiToolWorkflow = "multi_tool_workflow"
    case verificationAndRecovery = "verification_and_recovery"

    public var localNumPredict: Int {
        switch self {
        case .simpleLookup: return 280
        case .searchAndResearch: return 480
        case .multiStepPlanning: return 512
        case .documentCreation: return 768
        case .codeModification: return 720
        case .multiToolWorkflow: return 540
        case .verificationAndRecovery: return 420
        }
    }

    public var localNumCtx: Int {
        // Keep a single consistent KV-cache context size (3072) across profiles so local Ollama
        // stays hot in Apple Silicon unified memory without triggering model reloads between turns,
        // while easily fitting ~900-token prompts plus up to 1024-token code patches.
        3072
    }

    public var cloudMaxTokens: Int {
        switch self {
        case .simpleLookup: return 320
        case .searchAndResearch: return 560
        case .multiStepPlanning, .multiToolWorkflow: return 640
        case .documentCreation: return 900
        case .codeModification: return 1200
        case .verificationAndRecovery: return 480
        }
    }

    public var localTimeoutSec: TimeInterval {
        switch self {
        case .simpleLookup: return 25
        case .searchAndResearch, .verificationAndRecovery: return 40
        case .multiStepPlanning, .multiToolWorkflow: return 45
        case .documentCreation: return 60
        case .codeModification: return 75
        }
    }

    public static func select(for goal: String, round: Int, recovering: Bool) -> InferenceProfile {
        if recovering { return .verificationAndRecovery }
        let low = goal.lowercased()
        if low.contains(".py") || low.contains(".swift") || low.contains(".ts") || low.contains("fix the bug") || low.contains("patch") || low.contains("code") || low.contains("source code") || low.contains("defect") || low.contains("refactor") || low.contains("improve ") {
            return .codeModification
        }
        if low.contains("write ") || low.contains("create a ") || low.contains("summary to ") || low.contains("report to ") || low.contains("brief to ") || low.contains("json file") || low.contains("document") {
            return .documentCreation
        }
        if low.contains("research") || low.contains("compare") || low.contains("web_search") || low.contains("web_fetch") || low.contains("website") {
            return .searchAndResearch
        }
        if low.contains(" and ") || low.contains(" then ") || low.contains("combined") || low.contains("worktree") {
            return .multiToolWorkflow
        }
        if round == 0 && low.count > 85 {
            return .multiStepPlanning
        }
        return .simpleLookup
    }
}

// MARK: - 5-Stage Independent Verification Model (Phase 4 Section 5)

public struct FiveStageVerification: Codable, Sendable {
    public let apiRequestAccepted: Bool
    public let toolActionExecuted: Bool
    public let stateChanged: Bool
    public let intendedResultAchieved: Bool
    public let independentlyVerified: Bool
    public let evidence: String

    public init(
        apiRequestAccepted: Bool,
        toolActionExecuted: Bool,
        stateChanged: Bool,
        intendedResultAchieved: Bool,
        independentlyVerified: Bool,
        evidence: String
    ) {
        self.apiRequestAccepted = apiRequestAccepted
        self.toolActionExecuted = toolActionExecuted
        self.stateChanged = stateChanged
        self.intendedResultAchieved = intendedResultAchieved
        self.independentlyVerified = independentlyVerified
        self.evidence = evidence
    }
}

// MARK: - Explicit 6-State Gateway Operational Model (P0)

public enum GatewayOperationalState: String, Codable, Sendable {
    case gatewayConnected = "Gateway Connected"
    case gatewayDisconnected = "Gateway Disconnected"
    case localExecutionMode = "Local Execution Mode"
    case modelUnavailable = "Model Unavailable"
    case authenticationFailure = "Authentication Failure"
    case requestTimeout = "Request Timeout"

    public var isCloudOperational: Bool {
        self == .gatewayConnected
    }
}

// MARK: - Safety & Failure Classification Models (P3, P7)

public enum ActionRiskLevel: String, Codable, Sendable {
    case low = "Low Risk"
    case medium = "Medium Risk"
    case high = "High Risk (Confirmation Required)"
}

public struct PendingActionConfirmation: Identifiable, Codable, Sendable {
    public let id: String
    public let taskId: String
    public let actionName: String
    public let riskLevel: ActionRiskLevel
    public let summary: String
    public let detail: String
    public let createdAt: Date

    public init(
        id: String = UUID().uuidString,
        taskId: String,
        actionName: String,
        riskLevel: ActionRiskLevel = .high,
        summary: String,
        detail: String,
        createdAt: Date = Date()
    ) {
        self.id = id
        self.taskId = taskId
        self.actionName = actionName
        self.riskLevel = riskLevel
        self.summary = summary
        self.detail = detail
        self.createdAt = createdAt
    }
}

public enum FailureCategory: String, Codable, Sendable {
    case none
    case missingApplication
    case browserFailure
    case permissionDenied
    case gatewayInterrupted
    case modelUnavailable
    case authenticationFailure
    case requestTimeout
    case verificationMismatch
    case userInterrupted
    case unknown
}

// MARK: - Task & Execution Models

public enum TaskLifecycleState: String, Codable, Sendable {
    case queued
    case planning
    case running
    case paused
    case waitingConfirmation
    case waitingNetwork
    case waitingUserTakeover
    case verifying
    case completed
    case failed
    case cancelled

    public var isTerminal: Bool {
        switch self {
        case .completed, .failed, .cancelled: return true
        default: return false
        }
    }

    public var isActive: Bool {
        switch self {
        case .queued, .planning, .running, .verifying, .waitingNetwork, .waitingConfirmation: return true
        default: return false
        }
    }

    public var displayLabel: String {
        switch self {
        case .queued: return "Queued"
        case .planning: return "Planning"
        case .running: return "Running"
        case .paused: return "Paused"
        case .waitingConfirmation: return "Awaiting Confirmation"
        case .waitingNetwork: return "Waiting for Network"
        case .waitingUserTakeover: return "User Takeover"
        case .verifying: return "Verifying"
        case .completed: return "Completed"
        case .failed: return "Failed"
        case .cancelled: return "Cancelled"
        }
    }
}

public enum PlannedStepKind: String, Codable, Sendable {
    case discoverApps
    case openApp
    case focusWindow
    case openURL
    case searchWeb
    case searchYouTube
    case selectYouTubeVideo
    case toggleFullscreen
    case findFiles
    case revealInFinder
    case readDocument
    case summarizeDocument
    case observeScreen
    case inspectAccessibility
    case axPress
    case clickPoint
    case typeText
    case pressHotkey
    case scrollPage
    case verifyResult
    case wait
    case dynamicAutonomousLoop
    case customGatewayStep
}

public struct PlannedStep: Identifiable, Codable, Sendable {
    public let id: String
    public let kind: PlannedStepKind
    public let title: String
    public let parameters: [String: String]
    public var riskLevel: ActionRiskLevel
    public var completed: Bool
    public var succeeded: Bool?
    public var verified: Bool?
    public var failureCategory: FailureCategory
    public var resultSummary: String

    public init(
        id: String = UUID().uuidString,
        kind: PlannedStepKind,
        title: String,
        parameters: [String: String] = [:],
        riskLevel: ActionRiskLevel = .low,
        completed: Bool = false,
        succeeded: Bool? = nil,
        verified: Bool? = nil,
        failureCategory: FailureCategory = .none,
        resultSummary: String = ""
    ) {
        self.id = id
        self.kind = kind
        self.title = title
        self.parameters = parameters
        self.riskLevel = riskLevel
        self.completed = completed
        self.succeeded = succeeded
        self.verified = verified
        self.failureCategory = failureCategory
        self.resultSummary = resultSummary
    }
}

public struct VerificationReport: Codable, Sendable {
    public let verified: Bool
    public let confidence: Double
    public let frontmostApp: String
    public let windowTitle: String
    public let browserURL: String
    public let screenFrameHash: String
    public let axElementCount: Int
    public let notes: String
    public let checkedAt: Date

    public init(
        verified: Bool,
        confidence: Double,
        frontmostApp: String,
        windowTitle: String,
        browserURL: String,
        screenFrameHash: String,
        axElementCount: Int = 0,
        notes: String,
        checkedAt: Date = Date()
    ) {
        self.verified = verified
        self.confidence = confidence
        self.frontmostApp = frontmostApp
        self.windowTitle = windowTitle
        self.browserURL = browserURL
        self.screenFrameHash = screenFrameHash
        self.axElementCount = axElementCount
        self.notes = notes
        self.checkedAt = checkedAt
    }
}

public struct JarvisTask: Identifiable, Codable, Sendable {
    public let id: String
    public var goal: String
    public var source: String
    public var state: TaskLifecycleState
    public var executionMode: GatewayOperationalState
    public var modelRouteUsed: String
    public var steps: [PlannedStep]
    public var currentStepIndex: Int
    public var logs: [String]
    public var finalOutput: String
    public var verification: VerificationReport?
    public var failureCategory: FailureCategory
    public var createdAt: Date
    public var updatedAt: Date
    public var interruptedByRestart: Bool

    public init(
        id: String = UUID().uuidString,
        goal: String,
        source: String = "native-ui",
        state: TaskLifecycleState = .queued,
        executionMode: GatewayOperationalState = .localExecutionMode,
        modelRouteUsed: String = "unassigned",
        steps: [PlannedStep] = [],
        currentStepIndex: Int = 0,
        logs: [String] = [],
        finalOutput: String = "",
        verification: VerificationReport? = nil,
        failureCategory: FailureCategory = .none,
        createdAt: Date = Date(),
        updatedAt: Date = Date(),
        interruptedByRestart: Bool = false
    ) {
        self.id = id
        self.goal = goal
        self.source = source
        self.state = state
        self.executionMode = executionMode
        self.modelRouteUsed = modelRouteUsed
        self.steps = steps
        self.currentStepIndex = currentStepIndex
        self.logs = logs
        self.finalOutput = finalOutput
        self.verification = verification
        self.failureCategory = failureCategory
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.interruptedByRestart = interruptedByRestart
    }
}

// MARK: - Real ONE Gateway Autonomous Step Models

public struct GatewayAutonomousAction: Codable, Sendable {
    public let action: String
    public let args: [String: String]

    public init(action: String, args: [String: String] = [:]) {
        self.action = action
        self.args = args
    }
}

public struct GatewayAutonomousPlan: Sendable {
    public let ok: Bool
    public let state: GatewayOperationalState
    public let modelRoute: String
    public let thought: String
    public let status: String // "continue" | "done" | "need_user_action"
    public let speakProgress: String
    public let actions: [GatewayAutonomousAction]
    public let finalReport: String
    public let hasSensitivePasswordField: Bool
    public let errorDetail: String?

    public init(
        ok: Bool,
        state: GatewayOperationalState,
        modelRoute: String,
        thought: String = "",
        status: String = "continue",
        speakProgress: String = "",
        actions: [GatewayAutonomousAction] = [],
        finalReport: String = "",
        hasSensitivePasswordField: Bool = false,
        errorDetail: String? = nil
    ) {
        self.ok = ok
        self.state = state
        self.modelRoute = modelRoute
        self.thought = thought
        self.status = status
        self.speakProgress = speakProgress
        self.actions = actions
        self.finalReport = finalReport
        self.hasSensitivePasswordField = hasSensitivePasswordField
        self.errorDetail = errorDetail
    }
}

// MARK: - Intent Models

public enum IntentCategory: String, Codable, Sendable {
    case youtubeMedia
    case openApplication
    case webNavigation
    case browserSearch
    case finderFileSearch
    case documentSummary
    case systemDiagnostics
    case screenObservation
    case multiStepAutonomous
    case conversational
}

public struct ParsedIntent: Sendable {
    public let rawText: String
    public let category: IntentCategory
    public let isSufficientlyComplete: Bool
    public let isConsequential: Bool
    public let isCorrection: Bool
    public let preferredBrowser: String
    public let targetApp: String?
    public let searchQuery: String?
    public let filePathOrQuery: String?
    public let videoIndex: Int
    public let wantFullscreen: Bool
    public let targetURL: String?
    public let summary: String

    public init(
        rawText: String,
        category: IntentCategory,
        isSufficientlyComplete: Bool,
        isConsequential: Bool,
        isCorrection: Bool = false,
        preferredBrowser: String = "Safari",
        targetApp: String? = nil,
        searchQuery: String? = nil,
        filePathOrQuery: String? = nil,
        videoIndex: Int = 1,
        wantFullscreen: Bool = false,
        targetURL: String? = nil,
        summary: String
    ) {
        self.rawText = rawText
        self.category = category
        self.isSufficientlyComplete = isSufficientlyComplete
        self.isConsequential = isConsequential
        self.isCorrection = isCorrection
        self.preferredBrowser = preferredBrowser
        self.targetApp = targetApp
        self.searchQuery = searchQuery
        self.filePathOrQuery = filePathOrQuery
        self.videoIndex = videoIndex
        self.wantFullscreen = wantFullscreen
        self.targetURL = targetURL
        self.summary = summary
    }
}

// MARK: - Control & Inspection Models

public struct DiscoveredApplication: Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let bundleIdentifier: String
    public let path: String
    public let isRunning: Bool
    public let isActive: Bool
    public let processIdentifier: Int32?

    public init(
        name: String,
        bundleIdentifier: String,
        path: String,
        isRunning: Bool,
        isActive: Bool,
        processIdentifier: Int32? = nil
    ) {
        self.id = bundleIdentifier.isEmpty ? path : bundleIdentifier
        self.name = name
        self.bundleIdentifier = bundleIdentifier
        self.path = path
        self.isRunning = isRunning
        self.isActive = isActive
        self.processIdentifier = processIdentifier
    }
}

public struct WindowDescriptor: Identifiable, Sendable {
    public let id: Int
    public let ownerName: String
    public let ownerPID: Int32
    public let title: String
    public let bounds: CGRect
    public let layer: Int

    public init(id: Int, ownerName: String, ownerPID: Int32, title: String, bounds: CGRect, layer: Int) {
        self.id = id
        self.ownerName = ownerName
        self.ownerPID = ownerPID
        self.title = title
        self.bounds = bounds
        self.layer = layer
    }
}

public struct AXNodeDescriptor: Identifiable, Codable, Sendable {
    public let id: String
    public let role: String
    public let label: String
    public let xPercent: Double
    public let yPercent: Double
    public let width: Double
    public let height: Double

    public init(
        id: String = UUID().uuidString,
        role: String,
        label: String,
        xPercent: Double,
        yPercent: Double,
        width: Double,
        height: Double
    ) {
        self.id = id
        self.role = role
        self.label = label
        self.xPercent = xPercent
        self.yPercent = yPercent
        self.width = width
        self.height = height
    }
}

public struct CapturedScreenFrame: @unchecked Sendable {
    public let base64JPEG: String
    public let mimeType: String
    public let sha1Prefix: String
    public let width: Int
    public let height: Int
    public let timestamp: Date
    public let previewImage: NSImage

    public init(
        base64JPEG: String,
        mimeType: String = "image/jpeg",
        sha1Prefix: String,
        width: Int,
        height: Int,
        timestamp: Date = Date(),
        previewImage: NSImage
    ) {
        self.base64JPEG = base64JPEG
        self.mimeType = mimeType
        self.sha1Prefix = sha1Prefix
        self.width = width
        self.height = height
        self.timestamp = timestamp
        self.previewImage = previewImage
    }
}

public struct DiscoveredFileItem: Identifiable, Sendable {
    public var id: String { path }
    public let name: String
    public let path: String
    public let sizeBytes: Int64
    public let modifiedAt: Date?

    public init(name: String, path: String, sizeBytes: Int64, modifiedAt: Date?) {
        self.name = name
        self.path = path
        self.sizeBytes = sizeBytes
        self.modifiedAt = modifiedAt
    }
}

// MARK: - Permission & Evaluation Models

public enum SystemCapabilityKind: String, CaseIterable, Identifiable, Sendable {
    case accessibility = "Accessibility"
    case screenRecording = "Screen Recording"
    case automation = "Automation"
    case microphone = "Microphone"
    case speechRecognition = "Speech Recognition"

    public var id: String { rawValue }

    public var systemSettingsURL: String {
        switch self {
        case .accessibility:
            return "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
        case .screenRecording:
            return "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
        case .automation:
            return "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"
        case .microphone:
            return "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"
        case .speechRecognition:
            return "x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition"
        }
    }

    public var purpose: String {
        switch self {
        case .accessibility: return "Inspect UI trees and control authorized mouse/keyboard actions"
        case .screenRecording: return "Observe live macOS display via ScreenCaptureKit to verify task results"
        case .automation: return "Coordinate with Safari, Chrome, Finder, and Notes via Apple Events"
        case .microphone: return "Capture real-time voice commands for native voice interaction"
        case .speechRecognition: return "Stream natural speech to intent recognition via Apple Speech"
        }
    }
}

public enum PermissionAuthorizationState: String, Sendable {
    case granted = "Granted"
    case denied = "Denied"
    case notDetermined = "Not Determined"
    case requiresPrompt = "Needs User Approval"
}

public struct PermissionStatusItem: Identifiable, Sendable {
    public var id: String { capability.rawValue }
    public let capability: SystemCapabilityKind
    public let state: PermissionAuthorizationState
    public let detail: String

    public var isGranted: Bool { state == .granted }

    public init(capability: SystemCapabilityKind, state: PermissionAuthorizationState, detail: String) {
        self.capability = capability
        self.state = state
        self.detail = detail
    }
}

public struct AcceptanceCheckResult: Identifiable, Codable, Sendable {
    public let id: Int
    public let name: String
    public let passed: Bool
    public let finalAssertion: String
    public let detail: String
    public let durationMs: Int

    public init(id: Int, name: String, passed: Bool, finalAssertion: String = "", detail: String, durationMs: Int) {
        self.id = id
        self.name = name
        self.passed = passed
        self.finalAssertion = finalAssertion
        self.detail = detail
        self.durationMs = durationMs
    }
}
