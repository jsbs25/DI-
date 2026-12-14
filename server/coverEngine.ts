// ONE 封面引擎：为无源站封面的典籍生成博物馆级 SVG 书封。
// 严格遵循自然比例与原生排版：阿语强制 RTL、按词换行、禁用拉伸变形（textLength）与断字字距。

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** 剥离阿语变音符（Tashkeel）与拉长符（Tatweel），准确衡量视觉字宽 */
function visualLength(s: string): number {
  return s.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "").length;
}

const PALETTES: Record<string, { bg: string; bg2: string; ink: string; accent: string }> = {
  ar: { bg: "#174B3A", bg2: "#103529", ink: "#F5F2EA", accent: "#CFAF73" },
  zh: { bg: "#2B323A", bg2: "#1F252C", ink: "#F7F3EA", accent: "#C9AD82" },
  en: { bg: "#323A34", bg2: "#242B26", ink: "#F6F2E9", accent: "#C9BA9B" },
};

const PALETTE_LIST: Record<string, { bg: string; bg2: string; ink: string; accent: string }[]> = {
  ar: [
    { bg: "#174B3A", bg2: "#103529", ink: "#F4F1E8", accent: "#D0B074" }, // Malachite Heritage
    { bg: "#1A3259", bg2: "#122340", ink: "#F2F4F8", accent: "#D2B378" }, // Lapis Archival
    { bg: "#422E28", bg2: "#2E1F1B", ink: "#FAF5EC", accent: "#D6B78E" }, // Cordova Umber
    { bg: "#472B35", bg2: "#331D25", ink: "#FAF2F3", accent: "#DFB8C2" }, // Damask Plum
  ],
  zh: [
    { bg: "#2A323B", bg2: "#1D232A", ink: "#F6F2E8", accent: "#C9AC80" }, // Xuan Ink
    { bg: "#243830", bg2: "#1A2923", ink: "#F4F1E7", accent: "#C8B388" }, // Pine Folio
    { bg: "#5A241A", bg2: "#401811", ink: "#FAF0E6", accent: "#E3B67D" }, // Cinnabar Seal
    { bg: "#3A342C", bg2: "#29251F", ink: "#F7F3EA", accent: "#D2BE9B" }, // Archival Walnut
  ],
  en: [
    { bg: "#303A33", bg2: "#222A24", ink: "#F5F2EA", accent: "#C9BA9C" }, // Sage Linen
    { bg: "#473E34", bg2: "#332C25", ink: "#F8F4EC", accent: "#D8C6A5" }, // Warm Buckram
    { bg: "#493129", bg2: "#34221C", ink: "#FAF5ED", accent: "#DEC29D" }, // Terracotta Cloth
    { bg: "#1E382D", bg2: "#14271F", ink: "#F1F6F2", accent: "#CEAF72" }, // Forest Ink
  ],
};

function pattern(kind: string, accent: string): string {
  if (kind === "ar") {
    // 典雅几何八角星底纹（低对比不抢书名）
    let shapes = "";
    for (let x = 56; x < 360; x += 72) {
      for (let y = 64; y < 550; y += 72) {
        shapes += `<g transform="translate(${x},${y})" opacity="0.11"><rect x="-16" y="-16" width="32" height="32" fill="none" stroke="${accent}" stroke-width="0.9"/><rect x="-16" y="-16" width="32" height="32" fill="none" stroke="${accent}" stroke-width="0.9" transform="rotate(45)"/></g>`;
      }
    }
    return shapes;
  }
  if (kind === "history") {
    return `<g opacity="0.14" stroke="${accent}" fill="none"><path d="M24,475 C110,432 165,498 245,456 S345,416 376,445"/><path d="M24,508 C115,468 175,526 255,488 S350,448 376,476"/><circle cx="308" cy="126" r="38"/><circle cx="308" cy="126" r="24"/><path d="M308,76 V176 M258,126 H358"/></g>`;
  }
  if (kind === "philosophy") {
    return `<g opacity="0.14" stroke="${accent}" fill="none"><circle cx="200" cy="264" r="114"/><circle cx="200" cy="264" r="76"/><line x1="64" y1="472" x2="336" y2="472"/></g>`;
  }
  return `<g opacity="0.2" stroke="${accent}"><line x1="48" y1="96" x2="352" y2="96"/><line x1="48" y1="504" x2="352" y2="504"/></g>`;
}

/** 按自然词界换行：阿语与英语严格按空格分词，绝不拦腰切断单词；中文按自然字宽折行 */
export function wrapTitle(title: string, lang: "ar" | "zh" | "en"): string[] {
  const clean = (title || "ONE")
    .replace(/\.(pdf|epub|txt|md)$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (lang === "ar" || lang === "en") {
    const maxVis = lang === "ar" ? 16 : 18;
    const words = clean.split(" ").filter(Boolean);
    const lines: string[] = [];
    let current = "";

    for (const word of words) {
      if (!current) {
        current = word;
        continue;
      }
      const candidate = `${current} ${word}`;
      if (visualLength(candidate) <= maxVis) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
        if (lines.length === 3) break;
      }
    }
    if (current && lines.length < 4) {
      lines.push(current);
    }
    // 若最后一行仍有溢出长词，温和截断并保留省略号
    const consumedWords = lines.join(" ").split(" ").filter(Boolean).length;
    if (consumedWords < words.length && lines.length > 0) {
      const last = lines[lines.length - 1];
      lines[lines.length - 1] = visualLength(last) > maxVis - 2 ? `${last.slice(0, Math.max(4, last.length - 2))}…` : `${last}…`;
    }
    return lines.length > 0 ? lines : [clean.slice(0, 20)];
  }

  // 中文按字宽自然断行，优先在标点/间隔号处换行
  const maxZh = 9;
  const lines: string[] = [];
  let rest = clean;
  while (rest.length > maxZh && lines.length < 3) {
    let cut = maxZh;
    const punct = Math.max(rest.lastIndexOf("·", maxZh), rest.lastIndexOf("：", maxZh), rest.lastIndexOf(":", maxZh), rest.lastIndexOf(" ", maxZh));
    if (punct >= 4) cut = punct + 1;
    lines.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) {
    lines.push(rest.length > maxZh + 2 ? `${rest.slice(0, maxZh + 1)}…` : rest);
  }
  return lines.length > 0 ? lines : [clean];
}

