import assert from 'node:assert/strict';
import test from 'node:test';
import { getExternalPageTitle, shouldUseInternalReader } from './browserViewPolicy.ts';

const isInternalContentUrl = (value: string) =>
  value.startsWith('/jupiter/') || value.startsWith('jupiter://document/');

test('ordinary public websites always start in original-page mode', () => {
  for (const url of [
    'https://earthobservatory.nasa.gov',
    'https://www.gutenberg.org',
    'https://arxiv.org/archive/astro-ph',
    'https://en.wikipedia.org/wiki/Earth',
    'https://example.com/article',
  ]) {
    assert.equal(shouldUseInternalReader(url, isInternalContentUrl), false, url);
  }
});

test('ONE-owned home and content routes may use the internal reader', () => {
  assert.equal(shouldUseInternalReader('jupiter://home', isInternalContentUrl), true);
  assert.equal(shouldUseInternalReader('/jupiter/read/article/123', isInternalContentUrl), true);
  assert.equal(shouldUseInternalReader('jupiter://document/123', isInternalContentUrl), true);
});

test('external page titles come from the real URL hostname', () => {
  assert.equal(getExternalPageTitle('https://www.gutenberg.org/ebooks/1'), 'www.gutenberg.org');
  assert.equal(getExternalPageTitle('https://arxiv.org/abs/1234.5678'), 'arxiv.org');
});

test('invalid and internal URLs do not crash title formatting', () => {
  assert.equal(getExternalPageTitle('jupiter://home'), 'home');
  assert.equal(getExternalPageTitle('not a url'), 'not a url');
});
