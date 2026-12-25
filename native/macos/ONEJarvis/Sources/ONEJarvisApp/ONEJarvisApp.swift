import SwiftUI
import AppKit
import ONEJarvisCore

/// Native macOS entry point for ONE JARVIS.
/// Provides a real macOS main window, native menu bar commands with shortcuts, Settings scene, and MenuBarExtra.
@main
public struct ONEJarvisApp: App {
    @NSApplicationDelegateAdaptor(AppLifecycle.self) private var appLifecycle
    @ObservedObject private var runtime = AgentRuntime.shared
    private let mainVM = MainWindowViewModel()

    public init() {}

    public var body: some Scene {
        WindowGroup("ONE JARVIS") {
            MainWindow(runtime: runtime, vm: mainVM)
        }
        .defaultSize(width: 1120, height: 740)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("Focus Objective Input") {
                    runtime.selectedSection = .tasks
                }
                .keyboardShortcut("k", modifiers: .command)
            }
            CommandMenu("JARVIS Control") {
                Button("Start / Stop Voice") {
                    if runtime.voice.isListening {
                        runtime.voice.stopListening()
                    } else {
                        runtime.voice.startListening()
                    }
                }
                .keyboardShortcut("v", modifiers: [.command, .shift])

                Button("Pause Active Task") {
                    runtime.pauseActiveTask()
                }
                .keyboardShortcut("p", modifiers: [.command, .option])

                Button("User Takeover") {
                    runtime.triggerUserTakeover()
                }
                .keyboardShortcut("t", modifiers: [.command, .shift])

                Divider()

                Button("Stop Immediately") {
                    runtime.stopActiveTaskImmediately()
                }
                .keyboardShortcut(".", modifiers: .command)

                Divider()

                Button("Run 14-Scenario Evaluation") {
                    runtime.selectedSection = .diagnostics
                    Task { _ = await runtime.runEvaluationSuite() }
                }
                .keyboardShortcut("r", modifiers: [.command, .shift])
            }
        }

        Settings {
            MainWindow(runtime: runtime, vm: mainVM)
                .onAppear { runtime.selectedSection = .settings }
        }

        MenuBarExtra("ONE JARVIS", systemImage: "sparkles") {
            Text(runtime.statusBanner)
            Divider()
            Button("Open ONE JARVIS Window") {
                NSApp.activate(ignoringOtherApps: true)
                for win in NSApp.windows {
                    win.makeKeyAndOrderFront(nil)
                }
            }
            Button(runtime.voice.isListening ? "Stop Voice Listening" : "Start Voice Command") {
                if runtime.voice.isListening { runtime.voice.stopListening() } else { runtime.voice.startListening() }
            }
            Button("Stop Active Task Immediately") {
                runtime.stopActiveTaskImmediately()
            }
            Divider()
            Button("Quit ONE JARVIS") {
                NSApp.terminate(nil)
            }
        }
    }
}
