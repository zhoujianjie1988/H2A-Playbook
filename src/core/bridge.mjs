import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const BRIDGE_DIR_NAME = '.experience-bridge';
const BRIDGE_MAP_NAME = '.bridge-map.json';
const ACTIVE_CONTEXT_NAME = 'active-context.json';

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function resolveReal(p) {
  const abs = path.resolve(String(p || ''));
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

function safeSlug(raw) {
  const s = String(raw || 'card')
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f\s]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return s || 'card';
}

export function atomicWriteFile(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function isPathInsideDir(targetPath, rootDir) {
  if (!targetPath || !rootDir) return false;
  const rel = path.relative(resolveReal(rootDir), resolveReal(targetPath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function ensureGitExclude(bridgeRoot, pattern = `${BRIDGE_DIR_NAME}/`) {
  if (!bridgeRoot) return { ok: false, reason: 'empty_root' };
  const absRoot = path.resolve(bridgeRoot);
  const dotGit = path.join(absRoot, '.git');
  if (!fs.existsSync(dotGit)) return { ok: false, reason: 'no_git' };

  let gitDir = '';
  try {
    const stat = fs.statSync(dotGit);
    if (stat.isDirectory()) {
      gitDir = dotGit;
    } else {
      const content = fs.readFileSync(dotGit, 'utf8');
      const m = /^gitdir:\s*(.+)$/m.exec(content);
      if (!m) return { ok: false, reason: 'invalid_gitfile' };
      gitDir = path.resolve(absRoot, m[1].trim());
    }
  } catch {
    return { ok: false, reason: 'git_stat_failed' };
  }

  let excludeBase = gitDir;
  const commonDirFile = path.join(gitDir, 'commondir');
  if (fs.existsSync(commonDirFile)) {
    try {
      const commonRel = fs.readFileSync(commonDirFile, 'utf8').trim();
      if (commonRel) excludeBase = path.resolve(gitDir, commonRel);
    } catch {
      // fall back to gitDir
    }
  }

  const excludePath = path.join(excludeBase, 'info', 'exclude');
  const normPattern = String(pattern).trim();
  const barePattern = normPattern.replace(/\/$/, '');
  let existing = '';
  if (fs.existsSync(excludePath)) {
    existing = fs.readFileSync(excludePath, 'utf8');
    const lines = existing.split(/\r?\n/).map((l) => l.trim());
    if (lines.includes(normPattern) || lines.includes(barePattern)) {
      return { ok: true, added: false, excludePath };
    }
  }
  const sep = existing && !existing.endsWith('\n') ? '\n' : '';
  atomicWriteFile(excludePath, `${existing}${sep}${normPattern}\n`);
  return { ok: true, added: true, excludePath };
}

function getBridgeDir(bridgeRoot) {
  return path.join(path.resolve(bridgeRoot), BRIDGE_DIR_NAME);
}

function getBridgeMapPath(bridgeRoot) {
  return path.join(getBridgeDir(bridgeRoot), BRIDGE_MAP_NAME);
}

function loadBridgeMap(bridgeRoot) {
  const mapPath = getBridgeMapPath(bridgeRoot);
  if (!fs.existsSync(mapPath)) return { version: 1, entries: {} };
  try {
    const raw = fs.readFileSync(mapPath, 'utf8');
    const parsed = raw.trim() ? JSON.parse(raw) : null;
    if (parsed && typeof parsed.entries === 'object' && parsed.entries !== null) {
      return { version: 1, entries: parsed.entries };
    }
  } catch {
    // reset corrupt map
  }
  return { version: 1, entries: {} };
}

function saveBridgeMap(bridgeRoot, mapObj) {
  atomicWriteFile(getBridgeMapPath(bridgeRoot), JSON.stringify({ version: 1, entries: mapObj.entries || {} }, null, 2) + '\n');
}

export function ensureBridgeFile({ bridgeRoot, sourcePath, id, title }) {
  const absRoot = path.resolve(bridgeRoot);
  const absSource = path.resolve(sourcePath);
  if (!fs.existsSync(absSource)) {
    throw Object.assign(new Error(`Source file not found: ${absSource}`), { code: 'ENOENT' });
  }

  ensureGitExclude(absRoot, `${BRIDGE_DIR_NAME}/`);
  const bridgeDir = getBridgeDir(absRoot);
  fs.mkdirSync(bridgeDir, { recursive: true });

  const fileName = `${safeSlug(id)}_${safeSlug(title)}.md`;
  const bridgePath = path.join(bridgeDir, fileName);

  const sourceRaw = fs.readFileSync(absSource, 'utf8');
  const sourceHash = sha256(sourceRaw);

  let needWrite = true;
  if (fs.existsSync(bridgePath)) {
    try {
      if (sha256(fs.readFileSync(bridgePath, 'utf8')) === sourceHash) needWrite = false;
    } catch {
      needWrite = true;
    }
  }
  if (needWrite) atomicWriteFile(bridgePath, sourceRaw);

  const realBridgePath = resolveReal(bridgePath);
  const realSourcePath = resolveReal(absSource);
  const mapObj = loadBridgeMap(absRoot);
  for (const [k, v] of Object.entries(mapObj.entries)) {
    if (k !== realBridgePath && v && (resolveReal(k) === realBridgePath || (id && v.id === id && resolveReal(v.sourcePath) === realSourcePath))) {
      delete mapObj.entries[k];
    }
  }

  mapObj.entries[realBridgePath] = {
    bridgePath: realBridgePath,
    sourcePath: realSourcePath,
    id: String(id || ''),
    title: String(title || ''),
    lastSyncedHash: sourceHash,
    updatedAt: new Date().toISOString(),
  };
  saveBridgeMap(absRoot, mapObj);

  return { bridgePath: realBridgePath, sourcePath: realSourcePath, bridged: true };
}

export function syncSourceToBridge({ bridgeRoot, sourcePath }) {
  if (!bridgeRoot || !sourcePath) return { ok: true, updatedCount: 0 };
  const absRoot = path.resolve(bridgeRoot);
  const realSource = resolveReal(sourcePath);
  if (!fs.existsSync(realSource)) return { ok: true, updatedCount: 0 };

  const mapObj = loadBridgeMap(absRoot);
  const sourceRaw = fs.readFileSync(realSource, 'utf8');
  const sourceHash = sha256(sourceRaw);
  let updatedCount = 0;

  for (const [key, entry] of Object.entries(mapObj.entries)) {
    if (!entry || resolveReal(entry.sourcePath) !== realSource) continue;
    if (entry.lastSyncedHash === sourceHash && fs.existsSync(entry.bridgePath)) continue;
    atomicWriteFile(entry.bridgePath, sourceRaw);
    entry.lastSyncedHash = sourceHash;
    entry.updatedAt = new Date().toISOString();
    mapObj.entries[key] = entry;
    updatedCount += 1;
  }
  if (updatedCount > 0) saveBridgeMap(absRoot, mapObj);
  return { ok: true, updatedCount };
}

export function syncAllBridgesInRoot(bridgeRoot) {
  if (!bridgeRoot) return { ok: true, updatedCount: 0 };
  const absRoot = path.resolve(bridgeRoot);
  const mapObj = loadBridgeMap(absRoot);
  const seen = new Set();
  let updatedCount = 0;
  for (const entry of Object.values(mapObj.entries)) {
    if (!entry?.sourcePath) continue;
    const real = resolveReal(entry.sourcePath);
    if (seen.has(real)) continue;
    seen.add(real);
    const res = syncSourceToBridge({ bridgeRoot: absRoot, sourcePath: real });
    updatedCount += res.updatedCount || 0;
  }
  return { ok: true, updatedCount };
}

export function getActiveContextPath(expDir) {
  return path.join(path.resolve(expDir), ACTIVE_CONTEXT_NAME);
}

export function saveActiveContext(expDir, card) {
  if (!expDir || !card?.id) return null;
  const payload = {
    id: String(card.id),
    title: String(card.title || ''),
    theme: String(card.theme || ''),
    version: String(card.version || ''),
    filePath: String(card.filePath || ''),
    updatedAt: new Date().toISOString(),
  };
  atomicWriteFile(getActiveContextPath(expDir), JSON.stringify(payload, null, 2) + '\n');
  return payload;
}

export function readActiveContext(expDir) {
  if (!expDir) return null;
  const p = getActiveContextPath(expDir);
  if (!fs.existsSync(p)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (parsed && typeof parsed.id === 'string' && parsed.id.trim()) return parsed;
  } catch {
    // ignore corrupt file
  }
  return null;
}
