import XCTest
@testable import ONEJarvisCore

final class ONEJarvisCoreTests: XCTestCase {

    func testIntentEngineParsesYouTube8KFullscreen() {
        let intent = IntentEngine.shared.parse("Find an 8K video on YouTube and play it fullscreen.")
        XCTAssertEqual(intent.category, .youtubeMedia)
        XCTAssertTrue(intent.isSufficientlyComplete)
        XCTAssertTrue(intent.wantFullscreen)
        XCTAssertEqual(intent.searchQuery, "8K HDR video")
    }

    func testIntentEngineBlocksIncompleteSpokenFragment() {
        let intent = IntentEngine.shared.parse("打开")
        XCTAssertFalse(intent.isSufficientlyComplete)
        XCTAssertFalse(intent.isConsequential)
    }

    func testMemoryServiceBlocksCredentialsAndPersistsNormalItems() {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("onejarvis-mem-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: tmp) }

        let store = MemoryService(storageURL: tmp)
        XCTAssertFalse(store.remember(domain: .preference, key: "api_key", value: "sk-1234567890abcdefghijklmnop"))
        XCTAssertFalse(store.remember(domain: .preference, key: "login", value: "password: SuperSecret123"))
        XCTAssertTrue(store.remember(domain: .preference, key: "browser", value: "Safari"))

        let reloaded = MemoryService(storageURL: tmp)
        let items = reloaded.allItems(domain: .preference)
        XCTAssertEqual(items.count, 1)
        XCTAssertEqual(items.first?.value, "Safari")
    }

    func testDiagnosticLoggerRedactsTokens() {
        let sanitized = DiagnosticLogger.sanitize("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456 api_key=sk-abcdefghijklmnopqrstuv")
        XCTAssertFalse(sanitized.contains("eyJhbGci"))
        XCTAssertFalse(sanitized.contains("sk-abcdefghijklmnopqrstuv"))
        XCTAssertTrue(sanitized.contains("[REDACTED]"))
    }

    func testTaskPersistenceRestoresUnfinishedTasksAsPaused() {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("onejarvis-tasks-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: tmp) }

        let persistence = TaskPersistence(storageURL: tmp)
        var runningTask = JarvisTask(goal: "Play 8K video on YouTube", state: .running)
        runningTask.currentStepIndex = 3
        let completedTask = JarvisTask(goal: "Open Safari", state: .completed)
        persistence.save(tasks: [runningTask, completedTask])

        let recovered = persistence.loadTasksForRecovery()
        XCTAssertEqual(recovered.count, 2)
        XCTAssertEqual(recovered[0].state, .paused)
        XCTAssertTrue(recovered[0].interruptedByRestart)
        XCTAssertEqual(recovered[0].currentStepIndex, 3)
        XCTAssertEqual(recovered[1].state, .completed)
    }

    func testApplicationDiscoveryFindsRealMacApps() {
        let apps = ApplicationDiscoveryService.shared.discoverInstalledApplications()
        XCTAssertFalse(apps.isEmpty, "Should discover real installed macOS applications on this Mac")
        XCTAssertTrue(apps.contains(where: { $0.name.localizedCaseInsensitiveContains("Safari") || $0.bundleIdentifier == "com.apple.Safari" }))
    }

    @MainActor
    func testTaskPlannerBuildsMultiStepYouTube8KPlan() async {
        let intent = IntentEngine.shared.parse("Find an 8K video on YouTube and play it fullscreen.")
        let steps = await TaskPlanner.shared.buildPlan(for: intent)
        XCTAssertGreaterThanOrEqual(steps.count, 7)
        XCTAssertTrue(steps.contains(where: { $0.kind == .searchYouTube }))
        XCTAssertTrue(steps.contains(where: { $0.kind == .selectYouTubeVideo }))
        XCTAssertTrue(steps.contains(where: { $0.kind == .toggleFullscreen }))
        XCTAssertTrue(steps.contains(where: { $0.kind == .verifyResult }))
    }
}
