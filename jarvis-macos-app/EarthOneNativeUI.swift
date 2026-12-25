import SwiftUI
import AppKit
import AVFoundation
import ApplicationServices

// MARK: - Native macOS Sequoia Frosted Glass Vibrancy (Zero WebKit, Pure AppKit)

struct EarthOneVibrancyView: NSViewRepresentable {
    var material: NSVisualEffectView.Material = .hudWindow
    var blendingMode: NSVisualEffectView.BlendingMode = .behindWindow
    var emphasized: Bool = true

    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        view.material = material
        view.blendingMode = blendingMode
        view.state = .active
        view.isEmphasized = emphasized
        return view
    }

    func updateNSView(_ nsView: NSVisualEffectView, context: Context) {
        nsView.material = material
        nsView.blendingMode = blendingMode
        nsView.state = .active
        nsView.isEmphasized = emphasized
    }
}

// MARK: - Swiss Architectural Micro-Grid & Halftone Dot-Matrix Kinetic Art (v73.0.0)

struct ArchitecturalMicroGridView: View {
    let isDark: Bool
    var spacing: CGFloat = 14

    var body: some View {
        Canvas { context, size in
            let lineColor = isDark
                ? Color.white.opacity(0.036)
                : Color.black.opacity(0.032)
            var path = Path()
            var x: CGFloat = 0
            while x <= size.width {
                path.move(to: CGPoint(x: x, y: 0))
                path.addLine(to: CGPoint(x: x, y: size.height))
                x += spacing
            }
            var y: CGFloat = 0
            while y <= size.height {
                path.move(to: CGPoint(x: 0, y: y))
                path.addLine(to: CGPoint(x: size.width, y: y))
                y += spacing
            }
            context.stroke(path, with: .color(lineColor), lineWidth: 0.5)
        }
        .allowsHitTesting(false)
    }
}

/// Camera Viewfinder Focus Bracket Box (e.g. [ AI ] / [ ONE ]) matching editorial reference
struct ViewfinderFocusBracket<Content: View>: View {
    let palette: EarthOnePalette
    let content: Content

    init(palette: EarthOnePalette, @ViewBuilder content: () -> Content) {
        self.palette = palette
        self.content = content()
    }

    var body: some View {
        content
            .padding(.horizontal, 10)
            .padding(.vertical, 2)
            .overlay(
                GeometryReader { geo in
                    let w = geo.size.width
                    let h = geo.size.height
                    let c: CGFloat = 8
                    Path { p in
                        // Top-left
                        p.move(to: CGPoint(x: 0, y: c))
                        p.addLine(to: CGPoint(x: 0, y: 0))
                        p.addLine(to: CGPoint(x: c, y: 0))
                        // Top-right
                        p.move(to: CGPoint(x: w - c, y: 0))
                        p.addLine(to: CGPoint(x: w, y: 0))
                        p.addLine(to: CGPoint(x: w, y: c))
                        // Bottom-left
                        p.move(to: CGPoint(x: 0, y: h - c))
                        p.addLine(to: CGPoint(x: 0, y: h))
                        p.addLine(to: CGPoint(x: c, y: h))
                        // Bottom-right
                        p.move(to: CGPoint(x: w - c, y: h))
                        p.addLine(to: CGPoint(x: w, y: h))
                        p.addLine(to: CGPoint(x: w, y: h - c))
                    }
                    .stroke(palette.primaryText.opacity(0.68), lineWidth: 1.0)
                }
            )
    }
}

/// EARTH ONE Original Signature Artwork: Monochrome Halftone Islamic Golden Age Cavalry & Sahaba Battlefield
struct IslamicCavalryDotMatrixView: View {
    let isDarkMode: Bool
    var opacityScale: Double = 1.0

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { timeline in
            let t = timeline.date.timeIntervalSinceReferenceDate
            Canvas { context, size in
                guard size.width > 120, size.height > 100 else { return }
                let ink = isDarkMode
                    ? Color(red: 0.92, green: 0.92, blue: 0.94)
                    : Color(red: 0.11, green: 0.11, blue: 0.12)
                let dotPitch: CGFloat = 3.8
                let groundY = size.height * 0.74

                // 1. Subtle distant desert dunes + Islamic dome & twin minarets silhouette in fine halftone
                drawHorizonMosqueAndDunes(
                    context: &context,
                    size: size,
                    groundY: groundY,
                    dotPitch: 5.5,
                    ink: ink,
                    alpha: 0.20 * opacityScale
                )

                // 2. Distant companion cavalryman patrolling slowly in background (opposite phase)
                let farCycle = (t * 0.055 + 0.45).truncatingRemainder(dividingBy: 2.0)
                let farFacingRight = farCycle < 1.0
                let farProgress = farFacingRight ? farCycle : (2.0 - farCycle)
                let farX = size.width * (0.14 + 0.72 * CGFloat(farProgress))
                drawHalftoneMountedKnight(
                    context: &context,
                    origin: CGPoint(x: farX, y: groundY - 34),
                    scale: 0.56,
                    facingRight: farFacingRight,
                    phase: t * 5.2 + 1.7,
                    dotPitch: 4.4,
                    ink: ink,
                    alpha: 0.34 * opacityScale,
                    hasBanner: false
                )

                // 3. Heroic Lead Sahaba Knight & Arabian Warhorse patrolling gracefully back and forth
                let heroCycle = (t * 0.085).truncatingRemainder(dividingBy: 2.0)
                let facingRight = heroCycle < 1.0
                let progress = facingRight ? heroCycle : (2.0 - heroCycle)
                // Smooth ease at turnarounds so the horse decelerates and turns nobly
                let eased = 0.5 - 0.5 * cos(progress * .pi)
                let heroX = size.width * (0.16 + 0.68 * CGFloat(eased))
                drawHalftoneMountedKnight(
                    context: &context,
                    origin: CGPoint(x: heroX, y: groundY),
                    scale: min(1.22, max(0.88, size.width / 820.0)),
                    facingRight: facingRight,
                    phase: t * 7.4,
                    dotPitch: dotPitch,
                    ink: ink,
                    alpha: 0.90 * opacityScale,
                    hasBanner: true
                )

                // 4. Subtle halftone hoof-kicked desert dust motes trailing behind the lead warhorse
                let dirSign: CGFloat = facingRight ? -1.0 : 1.0
                for i in 0..<18 {
                    let seed = Double(i) * 1.37
                    let life = (t * 1.6 + seed).truncatingRemainder(dividingBy: 1.0)
                    let dx = dirSign * CGFloat(24.0 + life * 115.0 + sin(seed * 3.1) * 18.0)
                    let dy = -CGFloat(life * 26.0 + abs(cos(seed * 2.3)) * 12.0)
                    let gx = ((heroX + dx) / dotPitch).rounded() * dotPitch
                    let gy = ((groundY + dy) / dotPitch).rounded() * dotPitch
                    let dSize: CGFloat = CGFloat(2.4 * (1.0 - life * 0.65))
                    let dustAlpha = (1.0 - life) * 0.36 * opacityScale
                    context.fill(
                        Path(CGRect(x: gx - dSize * 0.5, y: gy - dSize * 0.5, width: dSize, height: dSize)),
                        with: .color(ink.opacity(dustAlpha))
                    )
                }
            }
        }
        .allowsHitTesting(false)
    }

    private func stampHalftoneSegment(
        context: inout GraphicsContext,
        from p0: CGPoint,
        to p1: CGPoint,
        radiusStart: CGFloat,
        radiusEnd: CGFloat,
        pitch: CGFloat,
        ink: Color,
        alpha: Double
    ) {
        let dx = p1.x - p0.x
        let dy = p1.y - p0.y
        let length = max(1.0, hypot(dx, dy))
        let nx = -dy / length
        let ny = dx / length
        let alongSteps = max(1, Int(ceil(length / (pitch * 0.85))))
        for s in 0...alongSteps {
            let u = CGFloat(s) / CGFloat(alongSteps)
            let cx = p0.x + dx * u
            let cy = p0.y + dy * u
            let r = radiusStart + (radiusEnd - radiusStart) * u
            let acrossSteps = Int(ceil(r / pitch))
            for k in -acrossSteps...acrossSteps {
                let off = CGFloat(k) * pitch
                if abs(off) > r { continue }
                let gx = ((cx + nx * off) / pitch).rounded() * pitch
                let gy = ((cy + ny * off) / pitch).rounded() * pitch
                let edge = abs(off) / max(1.0, r)
                let dSize = max(1.3, (1.0 - edge * 0.38) * (pitch * 0.72))
                let a = alpha * (1.0 - Double(edge) * 0.35)
                context.fill(
                    Path(CGRect(x: gx - dSize * 0.5, y: gy - dSize * 0.5, width: dSize, height: dSize)),
                    with: .color(ink.opacity(a))
                )
            }
        }
    }

    private func drawHorizonMosqueAndDunes(
        context: inout GraphicsContext,
        size: CGSize,
        groundY: CGFloat,
        dotPitch: CGFloat,
        ink: Color,
        alpha: Double
    ) {
        // Gentle rolling battlefield dunes line
        var x: CGFloat = 0
        while x < size.width {
            let duneH = sin(Double(x) * 0.0065) * 14.0 + cos(Double(x) * 0.013) * 7.0
            let baseY = groundY + 4 + CGFloat(duneH) * 0.35
            let gx = (x / dotPitch).rounded() * dotPitch
            let gy = (baseY / dotPitch).rounded() * dotPitch
            context.fill(Path(CGRect(x: gx, y: gy, width: 2.0, height: 2.0)), with: .color(ink.opacity(alpha * 1.15)))
            x += dotPitch * 1.4
        }

        // Distant Islamic Dome + Twin Minarets centered softly on the horizon
        let midX = size.width * 0.50
        let domeR: CGFloat = min(54, size.width * 0.065)
        let baseH = groundY - 8
        // Pointed Islamic dome
        var dx: CGFloat = -domeR
        while dx <= domeR {
            let norm = abs(dx) / domeR
            let archH = sqrt(max(0, 1.0 - norm * norm)) * domeR * 1.12
            let spireBoost = max(0, (1.0 - norm * 3.5)) * 10.0
            var y: CGFloat = 0
            while y < archH + spireBoost {
                let gx = ((midX + dx) / dotPitch).rounded() * dotPitch
                let gy = ((baseH - y) / dotPitch).rounded() * dotPitch
                context.fill(Path(CGRect(x: gx, y: gy, width: 2.1, height: 2.1)), with: .color(ink.opacity(alpha)))
                y += dotPitch
            }
            dx += dotPitch
        }
        // Twin slender minarets flanking the dome
        for sign in [-1.0, 1.0] {
            let mx = midX + CGFloat(sign) * (domeR * 1.75)
            stampHalftoneSegment(
                context: &context,
                from: CGPoint(x: mx, y: baseH),
                to: CGPoint(x: mx, y: baseH - domeR * 1.95),
                radiusStart: 5.5,
                radiusEnd: 2.5,
                pitch: dotPitch,
                ink: ink,
                alpha: alpha * 1.1
            )
        }
    }

    private func drawHalftoneMountedKnight(
        context: inout GraphicsContext,
        origin: CGPoint,
        scale s: CGFloat,
        facingRight: Bool,
        phase: Double,
        dotPitch: CGFloat,
        ink: Color,
        alpha: Double,
        hasBanner: Bool
    ) {
        let dir: CGFloat = facingRight ? 1.0 : -1.0
        func pt(_ rx: CGFloat, _ ry: CGFloat) -> CGPoint {
            CGPoint(x: origin.x + rx * dir * s, y: origin.y + ry * s)
        }

        // Natural rhythmic vertical gallop bounce
        let bounce = CGFloat(sin(phase * 2.0)) * 3.6
        let torsoY: CGFloat = -56 + bounce

        // 1. Arabian Warhorse Barrel / Chest / Croup
        let croup = pt(-28, torsoY + 1)
        let chest = pt(26, torsoY - 3)
        stampHalftoneSegment(context: &context, from: croup, to: chest, radiusStart: 15.5 * s, radiusEnd: 16.5 * s, pitch: dotPitch, ink: ink, alpha: alpha)

        // 2. Proud Arched Arabian Neck & Head
        let neckMid = pt(41, torsoY - 22)
        let headPoll = pt(49, torsoY - 40)
        let muzzle = pt(63, torsoY - 28)
        stampHalftoneSegment(context: &context, from: chest, to: neckMid, radiusStart: 12.5 * s, radiusEnd: 8.5 * s, pitch: dotPitch, ink: ink, alpha: alpha)
        stampHalftoneSegment(context: &context, from: neckMid, to: headPoll, radiusStart: 8.5 * s, radiusEnd: 6.5 * s, pitch: dotPitch, ink: ink, alpha: alpha)
        stampHalftoneSegment(context: &context, from: headPoll, to: muzzle, radiusStart: 6.2 * s, radiusEnd: 3.4 * s, pitch: dotPitch, ink: ink, alpha: alpha)

        // Dynamic Wind-Swept Mane & Flowing Arabian Tail
        for m in 0..<4 {
            let u = CGFloat(m) / 3.0
            let mBase = pt(28 + u * 18, torsoY - 10 - u * 28)
            let wave = CGFloat(sin(phase * 1.4 - Double(m) * 0.9)) * 4.0
            let mTip = pt(16 + u * 15, torsoY - 6 - u * 26 + wave)
            stampHalftoneSegment(context: &context, from: mBase, to: mTip, radiusStart: 3.6 * s, radiusEnd: 1.5 * s, pitch: dotPitch, ink: ink, alpha: alpha * 0.78)
        }
        let tailMid = pt(-46, torsoY + 5 + CGFloat(sin(phase * 1.3)) * 5.5)
        let tailTip = pt(-66, torsoY + 17 + CGFloat(cos(phase * 1.3)) * 8.5)
        stampHalftoneSegment(context: &context, from: croup, to: tailMid, radiusStart: 5.5 * s, radiusEnd: 3.8 * s, pitch: dotPitch, ink: ink, alpha: alpha * 0.85)
        stampHalftoneSegment(context: &context, from: tailMid, to: tailTip, radiusStart: 3.6 * s, radiusEnd: 1.6 * s, pitch: dotPitch, ink: ink, alpha: alpha * 0.65)

        // 3. Four Articulated Galloping Legs (4-beat Arabian gallop cycle)
        let legSpecs: [(hipX: CGFloat, phaseOff: Double, isFront: Bool, shade: Double)] = [
            (-26, 0.0, false, 0.92),
            (-18, 1.35, false, 0.62),
            (22, 3.15, true, 0.95),
            (15, 4.45, true, 0.64)
        ]
        for leg in legSpecs {
            let swing = sin(phase + leg.phaseOff)
            let bend = max(0, cos(phase + leg.phaseOff))
            let hip = pt(leg.hipX, torsoY + 10)
            let kneeX = leg.hipX + CGFloat(swing) * (leg.isFront ? 18.0 : 16.0)
            let kneeY = torsoY + 34 - CGFloat(bend) * 8.0
            let hoofX = kneeX + CGFloat(swing) * 14.0 - (leg.isFront ? CGFloat(bend) * 10.0 : -CGFloat(bend) * 6.0)
            let hoofY = min(0, torsoY + 56 - CGFloat(bend) * 14.0)
            let knee = pt(kneeX, kneeY)
            let hoof = pt(hoofX, hoofY)
            stampHalftoneSegment(context: &context, from: hip, to: knee, radiusStart: 6.2 * s, radiusEnd: 3.8 * s, pitch: dotPitch, ink: ink, alpha: alpha * leg.shade)
            stampHalftoneSegment(context: &context, from: knee, to: hoof, radiusStart: 3.6 * s, radiusEnd: 2.3 * s, pitch: dotPitch, ink: ink, alpha: alpha * leg.shade)
        }

        // 4. Noble Mounted Sahaba Warrior-Scholar Rider
        let saddle = pt(-4, torsoY - 14)
        let shoulder = pt(0, torsoY - 46)
        let headCenter = pt(2, torsoY - 60)
        // Rider torso + seated leg
        stampHalftoneSegment(context: &context, from: saddle, to: shoulder, radiusStart: 9.0 * s, radiusEnd: 10.5 * s, pitch: dotPitch, ink: ink, alpha: alpha)
        stampHalftoneSegment(context: &context, from: saddle, to: pt(5, torsoY + 11), radiusStart: 6.0 * s, radiusEnd: 3.8 * s, pitch: dotPitch, ink: ink, alpha: alpha * 0.92)
        // Traditional Wrapped Turban (Imamah) + Flowing Tail Ribbons
        stampHalftoneSegment(context: &context, from: pt(-4, torsoY - 61), to: pt(7, torsoY - 62), radiusStart: 7.5 * s, radiusEnd: 7.0 * s, pitch: dotPitch, ink: ink, alpha: alpha)
        let ribbonEnd = pt(-20, torsoY - 52 + CGFloat(sin(phase * 1.6)) * 4.5)
        stampHalftoneSegment(context: &context, from: pt(-6, torsoY - 58), to: ribbonEnd, radiusStart: 3.0 * s, radiusEnd: 1.5 * s, pitch: dotPitch, ink: ink, alpha: alpha * 0.80)

        // Billowing Warrior Cloak / Cape streaming dramatically behind the rider
        let cloakMid = pt(-28, torsoY - 34 + CGFloat(sin(phase * 1.5)) * 5.0)
        let cloakTail = pt(-58, torsoY - 22 + CGFloat(cos(phase * 1.5 + 0.8)) * 9.0)
        stampHalftoneSegment(context: &context, from: shoulder, to: cloakMid, radiusStart: 9.5 * s, radiusEnd: 7.5 * s, pitch: dotPitch, ink: ink, alpha: alpha * 0.86)
        stampHalftoneSegment(context: &context, from: cloakMid, to: cloakTail, radiusStart: 7.0 * s, radiusEnd: 2.5 * s, pitch: dotPitch, ink: ink, alpha: alpha * 0.68)

        // 5. Raised Lance / War Standard with Rippling Islamic Pennant Banner (or Curved Shamshir)
        let hand = pt(16, torsoY - 40)
        stampHalftoneSegment(context: &context, from: shoulder, to: hand, radiusStart: 4.5 * s, radiusEnd: 3.4 * s, pitch: dotPitch, ink: ink, alpha: alpha)

        if hasBanner {
            let lanceBase = pt(10, torsoY - 8)
            let lanceTip = pt(26, torsoY - 122)
            stampHalftoneSegment(context: &context, from: lanceBase, to: lanceTip, radiusStart: 2.2 * s, radiusEnd: 1.7 * s, pitch: dotPitch, ink: ink, alpha: alpha * 0.95)

            // Rippling Halftone War Banner / Standard flowing from lance tip
            let bannerSegs = 12
            for b in 0..<bannerSegs {
                let u = CGFloat(b) / CGFloat(bannerSegs - 1)
                let wave = CGFloat(sin(phase * 1.8 - Double(u) * 4.2)) * (2.5 + u * 9.0)
                let bx = 25 - u * 54
                let byTop = torsoY - 118 + wave
                let bHeight = (1.0 - u * 0.48) * 20.0
                stampHalftoneSegment(
                    context: &context,
                    from: pt(bx, byTop),
                    to: pt(bx, byTop + bHeight),
                    radiusStart: 2.4 * s,
                    radiusEnd: 2.4 * s,
                    pitch: dotPitch,
                    ink: ink,
                    alpha: alpha * (0.92 - Double(u) * 0.35)
                )
            }
        } else {
            // Raised curved Shamshir sword silhouette
            let swordMid = pt(28, torsoY - 58)
            let swordTip = pt(20, torsoY - 78)
            stampHalftoneSegment(context: &context, from: hand, to: swordMid, radiusStart: 2.4 * s, radiusEnd: 2.0 * s, pitch: dotPitch, ink: ink, alpha: alpha * 0.9)
            stampHalftoneSegment(context: &context, from: swordMid, to: swordTip, radiusStart: 2.0 * s, radiusEnd: 1.3 * s, pitch: dotPitch, ink: ink, alpha: alpha * 0.85)
        }
        _ = headCenter
    }
}

