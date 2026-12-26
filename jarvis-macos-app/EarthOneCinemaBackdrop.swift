import SwiftUI
import AppKit
import AVFoundation
import UniformTypeIdentifiers

// MARK: - EARTH ONE v79.0.0 — Sculpted Halftone Pixel-Matrix Galloping Stallion × Apple Liquid Glass
// Zero WebKit · Zero @State · 60fps Hardware-Accelerated SwiftUI Canvas + 4x4 Bayer Ordered Dithering

enum EarthOneBackdropStyle: String, CaseIterable, Identifiable {
    case halftoneStallion = "halftone_stallion" // 独一点阵奔马 · 液态玻璃（默认旗舰视觉）
    case halftoneFish = "halftone_fish"         // 极简点阵游鱼 · 瑞士玻璃
    case minimalGrid = "minimal_grid"           // 纯净极简建筑微网格
    case cinemaVideo = "cinema_video"           // 自定义或内置实拍动态电影

    var id: String { rawValue }
    var label: String {
        switch self {
        case .halftoneStallion: return "点阵奔马 · 液态玻璃"
        case .halftoneFish: return "极简点阵游鱼 · 玻璃"
        case .minimalGrid: return "纯净建筑微网格"
        case .cinemaVideo: return "实拍动态电影背景"
        }
    }
}

@MainActor
final class EarthOneBackdropStore: ObservableObject {
    static let shared = EarthOneBackdropStore()

    @Published var style: EarthOneBackdropStyle {
        didSet { UserDefaults.standard.set(style.rawValue, forKey: "one_backdrop_style_v79_horse") }
    }
    @Published var customVideoPath: String {
        didSet { UserDefaults.standard.set(customVideoPath, forKey: "one_backdrop_custom_video") }
    }

    private init() {
        let saved = UserDefaults.standard.string(forKey: "one_backdrop_style_v79_horse") ?? "halftone_stallion"
        self.style = EarthOneBackdropStyle(rawValue: saved) ?? .halftoneStallion
        self.customVideoPath = UserDefaults.standard.string(forKey: "one_backdrop_custom_video") ?? ""
    }

    var resolvedVideoURL: URL? {
        if !customVideoPath.isEmpty, FileManager.default.fileExists(atPath: customVideoPath) {
            return URL(fileURLWithPath: customVideoPath)
        }
        return Bundle.main.url(forResource: "horse_cinema", withExtension: "mp4")
    }

    func pickCustomCinemaVideo() {
        let panel = NSOpenPanel()
        panel.title = "选择自定义动态视频背景（MP4 / MOV）"
        panel.allowedContentTypes = [.mpeg4Movie, .quickTimeMovie, .movie]
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        if panel.runModal() == .OK, let url = panel.url {
            let dir = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(".one-jarvis/wallpapers", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let dst = dir.appendingPathComponent("custom_backdrop.\(url.pathExtension.isEmpty ? "mp4" : url.pathExtension)")
            try? FileManager.default.removeItem(at: dst)
            if (try? FileManager.default.copyItem(at: url, to: dst)) != nil {
                customVideoPath = dst.path
                style = .cinemaVideo
            } else {
                customVideoPath = url.path
                style = .cinemaVideo
            }
        }
    }

    func resetDefaultBackdrop() {
        customVideoPath = ""
        style = .halftoneStallion
    }
}

// MARK: - 1. EARTH ONE Signature Living 3D Halftone Stallion (Walk · Pause · Gallop Choreography)

private final class HalftoneStallionAtlas: @unchecked Sendable {
    static let shared = HalftoneStallionAtlas()

    let width: Int
    let height: Int
    let gallopCount: Int
    let walkCount: Int
    let idleCount: Int
    let gallopOffset: Int
    let walkOffset: Int
    let idleOffset: Int
    let bytes: [UInt8]
    let isLoaded: Bool

