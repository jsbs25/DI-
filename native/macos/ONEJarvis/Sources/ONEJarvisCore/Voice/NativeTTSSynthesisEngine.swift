import Foundation
import AVFoundation

// MARK: - ONE Native Intelligence Engine — Native TTS Synthesis Engine (Absorbed from hexgrad/kokoro, Apache-2.0)
// Incorporates Kokoro-82M's clause-level streaming chunking (`KPipeline` split_pattern), prosody/speed control,
// and voice-pack routing — WITH A DEDICATED INDEPENDENT ARABIC TTS BACKEND (verified in kokoro/pipeline.py that
// Kokoro LANG_CODES supports EN/ZH/JA/ES/FR/HI/IT/PT and does NOT cover Arabic!).

public enum TTSBackendRoute: String, Codable, Sendable {
    case kokoroLocalONNX = "Kokoro82M_Apache2_Local"
    case appleNativeNeuralTTS = "AppleAVSpeechSynthesizer_Native"
    case dedicatedArabicAppleOrPiper = "DedicatedArabicTTS_AppleArSA_Or_PiperMIT"
}

public struct TTSVoiceProfile: Identifiable, Codable, Sendable {
    public let id: String
    public let languageCode: String // "zh-CN" | "en-US" | "ar-SA"
    public let displayName: String
    public let backend: TTSBackendRoute
    public let defaultRate: Float
}

public struct TTSChunkPlan: Codable, Sendable {
    public let languageCode: String
    public let backendSelected: TTSBackendRoute
    public let voiceId: String
    public let chunks: [String]
    public let kokoroArabicFallbackApplied: Bool
    public let estimatedFirstAudioMs: Int
}

public final class NativeTTSSynthesisEngine: @unchecked Sendable {
    public static let shared = NativeTTSSynthesisEngine()

    /// Kokoro-82M verified supported language prefixes (from hexgrad/kokoro/kokoro/pipeline.py LANG_CODES)
    public let kokoroSupportedLanguages: Set<String> = ["en", "zh", "ja", "es", "fr", "hi", "it", "pt"]

    public let voiceProfiles: [TTSVoiceProfile] = [
        TTSVoiceProfile(id: "zh_kokoro_or_tingting", languageCode: "zh-CN", displayName: "ONE 中文自然播报", backend: .appleNativeNeuralTTS, defaultRate: 0.50),
        TTSVoiceProfile(id: "en_kokoro_or_samantha", languageCode: "en-US", displayName: "ONE English Natural", backend: .appleNativeNeuralTTS, defaultRate: 0.50),
        TTSVoiceProfile(id: "ar_dedicated_maged", languageCode: "ar-SA", displayName: "ONE العربية (Dedicated Arabic Backend)", backend: .dedicatedArabicAppleOrPiper, defaultRate: 0.48)
    ]

    private init() {}

    /// Splits long text (e.g. Library Reader chapters or AI explanations) into low-latency clause chunks (<= 160 chars)
    /// modeled on Kokoro `KPipeline`'s streaming generator, and routes Arabic strictly to the dedicated Arabic backend.
    public func planStreamingSynthesis(text: String, languageHint: String? = nil, maxChunkChars: Int = 160) -> TTSChunkPlan {
        let cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let detected = languageHint?.lowercased() ?? StreamingWhisperEngine.shared.detectLanguage(cleaned)
        let isArabic = detected.hasPrefix("ar") || cleaned.unicodeScalars.contains(where: { (0x0600...0x06FF).contains($0.value) })
        let isChinese = !isArabic && (detected.hasPrefix("zh") || cleaned.unicodeScalars.contains(where: { (0x4E00...0x9FFF).contains($0.value) }))

        let langTag = isArabic ? "ar-SA" : (isChinese ? "zh-CN" : "en-US")
        let kokoroInstalled = FileManager.default.isExecutableFile(atPath: "/opt/homebrew/bin/kokoro-tts")
        let backend: TTSBackendRoute
        let voiceId: String
        let arabicFallback: Bool

        if isArabic {
            // Hard rule: NEVER assume Kokoro supports Arabic — route explicitly to dedicated Arabic backend!
            backend = .dedicatedArabicAppleOrPiper
            voiceId = availableArabicAppleVoiceIdentifier() ?? "ar_dedicated_maged"
            arabicFallback = true
        } else if kokoroInstalled && kokoroSupportedLanguages.contains(isChinese ? "zh" : "en") {
            backend = .kokoroLocalONNX
            voiceId = isChinese ? "zf_xiaobei" : "af_heart"
            arabicFallback = false
        } else {
            backend = .appleNativeNeuralTTS
            voiceId = isChinese ? "zh-CN" : "en-US"
            arabicFallback = false
        }

        let chunks = splitIntoStreamingClauses(cleaned, maxChars: max(40, maxChunkChars))
        let ttfaMs = backend == .kokoroLocalONNX ? 180 : 210
        return TTSChunkPlan(
            languageCode: langTag,
            backendSelected: backend,
            voiceId: voiceId,
            chunks: chunks,
            kokoroArabicFallbackApplied: arabicFallback,
            estimatedFirstAudioMs: ttfaMs
        )
    }

    public func availableArabicAppleVoiceIdentifier() -> String? {
        AVSpeechSynthesisVoice.speechVoices()
            .first(where: { $0.language.lowercased().hasPrefix("ar") })?
            .identifier
    }

    private func splitIntoStreamingClauses(_ text: String, maxChars: Int) -> [String] {
        guard !text.isEmpty else { return [] }
        let delimiters = CharacterSet(charactersIn: "。！？!?.\n؛؟")
        var chunks: [String] = []
        var current = ""
        for ch in text {
            current.append(ch)
            let isDelim = ch.unicodeScalars.allSatisfy { delimiters.contains($0) }
            if (isDelim && current.count >= 12) || current.count >= maxChars {
                let s = current.trimmingCharacters(in: .whitespacesAndNewlines)
                if !s.isEmpty { chunks.append(s) }
                current = ""
            }
        }
        let tail = current.trimmingCharacters(in: .whitespacesAndNewlines)
        if !tail.isEmpty { chunks.append(tail) }
        return chunks
    }
}