export function coverSvg(title: string, author: string, lang: string, category: string): string {
  const cleanTitle = (title || "ONE").trim();
  const language: "ar" | "zh" | "en" = /[\u0600-\u06FF]/.test(cleanTitle)
    ? "ar"
    : /[\u4e00-\u9fff]/.test(cleanTitle)
      ? "zh"
      : lang === "ar" || lang === "zh"
        ? lang
        : "en";

  const palettes = PALETTE_LIST[language] || [PALETTES.en];
  const palette = palettes[hash(cleanTitle) % palettes.length];
  const kind =
    language === "ar"
      ? "ar"
      : category === "历史"
        ? "history"
        : category === "哲学" || category === "思想"
          ? "philosophy"
          : "literature";

  const lines = wrapTitle(cleanTitle, language);
  const longestVis = Math.max(...lines.map(visualLength), 1);

  const fontSize =
    language === "ar"
      ? longestVis <= 10
        ? 36
        : longestVis <= 14
          ? 31
          : longestVis <= 18
            ? 26
            : 22
      : language === "zh"
        ? longestVis <= 6
          ? 38
          : longestVis <= 8
            ? 33
            : 27
        : longestVis <= 11
          ? 34
          : longestVis <= 16
            ? 28
            : 23;

  const fontFamily =
    language === "ar"
      ? "\x27Amiri\x27,\x27Noto Naskh Arabic\x27,\x27Traditional Arabic\x27,serif"
      : language === "zh"
        ? "\x27Noto Serif SC\x27,\x27Songti SC\x27,serif"
        : "Georgia,\x27Times New Roman\x27,serif";

  const lineHeight = language === "ar" ? fontSize * 1.62 : fontSize * 1.48;
  const totalTextHeight = (lines.length - 1) * lineHeight;
  const startY = Math.round(256 - totalTextHeight / 2);
  const rtlAttrs = language === "ar" ? ` direction="rtl" unicode-bidi="embed" letter-spacing="0"` : "";

  const titleSvg = lines
    .map(
      (line, i) =>
        `<text x="200" y="${Math.round(startY + i * lineHeight)}" text-anchor="middle" font-family="${fontFamily}" font-size="${fontSize}" font-weight="600" fill="${palette.ink}"${rtlAttrs}>${esc(line)}</text>`
    )
    .join("");

  const cleanAuthor = (author || "").trim().slice(0, 32);
  const authorRtl = /[\u0600-\u06FF]/.test(cleanAuthor);
  const authorFont = authorRtl
    ? "\x27Amiri\x27,\x27Noto Naskh Arabic\x27,serif"
    : fontFamily;
  const authorAttrs = authorRtl ? ` direction="rtl" unicode-bidi="embed" letter-spacing="0"` : "";
  const dividerY = Math.min(460, Math.round(startY + lines.length * lineHeight + 12));

  const authorSvg = cleanAuthor
    ? `<text x="200" y="532" text-anchor="middle" font-family="${authorFont}" font-size="${authorRtl ? 18 : 16}" fill="${palette.accent}" opacity="0.92"${authorAttrs}>${esc(cleanAuthor)}</text>`
    : "";

  const gradId = `g${hash(cleanTitle) % 997}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600"><defs><linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${palette.bg}"/><stop offset="100%" stop-color="${palette.bg2}"/></linearGradient></defs><rect width="400" height="600" fill="url(#${gradId})"/>${pattern(kind, palette.accent)}<rect x="18" y="18" width="364" height="564" fill="none" stroke="${palette.accent}" stroke-opacity="0.52" stroke-width="1"/><rect x="26" y="26" width="348" height="548" fill="none" stroke="${palette.accent}" stroke-opacity="0.24" stroke-width="0.8"/><circle cx="200" cy="78" r="4" fill="#B8381F" opacity="0.9"/>${titleSvg}<line x1="164" y1="${dividerY}" x2="236" y2="${dividerY}" stroke="${palette.accent}" stroke-width="1.5" stroke-opacity="0.85"/>${authorSvg}<text x="200" y="568" text-anchor="middle" font-family="Georgia,serif" font-size="11.5" letter-spacing="4" fill="${palette.accent}" opacity="0.72">ONE</text></svg>`;
}

export function generatedCoverUrl(book: {
  title: string;
  author: string;
  language: string;
  category: string;
}): string {
  const params = new URLSearchParams({
    v: "2",
    t: book.title.slice(0, 120),
    a: (book.author || "").slice(0, 60),
    l: book.language,
    c: book.category,
  });
  return `/api/library/cover.svg?${params.toString()}`;
}
