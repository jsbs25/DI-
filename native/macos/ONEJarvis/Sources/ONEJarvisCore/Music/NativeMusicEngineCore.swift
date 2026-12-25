import Foundation
import AVFoundation
import CoreAudio
import AudioToolbox

// MARK: - Phase 6C: Native High-Resolution Music Engine (Zero GPL, Zero WebKit, AVAudioEngine + 10-Band EQ + Gapless + Library + LRC Lyrics + Drift-Free Voice Ducking)
// Architectural inspiration: SFBAudioEngine (MIT) & Bòcan Music (MIT) on native Apple CoreAudio / AVAudioEngine.

public enum AudioFormatSupportStatus: String, Codable, Sendable {
    case nativeCoreAudio = "Native CoreAudio"
    case conditionalSystemCodec = "Conditional System Codec"
    case unsupported = "Unsupported"
}

public struct AudioCodecCapability: Codable, Sendable {
    public let fileExtension: String
    public let displayName: String
    public let isLosslessCapable: Bool
    public let status: AudioFormatSupportStatus
}

public struct AudioDecoderRegistry {
    public static let supportedFormats: [AudioCodecCapability] = [
        AudioCodecCapability(fileExtension: "flac", displayName: "FLAC", isLosslessCapable: true, status: .nativeCoreAudio),
        AudioCodecCapability(fileExtension: "alac", displayName: "ALAC", isLosslessCapable: true, status: .nativeCoreAudio),
        AudioCodecCapability(fileExtension: "wav", displayName: "WAV (PCM)", isLosslessCapable: true, status: .nativeCoreAudio),
        AudioCodecCapability(fileExtension: "aiff", displayName: "AIFF", isLosslessCapable: true, status: .nativeCoreAudio),
        AudioCodecCapability(fileExtension: "caf", displayName: "CAF", isLosslessCapable: true, status: .nativeCoreAudio),
        AudioCodecCapability(fileExtension: "mp3", displayName: "MP3", isLosslessCapable: false, status: .nativeCoreAudio),
        AudioCodecCapability(fileExtension: "aac", displayName: "AAC", isLosslessCapable: false, status: .nativeCoreAudio),
        AudioCodecCapability(fileExtension: "m4a", displayName: "M4A (AAC/ALAC)", isLosslessCapable: true, status: .nativeCoreAudio),
        AudioCodecCapability(fileExtension: "opus", displayName: "Opus", isLosslessCapable: false, status: .conditionalSystemCodec),
        AudioCodecCapability(fileExtension: "ogg", displayName: "Ogg Vorbis", isLosslessCapable: false, status: .conditionalSystemCodec)
    ]

    public static func isSupportedExtension(_ ext: String) -> Bool {
        let low = ext.lowercased()
        return supportedFormats.contains { $0.fileExtension == low }
    }

    public static func canDecodeFile(at url: URL) -> Bool {
        (try? AVAudioFile(forReading: url)) != nil
    }
}

// MARK: - Library, Queue, Playlist & Lyrics Models

public struct NativeMusicTrack: Identifiable, Codable, Equatable, Sendable {
    public let id: String
    public let filePath: String
    public let title: String
    public let artist: String
    public let album: String
    public let durationSeconds: Double
    public let formatName: String
    public let sampleRateHz: Double
    public let channelCount: Int
    public let isLossless: Bool
    public let fileSizeBytes: Int64
    public let hasArtwork: Bool
    public var isFavorite: Bool
    public var playCount: Int
    public var lastPlayedAt: Date?

    public var fileURL: URL { URL(fileURLWithPath: filePath) }

    public init(
        id: String = UUID().uuidString,
        filePath: String,
        title: String,
        artist: String = "Unknown Artist",
        album: String = "Unknown Album",
        durationSeconds: Double = 0,
        formatName: String = "PCM",
        sampleRateHz: Double = 44100,
        channelCount: Int = 2,
        isLossless: Bool = false,
        fileSizeBytes: Int64 = 0,
        hasArtwork: Bool = false,
        isFavorite: Bool = false,
        playCount: Int = 0,
        lastPlayedAt: Date? = nil
    ) {
        self.id = id
        self.filePath = filePath
        self.title = title
        self.artist = artist
        self.album = album
        self.durationSeconds = durationSeconds
        self.formatName = formatName
        self.sampleRateHz = sampleRateHz
        self.channelCount = channelCount
        self.isLossless = isLossless
        self.fileSizeBytes = fileSizeBytes
        self.hasArtwork = hasArtwork
        self.isFavorite = isFavorite
        self.playCount = playCount
        self.lastPlayedAt = lastPlayedAt
    }
}

