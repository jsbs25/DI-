/**
 * ONE LIBRARY INTELLIGENCE · PDF 页图渲染（第 4 批 OCR 接线，审查 #10）
 *
 * 把扫描 PDF 的指定页渲染成 PNG Buffer，交给 ocr.ts 的 ocrDocumentPages 识别。
 * 实现：pdfjs-dist legacy（已在 package.json）+ @napi-rs/canvas（pdfjs-dist 的
 * optionalDependency，Node 侧渲染实现，本地实测可跑：612×792 页 @2x → 1224×1584 PNG）。
 *
 * 纪律：
 * - 逐页串行渲染，单页画布宽度上限 MAX_RENDER_WIDTH，防小服务器内存峰值；
 * - 任一依赖不可用 → 抛 PdfRenderUnavailableError，调用方如实报错，
 *   文档保持 needs_ocr，绝不产出假页图；
 * - 渲染完销毁 pdf 文档对象，释放内存。
 */
import { createRequire } from 'node:module';

export class PdfRenderUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfRenderUnavailableError';
  }
}

/**
 * pdf.js 在 Node 侧解 JBIG2/JPX（扫描书最常见的两种压缩）必须拿到 wasmUrl，
 * 否则 getDocument 渲染时图片解码失败、整页空白（2026-11-30 实测：
 * 856 页阿拉伯语扫描书每页都是 JBIG2，无 wasmUrl 时全部解码失败）。
 * 路径从 pdfjs-dist 包位置解析，拿不到就返回 undefined 走 pdf.js 默认行为。
 */
export function pdfjsAssetParams(): Record<string, unknown> {
  return { cMapPacked: true, ...pdfjsAssetUrls() };
}

function pdfjsAssetUrls(): Record<string, string> {
  try {
    const req = createRequire(import.meta.url);
    const pkgPath = req.resolve('pdfjs-dist/package.json');
    const root = pkgPath.replace(/package\.json$/, '');
    const slash = root.endsWith('/') ? '' : '/';
    return {
      wasmUrl: `${root}${slash}wasm/`,
      cMapUrl: `${root}${slash}cmaps/`,
      standardFontDataUrl: `${root}${slash}standard_fonts/`,
      iccUrl: `${root}${slash}iccs/`,
    };
  } catch {
    return {};
  }
}

const MAX_RENDER_WIDTH = 2000;
const DEFAULT_SCALE = 2;

export interface RenderPdfPagesResult {
  /** 页码（1 起）→ PNG Buffer */
  pageImages: Map<number, Buffer>;
  pageCount: number;
}

/**
 * 渲染指定页（1 起页码）。pages 为空时渲染全部页（调用方应先用 parsePdf
 * 找出 emptyPages 再传进来，避免整本渲染浪费内存）。
 */
export async function renderPdfPages(
  buffer: Buffer,
  pages: number[],
  scale: number = DEFAULT_SCALE,
): Promise<RenderPdfPagesResult> {
  let pdfjs: any;
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  } catch (err) {
    throw new PdfRenderUnavailableError(
      `pdfjs-dist 加载失败：${err instanceof Error ? err.message : String(err)}`,
    );
  }
  let createCanvas: any;
  try {
    ({ createCanvas } = await import('@napi-rs/canvas'));
  } catch (err) {
    throw new PdfRenderUnavailableError(
      `@napi-rs/canvas 未安装，PDF 页图渲染不可用：${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (typeof createCanvas !== 'function') {
    throw new PdfRenderUnavailableError('@napi-rs/canvas 未提供 createCanvas，PDF 页图渲染不可用');
  }

  let pdf: any;
  try {
    pdf = await pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: false,
      cMapPacked: true,
      ...pdfjsAssetUrls(),
    }).promise;
  } catch (err) {
    throw new Error(`PDF 打开失败：${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    const pageCount = Number(pdf.numPages) || 0;
    const wanted = (pages.length > 0 ? pages : Array.from({ length: pageCount }, (_, i) => i + 1))
      .filter((p) => Number.isInteger(p) && p >= 1 && p <= pageCount)
      .sort((a, b) => a - b);
    const pageImages = new Map<number, Buffer>();
    for (const p of wanted) {
      const page = await pdf.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const fitScale = Math.min(scale, MAX_RENDER_WIDTH / Math.max(1, base.width));
      const viewport = page.getViewport({ scale: fitScale });
      const canvas = createCanvas(Math.floor(viewport.width), Math.floor(viewport.height));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      pageImages.set(p, canvas.toBuffer('image/png'));
      page.cleanup?.();
    }
    return { pageImages, pageCount };
  } finally {
    try {
      await pdf.destroy?.();
    } catch {}
  }
}
