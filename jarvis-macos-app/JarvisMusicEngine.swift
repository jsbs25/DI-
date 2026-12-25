import Foundation
import SwiftUI
import AppKit
import AVFoundation
import ONEJarvisCore

// MARK: - EARTH ONE v86.0.0 J.A.R.V.I.S. Universal Music Engine (100% Pure Native Swift / AVFoundation / Zero WebKit)

enum JarvisMusicSource: String, Codable, Sendable {
    case appleMusic = "Apple Music"
    case spotify = "Spotify"
    case netease = "网易云音乐"
    case qqMusic = "QQ 音乐"
    case earthOneAudio = "EARTH ONE 音频"
    case systemMedia = "系统媒体"

    var appName: String? {
        switch self {
        case .appleMusic: return "Music"
        case .spotify: return "Spotify"
        case .netease: return "NeteaseMusic"
        case .qqMusic: return "QQMusic"
        case .earthOneAudio, .systemMedia: return nil
        }
    }

    var badgeIcon: String {
        switch self {
        case .appleMusic: return "music.note"
        case .spotify: return "waveform.circle.fill"
        case .netease: return "opticaldisc"
        case .qqMusic: return "music.quarternote.3"
        case .earthOneAudio: return "sparkles"
        case .systemMedia: return "speaker.wave.2.fill"
        }
    }
}

enum JarvisMusicRepeatMode: String, Codable, Sendable, CaseIterable {
    case off = "顺序播放"
    case all = "列表循环"
    case one = "单曲循环"

    var iconName: String {
        switch self {
        case .off: return "repeat"
        case .all: return "repeat"
        case .one: return "repeat.1"
        }
    }

    func nextMode() -> JarvisMusicRepeatMode {
        switch self {
        case .off: return .all
        case .all: return .one
        case .one: return .off
        }
    }
}

struct JarvisMusicTrack: Identifiable, Codable, Equatable, Sendable {
    let id: String
    let title: String
    let artist: String
    let album: String
    let previewURL: String?
    let storeURL: String?
    let artworkURL: String?
    let source: JarvisMusicSource

    var displaySubtitle: String {
        if !artist.isEmpty && !album.isEmpty {
            return "\(artist) · \(album)"
        }
        return artist.isEmpty ? source.rawValue : artist
    }
}

enum JarvisMusicIntent: Equatable, Sendable {
    case playQuery(query: String, preferredSource: JarvisMusicSource?)
    case playResume(preferredSource: JarvisMusicSource?)
    case pause
    case nextTrack
    case previousTrack
    case volumeSet(Int)
    case volumeDelta(Int)
    case setRepeatMode(JarvisMusicRepeatMode)
    case toggleShuffle(Bool)
    case nowPlaying
    case openApp(JarvisMusicSource)
}

// MARK: - Natural Language Music Intent Parser (Chinese + English)

enum JarvisMusicIntentParser {
    private static let moodKeywordMap: [(triggers: [String], expandedQuery: String)] = [
        (["轻音乐", "纯音乐", "背景音乐", "bgm"], "轻音乐 钢琴 纯音乐"),
        (["舒缓", "放松", "助眠", "安静", "冥想", "治愈"], "relaxing piano ambient sleep"),
        (["爵士", "jazz"], "jazz lounge instrumental"),
        (["古典", "交响", "肖邦", "贝多芬", "莫扎特"], "classical piano chopin"),
        (["钢琴", "钢琴曲"], "piano instrumental solo"),
        (["学习", "专注", "工作", "写代码", "lofi", "lo-fi"], "lofi chill beats study"),
        (["摇滚", "rock"], "classic rock hits"),
        (["民谣", "吉他"], "acoustic folk guitar"),
        (["古风", "国风", "中国风"], "中国风 古风 音乐"),
        (["粤语", "港乐"], "经典粤语 港乐"),
        (["英文歌", "欧美"], "top english pop songs")
    ]

