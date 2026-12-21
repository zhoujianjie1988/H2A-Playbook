import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_KIT_DIR = path.resolve(__dirname, '..', '..', 'kit');
const DEFAULT_GITIGNORE = ['.DS_Store', '*.tmp', '*.log', 'active-context.json', ''].join('\n');

export function resolveExperienceDir(overrideDir) {
  if (typeof overrideDir === 'string' && overrideDir.trim()) {
    const trimmed = overrideDir.trim();
    if (trimmed === '~') return os.homedir();
    if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
      return path.join(os.homedir(), trimmed.slice(2));
    }
    return path.resolve(trimmed);
  }
  return path.join(os.homedir(), '.orca', 'experience');
}

function ensureDirs(expDir) {
  const cardsDir = path.join(expDir, 'cards');
  const inboxDir = path.join(expDir, '_inbox');
  const archivedDir = path.join(expDir, '_archived');
  fs.mkdirSync(cardsDir, { recursive: true });
  fs.mkdirSync(inboxDir, { recursive: true });
  fs.mkdirSync(archivedDir, { recursive: true });
  return { cardsDir, inboxDir, archivedDir };
}

function assertInside(targetPath, rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw Object.assign(new Error(`Path escapes sandbox: ${targetPath}`), { code: 'PATH_ESCAPE' });
  }
  return resolvedTarget;
}

