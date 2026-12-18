/**
 * ONE Sovereign AI — Autonomous Tool Bus & Human-in-the-Loop (HITL) Sovereignty Gate
 *
 * Bridges:
 *  - EARTH ONE Ecosystem (Library catalog, FSRS vocabulary deck, structured translation)
 *  - Interactive Artifacts Canvas publisher (HTML, SVG, Mermaid, Code, Research Brief, Quiz)
 *  - Long-Term Memory Ledger recall & Evolved Skill proposals
 *  - External SSRF-guarded MCP JSON-RPC 2.0 servers configured by the user
 */
import { searchResourceLibrary, getResourceBook } from '../resourceLibrary.ts';
import { getDueCards, saveWord } from '../languageIntel/vocabulary.ts';
import { translateStructured } from '../translationEngine.ts';
import { callExternalMcpTool } from '../mcp/index.ts';
import { assertSafePublicUrl } from '../urlSafety.ts';
import {
  sovereignDb,
  type ArtifactKind,
  type SovereignArtifact,
  type SovereignSkill,
} from './db.ts';

export interface SovereignToolDeclaration {
  type: 'function';
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolExecutionContext {
  ownerId: string;
  sessionId: string;
  onArtifact?: (artifact: SovereignArtifact) => void;
  onSkillProposed?: (skill: SovereignSkill) => void;
}

export interface ToolGateDecision {
  requiresApproval: boolean;
  riskLevel: 'medium' | 'high';
  reason: string;
}

export const SOVEREIGN_FUNCTION_TOOLS: SovereignToolDeclaration[] = [
  {
    type: 'function',
    name: 'publish_artifact',
    description:
      'Publish or update a structured interactive deliverable in the user right-side Workbench Canvas. Use this whenever producing runnable HTML/CSS/JS apps, SVG diagrams, Mermaid flowcharts, substantial source code, structured Markdown research briefs, or interactive JSON study quizzes.',
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['html', 'svg', 'mermaid', 'code', 'markdown_report', 'quiz'],
          description: 'Deliverable type rendered natively in the Workbench Canvas.',
        },
        title: {
          type: 'string',
          description: 'Concise, descriptive Chinese or bilingual title for the artifact.',
        },
        language: {
          type: 'string',
          description: 'Programming language when kind is code (e.g. typescript, python, sql, css).',
        },
        content: {
          type: 'string',
          description:
            'Full self-contained content. For html, include complete standalone HTML/CSS/JS without broken external links. For quiz, pass JSON: {"topic":"...","questions":[{"prompt":"...","options":["..."],"answerIndex":0,"explanation":"..."}]}.',
        },
        group_id: {
          type: 'string',
          description: 'Optional existing artifact groupId to publish a new version (v2, v3...) of an earlier artifact.',
        },
      },
      required: ['kind', 'title', 'content'],
    },
  },
  {
    type: 'function',
    name: 'search_library',
    description:
      'Search books and classical/modern texts inside the EARTH ONE Library catalog by keyword, author, or subject.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query (title, author, topic, or keyword).' },
        limit: { type: 'number', description: 'Max number of books to return (1-12).' },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'read_book_info',
    description:
      'Retrieve full metadata, synopsis, and chapter structure for a specific EARTH ONE Library book by its id.',
    parameters: {
      type: 'object',
      properties: {
        book_id: { type: 'string', description: 'The book id returned by search_library.' },
      },
      required: ['book_id'],
    },
  },
  {
    type: 'function',
    name: 'list_due_vocab_cards',
    description:
      'Inspect the user current FSRS due vocabulary flashcards from the EARTH ONE Language Hub to tailor study plans or quizzes.',
    parameters: {
      type: 'object',
      properties: {
        lang: {
          type: 'string',
          description: 'Optional language code such as en, ar, ja, fr, es, de, ko.',
        },
        limit: { type: 'number', description: 'Max cards to inspect (1-30).' },
      },
    },
  },
  {
    type: 'function',
    name: 'save_vocab_cards_batch',
    description:
      'Save a batch of vocabulary words or phrases into the user persistent FSRS flashcard deck in EARTH ONE Language Hub. Requires user confirmation before writing.',
    parameters: {
      type: 'object',
      properties: {
        lang: {
          type: 'string',
          description: 'Target study language code (e.g. en, ar, ja, fr, es, de, ko).',
        },
        cards: {
          type: 'array',
          description: 'List of vocabulary entries to save (max 15 per batch).',
          items: {
            type: 'object',
            properties: {
              word: { type: 'string', description: 'Word or phrase in the target language.' },
              definition: { type: 'string', description: 'Clear Chinese definition.' },
              pronunciation: { type: 'string', description: 'IPA or romanization.' },
              example: { type: 'string', description: 'Natural example sentence.' },
            },
            required: ['word', 'definition'],
          },
        },
      },
      required: ['lang', 'cards'],
    },
  },
  {
    type: 'function',
    name: 'translate_passage',
    description:
      'Perform high-precision multilingual translation with register awareness via EARTH ONE Translation Engine.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Source text to translate.' },
        target_lang: { type: 'string', description: 'Target language name or code (e.g. Chinese, English, Arabic MSA, Japanese).' },
        register: {
          type: 'string',
          enum: ['natural', 'formal', 'colloquial'],
          description: 'Desired register tone.',
        },
      },
      required: ['text', 'target_lang'],
    },
  },
  {
    type: 'function',
    name: 'search_memory',
    description:
      'Search the user persistent Long-Term Memory Ledger for previously saved goals, preferences, projects, or domain facts.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords or topic to search in memory.' },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'propose_evolved_skill',
    description:
      'Propose a new reusable autonomous Skill when a repeatable multi-step user workflow is discovered. Requires user approval before activation.',
    parameters: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Short lowercase slash command slug (letters, digits, hyphens).' },
        name: { type: 'string', description: 'Clear Chinese name of the skill.' },
        description: { type: 'string', description: 'One-sentence summary of what the skill does.' },
        trigger_hint: { type: 'string', description: 'When ONE AI should automatically activate this skill.' },
        system_directive: { type: 'string', description: 'Step-by-step operating directive for ONE AI.' },
        tools: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of tool names this skill uses.',
        },
      },
      required: ['slug', 'name', 'description', 'system_directive'],
    },
  },
  {
    type: 'function',
    name: 'call_external_mcp_tool',
    description:
      'Invoke a tool on one of the user configured external MCP JSON-RPC 2.0 servers. Always requires user approval before executing.',
    parameters: {
      type: 'object',
      properties: {
        server_id: { type: 'string', description: 'The configured MCP server id.' },
        tool_name: { type: 'string', description: 'Name of the remote MCP tool.' },
        arguments: {
          type: 'object',
          description: 'JSON arguments for the remote MCP tool.',
        },
      },
      required: ['server_id', 'tool_name'],
    },
  },
];