    private init() {
        guard let url = Bundle.main.url(forResource: "horse_halftone_atlas", withExtension: "bin"),
              let data = try? Data(contentsOf: url),
              data.count > 14
        else {
            self.width = 0; self.height = 0
            self.gallopCount = 0; self.walkCount = 0; self.idleCount = 0
            self.gallopOffset = 0; self.walkOffset = 0; self.idleOffset = 0
            self.bytes = []; self.isLoaded = false
            return
        }

        // Format v2: "E1H2" + u16 W + u16 H + u16 N_GALLOP + u16 N_WALK + u16 N_IDLE
        if data[0] == 0x45, data[1] == 0x31, data[2] == 0x48, data[3] == 0x32 {
            let w  = Int(UInt16(data[4])  | (UInt16(data[5])  << 8))
            let h  = Int(UInt16(data[6])  | (UInt16(data[7])  << 8))
            let ng = Int(UInt16(data[8])  | (UInt16(data[9])  << 8))
            let nw = Int(UInt16(data[10]) | (UInt16(data[11]) << 8))
            let ni = Int(UInt16(data[12]) | (UInt16(data[13]) << 8))
            let frameSize = w * h
            let totalBytes = (ng + nw + ni) * frameSize
            guard w > 0, h > 0, ng > 0, nw > 0, ni > 0, data.count >= 14 + totalBytes else {
                self.width = 0; self.height = 0
                self.gallopCount = 0; self.walkCount = 0; self.idleCount = 0
                self.gallopOffset = 0; self.walkOffset = 0; self.idleOffset = 0
                self.bytes = []; self.isLoaded = false
                return
            }
            self.width = w; self.height = h
            self.gallopCount = ng; self.walkCount = nw; self.idleCount = ni
            self.gallopOffset = 0
            self.walkOffset = ng * frameSize
            self.idleOffset = (ng + nw) * frameSize
            self.bytes = Array(data[14..<(14 + totalBytes)])
            self.isLoaded = true
            return
        }

        // Legacy fallback v1 ("E1HS")
        if data[0] == 0x45, data[1] == 0x31, data[2] == 0x48, data[3] == 0x53 {
            let fc = Int(UInt16(data[4]) | (UInt16(data[5]) << 8))
            let w  = Int(UInt16(data[6]) | (UInt16(data[7]) << 8))
            let h  = Int(UInt16(data[8]) | (UInt16(data[9]) << 8))
            let total = fc * w * h
            if fc > 0, w > 0, h > 0, data.count >= 10 + total {
                self.width = w; self.height = h
                self.gallopCount = fc; self.walkCount = fc; self.idleCount = fc
                self.gallopOffset = 0; self.walkOffset = 0; self.idleOffset = 0
                self.bytes = Array(data[10..<(10 + total)])
                self.isLoaded = true
                return
            }
        }

        self.width = 0; self.height = 0
        self.gallopCount = 0; self.walkCount = 0; self.idleCount = 0
        self.gallopOffset = 0; self.walkOffset = 0; self.idleOffset = 0
        self.bytes = []; self.isLoaded = false
    }
}

struct HalftoneGallopingStallionView: View {
    let isDarkMode: Bool
    var opacityScale: Double = 1.0
    var isPaused: Bool = false

    // 4x4 Bayer ordered dithering matrix (normalized 0..1)
    private static let bayer4: [Double] = [
         0.0 / 16.0,  8.0 / 16.0,  2.0 / 16.0, 10.0 / 16.0,
        12.0 / 16.0,  4.0 / 16.0, 14.0 / 16.0,  6.0 / 16.0,
         3.0 / 16.0, 11.0 / 16.0,  1.0 / 16.0,  9.0 / 16.0,
        15.0 / 16.0,  7.0 / 16.0, 13.0 / 16.0,  5.0 / 16.0
    ]

