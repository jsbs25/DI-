import Foundation
import AppKit
#if canImport(ImagePlayground)
import ImagePlayground
#endif
import CoreGraphics

// MARK: - ONE Photorealistic Cinema & Portrait Director + Sovereign Own Image Engine (ZERO Free Pollinations Trash!)

enum HubImageLightingPreset: String, CaseIterable, Identifiable {
    case windowDaylight = "windowDaylight"
    case goldenHour = "goldenHour"
    case cinemaMoody = "cinemaMoody"
    case studioSoftbox = "studioSoftbox"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .windowDaylight: return "自然窗光"
        case .goldenHour: return "黄金日落"
        case .cinemaMoody: return "电影暗调"
        case .studioSoftbox: return "棚拍柔光"
        }
    }

    var opticalDirective: String {
        switch self {
        case .windowDaylight:
            return "soft directional natural window daylight, gentle shadow falloff, true-to-life skin luminance"
        case .goldenHour:
            return "warm late-afternoon golden hour rim light, natural sunlit atmosphere, organic lens flare"
        case .cinemaMoody:
            return "cinematic low-key tungsten and ambient practical lighting, rich shadow depth, 35mm film contrast"
        case .studioSoftbox:
            return "editorial medium-format diffused softbox key light, clean catchlights in eyes, refined tonal gradation"
        }
    }
}

enum HubImageLensPreset: String, CaseIterable, Identifiable {
    case portrait85 = "85mm"
    case documentary50 = "50mm"
    case cinema35 = "35mm"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .portrait85: return "85mm 人像"
        case .documentary50: return "50mm 纪实"
        case .cinema35: return "35mm 电影"
        }
    }

    var opticalDirective: String {
        switch self {
        case .portrait85:
            return "shot on Hasselblad X2D 100C with 85mm f/1.4 prime lens, creamy optical shallow depth of field, tack-sharp iris focus"
        case .documentary50:
            return "shot on Leica M11 with 50mm f/1.4 Summilux lens, candid unposed documentary framing, authentic real-world perspective"
        case .cinema35:
            return "shot on ARRI Alexa 35 with 35mm anamorphic prime lens, immersive environmental storytelling, natural film depth"
        }
    }
}

enum EarthOnePhotorealisticDirector {
    static func composePrompt(
        rawPrompt: String,
        style: HubImageStylePreset,
        lighting: HubImageLightingPreset,
        lens: HubImageLensPreset,
        ultraDetailPass: Bool = false
    ) -> (prompt: String, serverStyleKey: String) {
        let clean = rawPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        switch style {
        case .photoreal:
            let realismTail = [
                lens.opticalDirective,
                lighting.opticalDirective,
                "indistinguishable from a real candid photograph, hyper-authentic natural human skin texture with subtle pores, realistic subsurface scattering, natural eye moisture and catchlights, real fabric weave, organic Kodak Portra 400 color science",
                ultraDetailPass ? "extreme 100-megapixel optical micro-detail, zero retouching, raw medium-format authenticity" : "",
                "strictly NO plastic skin, NO AI gloss, NO CGI 3D render look, NO watermarks or text"
            ].filter { !$0.isEmpty }.joined(separator: ", ")
            return ("\(clean). \(realismTail)", "photography")

        case .cinema:
            let cinemaTail = [
                lens.opticalDirective,
                lighting.opticalDirective,
                "authentic 35mm cinema still frame, candid human emotion, natural texture, subtle Kodak Vision3 500T film grain, zero CGI look, zero watermarks"
            ].joined(separator: ", ")
            return ("\(clean). \(cinemaTail)", "photography")

        case .photography:
            return ("\(clean). \(lens.opticalDirective), \(lighting.opticalDirective), authentic candid photography, subtle film grain, zero AI gloss", "photography")

        case .sumi:
            return ("\(clean). Traditional Sumi-e ink wash painting on archival Xuan paper, expressive brushwork, generous negative space, museum-grade print.", "sumi")
        case .editorial:
            return ("\(clean). Refined magazine editorial illustration, muted archival museum palette, tactile cotton paper grain.", "editorial")
        case .architecture:
            return ("\(clean). Architectural monograph photography, quiet daylight shadows, tactile stone and wood materials.", "architecture")
        case .poster:
            return ("\(clean). Minimalist Swiss museum exhibition poster aesthetic, strong focal subject, refined negative space.", "poster")
        case .natural:
            return (clean, "natural")
        }
    }
}