    static func expandMoodQueryIfNeeded(_ raw: String) -> String {
        let lower = raw.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        for entry in moodKeywordMap {
            if entry.triggers.contains(where: { lower == $0 || (lower.count <= 6 && lower.contains($0)) }) {
                return entry.expandedQuery
            }
        }
        return raw.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func parse(_ rawInput: String) -> JarvisMusicIntent? {
        let trimmed = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 96 else { return nil }
        let lower = trimmed.lowercased()

        // Guard: never hijack coding/debugging/explanatory questions about music
        let nonActionGuards = ["为什么", "为何", "怎么写", "原理", "代码", "报错", "修复", "架构", "设计", "升级", "审查"]
        if nonActionGuards.contains(where: { lower.contains($0) }) {
            return nil
        }

        let preferredSource = detectPreferredSource(lower)

        // 1. Now Playing query
        let nowPlayingPatterns = ["现在放的什么歌", "现在放什么歌", "正在放什么歌", "这首歌叫什么", "当前播放的歌", "现在播的什么歌", "what song is playing", "now playing"]
        if nowPlayingPatterns.contains(where: { lower.contains($0) }) {
            return .nowPlaying
        }

        // 2. Repeat & Shuffle modes
        if lower.contains("单曲循环") || lower.contains("repeat one") {
            return .setRepeatMode(.one)
        }
        if lower.contains("列表循环") || lower.contains("循环播放") || lower.contains("repeat all") {
            return .setRepeatMode(.all)
        }
        if lower.contains("关闭循环") || lower.contains("取消循环") || lower.contains("顺序播放") {
            return .setRepeatMode(.off)
        }
        if lower.contains("随机播放") || lower.contains("shuffle") {
            let enable = !lower.contains("关闭") && !lower.contains("取消")
            return .toggleShuffle(enable)
        }

        // 3. Music-specific volume control
        if lower.contains("音乐") || lower.contains("歌曲") || lower.contains("bgm") {
            if let pct = extractPercent(from: lower), (lower.contains("音量") || lower.contains("声音")) {
                return .volumeSet(max(0, min(100, pct)))
            }
            if lower.contains("小一点") || lower.contains("调低") || lower.contains("调小") || lower.contains("轻一点") {
                return .volumeDelta(-20)
            }
            if lower.contains("大一点") || lower.contains("调高") || lower.contains("调大") || lower.contains("响一点") {
                return .volumeDelta(20)
            }
        }

        // 4. Pause / Stop music
        if lower == "暂停音乐" || lower == "停止音乐" || lower == "关掉音乐" || lower == "关闭音乐"
            || lower.contains("暂停音乐") || lower.contains("停止播放音乐") || lower.contains("音乐暂停")
            || lower.contains("别放歌") || lower.contains("关了音乐") || lower == "pause music" {
            return .pause
        }

        // 5. Next / Previous track
        if lower.contains("下一首") || lower.contains("切歌") || lower.contains("换一首") || lower.contains("换首歌") || lower == "next song" || lower == "next track" {
            // Check if user requested a specific mood/genre when switching ("换一首舒缓的")
            if let moodExtracted = extractQueryAfterSwitch(trimmed) {
                return .playQuery(query: moodExtracted, preferredSource: preferredSource)
            }
            return .nextTrack
        }
        if lower.contains("上一首") || lower == "previous song" || lower == "previous track" {
            return .previousTrack
        }

        // 6. Simple open app ("打开音乐" / "打开网易云音乐" / "打开Spotify")
        let openOnlyPatterns = ["打开音乐", "打开apple music", "打开网易云音乐", "打开网易云", "打开spotify", "打开qq音乐"]
        if trimmed.count <= 14 && openOnlyPatterns.contains(where: { lower == $0 || lower == "帮我\($0)" || lower == "请\($0)" }) {
            return .openApp(preferredSource ?? .appleMusic)
        }

        // 7. Generic resume/play without specific song
        let genericPlayTriggers = ["播放音乐", "继续播放", "继续放歌", "放首歌", "放点音乐", "来首歌", "来点音乐", "听首歌", "听点音乐", "play music"]
        if genericPlayTriggers.contains(where: { lower == $0 || lower == "帮我\($0)" || lower == "给我\($0)" || lower == "请\($0)" }) {
            return .playResume(preferredSource: preferredSource)
        }

        // 8. Specific song / artist / mood play query
        // e.g. "放一首周杰伦的晴天", "我想听林俊杰的江南", "播放晴天", "来点轻音乐", "用网易云放周杰伦", "play Bohemian Rhapsody"
        if let query = extractPlayQuery(from: trimmed) {
            return .playQuery(query: query, preferredSource: preferredSource)
        }

        return nil
    }

    private static func detectPreferredSource(_ lower: String) -> JarvisMusicSource? {
        if lower.contains("网易云") || lower.contains("netease") { return .netease }
        if lower.contains("spotify") { return .spotify }
        if lower.contains("qq音乐") || lower.contains("qq 音乐") { return .qqMusic }
        if lower.contains("apple music") || lower.contains("苹果音乐") { return .appleMusic }
        return nil
    }

    private static func extractPercent(from lower: String) -> Int? {
        guard let rx = try? NSRegularExpression(pattern: "([0-9]{1,3})\\s*%?"),
              let m = rx.firstMatch(in: lower, range: NSRange(location: 0, length: (lower as NSString).length)),
              m.numberOfRanges >= 2 else { return nil }
        let digits = (lower as NSString).substring(with: m.range(at: 1))
        return Int(digits)
    }

    private static func extractQueryAfterSwitch(_ raw: String) -> String? {
        let patterns = [
            "(?:换一首|换首|来一首|来首)(.{2,24}?)(?:的歌|音乐|曲子)?$"
        ]
        for pat in patterns {
            guard let rx = try? NSRegularExpression(pattern: pat, options: [.caseInsensitive]),
                  let m = rx.firstMatch(in: raw, range: NSRange(location: 0, length: (raw as NSString).length)),
                  m.numberOfRanges >= 2 else { continue }
            let candidate = (raw as NSString).substring(with: m.range(at: 1))
                .trimmingCharacters(in: CharacterSet(charactersIn: " ，,。！？的吧呢歌"))
            if !candidate.isEmpty && candidate != "歌" && candidate != "音乐" && candidate != "其他的" && candidate != "别的" {
                return candidate
            }
        }
        return nil
    }

    private static func extractPlayQuery(from raw: String) -> String? {
        // Never capture video/YouTube/Bilibili requests here (those belong to JarvisMediaAutopilot)
        let low = raw.lowercased()
        if low.contains("youtube") || low.contains("油管") || low.contains("b站") || low.contains("bilibili") || low.contains("视频") || low.contains("电影") || low.contains("8k") || low.contains("4k") {
            return nil
        }

        let patterns: [String] = [
            "^(?:请|帮我|给我|现在|马上)?(?:用(?:苹果音乐|apple music|网易云音乐|网易云|spotify|qq音乐))?(?:播放|放一首|放首|放点|放个|放|来一首|来首|来点|点一首|点首|点歌|我想听一首|我想听点|我想听|我要听一首|我要听点|我要听|听一首|听点|听一下|听)(?:歌|音乐)?[:：\\s]*(.+)$",
            "^(?:play\\s+song|play\\s+music|play)\\s+(.+)$"
        ]
        let ns = raw as NSString
        let full = NSRange(location: 0, length: ns.length)
        for pat in patterns {
            guard let rx = try? NSRegularExpression(pattern: pat, options: [.caseInsensitive]),
                  let m = rx.firstMatch(in: raw, options: [], range: full),
                  m.numberOfRanges >= 2 else { continue }
            var q = ns.substring(with: m.range(at: 1))
                .trimmingCharacters(in: CharacterSet(charactersIn: " \t\n，,。！？!?《》「」\"'"))
            // Clean trailing filler words like "的歌", "这首歌", "吧", "一下"
            q = q.replacingOccurrences(of: "(?:这首歌|的歌曲|的歌|音乐吧|吧|啊|呢|一下)$", with: "", options: .regularExpression)
                .trimmingCharacters(in: CharacterSet(charactersIn: " \t\n，,。！？!?《》「」\"'的"))
            // Keep "周杰伦的晴天" -> "周杰伦 晴天" for better search hit rate
            q = q.replacingOccurrences(of: "的", with: " ")
                .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)

            // Reject empty or generic pronouns
            let genericOnly = Set(["歌", "音乐", "一首歌", "点歌", "点音乐", "首歌", "music", "song", "something"])
            if !q.isEmpty && !genericOnly.contains(q.lowercased()) {
                return q
            }
        }
        return nil
    }
}

