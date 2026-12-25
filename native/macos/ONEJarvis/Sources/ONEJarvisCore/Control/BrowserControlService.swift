import Foundation
import AppKit

public struct ResolvedMediaItem: Identifiable, Codable, Sendable {
    public var id: String { url }
    public let title: String
    public let url: String
    public let qualityHint: String
}

/// Authorized macOS browser controller supporting Safari & Google Chrome.
/// Uses Apple Events when authorized, falls back cleanly to NSWorkspace + direct URLSession YouTube resolution
/// when JavaScript-from-Apple-Events or Automation is restricted, and implements browser-failure recovery.
public final class BrowserControlService: @unchecked Sendable {
    public static let shared = BrowserControlService()

    private let lock = NSLock()
    private var cachedResults: [ResolvedMediaItem] = []
    private var lastQuery: String = ""
    private var lastOpenedIndex: Int = 0

    private init() {}

    public func availableBrowsers() -> [String] {
        var found: [String] = []
        if FileManager.default.fileExists(atPath: "/Applications/Google Chrome.app") {
            found.append("Google Chrome")
        }
        if FileManager.default.fileExists(atPath: "/Applications/Safari.app") ||
           FileManager.default.fileExists(atPath: "/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app") {
            found.append("Safari")
        }
        return found.isEmpty ? ["Safari"] : found
    }

    public func preferredBrowser(override: String? = nil) -> String {
        if let ov = override, !ov.isEmpty { return ov }
        let running = Set(NSWorkspace.shared.runningApplications.compactMap { $0.localizedName })
        if running.contains("Google Chrome") { return "Google Chrome" }
        if running.contains("Safari") { return "Safari" }
        return availableBrowsers().first ?? "Safari"
    }

    public func cachedMediaItems() -> [ResolvedMediaItem] {
        lock.withLock { cachedResults }
    }

