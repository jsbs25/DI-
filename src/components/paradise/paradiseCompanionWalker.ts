import * as THREE from 'three';
import { uiStateManager, type SpiritState } from '../../agent/uiStateManager.ts';
import type { ParadiseQualityProfile } from './paradiseQuality.ts';
import { BRIDGE_CONFIG, terrainHeightAt } from './paradiseTerrain.ts';
import type { ParadiseSpiritHandle } from './paradiseSpirit.ts';

export type CompanionWalkerEditionId = 'xiaoxiao' | 'chengcheng';

interface WalkNode {
  x: number;
  z: number;
  idleBias?: number;
}

/**
 * Connected dry-land & arched-bridge garden promenade graph.
 * Paths skirt the lake and cross the central stream strictly over BRIDGE_CONFIG.
 */
const WALK_NODES: ReadonlyArray<WalkNode> = [
  { x: 0.0, z: 13.4, idleBias: 0.9 },                                                               // 0: South axial entrance
  { x: 0.0, z: 11.4, idleBias: 1.0 },                                                               // 1: Study board courtyard plaza
  { x: -5.4, z: 8.3, idleBias: 0.8 },                                                               // 2: West blossom spur (Comm Pavilion)
  { x: -8.5, z: 0.2, idleBias: 0.9 },                                                               // 3: SW lakeside flower bank
  { x: -6.8, z: -3.2, idleBias: 0.85 },                                                             // 4: West shoreline cherry walk
  {
    x: BRIDGE_CONFIG.bankAX - BRIDGE_CONFIG.axisX * 0.45,
    z: BRIDGE_CONFIG.bankAZ - BRIDGE_CONFIG.axisZ * 0.45,
  },                                                                                                // 5: Bridge SW landing
  { x: BRIDGE_CONFIG.centerX, z: BRIDGE_CONFIG.centerZ, idleBias: 0.5 },                           // 6: Arched bridge crest
  {
    x: BRIDGE_CONFIG.bankBX + BRIDGE_CONFIG.axisX * 0.45,
    z: BRIDGE_CONFIG.bankBZ + BRIDGE_CONFIG.axisZ * 0.45,
  },                                                                                                // 7: Bridge NE landing
  { x: 0.0, z: -10.2, idleBias: 1.0 },                                                              // 8: North Lakeside Library terrace
  { x: 7.4, z: -11.2, idleBias: 0.85 },                                                             // 9: NE lakeside sakura meadow
  { x: 5.4, z: 8.3, idleBias: 0.85 },                                                               // 10: East blossom spur (Language Center)
];

const WALK_EDGES: ReadonlyArray<ReadonlyArray<number>> = [
  [1, 2, 10], // 0: South courtyard
  [0, 2, 10], // 1: Talk spot
  [0, 1, 3],  // 2: West walk
  [2, 4, 5],  // 3: SW shore
  [3, 5],     // 4: West cherry shore
  [3, 4, 6],  // 5: Bridge SW landing
  [5, 7],     // 6: Bridge crest
  [6, 8, 9],  // 7: Bridge NE landing
  [7, 9],     // 8: North Library terrace
  [7, 8],     // 9: NE sakura meadow
  [0, 1],     // 10: Language walk
];

const ROAM_TARGETS = [0, 1, 2, 3, 4, 6, 8, 9, 10];
const TALK_NODE_IDX = 1;
const REST_NODE_IDX = 8;

/**
 * Evaluates exact walkable ground OR arched bridge deck height at (x, z).
 */
export function walkableFloorYWithBridge(x: number, z: number): number {
  const ground = Math.max(0.2, terrainHeightAt(x, z));

  const dx = x - BRIDGE_CONFIG.centerX;
  const dz = z - BRIDGE_CONFIG.centerZ;
  const localZ = dx * BRIDGE_CONFIG.axisX + dz * BRIDGE_CONFIG.axisZ;
  const localX = dx * BRIDGE_CONFIG.axisZ - dz * BRIDGE_CONFIG.axisX;

  const halfSpan = BRIDGE_CONFIG.span * 0.5;
  if (Math.abs(localX) < 1.12 && Math.abs(localZ) <= halfSpan + 1.45) {
    const tClamped = Math.max(-0.5, Math.min(0.5, localZ / BRIDGE_CONFIG.span));
    const archY = BRIDGE_CONFIG.deckBaseY + Math.cos(tClamped * Math.PI) * BRIDGE_CONFIG.archRise + 0.045;
    if (Math.abs(localZ) <= halfSpan) {
      return Math.max(ground, archY);
    }
    const ramp = 1 - Math.min(1, (Math.abs(localZ) - halfSpan) / 1.45);
    return THREE.MathUtils.lerp(ground, Math.max(ground, archY), ramp * ramp);
  }

  return ground;
}