// MARK: - iTunes Public Free Search API Decoder (Zero API Key, Zero WebKit)

struct ITunesSearchResponse: Decodable {
    let results: [ITunesTrackDTO]
}

struct ITunesTrackDTO: Decodable {
    let trackId: Int?
    let trackName: String?
    let artistName: String?
    let collectionName: String?
    let previewUrl: String?
    let trackViewUrl: String?
    let artworkUrl100: String?
}

enum JarvisITunesMusicSearcher {
    static func parseTracks(from data: Data) -> [JarvisMusicTrack] {
        guard let decoded = try? JSONDecoder().decode(ITunesSearchResponse.self, from: data) else {
            return []
        }
        return decoded.results.compactMap { dto in
            guard let title = dto.trackName, !title.isEmpty,
                  let preview = dto.previewUrl, !preview.isEmpty else { return nil }
            let id = dto.trackId.map { "itunes_\($0)" } ?? UUID().uuidString
            return JarvisMusicTrack(
                id: id,
                title: title,
                artist: dto.artistName ?? "",
                album: dto.collectionName ?? "",
                previewURL: preview,
                storeURL: dto.trackViewUrl,
                artworkURL: dto.artworkUrl100,
                source: .earthOneAudio
            )
        }
    }

    static func search(query: String, limit: Int = 12) async -> [JarvisMusicTrack] {
        let expanded = JarvisMusicIntentParser.expandMoodQueryIfNeeded(query)
        guard !expanded.isEmpty else { return [] }

        // Try CN storefront first (great for Mandopop + international), fallback to US if empty
        for country in ["CN", "US"] {
            var comps = URLComponents()
            comps.scheme = "https"
            comps.host = "itunes.apple.com"
            comps.path = "/search"
            comps.queryItems = [
                URLQueryItem(name: "term", value: expanded),
                URLQueryItem(name: "media", value: "music"),
                URLQueryItem(name: "entity", value: "song"),
                URLQueryItem(name: "country", value: country),
                URLQueryItem(name: "limit", value: "\(limit)")
            ]
            guard let url = comps.url else { continue }
            var req = URLRequest(url: url, timeoutInterval: 6.5)
            req.setValue("EARTH-ONE-macOS/86.0", forHTTPHeaderField: "User-Agent")
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                let tracks = parseTracks(from: data)
                if !tracks.isEmpty { return tracks }
            }
        }
        return []
    }
}

// MARK: - Core Native Music Controller (Apple Music + Spotify + NetEase/QQ Media Keys + Native AVPlayer + Voice Ducking)

@MainActor
final class JarvisMusicEngine: ObservableObject {
    static let shared = JarvisMusicEngine()

    @Published var currentTrack: JarvisMusicTrack? = nil
    @Published var queue: [JarvisMusicTrack] = []
    @Published var currentIndex: Int = 0
    @Published var isPlaying: Bool = false
    @Published var isLoading: Bool = false
    @Published var volume: Float = 0.78
    @Published var repeatMode: JarvisMusicRepeatMode = .all
    @Published var shuffleEnabled: Bool = false
    @Published var isDucked: Bool = false
    @Published var isBarVisible: Bool = false
    @Published var activeSource: JarvisMusicSource = .earthOneAudio
    @Published var statusMessage: String = ""
    @Published var eqPreset: EqualizerPreset = .flat
    @Published var activeLyricLine: String = ""
    @Published var currentLyrics: [TimedLyricLine] = []
    @Published var isUsingLocalLosslessCore: Bool = false
    @Published var playbackProgress: Double = 0.0
    @Published var durationSeconds: Double = 0.0

    private var avPlayer: AVPlayer?
    private var endObserver: NSObjectProtocol?
    private var preDuckVolume: Float? = nil
    private var manualVolumeOverrideDuringDuck: Float? = nil
    private var preDuckAppleMusicVol: Int? = nil
    private var preDuckSpotifyVol: Int? = nil

    private init() {}

    // MARK: - Unified Entry Point

    func handleCommandAsync(_ rawCommand: String) async -> (Bool, String) {
        guard let intent = JarvisMusicIntentParser.parse(rawCommand) else {
            return (false, "")
        }
        return await execute(intent: intent)
    }

    func execute(intent: JarvisMusicIntent) async -> (Bool, String) {
        switch intent {
        case .playQuery(let query, let preferred):
            return await playSearchQuery(query, preferredSource: preferred)
        case .playResume(let preferred):
            return await resumeOrStartPlayback(preferredSource: preferred)
        case .pause:
            return pausePlayback()
        case .nextTrack:
            return nextTrack()
        case .previousTrack:
            return previousTrack()
        case .volumeSet(let pct):
            return setMusicVolumePercent(pct)
        case .volumeDelta(let delta):
            let currentPct = Int((volume * 100).rounded())
            return setMusicVolumePercent(max(0, min(100, currentPct + delta)))
        case .setRepeatMode(let mode):
            return setRepeatMode(mode)
        case .toggleShuffle(let enabled):
            return setShuffle(enabled)
        case .nowPlaying:
            return queryNowPlaying()
        case .openApp(let source):
            return openMusicApp(source)
        }
    }

    // MARK: - Search & Direct Playback (Apple Music Library -> Spotify -> Native AVPlayer Free Stream)

