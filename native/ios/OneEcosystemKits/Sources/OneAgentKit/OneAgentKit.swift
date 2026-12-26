import Foundation
import OneCoreKit
import OneAIHubKit
import OneMemoryKit
import OneToolKit
import OneSecurityKit

public enum OneSpecialistRole: String, Codable, CaseIterable, Sendable {
    case chiefPlanner, researchAgent, codingAgent, computerUseAgent, browserAgent
    case dataAnalyst, securityAgent, memoryAgent, testingAgent, qualityAssuranceAgent
}

public struct OneAgentTaskEnvelope: Identifiable, Codable, Sendable {
    public let id: String
    public let objective: String
    public let userScope: String
    public let originPlatform: OneApplePlatform
    public let assignedRoles: [OneSpecialistRole]
    public let paidServicesAllowed: Bool

    public init(
        id: String = UUID().uuidString,
        objective: String,
        userScope: String = "default",
        originPlatform: OneApplePlatform = .current,
        assignedRoles: [OneSpecialistRole] = [.chiefPlanner, .securityAgent, .qualityAssuranceAgent]
    ) {
        self.id = id
        self.objective = objective
        self.userScope = userScope
        self.originPlatform = originPlatform
        self.assignedRoles = assignedRoles
        self.paidServicesAllowed = OneSecurityPolicy.paidServicesAllowed
    }
}
