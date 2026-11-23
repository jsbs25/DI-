import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Download,
  Film,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import promoSanctuaryImg from '../../assets/images/promo_sanctuary_world_1795432813113.jpg';
import promoLibraryImg from '../../assets/images/promo_library_sanctuary_1795432813605.jpg';
import promoReadingDetailImg from '../../assets/images/promo_library_reading_detail_1795432814147.jpg';
import promoStudioImg from '../../assets/images/promo_four_pillars_studio_1795432813022.jpg';

interface PromoFilmModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  onJumpToFeature?: (tab: string) => void;
}

interface FilmScene {
  id: string;
  startSec: number;
  endSec: number;
  imageSrc: string;
  chapterNo: string;
  chapterLabel: string;
  headline: string;
  subline: string;
  highlights: string[];
  accentHex: string;
  zoomFrom: number;
  zoomTo: number;
  panXFrom: number;
  panXTo: number;
  panYFrom: number;
  panYTo: number;
  showcaseKind: 'world' | 'library-shelf' | 'library-pdf' | 'library-ai' | 'language' | 'pillars';
  targetTab?: string;
}

const TOTAL_DURATION_SEC = 36;

const FILM_SCENES: FilmScene[] = [
  {
    id: 'sanctuary',
    startSec: 0,
    endSec: 5.5,
    imageSrc: promoSanctuaryImg,
    chapterNo: '01',
    chapterLabel: 'EARTH ONE · 数字殿堂',
    headline: '四大殿堂，一境同行',
    subline: '告别繁杂冗余，以湖畔空间凝聚 AI、通讯、语言学习与数字图书馆',
    highlights: ['ONE AI 智能中枢', '全球即时通讯', '沉浸语言中心', '典藏数字图书馆'],
    accentHex: '#7dd3fc',
    zoomFrom: 1.04,
    zoomTo: 1.13,
    panXFrom: -18,
    panXTo: 18,
    panYFrom: 6,
    panYTo: -10,
    showcaseKind: 'world',
    targetTab: 'globe',
  },
  {
    id: 'library-sanctuary',
    startSec: 5.5,
    endSec: 12.5,
    imageSrc: promoLibraryImg,
    chapterNo: '02',
    chapterLabel: '典藏数字图书馆 · 极速启阅',
    headline: '静心阅读，万卷秒开',
    subline: '本地缓存秒级响应 · 手机 PDF 拖入即转精排电子书 · 典雅纸书级装帧',
    highlights: ['书架毫秒级直开', '全球中英阿典籍聚合', '本地 PDF 整本自动重排'],
    accentHex: '#e2c290',
    zoomFrom: 1.03,
    zoomTo: 1.12,
    panXFrom: 14,
    panXTo: -16,
    panYFrom: 8,
    panYTo: -8,
    showcaseKind: 'library-shelf',
    targetTab: 'library',
  },
  {
    id: 'library-pdf',
    startSec: 12.5,
    endSec: 19.5,
    imageSrc: promoReadingDetailImg,
    chapterNo: '03',
    chapterLabel: '图书馆核心引擎 · 视网膜级 PDF',
    headline: '3 倍超清渲染，如抚真纸',
    subline: '智能自动裁边 · 16 页预加载零卡顿 · 暖纸 / 羊皮纸 / 护眼 / 暗夜四重光学滤镜',
    highlights: ['3.0x 超清字迹锐化', '智能白边裁剪与扫描增强', '专注阅读标尺 · 自由高亮批注'],
    accentHex: '#d4b483',
    zoomFrom: 1.05,
    zoomTo: 1.14,
    panXFrom: -16,
    panXTo: 16,
    panYFrom: -6,
    panYTo: 10,
    showcaseKind: 'library-pdf',
    targetTab: 'library',
  },
  {
    id: 'library-ai',
    startSec: 19.5,
    endSec: 25.5,
    imageSrc: promoLibraryImg,
    chapterNo: '04',
    chapterLabel: '图书馆伴读 · 纯净 AI 精讲',
    headline: '零符号干扰，温润深度精讲',
    subline: '摒弃杂乱代码符号，呈现如出版物般整洁的释义、长难句拆解与全书跨章问答',
    highlights: ['点词即查与精准直译', '整洁无符号 AI 精讲排版', '全书上下文关联深度问答'],
    accentHex: '#93c5fd',
    zoomFrom: 1.11,
    zoomTo: 1.03,
    panXFrom: -14,
    panXTo: 12,
    panYFrom: -8,
    panYTo: 6,
    showcaseKind: 'library-ai',
    targetTab: 'library',
  },
  {
    id: 'language-center',
    startSec: 25.5,
    endSec: 30.8,
    imageSrc: promoStudioImg,
    chapterNo: '05',
    chapterLabel: '沉浸式语言学习中心',
    headline: '听说读写，科学内化',
    subline: 'SM-2 智能间隔复习卡片 · 原声变速跟读实验室 · 中英阿多语系统精修',
    highlights: ['艾宾浩斯智能记忆卡片', '实时音频波形跟读对比', '日常情景 AI 对话陪练'],
    accentHex: '#67e8f9',
    zoomFrom: 1.04,
    zoomTo: 1.12,
    panXFrom: 16,
    panXTo: -14,
    panYFrom: 6,
    panYTo: -6,
    showcaseKind: 'language',
    targetTab: 'arabic-learning',
  },
  {
    id: 'finale',
    startSec: 30.8,
    endSec: TOTAL_DURATION_SEC,
    imageSrc: promoSanctuaryImg,
    chapterNo: '06',
    chapterLabel: '安全私密 · 全端畅达',
    headline: 'EARTH ONE · 你的专属数字书房',
    subline: '唯一钥匙码安全机制 · 同源字体与引擎优化 · 清晰统一导航 · 随时启程',
    highlights: ['ONE AI', '即时通讯', '语言中心', '典藏图书馆'],
    accentHex: '#bae6fd',
    zoomFrom: 1.12,
    zoomTo: 1.02,
    panXFrom: 8,
    panXTo: -8,
    panYFrom: -6,
    panYTo: 4,
    showcaseKind: 'pillars',
    targetTab: 'library',
  },
];

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function easeInOutSine(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return -(Math.cos(Math.PI * c) - 1) / 2;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 3
): number {
  const chars = Array.from(text);
  let line = '';
  let linesDrawn = 0;
  for (let i = 0; i < chars.length; i++) {
    const test = line + chars[i];
    if (ctx.measureText(test).width > maxWidth && line.length > 0) {
      ctx.fillText(line, x, y + linesDrawn * lineHeight);
      linesDrawn += 1;
      line = chars[i];
      if (linesDrawn >= maxLines) break;
    } else {
      line = test;
    }
  }
  if (line && linesDrawn < maxLines) {
    ctx.fillText(line, x, y + linesDrawn * lineHeight);
    linesDrawn += 1;
  }
  return y + linesDrawn * lineHeight;
}

