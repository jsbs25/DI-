import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPublicHttpUrl, isPublicIpAddress } from './ssrf-guard.mjs';

test('public IPv4 destinations are accepted', () => {
  assert.equal(isPublicIpAddress('1.1.1.1'), true);
  assert.equal(isPublicIpAddress('8.8.8.8'), true);
});

test('private, loopback, link-local and reserved IPv4 destinations are rejected', () => {
  for (const ip of [
    '0.1.2.3', '10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.169.254',
    '172.16.0.1', '192.0.2.1', '192.168.1.1', '198.18.0.1',
    '198.51.100.1', '203.0.113.1', '224.0.0.1', '240.0.0.1',
  ]) assert.equal(isPublicIpAddress(ip), false, ip);
});

test('IPv6 only accepts ordinary global-unicast destinations', () => {
  assert.equal(isPublicIpAddress('2606:4700:4700::1111'), true);
  for (const ip of ['::1', '::', 'fc00::1', 'fd00::1', 'fe80::1', 'ff02::1',
    '::ffff:127.0.0.1', '2001:db8::1', '2001::1', '2001:2::1', '2001:10::1', '2001:20::1', '2002::1']) {
    assert.equal(isPublicIpAddress(ip), false, ip);
  }
});

test('URL policy rejects local names, credentials and non-HTTP schemes', async () => {
  await assert.rejects(assertPublicHttpUrl('http://localhost'));
  await assert.rejects(assertPublicHttpUrl('http://metadata.google.internal'));
  await assert.rejects(assertPublicHttpUrl('https://user:pass@example.com'));
  await assert.rejects(assertPublicHttpUrl('file:///etc/passwd'));
});

test('DNS policy rejects a hostname if any returned address is non-public', async () => {
  const fakeLookup = async () => [
    { address: '8.8.8.8', family: 4 },
    { address: '10.0.0.8', family: 4 },
  ];
  await assert.rejects(assertPublicHttpUrl('https://example.org', fakeLookup), /非公网/);
});

test('DNS policy accepts a hostname when every returned address is public', async () => {
  const fakeLookup = async () => [
    { address: '1.1.1.1', family: 4 },
    { address: '2606:4700:4700::1111', family: 6 },
  ];
  const url = await assertPublicHttpUrl('https://example.org/path', fakeLookup);
  assert.equal(url.hostname, 'example.org');
});
