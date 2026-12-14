import type { ReaderAdapterDefinition, ReaderFormat, ReaderPublication } from './types.ts';

/**
 * Deterministic renderer selection. An adapter must explicitly opt in to a publication;
 * format matching alone is not enough to select a renderer.
 */
export class ReaderAdapterRegistry {
  private readonly adapters = new Map<string, ReaderAdapterDefinition>();

  register(adapter: ReaderAdapterDefinition): () => void {
    const id = String(adapter.id || '').trim();
    if (!id) throw new Error('Reader adapter id is required');
    if (this.adapters.has(id)) throw new Error('Reader adapter already registered: ' + id);
    if (!Array.isArray(adapter.formats) || adapter.formats.length === 0) {
      throw new Error('Reader adapter must declare at least one format: ' + id);
    }
    if (typeof adapter.supports !== 'function' || typeof adapter.create !== 'function') {
      throw new Error('Reader adapter must implement supports() and create(): ' + id);
    }

    this.adapters.set(id, adapter);
    return () => {
      if (this.adapters.get(id) === adapter) this.adapters.delete(id);
    };
  }

  resolve(publication: ReaderPublication): ReaderAdapterDefinition | null {
    const candidates = Array.from(this.adapters.values())
      .filter((adapter) =>
        adapter.formats.includes(publication.format) && adapter.supports(publication)
      )
      .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));

    return candidates[0] || null;
  }

  list(format?: ReaderFormat): ReaderAdapterDefinition[] {
    return Array.from(this.adapters.values())
      .filter((adapter) => !format || adapter.formats.includes(format))
      .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  }

  clear(): void {
    this.adapters.clear();
  }
}
