import Foundation
import OneCoreKit
import OneMemoryKit
import OneSecurityKit

public struct OneCrossDeviceSyncPacket: Identifiable, Codable, Sendable {
    public let id: String
    public let sourcePlatform: OneApplePlatform
    public let targetPlatform: OneApplePlatform
    public let userScope: String
    public let taskObjective: String
    public let timestamp: Date

    public init(
        id: String = UUID().uuidString,
        sourcePlatform: OneApplePlatform = .current,
        targetPlatform: OneApplePlatform = .macOS,
        userScope: String = "default",
        taskObjective: String,
        timestamp: Date = Date()
    ) {
        self.id = id
        self.sourcePlatform = sourcePlatform
        self.targetPlatform = targetPlatform
        self.userScope = userScope
        self.taskObjective = taskObjective
        self.timestamp = timestamp
    }

    public func isPrivacySafe(forDestinationScope destScope: String) -> Bool {
        OneSecurityPolicy.validateScopeIsolation(source: userScope, target: destScope)
    }
}
