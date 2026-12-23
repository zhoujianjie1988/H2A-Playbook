import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Disposable, OrcaWorkerApi } from 'orca/worker';
import {
  BRIDGE_DIR_NAME,
  ensureBridgeFile,
  isPathInsideDir,
  readActiveContext,
  saveActiveContext,
  syncAllBridgesInRoot,
  syncAllBridgesToSourceInRoot,
  syncSourceToBridge,
} from './core/bridge.mjs';
import {
  checkBotReady,
  createCard,
  DEFAULT_KIT_DIR,
  formatAnchoredOptimizationMessage,
  getCard,
  getCommitDiff,
  getHistory,
  getSnapshot,
  initStoreIfNeeded,
  resolveCardFromRaw,
  resolveExperienceDir,
  resolveOrcaBin,
  resolvePluginKey,
  saveCard,
  sendToExperienceBot,
  setCardStatus,
  undoCommit,
} from './core/store.mjs';
import type { AutomationStatus } from './protocol';

const execFileAsync = promisify(execFile);
const WEEKLY_RULE = 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=23;BYMINUTE=30';
const WEEKLY_TZ = 'Asia/Shanghai';
const WEEKLY_KEY = 'h2a-weekly-optimize';
const WEEKLY_NAME = 'H2A-Playbook 每周自动整理';
const WEEKLY_PROMPT =
  '立即整理全库\n\n（每周定时任务：先读 ~/.orca/experience/POLICY.md，调 exp_commit(precheckOnly=true) 判断是否有新增/变更；无变化直接简短跳过。若有变化：先快照，通读 cards/*.md 与 _inbox/*.md，按 H2A 定位合并瘦身、收敛每卡 2–3 个高复用标签，保留最早 created_at，淘汰旧卡软归档至 _archived/，提交 Git 并输出整理简报卡。）';

let activeWatchTimer: ReturnType<typeof setTimeout> | null = null;
let activeWatchers: fs.FSWatcher[] = [];
const bridgeWatchers = new Map<string, fs.FSWatcher>();
const bridgeWatchTimers = new Map<string, ReturnType<typeof setTimeout>>();
let activeDisposables: Disposable[] = [];
let activeCardId = '';
const trackedBridgeRoots = new Set<string>();

async function readPluginSettings(orca: OrcaWorkerApi): Promise<{
  expDir: string;
  botName: string;
  defaultAgent: string;
}> {
  let rawDir = '';
  let botName = '经验总结';
  let defaultAgent = 'antigravity';
  try {
    const settings = ((await orca.settings.get()) || {}) as Record<string, unknown>;
    if (typeof settings.experienceDir === 'string') rawDir = settings.experienceDir;
    if (typeof settings.botName === 'string' && settings.botName.trim()) botName = settings.botName.trim();
    if (typeof settings.defaultAgent === 'string' && settings.defaultAgent.trim()) {
      defaultAgent = settings.defaultAgent.trim();
    }
  } catch {
    // ignore missing settings
  }
  return { expDir: resolveExperienceDir(rawDir), botName, defaultAgent };
}

function ensureInitialized(expDir: string): void {
  try {
    initStoreIfNeeded(expDir, DEFAULT_KIT_DIR);
  } catch {
    // ignore init error if read-only
  }
}

function syncBridgeForSource(sourcePath: string): void {
  if (!sourcePath) return;
  for (const root of trackedBridgeRoots) {
    try {
      syncSourceToBridge({ bridgeRoot: root, sourcePath });
    } catch {
      // ignore
    }
  }
}

function syncAllTrackedBridges(): void {
  for (const root of trackedBridgeRoots) {
    try {
      syncAllBridgesInRoot(root);
    } catch {
      // ignore
    }
  }
}

