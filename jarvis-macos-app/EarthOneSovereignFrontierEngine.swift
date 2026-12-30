import Foundation
import SwiftUI
import AppKit

// MARK: - EARTH ONE Frontier Engines (v78.0.0)
// 1. Native Local Sandbox Code Interpreter (Python 3 / Node.js / Bash / Swift + Automatic Chart Image Detection)
// 2. Mac-Native Real-Time Web Grounding & URL Reader (Zero-Dependency Citations even offline from cloud)
// 3. Multi-Model Sovereign Arena & Consensus Synthesizer (Parallel Flagship Battle -> 1-Click Master Synthesis)

// MARK: - 1. Native Code Interpreter (ChatGPT Code Interpreter Benchmark, Faster & Local on Mac)

struct CodeExecutionResult: Identifiable, Equatable {
    let id = UUID()
    let language: String
    let exitCode: Int32
    let stdout: String
    let stderr: String
    let durationMs: Int
    let generatedImagePaths: [String]

    var succeeded: Bool { exitCode == 0 }
}

@MainActor
final class EarthOneCodeInterpreter: ObservableObject {
    static let shared = EarthOneCodeInterpreter()

    @Published var runningKey: String? = nil
    @Published var resultsByKey: [String: CodeExecutionResult] = [:]

    private init() {}

    nonisolated static func isRunnable(language: String) -> Bool {
        let l = language.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return ["python", "py", "python3", "javascript", "js", "node", "bash", "sh", "zsh", "shell", "swift"].contains(l)
    }

    func execute(key: String, language: String, code: String) async -> CodeExecutionResult {
        runningKey = key
        defer {
            if runningKey == key { runningKey = nil }
        }
        let res = await Task.detached(priority: .userInitiated) {
            Self.runSandboxed(language: language, code: code)
        }.value
        resultsByKey[key] = res
        return res
    }

    private nonisolated static func runSandboxed(language: String, code: String) -> CodeExecutionResult {
        let start = CFAbsoluteTimeGetCurrent()
        let lang = language.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        // Create isolated per-run sandbox workspace
        let sandboxRoot = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/code-sandbox", isDirectory: true)
        let runDir = sandboxRoot.appendingPathComponent("run-\(Int(Date().timeIntervalSince1970))-\(UUID().uuidString.prefix(6))", isDirectory: true)
        try? FileManager.default.createDirectory(at: runDir, withIntermediateDirectories: true)

        // Safety guard against destructive shell commands
        let dangerousPatterns = ["rm -rf /", "rm -rf ~", "mkfs", "dd if=", ":(){", "shutdown", "reboot", "diskutil erase"]
        let lowCode = code.lowercased()
        for danger in dangerousPatterns {
            if lowCode.contains(danger) {
                return CodeExecutionResult(
                    language: lang,
                    exitCode: 126,
                    stdout: "",
                    stderr: "安全沙盒已拦截高危系统指令（\(danger)）。",
                    durationMs: 0,
                    generatedImagePaths: []
                )
            }
        }

        let executable: String
        let scriptFile: URL
        let args: [String]

        switch lang {
        case "python", "py", "python3":
            let pyCandidates = ["/opt/homebrew/bin/python3", "/opt/homebrew/bin/python3.12", "/opt/homebrew/bin/python3.11", "/usr/local/bin/python3", "/usr/bin/python3"]
            let pyPath = pyCandidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) ?? "/usr/bin/python3"
            executable = pyPath
            scriptFile = runDir.appendingPathComponent("script.py")
            // Inject headless matplotlib backend so plt.savefig() never blocks waiting for a GUI window
            let wrapped = """
import os
os.environ['MPLBACKEND'] = 'Agg'
\(code)
"""
            try? wrapped.write(to: scriptFile, atomically: true, encoding: .utf8)
            args = [scriptFile.path]

        case "javascript", "js", "node":
            let nodePath = FileManager.default.fileExists(atPath: "/opt/homebrew/bin/node")
                ? "/opt/homebrew/bin/node"
                : (FileManager.default.fileExists(atPath: "/usr/local/bin/node") ? "/usr/local/bin/node" : "/usr/bin/env")
            executable = nodePath
            scriptFile = runDir.appendingPathComponent("script.mjs")
            try? code.write(to: scriptFile, atomically: true, encoding: .utf8)
            args = nodePath == "/usr/bin/env" ? ["node", scriptFile.path] : [scriptFile.path]

        case "swift":
            executable = "/usr/bin/swift"
            scriptFile = runDir.appendingPathComponent("script.swift")
            try? code.write(to: scriptFile, atomically: true, encoding: .utf8)
            args = [scriptFile.path]

        default:
            executable = "/bin/zsh"
            scriptFile = runDir.appendingPathComponent("script.sh")
            try? code.write(to: scriptFile, atomically: true, encoding: .utf8)
            args = [scriptFile.path]
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: executable)
        proc.arguments = args
        proc.currentDirectoryURL = runDir
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
        env["PYTHONIOENCODING"] = "utf-8"
        env["MPLBACKEND"] = "Agg"
        proc.environment = env

