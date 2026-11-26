import * as THREE from 'three';
import type { ParadiseQualityProfile, ProceduralTextureSet } from './paradiseQuality.ts';
import { BRIDGE_CONFIG, gardenPathFactor, terrainHeightAt } from './paradiseTerrain.ts';
import {
  getLocalDailyStudySnapshot,
  type DailyStudySnapshot,
} from '../../utils/readingSessionSummary.ts';

export const AI_HOUSE_WORLD_POS = new THREE.Vector3(0.0, terrainHeightAt(0.0, -11.4) + 0.44, -11.4);
export const PAVILION_WORLD_POS = AI_HOUSE_WORLD_POS.clone();
export const REST_HOUSE_WORLD_POS = new THREE.Vector3(-10.0, terrainHeightAt(-10.0, -0.8) + 0.38, -0.8);
export const LANGUAGE_HOUSE_WORLD_POS = new THREE.Vector3(7.2, terrainHeightAt(7.2, 8.6) + 0.38, 8.6);
export const PHONE_BOOTH_WORLD_POS = new THREE.Vector3(-7.2, terrainHeightAt(-7.2, 8.6) + 0.26, 8.6);
export const STUDY_BOARD_WORLD_POS = new THREE.Vector3(0.0, terrainHeightAt(0.0, 8.2), 8.2);

export type ArchitecturePortalId =
  | 'library'
  | 'arabic-learning'
  | 'aihub'
  | 'chat'
  | 'venus'
  | 'study-board';

export interface ArchitecturePortal {
  id: ArchitecturePortalId;
  labelZh: string;
  labelEn: string;
  labelAr: string;
  group: THREE.Group;
  signMat: THREE.MeshStandardMaterial;
  worldPos: THREE.Vector3;
}

export interface ParadiseArchitectureHandle {
  group: THREE.Group;
  pavilionGroup: THREE.Group;
  restHouseGroup: THREE.Group;
  portals: ArchitecturePortal[];
  lanternLight: THREE.PointLight;
  lanternGlassMat: THREE.MeshStandardMaterial;
  restHouseLight: THREE.PointLight;
  restWindowMat: THREE.MeshStandardMaterial;
  extraLights: THREE.PointLight[];
  extraWindowMats: THREE.MeshStandardMaterial[];
  aiCrownGroup: THREE.Group;
  wettableMaterials: THREE.MeshStandardMaterial[];
  updateStudyBoard: (snapshot: DailyStudySnapshot) => void;
  updatePlaqueChat: (messages: Array<{ role: string; text: string }>, companionName: string) => void;
  dispose: () => void;
}

/**
 * Builds an authentic Chinese/Kyoto concave curved pavilion roof (飞檐翘角)
 * with upturned diagonal hip corners and cylindrical tile UVs.
 */
