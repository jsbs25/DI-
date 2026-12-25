// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "ONEJarvis",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .library(name: "ONEJarvisCore", targets: ["ONEJarvisCore"]),
        .executable(name: "ONEJarvis", targets: ["ONEJarvisApp"])
    ],
    targets: [
        .target(
            name: "ONEJarvisCore",
            path: "Sources/ONEJarvisCore",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("SwiftUI"),
                .linkedFramework("ApplicationServices"),
                .linkedFramework("ScreenCaptureKit"),
                .linkedFramework("CoreGraphics"),
                .linkedFramework("CoreMedia"),
                .linkedFramework("CoreVideo"),
                .linkedFramework("CoreImage"),
                .linkedFramework("ImageIO"),
                .linkedFramework("UniformTypeIdentifiers"),
                .linkedFramework("AVFoundation"),
                .linkedFramework("Speech"),
                .linkedFramework("Network"),
                .linkedFramework("UserNotifications"),
                .linkedFramework("Carbon"),
                .linkedFramework("CryptoKit"),
                .linkedFramework("PDFKit")
            ]
        ),
        .executableTarget(
            name: "ONEJarvisApp",
            dependencies: ["ONEJarvisCore"],
            path: "Sources/ONEJarvisApp",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("SwiftUI"),
                .linkedFramework("UserNotifications"),
                .linkedFramework("Carbon")
            ]
        ),
        .testTarget(
            name: "ONEJarvisCoreTests",
            dependencies: ["ONEJarvisCore"],
            path: "Tests/ONEJarvisCoreTests"
        )
    ]
)