    private static func smoothstep(_ e0: Double, _ e1: Double, _ x: Double) -> Double {
        let t = max(0.0, min(1.0, (x - e0) / max(0.0001, e1 - e0)))
        return t * t * (3.0 - 2.0 * t)
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 15.0, paused: isPaused)) { timeline in
            let t = timeline.date.timeIntervalSinceReferenceDate
            Canvas(opaque: false, colorMode: .linear, rendersAsynchronously: true) { context, size in
                let atlas = HalftoneStallionAtlas.shared
                guard atlas.isLoaded else { return }

                // Living 32-second organic choreography (Walk -> Calm Pause -> Gallop -> Slow Walk -> Turn -> Return Stroll -> Pause):
                // 0.0 -  7.5s : Calm unhurried WALK moving gently right across the open stage
                // 7.5 - 12.5s : Poised STANDING PAUSE (gentle breathing & calm head nod)
                // 12.5 - 17.8s : Majestic GALLOP surge with kinetic hoof dust!
                // 17.8 - 20.5s : Graceful deceleration back to calm WALK
                // 20.5 - 21.3s : Smooth 180-degree turnaround to face left
                // 21.3 - 27.5s : Calm unhurried return WALK moving gently left across the stage
                // 27.5 - 31.2s : Serene STANDING PAUSE facing left
                // 31.2 - 32.0s : Smooth turnaround back to face right
                let cycleLen: Double = 32.0
                let ct = t.truncatingRemainder(dividingBy: cycleLen)

                // Compute smooth weights for Walk / Idle / Gallop tracks
                var wGallop: Double = 0.0
                var wIdle: Double = 0.0
                var wWalk: Double = 0.0

                if ct < 7.5 {
                    wIdle = Self.smoothstep(6.7, 7.5, ct)
                    wWalk = 1.0 - wIdle
                } else if ct < 12.5 {
                    let toGallop = Self.smoothstep(11.8, 12.5, ct)
                    wGallop = toGallop
                    wIdle = 1.0 - toGallop
                } else if ct < 17.8 {
                    let toWalk = Self.smoothstep(17.0, 17.8, ct)
                    wWalk = toWalk
                    wGallop = 1.0 - toWalk
                } else if ct < 27.5 {
                    let toIdle = Self.smoothstep(26.7, 27.5, ct)
                    wIdle = toIdle
                    wWalk = 1.0 - toIdle
                } else {
                    let toWalk = Self.smoothstep(31.2, 32.0, ct)
                    wWalk = toWalk
                    wIdle = 1.0 - toWalk
                }

                // Facing direction & smooth horizontal turnaround squash (cos-like turn illusion)
                let facingLeft: Bool
                var turnScaleX: Double = 1.0
                if ct >= 20.5 && ct < 21.3 {
                    let u = (ct - 20.5) / 0.8
                    facingLeft = u >= 0.5
                    turnScaleX = max(0.32, abs(cos(u * Double.pi)))
                } else if ct >= 31.2 {
                    let u = (ct - 31.2) / 0.8
                    facingLeft = u < 0.5
                    turnScaleX = max(0.32, abs(cos(u * Double.pi)))
                } else {
                    facingLeft = (ct >= 21.3 && ct < 31.2)
                }

                // Gentle horizontal roaming offset across the open stage (normalized -1..+1 -> ±75px)
                let roamNorm: Double
                if ct < 7.5 {
                    roamNorm = -0.85 + 1.15 * Self.smoothstep(0.0, 7.2, ct) // walks from -0.85 -> +0.30
                } else if ct < 12.5 {
                    roamNorm = 0.30 // stands calmly at +0.30
                } else if ct < 17.8 {
                    roamNorm = 0.30 + 0.58 * Self.smoothstep(12.5, 17.6, ct) // gallops to +0.88
                } else if ct < 20.5 {
                    roamNorm = 0.88 + 0.12 * Self.smoothstep(17.8, 20.3, ct) // slows to +1.00
                } else if ct < 21.3 {
                    roamNorm = 1.00
                } else if ct < 27.5 {
                    roamNorm = 1.00 - 1.85 * Self.smoothstep(21.3, 27.2, ct) // leisurely walks back to -0.85
                } else {
                    roamNorm = -0.85 // pauses serenely at -0.85
                }
                let maxRoamPx = min(max(size.width * 0.11, 52.0), 115.0)
                let roamOffsetX = roamNorm * maxRoamPx

                let w = atlas.width
                let h = atlas.height
                let frameStride = w * h
                let bytes = atlas.bytes

                // Compute smooth dual-frame indices per active track
                let gPhase = (t / 1.18).truncatingRemainder(dividingBy: 1.0)
                let gExact = gPhase * Double(atlas.gallopCount)
                let gf0 = Int(floor(gExact)) % atlas.gallopCount
                let gf1 = (gf0 + 1) % atlas.gallopCount
                let gBlend = gExact - floor(gExact)

                let wkPhase = (t / 1.95).truncatingRemainder(dividingBy: 1.0)
                let wkExact = wkPhase * Double(atlas.walkCount)
                let wf0 = Int(floor(wkExact)) % atlas.walkCount
                let wf1 = (wf0 + 1) % atlas.walkCount
                let wBlend = wkExact - floor(wkExact)

                let idPhase = (t / 5.4).truncatingRemainder(dividingBy: 1.0)
                let idExact = idPhase * Double(atlas.idleCount)
                let if0 = Int(floor(idExact)) % atlas.idleCount
                let if1 = (if0 + 1) % atlas.idleCount
                let iBlend = idExact - floor(idExact)

                let gBase0 = atlas.gallopOffset + gf0 * frameStride
                let gBase1 = atlas.gallopOffset + gf1 * frameStride
                let wBase0 = atlas.walkOffset + wf0 * frameStride
                let wBase1 = atlas.walkOffset + wf1 * frameStride
                let iBase0 = atlas.idleOffset + if0 * frameStride
                let iBase1 = atlas.idleOffset + if1 * frameStride

                let targetWidth = min(max(size.width * 0.52, 430.0), 610.0)
                let pitch = targetWidth / Double(w)
                let dotSize = max(2.1, pitch * 0.72)

                // Subtle vertical gallop suspension heave (only when galloping!)
                let strideHeave = wGallop * sin(gPhase * 2.0 * Double.pi) * (pitch * 1.1)
                let centerX = size.width * 0.5 + 10.0 + roamOffsetX
                let originY = (size.height * 0.40) - (Double(h) * pitch) * 0.5 + strideHeave

                var bucket0 = Path()
                var bucket1 = Path()
                var bucket2 = Path()
                var bucket3 = Path()

                let inv255 = 1.0 / 255.0
                let halfW = Double(w) * 0.5

                for row in 0..<h {
                    let rowOff = row * w
                    let by = (row & 3) * 4
                    let py = originY + Double(row) * pitch

                    for col in 0..<w {
                        // Sample source column (mirrored smoothly when facing left)
                        let srcCol = facingLeft ? (w - 1 - col) : col
                        let idx = rowOff + srcCol

                        var raw: Double = 0.0
                        if wGallop > 0.005 {
                            let v = Double(bytes[gBase0 + idx]) * (1.0 - gBlend) + Double(bytes[gBase1 + idx]) * gBlend
                            raw += v * wGallop
                        }
                        if wWalk > 0.005 {
                            let v = Double(bytes[wBase0 + idx]) * (1.0 - wBlend) + Double(bytes[wBase1 + idx]) * wBlend
                            raw += v * wWalk
                        }
                        if wIdle > 0.005 {
                            let v = Double(bytes[iBase0 + idx]) * (1.0 - iBlend) + Double(bytes[iBase1 + idx]) * iBlend
                            raw += v * wIdle
                        }

                        raw *= inv255
                        guard raw > 0.085 else { continue }

                        let tonal: Double = isDarkMode ? max(0.16, min(0.96, 1.12 - raw)) : raw
                        let threshold = Self.bayer4[by + (col & 3)]
                        let dithered = tonal + (threshold - 0.5) * 0.34
                        guard dithered > 0.16 else { continue }

                        // Quantize X onto strict orthogonal halftone matrix even during turnaround
                        let relCol = (Double(col) - halfW) * turnScaleX
                        let qX = centerX + floor(relCol) * pitch
                        let rect = CGRect(x: qX, y: py, width: dotSize, height: dotSize)

                        if dithered > 0.72 { bucket0.addRect(rect) }
                        else if dithered > 0.52 { bucket1.addRect(rect) }
                        else if dithered > 0.34 { bucket2.addRect(rect) }
                        else { bucket3.addRect(rect) }
                    }
                }

                // Kinetic hoof-dust halftone micro-dots (intense during gallop, whisper-light during walk, calm 0 during pause!)
                let dustActivity = wGallop + wWalk * 0.28
                if dustActivity > 0.12 {
                    let groundRow = Double(h) * 0.80
                    let dirSign: Double = facingLeft ? 1.0 : -1.0
                    let count = Int(round(18.0 * dustActivity))
                    for i in 0..<count {
                        let seed = Double(i) * 1.6180339
                        let life = (t * (0.45 + 0.50 * wGallop) + seed).truncatingRemainder(dividingBy: 1.0)
                        let baseCol = -halfW * 0.35 + (seed.truncatingRemainder(dividingBy: 0.55)) * Double(w) * 0.65
                        let colPos = baseCol + dirSign * life * (14.0 + 22.0 * wGallop)
                        let rowPos = groundRow - sin(life * Double.pi) * (2.0 + 4.5 * wGallop)
                        let fade = sin(life * Double.pi) * dustActivity
                        guard fade > 0.18 else { continue }
                        let rect = CGRect(
                            x: centerX + floor(colPos) * pitch,
                            y: originY + floor(rowPos) * pitch,
                            width: dotSize * 0.85,
                            height: dotSize * 0.85
                        )
                        if fade > 0.60 { bucket2.addRect(rect) } else { bucket3.addRect(rect) }
                    }
                }

                let baseInk = isDarkMode
                    ? Color(red: 238.0 / 255.0, green: 241.0 / 255.0, blue: 247.0 / 255.0)
                    : Color(red: 18.0 / 255.0, green: 19.0 / 255.0, blue: 22.0 / 255.0)

                context.fill(bucket3, with: .color(baseInk.opacity(0.20 * opacityScale)))
                context.fill(bucket2, with: .color(baseInk.opacity(0.40 * opacityScale)))
                context.fill(bucket1, with: .color(baseInk.opacity(0.66 * opacityScale)))
                context.fill(bucket0, with: .color(baseInk.opacity(0.92 * opacityScale)))
            }
        }
        .allowsHitTesting(false)
    }
}

