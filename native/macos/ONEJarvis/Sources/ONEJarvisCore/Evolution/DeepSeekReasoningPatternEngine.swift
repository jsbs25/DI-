import Foundation

// MARK: - ONE Native Intelligence Engine — Structured Reasoning Engine (Absorbed from DeepSeek-R1/V3, MIT)
// Model-independent structured `<think>` separation, MLA-inspired context compression budgeting,
// multi-step task decomposition, tool-selection scoring, result judgment & root-cause replanning.
// Strictly preserves model independence: ONE's control/planning never depends on a single provider.

public struct DeepSeekThinkSeparation: Codable, Sendable {
    public let rawOutput: String
    public let thinkingTrace: String
    public let finalCommittedAnswer: String
    public let hadExplicitThinkBlock: Bool
    public let truncatedDetected: Bool
}

public struct StructuredReasoningPlan: Codable, Sendable {
    public let objective: String
    public let thinkingSummary: String
    public let decomposedSteps: [String]
    public let candidateTools: [String]
    public let estimatedContextTokens: Int
    public let compressedContextBudgetTokens: Int
    public let failureReplanStrategy: String
    public let modelIndependent: Bool
}

public final class DeepSeekReasoningPatternEngine: @unchecked Sendable {
    public static let shared = DeepSeekReasoningPatternEngine()

    private init() {}

    /// Extracts `<think>...</think>` chain-of-thought cleanly from any DeepSeek-R1/reasoning model output,
    /// detecting unclosed truncated `<think>` blocks so broken reasoning NEVER executes as a tool call!
    public func separateThinkingFromAnswer(_ raw: String) -> DeepSeekThinkSeparation {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let openRange = trimmed.range(of: "<think>") else {
            return DeepSeekThinkSeparation(
                rawOutput: trimmed,
                thinkingTrace: "",
                finalCommittedAnswer: trimmed,
                hadExplicitThinkBlock: false,
                truncatedDetected: false
            )
        }
        if let closeRange = trimmed.range(of: "</think>", range: openRange.upperBound..<trimmed.endIndex) {
            let think = String(trimmed[openRange.upperBound..<closeRange.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
            let answer = String(trimmed[closeRange.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
            return DeepSeekThinkSeparation(
                rawOutput: trimmed,
                thinkingTrace: think,
                finalCommittedAnswer: answer,
                hadExplicitThinkBlock: true,
                truncatedDetected: answer.isEmpty
            )
        }
        // Unclosed `<think>` means output was truncated mid-reasoning!
        let partialThink = String(trimmed[openRange.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
        return DeepSeekThinkSeparation(
            rawOutput: trimmed,
            thinkingTrace: partialThink,
            finalCommittedAnswer: "",
            hadExplicitThinkBlock: true,
            truncatedDetected: true
        )
    }

    /// Produces a structured, model-independent reasoning plan with MLA-inspired context compression budgeting
    /// and explicit failure root-cause replanning strategy.
    public func reasonAndPlan(objective: String, userScope: String = "default") -> StructuredReasoningPlan {
        let und = IntentUnderstandingEngine.shared.understand(objective, userScope: userScope, recordTurn: false)
        let steps = und.subgoals.enumerated().map { idx, g in
            "Step \(idx + 1) [\(g.actionKind)]: \(g.normalizedObjective)"
        }
        let tools = und.subgoals.map { UnifiedToolRegistry.shared.autoSelectTool(for: $0.normalizedObjective).id }
        let uniqueTools = Array(NSOrderedSet(array: tools).compactMap { $0 as? String })

        // MLA-inspired latent context budget: compress memory history to fit cleanly within local model windows
        let compressedMem = MemoryService.shared.compressedContextSummary(forScope: userScope, maxCharacters: 480)
        let rawEstTokens = max(64, (objective.count + compressedMem.count) / 2)
        let budgetTokens = min(4096, max(512, rawEstTokens * 4))

        let replan = "If any step fails verification, classify root cause (missing target / permission / rate-limit / tool error), persist checkpoint, substitute alternate verified tool, and re-verify before completion."
        let think = "Analyzed \(und.subgoals.count) subgoal(s), risk=\(und.riskLevel.rawValue), langs=\(und.detectedLanguages.joined(separator: ",")), tools=\(uniqueTools.joined(separator: ","))."

        return StructuredReasoningPlan(
            objective: und.resolvedUtterance,
            thinkingSummary: think,
            decomposedSteps: steps.isEmpty ? ["Step 1: \(objective)"] : steps,
            candidateTools: uniqueTools,
            estimatedContextTokens: rawEstTokens,
            compressedContextBudgetTokens: budgetTokens,
            failureReplanStrategy: replan,
            modelIndependent: true
        )
    }

    /// Diagnoses why an execution step failed and synthesizes a deterministic recovery adjustment.
    public func diagnoseFailureAndReplan(failedAction: String, errorDetail: String) -> (rootCause: String, recoveryAction: String) {
        let low = errorDetail.lowercased()
        if low.contains("permission") || low.contains("tcc") || low.contains("not trusted") {
            return ("TCC_PERMISSION_DENIED", "Report exact macOS System Settings permission path and halt unsafe retries")
        }
        if low.contains("rate") || low.contains("429") || low.contains("403") {
            return ("UPSTREAM_RATE_LIMITED", "Open cooldown circuit and failover to Wikipedia/HN/local offline source")
        }
        if low.contains("not exist") || low.contains("not found") || low.contains("missing") {
            return ("MISSING_TARGET_RESOURCE", "Re-search authorized workspace/app list to locate valid target before retrying")
        }
        if low.contains("ax") || low.contains("element") {
            return ("ACCESSIBILITY_ELEMENT_UNEXPOSED", "Switch grounding strategy from AXUIElement to live Apple Vision OCR")
        }
        return ("TRANSIENT_EXECUTION_ERROR", "Retry '\(failedAction)' once with re-observed screen state; escalate if still unverified")
    }
}