export function parseFrontmatter(text) {
  const normalized = String(text || '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) return { meta: {}, body: normalized };
  const end = normalized.indexOf('\n---\n', 4);
  if (end === -1) return { meta: {}, body: normalized };
  const yamlBlock = normalized.slice(4, end);
  const body = normalized.slice(end + 5).replace(/^\n+/, '');
  const meta = {};
  for (const line of yamlBlock.split('\n')) {
    const m = /^([a-zA-Z0-9_]+)\s*:\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    const key = m[1];
    const val = m[2].trim();
    if (val.startsWith('[') && val.endsWith(']')) {
      try {
        meta[key] = JSON.parse(val);
      } catch {
        meta[key] = val
          .slice(1, -1)
          .split(',')
          .map((s) => s.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean);
      }
    } else if (/^\d+$/.test(val)) {
      meta[key] = parseInt(val, 10);
    } else {
      meta[key] = val.replace(/^["']|["']$/g, '');
    }
  }
  return { meta, body };
}

function serializeFrontmatter(meta) {
  const tags = Array.isArray(meta.tags)
    ? Array.from(new Set(meta.tags.map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean)))
    : [];
  const q = (v) => JSON.stringify(String(v ?? ''));
  return [
    '---',
    `id: ${q(meta.id)}`,
    `title: ${q(meta.title)}`,
    `theme: ${q(meta.theme)}`,
    `tags: ${JSON.stringify(tags)}`,
    `version: ${q(meta.version || 'v1.0')}`,
    `source_count: ${Number(meta.source_count) || 1}`,
    `status: ${q(meta.status || 'active')}`,
    `created_at: ${q(meta.created_at || meta.updated_at || todayStr())}`,
    `updated_at: ${q(meta.updated_at || todayStr())}`,
    '---',
  ].join('\n');
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function bumpMinorVersion(ver = 'v1.0') {
  const m = /^v?(\d+)\.(\d+)/i.exec(String(ver).trim());
  if (!m) return 'v1.1';
  return `v${m[1]}.${parseInt(m[2], 10) + 1}`;
}

function safeSlug(title) {
  const s = String(title || '经验卡')
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return s || '经验卡';
}

export function listMd(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => path.join(dir, e.name))
    .sort();
}

export function loadCard(filePath, expDir, defaultStatus = 'active') {
  const raw = fs.readFileSync(filePath, 'utf8');
  const { meta, body } = parseFrontmatter(raw);
  const headingMatch = /^#\s+(.+)$/m.exec(body);
  const title = String(meta.title || (headingMatch ? headingMatch[1].trim() : path.basename(filePath, '.md')));
  const idMatch = /^(EXP-\d+)/i.exec(String(meta.id || path.basename(filePath)));
  const id = String(meta.id || (idMatch ? idMatch[1].toUpperCase() : path.basename(filePath, '.md')));
  const theme = String(meta.theme || meta.category || '人机协同').replace(/^\d+-/, '');
  const tags = Array.isArray(meta.tags)
    ? meta.tags.map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean)
    : [];
  const doMatch = /✅\s*要做(?:\*\*)?[：:]\s*(?:\*\*)?([^\n]+)/.exec(body);
  const dontMatch = /⛔\s*忌做[^：:\n]*[：:]\s*(?:\*\*)?([^\n]+)/.exec(body);
  const triggerMatch = /##\s*§1[^\n]*\n+([\s\S]*?)(?=\n##\s|$)/.exec(body);
  const trigger = triggerMatch
    ? triggerMatch[1]
        .split('\n')
        .map((l) => l.replace(/^[-*]\s+/, '').trim())
        .filter(Boolean)[0] || ''
    : '';
  const status = meta.status === 'archived' || defaultStatus === 'archived' ? 'archived' : 'active';
  const updatedAt = String(meta.updated_at || '');
  const createdAt = String(meta.created_at || updatedAt || '');
  return {
    id,
    title,
    theme,
    tags,
    version: String(meta.version || 'v1.0'),
    sourceCount: Number(meta.source_count) || 1,
    status,
    createdAt,
    updatedAt,
    relPath: path.relative(expDir, filePath).split(path.sep).join('/'),
    filePath,
    doRule: doMatch ? doMatch[1].replace(/\*\*/g, '').trim() : '',
    dontRule: dontMatch ? dontMatch[1].replace(/\*\*/g, '').trim() : '',
    trigger: trigger.replace(/\s+/g, ' ').slice(0, 80),
    raw,
    body,
  };
}

function toSummary(card) {
  const { raw: _raw, body: _body, ...summary } = card;
  return summary;
}

function hasGitRepo(expDir) {
  return fs.existsSync(path.join(expDir, '.git'));
}

function runGit(expDir, args, { allowFail = false } = {}) {
  try {
    return {
      ok: true,
      stdout: execFileSync('git', ['-C', expDir, ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim(),
    };
  } catch (err) {
    if (allowFail) {
      return {
        ok: false,
        stdout: err.stdout ? String(err.stdout).trim() : '',
        stderr: err.stderr ? String(err.stderr).trim() : String(err.message || err),
      };
    }
    throw err;
  }
}

export function initStoreIfNeeded(expDir, kitDir = DEFAULT_KIT_DIR) {
  const { cardsDir, archivedDir } = ensureDirs(expDir);
  let seeded = false;
  let policyCreated = false;
  let gitInitialized = false;

  const gitignorePath = path.join(expDir, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    fs.writeFileSync(gitignorePath, DEFAULT_GITIGNORE, 'utf8');
  } else {
    const existing = fs.readFileSync(gitignorePath, 'utf8');
    if (!existing.split(/\r?\n/).some((l) => l.trim() === 'active-context.json')) {
      fs.writeFileSync(gitignorePath, `${existing.trimEnd()}\nactive-context.json\n`, 'utf8');
    }
  }

  const policySrc = path.join(kitDir, 'POLICY.md');
  const policyDst = path.join(expDir, 'POLICY.md');
  if (!fs.existsSync(policyDst) && fs.existsSync(policySrc)) {
    fs.copyFileSync(policySrc, policyDst);
    policyCreated = true;
  }

  // Cold-start ONLY: never overwrite existing user cards or re-seed if user archived everything
  const existingCards = listMd(cardsDir);
  const existingArchived = listMd(archivedDir);
  const seedDir = path.join(kitDir, 'seed-cards');
  if (existingCards.length === 0 && existingArchived.length === 0 && fs.existsSync(seedDir)) {
    const seeds = listMd(seedDir);
    for (const src of seeds) {
      const dst = path.join(cardsDir, path.basename(src));
      if (!fs.existsSync(dst)) {
        fs.copyFileSync(src, dst);
        seeded = true;
      }
    }
  }

  const indexPath = path.join(expDir, 'INDEX.md');
  if (seeded || !fs.existsSync(indexPath)) {
    rebuildIndex(expDir);
  }

  if (!hasGitRepo(expDir)) {
    const initRes = runGit(expDir, ['init', '-b', 'main'], { allowFail: true });
    if (initRes.ok) {
      gitInitialized = true;
      const nameCheck = runGit(expDir, ['config', 'user.name'], { allowFail: true });
      if (!nameCheck.ok || !nameCheck.stdout) runGit(expDir, ['config', 'user.name', 'H2A-Playbook'], { allowFail: true });
      const emailCheck = runGit(expDir, ['config', 'user.email'], { allowFail: true });
      if (!emailCheck.ok || !emailCheck.stdout) runGit(expDir, ['config', 'user.email', 'h2a@local'], { allowFail: true });
      commitChanges(expDir, seeded ? 'chore(init): seed 3 H2A starter experience cards and POLICY.md' : 'chore(init): initialize H2A-Playbook store');
    }
  } else if (seeded || policyCreated) {
    commitChanges(expDir, seeded ? 'chore(init): seed starter cards and POLICY.md' : 'chore(policy): add default POLICY.md');
  }

  return { ok: true, expDir, seeded, policyCreated, gitInitialized };
}

export function rebuildIndex(expDir) {
  const { cardsDir, inboxDir, archivedDir } = ensureDirs(expDir);
  const cards = listMd(cardsDir).map((f) => loadCard(f, expDir, 'active'));
  const inboxCount = listMd(inboxDir).length;
  const archivedCount = listMd(archivedDir).length;

  const themeCounts = new Map();
  const tagCounts = new Map();
  for (const c of cards) {
    themeCounts.set(c.theme, (themeCounts.get(c.theme) || 0) + 1);
    for (const t of c.tags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
  }

  const themeSummary = Array.from(themeCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([k, v]) => `\`${k}\` (${v})`)
    .join(' · ');
  const tagSummary = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([k, v]) => `\`#${k}\` (${v})`)
    .join(' · ');

  const inboxSegment = inboxCount > 0 ? ` · **暂存 ${inboxCount}**` : '';
  const rows = cards.map(
    (c) =>
      `| \`${c.id}\` | ${c.theme} | ${c.tags.map((t) => `\`#${t}\``).join(' ')} | ${c.title} | ${c.trigger || '—'} | ${c.createdAt || '—'} / ${c.updatedAt || '—'} | \`${c.version}\` | ${c.sourceCount} | \`${c.relPath}\` |`
  );

  const lines = [
    '# H2A-Playbook 协同经验库总索引（INDEX）',
    '',
    '> 位置：`~/.orca/experience/`（独立于 Obsidian · 扁平多标签 Markdown · 本地 Git 快照可回滚）  ',
    `> 当前规模：**正式母卡 ${cards.length} 张** · **主题 ${themeCounts.size} 个** · **标签 ${tagCounts.size} 个**${inboxSegment} · **已归档 ${archivedCount}**  `,
    '> 治理策略：`POLICY.md`（不变的 `H↔A` / `A↔A` 核心宪章 + 可随时演化的整理策略）',
    '',
    '## 主题与多标签总览',
    '',
    `- **主题分布**：${themeSummary || '暂无'}`,
    `- **标签索引**：${tagSummary || '暂无'}`,
    '',
    '## 正式经验母卡清单',
    '',
    '| 编号 | 主题 | 标签 | 标题 | 一句话适用时机 | 创建 / 更新 | 版本 | 融合 | 文件路径 |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | ---: | :--- |',
    ...(rows.length > 0 ? rows : ['| — | — | — | 暂无经验卡 | — | — | — | 0 | — |']),
    '',
    '## 常用口令（在治理 Bot 中直接发送）',
    '',
    '- **`目录`** / **`分类`**：打开可点进详情的总览卡片（支持主题/标签筛选与零 JS 折叠兜底）',
    '- **`查 <关键词>`** / **`查 #<标签>`**：检索经验卡或直接用自然语言提问',
    '- **`看 EXP-001`**：渲染单卡详情（含 `§1`–`§5` 与按小节一一对应的提建议区）',
    '- **`立即整理全库`**：按 `POLICY.md` 通读全库，自主合并重叠卡、瘦身与归一化标签',
    '- **`撤销`**：安全回滚最近一次入库或整理（Git revert）',
    '',
  ];
  const indexPath = path.join(expDir, 'INDEX.md');
  fs.writeFileSync(indexPath, lines.join('\n'), 'utf8');
  return {
    ok: true,
    indexPath,
    cardCount: cards.length,
    themeCount: themeCounts.size,
    tagCount: tagCounts.size,
    inboxCount,
    archivedCount,
  };
}

export function commitChanges(expDir, message) {
  const index = rebuildIndex(expDir);
  if (!hasGitRepo(expDir)) {
    return { ok: true, committed: false, reason: 'NO_GIT_REPO', hash: '', index };
  }
  const tracked = ['INDEX.md', 'POLICY.md', 'cards', '_inbox', '_archived', '.gitignore'].filter((p) =>
    fs.existsSync(path.join(expDir, p))
  );
  if (tracked.length === 0) {
    return { ok: true, committed: false, hash: '', index };
  }
  const safeMsg = String(message || 'chore(exp): update experience cards').trim();
  runGit(expDir, ['add', ...tracked], { allowFail: true });
  const status = runGit(expDir, ['status', '--porcelain', '--', ...tracked], { allowFail: true });
  if (!status.stdout) {
    const head = runGit(expDir, ['rev-parse', 'HEAD'], { allowFail: true });
    return { ok: true, committed: false, hash: head.ok ? head.stdout : '', message: safeMsg, index };
  }
  runGit(expDir, ['commit', '-m', safeMsg]);
  const head = runGit(expDir, ['rev-parse', 'HEAD'], { allowFail: true });
  const hash = head.ok ? head.stdout : '';
  return { ok: true, committed: true, hash, shortHash: hash.slice(0, 7), message: safeMsg, index };
}

export function shouldAutoOptimize(expDir) {
  const inboxFiles = listMd(path.join(expDir, '_inbox'));
  if (inboxFiles.length > 0) {
    return { shouldRun: true, reason: `暂存投稿 ${inboxFiles.length} 份` };
  }
  const cardFiles = listMd(path.join(expDir, 'cards'));
  if (hasGitRepo(expDir)) {
    const dirty = runGit(expDir, ['status', '--porcelain', '--', 'cards', '_inbox', 'POLICY.md'], { allowFail: true });
    if (dirty.stdout) {
      return { shouldRun: true, reason: '存在未提交的经验卡或 POLICY.md 变更' };
    }
    const lastOpt = runGit(
      expDir,
      ['log', '--grep=^refactor(auto-optimize):', '-n', '1', '--pretty=format:%H'],
      { allowFail: true }
    );
    if (!lastOpt.stdout) {
      return cardFiles.length >= 2
        ? { shouldRun: true, reason: `首次整理（当前共 ${cardFiles.length} 张经验卡）` }
        : { shouldRun: false, reason: '经验卡不足 2 张且无暂存投稿' };
    }
    const changed = runGit(
      expDir,
      ['diff', '--name-only', `${lastOpt.stdout}..HEAD`, '--', 'cards', 'POLICY.md'],
      { allowFail: true }
    );
    if (changed.stdout) {
      const files = changed.stdout.split('\n').filter(Boolean);
      return { shouldRun: true, reason: `自上次整理以来有 ${files.length} 个文件更新` };
    }
    return { shouldRun: false, reason: '自上次整理以来无新增或变更' };
  }
  return { shouldRun: cardFiles.length >= 2, reason: `当前共 ${cardFiles.length} 张经验卡` };
}

export function getHistory(expDir, limit = 12) {
  if (!hasGitRepo(expDir)) return [];
  const r = runGit(
    expDir,
    ['log', '-n', String(limit), '--pretty=format:%H%x1f%h%x1f%aI%x1f%s'],
    { allowFail: true }
  );
  if (!r.ok || !r.stdout) return [];
  return r.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, shortHash, date, subject] = line.split('\x1f');
      return { hash, shortHash, date, subject };
    });
}