// MARK: - 2. Optional Sharkode-Style Quantized Halftone Square-Dot Swimming Fish Vortex

private struct HalftoneFishActor {
    let orbitRadiusX: Double
    let orbitRadiusY: Double
    let orbitCenterOffsetX: Double
    let orbitCenterOffsetY: Double
    let angularSpeed: Double
    let phaseOffset: Double
    let bodyLength: Double
    let maxHalfWidth: Double
    let tailBeatFreq: Double
    let isHammerhead: Bool
    let pectoralSpan: Double
    let dorsalScale: Double
}

struct SharkodeHalftoneFishView: View {
    let isDarkMode: Bool
    var opacityScale: Double = 1.0
    var scaleMultiplier: Double = 1.0

    private let actors: [HalftoneFishActor] = [
        HalftoneFishActor(orbitRadiusX: 168, orbitRadiusY: 146, orbitCenterOffsetX: 28, orbitCenterOffsetY: -6, angularSpeed: -0.26, phaseOffset: 0.12, bodyLength: 215, maxHalfWidth: 23, tailBeatFreq: 2.85, isHammerhead: true, pectoralSpan: 56, dorsalScale: 1.08),
        HalftoneFishActor(orbitRadiusX: 136, orbitRadiusY: 122, orbitCenterOffsetX: -26, orbitCenterOffsetY: 12, angularSpeed: -0.31, phaseOffset: 2.48, bodyLength: 158, maxHalfWidth: 19, tailBeatFreq: 3.35, isHammerhead: false, pectoralSpan: 39, dorsalScale: 0.92),
        HalftoneFishActor(orbitRadiusX: 154, orbitRadiusY: 132, orbitCenterOffsetX: -6, orbitCenterOffsetY: 22, angularSpeed: -0.29, phaseOffset: 4.42, bodyLength: 168, maxHalfWidth: 18, tailBeatFreq: 3.15, isHammerhead: false, pectoralSpan: 42, dorsalScale: 1.05),
        HalftoneFishActor(orbitRadiusX: 118, orbitRadiusY: 108, orbitCenterOffsetX: -12, orbitCenterOffsetY: -30, angularSpeed: -0.37, phaseOffset: 1.48, bodyLength: 114, maxHalfWidth: 13.5, tailBeatFreq: 4.10, isHammerhead: false, pectoralSpan: 26, dorsalScale: 0.78)
    ]