function trackBridgeRoot(orca: OrcaWorkerApi, bridgeRoot: string): void {
  if (!bridgeRoot) return;
  const absRoot = path.resolve(bridgeRoot);
  trackedBridgeRoots.add(absRoot);
  if (process.env.NODE_TEST_CONTEXT || bridgeWatchers.has(absRoot)) return;
  const bridgeDir = path.join(absRoot, BRIDGE_DIR_NAME);
  try {
    fs.mkdirSync(bridgeDir, { recursive: true });
    const watcher = fs.watch(bridgeDir, () => {
      const prev = bridgeWatchTimers.get(absRoot);
      if (prev) clearTimeout(prev);
      const timer = setTimeout(() => {
        bridgeWatchTimers.delete(absRoot);
        void (async () => {
          try {
            const res = syncAllBridgesToSourceInRoot(absRoot);
            if (res.updatedCount > 0) {
              const { expDir } = await readPluginSettings(orca);
              await updateStatusBar(orca, expDir);
              postUpdated(orca);
            }
          } catch {
            // ignore
          }
        })();
      }, 180);
      bridgeWatchTimers.set(absRoot, timer);
    });
    watcher.unref?.();
    bridgeWatchers.set(absRoot, watcher);
  } catch {
    // ignore
  }
}

function postActiveChanged(orca: OrcaWorkerApi, id: string): void {
  try {
    orca.panels.post('exp.activeChanged', { id });
  } catch {
    // ignore
  }
}

function postUpdated(orca: OrcaWorkerApi): void {
  try {
    orca.panels.post('exp.updated', { ts: Date.now() });
  } catch {
    // ignore
  }
}

async function updateStatusBar(orca: OrcaWorkerApi, expDir: string): Promise<void> {
  try {
    const snap = getSnapshot(expDir);
    const suffix = snap.inboxCount > 0 ? ` · 暂存 ${snap.inboxCount}` : '';
    await orca.host.call('statusBar.update', {
      id: 'exp-summary',
      text: `H2A: ${snap.cards.length} 卡${suffix}`,
      tone: snap.inboxCount > 0 ? 'warning' : 'neutral',
      tooltip: `H2A 正式母卡 ${snap.cards.length} · 主题 ${snap.themes.length} · 标签 ${snap.tags.length}（点击刷新）`,
    });
  } catch {
    // ignore headless/mock
  }
}

async function findWeeklyAutomation(orca: OrcaWorkerApi): Promise<{
  id: string;
  name: string;
  enabled: boolean;
  schedule: string | null;
  timezone: string;
} | null> {
  try {
    const res = await orca.host.call('automation.list');
    const list = Array.isArray(res?.automations) ? res.automations : [];
    const hit = list.find(
      (a) =>
        typeof a?.name === 'string' &&
        (a.name.includes('经验库每周自动整理') ||
          a.name.includes('H2A-Playbook') ||
          a.name.includes('每周自动整理'))
    );
    if (!hit) return null;
    return {
      id: hit.id,
      name: hit.name,
      enabled: Boolean(hit.enabled),
      schedule: hit.schedule ?? null,
      timezone: hit.timezone || WEEKLY_TZ,
    };
  } catch {
    return null;
  }
}

async function pickFocusedBridgeWorkspace(
  orca: OrcaWorkerApi,
  expDir: string
): Promise<{ id: string; path: string } | null> {
  try {
    const listRes = await orca.host.call('workspace.list');
    const workspaces = Array.isArray(listRes?.workspaces) ? listRes.workspaces : [];
    const localOnly = workspaces.filter((ws) => ws.hostId === 'local' || ws.hostId === null);
    const pool = localOnly.length > 0 ? localOnly : workspaces;

    let focusedId = '';
    try {
      const ctx = await orca.host.call('workspace.readContext');
      if (ctx?.workspaceId) focusedId = ctx.workspaceId;
    } catch {
      // ignore
    }

    if (focusedId) {
      const focused =
        pool.find((ws) => ws.id === focusedId && ws.path) ||
        workspaces.find((ws) => ws.id === focusedId && ws.path);
      if (focused) return { id: focused.id, path: focused.path };
    }

    const expHolder = pool.find((ws) => ws.path && isPathInsideDir(expDir, ws.path));
    if (expHolder) return { id: expHolder.id, path: expHolder.path };

    const firstWorktree = pool.find((ws) => ws.kind === 'worktree' && ws.path);
    if (firstWorktree) return { id: firstWorktree.id, path: firstWorktree.path };

    const firstFolder = pool.find((ws) => ws.path);
    if (firstFolder) return { id: firstFolder.id, path: firstFolder.path };
  } catch {
    // ignore
  }
  return null;
}