// MARK: - EARTH ONE Sovereign Own Image Engine Config (ZERO Pollinations / ZERO Public Free Demo Scrapers!)

enum SovereignImageBackend: String, CaseIterable, Identifiable {
    case auto = "auto"
    case appleNative = "apple_native"
    case localDiffusion = "local_diffusion"
    case geminiImagen = "gemini_imagen"
    case openaiCompatible = "openai_compatible"
    case bflFluxPro = "bfl_flux_pro"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .auto: return "自有引擎智能链"
        case .appleNative: return "Apple 芯片原生神经网络"
        case .localDiffusion: return "本机私有 Diffusion / FLUX"
        case .geminiImagen: return "Google Gemini / Imagen"
        case .openaiCompatible: return "OpenAI GPT-Image / 自建网关"
        case .bflFluxPro: return "FLUX.1.1 Pro 官方引擎"
        }
    }
}

@MainActor
final class EarthOneSovereignImageConfig: ObservableObject {
    static let shared = EarthOneSovereignImageConfig()

    @Published var backend: SovereignImageBackend {
        didSet { UserDefaults.standard.set(backend.rawValue, forKey: "one_own_img_backend") }
    }
    @Published var geminiApiKey: String {
        didSet { EarthOneKeychainStore.shared.saveSecret(geminiApiKey, forKey: "one_own_img_gemini_key") }
    }
    @Published var openaiBaseURL: String {
        didSet { UserDefaults.standard.set(openaiBaseURL, forKey: "one_own_img_openai_base") }
    }
    @Published var openaiApiKey: String {
        didSet { EarthOneKeychainStore.shared.saveSecret(openaiApiKey, forKey: "one_own_img_openai_key") }
    }
    @Published var openaiModel: String {
        didSet { UserDefaults.standard.set(openaiModel, forKey: "one_own_img_openai_model") }
    }
    @Published var bflApiKey: String {
        didSet { EarthOneKeychainStore.shared.saveSecret(bflApiKey, forKey: "one_own_img_bfl_key") }
    }
    @Published var localDiffusionURL: String {
        didSet { UserDefaults.standard.set(localDiffusionURL, forKey: "one_own_img_local_url") }
    }
    @Published var statusNote: String = ""

    private init() {
        let savedBackend = UserDefaults.standard.string(forKey: "one_own_img_backend") ?? "auto"
        self.backend = SovereignImageBackend(rawValue: savedBackend) ?? .auto
        self.geminiApiKey = EarthOneKeychainStore.shared.loadSecret(forKey: "one_own_img_gemini_key")
        self.openaiBaseURL = UserDefaults.standard.string(forKey: "one_own_img_openai_base") ?? "https://api.openai.com/v1"
        self.openaiApiKey = EarthOneKeychainStore.shared.loadSecret(forKey: "one_own_img_openai_key")
        self.openaiModel = UserDefaults.standard.string(forKey: "one_own_img_openai_model") ?? "gpt-image-1"
        self.bflApiKey = EarthOneKeychainStore.shared.loadSecret(forKey: "one_own_img_bfl_key")
        self.localDiffusionURL = UserDefaults.standard.string(forKey: "one_own_img_local_url") ?? "http://127.0.0.1:7860"
    }

    var activeBadgeText: String {
        switch backend {
        case .auto:
            if !geminiApiKey.isEmpty { return "自有引擎 · Gemini Imagen" }
            if !openaiApiKey.isEmpty { return "自有引擎 · \(openaiModel)" }
            if !bflApiKey.isEmpty { return "自有引擎 · FLUX.1.1 Pro" }
            return "自有引擎 · 本机 Diffusion / Apple 芯片"
        default:
            return backend.label
        }
    }
}

struct NativeRenderedArtwork {
    let localFileURL: URL
    let engineLabel: String
    let resolvedPrompt: String
}

final class EarthOneNativeImageRenderer {
    static let shared = EarthOneNativeImageRenderer()

    private let cacheDir: URL = {
        let home = URL(fileURLWithPath: "/Users/\(NSUserName())/.one-jarvis/generated-images", isDirectory: true)
        try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        return home
    }()

    func dimensions(for ratio: HubImageAspectRatio) -> (Int, Int) {
        switch ratio {
        case .square: return (1024, 1024)
        case .wide: return (1280, 720)
        case .photo: return (1152, 864)
        case .portrait: return (864, 1152)
        case .tall: return (768, 1280)
        }
    }