// MARK: - Apple macOS 26/27 Neutral Clear Liquid Glass Surface Primitives

extension View {
    /// True Apple Neutral Clear Liquid Glass (zero blue/beige tint — crisp white specular rim)
    @ViewBuilder
    func earthOneLiquidGlass(
        cornerRadius: CGFloat = 22,
        palette: EarthOnePalette,
        interactive: Bool = false,
        clearStyle: Bool = false
    ) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        if #available(macOS 26.0, *) {
            self
                .background(
                    shape.fill(palette.titaniumSheen.opacity(clearStyle ? 0.38 : 0.72))
                )
                .glassEffect(
                    interactive
                        ? (clearStyle ? .clear.interactive() : .regular.interactive())
                        : (clearStyle ? .clear : .regular),
                    in: shape
                )
                .overlay(
                    shape.stroke(palette.titaniumBezel, lineWidth: 0.9)
                )
                .shadow(color: palette.shadowColor, radius: 18, x: 0, y: 8)
        } else {
            self
                .background(.ultraThinMaterial, in: shape)
                .background(palette.titaniumSheen, in: shape)
                .overlay(shape.stroke(palette.titaniumBezel, lineWidth: 0.9))
                .shadow(color: palette.shadowColor, radius: 18, x: 0, y: 8)
        }
    }

    /// True Apple Neutral Liquid Glass Capsule (active state = pure matte ink black pill!)
    @ViewBuilder
    func earthOneGlassCapsule(
        palette: EarthOnePalette,
        interactive: Bool = true,
        emphasized: Bool = false
    ) -> some View {
        if emphasized {
            self
                .background(palette.inkButton, in: Capsule())
                .overlay(Capsule().stroke(Color.white.opacity(palette.isDark ? 0.25 : 0.14), lineWidth: 0.6))
                .shadow(color: palette.shadowColor, radius: 8, y: 3)
        } else if #available(macOS 26.0, *) {
            self
                .background(Capsule().fill(palette.titaniumSheen.opacity(0.6)))
                .glassEffect(interactive ? .regular.interactive() : .regular, in: Capsule())
                .overlay(Capsule().stroke(palette.titaniumBezel, lineWidth: 0.85))
        } else {
            self
                .background(.ultraThinMaterial, in: Capsule())
                .overlay(Capsule().stroke(palette.titaniumBezel, lineWidth: 0.85))
        }
    }
}

// MARK: - Editorial Monochrome ONE Brand Mark (Sharkode-inspired Serif Italic Craft)

struct OneBrandMark: View {
    let palette: EarthOnePalette
    var fontSize: CGFloat = 17

    var body: some View {
        HStack(spacing: 8) {
            ZStack {
                Circle()
                    .fill(palette.surface)
                    .frame(width: 24, height: 24)
                    .overlay(Circle().stroke(palette.border, lineWidth: 0.8))
                Image(systemName: "circle.dotted.and.circle")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(palette.primaryText)
            }
            Text("Earth One")
                .font(.system(size: fontSize, weight: .bold, design: .serif))
                .italic()
                .tracking(-0.3)
                .foregroundStyle(palette.primaryText)
        }
    }
}

// MARK: - Swiss Editorial × Apple Neutral Liquid Glass Root Shell

struct EarthOneNativeRootView: View {
    @ObservedObject var state: JarvisAppState
    @ObservedObject private var store = EarthOneAppStore.shared
    @ObservedObject private var libraryStore = EarthOneLibraryStore.shared
    @ObservedObject private var hubStore = EarthOneAIHubStore.shared