    private func playSearchQuery(_ query: String, preferredSource: JarvisMusicSource?) async -> (Bool, String) {
        isLoading = true
        isBarVisible = true
        statusMessage = "正在为你找「\(query)」…"
        defer { isLoading = false }

        // 1. If user explicitly asked for Spotify, or Spotify is running & no other app requested
        if preferredSource == .spotify || (preferredSource == nil && isAppRunning("Spotify")) {
            if let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
               let uri = URL(string: "spotify:search:\(encoded)") {
                NSWorkspace.shared.open(uri)
                activeSource = .spotify
                isPlaying = true
                currentTrack = JarvisMusicTrack(id: "spotify_\(query)", title: query, artist: "Spotify 检索", album: "", previewURL: nil, storeURL: nil, artworkURL: nil, source: .spotify)
                statusMessage = "已在 Spotify 搜索「\(query)」"
                return (true, "已在 Spotify 为你打开「\(query)」")
            }
        }

        // 2. If user explicitly asked for NetEase Cloud Music
        if preferredSource == .netease {
            openAppByName("NeteaseMusic")
            activeSource = .netease
            isPlaying = true
            currentTrack = JarvisMusicTrack(id: "netease_\(query)", title: query, artist: "网易云音乐", album: "", previewURL: nil, storeURL: nil, artworkURL: nil, source: .netease)
            statusMessage = "已打开网易云音乐"
            // Also queue native fallback so if NetEase isn't playing, user has instant audio option
            return (true, "已为你打开网易云音乐，你可以直接点播或说下一首切歌")
        }

        // 3. Try Apple Music local library search first (instant full-track playback if in user's library!)
        if preferredSource == nil || preferredSource == .appleMusic {
            if let amTrack = await Task.detached(priority: .userInitiated, operation: {
                Self.searchAndPlayAppleMusicLibrary(query: query)
            }).value {
                stopAVPlayer()
                activeSource = .appleMusic
                currentTrack = amTrack
                queue = [amTrack]
                currentIndex = 0
                isPlaying = true
                isBarVisible = true
                statusMessage = "Apple Music 正在播放"
                JarvisContextRouter.shared.setActive(.music)
                return (true, "正在 Apple Music 为你播放《\(amTrack.title)》\(amTrack.artist.isEmpty ? "" : " - \(amTrack.artist)")")
            }
        }

        // 4. Universal Zero-Key Native AVPlayer Streaming Fallback (Apple Public iTunes Search API)
        let tracks = await JarvisITunesMusicSearcher.search(query: query, limit: 12)
        if !tracks.isEmpty {
            pauseExternalPlayersSilently()
            queue = tracks
            currentIndex = 0
            activeSource = .earthOneAudio
            playQueueItem(at: 0)
            let first = tracks[0]
            JarvisContextRouter.shared.setActive(.music)
            let artistPart = first.artist.isEmpty ? "" : "，\(first.artist)"
            return (true, "正在为你播放《\(first.title)》\(artistPart)（已加载 \(tracks.count) 首队列）")
        }

        // 5. Last resort: open Apple Music app
        openAppByName("Music")
        statusMessage = "未找到「\(query)」在线音源"
        return (false, "暂未找到「\(query)」的在线音源，已为你打开音乐应用")
    }

    // MARK: - Playback Controls

    func resumeOrStartPlayback(preferredSource: JarvisMusicSource?) async -> (Bool, String) {
        if let preferred = preferredSource {
            if preferred == .appleMusic {
                let ok = runAppleScript("tell application \"Music\" to play").ok
                if ok {
                    activeSource = .appleMusic
                    isPlaying = true
                    isBarVisible = true
                    refreshExternalNowPlaying()
                    return (true, "已继续播放 Apple Music")
                }
            } else if preferred == .spotify {
                let ok = runAppleScript("tell application \"Spotify\" to play").ok
                if ok {
                    activeSource = .spotify
                    isPlaying = true
                    isBarVisible = true
                    refreshExternalNowPlaying()
                    return (true, "已继续播放 Spotify")
                }
            } else if preferred == .netease || preferred == .qqMusic {
                if let app = preferred.appName { openAppByName(app) }
                sendSystemMediaKey(keyType: 16) // NX_KEYTYPE_PLAY
                activeSource = preferred
                isPlaying = true
                isBarVisible = true
                return (true, "已开始播放\(preferred.rawValue)")
            }
        }

        // If native AVPlayer already has a track loaded, resume it
        if activeSource == .earthOneAudio, let player = avPlayer, currentTrack != nil {
            player.play()
            player.volume = effectiveAVVolume()
            isPlaying = true
            isBarVisible = true
            return (true, "已继续播放《\(currentTrack?.title ?? "音乐")》")
        }

        // Check running external players (Spotify / NetEase / QQ / Apple Music)
        if isAppRunning("Spotify") {
            _ = runAppleScript("tell application \"Spotify\" to play")
            activeSource = .spotify
            isPlaying = true
            isBarVisible = true
            refreshExternalNowPlaying()
            return (true, "已继续播放 Spotify")
        }
        if isAppRunning("NeteaseMusic") {
            sendSystemMediaKey(keyType: 16)
            activeSource = .netease
            isPlaying = true
            isBarVisible = true
            return (true, "已继续播放网易云音乐")
        }
        if isAppRunning("QQMusic") {
            sendSystemMediaKey(keyType: 16)
            activeSource = .qqMusic
            isPlaying = true
            isBarVisible = true
            return (true, "已继续播放 QQ 音乐")
        }
        if isAppRunning("Music") {
            let res = runAppleScript("tell application \"Music\" to if (count of tracks) > 0 then play")
            if res.ok {
                refreshExternalNowPlaying()
                if currentTrack != nil {
                    activeSource = .appleMusic
                    isPlaying = true
                    isBarVisible = true
                    return (true, "已继续播放 Apple Music")
                }
            }
        }

        // Nothing playing locally -> auto-play curated ambient/light music via built-in AVPlayer!
        return await playSearchQuery("轻音乐", preferredSource: nil)
    }

