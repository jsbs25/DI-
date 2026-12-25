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

    /// Surgically patches an existing file inside authorized directories (idempotent; supports exact `target` match,
    /// trimmed single-line fallback, OR 1-based `startLine`/`endLine` line-range replacement for reliable code edits).
    @discardableResult
    public func patchDocument(
        path: String,
        target: String = "",
        replacement: String,
        startLine: Int? = nil,
        endLine: Int? = nil
    ) -> (ok: Bool, changed: Bool, summary: String) {
        let expanded = (path as NSString).expandingTildeInPath
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let tmpRoot = FileManager.default.temporaryDirectory.path
        let allowedRoots = [
            "\(home)/Documents",
            "\(home)/Desktop",
            "\(home)/Downloads",
            "\(home)/.one-jarvis",
            "\(home)/.gemini/antigravity/scratch",
            tmpRoot,
            "/tmp",
            "/private/tmp"
        ]
        guard allowedRoots.contains(where: { expanded.hasPrefix($0) }) else {
            return (false, false, "Blocked patch outside authorized user/workspace directories: \(expanded)")
        }
        guard !MemoryService.containsSensitiveSecret(replacement) else {
            return (false, false, "Blocked patching sensitive credentials into file")
        }
        guard let original = try? String(contentsOfFile: expanded, encoding: .utf8) else {
            return (false, false, "File not readable for patch: \(expanded)")
        }

        var updated: String? = nil

        if let sLine = startLine, sLine >= 1 {
            var lines = original.components(separatedBy: "\n")
            let eLine = max(sLine, endLine ?? sLine)
            guard sLine <= lines.count, eLine <= lines.count else {
                return (false, false, "Line range \(sLine)-\(eLine) out of bounds (file has \(lines.count) lines)")
            }
            let currentSlice = lines[(sLine - 1)...(eLine - 1)].joined(separator: "\n")
            if currentSlice == replacement {
                return (true, false, "Line range \(sLine)-\(eLine) already matches replacement (idempotent)")
            }
            let repLines = replacement.components(separatedBy: "\n")
            lines.replaceSubrange((sLine - 1)...(eLine - 1), with: repLines)
            updated = lines.joined(separator: "\n")
        } else if !target.isEmpty {
            if original.contains(target) {
                updated = original.replacingOccurrences(of: target, with: replacement)
            } else {
                let trimmedTarget = target.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmedTarget.contains("\n") && !trimmedTarget.isEmpty {
                    var lines = original.components(separatedBy: "\n")
                    if let idx = lines.firstIndex(where: { $0.trimmingCharacters(in: .whitespacesAndNewlines) == trimmedTarget }) {
                        let indent = String(lines[idx].prefix(while: { $0 == " " || $0 == "\t" }))
                        let repTrimmed = replacement.trimmingCharacters(in: .whitespacesAndNewlines)
                        lines[idx] = indent + repTrimmed
                        updated = lines.joined(separator: "\n")
                    }
                }
                if updated == nil {
                    if !replacement.isEmpty && original.contains(replacement) {
                        return (true, false, "Patch already applied (idempotent) in \((expanded as NSString).lastPathComponent)")
                    }
                    return (false, false, "Target snippet not found in \((expanded as NSString).lastPathComponent). Use patch_document(path, startLine, endLine, replacement) with line numbers from read_document.")
                }
            }
        } else {
            return (false, false, "patch_document requires either 'target' or 'startLine'")
        }

        guard let finalText = updated else {
            return (false, false, "Unable to compute patched content")
        }
        do {
            try finalText.write(toFile: expanded, atomically: true, encoding: .utf8)
            DiagnosticLogger.shared.log("Patched \((expanded as NSString).lastPathComponent) (\(original.count) -> \(finalText.count) chars)", category: "files")
            return (true, finalText != original, "Patched \((expanded as NSString).lastPathComponent) cleanly (\(original.count) -> \(finalText.count) chars)")
        } catch {
            return (false, false, "Failed to save patched file: \(error.localizedDescription)")
        }
    }

    /// Writes a document safely inside authorized user/workspace directories (refuses system paths).
    @discardableResult
    public func writeDocument(path: String, content: String) -> (ok: Bool, resolvedPath: String, summary: String) {
        let expanded = (path as NSString).expandingTildeInPath
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let tmpRoot = FileManager.default.temporaryDirectory.path
        let allowedRoots = [
            "\(home)/Documents",
            "\(home)/Desktop",
            "\(home)/Downloads",
            "\(home)/.one-jarvis",
            "\(home)/.gemini/antigravity/scratch",
            tmpRoot,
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