public struct NativeMusicPlaylist: Identifiable, Codable, Equatable, Sendable {
    public let id: String
    public var name: String
    public var trackIDs: [String]
    public var isSmart: Bool
    public var smartRule: String? // "favorites" | "lossless" | "recent"
    public let createdAt: Date

    public init(id: String = UUID().uuidString, name: String, trackIDs: [String] = [], isSmart: Bool = false, smartRule: String? = nil, createdAt: Date = Date()) {
        self.id = id
        self.name = name
        self.trackIDs = trackIDs
        self.isSmart = isSmart
        self.smartRule = smartRule
        self.createdAt = createdAt
    }
}

public struct TimedLyricLine: Identifiable, Codable, Equatable, Sendable {
    public let id: String
    public let timeSeconds: Double
    public let text: String

    public init(id: String = UUID().uuidString, timeSeconds: Double, text: String) {
        self.id = id
        self.timeSeconds = timeSeconds
        self.text = text
    }
}

public enum EqualizerPreset: String, CaseIterable, Codable, Sendable {
    case flat = "Flat"
    case acoustic = "Acoustic"
    case classical = "Classical"
    case jazz = "Jazz"
    case rock = "Rock"
    case pop = "Pop"
    case bassBoost = "Bass Boost"
    case vocalClarity = "Vocal Clarity"
    case lateNight = "Late Night"
    case custom = "Custom"

    /// 10-band gains in dB for [32, 64, 125, 250, 500, 1k, 2k, 4k, 8k, 16k] Hz
    public var gainsDB: [Float] {
        switch self {
        case .flat:         return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
        case .acoustic:     return [3, 2, 1, 1, 2, 1, 2, 3, 2, 1]
        case .classical:    return [4, 3, 2, 1, -1, -1, 0, 2, 3, 4]
        case .jazz:         return [3, 2, 1, 2, -1, -1, 0, 2, 3, 3]
        case .rock:         return [4, 3, 1, -1, -2, 0, 2, 3, 4, 3]
        case .pop:          return [-1, 1, 3, 4, 3, 1, 0, 1, 2, 2]
        case .bassBoost:    return [6, 5, 4, 2, 0, 0, 0, 0, 0, 0]
        case .vocalClarity: return [-2, -1, 0, 2, 4, 5, 4, 2, 1, 0]
        case .lateNight:    return [2, 1, 0, 0, 1, 1, 0, -1, -2, -2]
        case .custom:       return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
        }
    }
}

public struct AudioOutputDeviceInfo: Identifiable, Codable, Sendable {
    public let id: UInt32
    public let name: String
    public let sampleRateHz: Double
    public let isDefault: Bool
}

// MARK: - CoreAudio Output Device Discovery

public enum AudioOutputService {
    public static func listOutputDevices() -> [AudioOutputDeviceInfo] {
        var propAddress = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDevices,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var dataSize: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &propAddress, 0, nil, &dataSize) == noErr,
              dataSize > 0 else { return [] }