export function getCommitDiff(expDir, hash) {
  if (!hasGitRepo(expDir)) {
    return { ok: false, message: '经验库尚未初始化 Git 快照。' };
  }
  const target = hash && hash.trim() ? hash.trim() : 'HEAD';
  const statRes = runGit(expDir, ['show', '--stat', '--pretty=format:%H%x1f%h%x1f%aI%x1f%s', target], {
    allowFail: true,
  });
  if (!statRes.ok) {
    return { ok: false, message: statRes.stderr || `未找到快照 ${target}` };
  }
  const lines = statRes.stdout.split('\n');
  const [fullHash, shortHash, date, subject] = (lines[0] || '').split('\x1f');
  const patchRes = runGit(expDir, ['show', '--pretty=format:', target], { allowFail: true });
  return {
    ok: true,
    hash: fullHash,
    shortHash,
    date,
    subject,
    stat: lines.slice(1).join('\n').trim(),
    diff: (patchRes.stdout || '').slice(0, 40_000),
  };
}

export function getSnapshot(expDir) {
  const { cardsDir, inboxDir, archivedDir } = ensureDirs(expDir);
  const cards = listMd(cardsDir).map((f) => loadCard(f, expDir, 'active'));
  const archived = listMd(archivedDir).map((f) => loadCard(f, expDir, 'archived'));
  const inboxCount = listMd(inboxDir).length;

  const themeMap = new Map();
  const tagMap = new Map();
  for (const c of cards) {
    themeMap.set(c.theme, (themeMap.get(c.theme) || 0) + 1);
    for (const t of c.tags) tagMap.set(t, (tagMap.get(t) || 0) + 1);
  }
  const themes = Array.from(themeMap.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([name, count]) => ({ name, count }));
  const tags = Array.from(tagMap.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([name, count]) => ({ name, count }));

  const history = getHistory(expDir, 15);
  let canUndo = false;
  if (hasGitRepo(expDir)) {
    const cnt = runGit(expDir, ['rev-list', '--count', 'HEAD'], { allowFail: true });
    canUndo = (parseInt(cnt.stdout || '0', 10) || 0) > 1;
  }

  return {
    expDir,
    cards: cards.map(toSummary),
    archived: archived.map(toSummary),
    inboxCount,
    themes,
    tags,
    history,
    canUndo,
  };
}

