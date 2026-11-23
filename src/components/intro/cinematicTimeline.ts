import * as THREE from 'three';

/**
 * ONE Cinematic Opening Timeline & Camera Director
 *
 * Architectural synthesis grounded in inspected open-source techniques:
 * - Multi-phase declarative keyframe staging inspired by htekdev/explainer-3d (MIT)
 * - Scrubbable normalized track & easing evaluation inspired by theatre-js/theatre (Apache-2.0)
 * - Arc-length CatmullRomCurve3 camera rails & damping via mrdoob/three.js (MIT)
 * - Single linear-HDR exposure & quality discipline inspired by Leonxlnx/sakura-realm (MIT)
 */

export type CinematicPhaseId =
  | 'awakening'
  | 'brandReveal'
  | 'welcomeSequence'
  | 'mainWorldTransition';

export interface CinematicPhaseMeta {
  id: CinematicPhaseId;
  startSec: number;
  endSec: number;
  enLabel: string;
  zhLabel: string;
  voLine?: string;
  voAtSec?: number;
}

export interface TimelineTrackPoint {
  sec: number;
  timeOfDay: number;
  fogDensity: number;
  windStrength: number;
  godRayIntensity: number;
  bloomStrength: number;
  mistOpacity: number;
  petalIntensity: number;
  lanternGlow: number;
  fov: number;
}

export interface CinematicEvaluation {
  elapsedSec: number;
  progress: number;
  phase: CinematicPhaseMeta;
  phaseProgress: number;
  cameraPos: THREE.Vector3;
  lookAt: THREE.Vector3;
  fov: number;
  timeOfDay: number;
  fogDensity: number;
  windStrength: number;
  godRayIntensity: number;
  bloomStrength: number;
  mistOpacity: number;
  petalIntensity: number;
  lanternGlow: number;
  brandOpacity: number;
  welcomeOpacity: number;
  fadeOutOverlay: number;
  activeCaption: string;
}

export const INTRO_TOTAL_DURATION_SEC = 4.6;

export const INTRO_PHASES: readonly CinematicPhaseMeta[] = [
  {
    id: 'awakening',
    startSec: 0.0,
    endSec: 0.95,
    enLabel: 'World Awakening',
    zhLabel: '晨曦初醒',
  },
  {
    id: 'brandReveal',
    startSec: 0.95,
    endSec: 2.35,
    enLabel: 'ONE',
    zhLabel: '独一之境',
    voAtSec: 0.65,
    voLine: 'Welcome to ONE.',
  },
  {
    id: 'welcomeSequence',
    startSec: 2.35,
    endSec: 3.65,
    enLabel: 'Living Sanctuary',
    zhLabel: '万物共生',
  },
  {
    id: 'mainWorldTransition',
    startSec: 3.65,
    endSec: INTRO_TOTAL_DURATION_SEC,
    enLabel: 'Entering ONE',
    zhLabel: '进入 ONE',
  },
] as const;

export function formatPersonalWelcomeVo(userName?: string | null): string {
  const clean = (userName || '').trim().replace(/[\r\n\t]+/g, ' ').slice(0, 32);
  if (clean && /^[A-Za-z0-9 ._-]+$/.test(clean)) {
    return `Welcome to ONE, ${clean}.`;
  }
  return 'Welcome to ONE.';
}

const CAMERA_PATH_POINTS: Array<[number, number, number]> = [
  // 01: Quiet dawn mist crest overlooking sanctuary lake
  [-11.8, 11.4, -12.5],
  // 02: Sweeping past sunlit cherry blossom & ginkgo canopy
  [-8.2, 8.6, -3.8],
  // 03: Opening vista across shimmering golden-hour water
  [-3.2, 5.8, 4.6],
  // 04: Graceful glide near arched footbridge & stone lanterns
  [0.2, 4.4, 12.0],
  // 05: Rising silhouette curve settling toward Overlook vantage
  [-2.6, 6.8, 19.2],
  // 06: Exact match to ParadiseWorld3D Overlook preset (-4.5, 8.2, 23.5)
  [-4.5, 8.2, 23.5],
];