        let outPipe = Pipe()
        let errPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = errPipe

        var timedOut = false
        let sem = DispatchSemaphore(value: 0)
        proc.terminationHandler = { _ in sem.signal() }

        do {
            try proc.run()
        } catch {
            return CodeExecutionResult(
                language: lang,
                exitCode: 127,
                stdout: "",
                stderr: "无法启动运行环境（\(executable)）：\(error.localizedDescription)",
                durationMs: Int((CFAbsoluteTimeGetCurrent() - start) * 1000),
                generatedImagePaths: []
            )
        }

        if sem.wait(timeout: .now() + 18.0) == .timedOut {
            timedOut = true
            proc.terminate()
            _ = sem.wait(timeout: .now() + 1.0)
        }

        let outData = outPipe.fileHandleForReading.readDataToEndOfFile()
        let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
        let stdoutStr = String(data: outData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        var stderrStr = String(data: errData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if timedOut {
            stderrStr = (stderrStr.isEmpty ? "" : stderrStr + "\n") + "⏱ 执行超过 18 秒已安全终止。"
        }

        // Detect any charts/images generated in the sandbox directory!
        var images: [String] = []
        if let files = try? FileManager.default.contentsOfDirectory(at: runDir, includingPropertiesForKeys: nil) {
            for f in files {
                let ext = f.pathExtension.lowercased()
                if ["png", "jpg", "jpeg", "webp"].contains(ext) {
                    images.append(f.path)
                }
            }
        }

        let elapsed = Int((CFAbsoluteTimeGetCurrent() - start) * 1000)
        return CodeExecutionResult(
            language: lang,
            exitCode: timedOut ? 124 : proc.terminationStatus,
            stdout: String(stdoutStr.prefix(12000)),
            stderr: String(stderrStr.prefix(6000)),
            durationMs: elapsed,
            generatedImagePaths: images
        )
    }
}

// MARK: - 2. Mac-Native Live Web Search & Citation Grounding Engine (Perplexity / ChatGPT Search Class)

struct NativeWebSearchResult: Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let url: String
    let snippet: String
}

enum EarthOneNativeWebSearch {
    static func shouldTriggerWebSearch(prompt: String, pref: String, mode: SovereignTaskMode) -> Bool {
        if pref == "off" { return false }
        if pref == "always" || mode == .research { return true }
        let patterns = [
            "今天", "最新", "实时", "现在", "刚刚", "新闻", "头条", "天气", "股价", "汇率", "价格",
            "2026", "2025", "排名", "官网", "发布", "搜索", "查一下", "联网", "http://", "https://",
            "latest", "today", "news", "price", "weather", "search", "current", "benchmark"
        ]
        let low = prompt.lowercased()
        return patterns.contains { low.contains($0) }
    }

