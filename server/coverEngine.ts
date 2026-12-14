// ONE 封面引擎（Boss 2026-12-14）：没源站封面的书，按语言+类别自动生成
// SVG 书法封面。真字体排书名作者（不靠 AI 生图写字，不会写错字），
// 阿语古典几何纹样、文学编辑排版、哲学抽象线条、历史手稿地图感。
// 免费自有模板，无钥匙。

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const PALETTES: Record<string, { bg: string; ink: string; accent: string }[]> = {
  ar: [
    { bg: '#175C46', ink: '#EAF4EE', accent: '#C9A96A' },
    { bg: '#1B3560', ink: '#EDF1F6', accent: '#C9A96A' },
    { bg: '#3C2F2B', ink: '#F7F3EA', accent: '#D1B38A' },
    { bg: '#472E36', ink: '#FAF2F3', accent: '#E3B7C2' },
  ],
  zh: [
    { bg: '#2C343A', ink: '#F5F1E8', accent: '#C6A87C' },
    { bg: '#263830', ink: '#F3F0E6', accent: '#C5B083' },
    { bg: '#5C2418', ink: '#F6ECE2', accent: '#E8B87A' },
    { bg: '#2D3140', ink: '#F2EFE8', accent: '#C4B79C' },
  ],
  en: [
    { bg: '#333C35', ink: '#F4F1E9', accent: '#C7B89A' },
    { bg: '#4A4338', ink: '#F8F5ED', accent: '#D8C7A6' },
    { bg: '#47332C', ink: '#FAF6EE', accent: '#DFC5A0' },
    { bg: '#1E3A2E', ink: '#EFF6F1', accent: '#C9A96A' },
  ],
};

function pattern(kind: string, accent: string): string {
  if (kind === 'ar') {
    // 古典几何：八角星网格
    let shapes = '';
    for (let x = 40; x < 400; x += 72) {
      for (let y = 40; y < 600; y += 72) {
        shapes += `<g transform="translate(${x},${y})" opacity="0.16"><rect x="-18" y="-18" width="36" height="36" fill="none" stroke="${accent}"/><rect x="-18" y="-18" width="36" height="36" fill="none" stroke="${accent}" transform="rotate(45)"/></g>`;
      }
    }
    return shapes;
  }
  if (kind === 'history') {
    return `<g opacity="0.18" stroke="${accent}" fill="none"><path d="M0,470 C90,420 150,500 230,455 S360,400 400,440"/><path d="M0,510 C100,465 170,535 260,495 S370,445 400,480"/><circle cx="310" cy="130" r="46"/><circle cx="310" cy="130" r="30"/><path d="M310,70 V190 M250,130 H370"/></g>`;
  }
  if (kind === 'philosophy') {
    return `<g opacity="0.2" stroke="${accent}" fill="none"><circle cx="200" cy="250" r="120"/><circle cx="200" cy="250" r="78"/><line x1="60" y1="470" x2="340" y2="470"/><line x1="200" y1="130" x2="200" y2="370"/></g>`;
  }
  // 文学/默认：编辑排版细线
  return `<g opacity="0.22" stroke="${accent}"><line x1="44" y1="92" x2="356" y2="92"/><line x1="44" y1="508" x2="356" y2="508"/></g>`;
}

function wrapTitle(title: string, lang: string): string[] {
  const clean = title.replace(/\.(pdf|epub|txt|md)$/i, '').replace(/[_]+/g, ' ').trim();
  const max = lang === 'en' ? 18 : 9;
  const lines: string[] = [];
  let rest = clean;
  while (rest.length > max && lines.length < 4) {
    let cut = max;
    if (lang === 'en') {
      const space = rest.lastIndexOf(' ', max);
      if (space > 6) cut = space;
    }
    lines.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) lines.push(rest);
  return lines.slice(0, 5);
}

export function coverSvg(title: string, author: string, lang: string, category: string): string {
  const language = lang === 'ar' || lang === 'zh' ? lang : 'en';
  const palettes = PALETTES[language];
  const palette = palettes[hash(title || 'ONE') % palettes.length];
  const kind = language === 'ar' ? 'ar' : category === '历史' ? 'history' : category === '哲学' || category === '思想' ? 'philosophy' : 'literature';
  const lines = wrapTitle(title || 'ONE', language);
  const longest = Math.max(...lines.map(l => l.length), 1);
  const fontSize = longest <= 7 ? 38 : longest <= 9 ? 33 : longest <= 13 ? 28 : 23;
  const fontFamily = language === 'ar'
    ? "'Amiri','Noto Naskh Arabic',serif"
    : language === 'zh'
      ? "'Noto Serif SC','Songti SC',serif"
      : "Georgia,'Times New Roman',serif";
  const startY = 250 - (lines.length - 1) * (fontSize * 0.72);
  const titleSvg = lines.map((line, i) =>
    `<text x="200" y="${startY + i * fontSize * 1.45}" text-anchor="middle" font-family="${fontFamily}" font-size="${fontSize}" font-weight="600" fill="${palette.ink}" textLength="${Math.min(320, line.length * fontSize * (language === 'en' ? 0.55 : 1.02))}" lengthAdjust="spacingAndGlyphs">${esc(line)}</text>`
  ).join('');
  const authorSvg = author
    ? `<text x="200" y="548" text-anchor="middle" font-family="${fontFamily}" font-size="19" fill="${palette.accent}">${esc(author.slice(0, 24))}</text>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600">
<rect width="400" height="600" fill="${palette.bg}"/>
${pattern(kind, palette.accent)}
<rect x="18" y="18" width="364" height="564" fill="none" stroke="${palette.accent}" stroke-opacity="0.55"/>
<rect x="26" y="26" width="348" height="548" fill="none" stroke="${palette.accent}" stroke-opacity="0.28"/>
<circle cx="200" cy="86" r="5" fill="#B8381F"/>
${titleSvg}
<line x1="160" y1="${startY + lines.length * fontSize * 1.45 + 6}" x2="240" y2="${startY + lines.length * fontSize * 1.45 + 6}" stroke="${palette.accent}" stroke-width="2"/>
${authorSvg}
<text x="200" y="578" text-anchor="middle" font-family="Georgia,serif" font-size="13" letter-spacing="4" fill="${palette.accent}" opacity="0.85">ONE</text>
</svg>`;
}

export function generatedCoverUrl(book: { title: string; author: string; language: string; category: string }): string {
  const params = new URLSearchParams({ t: book.title.slice(0, 120), a: (book.author || '').slice(0, 60), l: book.language, c: book.category });
  return `/api/library/cover.svg?${params.toString()}`;
}