export function evaluateToolApprovalGate(
  name: string,
  args: Record<string, unknown>,
  ownerId: string,
): ToolGateDecision {
  if (name === 'call_external_mcp_tool') {
    const serverId = String(args.server_id || '');
    const server = serverId ? sovereignDb.listMcpServers(ownerId).find((s) => s.id === serverId) : null;
    const label = server ? `${server.name} (${server.url})` : serverId || '外部 MCP 服务';
    return {
      requiresApproval: true,
      riskLevel: 'high',
      reason: `即将调用外部 MCP 服务「${label}」的工具「${String(args.tool_name || '')}」，涉及外部网络请求与数据传递，需要你的确认。`,
    };
  }
  if (name === 'save_vocab_cards_batch') {
    const count = Array.isArray(args.cards) ? args.cards.length : 0;
    return {
      requiresApproval: true,
      riskLevel: 'medium',
      reason: `即将向你的 FSRS 生词本（${String(args.lang || 'en')}）批量写入 ${count} 张单词卡，确认后立即入库。`,
    };
  }
  if (name === 'propose_evolved_skill') {
    return {
      requiresApproval: true,
      riskLevel: 'medium',
      reason: `智能体提议沉淀新技能「/${String(args.slug || '')} · ${String(args.name || '')}」，批准后将写入你的个人技能库并可自动或斜杠调用。`,
    };
  }
  return { requiresApproval: false, riskLevel: 'medium', reason: '' };
}