    var body: some View {
        let p = store.palette
        ZStack {
            // 1. Live macOS Behind-Window Glass Base
            EarthOneVibrancyView(
                material: store.isDarkMode ? .hudWindow : .underWindowBackground,
                blendingMode: .behindWindow,
                emphasized: false
            )
            .ignoresSafeArea()

            // 2. Neutral Platinum Paper / Matte Obsidian Canvas + Architectural Micro-Grid
            p.canvas.opacity(0.84)
                .ignoresSafeArea()

            ArchitecturalMicroGridView(isDark: store.isDarkMode, spacing: 14)
                .ignoresSafeArea()

            // 3. Concentric Floating Neutral Liquid Glass Sidebar + Edge-to-Edge Open Canvas
            HStack(spacing: 10) {
                EarthOneWorldClassSidebar(store: store, state: state, hub: hubStore)
                    .padding(.leading, 10)
                    .padding(.vertical, 10)

                VStack(spacing: 0) {
                    EarthOneMinimalTopBar(store: store, state: state, hub: hubStore)

                    ZStack {
                        Color.clear
                        switch store.selectedTab {
                        case .globe:
                            OneHomeEditorialView(store: store, state: state, hub: hubStore)
                        case .aihub:
                            CompleteAIHubView(hub: hubStore, palette: p)
                        case .macConsole:
                            JarvisUnifiedConsoleView(hub: hubStore, state: state, palette: p)
                        case .library:
                            CompleteLibraryView(lib: libraryStore, palette: p)
                        case .arabicLearning:
                            EarthOneLanguageHubRootView(store: store)
                        case .interpreter:
                            EarthOneInterpreterStudioView(store: store)
                        case .chat:
                            MessagesEditorialView(store: store)
                        case .knowledge:
                            KnowledgeEditorialView(store: store)
                        case .oneSearch:
                            SearchEditorialView(store: store, state: state)
                        case .call:
                            CallEditorialView(store: store, state: state)
                        case .settings:
                            SettingsEditorialView(store: store, state: state)
                        case .profile:
                            ProfileEditorialView(store: store)
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                .background(Color.clear)
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                .padding(.top, 8)
                .padding(.trailing, 10)
                .padding(.bottom, 8)
            }

            if let activeBook = libraryStore.activeReaderBook {
                CompleteBookReaderOverlay(lib: libraryStore, book: activeBook)
            } else if let rTitle = store.readerTitle {
                OpenBookSpreadReader(store: store, title: rTitle)
            }
        }
        .frame(minWidth: 1120, minHeight: 740)
        .preferredColorScheme(store.isDarkMode ? .dark : .light)
        .onReceive(NotificationCenter.default.publisher(for: .earthOneSwitchMainTab)) { note in
            if let t = note.userInfo?["tab"] as? String {
                switch t {
                case "aihub": store.selectedTab = .aihub
                case "jarvis", "mac-console", "console":
                    JarvisUnifiedIslandController.shared.show(startVoice: false, showInput: true, expandPower: false)
                case "library": store.selectedTab = .library
                case "arabic-learning", "language": store.selectedTab = .arabicLearning
                case "interpreter", "translate": store.selectedTab = .interpreter
                case "globe", "home": store.selectedTab = .globe
                default: break
                }
            }
        }
    }
}

// MARK: - Collapsible World-Class macOS Sidebar (ChatGPT / Gemini Desktop Architecture)

struct EarthOneWorldClassSidebar: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState
    @ObservedObject var hub: EarthOneAIHubStore

    private let navItems: [(EarthOneTab, String, String)] = [
        (.globe, "leaf", "庭院"),
        (.library, "books.vertical", "书库"),
        (.aihub, "sparkles", "AI 中心"),
        (.arabicLearning, "graduationcap", "语言中心"),
        (.interpreter, "character.bubble", "实时翻译"),
    ]

    var body: some View {
        let p = store.palette
        let expanded = store.sidebarExpanded

        VStack(alignment: .leading, spacing: 0) {
            // Top Brand & Collapse Toggle
            HStack(spacing: 8) {
                if expanded {
                    Button { store.selectedTab = .aihub } label: {
                        OneBrandMark(palette: p, fontSize: 14.5)
                    }
                    .buttonStyle(.plain)
                    Spacer()
                }
                Button {
                    withAnimation(.spring(response: 0.24, dampingFraction: 0.86)) {
                        store.sidebarExpanded.toggle()
                    }
                } label: {
                    Image(systemName: "sidebar.left")
                        .font(.system(size: 14, weight: .regular))
                        .foregroundStyle(p.secondaryText)
                        .frame(width: 30, height: 30)
                        .background(p.primaryText.opacity(0.04), in: RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)
                .help(expanded ? "收起侧栏" : "展开侧栏")
            }
            .padding(.horizontal, expanded ? 14 : 16)
            .padding(.top, 38)
            .padding(.bottom, 12)

            // Primary Hero CTA: Pure Matte Black Capsule (+ 新对话)
            Button {
                store.selectedTab = .aihub
                hub.resetMessages()
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "plus")
                        .font(.system(size: 12.5, weight: .semibold))
                    if expanded {
                        Text("新对话")
                            .font(.system(size: 13, weight: .medium))
                        Spacer()
                        Text("⌘N")
                            .font(.system(size: 10.5, design: .monospaced))
                            .opacity(0.65)
                    }
                }
                .foregroundStyle(p.inkButtonText)
                .padding(.horizontal, expanded ? 14 : 0)
                .frame(maxWidth: .infinity)
                .frame(minHeight: 38)
                .earthOneGlassCapsule(palette: p, interactive: true, emphasized: true)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, expanded ? 12 : 12)
            .padding(.bottom, 14)
            .help("开启全新 AI 对话")

            // Clean Monochrome Navigation List inside Nested Frosted Glass Group
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(navItems, id: \.0.id) { tab, icon, title in
                        let active = store.selectedTab == tab
                        Button {
                            withAnimation(.spring(response: 0.26, dampingFraction: 0.86)) {
                                store.selectedTab = tab
                            }
                        } label: {
                            HStack(spacing: 11) {
                                Image(systemName: icon)
                                    .font(.system(size: 13.5, weight: active ? .semibold : .regular))
                                    .foregroundStyle(active ? p.primaryText : p.secondaryText)
                                    .frame(width: 20)
                                if expanded {
                                    Text(title)
                                        .font(.system(size: 13, weight: active ? .semibold : .regular))
                                        .foregroundStyle(active ? p.primaryText : p.secondaryText)
                                        .lineLimit(1)
                                    Spacer(minLength: 0)
                                }
                            }
                            .padding(.horizontal, expanded ? 12 : 0)
                            .frame(maxWidth: .infinity, alignment: expanded ? .leading : .center)
                            .frame(minHeight: 38)
                            .background(
                                active ? p.surfaceElevated : Color.clear,
                                in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .stroke(active ? p.border : Color.clear, lineWidth: 0.6)
                            )
                        }
                        .buttonStyle(.plain)
                        .help(title)
                    }

                    // Recent AI Center Conversations (when sidebar expanded)
                    if expanded && !hub.sessions.isEmpty {
                        Text("最近对话")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(p.secondaryText.opacity(0.75))
                            .padding(.horizontal, 11)
                            .padding(.top, 16)
                            .padding(.bottom, 4)

                        ForEach(hub.sessions.prefix(8)) { session in
                            let isCurrent = (hub.currentSessionId == session.id && store.selectedTab == .aihub)
                            Button {
                                store.selectedTab = .aihub
                                Task { await hub.openSession(session) }
                            } label: {
                                HStack(spacing: 8) {
                                    Image(systemName: "bubble.left")
                                        .font(.system(size: 11))
                                        .foregroundStyle(p.secondaryText.opacity(0.7))
                                    Text(session.title)
                                        .font(.system(size: 12, weight: isCurrent ? .medium : .regular))
                                        .foregroundStyle(isCurrent ? p.primaryText : p.secondaryText)
                                        .lineLimit(1)
                                    Spacer(minLength: 0)
                                }
                                .padding(.horizontal, 11)
                                .frame(height: 30)
                                .background(
                                    isCurrent ? p.primaryText.opacity(store.isDarkMode ? 0.09 : 0.05) : Color.clear,
                                    in: RoundedRectangle(cornerRadius: 8)
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(.horizontal, expanded ? 10 : 14)
            }

            Spacer(minLength: 8)

            // Serene Bottom Footer (Account + Theme + Settings)
            VStack(spacing: 4) {
                Divider().overlay(p.border.opacity(0.6)).padding(.bottom, 6)

                HStack(spacing: 6) {
                    Button { store.selectedTab = .profile } label: {
                        HStack(spacing: 8) {
                            ZStack {
                                Circle()
                                    .fill(p.accent.opacity(0.16))
                                    .frame(width: 26, height: 26)
                                Image(systemName: "person.fill")
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(p.accent)
                            }
                            if expanded {
                                Text(store.currentUser?.displayName ?? "我的账号")
                                    .font(.system(size: 12.5, weight: .medium))
                                    .foregroundStyle(p.primaryText)
                                    .lineLimit(1)
                                Spacer(minLength: 0)
                            }
                        }
                        .padding(.horizontal, expanded ? 8 : 0)
                        .frame(maxWidth: .infinity, alignment: expanded ? .leading : .center)
                        .frame(height: 34)
                        .background(store.selectedTab == .profile ? p.primaryText.opacity(0.06) : Color.clear, in: RoundedRectangle(cornerRadius: 9))
                    }
                    .buttonStyle(.plain)
                    .help("账号与云端同步")

                    if expanded {
                        Button { store.isDarkMode.toggle() } label: {
                            Image(systemName: store.isDarkMode ? "sun.max" : "moon")
                                .font(.system(size: 13))
                                .foregroundStyle(p.secondaryText)
                                .frame(width: 30, height: 30)
                                .background(p.primaryText.opacity(0.04), in: RoundedRectangle(cornerRadius: 8))
                        }
                        .buttonStyle(.plain)
                        .help(store.isDarkMode ? "切换明亮模式" : "切换深邃暗黑模式")

                        Button { store.selectedTab = .settings } label: {
                            Image(systemName: "gearshape")
                                .font(.system(size: 13))
                                .foregroundStyle(p.secondaryText)
                                .frame(width: 30, height: 30)
                                .background(p.primaryText.opacity(0.04), in: RoundedRectangle(cornerRadius: 8))
                        }
                        .buttonStyle(.plain)
                        .help("设置")
                    }
                }
            }
            .padding(.horizontal, expanded ? 10 : 12)
            .padding(.bottom, 12)
        }
        .frame(width: expanded ? 232 : 68)
        .earthOneLiquidGlass(cornerRadius: 22, palette: p, interactive: false, clearStyle: false)
    }
}

// MARK: - Single Unified Borderless Floating Top Bar

struct EarthOneMinimalTopBar: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject private var wakeEngine = JarvisAlwaysOnWakeEngine.shared

    var body: some View {
        let p = store.palette
        HStack(spacing: 12) {
            // Left: Serene Page Identity
            HStack(spacing: 8) {
                Text(store.selectedTab == .aihub ? "ONE AI" : store.selectedTab.titleZH)
                    .font(.system(size: 14, weight: .semibold, design: .rounded))
                    .foregroundStyle(p.primaryText)

                if store.selectedTab == .aihub && !hub.messages.isEmpty {
                    Text(hub.activeSessionTitle)
                        .font(.system(size: 12, weight: .regular))
                        .foregroundStyle(p.secondaryText)
                        .lineLimit(1)
                        .frame(maxWidth: 260, alignment: .leading)
                }
            }

            Spacer()

            // Right: Ultra-Minimal Floating J.A.R.V.I.S. Pill + Live Voice + Quick Search
            HStack(spacing: 8) {
                Button {
                    JarvisUnifiedIslandController.shared.toggle(startVoice: true)
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "laptopcomputer")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(p.primaryText)
                        Text("Mac · 贾维斯")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(p.primaryText)
                        Image(systemName: "chevron.down")
                            .font(.system(size: 9.5, weight: .semibold))
                            .foregroundStyle(p.secondaryText)
                    }
                    .padding(.horizontal, 13)
                    .padding(.vertical, 6)
                    .earthOneGlassCapsule(palette: p, interactive: true)
                }
                .buttonStyle(.plain)
                .help("呼出苹果液态玻璃贾维斯灵动岛（⌥ Space · 自主推理操控 Mac）")

                Button {
                    wakeEngine.toggle()
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: wakeEngine.isEnabled ? "waveform" : "mic")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(wakeEngine.isEnabled ? p.accent : p.secondaryText)
                        if wakeEngine.isEnabled {
                            Text("语音待命")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(p.accent)
                        }
                    }
                    .padding(.horizontal, 9)
                    .padding(.vertical, 5.5)
                    .background(wakeEngine.isEnabled ? p.accent.opacity(0.10) : p.surface, in: Capsule())
                }
                .buttonStyle(.plain)
                .help(wakeEngine.isEnabled ? "随时喊「贾维斯」已开启" : "开启免动手语音唤醒")

                if store.selectedTab == .aihub {
                    Button {
                        withAnimation(.easeInOut(duration: 0.18)) { hub.showSessionsSidebar.toggle() }
                    } label: {
                        Image(systemName: "clock.arrow.circlepath")
                            .font(.system(size: 12.5))
                            .foregroundStyle(hub.showSessionsSidebar ? p.accent : p.secondaryText)
                            .frame(width: 28, height: 28)
                            .background(hub.showSessionsSidebar ? p.accent.opacity(0.12) : p.surface, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .help("历史对话侧栏（支持搜索与删除）")

                    Button {
                        AIHubFullDuplexLiveVoiceSession.shared.openAndConnect()
                    } label: {
                        Image(systemName: "waveform.and.mic")
                            .font(.system(size: 12.5))
                            .foregroundStyle(p.accent)
                            .frame(width: 28, height: 28)
                            .background(p.accent.opacity(0.10), in: Circle())
                    }
                    .buttonStyle(.plain)
                    .help("全双工实时语音通话")

                    Button {
                        withAnimation(.easeInOut(duration: 0.18)) { hub.showWorkbenchDrawer.toggle() }
                    } label: {
                        HStack(spacing: 3) {
                            Image(systemName: "rectangle.stack").font(.system(size: 11.5))
                            if !hub.artifacts.isEmpty {
                                Text("\(hub.artifacts.count)").font(.system(size: 10.5, weight: .semibold))
                            }
                        }
                        .foregroundStyle(hub.showWorkbenchDrawer ? p.accent : p.secondaryText)
                        .padding(.horizontal, 8)
                        .frame(height: 28)
                        .background(hub.showWorkbenchDrawer ? p.accent.opacity(0.12) : p.surface, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .help("打开/收起右侧作品画布")

                    Button {
                        hub.voiceOutput.toggle()
                        if !hub.voiceOutput { EarthOneHumanVoiceEngine.shared.stop() }
                    } label: {
                        Image(systemName: hub.voiceOutput ? "speaker.wave.2.fill" : "speaker.slash")
                            .font(.system(size: 12))
                            .foregroundStyle(hub.voiceOutput ? p.accent : p.secondaryText)
                            .frame(width: 28, height: 28)
                            .background(hub.voiceOutput ? p.accent.opacity(0.12) : p.surface, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .help(hub.voiceOutput ? "自动语音播报已开启" : "开启自动语音播报")

                    Button {
                        hub.showStudioSheet = true
                    } label: {
                        Image(systemName: "slider.horizontal.3")
                            .font(.system(size: 12.5))
                            .foregroundStyle(p.secondaryText)
                            .frame(width: 28, height: 28)
                            .background(p.surface, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .help("AI 工作室：记忆、技能、MCP、探针与模型配置")
                }
            }
        }
        .padding(.horizontal, 22)
        .frame(height: 50)
        .background(Color.clear)
    }
}

// MARK: - 1. World-Class Eastern Minimalist Home + Live Sumi-e Ink-Wash Koi Pond (v51.0.0)

struct SumiInkKoiPondView: View {
    let isDarkMode: Bool

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60.0)) { timeline in
            let t = timeline.date.timeIntervalSinceReferenceDate
            Canvas { context, size in
                guard size.width > 40, size.height > 40 else { return }

                // Soft misty ink-water horizon fade at the bottom
                let waterColor = isDarkMode
                    ? Color(red: 0.72, green: 0.78, blue: 0.84)
                    : Color(red: 0.14, green: 0.15, blue: 0.17)

                // Subtle expanding ink ripples
                for i in 0..<3 {
                    let phase = (t * 0.22 + Double(i) * 0.33).truncatingRemainder(dividingBy: 1.0)
                    let rx = size.width * (0.22 + Double(i) * 0.28) + sin(t * 0.3 + Double(i)) * 28
                    let ry = size.height * (0.56 + (i == 1 ? 0.12 : -0.06))
                    let radius = 12 + phase * 64
                    let alpha = (1.0 - phase) * (isDarkMode ? 0.11 : 0.08)
                    let rect = CGRect(x: rx - radius, y: ry - radius * 0.45, width: radius * 2, height: radius * 0.9)
                    context.stroke(
                        Path(ellipseIn: rect),
                        with: .color(waterColor.opacity(alpha)),
                        lineWidth: 0.9
                    )
                }

                // Draw companion misty gray ink fish (slower, deeper layer)
                drawInkKoi(
                    context: &context,
                    size: size,
                    t: t * 0.34 + 2.4,
                    centerYRatio: 0.64,
                    ampXRatio: 0.36,
                    ampYRatio: 0.18,
                    scale: 0.76,
                    inkBase: isDarkMode ? Color.white.opacity(0.24) : Color(red: 0.24, green: 0.25, blue: 0.28).opacity(0.32),
                    hasVermilionCrown: false
                )

                // Draw primary Sumi-e ink-wash koi fish (rich calligraphy black ink + vermilion seal spot)
                drawInkKoi(
                    context: &context,
                    size: size,
                    t: t * 0.42,
                    centerYRatio: 0.54,
                    ampXRatio: 0.40,
                    ampYRatio: 0.22,
                    scale: 1.0,
                    inkBase: isDarkMode ? Color(red: 0.86, green: 0.88, blue: 0.92).opacity(0.58) : Color(red: 0.10, green: 0.11, blue: 0.13).opacity(0.76),
                    hasVermilionCrown: true
                )
            }
        }
        .allowsHitTesting(false)
    }

    private func koiPathPoint(t: Double, size: CGSize, centerYRatio: Double, ampXRatio: Double, ampYRatio: Double) -> CGPoint {
        // Smooth Lissajous figure-8 glide across the bottom pond
        let cx = size.width * 0.5
        let cy = size.height * centerYRatio
        let x = cx + CGFloat(sin(t)) * (size.width * ampXRatio)
        let y = cy + CGFloat(sin(t * 2.0) * 0.65 + cos(t * 0.7) * 0.35) * (size.height * ampYRatio)
        return CGPoint(x: x, y: y)
    }

    private func drawInkKoi(
        context: inout GraphicsContext,
        size: CGSize,
        t: Double,
        centerYRatio: Double,
        ampXRatio: Double,
        ampYRatio: Double,
        scale: CGFloat,
        inkBase: Color,
        hasVermilionCrown: Bool
    ) {
        let segments = 15
        let dt = 0.042
        var spine: [CGPoint] = []
        spine.reserveCapacity(segments)

        for i in 0..<segments {
            let st = t - Double(i) * dt
            let base = koiPathPoint(t: st, size: size, centerYRatio: centerYRatio, ampXRatio: ampXRatio, ampYRatio: ampYRatio)
            let ahead = koiPathPoint(t: st + 0.015, size: size, centerYRatio: centerYRatio, ampXRatio: ampXRatio, ampYRatio: ampYRatio)
            let dx = ahead.x - base.x
            let dy = ahead.y - base.y
            let len = max(0.001, hypot(dx, dy))
            let nx = -dy / len
            let ny = dx / len
            // Natural sinusoidal tail undulation growing toward tail
            let ratio = Double(i) / Double(segments - 1)
            let sway = CGFloat(sin(t * 7.2 - Double(i) * 0.65)) * (1.2 + CGFloat(ratio * ratio) * 9.5) * scale
            spine.append(CGPoint(x: base.x + nx * sway, y: base.y + ny * sway))
        }

        // 1. Faint calligraphic ink wake trail behind the tail
        var wake = Path()
        for idx in 0..<spine.count {
            if idx == 0 { wake.move(to: spine[idx]) }
            else { wake.addLine(to: spine[idx]) }
        }
        context.stroke(
            wake,
            with: .color(inkBase.opacity(0.14)),
            style: StrokeStyle(lineWidth: 10 * scale, lineCap: .round, lineJoin: .round)
        )

        // 2. Flowing translucent pectoral fins near segment 3
        if spine.count > 5 {
            let pHead = spine[1]
            let pBody = spine[3]
            let angle = atan2(pHead.y - pBody.y, pHead.x - pBody.x)
            for side in [-1.0, 1.0] {
                let finAngle = angle + side * (2.25 + sin(t * 5.0) * 0.14)
                let tip = CGPoint(
                    x: pBody.x + CGFloat(cos(finAngle)) * 18 * scale,
                    y: pBody.y + CGFloat(sin(finAngle)) * 18 * scale
                )
                let ctrl = CGPoint(
                    x: pBody.x + CGFloat(cos(finAngle - side * 0.45)) * 13 * scale,
                    y: pBody.y + CGFloat(sin(finAngle - side * 0.45)) * 13 * scale
                )
                var fin = Path()
                fin.move(to: pBody)
                fin.addQuadCurve(to: tip, control: ctrl)
                fin.addQuadCurve(to: spine[4], control: pBody)
                fin.closeSubpath()
                context.fill(fin, with: .color(inkBase.opacity(0.32)))
            }
        }

        // 3. Soft forked sumi-e ink tail fin
        if spine.count >= segments {
            let tailBase = spine[segments - 3]
            let tailEnd = spine[segments - 1]
            let tailAngle = atan2(tailEnd.y - tailBase.y, tailEnd.x - tailBase.x)
            for lobe in [-1.0, 1.0] {
                let a = tailAngle + lobe * (0.42 + sin(t * 7.2) * 0.08)
                let tip = CGPoint(
                    x: tailEnd.x + CGFloat(cos(a)) * 19 * scale,
                    y: tailEnd.y + CGFloat(sin(a)) * 19 * scale
                )
                let mid = CGPoint(
                    x: tailEnd.x + CGFloat(cos(a - lobe * 0.18)) * 11 * scale,
                    y: tailEnd.y + CGFloat(sin(a - lobe * 0.18)) * 11 * scale
                )
                var tailPath = Path()
                tailPath.move(to: tailBase)
                tailPath.addQuadCurve(to: tip, control: mid)
                tailPath.addLine(to: tailEnd)
                tailPath.closeSubpath()
                context.fill(tailPath, with: .color(inkBase.opacity(0.38)))
            }
        }

        // 4. Layered calligraphic brush body droplets along spine
        for i in 0..<spine.count {
            let u = CGFloat(i) / CGFloat(spine.count - 1)
            // Classic koi silhouette: full head/shoulders tapering smoothly to tail
            let widthProfile: CGFloat
            if u < 0.22 {
                widthProfile = 0.58 + (u / 0.22) * 0.42
            } else {
                widthProfile = max(0.14, 1.0 - pow((u - 0.22) / 0.78, 1.25) * 0.86)
            }
            let r = 8.4 * scale * widthProfile
            let pt = spine[i]
            let circle = Path(ellipseIn: CGRect(x: pt.x - r, y: pt.y - r, width: r * 2, height: r * 2))
            let segAlpha = Double(1.0 - u * 0.42)
            context.fill(circle, with: .color(inkBase.opacity(segAlpha)))
        }

        // 5. Traditional Chinese vermilion crown mark (丹顶朱砂印) on lead koi
        if hasVermilionCrown, let head = spine.first, spine.count > 2 {
            let crownPt = CGPoint(x: (head.x + spine[1].x) * 0.5, y: (head.y + spine[1].y) * 0.5)
            let cr: CGFloat = 4.2 * scale
            let vermilion = Color(red: 0.78, green: 0.22, blue: 0.18)
            context.fill(
                Path(ellipseIn: CGRect(x: crownPt.x - cr, y: crownPt.y - cr, width: cr * 2, height: cr * 2)),
                with: .color(vermilion.opacity(isDarkMode ? 0.85 : 0.78))
            )
        }
    }
}

struct OneHomeEditorialView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState
    @ObservedObject var hub: EarthOneAIHubStore

    private var greetingText: String {
        let hour = Calendar.current.component(.hour, from: store.now)
        if hour < 6 { return "夜深了，静候差遣" }
        if hour < 12 { return "早安，今日想创造什么" }
        if hour < 18 { return "午后安好，随时开始" }
        return "晚安，今日想探索什么"
    }

    var body: some View {
        let p = store.palette
        ZStack {
            // EARTH ONE Original Signature Backdrop: Patrolling Sahaba Warrior-Scholar & Arabian Warhorse Battlefield
            IslamicCavalryDotMatrixView(isDarkMode: store.isDarkMode, opacityScale: 0.96)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .offset(y: -48)

            // Zero Redundant Text — Pure Open Space + Floating Apple Neutral Liquid Glass Command & Dock
            VStack(spacing: 0) {
                Spacer()

                HStack(spacing: 10) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 13.5, weight: .regular))
                        .foregroundStyle(p.secondaryText)
                    TextField("输入指令，交给 ONE AI 或贾维斯…", text: $store.spiritPrompt)
                        .textFieldStyle(.plain)
                        .font(.system(size: 14))
                        .foregroundStyle(p.primaryText)
                        .onSubmit { submitHomePrompt() }
                    Button { submitHomePrompt() } label: {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(p.inkButtonText)
                            .frame(width: 34, height: 34)
                            .background(p.inkButton, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .disabled(store.spiritPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding(.leading, 18)
                .padding(.trailing, 7)
                .frame(height: 48)
                .frame(maxWidth: 620)
                .earthOneGlassCapsule(palette: p, interactive: false)

                Spacer().frame(height: 16)

                // Apple Neutral Liquid Glass Dock (Zero text walls!)
                HStack(spacing: 10) {
                    bentoCard(icon: "sparkles", title: "AI 中心", subtitle: "", p: p) {
                        store.selectedTab = .aihub
                    }
                    bentoCard(icon: "books.vertical", title: "书库", subtitle: "", p: p) {
                        store.selectedTab = .library
                    }
                    bentoCard(icon: "graduationcap", title: "语言中心", subtitle: "", p: p) {
                        store.selectedTab = .arabicLearning
                    }
                    bentoCard(icon: "character.bubble", title: "实时翻译", subtitle: "", p: p) {
                        store.selectedTab = .interpreter
                    }
                }
                .padding(10)
                .frame(maxWidth: 620)
                .earthOneLiquidGlass(cornerRadius: 22, palette: p, interactive: false, clearStyle: true)
                .padding(.bottom, 28)
            }
            .padding(.horizontal, 36)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func bentoCard(icon: String, title: String, subtitle: String, p: EarthOnePalette, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: icon)
                    .font(.system(size: 13.5, weight: .medium))
                    .foregroundStyle(p.primaryText)
                Text(title)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(p.primaryText)
                    .lineLimit(1)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 11)
            .frame(maxWidth: .infinity)
            .background(p.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .stroke(p.border.opacity(0.6), lineWidth: 0.6)
            )
        }
        .buttonStyle(.plain)
    }

    private func submitHomePrompt() {
        let q = store.spiritPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        store.spiritPrompt = ""
        store.selectedTab = .aihub
        hub.triggerSendPrompt(q)
    }
}

// MARK: - 2. AI Center

struct AiHubEditorialView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 26) {
                    if store.aiMessages.count <= 1 {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("我是 ONE AI")
                                .font(.system(size: 26, weight: .regular, design: .serif))
                                .foregroundStyle(p.primaryText)
                            Text("已直连云端推理模型，并原生连接本机 J.A.R.V.I.S. 控机引擎。你可以直接提问，或输入指令操控这台 Mac。")
                                .font(.system(size: 14))
                                .lineSpacing(5)
                                .foregroundStyle(p.secondaryText)
                        }
                        .padding(.top, 28)

                        HStack(spacing: 8) {
                            ForEach([
                                "梳理本周学习计划与优先级",
                                "把一段英文论文润色为学术中文",
                                "检查这台 Mac 的内存与缓存状态"
                            ], id: \.self) { sug in
                                Button(sug) { store.sendAIMessage(sug, jarvisState: state) }
                                    .font(.system(size: 12))
                                    .foregroundStyle(p.primaryText)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 7)
                                    .background(p.surfaceElevated)
                                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(p.border, lineWidth: 1))
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                                    .buttonStyle(.plain)
                            }
                        }
                    }

                    ForEach(store.aiMessages) { msg in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 6) {
                                Text(msg.isUser ? "你" : "ONE AI")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(msg.isUser ? p.secondaryText : p.primaryText)
                                if !msg.isUser {
                                    Text(store.selectedModelId)
                                        .font(.system(size: 10))
                                        .foregroundStyle(p.secondaryText)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(p.surface)
                                        .clipShape(Capsule())
                                }
                            }
                            Text(msg.text)
                                .font(.system(size: 14.5))
                                .lineSpacing(6)
                                .textSelection(.enabled)
                                .foregroundStyle(p.primaryText)
                        }
                        .padding(.vertical, 6)
                        Rectangle().fill(p.border.opacity(0.6)).frame(height: 1)
                    }

                    if store.aiBusy {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.small)
                            Text("正在思考...").font(.system(size: 12.5)).foregroundStyle(p.secondaryText)
                        }
                    }
                }
                .padding(.horizontal, 32)
                .padding(.vertical, 20)
                .frame(maxWidth: 780, alignment: .leading)
                .frame(maxWidth: .infinity)
            }

            HStack(spacing: 10) {
                Picker("", selection: $store.selectedModelId) {
                    ForEach(store.aiModels) { m in Text(m.name).tag(m.id) }
                }
                .frame(width: 140)
                .labelsHidden()

                TextField("向 ONE AI 提问，或输入 Mac 控机指令...", text: $store.aiInput)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13.5))
                    .foregroundStyle(p.primaryText)
                    .onSubmit { store.sendAIMessage(store.aiInput, jarvisState: state) }

                Button { store.sendAIMessage(store.aiInput, jarvisState: state) } label: {
                    Text("发送")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(p.inkButtonText)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 7)
                        .background(p.inkButton)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .disabled(store.aiBusy)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .frame(maxWidth: 700)
            .background(p.surfaceElevated)
            .overlay(Capsule().stroke(p.border, lineWidth: 1))
            .clipShape(Capsule())
            .shadow(color: Color.black.opacity(0.06), radius: 14, y: 4)
            .padding(.bottom, 22)
        }
    }
}

