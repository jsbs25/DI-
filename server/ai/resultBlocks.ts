/**
 * ONE NEXT §6.4 结构化结果块：只从本轮真实产物派生（调研来源/影视结果/生成文件），
 * 前端用预定义安全组件渲染，绝不下发任意 HTML/JS。旧客户端忽略 blocks 字段。
 */

export type ResultBlock =
  | { type: 'search-results'; items: Array<{ title: string; url: string; snippet?: string }> }
  | { type: 'info-cards'; items: Array<{ id: number; mediaType: 'movie' | 'tv'; title: string; year: string; posterUrl: string | null; rating: number }> }
  | { type: 'file'; name: string; downloadUrl: string; size?: number };

interface BlockInputs {
  researchSources?: Array<{ title?: string; url?: string; snippet?: string }> | null;
  movieResults?: Array<Record<string, unknown>> | null;
  createdFile?: { name: string; downloadUrl: string; size?: number } | null;
}

export function buildResultBlocks(input: BlockInputs): ResultBlock[] | undefined {
  const blocks: ResultBlock[] = [];

  const sources = (input.researchSources || []).filter((s) => s && typeof s.url === 'string' && s.url);
  if (sources.length > 0) {
    blocks.push({
      type: 'search-results',
      items: sources.slice(0, 12).map((s) => ({
        title: String(s.title || s.url),
        url: String(s.url),
        ...(s.snippet ? { snippet: String(s.snippet).slice(0, 240) } : {}),
      })),
    });
  }

  const movies = (input.movieResults || []).filter((m) => m && typeof m.title === 'string');
  if (movies.length > 0) {
    blocks.push({
      type: 'info-cards',
      items: movies.slice(0, 12).map((m) => ({
        id: Number(m.id) || 0,
        mediaType: m.mediaType === 'tv' ? 'tv' : 'movie',
        title: String(m.title),
        year: String(m.year || ''),
        posterUrl: typeof m.posterUrl === 'string' ? m.posterUrl : null,
        rating: Number(m.rating) || 0,
      })),
    });
  }

  if (input.createdFile && input.createdFile.name && input.createdFile.downloadUrl) {
    blocks.push({
      type: 'file',
      name: input.createdFile.name,
      downloadUrl: input.createdFile.downloadUrl,
      ...(typeof input.createdFile.size === 'number' ? { size: input.createdFile.size } : {}),
    });
  }

  return blocks.length > 0 ? blocks : undefined;
}
