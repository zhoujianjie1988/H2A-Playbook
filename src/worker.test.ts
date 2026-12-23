import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, assert, mockHost, mountWorker, test, type TestWorker } from 'orca/testing';
import {
  BRIDGE_DIR_NAME,
  ensureBridgeFile,
  ensureGitExclude,
  readActiveContext,
  syncBridgeToSource,
  syncSourceToBridge,
} from './core/bridge.mjs';
import { DEFAULT_KIT_DIR, formatAnchoredOptimizationMessage, initStoreIfNeeded, sendToExperienceBot } from './core/store.mjs';
import * as workerModule from './worker';

let activeWorker: TestWorker | undefined;
const tempDirs: string[] = [];

afterEach(async () => {
  if (activeWorker) {
    await activeWorker.deactivate();
    activeWorker = undefined;
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

test('cold-start seeding creates 3 starter cards, POLICY.md, and Git repo without overwriting existing user cards', () => {
  const emptyDir = mkTmp('h2a-cold-');
  const init1 = initStoreIfNeeded(emptyDir, DEFAULT_KIT_DIR);
  assert.equal(init1.ok, true);
  assert.equal(init1.seeded, true);
  assert.equal(init1.policyCreated, true);
  assert.equal(init1.gitInitialized, true);
  assert.ok(fs.existsSync(path.join(emptyDir, 'POLICY.md')));
  assert.ok(fs.existsSync(path.join(emptyDir, 'INDEX.md')));
  assert.ok(fs.existsSync(path.join(emptyDir, '.git')));
  const cards = fs.readdirSync(path.join(emptyDir, 'cards')).filter((f) => f.endsWith('.md'));
  assert.equal(cards.length, 3);

  // Modify EXP-001 to verify re-init NEVER overwrites existing user cards
  const exp1Path = path.join(emptyDir, 'cards', cards.find((c) => c.startsWith('EXP-001'))!);
  fs.writeFileSync(exp1Path, `${fs.readFileSync(exp1Path, 'utf8')}\n- USER_CUSTOM_LINE\n`, 'utf8');
  const init2 = initStoreIfNeeded(emptyDir, DEFAULT_KIT_DIR);
  assert.equal(init2.seeded, false);
  assert.ok(fs.readFileSync(exp1Path, 'utf8').includes('USER_CUSTOM_LINE'));
});

test('worker manages snapshot, create, save preserving created_at, archive, diff, safe git undo, and weekly automation', async () => {
  const expDir = mkTmp('h2a-worker-');
  const automations: Array<{
    id: string;
    name: string;
    agent: string;
    prompt: string;
    promptTruncated: boolean;
    projectId: string | null;
    hostId: string | null;
    workspaceId: string | null;
    workspaceMode: 'existing' | 'new-per-run';
    schedule: string | null;
    timezone: string;
    enabled: boolean;
    nextRunAt: number | null;
    lastRunAt: number | null;
    createdByThisPlugin: boolean;
  }> = [];

  const host = mockHost({
    settings: { experienceDir: expDir, botName: '我的复盘助手', defaultAgent: 'codex' },
    results: {
      'workspace.list': {
        workspaces: [{ id: 'ws-main', kind: 'worktree', name: 'main', path: expDir, branch: 'main', hostId: 'local' }],
        truncated: false,
      },
      'workspace.readContext': { workspaceId: 'ws-main', branch: 'main', displayName: 'main', terminals: [] },
      'automation.list': () => ({ automations, truncated: false }),
      'automation.create': (params: { name: string; prompt: string; agent: string; schedule: string; timezone?: string; enabled?: boolean }) => {
        const created = {
          id: 'auto_1',
          name: params.name,
          agent: params.agent,
          prompt: params.prompt,
          promptTruncated: false,
          projectId: null,
          hostId: null,
          workspaceId: null,
          workspaceMode: 'new-per-run' as const,
          schedule: params.schedule,
          timezone: params.timezone || 'Asia/Shanghai',
          enabled: Boolean(params.enabled),
          nextRunAt: null,
          lastRunAt: null,
          createdByThisPlugin: true,
        };
        automations.push(created);
        return { automationId: created.id };
      },
      'automation.update': (params: { automationId: string; enabled?: boolean }) => {
        const hit = automations.find((a) => a.id === params.automationId);
        if (!hit) return { updated: false, reason: 'changed' };
        if (typeof params.enabled === 'boolean') hit.enabled = params.enabled;
        return { updated: true };
      },
    },
  });
  activeWorker = await mountWorker(workerModule, { host });

  const snap1 = await activeWorker.request('exp.snapshot', undefined);
  assert.equal(snap1.cards.length, 3);
  assert.equal(snap1.tags.length, 6);
  assert.equal(snap1.canUndo, false);

  const created = await activeWorker.request('exp.create', {
    title: '真机验收清单',
    theme: '多智能体协同',
    tags: ['真机验证', '协作节奏'],
    doRule: '先跑最小真机闭环',
    dontRule: '别把单测全绿当真机可用',
  });
  assert.equal(created.ok, true);
  assert.equal(created.card?.id, 'EXP-004');
  assert.ok(created.card?.createdAt && created.card.createdAt === created.card.updatedAt);

  // Backdate created_at to prove save preserves it
  const backRaw = fs
    .readFileSync(created.card!.filePath, 'utf8')
    .replace(`created_at: "${created.card!.createdAt}"`, 'created_at: "2026-09-15"');
  fs.writeFileSync(created.card!.filePath, backRaw, 'utf8');

  const saved = await activeWorker.request('exp.save', {
    id: 'EXP-004',
    body: `${created.card!.body}\n\n- 新增真机核验步骤`,
    bumpVersion: true,
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.card?.version, 'v1.1');
  assert.equal(saved.card?.createdAt, '2026-09-15');

  const diffRes = await activeWorker.request('exp.diff', {});
  assert.equal(diffRes.ok, true);
  assert.match(diffRes.diff || '', /新增真机核验步骤/);

  const undoRes = await activeWorker.request('exp.undo', {});
  assert.equal(undoRes.ok, true);
  const afterUndo = await activeWorker.request('exp.get', { id: 'EXP-004' });
  assert.equal(afterUndo.card?.version, 'v1.0');

  const archRes = await activeWorker.request('exp.setStatus', { id: 'EXP-004', status: 'archived' });
  assert.equal(archRes.ok, true);
  assert.equal(archRes.snapshot?.cards.length, 3);
  assert.equal(archRes.snapshot?.archived.length, 1);

  // Test settingsStatus & weekly automation create + toggle
  const st0 = await activeWorker.request('exp.settingsStatus', undefined);
  assert.equal(st0.botName, '我的复盘助手');
  assert.equal(st0.automation.exists, false);

  const toggleOn = await activeWorker.request('exp.toggleWeeklyAutomation', { enabled: true });
  assert.equal(toggleOn.ok, true, toggleOn.message);
  assert.equal(toggleOn.enabled, true);
  assert.equal(automations.length, 1);

  const toggleOff = await activeWorker.request('exp.toggleWeeklyAutomation', { enabled: false });
  assert.equal(toggleOff.ok, true, toggleOff.message);
  assert.equal(toggleOff.enabled, false);
  assert.equal(automations[0].enabled, false);

  assert.deepEqual(activeWorker.refusals, []);
});

test('exp.openEditor builds git-excluded bridge for regular repo and linked worktree, and syncs on save', async () => {
  const expDir = mkTmp('h2a-bridge-exp-');
  const wsDir = mkTmp('h2a-ws-');
  execFileSync('git', ['-C', wsDir, 'init', '-b', 'main']);
  execFileSync('git', ['-C', wsDir, 'config', 'user.name', 'test']);
  execFileSync('git', ['-C', wsDir, 'config', 'user.email', 'test@local']);
  fs.writeFileSync(path.join(wsDir, 'README.md'), '# ws\n', 'utf8');
  execFileSync('git', ['-C', wsDir, 'add', '-A']);
  execFileSync('git', ['-C', wsDir, 'commit', '-m', 'init']);

  const host = mockHost({
    settings: { experienceDir: expDir },
    results: {
      'workspace.list': {
        workspaces: [{ id: 'ws-1', kind: 'worktree', name: 'main', path: wsDir, branch: 'main', hostId: 'local' }],
        truncated: false,
      },
      'workspace.readContext': { workspaceId: 'ws-1', branch: 'main', displayName: 'main', terminals: [] },
    },
  });
  activeWorker = await mountWorker(workerModule, { host });

  const opened = await activeWorker.request('exp.openEditor', { id: 'EXP-001' });
  assert.equal(opened.ok, true);
  assert.equal(opened.bridged, true);
  assert.ok(opened.path && opened.path.endsWith('.h2a') && fs.existsSync(opened.path));
  assert.ok(opened.sourcePath && opened.sourcePath.endsWith('.md'));
  assert.equal(execFileSync('git', ['-C', wsDir, 'status', '--short'], { encoding: 'utf8' }).trim(), '');
  assert.equal(readActiveContext(expDir)?.id, 'EXP-001');

  const orig = await activeWorker.request('exp.get', { id: 'EXP-001' });
  const saved = await activeWorker.request('exp.save', {
    id: 'EXP-001',
    body: `${orig.card!.body}\n\n- 桥接测试`,
    bumpVersion: true,
  });
  assert.equal(saved.ok, true);
  assert.ok(fs.readFileSync(opened.path, 'utf8').includes('桥接测试'));

  const wtDir = path.join(os.tmpdir(), `h2a-wt-${Date.now()}`);
  tempDirs.push(wtDir);
  execFileSync('git', ['-C', wsDir, 'worktree', 'add', '-b', 'wt-check', wtDir]);
  assert.equal(ensureGitExclude(wtDir, '.wt-test/').ok, true);
  assert.ok(fs.readFileSync(path.join(wsDir, '.git', 'info', 'exclude'), 'utf8').includes('.wt-test/'));

  assert.deepEqual(activeWorker.refusals, []);
});

test('A1 .h2a bridge works when workspace IS expDir, cleans stale .md mirrors, and syncs .h2a <-> .md bidirectionally', async () => {
  const expDir = mkTmp('h2a-a1-exp-');
  initStoreIfNeeded(expDir, DEFAULT_KIT_DIR);

  const cardsDir = path.join(expDir, 'cards');
  const exp1File = fs.readdirSync(cardsDir).find((f) => f.startsWith('EXP-001'))!;
  const realSourcePath = path.join(cardsDir, exp1File);

  // Seed a stale legacy .md mirror + stale .bridge-map.json entry inside .experience-bridge/
  const bridgeDir = path.join(expDir, BRIDGE_DIR_NAME);
  fs.mkdirSync(bridgeDir, { recursive: true });
  const staleMdMirror = path.join(bridgeDir, 'EXP-001_旧镜像.md');
  fs.writeFileSync(staleMdMirror, '# stale mirror\n', 'utf8');
  fs.writeFileSync(
    path.join(bridgeDir, '.bridge-map.json'),
    JSON.stringify(
      {
        version: 1,
        entries: {
          [staleMdMirror]: {
            bridgePath: staleMdMirror,
            sourcePath: realSourcePath,
            id: 'EXP-001',
            title: '旧镜像',
            lastSyncedHash: 'stale',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
      },
      null,
      2
    ),
    'utf8'
  );

  // Open when workspace IS expDir itself (no bypass — must still create .h2a bridge)
  const host = mockHost({
    settings: { experienceDir: expDir },
    results: {
      'workspace.list': {
        workspaces: [{ id: 'ws-exp', kind: 'worktree', name: 'exp', path: expDir, branch: 'main', hostId: 'local' }],
        truncated: false,
      },
      'workspace.readContext': { workspaceId: 'ws-exp', branch: 'main', displayName: 'exp', terminals: [] },
    },
  });
  activeWorker = await mountWorker(workerModule, { host });

  const opened = await activeWorker.request('exp.openEditor', { id: 'EXP-001' });
  assert.equal(opened.ok, true);
  assert.equal(opened.bridged, true);
  assert.ok(opened.path && opened.path.endsWith('.h2a') && fs.existsSync(opened.path));
  assert.equal(fs.existsSync(staleMdMirror), false, 'stale .md bridge mirror should be cleaned up');
  assert.equal(fs.existsSync(realSourcePath), true, 'real source .md in cards/ must stay untouched');
  assert.equal(execFileSync('git', ['-C', expDir, 'status', '--short'], { encoding: 'utf8' }).trim(), '');

  const mapRaw = JSON.parse(fs.readFileSync(path.join(bridgeDir, '.bridge-map.json'), 'utf8'));
  const entryKeys = Object.keys(mapRaw.entries);
  assert.equal(entryKeys.length, 1);
  assert.ok(entryKeys[0].endsWith('.h2a'));

  // Bridge (.h2a) -> Source (.md)
  const editedFromBridge = `${fs.readFileSync(opened.path, 'utf8')}\n- BIDIR_FROM_H2A\n`;
  fs.writeFileSync(opened.path, editedFromBridge, 'utf8');
  const b2s = syncBridgeToSource({ bridgeRoot: expDir, bridgePath: opened.path });
  assert.equal(b2s.ok, true);
  assert.equal(b2s.updated, true);
  assert.ok(fs.readFileSync(realSourcePath, 'utf8').includes('BIDIR_FROM_H2A'));
  // Second call with unchanged bridge is a clean no-op
  const b2sNoop = syncBridgeToSource({ bridgeRoot: expDir, bridgePath: opened.path });
  assert.equal(b2sNoop.updated, false);

  // Source (.md) -> Bridge (.h2a)
  const editedFromSource = `${fs.readFileSync(realSourcePath, 'utf8')}\n- BIDIR_FROM_MD\n`;
  fs.writeFileSync(realSourcePath, editedFromSource, 'utf8');
  const s2b = syncSourceToBridge({ bridgeRoot: expDir, sourcePath: realSourcePath });
  assert.equal(s2b.ok, true);
  assert.equal(s2b.updatedCount, 1);
  assert.ok(fs.readFileSync(opened.path, 'utf8').includes('BIDIR_FROM_MD'));

  // Re-ensuring with another untracked legacy .md file removes it safely inside .experience-bridge/
  const extraStaleMd = path.join(bridgeDir, 'EXP-001_untracked.md');
  fs.writeFileSync(extraStaleMd, '# orphan\n', 'utf8');
  ensureBridgeFile({ bridgeRoot: expDir, sourcePath: realSourcePath, id: 'EXP-001', title: '测试' });
  assert.equal(fs.existsSync(extraStaleMd), false);
  assert.equal(fs.existsSync(realSourcePath), true);

  assert.deepEqual(activeWorker.refusals, []);
});

test('sendToExperienceBot honors custom botName and falls back to _inbox/, anchored message format verified', async () => {
  const expDir = mkTmp('h2a-bot-');
  const calls: string[][] = [];
  const res = await sendToExperienceBot({
    message: formatAnchoredOptimizationMessage({
      id: 'EXP-003',
      items: [{ section: '§2 踩坑根因', suggestion: '补充 H↔A 案例' }],
    }),
    expDir,
    botName: '协同管家',
    execImpl: async (_bin: string, args: string[]) => {
      calls.push(args);
      if (args[0] === 'bot') {
        return { stdout: JSON.stringify({ result: { chats: [{ id: 'chat_custom', home: true }] } }) };
      }
      return { stdout: JSON.stringify({ ok: true }) };
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.chatId, 'chat_custom');
  assert.equal(calls[0][3], '协同管家');
  assert.match(calls[1][3], /\[§2 踩坑根因\] 补充 H↔A 案例/);

  const fb = await sendToExperienceBot({
    message: 'offline test',
    expDir,
    botName: '协同管家',
    execImpl: async () => {
      throw new Error('offline');
    },
  });
  assert.equal(fb.ok, true);
  assert.ok(fb.fallbackInboxPath && fs.existsSync(fb.fallbackInboxPath));
});

test('exp.openEditor stays in focused non-git Bot folder workspace and tolerates non-writable git exclude', async () => {
  const expDir = mkTmp('h2a-focus-exp-');
  const botFolderDir = mkTmp('h2a-focus-bot-');
  const otherWorktreeDir = mkTmp('h2a-focus-other-');
  initStoreIfNeeded(expDir, DEFAULT_KIT_DIR);

  const host = mockHost({
    settings: { experienceDir: expDir },
    results: {
      'workspace.list': {
        workspaces: [
          { id: 'ws-other', kind: 'worktree', name: 'other', path: otherWorktreeDir, branch: 'main', hostId: 'local' },
          { id: 'ws-bot', kind: 'folder', name: 'bot', path: botFolderDir, branch: null, hostId: 'local' },
        ],
        truncated: false,
      },
      'workspace.readContext': { workspaceId: 'ws-bot', branch: '', displayName: 'bot', terminals: [] },
    },
  });
  activeWorker = await mountWorker(workerModule, { host });

  const opened = await activeWorker.request('exp.openEditor', { id: 'EXP-001' });
  assert.equal(opened.ok, true);
  assert.equal(opened.bridged, true);
  assert.ok(opened.path && opened.path.endsWith('.h2a'));
  const expectedBridgeDir = fs.realpathSync(path.join(botFolderDir, BRIDGE_DIR_NAME));
  assert.ok(
    fs.realpathSync(opened.path).startsWith(expectedBridgeDir + path.sep),
    `expected bridge inside ${expectedBridgeDir}, got ${opened.path}`
  );
  assert.equal(fs.existsSync(path.join(otherWorktreeDir, BRIDGE_DIR_NAME)), false);

  // Broken .git/info (file instead of directory) must not throw inside ensureGitExclude / ensureBridgeFile
  const brokenGitDir = mkTmp('h2a-broken-git-');
  fs.mkdirSync(path.join(brokenGitDir, '.git'), { recursive: true });
  fs.writeFileSync(path.join(brokenGitDir, '.git', 'info'), 'not-a-directory', 'utf8');
  const exRes = ensureGitExclude(brokenGitDir, `${BRIDGE_DIR_NAME}/`);
  assert.equal(exRes.ok, false);
  const exp1File = fs.readdirSync(path.join(expDir, 'cards')).find((f) => f.startsWith('EXP-001'))!;
  const bridgeRes = ensureBridgeFile({
    bridgeRoot: brokenGitDir,
    sourcePath: path.join(expDir, 'cards', exp1File),
    id: 'EXP-001',
    title: '容错测试',
  });
  assert.equal(bridgeRes.bridged, true);
  assert.ok(bridgeRes.bridgePath.endsWith('.h2a') && fs.existsSync(bridgeRes.bridgePath));

  assert.deepEqual(activeWorker.refusals, []);
});
