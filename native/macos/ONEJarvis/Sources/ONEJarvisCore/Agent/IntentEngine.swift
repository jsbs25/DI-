import Foundation

/// Natural-language intent engine supporting English and Chinese objectives,
/// incomplete-utterance gating (so consequential side effects never fire prematurely),
/// and mid-task correction detection ("actually...", "change it to...", "不对，改成...").
public final class IntentEngine: Sendable {
    public static let shared = IntentEngine()

    private init() {}

    public func parse(_ raw: String) -> ParsedIntent {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = trimmed.lowercased()

        // 0. Guard against incomplete spoken fragments (Chinese, English & Arabic) before consequential execution
        let incompleteTrailing: Set<String> = [
            "打开", "帮我", "我想", "我要", "去", "在", "帮我找", "帮我搜",
            "帮我打开", "请帮我", "我想看",
            "open", "find", "play", "search", "please", "can you", "could you",
            "please open", "open the", "find the", "search for",
            "افتح", "أريد", "من فضلك", "ابحث", "شغّل", "شغل", "يا جارفيس", "جارفيس",
            "hey jarvis", "jarvis", "贾维斯"
        ]
        if trimmed.count < 3 || incompleteTrailing.contains(lower) || lower.hasSuffix("...") || lower.hasSuffix("…") {
            return ParsedIntent(
                rawText: trimmed,
                category: .conversational,
                isSufficientlyComplete: false,
                isConsequential: false,
                summary: "Waiting for complete user objective"
            )
        }

        // Detect live user corrections (English, Chinese & Arabic)
        let correctionPrefixes = [
            "actually ", "no, ", "instead ", "change it to ", "switch to ", "wait, ",
            "不对", "改成", "换成", "别", "改为", "等一下",
            "لا،", "لا ", "بدلاً من", "بدلا من", "غيرها إلى", "انتظر"
        ]
        let isCorrection = correctionPrefixes.contains(where: { lower.hasPrefix($0) })

        let preferredBrowser: String = {
            if lower.contains("chrome") || lower.contains("谷歌浏览器") || lower.contains("كروم") { return "Google Chrome" }
            if lower.contains("safari") || lower.contains("苹果浏览器") || lower.contains("سفاري") { return "Safari" }
            return BrowserControlService.shared.preferredBrowser()
        }()

        // 1. Document read & summarize intent (ZH / EN / AR / Mixed)
        let isDocSummary = (lower.contains("summarize") || lower.contains("summary") || lower.contains("总结") || lower.contains("概括") || lower.contains("读一下") || lower.contains("لخص") || lower.contains("ملخص") || lower.contains("اقرأ")) &&
            (lower.contains("file") || lower.contains("doc") || lower.contains("document") || lower.contains("pdf") || lower.contains(".md") || lower.contains(".txt") || lower.contains("文件") || lower.contains("文档") || lower.contains("ملف") || lower.contains("مستند"))
        if isDocSummary {
            let extracted = extractPathOrQuery(from: trimmed)
            return ParsedIntent(
                rawText: trimmed,
                category: .documentSummary,
                isSufficientlyComplete: true,
                isConsequential: false,
                isCorrection: isCorrection,
                preferredBrowser: preferredBrowser,
                filePathOrQuery: extracted,
                summary: "Locate, read, and summarize document '\(extracted)'"
            )
        }

        // 2. Finder file search / reveal intent (requires actual file-finding verb, not compound multi-app request)
        let isCompoundMultiStep = lower.contains(" and then ") || lower.contains(" then ") || lower.contains("然后") || lower.contains("并且") || lower.contains(" ثم ") || lower.contains(" وبعدها ")
        let hasFileSearchVerb = lower.contains("find") || lower.contains("search") || lower.contains("locate") || lower.contains("file") || lower.contains("找") || lower.contains("查") || lower.contains("文件") || lower.contains("ابحث") || lower.contains("ملف")
        let isFinderSearch = !isCompoundMultiStep && hasFileSearchVerb && (lower.contains("finder") || lower.contains("访达") || lower.contains("find file") || lower.contains("find a file") || lower.contains("找文件") || lower.contains("查找文件") || lower.contains("فايندر"))
        if isFinderSearch {
            let extracted = extractPathOrQuery(from: trimmed)
            return ParsedIntent(
                rawText: trimmed,
                category: .finderFileSearch,
                isSufficientlyComplete: true,
                isConsequential: true,
                isCorrection: isCorrection,
                preferredBrowser: preferredBrowser,
                targetApp: "Finder",
                filePathOrQuery: extracted,
                summary: "Find '\(extracted)' and reveal it in Finder"
            )
        }

        // 3. YouTube 8K / Media regression intent (ZH / EN / AR)
        let isYouTube = lower.contains("youtube") || lower.contains("油管") || lower.contains("يوتيوب") || lower.contains("8k") || lower.contains("4k")
        let hasMediaVerb = lower.contains("video") || lower.contains("watch") || lower.contains("play") || lower.contains("find") ||
            lower.contains("视频") || lower.contains("看") || lower.contains("播") || lower.contains("搜") || lower.contains("fullscreen") || lower.contains("全屏") ||
            lower.contains("فيديو") || lower.contains("شغل") || lower.contains("شغّل") || lower.contains("شاهد") || lower.contains("ملء الشاشة")

        if isYouTube && hasMediaVerb {
            let wantFS = lower.contains("fullscreen") || lower.contains("full screen") || lower.contains("全屏")
            var index = 1
            let ordinals: [(String, Int)] = [
                ("second", 2), ("2nd", 2), ("第二个", 2), ("第2个", 2), ("第二", 2),
                ("third", 3), ("3rd", 3), ("第三个", 3), ("第3个", 3), ("第三", 3),
                ("fourth", 4), ("4th", 4), ("第四个", 4), ("第4个", 4),
                ("fifth", 5), ("5th", 5), ("第五个", 5), ("第5个", 5)
            ]
            for (tok, idx) in ordinals where lower.contains(tok) {
                index = idx
                break
            }

            let query: String
            if lower.contains("8k") {
                query = "8K HDR video"
            } else if lower.contains("4k") {
                query = "4K HDR video"
            } else {
                var q = trimmed
                let noise = [
                    "find", "search", "play", "watch", "open", "on youtube", "youtube", "fullscreen", "full screen", "and", "a", "an", "the", "video", "it",
                    "我想在", "我要在", "帮我在", "在", "打开", "油管", "搜索", "搜一下", "看", "播放", "全屏", "视频", "第一个", "第二个", "第三个"
                ]
                for n in noise {
                    q = q.replacingOccurrences(of: n, with: " ", options: .caseInsensitive)
                }
                q = q.components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ")
                query = q.isEmpty ? "8K HDR video" : q
            }

            return ParsedIntent(
                rawText: trimmed,
                category: .youtubeMedia,
                isSufficientlyComplete: true,
                isConsequential: true,
                isCorrection: isCorrection,
                preferredBrowser: preferredBrowser,
                targetApp: preferredBrowser,
                searchQuery: query,
                videoIndex: index,
                wantFullscreen: wantFS,
                targetURL: "https://www.youtube.com",
                summary: "Search YouTube for '\(query)', select video #\(index)\(wantFS ? " in fullscreen" : "")"
            )
        }

        // 4. Direct URL navigation
        if let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue),
           let match = detector.firstMatch(in: trimmed, range: NSRange(location: 0, length: (trimmed as NSString).length)),
           let url = match.url {
            return ParsedIntent(
                rawText: trimmed,
                category: .webNavigation,
                isSufficientlyComplete: true,
                isConsequential: true,
                isCorrection: isCorrection,
                preferredBrowser: preferredBrowser,
                targetApp: preferredBrowser,
                targetURL: url.absoluteString,
                summary: "Open \(url.absoluteString) in \(preferredBrowser)"
            )
        }

