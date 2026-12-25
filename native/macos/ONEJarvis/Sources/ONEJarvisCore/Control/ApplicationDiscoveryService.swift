import Foundation
import AppKit

/// Discovers installed macOS applications across system & user application directories,
/// correlates live running processes, and launches or activates applications via NSWorkspace.
public final class ApplicationDiscoveryService: @unchecked Sendable {
    public static let shared = ApplicationDiscoveryService()

    private let appAliases: [(aliases: [String], appName: String, bundleId: String)] = [
        (["safari", "苹果浏览器", "自带浏览器"], "Safari", "com.apple.Safari"),
        (["chrome", "google chrome", "谷歌浏览器"], "Google Chrome", "com.google.Chrome"),
        (["finder", "访达"], "Finder", "com.apple.finder"),
        (["notes", "备忘录"], "Notes", "com.apple.Notes"),
        (["terminal", "终端"], "Terminal", "com.apple.Terminal"),
        (["wechat", "微信"], "WeChat", "com.tencent.xinWeChat"),
        (["music", "音乐"], "Music", "com.apple.Music"),
        (["calendar", "日历"], "Calendar", "com.apple.iCal"),
        (["mail", "邮件"], "Mail", "com.apple.mail"),
        (["calculator", "计算器"], "Calculator", "com.apple.calculator"),
        (["system settings", "系统设置"], "System Settings", "com.apple.systempreferences"),
        (["vscode", "vs code", "visual studio code"], "Visual Studio Code", "com.microsoft.VSCode"),
        (["xcode"], "Xcode", "com.apple.dt.Xcode")
    ]

    private init() {}

    public func discoverRunningApplications() -> [DiscoveredApplication] {
        NSWorkspace.shared.runningApplications
            .filter { $0.activationPolicy == .regular }
            .compactMap { app -> DiscoveredApplication? in
                guard let name = app.localizedName, !name.isEmpty else { return nil }
                return DiscoveredApplication(
                    name: name,
                    bundleIdentifier: app.bundleIdentifier ?? "",
                    path: app.bundleURL?.path ?? "",
                    isRunning: true,
                    isActive: app.isActive,
                    processIdentifier: app.processIdentifier
                )
            }
            .sorted { ($0.isActive ? 0 : 1, $0.name.lowercased()) < ($1.isActive ? 0 : 1, $1.name.lowercased()) }
    }

    public func discoverInstalledApplications() -> [DiscoveredApplication] {
        let runningByBundle = Dictionary(
            grouping: NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular },
            by: { $0.bundleIdentifier ?? "" }
        )
        let runningByName = Dictionary(
            grouping: NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular },
            by: { ($0.localizedName ?? "").lowercased() }
        )

        let searchDirs = [
            "/Applications",
            "/System/Applications",
            "/System/Applications/Utilities",
            "/System/Volumes/Preboot/Cryptexes/App/System/Applications",
            (NSHomeDirectory() as NSString).appendingPathComponent("Applications")
        ]

        var seenPaths = Set<String>()
        var results: [DiscoveredApplication] = []
        let fm = FileManager.default

        for dir in searchDirs {
            guard let items = try? fm.contentsOfDirectory(atPath: dir) else { continue }
            for item in items where item.hasSuffix(".app") {
                let fullPath = (dir as NSString).appendingPathComponent(item)
                guard !seenPaths.contains(fullPath) else { continue }
                seenPaths.insert(fullPath)

                let appURL = URL(fileURLWithPath: fullPath)
                let bundle = Bundle(url: appURL)
                let bundleId = bundle?.bundleIdentifier ?? ""
                let displayName = (bundle?.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String)
                    ?? (bundle?.object(forInfoDictionaryKey: "CFBundleName") as? String)
                    ?? (item as NSString).deletingPathExtension

                let matchedRunning = (!bundleId.isEmpty ? runningByBundle[bundleId]?.first : nil)
                    ?? runningByName[displayName.lowercased()]?.first

                results.append(DiscoveredApplication(
                    name: displayName,
                    bundleIdentifier: bundleId,
                    path: fullPath,
                    isRunning: matchedRunning != nil,
                    isActive: matchedRunning?.isActive ?? false,
                    processIdentifier: matchedRunning?.processIdentifier
                ))
            }
        }

        // Include any regular running apps not located in standard app directories
        for run in discoverRunningApplications() {
            if !results.contains(where: { $0.bundleIdentifier == run.bundleIdentifier && !run.bundleIdentifier.isEmpty }) {
                results.append(run)
            }
        }

        return results.sorted {
            if $0.isRunning != $1.isRunning { return $0.isRunning }
            return $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending
        }
    }

    public func resolveApplication(named query: String) -> DiscoveredApplication? {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return nil }

        let all = discoverInstalledApplications()
        if let alias = appAliases.first(where: { $0.aliases.contains(q) }) {
            if let hit = all.first(where: { $0.bundleIdentifier.lowercased() == alias.bundleId.lowercased() || $0.name.lowercased() == alias.appName.lowercased() }) {
                return hit
            }
        }
        if let exact = all.first(where: { $0.name.lowercased() == q || $0.bundleIdentifier.lowercased() == q }) {
            return exact
        }
        return all.first(where: { $0.name.lowercased().contains(q) || $0.bundleIdentifier.lowercased().contains(q) })
    }

    @discardableResult
    public func launchOrActivate(appName: String) -> (ok: Bool, summary: String) {
        if let resolved = resolveApplication(named: appName) {
            // Use LaunchServices (`open -b` / `open -a`) so macOS 14+ cooperative activation reliably brings the window to front!
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            if !resolved.bundleIdentifier.isEmpty {
                proc.arguments = ["-b", resolved.bundleIdentifier]
            } else if !resolved.path.isEmpty {
                proc.arguments = ["-a", resolved.path]
            } else {
                proc.arguments = ["-a", resolved.name]
            }
            do {
                try proc.run()
                proc.waitUntilExit()
                if proc.terminationStatus == 0 {
                    DiagnosticLogger.shared.log("Launched/activated \(resolved.name) (\(resolved.bundleIdentifier)) via LaunchServices", category: "apps")
                    return (true, "Activated \(resolved.name)")
                }
            } catch {}

            if let existing = NSWorkspace.shared.runningApplications.first(where: {
                !resolved.bundleIdentifier.isEmpty && $0.bundleIdentifier == resolved.bundleIdentifier
            }) {
                existing.activate(options: [.activateAllWindows])
                return (true, "Activated \(resolved.name)")
            }
        }

        if let running = NSWorkspace.shared.runningApplications.first(where: {
            ($0.localizedName ?? "").caseInsensitiveCompare(appName) == .orderedSame ||
            ($0.bundleIdentifier ?? "").caseInsensitiveCompare(appName) == .orderedSame
        }) {
            if let bid = running.bundleIdentifier, !bid.isEmpty {
                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
                proc.arguments = ["-b", bid]
                try? proc.run()
                proc.waitUntilExit()
            } else {
                running.activate(options: [.activateAllWindows])
            }
            DiagnosticLogger.shared.log("Activated running app \(running.localizedName ?? appName)", category: "apps")
            return (true, "Activated \(running.localizedName ?? appName)")
        }

        // Fallback via /usr/bin/open -a
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        proc.arguments = ["-a", appName]
        do {
            try proc.run()
            proc.waitUntilExit()
            if proc.terminationStatus == 0 {
                return (true, "Launched \(appName)")
            }
            return (false, "Application not found: \(appName)")
        } catch {
            return (false, "Launch error: \(error.localizedDescription)")
        }
    }
}
