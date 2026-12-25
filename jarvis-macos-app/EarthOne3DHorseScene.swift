import SwiftUI
import AppKit
import SceneKit

// MARK: - EARTH ONE Native Apple SceneKit + Metal Living 3D Galloping Horse (Zero WebKit, Zero @State, 60fps GPU)

private final class Horse3DMeshAsset {
    static let shared = Horse3DMeshAsset()

    let geometries: [SCNGeometry]
    let frameCount: Int

    private init() {
        guard let url = Bundle.main.url(forResource: "horse3d", withExtension: "bin"),
              let data = try? Data(contentsOf: url),
              data.count > 16 else {
            self.geometries = []
            self.frameCount = 0
            return
        }

        let numFrames = Int(data.withUnsafeBytes { $0.load(fromByteOffset: 4, as: UInt32.self) })
        let numVerts = Int(data.withUnsafeBytes { $0.load(fromByteOffset: 8, as: UInt32.self) })
        let numIndices = Int(data.withUnsafeBytes { $0.load(fromByteOffset: 12, as: UInt32.self) })

        let idxBytes = numIndices * 4
        let frameVertBytes = numVerts * 12
        let requiredBytes = 16 + idxBytes + numFrames * frameVertBytes * 2
        guard numFrames > 0, numVerts > 0, numIndices > 0, data.count >= requiredBytes else {
            self.geometries = []
            self.frameCount = 0
            return
        }

        let idxData = data.subdata(in: 16..<(16 + idxBytes))
        let element = SCNGeometryElement(
            data: idxData,
            primitiveType: .triangles,
            primitiveCount: numIndices / 3,
            bytesPerIndex: 4
        )

        var built: [SCNGeometry] = []
        built.reserveCapacity(numFrames)
        var cursor = 16 + idxBytes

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
            built.append(SCNGeometry(sources: [posSource, normSource], elements: [element]))
        }

        self.geometries = built
        self.frameCount = built.count
    }
}

final class Horse3DSceneCoordinator: NSObject, SCNSceneRendererDelegate {
    let scene = SCNScene()
    let horseNode = SCNNode()
    let shadowNode = SCNNode()
    let horseMaterial = SCNMaterial()
    let shadowMaterial = SCNMaterial()
    var morpher: SCNMorpher?
    var frameCount: Int = 0
    private var startTime: TimeInterval = 0
    var isDarkMode: Bool = false

    override init() {
        super.init()
        setupScene()
    }

    private func setupScene() {
        scene.background.contents = NSColor.clear

        let asset = Horse3DMeshAsset.shared
        frameCount = asset.frameCount

        // Sculptural PBR Obsidian-Titanium / Silver-Titanium Material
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

        // Soft Radial Ground Contact Shadow beneath hooves
        let shadowPlane = SCNPlane(width: 4.2, height: 2.2)
        shadowMaterial.lightingModel = .constant
        shadowMaterial.diffuse.contents = Self.makeRadialShadowImage()
        shadowMaterial.isDoubleSided = true
        shadowMaterial.writesToDepthBuffer = false
        shadowPlane.materials = [shadowMaterial]
        shadowNode.geometry = shadowPlane
        shadowNode.eulerAngles = SCNVector3(-Float.pi * 0.5, 0, 0)
        shadowNode.position = SCNVector3(0, -0.02, 0)
        scene.rootNode.addChildNode(shadowNode)

        // Cinematic 3-Point Apple Studio Lighting
        let keyLight = SCNNode()
        keyLight.light = SCNLight()
        keyLight.light?.type = .directional
        keyLight.light?.intensity = 1550
        keyLight.light?.color = NSColor.white
        keyLight.eulerAngles = SCNVector3(-0.62, 0.48, 0)
        scene.rootNode.addChildNode(keyLight)

        let rimLight = SCNNode()
        rimLight.light = SCNLight()
        rimLight.light?.type = .directional
        rimLight.light?.intensity = 1350
        rimLight.light?.color = NSColor(red: 0.94, green: 0.96, blue: 1.0, alpha: 1.0)
        rimLight.eulerAngles = SCNVector3(-0.22, -2.35, 0)
        scene.rootNode.addChildNode(rimLight)

        let underBounce = SCNNode()
        underBounce.light = SCNLight()
        underBounce.light?.type = .directional
        underBounce.light?.intensity = 380
        underBounce.light?.color = NSColor(white: 0.88, alpha: 1.0)
        underBounce.eulerAngles = SCNVector3(0.85, 0.1, 0)
        scene.rootNode.addChildNode(underBounce)

        let ambient = SCNNode()
        ambient.light = SCNLight()
        ambient.light?.type = .ambient
        ambient.light?.intensity = 420
        ambient.light?.color = NSColor(white: 0.94, alpha: 1.0)
        scene.rootNode.addChildNode(ambient)

        // Cinema 35mm-equivalent Perspective Camera
        let camNode = SCNNode()
        camNode.camera = SCNCamera()
        camNode.camera?.fieldOfView = 32
        camNode.camera?.zNear = 0.2
        camNode.camera?.zFar = 50.0
        camNode.position = SCNVector3(0, 1.48, 7.6)
        camNode.look(at: SCNVector3(0, 1.05, 0))
        scene.rootNode.addChildNode(camNode)
    }