const LOOKAT_PATH_POINTS: Array<[number, number, number]> = [
  [2.8, 2.8, -3.2],
  [4.8, 2.3, -2.5],
  [6.2, 2.1, -3.0],
  [6.8, 1.95, -4.4],
  [3.9, 1.85, -3.1],
  // Exact match to ParadiseWorld3D Overlook target (2.5, 1.8, -2.5)
  [2.5, 1.8, -2.5],
];

const ATMOSPHERE_TRACK: readonly TimelineTrackPoint[] = [
  {
    sec: 0.0,
    timeOfDay: 0.222, // soft pre-dawn indigo breaking into rose-gold mist
    fogDensity: 0.014,
    windStrength: 0.16,
    godRayIntensity: 0.12,
    bloomStrength: 0.42,
    mistOpacity: 0.88,
    petalIntensity: 0.6,
    lanternGlow: 0.96,
    fov: 46.5,
  },
  {
    sec: 1.05,
    timeOfDay: 0.248, // crisp golden peach horizon lift
    fogDensity: 0.0112,
    windStrength: 0.3,
    godRayIntensity: 0.3,
    bloomStrength: 0.46,
    mistOpacity: 0.76,
    petalIntensity: 0.9,
    lanternGlow: 0.82,
    fov: 44.8,
  },
  {
    sec: 2.3,
    timeOfDay: 0.274, // radiant sunrise across sakura & ginkgo valley
    fogDensity: 0.0078,
    windStrength: 0.4,
    godRayIntensity: 0.42,
    bloomStrength: 0.42,
    mistOpacity: 0.54,
    petalIntensity: 1.0,
    lanternGlow: 0.5,
    fov: 43.2,
  },
  {
    sec: 3.55,
    timeOfDay: 0.312, // crystal morning clarity toward garden overlook
    fogDensity: 0.0054,
    windStrength: 0.3,
    godRayIntensity: 0.26,
    bloomStrength: 0.3,
    mistOpacity: 0.3,
    petalIntensity: 0.76,
    lanternGlow: 0.2,
    fov: 42.3,
  },
  {
    sec: INTRO_TOTAL_DURATION_SEC,
    timeOfDay: 0.345, // aligned with clear morning overlook handoff
    fogDensity: 0.0044,
    windStrength: 0.24,
    godRayIntensity: 0.18,
    bloomStrength: 0.24,
    mistOpacity: 0.16,
    petalIntensity: 0.62,
    lanternGlow: 0.08,
    fov: 42.0,
  },
];

function smooth01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function smoother01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

function windowFade(sec: number, fadeInStart: number, fullStart: number, fullEnd: number, fadeOutEnd: number): number {
  if (sec <= fadeInStart || sec >= fadeOutEnd) return 0;
  if (sec < fullStart) return smooth01((sec - fadeInStart) / Math.max(0.001, fullStart - fadeInStart));
  if (sec > fullEnd) return 1 - smooth01((sec - fullEnd) / Math.max(0.001, fadeOutEnd - fullEnd));
  return 1;
}

function sampleAtmosphereTrack(sec: number): Omit<TimelineTrackPoint, 'sec'> {
  const clamped = Math.max(0, Math.min(INTRO_TOTAL_DURATION_SEC, sec));
  let idx = 0;
  while (idx < ATMOSPHERE_TRACK.length - 2 && clamped > ATMOSPHERE_TRACK[idx + 1].sec) {
    idx++;
  }
  const a = ATMOSPHERE_TRACK[idx];
  const b = ATMOSPHERE_TRACK[idx + 1];
  const span = Math.max(0.0001, b.sec - a.sec);
  const t = smooth01((clamped - a.sec) / span);

  const lerp = (v0: number, v1: number) => v0 + (v1 - v0) * t;
  return {
    timeOfDay: lerp(a.timeOfDay, b.timeOfDay),
    fogDensity: lerp(a.fogDensity, b.fogDensity),
    windStrength: lerp(a.windStrength, b.windStrength),
    godRayIntensity: lerp(a.godRayIntensity, b.godRayIntensity),
    bloomStrength: lerp(a.bloomStrength, b.bloomStrength),
    mistOpacity: lerp(a.mistOpacity, b.mistOpacity),
    petalIntensity: lerp(a.petalIntensity, b.petalIntensity),
    lanternGlow: lerp(a.lanternGlow, b.lanternGlow),
    fov: lerp(a.fov, b.fov),
  };
}