// MARK: - 3. Live Translate

struct InterpreterEditorialView: View {
    @ObservedObject var store: EarthOneAppStore
    private let langs = ["Arabic", "Chinese", "English", "Spanish", "French", "Russian"]

    var body: some View {
        let p = store.palette
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text("全球语种自动识别")
                    .font(.system(size: 12))
                    .foregroundStyle(p.primaryText)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 6)
                    .background(p.surfaceElevated)
                    .overlay(Capsule().stroke(p.border, lineWidth: 1))
                    .clipShape(Capsule())

                Image(systemName: "arrow.left.arrow.right")
                    .font(.system(size: 11))
                    .foregroundStyle(p.secondaryText)

                Picker("", selection: $store.translateTargetLang) {
                    ForEach(langs, id: \.self) { l in Text(l).tag(l) }
                }
                .frame(width: 120)
                .labelsHidden()
            }
            .padding(.top, 18)

            Spacer()

            VStack(spacing: 12) {
                Text("实时翻译")
                    .font(.system(size: 38, weight: .regular, design: .serif))
                    .foregroundStyle(p.primaryText)
                Text("全球语种自动识别 → \(store.translateTargetLang)，在下方输入文字或点击开始翻译")
                    .font(.system(size: 13))
                    .foregroundStyle(p.secondaryText)

                if !store.translateResult.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(store.translateResult)
                            .font(.system(size: 20, weight: .regular))
                            .textSelection(.enabled)
                            .foregroundStyle(p.primaryText)
                        HStack {
                            Spacer()
                            Button("复制译文") {
                                NSPasteboard.general.clearContents()
                                NSPasteboard.general.setString(store.translateResult, forType: .string)
                            }
                            .font(.system(size: 11.5))
                            .buttonStyle(.plain)
                            .foregroundStyle(p.secondaryText)
                        }
                    }
                    .padding(22)
                    .frame(maxWidth: 640, alignment: .leading)
                    .background(p.surfaceElevated)
                    .overlay(RoundedRectangle(cornerRadius: 18).stroke(p.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 18))
                    .padding(.top, 14)
                }
            }

            Spacer()

            HStack(spacing: 10) {
                TextField("输入任意语言文字...", text: $store.translateSource)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13.5))
                    .foregroundStyle(p.primaryText)
                    .onSubmit { Task { await store.runTranslate() } }

                Button { Task { await store.runTranslate() } } label: {
                    if store.translateBusy {
                        ProgressView().controlSize(.small).frame(width: 72)
                    } else {
                        Text("开始翻译")
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(p.inkButtonText)
                            .padding(.horizontal, 18)
                            .padding(.vertical, 8)
                            .background(p.inkButton)
                            .clipShape(Capsule())
                    }
                }
                .buttonStyle(.plain)
                .disabled(store.translateBusy)
            }
            .padding(.leading, 18)
            .padding(.trailing, 6)
            .padding(.vertical, 6)
            .frame(maxWidth: 620)
            .background(p.surfaceElevated)
            .overlay(Capsule().stroke(p.border, lineWidth: 1))
            .clipShape(Capsule())
            .shadow(color: Color.black.opacity(0.05), radius: 12, y: 3)
            .padding(.bottom, 26)
        }
        .padding(.horizontal, 28)
    }
}