export async function executeSovereignTool(
  name: string,
  rawArgs: Record<string, unknown>,
  ctx: ToolExecutionContext,
): Promise<{ ok: boolean; summary: string; data: Record<string, unknown> }> {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  switch (name) {
    case 'publish_artifact': {
      const allowedKinds: ArtifactKind[] = ['html', 'svg', 'mermaid', 'code', 'markdown_report', 'quiz'];
      const rawKind = String(args.kind || 'code') as ArtifactKind;
      const kind: ArtifactKind = allowedKinds.includes(rawKind) ? rawKind : 'code';
      const title = String(args.title || '未命名产物').trim().slice(0, 120);
      const content = String(args.content || '');
      if (!content.trim()) {
        return { ok: false, summary: '产物内容为空，未发布', data: { error: 'empty_content' } };
      }
      const artifact = sovereignDb.createArtifact({
        sessionId: ctx.sessionId,
        ownerId: ctx.ownerId,
        kind,
        title,
        language: typeof args.language === 'string' ? args.language : '',
        content,
        groupId: typeof args.group_id === 'string' ? args.group_id : undefined,
      });
      ctx.onArtifact?.(artifact);
      return {
        ok: true,
        summary: `已在画布发布「${artifact.title}」(v${artifact.version} · ${artifact.kind})`,
        data: {
          artifactId: artifact.id,
          groupId: artifact.groupId,
          version: artifact.version,
          kind: artifact.kind,
          title: artifact.title,
        },
      };
    }

    case 'search_library': {
      const query = String(args.query || '').trim();
      const limit = Math.max(1, Math.min(12, Number(args.limit) || 6));
      if (!query) return { ok: false, summary: '缺少搜索关键词', data: { error: 'query_required' } };
      const books = searchResourceLibrary(query, limit).map((b: any) => ({
        id: String(b.id || ''),
        title: String(b.title || ''),
        author: String(b.author || ''),
        category: String(b.category || ''),
        language: String(b.language || ''),
        description: String(b.description || '').slice(0, 260),
      }));
      return {
        ok: true,
        summary: `在站内图书馆检索「${query}」，命中 ${books.length} 本相关书籍`,
        data: { query, count: books.length, books },
      };
    }

    case 'read_book_info': {
      const bookId = String(args.book_id || '').trim();
      if (!bookId) return { ok: false, summary: '缺少书籍 ID', data: { error: 'book_id_required' } };
      const book = getResourceBook(bookId) as any;
      if (!book) {
        return { ok: false, summary: `未找到编号为 ${bookId} 的书籍`, data: { error: 'book_not_found' } };
      }
      return {
        ok: true,
        summary: `已读取书籍《${String(book.title || bookId)}》详情`,
        data: {
          id: String(book.id || bookId),
          title: String(book.title || ''),
          author: String(book.author || ''),
          language: String(book.language || ''),
          category: String(book.category || ''),
          description: String(book.description || '').slice(0, 1200),
          source: String(book.source || ''),
        },
      };
    }

    case 'list_due_vocab_cards': {
      const lang = typeof args.lang === 'string' && args.lang.trim() ? args.lang.trim() : undefined;
      const limit = Math.max(1, Math.min(30, Number(args.limit) || 12));
      const cards = getDueCards(ctx.ownerId, lang, limit).map((c) => ({
        id: c.id,
        lang: c.lang,
        word: c.word,
        definition: c.definition,
        pronunciation: c.pronunciation,
        masteryState: c.masteryState,
        dueAt: c.dueAt,
      }));
      return {
        ok: true,
        summary: `读取到 ${cards.length} 张待复习 FSRS 单词卡`,
        data: { count: cards.length, cards },
      };
    }

    case 'save_vocab_cards_batch': {
      const lang = String(args.lang || 'en').trim();
      const rawCards = Array.isArray(args.cards) ? args.cards.slice(0, 15) : [];
      if (rawCards.length === 0) {
        return { ok: false, summary: '没有可写入的词汇条目', data: { error: 'empty_cards' } };
      }
      const saved: Array<{ word: string; existed: boolean; id?: string }> = [];
      const failed: Array<{ word: string; error: string }> = [];
      for (const item of rawCards) {
        const entry = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        const word = String(entry.word || '').trim();
        if (!word) continue;
        const res = await saveWord(ctx.ownerId, lang, word, {
          definition: typeof entry.definition === 'string' ? entry.definition : undefined,
          pronunciation: typeof entry.pronunciation === 'string' ? entry.pronunciation : undefined,
          example: typeof entry.example === 'string' ? entry.example : undefined,
        });
        if (res.ok) {
          saved.push({ word, existed: res.existed, id: res.card.id });
        } else {
          failed.push({ word, error: (res as { message?: string }).message || 'save_failed' });
        }
      }
      return {
        ok: saved.length > 0,
        summary: `已写入 ${saved.length} 张 FSRS 词卡（${lang}）${failed.length ? `，${failed.length} 条失败` : ''}`,
        data: { lang, savedCount: saved.length, saved, failed },
      };
    }

    case 'translate_passage': {
      const text = String(args.text || '').trim();
      const targetLang = String(args.target_lang || 'Chinese').trim();
      const register = (args.register === 'formal' || args.register === 'colloquial' ? args.register : 'natural') as
        | 'natural'
        | 'formal'
        | 'colloquial';
      if (!text) return { ok: false, summary: '缺少待翻译文本', data: { error: 'text_required' } };
      const translated = await translateStructured({ text, targetLang, register });
      if (!translated.success) {
        return {
          ok: false,
          summary: `翻译服务返回异常：${translated.error || 'unknown_error'}`,
          data: { error: translated.error || 'translation_failed' },
        };
      }
      return {
        ok: true,
        summary: `已完成向 ${targetLang} 的精准翻译`,
        data: {
          translation: translated.translation,
          detectedSourceLang: translated.detectedSourceLang,
          registerUsed: translated.registerUsed,
          notes: translated.nuanceNote,
        },
      };
    }

    case 'search_memory': {
      const query = String(args.query || '').trim();
      const memories = sovereignDb.recallMemories(ctx.ownerId, query, 8);
      return {
        ok: true,
        summary: `从长期记忆账本召回 ${memories.length} 条相关记录`,
        data: {
          count: memories.length,
          memories: memories.map((m) => ({
            id: m.id,
            category: m.category,
            summary: m.summary,
          })),
        },
      };
    }

    case 'propose_evolved_skill': {
      const slug = String(args.slug || '').trim();
      const skillName = String(args.name || '').trim();
      const description = String(args.description || '').trim();
      const systemDirective = String(args.system_directive || '').trim();
      if (!slug || !skillName || !systemDirective) {
        return { ok: false, summary: '技能定义缺少必填字段', data: { error: 'invalid_skill_payload' } };
      }
      const skill = sovereignDb.upsertSkill({
        ownerId: ctx.ownerId,
        slug,
        name: skillName,
        description: description || skillName,
        triggerHint: typeof args.trigger_hint === 'string' ? args.trigger_hint : '',
        systemDirective,
        tools: Array.isArray(args.tools) ? args.tools.map((t) => String(t)) : [],
        status: 'active',
      });
      ctx.onSkillProposed?.(skill);
      return {
        ok: true,
        summary: `已激活个人技能「/${skill.slug} · ${skill.name}」`,
        data: { skillId: skill.id, slug: skill.slug, name: skill.name, status: skill.status },
      };
    }

    case 'call_external_mcp_tool': {
      const serverId = String(args.server_id || '').trim();
      const toolName = String(args.tool_name || '').trim();
      const toolArgs = args.arguments && typeof args.arguments === 'object' ? (args.arguments as Record<string, unknown>) : {};
      const server = sovereignDb.getMcpServerWithSecret(ctx.ownerId, serverId);
      if (!server || !server.enabled) {
        return { ok: false, summary: '未找到已启用的外部 MCP 服务', data: { error: 'mcp_server_not_found' } };
      }
      const headers: Record<string, string> = {};
      if (server.authSecret) {
        headers[server.authHeaderName || 'Authorization'] = server.authSecret;
      }
      const out = await callExternalMcpTool({
        serverUrl: server.url,
        toolName,
        args: toolArgs,
        headers,
      });
      return {
        ok: out.ok,
        summary: out.ok
          ? `外部 MCP「${server.name} · ${toolName}」调用成功`
          : `外部 MCP 调用失败：${out.error || 'unknown_error'}`,
        data: out.ok ? { result: out.text } : { error: out.error || 'mcp_call_failed' },
      };
    }

    default:
      return { ok: false, summary: `未知工具：${name}`, data: { error: 'unknown_tool' } };
  }
}