    private static let bayer4: [Double] = [
         0.0 / 16.0,  8.0 / 16.0,  2.0 / 16.0, 10.0 / 16.0,
        12.0 / 16.0,  4.0 / 16.0, 14.0 / 16.0,  6.0 / 16.0,
         3.0 / 16.0, 11.0 / 16.0,  1.0 / 16.0,  9.0 / 16.0,
        15.0 / 16.0,  7.0 / 16.0, 13.0 / 16.0,  5.0 / 16.0
    ]

    var isPaused: Bool = false

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 15.0, paused: isPaused)) { timeline in
            let t = timeline.date.timeIntervalSinceReferenceDate
            Canvas(opaque: false, colorMode: .linear, rendersAsynchronously: true) { context, size in
                let cx = size.width * 0.5
                let cy = size.height * 0.45
                let fit = min(size.width / 660.0, size.height / 540.0)
                let globalScale = max(0.72, min(1.18, fit)) * scaleMultiplier
                let pitch: Double = 3.9
                let dotSize: Double = 2.75

                var bucket0 = Path(), bucket1 = Path(), bucket2 = Path(), bucket3 = Path()
                for actor in actors {
                    renderActor(actor, time: t, cx: cx, cy: cy, scale: globalScale, pitch: pitch, dotSize: dotSize, bounds: size, bucket0: &bucket0, bucket1: &bucket1, bucket2: &bucket2, bucket3: &bucket3)
                }

                let baseInk = isDarkMode
                    ? Color(red: 235.0 / 255.0, green: 238.0 / 255.0, blue: 245.0 / 255.0)
                    : Color(red: 22.0 / 255.0, green: 23.0 / 255.0, blue: 26.0 / 255.0)

                context.fill(bucket3, with: .color(baseInk.opacity(0.20 * opacityScale)))
                context.fill(bucket2, with: .color(baseInk.opacity(0.42 * opacityScale)))
                context.fill(bucket1, with: .color(baseInk.opacity(0.68 * opacityScale)))
                context.fill(bucket0, with: .color(baseInk.opacity(0.92 * opacityScale)))
            }
        }
        .allowsHitTesting(false)
    }

    private func renderActor(
        _ actor: HalftoneFishActor, time: Double, cx: Double, cy: Double, scale: Double,
        pitch: Double, dotSize: Double, bounds: CGSize,
        bucket0: inout Path, bucket1: inout Path, bucket2: inout Path, bucket3: inout Path
    ) {
        let len = actor.bodyLength * scale, maxW = actor.maxHalfWidth * scale
        let rx = actor.orbitRadiusX * scale, ry = actor.orbitRadiusY * scale
        let ocx = cx + actor.orbitCenterOffsetX * scale, ocy = cy + actor.orbitCenterOffsetY * scale
        let segCount = 24
        var spineX = [Double](repeating: 0, count: segCount), spineY = [Double](repeating: 0, count: segCount)
        var tangentX = [Double](repeating: 0, count: segCount), tangentY = [Double](repeating: 0, count: segCount)

        let headAngle = actor.phaseOffset + time * actor.angularSpeed
        let effRx = rx * (1.0 + 0.06 * sin(time * 0.55 + actor.phaseOffset * 1.7))
        let effRy = ry * (1.0 + 0.05 * cos(time * 0.43 + actor.phaseOffset))
        let angularSpan = (len / max(Double.pi * (effRx + effRy), 120.0)) * (2.0 * Double.pi)

        var minX = Double.greatestFiniteMagnitude, maxX = -Double.greatestFiniteMagnitude
        var minY = Double.greatestFiniteMagnitude, maxY = -Double.greatestFiniteMagnitude

        for i in 0..<segCount {
            let u = Double(i) / Double(segCount - 1)
            let dirSign = actor.angularSpeed >= 0 ? 1.0 : -1.0
            let theta = headAngle - dirSign * u * angularSpan
            let baseX = ocx + cos(theta) * effRx, baseY = ocy + sin(theta) * effRy
            let rawTx = -sin(theta) * effRx * dirSign, rawTy = cos(theta) * effRy * dirSign
            let tLen = max(0.001, hypot(rawTx, rawTy))
            let tx = rawTx / tLen, ty = rawTy / tLen
            let lateral = sin(time * actor.tailBeatFreq - u * 5.6 + actor.phaseOffset) * len * (0.014 + 0.095 * pow(u, 1.85))
            let px = baseX - ty * lateral, py = baseY + tx * lateral
            spineX[i] = px; spineY[i] = py; tangentX[i] = tx; tangentY[i] = ty
            let pad = max(maxW, actor.pectoralSpan * scale * 0.72)
            minX = min(minX, px - pad); maxX = max(maxX, px + pad)
            minY = min(minY, py - pad); maxY = max(maxY, py + pad)
        }

        let startCol = max(0, Int(floor(minX / pitch))), endCol = min(Int(ceil(bounds.width / pitch)), Int(ceil(maxX / pitch)))
        let startRow = max(0, Int(floor(minY / pitch))), endRow = min(Int(ceil(bounds.height / pitch)), Int(ceil(maxY / pitch)))
        guard startCol <= endCol && startRow <= endRow else { return }
        let pecSpan = actor.pectoralSpan * scale

        for row in startRow...endRow {
            let gy = Double(row) * pitch, by = (row & 3) * 4
            for col in startCol...endCol {
                let gx = Double(col) * pitch
                var bestDistSq = Double.greatestFiniteMagnitude, bestIdx = 0
                for i in 0..<segCount {
                    let dx = gx - spineX[i], dy = gy - spineY[i], d2 = dx * dx + dy * dy
                    if d2 < bestDistSq { bestDistSq = d2; bestIdx = i }
                }
                let i0 = max(0, min(segCount - 2, bestIdx))
                let ax = spineX[i0], ay = spineY[i0], abx = spineX[i0 + 1] - ax, aby = spineY[i0 + 1] - ay
                let frac = max(0.0, min(1.0, ((gx - ax) * abx + (gy - ay) * aby) / max(0.0001, abx * abx + aby * aby)))
                let dx = gx - (ax + abx * frac), dy = gy - (ay + aby * frac), dist = hypot(dx, dy)
                let u = (Double(i0) + frac) / Double(segCount - 1)
                let side = dx * (-tangentY[bestIdx]) + dy * tangentX[bestIdx]

                var halfWidth: Double
                if u < 0.08 {
                    let k = u / 0.08
                    halfWidth = actor.isHammerhead ? max(maxW * 0.42 * sqrt(k), sin(k * Double.pi) * maxW * 1.48) : maxW * 0.72 * sqrt(max(0.0, k))
                } else if u < 0.30 {
                    halfWidth = maxW * (0.72 + 0.28 * sin(((u - 0.08) / 0.22) * Double.pi * 0.5))
                } else if u < 0.84 {
                    halfWidth = maxW * (1.0 - 0.84 * pow((u - 0.30) / 0.54, 1.32))
                } else {
                    let k = (u - 0.84) / 0.16
                    let notchHalf = k > 0.48 ? maxW * 0.72 * ((k - 0.48) / 0.52) : 0.0
                    halfWidth = abs(side) < notchHalf ? -1.0 : maxW * (0.16 + 1.18 * pow(k, 0.88))
                }

                var finCoverage = 0.0
                if u >= 0.20 && u <= 0.46 {
                    let fu = (u - 0.20) / 0.26
                    let finReach = maxW * 0.78 + pecSpan * sin(pow(fu, 0.72) * Double.pi)
                    let innerCut = fu > 0.55 ? (fu - 0.55) / 0.45 * pecSpan * 0.48 : 0.0
                    if dist <= finReach && dist >= (maxW * 0.6 + innerCut) {
                        finCoverage = max(finCoverage, 0.45 + 0.42 * (1.0 - max(0.0, (dist - maxW * 0.7) / max(1.0, finReach - maxW * 0.7))))
                    }
                }

                var shade = 0.0
                if halfWidth > 0 && dist <= halfWidth {
                    let radial = min(1.0, dist / max(0.5, halfWidth))
                    shade = min(1.0, (0.28 + 0.72 * sqrt(max(0.0, 1.0 - radial * radial))) * (0.78 + 0.22 * (side / max(1.0, halfWidth))))
                }
                if finCoverage > shade { shade = finCoverage }
                guard shade > 0.12 else { continue }
                let dithered = shade + (Self.bayer4[by + (col & 3)] - 0.5) * 0.28
                guard dithered > 0.20 else { continue }
                let rect = CGRect(x: gx - dotSize * 0.5, y: gy - dotSize * 0.5, width: dotSize, height: dotSize)
                if dithered > 0.72 { bucket0.addRect(rect) }
                else if dithered > 0.50 { bucket1.addRect(rect) }
                else if dithered > 0.32 { bucket2.addRect(rect) }
                else { bucket3.addRect(rect) }
            }
        }
    }
}

