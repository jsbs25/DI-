import assert from 'node:assert/strict';
import test from 'node:test';
import type { Book } from '../../../types/index.ts';
import { canDeleteUserBook, filterLocalImportedBooksByOwner, filterPendingLocalImportSyncs } from './libraryStorage.ts';

const books = [
  { id: 'book-a', ownerId: 'account-a', title: 'A' },
  { id: 'book-b', ownerId: 'account-b', title: 'B' },
  { id: 'book-guest', ownerId: 'guest', title: 'Guest' },
  { id: 'legacy-book', title: 'Legacy without owner' },
] as Book[];

test('local imports are visible only to their owning account', () => {
  assert.deepEqual(
    filterLocalImportedBooksByOwner(books, 'account-a').map((book) => book.id),
    ['book-a'],
  );
  assert.deepEqual(
    filterLocalImportedBooksByOwner(books, 'account-b').map((book) => book.id),
    ['book-b'],
  );
});

test('guest imports are isolated from authenticated accounts', () => {
  assert.deepEqual(
    filterLocalImportedBooksByOwner(books, 'guest').map((book) => book.id),
    ['book-guest'],
  );
  assert.deepEqual(filterLocalImportedBooksByOwner(books, 'account-a').includes(books[2]), false);
});

test('legacy imports without an owner remain hidden rather than being assigned to an account', () => {
  assert.deepEqual(filterLocalImportedBooksByOwner(books, 'account-a').includes(books[3]), false);
  assert.deepEqual(filterLocalImportedBooksByOwner(books, '').length, 0);
});


test('pending cloud imports are retried only by their owning account', () => {
  const pending = [
    { bookId: 'book-a', ownerId: 'account-a', createdAt: '2026-12-12T10:00:00.000Z' },
    { bookId: 'book-b', ownerId: 'account-b', createdAt: '2026-12-12T11:00:00.000Z' },
  ] as any[];
  assert.deepEqual(filterPendingLocalImportSyncs(pending, 'account-a').map((item) => item.bookId), ['book-a']);
  assert.deepEqual(filterPendingLocalImportSyncs(pending, 'account-b').map((item) => item.bookId), ['book-b']);
  assert.deepEqual(filterPendingLocalImportSyncs(pending, '').length, 0);
});

test('canDeleteUserBook permits deleting only user-owned or local books', () => {
  assert.equal(canDeleteUserBook({ id: 'book-a', ownerId: 'account-a' }, 'account-a'), true);
  assert.equal(canDeleteUserBook({ id: 'book-b', ownerId: 'account-b' }, 'account-a'), false);
  assert.equal(canDeleteUserBook({ id: 'public-catalog' }, 'account-a'), false);
  assert.equal(canDeleteUserBook({ id: 'local_123' }, 'guest'), true);
});
