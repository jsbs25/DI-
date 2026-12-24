import Foundation
import AppKit

// MARK: - ONE Photorealistic Cinema & Portrait Director + Native Multi-Engine Renderer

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
                "indistinguishable from a real candid photograph, hyper-authentic natural human skin texture with subtle pores, fine vellus hair, realistic subsurface scattering, natural eye moisture and catchlights, authentic hair strands, real fabric weave, organic Kodak Portra 400 color science with fine natural film grain",
                ultraDetailPass ? "extreme 100-megapixel optical micro-detail, zero retouching, raw unedited medium-format contact sheet authenticity" : "",
                "strictly NO plastic skin, NO airbrushed AI gloss, NO CGI 3D render look, NO oversaturation, NO watermarks or text"
            ].filter { !$0.isEmpty }.joined(separator: ", ")
            return ("\(clean). \(realismTail)", "photography")

        case .cinema:
            let cinemaTail = [
                lens.opticalDirective,
                lighting.opticalDirective,
                "authentic 35mm cinema still frame, candid human emotion, natural skin texture, atmospheric depth, subtle Kodak Vision3 500T halation and organic grain, zero CGI look, zero watermarks"
            ].joined(separator: ", ")
            return ("\(clean). \(cinemaTail)", "photography")

        case .photography:
            return ("\(clean). \(lens.opticalDirective), \(lighting.opticalDirective), authentic candid photography, natural skin and material texture, subtle film grain, zero AI gloss", "photography")

        case .sumi:
            return ("\(clean). Traditional Chinese Sumi-e ink wash painting on warm archival Xuan paper, expressive brushwork, generous negative space, museum-grade print.", "sumi")
        case .editorial:
            return ("\(clean). Refined magazine editorial illustration, muted archival museum palette, tactile cotton paper grain.", "editorial")
        case .architecture:
            return ("\(clean). Architectural monograph photography, quiet daylight shadows, tactile limestone and warm oak materials.", "architecture")
        case .poster:
            return ("\(clean). Minimalist Swiss museum exhibition poster aesthetic, strong visual focal subject, refined negative space.", "poster")
        case .natural:
            return (clean, "natural")
        }
    }
}

