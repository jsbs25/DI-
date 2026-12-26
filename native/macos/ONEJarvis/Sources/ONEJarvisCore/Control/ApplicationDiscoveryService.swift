import Foundation
import AppKit

/// Discovers installed macOS applications across standard, system, CoreServices, and user application directories,
/// resolves canonical & localized display names, correlates live running processes, and launches or activates apps.
public final class ApplicationDiscoveryService: @unchecked Sendable {
    public static let shared = ApplicationDiscoveryService()

    private let appAliases: [(aliases: [String], appName: String, bundleId: String)] = [
        (["safari", "苹果浏览器", "自带浏览器"], "Safari", "com.apple.Safari"),
        (["chrome", "google chrome", "谷歌浏览器"], "Google Chrome", "com.google.Chrome"),
        (["finder", "访达"], "Finder", "com.apple.finder"),
        (["notes", "备忘录"], "Notes", "com.apple.Notes"),
        (["terminal", "终端"], "Terminal", "com.apple.Terminal"),
        (["textedit", "text edit", "文本编辑"], "TextEdit", "com.apple.TextEdit"),
        (["wechat", "微信"], "WeChat", "com.tencent.xinWeChat"),
        (["music", "音乐", "apple music"], "Music", "com.apple.Music"),
        (["calendar", "日历"], "Calendar", "com.apple.iCal"),
        (["mail", "邮件"], "Mail", "com.apple.mail"),
        (["calculator", "计算器"], "Calculator", "com.apple.calculator"),
        (["system settings", "system preferences", "系统设置", "系统偏好设置"], "System Settings", "com.apple.systempreferences"),
        (["one", "earth one", "jarvis", "贾维斯"], "EARTH ONE", "com.earthone.jarvis.app"),
        (["preview", "预览"], "Preview", "com.apple.Preview"),
        (["activity monitor", "活动监视器"], "Activity Monitor", "com.apple.ActivityMonitor"),
        (["vscode", "vs code", "visual studio code"], "Visual Studio Code", "com.microsoft.VSCode"),
        (["xcode"], "Xcode", "com.apple.dt.Xcode")
    ]

    private let lock = NSLock()
    /// Maps normalized path -> searchable lowercase names (canonical, localized, filename stem)
    private var searchableNamesByPath: [String: Set<String>] = [:]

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
        let runningApps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
        let runningByBundle = Dictionary(grouping: runningApps, by: { ($0.bundleIdentifier ?? "").lowercased() })
        let runningByName = Dictionary(grouping: runningApps, by: { ($0.localizedName ?? "").lowercased() })

        // Standard + macOS system + CoreServices + user application directories
        let standardDirs: [(path: String, filterBackgroundOnly: Bool)] = [
            ("/Applications", false),
            ("/System/Applications", false),
            ("/System/Applications/Utilities", false),
            ("/System/Volumes/Preboot/Cryptexes/App/System/Applications", false),
            ("/System/Library/CoreServices/Applications", false),
            ("/System/Library/CoreServices", true),
            ((NSHomeDirectory() as NSString).appendingPathComponent("Applications"), false)
        ]

        var seenPaths = Set<String>()
        var seenBundleIds = Set<String>()
        var results: [DiscoveredApplication] = []
        var namesIndex: [String: Set<String>] = [:]
        let fm = FileManager.default

        func registerApp(at fullPath: String, filterBackgroundOnly: Bool) {
            let standardized = URL(fileURLWithPath: fullPath).standardizedFileURL.path
            guard !seenPaths.contains(standardized) else { return }

            let appURL = URL(fileURLWithPath: standardized)
            let bundle = Bundle(url: appURL)

            if filterBackgroundOnly {
                let info = bundle?.infoDictionary ?? [:]
                let isBackgroundOnly = (info["LSBackgroundOnly"] as? Bool == true)
                    || ((info["LSBackgroundOnly"] as? String) == "1")
                    || ((info["LSBackgroundOnly"] as? NSNumber)?.boolValue == true)
                let isUIElement = (info["LSUIElement"] as? Bool == true)
                    || ((info["LSUIElement"] as? String) == "1")
                    || ((info["LSUIElement"] as? NSNumber)?.boolValue == true)
                if isBackgroundOnly || isUIElement {
                    return
                }
            }

            seenPaths.insert(standardized)

            let bundleId = bundle?.bundleIdentifier ?? ""
            if !bundleId.isEmpty {
                seenBundleIds.insert(bundleId.lowercased())
            }

            let fileStem = ((standardized as NSString).lastPathComponent as NSString).deletingPathExtension
            let infoDict = bundle?.infoDictionary ?? [:]
            let localizedDict = bundle?.localizedInfoDictionary ?? [:]

            let canonicalName = (infoDict["CFBundleDisplayName"] as? String)
                ?? (infoDict["CFBundleName"] as? String)
                ?? fileStem

            let localizedName = (localizedDict["CFBundleDisplayName"] as? String)
                ?? (localizedDict["CFBundleName"] as? String)
                ?? fm.displayName(atPath: standardized).replacingOccurrences(of: ".app", with: "")

            var aliases = Set<String>()
            for candidate in [canonicalName, localizedName, fileStem, bundleId] where !candidate.isEmpty {
                aliases.insert(candidate.lowercased())
            }
            namesIndex[standardized] = aliases

            let matchedRunning = (!bundleId.isEmpty ? runningByBundle[bundleId.lowercased()]?.first : nil)
                ?? runningByName[canonicalName.lowercased()]?.first
                ?? runningByName[localizedName.lowercased()]?.first

            results.append(DiscoveredApplication(
                name: canonicalName,
                bundleIdentifier: bundleId,
                path: standardized,
                isRunning: matchedRunning != nil,
                isActive: matchedRunning?.isActive ?? false,
                processIdentifier: matchedRunning?.processIdentifier
            ))
        }