    @discardableResult
    func pausePlayback() -> (Bool, String) {
        if activeSource == .earthOneAudio, let player = avPlayer {
            player.pause()
            isPlaying = false
            statusMessage = "已暂停"
            return (true, "已暂停音乐播放")
        }
        if isAppRunning("Spotify") && activeSource == .spotify {
            _ = runAppleScript("tell application \"Spotify\" to pause")
            isPlaying = false
            return (true, "已暂停 Spotify")
        }
        if isAppRunning("NeteaseMusic") && activeSource == .netease {
            sendSystemMediaKey(keyType: 16)
            isPlaying = false
            return (true, "已暂停网易云音乐")
        }
        if isAppRunning("QQMusic") && activeSource == .qqMusic {
            sendSystemMediaKey(keyType: 16)
            isPlaying = false
            return (true, "已暂停 QQ 音乐")
        }
        if isAppRunning("Music") {
            _ = runAppleScript("tell application \"Music\" to pause")
        }
        avPlayer?.pause()
        isPlaying = false
        statusMessage = "已暂停"
        return (true, "已暂停音乐播放")
    }

    @discardableResult
    func togglePlayPause() -> (Bool, String) {
        if isPlaying {
            return pausePlayback()
        }
        if activeSource == .earthOneAudio, let player = avPlayer, currentTrack != nil {
            player.play()
            player.volume = effectiveAVVolume()
            isPlaying = true
            statusMessage = "正在播放"
            return (true, "已继续播放")
        }
        Task { _ = await resumeOrStartPlayback(preferredSource: activeSource) }
        return (true, "正在继续播放")
    }

    @discardableResult
    func nextTrack() -> (Bool, String) {
        if activeSource == .earthOneAudio && !queue.isEmpty {
            let nextIdx = computeNextIndex(current: currentIndex, count: queue.count, repeatMode: repeatMode, shuffle: shuffleEnabled, forceAdvance: true)
            playQueueItem(at: nextIdx)
            let t = queue[nextIdx]
            return (true, "已切到下一首：《\(t.title)》\(t.artist.isEmpty ? "" : " - \(t.artist)")")
        }
        if activeSource == .spotify || isAppRunning("Spotify") {
            _ = runAppleScript("tell application \"Spotify\" to next track")
            refreshExternalNowPlaying()
            return (true, "已切到 Spotify 下一首")
        }
        if activeSource == .netease || isAppRunning("NeteaseMusic") {
            sendSystemMediaKey(keyType: 17) // NX_KEYTYPE_NEXT
            return (true, "已切到网易云下一首")
        }
        if activeSource == .qqMusic || isAppRunning("QQMusic") {
            sendSystemMediaKey(keyType: 17)
            return (true, "已切到 QQ 音乐下一首")
        }
        _ = runAppleScript("tell application \"Music\" to next track")
        refreshExternalNowPlaying()
        return (true, "已切换到下一首")
    }

    @discardableResult
    func previousTrack() -> (Bool, String) {
        if activeSource == .earthOneAudio && !queue.isEmpty {
            let prevIdx = (currentIndex - 1 + queue.count) % queue.count
            playQueueItem(at: prevIdx)
            let t = queue[prevIdx]
            return (true, "已切回上一首：《\(t.title)》")
        }
        if activeSource == .spotify || isAppRunning("Spotify") {
            _ = runAppleScript("tell application \"Spotify\" to previous track")
            refreshExternalNowPlaying()
            return (true, "已切回 Spotify 上一首")
        }
        if activeSource == .netease || isAppRunning("NeteaseMusic") {
            sendSystemMediaKey(keyType: 18) // NX_KEYTYPE_PREVIOUS
            return (true, "已切回网易云上一首")
        }
        if activeSource == .qqMusic || isAppRunning("QQMusic") {
            sendSystemMediaKey(keyType: 18)
            return (true, "已切回 QQ 音乐上一首")
        }
        _ = runAppleScript("tell application \"Music\" to previous track")
        refreshExternalNowPlaying()
        return (true, "已切换到上一首")
    }

    @discardableResult
    func setMusicVolumePercent(_ percent: Int) -> (Bool, String) {
        let clamped = max(0, min(100, percent))
        volume = Float(clamped) / 100.0
        if isDucked {
            // Preserve manual user volume adjustment made during voice interruption (zero volume drift)
            manualVolumeOverrideDuringDuck = volume
        }
        if isUsingLocalLosslessCore {
            NativeAudioPlaybackCore.shared.setVolume(volume)
        } else if activeSource == .earthOneAudio {
            avPlayer?.volume = isDucked ? volume : effectiveAVVolume()
        } else if activeSource == .appleMusic || isAppRunning("Music") {
            _ = runAppleScript("tell application \"Music\" to set sound volume to \(clamped)")
        } else if activeSource == .spotify || isAppRunning("Spotify") {
            _ = runAppleScript("tell application \"Spotify\" to set sound volume to \(clamped)")
        }
        statusMessage = "音乐音量 \(clamped)%"
        return (true, "已将音乐音量调至 \(clamped)%")
    }

    // MARK: - Phase 6C Native High-Resolution Local Core Integration (FLAC/ALAC/WAV/MP3 + 10-Band EQ + Lyrics)

    @discardableResult
    func playLocalNativeTrack(_ track: NativeMusicTrack, queue nativeQueue: [NativeMusicTrack]? = nil) -> (Bool, String) {
        stopAVPlayer()
        pauseExternalPlayersSilently()
        let res = NativeAudioPlaybackCore.shared.playTrack(track, queue: nativeQueue)
        guard res.ok else {
            statusMessage = res.detail
            return res
        }
        isUsingLocalLosslessCore = true
        activeSource = .earthOneAudio
        currentTrack = JarvisMusicTrack(
            id: track.id,
            title: track.title,
            artist: track.artist,
            album: track.album,
            previewURL: track.filePath,
            storeURL: nil,
            artworkURL: nil,
            source: .earthOneAudio
        )
        durationSeconds = track.durationSeconds
        playbackProgress = 0
        currentLyrics = LyricsService.shared.loadLyrics(for: track)
        activeLyricLine = currentLyrics.first?.text ?? ""
        isPlaying = true
        isBarVisible = true
        statusMessage = "\(track.formatName) · \(Int(track.sampleRateHz))Hz"
        return res
    }

