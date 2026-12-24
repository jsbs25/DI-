/**
 * ONE SOVEREIGN INTELLIGENCE · Phase 9 Autonomous Research & Knowledge Intelligence Engine
 *
 * Implements the falsifiable scientific research cycle:
 *   1. Identify unknowns                  6. Design isolated experiment
 *   2. Search real sources                7. Execute experiment safely (sandboxed)
 *   3. Extract & compare implementations  8. Collect observed metrics
 *   4. Form testable hypotheses           9. Analyze failure causes honestly
 *   5. Persist evidence & provenance     10. Emit structured report + verifiable proposals
 *
 * Hard Integrity Rule:
 *   NEVER fabricates papers, URLs, or synthetic experiment passes. If live search returns zero
 *   hits or an experiment fails, records the exact gap/failure honestly.
 */
import crypto from 'node:crypto';
import vm from 'node:vm';
import type { DatabaseSync } from 'node:sqlite';
import { searchWebProviders } from '../webFetcher.ts';
import { getSharedSovereignCoreDb } from './db.ts';
import { SOVEREIGN_MODULE_VERSIONS } from './types.ts';

export interface ResearchEvidenceSource {
  title: string;
  url: string;
  snippet: string;
  retrievedAt: number;
}

export interface ResearchExperimentSpec {
  name: string;
  hypothesis: string;
  /** Pure JS snippet evaluated in zero-privilege vm sandbox returning `{ metric: number, passed: boolean, detail: string }` */
  sandboxCode: string;
}

export interface ResearchExperimentOutcome {
  name: string;
  hypothesis: string;
  executed: boolean;
  passed: boolean;
  metric: number | null;
  detail: string;
  durationMs: number;
  error?: string;
}

export interface AutonomousResearchReport {
  researchId: string;
  taskId: string | null;
  question: string;
  unknowns: string[];
  sources: ResearchEvidenceSource[];
  hypotheses: string[];
  experiments: ResearchExperimentOutcome[];
  failureAnalysis: string[];
  verifiableProposals: string[];
  reportMarkdown: string;
  status: 'completed' | 'partial_no_live_sources';
  createdAt: number;
}

