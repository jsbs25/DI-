import type { Book, BookReadingLocation, BookReadingPosition } from '../../../../types/index.ts';
import type { ReaderPreferences } from '../../../../utils/readerPreferences.ts';

/** The source format is distinct from the locator used by a renderer. */
export type ReaderFormat = 'epub' | 'pdf' | 'text';

export type ReaderRendererHint = 'segmented-text' | 'segmented-epub' | 'epub-foliate' | 'epubjs-fallback' | 'pdfjs';

export interface ReaderPublication {
  book: Book;
  format: ReaderFormat;
  rendererHint?: ReaderRendererHint;
}

/** Shared domain-level locations, re-exported for engine consumers. */
export type ReaderLocator = BookReadingPosition;
export type ReaderLocationRecord = BookReadingLocation;

export interface ReaderAdapterCapabilities {
  reflowable: boolean;
  fixedLayout: boolean;
  paginated: boolean;
  continuousScroll: boolean;
  textSelection: boolean;
  highlights: boolean;
  search: boolean;
  offline: boolean;
}

export interface ReaderAdapterContext {
  publication: ReaderPublication;
  container: HTMLElement;
  initialLocation?: ReaderLocationRecord | null;
  preferences: ReaderPreferences;
  signal?: AbortSignal;
  onLocationChange(location: ReaderLocationRecord): void;
  onError(error: Error): void;
}

/** A mounted renderer instance. Format-specific behavior stays behind this contract. */
export interface ReaderAdapterInstance {
  mount(context: ReaderAdapterContext): Promise<void>;
  goTo(locator: ReaderLocator): Promise<boolean>;
  next(): Promise<void>;
  previous(): Promise<void>;
  getLocation(): ReaderLocationRecord | null;
  /** Report a validated location through the engine's shared state pipeline. */
  reportLocation?(location: ReaderLocationRecord): void;
  setPreferences(preferences: ReaderPreferences): void | Promise<void>;
  destroy(): void | Promise<void>;
}

export interface ReaderAdapterDefinition {
  readonly id: string;
  readonly formats: readonly ReaderFormat[];
  readonly priority: number;
  readonly capabilities: ReaderAdapterCapabilities;
  supports(publication: ReaderPublication): boolean;
  create(): ReaderAdapterInstance;
}