function bfsNextHop(fromIdx: number, goalIdx: number): number {
  if (fromIdx === goalIdx) return goalIdx;
  const queue: number[] = [fromIdx];
  const parent = new Map<number, number>();
  parent.set(fromIdx, -1);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === goalIdx) break;
    for (const nxt of WALK_EDGES[cur] || []) {
      if (!parent.has(nxt)) {
        parent.set(nxt, cur);
        queue.push(nxt);
      }
    }
  }

  if (!parent.has(goalIdx)) return goalIdx;
  let step = goalIdx;
  while (parent.get(step) !== fromIdx && parent.get(step) !== -1) {
    step = parent.get(step)!;
  }
  return step;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function createSoftShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 58);
  grad.addColorStop(0.0, 'rgba(14, 18, 24, 0.42)');
  grad.addColorStop(0.58, 'rgba(14, 18, 24, 0.16)');
  grad.addColorStop(1.0, 'rgba(14, 18, 24, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMusicNoteTexture(symbol: string, fillColor: string, glowColor: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 18;
  ctx.fillStyle = fillColor;
  ctx.font = 'bold 76px "SF Pro Display", "Segoe UI Symbol", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(symbol, 64, 68);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createParadiseCompanionWalker(
  quality: ParadiseQualityProfile,
  editionId: CompanionWalkerEditionId
): ParadiseSpiritHandle {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const isXiaoxiao = editionId === 'xiaoxiao';
  const group = new THREE.Group();
  group.name = `paradise_companion_${editionId}`;

  // Soft projected ground contact shadow beneath shoes
  const shadowTex = track(createSoftShadowTexture());
  const shadowMat = track(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const shadowDisc = new THREE.Mesh(track(new THREE.CircleGeometry(0.36, 24)), shadowMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.022;
  group.add(shadowDisc);

  // Character yaw pivot (local +Z faces walking direction)
  const charPivot = new THREE.Group();
  group.add(charPivot);

  // Materials calibrated for outdoor daylight & warm twilight skin/cloth readability
  const mat = (opts: THREE.MeshStandardMaterialParameters) =>
    track(
      new THREE.MeshStandardMaterial({
        roughness: 0.62,
        metalness: 0.04,
        ...opts,
      })
    );

  const skinMat = mat({ color: '#ffdfc9', roughness: 0.56 });
  const blushMat = mat({ color: '#f9a8b8', roughness: 0.72, emissive: '#ff8da8', emissiveIntensity: 0.14 });
  const eyeWhiteMat = mat({ color: '#ffffff', roughness: 0.25, emissive: '#ffffff', emissiveIntensity: 0.1 });
  const irisMat = mat({ color: isXiaoxiao ? '#3b2416' : '#241b16', roughness: 0.22 });
  const mouthMat = mat({ color: '#d95b72', roughness: 0.48 });
  const sneakerWhiteMat = mat({ color: '#f8fafc', roughness: 0.45 });
  const sneakerSoleMat = mat({ color: '#e2e8f0', roughness: 0.7 });
  const sneakerAccentMat = mat({
    color: isXiaoxiao ? '#C4B998' : '#8A8172',
    roughness: 0.5,
  });

  // Outfit materials
  const hoodieMat = mat({
    color: isXiaoxiao ? '#f4c55b' : '#fb923c',
    roughness: 0.74,
  });
  const sleeveMat = mat({
    color: isXiaoxiao ? '#eab648' : '#f97316',
    roughness: 0.74,
  });
  const trouserMat = mat({
    color: isXiaoxiao ? '#c4b5fd' : '#8A8172',
    roughness: 0.78,
  });
  const headscarfMat = mat({ color: '#e8c484', roughness: 0.68 });
  const headscarfTrimMat = mat({ color: '#d4a65a', roughness: 0.58 });
  const goldPinMat = mat({ color: '#fde68a', metalness: 0.65, roughness: 0.25, emissive: '#f59e0b', emissiveIntensity: 0.28 });
  const capNavyMat = mat({ color: '#1e3a5f', roughness: 0.7 });
  const capYellowMat = mat({ color: '#facc15', roughness: 0.58 });
  const hairBrownMat = mat({ color: '#3b2314', roughness: 0.78 });

  // Dimensions tuned so flat sneaker bottoms kiss y = 0 when pelvis is at legLen
  const legLen = 0.56;
  const thighLen = 0.27;
  const shinLen = 0.25;

  const pelvisGroup = new THREE.Group();
  pelvisGroup.position.set(0, legLen, 0);
  charPivot.add(pelvisGroup);

  // Pelvis / Shorts block
  const pelvisMesh = new THREE.Mesh(
    track(new THREE.CapsuleGeometry(isXiaoxiao ? 0.135 : 0.155, 0.08, 6, 12)),
    trouserMat
  );
  pelvisMesh.scale.set(1.12, 0.85, 0.92);
  pelvisMesh.position.set(0, 0.02, 0);
  pelvisMesh.castShadow = quality.enableShadows;
  pelvisGroup.add(pelvisMesh);

  // === Spine & Torso ===
  const spinePivot = new THREE.Group();
  spinePivot.position.set(0, 0.08, 0);
  pelvisGroup.add(spinePivot);

  const torsoW = isXiaoxiao ? 0.145 : 0.165;
  const torsoMesh = new THREE.Mesh(
    track(new THREE.CapsuleGeometry(torsoW, 0.2, 6, 14)),
    isXiaoxiao ? hoodieMat : trouserMat
  );
  torsoMesh.scale.set(1.08, 1.0, 0.88);
  torsoMesh.position.set(0, 0.19, 0);
  torsoMesh.castShadow = quality.enableShadows;
  spinePivot.add(torsoMesh);

  if (isXiaoxiao) {
    // Soft hoodie kangaroo pocket & star charm
    const pocket = new THREE.Mesh(track(new THREE.BoxGeometry(0.18, 0.11, 0.05)), sleeveMat);
    pocket.position.set(0, 0.12, torsoW * 0.84);
    spinePivot.add(pocket);

    const starCharm = new THREE.Mesh(track(new THREE.OctahedronGeometry(0.036, 0)), goldPinMat);
    starCharm.position.set(0.065, 0.27, torsoW * 0.92);
    starCharm.scale.set(1, 1, 0.45);
    spinePivot.add(starCharm);

    // Scarf drape around shoulders
    const drape = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.16, 0.21, 0.16, 14, 1, false)),
      headscarfMat
    );
    drape.scale.set(1.04, 1.0, 0.88);
    drape.position.set(0, 0.34, -0.01);
    spinePivot.add(drape);
  } else {
    // Chengcheng orange hoodie chest under denim overall straps + brass buttons
    const chestHoodie = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.24, 0.14, 0.23)),
      hoodieMat
    );
    chestHoodie.position.set(0, 0.29, 0.0);
    spinePivot.add(chestHoodie);

    const bib = new THREE.Mesh(track(new THREE.BoxGeometry(0.18, 0.15, 0.055)), trouserMat);
    bib.position.set(0, 0.22, 0.125);
    spinePivot.add(bib);

    const bibPocket = new THREE.Mesh(track(new THREE.BoxGeometry(0.11, 0.08, 0.025)), capNavyMat);
    bibPocket.position.set(0, 0.2, 0.152);
    spinePivot.add(bibPocket);

    for (const sx of [-0.072, 0.072]) {
      const strap = new THREE.Mesh(track(new THREE.BoxGeometry(0.038, 0.16, 0.22)), trouserMat);
      strap.position.set(sx, 0.3, 0.01);
      spinePivot.add(strap);

      const btn = new THREE.Mesh(track(new THREE.CylinderGeometry(0.018, 0.018, 0.02, 8)), goldPinMat);
      btn.rotation.x = Math.PI / 2;
      btn.position.set(sx, 0.275, 0.152);
      spinePivot.add(btn);
    }
  }

  // === Head & Facial Rig ===
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.41, 0);
  spinePivot.add(headPivot);

  const neck = new THREE.Mesh(track(new THREE.CylinderGeometry(0.052, 0.06, 0.07, 10)), skinMat);
  neck.position.set(0, 0.01, 0);
  headPivot.add(neck);

  const headRadius = 0.205;
  const headSphere = new THREE.Mesh(track(new THREE.SphereGeometry(headRadius, 20, 16)), skinMat);
  headSphere.position.set(0, 0.18, 0);
  headSphere.scale.set(1.04, 0.96, 0.98);
  headSphere.castShadow = quality.enableShadows;
  headPivot.add(headSphere);

  // Expressive anime eyes + catchlights + blinking eyelids + rosy cheeks + mouth
  const eyelids: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const eyeSclera = new THREE.Mesh(track(new THREE.SphereGeometry(0.044, 12, 10)), eyeWhiteMat);
    eyeSclera.scale.set(0.85, 1.12, 0.5);
    eyeSclera.position.set(side * 0.074, 0.185, 0.178);
    headPivot.add(eyeSclera);

    const iris = new THREE.Mesh(track(new THREE.SphereGeometry(0.032, 12, 10)), irisMat);
    iris.scale.set(0.88, 1.08, 0.55);
    iris.position.set(side * 0.072, 0.184, 0.189);
    headPivot.add(iris);

    const catchlight = new THREE.Mesh(track(new THREE.SphereGeometry(0.011, 8, 8)), eyeWhiteMat);
    catchlight.position.set(side * 0.072 + 0.012, 0.198, 0.205);
    headPivot.add(catchlight);

    const eyelid = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.084, 0.014, 0.024)),
      skinMat
    );
    eyelid.position.set(side * 0.074, 0.228, 0.194);
    eyelid.visible = false;
    headPivot.add(eyelid);
    eyelids.push(eyelid);

    const cheek = new THREE.Mesh(track(new THREE.CircleGeometry(0.032, 12)), blushMat);
    cheek.position.set(side * 0.112, 0.135, 0.175);
    cheek.rotation.y = side * 0.42;
    headPivot.add(cheek);
  }

  const mouthMesh = new THREE.Mesh(
    track(new THREE.CapsuleGeometry(0.012, 0.024, 4, 8)),
    mouthMat
  );
  mouthMesh.rotation.z = Math.PI / 2;
  mouthMesh.position.set(0, 0.112, 0.186);
  headPivot.add(mouthMesh);

  if (isXiaoxiao) {
    // Sandy-gold hijab wrapping crown, sides & back while leaving her smiling face clear
    const hijabShell = new THREE.Mesh(
      track(new THREE.SphereGeometry(headRadius * 1.1, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.72)),
      headscarfMat
    );
    hijabShell.position.set(0, 0.19, -0.025);
    hijabShell.rotation.x = -0.34;
    hijabShell.castShadow = quality.enableShadows;
    headPivot.add(hijabShell);

    const browBand = new THREE.Mesh(
      track(new THREE.TorusGeometry(headRadius * 0.99, 0.032, 10, 22, Math.PI * 1.25)),
      headscarfTrimMat
    );
    browBand.position.set(0, 0.185, 0.02);
    browBand.rotation.z = -Math.PI * 0.125;
    browBand.rotation.y = Math.PI * 0.0;
    browBand.rotation.x = -0.22;
    headPivot.add(browBand);

    // Golden crescent moon ornament pinned neatly on temple
    const crescentPin = new THREE.Mesh(
      track(new THREE.TorusGeometry(0.032, 0.008, 6, 14, Math.PI * 1.35)),
      goldPinMat
    );
    crescentPin.position.set(0.145, 0.285, 0.115);
    crescentPin.rotation.y = 0.75;
    crescentPin.rotation.z = 0.65;
    headPivot.add(crescentPin);
  } else {
    // Hair tufts & playful reversed baseball cap for Chengcheng
    const hairBack = new THREE.Mesh(
      track(new THREE.SphereGeometry(headRadius * 1.03, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56)),
      hairBrownMat
    );
    hairBack.position.set(0, 0.195, -0.018);
    hairBack.rotation.x = -0.3;
    headPivot.add(hairBack);

    for (const bx of [-0.075, 0, 0.075]) {
      const tuft = new THREE.Mesh(track(new THREE.ConeGeometry(0.032, 0.072, 6)), hairBrownMat);
      tuft.position.set(bx, 0.275, 0.168);
      tuft.rotation.x = 0.95;
      headPivot.add(tuft);
    }

    const capCrown = new THREE.Mesh(
      track(new THREE.SphereGeometry(headRadius * 1.07, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52)),
      capNavyMat
    );
    capCrown.position.set(0, 0.215, -0.01);
    capCrown.castShadow = quality.enableShadows;
    headPivot.add(capCrown);

    // Reversed yellow brim pointing backward (-Z)
    const capBrim = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.14, 0.155, 0.022, 16, 1, false, -Math.PI * 0.45, Math.PI * 0.9)),
      capYellowMat
    );
    capBrim.position.set(0, 0.245, -0.155);
    capBrim.rotation.x = 0.22;
    capBrim.rotation.y = Math.PI;
    headPivot.add(capBrim);

    const capButton = new THREE.Mesh(track(new THREE.SphereGeometry(0.024, 8, 8)), capYellowMat);
    capButton.position.set(0, 0.435, -0.01);
    headPivot.add(capButton);
  }

  // === Articulated Arms (Shoulder -> Elbow -> Hand) ===
  const createArm = (side: -1 | 1) => {
    const shoulderPivot = new THREE.Group();
    shoulderPivot.position.set(side * (torsoW + 0.045), 0.31, 0);
    spinePivot.add(shoulderPivot);

    const upperArm = new THREE.Mesh(
      track(new THREE.CapsuleGeometry(0.044, 0.14, 5, 10)),
      sleeveMat
    );
    upperArm.position.set(0, -0.09, 0);
    upperArm.castShadow = quality.enableShadows;
    shoulderPivot.add(upperArm);

    const elbowPivot = new THREE.Group();
    elbowPivot.position.set(0, -0.18, 0);
    shoulderPivot.add(elbowPivot);

    const forearm = new THREE.Mesh(
      track(new THREE.CapsuleGeometry(0.039, 0.12, 5, 10)),
      isXiaoxiao ? hoodieMat : sleeveMat
    );
    forearm.position.set(0, -0.075, 0);
    forearm.castShadow = quality.enableShadows;
    elbowPivot.add(forearm);

    const hand = new THREE.Mesh(track(new THREE.SphereGeometry(0.044, 10, 10)), skinMat);
    hand.position.set(0, -0.16, 0.01);
    elbowPivot.add(hand);

    return { shoulderPivot, elbowPivot };
  };

  const leftArm = createArm(-1);
  const rightArm = createArm(1);

  // === Articulated Legs (Hip -> Knee -> Ankle -> Sneaker) ===
  const createLeg = (side: -1 | 1) => {
    const hipX = side * (isXiaoxiao ? 0.075 : 0.088);
    const hipPivot = new THREE.Group();
    hipPivot.position.set(hipX, -0.01, 0);
    pelvisGroup.add(hipPivot);

    const thigh = new THREE.Mesh(
      track(new THREE.CapsuleGeometry(0.058, thighLen - 0.06, 5, 10)),
      trouserMat
    );
    thigh.position.set(0, -thighLen * 0.5, 0);
    thigh.castShadow = quality.enableShadows;
    hipPivot.add(thigh);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -thighLen, 0);
    hipPivot.add(kneePivot);

    const shin = new THREE.Mesh(
      track(new THREE.CapsuleGeometry(0.052, shinLen - 0.06, 5, 10)),
      trouserMat
    );
    shin.position.set(0, -shinLen * 0.5, 0);
    shin.castShadow = quality.enableShadows;
    kneePivot.add(shin);

    const anklePivot = new THREE.Group();
    anklePivot.position.set(0, -shinLen, 0);
    kneePivot.add(anklePivot);

    // Crisp sneaker seated so sole bottom rests at anklePivot local y = -0.045
    const sole = new THREE.Mesh(track(new THREE.BoxGeometry(0.105, 0.028, 0.185)), sneakerSoleMat);
    sole.position.set(0, -0.025, 0.032);
    sole.castShadow = quality.enableShadows;
    anklePivot.add(sole);

    const shoeUpper = new THREE.Mesh(
      track(new THREE.CapsuleGeometry(0.048, 0.08, 5, 10)),
      sneakerWhiteMat
    );
    shoeUpper.rotation.x = Math.PI / 2;
    shoeUpper.scale.set(1.02, 1.0, 0.86);
    shoeUpper.position.set(0, 0.005, 0.032);
    shoeUpper.castShadow = quality.enableShadows;
    anklePivot.add(shoeUpper);

    const shoeTrim = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.108, 0.016, 0.1)),
      sneakerAccentMat
    );
    shoeTrim.position.set(0, 0.006, 0.004);
    anklePivot.add(shoeTrim);

    return { hipPivot, kneePivot, anklePivot };
  };

  const leftLeg = createLeg(-1);
  const rightLeg = createLeg(1);

  // Floating 3D musical note sprites above head when music plays
  const noteDefs = [
    { symbol: '♪', color: '#fff3c4', glow: 'rgba(255, 224, 130, 0.85)', phase: 0.0, radius: 0.26 },
    { symbol: '♫', color: '#ffd6e8', glow: 'rgba(255, 150, 200, 0.85)', phase: 1.55, radius: 0.32 },
    { symbol: '♩', color: '#d8f3ff', glow: 'rgba(130, 222, 255, 0.85)', phase: 3.1, radius: 0.24 },
    { symbol: '♬', color: '#d6f8e5', glow: 'rgba(120, 232, 180, 0.85)', phase: 4.65, radius: 0.3 },
  ];
  const musicNoteGroup = new THREE.Group();
  musicNoteGroup.visible = false;
  group.add(musicNoteGroup);
  const musicNotes = noteDefs.map((def) => {
    const tex = track(createMusicNoteTexture(def.symbol, def.color, def.glow));
    const matNote = track(
      new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    const sprite = new THREE.Sprite(matNote);
    sprite.scale.set(0.28, 0.28, 1);
    musicNoteGroup.add(sprite);
    return { sprite, mat: matNote, phase: def.phase, radius: def.radius };
  });

  // Subtle warm companion PointLight for evening garden strolls
  const companionGlow = new THREE.PointLight(isXiaoxiao ? '#fde68a' : '#ffb8d4', 0.12, 4.5, 1.8);
  companionGlow.position.set(0, 1.05, 0.25);
  group.add(companionGlow);

  // Generous invisible click sphere centered on companion body
  const hitTarget = new THREE.Mesh(
    track(new THREE.SphereGeometry(0.74, 12, 10)),
    track(new THREE.MeshBasicMaterial({ visible: false }))
  );
  hitTarget.position.set(0, 0.72, 0);
  hitTarget.name = 'paradise_spirit_hit';
  group.add(hitTarget);

  // === Coordinated Walking & Garden Exploration State ===
  let currentNodeIdx = TALK_NODE_IDX;
  let finalGoalIdx = 3; // start immediately by setting off on a leisurely garden stroll!
  let nextHopIdx = bfsNextHop(currentNodeIdx, finalGoalIdx);
  let pauseTimer = 0.4;
  let currentYaw = 0;
  let walkBlend = 0;
  let gaitPhase = 0;
  let greetingWaveTimer = 1.6;
  let blinkTimer = 2.8;
  let isBlinking = false;
  let blinkCloseTimer = 0;
  let prevTargetState: SpiritState = 'idle_explore';

  const startNode = WALK_NODES[TALK_NODE_IDX];
  const spiritPos = new THREE.Vector3(
    startNode.x,
    walkableFloorYWithBridge(startNode.x, startNode.z),
    startNode.z
  );
  group.position.copy(spiritPos);

  const velocity = new THREE.Vector3();

  const handle: ParadiseSpiritHandle = {
    group,
    hitTarget,
    spiritPos,
    pavilionSwirlIntensity: 0,

    getHeadWorldPosition(out: THREE.Vector3): THREE.Vector3 {
      return out.set(spiritPos.x, spiritPos.y + 1.46, spiritPos.z);
    },

    update(elapsed, dt, targetState, cameraPos, nightFactor, _rainIntensity) {
      const safeDt = Math.min(0.05, Math.max(0.001, dt));
      let nextState: SpiritState = targetState;

      if (
        (targetState === 'woken_approaching' || targetState === 'presenting_result') &&
        prevTargetState !== targetState
      ) {
        greetingWaveTimer = 1.7;
      }
      prevTargetState = targetState;

      const snap = uiStateManager.getSnapshot();
      const isSpeaking = Boolean(snap.spiritBubble?.speaking || snap.liveVoicePhase === 'speaking');
      const isThinking = targetState === 'working_in_pavilion' || snap.liveVoicePhase === 'thinking';
      const isLiveActive = Boolean(snap.liveVoiceActive || snap.voiceListening);
      const isMusicDancing = Boolean(snap.musicPlaying);

      const wantsForegroundTalk =
        isMusicDancing ||
        isLiveActive ||
        isSpeaking ||
        isThinking ||
        targetState === 'woken_approaching' ||
        targetState === 'entering_pavilion' ||
        targetState === 'presenting_result';

      if (targetState === 'sleeping_in_house' || targetState === 'returning_to_rest') {
        finalGoalIdx = isMusicDancing ? TALK_NODE_IDX : REST_NODE_IDX;
      } else if (wantsForegroundTalk) {
        finalGoalIdx = TALK_NODE_IDX;
      } else if (currentNodeIdx === finalGoalIdx) {
        pauseTimer -= safeDt;
        if (pauseTimer <= 0) {
          const candidates = ROAM_TARGETS.filter((idx) => idx !== currentNodeIdx);
          finalGoalIdx = candidates[Math.floor(Math.random() * candidates.length)];
          pauseTimer = 2.8 + Math.random() * 4.2;
        }
      }

      nextHopIdx = bfsNextHop(currentNodeIdx, finalGoalIdx);
      const hopNode = WALK_NODES[nextHopIdx];
      const dx = hopNode.x - spiritPos.x;
      const dz = hopNode.z - spiritPos.z;
      const distToHop = Math.hypot(dx, dz);

      if (distToHop < 0.24) {
        currentNodeIdx = nextHopIdx;
        if (currentNodeIdx === finalGoalIdx) {
          if (targetState === 'woken_approaching' || targetState === 'entering_pavilion') {
            nextState = 'presenting_result';
          } else if (targetState === 'returning_to_rest') {
            nextState = 'sleeping_in_house';
          }
        }
      }

      // Compute natural strolling velocity along path
      const atFinalDestination = currentNodeIdx === finalGoalIdx && distToHop < 0.24;
      const walkSpeedTarget = atFinalDestination
        ? 0
        : wantsForegroundTalk
          ? 1.52
          : 1.05; // natural unhurried garden stroll speed (~1.05 m/s)

      if (distToHop > 0.05 && !atFinalDestination) {
        const vxDes = (dx / distToHop) * walkSpeedTarget;
        const vzDes = (dz / distToHop) * walkSpeedTarget;
        velocity.x = THREE.MathUtils.damp(velocity.x, vxDes, 5.2, safeDt);
        velocity.z = THREE.MathUtils.damp(velocity.z, vzDes, 5.2, safeDt);
      } else {
        velocity.x = THREE.MathUtils.damp(velocity.x, 0, 7.5, safeDt);
        velocity.z = THREE.MathUtils.damp(velocity.z, 0, 7.5, safeDt);
      }

      spiritPos.x += velocity.x * safeDt;
      spiritPos.z += velocity.z * safeDt;
      const groundY = walkableFloorYWithBridge(spiritPos.x, spiritPos.z);
      spiritPos.y = THREE.MathUtils.damp(spiritPos.y, groundY, 16, safeDt);
      group.position.copy(spiritPos);

      // Facing yaw: turns smoothly toward direction of travel while walking, faces viewer when idle/talking
      const horizSpeed = Math.hypot(velocity.x, velocity.z);
      const toCamYaw = Math.atan2(cameraPos.x - spiritPos.x, cameraPos.z - spiritPos.z);
      if (horizSpeed > 0.14) {
        const moveYaw = Math.atan2(velocity.x, velocity.z);
        currentYaw = lerpAngle(currentYaw, moveYaw, Math.min(1, safeDt * 6.8));
      } else if (wantsForegroundTalk) {
        currentYaw = lerpAngle(currentYaw, toCamYaw, Math.min(1, safeDt * 5.2));
      } else {
        const scenicLook = toCamYaw + Math.sin(elapsed * 0.45) * 0.42;
        currentYaw = lerpAngle(currentYaw, scenicLook, Math.min(1, safeDt * 2.2));
      }
      charPivot.rotation.y = currentYaw;

      // === Full-Body Coordinated Humanoid Kinematics (Zero Foot-Skating) ===
      const targetWalkBlend = THREE.MathUtils.clamp(horizSpeed / 0.85, 0, 1);
      walkBlend = THREE.MathUtils.damp(walkBlend, targetWalkBlend, 8.5, safeDt);

      // Stride length ~0.56m => 1 radian of phase ~ 0.28m horizontal distance
      if (horizSpeed > 0.03) {
        gaitPhase = (gaitPhase + (horizSpeed / 0.28) * safeDt) % (Math.PI * 2);
      }

      const sinG = Math.sin(gaitPhase);
      const absSinG = Math.abs(sinG);
      const danceBlend = isMusicDancing && walkBlend < 0.25 ? 1 : 0;

      // CoM vertical bounce (2 cycles per stride), lateral weight shift, pelvic counter-yaw
      const walkBounce = absSinG * 0.034 * walkBlend - 0.018 * walkBlend;
      const danceBounce = danceBlend * Math.abs(Math.sin(elapsed * 4.4)) * 0.042;
      const idleBreath = Math.sin(elapsed * 2.1) * 0.008 * (1 - walkBlend);

      pelvisGroup.position.y = legLen + walkBounce + danceBounce + idleBreath;
      pelvisGroup.position.x = sinG * 0.02 * walkBlend + danceBlend * Math.sin(elapsed * 2.2) * 0.03;
      pelvisGroup.rotation.y = -sinG * 0.085 * walkBlend + danceBlend * Math.sin(elapsed * 2.2) * 0.14;
      pelvisGroup.rotation.z = sinG * 0.045 * walkBlend;

      // Upper spine counter-rotates with pelvis, gently leans forward into stride
      spinePivot.rotation.y =
        sinG * 0.105 * walkBlend + danceBlend * -Math.sin(elapsed * 2.2) * 0.12;
      spinePivot.rotation.x =
        0.055 * walkBlend +
        (isSpeaking ? Math.sin(elapsed * 4.5) * 0.03 : 0) +
        (1 - walkBlend) * Math.sin(elapsed * 1.4) * 0.015;
      spinePivot.rotation.z = -sinG * 0.025 * walkBlend + danceBlend * Math.sin(elapsed * 2.2) * 0.06;

      // Head stabilization + playful ambient flower/scenery curiosity
      const idleHeadYaw = (1 - walkBlend) * Math.sin(elapsed * 0.65) * 0.24;
      const idleHeadPitch = (1 - walkBlend) * Math.sin(elapsed * 0.9) * 0.06;
      headPivot.rotation.y = -spinePivot.rotation.y * 0.65 + idleHeadYaw;
      headPivot.rotation.x =
        -spinePivot.rotation.x * 0.5 +
        idleHeadPitch +
        (isSpeaking ? Math.sin(elapsed * 5.2) * 0.045 : 0) +
        (isThinking ? -0.1 : 0);
      headPivot.rotation.z =
        danceBlend * Math.sin(elapsed * 2.2) * 0.09 +
        (isThinking ? 0.08 : 0);

      // Leg & Knee & Ankle coordination
      const hipSwing = sinG * 0.54 * walkBlend;
      const leftLift = Math.max(0, Math.sin(gaitPhase + 0.55));
      const rightLift = Math.max(0, Math.sin(gaitPhase + Math.PI + 0.55));
      const danceKnee = danceBlend * (0.12 + Math.abs(Math.sin(elapsed * 4.4)) * 0.16);

      leftLeg.hipPivot.rotation.x = hipSwing - danceKnee * 0.5;
      rightLeg.hipPivot.rotation.x = -hipSwing - danceKnee * 0.5;

      const leftKneeBend = (0.06 + leftLift * 0.78) * walkBlend + danceKnee;
      const rightKneeBend = (0.06 + rightLift * 0.78) * walkBlend + danceKnee;
      leftLeg.kneePivot.rotation.x = leftKneeBend;
      rightLeg.kneePivot.rotation.x = rightKneeBend;

      // Keep foot pitch parallel on stance, natural toe-off & heel-strike in swing
      leftLeg.anklePivot.rotation.x = (-hipSwing * 0.35 - leftKneeBend * 0.36) * walkBlend - danceKnee * 0.5;
      rightLeg.anklePivot.rotation.x = (hipSwing * 0.35 - rightKneeBend * 0.36) * walkBlend - danceKnee * 0.5;

      // Opposite-phase coordinated arms & bent elbows
      if (greetingWaveTimer > 0) {
        greetingWaveTimer = Math.max(0, greetingWaveTimer - safeDt);
      }
      const isWaving = greetingWaveTimer > 0 && walkBlend < 0.35;
      const armSwing = sinG * 0.48 * walkBlend;
      const leftForwardFactor = Math.max(0, -sinG);
      const rightForwardFactor = Math.max(0, sinG);

      leftArm.shoulderPivot.rotation.x =
        -armSwing +
        danceBlend * (Math.sin(elapsed * 4.4) * 0.35 - 0.25) +
        (1 - walkBlend) * Math.sin(elapsed * 1.5) * 0.04;
      leftArm.shoulderPivot.rotation.z = -0.14 - walkBlend * 0.05;
      leftArm.elbowPivot.rotation.x =
        -(0.2 + leftForwardFactor * 0.34) * walkBlend - danceBlend * 0.45 - 0.12;

      if (isWaving) {
        rightArm.shoulderPivot.rotation.x = -0.45;
        rightArm.shoulderPivot.rotation.z = 1.95 + Math.sin(elapsed * 9.5) * 0.28;
        rightArm.elbowPivot.rotation.x = -0.65;
      } else {
        rightArm.shoulderPivot.rotation.x =
          armSwing +
          danceBlend * (-Math.sin(elapsed * 4.4) * 0.35 - 0.25) +
          (1 - walkBlend) * -Math.sin(elapsed * 1.5) * 0.04;
        rightArm.shoulderPivot.rotation.z = 0.14 + walkBlend * 0.05;
        rightArm.elbowPivot.rotation.x =
          -(0.2 + rightForwardFactor * 0.34) * walkBlend - danceBlend * 0.45 - 0.12;
      }

      // Natural blinking eyelids & speaking lip sync
      blinkTimer -= safeDt;
      if (blinkTimer <= 0 && !isBlinking) {
        isBlinking = true;
        blinkCloseTimer = 0.14;
        blinkTimer = 2.6 + Math.random() * 2.8;
      }
      if (isBlinking) {
        blinkCloseTimer -= safeDt;
        if (blinkCloseTimer <= 0) {
          isBlinking = false;
        }
      }
      for (const lid of eyelids) {
        lid.visible = isBlinking;
      }
      mouthMesh.scale.set(
        isSpeaking ? 1.15 : 1.0,
        isSpeaking ? 0.75 + Math.abs(Math.sin(elapsed * 14)) * 1.55 : 0.8,
        1.0
      );

      // Gentle floating musical notes above head when listening to music
      musicNoteGroup.visible = isMusicDancing;
      if (isMusicDancing) {
        for (let i = 0; i < musicNotes.length; i++) {
          const n = musicNotes[i];
          const cycle = ((elapsed * 0.52 + n.phase / (Math.PI * 2)) % 1 + 1) % 1;
          const angle = elapsed * 1.5 + n.phase;
          const liftY = 1.48 + cycle * 0.75;
          n.sprite.position.set(
            Math.cos(angle) * (n.radius + cycle * 0.1),
            liftY,
            Math.sin(angle) * (n.radius + cycle * 0.1)
          );
          const fadeIn = Math.min(1, cycle * 4.5);
          const fadeOut = Math.min(1, (1 - cycle) * 3.0);
          n.mat.opacity = fadeIn * fadeOut * 0.94;
          const s = 0.22 + Math.sin(cycle * Math.PI) * 0.12;
          n.sprite.scale.set(s, s, 1);
        }
      }

      // Night warmth glow & ground contact shadow sizing
      companionGlow.intensity = 0.1 + nightFactor * 0.75 + (isSpeaking || isMusicDancing ? 0.25 : 0);
      shadowDisc.scale.setScalar(1.0 - walkBounce * 1.2);
      handle.pavilionSwirlIntensity = isThinking ? 0.6 : 0;

      return nextState;
    },

    dispose() {
      for (const item of disposables) {
        item.dispose();
      }
    },
  };

  return handle;
}
