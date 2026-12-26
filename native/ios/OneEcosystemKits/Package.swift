// swift-tools-version: 5.9
import PackageDescription

/// ONE Native Apple Ecosystem 10-Kit Modular Package (iOS 17+ & macOS 14+).
/// Shares canonical domain models, security, memory, AI hub, sync, voice, and design tokens across Apple platforms
/// while strictly isolating macOS-only Computer Use HID APIs under `#if os(macOS)` and documenting iOS background limits honestly.
let package = Package(
    name: "OneEcosystemKits",
    platforms: [
        .iOS(.v17),
        .macOS(.v14)
    ],
    products: [
        .library(name: "OneCoreKit", targets: ["OneCoreKit"]),
        .library(name: "OneAIHubKit", targets: ["OneAIHubKit"]),
        .library(name: "OneAgentKit", targets: ["OneAgentKit"]),
        .library(name: "OneMemoryKit", targets: ["OneMemoryKit"]),
        .library(name: "OneToolKit", targets: ["OneToolKit"]),
        .library(name: "OneComputerUseKit", targets: ["OneComputerUseKit"]),
        .library(name: "OneVoiceKit", targets: ["OneVoiceKit"]),
        .library(name: "OneSecurityKit", targets: ["OneSecurityKit"]),
        .library(name: "OneSyncKit", targets: ["OneSyncKit"]),
        .library(name: "OneDesignSystem", targets: ["OneDesignSystem"])
    ],
    targets: [
        .target(name: "OneCoreKit"),
        .target(name: "OneSecurityKit", dependencies: ["OneCoreKit"]),
        .target(name: "OneMemoryKit", dependencies: ["OneCoreKit", "OneSecurityKit"]),
        .target(name: "OneToolKit", dependencies: ["OneCoreKit", "OneSecurityKit"]),
        .target(name: "OneAIHubKit", dependencies: ["OneCoreKit", "OneSecurityKit"]),
        .target(name: "OneAgentKit", dependencies: ["OneCoreKit", "OneAIHubKit", "OneMemoryKit", "OneToolKit", "OneSecurityKit"]),
        .target(name: "OneComputerUseKit", dependencies: ["OneCoreKit", "OneSecurityKit"]),
        .target(name: "OneVoiceKit", dependencies: ["OneCoreKit", "OneSecurityKit"]),
        .target(name: "OneSyncKit", dependencies: ["OneCoreKit", "OneMemoryKit", "OneSecurityKit"]),
        .target(name: "OneDesignSystem", dependencies: ["OneCoreKit"])
    ]
)
