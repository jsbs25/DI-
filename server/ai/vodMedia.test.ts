import assert from 'node:assert/strict';
import test from 'node:test';
import { detectExplicitMediaRequest } from './liveMedia.ts';
import {
  parseEpisodes,
  parseVodXml,
  safeDirectMediaUrl,
  titleScore,
} from './vodMedia.ts';

test('VOD XML parser extracts title and M3U8 playback groups', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
    <rss><list><video>
      <vod_id>2468</vod_id>
      <vod_name><![CDATA[斗罗大陆]]></vod_name>
      <type_name>国产动漫</type_name>
      <vod_year>2021</vod_year>
      <vod_pic>https://img.example.test/poster.jpg</vod_pic>
      <vod_play_from>ffm3u8</vod_play_from>
      <vod_play_url><![CDATA[第1集$https://cdn.example.test/one.m3u8#第2集$https://cdn.example.test/two.m3u8]]></vod_play_url>
    </video></list></rss>`;
  const records = parseVodXml(xml);
  assert.equal(records.length, 1);
  assert.equal(parseVodXml('<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss><list><video><vod_name>&x;</vod_name></video></list></rss>').length, 0);
  assert.equal(records[0].title, '斗罗大陆');
  const parsed = parseEpisodes(records[0], 'ffm3u8');
  assert.ok(parsed);
  assert.equal(parsed.episodes.length, 2);
  assert.equal(parsed.episodes[0].episodeNumber, 1);
  assert.equal(parsed.episodes[1].episodeNumber, 2);

  const encoded = parseEpisodes({ ...records[0], playUrl: '第1集$https:||cdn.example.test||encoded.m3u8$metadata' }, 'ffm3u8');
  assert.equal(encoded?.episodes[0].streamUrl, 'https://cdn.example.test/encoded.m3u8');
});

test('VOD parser rejects unrelated playback groups and adult-labelled titles', () => {
  const xml = `<rss><list>
    <video><vod_id>1</vod_id><vod_name>斗罗大陆</vod_name><vod_play_from>cloud</vod_play_from><vod_play_url>播放$https://cdn.example.test/a.m3u8</vod_play_url></video>
    <video><vod_id>2</vod_id><vod_name>成人伦理影片</vod_name><vod_play_from>ffm3u8</vod_play_from><vod_play_url>播放$https://cdn.example.test/b.m3u8</vod_play_url></video>
  </list></rss>`;
  const records = parseVodXml(xml);
  assert.equal(records.length, 1);
  assert.equal(parseEpisodes(records[0], 'ffm3u8'), null);
});

test('only HTTPS direct media URLs pass the playback boundary', () => {
  assert.ok(safeDirectMediaUrl('https://cdn.example.test/master.m3u8?token=abc'));
  assert.ok(safeDirectMediaUrl('https://cdn.example.test/movie.mp4'));
  assert.equal(safeDirectMediaUrl('http://cdn.example.test/master.m3u8'), null);
  assert.equal(safeDirectMediaUrl('https://ffzyplayer.com/?url=https://cdn.example.test/a.m3u8'), null);
  assert.equal(safeDirectMediaUrl('https://cdn.example.test/player?url=a.m3u8'), null);
  assert.equal(safeDirectMediaUrl('http://127.0.0.1/master.m3u8'), null);
});

test('title matching prefers exact title over a sequel suffix', () => {
  assert.equal(titleScore('斗罗大陆', '斗罗大陆'), 100);
  assert.ok(titleScore('斗罗大陆', '斗罗大陆') > titleScore('斗罗大陆2', '斗罗大陆'));
  assert.ok(titleScore('斗罗大陆2', '斗罗大陆') < 68, 'sequel should not be auto-selected for the original title');
  assert.ok(titleScore('斗罗大陆2021', '斗罗大陆') >= 68, 'year suffix should not be mistaken for a sequel number');
});


test('explicit watch commands map to media intents deterministically', () => {
  assert.deepEqual(detectExplicitMediaRequest('我想看斗罗大陆'), { intent: 'movie', query: '斗罗大陆' });
  assert.deepEqual(detectExplicitMediaRequest('我要看斗罗大陆第5集'), { intent: 'movie', query: '斗罗大陆第5集' });
  assert.deepEqual(detectExplicitMediaRequest('我想看电视'), { intent: 'tv', query: '电视' });
  assert.deepEqual(detectExplicitMediaRequest('播放4K专区'), { intent: '4k', query: '4K专区' });
  assert.equal(detectExplicitMediaRequest('你觉得斗罗大陆怎么样'), null);
  assert.equal(detectExplicitMediaRequest('我想看电影'), null);
});