        // 5. Browser information search
        let isWebSearch = lower.hasPrefix("search for ") || lower.hasPrefix("search ") || lower.hasPrefix("google ") ||
            lower.hasPrefix("搜索") || lower.hasPrefix("查一下") || lower.contains("in a browser") || lower.contains("in safari") || lower.contains("in chrome")
        if isWebSearch {
            var q = trimmed
            for strip in ["search for ", "search ", "google ", "in a browser", "in safari", "in chrome", "搜索", "查一下", "在浏览器搜"] {
                q = q.replacingOccurrences(of: strip, with: "", options: .caseInsensitive)
            }
            q = q.trimmingCharacters(in: CharacterSet(charactersIn: " .。!！,，?"))
            if !q.isEmpty {
                return ParsedIntent(
                    rawText: trimmed,
                    category: .browserSearch,
                    isSufficientlyComplete: true,
                    isConsequential: true,
                    isCorrection: isCorrection,
                    preferredBrowser: preferredBrowser,
                    targetApp: preferredBrowser,
                    searchQuery: q,
                    summary: "Search '\(q)' in \(preferredBrowser)"
                )
            }
        }

        // 6. Screen observation intent
        if lower.contains("observe") || lower.contains("observe my") || lower.contains("观察屏幕") || lower.contains("看屏幕") {
            return ParsedIntent(
                rawText: trimmed,
                category: .screenObservation,
                isSufficientlyComplete: true,
                isConsequential: false,
                isCorrection: isCorrection,
                summary: "Observe current Mac display and Accessibility state"
            )
        }

        // 7. Diagnostics intent
        if lower.contains("diagnostics") || lower.contains("run mac diagnostics") || lower.contains("系统诊断") {
            return ParsedIntent(
                rawText: trimmed,
                category: .systemDiagnostics,
                isSufficientlyComplete: true,
                isConsequential: false,
                isCorrection: isCorrection,
                summary: "Audit installed Mac apps, permissions, and Gateway health"
            )
        }

