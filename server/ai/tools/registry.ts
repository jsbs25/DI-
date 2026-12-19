import { z } from 'zod';
import type { RouterToolDeclaration } from '../gateway/router.ts';

export interface ToolExecutionContext {
  userId: string;
  allowedScopes: string[];
  isTemporary: boolean;
  conversationId?: string;
}

export interface RegisteredTool<TInput = any> {
  name: string;
  description: string;
  timeoutMs: number;
  schema: z.ZodType<TInput>;
  jsonSchema: Record<string, unknown>;
  handler: (input: TInput, ctx: ToolExecutionContext) => Promise<Record<string, unknown>>;
}

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();

  register<TInput>(tool: RegisteredTool<TInput>): void {
    this.tools.set(tool.name, tool);
  }

  get(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  listDeclarations(): RouterToolDeclaration[] {
    return Array.from(this.tools.values()).map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.jsonSchema,
    }));
  }

  validateArguments(name: string, rawArgs: unknown): { ok: true; data: unknown } | { ok: false; error: string } {
    const tool = this.tools.get(name);
    if (!tool) {
      return { ok: false, error: `Unknown tool: ${name}` };
    }
    const parsed = tool.schema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return {
        ok: false,
        error: `Schema validation failed for ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      };
    }
    return { ok: true, data: parsed.data };
  }
}

export const aiToolRegistry = new ToolRegistry();

/**
 * Deterministic safe math expression evaluator (supports +, -, *, /, %, ^, parentheses).
 * Zero eval/Function usage — pure recursive descent parser.
 */
export function evaluateSafeArithmetic(expr: string): number {
  const tokens = expr.replace(/\s+/g, '').match(/(\d+(\.\d+)?|[+\-*/%^()])/g);
  if (!tokens || tokens.join('') !== expr.replace(/\s+/g, '')) {
    throw new Error('Expression contains unsupported characters.');
  }
  let pos = 0;

  const parseAddSub = (): number => {
    let left = parseMulDiv();
    while (tokens[pos] === '+' || tokens[pos] === '-') {
      const op = tokens[pos++];
      const right = parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseMulDiv = (): number => {
    let left = parsePow();
    while (tokens[pos] === '*' || tokens[pos] === '/' || tokens[pos] === '%') {
      const op = tokens[pos++];
      const right = parsePow();
      if ((op === '/' || op === '%') && right === 0) throw new Error('Division by zero');
      left = op === '*' ? left * right : op === '/' ? left / right : left % right;
    }
    return left;
  };

  const parsePow = (): number => {
    let base = parseUnary();
    if (tokens[pos] === '^') {
      pos++;
      const exp = parsePow();
      base = Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (tokens[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    if (tokens[pos] === '+') {
      pos++;
      return parseUnary();
    }
    if (tokens[pos] === '(') {
      pos++;
      const val = parseAddSub();
      if (tokens[pos] !== ')') throw new Error('Unmatched parenthesis');
      pos++;
      return val;
    }
    const num = Number(tokens[pos++]);
    if (!Number.isFinite(num)) throw new Error('Invalid numeric token');
    return num;
  };

  const result = parseAddSub();
  if (pos !== tokens.length || !Number.isFinite(result)) {
    throw new Error('Malformed arithmetic expression');
  }
  return result;
}