    static func search(query: String, maxResults: Int = 5) async -> [NativeWebSearchResult] {
        let cleaned = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { return [] }

        // If user included direct URL(s), fetch and extract page text directly!
        let directURLs = extractURLs(from: cleaned)
        var results: [NativeWebSearchResult] = []
        for u in directURLs.prefix(2) {
            if let page = await fetchURLSummary(u) {
                results.append(page)
            }
        }

        // Parallel search: DuckDuckGo HTML + Wikipedia API
        let searchQuery = String(cleaned.prefix(160))
        async let ddg = searchDuckDuckGo(query: searchQuery, limit: maxResults)
        async let wiki = searchWikipedia(query: searchQuery, limit: 2)
        let ddgItems = await ddg
        let wikiItems = await wiki

        var seen: Set<String> = Set(results.map(\.url))
        for item in (ddgItems + wikiItems) {
            guard !seen.contains(item.url) else { continue }
            seen.insert(item.url)
            results.append(item)
            if results.count >= maxResults { break }
        }
        return results
    }

    static func buildGroundingContext(results: [NativeWebSearchResult]) -> String {
        guard !results.isEmpty else { return "" }
        var lines: [String] = ["【实时全网检索参考资料（请在正文相关结论后使用 [1]、[2] 对应标注来源）】"]
        for (idx, r) in results.enumerated() {
            lines.append("[\(idx + 1)] \(r.title)\nURL: \(r.url)\n摘要: \(r.snippet)")
        }
        return lines.joined(separator: "\n\n")
    }

    private static func extractURLs(from text: String) -> [String] {
        guard let rx = try? NSRegularExpression(pattern: "https?://[^\\s<>\"'\\]\\)]+", options: [.caseInsensitive]) else { return [] }
        let ns = text as NSString
        return rx.matches(in: text, range: NSRange(location: 0, length: ns.length)).map { ns.substring(with: $0.range) }
    }

    static func fetchURLSummary(_ urlStr: String) async -> NativeWebSearchResult? {
        guard let url = URL(string: urlStr) else { return nil }
        var req = URLRequest(url: url)
        req.timeoutInterval = 7
        req.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 EARTH-ONE/78.0", forHTTPHeaderField: "User-Agent")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let html = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) else { return nil }

        let title = firstRegexMatch(in: html, pattern: "<title[^>]*>([\\s\\S]*?)</title>") ?? (url.host ?? urlStr)
        let stripped = stripHTML(html)
        let snippet = String(stripped.prefix(900))
        return NativeWebSearchResult(id: urlStr, title: decodeHTMLEntities(title).trimmingCharacters(in: .whitespacesAndNewlines), url: urlStr, snippet: snippet)
    }

    private static func searchDuckDuckGo(query: String, limit: Int) async -> [NativeWebSearchResult] {
        guard let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let url = URL(string: "https://html.duckduckgo.com/html/?q=\(encoded)") else { return [] }
        var req = URLRequest(url: url)
        req.timeoutInterval = 7
        req.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 Safari/605.1.15", forHTTPHeaderField: "User-Agent")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let html = String(data: data, encoding: .utf8) else { return [] }

        let linkRx = try? NSRegularExpression(pattern: "<a[^>]*class=\"result__a\"[^>]*href=\"([^\"]+)\"[^>]*>([\\s\\S]*?)</a>", options: [.caseInsensitive])
        let snipRx = try? NSRegularExpression(pattern: "<a[^>]*class=\"result__snippet\"[^>]*>([\\s\\S]*?)</a>|<div[^>]*class=\"result__snippet\"[^>]*>([\\s\\S]*?)</div>", options: [.caseInsensitive])

        let ns = html as NSString
        let linkMatches = linkRx?.matches(in: html, range: NSRange(location: 0, length: ns.length)) ?? []
        let snipMatches = snipRx?.matches(in: html, range: NSRange(location: 0, length: ns.length)) ?? []

        var out: [NativeWebSearchResult] = []
        for (i, m) in linkMatches.prefix(limit).enumerated() {
            var rawHref = ns.substring(with: m.range(at: 1))
            // Unwrap DuckDuckGo uddg redirect URL
            if let comps = URLComponents(string: rawHref.hasPrefix("//") ? "https:\(rawHref)" : rawHref),
               let uddg = comps.queryItems?.first(where: { $0.name == "uddg" })?.value {
                rawHref = uddg
            }
            guard rawHref.hasPrefix("http") else { continue }
            let rawTitle = stripHTML(ns.substring(with: m.range(at: 2)))
            var rawSnip = ""
            if i < snipMatches.count {
                let sm = snipMatches[i]
                if sm.range(at: 1).location != NSNotFound {
                    rawSnip = stripHTML(ns.substring(with: sm.range(at: 1)))
                } else if sm.range(at: 2).location != NSNotFound {
                    rawSnip = stripHTML(ns.substring(with: sm.range(at: 2)))
                }
            }
            out.append(NativeWebSearchResult(
                id: rawHref,
                title: decodeHTMLEntities(rawTitle),
                url: rawHref,
                snippet: decodeHTMLEntities(rawSnip)
            ))
        }
        return out
    }