        let count = Int(dataSize) / MemoryLayout<AudioDeviceID>.size
        var deviceIDs = [AudioDeviceID](repeating: 0, count: count)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &propAddress, 0, nil, &dataSize, &deviceIDs) == noErr else {
            return []
        }

        let defaultOut = defaultOutputDeviceID()
        var results: [AudioOutputDeviceInfo] = []

        for devID in deviceIDs {
            // Check output stream count > 0
            var streamAddr = AudioObjectPropertyAddress(
                mSelector: kAudioDevicePropertyStreams,
                mScope: kAudioDevicePropertyScopeOutput,
                mElement: kAudioObjectPropertyElementMain
            )
            var streamSize: UInt32 = 0
            guard AudioObjectGetPropertyDataSize(devID, &streamAddr, 0, nil, &streamSize) == noErr, streamSize > 0 else {
                continue
            }

            let name = deviceName(devID) ?? "Audio Device \(devID)"
            let rate = nominalSampleRate(devID)
            results.append(AudioOutputDeviceInfo(id: devID, name: name, sampleRateHz: rate, isDefault: devID == defaultOut))
        }
        return results
    }

    public static func defaultOutputDeviceID() -> AudioDeviceID {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var devID: AudioDeviceID = 0
        var size = UInt32(MemoryLayout<AudioDeviceID>.size)
        _ = AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &devID)
        return devID
    }

    private static func deviceName(_ id: AudioDeviceID) -> String? {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioObjectPropertyName,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var cfName: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &cfName) == noErr,
              let str = cfName?.takeUnretainedValue() as String? else { return nil }
        return str
    }

    private static func nominalSampleRate(_ id: AudioDeviceID) -> Double {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyNominalSampleRate,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var rate: Float64 = 44100.0
        var size = UInt32(MemoryLayout<Float64>.size)
        _ = AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &rate)
        return rate
    }
}

// MARK: - Timed & Embedded Lyrics Service

public final class LyricsService: @unchecked Sendable {
    public static let shared = LyricsService()
    private let lock = NSLock()
    private var manualOverrides: [String: [TimedLyricLine]] = [:]

    private init() {}

    /// Parses standard LRC text (`[mm:ss.xx] Lyric text`) into sorted timed lines.
    public func parseLRC(_ raw: String) -> [TimedLyricLine] {
        var lines: [TimedLyricLine] = []
        let pattern = #"\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)"#
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }

        for rawLine in raw.components(separatedBy: .newlines) {
            let ns = rawLine as NSString
            let matches = regex.matches(in: rawLine, range: NSRange(location: 0, length: ns.length))
            for m in matches where m.numberOfRanges >= 5 {
                let minVal = Double(ns.substring(with: m.range(at: 1))) ?? 0
                let secVal = Double(ns.substring(with: m.range(at: 2))) ?? 0
                let fracStr = m.range(at: 3).location != NSNotFound ? ns.substring(with: m.range(at: 3)) : "0"
                let fracDiv: Double = fracStr.count == 3 ? 1000.0 : (fracStr.count == 2 ? 100.0 : 10.0)
                let fracVal = (Double(fracStr) ?? 0) / fracDiv
                let text = ns.substring(with: m.range(at: 4)).trimmingCharacters(in: .whitespacesAndNewlines)
                if !text.isEmpty {
                    lines.append(TimedLyricLine(timeSeconds: minVal * 60.0 + secVal + fracVal, text: text))
                }
            }
        }
        return lines.sorted { $0.timeSeconds < $1.timeSeconds }
    }

    public func loadLyrics(for track: NativeMusicTrack) -> [TimedLyricLine] {
        if let manual = lock.withLock({ manualOverrides[track.id] }) {
            return manual
        }
        // 1. Check sidecar .lrc file next to audio file (non-destructive)
        let lrcURL = track.fileURL.deletingPathExtension().appendingPathExtension("lrc")
        if let content = try? String(contentsOf: lrcURL, encoding: .utf8) {
            let parsed = parseLRC(content)
            if !parsed.isEmpty { return parsed }
        }
        // 2. Check embedded AVAsset lyrics metadata
        let asset = AVURLAsset(url: track.fileURL)
        for item in asset.commonMetadata where item.commonKey == .commonKeyDescription {
            if let text = item.stringValue, text.contains("[00:") {
                let parsed = parseLRC(text)
                if !parsed.isEmpty { return parsed }
            }
        }
        return []
    }

    public func saveManualCorrection(trackId: String, lrcText: String) -> [TimedLyricLine] {
        let parsed = parseLRC(lrcText)
        let finalLines = parsed.isEmpty ? [TimedLyricLine(timeSeconds: 0, text: lrcText)] : parsed
        lock.withLock { manualOverrides[trackId] = finalLines }
        return finalLines
    }

    public func activeLineIndex(in lines: [TimedLyricLine], at seconds: Double) -> Int? {
        guard !lines.isEmpty else { return nil }
        var idx: Int? = nil
        for (i, line) in lines.enumerated() {
            if line.timeSeconds <= seconds + 0.05 {
                idx = i
            } else {
                break
            }
        }
        return idx
    }
}

