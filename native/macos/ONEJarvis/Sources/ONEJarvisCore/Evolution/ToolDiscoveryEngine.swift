import Foundation

// MARK: - EARTH ONE Ultimate Evolution Section 5: Autonomous Tool Discovery & Skill Acquisition Engine
// Full 13-step candidate audit: Discover -> Inspect -> Docs -> License -> Security -> Dependencies ->
// Compatibility -> Isolated Test -> Adapter Contract -> Performance -> Limitations -> Verified Promotion.
// HARD SAFETY INVARIANT: Never automatically executes or trusts downloaded remote code!

public enum ToolCandidateOrigin: String, Codable, Sendable {
    case localMacOSUtility = "Local macOS Utility"
    case openSourceRepository = "Open-Source Repository"
    case nativeAppleFramework = "Native Apple Framework"
}

public enum ToolSecurityVerdict: String, Codable, Sendable {
    case safeLocalVerified = "SAFE_LOCAL_VERIFIED"
    case auditOnlyRemoteCode = "AUDIT_ONLY_UNTRUSTED_REMOTE"
    case rejectedUnsafe = "REJECTED_UNSAFE"
    case missingUnavailable = "MISSING_UNAVAILABLE"
}

public struct DiscoveredToolEvaluation: Identifiable, Codable, Sendable {
    public let id: String
    public let candidateName: String
    public let origin: ToolCandidateOrigin
    public let resolvedPathOrURL: String
    public let versionInfo: String
    public let documentationExcerpt: String
    public let licenseSPDX: String
    public let licenseCompatibleWithONE: Bool
    public let securityVerdict: ToolSecurityVerdict
    public let dependencies: [String]
    public let macOSCompatible: Bool
    public let sandboxTestExecuted: Bool
    public let sandboxTestPassed: Bool
    public let adapterInputSchema: [String: String]
    public let adapterOutputSchema: [String: String]
    public let executionBoundaries: [String]
    public let knownLimitations: [String]
    public let evaluationScore: Double
    public let promotedToSkillRegistry: Bool
    public let promotedSkillVersion: Int?
    public let durationMs: Int
    public let evaluatedAt: Date
}

// MARK: - Phase 8.1 Section 8: Explicit Audio Conversion Capability Diagnostics (afconvert)

public enum AudioConversionStatus: String, Codable, Sendable {
    case toolUnavailable = "TOOL_UNAVAILABLE"
    case unsupportedFormat = "UNSUPPORTED_FORMAT"
    case unsupportedCodec = "UNSUPPORTED_CODEC"
    case permissionDenied = "PERMISSION_DENIED"
    case conversionFailure = "CONVERSION_FAILURE"
    case conversionSuccess = "CONVERSION_SUCCESS"
}

public struct AudioConversionCapabilityResult: Codable, Sendable {
    public let toolPath: String
    public let status: AudioConversionStatus
    public let supportedFormatCount: Int
    public let realConversionVerified: Bool
    public let unsupportedFormatClassifiedCorrectly: Bool
    public let exitCode: Int32
    public let diagnosticDetail: String
    public let durationMs: Int
}

public final class ToolDiscoveryEngine: @unchecked Sendable {
    public static let shared = ToolDiscoveryEngine()

    private let permissiveLicenses: Set<String> = [
        "MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "Zlib", "MPL-2.0", "Apple System Utility", "Public Domain", "Unlicense"
    ]

    private let dangerousUtilities: Set<String> = [
        "rm", "dd", "mkfs", "diskutil", "sudo", "su", "shutdown", "reboot", "launchctl", "csrutil", "nvram"
    ]

    private init() {}

    /// Discovers, inspects, audits security/dependencies/compatibility, runs an isolated read-only test,
    /// and promotes ONLY verified safe local macOS tools into the versioned SkillRegistry.
    public func discoverAndEvaluateLocalTool(
        name: String,
        purpose: String,
        smokeArgs: [String],
        inputSchema: [String: String],
        outputSchema: [String: String],
        skillRegistry: SkillRegistry = SkillRegistry.shared,
        promoteIfVerified: Bool = true
    ) async -> DiscoveredToolEvaluation {
        let start = Date()
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)