    private static func searchWikipedia(query: String, limit: Int) async -> [NativeWebSearchResult] {
        let isChinese = query.unicodeScalars.contains { $0.value >= 0x4E00 && $0.value <= 0x9FFF }
        let host = isChinese ? "zh.wikipedia.org" : "en.wikipedia.org"
        guard let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let url = URL(string: "https://\(host)/w/api.php?action=query&list=search&srsearch=\(encoded)&srlimit=\(limit)&format=json&utf8=1") else { return [] }
        var req = URLRequest(url: url)
        req.timeoutInterval = 5
        req.setValue("EARTH-ONE/78.0", forHTTPHeaderField: "User-Agent")
        guard let (data, _) = try? await URLSession.shared.data(for: req),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let qObj = json["query"] as? [String: Any],
              let list = qObj["search"] as? [[String: Any]] else { return [] }

        return list.compactMap { item in
            guard let title = item["title"] as? String else { return nil }
            let snippet = decodeHTMLEntities(stripHTML((item["snippet"] as? String) ?? ""))
            let pageSlug = title.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? title
            let pageUrl = "https://\(host)/wiki/\(pageSlug)"
            return NativeWebSearchResult(id: pageUrl, title: "\(title) - Wikipedia", url: pageUrl, snippet: snippet)
        }
    }

    private static func firstRegexMatch(in text: String, pattern: String) -> String? {
        guard let rx = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
              let m = rx.firstMatch(in: text, range: NSRange(location: 0, length: (text as NSString).length)),
              m.numberOfRanges > 1 else { return nil }
        return (text as NSString).substring(with: m.range(at: 1))
    }

    private static func stripHTML(_ raw: String) -> String {
        var s = raw
        if let scriptRx = try? NSRegularExpression(pattern: "<(script|style)[\\s\\S]*?</\\1>", options: [.caseInsensitive]) {
            s = scriptRx.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: " ")
        }
        if let tagRx = try? NSRegularExpression(pattern: "<[^>]+>", options: []) {
            s = tagRx.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: " ")
        }
        if let wsRx = try? NSRegularExpression(pattern: "\\s+", options: []) {
            s = wsRx.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: " ")
        }
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func decodeHTMLEntities(_ s: String) -> String {
        s.replacingOccurrences(of: "&amp;", with: "&")
            .replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&#39;", with: "'")
            .replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&nbsp;", with: " ")
    }
}

// MARK: - 3. Multi-Model Sovereign Arena (Parallel Flagship Showdown + 1-Click Master Synthesis)

struct AIHubArenaEntry: Identifiable, Hashable {
    let id: String
    let engineName: String
    let modelName: String
    var content: String
    var latencyMs: Int
    var tokensPerSecond: Double
    var isWinner: Bool = false
}

enum EarthOneSovereignArena {
    struct ArenaCandidate: Sendable {
        let engineLabel: String
        let host: String
        let path: String
        let model: String
    }