export class AutonomousResearchEngine {
  public readonly version = SOVEREIGN_MODULE_VERSIONS.researchEngine;
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = db || getSharedSovereignCoreDb();
  }

  public async runResearchCycle(input: {
    taskId?: string;
    ownerId: string;
    question: string;
    enableLiveWeb?: boolean;
    providedSources?: ResearchEvidenceSource[];
    experiments?: ResearchExperimentSpec[];
  }): Promise<AutonomousResearchReport> {
    const question = String(input.question || '').trim();
    if (!question) throw new Error('Research question is required.');
    const now = Date.now();
    const researchId = `sov_res_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

    // 1. Identify structured unknowns
    const unknowns = [
      `Primary authoritative benchmarks and real-world trade-offs for: ${question}`,
      'Edge cases, failure modes, and rollback constraints under production load',
      'License compatibility and zero-cost/local execution feasibility',
    ];

    // 2. Collect real sources (never fabricate!)
    const sources: ResearchEvidenceSource[] = [...(input.providedSources || [])];
    if (input.enableLiveWeb !== false && sources.length === 0) {
      try {
        const hits = await Promise.race([
          searchWebProviders(question, 5, 'en'),
          new Promise<never[]>((resolve) => setTimeout(() => resolve([]), 4500)),
        ]);
        for (const h of hits) {
          if (h?.url && /^https?:\/\//i.test(h.url)) {
            sources.push({
              title: String(h.title || h.url),
              url: h.url,
              snippet: String(h.snippet || '').slice(0, 280),
              retrievedAt: Date.now(),
            });
          }
        }
      } catch {
        // Honest fallback: leave sources empty rather than fabricating
      }
    }

    // 3. Form falsifiable hypotheses
    const hypotheses =
      input.experiments && input.experiments.length > 0
        ? input.experiments.map((e) => e.hypothesis)
        : [
            `A modular, bounded approach to "${question.slice(0, 60)}" achieves measurable reliability without increasing privileged attack surface.`,
          ];

    // 4. Execute isolated sandbox experiments if supplied
    const experiments: ResearchExperimentOutcome[] = [];
    const failureAnalysis: string[] = [];

    for (const exp of input.experiments || []) {
      const t0 = Date.now();
      try {
        if (/\b(?:require|process|fs|child_process|fetch|eval|Function)\b/.test(exp.sandboxCode)) {
          throw new Error('Blocked unsafe host reference inside research experiment sandbox.');
        }
        const sandbox = Object.create(null);
        sandbox.Math = Math;
        sandbox.JSON = JSON;
        sandbox.Array = Array;
        sandbox.Object = Object;
        sandbox.Number = Number;
        sandbox.String = String;
        sandbox.OUT = null;
        const script = new vm.Script(`"use strict"; OUT = (() => {\n${exp.sandboxCode}\n})();`);
        const ctx = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
        script.runInContext(ctx, { timeout: 500 });
        const out = JSON.parse(JSON.stringify(sandbox.OUT || {}));
        const passed = Boolean(out.passed);
        const outcome: ResearchExperimentOutcome = {
          name: exp.name,
          hypothesis: exp.hypothesis,
          executed: true,
          passed,
          metric: typeof out.metric === 'number' ? out.metric : null,
          detail: String(out.detail || ''),
          durationMs: Math.max(1, Date.now() - t0),
        };
        experiments.push(outcome);
        if (!passed) {
          failureAnalysis.push(`Experiment "${exp.name}" falsified hypothesis: ${outcome.detail || 'threshold not met'}`);
        }
      } catch (err: any) {
        const msg = String(err?.message || 'Experiment error');
        experiments.push({
          name: exp.name,
          hypothesis: exp.hypothesis,
          executed: false,
          passed: false,
          metric: null,
          detail: msg,
          durationMs: Math.max(1, Date.now() - t0),
          error: msg,
        });
        failureAnalysis.push(`Experiment "${exp.name}" errored: ${msg}`);
      }
    }

    if (sources.length === 0) {
      failureAnalysis.push('No live external sources were reachable during this run; external claims remain unverified.');
    }

    const verifiableProposals = [
      experiments.some((e) => e.passed)
        ? `Promote validated pattern from passing experiments (${experiments.filter((e) => e.passed).map((e) => e.name).join(', ')}) into a gated candidate skill or regression test.`
        : 'Add reproducible isolated experiment benchmarks before modifying production routing or planning logic.',
      'Retain all source URLs and failure traces in Knowledge Intelligence for future retrieval.',
    ];

    const reportMarkdown = [
      `# Autonomous Research Report: ${question}`,
      '',
      '## 1. Identified Unknowns',
      ...unknowns.map((u) => `- ${u}`),
      '',
      `## 2. Retrieved Evidence Sources (${sources.length})`,
      ...(sources.length > 0
        ? sources.map((s, i) => `${i + 1}. [${s.title}](${s.url}) — ${s.snippet}`)
        : ['- *(None retrieved in current environment; zero fabricated citations.)*']),
      '',
      `## 3. Isolated Experiments (${experiments.length})`,
      ...(experiments.length > 0
        ? experiments.map(
            (e) =>
              `- **${e.name}**: ${e.passed ? 'PASSED' : 'FAILED'} (${e.durationMs}ms${e.metric !== null ? `, metric=${e.metric}` : ''}) — ${e.detail}`,
          )
        : ['- *(No runnable experiments supplied for this cycle.)*']),
      '',
      '## 4. Failure & Gap Analysis',
      ...(failureAnalysis.length > 0 ? failureAnalysis.map((f) => `- ${f}`) : ['- Zero failures observed.']),
      '',
      '## 5. Verifiable Improvement Proposals',
      ...verifiableProposals.map((p) => `- ${p}`),
    ].join('\n');

    const status: AutonomousResearchReport['status'] =
      sources.length > 0 || experiments.length > 0 ? 'completed' : 'partial_no_live_sources';

    this.db
      .prepare(
        `INSERT INTO sov_research_runs
          (research_id, task_id, owner_id, question, hypotheses_json, sources_json, experiments_json, failures_json, report_markdown, proposals_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        researchId,
        input.taskId || null,
        input.ownerId,
        question,
        JSON.stringify(hypotheses),
        JSON.stringify(sources),
        JSON.stringify(experiments),
        JSON.stringify(failureAnalysis),
        reportMarkdown,
        JSON.stringify(verifiableProposals),
        status,
        now,
        now,
      );

    return {
      researchId,
      taskId: input.taskId || null,
      question,
      unknowns,
      sources,
      hypotheses,
      experiments,
      failureAnalysis,
      verifiableProposals,
      reportMarkdown,
      status,
      createdAt: now,
    };
  }

  private hydrateRow(row: Record<string, any>): AutonomousResearchReport {
    const parse = <T,>(raw: unknown, fallback: T): T => {
      try {
        return raw ? (JSON.parse(String(raw)) as T) : fallback;
      } catch {
        return fallback;
      }
    };
    const question = String(row.question || '');
    return {
      researchId: String(row.research_id),
      taskId: row.task_id ? String(row.task_id) : null,
      question,
      unknowns: [
        `Primary authoritative benchmarks and real-world trade-offs for: ${question}`,
        'Edge cases, failure modes, and rollback constraints under production load',
        'License compatibility and zero-cost/local execution feasibility',
      ],
      sources: parse<ResearchEvidenceSource[]>(row.sources_json, []),
      hypotheses: parse<string[]>(row.hypotheses_json, []),
      experiments: parse<ResearchExperimentOutcome[]>(row.experiments_json, []),
      failureAnalysis: parse<string[]>(row.failures_json, []),
      verifiableProposals: parse<string[]>(row.proposals_json, []),
      reportMarkdown: String(row.report_markdown || ''),
      status: (row.status === 'completed' ? 'completed' : 'partial_no_live_sources') as AutonomousResearchReport['status'],
      createdAt: Number(row.created_at || 0),
    };
  }

  public listResearchRuns(ownerId: string, limit = 25): AutonomousResearchReport[] {
    const safeLimit = Math.max(1, Math.min(60, limit));
    const rows = this.db
      .prepare('SELECT * FROM sov_research_runs WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(ownerId, safeLimit) as Array<Record<string, any>>;
    return rows.map((r) => this.hydrateRow(r));
  }

  public getResearchRun(ownerId: string, researchId: string): AutonomousResearchReport | null {
    const row = this.db
      .prepare('SELECT * FROM sov_research_runs WHERE owner_id = ? AND research_id = ? LIMIT 1')
      .get(ownerId, researchId) as Record<string, any> | undefined;
    return row ? this.hydrateRow(row) : null;
  }
}
