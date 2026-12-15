import assert from 'node:assert/strict';
import test from 'node:test';
import { hitTestInkStroke, pointToSegmentDistanceSq } from './libraryInkGeometry.ts';
import { sanitizeBookInkStroke } from '../../server/library/ink.ts';
import type { BookInkStroke, BookAnnotation } from '../types/index.ts';
import { replaceRestoredInkHistoryEntry, type InkHistoryEntry } from './libraryInkHistory.ts';

const point = (x: number, y: number, pressure = 0.5) => ({ x, y, pressure });

test('accepts and normalizes a valid pen stroke', () => {
  const result = sanitizeBookInkStroke({
    tool: 'pen',
    color: '#D8493F',
    width: 4.5,
    points: [point(0.1, 0.2, 0.2), point(0.8, 0.9, 0.95)],
  });
  assert.deepEqual(result, {
    tool: 'pen',
    color: '#d8493f',
    width: 4.5,
    points: [point(0.1, 0.2, 0.2), point(0.8, 0.9, 0.95)],
  });
});

test('keeps a single-point mark for Arabic dots and diacritics', () => {
  const result = sanitizeBookInkStroke({
    tool: 'pen',
    color: '#242424',
    width: 3,
    points: [point(0.42, 0.61, 0.65)],
  });
  assert.equal(result?.points.length, 1);
  assert.equal(hitTestInkStroke(result!, point(0.425, 0.61), 0.01), true);
  assert.equal(hitTestInkStroke(result!, point(0.5, 0.61), 0.01), false);
});

test('rejects unknown tools, invalid colors, and out-of-range coordinates', () => {
  assert.equal(sanitizeBookInkStroke({ tool: 'marker', color: '#000000', width: 2, points: [point(0, 0)] }), null);
  assert.equal(sanitizeBookInkStroke({ tool: 'pen', color: 'red', width: 2, points: [point(0, 0)] }), null);
  assert.equal(sanitizeBookInkStroke({ tool: 'pen', color: '#000000', width: 2, points: [point(1.01, 0)] }), null);
  assert.equal(sanitizeBookInkStroke({ tool: 'pen', color: '#000000', width: 2, points: [point(0, Number.NaN)] }), null);
});

test('rejects oversized, empty, or malformed point arrays', () => {
  assert.equal(sanitizeBookInkStroke({ tool: 'pen', color: '#000000', width: 2, points: [] }), null);
  assert.equal(sanitizeBookInkStroke({ tool: 'pen', color: '#000000', width: 2, points: [point(0, 0), null] }), null);
  assert.equal(
    sanitizeBookInkStroke({
      tool: 'pen',
      color: '#000000',
      width: 2,
      points: Array.from({ length: 4097 }, () => point(0.5, 0.5)),
    }),
    null,
  );
});

test('hit-tests a drawn segment and does not accept distant taps', () => {
  const stroke: BookInkStroke = {
    tool: 'pen',
    color: '#242424',
    width: 4,
    points: [point(0.1, 0.2), point(0.9, 0.2)],
  };
  assert.equal(hitTestInkStroke(stroke, point(0.5, 0.205), 0.01), true);
  assert.equal(hitTestInkStroke(stroke, point(0.5, 0.3), 0.01), false);
});

test('point-to-segment distance handles a zero-length segment', () => {
  assert.equal(pointToSegmentDistanceSq(0.5, 0.5, 0.5, 0.5, 0.5, 0.5), 0);
});


test('restoring an erased stroke replaces its original add command in place', () => {
  const makeAnnotation = (id: string): BookAnnotation => ({
    id,
    bookId: 'book-1',
    chapterId: 'page_1',
    selectedText: '',
    note: '',
    kind: 'ink',
    pageIndex: 1,
    createdAt: '2026-12-15T00:00:00.000Z',
  });
  const first = makeAnnotation('stroke-a-old');
  const second = makeAnnotation('stroke-b');
  const restored = makeAnnotation('stroke-a-restored');
  const history: InkHistoryEntry[] = [
    { action: 'add', annotation: first },
    { action: 'add', annotation: second },
  ];
  const next = replaceRestoredInkHistoryEntry(history, first.id, restored);
  assert.deepEqual(next.map((entry) => entry.annotation.id), ['stroke-a-restored', 'stroke-b']);
  assert.deepEqual(next.map((entry) => entry.action), ['add', 'add']);
});

test('restoring a stroke from an earlier session does not invent an undo creation command', () => {
  const restored: BookAnnotation = {
    id: 'stroke-restored',
    bookId: 'book-1',
    chapterId: 'page_1',
    selectedText: '',
    note: '',
    kind: 'ink',
    pageIndex: 1,
    createdAt: '2026-12-15T00:00:00.000Z',
  };
  const history: InkHistoryEntry[] = [{ action: 'add', annotation: { ...restored, id: 'other-stroke' } }];
  const next = replaceRestoredInkHistoryEntry(history, 'old-session-stroke', restored);
  assert.deepEqual(next, history);
});