    func applyEQPreset(_ preset: EqualizerPreset) {
        eqPreset = preset
        NativeAudioPlaybackCore.shared.applyEQPreset(preset)
        statusMessage = "EQ · \(preset.rawValue)"
    }

    func seekTo(seconds: Double) {
        if isUsingLocalLosslessCore {
            _ = NativeAudioPlaybackCore.shared.seek(toSeconds: seconds)
            if durationSeconds > 0 { playbackProgress = min(1.0, max(0.0, seconds / durationSeconds)) }
            if let idx = LyricsService.shared.activeLineIndex(in: currentLyrics, at: seconds) {
                activeLyricLine = currentLyrics[idx].text
            }
        } else if let player = avPlayer {
            player.seek(to: CMTime(seconds: seconds, preferredTimescale: 600))
        }
    }

    @discardableResult
    func indexLocalMusicFolder(_ folderURL: URL) -> Int {
        MusicLibraryService.shared.indexFolder(at: folderURL)
    }

    @discardableResult
    func setRepeatMode(_ mode: JarvisMusicRepeatMode) -> (Bool, String) {
        repeatMode = mode
        if activeSource == .appleMusic || isAppRunning("Music") {
            let amVal: String = (mode == .one) ? "one" : (mode == .all ? "all" : "off")
            _ = runAppleScript("tell application \"Music\" to set song repeat to \(amVal)")
        } else if activeSource == .spotify || isAppRunning("Spotify") {
            let spVal = (mode != .off) ? "true" : "false"
            _ = runAppleScript("tell application \"Spotify\" to set repeating to \(spVal)")
        }
        statusMessage = mode.rawValue
        return (true, "已切换为\(mode.rawValue)")
    }

    @discardableResult
    func setShuffle(_ enabled: Bool) -> (Bool, String) {
        shuffleEnabled = enabled
        if activeSource == .appleMusic || isAppRunning("Music") {
            _ = runAppleScript("tell application \"Music\" to set shuffle enabled to \(enabled ? "true" : "false")")
        } else if activeSource == .spotify || isAppRunning("Spotify") {
            _ = runAppleScript("tell application \"Spotify\" to set shuffling to \(enabled ? "true" : "false")")
        }
        statusMessage = enabled ? "随机播放已开启" : "已关闭随机播放"
        return (true, statusMessage)
    }

    func queryNowPlaying() -> (Bool, String) {
        if activeSource == .earthOneAudio, let t = currentTrack {
            let state = isPlaying ? "正在播放" : "已暂停"
            return (true, "\(state)《\(t.title)》\(t.artist.isEmpty ? "" : "，歌手 \(t.artist)")")
        }
        refreshExternalNowPlaying()
        if let t = currentTrack {
            return (true, "当前正在\(t.source.rawValue)播放《\(t.title)》\(t.artist.isEmpty ? "" : "，歌手 \(t.artist)")")
        }
        return (true, "当前没有正在播放的歌曲，想听什么直接告诉我")
    }

    func openMusicApp(_ source: JarvisMusicSource) -> (Bool, String) {
        let app = source.appName ?? "Music"
        openAppByName(app)
        activeSource = source
        JarvisContextRouter.shared.setActive(.music)
        return (true, "已为你打开\(source.rawValue)")
    }

    func openCurrentTrackFullVersion() {
        guard let t = currentTrack else { return }
        if let store = t.storeURL, let url = URL(string: store) {
            NSWorkspace.shared.open(url)
            return
        }
        let q = "\(t.title) \(t.artist)".trimmingCharacters(in: .whitespacesAndNewlines)
        var comps = URLComponents()
        comps.scheme = "https"
        comps.host = "www.youtube.com"
        comps.path = "/results"
        comps.queryItems = [URLQueryItem(name: "search_query", value: q)]
        if let url = comps.url {
            NSWorkspace.shared.open(url)
        }
    }

    func dismissBarAndStop() {
        stopAVPlayer()
        isPlaying = false
        isBarVisible = false
        statusMessage = ""
    }

    // MARK: - Voice Audio Ducking (Automatically Lowers Music While Jarvis Listens/Speaks)

    func duckForVoice() {
        guard !isDucked else { return }
        isDucked = true
        preDuckVolume = volume
        manualVolumeOverrideDuringDuck = nil

        if isUsingLocalLosslessCore {
            NativeAudioPlaybackCore.shared.duckForVoice()
        } else if activeSource == .earthOneAudio, let player = avPlayer, isPlaying {
            player.volume = max(0.06, volume * 0.20)
        }
        if isAppRunning("Music") && activeSource == .appleMusic {
            let res = runAppleScript("tell application \"Music\" to if player state is playing then return sound volume")
            if let v = Int(res.output), v > 22 {
                preDuckAppleMusicVol = v
                _ = runAppleScript("tell application \"Music\" to set sound volume to 20")
            }
        }
        if isAppRunning("Spotify") && activeSource == .spotify {
            let res = runAppleScript("tell application \"Spotify\" to if player state is playing then return sound volume")
            if let v = Int(res.output), v > 22 {
                preDuckSpotifyVol = v
                _ = runAppleScript("tell application \"Spotify\" to set sound volume to 20")
            }
        }
    }