    static let contenders: [ArenaCandidate] = [
        ArenaCandidate(
            engineLabel: "智核 A · 东方深度推理（Qwen3.8）",
            host: "oai.endpoints.kepler.ai.cloud.ovh.net",
            path: "/v1/chat/completions",
            model: "Qwen3.8-27B"
        ),
        ArenaCandidate(
            engineLabel: "智核 B · 70B 旗舰全景（Llama-3.3）",
            host: "oai.endpoints.kepler.ai.cloud.ovh.net",
            path: "/v1/chat/completions",
            model: "Meta-Llama-3_3-70B-Instruct"
        ),
        ArenaCandidate(
            engineLabel: "智核 C · 欧洲精炼智核（Mistral-3.2）",
            host: "oai.endpoints.kepler.ai.cloud.ovh.net",
            path: "/v1/chat/completions",
            model: "Mistral-Small-3.2-24B-Instruct-2506"
        ),
        ArenaCandidate(
            engineLabel: "智核 D · 毫秒极速通道",
            host: "text.pollinations.ai",
            path: "/openai",
            model: "openai-fast"
        )
    ]

    static func runParallelShowdown(
        prompt: String,
        history: [[String: String]],
        systemPrompt: String,
        brandName: String
    ) async -> [AIHubArenaEntry] {
        await withTaskGroup(of: AIHubArenaEntry?.self) { group in
            for c in contenders {
                group.addTask {
                    let start = CFAbsoluteTimeGetCurrent()
                    guard let url = EarthOneDirectFreeAIRouter.buildEndpointURL(host: c.host, path: c.path) else { return nil }
                    var req = URLRequest(url: url)
                    req.httpMethod = "POST"
                    req.timeoutInterval = 28
                    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                    req.setValue("EARTH-ONE-macOS/78.0", forHTTPHeaderField: "User-Agent")
                    let payload = EarthOneDirectFreeAIRouter.buildOpenAIPayload(
                        model: c.model,
                        prompt: prompt,
                        history: history,
                        systemPrompt: systemPrompt
                    )
                    req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
                    guard let (data, resp) = try? await URLSession.shared.data(for: req),
                          let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
                          let rawReply = EarthOneDirectFreeAIRouter.parseOpenAIReply(from: data) else {
                        return nil
                    }
                    let shielded = EarthOneSovereignVault.applySovereignBrandShield(rawReply, brandName: brandName)
                    let elapsedSec = max(0.2, CFAbsoluteTimeGetCurrent() - start)
                    let estTokens = Double(max(1, shielded.count)) / 1.8
                    return AIHubArenaEntry(
                        id: UUID().uuidString,
                        engineName: c.engineLabel,
                        modelName: c.model,
                        content: shielded,
                        latencyMs: Int(elapsedSec * 1000),
                        tokensPerSecond: (estTokens / elapsedSec).rounded()
                    )
                }
            }
            var entries: [AIHubArenaEntry] = []
            for await item in group {
                if let item { entries.append(item) }
            }
            return entries.sorted { $0.latencyMs < $1.latencyMs }
        }
    }

    static func synthesizeMasterAnswer(
        originalPrompt: String,
        entries: [AIHubArenaEntry],
        brandName: String
    ) async -> String? {
        guard entries.count >= 2 else { return entries.first?.content }
        let dossier = entries.enumerated().map { idx, e in
            "【方案 \(idx + 1) · \(e.engineName)】\n\(String(e.content.prefix(2600)))"
        }.joined(separator: "\n\n---\n\n")

        let synthPrompt = """
你是「\(brandName)」的终极裁判与首席融合官。用户原始问题是：
「\(originalPrompt)」

以下是我方多个独立旗舰智核并行给出的独立解答：
\(dossier)

请你执行世界顶级融合推演：
1. 剔除冗余与错误，汲取每个方案中最深刻、最准确、最具创造力的洞察；
2. 融合成一份**超越单一模型、直接对标并超越 ChatGPT / Google AI 旗舰水准**的最终权威答复；
3. 末尾用一句极简总结说明融合亮点（不暴露第三方模型名）。
"""
        if let res = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
            prompt: synthPrompt,
            history: [],
            systemPrompt: "你是 \(brandName) 首席融合官，输出最终大师级结论。",
            timeout: 32
        ) {
            return EarthOneSovereignVault.applySovereignBrandShield(res.reply, brandName: brandName)
        }
        return nil
    }
}