// MARK: - Native Direct Multi-Engine Image Renderer (Synced with server/ai/imageEngine.ts)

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

    private struct GradioSpaceNode {
        let id: String
        let baseUrl: String
        let endpoint: String
        let label: String
        let buildPayload: (String, Int, Int) -> [Any]
    }

    private let gradioNodes: [GradioSpaceNode] = [
        GradioSpaceNode(
            id: "hf_space_tongyi_z_image_turbo",
            baseUrl: "https://tongyi-mai-z-image-turbo.hf.space",
            endpoint: "/generate",
            label: "ONE 超写实画室 · Tongyi-MAI/Z-Image-Turbo",
            buildPayload: { prompt, w, h in [prompt, h, w, 9, Int.random(in: 1...999999), true] }
        ),
        GradioSpaceNode(
            id: "hf_space_evalstate_flux",
            baseUrl: "https://evalstate-flux1-schnell.hf.space",
            endpoint: "/infer",
            label: "ONE 超写实画室 · FLUX.1-schnell (evalstate)",
            buildPayload: { prompt, w, h in [prompt, 0, true, w, h, 4] }
        ),
        GradioSpaceNode(
            id: "hf_space_merged_flux",
            baseUrl: "https://multimodalart-flux-1-merged.hf.space",
            endpoint: "/infer",
            label: "ONE 超写实画室 · FLUX.1-merged",
            buildPayload: { prompt, w, h in [prompt, 0, true, w, h, 3.5, 8] }
        ),
        GradioSpaceNode(
            id: "hf_space_mrfakename_z_image",
            baseUrl: "https://mrfakename-z-image-turbo.hf.space",
            endpoint: "/generate_image",
            label: "ONE 超写实画室 · Z-Image-Turbo (mirror)",
            buildPayload: { prompt, w, h in [prompt, h, w, 9, Int.random(in: 1...999999), true] }
        ),
        GradioSpaceNode(
            id: "hf_space_laruss_z_image",
            baseUrl: "https://laruss5-z-image-turbo.hf.space",
            endpoint: "/generate_image",
            label: "ONE 超写实画室 · Z-Image-Turbo (mirror-2)",
            buildPayload: { prompt, w, h in [prompt, h, w, 9, Int.random(in: 1...999999), true] }
        ),
        GradioSpaceNode(
            id: "hf_space_bfl_flux_schnell",
            baseUrl: "https://black-forest-labs-flux-1-schnell.hf.space",
            endpoint: "/infer",
            label: "ONE 超写实画室 · black-forest-labs/FLUX.1-schnell",
            buildPayload: { prompt, w, h in [prompt, 0, true, w, h, 4] }
        ),
        GradioSpaceNode(
            id: "hf_space_sanasprint",
            baseUrl: "https://efficient-large-model-sanasprint.hf.space",
            endpoint: "/infer",
            label: "ONE 超写实画室 · SanaSprint-1.6B",
            buildPayload: { prompt, w, h in [prompt, "1.6B", 0, true, w, h, 4.5, 2] }
        )
    ]

    private let fallbackRenderPrefix = "https://image.pollinations.ai/prompt/"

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
        req.timeoutInterval = 38
        req.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
        if !authToken.isEmpty {
            req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
        }
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              data.count > 2000,
              NSImage(data: data) != nil else { return nil }
        let ct = (http.value(forHTTPHeaderField: "Content-Type") ?? "image/jpeg").lowercased()
        let ext = ct.contains("png") ? "png" : (ct.contains("webp") ? "webp" : "jpg")
        let fileURL = cacheDir.appendingPathComponent("img_\(UUID().uuidString.prefix(10)).\(ext)")
        try? data.write(to: fileURL)
        return fileURL
    }

    func translateChinesePromptIfNeeded(
        rawPrompt: String,
        baseURL: String,
        authToken: String
    ) async -> String {
        let hasCJK = rawPrompt.unicodeScalars.contains { (0x4E00...0x9FFF).contains($0.value) }
        guard hasCJK, let url = URL(string: "\(baseURL)/api/ai/chat") else { return rawPrompt }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 12
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !authToken.isEmpty { req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization") }
        let body: [String: Any] = [
            "prompt": "Translate this image request into a single concise, vivid photorealistic English image generation prompt (under 55 words, output ONLY the English prompt, no explanation, no quotes): \(rawPrompt)",
            "modelId": "one-ai",
            "mode": "fast",
            "channel": "hub"
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return rawPrompt
        }
        let reply = ((json["reply"] as? String) ?? (json["text"] as? String) ?? (json["content"] as? String) ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if reply.count >= 8 && reply.count < 420 {
            return reply
        }
        return rawPrompt
    }

    func renderDirectlyFromMac(
        rawPrompt: String,
        style: HubImageStylePreset,
        lighting: HubImageLightingPreset,
        lens: HubImageLensPreset,
        aspectRatio: HubImageAspectRatio,
        ultraDetailPass: Bool,
        baseURL: String,
        authToken: String,
        onProgress: @escaping @Sendable (String) -> Void
    ) async -> NativeRenderedArtwork? {
        onProgress("正在优化光学摄影提示词…")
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

        for node in gradioNodes {
            if Task.isCancelled { return nil }
            onProgress("正在调用 \(node.label) 渲染高清画面…")
            if let art = await tryGradioNode(node, prompt: finalPrompt, width: w, height: h) {
                return art
            }
        }

        if !Task.isCancelled && !fallbackRenderPrefix.isEmpty {
            onProgress("正在切换备用 FLUX 光学引擎渲染…")
            if let art = await tryFallbackRenderer(prompt: finalPrompt, width: w, height: h) {
                return art
            }
        }

        return nil
    }

    private func tryGradioNode(_ node: GradioSpaceNode, prompt: String, width: Int, height: Int) async -> NativeRenderedArtwork? {
        guard let postURL = URL(string: "\(node.baseUrl)/gradio_api/call\(node.endpoint)") else { return nil }
        var postReq = URLRequest(url: postURL)
        postReq.httpMethod = "POST"
        postReq.timeoutInterval = 12
        postReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
        postReq.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
        postReq.httpBody = try? JSONSerialization.data(withJSONObject: ["data": node.buildPayload(prompt, width, height)])

        guard let (postData, postResp) = try? await URLSession.shared.data(for: postReq),
              let postHttp = postResp as? HTTPURLResponse, (200...299).contains(postHttp.statusCode),
              let postJson = try? JSONSerialization.jsonObject(with: postData) as? [String: Any],
              let eventId = postJson["event_id"] as? String, !eventId.isEmpty else {
            return nil
        }

        guard let sseURL = URL(string: "\(node.baseUrl)/gradio_api/call\(node.endpoint)/\(eventId)") else { return nil }
        var sseReq = URLRequest(url: sseURL)
        sseReq.timeoutInterval = 36
        sseReq.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")

        guard let (sseData, sseResp) = try? await URLSession.shared.data(for: sseReq),
              let sseHttp = sseResp as? HTTPURLResponse, (200...299).contains(sseHttp.statusCode),
              let sseText = String(data: sseData, encoding: .utf8) else {
            return nil
        }

        if sseText.localizedCaseInsensitiveContains("ZeroGPU quota exceeded") { return nil }

        guard let regex = try? NSRegularExpression(pattern: #""url"\s*:\s*"(https?://[^"]+)""#),
              let match = regex.firstMatch(in: sseText, range: NSRange(sseText.startIndex..., in: sseText)),
              let urlRange = Range(match.range(at: 1), in: sseText) else {
            return nil
        }
        let imgUrlStr = String(sseText[urlRange])
        guard let localFile = await downloadToLocalCache(remoteURLString: imgUrlStr) else { return nil }
        return NativeRenderedArtwork(localFileURL: localFile, engineLabel: node.label, resolvedPrompt: prompt)
    }

    private func tryFallbackRenderer(prompt: String, width: Int, height: Int) async -> NativeRenderedArtwork? {
        let trimmed = String(prompt.prefix(580))
        guard let encoded = trimmed.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) else { return nil }
        let seed = Int.random(in: 1000...999999)
        let urlStr = "\(fallbackRenderPrefix)\(encoded)?width=\(width)&height=\(height)&seed=\(seed)&model=flux&nologo=true&enhance=false"
        guard let localFile = await downloadToLocalCache(remoteURLString: urlStr) else { return nil }
        return NativeRenderedArtwork(localFileURL: localFile, engineLabel: "ONE 视觉画室 · FLUX", resolvedPrompt: prompt)
    }
}