    func restoreAfterVoice() {
        guard isDucked else { return }
        isDucked = false
        let restoredVol = manualVolumeOverrideDuringDuck ?? preDuckVolume ?? volume
        volume = restoredVol
        preDuckVolume = nil
        manualVolumeOverrideDuringDuck = nil

        if isUsingLocalLosslessCore {
            NativeAudioPlaybackCore.shared.restoreAfterVoice()
        } else if activeSource == .earthOneAudio, let player = avPlayer {
            player.volume = restoredVol
        }
        if let amVol = preDuckAppleMusicVol {
            preDuckAppleMusicVol = nil
            if isAppRunning("Music") {
                let target = Int((restoredVol * 100).rounded())
                _ = runAppleScript("tell application \"Music\" to set sound volume to \(target > 0 ? target : amVol)")
            }
        }
        if let spVol = preDuckSpotifyVol {
            preDuckSpotifyVol = nil
            if isAppRunning("Spotify") {
                let target = Int((restoredVol * 100).rounded())
                _ = runAppleScript("tell application \"Spotify\" to set sound volume to \(target > 0 ? target : spVol)")
            }
        }
    }

    // MARK: - Queue & Native AVPlayer Internals

    func computeNextIndex(current: Int, count: Int, repeatMode: JarvisMusicRepeatMode, shuffle: Bool, forceAdvance: Bool) -> Int {
        guard count > 0 else { return 0 }
        if !forceAdvance && repeatMode == .one {
            return max(0, min(count - 1, current))
        }
        if shuffle && count > 1 {
            var candidate = Int.random(in: 0..<count)
            if candidate == current { candidate = (current + 1) % count }
            return candidate
        }
        return (current + 1) % count
    }

    private func effectiveAVVolume() -> Float {
        isDucked ? max(0.06, volume * 0.20) : volume
    }

    private func playQueueItem(at index: Int) {
        guard index >= 0 && index < queue.count else { return }
        let track = queue[index]
        guard let urlStr = track.previewURL, let url = URL(string: urlStr) else { return }

        stopAVPlayer()
        currentIndex = index
        currentTrack = track
        isBarVisible = true

        let item = AVPlayerItem(url: url)
        let player = AVPlayer(playerItem: item)
        player.volume = effectiveAVVolume()
        avPlayer = player

        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.handleTrackEnded()
            }
        }

        player.play()
        isPlaying = true
        statusMessage = "正在播放 · \(track.source.rawValue)"
    }

    private func handleTrackEnded() {
        guard activeSource == .earthOneAudio, !queue.isEmpty else {
            isPlaying = false
            return
        }
        if repeatMode == .off && currentIndex >= queue.count - 1 && !shuffleEnabled {
            isPlaying = false
            statusMessage = "队列播放完毕"
            return
        }
        let nextIdx = computeNextIndex(current: currentIndex, count: queue.count, repeatMode: repeatMode, shuffle: shuffleEnabled, forceAdvance: false)
        playQueueItem(at: nextIdx)
    }

    private func stopAVPlayer() {
        if let obs = endObserver {
            NotificationCenter.default.removeObserver(obs)
            endObserver = nil
        }
        avPlayer?.pause()
        avPlayer = nil
    }

    private func pauseExternalPlayersSilently() {
        if isAppRunning("Music") {
            _ = runAppleScript("tell application \"Music\" to if player state is playing then pause")
        }
        if isAppRunning("Spotify") {
            _ = runAppleScript("tell application \"Spotify\" to if player state is playing then pause")
        }
    }

    // MARK: - Native macOS App / AppleScript / System Media Key Helpers

    private nonisolated static func escapeAppleScript(_ s: String) -> String {
        s.replacingOccurrences(of: "\\", with: "\\\\")
         .replacingOccurrences(of: "\"", with: "\\\"")
    }

    private nonisolated static func runAppleScriptStatic(_ script: String) -> (ok: Bool, output: String) {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        proc.arguments = ["-e", script]
        let outPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = Pipe()
        do {
            try proc.run()
            proc.waitUntilExit()
        } catch {
            return (false, "")
        }
        let out = String(data: outPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return (proc.terminationStatus == 0, out)
    }

    private func runAppleScript(_ script: String) -> (ok: Bool, output: String) {
        Self.runAppleScriptStatic(script)
    }

    private nonisolated static func searchAndPlayAppleMusicLibrary(query: String) -> JarvisMusicTrack? {
        let esc = escapeAppleScript(query)
        let script = """
        tell application "Music"
            try
                set hits to (every track of library playlist 1 whose name contains "\(esc)" or artist contains "\(esc)" or album contains "\(esc)")
                if (count of hits) > 0 then
                    set chosen to item 1 of hits
                    play chosen
                    return (name of chosen as text) & "|||" & (artist of chosen as text) & "|||" & (album of chosen as text)
                end if
            end try
        end tell
        return ""
        """
        let res = runAppleScriptStatic(script)
        guard res.ok, !res.output.isEmpty else { return nil }
        let parts = res.output.components(separatedBy: "|||")
        let title = parts.indices.contains(0) ? parts[0] : query
        let artist = parts.indices.contains(1) ? parts[1] : ""
        let album = parts.indices.contains(2) ? parts[2] : ""
        return JarvisMusicTrack(
            id: "am_\(title)_\(artist)",
            title: title,
            artist: artist,
            album: album,
            previewURL: nil,
            storeURL: nil,
            artworkURL: nil,
            source: .appleMusic
        )
    }

    private func refreshExternalNowPlaying() {
        if isAppRunning("Spotify") {
            let res = runAppleScript("tell application \"Spotify\" to if player state is playing then return (name of current track) & \"|||\" & (artist of current track) & \"|||\" & (album of current track)")
            if res.ok, !res.output.isEmpty {
                let parts = res.output.components(separatedBy: "|||")
                currentTrack = JarvisMusicTrack(
                    id: "sp_now",
                    title: parts.indices.contains(0) ? parts[0] : "Spotify",
                    artist: parts.indices.contains(1) ? parts[1] : "",
                    album: parts.indices.contains(2) ? parts[2] : "",
                    previewURL: nil, storeURL: nil, artworkURL: nil, source: .spotify
                )
                activeSource = .spotify
                isPlaying = true
                isBarVisible = true
                return
            }
        }
        if isAppRunning("Music") {
            let res = runAppleScript("tell application \"Music\" to if player state is playing then return (name of current track) & \"|||\" & (artist of current track) & \"|||\" & (album of current track)")
            if res.ok, !res.output.isEmpty {
                let parts = res.output.components(separatedBy: "|||")
                currentTrack = JarvisMusicTrack(
                    id: "am_now",
                    title: parts.indices.contains(0) ? parts[0] : "Apple Music",
                    artist: parts.indices.contains(1) ? parts[1] : "",
                    album: parts.indices.contains(2) ? parts[2] : "",
                    previewURL: nil, storeURL: nil, artworkURL: nil, source: .appleMusic
                )
                activeSource = .appleMusic
                isPlaying = true
                isBarVisible = true
            }
        }
    }

    private func isAppRunning(_ appName: String) -> Bool {
        NSWorkspace.shared.runningApplications.contains { app in
            let name = app.localizedName ?? ""
            let bundle = app.bundleIdentifier ?? ""
            return name.caseInsensitiveCompare(appName) == .orderedSame
                || bundle.lowercased().contains(appName.lowercased())
        }
    }

    private func openAppByName(_ appName: String) {
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        task.arguments = ["-a", appName]
        try? task.run()
    }

    /// Dispatches native macOS HID System Media Key (16 = Play/Pause, 17 = Next, 18 = Previous)
    /// Works seamlessly with NetEase Cloud Music, QQ Music, Safari, Chrome, and Spotify!
    private func sendSystemMediaKey(keyType: Int) {
        func post(down: Bool) {
            let flags = NSEvent.ModifierFlags(rawValue: down ? 0xa00 : 0xb00)
            let data1 = (keyType << 16) | ((down ? 0xa : 0xb) << 8)
            if let ev = NSEvent.otherEvent(
                with: .systemDefined,
                location: .zero,
                modifierFlags: flags,
                timestamp: 0,
                windowNumber: 0,
                context: nil,
                subtype: 8,
                data1: data1,
                data2: -1
            )?.cgEvent {
                ev.post(tap: .cghidEventTap)
            }
        }
        post(down: true)
        post(down: false)
    }
}