// MARK: - Non-Destructive Local Music Library Service

public final class MusicLibraryService: @unchecked Sendable {
    public static let shared = MusicLibraryService()

    private let lock = NSLock()
    private var tracks: [NativeMusicTrack] = []
    private var playlists: [NativeMusicPlaylist] = []
    private let storageURL: URL

    public init(storageURL: URL? = nil) {
        if let custom = storageURL {
            self.storageURL = custom
        } else {
            let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".one-jarvis/native-music", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            self.storageURL = dir.appendingPathComponent("library.json")
        }
        loadFromDisk()
        ensureDefaultSmartPlaylists()
    }

    public func allTracks() -> [NativeMusicTrack] {
        lock.withLock { tracks }
    }

    public func allPlaylists() -> [NativeMusicPlaylist] {
        lock.withLock { playlists }
    }

    /// Non-destructively indexes a folder of audio files, extracting metadata and preventing duplicates.
    @discardableResult
    public func indexFolder(at folderURL: URL) -> Int {
        guard let enumerator = FileManager.default.enumerator(
            at: folderURL,
            includingPropertiesForKeys: [.fileSizeKey, .isRegularFileKey],
            options: [.skipsHiddenFiles]
        ) else { return 0 }

        var added = 0
        for case let fileURL as URL in enumerator {
            let ext = fileURL.pathExtension.lowercased()
            guard AudioDecoderRegistry.isSupportedExtension(ext) else { continue }
            let path = fileURL.standardizedFileURL.path
            let alreadyExists = lock.withLock { tracks.contains(where: { $0.filePath == path }) }
            if alreadyExists { continue }

            if let track = extractTrackMetadata(from: fileURL) {
                lock.withLock { tracks.append(track) }
                added += 1
            }
        }
        if added > 0 { saveToDisk() }
        return added
    }

    public func extractTrackMetadata(from fileURL: URL) -> NativeMusicTrack? {
        guard let audioFile = try? AVAudioFile(forReading: fileURL) else { return nil }
        let fmt = audioFile.fileFormat
        let sampleRate = fmt.sampleRate
        let channels = Int(fmt.channelCount)
        let duration = sampleRate > 0 ? Double(audioFile.length) / sampleRate : 0
        let ext = fileURL.pathExtension.uppercased()
        let isLossless = ["FLAC", "ALAC", "WAV", "AIFF", "CAF"].contains(ext)
        let fileSize = (try? fileURL.resourceValues(forKeys: [.fileSizeKey]).fileSize).map(Int64.init) ?? 0

        let asset = AVURLAsset(url: fileURL)
        var title = fileURL.deletingPathExtension().lastPathComponent
        var artist = "Unknown Artist"
        var album = "Unknown Album"
        var hasArtwork = false

        for item in asset.commonMetadata {
            switch item.commonKey {
            case .commonKeyTitle:
                if let v = item.stringValue, !v.isEmpty { title = v }
            case .commonKeyArtist:
                if let v = item.stringValue, !v.isEmpty { artist = v }
            case .commonKeyAlbumName:
                if let v = item.stringValue, !v.isEmpty { album = v }
            case .commonKeyArtwork:
                if item.dataValue != nil { hasArtwork = true }
            default:
                break
            }
        }

        return NativeMusicTrack(
            filePath: fileURL.standardizedFileURL.path,
            title: title,
            artist: artist,
            album: album,
            durationSeconds: duration,
            formatName: ext,
            sampleRateHz: sampleRate,
            channelCount: channels,
            isLossless: isLossless,
            fileSizeBytes: fileSize,
            hasArtwork: hasArtwork
        )
    }

