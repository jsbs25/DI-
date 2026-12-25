#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
MOD_DIR="$ROOT_DIR/build/modules"
TEST_BIN="$ROOT_DIR/build/ONEJarvisCoreTestRunner"

if [ ! -f "$MOD_DIR/libONEJarvisCore.dylib" ]; then
  "$ROOT_DIR/Scripts/build-app.sh" "$ROOT_DIR/build/ONE JARVIS.app"
fi

cat << 'SWIFT' > "$ROOT_DIR/build/TestMain.swift"
import Foundation
import ONEJarvisCore

func assertTrue(_ cond: Bool, _ msg: String) {
    if !cond {
        fputs("✗ FAIL: \(msg)\n", stderr)
        exit(1)
    }
    print("✓ PASS: \(msg)")
}

@main
struct TestMain {
    static func main() async {
        // 1. Intent Engine: YouTube 8K Fullscreen regression
        let yt = IntentEngine.shared.parse("Find an 8K video on YouTube and play it fullscreen.")
        assertTrue(yt.category == .youtubeMedia && yt.wantFullscreen && yt.isSufficientlyComplete, "IntentEngine parses YouTube 8K fullscreen objective")

        // 2. Intent Engine: Completeness gate on unfinished spoken utterances
        let partial = IntentEngine.shared.parse("打开")
        assertTrue(!partial.isSufficientlyComplete && !partial.isConsequential, "IntentEngine blocks unfinished utterance '打开'")
        let partialEN = IntentEngine.shared.parse("open")
        assertTrue(!partialEN.isSufficientlyComplete && !partialEN.isConsequential, "IntentEngine blocks unfinished utterance 'open'")

        // 3. Intent Engine: Voice correction detection + Multi-step dynamic routing
        let corr = IntentEngine.shared.parse("Actually open System Settings")
        assertTrue(corr.isCorrection && corr.isSufficientlyComplete, "IntentEngine detects mid-task correction")
        let compound = IntentEngine.shared.parse("Open Finder and then check Safari bookmarks")
        assertTrue(compound.category == .multiStepAutonomous, "IntentEngine routes compound objective to dynamic autonomous loop")

        // 4. P7 Safety Boundary Classification
        let cc = ComputerControlService.shared
        assertTrue(cc.classifyRisk(actionName: "open_app", args: ["app": "Safari"]) == .low, "P7 classifies open_app as low risk")
        assertTrue(cc.classifyRisk(actionName: "delete_file", args: ["path": "/tmp/a"]) == .high, "P7 classifies delete_file as high risk")
        assertTrue(cc.classifyRisk(actionName: "send_message", args: ["text": "hi"]) == .high, "P7 classifies send_message as high risk")
        assertTrue(cc.classifyRisk(actionName: "mac_click", args: ["label": "confirm payment"]) == .high, "P7 classifies payment click as high risk")

        // 5. MemoryService: Secret blocking + persistence
        let tmpMem = FileManager.default.temporaryDirectory.appendingPathComponent("onejarvis-mem-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: tmpMem) }
        let mem = MemoryService(storageURL: tmpMem)
        assertTrue(!mem.remember(domain: .preference, key: "k", value: "sk-1234567890abcdefghijklmnop"), "MemoryService blocks API keys")
        assertTrue(!mem.remember(domain: .preference, key: "p", value: "password: TopSecret999"), "MemoryService blocks passwords")
        assertTrue(mem.remember(domain: .preference, key: "browser", value: "Safari"), "MemoryService stores safe preference")
        let reloadedMem = MemoryService(storageURL: tmpMem)
        assertTrue(reloadedMem.allItems(domain: .preference).first?.value == "Safari", "MemoryService persists across reload")

        // 6. DiagnosticLogger sanitization
        let clean = DiagnosticLogger.sanitize("Authorization: Bearer abcdef1234567890 api_key=sk-abcdefghijklmnopqrstuv")
        assertTrue(!clean.contains("abcdef1234567890") && clean.contains("[REDACTED]"), "DiagnosticLogger redacts sensitive tokens")

        // 7. TaskPersistence restart recovery
        let tmpTasks = FileManager.default.temporaryDirectory.appendingPathComponent("onejarvis-tasks-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: tmpTasks) }
        let tp = TaskPersistence(storageURL: tmpTasks)
        var running = JarvisTask(goal: "Play 8K video on YouTube", state: .running)
        running.currentStepIndex = 3
        let done = JarvisTask(goal: "Open Safari", state: .completed)
        tp.save(tasks: [running, done])
        let recovered = tp.loadTasksForRecovery()
        assertTrue(recovered.count == 2 && recovered[0].state == .paused && recovered[0].interruptedByRestart && recovered[0].currentStepIndex == 3, "TaskPersistence restores unfinished tasks safely as paused")

        // 8. FileSystemService real read + redaction
        let tmpDoc = FileManager.default.temporaryDirectory.appendingPathComponent("onejarvis-doc-\(UUID().uuidString).md")
        defer { try? FileManager.default.removeItem(at: tmpDoc) }
        try? "Hello ONE JARVIS\napi_key=sk-shouldberedacted999999\n".write(to: tmpDoc, atomically: true, encoding: .utf8)
        let docRead = FileSystemService.shared.readDocument(path: tmpDoc.path)
        assertTrue(docRead.ok && docRead.content.contains("Hello ONE JARVIS") && !docRead.content.contains("sk-shouldberedacted999999"), "FileSystemService reads & redacts real document")

        // 9. Real Mac Application Discovery
        let apps = ApplicationDiscoveryService.shared.discoverInstalledApplications()
        assertTrue(!apps.isEmpty && apps.contains(where: { $0.name.localizedCaseInsensitiveContains("Safari") }), "ApplicationDiscoveryService discovers real installed Mac apps (\(apps.count) found)")

        // 10. Dynamic Planner routing (regression + dynamic loop)
        let ytSteps = await TaskPlanner.shared.buildPlan(for: yt)
        assertTrue(ytSteps.count >= 7 && ytSteps.contains(where: { $0.kind == .searchYouTube }), "TaskPlanner builds \(ytSteps.count)-step YouTube 8K regression plan")
        let dynSteps = await TaskPlanner.shared.buildPlan(for: compound)
        assertTrue(dynSteps.first?.kind == .dynamicAutonomousLoop, "TaskPlanner routes open-ended multi-step objective to dynamicAutonomousLoop")

        // 11. Live ONE AI Gateway Connectivity + Bridge Auth Check
        let gwHealth = await ConnectionManager.shared.checkGatewayHealth()
        assertTrue(gwHealth.state == .gatewayConnected && gwHealth.bridgeAuthenticated, "Real ONE AI Gateway connected & bridge-authenticated at \(gwHealth.endpoint) (\(gwHealth.latencyMs)ms)")

        print("✓ ALL 11 PHASE 2 CORE & GATEWAY UNIT ASSERTIONS PASSED")
    }
}
SWIFT

/usr/bin/swiftc -parse-as-library \
  -target arm64-apple-macosx14.0 \
  -I "$MOD_DIR" \
  -L "$MOD_DIR" \
  -lONEJarvisCore \
  -Xlinker -rpath -Xlinker "$MOD_DIR" \
  "$ROOT_DIR/build/TestMain.swift" \
  -o "$TEST_BIN"

DYLD_LIBRARY_PATH="$MOD_DIR" "$TEST_BIN"
