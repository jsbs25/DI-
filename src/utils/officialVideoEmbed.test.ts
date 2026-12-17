import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOfficialVideoEmbedUrl } from './officialVideoEmbed.ts';

test('canonicalizes Bilibili official player URLs and strips unneeded parameters', () => {
  const out = normalizeOfficialVideoEmbedUrl(
    'https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&page=2&high_quality=1&as_wide=1&danmaku=0&autoplay=0'
  );
  assert.equal(
    out,
    'https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&page=2&high_quality=1&as_wide=1&danmaku=0&autoplay=0'
  );
});

test('canonicalizes YouTube to privacy-enhanced embed host', () => {
  assert.equal(
    normalizeOfficialVideoEmbedUrl('https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1&rel=0'),
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0'
  );
});

test('allows Internet Archive official embed URLs', () => {
  assert.equal(
    normalizeOfficialVideoEmbedUrl('https://archive.org/embed/feature_film_1930'),
    'https://archive.org/embed/feature_film_1930'
  );
});

test('rejects arbitrary hosts, resolver pages, and scriptable URL tricks', () => {
  assert.equal(normalizeOfficialVideoEmbedUrl('https://evil.example/embed/dQw4w9WgXcQ'), null);
  assert.equal(normalizeOfficialVideoEmbedUrl('https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&next=https://evil.example'), null);
  assert.equal(normalizeOfficialVideoEmbedUrl('http://archive.org/embed/feature_film_1930'), null);
  assert.equal(normalizeOfficialVideoEmbedUrl('https://archive.org/embed/feature_film_1930?autoplay=1'), null);
  assert.equal(normalizeOfficialVideoEmbedUrl('javascript:alert(1)'), null);
});