function createSweepingPagodaRoofGeo(
  halfSpan: number,
  height: number,
  cornerLift: number,
  radialSteps = 16,
  edgeSteps = 18
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const evalRoofPoint = (quadrant: number, u: number, r: number): [number, number, number] => {
    const sx = u * r * halfSpan;
    const sz = r * halfSpan;
    const ang = quadrant * (Math.PI / 2);
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    const x = sx * cosA - sz * sinA;
    const z = sx * sinA + sz * cosA;

    const sag = Math.pow(1 - r, 1.48) * height;
    const cornerFactor = Math.pow(Math.abs(u), 2.1) * Math.pow(r, 2.05);
    const edgeDroop = Math.sin(r * Math.PI) * 0.08 * (1 - Math.abs(u));
    const y = sag + cornerFactor * cornerLift - edgeDroop;
    return [x, y, z];
  };

  for (let q = 0; q < 4; q++) {
    const baseVertex = positions.length / 3;
    const cols = edgeSteps + 1;

    for (let ir = 0; ir <= radialSteps; ir++) {
      const r = ir / radialSteps;
      for (let iu = 0; iu <= edgeSteps; iu++) {
        const u = (iu / edgeSteps) * 2 - 1;
        const [x, y, z] = evalRoofPoint(q, u, r);
        positions.push(x, y, z);
        uvs.push((u * 0.5 + 0.5) * r * 2.4, r * 2.6);
      }
    }

    for (let ir = 0; ir < radialSteps; ir++) {
      for (let iu = 0; iu < edgeSteps; iu++) {
        const a = baseVertex + ir * cols + iu;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds curved hip ridge beams (垂脊) curving from apex out to upturned roof corners.
 */
function createHipRidgeGeo(
  halfSpan: number,
  height: number,
  cornerLift: number,
  radius = 0.055
): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const r = i / steps;
    const x = r * halfSpan * 1.015;
    const z = r * halfSpan * 1.015;
    const sag = Math.pow(1 - r, 1.48) * height;
    const cornerFactor = Math.pow(r, 2.05);
    const y = sag + cornerFactor * cornerLift + 0.03;
    pts.push(new THREE.Vector3(x, y, z));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, 18, radius, 8, false);
}

/**
 * Builds a single concave catenary gable roof slope (悬山卷棚坡面) with solid thickness
 * and crisp cylindrical roof tile UVs.
 */
function createCurvedGableRoofSlopeGeo(
  halfWidth: number,
  ridgeHeight: number,
  eaveDrop: number,
  lengthZ: number,
  thickness = 0.075,
  stepsX = 14,
  stepsZ = 10
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const evalSlopeY = (t: number) => {
    // t in [0, 1] from ridge center (0) to outer eave tip (1)
    // Concave catenary East-Asian curve with slight upturned eave lip at tip
    const baseSlope = Math.pow(1 - t, 1.38) * ridgeHeight - t * eaveDrop;
    const eaveTurn = Math.pow(t, 4.2) * 0.11;
    return baseSlope + eaveTurn;
  };

  // Top tiled surface + underside soffit surface
  const buildSheet = (yOffset: number, flipWinding: boolean) => {
    const baseVertex = positions.length / 3;
    const cols = stepsZ + 1;
    for (let ix = 0; ix <= stepsX; ix++) {
      const t = ix / stepsX;
      const x = t * halfWidth;
      const y = evalSlopeY(t) + yOffset;
      for (let iz = 0; iz <= stepsZ; iz++) {
        const uz = iz / stepsZ;
        const z = (uz - 0.5) * lengthZ;
        positions.push(x, y, z);
        uvs.push(uz * 3.4, t * 2.2);
      }
    }
    for (let ix = 0; ix < stepsX; ix++) {
      for (let iz = 0; iz < stepsZ; iz++) {
        const a = baseVertex + ix * cols + iz;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        if (flipWinding) {
          indices.push(a, b, c, b, d, c);
        } else {
          indices.push(a, c, b, b, c, d);
        }
      }
    }
  };

  buildSheet(0, false);
  buildSheet(-thickness, true);

  // Outer eave rim fascia closing the edge
  const fasciaBase = positions.length / 3;
  const eaveY = evalSlopeY(1);
  for (let iz = 0; iz <= stepsZ; iz++) {
    const uz = iz / stepsZ;
    const z = (uz - 0.5) * lengthZ;
    positions.push(halfWidth, eaveY, z);
    uvs.push(uz * 3.4, 0.95);
    positions.push(halfWidth, eaveY - thickness, z);
    uvs.push(uz * 3.4, 1.0);
  }
  for (let iz = 0; iz < stepsZ; iz++) {
    const a = fasciaBase + iz * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a triangular plastered gable wall (山花墙) that cleanly fills the upper roof triangle.
 */
function createGableTriangleGeo(halfWidth: number, peakHeight: number, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-halfWidth, 0);
  shape.lineTo(halfWidth, 0);
  shape.lineTo(0, peakHeight);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    steps: 1,
  });
  geo.translate(0, 0, -thickness * 0.5);
  geo.computeVertexNormals();
  return geo;
}

export function createParadiseArchitecture(
  quality: ParadiseQualityProfile,
  textures: ProceduralTextureSet,
  options?: { pinkTheme?: boolean }
): ParadiseArchitectureHandle {
  const isPink = Boolean(options?.pinkTheme);
  const group = new THREE.Group();
  const wettableMaterials: THREE.MeshStandardMaterial[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const signTextures: THREE.CanvasTexture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    if (g.attributes.uv && !g.attributes.uv2) {
      g.setAttribute('uv2', g.attributes.uv);
    }
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    if (m instanceof THREE.MeshStandardMaterial) {
      m.userData.baseRoughness = m.roughness;
      wettableMaterials.push(m);
    }
    return m;
  };

  // Distinct high-definition PBR material library with AO + Roughness + Normal maps
  const shoreBoulderMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x918c83,
      roughness: 0.88,
      metalness: 0.04,
      map: textures.rockColorMap,
      normalMap: textures.rockNormalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      aoMap: textures.plasterAoMap,
      aoMapIntensity: 0.55,
    })
  );

  const graniteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xd99ab3 : 0x918c83,
      roughness: 0.88,
      metalness: 0.04,
      map: textures.rockColorMap,
      normalMap: textures.rockNormalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      aoMap: textures.plasterAoMap,
      aoMapIntensity: 0.55,
    })
  );

  const plinthStoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xf0bfd1 : 0xa49e93,
      roughness: 0.82,
      metalness: 0.04,
      map: textures.terrainDetail,
      normalMap: textures.rockNormalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      aoMap: textures.plasterAoMap,
      aoMapIntensity: 0.45,
    })
  );

  const rosewoodMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xb44f76 : 0x51271c,
      roughness: 0.78,
      metalness: 0.05,
      map: textures.sakuraBarkMap,
      normalMap: textures.sakuraBarkNormalMap,
      normalScale: new THREE.Vector2(0.6, 0.6),
      aoMap: textures.barkAoMap,
      aoMapIntensity: 0.68,
      roughnessMap: textures.barkRoughnessMap,
    })
  );

  const cedarDeckMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xe48dad : 0x926848,
      roughness: 0.88,
      metalness: 0.02,
      map: textures.timberPlankMap,
      normalMap: textures.barkNormalMap,
      normalScale: new THREE.Vector2(0.48, 0.48),
      aoMap: textures.timberAoMap,
      aoMapIntensity: 0.92,
      roughnessMap: textures.timberRoughnessMap,
    })
  );

  const charredCedarMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0x9c3e64 : 0x352923,
      roughness: 0.92,
      metalness: 0.03,
      map: textures.timberPlankMap,
      normalMap: textures.barkNormalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      aoMap: textures.timberAoMap,
      aoMapIntensity: 0.95,
      roughnessMap: textures.timberRoughnessMap,
    })
  );

  const plasterWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xffc6dc : 0xe6eff8,
      roughness: 0.42,
      metalness: 0.14,
      map: textures.plasterWallMap,
      normalMap: textures.rockNormalMap,
      normalScale: new THREE.Vector2(0.14, 0.14),
      aoMap: textures.plasterAoMap,
      aoMapIntensity: 0.55,
    })
  );

  const ceramicTileMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xdb4c82 : 0x263547,
      roughness: 0.46,
      metalness: isPink ? 0.24 : 0.42,
      map: textures.slateRoofMap,
      normalMap: textures.slateNormalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      aoMap: textures.slateAoMap,
      aoMapIntensity: 0.75,
      roughnessMap: textures.slateRoughnessMap,
      side: THREE.DoubleSide,
    })
  );

  const ridgeStoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xb03062 : 0x1d2b3b,
      roughness: 0.38,
      metalness: isPink ? 0.28 : 0.48,
      normalMap: textures.slateNormalMap,
      normalScale: new THREE.Vector2(0.35, 0.35),
      aoMap: textures.slateAoMap,
      aoMapIntensity: 0.55,
    })
  );

  const bronzeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xf4b2c9 : 0xa9c3d9,
      roughness: 0.22,
      metalness: 0.88,
    })
  );

  const lanternGlassMat = new THREE.MeshStandardMaterial({
    color: isPink ? 0xffe4f0 : 0xdff5ff,
    emissive: new THREE.Color(isPink ? 0xff7eb3 : 0x52c8ff),
    emissiveIntensity: isPink ? 0.44 : 0.36,
    roughness: 0.18,
    metalness: 0.16,
  });
  materials.push(lanternGlassMat);

  type SignIconKind = 'library' | 'music' | 'language' | 'ai' | 'phone';

  const drawSignIcon = (
    ctx: CanvasRenderingContext2D,
    kind: SignIconKind,
    cx: number,
    cy: number,
    r: number,
    color: string
  ) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = r * 0.14;

    if (kind === 'library') {
      // Crisp minimalist open book icon
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.55);
      ctx.quadraticCurveTo(cx - r * 0.45, cy - r * 0.72, cx - r * 0.88, cy - r * 0.48);
      ctx.lineTo(cx - r * 0.88, cy + r * 0.55);
      ctx.quadraticCurveTo(cx - r * 0.45, cy + r * 0.35, cx, cy + r * 0.56);
      ctx.quadraticCurveTo(cx + r * 0.45, cy + r * 0.35, cx + r * 0.88, cy + r * 0.55);
      ctx.lineTo(cx + r * 0.88, cy - r * 0.48);
      ctx.quadraticCurveTo(cx + r * 0.45, cy - r * 0.72, cx, cy - r * 0.55);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.55);
      ctx.lineTo(cx, cy + r * 0.56);
      ctx.stroke();
    } else if (kind === 'music') {
      // Clean double eighth-note icon
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.36, cy + r * 0.42);
      ctx.lineTo(cx - r * 0.36, cy - r * 0.52);
      ctx.lineTo(cx + r * 0.56, cy - r * 0.72);
      ctx.lineTo(cx + r * 0.56, cy + r * 0.24);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx - r * 0.52, cy + r * 0.48, r * 0.24, r * 0.18, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cx + r * 0.4, cy + r * 0.3, r * 0.24, r * 0.18, -0.25, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'language') {
      // Minimalist globe meridian emblem
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.76, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * 0.38, r * 0.76, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.74, cy);
      ctx.lineTo(cx + r * 0.74, cy);
      ctx.stroke();
    } else if (kind === 'ai') {
      // Crisp 4-point star emblem
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.85);
      ctx.quadraticCurveTo(cx + r * 0.1, cy - r * 0.1, cx + r * 0.85, cy);
      ctx.quadraticCurveTo(cx + r * 0.1, cy + r * 0.1, cx, cy + r * 0.85);
      ctx.quadraticCurveTo(cx - r * 0.1, cy + r * 0.1, cx - r * 0.85, cy);
      ctx.quadraticCurveTo(cx - r * 0.1, cy - r * 0.1, cx, cy - r * 0.85);
      ctx.closePath();
      ctx.fill();
    } else {
      // Classic curved telephone handset icon
      ctx.lineWidth = r * 0.24;
      ctx.beginPath();
      ctx.arc(cx + r * 0.16, cy - r * 0.16, r * 0.72, Math.PI * 0.62, Math.PI * 1.18);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx - r * 0.44, cy - r * 0.42, r * 0.2, 0, Math.PI * 2);
      ctx.arc(cx + r * 0.44, cy + r * 0.42, r * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  /**
   * Builds a grounded, realistic garden wooden-and-stone standing signpost (庭院立牌)
   * placed neatly beside a building, displaying a clear minimalist icon + short title
   * with zero lengthy text or floating UI clutter.
   */
  const createStandingSignpost = (opts: {
    title: string;
    icon: SignIconKind;
    worldX: number;
    worldZ: number;
    boardW: number;
    boardH: number;
    postH: number;
    bgHex: string;
    borderHex: string;
    textHex: string;
    emissiveHex: number;
  }): { group: THREE.Group; faceMat: THREE.MeshStandardMaterial } => {
    const canvas = document.createElement('canvas');
    canvas.width = 1536;
    canvas.height = 540;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      // Rich matte dark timber/lacquer backdrop for clean, glare-free contrast
      const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
      grad.addColorStop(0, opts.bgHex);
      grad.addColorStop(1, '#100d0b');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Subtle single inner gilded hairline border
      ctx.strokeStyle = opts.borderHex;
      ctx.lineWidth = 14;
      ctx.globalAlpha = 0.85;
      ctx.strokeRect(28, 28, canvas.width - 56, canvas.height - 56);
      ctx.globalAlpha = 1;

      // Measure text to center [icon + short title] cleanly as one cohesive lockup
      const fontSize = opts.title.length >= 4 ? 236 : opts.title.length === 3 ? 268 : 292;
      ctx.font = `700 ${fontSize}px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
      const textW = ctx.measureText(opts.title).width;
      const iconR = 112;
      const gap = 64;
      const totalW = iconR * 2 + gap + textW;
      const startX = (canvas.width - totalW) * 0.5;
      const centerY = canvas.height * 0.52;

      // Crisp gilded icon badge on left
      drawSignIcon(ctx, opts.icon, startX + iconR, centerY, iconR * 0.84, opts.borderHex);

      // Crisp single-line short title on right
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 13;
      ctx.strokeStyle = 'rgba(8, 7, 6, 0.78)';
      const textX = startX + iconR * 2 + gap;
      ctx.strokeText(opts.title, textX, centerY);
      ctx.fillStyle = opts.textHex;
      ctx.fillText(opts.title, textX, centerY);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    signTextures.push(tex);

    const faceMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color(opts.emissiveHex),
      emissiveIntensity: 0.34,
      roughness: 0.86,
      metalness: 0.02,
    });
    materials.push(faceMat);

    const signGroup = new THREE.Group();
    // Hidden in favor of razor-sharp 2D HTML floating spatial anchors over each building
    signGroup.visible = false;
    const groundY = terrainHeightAt(opts.worldX, opts.worldZ);
    signGroup.position.set(opts.worldX, groundY, opts.worldZ);
    // Face naturally toward the Overlook viewer at (0, y, 25.4)
    signGroup.rotation.y = Math.atan2(0.0 - opts.worldX, 25.4 - opts.worldZ);

    const postOffsetX = opts.boardW * 0.44;
    const boardCenterY = opts.postH - opts.boardH * 0.5 - 0.14;
    const boardDepth = 0.095;

    // Grounded carved granite foundation plinth seated cleanly into earth
    const stonePlinth = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(opts.boardW + 0.36, 0.44, 0.48)),
      graniteMat
    );
    stonePlinth.position.y = -0.04;
    stonePlinth.castShadow = quality.enableShadows;
    stonePlinth.receiveShadow = quality.enableShadows;
    signGroup.add(stonePlinth);

    const stoneCap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(opts.boardW + 0.22, 0.09, 0.38)),
      plinthStoneMat
    );
    stoneCap.position.y = 0.21;
    stoneCap.receiveShadow = quality.enableShadows;
    signGroup.add(stoneCap);

    // Twin rosewood timber posts + stone collar bases
    const postGeo = trackGeo(new THREE.BoxGeometry(0.115, opts.postH, 0.115));
    const shoeGeo = trackGeo(new THREE.BoxGeometry(0.17, 0.14, 0.17));
    for (const px of [-postOffsetX, postOffsetX]) {
      const shoe = new THREE.Mesh(shoeGeo, bronzeMat);
      shoe.position.set(px, 0.29, 0);
      signGroup.add(shoe);

      const post = new THREE.Mesh(postGeo, rosewoodMat);
      post.position.set(px, 0.22 + opts.postH * 0.5, 0);
      post.castShadow = quality.enableShadows;
      post.receiveShadow = quality.enableShadows;
      signGroup.add(post);
    }

    // Horizontal lower tie-rail between the twin posts
    const lowerRail = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(postOffsetX * 2, 0.075, 0.075)),
      rosewoodMat
    );
    lowerRail.position.y = Math.max(0.56, boardCenterY - opts.boardH * 0.5 - 0.22);
    signGroup.add(lowerRail);

    // Solid walnut sign board backing + subtle bronze frame trim
    const board = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(opts.boardW, opts.boardH, boardDepth)),
      rosewoodMat
    );
    board.position.y = boardCenterY;
    board.castShadow = quality.enableShadows;
    board.receiveShadow = quality.enableShadows;
    signGroup.add(board);

    const trimT = 0.042;
    const topTrim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(opts.boardW + trimT * 1.4, trimT, boardDepth + 0.025)),
      bronzeMat
    );
    topTrim.position.y = boardCenterY + opts.boardH * 0.5 + trimT * 0.3;
    const botTrim = topTrim.clone();
    botTrim.position.y = boardCenterY - opts.boardH * 0.5 - trimT * 0.3;
    signGroup.add(topTrim, botTrim);

    // Front & back crisp single-line lettering faces
    const faceGeo = trackGeo(new THREE.PlaneGeometry(opts.boardW - 0.04, opts.boardH - 0.04));
    const frontFace = new THREE.Mesh(faceGeo, faceMat);
    frontFace.position.set(0, boardCenterY, boardDepth * 0.5 + 0.008);
    const backFace = new THREE.Mesh(faceGeo, faceMat);
    backFace.position.set(0, boardCenterY, -(boardDepth * 0.5 + 0.008));
    backFace.rotation.y = Math.PI;
    signGroup.add(frontFace, backFace);

    // Traditional miniature pitched slate eaves cap (小牌檐) sheltering the wooden sign
    const capY = 0.22 + opts.postH + 0.04;
    const capW = opts.boardW + 0.52;
    const capSlopeGeo = trackGeo(new THREE.BoxGeometry(capW, 0.055, 0.36));
    const frontEave = new THREE.Mesh(capSlopeGeo, ceramicTileMat);
    frontEave.position.set(0, capY, 0.14);
    frontEave.rotation.x = 0.34;
    frontEave.castShadow = quality.enableShadows;
    const backEave = new THREE.Mesh(capSlopeGeo, ceramicTileMat);
    backEave.position.set(0, capY, -0.14);
    backEave.rotation.x = -0.34;
    backEave.castShadow = quality.enableShadows;
    const capRidge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(capW + 0.06, 0.075, 0.09)), ridgeStoneMat);
    capRidge.position.set(0, capY + 0.085, 0);
    signGroup.add(frontEave, backEave, capRidge);

    return { group: signGroup, faceMat };
  };

  // =========================================================================
  // 1. Music Pavilion removed for clean 4-pillar architectural harmony
  // Keep lightweight empty group & dormant light handle for downstream type compatibility,
  // plus shared roof detail profiles used by the remaining 4 buildings.
  // =========================================================================
  const pav = new THREE.Group();
  pav.visible = false;
  const lanternLight = new THREE.PointLight(0xffb45c, 0.0, 1, 2);
  lanternLight.visible = false;

  const wadangGeo = trackGeo(new THREE.CylinderGeometry(0.052, 0.052, 0.05, 8));
  wadangGeo.rotateX(Math.PI / 2);
  const finialProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.22, 0.0),
    new THREE.Vector2(0.18, 0.08),
    new THREE.Vector2(0.11, 0.14),
    new THREE.Vector2(0.15, 0.22),
    new THREE.Vector2(0.07, 0.32),
    new THREE.Vector2(0.09, 0.4),
    new THREE.Vector2(0.025, 0.58),
    new THREE.Vector2(0.0, 0.72),
  ];

  // =========================================================================
  // 2. Realistic Bank-to-Bank Arched Timber & Granite Bridge (连岸石基木拱桥)
  // Spans strictly perpendicular across the stream, solidly anchored into BOTH banks
  // =========================================================================
  const bridge = new THREE.Group();
  bridge.position.set(BRIDGE_CONFIG.centerX, BRIDGE_CONFIG.deckBaseY, BRIDGE_CONFIG.centerZ);
  bridge.rotation.y = BRIDGE_CONFIG.rotY;

  const span = BRIDGE_CONFIG.span; // 9.4m clear span from bank A to bank B
  const halfSpan = span * 0.5;
  const archRise = BRIDGE_CONFIG.archRise; // graceful 1.02m rise over stream
  const bridgeWidth = 2.42;
  const railOffset = 1.08;

  const evalArchY = (t: number) => Math.cos(t * Math.PI) * archRise; // t in [-0.5, 0.5]
  const evalArchSlope = (t: number) => -Math.sin(t * Math.PI) * ((archRise * Math.PI) / span);

  // 2a. Deep Ashlar Masonry Abutments + Flared Wing-Walls + Granite Approach Steps on BOTH banks
  const abutmentMainGeo = trackGeo(new THREE.BoxGeometry(bridgeWidth + 0.68, 2.35, 1.85));
  const copingGeo = trackGeo(new THREE.BoxGeometry(bridgeWidth + 0.86, 0.16, 1.98));
  const wingWallGeo = trackGeo(new THREE.BoxGeometry(0.42, 1.95, 1.75));
  const approachStepGeo = trackGeo(new THREE.BoxGeometry(bridgeWidth + 0.14, 0.16, 0.44));
  const entryCurbGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.52, 1.65));

  for (const dir of [-1, 1]) {
    // Solid stone masonry pier anchored deep into the earth/riverbank (-2.2m below deck)
    const abutment = new THREE.Mesh(abutmentMainGeo, graniteMat);
    abutment.position.set(0, -1.16, dir * (halfSpan + 0.58));
    abutment.castShadow = quality.enableShadows;
    abutment.receiveShadow = quality.enableShadows;
    bridge.add(abutment);

    // Dressed stone top coping cap slab flush with bank approach
    const coping = new THREE.Mesh(copingGeo, plinthStoneMat);
    coping.position.set(0, 0.04, dir * (halfSpan + 0.62));
    coping.castShadow = quality.enableShadows;
    coping.receiveShadow = quality.enableShadows;
    bridge.add(coping);

    // Flared left & right stone retaining wing-walls gripping into the sloping riverbank earth
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(wingWallGeo, graniteMat);
      wing.position.set(side * (bridgeWidth * 0.5 + 0.48), -0.84, dir * (halfSpan + 0.92));
      wing.rotation.y = side * dir * -0.44;
      wing.castShadow = quality.enableShadows;
      wing.receiveShadow = quality.enableShadows;
      bridge.add(wing);

      // Low granite approach entry curb flanking the steps
      const curb = new THREE.Mesh(entryCurbGeo, plinthStoneMat);
      curb.position.set(side * (bridgeWidth * 0.5 + 0.12), 0.12, dir * (halfSpan + 1.38));
      curb.rotation.x = dir * 0.18;
      curb.castShadow = quality.enableShadows;
      curb.receiveShadow = quality.enableShadows;
      bridge.add(curb);
    }

    // 3 Wide carved granite approach steps seamlessly bridging abutment down onto garden footpath
    for (let s = 0; s < 3; s++) {
      const step = new THREE.Mesh(approachStepGeo, plinthStoneMat);
      step.position.set(0, -0.02 - s * 0.12, dir * (halfSpan + 1.15 + s * 0.42));
      step.receiveShadow = quality.enableShadows;
      bridge.add(step);
    }
  }

  // 2b. Twin Heavy Curved Arch Ribs + Center Keel Beam + Cross Joists supporting the deck
  const crossJoistGeo = trackGeo(new THREE.BoxGeometry(bridgeWidth + 0.08, 0.14, 0.14));
  for (const xBeam of [-0.94, 0.0, 0.94]) {
    const ribPts: THREE.Vector3[] = [];
    for (let k = 0; k <= 26; k++) {
      const t = k / 26 - 0.5;
      const z = t * (span + 0.9);
      const tClamped = Math.max(-0.5, Math.min(0.5, z / span));
      const y = evalArchY(tClamped) - (xBeam === 0 ? 0.18 : 0.16);
      ribPts.push(new THREE.Vector3(xBeam, y, z));
    }
    const ribGeo = trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ribPts), 28, xBeam === 0 ? 0.105 : 0.115, 8, false));
    const rib = new THREE.Mesh(ribGeo, charredCedarMat);
    rib.castShadow = quality.enableShadows;
    rib.receiveShadow = quality.enableShadows;
    bridge.add(rib);
  }

  // Structural lower diagonal timber struts bracing arch ribs into stone abutments
  const braceGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.16, 1.95));
  for (const dir of [-1, 1]) {
    for (const side of [-0.92, 0.92]) {
      const brace = new THREE.Mesh(braceGeo, charredCedarMat);
      brace.position.set(side, -0.26, dir * (halfSpan - 0.72));
      brace.rotation.x = dir * -0.44;
      brace.castShadow = quality.enableShadows;
      bridge.add(brace);
    }
  }

  // 2c. 28 Individual Weathered Cedar Deck Planks + Closely Spaced Balusters + 6 Carved Newel Posts
  const plankCount = 28;
  const plankGeo = trackGeo(new THREE.BoxGeometry(bridgeWidth, 0.095, 0.315));
  const postGeo = trackGeo(new THREE.BoxGeometry(0.135, 1.04, 0.135));
  const postBaseGeo = trackGeo(new THREE.BoxGeometry(0.18, 0.12, 0.18));
  const balusterGeo = trackGeo(new THREE.BoxGeometry(0.052, 0.74, 0.052));
  const giboshiProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.088, 0.0),
    new THREE.Vector2(0.082, 0.04),
    new THREE.Vector2(0.055, 0.07),
    new THREE.Vector2(0.082, 0.13),
    new THREE.Vector2(0.048, 0.19),
    new THREE.Vector2(0.0, 0.24),
  ];
  const giboshiGeo = trackGeo(new THREE.LatheGeometry(giboshiProfile, 12));

  const newelIndices = new Set([0, 6, 13, 14, 21, plankCount - 1]);
  for (let i = 0; i < plankCount; i++) {
    const t = i / (plankCount - 1) - 0.5;
    const zPos = t * span;
    const archY = evalArchY(t);
    const slope = evalArchSlope(t);

    const plank = new THREE.Mesh(plankGeo, cedarDeckMat);
    plank.position.set(0, archY, zPos);
    plank.rotation.x = -slope;
    plank.castShadow = quality.enableShadows;
    plank.receiveShadow = quality.enableShadows;
    bridge.add(plank);

    if (i % 3 === 1) {
      const joist = new THREE.Mesh(crossJoistGeo, charredCedarMat);
      joist.position.set(0, archY - 0.12, zPos);
      joist.rotation.x = -slope;
      bridge.add(joist);
    }

    if (newelIndices.has(i) && i !== 14) {
      for (const side of [-railOffset, railOffset]) {
        const pBase = new THREE.Mesh(postBaseGeo, plinthStoneMat);
        pBase.position.set(side, archY + 0.06, zPos);
        bridge.add(pBase);

        const post = new THREE.Mesh(postGeo, rosewoodMat);
        post.position.set(side, archY + 0.52, zPos);
        post.castShadow = quality.enableShadows;
        bridge.add(post);

        const cap = new THREE.Mesh(giboshiGeo, bronzeMat);
        cap.position.set(side, archY + 1.03, zPos);
        bridge.add(cap);
      }
    } else if (i % 2 === 0 && i > 0 && i < plankCount - 1) {
      for (const side of [-railOffset, railOffset]) {
        const bal = new THREE.Mesh(balusterGeo, cedarDeckMat);
        bal.position.set(side, archY + 0.44, zPos);
        bal.castShadow = quality.enableShadows;
        bridge.add(bal);
      }
    }
  }

  // 2d. Continuous Double Curved Timber Handrails (top + mid + kickboard) flaring onto both abutments
  for (const side of [-railOffset, railOffset]) {
    const topRailPts: THREE.Vector3[] = [];
    const midRailPts: THREE.Vector3[] = [];
    const curbRailPts: THREE.Vector3[] = [];
    for (let k = 0; k <= 26; k++) {
      const t = k / 26 - 0.5;
      const z = t * (span + 0.45);
      const tClamped = Math.max(-0.5, Math.min(0.5, z / span));
      const y = evalArchY(tClamped);
      topRailPts.push(new THREE.Vector3(side, y + 0.91, z));
      midRailPts.push(new THREE.Vector3(side, y + 0.52, z));
      curbRailPts.push(new THREE.Vector3(side * 0.96, y + 0.09, z));
    }
    const topGeo = trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(topRailPts), 28, 0.056, 8, false));
    const topMesh = new THREE.Mesh(topGeo, rosewoodMat);
    topMesh.castShadow = quality.enableShadows;
    bridge.add(topMesh);

    const midGeo = trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(midRailPts), 28, 0.036, 8, false));
    bridge.add(new THREE.Mesh(midGeo, rosewoodMat));

    const curbGeo = trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curbRailPts), 28, 0.048, 6, false));
    bridge.add(new THREE.Mesh(curbGeo, charredCedarMat));
  }

  group.add(bridge);

  // =========================================================================
  // 3. Carved Traditional Granite Garden Lanterns (石灯笼) framing Bridge & Path
  // =========================================================================
  const buildStoneLantern = (lx: number, lz: number) => {
    const lg = new THREE.Group();
    const ly = terrainHeightAt(lx, lz);
    lg.position.set(lx, ly - 0.06, lz);

    const ped = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.34, 0.28, 6)), graniteMat);
    ped.position.y = 0.14;
    lg.add(ped);

    const shaft = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.11, 0.14, 0.72, 8)), graniteMat);
    shaft.position.y = 0.62;
    shaft.castShadow = quality.enableShadows;
    lg.add(shaft);

    const platform = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.28, 0.18, 0.14, 6)), graniteMat);
    platform.position.y = 1.02;
    lg.add(platform);

    const chamber = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 0.24, 6)), lanternGlassMat);
    chamber.position.y = 1.21;
    lg.add(chamber);

    const roof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.42, 0.28, 6)), graniteMat);
    roof.position.y = 1.44;
    roof.castShadow = quality.enableShadows;
    lg.add(roof);

    const tip = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.075, 8, 8)), graniteMat);
    tip.position.y = 1.61;
    lg.add(tip);

    group.add(lg);
  };

  // Place warm stone lanterns flanking both ends of the bridge
  buildStoneLantern(
    BRIDGE_CONFIG.bankAX + BRIDGE_CONFIG.axisZ * 2.1 - BRIDGE_CONFIG.axisX * 0.9,
    BRIDGE_CONFIG.bankAZ - BRIDGE_CONFIG.axisX * 2.1 - BRIDGE_CONFIG.axisZ * 0.9
  );
  buildStoneLantern(
    BRIDGE_CONFIG.bankBX - BRIDGE_CONFIG.axisZ * 2.0 + BRIDGE_CONFIG.axisX * 0.9,
    BRIDGE_CONFIG.bankBZ + BRIDGE_CONFIG.axisX * 2.0 + BRIDGE_CONFIG.axisZ * 0.9
  );

  // =========================================================================
  // 4. Natural Shoreline Accent Boulders (trimmed cleanly — waterfall gorge rocks live in paradiseTerrain)
  // =========================================================================
  const rockDefs: Array<[number, number, number, number, number]> = [
    [-11.8, -13.2, 1.55, 1.05, 1.7],
    [-12.0, -6.5, 1.3, 0.82, 2.3],
    [-5.0, -12.8, 1.2, 0.82, 0.4],
    [13.8, -2.4, 1.35, 0.82, 2.8],
    [14.2, 2.2, 1.45, 0.88, 0.6],
    [-5.6, 3.4, 1.05, 0.64, 2.1],
    [5.9, 3.6, 1.1, 0.64, 0.9],
  ];

  for (let idx = 0; idx < rockDefs.length; idx++) {
    const [rx, rz, rw, rh, rot] = rockDefs[idx];
    const rockGeo = trackGeo(new THREE.IcosahedronGeometry(1, 2));
    const rp = rockGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < rp.count; i++) {
      const vx = rp.getX(i);
      const vy = rp.getY(i);
      const vz = rp.getZ(i);
      const strata =
        1 +
        0.16 * Math.sin(vx * 3.1 + idx) +
        0.14 * Math.cos(vy * 4.2 - vz * 2.4) +
        0.08 * Math.sin((vx + vz) * 6.0);
      rp.setXYZ(i, vx * rw * strata, vy * rh * (vy < 0 ? 0.65 : strata), vz * rw * strata);
    }
    rockGeo.computeVertexNormals();
    const rock = new THREE.Mesh(rockGeo, shoreBoulderMat);
    const groundY = terrainHeightAt(rx, rz);
    rock.position.set(rx, Math.max(-0.25, groundY) + rh * 0.24, rz);
    rock.rotation.y = rot;
    rock.castShadow = quality.enableShadows;
    rock.receiveShadow = quality.enableShadows;
    group.add(rock);
  }

  // Keep reference to gardenPathFactor clean (unused stepping-stone disc clutter removed)
  void gardenPathFactor;

  // =========================================================================
  // 4b. Classic Wooden Garden Crossroads Wayfinding Signpost (庭院路口指路牌)
  //     Positioned cleanly beside the main foreground courtyard fork at (1.85, y, 11.4)
  // =========================================================================
  const buildCrossroadsSignpost = (wx: number, wz: number) => {
    const cg = new THREE.Group();
    const gy = terrainHeightAt(wx, wz);
    cg.position.set(wx, gy, wz);

    // Carved granite base plinth + timber main post + bronze finial
    const base = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.28, 0.36, 0.42, 8)), graniteMat);
    base.position.y = 0.04;
    base.castShadow = quality.enableShadows;
    base.receiveShadow = quality.enableShadows;
    cg.add(base);

    const mainPost = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.085, 0.1, 2.45, 10)), rosewoodMat);
    mainPost.position.y = 1.42;
    mainPost.castShadow = quality.enableShadows;
    cg.add(mainPost);

    const postCap = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.18, 0.16, 8)), ceramicTileMat);
    postCap.position.y = 2.68;
    cg.add(postCap);
    const capKnob = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.055, 8, 8)), bronzeMat);
    capKnob.position.y = 2.78;
    cg.add(capKnob);

    // 4 slim wooden directional arrow arms pointing cleanly toward the 4 core pillars
    const armDefs: Array<{ label: string; y: number; targetX: number; targetZ: number }> = [
      { label: '通讯中心', y: 2.02, targetX: -7.2, targetZ: 8.6 },
      { label: '语言中心', y: 1.7, targetX: 8.2, targetZ: 6.8 },
      { label: '图书馆', y: 1.38, targetX: -9.8, targetZ: -0.8 },
    ];

    for (const arm of armDefs) {
      const armCanvas = document.createElement('canvas');
      armCanvas.width = 768;
      armCanvas.height = 192;
      const actx = armCanvas.getContext('2d');
      if (actx) {
        actx.fillStyle = '#251710';
        actx.fillRect(0, 0, armCanvas.width, armCanvas.height);
        actx.strokeStyle = '#d8b768';
        actx.lineWidth = 8;
        actx.strokeRect(12, 12, armCanvas.width - 24, armCanvas.height - 24);
        actx.fillStyle = '#fff9ec';
        actx.textAlign = 'center';
        actx.textBaseline = 'middle';
        actx.font = '700 84px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
        actx.fillText(arm.label, armCanvas.width * 0.5, armCanvas.height * 0.53);
      }
      const armTex = new THREE.CanvasTexture(armCanvas);
      armTex.colorSpace = THREE.SRGBColorSpace;
      armTex.anisotropy = 8;
      signTextures.push(armTex);

      const armMat = new THREE.MeshStandardMaterial({
        map: armTex,
        emissiveMap: armTex,
        emissive: new THREE.Color(0xffe4aa),
        emissiveIntensity: 0.24,
        roughness: 0.82,
        metalness: 0.04,
      });
      materials.push(armMat);

      const armGroup = new THREE.Group();
      armGroup.position.y = arm.y;
      // Rotate so arm's +X tip points naturally toward the destination building
      const dirAng = Math.atan2(-(arm.targetZ - wz), arm.targetX - wx);
      armGroup.rotation.y = dirAng;

      const armW = 1.18;
      const armH = 0.26;
      const plank = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(armW, armH, 0.055)), rosewoodMat);
      plank.position.x = armW * 0.48;
      plank.castShadow = quality.enableShadows;
      armGroup.add(plank);

      // Pointed arrow tip triangle at outer end (+X)
      const tipGeo = trackGeo(new THREE.ConeGeometry(armH * 0.54, 0.22, 4));
      tipGeo.rotateZ(-Math.PI / 2);
      tipGeo.rotateX(Math.PI / 4);
      const tip = new THREE.Mesh(tipGeo, bronzeMat);
      tip.position.x = armW * 0.98 + 0.08;
      armGroup.add(tip);

      // Front & back legible lettering strips
      const stripGeo = trackGeo(new THREE.PlaneGeometry(armW - 0.06, armH - 0.04));
      const fStrip = new THREE.Mesh(stripGeo, armMat);
      fStrip.position.set(armW * 0.48, 0, 0.032);
      const bStrip = new THREE.Mesh(stripGeo, armMat);
      bStrip.position.set(armW * 0.48, 0, -0.032);
      bStrip.rotation.y = Math.PI;
      armGroup.add(fStrip, bStrip);

      cg.add(armGroup);
    }

    group.add(cg);
  };
  // Crossroads wooden signpost omitted to keep the symmetric glass courtyard pristine
  void buildCrossroadsSignpost;

  // =========================================================================
  // 5. Architectural Glass & Slate Library Pavilion (图书馆) at (-10.0, y, -0.8)
  // =========================================================================
  const restHouseGroup = new THREE.Group();
  const rhX = -10.0;
  const rhZ = -0.8;
  const rhScale = 1.15;
  const rhBaseY = terrainHeightAt(rhX, rhZ);
  restHouseGroup.position.set(rhX, rhBaseY, rhZ);
  restHouseGroup.rotation.y = 0.48; // balanced symmetric mid-west orientation facing central courtyard
  restHouseGroup.scale.setScalar(rhScale);

  const restWindowMat = new THREE.MeshStandardMaterial({
    color: isPink ? 0xffe2ef : 0xd8f3ff,
    emissive: new THREE.Color(isPink ? 0xff7eb3 : 0x4bc8ff),
    emissiveIntensity: isPink ? 0.44 : 0.34,
    roughness: 0.16,
    metalness: 0.18,
  });
  materials.push(restWindowMat);

  // 5a. Ashlar stone terrace plinth + upper stone coping rim + entry steps
  const rhStoneSubBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.06, 0.42, 3.82)), graniteMat);
  rhStoneSubBase.position.set(0, 0.02, 0.08);
  rhStoneSubBase.castShadow = quality.enableShadows;
  rhStoneSubBase.receiveShadow = quality.enableShadows;
  restHouseGroup.add(rhStoneSubBase);

  const rhStoneCoping = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.84, 0.12, 3.62)), plinthStoneMat);
  rhStoneCoping.position.set(0, 0.24, 0.08);
  rhStoneCoping.receiveShadow = quality.enableShadows;
  restHouseGroup.add(rhStoneCoping);

  // Grooved cedar veranda deck (缘侧)
  const rhVeranda = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.64, 0.11, 3.44)), cedarDeckMat);
  rhVeranda.position.set(0, 0.34, 0.08);
  rhVeranda.receiveShadow = quality.enableShadows;
  restHouseGroup.add(rhVeranda);

  // Entry stone stairs + side stone cheek curbs
  for (let s = 0; s < 2; s++) {
    const step = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.34, 0.12, 0.34)), plinthStoneMat);
    step.position.set(0, 0.24 - s * 0.12, 1.92 + s * 0.3);
    step.receiveShadow = quality.enableShadows;
    restHouseGroup.add(step);
  }
  for (const side of [-0.74, 0.74]) {
    const cheek = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.12, 0.26, 0.72)), graniteMat);
    cheek.position.set(side, 0.16, 2.04);
    cheek.rotation.x = 0.28;
    restHouseGroup.add(cheek);
  }

  // Front porch timber balustrades flanking the central entry + side veranda rails
  const rhRailPostGeo = trackGeo(new THREE.BoxGeometry(0.09, 0.64, 0.09));
  const rhFrontRailGeo = trackGeo(new THREE.BoxGeometry(0.92, 0.065, 0.08));
  const rhSideRailGeo = trackGeo(new THREE.BoxGeometry(0.08, 0.065, 0.74));
  const rhBalusterGeo = trackGeo(new THREE.BoxGeometry(0.036, 0.44, 0.036));

  for (const side of [-1, 1]) {
    // Front flanking balustrade (leaves central 1.1m opening clear for steps)
    const frontRailTop = new THREE.Mesh(rhFrontRailGeo, rosewoodMat);
    frontRailTop.position.set(side * 1.16, 0.94, 1.66);
    restHouseGroup.add(frontRailTop);
    const frontRailBot = new THREE.Mesh(rhFrontRailGeo, rosewoodMat);
    frontRailBot.position.set(side * 1.16, 0.54, 1.66);
    restHouseGroup.add(frontRailBot);

    const innerNewel = new THREE.Mesh(rhRailPostGeo, rosewoodMat);
    innerNewel.position.set(side * 0.68, 0.72, 1.66);
    restHouseGroup.add(innerNewel);
    const innerCap = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.055, 8, 8)), bronzeMat);
    innerCap.position.set(side * 0.68, 1.07, 1.66);
    restHouseGroup.add(innerCap);

    for (let k = 0; k < 3; k++) {
      const bal = new THREE.Mesh(rhBalusterGeo, cedarDeckMat);
      bal.position.set(side * (0.88 + k * 0.24), 0.74, 1.66);
      restHouseGroup.add(bal);
    }

    // Side veranda porch rail from front post to main cottage wall
    const sideRailTop = new THREE.Mesh(rhSideRailGeo, rosewoodMat);
    sideRailTop.position.set(side * 1.62, 0.94, 1.24);
    restHouseGroup.add(sideRailTop);
    const sideRailBot = new THREE.Mesh(rhSideRailGeo, rosewoodMat);
    sideRailBot.position.set(side * 1.62, 0.54, 1.24);
    restHouseGroup.add(sideRailBot);
  }

  // 5b. Load-bearing Rosewood Post & Beam Frame + Stone Column Plinths
  const rhMainPostGeo = trackGeo(new THREE.BoxGeometry(0.145, 2.02, 0.145));
  const rhColDrumGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.13, 0.1, 12));
  const rhCols: Array<[number, number]> = [
    [-1.58, -1.44],
    [1.58, -1.44],
    [-1.58, 0.84],
    [1.58, 0.84],
    [-1.62, 1.66],
    [1.62, 1.66],
  ];
  for (const [cx, cz] of rhCols) {
    const drum = new THREE.Mesh(rhColDrumGeo, plinthStoneMat);
    drum.position.set(cx, 0.44, cz);
    restHouseGroup.add(drum);

    const col = new THREE.Mesh(rhMainPostGeo, rosewoodMat);
    col.position.set(cx, 1.46, cz);
    col.castShadow = quality.enableShadows;
    restHouseGroup.add(col);
  }

  // Horizontal sill beams, lintel tie-beams, and eave wall plates
  const rhEavePlateZ = trackGeo(new THREE.BoxGeometry(0.13, 0.14, 3.24));
  const rhCrossBeamX = trackGeo(new THREE.BoxGeometry(3.32, 0.15, 0.13));
  for (const side of [-1.58, 1.58]) {
    const plate = new THREE.Mesh(rhEavePlateZ, rosewoodMat);
    plate.position.set(side, 2.48, 0.11);
    restHouseGroup.add(plate);
  }
  for (const bz of [-1.44, 0.84, 1.66]) {
    const beam = new THREE.Mesh(rhCrossBeamX, rosewoodMat);
    beam.position.set(0, 2.44, bz);
    restHouseGroup.add(beam);
  }

  // 5c. Enclosed Cottage Body: Charred-Cedar Wainscoting + Lime Plaster Upper Walls + Closed Gable Triangles
  const rhWainscot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.16, 0.56, 2.28)), charredCedarMat);
  rhWainscot.position.set(0, 0.67, -0.3);
  rhWainscot.castShadow = quality.enableShadows;
  rhWainscot.receiveShadow = quality.enableShadows;
  restHouseGroup.add(rhWainscot);

  const rhUpperPlaster = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.08, 1.46, 2.22)), plasterWallMat);
  rhUpperPlaster.position.set(0, 1.68, -0.3);
  rhUpperPlaster.castShadow = quality.enableShadows;
  rhUpperPlaster.receiveShadow = quality.enableShadows;
  restHouseGroup.add(rhUpperPlaster);

  // Horizontal mid-wall waist beam separating cedar wainscoting & white plaster
  const rhWaistBeam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.22, 0.08, 2.34)), rosewoodMat);
  rhWaistBeam.position.set(0, 0.96, -0.3);
  restHouseGroup.add(rhWaistBeam);

  // Closed triangular gable end walls (front & rear) sealing the catenary gable roof cleanly!
  const gableWidthHalf = 1.56;
  const gablePeakHeight = 1.06;
  const gableWallGeo = trackGeo(createGableTriangleGeo(gableWidthHalf, gablePeakHeight, 0.14));
  for (const gz of [-1.41, 0.81]) {
    const gable = new THREE.Mesh(gableWallGeo, plasterWallMat);
    gable.position.set(0, 2.4, gz);
    gable.castShadow = quality.enableShadows;
    restHouseGroup.add(gable);
  }
  // Open front porch gable king-post truss (人字梁 + 瓜柱) so looking up under porch roof reveals real joinery
  const porchTrussPost = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.96, 0.11)), rosewoodMat);
  porchTrussPost.position.set(0, 2.92, 1.66);
  restHouseGroup.add(porchTrussPost);
  const porchPendant = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.04, 0.075, 0.28, 8)), bronzeMat);
  porchPendant.position.set(0, 2.28, 1.68);
  restHouseGroup.add(porchPendant);

  // 5d. Authentic 3D Shoji Sliding Doorway with Kumiko Lattice Muntins
  const doorRecessX = 1.04;
  const doorHeight = 1.56;
  const doorFrameOuter = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.18, doorHeight + 0.08, 0.11)), rosewoodMat);
  doorFrameOuter.position.set(0, 0.4 + doorHeight * 0.5, 0.81);
  restHouseGroup.add(doorFrameOuter);

  const doorGlowPlane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(doorRecessX - 0.04, doorHeight - 0.06)), restWindowMat);
  doorGlowPlane.position.set(0, 0.4 + doorHeight * 0.5, 0.87);
  restHouseGroup.add(doorGlowPlane);

  // 3D Vertical & horizontal kumiko shoji bars in front of the glowing rice-paper plane
  const vMuntinGeo = trackGeo(new THREE.BoxGeometry(0.024, doorHeight - 0.06, 0.026));
  const hMuntinGeo = trackGeo(new THREE.BoxGeometry(doorRecessX - 0.04, 0.022, 0.026));
  for (const mx of [-0.26, 0, 0.26]) {
    const bar = new THREE.Mesh(vMuntinGeo, mx === 0 ? rosewoodMat : cedarDeckMat);
    bar.position.set(mx, 0.4 + doorHeight * 0.5, 0.882);
    restHouseGroup.add(bar);
  }
  for (let row = 0; row < 5; row++) {
    const bar = new THREE.Mesh(hMuntinGeo, cedarDeckMat);
    bar.position.set(0, 0.62 + row * 0.26, 0.882);
    restHouseGroup.add(bar);
  }
  // Wooden lower kick-panel on shoji doors
  const doorKickPanel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(doorRecessX - 0.04, 0.28, 0.03)), charredCedarMat);
  doorKickPanel.position.set(0, 0.54, 0.88);
  restHouseGroup.add(doorKickPanel);

  // 5e. Side Kumiko Shoji Windows (Left & Right walls) with sills, lintels & 3D lattice bars
  const winW = 1.06;
  const winH = 0.84;
  const sideWinFrameGeo = trackGeo(new THREE.BoxGeometry(0.11, winH + 0.08, winW + 0.1));
  const sideWinSillGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.06, winW + 0.18));
  const sideWinPaneGeo = trackGeo(new THREE.PlaneGeometry(winW - 0.06, winH - 0.06));
  const sideWinVBarGeo = trackGeo(new THREE.BoxGeometry(0.024, winH - 0.06, 0.024));
  const sideWinHBarGeo = trackGeo(new THREE.BoxGeometry(0.024, 0.022, winW - 0.06));

  for (const side of [-1, 1]) {
    const wallX = side * 1.545;
    const wFrame = new THREE.Mesh(sideWinFrameGeo, rosewoodMat);
    wFrame.position.set(wallX, 1.48, -0.3);
    restHouseGroup.add(wFrame);

    const wSill = new THREE.Mesh(sideWinSillGeo, cedarDeckMat);
    wSill.position.set(side * 1.57, 1.04, -0.3);
    restHouseGroup.add(wSill);

    const wPane = new THREE.Mesh(sideWinPaneGeo, restWindowMat);
    wPane.position.set(side * 1.605, 1.48, -0.3);
    wPane.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    restHouseGroup.add(wPane);

    for (const wz of [-0.62, -0.3, 0.02]) {
      const vb = new THREE.Mesh(sideWinVBarGeo, cedarDeckMat);
      vb.position.set(side * 1.615, 1.48, wz);
      restHouseGroup.add(vb);
    }
    for (const wy of [1.26, 1.48, 1.7]) {
      const hb = new THREE.Mesh(sideWinHBarGeo, cedarDeckMat);
      hb.position.set(side * 1.615, wy, -0.3);
      restHouseGroup.add(hb);
    }
  }

  // 5f. Sweeping Concave Catenary Tile Roof (江南卷棚黛瓦坡屋顶) + Exposed Eave Rafters + Ridge Finials
  const roofHalfW = 2.38;
  const roofRidgeH = 1.08;
  const roofEaveDrop = 0.08;
  const roofLenZ = 4.18;
  const slopeGeo = trackGeo(createCurvedGableRoofSlopeGeo(roofHalfW, roofRidgeH, roofEaveDrop, roofLenZ, 0.075, 14, 12));

  const rightSlope = new THREE.Mesh(slopeGeo, ceramicTileMat);
  rightSlope.position.set(0, 2.46, 0.12);
  rightSlope.castShadow = quality.enableShadows;
  rightSlope.receiveShadow = quality.enableShadows;
  restHouseGroup.add(rightSlope);

  const leftSlope = new THREE.Mesh(slopeGeo, ceramicTileMat);
  leftSlope.position.set(0, 2.46, 0.12);
  leftSlope.scale.x = -1;
  leftSlope.castShadow = quality.enableShadows;
  leftSlope.receiveShadow = quality.enableShadows;
  restHouseGroup.add(leftSlope);

  // Sculpted ridge beam (正脊) + upturned gable ridge finials (吻兽脊端)
  const rhRidgeBeam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.17, roofLenZ + 0.12)), ridgeStoneMat);
  rhRidgeBeam.position.set(0, 2.46 + roofRidgeH + 0.05, 0.12);
  restHouseGroup.add(rhRidgeBeam);

  const finialHornGeo = trackGeo(new THREE.BoxGeometry(0.15, 0.24, 0.16));
  for (const fz of [0.12 - roofLenZ * 0.5, 0.12 + roofLenZ * 0.5]) {
    const horn = new THREE.Mesh(finialHornGeo, ridgeStoneMat);
    horn.position.set(0, 2.46 + roofRidgeH + 0.16, fz);
    horn.rotation.x = Math.sign(fz - 0.12) * -0.22;
    restHouseGroup.add(horn);
  }

  // Exposed under-eave cedar rafters (椽子) along both left & right eaves
  const rhRafterGeo = trackGeo(new THREE.BoxGeometry(2.38, 0.052, 0.052));
  for (let r = -5; r <= 5; r++) {
    const rz = 0.12 + r * 0.37;
    const rr = new THREE.Mesh(rhRafterGeo, cedarDeckMat);
    rr.position.set(1.14, 2.86, rz);
    rr.rotation.z = -0.44;
    restHouseGroup.add(rr);

    const lr = new THREE.Mesh(rhRafterGeo, cedarDeckMat);
    lr.position.set(-1.14, 2.86, rz);
    lr.rotation.z = 0.44;
    restHouseGroup.add(lr);
  }

  // Eave-edge circular Wadang tile caps lining both left & right roof eaves
  for (const side of [-1, 1]) {
    for (let r = -6; r <= 6; r++) {
      const cap = new THREE.Mesh(wadangGeo, ridgeStoneMat);
      cap.position.set(side * (roofHalfW - 0.02), 2.46 - roofEaveDrop + 0.09, 0.12 + r * 0.32);
      cap.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      restHouseGroup.add(cap);
    }
  }

  // 5g. Cantilevered Porch Lantern Bracket & Bronze-Capped Paper Lantern + Hearth Light
  const bracketArm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.055, 0.055, 0.46)), rosewoodMat);
  bracketArm.position.set(0.84, 2.26, 1.54);
  restHouseGroup.add(bracketArm);
  const rhLanternCord = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.01, 0.01, 0.24, 6)), bronzeMat);
  rhLanternCord.position.set(0.84, 2.13, 1.66);
  restHouseGroup.add(rhLanternCord);
  const rhLanternCap = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.06, 0.12, 0.06, 8)), bronzeMat);
  rhLanternCap.position.set(0.84, 2.02, 1.66);
  restHouseGroup.add(rhLanternCap);
  const rhPorchLantern = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.095, 0.08, 0.22, 8)), restWindowMat);
  rhPorchLantern.position.set(0.84, 1.88, 1.66);
  restHouseGroup.add(rhPorchLantern);

  const restHouseLight = new THREE.PointLight(isPink ? 0xff85b8 : 0x6bd5ff, isPink ? 0.42 : 0.34, 11, 1.55);
  restHouseLight.position.set(0, 1.35, 1.35);
  restHouseGroup.add(restHouseLight);

  // Grounded garden standing signpost placed cleanly beside the Library cottage
  const librarySign = createStandingSignpost({
    title: '燃灯同学的书库',
    icon: 'library',
    worldX: -7.2,
    worldZ: 1.0,
    boardW: 2.2,
    boardH: 0.76,
    postH: 2.1,
    bgHex: '#0a1626',
    borderHex: '#7dd3fc',
    textHex: '#f0f9ff',
    emissiveHex: 0x7dd3fc,
  });
  const libraryPortalGroup = new THREE.Group();
  libraryPortalGroup.add(restHouseGroup, librarySign.group);
  group.add(libraryPortalGroup);

  const extraLights: THREE.PointLight[] = [];
  const extraWindowMats: THREE.MeshStandardMaterial[] = [];

  // =========================================================================
  // 6. Modern Frosted-Glass & Titanium Language Center Hall (语言中心)
  //    at (7.2, y, 8.6) — symmetric front-east pavilion mirroring Communication Hub
  // =========================================================================
  const langHouseGroup = new THREE.Group();
  const lhX = 7.2;
  const lhZ = 8.6;
  const lhScale = 1.14;
  const lhBaseY = terrainHeightAt(lhX, lhZ);
  langHouseGroup.position.set(lhX, lhBaseY, lhZ);
  langHouseGroup.rotation.y = -0.36; // exact mirror symmetry with front-west Comm Hub
  langHouseGroup.scale.setScalar(lhScale);

  const terracottaTileMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xe0548a : 0x1e2e42,
      roughness: 0.42,
      metalness: isPink ? 0.24 : 0.46,
      map: textures.slateRoofMap,
      normalMap: textures.slateNormalMap,
      normalScale: new THREE.Vector2(0.65, 0.65),
      aoMap: textures.slateAoMap,
      aoMapIntensity: 0.65,
      side: THREE.DoubleSide,
    })
  );
  const warmSandWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xffd0e3 : 0xe3eef8,
      roughness: 0.34,
      metalness: 0.16,
      map: textures.plasterWallMap,
      normalMap: textures.rockNormalMap,
      normalScale: new THREE.Vector2(0.14, 0.14),
      aoMap: textures.plasterAoMap,
      aoMapIntensity: 0.45,
    })
  );
  const emeraldTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xb84070 : 0x162b42,
      roughness: 0.34,
      metalness: isPink ? 0.36 : 0.56,
    })
  );
  const langWindowMat = new THREE.MeshStandardMaterial({
    color: isPink ? 0xffe0ee : 0xd8f3ff,
    emissive: new THREE.Color(isPink ? 0xff73ad : 0x38bdf8),
    emissiveIntensity: isPink ? 0.44 : 0.36,
    roughness: 0.16,
    metalness: 0.18,
  });
  materials.push(langWindowMat);
  extraWindowMats.push(langWindowMat);

  // Stone terrace plinth + entry steps
  const lhPlinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.42, 0.48, 3.86)), graniteMat);
  lhPlinth.position.set(0, 0.04, 0.06);
  lhPlinth.castShadow = quality.enableShadows;
  lhPlinth.receiveShadow = quality.enableShadows;
  langHouseGroup.add(lhPlinth);

  const lhDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.12, 0.12, 3.58)), plinthStoneMat);
  lhDeck.position.set(0, 0.32, 0.06);
  lhDeck.receiveShadow = quality.enableShadows;
  langHouseGroup.add(lhDeck);

  for (let s = 0; s < 2; s++) {
    const step = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.62, 0.13, 0.36)), plinthStoneMat);
    step.position.set(0, 0.24 - s * 0.12, 1.98 + s * 0.32);
    step.receiveShadow = quality.enableShadows;
    langHouseGroup.add(step);
  }

  // Main Sand-Plaster Academy Hall walls + decorative emerald waist & cornice bands
  const lhBody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.48, 2.18, 2.52)), warmSandWallMat);
  lhBody.position.set(0, 1.46, -0.22);
  lhBody.castShadow = quality.enableShadows;
  lhBody.receiveShadow = quality.enableShadows;
  langHouseGroup.add(lhBody);

  const lhCornice = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.72, 0.14, 2.74)), emeraldTrimMat);
  lhCornice.position.set(0, 2.56, -0.22);
  langHouseGroup.add(lhCornice);

  // Front Porch Colonnade (4 timber-and-brass columns supporting porch arch beam)
  const lhColGeo = trackGeo(new THREE.CylinderGeometry(0.095, 0.115, 2.16, 12));
  for (const [cx, cz] of [
    [-1.68, 1.56],
    [-0.78, 1.56],
    [0.78, 1.56],
    [1.68, 1.56],
  ] as Array<[number, number]>) {
    const col = new THREE.Mesh(lhColGeo, rosewoodMat);
    col.position.set(cx, 1.44, cz);
    col.castShadow = quality.enableShadows;
    langHouseGroup.add(col);
    const colRing = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 12)), bronzeMat);
    colRing.position.set(cx, 2.46, cz);
    langHouseGroup.add(colRing);
  }
  const lhPorchBeam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.68, 0.18, 0.18)), emeraldTrimMat);
  lhPorchBeam.position.set(0, 2.54, 1.56);
  langHouseGroup.add(lhPorchBeam);

  // Signature Arched Entryway + Flanking Arched Windows with Warm Glow & Brass Lattice
  const addArchedWindow = (wx: number, wy: number, wz: number, rotY: number, w: number, h: number) => {
    const wg = new THREE.Group();
    wg.position.set(wx, wy, wz);
    wg.rotation.y = rotY;
    const frame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.12, h, 0.1)), emeraldTrimMat);
    wg.add(frame);
    const archTop = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(w * 0.56, w * 0.56, 0.1, 14, 1, false, 0, Math.PI)), emeraldTrimMat);
    archTop.rotation.z = Math.PI / 2;
    archTop.rotation.y = Math.PI / 2;
    archTop.position.y = h * 0.5;
    wg.add(archTop);

    const glass = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(w - 0.04, h - 0.04)), langWindowMat);
    glass.position.z = 0.056;
    wg.add(glass);
    const archGlass = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(w * 0.48, 14, 0, Math.PI)), langWindowMat);
    archGlass.position.set(0, h * 0.5 - 0.02, 0.056);
    wg.add(archGlass);

    // Subtle brass vertical + horizontal lattice mullions
    const vBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.026, h + w * 0.42, 0.025)), bronzeMat);
    vBar.position.set(0, w * 0.18, 0.065);
    wg.add(vBar);
    const hBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w - 0.04, 0.026, 0.025)), bronzeMat);
    hBar.position.set(0, 0.05, 0.065);
    wg.add(hBar);
    langHouseGroup.add(wg);
  };

  // Front grand arched doorway + 2 flanking front arched windows + 2 side arched windows
  addArchedWindow(0, 1.18, 1.04, 0, 1.02, 1.46);
  addArchedWindow(-1.18, 1.42, 1.04, 0, 0.64, 0.88);
  addArchedWindow(1.18, 1.42, 1.04, 0, 0.64, 0.88);
  addArchedWindow(-1.74, 1.42, -0.22, -Math.PI / 2, 0.96, 0.94);
  addArchedWindow(1.74, 1.42, -0.22, Math.PI / 2, 0.96, 0.94);

  // Sweeping Terracotta-Clay Curved Roof + Sculpted Bronze Finial Dome
  const lhRoofGeo = trackGeo(createSweepingPagodaRoofGeo(2.65, 1.32, 0.34, 16, 18));
  const lhRoof = new THREE.Mesh(lhRoofGeo, terracottaTileMat);
  lhRoof.position.set(0, 2.52, 0.24);
  lhRoof.castShadow = quality.enableShadows;
  lhRoof.receiveShadow = quality.enableShadows;
  langHouseGroup.add(lhRoof);

  const lhRidgeGeo = trackGeo(createHipRidgeGeo(2.65, 1.32, 0.34, 0.048));
  for (let q = 0; q < 4; q++) {
    const ridge = new THREE.Mesh(lhRidgeGeo, ridgeStoneMat);
    ridge.position.set(0, 2.52, 0.24);
    ridge.rotation.y = q * (Math.PI / 2);
    langHouseGroup.add(ridge);
  }
  const lhFinial = new THREE.Mesh(trackGeo(new THREE.LatheGeometry(finialProfile, 14)), bronzeMat);
  lhFinial.position.set(0, 3.78, 0.24);
  lhFinial.scale.setScalar(0.82);
  langHouseGroup.add(lhFinial);

  const langHouseLight = new THREE.PointLight(isPink ? 0xff7cb4 : 0x52c8ff, isPink ? 0.44 : 0.36, 11, 1.55);
  langHouseLight.position.set(0, 1.7, 1.45);
  langHouseGroup.add(langHouseLight);
  extraLights.push(langHouseLight);

  // Grounded garden standing signpost placed cleanly beside the Language Center
  const languageSign = createStandingSignpost({
    title: '语言中心',
    icon: 'language',
    worldX: 5.0,
    worldZ: 9.8,
    boardW: 2.3,
    boardH: 0.76,
    postH: 2.02,
    bgHex: '#0a1626',
    borderHex: '#7dd3fc',
    textHex: '#f0f9ff',
    emissiveHex: 0x7dd3fc,
  });
  const languagePortalGroup = new THREE.Group();
  languagePortalGroup.add(langHouseGroup, languageSign.group);
  group.add(languagePortalGroup);

  // =========================================================================
  // 7. Futuristic High-Tech Quantum Observatory Dome (AI 中心)
  //    at (0.0, y, -11.4) — hero centerpiece on the north symmetry axis
  // =========================================================================
  const aiHouseGroup = new THREE.Group();
  const aiX = 0.0;
  const aiZ = -11.4;
  const aiScale = 1.24;
  const aiBaseY = terrainHeightAt(aiX, aiZ);
  aiHouseGroup.position.set(aiX, aiBaseY, aiZ);
  aiHouseGroup.rotation.y = 0.0; // aligned squarely on the central courtyard axis
  aiHouseGroup.scale.setScalar(aiScale);

  const aiTitaniumMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xf4bfd4 : 0xb8cfe4,
      roughness: 0.22,
      metalness: 0.86,
    })
  );
  const aiObsidianMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0x8d325b : 0x0e1929,
      roughness: 0.28,
      metalness: isPink ? 0.45 : 0.72,
    })
  );
  const aiCyanNeonMat = new THREE.MeshStandardMaterial({
    color: isPink ? 0xffd6e8 : 0xbff0ff,
    emissive: new THREE.Color(isPink ? 0xff62a8 : 0x22d3ee),
    emissiveIntensity: 1.35,
    roughness: 0.14,
    metalness: 0.2,
  });
  const aiGlassMat = new THREE.MeshStandardMaterial({
    color: isPink ? 0xffd9eb : 0xd8f3ff,
    emissive: new THREE.Color(isPink ? 0xff70b0 : 0x38bdf8),
    emissiveIntensity: isPink ? 0.52 : 0.48,
    roughness: 0.1,
    metalness: 0.28,
    transparent: true,
    opacity: 0.76,
  });
  const aiDomeGlassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xffcfe5 : 0xcbeeff,
      emissive: new THREE.Color(isPink ? 0xff549e : 0x2563eb),
      emissiveIntensity: isPink ? 0.34 : 0.3,
      roughness: 0.08,
      metalness: 0.35,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
    })
  );
  materials.push(aiGlassMat, aiCyanNeonMat);
  extraWindowMats.push(aiGlassMat, aiCyanNeonMat);

  // Two-tier Circular Obsidian & Titanium Pedestal with Luminous Cyan Rim Light
  const aiBaseTier1 = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(3.25, 3.48, 0.38, 32)), aiObsidianMat);
  aiBaseTier1.position.set(0, 0.04, 0);
  aiBaseTier1.castShadow = quality.enableShadows;
  aiBaseTier1.receiveShadow = quality.enableShadows;
  aiHouseGroup.add(aiBaseTier1);

  const aiBaseTier2 = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(2.86, 2.98, 0.24, 32)), aiTitaniumMat);
  aiBaseTier2.position.set(0, 0.32, 0);
  aiBaseTier2.receiveShadow = quality.enableShadows;
  aiHouseGroup.add(aiBaseTier2);

  const aiBaseNeonRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(2.94, 0.04, 10, 48)), aiCyanNeonMat);
  aiBaseNeonRing.rotation.x = Math.PI / 2;
  aiBaseNeonRing.position.set(0, 0.44, 0);
  aiHouseGroup.add(aiBaseNeonRing);

  // Sleek illuminated front entry steps facing south (+Z)
  for (let s = 0; s < 3; s++) {
    const step = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.05 - s * 0.12, 0.11, 0.34)), aiObsidianMat);
    step.position.set(0, 0.36 - s * 0.11, 2.95 + s * 0.32);
    step.receiveShadow = quality.enableShadows;
    aiHouseGroup.add(step);
    const stepGlow = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.96 - s * 0.12, 0.025, 0.03)), aiCyanNeonMat);
    stepGlow.position.set(0, 0.415 - s * 0.11, 3.11 + s * 0.32);
    aiHouseGroup.add(stepGlow);
  }

  // Luminous Cylindrical Panoramic Glass Rotunda + Inner Quantum Core Pillar
  const aiGlassRotunda = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(2.26, 2.34, 2.32, 32)), aiGlassMat);
  aiGlassRotunda.position.set(0, 1.58, 0);
  aiHouseGroup.add(aiGlassRotunda);

  const aiInnerCore = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.46, 0.58, 2.18, 16)), aiCyanNeonMat);
  aiInnerCore.position.set(0, 1.56, 0);
  aiHouseGroup.add(aiInnerCore);

  // 8 Sculpted Brushed-Titanium Architectural Fin Ribs embracing the glass rotunda
  const finGeo = trackGeo(new THREE.BoxGeometry(0.14, 2.48, 0.46));
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const fin = new THREE.Mesh(finGeo, aiTitaniumMat);
    fin.position.set(Math.sin(ang) * 2.36, 1.62, Math.cos(ang) * 2.36);
    fin.rotation.y = ang;
    fin.castShadow = quality.enableShadows;
    aiHouseGroup.add(fin);
  }

  // Futuristic Glass Entry Portal Arch on Front (+Z)
  const portalArch = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.84, 0.075, 10, 24, Math.PI)),
    aiTitaniumMat
  );
  portalArch.position.set(0, 1.32, 2.38);
  aiHouseGroup.add(portalArch);
  const portalGlowArch = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.76, 0.028, 8, 24, Math.PI)),
    aiCyanNeonMat
  );
  portalGlowArch.position.set(0, 1.32, 2.4);
  aiHouseGroup.add(portalGlowArch);

  // Cantilevered Upper Titanium Halo Ring Canopy + Glowing Sky Band
  const aiUpperRing = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(3.04, 2.74, 0.28, 36)), aiObsidianMat);
  aiUpperRing.position.set(0, 2.86, 0);
  aiUpperRing.castShadow = quality.enableShadows;
  aiUpperRing.receiveShadow = quality.enableShadows;
  aiHouseGroup.add(aiUpperRing);

  const aiCanopyTrim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(3.04, 0.045, 10, 48)), aiCyanNeonMat);
  aiCanopyTrim.rotation.x = Math.PI / 2;
  aiCanopyTrim.position.set(0, 2.92, 0);
  aiHouseGroup.add(aiCanopyTrim);

  // Translucent Geodesic Glass Observatory Dome + Meridian Titanium Ribs
  const aiDome = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(2.12, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.5)),
    aiDomeGlassMat
  );
  aiDome.position.set(0, 2.98, 0);
  aiHouseGroup.add(aiDome);

  const domeMeridianGeo = trackGeo(new THREE.TorusGeometry(2.14, 0.036, 8, 32, Math.PI));
  for (let m = 0; m < 4; m++) {
    const mer = new THREE.Mesh(domeMeridianGeo, aiTitaniumMat);
    mer.position.set(0, 2.98, 0);
    mer.rotation.y = (m * Math.PI) / 4;
    aiHouseGroup.add(mer);
  }
  const domeEquator = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(1.52, 0.032, 8, 36)), aiCyanNeonMat);
  domeEquator.rotation.x = Math.PI / 2;
  domeEquator.position.set(0, 4.46, 0);
  aiHouseGroup.add(domeEquator);

  // Hovering Dual-Axis Holographic Orbital Rings & Quantum Crystal Core (rotates continuously)
  const aiCrownGroup = new THREE.Group();
  aiCrownGroup.position.set(0, 5.75, 0);
  const ring1 = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.68, 0.032, 10, 36)), aiCyanNeonMat);
  ring1.rotation.x = Math.PI * 0.28;
  const ring2 = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.48, 0.026, 10, 32)), aiTitaniumMat);
  ring2.rotation.y = Math.PI / 3;
  ring2.rotation.x = -Math.PI * 0.34;
  const starCore = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.22, 0)), aiCyanNeonMat);
  aiCrownGroup.add(ring1, ring2, starCore);
  aiHouseGroup.add(aiCrownGroup);

  const aiHouseLight = new THREE.PointLight(isPink ? 0xff6eb0 : 0x38bdf8, 0.62, 16, 1.45);
  aiHouseLight.position.set(0, 2.6, 1.6);
  aiHouseGroup.add(aiHouseLight);
  extraLights.push(aiHouseLight);

  const aiSign = createStandingSignpost({
    title: 'AI 中心',
    icon: 'ai',
    worldX: 3.9,
    worldZ: -9.4,
    boardW: 2.65,
    boardH: 0.88,
    postH: 2.4,
    bgHex: '#071426',
    borderHex: '#7dd3fc',
    textHex: '#ffffff',
    emissiveHex: 0x7dd3fc,
  });
  const aiPortalGroup = new THREE.Group();
  aiPortalGroup.add(aiHouseGroup, aiSign.group);
  // AI 中心建筑已按主人要求移除（不再加入场景）

  // =========================================================================
  // 8. High-Tech Frosted-Glass Holo-Comm Pavilion (通讯中心)
  //    at (-7.2, y, 8.6) — exact front-west mirror symmetry with Language Center
  // =========================================================================
  const phoneBoothGroup = new THREE.Group();
  const pbX = -7.2;
  const pbZ = 8.6;
  const pbScale = 1.16;
  const pbBaseY = terrainHeightAt(pbX, pbZ);
  phoneBoothGroup.position.set(pbX, pbBaseY, pbZ);
  phoneBoothGroup.rotation.y = 0.36; // exact mirror symmetry with front-east Language Center
  phoneBoothGroup.scale.setScalar(pbScale);

  const commObsidianMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0x943660 : 0x101e30,
      roughness: 0.3,
      metalness: isPink ? 0.45 : 0.72,
    })
  );
  const commTitaniumMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xf2adc5 : 0xb2cce2,
      roughness: 0.24,
      metalness: 0.86,
    })
  );
  const boothGlassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xffd9eb : 0xd6f2ff,
      emissive: new THREE.Color(isPink ? 0xff6aa8 : 0x38bdf8),
      emissiveIntensity: isPink ? 0.38 : 0.34,
      roughness: 0.1,
      metalness: 0.24,
      transparent: true,
      opacity: 0.56,
    })
  );
  const boothLampMat = new THREE.MeshStandardMaterial({
    color: isPink ? 0xffe0f0 : 0xc8f4ff,
    emissive: new THREE.Color(isPink ? 0xff5fa2 : 0x22d3ee),
    emissiveIntensity: 1.15,
    roughness: 0.16,
    metalness: 0.16,
  });
  materials.push(boothLampMat);
  extraWindowMats.push(boothLampMat, boothGlassMat);

  // Circular Sleek Obsidian & Titanium Platform + Luminous Cyan Rim Light
  const pbAlcovePad = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(2.02, 2.16, 0.22, 32)), commObsidianMat);
  pbAlcovePad.position.y = 0.02;
  pbAlcovePad.castShadow = quality.enableShadows;
  pbAlcovePad.receiveShadow = quality.enableShadows;
  phoneBoothGroup.add(pbAlcovePad);

  const pbDeckTop = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.76, 1.82, 0.12, 32)), commTitaniumMat);
  pbDeckTop.position.y = 0.18;
  pbDeckTop.receiveShadow = quality.enableShadows;
  phoneBoothGroup.add(pbDeckTop);

  const pbBaseGlow = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(1.86, 0.032, 8, 36)), boothLampMat);
  pbBaseGlow.rotation.x = Math.PI / 2;
  pbBaseGlow.position.y = 0.22;
  phoneBoothGroup.add(pbBaseGlow);

  // 4 Sleek Brushed-Titanium Structural Corner Pillars
  const pbHalf = 0.84;
  const pbPostGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.078, 2.52, 12));
  for (const sx of [-pbHalf, pbHalf]) {
    for (const sz of [-pbHalf, pbHalf]) {
      const p = new THREE.Mesh(pbPostGeo, commTitaniumMat);
      p.position.set(sx, 1.48, sz);
      p.castShadow = quality.enableShadows;
      phoneBoothGroup.add(p);
    }
  }

  // Curved Panoramic Frosted-Glass Enclosure with Minimalist Titanium Mullions
  const glassPaneGeo = trackGeo(new THREE.PlaneGeometry(1.52, 2.16));
  const hBarGeo = trackGeo(new THREE.BoxGeometry(1.54, 0.028, 0.032));
  for (let side = 0; side < 4; side++) {
    const sGroup = new THREE.Group();
    sGroup.rotation.y = side * (Math.PI / 2);

    // Leave front (+Z) slightly open glass entry framed by glowing cyan accents
    if (side !== 0) {
      const gPane = new THREE.Mesh(glassPaneGeo, boothGlassMat);
      gPane.position.set(0, 1.44, pbHalf);
      sGroup.add(gPane);
    } else {
      const leftDoor = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.46, 2.16)), boothGlassMat);
      leftDoor.position.set(-0.54, 1.44, pbHalf);
      const rightDoor = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.46, 2.16)), boothGlassMat);
      rightDoor.position.set(0.54, 1.44, pbHalf);
      sGroup.add(leftDoor, rightDoor);
    }

    const topMullion = new THREE.Mesh(hBarGeo, commTitaniumMat);
    topMullion.position.set(0, 2.52, pbHalf);
    const midMullion = new THREE.Mesh(hBarGeo, commTitaniumMat);
    midMullion.position.set(0, 0.44, pbHalf);
    sGroup.add(topMullion, midMullion);
    phoneBoothGroup.add(sGroup);
  }

  // Sculpted Interior: Holographic Quantum Transceiver Console + Glowing Signal Core
  const consoleStand = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.18, 0.28, 1.06, 16)), commObsidianMat);
  consoleStand.position.set(0, 0.76, -0.1);
  phoneBoothGroup.add(consoleStand);

  const consoleScreen = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.74, 0.44, 0.05)), boothLampMat);
  consoleScreen.position.set(0, 1.48, -0.14);
  consoleScreen.rotation.x = -0.18;
  phoneBoothGroup.add(consoleScreen);

  const holoRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.32, 0.022, 8, 28)), boothLampMat);
  holoRing.position.set(0, 2.08, -0.08);
  holoRing.rotation.x = Math.PI * 0.42;
  phoneBoothGroup.add(holoRing);

  const phoneBoothLight = new THREE.PointLight(isPink ? 0xff6ca8 : 0x38bdf8, 0.48, 11, 1.5);
  phoneBoothLight.position.set(0, 2.24, 0.2);
  phoneBoothGroup.add(phoneBoothLight);
  extraLights.push(phoneBoothLight);

  // Cantilevered Floating Glass-and-Obsidian Canopy + Cyan Orbital Relay Beacon
  const pbCanopy = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.56, 1.44, 0.2, 28)), commObsidianMat);
  pbCanopy.position.y = 2.82;
  pbCanopy.castShadow = quality.enableShadows;
  phoneBoothGroup.add(pbCanopy);

  const transomGlow = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(1.54, 0.036, 10, 40)), boothLampMat);
  transomGlow.rotation.x = Math.PI / 2;
  transomGlow.position.y = 2.84;
  phoneBoothGroup.add(transomGlow);

  const pbAntennaSpire = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.02, 0.06, 0.92, 10)), commTitaniumMat);
  pbAntennaSpire.position.y = 3.36;
  phoneBoothGroup.add(pbAntennaSpire);

  const pbSignalBeacon = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.14, 0)), boothLampMat);
  pbSignalBeacon.position.y = 3.88;
  phoneBoothGroup.add(pbSignalBeacon);

  const phoneSign = createStandingSignpost({
    title: '通讯',
    icon: 'phone',
    worldX: -5.0,
    worldZ: 9.8,
    boardW: 1.72,
    boardH: 0.66,
    postH: 1.82,
    bgHex: '#0a1626',
    borderHex: '#7dd3fc',
    textHex: '#f0f9ff',
    emissiveHex: 0x7dd3fc,
  });
  const phonePortalGroup = new THREE.Group();
  phonePortalGroup.add(phoneBoothGroup, phoneSign.group);
  group.add(phonePortalGroup);

  // =========================================================================
  // 9. Central Courtyard Architectural Smart Learning Achievement Pavilion
  //    (庭院中央「每日学习成绩」3D 建筑智能成绩牌) at (0.0, y, 8.2)
  //    Ultra-sharp 2048x1280 glare-free display matching surrounding pavilions.
  // =========================================================================
  const studyBoardGroup = new THREE.Group();
  const sbX = STUDY_BOARD_WORLD_POS.x;
  const sbZ = STUDY_BOARD_WORLD_POS.z;
  const sbBaseY = terrainHeightAt(sbX, sbZ);
  studyBoardGroup.position.set(sbX, sbBaseY, sbZ);

  const sbGoldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isPink ? 0xf5b6cc : 0xd9ba78,
      roughness: 0.24,
      metalness: 0.84,
    })
  );
  const sbGoldGlowMat = new THREE.MeshStandardMaterial({
    color: isPink ? 0xffe2f0 : 0xfae6b8,
    emissive: new THREE.Color(isPink ? 0xff80b5 : 0xf3c56b),
    emissiveIntensity: 0.95,
    roughness: 0.22,
    metalness: 0.2,
  });
  materials.push(sbGoldGlowMat);
  extraWindowMats.push(sbGoldGlowMat);

  // 9a. Two-Tier Carved Granite & Obsidian Courtyard Plinth + Front Steps
  const sbPlinthLower = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(5.26, 0.36, 1.88)),
    graniteMat
  );
  sbPlinthLower.position.set(0, 0.04, 0);
  sbPlinthLower.castShadow = quality.enableShadows;
  sbPlinthLower.receiveShadow = quality.enableShadows;
  studyBoardGroup.add(sbPlinthLower);

  const sbPlinthUpper = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(4.68, 0.16, 1.44)),
    commObsidianMat
  );
  sbPlinthUpper.position.set(0, 0.29, 0);
  sbPlinthUpper.castShadow = quality.enableShadows;
  sbPlinthUpper.receiveShadow = quality.enableShadows;
  studyBoardGroup.add(sbPlinthUpper);

  const sbPlinthGoldStrip = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(4.5, 0.03, 0.036)),
    sbGoldGlowMat
  );
  sbPlinthGoldStrip.position.set(0, 0.37, 0.71);
  studyBoardGroup.add(sbPlinthGoldStrip);

  for (let s = 0; s < 2; s++) {
    const step = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(3.0 - s * 0.18, 0.12, 0.32)),
      plinthStoneMat
    );
    step.position.set(0, 0.22 - s * 0.12, 0.88 + s * 0.28);
    step.receiveShadow = quality.enableShadows;
    studyBoardGroup.add(step);
  }

  // 9b. Twin Fluted Obsidian & Brushed-Titanium Architectural Pillars + Gold Accents
  const sbColHeight = 3.24;
  const sbColGeo = trackGeo(new THREE.BoxGeometry(0.24, sbColHeight, 0.28));
  const sbColBaseGeo = trackGeo(new THREE.BoxGeometry(0.35, 0.22, 0.36));
  const sbColCapGeo = trackGeo(new THREE.BoxGeometry(0.36, 0.16, 0.38));
  const sbColAccentGeo = trackGeo(new THREE.BoxGeometry(0.04, sbColHeight - 0.34, 0.03));

  for (const sx of [-2.08, 2.08]) {
    const colBase = new THREE.Mesh(sbColBaseGeo, sbGoldMat);
    colBase.position.set(sx, 0.46, 0);
    studyBoardGroup.add(colBase);

    const col = new THREE.Mesh(sbColGeo, commObsidianMat);
    col.position.set(sx, 0.37 + sbColHeight * 0.5, 0);
    col.castShadow = quality.enableShadows;
    col.receiveShadow = quality.enableShadows;
    studyBoardGroup.add(col);

    const colAccentFront = new THREE.Mesh(sbColAccentGeo, sbGoldMat);
    colAccentFront.position.set(sx, 0.37 + sbColHeight * 0.5, 0.145);
    studyBoardGroup.add(colAccentFront);

    const colCap = new THREE.Mesh(sbColCapGeo, commTitaniumMat);
    colCap.position.set(sx, 0.37 + sbColHeight, 0);
    studyBoardGroup.add(colCap);

    // Sculpted side wing bracket connecting column to eaves
    const wing = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.2, 0.15, 0.94)), commObsidianMat);
    wing.position.set(sx, 3.54, 0);
    studyBoardGroup.add(wing);
  }

  // Lower horizontal structural tie beam beneath display stele
  const sbLowerBeam = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(4.16, 0.14, 0.26)),
    commObsidianMat
  );
  sbLowerBeam.position.set(0, 0.82, 0);
  studyBoardGroup.add(sbLowerBeam);

  const sbLowerGoldBar = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(4.04, 0.036, 0.28)),
    sbGoldMat
  );
  sbLowerGoldBar.position.set(0, 0.9, 0);
  studyBoardGroup.add(sbLowerGoldBar);

  // 9c. Open Architectural Crystal-Glass Holographic Display Frame (see-through pavilion aperture matching surrounding houses)
  const sbBoardW = 3.92;
  const sbBoardH = 2.4;
  const sbBoardY = 2.18;

  const sbDisplayTiltGroup = new THREE.Group();
  sbDisplayTiltGroup.position.set(0, sbBoardY, 0.04);
  sbDisplayTiltGroup.rotation.x = -0.09; // Subtle upward angle for crisp viewing from Overlook
  studyBoardGroup.add(sbDisplayTiltGroup);

  // Slim chamfered brushed champagne-gold glass-clamp rails (open center so real garden & sky shine right through)
  const sbBezelH = trackGeo(new THREE.BoxGeometry(sbBoardW + 0.08, 0.052, 0.056));
  const sbBezelV = trackGeo(new THREE.BoxGeometry(0.052, sbBoardH + 0.08, 0.056));
  const sbTopBezel = new THREE.Mesh(sbBezelH, sbGoldMat);
  sbTopBezel.position.set(0, sbBoardH * 0.5 + 0.026, 0);
  const sbBotBezel = new THREE.Mesh(sbBezelH, sbGoldMat);
  sbBotBezel.position.set(0, -(sbBoardH * 0.5 + 0.026), 0);
  const sbLeftBezel = new THREE.Mesh(sbBezelV, sbGoldMat);
  sbLeftBezel.position.set(-(sbBoardW * 0.5 + 0.026), 0, 0);
  const sbRightBezel = new THREE.Mesh(sbBezelV, sbGoldMat);
  sbRightBezel.position.set(sbBoardW * 0.5 + 0.026, 0, 0);
  sbDisplayTiltGroup.add(sbTopBezel, sbBotBezel, sbLeftBezel, sbRightBezel);

  // Subtle holographic optical emitter strip along bottom & top rails + faint additive light veil
  const sbHoloEmitterMat = new THREE.MeshStandardMaterial({
    color: isPink ? 0xffcce2 : 0xbae6fd,
    emissive: new THREE.Color(isPink ? 0xff70ae : 0x7dd3fc),
    emissiveIntensity: 0.9,
    roughness: 0.2,
    metalness: 0.1,
  });
  materials.push(sbHoloEmitterMat);

  const sbHoloBarGeo = trackGeo(new THREE.BoxGeometry(sbBoardW - 0.12, 0.018, 0.024));
  const sbBotHoloBar = new THREE.Mesh(sbHoloBarGeo, sbHoloEmitterMat);
  sbBotHoloBar.position.set(0, -sbBoardH * 0.5 + 0.012, 0);
  const sbTopHoloBar = new THREE.Mesh(sbHoloBarGeo, sbHoloEmitterMat);
  sbTopHoloBar.position.set(0, sbBoardH * 0.5 - 0.012, 0);
  sbDisplayTiltGroup.add(sbBotHoloBar, sbTopHoloBar);

  const sbHoloVeilMat = new THREE.MeshBasicMaterial({
    color: isPink ? 0xff80b8 : 0x7dd3fc,
    transparent: true,
    opacity: 0.075,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  materials.push(sbHoloVeilMat);
  const sbHoloVeil = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(sbBoardW - 0.04, sbBoardH - 0.04)),
    sbHoloVeilMat
  );
  sbHoloVeil.position.set(0, 0, -0.008);
  sbDisplayTiltGroup.add(sbHoloVeil);

  // 9d. Sweeping Concave Architectural Pavilion Canopy Roof matching surrounding houses
  const sbCanopyBaseY = 3.58;
  const sbRoofSlopeGeo = trackGeo(
    createCurvedGableRoofSlopeGeo(1.12, 0.62, 0.08, 5.44, 0.075, 12, 10)
  );
  const sbFrontSlope = new THREE.Mesh(sbRoofSlopeGeo, ceramicTileMat);
  sbFrontSlope.position.set(0, sbCanopyBaseY, 0);
  sbFrontSlope.rotation.y = -Math.PI / 2;
  sbFrontSlope.castShadow = quality.enableShadows;
  sbFrontSlope.receiveShadow = quality.enableShadows;
  studyBoardGroup.add(sbFrontSlope);

  const sbBackSlope = new THREE.Mesh(sbRoofSlopeGeo, ceramicTileMat);
  sbBackSlope.position.set(0, sbCanopyBaseY, 0);
  sbBackSlope.rotation.y = Math.PI / 2;
  sbBackSlope.castShadow = quality.enableShadows;
  sbBackSlope.receiveShadow = quality.enableShadows;
  studyBoardGroup.add(sbBackSlope);

  // Sculpted ridge beam + gold crest finial + soffit light bar
  const sbRidgeBeam = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(5.54, 0.13, 0.15)),
    ridgeStoneMat
  );
  sbRidgeBeam.position.set(0, sbCanopyBaseY + 0.65, 0);
  sbRidgeBeam.castShadow = quality.enableShadows;
  studyBoardGroup.add(sbRidgeBeam);

  const sbRidgeGoldTrim = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(5.62, 0.042, 0.17)),
    sbGoldMat
  );
  sbRidgeGoldTrim.position.set(0, sbCanopyBaseY + 0.72, 0);
  studyBoardGroup.add(sbRidgeGoldTrim);

  const sbCrownFinial = new THREE.Mesh(
    trackGeo(new THREE.LatheGeometry(finialProfile, 12)),
    sbGoldMat
  );
  sbCrownFinial.scale.setScalar(0.6);
  sbCrownFinial.position.set(0, sbCanopyBaseY + 0.73, 0);
  studyBoardGroup.add(sbCrownFinial);

  // Warm recessed soffit wash bar under the front eave illuminating the glass pavilion
  const sbSoffitLightBar = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(3.84, 0.032, 0.045)),
    sbGoldGlowMat
  );
  sbSoffitLightBar.position.set(0, sbCanopyBaseY - 0.02, 0.48);
  studyBoardGroup.add(sbSoffitLightBar);

  // Twin hanging warm courtyard lanterns under left & right overhanging eaves
  for (const lx of [-2.38, 2.38]) {
    const cord = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 6)),
      sbGoldMat
    );
    cord.position.set(lx, sbCanopyBaseY - 0.14, 0.38);
    const cap = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.06, 0.125, 0.06, 8)),
      sbGoldMat
    );
    cap.position.set(lx, sbCanopyBaseY - 0.27, 0.38);
    const body = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.095, 0.082, 0.24, 8)),
      sbGoldGlowMat
    );
    body.position.set(lx, sbCanopyBaseY - 0.41, 0.38);
    const tail = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.07, 0.03, 0.06, 8)),
      sbGoldMat
    );
    tail.position.set(lx, sbCanopyBaseY - 0.55, 0.38);
    studyBoardGroup.add(cord, cap, body, tail);
  }

  const studyBoardLight = new THREE.PointLight(isPink ? 0xff8dbb : 0xffcf82, 0.58, 13, 1.5);
  studyBoardLight.position.set(0, 3.15, 1.5);
  studyBoardGroup.add(studyBoardLight);
  extraLights.push(studyBoardLight);

  // 9e. Ultra-Sharp 2048 x 1280 Transparent Holographic Crystal Glass CanvasTexture
  const studyBoardCanvas = document.createElement('canvas');
  studyBoardCanvas.width = 2048;
  studyBoardCanvas.height = 1280;
  const studyBoardTex = new THREE.CanvasTexture(studyBoardCanvas);
  studyBoardTex.colorSpace = THREE.SRGBColorSpace;
  studyBoardTex.anisotropy = 16;
  studyBoardTex.generateMipmaps = true;
  studyBoardTex.minFilter = THREE.LinearMipmapLinearFilter;
  studyBoardTex.magFilter = THREE.LinearFilter;
  signTextures.push(studyBoardTex);

  // Translucent double-sided holographic projection glass — real 3D garden shines right through!
  const studyBoardScreenMat = new THREE.MeshStandardMaterial({
    color: isPink ? 0x3b0f26 : 0x051428,
    map: studyBoardTex,
    emissiveMap: studyBoardTex,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.9,
    transparent: true,
    opacity: 0.96,
    side: THREE.DoubleSide,
    depthWrite: false,
    roughness: 0.95,
    metalness: 0.0,
    envMapIntensity: 0.0,
    toneMapped: false,
  });
  materials.push(studyBoardScreenMat);

  const drawRoundedRect = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  };

  const wrapCanvasLines = (
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
    maxLines: number
  ): string[] => {
    const clean = String(text || '').trim();
    if (!clean) return [];
    const lines: string[] = [];
    let current = '';
    for (const ch of clean) {
      const test = current + ch;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = ch;
        if (lines.length >= maxLines - 1) {
          break;
        }
      } else {
        current = test;
      }
    }
    if (lines.length < maxLines && current) {
      lines.push(current);
    }
    const consumedLen = lines.join('').length;
    if (consumedLen < clean.length && lines.length > 0) {
      let last = lines[lines.length - 1];
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
        last = last.slice(0, -1);
      }
      lines[lines.length - 1] = `${last}…`;
    }
    return lines;
  };

  const drawCrispText = (
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    fillStyle: string,
    strokeWidth = 7
  ) => {
    ctx.lineJoin = 'round';
    ctx.lineWidth = strokeWidth;
    ctx.strokeStyle = 'rgba(2, 10, 22, 0.92)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fillStyle;
    ctx.fillText(text, x, y);
  };

  // 牌子变聊天记录：把最近几条对话画在牌面玻璃上（点伴侣开语音时用）
  const drawPlaqueChatCanvas = (messages: Array<{ role: string; text: string }>, companionName: string) => {
    const ctx = studyBoardCanvas.getContext('2d');
    if (!ctx) return;
    const W = studyBoardCanvas.width;
    const H = studyBoardCanvas.height;
    ctx.clearRect(0, 0, W, H);
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, isPink ? 'rgba(72, 18, 44, 0.40)' : 'rgba(5, 22, 42, 0.38)');
    bgGrad.addColorStop(1, isPink ? 'rgba(62, 14, 38, 0.42)' : 'rgba(4, 18, 36, 0.40)');
    drawRoundedRect(ctx, 18, 18, W - 36, H - 36, 44);
    ctx.fillStyle = bgGrad;
    ctx.fill();
    drawRoundedRect(ctx, 26, 26, W - 52, H - 52, 40);
    ctx.strokeStyle = isPink ? 'rgba(255, 190, 220, 0.68)' : 'rgba(186, 230, 253, 0.58)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = '800 64px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    drawCrispText(ctx, `和${companionName || '伙伴'}聊天`, 92, 118, isPink ? '#ffe0ee' : '#fff0c4', 9);
    ctx.strokeStyle = isPink ? 'rgba(255, 168, 206, 0.72)' : 'rgba(248, 223, 160, 0.66)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(92, 196);
    ctx.lineTo(W - 92, 196);
    ctx.stroke();

    const wrapText = (text: string, maxWidth: number): string[] => {
      const lines: string[] = [];
      let line = '';
      for (const ch of text) {
        if (ctx.measureText(line + ch).width > maxWidth && line) {
          lines.push(line);
          line = ch;
        } else line += ch;
      }
      if (line) lines.push(line);
      return lines.slice(0, 3);
    };

    ctx.font = '600 52px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    const recent = messages.slice(-5);
    let y = 268;
    if (recent.length === 0) {
      ctx.textAlign = 'center';
      drawCrispText(ctx, '点牌子上的伙伴，直接说话聊天', W / 2, H / 2, isPink ? '#ffc2de' : '#d8f3ff', 8);
    }
    for (const m of recent) {
      const isUser = m.role === 'user';
      const lines = wrapText(m.text, 1180);
      const bubbleW = Math.min(1260, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 72);
      const bubbleH = lines.length * 72 + 44;
      if (y + bubbleH > H - 60) break;
      const x = isUser ? W - 92 - bubbleW : 92;
      drawRoundedRect(ctx, x, y, bubbleW, bubbleH, 36);
      ctx.fillStyle = isUser ? 'rgba(56, 189, 248, 0.30)' : 'rgba(248, 223, 160, 0.22)';
      ctx.fill();
      ctx.strokeStyle = isUser ? 'rgba(125, 211, 252, 0.65)' : 'rgba(248, 223, 160, 0.55)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.textAlign = 'left';
      lines.forEach((l, i) => {
        drawCrispText(ctx, l, x + 36, y + 58 + i * 72, '#ffffff', 7);
      });
      y += bubbleH + 28;
    }
    studyBoardTex.needsUpdate = true;
  };

  const drawStudyBoardCanvas = (snapshot: DailyStudySnapshot) => {
    const ctx = studyBoardCanvas.getContext('2d');
    if (!ctx) return;
    const W = studyBoardCanvas.width;
    const H = studyBoardCanvas.height;

    // 1. Ultra-transparent optical holographic crystal glass field (real sky & trees stay visible behind it)
    ctx.clearRect(0, 0, W, H);
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, isPink ? 'rgba(72, 18, 44, 0.36)' : 'rgba(5, 22, 42, 0.34)');
    bgGrad.addColorStop(0.5, isPink ? 'rgba(88, 26, 56, 0.26)' : 'rgba(6, 28, 52, 0.24)');
    bgGrad.addColorStop(1, isPink ? 'rgba(62, 14, 38, 0.38)' : 'rgba(4, 18, 36, 0.36)');
    drawRoundedRect(ctx, 18, 18, W - 36, H - 36, 44);
    ctx.fillStyle = bgGrad;
    ctx.fill();

    // Soft optical specular shimmer wash
    const sheenGrad = ctx.createRadialGradient(420, 180, 24, 420, 180, 760);
    sheenGrad.addColorStop(0, isPink ? 'rgba(255, 198, 224, 0.16)' : 'rgba(186, 230, 253, 0.14)');
    sheenGrad.addColorStop(0.55, isPink ? 'rgba(255, 155, 198, 0.10)' : 'rgba(248, 223, 160, 0.08)');
    sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheenGrad;
    ctx.fill();

    // Optical refractive outer rim & subtle holographic corner brackets
    drawRoundedRect(ctx, 26, 26, W - 52, H - 52, 40);
    ctx.strokeStyle = isPink ? 'rgba(255, 190, 220, 0.68)' : 'rgba(186, 230, 253, 0.58)';
    ctx.lineWidth = 4;
    ctx.stroke();

    const bracketLen = 72;
    ctx.strokeStyle = isPink ? 'rgba(255, 155, 198, 0.92)' : 'rgba(248, 223, 160, 0.88)';
    ctx.lineWidth = 6;
    const corners: Array<[number, number, number, number]> = [
      [56, 56, 1, 1],
      [W - 56, 56, -1, 1],
      [56, H - 56, 1, -1],
      [W - 56, H - 56, -1, -1],
    ];
    for (const [cx0, cy0, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx0 + dx * bracketLen, cy0);
      ctx.lineTo(cx0, cy0);
      ctx.lineTo(cx0, cy0 + dy * bracketLen);
      ctx.stroke();
    }

    // 牌子没聊天之前不显示任何字：只保留全息玻璃，聊天记录走点开后的聊天框
    studyBoardTex.needsUpdate = true;
    return;
    // eslint-disable-next-line no-unreachable
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = '800 72px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    drawCrispText(ctx, '每日学习成绩', 92, 132, isPink ? '#ffe0ee' : '#fff0c4', 9);

    ctx.font = '700 48px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif';
    drawCrispText(ctx, '·  AI 实时光影投影', 546, 136, isPink ? '#ffc2de' : '#d8f3ff', 8);

    // Right Date & Realm Title (Unboxed architectural typography)
    const statusText = `${snapshot.dateLabelZh} · ${snapshot.realmTitleZh}`;
    ctx.font = '700 44px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    drawCrispText(ctx, statusText, W - 96, 132, isPink ? '#ffe6f2' : '#fff4d2', 7);

    // Crisp Luminous Hairline Divider
    const divGrad = ctx.createLinearGradient(92, 0, W - 92, 0);
    divGrad.addColorStop(0, isPink ? 'rgba(255, 168, 206, 0.78)' : 'rgba(248, 223, 160, 0.72)');
    divGrad.addColorStop(0.5, isPink ? 'rgba(255, 210, 232, 0.72)' : 'rgba(186, 230, 253, 0.65)');
    divGrad.addColorStop(1, isPink ? 'rgba(255, 168, 206, 0.30)' : 'rgba(248, 223, 160, 0.25)');
    ctx.strokeStyle = divGrad;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(92, 214);
    ctx.lineTo(W - 92, 214);
    ctx.stroke();

    // 3. Left Hero Column: Translucent Engraved Astrolabe Zone
    drawRoundedRect(ctx, 92, 260, 588, 840, 38);
    ctx.fillStyle = isPink ? 'rgba(64, 16, 40, 0.30)' : 'rgba(4, 18, 36, 0.28)';
    ctx.fill();
    ctx.strokeStyle = isPink ? 'rgba(255, 182, 216, 0.42)' : 'rgba(186, 230, 253, 0.36)';
    ctx.lineWidth = 3;
    ctx.stroke();

    const cx = 92 + 294;
    const cy = 544;
    const radius = 192;

    // Outer Engraved Astrolabe Degree Ticks
    for (let t = 0; t < 24; t++) {
      const ang = (t / 24) * Math.PI * 2;
      const rIn = radius + 24;
      const rOut = t % 6 === 0 ? radius + 44 : radius + 34;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * rIn, cy + Math.sin(ang) * rIn);
      ctx.lineTo(cx + Math.cos(ang) * rOut, cy + Math.sin(ang) * rOut);
      ctx.strokeStyle =
        t % 6 === 0
          ? isPink ? 'rgba(255, 224, 238, 0.88)' : 'rgba(255, 240, 196, 0.85)'
          : isPink ? 'rgba(255, 175, 212, 0.45)' : 'rgba(186, 230, 253, 0.42)';
      ctx.lineWidth = t % 6 === 0 ? 4.5 : 2.5;
      ctx.stroke();
    }

    // Background track ring
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 24;
    ctx.stroke();

    // Active progress arc
    const pct = snapshot.score > 0 ? Math.max(0.08, Math.min(1, snapshot.score / 100)) : 0.08;
    const arcGrad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    arcGrad.addColorStop(0, isPink ? '#ffd1e4' : '#fff2c6');
    arcGrad.addColorStop(0.55, isPink ? '#ff99c4' : '#f0c975');
    arcGrad.addColorStop(1, isPink ? '#ff69a8' : '#7dd3fc');
    ctx.beginPath();
    ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
    ctx.strokeStyle = arcGrad;
    ctx.lineWidth = 24;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Giant Crisp Score inside Gauge
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (snapshot.score > 0) {
      ctx.font = '900 164px Georgia, "Songti SC", "PingFang SC", serif';
      drawCrispText(ctx, String(snapshot.score), cx, cy - 16, '#ffffff', 12);
      ctx.font = '800 44px "PingFang SC", "Microsoft YaHei", sans-serif';
      drawCrispText(ctx, `${snapshot.realmTitleZh} · ${snapshot.grade} 级`, cx, cy + 96, isPink ? '#ffd1e4' : '#fff0c4', 8);
    } else {
      ctx.font = '900 96px "PingFang SC", "Microsoft YaHei", sans-serif';
      drawCrispText(ctx, snapshot.realmTitleZh, cx, cy - 14, isPink ? '#ffe2f0' : '#fff6d8', 10);
      ctx.font = '700 40px "PingFang SC", "Microsoft YaHei", sans-serif';
      drawCrispText(ctx, '静候今日第一卷', cx, cy + 78, isPink ? '#ffc2de' : '#e2f2ff', 7);
    }

    // Four Ceremonial Knowledge Lamps inside Left Hero Zone
    const lampLabels = snapshot.lamps || [];
    const lampY = 918;
    const lampStartX = 166;
    const lampStepX = 146;
    lampLabels.slice(0, 4).forEach((lamp, i) => {
      const lx = lampStartX + i * lampStepX;
      ctx.save();
      ctx.translate(lx, lampY);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = lamp.lit ? (isPink ? '#ff9ec6' : '#fde39a') : 'rgba(255, 255, 255, 0.16)';
      ctx.strokeStyle = lamp.lit ? '#ffffff' : isPink ? 'rgba(255, 190, 220, 0.5)' : 'rgba(186, 230, 253, 0.45)';
      ctx.lineWidth = 3;
      ctx.fillRect(-16, -16, 32, 32);
      ctx.strokeRect(-16, -16, 32, 32);
      ctx.restore();

      ctx.font = '700 34px "PingFang SC", "Microsoft YaHei", sans-serif';
      drawCrispText(ctx, lamp.labelZh, lx, lampY + 62, lamp.lit ? (isPink ? '#ffd1e4' : '#fff0c4') : '#e2e8f0', 6);
    });

    ctx.font = '700 34px "PingFang SC", "Microsoft YaHei", sans-serif';
    drawCrispText(
      ctx,
      `知识四灯已点亮 ${snapshot.litLampCount} / 4`,
      cx,
      1048,
      isPink ? '#ffd6e8' : '#e0f2fe',
      6
    );

    // 4. Right Top Row: 3 Translucent Crystal Metric Zones
    const metrics = [
      { label: '今日阅读', value: String(snapshot.pagesRead), unit: '页' },
      { label: '在读书籍', value: String(snapshot.bookCount), unit: '本' },
      { label: '今日总结', value: String(snapshot.summaryCount), unit: '篇' },
    ];
    const tileStartX = 724;
    const tileGap = 32;
    const tileW = Math.floor((W - 92 - tileStartX - tileGap * 2) / 3);
    const tileY = 260;
    const tileH = 268;

    metrics.forEach((m, idx) => {
      const tx = tileStartX + idx * (tileW + tileGap);
      drawRoundedRect(ctx, tx, tileY, tileW, tileH, 34);
      ctx.fillStyle = isPink ? 'rgba(64, 16, 40, 0.28)' : 'rgba(4, 18, 36, 0.26)';
      ctx.fill();
      ctx.strokeStyle = isPink ? 'rgba(255, 182, 216, 0.42)' : 'rgba(186, 230, 253, 0.36)';
      ctx.lineWidth = 2.8;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.font = '700 42px "PingFang SC", "Microsoft YaHei", sans-serif';
      drawCrispText(ctx, m.label, tx + 38, tileY + 68, isPink ? '#ffd1e4' : '#d8f3ff', 7);

      ctx.font = '900 108px Georgia, "Songti SC", "PingFang SC", serif';
      drawCrispText(ctx, m.value, tx + 38, tileY + 182, '#ffffff', 10);
      const valW = ctx.measureText(m.value).width;
      ctx.font = '800 44px "PingFang SC", "Microsoft YaHei", sans-serif';
      drawCrispText(ctx, m.unit, tx + 52 + valW, tileY + 200, isPink ? '#ff9ec6' : '#fff0c4', 7);
    });

    // 5. Right Bottom Zone: Translucent Today's Book Summary Display
    const sumX = tileStartX;
    const sumY = 564;
    const sumW = W - 92 - sumX;
    const sumH = 536;

    drawRoundedRect(ctx, sumX, sumY, sumW, sumH, 38);
    ctx.fillStyle = isPink ? 'rgba(64, 16, 40, 0.30)' : 'rgba(4, 18, 36, 0.28)';
    ctx.fill();
    ctx.strokeStyle = isPink ? 'rgba(255, 162, 204, 0.54)' : 'rgba(248, 223, 160, 0.48)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.font = '800 46px "PingFang SC", "Microsoft YaHei", sans-serif';
    drawCrispText(ctx, '今日书籍智能总结', sumX + 46, sumY + 74, isPink ? '#ffd1e4' : '#fff0c4', 8);

    if (snapshot.latestBookRange) {
      ctx.textAlign = 'right';
      ctx.font = '700 40px "PingFang SC", "Microsoft YaHei", sans-serif';
      drawCrispText(ctx, snapshot.latestBookRange, sumX + sumW - 46, sumY + 74, isPink ? '#ffc2de' : '#bae6fd', 7);
    }

    ctx.textAlign = 'left';
    if (snapshot.latestBookTitle) {
      ctx.font = '800 62px "PingFang SC", "Songti SC", "Microsoft YaHei", serif';
      const titleLines = wrapCanvasLines(ctx, `《${snapshot.latestBookTitle}》`, sumW - 92, 1);
      drawCrispText(ctx, titleLines[0] || snapshot.latestBookTitle, sumX + 46, sumY + 178, '#ffffff', 9);

      const summaryBody =
        snapshot.latestSummaryText ||
        '已记录今日阅读进度，点击即可在眼前展开全透明学习成就投影并语音朗读。';
      ctx.font = '600 46px "PingFang SC", "Microsoft YaHei", sans-serif';
      const bodyLines = wrapCanvasLines(ctx, summaryBody, sumW - 92, 3);
      bodyLines.forEach((line, i) => {
        drawCrispText(ctx, line, sumX + 46, sumY + 286 + i * 74, '#f8fafc', 7);
      });
    } else {
      ctx.font = '800 58px "PingFang SC", "Microsoft YaHei", sans-serif';
      drawCrispText(ctx, '静候今日第一卷书香', sumX + 46, sumY + 190, '#ffffff', 9);

      ctx.font = '600 46px "PingFang SC", "Microsoft YaHei", sans-serif';
      const idleLines = wrapCanvasLines(
        ctx,
        '进入左侧「燃灯同学的书库」阅读任意书籍，退出后自动点亮成绩与今日书籍总结。',
        sumW - 92,
        3
      );
      idleLines.forEach((line, i) => {
        drawCrispText(ctx, line, sumX + 46, sumY + 296 + i * 74, '#f1f5f9', 7);
      });
    }

    // 6. Crisp Interactive Footer Callout
    ctx.textAlign = 'center';
    ctx.font = '700 40px "PingFang SC", "Microsoft YaHei", sans-serif';
    drawCrispText(ctx, '轻触即刻唤出透明全息学习成绩', W * 0.5, H - 88, isPink ? '#ffd1e4' : '#fff0c4', 7);

    studyBoardTex.needsUpdate = true;
  };

  // Paint initial live snapshot right away
  drawStudyBoardCanvas(getLocalDailyStudySnapshot());

  const sbScreenMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(sbBoardW - 0.04, sbBoardH - 0.04)),
    studyBoardScreenMat
  );
  sbScreenMesh.position.set(0, 0, 0.008);
  sbDisplayTiltGroup.add(sbScreenMesh);

  group.add(studyBoardGroup);

  // 10. All-Pink Architectural Romantic Flourishes for 00002 (Sakura Flower Planters + Warm Rose Hanging Lanterns)
  if (isPink) {
    const planterBoxGeo = trackGeo(new THREE.BoxGeometry(0.92, 0.22, 0.34));
    const flowerClusterGeo = trackGeo(new THREE.SphereGeometry(0.11, 8, 6));
    const lanternGlobeGeo = trackGeo(new THREE.SphereGeometry(0.11, 10, 8));
    const cordGeo = trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 6));
    const sakuraFlowerMats = [0xff8dbb, 0xffb3d1, 0xffe4f0, 0xf472b6].map((hex) =>
      trackMat(
        new THREE.MeshStandardMaterial({
          color: hex,
          emissive: new THREE.Color(hex),
          emissiveIntensity: 0.12,
          roughness: 0.6,
        })
      )
    );

    const addSakuraPlanter = (parent: THREE.Object3D, x: number, y: number, z: number, rotY = 0) => {
      const box = new THREE.Mesh(planterBoxGeo, rosewoodMat);
      box.position.set(x, y, z);
      box.rotation.y = rotY;
      box.castShadow = quality.enableShadows;
      parent.add(box);
      for (let i = 0; i < 4; i++) {
        const blossom = new THREE.Mesh(flowerClusterGeo, sakuraFlowerMats[i % sakuraFlowerMats.length]);
        const ox = (i - 1.5) * 0.2;
        const oz = (i % 2 === 0 ? 1 : -1) * 0.04;
        blossom.position.set(
          x + Math.cos(rotY) * ox - Math.sin(rotY) * oz,
          y + 0.14,
          z + Math.sin(rotY) * ox + Math.cos(rotY) * oz
        );
        parent.add(blossom);
      }
    };

    const addPinkHangingLantern = (parent: THREE.Object3D, x: number, y: number, z: number) => {
      const cord = new THREE.Mesh(cordGeo, bronzeMat);
      cord.position.set(x, y + 0.12, z);
      const cap = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.06, 0.12, 0.05, 8)), rosewoodMat);
      cap.position.set(x, y, z);
      const globe = new THREE.Mesh(lanternGlobeGeo, lanternGlassMat);
      globe.position.set(x, y - 0.11, z);
      parent.add(cord, cap, globe);
    };

    // Library Cottage veranda sakura boxes & twin pink porch lanterns
    addSakuraPlanter(restHouseGroup, -1.16, 0.42, 1.88);
    addSakuraPlanter(restHouseGroup, 1.16, 0.42, 1.88);
    addPinkHangingLantern(restHouseGroup, -0.84, 2.1, 1.66);

    // Language Hall front veranda planters & porch lanterns
    addSakuraPlanter(langHouseGroup, -1.25, 0.44, 1.72);
    addSakuraPlanter(langHouseGroup, 1.25, 0.44, 1.72);
    addPinkHangingLantern(langHouseGroup, -1.18, 2.38, 1.56);
    addPinkHangingLantern(langHouseGroup, 1.18, 2.38, 1.56);

    // Comm Pavilion deck sakura floral accents
    addSakuraPlanter(phoneBoothGroup, -1.32, 0.3, 0.95, 0.3);
    addSakuraPlanter(phoneBoothGroup, 1.32, 0.3, 0.95, -0.3);
  }

  const portals: ArchitecturePortal[] = [
    {
      id: 'library',
      labelZh: '燃灯同学的书库',
      labelEn: "Randeng's Library",
      labelAr: 'مكتبة راندنغ',
      group: libraryPortalGroup,
      signMat: librarySign.faceMat,
      worldPos: REST_HOUSE_WORLD_POS.clone(),
    },
    {
      id: 'arabic-learning',
      labelZh: '语言中心',
      labelEn: 'Language Center',
      labelAr: 'مركز اللغات',
      group: languagePortalGroup,
      signMat: languageSign.faceMat,
      worldPos: LANGUAGE_HOUSE_WORLD_POS.clone(),
    },
    {
      id: 'chat',
      labelZh: '通讯',
      labelEn: 'Telephone',
      labelAr: 'الهاتف',
      group: phonePortalGroup,
      signMat: phoneSign.faceMat,
      worldPos: PHONE_BOOTH_WORLD_POS.clone(),
    },
    {
      id: 'study-board',
      labelZh: '每日学习成绩',
      labelEn: 'Daily Study Score',
      labelAr: 'إنجاز اليوم',
      group: studyBoardGroup,
      signMat: studyBoardScreenMat,
      worldPos: STUDY_BOARD_WORLD_POS.clone(),
    },
  ];

  return {
    group,
    pavilionGroup: pav,
    restHouseGroup,
    portals,
    lanternLight,
    lanternGlassMat,
    restHouseLight,
    restWindowMat,
    extraLights,
    extraWindowMats,
    aiCrownGroup,
    wettableMaterials,
    updateStudyBoard: drawStudyBoardCanvas,
    updatePlaqueChat: drawPlaqueChatCanvas,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      signTextures.forEach((t) => t.dispose());
    },
  };
}