function drawFeatureShowcaseVignette(
  ctx: CanvasRenderingContext2D,
  scene: FilmScene,
  localProgress: number,
  alpha: number
) {
  if (alpha <= 0.01) return;
  const enter = easeOutCubic(Math.min(1, localProgress / 0.22));
  const slideY = (1 - enter) * 28;

  ctx.save();
  ctx.globalAlpha = alpha * enter;

  const cardW = 590;
  const cardH = 470;
  const cardX = 1920 - cardW - 110;
  const cardY = 275 + slideY;

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  const bgGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  bgGrad.addColorStop(0, 'rgba(10, 18, 32, 0.78)');
  bgGrad.addColorStop(1, 'rgba(7, 13, 24, 0.88)');
  ctx.fillStyle = bgGrad;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();

  if (scene.showcaseKind === 'world') {
    ctx.fillStyle = 'rgba(186, 230, 253, 0.85)';
    ctx.font = '600 18px "Noto Serif SC", "PingFang SC", sans-serif';
    ctx.fillText('核心架构 · 四大空间协同', cardX + 36, cardY + 52);

    const pillars = [
      { title: 'ONE AI 智能中枢', desc: '深度对话、研究推理与全站智能调度', tag: '核心中枢' },
      { title: '全球即时通讯', desc: '私密单聊群聊与高清音视频直连', tag: '安全连接' },
      { title: '沉浸语言学习中心', desc: 'SM-2 间隔记忆卡片与原声跟读实验室', tag: '系统精修' },
      { title: '典藏数字图书馆', desc: '3x 超清 PDF 引擎与纯净无符号 AI 精讲', tag: '旗舰阅读' },
    ];
    pillars.forEach((p, idx) => {
      const itemDelay = Math.max(0, Math.min(1, (localProgress - idx * 0.07) / 0.22));
      const rowY = cardY + 88 + idx * 88;
      ctx.save();
      ctx.globalAlpha = alpha * easeOutCubic(itemDelay);
      drawRoundedRect(ctx, cardX + 32, rowY, cardW - 64, 72, 14);
      ctx.fillStyle = idx === 3 ? 'rgba(226, 194, 144, 0.15)' : 'rgba(255, 255, 255, 0.05)';
      ctx.fill();
      ctx.strokeStyle = idx === 3 ? 'rgba(226, 194, 144, 0.45)' : 'rgba(255, 255, 255, 0.09)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = idx === 3 ? '#f3d9ae' : '#f8fafc';
      ctx.font = '600 21px "PingFang SC", "Noto Sans SC", sans-serif';
      ctx.fillText(p.title, cardX + 54, rowY + 32);

      ctx.fillStyle = 'rgba(203, 213, 225, 0.8)';
      ctx.font = '400 15px "PingFang SC", "Noto Sans SC", sans-serif';
      ctx.fillText(p.desc, cardX + 54, rowY + 56);

      ctx.fillStyle = idx === 3 ? '#e2c290' : '#7dd3fc';
      ctx.font = '500 14px "PingFang SC", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(p.tag, cardX + cardW - 54, rowY + 42);
      ctx.textAlign = 'left';
      ctx.restore();
    });
  } else if (scene.showcaseKind === 'library-shelf') {
    ctx.fillStyle = '#f3d9ae';
    ctx.font = '600 18px "Noto Serif SC", "PingFang SC", serif';
    ctx.fillText('ONE 典藏书房 · 秒级缓存书架', cardX + 36, cardY + 52);

    ctx.fillStyle = 'rgba(226, 232, 240, 0.7)';
    ctx.font = '400 14px "PingFang SC", sans-serif';
    ctx.fillText('零等待渲染 · 优雅布面装帧 · 中英阿典籍随点即读', cardX + 36, cardY + 80);

    const books = [
      { title: '道德经', sub: '老子 · 古籍精校', bg: '#2c3e3a', accent: '#d9c39a', prog: 0.72 },
      { title: 'صحيح البخاري', sub: '阿语原典 · PDF', bg: '#3b2b26', accent: '#e7c996', prog: 0.48 },
      { title: '沉思录', sub: '精排电子版', bg: '#263142', accent: '#93c5fd', prog: 0.85 },
    ];
    books.forEach((b, i) => {
      const bx = cardX + 36 + i * 178;
      const by = cardY + 112;
      const bw = 160;
      const bh = 232;
      const lift = Math.sin(localProgress * Math.PI + i * 0.7) * 4;

      drawRoundedRect(ctx, bx, by - lift, bw, bh, 12);
      ctx.fillStyle = b.bg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      const spine = ctx.createLinearGradient(bx, by, bx + 14, by);
      spine.addColorStop(0, 'rgba(0,0,0,0.35)');
      spine.addColorStop(0.5, 'rgba(255,255,255,0.12)');
      spine.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = spine;
      ctx.fillRect(bx, by - lift, 14, bh);

      ctx.fillStyle = b.accent;
      ctx.fillRect(bx + 22, by + 26 - lift, 28, 3);

      ctx.fillStyle = '#fafaf9';
      ctx.font = '600 22px "Noto Serif SC", "PingFang SC", serif';
      wrapCanvasText(ctx, b.title, bx + 22, by + 84 - lift, bw - 36, 30, 2);

      ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
      ctx.font = '400 13px "PingFang SC", sans-serif';
      ctx.fillText(b.sub, bx + 22, by + bh - 34 - lift);

      ctx.fillStyle = 'rgba(255,255,255,0.15)';
      ctx.fillRect(bx + 22, by + bh - 18 - lift, bw - 44, 3);
      ctx.fillStyle = b.accent;
      ctx.fillRect(bx + 22, by + bh - 18 - lift, (bw - 44) * b.prog, 3);
    });

    drawRoundedRect(ctx, cardX + 36, cardY + 372, cardW - 72, 64, 14);
    ctx.fillStyle = 'rgba(226, 194, 144, 0.12)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(226, 194, 144, 0.35)';
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.font = '500 16px "PingFang SC", sans-serif';
    ctx.fillText('本地 PDF 一键导入 · 自动拆章重排与扫描页识字', cardX + 58, cardY + 410);
  } else if (scene.showcaseKind === 'library-pdf') {
    ctx.fillStyle = '#f3d9ae';
    ctx.font = '600 18px "Noto Serif SC", "PingFang SC", serif';
    ctx.fillText('视网膜级 PDF 渲染引擎 · 护眼精读', cardX + 36, cardY + 50);

    const modes = ['原色纸白', '暖纸护眼', '典藏羊皮', '深邃暗夜'];
    const activeIdx = Math.min(3, Math.floor(localProgress * 3.6));
    modes.forEach((m, idx) => {
      const mx = cardX + 36 + idx * 130;
      drawRoundedRect(ctx, mx, cardY + 72, 118, 34, 8);
      ctx.fillStyle = idx === activeIdx ? 'rgba(226, 194, 144, 0.25)' : 'rgba(255,255,255,0.06)';
      ctx.fill();
      ctx.strokeStyle = idx === activeIdx ? 'rgba(226, 194, 144, 0.65)' : 'rgba(255,255,255,0.1)';
      ctx.stroke();
      ctx.fillStyle = idx === activeIdx ? '#fef3c7' : 'rgba(226, 232, 240, 0.72)';
      ctx.font = '500 14px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(m, mx + 59, cardY + 94);
      ctx.textAlign = 'left';
    });

    const pageTints = ['#fbfaf7', '#f5efe2', '#efe4cf', '#1b2029'];
    const inkTints = ['#1c1917', '#292524', '#33261a', '#e2e8f0'];
    const pageX = cardX + 36;
    const pageY = cardY + 124;
    const pageW = cardW - 72;
    const pageH = 308;

    drawRoundedRect(ctx, pageX, pageY, pageW, pageH, 14);
    ctx.fillStyle = pageTints[activeIdx];
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.stroke();

    ctx.fillStyle = inkTints[activeIdx];
    ctx.font = '600 22px "Noto Serif SC", Georgia, serif';
    ctx.fillText('第三章 · 器物与静思', pageX + 34, pageY + 52);

    ctx.font = '400 16px "Noto Serif SC", "PingFang SC", serif';
    const sampleLines = [
      '真正上乘的阅读器，应当在翻开书页的一刻悄然退隐，',
      '只留下如纸墨般温润的字迹与恰到好处的留白呼吸感。',
      '三倍超清矢量缩放、智能白边裁切与十六页静默预载，',
      '令大部头学术文献与外语原典在指尖翻阅如丝般顺滑。',
    ];
    sampleLines.forEach((ln, idx) => {
      ctx.fillText(ln, pageX + 34, pageY + 102 + idx * 38);
    });

    const rulerY = pageY + 86 + easeInOutSine((localProgress * 1.4) % 1) * 124;
    ctx.fillStyle = activeIdx === 3 ? 'rgba(56, 189, 248, 0.16)' : 'rgba(217, 119, 6, 0.14)';
    ctx.fillRect(pageX + 20, rulerY, pageW - 40, 34);
    ctx.fillStyle = activeIdx === 3 ? 'rgba(125, 211, 252, 0.65)' : 'rgba(180, 83, 9, 0.45)';
    ctx.fillRect(pageX + 20, rulerY + 33, pageW - 40, 1.5);

    ctx.fillStyle = activeIdx === 3 ? 'rgba(148, 163, 184, 0.85)' : 'rgba(120, 113, 108, 0.9)';
    ctx.font = '500 13px "PingFang SC", sans-serif';
    ctx.fillText('3.0x DPR · 智能裁边已开启 · 专注阅读标尺 · 16 页预载', pageX + 34, pageY + pageH - 24);
  } else if (scene.showcaseKind === 'library-ai') {
    ctx.fillStyle = '#bae6fd';
    ctx.font = '600 18px "Noto Serif SC", "PingFang SC", serif';
    ctx.fillText('ONE AI 伴读 · 零符号纯净精讲', cardX + 36, cardY + 50);

    ctx.fillStyle = 'rgba(203, 213, 225, 0.72)';
    ctx.font = '400 14px "PingFang SC", sans-serif';
    ctx.fillText('自动净化繁杂井号与星号，呈现出版物级整洁排印', cardX + 36, cardY + 78);

    drawRoundedRect(ctx, cardX + 36, cardY + 102, cardW - 72, 332, 16);
    ctx.fillStyle = 'rgba(250, 248, 244, 0.96)';
    ctx.fill();

    ctx.fillStyle = '#0369a1';
    ctx.font = '600 15px "PingFang SC", sans-serif';
    ctx.fillText('核心大意', cardX + 64, cardY + 144);

    ctx.fillStyle = '#1c1917';
    ctx.font = '400 16px "Noto Serif SC", "PingFang SC", serif';
    wrapCanvasText(
      ctx,
      '本节探讨经典著作在跨语境传播中的核心脉络，以凝练平实的笔调揭示作者反复呼应的思想支点。',
      cardX + 64,
      cardY + 174,
      cardW - 128,
      27,
      3
    );

    ctx.fillStyle = '#0369a1';
    ctx.font = '600 15px "PingFang SC", sans-serif';
    ctx.fillText('重点词句', cardX + 64, cardY + 258);

    ctx.fillStyle = '#292524';
    ctx.font = '400 15.5px "PingFang SC", sans-serif';
    ctx.fillText('· 语境义理：结合前后章节精确区分字面义与引申义', cardX + 64, cardY + 288);
    ctx.fillText('· 句式结构：清晰拆解复合长句的主干与递进关系', cardX + 64, cardY + 320);

    ctx.fillStyle = '#0369a1';
    ctx.font = '600 15px "PingFang SC", sans-serif';
    ctx.fillText('全书关联问答', cardX + 64, cardY + 366);

    ctx.fillStyle = '#44403c';
    ctx.font = '400 15px "PingFang SC", sans-serif';
    ctx.fillText('已自动检索全书章节脉络，随时追问并精准定位出处页码。', cardX + 64, cardY + 396);
  } else if (scene.showcaseKind === 'language') {
    ctx.fillStyle = '#67e8f9';
    ctx.font = '600 18px "Noto Serif SC", "PingFang SC", serif';
    ctx.fillText('语言学习中心 · 科学精修实验室', cardX + 36, cardY + 52);

    drawRoundedRect(ctx, cardX + 36, cardY + 84, cardW - 72, 168, 16);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(103, 232, 249, 0.35)';
    ctx.stroke();

    ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
    ctx.font = '500 13px "PingFang SC", sans-serif';
    ctx.fillText('SM-2 间隔记忆卡片 · 阿拉伯语 / 英语 / 多语精修', cardX + 58, cardY + 116);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 32px "Amiri", "Noto Serif SC", serif';
    ctx.fillText('السَّلَامُ عَلَيْكُمْ  ·  Peace upon you', cardX + 58, cardY + 168);

    ctx.fillStyle = '#7dd3fc';
    ctx.font = '400 15px "PingFang SC", sans-serif';
    ctx.fillText('愿平安降临于你 · 一键跟读评测 · 自动规划下次复习节点', cardX + 58, cardY + 218);

    drawRoundedRect(ctx, cardX + 36, cardY + 276, cardW - 72, 154, 16);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '500 15px "PingFang SC", sans-serif';
    ctx.fillText('原声影子跟读实验室 · 0.75x / 1.0x / 1.25x 精细调速', cardX + 58, cardY + 310);

    const barCount = 34;
    for (let i = 0; i < barCount; i++) {
      const bx = cardX + 58 + i * 14;
      const wave = Math.abs(Math.sin(localProgress * 10 + i * 0.42)) * 46 + 10;
      drawRoundedRect(ctx, bx, cardY + 372 - wave / 2, 6, wave, 3);
      ctx.fillStyle = i < barCount * localProgress ? '#67e8f9' : 'rgba(148, 163, 184, 0.35)';
      ctx.fill();
    }
  } else {
    ctx.fillStyle = '#bae6fd';
    ctx.font = '600 18px "Noto Serif SC", "PingFang SC", serif';
    ctx.fillText('一切回归纯粹与高效', cardX + 36, cardY + 56);

    const specs = [
      { k: '统一清晰导航', v: '主页与各功能殿堂保持一致结构，一键直达零迷路' },
      { k: '典藏阅读体验', v: '3.0x 超清 PDF、护眼光学纸张与零符号纯净 AI 精讲' },
      { k: '专属钥匙机制', v: 'Boss 唯一主控签发月度 / 季度 / 年度加密解锁码' },
      { k: '国内流畅访问', v: '本地同源字体与渲染引擎，摒弃海外慢速图源阻塞' },
    ];
    specs.forEach((s, i) => {
      const sy = cardY + 104 + i * 82;
      ctx.fillStyle = '#f8fafc';
      ctx.font = '600 19px "PingFang SC", sans-serif';
      ctx.fillText(s.k, cardX + 36, sy);
      ctx.fillStyle = 'rgba(203, 213, 225, 0.8)';
      ctx.font = '400 15px "PingFang SC", sans-serif';
      ctx.fillText(s.v, cardX + 36, sy + 28);
      if (i < specs.length - 1) {
        ctx.fillStyle = 'rgba(255,255,255,0.09)';
        ctx.fillRect(cardX + 36, sy + 48, cardW - 72, 1);
      }
    });
  }

  ctx.restore();
}

