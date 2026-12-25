import SwiftUI
import AppKit
import SceneKit

// MARK: - EARTH ONE Living 3D Pearl-White Arabian Stallion Ecosystem (v77.0.0 — Zero WebKit, Zero @State, 60fps Metal)

private final class Horse3DMeshAsset {
    static let shared = Horse3DMeshAsset()

    let geometries: [SCNGeometry]
    let frameCount: Int
    let standFrameIndex: Int
    let grazeFrameIndex: Int

    private init() {
        guard let url = Bundle.main.url(forResource: "horse3d", withExtension: "bin"),
              let data = try? Data(contentsOf: url),
              data.count > 16 else {
            self.geometries = []
            self.frameCount = 0
            self.standFrameIndex = 0
            self.grazeFrameIndex = 0
            return
        }

        let magic = String(data: data.subdata(in: 0..<4), encoding: .ascii) ?? ""
        let hasVertexColors = (magic == "H3D2")
        let numFrames = Int(data.withUnsafeBytes { $0.load(fromByteOffset: 4, as: UInt32.self) })
        let numVerts = Int(data.withUnsafeBytes { $0.load(fromByteOffset: 8, as: UInt32.self) })
        let numIndices = Int(data.withUnsafeBytes { $0.load(fromByteOffset: 12, as: UInt32.self) })

        let idxBytes = numIndices * 4
        let frameVertBytes = numVerts * 12
        let colorBytes = hasVertexColors ? frameVertBytes : 0
        let requiredBytes = 16 + idxBytes + colorBytes + numFrames * frameVertBytes * 2
        guard numFrames > 0, numVerts > 0, numIndices > 0, data.count >= requiredBytes else {
            self.geometries = []
            self.frameCount = 0
            self.standFrameIndex = 0
            self.grazeFrameIndex = 0
            return
        }

        let idxData = data.subdata(in: 16..<(16 + idxBytes))
        let element = SCNGeometryElement(
            data: idxData,
            primitiveType: .triangles,
            primitiveCount: numIndices / 3,
            bytesPerIndex: 4
        )

        var cursor = 16 + idxBytes
        var colorSource: SCNGeometrySource? = nil
        if hasVertexColors {
            let colorData = data.subdata(in: cursor..<(cursor + frameVertBytes))
            cursor += frameVertBytes
            colorSource = SCNGeometrySource(
                data: colorData,
                semantic: .color,
                vectorCount: numVerts,
                usesFloatComponents: true,
                componentsPerVector: 3,
                bytesPerComponent: 4,
                dataOffset: 0,
                dataStride: 12
            )
        }

        var built: [SCNGeometry] = []
        built.reserveCapacity(numFrames)

        for _ in 0..<numFrames {
            let posData = data.subdata(in: cursor..<(cursor + frameVertBytes))
            cursor += frameVertBytes
            let normData = data.subdata(in: cursor..<(cursor + frameVertBytes))
            cursor += frameVertBytes

            let posSource = SCNGeometrySource(
                data: posData,
                semantic: .vertex,
                vectorCount: numVerts,
                usesFloatComponents: true,
                componentsPerVector: 3,
                bytesPerComponent: 4,
                dataOffset: 0,
                dataStride: 12
            )
            let normSource = SCNGeometrySource(
                data: normData,
                semantic: .normal,
                vectorCount: numVerts,
                usesFloatComponents: true,
                componentsPerVector: 3,
                bytesPerComponent: 4,
                dataOffset: 0,
                dataStride: 12
            )
            var sources = [posSource, normSource]
            if let cs = colorSource { sources.append(cs) }
            built.append(SCNGeometry(sources: sources, elements: [element]))
        }

        self.geometries = built
        self.frameCount = built.count
        self.standFrameIndex = built.count > 15 ? 15 : 0
        self.grazeFrameIndex = built.count > 16 ? 16 : 0
    }
}

private enum HorseBehaviorState {
    case gallop      // 英姿奔腾
    case trotWalk    // 优雅漫步
    case graze       // 低头吃草
    case rearUp      // 腾空扬蹄（前腿高高扬起）
    case lookAround  // 驻足回眸
}