    func downloadToLocalCache(remoteURLString: String, authToken: String = "") async -> URL? {
        guard let url = URL(string: remoteURLString) else { return nil }
        var req = URLRequest(url: url)
        req.timeoutInterval = 45
        req.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
        if !authToken.isEmpty {
            req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
        }
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              data.count > 2000,
              NSImage(data: data) != nil else { return nil }
        let ct = (http.value(forHTTPHeaderField: "Content-Type") ?? "image/png").lowercased()
        let ext = ct.contains("jpeg") || ct.contains("jpg") ? "jpg" : (ct.contains("webp") ? "webp" : "png")
        let fileURL = cacheDir.appendingPathComponent("own_\(UUID().uuidString.prefix(10)).\(ext)")
        try? data.write(to: fileURL)
        return fileURL
    }

    private func saveImageData(_ data: Data, ext: String = "png") -> URL? {
        guard data.count > 1000, NSImage(data: data) != nil else { return nil }
        let fileURL = cacheDir.appendingPathComponent("own_\(UUID().uuidString.prefix(10)).\(ext)")
        do {
            try data.write(to: fileURL)
            return fileURL
        } catch {
            return nil
        }
    }

    private func saveCGImage(_ cgImage: CGImage) -> URL? {
        let rep = NSBitmapImageRep(cgImage: cgImage)
        guard let pngData = rep.representation(using: .png, properties: [:]) else { return nil }
        return saveImageData(pngData, ext: "png")
    }