// MARK: - 3. Optional Native AVQueuePlayer Video Layer

final class NativeLoopingVideoHostView: NSView {
    private var queuePlayer: AVQueuePlayer?
    private var looper: AVPlayerLooper?
    private var playerLayer: AVPlayerLayer?
    private var currentURL: URL?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.backgroundColor = NSColor.clear.cgColor
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) not supported") }

    // Background video layer must NEVER intercept mouse clicks
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        playerLayer?.frame = bounds
        CATransaction.commit()
    }

    func configure(url: URL?) {
        guard url != currentURL else { queuePlayer?.play(); return }
        currentURL = url
        queuePlayer?.pause(); looper?.disableLooping(); looper = nil; queuePlayer = nil
        playerLayer?.removeFromSuperlayer(); playerLayer = nil
        guard let url else { return }
        let item = AVPlayerItem(url: url)
        let player = AVQueuePlayer()
        player.isMuted = true
        player.actionAtItemEnd = .none
        player.preventsDisplaySleepDuringVideoPlayback = false
        let newLooper = AVPlayerLooper(player: player, templateItem: item)
        let pLayer = AVPlayerLayer(player: player)
        pLayer.videoGravity = .resizeAspectFill
        pLayer.frame = bounds
        layer?.addSublayer(pLayer)
        self.queuePlayer = player; self.looper = newLooper; self.playerLayer = pLayer
        player.play()
    }

    deinit { queuePlayer?.pause(); looper?.disableLooping() }
}