final class Horse3DSceneCoordinator: NSObject, SCNSceneRendererDelegate {
    let scene = SCNScene()
    let horseNode = SCNNode()
    let shadowNode = SCNNode()
    let dustEmitterNode = SCNNode()
    let horseMaterial = SCNMaterial()
    let shadowMaterial = SCNMaterial()
    var morpher: SCNMorpher?
    var dustSystem: SCNParticleSystem?

    private let gallopFrameCount = 15
    private var totalFrameCount = 0
    private var standIdx = 15
    private var grazeIdx = 16

    // Living Ethology State Machine
    private var lastTime: TimeInterval = 0
    private var state: HorseBehaviorState = .gallop
    private var stateElapsed: Double = 0
    private var stateDuration: Double = 6.5
    private var gaitPhase: Double = 0
    private var orbitTheta: Double = 0.4
    private var currentSpeed: Double = 1.0
    private var currentPitch: Double = 0.0
    private var currentLiftY: Double = 0.0
    private var currentRoll: Double = 0.0
    private var currentHeading: Double = Double.pi * 0.44
    private var currentPos = SCNVector3(0, 0, 0)
    private var cycleStepIndex: Int = 0
    private let choreography: [(HorseBehaviorState, Double)] = [
        (.gallop, 6.2),
        (.trotWalk, 4.4),
        (.graze, 5.2),
        (.rearUp, 3.8),
        (.gallop, 5.6),
        (.lookAround, 3.4)
    ]

    var isDarkMode: Bool = false

    override init() {
        super.init()
        setupScene()
    }

    private func setupScene() {
        scene.background.contents = NSColor.clear

        let asset = Horse3DMeshAsset.shared
        totalFrameCount = asset.frameCount
        standIdx = asset.standFrameIndex
        grazeIdx = asset.grazeFrameIndex

        // Luminous Pure Pearl-White Arabian Stallion PBR Coat (shows sculpted muscles cleanly in Light & Dark!)
        horseMaterial.lightingModel = .physicallyBased
        horseMaterial.isDoubleSided = false
        applyMaterialTheme(isDark: isDarkMode)

        if let baseGeom = asset.geometries.first?.copy() as? SCNGeometry {
            let targetCopies: [SCNGeometry] = asset.geometries.compactMap { g in
                guard let copy = g.copy() as? SCNGeometry else { return nil }
                copy.materials = [horseMaterial]
                return copy
            }
            baseGeom.materials = [horseMaterial]
            horseNode.geometry = baseGeom

            let m = SCNMorpher()
            m.targets = targetCopies
            m.calculationMode = .normalized
            horseNode.morpher = m
            morpher = m
        }

        scene.rootNode.addChildNode(horseNode)

        // Minimalist Botanical Grass Tufts on the Meadow Floor (for natural grazing ecosystem!)
        addMinimalistMeadowTufts()

        // Soft Radial Ground Contact Shadow
        let shadowPlane = SCNPlane(width: 4.4, height: 2.3)
        shadowMaterial.lightingModel = .constant
        shadowMaterial.diffuse.contents = Self.makeRadialShadowImage()
        shadowMaterial.isDoubleSided = true
        shadowMaterial.writesToDepthBuffer = false
        shadowPlane.materials = [shadowMaterial]
        shadowNode.geometry = shadowPlane
        shadowNode.eulerAngles = SCNVector3(-Float.pi * 0.5, 0, 0)
        shadowNode.position = SCNVector3(0, -0.02, 0)
        scene.rootNode.addChildNode(shadowNode)

        // Subtle Hoof Dust & Sunlit Atmosphere Particle Emitter
        let dust = SCNParticleSystem()
        dust.birthRate = 14
        dust.particleLifeSpan = 0.85
        dust.particleSize = 0.045
        dust.particleSizeVariation = 0.025
        dust.particleVelocity = 0.45
        dust.particleVelocityVariation = 0.35
        dust.spreadingAngle = 55
        dust.emittingDirection = SCNVector3(0, 1, -0.4)
        dust.particleColor = NSColor(white: 0.72, alpha: 0.28)
        dust.blendMode = .alpha
        dust.isAffectedByGravity = false
        dustEmitterNode.addParticleSystem(dust)
        dustSystem = dust
        scene.rootNode.addChildNode(dustEmitterNode)

        // Cinematic Natural Daylight + Studio Sculpting Lights (brings out pure white coat depth!)
        let sunKey = SCNNode()
        sunKey.light = SCNLight()
        sunKey.light?.type = .directional
        sunKey.light?.intensity = 1220
        sunKey.light?.color = NSColor(red: 1.0, green: 0.985, blue: 0.96, alpha: 1.0)
        sunKey.eulerAngles = SCNVector3(-0.72, 0.58, 0)
        scene.rootNode.addChildNode(sunKey)

        let skyRim = SCNNode()
        skyRim.light = SCNLight()
        skyRim.light?.type = .directional
        skyRim.light?.intensity = 920
        skyRim.light?.color = NSColor(red: 0.84, green: 0.90, blue: 1.0, alpha: 1.0)
        skyRim.eulerAngles = SCNVector3(-0.18, -2.4, 0)
        scene.rootNode.addChildNode(skyRim)

        let groundFill = SCNNode()
        groundFill.light = SCNLight()
        groundFill.light?.type = .directional
        groundFill.light?.intensity = 280
        groundFill.light?.color = NSColor(red: 0.82, green: 0.86, blue: 0.84, alpha: 1.0)
        groundFill.eulerAngles = SCNVector3(0.95, 0.2, 0)
        scene.rootNode.addChildNode(groundFill)

        let ambient = SCNNode()
        ambient.light = SCNLight()
        ambient.light?.type = .ambient
        ambient.light?.intensity = 290
        ambient.light?.color = NSColor(red: 0.78, green: 0.81, blue: 0.86, alpha: 1.0)
        scene.rootNode.addChildNode(ambient)

        // Cinema 35mm Framing Camera (generous headroom for dramatic rearing-up silhouette!)
        let camNode = SCNNode()
        camNode.camera = SCNCamera()
        camNode.camera?.fieldOfView = 33
        camNode.camera?.zNear = 0.2
        camNode.camera?.zFar = 50.0
        camNode.position = SCNVector3(0, 1.55, 7.9)
        camNode.look(at: SCNVector3(0, 1.12, 0))
        scene.rootNode.addChildNode(camNode)
    }

