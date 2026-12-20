import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const SftpClient = require(process.env.SFTP_CLIENT_MODULE || 'ssh2-sftp-client');

const STAGE_DIR = path.resolve(process.env.STAGE_DIR || '_deploy_stage');
const REMOTE_BASE = (process.env.DEPLOY_REMOTE_DIR || '.').replace(/\/+$/, '') || '.';

const HOST = String(process.env.SFTP_HOST || '').trim();
const PORT = Number(process.env.SFTP_PORT || '2022') || 2022;
const USERNAME = String(process.env.SFTP_USERNAME || '').trim();
const PASSWORD = process.env.SFTP_PASSWORD || '';
const PRIVATE_KEY = process.env.SFTP_PRIVATE_KEY || '';
const FORCE_SYNC_DEPS = String(process.env.FORCE_SYNC_DEPS || '').toLowerCase() === 'true';
const SYNC_NODE_MODULES = String(process.env.SYNC_NODE_MODULES || 'true').toLowerCase() !== 'false';

if (!HOST || !USERNAME || (!PASSWORD && !PRIVATE_KEY)) {
  console.error('Missing required SFTP credentials (SFTP_HOST, SFTP_USERNAME, and SFTP_PASSWORD or SFTP_PRIVATE_KEY).');
  process.exit(1);
}

const PROTECTED_TOP_LEVEL = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  'server_data',
  'server_data.json',
  'server_data.json.tmp',
  'uploads',
  'var_data',
  'data/vocabulary_bank.json',
]);

function isProtectedRelativePath(relPosix) {
  const clean = relPosix.replace(/^\/+/, '');
  if (!clean) return true;
  const top = clean.split('/')[0];
  if (PROTECTED_TOP_LEVEL.has(top) || PROTECTED_TOP_LEVEL.has(clean)) return true;
  if (/^\.env($|\.)/i.test(top) && top !== '.env.example') return true;
  if (/^server_data(\.json.*)?$/i.test(top)) return true;
  if (/\.(db|db-wal|db-shm|sqlite)$/i.test(clean)) return true;
  if (/one_ai_master_key/i.test(clean)) return true;
  if (top === '.git') return true;
  return false;
}

function joinRemote(base, relPosix) {
  if (!relPosix) return base;
  if (base === '.' || base === './') return `./${relPosix}`;
  return `${base}/${relPosix}`.replace(/\/+/g, '/');
}

async function ensureRemoteDir(sftp, remoteDir, createdDirs) {
  if (!remoteDir || remoteDir === '.' || createdDirs.has(remoteDir)) return;
  const isAbs = remoteDir.startsWith('/');
  const parts = remoteDir.split('/').filter(Boolean);
  let cur = '';
  for (const part of parts) {
    if (part === '.') {
      cur = '.';
      continue;
    }
    cur = cur ? `${cur}/${part}` : `${isAbs ? '/' : ''}${part}`;
    if (createdDirs.has(cur)) continue;
    const exists = await sftp.exists(cur);
    if (!exists) {
      await sftp.mkdir(cur, true);
    }
    createdDirs.add(cur);
  }
}

function walkFiles(rootDir, relPrefix = '') {
  const results = [];
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(rootDir, entry.name);
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (isProtectedRelativePath(rel)) {
      console.log(`[PROTECTED] Skipping protected path: ${rel}`);
      continue;
    }
    if (entry.isDirectory()) {
      results.push(...walkFiles(abs, rel));
    } else if (entry.isFile()) {
      results.push({ abs, rel });
    }
  }
  return results;
}

function computeDepsHash() {
  const h = crypto.createHash('sha256');
  for (const f of ['package.json', 'package-lock.json']) {
    const p = path.join(STAGE_DIR, f);
    if (fs.existsSync(p)) {
      h.update(f);
      h.update(fs.readFileSync(p));
    }
  }
  return h.digest('hex').slice(0, 24);
}

function computeRuntimeDepsHash(pkgJsonText) {
  try {
    const pkg = JSON.parse(pkgJsonText);
    const deps = pkg?.dependencies || {};
    const sorted = Object.keys(deps).sort().map((k) => `${k}@${deps[k]}`).join('\n');
    return crypto.createHash('sha256').update(sorted).digest('hex').slice(0, 24);
  } catch {
    return '';
  }
}