function findCardFile(expDir, id) {
  const { cardsDir, archivedDir } = ensureDirs(expDir);
  const wanted = String(id || '').trim().toLowerCase();
  for (const [dir, status] of [
    [cardsDir, 'active'],
    [archivedDir, 'archived'],
  ]) {
    for (const full of listMd(dir)) {
      const c = loadCard(full, expDir, status);
      if (c.id.toLowerCase() === wanted || path.basename(full, '.md').toLowerCase().startsWith(wanted)) {
        return { card: c, dir, status };
      }
    }
  }
  return null;
}

export function getCard(expDir, id) {
  const found = findCardFile(expDir, id);
  if (!found) return { ok: false, message: `未找到经验卡：${id}` };
  return { ok: true, card: found.card };
}

export function resolveCardFromRaw(expDir, rawText) {
  const { meta } = parseFrontmatter(String(rawText || ''));
  const fmId = typeof meta.id === 'string' ? meta.id.trim() : '';
  if (!fmId) return { ok: true, isExperienceCard: false };
  const found = findCardFile(expDir, fmId);
  if (!found) return { ok: true, isExperienceCard: false };
  return { ok: true, isExperienceCard: true, card: found.card };
}

export function saveCard(expDir, input) {
  const found = findCardFile(expDir, input.id);
  if (!found) return { ok: false, message: `未找到经验卡：${input.id}` };
  const prev = found.card;
  const nextTitle = (typeof input.title === 'string' && input.title.trim()) || prev.title;
  const nextTheme = (typeof input.theme === 'string' && input.theme.trim()) || prev.theme;
  const nextTags = Array.isArray(input.tags)
    ? Array.from(new Set(input.tags.map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean)))
    : prev.tags;
  const nextVersion = input.bumpVersion ? bumpMinorVersion(prev.version) : prev.version;
  const nextMeta = {
    id: prev.id,
    title: nextTitle,
    theme: nextTheme,
    tags: nextTags,
    version: nextVersion,
    source_count: prev.sourceCount,
    status: prev.status,
    created_at: prev.createdAt || prev.updatedAt || todayStr(),
    updated_at: todayStr(),
  };
  const nextRaw = `${serializeFrontmatter(nextMeta)}\n\n${String(input.body ?? prev.body).trim()}\n`;
  assertInside(prev.filePath, expDir);
  fs.writeFileSync(prev.filePath, nextRaw, 'utf8');
  const committed = commitChanges(
    expDir,
    input.commitMessage || `fix(card): update ${prev.id} ${nextTitle} (${nextVersion})`
  );
  const updated = loadCard(prev.filePath, expDir, prev.status);
  return { ok: true, card: updated, commitHash: committed.hash || '', snapshot: getSnapshot(expDir) };
}