    private func addMinimalistMeadowTufts() {
        let grassMat = SCNMaterial()
        grassMat.lightingModel = .physicallyBased
        grassMat.diffuse.contents = NSColor(red: 0.42, green: 0.51, blue: 0.41, alpha: 0.82)
        grassMat.roughness.contents = 0.85
        grassMat.isDoubleSided = true

        let clusterSpots: [(Double, Double)] = [
            (-2.1, 0.2), (-0.8, 0.85), (0.6, -0.75), (1.95, 0.45),
            (2.45, -0.35), (-1.55, -0.85), (0.15, 0.92), (1.2, 0.12)
        ]
        for (cx, cz) in clusterSpots {
            for b in 0..<5 {
                let angle = Double(b) * 1.25 + cx
                let h = CGFloat(0.18 + Double(b % 3) * 0.06)
                let blade = SCNCone(topRadius: 0.002, bottomRadius: 0.014, height: h)
                blade.materials = [grassMat]
                let n = SCNNode(geometry: blade)
                let ox = cos(angle) * 0.11
                let oz = sin(angle) * 0.11
                n.position = SCNVector3(cx + ox, Double(h) * 0.45, cz + oz)
                n.eulerAngles = SCNVector3(Float(sin(angle) * 0.24), Float(angle), Float(cos(angle) * 0.22))
                scene.rootNode.addChildNode(n)
            }
        }
    }

    func applyMaterialTheme(isDark: Bool) {
        self.isDarkMode = isDark
        // Pure Pearl-White Stallion in BOTH modes! Slightly cooler shadow contrast in light mode so white coat pops sharply.
        horseMaterial.diffuse.contents = isDark
            ? NSColor(red: 0.99, green: 0.99, blue: 1.0, alpha: 1.0)
            : NSColor(red: 0.96, green: 0.965, blue: 0.975, alpha: 1.0)
        horseMaterial.metalness.contents = isDark ? 0.18 : 0.14
        horseMaterial.roughness.contents = isDark ? 0.34 : 0.38
        shadowMaterial.transparency = isDark ? 0.42 : 0.26
    }