function renderCinemaFrame(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  images: Record<string, HTMLImageElement>
) {
  const W = 1920;
  const H = 1080;
  ctx.fillStyle = '#050a14';
  ctx.fillRect(0, 0, W, H);

  const activeIdx = Math.max(
    0,
    FILM_SCENES.findIndex((s) => timeSec >= s.startSec && timeSec < s.endSec)
  );
  const scene = FILM_SCENES[activeIdx] || FILM_SCENES[FILM_SCENES.length - 1];
  const prevScene = activeIdx > 0 ? FILM_SCENES[activeIdx - 1] : null;
  const sceneDur = Math.max(0.1, scene.endSec - scene.startSec);
  const localT = Math.max(0, Math.min(1, (timeSec - scene.startSec) / sceneDur));

  const crossfadeDur = 0.85;
  const elapsedInScene = timeSec - scene.startSec;
  const fadeAlpha = prevScene ? Math.min(1, elapsedInScene / crossfadeDur) : Math.min(1, timeSec / 0.9);
  const endFadeOut = timeSec > TOTAL_DURATION_SEC - 1.0 ? Math.max(0, (TOTAL_DURATION_SEC - timeSec) / 1.0) : 1;

  const drawBgScene = (sc: FilmScene, progress: number, alpha: number) => {
    const img = images[sc.imageSrc];
    if (!img || !img.complete || !img.naturalWidth) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    const smoothP = easeInOutSine(progress);
    const zoom = sc.zoomFrom + (sc.zoomTo - sc.zoomFrom) * smoothP;
    const panX = sc.panXFrom + (sc.panXTo - sc.panXFrom) * smoothP;
    const panY = sc.panYFrom + (sc.panYTo - sc.panYFrom) * smoothP;

    const imgAspect = img.naturalWidth / img.naturalHeight;
    const canvasAspect = W / H;
    let drawW = W;
    let drawH = H;
    if (imgAspect > canvasAspect) {
      drawH = H * zoom;
      drawW = drawH * imgAspect;
    } else {
      drawW = W * zoom;
      drawH = drawW / imgAspect;
    }
    const dx = (W - drawW) / 2 + panX;
    const dy = (H - drawH) / 2 + panY;
    ctx.drawImage(img, dx, dy, drawW, drawH);
    ctx.restore();
  };

  if (prevScene && fadeAlpha < 1) {
    drawBgScene(prevScene, 1, 1);
  }
  drawBgScene(scene, localT, fadeAlpha);

  const leftScrim = ctx.createLinearGradient(0, 0, W * 0.72, 0);
  leftScrim.addColorStop(0, 'rgba(4, 10, 20, 0.86)');
  leftScrim.addColorStop(0.55, 'rgba(4, 10, 20, 0.56)');
  leftScrim.addColorStop(1, 'rgba(4, 10, 20, 0.16)');
  ctx.fillStyle = leftScrim;
  ctx.fillRect(0, 0, W, H);

  const bottomScrim = ctx.createLinearGradient(0, H * 0.62, 0, H);
  bottomScrim.addColorStop(0, 'rgba(4, 10, 20, 0)');
  bottomScrim.addColorStop(1, 'rgba(4, 10, 20, 0.88)');
  ctx.fillStyle = bottomScrim;
  ctx.fillRect(0, H * 0.62, W, H * 0.38);

  ctx.fillStyle = '#030711';
  ctx.fillRect(0, 0, W, 62);
  ctx.fillRect(0, H - 62, W, 62);

  ctx.save();
  ctx.globalAlpha = 0.88 * endFadeOut;
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 18px "PingFang SC", "Noto Sans SC", sans-serif';
  ctx.fillText('EARTH ONE', 92, 38);

  ctx.fillStyle = 'rgba(186, 230, 253, 0.68)';
  ctx.font = '400 14px "PingFang SC", sans-serif';
  ctx.fillText('官方功能宣传片 · 图书馆旗舰版', 220, 38);

  ctx.textAlign = 'right';
  ctx.fillStyle = scene.accentHex;
  ctx.font = '600 16px "JetBrains Mono", monospace';
  ctx.fillText(`${scene.chapterNo} / 06`, W - 92, 38);
  ctx.textAlign = 'left';
  ctx.restore();

  const textEnter = easeOutCubic(Math.min(1, elapsedInScene / 0.65));
  const textExit = localT > 0.9 ? Math.max(0, (1 - localT) / 0.1) : 1;
  const textAlpha = Math.min(textEnter, textExit) * endFadeOut;
  const textOffsetY = (1 - textEnter) * 26;

  ctx.save();
  ctx.globalAlpha = textAlpha;

  ctx.fillStyle = scene.accentHex;
  ctx.fillRect(108, 294 + textOffsetY, 36, 2.5);
  ctx.font = '600 20px "PingFang SC", "Noto Sans SC", sans-serif';
  ctx.fillText(scene.chapterLabel, 158, 302 + textOffsetY);

  ctx.fillStyle = '#ffffff';
  ctx.font = '600 72px "Noto Serif SC", "Songti SC", "PingFang SC", serif';
  const afterHeadY = wrapCanvasText(ctx, scene.headline, 108, 404 + textOffsetY, 960, 92, 2);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
  ctx.font = '400 26px "PingFang SC", "Noto Sans SC", sans-serif';
  const afterSubY = wrapCanvasText(ctx, scene.subline, 108, afterHeadY + 24, 920, 42, 3);

  ctx.fillStyle = scene.accentHex;
  ctx.font = '500 20px "PingFang SC", "Noto Sans SC", sans-serif';
  const metaJoined = scene.highlights.join('   ·   ');
  wrapCanvasText(ctx, metaJoined, 108, afterSubY + 46, 940, 34, 2);
  ctx.restore();

  drawFeatureShowcaseVignette(ctx, scene, localT, textExit * endFadeOut);

  const railX = 92;
  const railW = W - 184;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fillRect(railX, H - 32, railW, 3);
  ctx.fillStyle = scene.accentHex;
  ctx.fillRect(railX, H - 32, railW * (timeSec / TOTAL_DURATION_SEC), 3);
}

class AmbientCinemaSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private timerId: number | null = null;
  private step = 0;
  private muted = false;

  start(forRecording = false): MediaStream | null {
    this.stop();
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return null;
    const ctx = new AudioCtx();
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.18;
    master.connect(ctx.destination);

    let dest: MediaStreamAudioDestinationNode | null = null;
    if (forRecording && typeof ctx.createMediaStreamDestination === 'function') {
      dest = ctx.createMediaStreamDestination();
      master.connect(dest);
    }

    this.ctx = ctx;
    this.masterGain = master;
    this.step = 0;

    const chords = [
      [130.81, 196.0, 246.94, 293.66, 392.0],
      [110.0, 164.81, 220.0, 261.63, 329.63],
      [87.31, 130.81, 174.61, 220.0, 293.66],
      [98.0, 146.83, 196.0, 246.94, 329.63],
    ];
    const arpNotes = [523.25, 587.33, 659.25, 783.99, 659.25, 587.33, 523.25, 392.0];

    const triggerChord = () => {
      if (!this.ctx || !this.masterGain) return;
      const now = this.ctx.currentTime;
      const chord = chords[this.step % chords.length];
      chord.forEach((freq, idx) => {
        if (!this.ctx || !this.masterGain) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        const filter = this.ctx.createBiquadFilter();
        osc.type = idx === 0 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(920, now);

        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(idx === 0 ? 0.24 : 0.085, now + 0.9);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 4.4);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + 4.5);
      });

      for (let n = 0; n < 4; n++) {
        const noteTime = now + n * 1.05 + 0.2;
        const freq = arpNotes[(this.step * 2 + n) % arpNotes.length];
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, noteTime);
        gain.gain.setValueAtTime(0.0001, noteTime);
        gain.gain.linearRampToValueAtTime(0.06, noteTime + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0008, noteTime + 1.8);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(noteTime);
        osc.stop(noteTime + 1.85);
      }
      this.step += 1;
    };

    triggerChord();
    this.timerId = window.setInterval(triggerChord, 4200);
    return dest ? dest.stream : null;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.18, this.ctx.currentTime, 0.08);
    }
  }

  stop() {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.masterGain = null;
  }
}