        for entry in standardDirs {
            guard let items = try? fm.contentsOfDirectory(atPath: entry.path) else { continue }
            for item in items where item.hasSuffix(".app") {
                let fullPath = (entry.path as NSString).appendingPathComponent(item)
                registerApp(at: fullPath, filterBackgroundOnly: entry.filterBackgroundOnly)
            }
        }

        // Register current host app bundle (e.g., EARTH ONE.app when launched from outside /Applications)
        let mainBundlePath = Bundle.main.bundleURL.standardizedFileURL.path
        if mainBundlePath.hasSuffix(".app") && fm.fileExists(atPath: mainBundlePath) {
            registerApp(at: mainBundlePath, filterBackgroundOnly: false)
        }

        // LaunchServices fallback for known core macOS & ONE bundle IDs not yet seen on disk
        for entry in appAliases where !seenBundleIds.contains(entry.bundleId.lowercased()) {
            if let lsURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: entry.bundleId) {
                registerApp(at: lsURL.path, filterBackgroundOnly: false)
            }
        }

        // Include any regular running apps not located in standard app directories
        for run in discoverRunningApplications() {
            let bidLow = run.bundleIdentifier.lowercased()
            let alreadyPresent = (!bidLow.isEmpty && seenBundleIds.contains(bidLow))
                || (!run.path.isEmpty && seenPaths.contains(run.path))
            if !alreadyPresent {
                results.append(run)
                if !run.path.isEmpty {
                    namesIndex[run.path] = Set([run.name.lowercased(), bidLow].filter { !$0.isEmpty })
                }
            }
        }

        lock.withLock { searchableNamesByPath = namesIndex }

        return results.sorted {
            if $0.isRunning != $1.isRunning { return $0.isRunning }
            return $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending
        }
    }

    public func resolveApplication(named query: String) -> DiscoveredApplication? {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return nil }

        let all = discoverInstalledApplications()
        let namesIndex = lock.withLock { searchableNamesByPath }

        // 1. Alias table match (handles English, Chinese localized names, and bundle IDs)
        if let alias = appAliases.first(where: {
            $0.aliases.contains(q) || $0.appName.lowercased() == q || $0.bundleId.lowercased() == q
        }) {
            if let hit = all.first(where: {
                $0.bundleIdentifier.lowercased() == alias.bundleId.lowercased() ||
                $0.name.lowercased() == alias.appName.lowercased()
            }) {
                return hit
            }
            if let lsURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: alias.bundleId) {
                return DiscoveredApplication(
                    name: alias.appName,
                    bundleIdentifier: alias.bundleId,
                    path: lsURL.path,
                    isRunning: NSWorkspace.shared.runningApplications.contains { $0.bundleIdentifier?.lowercased() == alias.bundleId.lowercased() },
                    isActive: NSWorkspace.shared.frontmostApplication?.bundleIdentifier?.lowercased() == alias.bundleId.lowercased(),
                    processIdentifier: NSWorkspace.shared.runningApplications.first { $0.bundleIdentifier?.lowercased() == alias.bundleId.lowercased() }?.processIdentifier
                )
            }
        }

        // 2. Exact match on canonical name, localized name, filename stem, or bundle ID
        if let exact = all.first(where: { app in
            if app.name.lowercased() == q || app.bundleIdentifier.lowercased() == q { return true }
            if let names = namesIndex[app.path], names.contains(q) { return true }
            return false
        }) {
            return exact
        }

        // 3. Substring match across canonical name, localized names, or bundle ID
        if let partial = all.first(where: { app in
            if app.name.lowercased().contains(q) || app.bundleIdentifier.lowercased().contains(q) { return true }
            if let names = namesIndex[app.path], names.contains(where: { $0.contains(q) }) { return true }
            return false
        }) {
            return partial
        }

        // 4. Direct LaunchServices lookup if the query looks like a reverse-DNS bundle identifier
        if q.contains("."), let lsURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: query) {
            let bundle = Bundle(url: lsURL)
            let name = (bundle?.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String)
                ?? (bundle?.object(forInfoDictionaryKey: "CFBundleName") as? String)
                ?? lsURL.deletingPathExtension().lastPathComponent
            return DiscoveredApplication(name: name, bundleIdentifier: query, path: lsURL.path, isRunning: false, isActive: false, processIdentifier: nil)
        }

        return nil
    }

    /// Independently verifies via NSWorkspace that the target app process is genuinely running (and brings it to front).
    private func verifyRunningAndActivate(bundleId: String, appName: String, timeoutSeconds: TimeInterval = 3.0) -> (running: Bool, frontmost: Bool, resolvedName: String, pid: pid_t) {
        let lowerBid = bundleId.lowercased()
        let lowerName = appName.lowercased()
        let deadline = Date().addingTimeInterval(timeoutSeconds)
        var lastMatch: NSRunningApplication? = nil

        while Date() < deadline {
            if let hit = NSWorkspace.shared.runningApplications.first(where: { app in
                guard !app.isTerminated, app.processIdentifier > 0 else { return false }
                if !lowerBid.isEmpty, let bid = app.bundleIdentifier?.lowercased(), bid == lowerBid {
                    return true
                }
                if !lowerName.isEmpty {
                    let loc = (app.localizedName ?? "").lowercased()
                    let stem = app.bundleURL?.deletingPathExtension().lastPathComponent.lowercased() ?? ""
                    if loc == lowerName || stem == lowerName { return true }
                }
                return false
            }) {
                lastMatch = hit
                if hit.isHidden { hit.unhide() }
                _ = hit.activate(options: [.activateAllWindows])
                let front = NSWorkspace.shared.frontmostApplication
                let isFront = (front?.processIdentifier == hit.processIdentifier)
                    || (!lowerBid.isEmpty && front?.bundleIdentifier?.lowercased() == lowerBid)
                if isFront {
                    return (true, true, hit.localizedName ?? appName, hit.processIdentifier)
                }
            }
            Thread.sleep(forTimeInterval: 0.12)
        }

        if let hit = lastMatch, !hit.isTerminated {
            let front = NSWorkspace.shared.frontmostApplication
            let isFront = (front?.processIdentifier == hit.processIdentifier)
                || (!lowerBid.isEmpty && front?.bundleIdentifier?.lowercased() == lowerBid)
            return (true, isFront, hit.localizedName ?? appName, hit.processIdentifier)
        }
        return (false, false, appName, 0)
    }

    @discardableResult
    public func launchOrActivate(appName: String) -> (ok: Bool, summary: String) {
        if let resolved = resolveApplication(named: appName) {
            // Use LaunchServices (`open -b` / `open -a`) so macOS 14+ cooperative activation reliably brings the window to front.
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            if !resolved.bundleIdentifier.isEmpty {
                proc.arguments = ["-b", resolved.bundleIdentifier]
            } else if !resolved.path.isEmpty {
                proc.arguments = ["-a", resolved.path]
            } else {
                proc.arguments = ["-a", resolved.name]
            }
            var launchExit: Int32 = -1
            do {
                try proc.run()
                proc.waitUntilExit()
                launchExit = proc.terminationStatus
            } catch {}

            if launchExit != 0, !resolved.path.isEmpty {
                let fallback = Process()
                fallback.executableURL = URL(fileURLWithPath: "/usr/bin/open")
                fallback.arguments = ["-a", resolved.path]
                try? fallback.run()
                fallback.waitUntilExit()
                launchExit = fallback.terminationStatus
            }

            let check = verifyRunningAndActivate(bundleId: resolved.bundleIdentifier, appName: resolved.name, timeoutSeconds: 3.0)
            if check.running {
                let focusTag = check.frontmost ? "frontmost" : "running (background/unfocused)"
                DiagnosticLogger.shared.log("Verified running \(check.resolvedName) (pid=\(check.pid), \(resolved.bundleIdentifier), \(focusTag)) at \(resolved.path)", category: "apps")
                return (true, "Verified \(check.resolvedName) running (PID \(check.pid), \(focusTag))")
            }
            DiagnosticLogger.shared.log("FAILED to verify \(resolved.name) (\(resolved.bundleIdentifier)) running after launch (exit=\(launchExit))", category: "apps", level: "WARN")
            return (false, "Launch attempted for \(resolved.name) (exit=\(launchExit)), but process was not verified running on macOS")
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
            }
            let check = verifyRunningAndActivate(bundleId: running.bundleIdentifier ?? "", appName: running.localizedName ?? appName, timeoutSeconds: 2.0)
            if check.running {
                DiagnosticLogger.shared.log("Verified activated running app \(check.resolvedName) (pid=\(check.pid))", category: "apps")
                return (true, "Verified \(check.resolvedName) active (PID \(check.pid))")
            }
        }

        // Fallback via /usr/bin/open -a, STILL requiring live process verification!
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        proc.arguments = ["-a", appName]
        do {
            try proc.run()
            proc.waitUntilExit()
            if proc.terminationStatus == 0 {
                let check = verifyRunningAndActivate(bundleId: "", appName: appName, timeoutSeconds: 3.0)
                if check.running {
                    return (true, "Verified \(check.resolvedName) launched (PID \(check.pid))")
                }
                return (false, "Launch command exited 0 for \(appName), but process could not be verified running")
            }
            return (false, "Application not found or LaunchServices blocked: \(appName)")
        } catch {
            return (false, "Launch error: \(error.localizedDescription)")
        }
    }
}