function nextExpId(expDir) {
  const { cardsDir, archivedDir } = ensureDirs(expDir);
  let maxNum = 0;
  for (const dir of [cardsDir, archivedDir]) {
    for (const full of listMd(dir)) {
      const m = /^EXP-(\d+)/i.exec(path.basename(full));
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    }
  }
  return `EXP-${String(maxNum + 1).padStart(3, '0')}`;
}

export function createCard(expDir, input) {
  const { cardsDir } = ensureDirs(expDir);
  const title = String(input.title || '').trim();
  if (!title) return { ok: false, message: '标题不能为空。' };
  const theme = String(input.theme || '人机协同').trim() || '人机协同';
  const tags = Array.isArray(input.tags)
    ? Array.from(new Set(input.tags.map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean)))
    : [];
  const doRule = String(input.doRule || '').trim() || '先对齐核心场景与目标，再做最小改动。';
  const dontRule = String(input.dontRule || '').trim() || '禁止未验证真机/核心约束前直接铺大摊子。';
  const id = nextExpId(expDir);
  const fileName = `${id}_${safeSlug(title)}.md`;
  const filePath = assertInside(path.join(cardsDir, fileName), cardsDir);
  const today = todayStr();

  const body =
    typeof input.body === 'string' && input.body.trim()
      ? input.body.trim()
      : [
          `# ${id}：${title}`,
          '',
          '> [!summary] 核心铁律',
          `> - **✅ 要做**：${doRule}`,
          `> - **⛔ 忌做（红线）**：${dontRule}`,
          '',
          '## §1 触发场景',
          '',
          '- （补充何时必须想起这条经验）',
          '',
          '## §2 踩坑根因',
          '',
          '- （用 2–3 句直指本质）',
          '',
          '## §3 直接照抄的做法与话术',
          '',
          '1. （写出可以直接复制执行的动作）',
          '',
          '## §4 适用边界与反例',
          '',
          '- **不适用**：（哪些场景不要生搬硬套）',
          '',
          '## §5 修订记录与个人补充',
          '',
          `- \`${today}\` \`v1.0\`：在桌面「H2A 经验库」插件中新建。`,
        ].join('\n');

  const meta = {
    id,
    title,
    theme,
    tags,
    version: 'v1.0',
    source_count: 1,
    status: 'active',
    created_at: today,
    updated_at: today,
  };
  fs.writeFileSync(filePath, `${serializeFrontmatter(meta)}\n\n${body}\n`, 'utf8');
  const committed = commitChanges(expDir, `feat(card): add ${id} ${title}`);
  const card = loadCard(filePath, expDir, 'active');
  return { ok: true, card, commitHash: committed.hash || '', snapshot: getSnapshot(expDir) };
}