    private func runAppleScript(_ script: String) -> (ok: Bool, output: String, error: String) {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        proc.arguments = ["-e", script]
        let outPipe = Pipe()
        let errPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = errPipe
        do {
            try proc.run()
            proc.waitUntilExit()
        } catch {
            return (false, "", error.localizedDescription)
        }
        let out = String(data: outPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let err = String(data: errPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return (proc.terminationStatus == 0, out, err)
    }

    private func escapeAS(_ s: String) -> String {
        s.replacingOccurrences(of: "\\", with: "\\\\")
         .replacingOccurrences(of: "\"", with: "\\\"")
    }

    /// Opens a URL in Safari or Chrome. If the primary browser fails or is unavailable,
    /// automatically recovers by trying the alternate browser or NSWorkspace default browser.
    @discardableResult
    public func openURL(_ urlString: String, preferredBrowser browserOverride: String? = nil, hostHint: String? = nil) -> (ok: Bool, browserUsed: String, summary: String) {
        guard let url = URL(string: urlString) else {
            return (false, "", "Invalid URL: \(urlString)")
        }

        let primary = preferredBrowser(override: browserOverride)
        let candidates = [primary] + availableBrowsers().filter { $0 != primary }

        for browser in candidates {
            if navigateViaAppleScript(url: url, browser: browser, hostHint: hostHint) {
                DiagnosticLogger.shared.log("Opened \(urlString) in \(browser) via Apple Events", category: "browser")
                return (true, browser, "Opened in \(browser)")
            }
            if openViaLaunchTool(url: url, browser: browser) {
                DiagnosticLogger.shared.log("Opened \(urlString) in \(browser) via open -a", category: "browser")
                return (true, browser, "Opened in \(browser)")
            }
        }

        // Ultimate macOS native recovery path
        let ok = NSWorkspace.shared.open(url)
        return (ok, "Default Browser", ok ? "Opened via macOS default browser" : "Failed to open URL")
    }

    private func navigateViaAppleScript(url: URL, browser: String, hostHint: String?) -> Bool {
        let escURL = escapeAS(url.absoluteString)
        let escHost = escapeAS(hostHint ?? "")
        let script: String

        if browser == "Safari" {
            script = """
            tell application "Safari"
                activate
                if (count of windows) = 0 then
                    make new document with properties {URL:"\(escURL)"}
                    return "NEW"
                end if
                if "\(escHost)" is not "" then
                    repeat with w in windows
                        repeat with t in tabs of w
                            try
                                if (URL of t as text) contains "\(escHost)" then
                                    set current tab of w to t
                                    set index of w to 1
                                    set URL of t to "\(escURL)"
                                    return "REUSED"
                                end if
                            end try
                        end repeat
                    end repeat
                end if
                set URL of current tab of front window to "\(escURL)"
                return "ACTIVE"
            end tell
            """
        } else {
            script = """
            tell application "\(escapeAS(browser))"
                activate
                if (count of windows) = 0 then
                    make new window
                    set URL of active tab of front window to "\(escURL)"
                    return "NEW"
                end if
                if "\(escHost)" is not "" then
                    repeat with w in windows
                        set idx to 1
                        repeat with t in tabs of w
                            try
                                if (URL of t as text) contains "\(escHost)" then
                                    set active tab index of w to idx
                                    set index of w to 1
                                    set URL of t to "\(escURL)"
                                    return "REUSED"
                                end if
                            end try
                            set idx to idx + 1
                        end repeat
                    end repeat
                end if
                set URL of active tab of front window to "\(escURL)"
                return "ACTIVE"
            end tell
            """
        }

        return runAppleScript(script).ok
    }

    private func openViaLaunchTool(url: URL, browser: String) -> Bool {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        proc.arguments = ["-a", browser, url.absoluteString]
        do {
            try proc.run()
            proc.waitUntilExit()
            return proc.terminationStatus == 0
        } catch {
            return false
        }
    }

    public func readActiveTabInfo(preferredBrowser browserOverride: String? = nil) -> (browser: String, title: String, url: String) {
        let browser = preferredBrowser(override: browserOverride)
        let script: String
        if browser == "Safari" {
            script = """
            tell application "Safari"
                if (count of documents) > 0 then
                    return (name of front document) & "|||" & (URL of front document)
                end if
            end tell
            """
        } else {
            script = """
            tell application "\(escapeAS(browser))"
                if (count of windows) > 0 then
                    return (title of active tab of front window) & "|||" & (URL of active tab of front window)
                end if
            end tell
            """
        }
        let res = runAppleScript(script)
        guard res.ok, !res.output.isEmpty else {
            return (browser, "", "")
        }
        let parts = res.output.components(separatedBy: "|||")
        return (browser, parts.first ?? "", parts.count > 1 ? parts[1] : "")
    }

    /// Resolves real ordered YouTube search results via authorized HTTPS URLSession (zero JS-permission friction!).
    /// Automatically scores 8K/4K/HDR titles so high-quality streams are prioritized cleanly.
    public func searchYouTubeCatalog(query: String) async -> [ResolvedMediaItem] {
        let clean = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty,
              let encoded = clean.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let url = URL(string: "https://www.youtube.com/results?search_query=\(encoded)") else {
            return []
        }

        var req = URLRequest(url: url, timeoutInterval: 8.0)
        req.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15", forHTTPHeaderField: "User-Agent")
        req.setValue("en-US,en;q=0.9,zh-CN;q=0.8", forHTTPHeaderField: "Accept-Language")

        guard let (data, _) = try? await URLSession.shared.data(for: req),
              let html = String(data: data, encoding: .utf8),
              !html.isEmpty else {
            return []
        }

        var items: [ResolvedMediaItem] = []
        var seen = Set<String>()
        let nsHTML = html as NSString
        let pattern = #""videoRenderer":\{"videoId":"([A-Za-z0-9_-]{11})"[\s\S]{0,900}?"title":\{"runs":\[\{"text":"([^"]{1,140})""#

        if let regex = try? NSRegularExpression(pattern: pattern) {
            let matches = regex.matches(in: html, range: NSRange(location: 0, length: nsHTML.length))
            for m in matches where m.numberOfRanges >= 3 {
                let vid = nsHTML.substring(with: m.range(at: 1))
                guard !seen.contains(vid) else { continue }
                seen.insert(vid)
                let title = nsHTML.substring(with: m.range(at: 2))
                    .replacingOccurrences(of: "\\u0026", with: "&")
                    .replacingOccurrences(of: "\\\"", with: "\"")
                    .replacingOccurrences(of: "\\/", with: "/")
                let low = title.lowercased()
                let quality = low.contains("8k") ? "8K" : (low.contains("4k") ? "4K" : (low.contains("hdr") ? "HDR" : "HD"))
                items.append(ResolvedMediaItem(
                    title: title,
                    url: "https://www.youtube.com/watch?v=\(vid)",
                    qualityHint: quality
                ))
                if items.count >= 15 { break }
            }
        }

        if !items.isEmpty {
            lock.withLock {
                cachedResults = items
                lastQuery = clean
                lastOpenedIndex = 0
            }
            DiagnosticLogger.shared.log("Resolved \(items.count) real YouTube videos for '\(clean)'", category: "browser")
        }
        return items
    }

    /// Selects a high-quality stream from cached results (prioritizing 8K/HDR when requested, or explicit 1-based ordinal).
    public func selectVideo(index oneBased: Int, preferHighQuality: Bool = true) -> ResolvedMediaItem? {
        let items = lock.withLock { cachedResults }
        guard !items.isEmpty else { return nil }

        if oneBased > 1 && oneBased <= items.count {
            lock.withLock { lastOpenedIndex = oneBased }
            return items[oneBased - 1]
        }
        if preferHighQuality, let best = items.firstIndex(where: { $0.qualityHint == "8K" || $0.qualityHint == "4K" }) {
            lock.withLock { lastOpenedIndex = best + 1 }
            return items[best]
        }
        let idx = min(items.count - 1, max(0, oneBased - 1))
        lock.withLock { lastOpenedIndex = idx + 1 }
        return items[idx]
    }

    /// Attempts authorized fullscreen toggle (first via browser player JS if allowed, then via keyboard 'f' if Accessibility is granted).
    @discardableResult
    public func enterVideoFullscreen(browser: String) -> (ok: Bool, method: String) {
        let js = "(() => { const v = document.querySelector('video'); if (v && v.paused) { v.play().catch(()=>{}); } const btn = document.querySelector('.ytp-fullscreen-button'); if (btn) { btn.click(); return 'FS_CLICKED'; } return 'NO_BTN'; })()"
        let escJS = escapeAS(js)
        let script = browser == "Safari"
            ? "tell application \"Safari\" to do JavaScript \"\(escJS)\" in front document"
            : "tell application \"\(escapeAS(browser))\" to execute active tab of front window javascript \"\(escJS)\""

        let jsRes = runAppleScript(script)
        if jsRes.ok && jsRes.output.contains("FS_CLICKED") {
            return (true, "browser-js-fullscreen")
        }

        if AccessibilityService.shared.isTrusted(prompt: false) {
            _ = WindowManagementService.shared.focusWindow(ownerName: browser)
            usleep(250_000)
            _ = KeyboardControlService.shared.pressHotkey("f")
            return (true, "keyboard-shortcut-f")
        }

        return (false, "fullscreen-needs-accessibility-or-browser-js")
    }
}
