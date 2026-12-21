import fs from 'node:fs';
import path from 'node:path';
import { readActiveContext } from '../src/core/bridge.mjs';
import { renderExperienceCard } from '../src/core/renderer.mjs';
import {
  commitChanges,
  getCard,
  getSnapshot,
  initStoreIfNeeded,
  resolveExperienceDir,
  shouldAutoOptimize,
  undoCommit,
} from '../src/core/store.mjs';

export const TOOLS = [
  {
    name: 'exp_list',
    description:
      'List H2A-Playbook experience cards and theme/tag counts with optional theme, tag, or keyword filters.',
    inputSchema: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'Optional override for experience directory.' },
        theme: { type: 'string', description: 'Filter by theme name.' },
        tag: { type: 'string', description: 'Filter by tag (leading # optional).' },
        query: { type: 'string', description: 'Keyword match across id, title, theme, tags, and core rules.' },
        includeArchived: { type: 'boolean', description: 'Include soft-archived cards.' },
      },
    },
  },
  {
    name: 'exp_get',
    description: 'Read a single experience card by ID (e.g. EXP-001) including full Markdown body and timestamps.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Card ID such as EXP-001.' },
        dir: { type: 'string', description: 'Optional override for experience directory.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'exp_active_context',
    description: 'Read which experience card is currently open in the desktop center editor for ID-free revisions.',
    inputSchema: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'Optional override for experience directory.' },
      },
    },
  },
  {
    name: 'exp_commit',
    description:
      'Rebuild INDEX.md and commit changes (cards, POLICY.md, INDEX.md) to local Git, or run precheckOnly.',
    inputSchema: {
      type: 'object',
      properties: {
        message: { type: 'string', description: 'Git commit message.' },
        precheckOnly: {
          type: 'boolean',
          description: 'When true, only check whether auto-optimization has new work without committing.',
        },
        dir: { type: 'string', description: 'Optional override for experience directory.' },
      },
    },
  },
  {
    name: 'exp_undo',
    description: 'Safely revert the latest (or specified) Git snapshot in the experience store.',
    inputSchema: {
      type: 'object',
      properties: {
        hash: { type: 'string', description: 'Optional commit hash to revert (defaults to HEAD).' },
        dir: { type: 'string', description: 'Optional override for experience directory.' },
      },
    },
  },
  {
    name: 'exp_render_card',
    description:
      'Render a progressive ::orca-visual HTML card (index/item/report/inbox) with zero-JS details fallback.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['index', 'item', 'report', 'inbox'],
          description: 'Card view mode (default index).',
        },
        id: { type: 'string', description: 'Card ID when mode is item.' },
        theme: { type: 'string', description: 'Optional initial theme filter.' },
        tag: { type: 'string', description: 'Optional initial tag filter.' },
        query: { type: 'string', description: 'Optional keyword filter.' },
        hash: { type: 'string', description: 'Optional Git commit hash when mode is report.' },
        title: { type: 'string', description: 'Optional custom title when mode is report.' },
        scratchDir: {
          type: 'string',
          description: 'Output scratch directory (defaults to ORCA_CHAT_SCRATCH_DIR env var).',
        },
        dir: { type: 'string', description: 'Optional override for experience directory.' },
      },
    },
  },
];

export function handleToolCall(name, args = {}) {
  const expDir = resolveExperienceDir(args?.dir);
  initStoreIfNeeded(expDir);

  if (name === 'exp_list') {
    const snap = getSnapshot(expDir);
    const normTheme = String(args?.theme || '').trim();
    const normTag = String(args?.tag || '').replace(/^#/, '').trim().toLowerCase();
    const normQ = String(args?.query || '').trim().toLowerCase();
    const pool = args?.includeArchived ? [...snap.cards, ...snap.archived] : snap.cards;
    const filtered = pool.filter((c) => {
      if (normTheme && c.theme !== normTheme) return false;
      if (normTag && !c.tags.some((t) => t.toLowerCase() === normTag)) return false;
      if (normQ) {
        const hay = `${c.id} ${c.title} ${c.theme} ${c.tags.join(' ')} ${c.trigger} ${c.doRule} ${c.dontRule}`.toLowerCase();
        if (!hay.includes(normQ)) return false;
      }
      return true;
    });
    return {
      ok: true,
      expDir,
      total: filtered.length,
      cardCount: snap.cards.length,
      archivedCount: snap.archived.length,
      inboxCount: snap.inboxCount,
      themes: snap.themes,
      tags: snap.tags,
      cards: filtered,
      policyPath: path.join(expDir, 'POLICY.md'),
    };
  }

  if (name === 'exp_get') {
    return getCard(expDir, String(args?.id || ''));
  }

  if (name === 'exp_active_context') {
    const snap = getSnapshot(expDir);
    const active = readActiveContext(expDir);
    const policyPath = path.join(expDir, 'POLICY.md');
    return {
      ok: true,
      expDir,
      active,
      cardCount: snap.cards.length,
      policyPath: fs.existsSync(policyPath) ? policyPath : null,
    };
  }

  if (name === 'exp_commit') {
    if (args?.precheckOnly) {
      return { ok: true, ...shouldAutoOptimize(expDir) };
    }
    return commitChanges(expDir, args?.message);
  }

  if (name === 'exp_undo') {
    return undoCommit(expDir, args?.hash);
  }

  if (name === 'exp_render_card') {
    return renderExperienceCard({
      expDir,
      mode: args?.mode || 'index',
      id: args?.id || '',
      theme: args?.theme || '',
      tag: args?.tag || '',
      query: args?.query || '',
      hash: args?.hash || '',
      title: args?.title || '',
      scratchDir: args?.scratchDir || '',
    });
  }

  return { ok: false, code: 'UNKNOWN_TOOL', message: `Unknown tool: ${name}` };
}