export function setCardStatus(expDir, { id, status }) {
  const found = findCardFile(expDir, id);
  if (!found) return { ok: false, message: `未找到经验卡：${id}` };
  const { cardsDir, archivedDir } = ensureDirs(expDir);
  const targetStatus = status === 'archived' ? 'archived' : 'active';
  const prev = found.card;
  if (prev.status === targetStatus) {
    return { ok: true, snapshot: getSnapshot(expDir) };
  }
  const destDir = targetStatus === 'archived' ? archivedDir : cardsDir;
  const destPath = assertInside(path.join(destDir, path.basename(prev.filePath)), destDir);
  const nextMeta = {
    id: prev.id,
    title: prev.title,
    theme: prev.theme,
    tags: prev.tags,
    version: prev.version,
    source_count: prev.sourceCount,
    status: targetStatus,
    created_at: prev.createdAt || prev.updatedAt || todayStr(),
    updated_at: todayStr(),
  };
  fs.writeFileSync(destPath, `${serializeFrontmatter(nextMeta)}\n\n${prev.body.trim()}\n`, 'utf8');
  if (path.resolve(prev.filePath) !== path.resolve(destPath) && fs.existsSync(prev.filePath)) {
    fs.unlinkSync(prev.filePath);
  }
  commitChanges(
    expDir,
    targetStatus === 'archived' ? `chore(archive): archive ${prev.id}` : `chore(restore): restore ${prev.id}`
  );
  return { ok: true, snapshot: getSnapshot(expDir) };
}

