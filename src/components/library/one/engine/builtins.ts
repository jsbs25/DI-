import type { BookReadingLocation } from '../../../../types/index.ts';
import { ReaderAdapterRegistry } from './registry.ts';
import type {
  ReaderAdapterCapabilities,
  ReaderAdapterContext,
  ReaderAdapterDefinition,
  ReaderAdapterInstance,
  ReaderFormat,
  ReaderPublication,
  ReaderRendererHint,
} from './types.ts';

const CAPABILITIES: Record<ReaderRendererHint, ReaderAdapterCapabilities> = {
  'segmented-text': {
    reflowable: true, fixedLayout: false, paginated: true, continuousScroll: true,
    textSelection: true, highlights: true, search: true, offline: true,
  },
  'segmented-epub': {
    reflowable: true, fixedLayout: false, paginated: true, continuousScroll: true,
    textSelection: true, highlights: true, search: true, offline: true,
  },
  'epub-foliate': {
    reflowable: true, fixedLayout: true, paginated: true, continuousScroll: true,
    textSelection: true, highlights: true, search: true, offline: true,
  },
  'epubjs-fallback': {
    reflowable: true, fixedLayout: true, paginated: true, continuousScroll: false,
    textSelection: true, highlights: true, search: false, offline: true,
  },
  pdfjs: {
    reflowable: false, fixedLayout: true, paginated: true, continuousScroll: true,
    textSelection: true, highlights: true, search: true, offline: true,
  },
};

const HINTS: Array<{ id: string; hint: ReaderRendererHint; formats: ReaderFormat[]; priority: number }> = [
  { id: 'one.reader.pdfjs', hint: 'pdfjs', formats: ['pdf'], priority: 100 },
  { id: 'one.reader.epub.foliate', hint: 'epub-foliate', formats: ['epub'], priority: 100 },
  { id: 'one.reader.epub.epubjs-fallback', hint: 'epubjs-fallback', formats: ['epub'], priority: 90 },
  { id: 'one.reader.epub.segmented', hint: 'segmented-epub', formats: ['epub'], priority: 50 },
  { id: 'one.reader.text.segmented', hint: 'segmented-text', formats: ['text', 'pdf'], priority: 40 },
];

function createBridgeInstance(id: string): ReaderAdapterInstance {
  let context: ReaderAdapterContext | null = null;
  let current: BookReadingLocation | null = null;
  const dispatch = (type: 'goTo' | 'next' | 'previous' | 'setPreferences', payload?: unknown) => {
    if (!context) return false;
    context.container.dispatchEvent(new CustomEvent('one-reading-engine-command', {
      bubbles: true,
      detail: { adapterId: id, type, payload },
    }));
    return true;
  };

  return {
    async mount(nextContext) {
      context = nextContext;
      current = nextContext.initialLocation || null;
      nextContext.container.dataset.oneReadingEngineAdapter = id;
    },
    async goTo(locator) {
      return dispatch('goTo', locator);
    },
    async next() {
      dispatch('next');
    },
    async previous() {
      dispatch('previous');
    },
    getLocation() {
      return current;
    },
    reportLocation(location) {
      if (!context || location.bookId !== context.publication.book.id) return;
      current = location;
      context.onLocationChange(location);
    },
    setPreferences(preferences) {
      dispatch('setPreferences', preferences);
    },
    async destroy() {
      const container = context?.container;
      if (container?.dataset.oneReadingEngineAdapter === id) {
        delete container.dataset.oneReadingEngineAdapter;
      }
      context = null;
      current = null;
    },
  };
}

export function createOneReaderAdapterRegistry(): ReaderAdapterRegistry {
  const registry = new ReaderAdapterRegistry();
  for (const entry of HINTS) {
    const definition: ReaderAdapterDefinition = {
      id: entry.id,
      formats: entry.formats,
      priority: entry.priority,
      capabilities: CAPABILITIES[entry.hint],
      supports(publication: ReaderPublication) {
        return publication.rendererHint === entry.hint;
      },
      create: () => createBridgeInstance(entry.id),
    };
    registry.register(definition);
  }
  return registry;
}

export const oneReaderAdapterRegistry = createOneReaderAdapterRegistry();

export function resolveOneReaderAdapter(
  book: ReaderPublication['book'],
  format: ReaderFormat,
  rendererHint: ReaderRendererHint
): ReaderAdapterDefinition | null {
  return oneReaderAdapterRegistry.resolve({ book, format, rendererHint });
}
