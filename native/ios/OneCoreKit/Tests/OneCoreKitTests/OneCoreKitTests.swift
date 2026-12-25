import XCTest
@testable import OneCoreKit

final class OneCoreKitTests: XCTestCase {
    func testSSEPlanAndStepAndClientActionParsing() {
        let planLine = #"data: {"type":"plan","steps":[{"id":"search","label":"全网实时检索","status":"running"}]}"#
        let parsedPlan = OneSSEParser.parseLine(planLine)
        XCTAssertEqual(parsedPlan, .plan([OnePlanStep(id: "search", label: "全网实时检索", status: "running", detail: nil)]))

        let stepLine = #"data: {"type":"step","id":"search","status":"done","detail":"12 sources"}"#
        XCTAssertEqual(OneSSEParser.parseLine(stepLine), .step(id: "search", status: "done", detail: "12 sources"))

        let actionLine = #"data: {"type":"client_action","action":{"type":"navigate","tab":"library"}}"#
        XCTAssertEqual(OneSSEParser.parseLine(actionLine), .clientAction(type: "navigate", target: "library"))

        XCTAssertEqual(OneSSEParser.parseLine("data: [DONE]"), .done)
    }

    func testPrivacyNamespaceIsolationAndAuthHeaders() throws {
        let store = OneInMemorySessionStore()
        try store.save(OneSessionCredentials(userId: "u-1001", accessToken: "tok_secret_123", isGuest: false))
        let client = OneAPIClient(environment: .production(), sessionStore: store)
        let req = try client.makeRequest(path: "/api/auth/me", method: "GET")

        XCTAssertEqual(req.value(forHTTPHeaderField: "Authorization"), "Bearer tok_secret_123")
        XCTAssertEqual(req.value(forHTTPHeaderField: "X-One-Privacy-Namespace"), "user_u-1001")
        XCTAssertEqual(req.value(forHTTPHeaderField: "X-One-Client"), "ONE-iOS-Native/1.0")

        let guestCreds = OneSessionCredentials(userId: "g-99", accessToken: "gtok", isGuest: true)
        XCTAssertEqual(guestCreds.privacyNamespace, "guest_g-99")
    }

    func testFeatureRegistryCoverage() {
        XCTAssertEqual(OneFeatureRegistry.allModules.count, 10)
        XCTAssertTrue(OneFeatureRegistry.allModules.contains(where: { $0.id == "core-foundation" && $0.status == .foundationReady }))
    }
}