    private static func makeRadialShadowImage() -> NSImage {
        let size = NSSize(width: 256, height: 256)
        let img = NSImage(size: size)
        img.lockFocus()
        let grad = NSGradient(colors: [
            NSColor.black.withAlphaComponent(0.52),
            NSColor.black.withAlphaComponent(0.16),
            NSColor.black.withAlphaComponent(0.0)
        ])
        grad?.draw(in: NSRect(origin: .zero, size: size), relativeCenterPosition: .zero)
        img.unlockFocus()
        return img
    }

    private func setAllMorphWeightsZero(_ m: SCNMorpher) {
        for i in 0..<totalFrameCount { m.setWeight(0.0, forTargetAt: i) }
    }

    private func smoothstep(_ x: Double) -> Double {
        let t = max(0.0, min(1.0, x))
        return t * t * (3.0 - 2.0 * t)
    }

    // 60fps Living Behavior Ethology Loop: Gallop -> Trot/Walk -> Graze -> Rear Up -> Gallop -> Look Around
    func renderer(_ renderer: SCNSceneRenderer, updateAtTime time: TimeInterval) {
        if lastTime == 0 { lastTime = time }
        let dt = min(0.05, max(0.001, time - lastTime))
        lastTime = time

        stateElapsed += dt
        if stateElapsed >= stateDuration {
            stateElapsed = 0
            cycleStepIndex = (cycleStepIndex + 1) % choreography.count
            let next = choreography[cycleStepIndex]
            state = next.0
            stateDuration = next.1
        }

        let progress = stateElapsed / max(0.1, stateDuration)

        // Target parameters per living state
        var targetSpeed = 0.0
        var targetPitch = 0.0
        var targetLiftY = 0.0
        var targetRoll = 0.0
        var targetDustRate: CGFloat = 0

        switch state {
        case .gallop:
            targetSpeed = 1.0
            targetDustRate = 18
        case .trotWalk:
            targetSpeed = 0.38
            targetDustRate = 4
        case .graze:
            targetSpeed = 0.0
            targetDustRate = 0
        case .rearUp:
            targetSpeed = 0.0
            // Smooth majestic rise -> heroic hold -> graceful landing
            let rise = smoothstep(progress / 0.28)
            let land = 1.0 - smoothstep((progress - 0.72) / 0.28)
            let env = min(rise, land)
            targetPitch = -0.58 * env
            targetLiftY = 0.16 * env
            targetDustRate = env > 0.15 ? 10 : 0
        case .lookAround:
            targetSpeed = 0.0
            targetDustRate = 0
        }

        let lerp = min(1.0, dt * 4.5)
        currentSpeed += (targetSpeed - currentSpeed) * lerp
        currentPitch += (targetPitch - currentPitch) * min(1.0, dt * 6.0)
        currentLiftY += (targetLiftY - currentLiftY) * min(1.0, dt * 6.0)
        dustSystem?.birthRate = targetDustRate

        // Advance spatial oval patrol proportional to living speed
        let orbitSpeed = 0.44 * currentSpeed
        orbitTheta += orbitSpeed * dt
        let rx: Double = 2.45
        let rz: Double = 0.95

        let px = sin(orbitTheta) * rx
        let pz = cos(orbitTheta) * rz - 0.30
        let vx = cos(orbitTheta) * rx
        let vz = -sin(orbitTheta) * rz
        var desiredHeading = atan2(vx, vz)

        if state == .lookAround {
            // Gently glance toward the user's side as if alive & attentive
            let glance = sin(progress * Double.pi) * 0.42
            desiredHeading += glance
        }
        if state == .gallop {
            targetRoll = -cos(orbitTheta) * 0.085
        }
        currentRoll += (targetRoll - currentRoll) * lerp

        // Shortest-angle heading interpolation
        var deltaH = desiredHeading - currentHeading
        while deltaH > Double.pi { deltaH -= Double.pi * 2.0 }
        while deltaH < -Double.pi { deltaH += Double.pi * 2.0 }
        currentHeading += deltaH * min(1.0, dt * 5.0)
        currentPos = SCNVector3(px, currentLiftY, pz)

        // Morph-target animation blending per behavior state
        if let m = morpher, totalFrameCount >= gallopFrameCount {
            setAllMorphWeightsZero(m)

            switch state {
            case .gallop, .trotWalk:
                let morphRate = (state == .gallop) ? 14.5 : 7.2
                gaitPhase = (gaitPhase + dt * morphRate).truncatingRemainder(dividingBy: Double(gallopFrameCount))
                let i0 = Int(floor(gaitPhase)) % gallopFrameCount
                let i1 = (i0 + 1) % gallopFrameCount
                let frac = CGFloat(gaitPhase - floor(gaitPhase))
                m.setWeight(1.0 - frac, forTargetAt: i0)
                m.setWeight(frac, forTargetAt: i1)

                let strideNorm = sin((gaitPhase / Double(gallopFrameCount)) * Double.pi * 2.0)
                let airScale = CGFloat(1.0 - max(0.0, strideNorm) * (state == .gallop ? 0.16 : 0.06))
                shadowNode.scale = SCNVector3(airScale, airScale, 1.0)

            case .graze:
                // Smoothly bow head down to meadow grass -> rhythmic nibbling -> lift head calmly
                let downEnv = smoothstep(progress / 0.22)
                let upEnv = 1.0 - smoothstep((progress - 0.80) / 0.20)
                let nibble = (downEnv > 0.8 && upEnv > 0.8) ? (sin(stateElapsed * 5.2) * 0.10) : 0.0
                let grazeWeight = CGFloat(max(0.0, min(1.0, min(downEnv, upEnv) + nibble)))
                m.setWeight(grazeWeight, forTargetAt: grazeIdx)
                m.setWeight(1.0 - grazeWeight, forTargetAt: standIdx)
                shadowNode.scale = SCNVector3(1.04, 1.04, 1.0)

            case .rearUp:
                // Dramatic mid-air pawing with front hooves raised high!
                let rise = smoothstep(progress / 0.24)
                let land = 1.0 - smoothstep((progress - 0.76) / 0.24)
                let env = min(rise, land)
                let paw = 0.5 + 0.5 * sin(stateElapsed * 7.5)
                let wPawA = CGFloat(env * paw)
                let wPawB = CGFloat(env * (1.0 - paw))
                let wStand = CGFloat(max(0.0, 1.0 - env))
                m.setWeight(wPawA, forTargetAt: 11) // high reaching forelegs
                m.setWeight(wPawB, forTargetAt: 13) // dynamic alternate pawing forelegs
                m.setWeight(wStand, forTargetAt: standIdx)
                let rearShadow = CGFloat(1.0 - env * 0.24)
                shadowNode.scale = SCNVector3(rearShadow, rearShadow, 1.0)

            case .lookAround:
                // Subtle calm standing breath
                let breath = CGFloat(0.06 * (0.5 + 0.5 * sin(stateElapsed * 2.4)))
                m.setWeight(1.0 - breath, forTargetAt: standIdx)
                m.setWeight(breath, forTargetAt: 2)
                shadowNode.scale = SCNVector3(1.0, 1.0, 1.0)
            }
        }

        horseNode.position = currentPos
        horseNode.eulerAngles = SCNVector3(currentPitch, currentHeading, currentRoll)

        shadowNode.position = SCNVector3(px, -0.02, pz)
        shadowNode.eulerAngles = SCNVector3(-Double.pi * 0.5, currentHeading, 0.0)
        dustEmitterNode.position = SCNVector3(px, 0.08, pz)
    }
}

struct EarthOneLiving3DHorseView: NSViewRepresentable {
    let isDarkMode: Bool

    func makeCoordinator() -> Horse3DSceneCoordinator {
        let coord = Horse3DSceneCoordinator()
        coord.applyMaterialTheme(isDark: isDarkMode)
        return coord
    }

    func makeNSView(context: Context) -> SCNView {
        let view = SCNView()
        view.scene = context.coordinator.scene
        view.delegate = context.coordinator
        view.backgroundColor = .clear
        view.antialiasingMode = .multisampling4X
        view.rendersContinuously = true
        view.isPlaying = true
        view.allowsCameraControl = false
        view.preferredFramesPerSecond = 60
        view.wantsLayer = true
        view.layer?.backgroundColor = NSColor.clear.cgColor
        return view
    }

    func updateNSView(_ nsView: SCNView, context: Context) {
        if context.coordinator.isDarkMode != isDarkMode {
            context.coordinator.applyMaterialTheme(isDark: isDarkMode)
        }
        nsView.backgroundColor = .clear
        nsView.layer?.backgroundColor = NSColor.clear.cgColor
    }
}