struct NativeCinemaVideoPlayerView: NSViewRepresentable {
    let videoURL: URL?
    func makeNSView(context: Context) -> NativeLoopingVideoHostView {
        let v = NativeLoopingVideoHostView(); v.configure(url: videoURL); return v
    }
    func updateNSView(_ nsView: NativeLoopingVideoHostView, context: Context) {
        nsView.configure(url: videoURL)
    }
}

// MARK: - 4. Full-Window Cool Platinum Liquid Glass × Halftone Galloping Stallion Backdrop

struct EarthOneCinemaWindowBackdrop: View {
    @ObservedObject private var backdrop = EarthOneBackdropStore.shared
    let isDarkMode: Bool
    let needsLegibilityVeil: Bool

    var body: some View {
        ZStack {
            switch backdrop.style {
            case .halftoneStallion:
                (isDarkMode
                    ? Color(red: 12.0 / 255.0, green: 13.0 / 255.0, blue: 16.0 / 255.0).opacity(0.84)
                    : Color(red: 243.0 / 255.0, green: 244.0 / 255.0, blue: 246.0 / 255.0).opacity(0.82))
                    .ignoresSafeArea()

                RadialGradient(
                    colors: isDarkMode
                        ? [Color.white.opacity(0.055), Color.clear]
                        : [Color.white.opacity(0.72), Color.clear],
                    center: .center,
                    startRadius: 30,
                    endRadius: 560
                )
                .ignoresSafeArea()

                ArchitecturalMicroGridView(isDark: isDarkMode, spacing: 14)
                    .ignoresSafeArea()

                HalftoneGallopingStallionView(
                    isDarkMode: isDarkMode,
                    opacityScale: needsLegibilityVeil ? 0.14 : 0.98,
                    isPaused: needsLegibilityVeil
                )
                .ignoresSafeArea()

            case .halftoneFish:
                (isDarkMode
                    ? Color(red: 12.0 / 255.0, green: 13.0 / 255.0, blue: 16.0 / 255.0).opacity(0.84)
                    : Color(red: 243.0 / 255.0, green: 244.0 / 255.0, blue: 246.0 / 255.0).opacity(0.82))
                    .ignoresSafeArea()
                ArchitecturalMicroGridView(isDark: isDarkMode, spacing: 14)
                    .ignoresSafeArea()
                SharkodeHalftoneFishView(
                    isDarkMode: isDarkMode,
                    opacityScale: needsLegibilityVeil ? 0.15 : 0.96,
                    isPaused: needsLegibilityVeil
                )
                .ignoresSafeArea()

            case .minimalGrid:
                (isDarkMode
                    ? Color(red: 12.0 / 255.0, green: 13.0 / 255.0, blue: 16.0 / 255.0).opacity(0.86)
                    : Color(red: 243.0 / 255.0, green: 244.0 / 255.0, blue: 246.0 / 255.0).opacity(0.84))
                    .ignoresSafeArea()
                ArchitecturalMicroGridView(isDark: isDarkMode, spacing: 14)
                    .ignoresSafeArea()

            case .cinemaVideo:
                NativeCinemaVideoPlayerView(videoURL: backdrop.resolvedVideoURL)
                    .ignoresSafeArea()
                if needsLegibilityVeil {
                    Rectangle()
                        .fill(.ultraThinMaterial)
                        .opacity(isDarkMode ? 0.84 : 0.82)
                        .ignoresSafeArea()
                    (isDarkMode ? Color.black.opacity(0.42) : Color.white.opacity(0.48))
                        .ignoresSafeArea()
                }
            }
        }
        .allowsHitTesting(false)
    }
}