        // 8. Simple single-application launch (only if NOT a multi-step compound request)
        let isCompound = lower.contains(" and ") || lower.contains(" then ") || lower.contains("然后") || lower.contains("并且") || lower.contains("再") || lower.contains("发消息") || lower.contains("发微信") || lower.contains("给我") && lower.contains("发") || lower.contains("帮我") && lower.contains("发")
        if !isCompound {
            // Strip natural polite prefixes (ZH / EN / AR) so "帮我打开微信", "请帮我打开Safari", "把微信打开" all resolve cleanly!
            var normalizedOpen = trimmed
            let politePrefixes = [
                "请你帮我", "请帮我", "麻烦帮我", "麻烦你帮我", "帮我把", "给我把", "请你把", "请把",
                "帮我", "给我", "请你", "麻烦你", "麻烦", "帮忙", "请", "把",
                "can you please ", "could you please ", "please help me ", "help me ",
                "can you ", "could you ", "please ", "من فضلك "
            ]
            var strippedMore = true
            while strippedMore {
                strippedMore = false
                let curLow = normalizedOpen.lowercased()
                for p in politePrefixes {
                    if curLow.hasPrefix(p) {
                        normalizedOpen = String(normalizedOpen.dropFirst(p.count)).trimmingCharacters(in: CharacterSet(charactersIn: " ，,。!！:："))
                        strippedMore = true
                        break
                    }
                }
            }
            let normLow = normalizedOpen.lowercased()
            let openPrefixes = ["open ", "launch ", "switch to ", "打开一下", "启动一下", "打开", "启动", "切换到", "افتح "]
            for prefix in openPrefixes {
                if normLow.hasPrefix(prefix) {
                    let candidate = String(normalizedOpen.dropFirst(prefix.count))
                        .trimmingCharacters(in: CharacterSet(charactersIn: " .。!！,，一下"))
                    if !candidate.isEmpty && candidate.count <= 24 {
                        return ParsedIntent(
                            rawText: trimmed,
                            category: .openApplication,
                            isSufficientlyComplete: true,
                            isConsequential: true,
                            isCorrection: isCorrection,
                            preferredBrowser: preferredBrowser,
                            targetApp: candidate,
                            summary: "Launch or activate \(candidate) and verify window"
                        )
                    }
                }
            }
            // Handle "微信打开" / "把微信打开" (after "把" was stripped -> "微信打开")
            for suffix in ["打开", "启动", "打开一下", "启动一下"] {
                if normLow.hasSuffix(suffix) && normalizedOpen.count > suffix.count {
                    let candidate = String(normalizedOpen.dropLast(suffix.count))
                        .trimmingCharacters(in: CharacterSet(charactersIn: " .。!！,，"))
                    if !candidate.isEmpty && candidate.count <= 24 {
                        return ParsedIntent(
                            rawText: trimmed,
                            category: .openApplication,
                            isSufficientlyComplete: true,
                            isConsequential: true,
                            isCorrection: isCorrection,
                            preferredBrowser: preferredBrowser,
                            targetApp: candidate,
                            summary: "Launch or activate \(candidate) and verify window"
                        )
                    }
                }
            }
        }

        // 9. Everything else -> Dynamic OBSERVE -> UNDERSTAND -> PLAN -> ACT -> VERIFY -> ADAPT Autonomous Loop!
        return ParsedIntent(
            rawText: trimmed,
            category: .multiStepAutonomous,
            isSufficientlyComplete: true,
            isConsequential: true,
            isCorrection: isCorrection,
            preferredBrowser: preferredBrowser,
            summary: "Dynamic autonomous Mac workflow: \(trimmed)"
        )
    }

    private func extractPathOrQuery(from raw: String) -> String {
        // Prefer explicit absolute or tilde path if present
        if let range = raw.range(of: "(?:~|/)[A-Za-z0-9_./\\-\\u{4e00}-\\u{9fff}]+", options: .regularExpression) {
            return String(raw[range])
        }
        // Prefer quoted filename if present
        if let range = raw.range(of: "[\"“'「]([^\"”'」]+)[\"”'」]", options: .regularExpression) {
            return String(raw[range]).trimmingCharacters(in: CharacterSet(charactersIn: "\"“”'「」"))
        }
        var cleaned = raw
        let noise = [
            "find a file in finder", "find file in finder", "in finder", "find file", "find a file",
            "read and summarize", "summarize document", "summarize file", "summarize", "read", "document", "file",
            "在访达找", "查找文件", "找文件", "读取并总结", "总结文档", "总结文件", "文档", "文件", "named", "called"
        ]
        for n in noise {
            cleaned = cleaned.replacingOccurrences(of: n, with: " ", options: .caseInsensitive)
        }
        return cleaned.components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ")
    }
}