export const PromoFilmModal: React.FC<PromoFilmModalProps> = ({
  isOpen,
  onClose,
  lang,
  onJumpToFeature,
}) => {
  const isZh = lang !== 'en';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imagesRef = useRef<Record<string, HTMLImageElement>>({});
  const synthRef = useRef<AmbientCinemaSynth | null>(null);
  const rafRef = useRef<number>(0);
  const lastTickRef = useRef<number>(0);
  const timeRef = useRef<number>(0);

  const [isPlaying, setIsPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [assetsReady, setAssetsReady] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const uniqueUrls = Array.from(new Set(FILM_SCENES.map((s) => s.imageSrc)));
    let loaded = 0;

    const markLoaded = () => {
      loaded += 1;
      if (!cancelled && loaded >= uniqueUrls.length) {
        setAssetsReady(true);
      }
    };

    uniqueUrls.forEach((url) => {
      if (imagesRef.current[url]?.complete) {
        markLoaded();
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = markLoaded;
      img.onerror = markLoaded;
      img.src = url;
      imagesRef.current[url] = img;
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      synthRef.current?.stop();
      setExporting(false);
      setExportMessage(null);
      return;
    }
    timeRef.current = 0;
    setCurrentTime(0);
    setIsPlaying(true);

    if (!synthRef.current) synthRef.current = new AmbientCinemaSynth();
    synthRef.current.setMuted(muted);
    synthRef.current.start(false);

    return () => {
      synthRef.current?.stop();
    };
  }, [isOpen]);

  useEffect(() => {
    synthRef.current?.setMuted(muted);
  }, [muted]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) onClose();
      if (e.key === ' ' && !exporting) {
        e.preventDefault();
        setIsPlaying((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, exporting, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    lastTickRef.current = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.08, Math.max(0, (now - lastTickRef.current) / 1000));
      lastTickRef.current = now;

      if (isPlaying && !exporting) {
        timeRef.current += dt;
        if (timeRef.current >= TOTAL_DURATION_SEC) {
          timeRef.current = 0;
        }
        setCurrentTime(timeRef.current);
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (ctx) {
        renderCinemaFrame(ctx, timeRef.current, imagesRef.current);
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [isOpen, isPlaying, exporting, assetsReady]);

  const seekTo = useCallback((sec: number) => {
    const clamped = Math.max(0, Math.min(TOTAL_DURATION_SEC - 0.05, sec));
    timeRef.current = clamped;
    setCurrentTime(clamped);
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) renderCinemaFrame(ctx, clamped, imagesRef.current);
  }, []);

  const handleExportVideo = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas || exporting) return;
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      setExportMessage(isZh ? '当前浏览器暂不支持直接导出视频，请使用桌面端 Chrome / Edge。' : 'Video export requires Chrome or Edge.');
      return;
    }

    setExporting(true);
    setExportProgress(0);
    setExportMessage(isZh ? '正在实时渲染并封装 1080P 高清宣传片视频（约 36 秒）…' : 'Rendering 1080p HD film…');
    setIsPlaying(false);

    try {
      const videoStream = canvas.captureStream(30);
      if (!synthRef.current) synthRef.current = new AmbientCinemaSynth();
      synthRef.current.setMuted(false);
      const audioStream = synthRef.current.start(true);

      const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
      if (audioStream) {
        tracks.push(...audioStream.getAudioTracks());
      }
      const combined = new MediaStream(tracks);

      const preferredTypes = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
        'video/mp4',
      ];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = new MediaRecorder(combined, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 6_500_000,
      });

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
        };
      });

      recorder.start(250);
      const startMs = performance.now();

      await new Promise<void>((resolve) => {
        const stepRender = () => {
          const elapsed = (performance.now() - startMs) / 1000;
          const t = Math.min(TOTAL_DURATION_SEC, elapsed);
          timeRef.current = t;
          setCurrentTime(t);
          setExportProgress(Math.min(99, Math.round((t / TOTAL_DURATION_SEC) * 100)));
          const ctx = canvas.getContext('2d');
          if (ctx) renderCinemaFrame(ctx, t, imagesRef.current);

          if (elapsed >= TOTAL_DURATION_SEC) {
            resolve();
          } else {
            requestAnimationFrame(stepRender);
          }
        };
        requestAnimationFrame(stepRender);
      });

      recorder.stop();
      const blob = await donePromise;
      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `EARTH-ONE-宣传片-图书馆旗舰版.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);

      setExportProgress(100);
      setExportMessage(
        isZh
          ? `高清宣传片已导出保存（${(blob.size / (1024 * 1024)).toFixed(1)} MB · ${ext.toUpperCase()}）`
          : `HD Promo Video saved (${(blob.size / (1024 * 1024)).toFixed(1)} MB)`
      );
      setIsPlaying(true);
    } catch (err: any) {
      setExportMessage(err?.message || (isZh ? '视频导出中断，请重试。' : 'Export interrupted.'));
    } finally {
      setExporting(false);
    }
  }, [exporting, isZh]);

  if (!isOpen) return null;

  const activeSceneIdx = Math.max(
    0,
    FILM_SCENES.findIndex((s) => currentTime >= s.startSec && currentTime < s.endSec)
  );
  const activeScene = FILM_SCENES[activeSceneIdx] || FILM_SCENES[0];

  const formatTime = (sec: number) => {
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? 'EARTH ONE 官方宣传片' : 'EARTH ONE Official Film'}
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/88 p-3 sm:p-6 backdrop-blur-xl"
    >
      <div className="relative flex w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-white/14 bg-[#060d18] text-slate-100 shadow-[0_32px_90px_rgba(0,0,0,0.75)]">
        <div className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <Film className="h-4 w-4 shrink-0 text-sky-300" />
            <h2 className="truncate text-sm font-semibold tracking-wide text-white">
              {isZh ? 'EARTH ONE 官方功能宣传片 · 典藏图书馆特辑' : 'EARTH ONE Official Showcase Film'}
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportVideo()}
              disabled={exporting}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-3 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
            >
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span className="whitespace-nowrap">
                {exporting
                  ? `${isZh ? '录制中' : 'Exporting'} ${exportProgress}%`
                  : isZh
                    ? '导出高清视频'
                    : 'Export HD Video'}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={exporting}
              aria-label={isZh ? '关闭宣传片' : 'Close film'}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/12 text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="relative aspect-video w-full bg-[#030711]">
          <canvas
            ref={canvasRef}
            width={1920}
            height={1080}
            onClick={() => !exporting && setIsPlaying((p) => !p)}
            className="h-full w-full cursor-pointer object-contain"
          />

          {!assetsReady && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#030711]/90 text-xs text-slate-300">
              <Loader2 className="h-6 w-6 animate-spin text-sky-300" />
              <span>{isZh ? '正在加载高清影片素材…' : 'Loading HD cinema assets…'}</span>
            </div>
          )}

          {exportMessage && (
            <div className="absolute left-4 top-4 rounded-xl border border-sky-300/30 bg-[#051020]/90 px-3.5 py-2 text-xs text-sky-100 backdrop-blur-md">
              {exportMessage}
            </div>
          )}
        </div>

        <div className="space-y-3 border-t border-white/10 bg-[#081120] px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={exporting}
              onClick={() => setIsPlaying((p) => !p)}
              aria-label={isPlaying ? '暂停' : '播放'}
              className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-white/10 text-white transition hover:bg-white/18 disabled:opacity-40"
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </button>

            <button
              type="button"
              disabled={exporting}
              onClick={() => {
                seekTo(0);
                setIsPlaying(true);
              }}
              aria-label="重播"
              className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            <div className="flex flex-1 items-center gap-2.5">
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                {formatTime(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={TOTAL_DURATION_SEC}
                step={0.1}
                disabled={exporting}
                value={currentTime}
                onChange={(e) => seekTo(Number(e.target.value))}
                aria-label="播放进度"
                className="h-1.5 flex-1 cursor-pointer accent-sky-400"
              />
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                {formatTime(TOTAL_DURATION_SEC)}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? '开启配乐' : '静音'}
              className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4 text-sky-300" />}
            </button>

            {onJumpToFeature && activeScene.targetTab && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToFeature(activeScene.targetTab || 'library');
                }}
                className="hidden sm:inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-sky-300/30 bg-sky-400/12 px-3 text-xs font-medium text-sky-200 transition hover:bg-sky-400/22"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span className="whitespace-nowrap">
                  {activeScene.targetTab === 'library'
                    ? '立即体验图书馆'
                    : activeScene.targetTab === 'arabic-learning'
                      ? '进入语言中心'
                      : '体验当前功能'}
                </span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
            {FILM_SCENES.map((sc, idx) => {
              const active = idx === activeSceneIdx;
              return (
                <button
                  key={sc.id}
                  type="button"
                  disabled={exporting}
                  onClick={() => seekTo(sc.startSec + 0.05)}
                  className={`flex cursor-pointer flex-col items-start rounded-xl border px-2.5 py-2 text-left transition ${
                    active
                      ? 'border-sky-400/50 bg-sky-400/14 text-white'
                      : 'border-white/8 bg-white/[0.03] text-slate-400 hover:border-white/20 hover:text-slate-200'
                  }`}
                >
                  <span className="font-mono text-[10px] tabular-nums opacity-70">{sc.chapterNo}</span>
                  <span className="mt-0.5 line-clamp-1 text-[11.5px] font-medium">{sc.headline}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

export default PromoFilmModal;
