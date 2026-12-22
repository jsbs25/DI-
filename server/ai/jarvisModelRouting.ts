import type { UnifiedToolSpec } from '../oneAi/types.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/** Convert Google-style uppercase schema type markers into portable JSON Schema. */
export function normalizeJarvisJsonSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeJarvisJsonSchema);
  if (!isRecord(value)) return value;

  const normalized: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    normalized[key] =
      key === 'type' && typeof child === 'string'
        ? child.toLowerCase()
        : normalizeJarvisJsonSchema(child);
  }
  return normalized;
}

/**
 * Adapt existing Jarvis Google function declarations to ONE AI Router's
 * provider-neutral tool contract. No provider-specific API calls live here.
 */
export function buildJarvisRouterToolSpecs(rawDeclarations: unknown): UnifiedToolSpec[] {
  if (!Array.isArray(rawDeclarations)) return [];
  const specs: UnifiedToolSpec[] = [];
  const seen = new Set<string>();

  for (const group of rawDeclarations) {
    if (!isRecord(group) || !Array.isArray(group.functionDeclarations)) continue;
    for (const declaration of group.functionDeclarations) {
      if (!isRecord(declaration)) continue;
      const name = typeof declaration.name === 'string' ? declaration.name.trim() : '';
      if (!name || seen.has(name)) continue;
      const parameters = isRecord(declaration.parameters)
        ? normalizeJarvisJsonSchema(declaration.parameters) as Record<string, unknown>
        : { type: 'object', properties: {} };
      specs.push({
        name,
        description: typeof declaration.description === 'string' ? declaration.description : '',
        parameters,
      });
      seen.add(name);
    }
  }
  return specs;
}

/** Parse tool arguments from the provider-neutral router without trusting their shape. */
export function parseJarvisRouterToolArguments(raw: unknown): Record<string, unknown> {
  if (isRecord(raw)) return raw;
  if (typeof raw !== 'string' || raw.length > 32_000) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
