/**
 * EARTH ONE - PLANET ECOSYSTEM MAP
 *
 * Single source of truth mapping each celestial body in the Universe Engine
 * to its digital ecosystem inside the EARTH ONE platform.
 *
 * This keeps the telemetry drawer and the App-level routing in sync without
 * duplicating strings. Unavailable ecosystems are shown honestly as
 * "under construction" rather than faked.
 */

export interface PlanetEcosystem {
  planetId: string;
  /** App.tsx `currentTab` to switch to when the ecosystem is available. */
  tab: string;
  titleZh: string;
  titleEn: string;
  /** False = ecosystem not yet implemented; the UI must show a real empty state. */
  available: boolean;
  /** Tailwind gradient classes for the "enter ecosystem" button. */
  buttonClass: string;
  descriptionZh: string;
}

export const PLANET_ECOSYSTEMS: Record<string, PlanetEcosystem> = {
  sun: {
    planetId: 'sun',
    tab: 'library',
    titleZh: '书库',
    titleEn: "Library",
    available: true,
    buttonClass: 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]',
    descriptionZh: '全球数字图书馆与知识中心'
  },
  mercury: {
    planetId: 'mercury',
    tab: 'mercury',
    titleZh: '全球搜索',
    titleEn: 'World Search',
    available: true,
    buttonClass: 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]',
    descriptionZh: '全球搜索与信息发现中心'
  },
  venus: {
    planetId: 'venus',
    tab: 'venus',
    titleZh: '音乐馆',
    titleEn: 'Music Station',
    available: true,
    buttonClass: 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]',
    descriptionZh: '全球音乐宇宙、电台原声与实时音频可视化'
  },
  earth: {
    planetId: 'earth',
    tab: 'globe',
    titleZh: '人类世界',
    titleEn: 'Humanity',
    available: true,
    buttonClass: 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]',
    descriptionZh: '全球社交与人类连接'
  },
  moon: {
    planetId: 'moon',
    tab: 'moon',
    titleZh: '深空天文图库',
    titleEn: 'Astro Imagery Hub',
    available: true,
    buttonClass: 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]',
    descriptionZh: 'NASA 官方深空与行星开放图像库 · 维基共享天文档案'
  },
  mars: {
    planetId: 'mars',
    tab: 'game',
    titleZh: '游戏宇宙',
    titleEn: 'Game Universe',
    available: true,
    buttonClass: 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]',
    descriptionZh: '全球游戏与互动娱乐中心'
  },
  jupiter: {
    planetId: 'jupiter',
    tab: 'globe',
    titleZh: '宇宙浏览器',
    titleEn: 'Cosmic Browser',
    available: false,
    buttonClass: 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]',
    descriptionZh: '全球智能浏览器'
  },
  saturn: {
    planetId: 'saturn',
    tab: 'saturn',
    titleZh: '影视宇宙',
    titleEn: 'Cinema Universe',
    available: true,
    buttonClass: 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]',
    descriptionZh: '全球影视娱乐中心'
  },
  uranus: {
    planetId: 'uranus',
    tab: 'aihub',
    titleZh: '人工智能中心',
    titleEn: 'AI Intelligence',
    available: true,
    buttonClass: 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]',
    descriptionZh: '全球人工智能中枢'
  },
  neptune: {
    planetId: 'neptune',
    tab: 'creator',
    titleZh: '创作者宇宙',
    titleEn: 'Creator Universe',
    available: true,
    buttonClass: 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]',
    descriptionZh: '全球创作者与数字媒体中心'
  }
};

export function getPlanetEcosystem(planetId: string): PlanetEcosystem | undefined {
  return PLANET_ECOSYSTEMS[planetId];
}