// MARK: - 4. Language Center

struct LanguageCenterEditorialView: View {
    @ObservedObject var store: EarthOneAppStore
    @StateObject private var localInput = LanguageInputBox()

    var body: some View {
        let p = store.palette
        let deck = DailyVocabCard.deck
        let card = deck[store.vocabIndex % deck.count]
        let mastered = store.masteredWordIDs.contains(card.id)

        VStack(spacing: 18) {
            HStack {
                Text("实时口语对话 · 阿拉伯语")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(p.primaryText)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 6)
                    .background(p.surfaceElevated)
                    .overlay(Capsule().stroke(p.border, lineWidth: 1))
                    .clipShape(Capsule())

                Button("上一句") {
                    store.vocabIndex = (store.vocabIndex - 1 + deck.count) % deck.count
                }
                .controlSize(.small)

                Button("下一句") {
                    store.vocabIndex = (store.vocabIndex + 1) % deck.count
                }
                .controlSize(.small)

                Spacer()

                Text("待复习 \(max(0, deck.count - store.masteredWordIDs.count))")
                    .font(.system(size: 12))
                    .foregroundStyle(p.secondaryText)

                Button(mastered ? "✓ 已掌握" : "标记已掌握") {
                    store.toggleMastered(card.id)
                }
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(p.inkButtonText)
                .padding(.horizontal, 14)
                .padding(.vertical, 6)
                .background(p.inkButton)
                .clipShape(Capsule())
                .buttonStyle(.plain)
            }
            .padding(.top, 16)

            Spacer()

            VStack(spacing: 14) {
                Text(card.arabic)
                    .font(.system(size: 40, weight: .semibold))
                    .multilineTextAlignment(.center)
                    .foregroundStyle(p.primaryText)

                Text(card.translit)
                    .font(.system(size: 15))
                    .foregroundStyle(p.secondaryText)

                Text(card.zh)
                    .font(.system(size: 18, weight: .medium))
                    .foregroundStyle(p.primaryText)

                Text(card.example)
                    .font(.system(size: 12.5))
                    .foregroundStyle(p.secondaryText)
                    .padding(.top, 4)

                Button {
                    store.toggleReadAloud(text: card.zh)
                } label: {
                    Label("朗读例句", systemImage: "speaker.wave.2")
                        .font(.system(size: 12))
                        .foregroundStyle(p.primaryText)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(p.surface)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .padding(.top, 4)
            }
            .padding(44)
            .frame(maxWidth: 740, minHeight: 280)
            .background(p.surfaceElevated)
            .overlay(RoundedRectangle(cornerRadius: 22).stroke(p.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 22))
            .shadow(color: Color.black.opacity(0.03), radius: 14, y: 4)

            Spacer()

            HStack(spacing: 10) {
                TextField("用阿拉伯语或简体中文输入...", text: $localInput.text)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13.5))
                    .foregroundStyle(p.primaryText)
                Button("发送") {
                    localInput.text = ""
                    store.vocabIndex = (store.vocabIndex + 1) % deck.count
                }
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(p.inkButtonText)
                .padding(.horizontal, 16)
                .padding(.vertical, 7)
                .background(p.inkButton)
                .clipShape(Capsule())
                .buttonStyle(.plain)
            }
            .padding(.leading, 16)
            .padding(.trailing, 6)
            .padding(.vertical, 6)
            .frame(maxWidth: 740)
            .background(p.surfaceElevated)
            .overlay(Capsule().stroke(p.border, lineWidth: 1))
            .clipShape(Capsule())
            .padding(.bottom, 22)
        }
        .padding(.horizontal, 28)
    }
}

final class LanguageInputBox: ObservableObject {
    @Published var text: String = ""
}

// MARK: - 5. Digital Library

struct LibraryEditorialView: View {
    @ObservedObject var store: EarthOneAppStore

    private let sidebarItems: [(String, String)] = [
        ("主页", "house"),
        ("全部书籍", "books.vertical"),
        ("阅读清单", "list.bullet"),
        ("已读完", "checkmark.circle"),
        ("PDF", "doc.text"),
        ("收藏", "bookmark"),
    ]

    private var sampleFeaturedBook: EarthOneBook {
        store.books.first ?? EarthOneBook(
            id: "teahouse",
            title: "茶馆（叶浅予插图本）",
            author: "老舍",
            category: "文学",
            summary: "裕泰茶馆里半个世纪的人间百态与时代变迁。",
            content: "刘麻子：（走到松二爷、常四爷这边来）乡下人真难办事，永远没有个痛痛快快！\n\n松二爷：这号生意又不小吧？\n\n刘麻子：您哪儿不到哪儿去，弄好了，赚个元宝！\n\n王利发：这不都是他们，他们在后院呢！\n\n二德子：您也太不讲理了，两边已经见了面，您出来吧！"
        )
    }

