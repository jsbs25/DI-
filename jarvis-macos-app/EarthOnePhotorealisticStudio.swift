import Foundation

// MARK: - ONE Photorealistic Cinema & Portrait Director (Custom Optical Engine)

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
    /// Enriches a user's drawing prompt with museum/cinema-grade optical realism directives
    /// so portraits and real-world scenes look indistinguishable from authentic camera photography.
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
            return (clean, "sumi")
        case .editorial:
            return (clean, "editorial")
        case .architecture:
            return (clean, "architecture")
        case .poster:
            return (clean, "poster")
        case .natural:
            return (clean, "natural")
        }
    }
}