    public func search(query: String) -> [NativeMusicTrack] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return allTracks() }
        return allTracks().filter {
            $0.title.lowercased().contains(q) ||
            $0.artist.lowercased().contains(q) ||
            $0.album.lowercased().contains(q)
        }
    }

    @discardableResult
    public func createPlaylist(name: String, trackIDs: [String] = []) -> NativeMusicPlaylist {
        let pl = NativeMusicPlaylist(name: name, trackIDs: trackIDs, isSmart: false)
        lock.withLock { playlists.append(pl) }
        saveToDisk()
        return pl
    }

    public func tracksInPlaylist(_ playlist: NativeMusicPlaylist) -> [NativeMusicTrack] {
        let all = allTracks()
        if playlist.isSmart {
            switch playlist.smartRule {
            case "favorites": return all.filter { $0.isFavorite }
            case "lossless": return all.filter { $0.isLossless }
            case "recent": return all.filter { $0.lastPlayedAt != nil }.sorted { ($0.lastPlayedAt ?? .distantPast) > ($1.lastPlayedAt ?? .distantPast) }
            default: return all
            }
        }
        let byID = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })
        return playlist.trackIDs.compactMap { byID[$0] }
    }

    public func toggleFavorite(trackId: String) {
        lock.withLock {
            if let idx = tracks.firstIndex(where: { $0.id == trackId }) {
                tracks[idx].isFavorite.toggle()
            }
        }
        saveToDisk()
    }

    public func recordPlayback(trackId: String) {
        lock.withLock {
            if let idx = tracks.firstIndex(where: { $0.id == trackId }) {
                tracks[idx].playCount += 1
                tracks[idx].lastPlayedAt = Date()
            }
        }
        saveToDisk()
    }

    private func ensureDefaultSmartPlaylists() {
        lock.withLock {
            if !playlists.contains(where: { $0.smartRule == "favorites" }) {
                playlists.append(NativeMusicPlaylist(name: "Favorites", isSmart: true, smartRule: "favorites"))
            }
            if !playlists.contains(where: { $0.smartRule == "lossless" }) {
                playlists.append(NativeMusicPlaylist(name: "Lossless Audio", isSmart: true, smartRule: "lossless"))
            }
            if !playlists.contains(where: { $0.smartRule == "recent" }) {
                playlists.append(NativeMusicPlaylist(name: "Recently Played", isSmart: true, smartRule: "recent"))
            }
        }
    }

    private struct LibrarySnapshot: Codable {
        let tracks: [NativeMusicTrack]
        let playlists: [NativeMusicPlaylist]
    }

    private func saveToDisk() {
        let snap = lock.withLock { LibrarySnapshot(tracks: tracks, playlists: playlists) }
        if let data = try? JSONEncoder().encode(snap) {
            try? data.write(to: storageURL, options: .atomic)
        }
    }

    private func loadFromDisk() {
        guard let data = try? Data(contentsOf: storageURL),
              let snap = try? JSONDecoder().decode(LibrarySnapshot.self, from: data) else { return }
        lock.withLock {
            tracks = snap.tracks
            playlists = snap.playlists
        }
    }
}

// MARK: - Drift-Free Voice Ducking Controller

public final class MusicDuckingController: @unchecked Sendable {
    private let lock = NSLock()
    private var _isDucked: Bool = false
    private var _savedUserVolume: Float = 0.8
    private var _manualOverrideDuringDuck: Float? = nil
    private let duckRatio: Float = 0.22

    public var isDucked: Bool { lock.withLock { _isDucked } }

    public init() {}

    /// Returns the target ducked volume to apply smoothly.
    public func beginDuck(currentUserVolume: Float) -> Float {
        lock.withLock {
            if !_isDucked {
                _savedUserVolume = max(0.0, min(1.0, currentUserVolume))
                _manualOverrideDuringDuck = nil
                _isDucked = true
            }
            return max(0.05, _savedUserVolume * duckRatio)
        }
    }

    /// Call whenever the user manually adjusts volume while ducked so their adjustment is preserved on restore!
    public func recordManualVolumeChange(_ newVolume: Float) {
        lock.withLock {
            let clamped = max(0.0, min(1.0, newVolume))
            if _isDucked {
                _manualOverrideDuringDuck = clamped
            } else {
                _savedUserVolume = clamped
            }
        }
    }