    var body: some View {
        let p = store.palette
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(sidebarItems, id: \.0) { label, icon in
                    let active = store.libraryShelfFilter == label
                    Button { store.libraryShelfFilter = label } label: {
                        HStack(spacing: 9) {
                            Image(systemName: icon)
                                .font(.system(size: 12.5))
                                .foregroundStyle(active ? p.primaryText : p.secondaryText)
                                .frame(width: 16)
                            Text(label == "全部书籍" ? "全部书籍 (\(store.books.count))" : label)
                                .font(.system(size: 12.5, weight: active ? .semibold : .regular))
                                .foregroundStyle(active ? p.primaryText : p.secondaryText)
                            Spacer()
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(active ? Color.black.opacity(store.isDarkMode ? 0.35 : 0.06) : Color.clear)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                }

                Spacer()

                VStack(alignment: .leading, spacing: 4) {
                    Text("阅读记录")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(p.secondaryText)
                    Text("已收藏 \(store.bookShelfStatus.count) 本 · 在读 2 本")
                        .font(.system(size: 10.5))
                        .foregroundStyle(p.secondaryText)
                }
                .padding(.horizontal, 10)
                .padding(.bottom, 14)
            }
            .padding(.horizontal, 10)
            .padding(.top, 16)
            .frame(width: 190)
            .background(p.sidebar.opacity(0.6))

            Rectangle().fill(p.border).frame(width: 1)

            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass").font(.system(size: 12.5)).foregroundStyle(p.secondaryText)
                        TextField("搜索 ONE 书库...", text: $store.libraryQuery)
                            .textFieldStyle(.plain)
                            .font(.system(size: 13))
                            .foregroundStyle(p.primaryText)
                            .onSubmit { Task { await store.searchLibrary() } }
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .frame(maxWidth: 460)
                    .background(p.surfaceElevated)
                    .overlay(Capsule().stroke(p.border, lineWidth: 1))
                    .clipShape(Capsule())
                    .frame(maxWidth: .infinity)

                    Text(store.libraryShelfFilter)
                        .font(.system(size: 28, weight: .bold, design: .serif))
                        .foregroundStyle(p.primaryText)

                    HStack(spacing: 16) {
                        let feat = sampleFeaturedBook
                        HStack(spacing: 20) {
                            RoundedRectangle(cornerRadius: 8)
                                .fill(Color(red: 0.89, green: 0.85, blue: 0.77))
                                .frame(width: 112, height: 158)
                                .overlay(
                                    VStack(spacing: 6) {
                                        Text(feat.title.prefix(6))
                                            .font(.system(size: 13, weight: .bold, design: .serif))
                                            .foregroundStyle(Color(red: 0.22, green: 0.17, blue: 0.12))
                                            .multilineTextAlignment(.center)
                                        Text(feat.author)
                                            .font(.system(size: 10))
                                            .foregroundStyle(Color(red: 0.42, green: 0.34, blue: 0.24))
                                    }
                                    .padding(8)
                                )
                                .shadow(color: Color.black.opacity(0.08), radius: 6, y: 3)

                            VStack(alignment: .leading, spacing: 8) {
                                Text("正在阅读")
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(p.secondaryText)
                                Text(feat.title)
                                    .font(.system(size: 22, weight: .bold, design: .serif))
                                    .foregroundStyle(p.primaryText)
                                Text(feat.author)
                                    .font(.system(size: 13))
                                    .foregroundStyle(p.secondaryText)
                                ProgressView(value: 0.24)
                                    .tint(p.inkButton)
                                    .frame(maxWidth: 260)
                                HStack(spacing: 10) {
                                    Button {
                                        store.readerTitle = feat.title
                                        store.readerAuthor = feat.author
                                        store.readerContent = feat.content.isEmpty ? feat.summary : feat.content
                                        store.readerAiInsight = ""
                                    } label: {
                                        Label("继续阅读", systemImage: "book.fill")
                                            .font(.system(size: 12.5, weight: .medium))
                                            .foregroundStyle(p.inkButtonText)
                                            .padding(.horizontal, 16)
                                            .padding(.vertical, 8)
                                            .background(p.inkButton)
                                            .clipShape(Capsule())
                                    }
                                    .buttonStyle(.plain)

                                    Button("书籍详情") {
                                        store.readerTitle = feat.title
                                        store.readerAuthor = feat.author
                                        store.readerContent = feat.summary
                                    }
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(p.primaryText)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 8)
                                    .background(p.surface)
                                    .overlay(Capsule().stroke(p.border, lineWidth: 1))
                                    .clipShape(Capsule())
                                    .buttonStyle(.plain)
                                }
                                .padding(.top, 4)
                            }
                            Spacer()
                        }
                        .padding(22)
                        .frame(maxWidth: .infinity)
                        .background(p.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 18).stroke(p.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 18))

                        VStack(spacing: 10) {
                            Text("阅读目标")
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(p.primaryText)
                            ZStack {
                                Circle().stroke(p.border, lineWidth: 7).frame(width: 90, height: 90)
                                Circle().trim(from: 0, to: 0.25)
                                    .stroke(p.inkButton, style: StrokeStyle(lineWidth: 7, lineCap: .round))
                                    .rotationEffect(.degrees(-90))
                                    .frame(width: 90, height: 90)
                                VStack(spacing: 1) {
                                    Text("0:05")
                                        .font(.system(size: 18, weight: .bold, design: .serif))
                                        .foregroundStyle(p.primaryText)
                                    Text("今日已读")
                                        .font(.system(size: 9.5))
                                        .foregroundStyle(p.secondaryText)
                                }
                            }
                            Text("2 本在读")
                                .font(.system(size: 11))
                                .foregroundStyle(p.secondaryText)
                        }
                        .padding(20)
                        .frame(width: 170)
                        .background(p.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 18).stroke(p.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 18))
                    }

                    VStack(alignment: .leading, spacing: 12) {
                        Text("全部书籍")
                            .font(.system(size: 20, weight: .bold, design: .serif))
                            .foregroundStyle(p.primaryText)

                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(EarthOneAppStore.libraryCategories, id: \.self) { cat in
                                    let active = store.libraryCategory == cat
                                    Button(cat) { store.libraryCategory = cat }
                                        .font(.system(size: 12, weight: active ? .semibold : .regular))
                                        .foregroundStyle(active ? p.primaryText : p.secondaryText)
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 5)
                                        .background(active ? Color.black.opacity(store.isDarkMode ? 0.35 : 0.06) : Color.clear)
                                        .clipShape(Capsule())
                                        .buttonStyle(.plain)
                                }
                            }
                        }

                        if !store.filteredBooks.isEmpty {
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 180), spacing: 14)], spacing: 14) {
                                ForEach(store.filteredBooks) { book in
                                    Button {
                                        store.readerTitle = book.title
                                        store.readerAuthor = book.author
                                        store.readerContent = book.content.isEmpty ? book.summary : book.content
                                        store.readerAiInsight = ""
                                    } label: {
                                        VStack(alignment: .leading, spacing: 8) {
                                            RoundedRectangle(cornerRadius: 8)
                                                .fill(Color(red: 0.91, green: 0.88, blue: 0.82))
                                                .frame(height: 112)
                                                .overlay(
                                                    Text(book.title.prefix(10))
                                                        .font(.system(size: 12.5, weight: .semibold, design: .serif))
                                                        .foregroundStyle(Color(red: 0.22, green: 0.17, blue: 0.12))
                                                        .padding(8)
                                                )
                                            Text(book.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(p.primaryText).lineLimit(1)
                                            Text(book.author).font(.system(size: 11)).foregroundStyle(p.secondaryText).lineLimit(1)
                                        }
                                        .padding(12)
                                        .background(p.surfaceElevated)
                                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
                                        .clipShape(RoundedRectangle(cornerRadius: 14))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        } else {
                            Text("点击右上角同步按钮拉取云端完整书库")
                                .font(.system(size: 12.5))
                                .foregroundStyle(p.secondaryText)
                        }
                    }
                }
                .padding(26)
            }
        }
    }
}

// MARK: - Open Two-Page Book Reader Spread

struct OpenBookSpreadReader: View {
    @ObservedObject var store: EarthOneAppStore
    let title: String

    var body: some View {
        let p = store.palette
        let bg = store.readerWarmPaper ? Color(red: 0.985, green: 0.976, blue: 0.953) : Color(red: 0.09, green: 0.09, blue: 0.088)
        let ink = store.readerWarmPaper ? Color(red: 0.16, green: 0.13, blue: 0.10) : Color.white.opacity(0.92)
        let muted = store.readerWarmPaper ? Color(red: 0.48, green: 0.43, blue: 0.36) : Color.white.opacity(0.55)

        let full = store.readerContent.isEmpty ? "（正文为空或需登录查看完整章节）" : store.readerContent
        let mid = full.index(full.startIndex, offsetBy: full.count / 2)
        let leftText = String(full[..<mid])
        let rightText = String(full[mid...])

        ZStack {
            bg.ignoresSafeArea()
            VStack(spacing: 0) {
                HStack {
                    Button {
                        store.stopReadAloud()
                        store.readerTitle = nil
                    } label: {
                        Image(systemName: "chevron.left").font(.system(size: 14)).foregroundStyle(ink)
                    }
                    .buttonStyle(.plain)
                    Spacer()
                    Text(title)
                        .font(.system(size: 13, weight: .medium, design: .serif))
                        .foregroundStyle(muted)
                    Spacer()
                    HStack(spacing: 10) {
                        Button("A-") { store.readerFontSize = max(13, store.readerFontSize - 1) }.controlSize(.small)
                        Button("A+") { store.readerFontSize = min(24, store.readerFontSize + 1) }.controlSize(.small)
                        Button(store.readerWarmPaper ? "夜间" : "宣纸") { store.readerWarmPaper.toggle() }.controlSize(.small)
                    }
                }
                .padding(.horizontal, 28)
                .padding(.vertical, 14)

                HStack(alignment: .top, spacing: 0) {
                    ScrollView {
                        Text(leftText)
                            .font(.system(size: store.readerFontSize, design: .serif))
                            .lineSpacing(10)
                            .foregroundStyle(ink)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(44)
                    }
                    Rectangle().fill(ink.opacity(0.08)).frame(width: 1)
                    ScrollView {
                        VStack(alignment: .leading, spacing: 18) {
                            Text(rightText)
                                .font(.system(size: store.readerFontSize, design: .serif))
                                .lineSpacing(10)
                                .foregroundStyle(ink)
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)

                            if !store.readerAiInsight.isEmpty {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text("AI 解答").font(.system(size: 12, weight: .bold)).foregroundStyle(ink)
                                    Text(store.readerAiInsight).font(.system(size: 13)).lineSpacing(5).foregroundStyle(ink.opacity(0.9))
                                }
                                .padding(14)
                                .background(ink.opacity(0.05))
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                            }
                        }
                        .padding(44)
                    }
                }

                HStack(spacing: 16) {
                    Button {
                        Task { await store.explainReaderWithAI() }
                    } label: {
                        Label(store.readerAiBusy ? "思考中..." : "AI 解答", systemImage: "sparkles")
                            .font(.system(size: 12, weight: .medium))
                    }
                    .buttonStyle(.plain)

                    Button {
                        store.toggleReadAloud(text: full)
                    } label: {
                        Label(store.isSpeaking ? "停止" : "朗读", systemImage: "speaker.wave.2")
                            .font(.system(size: 12, weight: .medium))
                    }
                    .buttonStyle(.plain)

                    Button {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(full, forType: .string)
                    } label: {
                        Label("复制", systemImage: "doc.on.doc")
                            .font(.system(size: 12, weight: .medium))
                    }
                    .buttonStyle(.plain)
                }
                .foregroundStyle(.white)
                .padding(.horizontal, 20)
                .padding(.vertical, 10)
                .background(Color(red: 0.11, green: 0.11, blue: 0.10))
                .clipShape(Capsule())
                .shadow(color: Color.black.opacity(0.18), radius: 14, y: 5)
                .padding(.bottom, 14)

                Text("双页阅读 · \(store.readerAuthor) · \(p.isDark ? "夜间" : "宣纸")")
                    .font(.system(size: 11))
                    .foregroundStyle(muted)
                    .padding(.bottom, 12)
            }
        }
    }
}

// MARK: - 6. Mac Console

