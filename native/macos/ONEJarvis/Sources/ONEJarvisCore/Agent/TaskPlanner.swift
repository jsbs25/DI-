import Foundation

/// Dynamic task planner supporting:
/// - Dedicated verifiable workflows for regression tasks (YouTube 8K, Finder search, Document summary, Browser search, App launch)
/// - Full Gateway-connected `OBSERVE -> UNDERSTAND -> PLAN -> ACT -> OBSERVE -> VERIFY -> ADAPT` dynamic planning for open-ended & multi-app requests!
@MainActor
public final class TaskPlanner {
    public static let shared = TaskPlanner()

    private init() {}

    public func buildPlan(for intent: ParsedIntent) async -> [PlannedStep] {
        switch intent.category {
        case .youtubeMedia:
            let browser = intent.preferredBrowser
            let query = intent.searchQuery ?? "8K HDR video"
            let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "8K+HDR+video"
            var steps: [PlannedStep] = [
                PlannedStep(kind: .discoverApps, title: "Discover available browsers on Mac"),
                PlannedStep(kind: .openApp, title: "Launch or activate \(browser)", parameters: ["app": browser]),
                PlannedStep(kind: .openURL, title: "Navigate to YouTube search for '\(query)'", parameters: [
                    "url": "https://www.youtube.com/results?search_query=\(encoded)",
                    "browser": browser,
                    "hostHint": "youtube.com"
                ]),
                PlannedStep(kind: .searchYouTube, title: "Resolve high-quality YouTube streams for '\(query)'", parameters: [
                    "query": query
                ]),
                PlannedStep(kind: .selectYouTubeVideo, title: "Select & play video #\(intent.videoIndex) (preferring 8K/4K)", parameters: [
                    "index": String(intent.videoIndex),
                    "browser": browser,
                    "preferHQ": "true"
                ])
            ]
            if intent.wantFullscreen {
                steps.append(PlannedStep(kind: .toggleFullscreen, title: "Enter fullscreen playback", parameters: ["browser": browser]))
            }
            steps.append(PlannedStep(kind: .observeScreen, title: "Observe Mac screen via ScreenCaptureKit"))
            steps.append(PlannedStep(kind: .verifyResult, title: "Verify YouTube playback and display state", parameters: [
                "expectedHost": "youtube.com",
                "expectedApp": browser
            ]))
            return steps

        case .finderFileSearch:
            let query = intent.filePathOrQuery ?? ""
            return [
                PlannedStep(kind: .findFiles, title: "Search Mac filesystem for '\(query)'", parameters: ["query": query]),
                PlannedStep(kind: .revealInFinder, title: "Reveal matched file in Finder", parameters: ["query": query]),
                PlannedStep(kind: .observeScreen, title: "Observe Finder window via ScreenCaptureKit"),
                PlannedStep(kind: .verifyResult, title: "Verify Finder window is active", parameters: [
                    "expectedApp": "Finder",
                    "requireWindow": "true"
                ])
            ]

        case .documentSummary:
            let query = intent.filePathOrQuery ?? ""
            return [
                PlannedStep(kind: .findFiles, title: "Locate target document '\(query)'", parameters: ["query": query]),
                PlannedStep(kind: .readDocument, title: "Read document contents safely", parameters: ["query": query]),
                PlannedStep(kind: .summarizeDocument, title: "Summarize document via ONE AI Gateway (free route)"),
                PlannedStep(kind: .verifyResult, title: "Verify document summary generated")
            ]

        case .browserSearch:
            let browser = intent.preferredBrowser
            let q = intent.searchQuery ?? intent.rawText
            let encoded = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q
            return [
                PlannedStep(kind: .openApp, title: "Open \(browser)", parameters: ["app": browser]),
                PlannedStep(kind: .searchWeb, title: "Search '\(q)' in \(browser)", parameters: [
                    "query": q,
                    "url": "https://www.google.com/search?q=\(encoded)",
                    "browser": browser
                ]),
                PlannedStep(kind: .observeScreen, title: "Observe browser search results"),
                PlannedStep(kind: .verifyResult, title: "Verify browser search page active", parameters: [
                    "expectedApp": browser,
                    "expectedHost": "google.com"
                ])
            ]

        case .openApplication:
            let app = intent.targetApp ?? "Safari"
            return [
                PlannedStep(kind: .discoverApps, title: "Check if '\(app)' is installed on Mac", parameters: ["app": app]),
                PlannedStep(kind: .openApp, title: "Open \(app)", parameters: ["app": app]),
                PlannedStep(kind: .focusWindow, title: "Focus \(app) window", parameters: ["app": app]),
                PlannedStep(kind: .observeScreen, title: "Capture display state"),
                PlannedStep(kind: .verifyResult, title: "Verify \(app) window is open and active", parameters: [
                    "expectedApp": app,
                    "requireWindow": "true"
                ])
            ]

        case .webNavigation:
            let browser = intent.preferredBrowser
            let url = intent.targetURL ?? "https://www.youtube.com"
            let host = URL(string: url)?.host ?? ""
            return [
                PlannedStep(kind: .openApp, title: "Open \(browser)", parameters: ["app": browser]),
                PlannedStep(kind: .openURL, title: "Navigate to \(url)", parameters: ["url": url, "browser": browser, "hostHint": host]),
                PlannedStep(kind: .observeScreen, title: "Observe browser display"),
                PlannedStep(kind: .verifyResult, title: "Verify webpage opened", parameters: ["expectedApp": browser, "expectedHost": host])
            ]

        case .screenObservation:
            return [
                PlannedStep(kind: .observeScreen, title: "Capture live ScreenCaptureKit frame"),
                PlannedStep(kind: .inspectAccessibility, title: "Inspect frontmost Accessibility UI tree"),
                PlannedStep(kind: .verifyResult, title: "Compile visual & UI state verification")
            ]

        case .systemDiagnostics:
            return [
                PlannedStep(kind: .discoverApps, title: "Discover installed & running macOS apps"),
                PlannedStep(kind: .observeScreen, title: "Verify ScreenCaptureKit capture"),
                PlannedStep(kind: .inspectAccessibility, title: "Verify Accessibility inspection"),
                PlannedStep(kind: .verifyResult, title: "Generate system readiness report")
            ]

        case .multiStepAutonomous, .conversational:
            // Genuine dynamic closed-loop planning driven by ONE AI Gateway (/api/jarvis/autonomous-step) + real Mac observations!
            return [
                PlannedStep(kind: .dynamicAutonomousLoop, title: "OBSERVE → PLAN → ACT → VERIFY → ADAPT via ONE AI Gateway", parameters: [
                    "goal": intent.rawText,
                    "maxRounds": "6"
                ])
            ]
        }
    }
}