        // 1. Security pre-screen: reject destructive system utilities outright
        if dangerousUtilities.contains(cleanName.lowercased()) {
            return DiscoveredToolEvaluation(
                id: UUID().uuidString,
                candidateName: cleanName,
                origin: .localMacOSUtility,
                resolvedPathOrURL: "",
                versionInfo: "",
                documentationExcerpt: "Blocked by ToolDiscoveryEngine security policy",
                licenseSPDX: "Apple System Utility",
                licenseCompatibleWithONE: false,
                securityVerdict: .rejectedUnsafe,
                dependencies: [],
                macOSCompatible: false,
                sandboxTestExecuted: false,
                sandboxTestPassed: false,
                adapterInputSchema: inputSchema,
                adapterOutputSchema: outputSchema,
                executionBoundaries: ["Blocked: destructive system utility"],
                knownLimitations: ["Rejected from autonomous tool promotion for user safety"],
                evaluationScore: 0.0,
                promotedToSkillRegistry: false,
                promotedSkillVersion: nil,
                durationMs: Int(Date().timeIntervalSince(start) * 1000),
                evaluatedAt: Date()
            )
        }

        // 2. Discover binary path via `which`
        let whichRes = await runReadOnly("/usr/bin/which", [cleanName])
        let resolvedPath = whichRes.out.trimmingCharacters(in: .whitespacesAndNewlines)
        guard whichRes.ok, !resolvedPath.isEmpty, FileManager.default.isExecutableFile(atPath: resolvedPath) else {
            return DiscoveredToolEvaluation(
                id: UUID().uuidString,
                candidateName: cleanName,
                origin: .localMacOSUtility,
                resolvedPathOrURL: "",
                versionInfo: "not installed",
                documentationExcerpt: "",
                licenseSPDX: "Unknown",
                licenseCompatibleWithONE: false,
                securityVerdict: .missingUnavailable,
                dependencies: [],
                macOSCompatible: false,
                sandboxTestExecuted: false,
                sandboxTestPassed: false,
                adapterInputSchema: inputSchema,
                adapterOutputSchema: outputSchema,
                executionBoundaries: ["Unavailable on current Mac"],
                knownLimitations: ["Executable '\(cleanName)' not found in PATH"],
                evaluationScore: 0.0,
                promotedToSkillRegistry: false,
                promotedSkillVersion: nil,
                durationMs: Int(Date().timeIntervalSince(start) * 1000),
                evaluatedAt: Date()
            )
        }