struct MacConsoleEditorialView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack(alignment: .center) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("控机台")
                            .font(.system(size: 32, weight: .bold, design: .serif))
                            .foregroundStyle(p.primaryText)
                        Text("用一句话驱动 Mac、查状态与执行任务")
                            .font(.system(size: 13))
                            .foregroundStyle(p.secondaryText)
                    }
                    Spacer()
                    Button {
                        state.restartLiveEyes()
                    } label: {
                        HStack(spacing: 6) {
                            Circle().fill(state.cloudConnected ? Color.green : Color.orange).frame(width: 7, height: 7)
                            Text(state.cloudConnected ? "已连接我的 Mac" : "连接我的 Mac")
                        }
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(p.inkButtonText)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 9)
                        .background(p.inkButton)
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }

                HStack(spacing: 10) {
                    Button(state.hasScreenPerm ? "✓ 屏幕录制已授权" : "开启屏幕录制权限") {
                        state.openScreenRecordingSettings()
                    }
                    .font(.system(size: 12))
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(p.surfaceElevated)
                    .overlay(Capsule().stroke(p.border, lineWidth: 1))
                    .clipShape(Capsule())
                    .buttonStyle(.plain)

                    Button(state.hasAxPerm ? "✓ 辅助功能已授权" : "开启辅助功能权限") {
                        state.openAccessibilitySettings()
                    }
                    .font(.system(size: 12))
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(p.surfaceElevated)
                    .overlay(Capsule().stroke(p.border, lineWidth: 1))
                    .clipShape(Capsule())
                    .buttonStyle(.plain)

                    Spacer()
                    Button("验证真实控制链路") {
                        state.commandText = "看看我现在的屏幕在哪个页面"
                        state.runCommand()
                    }
                    .font(.system(size: 12))
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(p.surfaceElevated)
                    .overlay(Capsule().stroke(p.border, lineWidth: 1))
                    .clipShape(Capsule())
                    .buttonStyle(.plain)
                }

                HStack(spacing: 10) {
                    Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(p.secondaryText)
                    TextField("输入一句话操控整台电脑（如：打开微信给老婆发消息 / 打开照片 / 检查内存）", text: $state.commandText)
                        .textFieldStyle(.plain)
                        .font(.system(size: 13.5))
                        .foregroundStyle(p.primaryText)
                        .onSubmit { state.runCommand() }
                    if state.isExecuting {
                        Button("停止") { state.stopCommand() }
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 16).padding(.vertical, 8)
                            .background(Color.red)
                            .clipShape(Capsule())
                            .buttonStyle(.plain)
                    } else {
                        Button { state.runCommand() } label: {
                            HStack(spacing: 4) { Text("执行"); Image(systemName: "arrow.right") }
                                .font(.system(size: 12.5, weight: .medium))
                                .foregroundStyle(p.inkButtonText)
                                .padding(.horizontal, 16).padding(.vertical, 8)
                                .background(p.inkButton)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.leading, 16).padding(.trailing, 8).padding(.vertical, 8)
                .background(p.surfaceElevated)
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 16))

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(EarthOneQuickCommand.presets) { preset in
                            Button(preset.labelZH) {
                                state.commandText = preset.cmd
                                state.runCommand()
                            }
                            .font(.system(size: 12))
                            .foregroundStyle(p.primaryText)
                            .padding(.horizontal, 12).padding(.vertical, 7)
                            .background(p.surfaceElevated)
                            .overlay(Capsule().stroke(p.border, lineWidth: 1))
                            .clipShape(Capsule())
                            .buttonStyle(.plain)
                        }
                    }
                }

                ZStack {
                    RoundedRectangle(cornerRadius: 18)
                        .fill(p.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 18).stroke(p.border, lineWidth: 1))
                        .frame(height: 290)
                    if let img = state.previewImage {
                        Image(nsImage: img).resizable().aspectRatio(contentMode: .fit).frame(height: 274).clipShape(RoundedRectangle(cornerRadius: 12))
                    } else {
                        VStack(spacing: 8) {
                            Image(systemName: "display").font(.system(size: 26, weight: .light)).foregroundStyle(p.secondaryText)
                            Text("点击右上角「连接我的 Mac」即可开启 ScreenCaptureKit 实时屏幕流").font(.system(size: 12.5)).foregroundStyle(p.secondaryText)
                        }
                    }
                }
                .overlay(alignment: .topLeading) {
                    Text(state.screenActive ? "LIVE · \(state.frameCount) 帧" : "待连接")
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(p.primaryText)
                        .padding(.horizontal, 10).padding(.vertical, 4)
                        .background(p.surface)
                        .overlay(Capsule().stroke(p.border, lineWidth: 1))
                        .clipShape(Capsule())
                        .padding(14)
                }

                VStack(alignment: .leading, spacing: 6) {
                    Text("实时执行日志").font(.system(size: 12, weight: .semibold)).foregroundStyle(p.secondaryText)
                    ForEach(Array(state.logs.enumerated()), id: \.offset) { _, line in
                        Text(line).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(p.secondaryText)
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(p.surface)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 14))
            }
            .padding(.horizontal, 40)
            .padding(.vertical, 28)
            .frame(maxWidth: 860)
            .frame(maxWidth: .infinity)
        }
    }
}

// MARK: - Supporting Views

struct MessagesEditorialView: View {
    @ObservedObject var store: EarthOneAppStore
    var body: some View {
        let p = store.palette
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                Text("会话").font(.system(size: 14, weight: .bold, design: .serif)).foregroundStyle(p.primaryText).padding(16)
                ScrollView {
                    ForEach(store.conversations) { c in
                        Button { Task { await store.loadThread(conversationId: c.id) } } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(c.name).font(.system(size: 13, weight: .medium)).foregroundStyle(p.primaryText)
                                Text(c.lastMessage).font(.system(size: 11)).foregroundStyle(p.secondaryText).lineLimit(1)
                            }
                            .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                            .background(c.id == store.selectedConversationId ? Color.black.opacity(0.05) : Color.clear)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                        }.buttonStyle(.plain).padding(.horizontal, 8)
                    }
                }
            }
            .frame(width: 240).background(p.sidebar.opacity(0.5))
            Rectangle().fill(p.border).frame(width: 1)
            VStack {
                ScrollView {
                    VStack(spacing: 10) {
                        ForEach(store.threadMessages) { m in
                            HStack {
                                if m.isSelf { Spacer() }
                                Text(m.content).font(.system(size: 13.5)).padding(.horizontal, 14).padding(.vertical, 9)
                                    .foregroundStyle(m.isSelf ? p.inkButtonText : p.primaryText)
                                    .background(m.isSelf ? p.inkButton : p.surfaceElevated)
                                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: m.isSelf ? 0 : 1))
                                    .clipShape(RoundedRectangle(cornerRadius: 14))
                                if !m.isSelf { Spacer() }
                            }
                        }
                    }.padding(20)
                }
                HStack(spacing: 10) {
                    TextField("输入消息...", text: $store.composerText).textFieldStyle(.plain)
                        .onSubmit { Task { await store.sendThreadMessage() } }
                    Button("发送") { Task { await store.sendThreadMessage() } }
                        .foregroundStyle(p.inkButtonText).padding(.horizontal, 16).padding(.vertical, 7)
                        .background(p.inkButton).clipShape(Capsule()).buttonStyle(.plain)
                }
                .padding(.horizontal, 16).padding(.vertical, 8).background(p.surfaceElevated)
                .overlay(Capsule().stroke(p.border, lineWidth: 1)).clipShape(Capsule()).padding(18)
            }
        }
    }
}

@MainActor
final class EarthOneSecondaryViewModel: ObservableObject {
    static let shared = EarthOneSecondaryViewModel()
    @Published var selectedKnowledgeNodeId: String? = nil
    @Published var localBookHits: [LibrarySearchHit] = []
    @Published var localDictEntry: LibraryDictionaryEntry? = nil
    @Published var hasSearched: Bool = false

    func runLocalUnifiedSearch(query raw: String) {
        let q = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        hasSearched = !q.isEmpty
        if q.isEmpty {
            localBookHits = []
            localDictEntry = nil
            return
        }
        localBookHits = LibraryFullTextSearchEngine.shared.search(q, bookId: nil, limit: 20)
        localDictEntry = LibrarySmartDictionaryEngine.shared.lookupLocal(q)
    }
}

struct KnowledgeEditorialView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject private var telemetry = SkydiveLiveTelemetry.shared
    @ObservedObject private var secondary = EarthOneSecondaryViewModel.shared

    var body: some View {
        let p = store.palette
        let nodes = store.filteredKnowledgeNodes
        let indexedBooks = LibraryFullTextSearchEngine.shared.indexedDocumentCount
        let cachedWords = LibrarySmartDictionaryEngine.shared.cachedEntryCount
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("知识星图").font(.system(size: 28, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
                        Text("纯原生 SwiftUI Canvas 星图 · 融合本地书库索引、离线词典与云端知识节点")
                            .font(.system(size: 12.5)).foregroundStyle(p.secondaryText)
                    }
                    Spacer()
                    HStack(spacing: 8) {
                        Label("\(indexedBooks) 书库索引", systemImage: "books.vertical")
                            .font(.system(size: 11.5, weight: .medium))
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(p.surfaceElevated).clipShape(Capsule())
                            .overlay(Capsule().stroke(p.border, lineWidth: 1))
                        Label("\(cachedWords) 离线词条", systemImage: "character.book.closed")
                            .font(.system(size: 11.5, weight: .medium))
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(p.surfaceElevated).clipShape(Capsule())
                            .overlay(Capsule().stroke(p.border, lineWidth: 1))
                    }
                }

                // Native Canvas Knowledge Constellation
                ZStack(alignment: .bottomLeading) {
                    Canvas { ctx, size in
                        let center = CGPoint(x: size.width * 0.5, y: size.height * 0.5)
                        let radius = min(size.width, size.height) * 0.36
                        let displayTitles: [String] = nodes.isEmpty
                            ? ["庭院", "本地书库 (\(indexedBooks))", "离线词典 (\(cachedWords))", "AI 中心", "语言中心", "实时翻译"]
                            : nodes.prefix(10).map { $0.title }
                        let count = max(1, displayTitles.count)

                        for i in 0..<count {
                            let angle = (Double(i) / Double(count)) * Double.pi * 2.0 - Double.pi / 2.0
                            let pt = CGPoint(x: center.x + CGFloat(cos(angle)) * radius,
                                             y: center.y + CGFloat(sin(angle)) * radius)
                            var linePath = Path()
                            linePath.move(to: center)
                            linePath.addLine(to: pt)
                            ctx.stroke(linePath, with: .color(Color(red: 0, green: 0.443, blue: 0.890).opacity(0.28)), lineWidth: 1.2)

                            let dotRect = CGRect(x: pt.x - 6, y: pt.y - 6, width: 12, height: 12)
                            ctx.fill(Path(ellipseIn: dotRect), with: .color(Color(red: 0, green: 0.443, blue: 0.890)))

                            let label = Text(String(displayTitles[i].prefix(12)))
                                .font(.system(size: 11, weight: .medium))
                                .foregroundColor(p.primaryText)
                            ctx.draw(label, at: CGPoint(x: pt.x, y: pt.y + 16), anchor: .center)
                        }

                        let coreRect = CGRect(x: center.x - 10, y: center.y - 10, width: 20, height: 20)
                        ctx.fill(Path(ellipseIn: coreRect), with: .color(p.primaryText))
                    }
                    .frame(height: 220)
                    .frame(maxWidth: .infinity)
                    .background(p.surfaceElevated)
                    .overlay(RoundedRectangle(cornerRadius: 16).stroke(p.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 16))

                    Text(nodes.isEmpty ? "当前展示本地核心知识枢纽（联网同步后自动映射全部云端节点）" : "已映射 \(nodes.count) 个知识节点 · Skydive 安全拦截 \(telemetry.guardrailBlockedCount) 次")
                        .font(.system(size: 11))
                        .foregroundStyle(p.secondaryText)
                        .padding(12)
                }

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(EarthOneAppStore.knowledgeTypes, id: \.self) { t in
                            Button(t) { store.knowledgeTypeFilter = t }
                                .font(.system(size: 12)).foregroundStyle(store.knowledgeTypeFilter == t ? p.inkButtonText : p.primaryText)
                                .padding(.horizontal, 12).padding(.vertical, 6)
                                .background(store.knowledgeTypeFilter == t ? p.inkButton : p.surfaceElevated)
                                .overlay(Capsule().stroke(p.border, lineWidth: 1)).clipShape(Capsule()).buttonStyle(.plain)
                        }
                    }
                }

                if nodes.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("暂无云端星图节点").font(.system(size: 14, weight: .semibold)).foregroundStyle(p.primaryText)
                        Text("你可以前往书库导入本地书籍或使用查词功能，本地知识索引将实时汇聚于此。").font(.system(size: 12.5)).foregroundStyle(p.secondaryText)
                    }
                    .padding(18).frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.surfaceElevated).overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1)).clipShape(RoundedRectangle(cornerRadius: 14))
                } else {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 12)], spacing: 12) {
                        ForEach(nodes) { n in
                            VStack(alignment: .leading, spacing: 6) {
                                Text(n.category).font(.system(size: 10.5)).foregroundStyle(p.secondaryText)
                                Text(n.title).font(.system(size: 14.5, weight: .semibold, design: .serif)).foregroundStyle(p.primaryText)
                                Text(n.summary).font(.system(size: 12)).foregroundStyle(p.secondaryText).lineLimit(secondary.selectedKnowledgeNodeId == n.id ? 10 : 3)
                            }
                            .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                            .background(p.surfaceElevated)
                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(secondary.selectedKnowledgeNodeId == n.id ? Color(red: 0, green: 0.443, blue: 0.890) : p.border, lineWidth: secondary.selectedKnowledgeNodeId == n.id ? 1.5 : 1))
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                            .onTapGesture { secondary.selectedKnowledgeNodeId = (secondary.selectedKnowledgeNodeId == n.id ? nil : n.id) }
                        }
                    }
                }
            }.padding(30)
        }
    }
}