export function undoCommit(expDir, hash) {
  if (!hasGitRepo(expDir)) {
    return { ok: false, message: '经验库尚未初始化 Git 快照。' };
  }
  const cnt = runGit(expDir, ['rev-list', '--count', 'HEAD'], { allowFail: true });
  if ((parseInt(cnt.stdout || '0', 10) || 0) <= 1) {
    return { ok: false, message: '当前只有初始快照，没有可撤销的上一次变更。' };
  }
  const target = hash && hash.trim() ? hash.trim() : 'HEAD';
  const rev = runGit(expDir, ['rev-parse', target], { allowFail: true });
  if (!rev.ok) {
    return { ok: false, message: rev.stderr || `无效的快照：${target}` };
  }
  const r = runGit(expDir, ['revert', '--no-edit', rev.stdout], { allowFail: true });
  if (!r.ok) {
    runGit(expDir, ['revert', '--abort'], { allowFail: true });
    return { ok: false, message: r.stderr || '撤销存在冲突，已中止并保持原状。' };
  }
  rebuildIndex(expDir);
  const st = runGit(expDir, ['status', '--porcelain', '--', 'INDEX.md'], { allowFail: true });
  if (st.stdout) {
    runGit(expDir, ['add', 'INDEX.md']);
    runGit(expDir, ['commit', '--amend', '--no-edit']);
  }
  const newHead = runGit(expDir, ['rev-parse', 'HEAD'], { allowFail: true });
  return {
    ok: true,
    reverted: rev.stdout,
    revertedShort: rev.stdout.slice(0, 7),
    newHash: newHead.stdout || '',
    newShort: (newHead.stdout || '').slice(0, 7),
    snapshot: getSnapshot(expDir),
  };
}

export function resolveOrcaBin() {
  const macAppBin = '/Applications/Orca.app/Contents/Resources/bin/orca';
  if (fs.existsSync(macAppBin)) return macAppBin;
  return 'orca';
}

export async function resolvePluginKey({ fallback = 'local.h2a-playbook', orcaBin, execImpl } = {}) {
  const run = execImpl || execFileAsync;
  const bin = orcaBin || resolveOrcaBin();
  try {
    const { stdout } = await run(bin, ['plugin', 'list', '--json'], { timeout: 10_000 });
    const parsed = JSON.parse(stdout);
    const plugins = parsed?.result?.plugins || [];
    const matched = plugins.find(
      (p) => typeof p?.pluginKey === 'string' && p.pluginKey.endsWith('.h2a-playbook')
    );
    if (matched?.pluginKey) return matched.pluginKey;
  } catch {
    // ignore CLI error and use fallback
  }
  return fallback;
}

