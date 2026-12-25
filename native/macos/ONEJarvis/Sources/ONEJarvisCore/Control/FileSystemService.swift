import Foundation
import AppKit
import PDFKit

/// Native macOS file discovery, Finder integration, and document reading service.
/// Supports Spotlight (`mdfind`) + FileManager directory traversal, Finder reveal,
/// and sanitized text/Markdown/JSON/PDF reading. Never deletes files without explicit user confirmation.
public final class FileSystemService: @unchecked Sendable {
    public static let shared = FileSystemService()

    private init() {}

    /// Searches for files by name across user directories (Desktop, Documents, Downloads, and Spotlight fallback).
    public func findFiles(query: String, limit: Int = 15) -> [DiscoveredFileItem] {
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

        // Direct path match first
        let expanded = (clean as NSString).expandingTildeInPath
        if fm.fileExists(atPath: expanded) {
            appendIfValid(URL(fileURLWithPath: expanded))
        }

        // 1. Instant top-level check in Desktop, Documents, Downloads (never starved by deep subfolders!)
        let quickDirs = ["Desktop", "Documents", "Downloads"].map { home.appendingPathComponent($0, isDirectory: true) }
        for dir in quickDirs {
            if let topItems = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isRegularFileKey], options: [.skipsHiddenFiles]) {
                for fileURL in topItems where fileURL.lastPathComponent.lowercased().contains(lower) {
                    appendIfValid(fileURL)
                    if results.count >= limit { break }
                }
            }
        }

        // 2. Bounded subfolder traversal skipping heavy dev caches
        if results.count < limit {
            for dir in quickDirs {
                guard let enumerator = fm.enumerator(
                    at: dir,
                    includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey],
                    options: [.skipsHiddenFiles, .skipsPackageDescendants]
                ) else { continue }
                var scanned = 0
                for case let fileURL as URL in enumerator {
                    let name = fileURL.lastPathComponent
                    if name == "node_modules" || name == ".git" || name == ".build" || name == "DerivedData" {
                        enumerator.skipDescendants()
                        continue
                    }
                    scanned += 1
                    if scanned > 1500 || results.count >= limit { break }
                    if name.lowercased().contains(lower) {
                        appendIfValid(fileURL)
                    }
                }
            }
        }

        // Spotlight (mdfind) fallback for broader macOS search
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

    /// Opens Finder and selects the target file on macOS via LaunchServices (`open -R`) so a real Finder window opens & focuses.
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
        DiagnosticLogger.shared.log("Revealed \(url.lastPathComponent) in Finder", category: "files")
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
}