    /// Returns the exact volume to restore (preserving any manual adjustment made during the interruption, zero drift).
    public func endDuck() -> Float {
        lock.withLock {
            _isDucked = false
            let target = _manualOverrideDuringDuck ?? _savedUserVolume
            _manualOverrideDuringDuck = nil
            _savedUserVolume = target
            return target
        }
    }
}

// MARK: - Core Native AVAudioEngine Player (Gapless + 10-Band EQ + TimePitch + Sample-Accurate Seek + Ducking)

public final class NativeAudioPlaybackCore: @unchecked Sendable {
    public static let shared = NativeAudioPlaybackCore()

    public static let eqFrequencies: [Float] = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]

    private var engine: AVAudioEngine?
    private var playerNode: AVAudioPlayerNode?
    private var eqNode: AVAudioUnitEQ?
    private var timePitchNode: AVAudioUnitTimePitch?
    private let ducking = MusicDuckingController()
    private let lock = NSLock()

    private var currentFile: AVAudioFile?
    private var currentTrack: NativeMusicTrack?
    private var queue: [NativeMusicTrack] = []
    private var queueIndex: Int = 0
    private var seekFrameOffset: AVAudioFramePosition = 0
    private var _isPlaying: Bool = false
    private var _userVolume: Float = 0.80
    private var _effectiveVolume: Float = 0.80
    private var _playbackRate: Float = 1.0
    private var _eqPreset: EqualizerPreset = .flat
    private var _eqGains: [Float] = Array(repeating: 0, count: 10)
    private var _shuffle: Bool = false
    private var _repeatMode: String = "all" // "off" | "all" | "one"
    private var _isGraphConfigured: Bool = false

    /// Probes AudioToolbox safely so headless/sandboxed processes where AudioComponentRegistrar is unavailable never abort.
    public var isAudioGraphAvailable: Bool {
        var desc = AudioComponentDescription(
            componentType: kAudioUnitType_Generator,
            componentSubType: kAudioUnitSubType_ScheduledSoundPlayer,
            componentManufacturer: kAudioUnitManufacturer_Apple,
            componentFlags: 0,
            componentFlagsMask: 0
        )
        return AudioComponentFindNext(nil, &desc) != nil
    }

    public var isPlaying: Bool { lock.withLock { _isPlaying } }
    public var isDucked: Bool { ducking.isDucked }
    public var userVolume: Float { lock.withLock { _userVolume } }
    public var currentEffectiveVolume: Float { engine?.mainMixerNode.outputVolume ?? lock.withLock { _effectiveVolume } }
    public var activeTrack: NativeMusicTrack? { lock.withLock { currentTrack } }
    public var currentQueue: [NativeMusicTrack] { lock.withLock { queue } }
    public var currentPreset: EqualizerPreset { lock.withLock { _eqPreset } }
    public var currentEQGains: [Float] { lock.withLock { _eqGains } }
    public var playbackRate: Float { lock.withLock { _playbackRate } }

    private init() {}

    private func ensureAudioUnitsReady() -> Bool {
        if engine != nil && playerNode != nil && eqNode != nil && timePitchNode != nil {
            return true
        }
        guard isAudioGraphAvailable else { return false }
        let eng = AVAudioEngine()
        let player = AVAudioPlayerNode()
        let eq = AVAudioUnitEQ(numberOfBands: 10)
        let pitch = AVAudioUnitTimePitch()
        let gains = lock.withLock { _eqGains }
        for (idx, freq) in Self.eqFrequencies.enumerated() {
            let band = eq.bands[idx]
            band.filterType = .parametric
            band.frequency = freq
            band.bandwidth = 1.0
            band.gain = gains[idx]
            band.bypass = false
        }
        self.engine = eng
        self.playerNode = player
        self.eqNode = eq
        self.timePitchNode = pitch
        return true
    }

    private func ensureGraphConnected(format: AVAudioFormat) throws {
        guard ensureAudioUnitsReady(),
              let engine, let playerNode, let eqNode, let timePitchNode else {
            throw NSError(domain: "ONEJarvisAudio", code: -10863, userInfo: [NSLocalizedDescriptionKey: "AudioUnit AudioComponentRegistrar unavailable in current process sandbox"])
        }
        if _isGraphConfigured {
            engine.disconnectNodeOutput(playerNode)
            engine.disconnectNodeOutput(timePitchNode)
            engine.disconnectNodeOutput(eqNode)
        } else {
            engine.attach(playerNode)
            engine.attach(timePitchNode)
            engine.attach(eqNode)
            _isGraphConfigured = true
        }
        engine.connect(playerNode, to: timePitchNode, format: format)
        engine.connect(timePitchNode, to: eqNode, format: format)
        engine.connect(eqNode, to: engine.mainMixerNode, format: format)
        if !engine.isRunning {
            engine.prepare()
            try engine.start()
        }
    }

    @discardableResult
    public func playTrack(_ track: NativeMusicTrack, queue newQueue: [NativeMusicTrack]? = nil) -> (ok: Bool, detail: String) {
        do {
            let audioFile = try AVAudioFile(forReading: track.fileURL)
            try ensureGraphConnected(format: audioFile.processingFormat)
            guard let engine, let playerNode, let timePitchNode else {
                return (false, "AudioUnit graph unavailable")
            }
            playerNode.stop()

            lock.withLock {
                currentFile = audioFile
                currentTrack = track
                seekFrameOffset = 0
                if let q = newQueue {
                    queue = q
                    queueIndex = q.firstIndex(where: { $0.id == track.id }) ?? 0
                } else if queue.isEmpty {
                    queue = [track]
                    queueIndex = 0
                }
            }

            playerNode.scheduleFile(audioFile, at: nil, completionCallbackType: .dataPlayedBack) { [weak self] _ in
                self?.handleNaturalCompletion()
            }

            scheduleGaplessNextIfCompatible(currentFormat: audioFile.processingFormat)

            let effVol = ducking.isDucked ? max(0.05, userVolume * 0.22) : userVolume
            lock.withLock { _effectiveVolume = effVol }
            engine.mainMixerNode.outputVolume = effVol
            timePitchNode.rate = playbackRate
            playerNode.play()
            lock.withLock { _isPlaying = true }
            MusicLibraryService.shared.recordPlayback(trackId: track.id)
            return (true, "Playing \(track.title) (\(track.formatName), \(Int(track.sampleRateHz))Hz)")
        } catch {
            lock.withLock { _isPlaying = false }
            return (false, "Audio playback failed: \(error.localizedDescription)")
        }
    }

    private func scheduleGaplessNextIfCompatible(currentFormat: AVAudioFormat) {
        guard let playerNode else { return }
        let nextTrack: NativeMusicTrack? = lock.withLock {
            let nextIdx = queueIndex + 1
            guard queue.indices.contains(nextIdx) else { return nil }
            return queue[nextIdx]
        }
        guard let next = nextTrack,
              let nextFile = try? AVAudioFile(forReading: next.fileURL),
              nextFile.processingFormat.sampleRate == currentFormat.sampleRate,
              nextFile.processingFormat.channelCount == currentFormat.channelCount else { return }
        playerNode.scheduleFile(nextFile, at: nil, completionCallbackType: .dataPlayedBack) { _ in }
    }

    private func handleNaturalCompletion() {
        let shouldStop = lock.withLock { !_isPlaying }
        if shouldStop { return }
    }

    public func pause() {
        playerNode?.pause()
        lock.withLock { _isPlaying = false }
    }

    public func resume() {
        guard let engine, let playerNode else { return }
        if !engine.isRunning { try? engine.start() }
        playerNode.play()
        lock.withLock { _isPlaying = true }
    }

    public func stop() {
        playerNode?.stop()
        lock.withLock {
            _isPlaying = false
            seekFrameOffset = 0
        }
    }

    @discardableResult
    public func seek(toSeconds seconds: Double) -> Bool {
        guard let playerNode, let file = lock.withLock({ currentFile }) else { return false }
        let sampleRate = file.processingFormat.sampleRate
        guard sampleRate > 0 else { return false }
        let targetFrame = max(0, min(file.length - 1, AVAudioFramePosition(seconds * sampleRate)))
        let remaining = AVAudioFrameCount(max(1, file.length - targetFrame))
        let wasPlaying = isPlaying

        playerNode.stop()
        lock.withLock { seekFrameOffset = targetFrame }
        playerNode.scheduleSegment(file, startingFrame: targetFrame, frameCount: remaining, at: nil, completionCallbackType: .dataPlayedBack) { _ in }
        if wasPlaying {
            playerNode.play()
        }
        return true
    }

    public func currentPositionSeconds() -> Double {
        guard let playerNode, let file = lock.withLock({ currentFile }),
              let nodeTime = playerNode.lastRenderTime,
              let playerTime = playerNode.playerTime(forNodeTime: nodeTime) else {
            return 0
        }
        let offset = lock.withLock { seekFrameOffset }
        let totalFrames = Double(offset + playerTime.sampleTime)
        let sr = file.processingFormat.sampleRate
        return sr > 0 ? max(0, min(Double(file.length) / sr, totalFrames / sr)) : 0
    }

    @discardableResult
    public func nextTrack() -> (ok: Bool, detail: String) {
        let next: NativeMusicTrack? = lock.withLock {
            guard !queue.isEmpty else { return nil }
            queueIndex = _shuffle && queue.count > 1 ? Int.random(in: 0..<queue.count) : (queueIndex + 1) % queue.count
            return queue[queueIndex]
        }
        guard let t = next else { return (false, "Queue is empty") }
        return playTrack(t)
    }

    @discardableResult
    public func previousTrack() -> (ok: Bool, detail: String) {
        let prev: NativeMusicTrack? = lock.withLock {
            guard !queue.isEmpty else { return nil }
            queueIndex = (queueIndex - 1 + queue.count) % queue.count
            return queue[queueIndex]
        }
        guard let t = prev else { return (false, "Queue is empty") }
        return playTrack(t)
    }

    public func setVolume(_ newVolume: Float) {
        let clamped = max(0.0, min(1.0, newVolume))
        lock.withLock {
            _userVolume = clamped
            _effectiveVolume = clamped
        }
        ducking.recordManualVolumeChange(clamped)
        engine?.mainMixerNode.outputVolume = clamped
    }

    public func setPlaybackRate(_ rate: Float) {
        let clamped = max(0.5, min(2.0, rate))
        lock.withLock { _playbackRate = clamped }
        timePitchNode?.rate = clamped
    }

    public func applyEQPreset(_ preset: EqualizerPreset) {
        let gains = preset.gainsDB
        lock.withLock {
            _eqPreset = preset
            _eqGains = gains
        }
        if let eqNode {
            for i in 0..<min(10, gains.count) {
                eqNode.bands[i].gain = max(-12.0, min(12.0, gains[i]))
            }
        }
    }

    public func setEQBand(index: Int, gainDB: Float) {
        guard index >= 0 && index < 10 else { return }
        let clamped = max(-12.0, min(12.0, gainDB))
        lock.withLock {
            _eqPreset = .custom
            _eqGains[index] = clamped
        }
        eqNode?.bands[index].gain = clamped
    }

    // MARK: - Smooth Drift-Free Voice Ducking

    public func duckForVoice() {
        let target = ducking.beginDuck(currentUserVolume: userVolume)
        rampMixerVolume(to: target, steps: 6)
    }

    public func restoreAfterVoice() {
        let restored = ducking.endDuck()
        lock.withLock { _userVolume = restored }
        rampMixerVolume(to: restored, steps: 8)
    }

    private func rampMixerVolume(to target: Float, steps: Int) {
        let start = currentEffectiveVolume
        guard steps > 1 else {
            lock.withLock { _effectiveVolume = target }
            engine?.mainMixerNode.outputVolume = target
            return
        }
        for i in 1...steps {
            let frac = Float(i) / Float(steps)
            let val = start + (target - start) * frac
            lock.withLock { _effectiveVolume = val }
            engine?.mainMixerNode.outputVolume = val
            usleep(12_000)
        }
    }
}