    func translateChinesePromptIfNeeded(
        rawPrompt: String,
        baseURL: String,
        authToken: String
    ) async -> String {
        let hasCJK = rawPrompt.unicodeScalars.contains { (0x4E00...0x9FFF).contains($0.value) }
        guard hasCJK else { return rawPrompt }
        if let free = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
            prompt: "Translate this image request into one crisp, vivid English visual prompt (under 55 words, output ONLY the English prompt, no quotes, no explanation): \(rawPrompt)",
            history: [],
            systemPrompt: "You are a film director translating visual prompts cleanly into English.",
            timeout: 12
        ) {
            let reply = free.reply.trimmingCharacters(in: .whitespacesAndNewlines)
            if reply.count >= 8 && reply.count < 420 { return reply }
        }
        return rawPrompt
    }

    /// Sovereign Own Image Rendering Pipeline — STRICTLY ZERO Pollinations / ZERO public free demo scrapers!
    func renderWithOwnEngine(
        rawPrompt: String,
        style: HubImageStylePreset,
        lighting: HubImageLightingPreset,
        lens: HubImageLensPreset,
        aspectRatio: HubImageAspectRatio,
        ultraDetailPass: Bool,
        baseURL: String,
        authToken: String,
        onProgress: @escaping @Sendable (String) -> Void
    ) async -> (artwork: NativeRenderedArtwork?, failureHint: String) {
        let snap = await MainActor.run {
            let cfg = EarthOneSovereignImageConfig.shared
            return (
                backend: cfg.backend,
                geminiKey: cfg.geminiApiKey.trimmingCharacters(in: .whitespacesAndNewlines),
                openaiBase: cfg.openaiBaseURL.trimmingCharacters(in: .whitespacesAndNewlines),
                openaiKey: cfg.openaiApiKey.trimmingCharacters(in: .whitespacesAndNewlines),
                openaiModel: cfg.openaiModel.trimmingCharacters(in: .whitespacesAndNewlines),
                bflKey: cfg.bflApiKey.trimmingCharacters(in: .whitespacesAndNewlines),
                localURL: cfg.localDiffusionURL.trimmingCharacters(in: .whitespacesAndNewlines)
            )
        }

        onProgress("正在准备自有画图引擎提示词…")
        let englishSubject = await translateChinesePromptIfNeeded(rawPrompt: rawPrompt, baseURL: baseURL, authToken: authToken)
        let directed = EarthOnePhotorealisticDirector.composePrompt(
            rawPrompt: englishSubject,
            style: style,
            lighting: lighting,
            lens: lens,
            ultraDetailPass: ultraDetailPass
        )
        let finalPrompt = directed.prompt
        let (w, h) = dimensions(for: aspectRatio)
        var attempts: [String] = []

        // Helper closures for each Sovereign Engine
        func runGemini() async -> NativeRenderedArtwork? {
            guard !snap.geminiKey.isEmpty else {
                attempts.append("Google Gemini/Imagen 未填写 API Key")
                return nil
            }
            onProgress("正在调用自有 Google Gemini / Imagen 引擎绘制高清画面…")
            if let art = await tryGoogleGeminiOwnEngine(apiKey: snap.geminiKey, prompt: finalPrompt, aspectRatio: aspectRatio) {
                return art
            }
            attempts.append("Google Gemini/Imagen 响应失败（请检查 Key 与配额）")
            return nil
        }

        func runOpenAI() async -> NativeRenderedArtwork? {
            guard !snap.openaiBase.isEmpty && (!snap.openaiKey.isEmpty || snap.openaiBase.contains("127.0.0.1") || snap.openaiBase.contains("localhost")) else {
                attempts.append("OpenAI / 自建画图网关未配置 Key")
                return nil
            }
            onProgress("正在调用自有 \(snap.openaiModel.isEmpty ? "gpt-image-1" : snap.openaiModel) 引擎渲染…")
            if let art = await tryOpenAICompatibleOwnEngine(baseURL: snap.openaiBase, apiKey: snap.openaiKey, model: snap.openaiModel, prompt: finalPrompt, aspectRatio: aspectRatio) {
                return art
            }
            attempts.append("OpenAI / 自建网关生图失败")
            return nil
        }

        func runBFL() async -> NativeRenderedArtwork? {
            guard !snap.bflKey.isEmpty else {
                attempts.append("FLUX.1.1 Pro 未填写 API Key")
                return nil
            }
            onProgress("正在调用自有 Black Forest Labs FLUX.1.1 Pro 引擎渲染…")
            if let art = await tryBFLFluxProOwnEngine(apiKey: snap.bflKey, prompt: finalPrompt, width: w, height: h) {
                return art
            }
            attempts.append("FLUX.1.1 Pro 请求失败")
            return nil
        }

        func runLocalDiffusion() async -> NativeRenderedArtwork? {
            onProgress("正在探测本机 Apple Silicon 私有 Diffusion / FLUX 服务…")
            if let art = await tryLocalAppleSiliconDiffusion(baseURL: snap.localURL, prompt: finalPrompt, width: w, height: h) {
                return art
            }
            attempts.append("本机未运行 Draw Things / A1111 / mflux（\(snap.localURL)）")
            return nil
        }

        func runAppleNative() async -> NativeRenderedArtwork? {
            onProgress("正在调用本机 Apple 芯片原生 ImagePlayground 神经网络引擎…")
            if let art = await tryAppleNativeImageCreator(prompt: rawPrompt, englishPrompt: englishSubject, style: style) {
                return art
            }
            attempts.append("Apple 原生图像引擎未在系统设置开启 Apple Intelligence")
            return nil
        }

        switch snap.backend {
        case .geminiImagen:
            if let art = await runGemini() { return (art, "") }
        case .openaiCompatible:
            if let art = await runOpenAI() { return (art, "") }
        case .bflFluxPro:
            if let art = await runBFL() { return (art, "") }
        case .localDiffusion:
            if let art = await runLocalDiffusion() { return (art, "") }
        case .appleNative:
            if let art = await runAppleNative() { return (art, "") }
        case .auto:
            // Priority 1: User's own configured Pro APIs
            if !snap.geminiKey.isEmpty, let art = await runGemini() { return (art, "") }
            if !snap.openaiKey.isEmpty, let art = await runOpenAI() { return (art, "") }
            if !snap.bflKey.isEmpty, let art = await runBFL() { return (art, "") }
            // Priority 2: Local Private Apple Silicon Diffusion (Draw Things / A1111 / Forge / mflux)
            if let art = await runLocalDiffusion() { return (art, "") }
            // Priority 3: Built-in Apple Silicon On-Device Neural ImageCreator
            if let art = await runAppleNative() { return (art, "") }
        }

        let summary = attempts.joined(separator: "；")
        return (nil, "已彻底禁用低质量免费生图接口。请点击下方「配置自有画图引擎」填入你的 Gemini / OpenAI / FLUX Pro Key，或在本机开启 Draw Things / Apple Intelligence。（诊断：\(summary)）")
    }

    // MARK: - 1. Apple Native On-Device Neural Image Engine (macOS 15.4+ / 26 / 27)

    private func tryAppleNativeImageCreator(
        prompt: String,
        englishPrompt: String,
        style: HubImageStylePreset
    ) async -> NativeRenderedArtwork? {
        #if canImport(ImagePlayground)
        if #available(macOS 15.4, *) {
            do {
                let creator = try await ImageCreator()
                let preferredStyle: ImagePlaygroundStyle
                switch style {
                case .sumi, .editorial:
                    preferredStyle = creator.availableStyles.contains(.sketch) ? .sketch : (creator.availableStyles.first ?? .illustration)
                default:
                    preferredStyle = creator.availableStyles.contains(.illustration) ? .illustration : (creator.availableStyles.first ?? .animation)
                }
                let usePrompt = englishPrompt.isEmpty ? prompt : englishPrompt
                let stream = creator.images(for: [.text(usePrompt)], style: preferredStyle, limit: 1)
                for try await created in stream {
                    if let saved = saveCGImage(created.cgImage) {
                        return NativeRenderedArtwork(
                            localFileURL: saved,
                            engineLabel: "Apple 芯片原生神经网络引擎（本地离线）",
                            resolvedPrompt: usePrompt
                        )
                    }
                }
            } catch {
                return nil
            }
        }
        #endif
        return nil
    }

    // MARK: - 2. Local Apple Silicon Private Diffusion (Draw Things / A1111 / Forge / mflux CLI)

    private func tryLocalAppleSiliconDiffusion(baseURL: String, prompt: String, width: Int, height: Int) async -> NativeRenderedArtwork? {
        let trimmed = baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if let url = URL(string: "\(trimmed)/sdapi/v1/txt2img") {
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 120
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            let body: [String: Any] = [
                "prompt": prompt,
                "negative_prompt": "blurry, low quality, distorted, watermark, text, plastic skin, ugly",
                "steps": 24,
                "width": width,
                "height": height,
                "cfg_scale": 6.5
            ]
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let images = json["images"] as? [String],
               let firstB64 = images.first {
                let cleanB64 = firstB64.components(separatedBy: ",").last ?? firstB64
                if let imgData = Data(base64Encoded: cleanB64), let saved = saveImageData(imgData, ext: "png") {
                    return NativeRenderedArtwork(
                        localFileURL: saved,
                        engineLabel: "本机 Apple Silicon 私有 Diffusion 引擎",
                        resolvedPrompt: prompt
                    )
                }
            }
        }

        // Optional local mflux-generate Apple Silicon MLX FLUX binary
        let mfluxCandidates = ["/opt/homebrew/bin/mflux-generate", "/usr/local/bin/mflux-generate", "\(NSHomeDirectory())/.local/bin/mflux-generate"]
        if let bin = mfluxCandidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) {
            let outURL = cacheDir.appendingPathComponent("mflux_\(UUID().uuidString.prefix(8)).png")
            let ok: Bool = await Task.detached(priority: .userInitiated) {
                let p = Process()
                p.executableURL = URL(fileURLWithPath: bin)
                p.arguments = ["--model", "schnell", "--prompt", prompt, "--width", "\(width)", "--height", "\(height)", "--steps", "4", "--output", outURL.path]
                do {
                    try p.run()
                    p.waitUntilExit()
                    return p.terminationStatus == 0 && FileManager.default.fileExists(atPath: outURL.path)
                } catch {
                    return false
                }
            }.value
            if ok {
                return NativeRenderedArtwork(
                    localFileURL: outURL,
                    engineLabel: "本机 Apple Silicon MLX FLUX 引擎",
                    resolvedPrompt: prompt
                )
            }
        }
        return nil
    }

    // MARK: - 3. Google Gemini / Imagen 3 Direct Own API Key

    private func tryGoogleGeminiOwnEngine(apiKey: String, prompt: String, aspectRatio: HubImageAspectRatio) async -> NativeRenderedArtwork? {
        // First try Gemini 2.5 Flash Image native multimodal endpoint
        let geminiModels = ["gemini-2.5-flash-image-preview", "gemini-2.0-flash-preview-image-generation"]
        for model in geminiModels {
            guard let url = URL(string: "https://generativelanguage.googleapis.com/v1beta/models/\(model):generateContent?key=\(apiKey)") else { continue }
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 75
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            let body: [String: Any] = [
                "contents": [["parts": [["text": prompt]]]],
                "generationConfig": ["responseModalities": ["IMAGE", "TEXT"]]
            ]
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let candidates = json["candidates"] as? [[String: Any]] {
                for c in candidates {
                    if let content = c["content"] as? [String: Any],
                       let parts = content["parts"] as? [[String: Any]] {
                        for part in parts {
                            if let inline = part["inlineData"] as? [String: Any],
                               let b64 = inline["data"] as? String,
                               let imgData = Data(base64Encoded: b64) {
                                let mime = (inline["mimeType"] as? String) ?? "image/png"
                                let ext = mime.contains("jpeg") ? "jpg" : "png"
                                if let saved = saveImageData(imgData, ext: ext) {
                                    return NativeRenderedArtwork(
                                        localFileURL: saved,
                                        engineLabel: "自有引擎 · Google \(model)",
                                        resolvedPrompt: prompt
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // Next try Imagen 3 official predict endpoint
        if let url = URL(string: "https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=\(apiKey)") {
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 75
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            let body: [String: Any] = [
                "instances": [["prompt": prompt]],
                "parameters": ["sampleCount": 1, "aspectRatio": aspectRatio.rawValue]
            ]
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let preds = json["predictions"] as? [[String: Any]],
               let b64 = preds.first?["bytesBase64Encoded"] as? String,
               let imgData = Data(base64Encoded: b64),
               let saved = saveImageData(imgData, ext: "png") {
                return NativeRenderedArtwork(
                    localFileURL: saved,
                    engineLabel: "自有引擎 · Google Imagen 3",
                    resolvedPrompt: prompt
                )
            }
        }
        return nil
    }

    // MARK: - 4. OpenAI GPT-Image-1 / DALL-E 3 / Self-Hosted OpenAI-Compatible Endpoint

    private func tryOpenAICompatibleOwnEngine(
        baseURL: String,
        apiKey: String,
        model: String,
        prompt: String,
        aspectRatio: HubImageAspectRatio
    ) async -> NativeRenderedArtwork? {
        let trimmed = baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let endpoint = trimmed.hasSuffix("/images/generations") ? trimmed : "\(trimmed)/images/generations"
        guard let url = URL(string: endpoint) else { return nil }

        let sizeStr: String = {
            switch aspectRatio {
            case .wide, .photo: return "1536x1024"
            case .portrait, .tall: return "1024x1536"
            default: return "1024x1024"
            }
        }()
        let useModel = model.isEmpty ? "gpt-image-1" : model
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 90
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !apiKey.isEmpty {
            req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        }
        var body: [String: Any] = [
            "model": useModel,
            "prompt": prompt,
            "n": 1,
            "size": sizeStr
        ]
        if !useModel.lowercased().contains("gpt-image") {
            body["response_format"] = "b64_json"
        }
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let arr = json["data"] as? [[String: Any]],
              let first = arr.first else {
            return nil
        }
        if let b64 = first["b64_json"] as? String,
           let imgData = Data(base64Encoded: b64),
           let saved = saveImageData(imgData, ext: "png") {
            return NativeRenderedArtwork(localFileURL: saved, engineLabel: "自有引擎 · \(useModel)", resolvedPrompt: prompt)
        }
        if let remote = first["url"] as? String,
           let saved = await downloadToLocalCache(remoteURLString: remote) {
            return NativeRenderedArtwork(localFileURL: saved, engineLabel: "自有引擎 · \(useModel)", resolvedPrompt: prompt)
        }
        return nil
    }

    // MARK: - 5. Black Forest Labs FLUX.1.1 Pro Official API

    private func tryBFLFluxProOwnEngine(apiKey: String, prompt: String, width: Int, height: Int) async -> NativeRenderedArtwork? {
        guard let url = URL(string: "https://api.bfl.ai/v1/flux-pro-1.1") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 30
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(apiKey, forHTTPHeaderField: "x-key")
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "prompt": prompt,
            "width": width,
            "height": height
        ])
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let taskId = json["id"] as? String else { return nil }

        for _ in 0..<25 {
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            guard let pollURL = URL(string: "https://api.bfl.ai/v1/get_result?id=\(taskId)") else { break }
            var pollReq = URLRequest(url: pollURL)
            pollReq.setValue(apiKey, forHTTPHeaderField: "x-key")
            if let (pdata, _) = try? await URLSession.shared.data(for: pollReq),
               let pjson = try? JSONSerialization.jsonObject(with: pdata) as? [String: Any],
               let status = pjson["status"] as? String {
                if status == "Ready",
                   let result = pjson["result"] as? [String: Any],
                   let sampleUrl = result["sample"] as? String,
                   let saved = await downloadToLocalCache(remoteURLString: sampleUrl) {
                    return NativeRenderedArtwork(localFileURL: saved, engineLabel: "自有引擎 · FLUX.1.1 Pro", resolvedPrompt: prompt)
                }
                if status == "Error" || status == "Request Moderated" { break }
            }
        }
        return nil
    }
}
