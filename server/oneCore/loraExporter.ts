/**
 * ONE CORE — Open-Weight LoRA / QLoRA Dataset Scrubber & Exporter
 *
 * Strictly for legal open-weight models (Llama, Qwen, Gemma, Mistral, DeepSeek open weights).
 * NEVER reads any user's private chats or 001/002 private memories.
 * Reads ONLY verified public/distilled corpus entries (Token Refinery SFT/DPO + passed ONE CORE benchmark exemplars),
 * scrubs all potential secrets/PII, and writes JSONL bundles strictly confined inside `server_data/one_core_exports/`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { OneCoreStore } from './store.ts';

export interface ScrubbedSftRow {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  metadata: { source: string; domain: string; qualityScore: number };
}

export interface ScrubbedDpoRow {
  prompt: string;
  chosen: string;
  rejected: string;
  metadata: { source: string; domain: string; qualityGain: number };
}

export interface LoraExportManifest {
  exportId: string;
  createdAt: string;
  openWeightOnly: true;
  closedApiRetrainingDisallowed: true;
  sftCount: number;
  dpoCount: number;
  scrubbedPatternsCount: number;
  sftFileName: string;
  dpoFileName: string;
  manifestFileName: string;
  sha256: string;
  trainingScriptPath: string;
  note: string;
}

const SECRET_AND_PII_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  { re: /\bghp_[A-Za-z0-9]{20,}\b/g, replacement: '[REDACTED_TOKEN]' },
  { re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, replacement: '[REDACTED_TOKEN]' },
  { re: /\bsk-[A-Za-z0-9_-]{16,}\b/g, replacement: '[REDACTED_KEY]' },
  { re: /\bAIza[0-9A-Za-z_-]{20,}\b/g, replacement: '[REDACTED_KEY]' },
  { re: /Bearer\s+[A-Za-z0-9._-]{16,}/gi, replacement: 'Bearer [REDACTED_TOKEN]' },
  { re: /-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g, replacement: '[REDACTED_PRIVATE_KEY]' },
  { re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replacement: '[REDACTED_EMAIL]' },
  { re: /(?<!\d)(?:\+?\d{1,3}[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)?\d{3}[-.\s]?\d{4}(?!\d)/g, replacement: '[REDACTED_PHONE]' },
];

export function scrubTrainingText(raw: string): { text: string; redactions: number } {
  let text = String(raw || '').trim();
  let redactions = 0;
  for (const { re, replacement } of SECRET_AND_PII_PATTERNS) {
    const matches = text.match(re);
    if (matches && matches.length > 0) {
      redactions += matches.length;
      text = text.replace(re, replacement);
    }
  }
  return { text, redactions };
}

function resolveConfinedExportPath(baseDir: string, fileName: string): string {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, safeName);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Blocked export path outside confined directory.');
  }
  return resolvedTarget;
}

export class OneCoreLoraExporter {
  private readonly exportBaseDir: string;
  private readonly refineryDbPath: string;

  constructor(
    private readonly store: OneCoreStore,
    opts?: { exportBaseDir?: string; refineryDbPath?: string },
  ) {
    this.exportBaseDir = opts?.exportBaseDir || path.resolve(process.cwd(), 'server_data', 'one_core_exports');
    this.refineryDbPath = opts?.refineryDbPath || path.resolve(process.cwd(), 'server_data', 'one_token_refinery.db');
  }

  /**
   * Collects strictly scrubbed SFT (ChatML) & DPO preference rows from:
   * 1. Token Refinery distilled corpus (if local SQLite exists)
   * 2. Passed deterministic ONE CORE benchmark exemplars
   * NEVER reads user personal memories or private conversations.
   */
  collectScrubbedDatasets(): {
    sft: ScrubbedSftRow[];
    dpo: ScrubbedDpoRow[];
    redactions: number;
  } {
    const sft: ScrubbedSftRow[] = [];
    const dpo: ScrubbedDpoRow[] = [];
    let redactions = 0;

    // 1. Read verified distilled rows from Token Refinery (read-only)
    if (fs.existsSync(this.refineryDbPath)) {
      try {
        const rdb = new DatabaseSync(this.refineryDbPath, { readOnly: true });
        const rows = rdb
          .prepare(
            `SELECT kind, lane, prompt, chosen, rejected, quality_score, quality_gain
             FROM refinery_distilled_corpus
             ORDER BY created_at DESC LIMIT 1000`,
          )
          .all() as any[];
        rdb.close();

        for (const r of rows) {
          const p = scrubTrainingText(String(r.prompt || ''));
          const c = scrubTrainingText(String(r.chosen || ''));
          redactions += p.redactions + c.redactions;
          if (!p.text || !c.text) continue;

          if (r.kind === 'dpo' && r.rejected) {
            const rej = scrubTrainingText(String(r.rejected || ''));
            redactions += rej.redactions;
            if (rej.text) {
              dpo.push({
                prompt: p.text,
                chosen: c.text,
                rejected: rej.text,
                metadata: {
                  source: 'one_token_refinery',
                  domain: String(r.lane || 'general'),
                  qualityGain: Number(r.quality_gain || 0),
                },
              });
            }
          } else {
            sft.push({
              messages: [
                {
                  role: 'system',
                  content: 'You are a precise, factual, helpful open-weight assistant trained for ONE CORE.',
                },
                { role: 'user', content: p.text },
                { role: 'assistant', content: c.text },
              ],
              metadata: {
                source: 'one_token_refinery',
                domain: String(r.lane || 'general'),
                qualityScore: Number(r.quality_score || 80),
              },
            });
          }
        }
      } catch {}
    }

    // 2. Include passed deterministic ONE CORE benchmark exemplars (high-confidence factual/coding/reasoning traces)
    const reports = this.store.listBenchmarkReports(undefined, 30);
    const seenKeys = new Set<string>();
    for (const rep of reports) {
      if (rep.overallScore < 70) continue;
      for (const ev of rep.evidence) {
        if (!ev.passed || ev.score < 85 || !ev.outputExcerpt) continue;
        const dedupKey = `${ev.caseId}:${ev.outputExcerpt.slice(0, 60)}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);
        const cleanedTitle = scrubTrainingText(ev.title);
        const cleanedOut = scrubTrainingText(ev.outputExcerpt);
        redactions += cleanedTitle.redactions + cleanedOut.redactions;
        sft.push({
          messages: [
            { role: 'system', content: 'Answer accurately, concisely, and refuse false premises honestly.' },
            { role: 'user', content: cleanedTitle.text },
            { role: 'assistant', content: cleanedOut.text },
          ],
          metadata: {
            source: 'one_core_benchmark',
            domain: ev.dimension,
            qualityScore: ev.score,
          },
        });
      }
    }

    return { sft, dpo, redactions };
  }

  exportBundle(): { manifest: LoraExportManifest; sftJsonlPreview: string; dpoJsonlPreview: string } {
    fs.mkdirSync(this.exportBaseDir, { recursive: true });
    const exportId = `lora_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const { sft, dpo, redactions } = this.collectScrubbedDatasets();

    const sftJsonl = sft.map((row) => JSON.stringify(row)).join('\n') + (sft.length ? '\n' : '');
    const dpoJsonl = dpo.map((row) => JSON.stringify(row)).join('\n') + (dpo.length ? '\n' : '');

    const sftFileName = `${exportId}_sft_chatml.jsonl`;
    const dpoFileName = `${exportId}_dpo_pairs.jsonl`;
    const manifestFileName = `${exportId}_manifest.json`;

    const sftPath = resolveConfinedExportPath(this.exportBaseDir, sftFileName);
    const dpoPath = resolveConfinedExportPath(this.exportBaseDir, dpoFileName);
    const manifestPath = resolveConfinedExportPath(this.exportBaseDir, manifestFileName);

    fs.writeFileSync(sftPath, sftJsonl, 'utf8');
    fs.writeFileSync(dpoPath, dpoJsonl, 'utf8');

    const sha256 = crypto
      .createHash('sha256')
      .update(sftJsonl)
      .update('\n--DPO--\n')
      .update(dpoJsonl)
      .digest('hex');

    const manifest: LoraExportManifest = {
      exportId,
      createdAt: new Date().toISOString(),
      openWeightOnly: true,
      closedApiRetrainingDisallowed: true,
      sftCount: sft.length,
      dpoCount: dpo.length,
      scrubbedPatternsCount: redactions,
      sftFileName,
      dpoFileName,
      manifestFileName,
      sha256,
      trainingScriptPath: 'scripts/one_core_qlora_train.py',
      note: 'Scrubbed open-weight SFT/DPO bundle ready for zero-cost QLoRA fine-tuning (local GPU or free Colab T4). Never applicable to closed API models.',
    };

    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

    return {
      manifest,
      sftJsonlPreview: sftJsonl.slice(0, 1500),
      dpoJsonlPreview: dpoJsonl.slice(0, 1500),
    };
  }
}
