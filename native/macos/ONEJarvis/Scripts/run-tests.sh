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

        // 12. Phase 4: Dynamic InferenceProfile task-aware budget selection
        let pCode = InferenceProfile.select(for: "Fix the bug in DiagnosticLogger.swift and run tests", round: 0, recovering: false)
        let pDoc = InferenceProfile.select(for: "Write a combined research summary markdown report", round: 0, recovering: false)
        let pLookup = InferenceProfile.select(for: "List files in /tmp", round: 0, recovering: false)
        assertTrue(pCode == .codeModification && pCode.localNumPredict >= 700 && pDoc == .documentCreation && pDoc.localNumPredict >= 700 && pLookup == .simpleLookup, "InferenceProfile selects task-aware budgets (code=\(pCode.localNumPredict), doc=\(pDoc.localNumPredict), lookup=\(pLookup.localNumPredict))")

        // 13. Phase 4: Surgical idempotent patchDocument
        let tmpPatch = FileManager.default.temporaryDirectory.appendingPathComponent("onejarvis-patch-\(UUID().uuidString).swift")
        defer { try? FileManager.default.removeItem(at: tmpPatch) }
        try? "let value = 1 + 2\n".write(to: tmpPatch, atomically: true, encoding: .utf8)
        let patch1 = FileSystemService.shared.patchDocument(path: tmpPatch.path, target: "1 + 2", replacement: "1 - 2")
        let patch2 = FileSystemService.shared.patchDocument(path: tmpPatch.path, target: "1 + 2", replacement: "1 - 2")
        let patchedBody = (try? String(contentsOf: tmpPatch, encoding: .utf8)) ?? ""
        assertTrue(patch1.ok && patch1.changed && patch2.ok && !patch2.changed && patchedBody.contains("1 - 2"), "FileSystemService.patchDocument applies surgical edit idempotently")

        // 14. Phase 4: Strict tool-call schema validation rejects invalid tools & empty args
        let badTool = TaskExecutionEngine.shared.validateToolCall(GatewayAutonomousAction(action: "invented_tool", args: [:]))
        let badWrite = TaskExecutionEngine.shared.validateToolCall(GatewayAutonomousAction(action: "write_document", args: ["path": "/tmp/x.md", "content": ""]))
        let goodPatch = TaskExecutionEngine.shared.validateToolCall(GatewayAutonomousAction(action: "patch_document", args: ["path": "/tmp/x.swift", "target": "a", "replacement": "b"]))
        assertTrue(!badTool.valid && !badWrite.valid && goodPatch.valid, "TaskExecutionEngine.validateToolCall enforces strict tool schemas")

        // 15. Phase 4: Reproducible Verified Skill promotion & restart persistence
        let tmpSkills = FileManager.default.temporaryDirectory.appendingPathComponent("onejarvis-skills-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: tmpSkills) }
        let sr = SkillRegistry(storageURL: tmpSkills)
        let r1 = sr.recordVerifiedSkill(id: "repro_test", name: "Repro Test", category: "Test", description: "Safe check", examplePrompt: "check", steps: ["list_dir"], verified: true, prerequisites: ["macOS"], limitations: ["local"], requireReproducibility: true)
        let r2 = sr.recordVerifiedSkill(id: "repro_test", name: "Repro Test", category: "Test", description: "Safe check", examplePrompt: "check", steps: ["list_dir"], verified: true, prerequisites: ["macOS"], limitations: ["local"], requireReproducibility: true)
        let srReload = SkillRegistry(storageURL: tmpSkills)
        let restoredSkill = srReload.allSkills().first(where: { $0.id == "repro_test" })
        assertTrue(r1?.verified == false && r2?.verified == true && restoredSkill?.version == 2 && restoredSkill?.reproducibleRuns == 2, "SkillRegistry requires reproducibility (2 runs) & persists across restart")

        print("✓ ALL 15 PHASE 2-4 CORE, GATEWAY & RELIABILITY UNIT ASSERTIONS PASSED")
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