/**
 * SSRF-guarded discovery of tools from a user-supplied external MCP JSON-RPC 2.0 server.
 */
export async function discoverExternalMcpTools(opts: {
  url: string;
  authHeaderName?: string;
  authSecret?: string;
}): Promise<{ ok: boolean; tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>; error?: string }> {
  try {
    await assertSafePublicUrl(opts.url);
  } catch (err) {
    return { ok: false, tools: [], error: `安全拦截：${err instanceof Error ? err.message : '非法地址'}` };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (opts.authSecret?.trim()) {
    headers[(opts.authHeaderName || 'Authorization').trim()] = opts.authSecret.trim();
  }

  try {
    const res = await fetch(opts.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `list_${Date.now().toString(36)}`,
        method: 'tools/list',
        params: {},
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return { ok: false, tools: [], error: `远端返回 HTTP ${res.status}` };
    }
    const data = (await res.json()) as any;
    if (data?.error) {
      return { ok: false, tools: [], error: String(data.error.message || 'MCP tools/list error') };
    }
    const rawTools = Array.isArray(data?.result?.tools) ? data.result.tools : [];
    const tools = rawTools.slice(0, 60).map((t: any) => ({
      name: String(t?.name || ''),
      description: typeof t?.description === 'string' ? t.description.slice(0, 240) : '',
      inputSchema: t?.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : undefined,
    })).filter((t: any) => t.name);
    return { ok: true, tools };
  } catch (err) {
    return {
      ok: false,
      tools: [],
      error: err instanceof Error ? err.message : '无法连接外部 MCP 服务',
    };
  }
}
