import Foundation
import AppKit
import ONEJarvisCore

/// Native macOS application lifecycle delegate handling launch activation, deep links (`one-jarvis://`),
/// clean shutdown task persistence, and automated Phase 2 Evaluation Suite execution (`--run-eval <output.json>`).
@MainActor
public final class AppLifecycle: NSObject, NSApplicationDelegate {
    public func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        DiagnosticLogger.shared.log("ONE JARVIS native macOS app launched (PID \(ProcessInfo.processInfo.processIdentifier))", category: "lifecycle")
        ComputerControlService.shared.installTakeoverMonitors()

        // Automated real-Mac Phase 3 20-unseen-task validation: `--run-phase3-eval <output.json> <repoRoot>`
        let args = CommandLine.arguments
        if let flagIdx = args.firstIndex(of: "--run-phase3-eval") {
            let outPath = (flagIdx + 1 < args.count) ? args[flagIdx + 1] : "/tmp/one-jarvis-phase3-eval.json"
            let repoRoot = (flagIdx + 2 < args.count) ? args[flagIdx + 2] : "/Users/mafucheng/.gemini/antigravity/scratch/EARTH-ONE"
            Task { @MainActor in
                let report = await EvaluationSuite.shared.runPhase3RealWorldValidation(runtime: AgentRuntime.shared, repoRoot: repoRoot)
                if let data = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted]) {
                    try? data.write(to: URL(fileURLWithPath: outPath), options: .atomic)
                }
                NSApp.terminate(nil)
            }
            return
        }

        // Automated real-Mac Phase 2 evaluation runner: `--run-eval <output.json>`
        if let flagIdx = args.firstIndex(of: "--run-eval") ?? args.firstIndex(of: "--run-acceptance") {
            let outPath = (flagIdx + 1 < args.count) ? args[flagIdx + 1] : "/tmp/one-jarvis-phase2-eval.json"
            Task { @MainActor in
                let results = await AgentRuntime.shared.runEvaluationSuite()
                let report: [String: Any] = [
                    "gatewayState": ConnectionManager.shared.gatewayState.rawValue,
                    "gatewayEndpoint": ConnectionManager.shared.gatewayBaseURL,
                    "bridgeAuthenticated": ConnectionManager.shared.bridgeAuthenticated,
                    "lastModelRouteUsed": ConnectionManager.shared.lastModelRouteUsed,
                    "passedCount": results.filter(\.passed).count,
                    "totalCount": results.count,
                    "scenarios": results.map {
                        [
                            "id": $0.id,
                            "name": $0.name,
                            "passed": $0.passed,
                            "finalAssertion": $0.finalAssertion,
                            "detail": $0.detail,
                            "durationMs": $0.durationMs
                        ]
                    }
                ]
                if let data = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted]) {
                    try? data.write(to: URL(fileURLWithPath: outPath), options: .atomic)
                }
                NSApp.terminate(nil)
            }
            return
        }

        NSApp.activate(ignoringOtherApps: true)
    }

    public func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    public func applicationWillTerminate(_ notification: Notification) {
        AgentRuntime.shared.persistTasks()
        ScreenObservationService.shared.stop()
        VoiceInteractionService.shared.stopListening()
        DiagnosticLogger.shared.log("ONE JARVIS saved task state cleanly before termination", category: "lifecycle")
    }

    public func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls where url.scheme == "one-jarvis" {
            if let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
               let goal = comps.queryItems?.first(where: { $0.name == "goal" })?.value,
               !goal.isEmpty {
                AgentRuntime.shared.submitObjective(goal, source: "deeplink")
            }
        }
    }
}
