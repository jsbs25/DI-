import type { Book } from '../../../../types/index.ts';
import type { ReaderPreferences } from '../../../../utils/readerPreferences.ts';

/** The source format is distinct from the locator used by a renderer. */
export type ReaderFormat = 'epub' | 'pdf' | 'text';

export interface ReaderPublication {
  book: Book;
  format: ReaderFormat;
}

export interface ReaderLocatorBase {
  /** Normalized whole-publication progress, always between 0 and 1. */
  progression: number;
}

/** Stable, format-aware positions shared by every renderer adapter. */
export type ReaderLocator =
  | (ReaderLocatorBase & {
      type: 'segment';
      chapterId?: string;
      segmentId?: string;
      segmentIndex?: number;
      /** UTF-16 code-unit offset inside the segment. */
      offset: number;
      /** Optional position inside a continuous-scroll chapter. */
      scrollRatio?: number;
    })
  | (ReaderLocatorBase & {
      type: 'epub-cfi';
      cfi: string;
      href?: string;
    })
  | (ReaderLocatorBase & {
      type: 'pdf-page';
      /** PDF page number is 1-based. */
      page: number;
      pageCount?: number;
      /** Optional normalized vertical offset inside the PDF page. */
      pageOffset?: number;
    });

/** Versioned persistence shape shared by every reader adapter. */
export interface ReaderLocationRecord {
  schemaVersion: 1;
  bookId: string;
  format: ReaderFormat;
  locator: ReaderLocator;
  updatedAt: string;
  deviceId?: string;
}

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