// MARK: - Native Swiss Platinum Liquid Glass Mini Music Player HUD

struct JarvisMiniMusicBar: View {
    let palette: EarthOnePalette
    @ObservedObject private var music = JarvisMusicEngine.shared

    var body: some View {
        if music.isBarVisible && (music.currentTrack != nil || music.isLoading) {
            HStack(spacing: 12) {
                // Animated music badge
                ZStack {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(palette.accent.opacity(palette.isDark ? 0.22 : 0.12))
                        .frame(width: 36, height: 36)
                    if music.isLoading {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: music.isPlaying ? "waveform" : (music.currentTrack?.source.badgeIcon ?? "music.note"))
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(palette.accent)
                    }
                }

                // Track info
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 5) {
                        Text(music.currentTrack?.title ?? music.statusMessage)
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(palette.primaryText)
                            .lineLimit(1)
                        if music.isDucked {
                            Text("避让中")
                                .font(.system(size: 9.5, weight: .medium))
                                .foregroundStyle(palette.accent)
                                .padding(.horizontal, 5)
                                .padding(.vertical, 1)
                                .background(palette.accent.opacity(0.14), in: Capsule())
                        }
                    }
                    Text(music.currentTrack?.displaySubtitle ?? music.activeSource.rawValue)
                        .font(.system(size: 10.5))
                        .foregroundStyle(palette.secondaryText)
                        .lineLimit(1)
                }
                .frame(maxWidth: 165, alignment: .leading)

                // Transport controls
                HStack(spacing: 4) {
                    Button { _ = music.previousTrack() } label: {
                        Image(systemName: "backward.fill")
                            .font(.system(size: 11.5))
                            .foregroundStyle(palette.primaryText)
                            .frame(width: 26, height: 26)
                    }
                    .buttonStyle(.plain)
                    .help("上一首")

                    Button { _ = music.togglePlayPause() } label: {
                        Image(systemName: music.isPlaying ? "pause.fill" : "play.fill")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(palette.inkButtonText)
                            .frame(width: 30, height: 30)
                            .background(palette.inkButton, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .help(music.isPlaying ? "暂停" : "播放")

                    Button { _ = music.nextTrack() } label: {
                        Image(systemName: "forward.fill")
                            .font(.system(size: 11.5))
                            .foregroundStyle(palette.primaryText)
                            .frame(width: 26, height: 26)
                    }
                    .buttonStyle(.plain)
                    .help("下一首")

                    Button { _ = music.setRepeatMode(music.repeatMode.nextMode()) } label: {
                        Image(systemName: music.repeatMode.iconName)
                            .font(.system(size: 11))
                            .foregroundStyle(music.repeatMode == .off ? palette.secondaryText : palette.accent)
                            .frame(width: 24, height: 24)
                    }
                    .buttonStyle(.plain)
                    .help("循环模式：\(music.repeatMode.rawValue)")
                }

                // Compact Volume Slider
                Slider(
                    value: Binding(
                        get: { Double(music.volume) },
                        set: { _ = music.setMusicVolumePercent(Int(($0 * 100).rounded())) }
                    ),
                    in: 0...1
                )
                .frame(width: 58)
                .controlSize(.mini)
                .help("音乐音量")

                if music.activeSource == .earthOneAudio {
                    Button { music.openCurrentTrackFullVersion() } label: {
                        Text("完整版")
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(palette.primaryText)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(palette.surface, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .help("在 Apple Music / YouTube 打开完整版")
                }

                Button { music.dismissBarAndStop() } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(palette.secondaryText)
                        .frame(width: 22, height: 22)
                }
                .buttonStyle(.plain)
                .help("关闭音乐条")
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .earthOneLiquidGlass(cornerRadius: 20, palette: palette, interactive: true)
            .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }
}