export default function activate(orca: OrcaWorkerApi): void {
  deactivate();

  const notifyChange = () => {
    if (activeWatchTimer) clearTimeout(activeWatchTimer);
    activeWatchTimer = setTimeout(() => {
      void (async () => {
        const { expDir } = await readPluginSettings(orca);
        syncAllTrackedBridges();
        await updateStatusBar(orca, expDir);
        postUpdated(orca);
      })();
    }, 180);
  };

  void (async () => {
    const { expDir } = await readPluginSettings(orca);
    ensureInitialized(expDir);
    await updateStatusBar(orca, expDir);
    if (process.env.NODE_TEST_CONTEXT) return;
    for (const sub of ['cards', '_inbox', '_archived']) {
      const target = path.join(expDir, sub);
      try {
        fs.mkdirSync(target, { recursive: true });
        const w = fs.watch(target, () => notifyChange());
        w.unref?.();
        activeWatchers.push(w);
      } catch {
        // ignore
      }
    }
  })();

  activeDisposables.push(
    orca.commands.register('h2a.refresh', async () => {
      const { expDir } = await readPluginSettings(orca);
      ensureInitialized(expDir);
      await updateStatusBar(orca, expDir);
      postUpdated(orca);
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.snapshot', async () => {
      const { expDir } = await readPluginSettings(orca);
      ensureInitialized(expDir);
      const snap = getSnapshot(expDir);
      await updateStatusBar(orca, expDir);
      return snap;
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.get', async (input) => {
      const { expDir } = await readPluginSettings(orca);
      ensureInitialized(expDir);
      return getCard(expDir, String(input?.id || ''));
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.save', async (input) => {
      const { expDir } = await readPluginSettings(orca);
      const res = saveCard(expDir, input);
      if (res.ok && res.card) {
        syncBridgeForSource(res.card.filePath);
        await updateStatusBar(orca, expDir);
        postUpdated(orca);
      }
      return res;
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.create', async (input) => {
      const { expDir } = await readPluginSettings(orca);
      ensureInitialized(expDir);
      const res = createCard(expDir, input);
      if (res.ok) {
        await updateStatusBar(orca, expDir);
        postUpdated(orca);
      }
      return res;
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.setStatus', async (input) => {
      const { expDir } = await readPluginSettings(orca);
      const res = setCardStatus(expDir, input);
      if (res.ok) {
        syncAllTrackedBridges();
        await updateStatusBar(orca, expDir);
        postUpdated(orca);
      }
      return res;
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.history', async (input) => {
      const { expDir } = await readPluginSettings(orca);
      return { ok: true, commits: getHistory(expDir, input?.limit || 15) };
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.diff', async (input) => {
      const { expDir } = await readPluginSettings(orca);
      return getCommitDiff(expDir, input?.hash);
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.undo', async (input) => {
      const { expDir } = await readPluginSettings(orca);
      const res = undoCommit(expDir, input?.hash);
      if (res.ok) {
        syncAllTrackedBridges();
        await updateStatusBar(orca, expDir);
        postUpdated(orca);
        try {
          await orca.host.call('notifications.show', {
            title: 'H2A 经验库已撤销',
            body: `已回滚 ${res.revertedShort}（新快照 ${res.newShort}）`,
          });
        } catch {
          // ignore
        }
      }
      return res;
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.sendToBot', async (input) => {
      const { expDir, botName } = await readPluginSettings(orca);
      const message = formatAnchoredOptimizationMessage({
        id: input?.id,
        section: input?.section,
        instruction: input?.instruction,
        items: input?.items,
      });
      if (!message) return { ok: false, message: '请输入优化建议。' };
      const res = await sendToExperienceBot({ message, expDir, botName });
      if (res.ok) {
        try {
          await orca.host.call('notifications.show', {
            title: `已发送给「${botName}」Bot`,
            body: res.message || '',
          });
        } catch {
          // ignore
        }
      }
      return res;
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.triggerOptimize', async () => {
      const { expDir, botName } = await readPluginSettings(orca);
      const msg =
        '立即整理全库\n\n（由桌面「H2A-Playbook」插件触发：请先读 POLICY.md 并打快照，通读 cards/*.md 与 _inbox/*.md，按 H↔A / A↔A 定位合并瘦身、收敛每卡 2–3 个高复用标签，提交 Git 后回传整理简报卡。）';
      const res = await sendToExperienceBot({ message: msg, expDir, botName });
      if (res.ok) {
        try {
          await orca.host.call('notifications.show', {
            title: '已触发 AI 全库整理',
            body: res.message || '',
          });
        } catch {
          // ignore
        }
      }
      return res;
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.openEditor', async (input) => {
      const { expDir } = await readPluginSettings(orca);
      const id = String(input?.id || '').trim();
      const found = getCard(expDir, id);
      if (!found.ok || !found.card) {
        return { ok: false, mode: 'none' as const, message: found.message || `未找到经验卡：${id}` };
      }
      const card = found.card;
      const ws = await pickFocusedBridgeWorkspace(orca, expDir);
      const bridgeRoot = ws?.path || expDir;
      let openPath = card.filePath;
      let bridged = false;

      try {
        const bridge = ensureBridgeFile({
          bridgeRoot,
          sourcePath: card.filePath,
          id: card.id,
          title: card.title,
        });
        openPath = bridge.bridgePath;
        bridged = true;
        trackBridgeRoot(orca, bridgeRoot);
      } catch (err) {
        orca.log(`ensureBridgeFile failed: ${err instanceof Error ? err.message : String(err)}`);
      }

      saveActiveContext(expDir, card);
      activeCardId = card.id;
      postActiveChanged(orca, card.id);

      if (process.env.NODE_TEST_CONTEXT) {
        return {
          ok: true,
          mode: 'skipped' as const,
          id: card.id,
          path: openPath,
          sourcePath: card.filePath,
          bridged,
          message: 'test-mode: skipped open',
        };
      }

      const pluginKey = await resolvePluginKey({ fallback: 'local.h2a-playbook' });
      try {
        await execFileAsync(resolveOrcaBin(), ['plugin', 'open', pluginKey, '--editor', openPath, '--json'], {
          timeout: 15_000,
        });
        return {
          ok: true,
          mode: 'custom-editor' as const,
          id: card.id,
          path: openPath,
          sourcePath: card.filePath,
          bridged,
          message: `已在中间编辑区打开 ${card.id}`,
        };
      } catch (err) {
        orca.log(`plugin open --editor failed: ${err instanceof Error ? err.message : String(err)}`);
      }

      return {
        ok: false,
        mode: 'none' as const,
        id: card.id,
        path: openPath,
        sourcePath: card.filePath,
        bridged,
        message: '未能打开中间编辑区，请确认 Orca 桌面窗口已就绪。',
      };
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.notifyFocused', async (input) => {
      const { expDir } = await readPluginSettings(orca);
      const id = String(input?.id || '').trim();
      const found = getCard(expDir, id);
      if (!found.ok || !found.card) return { ok: false };
      saveActiveContext(expDir, found.card);
      activeCardId = found.card.id;
      postActiveChanged(orca, found.card.id);
      return { ok: true };
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.resolveFromRaw', async (input) => {
      const { expDir } = await readPluginSettings(orca);
      const res = resolveCardFromRaw(expDir, String(input?.rawText || ''));
      if (res.ok && res.isExperienceCard && res.card) {
        saveActiveContext(expDir, res.card);
        activeCardId = res.card.id;
        postActiveChanged(orca, res.card.id);
      }
      return res;
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.active', async () => {
      const { expDir } = await readPluginSettings(orca);
      const ctx = readActiveContext(expDir);
      const id = activeCardId || ctx?.id || '';
      return ctx?.id === id && ctx?.title ? { id, title: ctx.title } : { id };
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.settingsStatus', async () => {
      const { expDir, botName, defaultAgent } = await readPluginSettings(orca);
      const [existing, bot] = await Promise.all([
        findWeeklyAutomation(orca),
        process.env.NODE_TEST_CONTEXT
          ? Promise.resolve({ ready: false, botName, reason: 'test-mode' })
          : checkBotReady({ botName }),
      ]);
      const automation: AutomationStatus = existing
        ? {
            exists: true,
            id: existing.id,
            name: existing.name,
            enabled: existing.enabled,
            schedule: existing.schedule,
            timezone: existing.timezone,
          }
        : { exists: false, enabled: false, schedule: WEEKLY_RULE, timezone: WEEKLY_TZ };
      return {
        expDir,
        botName,
        defaultAgent,
        botReady: bot.ready,
        ...(bot.reason ? { botReason: bot.reason } : {}),
        automation,
      };
    })
  );

  activeDisposables.push(
    orca.panels.handle('exp.toggleWeeklyAutomation', async (input) => {
      const enabled = Boolean(input?.enabled);
      const { defaultAgent } = await readPluginSettings(orca);
      try {
        const existing = await findWeeklyAutomation(orca);
        if (existing) {
          const upd = await orca.host.call('automation.update', {
            automationId: existing.id,
            enabled,
          });
          if (!upd.updated) {
            return {
              ok: false,
              enabled: existing.enabled,
              automationId: existing.id,
              message: `未能切换定时任务（${upd.reason || 'cancelled'}）。`,
            };
          }
          return {
            ok: true,
            enabled,
            automationId: existing.id,
            message: enabled ? '已开启每周一 23:30 自动整理。' : '已暂停每周自动整理。',
          };
        }
        const { expDir } = await readPluginSettings(orca);
        const ws = await pickFocusedBridgeWorkspace(orca, expDir);
        if (!ws?.id) {
          return {
            ok: false,
            enabled: false,
            message: '请先在 Orca 打开一个工作区后再创建每周定时任务。',
          };
        }
        const created = await orca.host.call('automation.create', {
          name: WEEKLY_NAME,
          prompt: WEEKLY_PROMPT,
          agent: defaultAgent,
          workspaceId: ws.id,
          schedule: WEEKLY_RULE,
          timezone: WEEKLY_TZ,
          enabled,
          creationKey: WEEKLY_KEY,
        });
        return {
          ok: true,
          enabled,
          automationId: created.automationId,
          message: enabled ? '已创建并开启每周一 23:30 自动整理。' : '已创建（当前暂停）。',
        };
      } catch (err) {
        return {
          ok: false,
          enabled: !enabled,
          message: `操作定时任务失败：${err instanceof Error ? err.message : String(err)}`,
        };
      }
    })
  );
}

export function deactivate(): void {
  if (activeWatchTimer) {
    clearTimeout(activeWatchTimer);
    activeWatchTimer = null;
  }
  for (const timer of bridgeWatchTimers.values()) {
    clearTimeout(timer);
  }
  bridgeWatchTimers.clear();
  for (const w of bridgeWatchers.values()) {
    try {
      w.close();
    } catch {
      // ignore
    }
  }
  bridgeWatchers.clear();
  trackedBridgeRoots.clear();
  for (const w of activeWatchers) {
    try {
      w.close();
    } catch {
      // ignore
    }
  }
  activeWatchers = [];
  for (const d of activeDisposables) {
    try {
      d.dispose();
    } catch {
      // ignore
    }
  }
  activeDisposables = [];
}
