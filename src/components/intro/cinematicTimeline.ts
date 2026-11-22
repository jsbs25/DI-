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

export const INTRO_TOTAL_DURATION_SEC = 7.2;

export const INTRO_PHASES: readonly CinematicPhaseMeta[] = [
  {
    id: 'awakening',
    startSec: 0.0,
    endSec: 1.6,
    enLabel: 'World Awakening',
    zhLabel: '晨曦初醒',
  },
  {
    id: 'brandReveal',
    startSec: 1.6,
    endSec: 4.2,
    enLabel: 'ONE',
    zhLabel: '独一之境',
    voAtSec: 1.65,
    voLine: 'One sky. One living sanctuary.',
  },
  {
    id: 'welcomeSequence',
    startSec: 4.2,
    endSec: 6.4,
    enLabel: 'Living Sanctuary',
    zhLabel: '万物共生',
    voAtSec: 4.25,
    voLine: 'Welcome to ONE. Where nature, thought, and humanity meet as one.',
  },
  {
    id: 'mainWorldTransition',
    startSec: 6.4,
    endSec: INTRO_TOTAL_DURATION_SEC,
    enLabel: 'Entering ONE',
    zhLabel: '进入 ONE',
  },
] as const;

export function formatPersonalWelcomeVo(userName?: string | null): string {
  const clean = (userName || '').trim().replace(/[\r\n\t]+/g, ' ').slice(0, 32);
  if (clean && /^[A-Za-z0-9 ._-]+$/.test(clean)) {
    return `Welcome to ONE, ${clean}. Where nature, thought, and humanity meet as one.`;
  }
  return 'Welcome to ONE. Where nature, thought, and humanity meet as one.';
}

const CAMERA_PATH_POINTS: Array<[number, number, number]> = [
  // 01: High above western mist ridge looking softly across sleepy lake
  [-18.0, 14.5, -24.0],
  // 02: Rising through drifting cherry blossom & ginkgo canopy mist
  [-13.5, 11.4, -10.5],
  // 03: Sweeping open crest toward shimmering sunrise water reflection
  [-6.8, 7.6, 2.5],
  // 04: Low graceful glide over emerald lake near arched bridge & pagoda lanterns
  [0.5, 4.1, 10.8],
  // 05: Ascending smoothly around south-west shoreline toward Overlook vista
  [-2.6, 6.4, 18.6],
  // 06: Exact match to ParadiseWorld3D Overlook preset (-4.5, 8.2, 23.5)
  [-4.5, 8.2, 23.5],
];

const LOOKAT_PATH_POINTS: Array<[number, number, number]> = [
  [3.0, 3.2, -3.5],
  [5.2, 2.5, -2.5],
  [6.8, 2.2, -3.0],
  [8.4, 2.0, -5.8],
  [4.8, 1.85, -3.6],
  // Exact match to ParadiseWorld3D Overlook target (2.5, 1.8, -2.5)
  [2.5, 1.8, -2.5],
];

const ATMOSPHERE_TRACK: readonly TimelineTrackPoint[] = [
  {
    sec: 0.0,
    timeOfDay: 0.224, // pre-dawn indigo with first peach horizon
    fogDensity: 0.0128,
    windStrength: 0.18,
    godRayIntensity: 0.12,
    bloomStrength: 0.42,
    mistOpacity: 0.82,
    petalIntensity: 0.55,
    lanternGlow: 0.95,
    fov: 46,
  },
  {
    sec: 1.6,
    timeOfDay: 0.25, // golden horizon break
    fogDensity: 0.0102,
    windStrength: 0.32,
    godRayIntensity: 0.32,
    bloomStrength: 0.46,
    mistOpacity: 0.68,
    petalIntensity: 0.88,
    lanternGlow: 0.72,
    fov: 44.5,
  },
  {
    sec: 4.2,
    timeOfDay: 0.282, // radiant sunrise
    fogDensity: 0.0072,
    windStrength: 0.42,
    godRayIntensity: 0.4,
    bloomStrength: 0.4,
    mistOpacity: 0.48,
    petalIntensity: 1.0,
    lanternGlow: 0.38,
    fov: 43.0,
  },
  {
    sec: 6.4,
    timeOfDay: 0.318, // crisp morning bridge to overlook
    fogDensity: 0.0052,
    windStrength: 0.3,
    godRayIntensity: 0.24,
    bloomStrength: 0.3,
    mistOpacity: 0.26,
    petalIntensity: 0.72,
    lanternGlow: 0.14,
    fov: 42.2,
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

    // Cinematic camera curve easing: slow contemplative acceleration, silky decelerated overlook settle
    const curveU = smoother01(progress * 0.94 + smooth01(progress) * 0.06);
    this.camCurve.getPointAt(curveU, this._posOut);
    this.lookCurve.getPointAt(curveU, this._lookOut);

    const phase = this.getPhaseAt(elapsedSec);
    const phaseSpan = Math.max(0.001, phase.endSec - phase.startSec);
    const phaseProgress = Math.max(0, Math.min(1, (elapsedSec - phase.startSec) / phaseSpan));

    const atmo = sampleAtmosphereTrack(elapsedSec);

    const brandOpacity = windowFade(elapsedSec, 1.35, 1.9, 3.75, 4.35);
    const welcomeOpacity = windowFade(elapsedSec, 4.15, 4.55, 5.95, 6.55);
    const fadeOutOverlay =
      elapsedSec > 6.5 ? smooth01((elapsedSec - 6.5) / (this.durationSec - 6.5)) : 0;

    let activeCaption = '';
    if (elapsedSec >= 1.55 && elapsedSec < 4.15) {
      activeCaption = INTRO_PHASES[1].voLine || '';
    } else if (elapsedSec >= 4.2 && elapsedSec < 6.45) {
      activeCaption = formatPersonalWelcomeVo(userName);
    }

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