export class SceneTimelineDirector {
  public readonly durationSec = INTRO_TOTAL_DURATION_SEC;
  private readonly camCurve: THREE.CatmullRomCurve3;
  private readonly lookCurve: THREE.CatmullRomCurve3;
  private readonly _posOut = new THREE.Vector3();
  private readonly _lookOut = new THREE.Vector3();

  constructor() {
    this.camCurve = new THREE.CatmullRomCurve3(
      CAMERA_PATH_POINTS.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
      false,
      'centripetal',
      0.5
    );
    this.lookCurve = new THREE.CatmullRomCurve3(
      LOOKAT_PATH_POINTS.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
      false,
      'centripetal',
      0.5
    );
  }

  public getPhaseAt(sec: number): CinematicPhaseMeta {
    const clamped = Math.max(0, Math.min(this.durationSec, sec));
    for (const phase of INTRO_PHASES) {
      if (clamped < phase.endSec || phase.id === 'mainWorldTransition') {
        return phase;
      }
    }
    return INTRO_PHASES[INTRO_PHASES.length - 1];
  }

  public evaluate(rawElapsedSec: number, userName?: string | null): CinematicEvaluation {
    const elapsedSec = Math.max(0, Math.min(this.durationSec, rawElapsedSec));
    const progress = elapsedSec / this.durationSec;

    // Graceful sweeping arc with silky decelerated Overlook handoff
    const curveU = smoother01(progress * 0.92 + smooth01(progress) * 0.08);
    this.camCurve.getPointAt(curveU, this._posOut);
    this.lookCurve.getPointAt(curveU, this._lookOut);

    const phase = this.getPhaseAt(elapsedSec);
    const phaseSpan = Math.max(0.001, phase.endSec - phase.startSec);
    const phaseProgress = Math.max(0, Math.min(1, (elapsedSec - phase.startSec) / phaseSpan));

    const atmo = sampleAtmosphereTrack(elapsedSec);

    // Unified heirloom centerpiece reveals quickly and holds cleanly through middle act
    const brandOpacity = windowFade(elapsedSec, 0.35, 1.0, 3.35, 4.1);
    const welcomeOpacity = windowFade(elapsedSec, 0.72, 1.3, 3.45, 4.2);
    const fadeOutOverlay =
      elapsedSec > 3.95 ? smooth01((elapsedSec - 3.95) / (this.durationSec - 3.95)) : 0;

    const activeCaption =
      elapsedSec >= 0.65 && elapsedSec < 3.6 ? formatPersonalWelcomeVo(userName) : '';

    return {
      elapsedSec,
      progress,
      phase,
      phaseProgress,
      cameraPos: this._posOut,
      lookAt: this._lookOut,
      fov: atmo.fov,
      timeOfDay: atmo.timeOfDay,
      fogDensity: atmo.fogDensity,
      windStrength: atmo.windStrength,
      godRayIntensity: atmo.godRayIntensity,
      bloomStrength: atmo.bloomStrength,
      mistOpacity: atmo.mistOpacity,
      petalIntensity: atmo.petalIntensity,
      lanternGlow: atmo.lanternGlow,
      brandOpacity,
      welcomeOpacity,
      fadeOutOverlay,
      activeCaption,
    };
  }
}
