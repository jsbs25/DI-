import assert from 'node:assert/strict';
import test from 'node:test';
import type { Book } from '../../../types/index.ts';
import { filterLocalImportedBooksByOwner } from './libraryStorage.ts';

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
