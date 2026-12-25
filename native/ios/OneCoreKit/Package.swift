// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "OneCoreKit",
    platforms: [
        .iOS(.v17),
        .macOS(.v14)
    ],
    products: [
        .library(name: "OneCoreKit", targets: ["OneCoreKit"])
    ],
    targets: [
        .target(
            name: "OneCoreKit",
            path: "Sources/OneCoreKit"
        ),
        .testTarget(
            name: "OneCoreKitTests",
            dependencies: ["OneCoreKit"],
            path: "Tests/OneCoreKitTests"
        )
    ]
)
