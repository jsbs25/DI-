import type { BookAnnotation } from '../types/index.ts';

export type InkHistoryEntry = {
  action: 'add' | 'delete';
  annotation: BookAnnotation;
};

/**
 * Restoring an erased stroke creates a new server annotation ID.
 * Repoint its original add command in place, preserving undo chronology.
 */
export function replaceRestoredInkHistoryEntry(
  entries: InkHistoryEntry[],
  previousAnnotationId: string,
  restoredAnnotation: BookAnnotation,
): InkHistoryEntry[] {
  return entries.map<InkHistoryEntry>((entry) =>
    entry.action === 'add' && entry.annotation.id === previousAnnotationId
      ? { action: 'add', annotation: restoredAnnotation }
      : entry
  );
}