    func applyMaterialTheme(isDark: Bool) {
        self.isDarkMode = isDark
        if isDark {
            // Brushed Platinum-Silver Titanium on Dark Obsidian Grid
            horseMaterial.diffuse.contents = NSColor(red: 0.82, green: 0.84, blue: 0.88, alpha: 1.0)
            horseMaterial.metalness.contents = 0.58
            horseMaterial.roughness.contents = 0.30
            shadowMaterial.transparency = 0.38
        } else {
            // Sculptural Matte Obsidian-Titanium on Light Platinum Grid
            horseMaterial.diffuse.contents = NSColor(red: 0.10, green: 0.105, blue: 0.115, alpha: 1.0)
            horseMaterial.metalness.contents = 0.44
            horseMaterial.roughness.contents = 0.33
            shadowMaterial.transparency = 0.22
        }
    }

    private static func makeRadialShadowImage() -> NSImage {
        let size = NSSize(width: 256, height: 256)
        let img = NSImage(size: size)
        img.lockFocus()
        let grad = NSGradient(colors: [
            NSColor.black.withAlphaComponent(0.55),
            NSColor.black.withAlphaComponent(0.18),
            NSColor.black.withAlphaComponent(0.0)
        ])
        grad?.draw(in: NSRect(origin: .zero, size: size), relativeCenterPosition: .zero)
        img.unlockFocus()
        return img
    }

    // 60fps Metal GPU Morph-Target Gallop + Smooth 3D Spatial Patrol
    func renderer(_ renderer: SCNSceneRenderer, updateAtTime time: TimeInterval) {
        if startTime == 0 { startTime = time }
        let elapsed = time - startTime

        // 1. Silky-Smooth 15-Frame 3D Gallop Interpolation (~1.05s per full stride cycle)
        if let m = morpher, frameCount > 1 {
            let cyclePos = (elapsed * 14.2).truncatingRemainder(dividingBy: Double(frameCount))
            let i0 = Int(floor(cyclePos)) % frameCount
            let i1 = (i0 + 1) % frameCount
            let frac = CGFloat(cyclePos - floor(cyclePos))
            for idx in 0..<frameCount {
                if idx == i0 {
                    m.setWeight(1.0 - frac, forTargetAt: idx)
                } else if idx == i1 {
                    m.setWeight(frac, forTargetAt: idx)
                } else {
                    m.setWeight(0.0, forTargetAt: idx)
                }
            }

            // Dynamic shadow softness responds to airborne gallop suspension
            let strideNorm = sin((cyclePos / Double(frameCount)) * Double.pi * 2.0)
            let airScale = CGFloat(1.0 - max(0.0, strideNorm) * 0.16)
            shadowNode.scale = SCNVector3(airScale, airScale, 1.0)
        }

        // 2. Graceful Wide 3D Oval Patrol (turns naturally in full 3D space with slight banking!)
        let orbitSpeed = 0.42
        let theta = elapsed * orbitSpeed
        let rx: Double = 2.35
        let rz: Double = 1.05

        let px = sin(theta) * rx
        let pz = cos(theta) * rz - 0.35

        // Exact tangent velocity vector for natural 3D heading
        let vx = cos(theta) * rx * orbitSpeed
        let vz = -sin(theta) * rz * orbitSpeed
        let heading = atan2(vx, vz)

        // Subtle banking roll as the horse leans into turns
        let bankRoll = -cos(theta) * 0.085

        horseNode.position = SCNVector3(px, 0.0, pz)
        horseNode.eulerAngles = SCNVector3(0.0, heading, bankRoll)

        shadowNode.position = SCNVector3(px, -0.02, pz)
        shadowNode.eulerAngles = SCNVector3(-Double.pi * 0.5, heading, 0.0)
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
