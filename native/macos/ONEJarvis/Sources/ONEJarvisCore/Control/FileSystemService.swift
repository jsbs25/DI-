import Foundation
import AppKit
import PDFKit

/// Native macOS file discovery, directory listing, safe document creation, Finder integration,
/// document reading (Text/Markdown/JSON/RTF/PDF), and installed app bundle capability inspection.
public final class FileSystemService: @unchecked Sendable {
    public static let shared = FileSystemService()

    private init() {}

    /// Lists files and subdirectories at a path safely.
    public func listDirectory(path: String, limit: Int = 35) -> (ok: Bool, entries: [String], summary: String) {
        let expanded = (path as NSString).expandingTildeInPath
        let fm = FileManager.default
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: expanded, isDirectory: &isDir), isDir.boolValue else {
            return (false, [], "Directory not found: \(expanded)")
        }
        guard let items = try? fm.contentsOfDirectory(atPath: expanded) else {
            return (false, [], "Unable to read directory: \(expanded)")
        }
        let sorted = items.filter { !$0.hasPrefix(".") }.sorted()
        let capped = Array(sorted.prefix(limit))
        return (true, capped, "Listed \(capped.count)/\(sorted.count) entries in \(expanded): \(capped.joined(separator: ", "))")
    }

    /// Searches for files by name across user directories (optional custom root, Desktop, Documents, Downloads, and Spotlight).
    public func findFiles(query: String, inDirectory directory: String? = nil, limit: Int = 15) -> [DiscoveredFileItem] {
        let clean = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return [] }
        let lower = clean.lowercased()
        let fm = FileManager.default
        let home = fm.homeDirectoryForCurrentUser

        var seen = Set<String>()
        var results: [DiscoveredFileItem] = []

        func appendIfValid(_ url: URL) {
            let path = url.path
            guard !seen.contains(path), fm.fileExists(atPath: path) else { return }
            var isDir: ObjCBool = false
            fm.fileExists(atPath: path, isDirectory: &isDir)
            if isDir.boolValue { return }
            seen.insert(path)
            let attrs = try? fm.attributesOfItem(atPath: path)
            let size = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
            let mod = attrs?[.modificationDate] as? Date
            results.append(DiscoveredFileItem(name: url.lastPathComponent, path: path, sizeBytes: size, modifiedAt: mod))
        }

        let expanded = (clean as NSString).expandingTildeInPath
        if fm.fileExists(atPath: expanded) {
            appendIfValid(URL(fileURLWithPath: expanded))
        }

        var searchRoots: [URL] = []
        if let directory, !directory.isEmpty {
            searchRoots.append(URL(fileURLWithPath: (directory as NSString).expandingTildeInPath, isDirectory: true))
        }
        searchRoots.append(contentsOf: ["Documents", "Desktop", "Downloads"].map { home.appendingPathComponent($0, isDirectory: true) })

        // 1. Instant top-level check in each root (never starved by nested subfolders!)
        for dir in searchRoots {
            if let topItems = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isRegularFileKey], options: [.skipsHiddenFiles]) {
                for fileURL in topItems where fileURL.lastPathComponent.lowercased().contains(lower) {
                    appendIfValid(fileURL)
                    if results.count >= limit { break }
                }
            }
        }

        // 2. Bounded subfolder traversal skipping heavy build/vendor caches
        if results.count < limit {
            for dir in searchRoots {
                guard let enumerator = fm.enumerator(
                    at: dir,
                    includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey],
                    options: [.skipsHiddenFiles, .skipsPackageDescendants]
                ) else { continue }
                var scanned = 0
                for case let fileURL as URL in enumerator {
                    let name = fileURL.lastPathComponent
                    if name == "node_modules" || name == ".git" || name == ".build" || name == "DerivedData" || name == "build" {
                        enumerator.skipDescendants()
                        continue
                    }
                    scanned += 1
                    if scanned > 1800 || results.count >= limit { break }
                    if name.lowercased().contains(lower) {
                        appendIfValid(fileURL)
                    }
                }
            }
        }

        // 3. Spotlight fallback
        if results.count < limit {
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/mdfind")
            proc.arguments = ["-onlyin", home.path, "-name", clean]
            let pipe = Pipe()
            proc.standardOutput = pipe
            proc.standardError = Pipe()
            do {
                try proc.run()
                proc.waitUntilExit()
                let out = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
                for line in out.components(separatedBy: .newlines) where !line.isEmpty {
                    appendIfValid(URL(fileURLWithPath: line))
                    if results.count >= limit { break }
                }
            } catch {}
        }

        DiagnosticLogger.shared.log("FileSystemService found \(results.count) files matching '\(clean)'", category: "files")
        return results
    }

    /// Writes a document safely inside authorized user/workspace directories (refuses system paths).
    @discardableResult
    public func writeDocument(path: String, content: String) -> (ok: Bool, resolvedPath: String, summary: String) {
        let expanded = (path as NSString).expandingTildeInPath
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let allowedRoots = [
            "\(home)/Documents",
            "\(home)/Desktop",
            "\(home)/Downloads",
            "\(home)/.one-jarvis",
            "\(home)/.gemini/antigravity/scratch",
            "/tmp",
            "/private/tmp"
        ]
        guard allowedRoots.contains(where: { expanded.hasPrefix($0) }) else {
            return (false, expanded, "Blocked write outside authorized user/workspace directories: \(expanded)")
        }
        guard !MemoryService.containsSensitiveSecret(content) else {
            return (false, expanded, "Blocked writing sensitive credentials to file")
        }

        let url = URL(fileURLWithPath: expanded)
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try content.write(to: url, atomically: true, encoding: .utf8)
            DiagnosticLogger.shared.log("Wrote \(content.count) chars to \(url.path)", category: "files")
            return (true, url.path, "Wrote \(content.count) chars to \(url.lastPathComponent)")
        } catch {
            return (false, expanded, "Write failed: \(error.localizedDescription)")
        }
    }

    /// Opens Finder and selects the target file on macOS via LaunchServices (`open -R`).
    @discardableResult
    public func revealInFinder(path: String) -> (ok: Bool, summary: String) {
        let expanded = (path as NSString).expandingTildeInPath
        guard FileManager.default.fileExists(atPath: expanded) else {
            return (false, "File does not exist at \(expanded)")
        }
        let url = URL(fileURLWithPath: expanded)
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        proc.arguments = ["-R", expanded]
        do {
            try proc.run()
            proc.waitUntilExit()
            if proc.terminationStatus == 0 {
                DiagnosticLogger.shared.log("Revealed \(url.lastPathComponent) in Finder via LaunchServices", category: "files")
                return (true, "Revealed \(url.lastPathComponent) in Finder")
            }
        } catch {}

        if Thread.isMainThread {
            NSWorkspace.shared.activateFileViewerSelecting([url])
        } else {
            DispatchQueue.main.sync {
                NSWorkspace.shared.activateFileViewerSelecting([url])
            }
        }
        return (true, "Revealed \(url.lastPathComponent) in Finder")
    }

    /// Reads text, Markdown, JSON, source code, RTF, or PDF documents safely with credential redaction.
    public func readDocument(path: String, maxChars: Int = 8000) -> (ok: Bool, content: String, summary: String) {
        let expanded = (path as NSString).expandingTildeInPath
        let url = URL(fileURLWithPath: expanded)
        guard FileManager.default.fileExists(atPath: expanded) else {
            return (false, "", "Document not found: \(expanded)")
        }

        let ext = url.pathExtension.lowercased()
        var extracted = ""

        if ext == "pdf" {
            if let pdf = PDFDocument(url: url) {
                var pages: [String] = []
                for idx in 0..<min(pdf.pageCount, 20) {
                    if let txt = pdf.page(at: idx)?.string, !txt.isEmpty {
                        pages.append(txt)
                    }
                }
                extracted = pages.joined(separator: "\n\n")
            }
        } else if ext == "rtf" {
            if let attr = try? NSAttributedString(url: url, options: [.documentType: NSAttributedString.DocumentType.rtf], documentAttributes: nil) {
                extracted = attr.string
            }
        } else {
            extracted = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        }

        guard !extracted.isEmpty else {
            return (false, "", "Could not extract readable text from \(url.lastPathComponent)")
        }

        let sanitized = DiagnosticLogger.sanitize(String(extracted.prefix(maxChars)))
        return (true, sanitized, "Read \(sanitized.count) chars from \(url.lastPathComponent)")
    }

    /// Inspects an unfamiliar macOS application's real Info.plist capabilities (URL schemes, document types, version, running state).
    public func inspectApplicationCapabilities(appName: String) -> (ok: Bool, summary: String) {
        guard let app = ApplicationDiscoveryService.shared.resolveApplication(named: appName) else {
            return (false, "Application '\(appName)' is not installed on this Mac")
        }
        let bundle = Bundle(url: URL(fileURLWithPath: app.path))
        let version = (bundle?.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "unknown"
        let urlTypes = (bundle?.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]) ?? []
        let schemes = urlTypes.flatMap { ($0["CFBundleURLSchemes"] as? [String]) ?? [] }
        let docTypes = (bundle?.object(forInfoDictionaryKey: "CFBundleDocumentTypes") as? [[String: Any]]) ?? []
        let docExts = docTypes.flatMap { ($0["CFBundleTypeExtensions"] as? [String]) ?? [] }.prefix(12)

        let parts = [
            "App: \(app.name) (\(app.bundleIdentifier)) v\(version)",
            "Path: \(app.path)",
            "Running: \(app.isRunning)",
            "URL Schemes: \(schemes.isEmpty ? "none" : schemes.joined(separator: ", "))",
            "Document Types: \(docExts.isEmpty ? "\(docTypes.count) declared UTIs" : docExts.joined(separator: ", "))"
        ]
        return (true, parts.joined(separator: " | "))
    }
}
