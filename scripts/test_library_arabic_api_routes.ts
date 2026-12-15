import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

const ARABIC_DEFAULT_SOURCES = ['asfar', 'openiti', 'alwaraq', 'islamweb', 'noorbook', 'qdl'] as const;

const DISABLED_DEFAULT_SOURCE_ENVS = {
  EARTH_ONE_LIBRARY_QURANGALLERY_ENABLED: 'false',
  EARTH_ONE_LIBRARY_SHAMELA_ENABLED: 'false',
  EARTH_ONE_LIBRARY_TURATH_ENABLED: 'false',
  EARTH_ONE_LIBRARY_ISLAMHOUSE_ENABLED: 'false',
  EARTH_ONE_LIBRARY_WAQFEYA_ENABLED: 'false',
  EARTH_ONE_LIBRARY_ACO_ENABLED: 'false',
  EARTH_ONE_LIBRARY_GUTENBERG_ENABLED: 'false',
  EARTH_ONE_LIBRARY_STANDARDEBOOKS_ENABLED: 'false',
  EARTH_ONE_LIBRARY_PLANETEBOOK_ENABLED: 'false',
  EARTH_ONE_LIBRARY_KANRIPO_ENABLED: 'false',
  EARTH_ONE_LIBRARY_HINDAWI_ENABLED: 'false',
  EARTH_ONE_LIBRARY_OPENLIBRARY_ENABLED: 'false',
  EARTH_ONE_LIBRARY_CTEXT_ENABLED: 'false',
  EARTH_ONE_LIBRARY_SHUGE_ENABLED: 'false',
  EARTH_ONE_LIBRARY_DOAB_ENABLED: 'false',
  EARTH_ONE_LIBRARY_GUTENDEX_ENABLED: 'false',
  EARTH_ONE_LIBRARY_ASFAR_ENABLED: 'false',
  EARTH_ONE_LIBRARY_OPENITI_ENABLED: 'false',
  EARTH_ONE_LIBRARY_ALWARAQ_ENABLED: 'false',
  EARTH_ONE_LIBRARY_ISLAMWEB_ENABLED: 'false',
  EARTH_ONE_LIBRARY_NOORBOOK_ENABLED: 'false',
  EARTH_ONE_LIBRARY_QDL_ENABLED: 'false'
};

async function availablePort(): Promise<number> {
  const listener = net.createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const address = listener.address();
  if (!address || typeof address === 'string') throw new Error('Could not reserve a test port.');
  await new Promise<void>(resolve => listener.close(() => resolve()));
  return address.port;
}

async function main() {
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'one-arabic-library-api-'));
  const port = await availablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let output = '';
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      EARTH_ONE_DATA_FILE: path.join(testDir, 'server_data.json'),
      EARTH_ONE_PERSIST_DEBOUNCE_MS: '0',
      EARTH_ONE_SKIP_BOOK_HARVEST: 'true',
      QAF_AI_API_KEY: '',
      GOOGLE_BOOKS_API_KEY: '',
      EUROPEANA_API_KEY: '',
      ...DISABLED_DEFAULT_SOURCE_ENVS
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout?.on('data', chunk => { output = (output + chunk.toString()).slice(-10000); });
  child.stderr?.on('data', chunk => { output = (output + chunk.toString()).slice(-10000); });

  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      await Promise.race([exited, sleep(2500)]);
      if (child.exitCode === null && child.signalCode === null) {
        const forced = once(child, 'exit');
        child.kill('SIGKILL');
        await forced;
      }
    }
    fs.rmSync(testDir, { recursive: true, force: true });
  };

  try {
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (child.exitCode !== null) throw new Error(`Isolated server exited early.\n${output}`);
      try {
        const response = await fetch(`${baseUrl}/api/library/books`, { signal: AbortSignal.timeout(1500) });
        if (response.ok) { ready = true; break; }
      } catch {
        await sleep(250);
      }
    }
    assert.equal(ready, true, `Isolated ONE API server did not become ready.\n${output}`);

    const defaultResponse = await fetch(`${baseUrl}/api/library/search?q=valid&limit=1`, {
      signal: AbortSignal.timeout(8000)
    });
    const defaultBody = await defaultResponse.json() as any;
    assert.equal(defaultResponse.status, 200, 'Default unified Library search must accept the request.');
    assert.equal(defaultBody.success, true);
    assert.deepEqual(defaultBody.results, [], 'All sources are deliberately disabled in this test, so no provider calls or results are expected.');
    for (const source of ARABIC_DEFAULT_SOURCES) {
      const status = Array.isArray(defaultBody.sources)
        ? defaultBody.sources.find((item: any) => item.source === source)
        : undefined;
      assert.ok(status, `${source} must be part of the actual default /api/library/search fan-out.`);
      assert.equal(status.status, 'disabled', `${source} must honor its disabled test flag.`);
    }

    for (const source of ARABIC_DEFAULT_SOURCES) {
      const response = await fetch(`${baseUrl}/api/library/search?q=valid&source=${source}&limit=1`, {
        signal: AbortSignal.timeout(5000)
      });
      const body = await response.json() as any;
      assert.equal(response.status, 200, `${source} must be accepted by the API source allowlist.`);
      assert.equal(body.success, true);
      assert.equal(body.sources?.length, 1);
      assert.equal(body.sources[0].source, source);
      assert.equal(body.sources[0].status, 'disabled');
    }

    console.log('Arabic Library API routing: PASS (all six new sources appear in default fan-out and accept explicit selection).');
  } finally {
    await stop();
  }
}

main().catch(error => {
  console.error('Arabic Library API routing test failed:', error);
  process.exitCode = 1;
});