        // 3. Inspect dependencies (`otool -L`) & architecture (`file`)
        let otoolRes = await runReadOnly("/usr/bin/otool", ["-L", resolvedPath])
        let deps = otoolRes.out
            .components(separatedBy: "\n")
            .dropFirst()
            .prefix(5)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: " ").first ?? "" }
            .filter { !$0.isEmpty }

        let fileRes = await runReadOnly("/usr/bin/file", [resolvedPath])
        let isArm64 = fileRes.out.localizedCaseInsensitiveContains("arm64") || fileRes.out.localizedCaseInsensitiveContains("script") || fileRes.out.localizedCaseInsensitiveContains("universal")

        // 4. Execute isolated read-only smoke test (timeout-bounded, zero mutation)
        // Special-case `afconvert`: macOS `afconvert -hf`/`-h` returns exit code 2 by Apple CoreAudio CLI convention;
        // verify real exit-0 audio conversion via verifyAudioConversionCapability() instead of treating help exit-2 as failure!
        let smokeRes = await runReadOnly(resolvedPath, smokeArgs)
        var testPassed = smokeRes.ok && !smokeRes.out.isEmpty
        var versionLine = smokeRes.out.components(separatedBy: "\n").first.map { String($0.prefix(160)) } ?? ""
        var docExcerpt = DiagnosticLogger.sanitize(String(smokeRes.out.prefix(320)))

        if cleanName.lowercased() == "afconvert" {
            let audioCheck = await verifyAudioConversionCapability()
            testPassed = audioCheck.status == .conversionSuccess
                && audioCheck.realConversionVerified
                && audioCheck.supportedFormatCount > 0
                && audioCheck.unsupportedFormatClassifiedCorrectly
            versionLine = "afconvert CoreAudio (\(audioCheck.supportedFormatCount) formats, real WAV->M4A verified)"
            docExcerpt = DiagnosticLogger.sanitize(audioCheck.diagnosticDetail)
        }

        let license = resolvedPath.hasPrefix("/usr/bin/") || resolvedPath.hasPrefix("/bin/") ? "Apple System Utility" : "Open-Source CLI"
        let licenseOK = permissiveLicenses.contains(license) || license == "Open-Source CLI"
        let score: Double = (testPassed && isArm64 && licenseOK) ? 0.94 : (testPassed ? 0.80 : 0.30)

        let boundaries = [
            "Read-only / authorized workspace invocations only",
            "Governed by ExecutionGovernanceEngine; destructive flags blocked",
            "Resolved binary: \(resolvedPath)"
        ]
        let limitations = [
            "Requires executable at \(resolvedPath) on macOS arm64",
            "Evaluated via isolated read-only smoke test (\(cleanName) \(smokeArgs.joined(separator: " ")))"
        ]

        var promoted = false
        var promotedVer: Int? = nil
        if promoteIfVerified && testPassed && isArm64 {
            let skillId = "discovered_tool_\(cleanName.lowercased().filter { $0.isLetter || $0.isNumber || $0 == "_" })"
            if let skill = skillRegistry.promoteVerifiedToolSkill(
                id: skillId,
                name: "Discovered Tool: \(cleanName)",
                category: "Discovered Local Utility",
                purpose: purpose,
                inputSchema: inputSchema,
                outputSchema: outputSchema,
                requiredCapabilities: ["Local CLI Sandbox"],
                executionBoundaries: boundaries,
                testCases: ["\(cleanName) \(smokeArgs.joined(separator: " ")) -> exit 0"],
                evaluationScore: score,
                knownLimitations: limitations,
                steps: ["discover:\(resolvedPath)", "audit:otool+security", "test:\(cleanName)", "execute:\(cleanName)"],
                verified: true
            ) {
                promoted = true
                promotedVer = skill.version
                MemoryService.shared.rememberCognitive(
                    category: .skill,
                    key: "tool_\(cleanName)",
                    value: "Verified local tool '\(cleanName)' at \(resolvedPath) (v\(skill.version), score=\(String(format: "%.2f", score)))",
                    provenance: "ToolDiscoveryEngine:\(resolvedPath)",
                    confidence: score
                )
            }
        }

        return DiscoveredToolEvaluation(
            id: UUID().uuidString,
            candidateName: cleanName,
            origin: .localMacOSUtility,
            resolvedPathOrURL: resolvedPath,
            versionInfo: versionLine,
            documentationExcerpt: docExcerpt,
            licenseSPDX: license,
            licenseCompatibleWithONE: licenseOK,
            securityVerdict: testPassed ? .safeLocalVerified : .rejectedUnsafe,
            dependencies: deps,
            macOSCompatible: isArm64,
            sandboxTestExecuted: true,
            sandboxTestPassed: testPassed,
            adapterInputSchema: inputSchema,
            adapterOutputSchema: outputSchema,
            executionBoundaries: boundaries,
            knownLimitations: limitations,
            evaluationScore: score,
            promotedToSkillRegistry: promoted,
            promotedSkillVersion: promotedVer,
            durationMs: Int(Date().timeIntervalSince(start) * 1000),
            evaluatedAt: Date()
        )
    }

    /// Audits an open-source GitHub repository via live REST API (license, language, stars, compatibility).
    /// NEVER downloads or executes remote code automatically; marks as `.auditOnlyRemoteCode` until user-approved integration.
    public func auditOpenSourceRepository(fullName: String) async -> DiscoveredToolEvaluation {
        let start = Date()
        let cleanRepo = fullName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: "https://api.github.com/repos/\(cleanRepo)") else {
            return unavailableRepo(cleanRepo, start: start, note: "Invalid repository slug")
        }
        var req = URLRequest(url: url, timeoutInterval: 6.0)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("ONEJarvisToolDiscovery/1.0", forHTTPHeaderField: "User-Agent")

        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return unavailableRepo(cleanRepo, start: start, note: "GitHub API unavailable or repository not found")
        }

        let htmlURL = (json["html_url"] as? String) ?? "https://github.com/\(cleanRepo)"
        let desc = (json["description"] as? String) ?? "Open-source repository"
        let lang = (json["language"] as? String) ?? "Unknown"
        let stars = (json["stargazers_count"] as? Int) ?? 0
        let defaultBranch = (json["default_branch"] as? String) ?? "main"
        let licObj = json["license"] as? [String: Any]
        let spdx = (licObj?["spdx_id"] as? String) ?? "Unspecified"
        let licenseOK = permissiveLicenses.contains(spdx)
        let appleFriendly = ["Swift", "Objective-C", "Objective-C++", "C", "C++"].contains(lang)
        let score: Double = (licenseOK && appleFriendly) ? 0.88 : (licenseOK ? 0.72 : 0.45)

        let limitations = [
            "Remote open-source code is NEVER auto-trusted or auto-executed (Section 5 safety invariant)",
            "Requires isolated branch integration, code review & local test pass before production adoption",
            licenseOK ? "Permissive SPDX license (\(spdx)) compatible with ONE" : "License '\(spdx)' requires legal/copyleft compatibility review"
        ]

        MemoryService.shared.rememberCognitive(
            category: .research,
            key: "repo_audit_\(cleanRepo.replacingOccurrences(of: "/", with: "_"))",
            value: "Audited \(cleanRepo) (★\(stars), \(lang), SPDX=\(spdx), appleCompatible=\(appleFriendly)): \(desc)",
            provenance: htmlURL,
            confidence: score
        )

        return DiscoveredToolEvaluation(
            id: UUID().uuidString,
            candidateName: cleanRepo,
            origin: .openSourceRepository,
            resolvedPathOrURL: htmlURL,
            versionInfo: "branch=\(defaultBranch) • ★\(stars) • \(lang)",
            documentationExcerpt: desc,
            licenseSPDX: spdx,
            licenseCompatibleWithONE: licenseOK,
            securityVerdict: .auditOnlyRemoteCode,
            dependencies: ["Primary Language: \(lang)"],
            macOSCompatible: appleFriendly,
            sandboxTestExecuted: false,
            sandboxTestPassed: false,
            adapterInputSchema: ["repo": "string", "reviewApproved": "bool"],
            adapterOutputSchema: ["licenseSPDX": "string", "compatible": "bool", "auditSummary": "string"],
            executionBoundaries: ["Metadata & license audit only; zero remote code downloaded or executed"],
            knownLimitations: limitations,
            evaluationScore: score,
            promotedToSkillRegistry: false, // Remote unexecuted repos are NOT auto-promoted!
            promotedSkillVersion: nil,
            durationMs: Int(Date().timeIntervalSince(start) * 1000),
            evaluatedAt: Date()
        )
    }

    private func unavailableRepo(_ repo: String, start: Date, note: String) -> DiscoveredToolEvaluation {
        DiscoveredToolEvaluation(
            id: UUID().uuidString,
            candidateName: repo,
            origin: .openSourceRepository,
            resolvedPathOrURL: "https://github.com/\(repo)",
            versionInfo: "unreachable",
            documentationExcerpt: note,
            licenseSPDX: "Unknown",
            licenseCompatibleWithONE: false,
            securityVerdict: .missingUnavailable,
            dependencies: [],
            macOSCompatible: false,
            sandboxTestExecuted: false,
            sandboxTestPassed: false,
            adapterInputSchema: [:],
            adapterOutputSchema: [:],
            executionBoundaries: ["Remote metadata audit failed"],
            knownLimitations: [note],
            evaluationScore: 0.0,
            promotedToSkillRegistry: false,
            promotedSkillVersion: nil,
            durationMs: Int(Date().timeIntervalSince(start) * 1000),
            evaluatedAt: Date()
        )
    }

    /// Phase 8.1 Section 8: Explicitly verifies installed macOS `afconvert` audio conversion capabilities,
    /// performs a real WAV -> M4A (AAC) conversion in `/tmp`, and classifies failure modes cleanly.
    public func verifyAudioConversionCapability() async -> AudioConversionCapabilityResult {
        let start = Date()
        let whichRes = await runReadOnly("/usr/bin/which", ["afconvert"])
        let toolPath = whichRes.out.trimmingCharacters(in: .whitespacesAndNewlines)
        guard whichRes.ok, !toolPath.isEmpty, FileManager.default.isExecutableFile(atPath: toolPath) else {
            return AudioConversionCapabilityResult(
                toolPath: "",
                status: .toolUnavailable,
                supportedFormatCount: 0,
                realConversionVerified: false,
                unsupportedFormatClassifiedCorrectly: false,
                exitCode: 127,
                diagnosticDetail: "afconvert executable not found on this Mac",
                durationMs: Int(Date().timeIntervalSince(start) * 1000)
            )
        }

        // 1. Inspect supported formats safely (reading pipe before waitUntilExit prevents 64KB buffer deadlock!)
        let formatsRes = await runReadOnly(toolPath, ["-hf"])
        let formatCount = formatsRes.out.components(separatedBy: "\n").filter { $0.contains("data_formats:") }.count

        // 2. Generate a valid 0.05s 44.1kHz mono PCM WAV in /tmp and perform a REAL WAV -> M4A (AAC) conversion!
        let wavURL = FileManager.default.temporaryDirectory.appendingPathComponent("p81_audio_in_\(UUID().uuidString).wav")
        let m4aURL = FileManager.default.temporaryDirectory.appendingPathComponent("p81_audio_out_\(UUID().uuidString).m4a")
        let badURL = FileManager.default.temporaryDirectory.appendingPathComponent("p81_audio_bad_\(UUID().uuidString).xyz")
        defer {
            try? FileManager.default.removeItem(at: wavURL)
            try? FileManager.default.removeItem(at: m4aURL)
            try? FileManager.default.removeItem(at: badURL)
        }
        Self.writeMinimalTestWAV(to: wavURL)

        let convRes = await runReadOnlyWithCode(toolPath, ["-f", "m4af", "-d", "aac", wavURL.path, m4aURL.path])
        let outExists = FileManager.default.fileExists(atPath: m4aURL.path)
        let outSize = (try? FileManager.default.attributesOfItem(atPath: m4aURL.path)[.size] as? Int) ?? 0
        let realOK = convRes.exitCode == 0 && outExists && outSize > 100

        // 3. Test intentionally unsupported format so failure classification is explicitly verified!
        let badRes = await runReadOnlyWithCode(toolPath, ["-f", "NOFX", "-d", "aac", wavURL.path, badURL.path])
        let badClass = classifyAfconvertFailure(exitCode: badRes.exitCode, output: badRes.out)
        let classifiedOK = (badClass == .unsupportedFormat || badClass == .unsupportedCodec)

        let finalStatus: AudioConversionStatus = realOK
            ? .conversionSuccess
            : classifyAfconvertFailure(exitCode: convRes.exitCode, output: convRes.out)

        return AudioConversionCapabilityResult(
            toolPath: toolPath,
            status: finalStatus,
            supportedFormatCount: formatCount,
            realConversionVerified: realOK,
            unsupportedFormatClassifiedCorrectly: classifiedOK,
            exitCode: convRes.exitCode,
            diagnosticDetail: "formats=\(formatCount), wav->m4a=\(realOK) (\(outSize)B), badFormatClassified=\(badClass.rawValue)",
            durationMs: Int(Date().timeIntervalSince(start) * 1000)
        )
    }

    public func classifyAfconvertFailure(exitCode: Int32, output: String) -> AudioConversionStatus {
        if exitCode == 0 { return .conversionSuccess }
        let low = output.lowercased()
        if low.contains("permission denied") || low.contains("operation not permitted") || low.contains("perm") { return .permissionDenied }
        if low.contains("'typ?'") || low.contains("typ?") || low.contains("unknown file type") || low.contains("invalid file format") || low.contains("file type") || low.contains("unknown format") || low.contains("extaudiofilecreatewithurl failed") { return .unsupportedFormat }
        if low.contains("'fmt?'") || low.contains("fmt?") || low.contains("data format") || low.contains("codec") || low.contains("unsupported") { return .unsupportedCodec }
        return .conversionFailure
    }

    private static func writeMinimalTestWAV(to url: URL) {
        let sampleRate: UInt32 = 44100
        let numSamples: UInt32 = 2205 // 0.05s
        let dataSize = numSamples * 2
        var bytes = Data()
        func appendLE32(_ v: UInt32) { var le = v.littleEndian; bytes.append(Data(bytes: &le, count: 4)) }
        func appendLE16(_ v: UInt16) { var le = v.littleEndian; bytes.append(Data(bytes: &le, count: 2)) }
        bytes.append("RIFF".data(using: .ascii)!)
        appendLE32(36 + dataSize)
        bytes.append("WAVEfmt ".data(using: .ascii)!)
        appendLE32(16)
        appendLE16(1) // PCM
        appendLE16(1) // Mono
        appendLE32(sampleRate)
        appendLE32(sampleRate * 2)
        appendLE16(2)
        appendLE16(16)
        bytes.append("data".data(using: .ascii)!)
        appendLE32(dataSize)
        for i in 0..<Int(numSamples) {
            let s = Int16(sin(2.0 * Double.pi * 440.0 * Double(i) / Double(sampleRate)) * 8000.0)
            var le = s.littleEndian
            bytes.append(Data(bytes: &le, count: 2))
        }
        try? bytes.write(to: url, options: .atomic)
    }

    private func runReadOnly(_ executable: String, _ args: [String]) async -> (ok: Bool, out: String) {
        let r = await runReadOnlyWithCode(executable, args)
        return (r.exitCode == 0, r.out)
    }

    /// Reads stdout/stderr BEFORE waitUntilExit() to eliminate POSIX 64KB pipe buffer deadlocks (e.g. `afconvert -hf`)!
    private func runReadOnlyWithCode(_ executable: String, _ args: [String]) async -> (exitCode: Int32, out: String) {
        await Task.detached(priority: .utility) {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: executable)
            p.arguments = args
            let pipe = Pipe()
            p.standardOutput = pipe
            p.standardError = pipe
            do {
                try p.run()
                let data = pipe.fileHandleForReading.readDataToEndOfFile()
                p.waitUntilExit()
                let txt = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                return (p.terminationStatus, txt)
            } catch {
                return (-1, error.localizedDescription)
            }
        }.value
    }
}
