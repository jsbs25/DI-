// AI 研究模式（Part VII）：抽取式综合——只引用真实检索文档的原句，
// 每条事实带引用编号+URL，绝不编引用；无 LLM 改写，明确标注为抽取式。
// 冲突提示：不同来源出现不同数字时并列呈现，不裁决。
import type { SearchResultItem } from '../types.ts';
import { tokenize } from '../multilingual/normalize.ts';

export interface ResearchReport {
  mode: 'extractive';
  note: string;
  facts: Array<{ text: string; citation: number; url: string; title: string }>;
  sources: Array<{ citation: number; title: string; url: string; discoverySource: string }>;
  conflicts: string[];
  missing: string;
}

export function buildExtractiveResearch(
  query: string,
  results: SearchResultItem[],
  fullTextByUrl: Map<string, string>,
): ResearchReport {
  const qTokens = new Set(tokenize(query).filter((t) => t.length >= 2));
  const facts: ResearchReport['facts'] = [];
  const sources: ResearchReport['sources'] = [];
  const numbersBySource = new Map<number, Set<string>>();

  results.slice(0, 8).forEach((r, i) => {
    const citation = i + 1;
    sources.push({ citation, title: r.title, url: r.url, discoverySource: r.discoverySource });
    const text = fullTextByUrl.get(r.url) || r.snippet || r.description;
    const sentences = text.split(/(?<=[。！？.!?؟])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length >= 20);
    const scored = sentences
      .map((s) => {
        const toks = tokenize(s);
        const hit = toks.filter((t) => qTokens.has(t)).length;
        return { s, hit };
      })
      .filter((x) => x.hit > 0)
      .sort((a, b) => b.hit - a.hit)
      .slice(0, 2);
    for (const { s } of scored) {
      facts.push({ text: s.slice(0, 400), citation, url: r.url, title: r.title });
      const nums = s.match(/\d+(?:\.\d+)?%?/g) || [];
      if (!numbersBySource.has(citation)) numbersBySource.set(citation, new Set());
      for (const n of nums) numbersBySource.get(citation)!.add(n);
    }
  });

  const conflicts: string[] = [];
  const allNumberSets = [...numbersBySource.entries()].filter(([, v]) => v.size > 0);
  if (allNumberSets.length >= 2) {
    const [first, ...rest] = allNumberSets;
    for (const [cite, nums] of rest) {
      const overlap = [...nums].some((n) => first[1].has(n));
      if (!overlap) {
        conflicts.push(
          `来源[${first[0]}]与来源[${cite}]给出的数字不同（${[...first[1]].slice(0, 3).join(',')} vs ${[...nums].slice(0, 3).join(',')}），需人工核对原文。`,
        );
      }
    }
  }

  return {
    mode: 'extractive',
    note: '抽取式综合：以下每条均为检索文档原句摘录并带引用，非 AI 改写；未读全文之外的信息不作断言。',
    facts,
    sources,
    conflicts,
    missing: facts.length === 0
      ? '未从检索文档中抽到与查询直接相关的句子，信息缺失，未作推测填充。'
      : '仅覆盖已检索到的来源；未检索到的方面不在此报告内。',
  };
}