async function main() {
  const sftp = new SftpClient();
  const createdDirs = new Set();

  const connectCfg = {
    host: HOST,
    port: PORT,
    username: USERNAME,
    readyTimeout: 30000,
    retries: 2,
    retry_minTimeout: 2000,
  };
  if (PRIVATE_KEY.trim()) {
    connectCfg.privateKey = PRIVATE_KEY.replace(/\\n/g, '\n');
  } else {
    connectCfg.password = PASSWORD;
  }

  console.log(`Connecting via SFTP to ${HOST}:${PORT} (remote base: ${REMOTE_BASE})...`);
  await sftp.connect(connectCfg);

  try {
    // Check whether node_modules upload can be skipped when dependencies are unchanged
    const depsHash = computeDepsHash();
    const remoteDepsHashPath = joinRemote(REMOTE_BASE, 'node_modules/.earthone-deps-hash');
    let skipNodeModules = !SYNC_NODE_MODULES;

    if (SYNC_NODE_MODULES && !FORCE_SYNC_DEPS) {
      try {
        const exists = await sftp.exists(remoteDepsHashPath);
        if (exists) {
          const buf = await sftp.get(remoteDepsHashPath);
          const remoteHash = Buffer.isBuffer(buf) ? buf.toString('utf8').trim() : String(buf).trim();
          if (remoteHash === depsHash) {
            skipNodeModules = true;
            console.log(`Remote node_modules matches hash (${depsHash}); skipping unchanged node_modules upload.`);
          }
        }
        if (!skipNodeModules) {
          const remoteNodeModulesExists = await sftp.exists(joinRemote(REMOTE_BASE, 'node_modules'));
          const remotePkgPath = joinRemote(REMOTE_BASE, 'package.json');
          const localPkgPath = path.join(STAGE_DIR, 'package.json');
          if (remoteNodeModulesExists && fs.existsSync(localPkgPath) && (await sftp.exists(remotePkgPath))) {
            const remotePkgBuf = await sftp.get(remotePkgPath);
            const remotePkgText = Buffer.isBuffer(remotePkgBuf) ? remotePkgBuf.toString('utf8') : String(remotePkgBuf);
            const localPkgText = fs.readFileSync(localPkgPath, 'utf8');
            const remoteRuntimeHash = computeRuntimeDepsHash(remotePkgText);
            const localRuntimeHash = computeRuntimeDepsHash(localPkgText);
            if (remoteRuntimeHash && remoteRuntimeHash === localRuntimeHash) {
              skipNodeModules = true;
              console.log(`Remote package.json dependencies unchanged (${localRuntimeHash}) and node_modules exists; skipping 37k-file node_modules SFTP upload.`);
              await sftp.put(Buffer.from(`${depsHash}\n`, 'utf8'), remoteDepsHashPath).catch(() => {});
            }
          }
        }
      } catch {
        // Upload node_modules if hash check fails
      }
    }

    const allFiles = walkFiles(STAGE_DIR).filter((f) => {
      if (skipNodeModules && (f.rel === 'node_modules' || f.rel.startsWith('node_modules/'))) {
        return false;
      }
      return true;
    });

    console.log(`Uploading ${allFiles.length} application files (protected data paths strictly untouched)...`);

    // Upload files with bounded concurrency
    const concurrency = 6;
    let uploaded = 0;
    let cursor = 0;

    async function worker() {
      while (cursor < allFiles.length) {
        const idx = cursor++;
        const item = allFiles[idx];
        if (isProtectedRelativePath(item.rel)) {
          throw new Error(`Safety abort: attempted upload to protected path ${item.rel}`);
        }
        const remoteFile = joinRemote(REMOTE_BASE, item.rel);
        const remoteParent = path.posix.dirname(remoteFile);
        await ensureRemoteDir(sftp, remoteParent, createdDirs);
        try {
          await sftp.fastPut(item.abs, remoteFile);
        } catch (putErr) {
          // Linux returns ETXTBSY (SFTP code 4) when overwriting an active binary (e.g. esbuild);
          // try atomic temp upload + rename, or skip if node_modules binary already exists.
          const tmpRemote = `${remoteFile}.upload.tmp`;
          try {
            await sftp.fastPut(item.abs, tmpRemote);
            await sftp.posixRename(tmpRemote, remoteFile);
          } catch {
            await sftp.delete(tmpRemote).catch(() => {});
            if (item.rel.startsWith('node_modules/') && (await sftp.exists(remoteFile))) {
              console.warn(`[WARN] Skipping busy node_modules file: ${item.rel}`);
            } else {
              throw putErr;
            }
          }
        }
        uploaded += 1;
        if (uploaded % 100 === 0 || uploaded === allFiles.length) {
          console.log(`Progress: ${uploaded}/${allFiles.length} files uploaded`);
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, allFiles.length)) }, () => worker()));

    // Write dependency hash marker if node_modules was synced
    if (!skipNodeModules && fs.existsSync(path.join(STAGE_DIR, 'node_modules'))) {
      await ensureRemoteDir(sftp, joinRemote(REMOTE_BASE, 'node_modules'), createdDirs);
      await sftp.put(Buffer.from(`${depsHash}\n`, 'utf8'), remoteDepsHashPath);
      console.log(`Updated remote dependency marker: ${depsHash}`);
    }

    // Clean only stale files inside dist/assets/ so old hashed JS bundles don't accumulate
    const localAssetsDir = path.join(STAGE_DIR, 'dist', 'assets');
    const remoteAssetsDir = joinRemote(REMOTE_BASE, 'dist/assets');
    if (fs.existsSync(localAssetsDir) && (await sftp.exists(remoteAssetsDir))) {
      const localAssetNames = new Set(fs.readdirSync(localAssetsDir));
      const remoteAssets = await sftp.list(remoteAssetsDir);
      let cleaned = 0;
      for (const entry of remoteAssets) {
        if (entry.type === '-' && !localAssetNames.has(entry.name)) {
          await sftp.delete(joinRemote(remoteAssetsDir, entry.name));
          cleaned += 1;
        }
      }
      if (cleaned > 0) {
        console.log(`Cleaned ${cleaned} stale hashed bundles in dist/assets/.`);
      }
    }

    console.log('SFTP deployment completed successfully without modifying protected user data.');
  } finally {
    await sftp.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error('[SFTP DEPLOY ERROR]', err);
  process.exit(1);
});