export async function checkBotReady({ botName = '经验总结', orcaBin, execImpl } = {}) {
  const targetName = String(botName || '经验总结').trim() || '经验总结';
  const run = execImpl || execFileAsync;
  const bin = orcaBin || resolveOrcaBin();
  try {
    const { stdout } = await run(bin, ['bot', 'chats', '--bot', targetName, '--json'], { timeout: 10_000 });
    const parsed = JSON.parse(stdout);
    const chats = parsed?.result?.chats || [];
    const target = chats.find((c) => c.home) || chats[0];
    if (!target?.id) {
      return { ready: false, botName: targetName, reason: `尚未找到「${targetName}」的可用会话` };
    }
    return { ready: true, botName: targetName, chatId: target.id };
  } catch (err) {
    return { ready: false, botName: targetName, reason: err?.message || String(err) };
  }
}

export function formatAnchoredOptimizationMessage({ id, section, instruction, items }) {
  const cleanId = String(id || '').trim();
  const normalizedItems = [];
  if (Array.isArray(items)) {
    for (const it of items) {
      const suggestion = String(it?.suggestion || '').trim();
      if (!suggestion) continue;
      const sec = String(it?.section || '整卡').trim() || '整卡';
      normalizedItems.push({ section: sec, suggestion });
    }
  }
  const singleText = String(instruction || '').trim();
  if (singleText && normalizedItems.length === 0) {
    const sec = String(section || '整卡').trim() || '整卡';
    normalizedItems.push({ section: sec, suggestion: singleText });
  }
  if (!cleanId) {
    return singleText ? `【H2A 经验库 · 提问/记录】\n${singleText}` : '';
  }
  if (normalizedItems.length === 0) return '';
  const lines = normalizedItems.map((it) => `- [${it.section}] ${it.suggestion}`).join('\n');
  return [
    `优化 ${cleanId}：`,
    lines,
    '',
    '请只精准修改以上对应小节（未点名的小节保持不动；[整卡] 可通盘精炼），保留原 created_at，更新 updated_at、递增版本、记入 §5、提交 Git 快照（exp_commit），并回传更新后的卡片。',
  ].join('\n');
}

export async function sendToExperienceBot({ message, expDir, botName = '经验总结', orcaBin, execImpl }) {
  const targetName = String(botName || '经验总结').trim() || '经验总结';
  const run = execImpl || execFileAsync;
  const bin = orcaBin || resolveOrcaBin();
  try {
    const { stdout: chatsOut } = await run(bin, ['bot', 'chats', '--bot', targetName, '--json'], {
      timeout: 15_000,
    });
    const parsed = JSON.parse(chatsOut);
    const chats = parsed?.result?.chats || [];
    const target = chats.find((c) => c.home) || chats[0];
    if (!target || !target.id) {
      throw new Error(`未找到「${targetName}」Bot 的可用会话`);
    }
    await run(bin, ['agent', 'send', `orca_session_id:${target.id}`, message, '--json'], {
      timeout: 20_000,
    });
    return { ok: true, chatId: target.id, message: `已发送给「${targetName}」Bot。` };
  } catch (err) {
    if (expDir) {
      try {
        const { inboxDir } = ensureDirs(expDir);
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
        const fbPath = path.join(inboxDir, `${stamp}_来自H2A经验库.md`);
        fs.writeFileSync(fbPath, `${message}\n`, 'utf8');
        return {
          ok: true,
          fallbackInboxPath: fbPath,
          message: `未能直连「${targetName}」（${err?.message || err}），已暂存到兜底暂存箱 _inbox/。`,
        };
      } catch {
        // fall through
      }
    }
    return { ok: false, message: `发送给「${targetName}」Bot 失败：${err?.message || err}` };
  }
}