struct SearchEditorialView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState
    @ObservedObject private var secondary = EarthOneSecondaryViewModel.shared

    private func executeUnifiedSearch() {
        secondary.runLocalUnifiedSearch(query: store.searchQuery)
        Task { await store.runGlobalSearch() }
    }

    var body: some View {
        let p = store.palette
        let q = store.searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let matchedNodes = q.isEmpty ? [] : store.filteredKnowledgeNodes.filter {
            $0.title.lowercased().contains(q) || $0.summary.lowercased().contains(q) || $0.category.lowercased().contains(q)
        }
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("全球与本地聚合搜索").font(.system(size: 28, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
                    Text("毫秒级检索本地书库全文、Apple 原生离线词典与知识星图节点").font(.system(size: 12.5)).foregroundStyle(p.secondaryText)
                }

                HStack {
                    Image(systemName: "magnifyingglass").foregroundStyle(p.secondaryText)
                    TextField("输入关键词，即时检索书库全文、词典释义与知识节点...", text: $store.searchQuery)
                        .textFieldStyle(.plain)
                        .onSubmit { executeUnifiedSearch() }
                    Button("搜索") { executeUnifiedSearch() }
                        .foregroundStyle(p.inkButtonText).padding(.horizontal, 16).padding(.vertical, 8)
                        .frame(minHeight: 36)
                        .background(p.inkButton).clipShape(Capsule()).buttonStyle(.plain)
                }
                .padding(.horizontal, 16).padding(.vertical, 8).background(p.surfaceElevated)
                .overlay(Capsule().stroke(p.border, lineWidth: 1)).clipShape(Capsule())

                if let entry = secondary.localDictEntry {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Label("本地词典即时命中", systemImage: "character.book.closed.fill")
                                .font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Color(red: 0, green: 0.443, blue: 0.890))
                            Spacer()
                            Text("\(entry.source.rawValue) · \(entry.durationMs)ms")
                                .font(.system(size: 11)).foregroundStyle(p.secondaryText)
                        }
                        Text("\(entry.term) \(entry.phonetic)").font(.system(size: 17, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
                        ForEach(Array(entry.definitions.prefix(3).enumerated()), id: \.offset) { idx, def in
                            Text("\(idx + 1). \(def)").font(.system(size: 13)).foregroundStyle(p.primaryText)
                        }
                    }
                    .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.surfaceElevated).overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1)).clipShape(RoundedRectangle(cornerRadius: 14))
                }

                if !secondary.localBookHits.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Text("本地书库全文命中（\(secondary.localBookHits.count)）").font(.system(size: 14, weight: .semibold)).foregroundStyle(p.primaryText)
                            Spacer()
                            Button("打开书库 →") {
                                NotificationCenter.default.post(name: .earthOneSwitchMainTab, object: nil, userInfo: ["tab": "library"])
                            }
                            .font(.system(size: 12, weight: .medium)).foregroundStyle(Color(red: 0, green: 0.443, blue: 0.890)).buttonStyle(.plain)
                        }
                        ForEach(secondary.localBookHits.prefix(10)) { hit in
                            VStack(alignment: .leading, spacing: 4) {
                                Text("\(hit.bookTitle) · \(hit.chapterTitle)").font(.system(size: 13, weight: .semibold)).foregroundStyle(p.primaryText)
                                Text(hit.snippet).font(.system(size: 12)).foregroundStyle(p.secondaryText).lineLimit(3)
                            }
                            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(p.surfaceElevated).overlay(RoundedRectangle(cornerRadius: 12).stroke(p.border, lineWidth: 1)).clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                    }
                }

                if !matchedNodes.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("知识星图命中（\(matchedNodes.count)）").font(.system(size: 14, weight: .semibold)).foregroundStyle(p.primaryText)
                        ForEach(matchedNodes.prefix(8)) { node in
                            VStack(alignment: .leading, spacing: 4) {
                                Text("\(node.title) · \(node.category)").font(.system(size: 13, weight: .semibold)).foregroundStyle(p.primaryText)
                                Text(node.summary).font(.system(size: 12)).foregroundStyle(p.secondaryText).lineLimit(2)
                            }
                            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(p.surfaceElevated).overlay(RoundedRectangle(cornerRadius: 12).stroke(p.border, lineWidth: 1)).clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                    }
                }

                if secondary.hasSearched && secondary.localDictEntry == nil && secondary.localBookHits.isEmpty && matchedNodes.isEmpty {
                    Text("未在本地书库、离线词典或知识星图中找到匹配项。你可以尝试更换关键词，或前往书库导入更多本地文档。")
                        .font(.system(size: 13)).foregroundStyle(p.secondaryText).padding(.top, 8)
                }
            }.padding(34).frame(maxWidth: 820, alignment: .leading)
        }
    }
}

struct CallEditorialView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState
    var body: some View {
        let p = store.palette
        VStack(spacing: 14) {
            Text("实时通话").font(.system(size: 28, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
            Text("前往「实时翻译」或「AI 中心」可启用纯原生中阿双向语音与 Skydive 语音打断。").font(.system(size: 13)).foregroundStyle(p.secondaryText)
            Button("前往实时翻译") {
                NotificationCenter.default.post(name: .earthOneSwitchMainTab, object: nil, userInfo: ["tab": "interpreter"])
            }
            .foregroundStyle(p.inkButtonText).padding(.horizontal, 18).padding(.vertical, 10)
            .background(p.inkButton).clipShape(Capsule()).buttonStyle(.plain)
        }
    }
}

struct SettingsEditorialView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState
    @ObservedObject private var ollama = EarthOneOllamaClient.shared

    private var appVersionLabel: String {
        let shortVer = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "66.0.0"
        let buildVer = (Bundle.main.infoDictionary?["CFBundleVersion"] as? String) ?? "6600"
        return "v\(shortVer) (Build \(buildVer))"
    }

    private var micStatusText: String {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: return "已授权"
        case .denied, .restricted: return "未授权（需在系统设置中开启）"
        case .notDetermined: return "待首次使用请求"
        @unknown default: return "未知"
        }
    }

    private var accessibilityTrusted: Bool {
        AXIsProcessTrusted()
    }

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("设置").font(.system(size: 28, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)

                // Appearance
                Toggle("深色模式（默认 Apple 浅灰 #F5F5F7 与纯原生视觉规范）", isOn: $store.isDarkMode)
                    .padding(16).background(p.surfaceElevated)
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 14))

                // Local Ollama Offline LLM Card
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Label("本地 Ollama 离线大模型", systemImage: "desktopcomputer.and.macbook")
                            .font(.system(size: 14, weight: .semibold)).foregroundStyle(p.primaryText)
                        Spacer()
                        Circle()
                            .fill(ollama.isAvailable ? Color.green : Color.orange)
                            .frame(width: 8, height: 8)
                        Text(ollama.isAvailable ? "本机在线" : "未检测到")
                            .font(.system(size: 11.5, weight: .medium)).foregroundStyle(p.secondaryText)
                    }
                    Text(ollama.statusSummary).font(.system(size: 12)).foregroundStyle(p.secondaryText)

                    Toggle("优先使用本机 Ollama 回复（关闭时仅在云端不可达时自动离线接管）", isOn: $ollama.preferLocalOllama)
                        .font(.system(size: 12.5))

                    if !ollama.installedModels.isEmpty {
                        Picker("本机模型", selection: $ollama.selectedModel) {
                            ForEach(ollama.installedModels, id: \.self) { m in
                                Text(m).tag(m)
                            }
                        }
                        .pickerStyle(.menu)
                    }

                    HStack(spacing: 10) {
                        Button(ollama.isProbing ? "正在检测…" : "重新检测本机 Ollama") {
                            Task { await ollama.probeInstalledModels() }
                        }
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(p.inkButtonText)
                        .padding(.horizontal, 14).padding(.vertical, 8)
                        .background(p.inkButton).clipShape(Capsule()).buttonStyle(.plain)
                        .disabled(ollama.isProbing)
                    }
                }
                .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                .background(p.surfaceElevated).overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1)).clipShape(RoundedRectangle(cornerRadius: 14))

                // macOS Native Permissions & Local Diagnostics
                VStack(alignment: .leading, spacing: 8) {
                    Label("macOS 原生权限与离线能力体检", systemImage: "checkmark.shield")
                        .font(.system(size: 14, weight: .semibold)).foregroundStyle(p.primaryText)
                    HStack {
                        Text("麦克风权限（实时翻译 / 语言中心 / 语音打断）：").font(.system(size: 12)).foregroundStyle(p.secondaryText)
                        Text(micStatusText).font(.system(size: 12, weight: .semibold)).foregroundStyle(p.primaryText)
                    }
                    HStack {
                        Text("辅助功能权限（Jarvis AX 控机与磁吸点击）：").font(.system(size: 12)).foregroundStyle(p.secondaryText)
                        Text(accessibilityTrusted ? "已授权" : "未授权").font(.system(size: 12, weight: .semibold)).foregroundStyle(accessibilityTrusted ? Color.green : Color.orange)
                    }
                    HStack {
                        Text("本地书库全文索引文档数：").font(.system(size: 12)).foregroundStyle(p.secondaryText)
                        Text("\(LibraryFullTextSearchEngine.shared.indexedDocumentCount) 篇 · 离线词典缓存 \(LibrarySmartDictionaryEngine.shared.cachedEntryCount) 条")
                            .font(.system(size: 12, weight: .semibold)).foregroundStyle(p.primaryText)
                    }
                }
                .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                .background(p.surfaceElevated).overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1)).clipShape(RoundedRectangle(cornerRadius: 14))

                // Dynamic Version & Architecture Card
                VStack(alignment: .leading, spacing: 6) {
                    Text("EARTH ONE · \(appVersionLabel) 纯原生 SwiftUI 客户端").font(.system(size: 13.5, weight: .semibold)).foregroundStyle(p.primaryText)
                    Text("零 WKWebView / 零 WebKit · 纯原生 SwiftUI + AppKit + AVSpeechSynthesizer + 本地 Ollama 离线兜底").font(.system(size: 12)).foregroundStyle(p.secondaryText)
                    Text("云端地址：\(store.baseURL)").font(.system(size: 12)).foregroundStyle(p.secondaryText)
                }
                .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                .background(p.surfaceElevated).overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1)).clipShape(RoundedRectangle(cornerRadius: 14))
            }.padding(34).frame(maxWidth: 740, alignment: .leading)
        }
        .onAppear {
            Task { await ollama.probeInstalledModels() }
        }
    }
}

struct ProfileEditorialView: View {
    @ObservedObject var store: EarthOneAppStore
    var body: some View {
        let p = store.palette
        VStack(spacing: 16) {
            OneBrandMark(palette: p, fontSize: 26)
            if let u = store.currentUser {
                Text(u.displayName ?? u.username ?? "成员").font(.system(size: 20, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
                Button("退出登录") { Task { await store.logout() } }
                    .padding(.horizontal, 18).padding(.vertical, 8).background(p.surfaceElevated)
                    .overlay(Capsule().stroke(p.border, lineWidth: 1)).clipShape(Capsule()).buttonStyle(.plain)
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    Text("登录 EARTH ONE").font(.system(size: 18, weight: .bold, design: .serif)).foregroundStyle(p.primaryText)
                    TextField("邮箱或用户名", text: $store.loginIdentifier).textFieldStyle(.plain)
                        .padding(10).background(p.surface).clipShape(RoundedRectangle(cornerRadius: 10))
                    SecureField("密码", text: $store.loginPassword).textFieldStyle(.plain)
                        .padding(10).background(p.surface).clipShape(RoundedRectangle(cornerRadius: 10))
                    if !store.authError.isEmpty { Text(store.authError).font(.system(size: 12)).foregroundStyle(.red) }
                    Button { Task { await store.login() } } label: {
                        Text("登录并同步云端").frame(maxWidth: .infinity)
                            .foregroundStyle(p.inkButtonText).padding(.vertical, 9).background(p.inkButton).clipShape(Capsule())
                    }.buttonStyle(.plain)
                }
                .padding(26).frame(width: 340).background(p.surfaceElevated)
                .overlay(RoundedRectangle(cornerRadius: 18).stroke(p.border, lineWidth: 1)).clipShape(RoundedRectangle(cornerRadius: 18))
            }
        }
    }
}
