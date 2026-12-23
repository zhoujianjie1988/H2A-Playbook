import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_EXP_ROOT = path.join(os.homedir(), '.orca', 'experience');
const MAX_TOTAL_BYTES = 512 * 1024;
const EMBED_BUDGET_BYTES = 420 * 1024;

function parseArgs(argv) {
  const args = {
    mode: 'index',
    id: '',
    file: '',
    theme: '',
    tag: '',
    query: '',
    hash: '',
    title: '',
    dir: '',
    scratchDir: '',
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--mode' && i + 1 < argv.length) args.mode = argv[++i];
    else if (a === '--id' && i + 1 < argv.length) args.id = argv[++i];
    else if (a === '--file' && i + 1 < argv.length) args.file = argv[++i];
    else if (a === '--theme' && i + 1 < argv.length) args.theme = argv[++i];
    else if (a === '--tag' && i + 1 < argv.length) args.tag = argv[++i];
    else if (a === '--query' && i + 1 < argv.length) args.query = argv[++i];
    else if (a === '--hash' && i + 1 < argv.length) args.hash = argv[++i];
    else if (a === '--title' && i + 1 < argv.length) args.title = argv[++i];
    else if (a === '--dir' && i + 1 < argv.length) args.dir = argv[++i];
    else if (a === '--scratch-dir' && i + 1 < argv.length) args.scratchDir = argv[++i];
    else if (a === '--json') args.json = true;
    else if (a === '--help' || a === '-h') args.help = true;
  }
  return args;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInline(raw) {
  const escaped = escapeHtml(raw);
  return escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
}

function parseFrontmatter(text) {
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

function listMd(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => path.join(dir, e.name))
    .sort();
}

function loadItem(filePath, expRoot) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const { meta, body } = parseFrontmatter(raw);
  const headingMatch = /^#\s+(.+)$/m.exec(body);
  const title = String(meta.title || (headingMatch ? headingMatch[1].trim() : path.basename(filePath, '.md')));
  const idMatch = /^(EXP-\d+)/i.exec(String(meta.id || path.basename(filePath)));
  const id = String(meta.id || (idMatch ? idMatch[1].toUpperCase() : path.basename(filePath, '.md')));
  const theme = String(meta.theme || meta.category || '未归类').replace(/^\d+-/, '');
  const tags = Array.isArray(meta.tags)
    ? meta.tags.map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean)
    : [];
  const doMatch = /✅\s*要做(?:\*\*)?[：:]\s*(?:\*\*)?([^\n]+)/.exec(body);
  const dontMatch = /⛔\s*忌做[^：:\n]*[：:]\s*(?:\*\*)?([^\n]+)/.exec(body);
  const triggerMatch = /##\s*§1[^\n]*\n+([\s\S]*?)(?=\n##\s|$)/.exec(body);
  const triggerSnippet = triggerMatch
    ? triggerMatch[1]
        .split('\n')
        .map((l) => l.replace(/^[-*]\s+/, '').trim())
        .filter(Boolean)[0] || ''
    : '';
  const updatedAt = String(meta.updated_at || '');
  const createdAt = String(meta.created_at || updatedAt || '');
  return {
    id,
    title,
    theme,
    tags,
    version: String(meta.version || 'v1.0'),
    sourceCount: Number(meta.source_count) || 1,
    status: String(meta.status || 'active'),
    createdAt,
    updatedAt,
    relPath: path.relative(expRoot, filePath).split(path.sep).join('/'),
    filePath,
    body,
    doText: doMatch ? doMatch[1].replace(/\*\*/g, '').trim() : '',
    dontText: dontMatch ? dontMatch[1].replace(/\*\*/g, '').trim() : '',
    triggerSnippet,
  };
}

function formatDateLine(item, { compact = false } = {}) {
  if (compact && item.createdAt && item.updatedAt && item.createdAt === item.updatedAt) {
    return `创建/更新 ${item.updatedAt}`;
  }
  if (item.createdAt && item.updatedAt) {
    return `创建 ${item.createdAt} · 更新 ${item.updatedAt}`;
  }
  if (item.updatedAt) return `更新 ${item.updatedAt}`;
  if (item.createdAt) return `创建 ${item.createdAt}`;
  return '';
}

function parseCardSections(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const sections = [];
  let current = null;

  const pushCurrent = () => {
    if (!current) return;
    const text = current.lines.join('\n').trim();
    if (text || current.title) {
      sections.push({
        key: current.key,
        title: current.title,
        isCallout: current.isCallout,
        lines: current.lines,
      });
    }
    current = null;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^#\s+/.test(line) && !current) {
      i += 1;
      continue;
    }
    if (!current && !line.trim()) {
      i += 1;
      continue;
    }

    if (/^>\s?/.test(line) && !current) {
      const qLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      let calloutTitle = '核心铁律';
      if (qLines.length > 0) {
        const cm = /^\[!([a-zA-Z]+)\]\s*(.*)$/.exec(qLines[0].trim());
        if (cm) {
          calloutTitle = cm[2].trim() || '核心铁律';
          qLines.shift();
        }
      }
      sections.push({
        key: calloutTitle,
        title: calloutTitle,
        isCallout: true,
        lines: qLines,
      });
      continue;
    }

    const hm = /^##\s+(.+)$/.exec(line);
    if (hm) {
      pushCurrent();
      const rawTitle = hm[1].trim();
      current = {
        key: rawTitle,
        title: rawTitle,
        isCallout: false,
        lines: [],
      };
      i += 1;
      continue;
    }

    if (!current) {
      current = {
        key: '概述',
        title: '概述',
        isCallout: false,
        lines: [],
      };
    }
    current.lines.push(line);
    i += 1;
  }

  pushCurrent();
  return sections;
}

function renderSectionBody(lines, { isCallout = false } = {}) {
  const html = [];
  let i = 0;

  if (isCallout) {
    for (const ql of lines) {
      const t = ql.trim();
      if (!t) continue;
      if (/^[-*]\s+/.test(t)) {
        const item = t.replace(/^[-*]\s+/, '');
        const isDo = item.includes('✅');
        const isDont = item.includes('⛔');
        const cls = isDo ? 'rule-do' : isDont ? 'rule-dont' : 'rule-item';
        html.push(`<div class="exp-rule ${cls}">${renderInline(item)}</div>`);
      } else {
        html.push(`<p class="exp-p">${renderInline(t)}</p>`);
      }
    }
    return html.join('');
  }

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const qLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      const inner = qLines
        .map((ql) => ql.trim())
        .filter(Boolean)
        .map((t) => {
          if (/^[-*]\s+/.test(t)) {
            const item = t.replace(/^[-*]\s+/, '');
            const cls = item.includes('✅') ? 'rule-do' : item.includes('⛔') ? 'rule-dont' : 'rule-item';
            return `<div class="exp-rule ${cls}">${renderInline(item)}</div>`;
          }
          return `<p class="exp-p">${renderInline(t)}</p>`;
        })
        .join('');
      html.push(`<div class="exp-inline-quote">${inner}</div>`);
      continue;
    }

    const hm = /^###\s+(.+)$/.exec(line);
    if (hm) {
      html.push(`<h3 class="exp-h3">${renderInline(hm[1].trim())}</h3>`);
      i += 1;
      continue;
    }

    if (/^[-*]\s+/.test(line.trim())) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInline(lines[i].trim().replace(/^[-*]\s+/, ''))}</li>`);
        i += 1;
      }
      html.push(`<ul class="exp-list">${items.join('')}</ul>`);
      continue;
    }

    if (/^\d+\.\s+/.test(line.trim())) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInline(lines[i].trim().replace(/^\d+\.\s+/, ''))}</li>`);
        i += 1;
      }
      html.push(`<ol class="exp-list exp-ol">${items.join('')}</ol>`);
      continue;
    }

    const pLines = [];
    while (i < lines.length && lines[i].trim() && !/^(#{2,3}\s|>\s?|[-*]\s+|\d+\.\s+)/.test(lines[i].trim())) {
      pLines.push(lines[i].trim());
      i += 1;
    }
    html.push(`<p class="exp-p">${renderInline(pLines.join(' '))}</p>`);
  }

  return html.join('');
}

function renderDetailInnerHtml(item) {
  const sections = parseCardSections(item.body);
  const dateLine = formatDateLine(item, { compact: false });
  const sectionsHtml = sections
    .map((sec) => {
      const secKey = sec.key;
      const cls = sec.isCallout ? 'exp-sec-card exp-sec-callout' : 'exp-sec-card';
      return `<section class="${cls}" data-sec-key="${escapeHtml(secKey)}">
        <div class="exp-sec-head">
          <h2 class="exp-h2">${renderInline(sec.title)}</h2>
          <button type="button" class="exp-mini-btn" data-suggest-sec="${escapeHtml(secKey)}" data-suggest-id="${escapeHtml(item.id)}">✎ 提建议</button>
        </div>
        <div class="exp-sec-body">${renderSectionBody(sec.lines, { isCallout: sec.isCallout })}</div>
      </section>`;
    })
    .join('\n');

  return `<div class="exp-detail-meta-card">
    <h1 class="exp-title">${escapeHtml(item.title)}</h1>
    ${dateLine ? `<div class="exp-date-line">${escapeHtml(dateLine)}</div>` : ''}
    <div class="exp-badges">
      <span class="badge badge-primary">${escapeHtml(item.theme)}</span>
      <span class="badge">${escapeHtml(item.version)}</span>
      <span class="badge badge-ok">融合 ${item.sourceCount} 次</span>
      ${item.tags.map((t) => `<span class="badge">#${escapeHtml(t)}</span>`).join('')}
    </div>
  </div>
  <div class="exp-sec-list">${sectionsHtml}</div>`;
}

function renderComposerHtml({ initialId = '' } = {}) {
  return `<div class="exp-composer" id="exp-composer">
    <div class="exp-composer-head">
      <span class="exp-anchor-pill" id="exp-anchor-label">🎯 对应：${escapeHtml(initialId || '当前卡')} · 整卡</span>
      <button type="button" class="exp-chip-reset" id="exp-anchor-reset" hidden>× 整卡</button>
    </div>
    <textarea id="exp-suggest-input" class="exp-textarea" rows="2" placeholder="输入文字或语音建议，会自动带上上面的小节编号…"></textarea>
    <div class="exp-queue" id="exp-queue" hidden></div>
    <div class="exp-cmd-row">
      <button type="button" class="exp-cmd exp-cmd-primary" id="exp-copy-suggest-btn">📋 复制发给 Bot</button>
      <button type="button" class="exp-cmd" id="exp-stage-suggest-btn">＋ 暂存本条</button>
    </div>
  </div>`;
}

const CARD_CSS = `
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--background, #ffffff);
  color: var(--foreground, #171717);
  font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif);
  font-size: 14.5px;
  line-height: 1.54;
  -webkit-font-smoothing: antialiased;
}
[hidden] { display: none !important; }
.exp-root {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0;
  margin: 0;
  word-break: break-word;
  overflow-x: hidden;
}
.exp-header-slim {
  background: var(--card, #f8f8fa);
  color: var(--card-foreground, #171717);
  border: 1px solid var(--border, rgba(24,24,27,0.12));
  border-radius: var(--radius, 12px);
  padding: 10px 13px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}
.exp-header {
  background: var(--card, #f8f8fa);
  color: var(--card-foreground, #171717);
  border: 1px solid var(--border, rgba(24,24,27,0.12));
  border-radius: var(--radius, 12px);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.exp-title {
  margin: 0;
  font-size: 16px;
  line-height: 1.32;
  font-weight: 700;
}
.exp-sub {
  font-size: 12px;
  color: var(--muted-foreground, #52525b);
}
.exp-date-line {
  font-size: 11px;
  color: var(--muted-foreground, #52525b);
  font-variant-numeric: tabular-nums;
}
.exp-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
}
.exp-badges-nowrap {
  flex-wrap: nowrap;
  overflow: hidden;
}
.badge {
  display: inline-flex;
  align-items: center;
  font-size: 10.5px;
  line-height: 1.2;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--border, rgba(24,24,27,0.15));
  background: var(--secondary, #ededf0);
  color: var(--secondary-foreground, #18181b);
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}
.badge-muted {
  background: transparent;
  color: var(--muted-foreground, #52525b);
}
.badge-id {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-weight: 700;
  color: var(--primary, #4f46e5);
  border-color: color-mix(in srgb, var(--primary, #4f46e5) 35%, var(--border, rgba(24,24,27,0.15)));
  background: color-mix(in srgb, var(--primary, #4f46e5) 10%, transparent);
}
.badge-primary {
  background: var(--primary, #4f46e5);
  color: var(--primary-foreground, #ffffff);
  border-color: transparent;
  font-weight: 600;
}
.badge-ok {
  border-color: var(--chart-2, #059669);
  color: var(--chart-2, #059669);
  background: transparent;
}
.badge-warn {
  border-color: var(--chart-3, #d97706);
  color: var(--chart-3, #b45309);
  background: transparent;
}
.exp-theme-strip {
  display: flex;
  flex-wrap: nowrap;
  overflow-x: auto;
  gap: 5px;
  align-items: center;
  padding: 1px 0;
  scrollbar-width: none;
}
.exp-theme-strip::-webkit-scrollbar { display: none; }
.tag-btn {
  appearance: none;
  border: 1px solid var(--border, rgba(24,24,27,0.16));
  background: var(--card, #f8f8fa);
  color: var(--foreground, #171717);
  border-radius: 999px;
  padding: 4px 10px;
  min-height: 29px;
  font-size: 11.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.tag-btn.active {
  background: var(--primary, #4f46e5);
  color: var(--primary-foreground, #ffffff);
  border-color: transparent;
}
.tag-btn-clear {
  color: var(--muted-foreground, #52525b);
  border-style: dashed;
  background: transparent;
}
.exp-tag-fold {
  background: var(--card, #f8f8fa);
  border: 1px solid var(--border, rgba(24,24,27,0.12));
  border-radius: var(--radius, 10px);
}
.exp-tag-fold-sum {
  list-style: none;
  cursor: pointer;
  padding: 7px 11px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted-foreground, #52525b);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.exp-tag-fold-sum::-webkit-details-marker { display: none; }
.exp-fold-caret { transition: transform 0.14s ease; font-size: 12px; }
.exp-tag-fold[open] .exp-fold-caret { transform: rotate(180deg); }
.exp-tag-fold-body {
  padding: 0 10px 9px;
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.exp-tag-active-hint {
  font-size: 11px;
  font-weight: 600;
  color: var(--primary, #4f46e5);
  margin-left: auto;
}
.exp-list-wrap {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.exp-list-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--muted-foreground, #52525b);
  padding: 0 2px;
}
.exp-card-fold {
  background: var(--card, #f8f8fa);
  border: 1px solid var(--border, rgba(24,24,27,0.13));
  border-radius: var(--radius, 12px);
  overflow: hidden;
  transition: border-color 0.14s ease;
}
.exp-card-fold:hover, .exp-card-fold[open] {
  border-color: var(--primary, #4f46e5);
}
.exp-card-link {
  list-style: none;
  cursor: pointer;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  color: var(--foreground, #171717);
  -webkit-tap-highlight-color: transparent;
}
.exp-card-link::-webkit-details-marker { display: none; }
.exp-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
}
.exp-card-title-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  min-width: 0;
  flex: 1;
}
.exp-item-title {
  font-size: 14px;
  font-weight: 700;
  line-height: 1.32;
}
.exp-chevron {
  font-size: 17px;
  line-height: 1.1;
  color: var(--muted-foreground, #52525b);
  flex-shrink: 0;
  padding-left: 2px;
  transition: transform 0.14s ease;
}
.exp-card-fold[open] .exp-chevron {
  transform: rotate(90deg);
}
.exp-rule-mini {
  font-size: 11.5px;
  line-height: 1.44;
  padding: 5px 8px;
  border-radius: 6px;
  border-left: 3px solid var(--chart-2, #059669);
  background: var(--muted, #f4f4f5);
  color: var(--foreground, #171717);
}
.exp-rule-mini > .clamp-2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  padding: 0;
  margin: 0;
}
.exp-native-detail {
  padding: 0 11px 11px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-top: 1px solid var(--border, rgba(24,24,27,0.1));
}
.exp-native-detail .exp-detail-meta-card {
  border: none;
  background: transparent;
  padding: 8px 0 0;
}
.exp-native-detail .exp-detail-meta-card .exp-title { display: none; }
.exp-native-detail .exp-mini-btn { display: none; }
.exp-native-tip {
  font-size: 11.5px;
  color: var(--muted-foreground, #52525b);
  background: var(--muted, #f4f4f5);
  border-radius: 7px;
  padding: 6px 9px;
}
.exp-util-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 10px;
  background: var(--card, #f8f8fa);
  border: 1px solid var(--border, rgba(24,24,27,0.12));
  border-radius: var(--radius, 12px);
}
.exp-detail-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  background: var(--card, #f8f8fa);
  border: 1px solid var(--border, rgba(24,24,27,0.12));
  border-radius: var(--radius, 12px);
  padding: 8px 10px;
}
.exp-spacer { flex: 1; }
.exp-detail-meta-card {
  background: var(--card, #f8f8fa);
  border: 1px solid var(--border, rgba(24,24,27,0.12));
  border-radius: var(--radius, 12px);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.exp-sec-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.exp-sec-card {
  background: var(--card, #f8f8fa);
  border: 1px solid var(--border, rgba(24,24,27,0.13));
  border-radius: var(--radius, 12px);
  padding: 11px 13px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}
.exp-sec-card.is-anchored {
  border-color: var(--primary, #4f46e5);
  box-shadow: 0 0 0 1px var(--primary, #4f46e5);
}
.exp-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.exp-sec-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.exp-h2 { margin: 0; font-size: 14px; font-weight: 700; line-height: 1.35; }
.exp-h3 { margin: 4px 0 0; font-size: 13.5px; font-weight: 600; }
.exp-p { margin: 0; font-size: 13.5px; line-height: 1.56; }
.exp-list { margin: 0; padding-left: 19px; display: flex; flex-direction: column; gap: 5px; font-size: 13.5px; }
.exp-ol { padding-left: 21px; }
.exp-inline-quote { display: flex; flex-direction: column; gap: 6px; }
.exp-rule {
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.48;
  border-left: 3px solid var(--border, rgba(24,24,27,0.2));
  background: var(--secondary, #f1f1f4);
}
.rule-do { border-left-color: var(--chart-2, #059669); }
.rule-dont { border-left-color: var(--chart-4, #dc2626); }
.exp-mini-btn {
  appearance: none;
  border: 1px solid var(--border, rgba(24,24,27,0.18));
  background: var(--background, #ffffff);
  color: var(--foreground, #171717);
  border-radius: 999px;
  padding: 3px 9px;
  min-height: 27px;
  font-size: 11px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.exp-mini-btn:hover, .exp-sec-card.is-anchored .exp-mini-btn {
  background: var(--primary, #4f46e5);
  color: var(--primary-foreground, #ffffff);
  border-color: transparent;
}
.exp-composer {
  background: var(--card, #f8f8fa);
  border: 1px solid color-mix(in srgb, var(--primary, #4f46e5) 45%, var(--border, rgba(24,24,27,0.14)));
  border-radius: var(--radius, 12px);
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.exp-composer-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.exp-anchor-pill {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--primary, #4f46e5);
  background: color-mix(in srgb, var(--primary, #4f46e5) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--primary, #4f46e5) 35%, transparent);
  padding: 3px 9px;
  border-radius: 999px;
}
.exp-chip-reset {
  appearance: none;
  border: 1px solid var(--border, rgba(24,24,27,0.16));
  background: transparent;
  color: var(--muted-foreground, #52525b);
  border-radius: 999px;
  padding: 2px 8px;
  min-height: 24px;
  font-size: 11px;
  font-family: inherit;
  cursor: pointer;
}
.exp-textarea {
  width: 100%;
  border: 1px solid var(--input, rgba(24,24,27,0.22));
  background: var(--background, #ffffff);
  color: var(--foreground, #171717);
  border-radius: 8px;
  padding: 8px 11px;
  font-size: 13.5px;
  line-height: 1.48;
  font-family: inherit;
  resize: none;
  min-height: 60px;
  outline: none;
}
.exp-textarea:focus { border-color: var(--primary, #4f46e5); }
.exp-queue { display: flex; flex-direction: column; gap: 5px; }
.exp-queue-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 9px;
  border-radius: 7px;
  background: var(--secondary, #ededf0);
  font-size: 12px;
  line-height: 1.42;
}
.exp-queue-text { min-width: 0; flex: 1; }
.exp-queue-sec { font-weight: 700; color: var(--primary, #4f46e5); }
.exp-queue-rm {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--muted-foreground, #52525b);
  font-size: 14px;
  line-height: 1;
  padding: 0 4px;
  cursor: pointer;
}
.exp-cmd-row { display: flex; flex-wrap: wrap; gap: 6px; }
.exp-cmd {
  appearance: none;
  border: 1px solid var(--border, rgba(24,24,27,0.18));
  background: var(--secondary, #ededf0);
  color: var(--secondary-foreground, #18181b);
  border-radius: 999px;
  padding: 6px 12px;
  min-height: 36px;
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: normal;
  text-align: center;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.exp-cmd:hover { background: var(--accent, #e4e4e7); color: var(--accent-foreground, #18181b); }
.exp-cmd-sm { min-height: 29px; padding: 3px 9px; font-size: 11.5px; }
.exp-cmd-primary {
  background: var(--primary, #4f46e5);
  color: var(--primary-foreground, #ffffff);
  border-color: transparent;
}
.exp-cmd-danger {
  color: var(--chart-4, #dc2626);
  background: transparent;
  border-color: color-mix(in srgb, var(--chart-4, #dc2626) 45%, var(--border, rgba(24,24,27,0.18)));
}
.exp-cat {
  background: var(--card, #f8f8fa);
  border: 1px solid var(--border, rgba(24,24,27,0.12));
  border-radius: var(--radius, 12px);
  padding: 12px 13px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.exp-cat-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  font-weight: 700;
}
.exp-item {
  border: 1px solid var(--border, rgba(24,24,27,0.12));
  border-radius: 10px;
  padding: 10px 12px;
  background: var(--background, #ffffff);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
code {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
  background: var(--secondary, #ededf0);
  padding: 1px 4px;
  border-radius: 5px;
}
pre.exp-stat {
  margin: 0;
  padding: 9px 10px;
  border-radius: 8px;
  background: var(--secondary, #ededf0);
  color: var(--foreground, #171717);
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 10.5px;
  line-height: 1.5;
  overflow-x: auto;
  white-space: pre;
  word-break: normal;
  max-width: 100%;
}
.exp-footer {
  background: var(--card, #f8f8fa);
  border: 1px solid var(--border, rgba(24,24,27,0.12));
  border-radius: var(--radius, 12px);
  padding: 9px 11px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.exp-copy-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  color: var(--muted-foreground, #52525b);
}
.exp-copy-input {
  width: 100%;
  min-width: 0;
  min-height: 62px;
  max-height: 160px;
  border: 1px solid var(--input, rgba(24,24,27,0.2));
  background: var(--background, #ffffff);
  color: var(--foreground, #171717);
  border-radius: 7px;
  padding: 9px 10px;
  font-size: 12px;
  line-height: 1.5;
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  overflow-y: auto;
  resize: none;
}
.exp-empty { font-size: 13px; color: var(--muted-foreground, #52525b); padding: 8px 4px; text-align: center; }
.exp-detail-wrap { display: flex; flex-direction: column; gap: 8px; }
@media (max-width: 430px) {
  .exp-sec-head,
  .exp-cat-head,
  .exp-copy-bar {
    flex-wrap: wrap;
    row-gap: 6px;
  }
  .exp-cmd {
    min-height: 38px;
    padding: 7px 12px;
    font-size: 12.5px;
  }
  .exp-cmd-sm {
    min-height: 32px;
    padding: 4px 10px;
  }
}
`;

const CARD_JS = `
(() => {
  const root = document.querySelector('.exp-root');
  const copyFooter = document.getElementById('exp-copy-footer');
  const copyInput = document.getElementById('exp-copy-input');
  const copyStatus = document.getElementById('exp-copy-status');
  const browseView = document.getElementById('exp-browse-view');
  const detailView = document.getElementById('exp-detail-view');
  const detailMount = document.getElementById('exp-detail-mount');
  const detailIdEl = document.getElementById('exp-detail-id');
  const detailVerEl = document.getElementById('exp-detail-ver');
  const detailSrcEl = document.getElementById('exp-detail-src');
  const detailArchBtn = document.getElementById('exp-detail-arch');
  const anchorLabel = document.getElementById('exp-anchor-label');
  const anchorReset = document.getElementById('exp-anchor-reset');
  const suggestInput = document.getElementById('exp-suggest-input');
  const queueBox = document.getElementById('exp-queue');
  const copySuggestBtn = document.getElementById('exp-copy-suggest-btn');
  const filterCountEl = document.getElementById('exp-filter-count');
  const filterEmptyEl = document.getElementById('exp-filter-empty');
  const clearFilterBtn = document.getElementById('exp-clear-filter');
  const tagHintEl = document.getElementById('exp-tag-hint');

  let activeCardId = detailView ? (detailView.getAttribute('data-card-id') || '') : '';
  let activeSection = '整卡';
  const queues = {};
  let activeTheme = root ? (root.getAttribute('data-init-theme') || '') : '';
  let activeTags = [];
  if (root && root.getAttribute('data-init-tag')) {
    activeTags = [root.getAttribute('data-init-tag').toLowerCase()];
  }

  function showCopyFooter() {
    if (copyFooter) copyFooter.hidden = false;
  }

  function copyText(text, triggerBtn) {
    if (!text) return;
    showCopyFooter();
    if (copyInput) {
      copyInput.value = text;
      copyInput.style.height = 'auto';
      copyInput.style.height = Math.min(160, Math.max(62, copyInput.scrollHeight + 4)) + 'px';
      copyInput.scrollTop = 0;
      requestAnimationFrame(() => { copyInput.scrollTop = 0; });
    }
    const done = (ok) => {
      if (copyStatus) copyStatus.textContent = ok ? '已复制到剪贴板，粘贴发给「经验总结」' : '已填入下方，长按全选复制';
      if (triggerBtn) {
        if (!triggerBtn.getAttribute('data-orig-label')) {
          triggerBtn.setAttribute('data-orig-label', triggerBtn.textContent);
        }
        const orig = triggerBtn.getAttribute('data-orig-label');
        triggerBtn.textContent = ok ? '✓ 已复制' : '已填入下方';
        clearTimeout(triggerBtn.__t);
        triggerBtn.__t = setTimeout(() => { triggerBtn.textContent = orig; }, 1400);
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => done(true)).catch(() => {
        if (copyInput) {
          copyInput.focus();
          copyInput.select();
          copyInput.scrollTop = 0;
          try { done(Boolean(document.execCommand && document.execCommand('copy'))); } catch { done(false); }
        } else done(false);
      });
    } else if (copyInput) {
      copyInput.focus();
      copyInput.select();
      copyInput.scrollTop = 0;
      try { done(Boolean(document.execCommand && document.execCommand('copy'))); } catch { done(false); }
    } else {
      done(false);
    }
  }

  function updateAnchorUI() {
    if (anchorLabel) {
      anchorLabel.textContent = '🎯 对应：' + (activeCardId || '当前卡') + ' · ' + activeSection;
    }
    if (anchorReset) anchorReset.hidden = activeSection === '整卡';
    const scope = detailView || document;
    scope.querySelectorAll('.exp-sec-card').forEach((card) => {
      const k = card.getAttribute('data-sec-key') || '';
      card.classList.toggle('is-anchored', activeSection !== '整卡' && k === activeSection);
    });
    if (suggestInput) {
      suggestInput.placeholder = activeSection === '整卡'
        ? '对整卡输入文字或语音建议（或点上方某节的「提建议」）…'
        : '对「' + activeSection + '」输入文字或语音建议…';
    }
  }

  function getQueue() {
    if (!activeCardId) return [];
    if (!queues[activeCardId]) queues[activeCardId] = [];
    return queues[activeCardId];
  }

  function renderQueue() {
    const q = getQueue();
    if (queueBox) {
      queueBox.innerHTML = '';
      queueBox.hidden = q.length === 0;
      q.forEach((it, idx) => {
        const row = document.createElement('div');
        row.className = 'exp-queue-item';
        const txt = document.createElement('div');
        txt.className = 'exp-queue-text';
        const sec = document.createElement('span');
        sec.className = 'exp-queue-sec';
        sec.textContent = '[' + it.section + '] ';
        txt.appendChild(sec);
        txt.appendChild(document.createTextNode(it.suggestion));
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'exp-queue-rm';
        rm.setAttribute('data-rm-q', String(idx));
        rm.setAttribute('aria-label', '删除本条');
        rm.textContent = '×';
        row.appendChild(txt);
        row.appendChild(rm);
        queueBox.appendChild(row);
      });
    }
    if (copySuggestBtn) {
      const label = q.length > 0 ? '📋 复制全部 (' + q.length + ') 发给 Bot' : '📋 复制发给 Bot';
      copySuggestBtn.textContent = label;
      copySuggestBtn.setAttribute('data-orig-label', label);
    }
  }

  function formatPrompt(items) {
    const lines = ['优化 ' + (activeCardId || '') + '：'];
    items.forEach((it) => {
      lines.push('- [' + it.section + '] ' + it.suggestion);
    });
    return lines.join('\\n');
  }

  function applyFilters() {
    if (!browseView) return;
    const folds = browseView.querySelectorAll('.exp-card-fold');
    let visible = 0;
    const total = folds.length;
    folds.forEach((fold) => {
      const th = fold.getAttribute('data-theme') || '';
      const rawTags = fold.getAttribute('data-tags') || '';
      const tags = rawTags ? rawTags.split('\\x1f').map((t) => t.toLowerCase()) : [];
      let show = true;
      if (activeTheme && th !== activeTheme) show = false;
      if (show && activeTags.length > 0) {
        show = activeTags.every((t) => tags.includes(t));
      }
      fold.hidden = !show;
      if (show) visible += 1;
    });
    if (filterCountEl) {
      filterCountEl.textContent = (activeTheme || activeTags.length > 0)
        ? '匹配 ' + visible + ' / ' + total + ' 张 · 轻点查看详情'
        : '共 ' + total + ' 张 · 轻点查看详情与提建议';
    }
    if (filterEmptyEl) filterEmptyEl.hidden = visible > 0;
    if (clearFilterBtn) clearFilterBtn.hidden = !activeTheme && activeTags.length === 0;
    if (tagHintEl) {
      tagHintEl.textContent = activeTags.length > 0 ? '已选 ' + activeTags.length + ' 个' : '';
    }
    browseView.querySelectorAll('[data-filter-theme]').forEach((btn) => {
      const val = btn.getAttribute('data-filter-theme') || '';
      const on = val === activeTheme;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    browseView.querySelectorAll('[data-filter-tag]').forEach((btn) => {
      const val = (btn.getAttribute('data-filter-tag') || '').toLowerCase();
      const on = activeTags.includes(val);
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function openFoldInDetail(fold) {
    const id = fold.getAttribute('data-open-id') || '';
    const payload = fold.querySelector('.exp-detail-payload');
    if (!payload) {
      copyText('看 ' + id, null);
      return;
    }
    activeCardId = id;
    activeSection = '整卡';
    if (detailView) detailView.setAttribute('data-card-id', id);
    if (detailIdEl) detailIdEl.textContent = id;
    if (detailVerEl) detailVerEl.textContent = fold.getAttribute('data-ver') || 'v1.0';
    if (detailSrcEl) detailSrcEl.textContent = '融合 ' + (fold.getAttribute('data-src') || '1') + ' 次';
    if (detailArchBtn) detailArchBtn.setAttribute('data-cmd', '归档 ' + id);
    if (detailMount) detailMount.innerHTML = payload.innerHTML;
    if (suggestInput) suggestInput.value = '';
    if (browseView) browseView.hidden = true;
    if (detailView) detailView.hidden = false;
    updateAnchorUI();
    renderQueue();
    try { window.scrollTo(0, 0); } catch {}
  }

  document.addEventListener('click', (ev) => {
    const t = ev.target;
    if (!t || !t.closest) return;

    const summaryCard = t.closest('summary.exp-card-link');
    if (summaryCard && browseView && detailView) {
      const fold = summaryCard.closest('.exp-card-fold');
      if (fold) {
        ev.preventDefault();
        openFoldInDetail(fold);
        return;
      }
    }

    if (t.closest('#exp-back-btn')) {
      if (detailView) detailView.hidden = true;
      if (browseView) browseView.hidden = false;
      try { window.scrollTo(0, 0); } catch {}
      return;
    }

    if (t.closest('#exp-copy-close')) {
      if (copyFooter) copyFooter.hidden = true;
      return;
    }

    const themeBtn = t.closest('[data-filter-theme]');
    if (themeBtn) {
      const val = themeBtn.getAttribute('data-filter-theme') || '';
      activeTheme = val && activeTheme === val ? '' : val;
      applyFilters();
      return;
    }

    const tagBtn = t.closest('[data-filter-tag]');
    if (tagBtn) {
      const val = (tagBtn.getAttribute('data-filter-tag') || '').toLowerCase();
      if (activeTags.includes(val)) activeTags = activeTags.filter((x) => x !== val);
      else activeTags = activeTags.concat([val]);
      applyFilters();
      return;
    }

    if (t.closest('#exp-clear-filter')) {
      activeTheme = '';
      activeTags = [];
      applyFilters();
      return;
    }

    const secBtn = t.closest('[data-suggest-sec]');
    if (secBtn) {
      activeSection = secBtn.getAttribute('data-suggest-sec') || '整卡';
      updateAnchorUI();
      if (suggestInput) {
        try { suggestInput.focus(); } catch {}
        try { suggestInput.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch {}
      }
      return;
    }

    if (t.closest('#exp-anchor-reset')) {
      activeSection = '整卡';
      updateAnchorUI();
      return;
    }

    const rmBtn = t.closest('[data-rm-q]');
    if (rmBtn) {
      const idx = parseInt(rmBtn.getAttribute('data-rm-q') || '-1', 10);
      const q = getQueue();
      if (idx >= 0 && idx < q.length) {
        q.splice(idx, 1);
        renderQueue();
      }
      return;
    }

    if (t.closest('#exp-stage-suggest-btn')) {
      const val = suggestInput ? suggestInput.value.trim() : '';
      if (!val) {
        showCopyFooter();
        if (copyStatus) copyStatus.textContent = '请先输入建议内容再暂存';
        if (suggestInput) try { suggestInput.focus(); } catch {}
        return;
      }
      getQueue().push({ section: activeSection, suggestion: val });
      if (suggestInput) suggestInput.value = '';
      renderQueue();
      showCopyFooter();
      if (copyStatus) copyStatus.textContent = '已暂存本条，可继续点其他小节提建议';
      return;
    }

    if (t.closest('#exp-copy-suggest-btn')) {
      const q = getQueue().slice();
      const val = suggestInput ? suggestInput.value.trim() : '';
      if (val) q.push({ section: activeSection, suggestion: val });
      if (q.length === 0) {
        showCopyFooter();
        if (copyStatus) copyStatus.textContent = '请先输入文字或语音建议';
        if (suggestInput) try { suggestInput.focus(); } catch {}
        return;
      }
      copyText(formatPrompt(q), copySuggestBtn);
      return;
    }

    const cmdBtn = t.closest('[data-cmd]');
    if (cmdBtn) {
      copyText(cmdBtn.getAttribute('data-cmd') || '', cmdBtn);
    }
  });

  if (browseView) applyFilters();
  if (detailView && activeCardId) {
    updateAnchorUI();
    renderQueue();
  }
})();
`;

function wrapPage(title, innerHtml, { mode = 'index', initTheme = '', initTag = '' } = {}) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>${CARD_CSS}</style>
</head>
<body>
<div class="exp-root" data-mode="${escapeHtml(mode)}" data-init-theme="${escapeHtml(initTheme)}" data-init-tag="${escapeHtml(initTag)}">
  ${innerHtml}
  <div class="exp-footer" id="exp-copy-footer" hidden>
    <div class="exp-copy-bar">
      <span id="exp-copy-status">口令栏</span>
      <button type="button" class="exp-chip-reset" id="exp-copy-close">收起</button>
    </div>
    <textarea id="exp-copy-input" class="exp-copy-input" rows="3" readonly aria-label="口令复制栏"></textarea>
  </div>
</div>
<script>${CARD_JS}</script>
</body>
</html>`;
}

function collectStats(expRoot) {
  const cards = listMd(path.join(expRoot, 'cards')).map((f) => loadItem(f, expRoot));
  const inbox = listMd(path.join(expRoot, '_inbox')).map((f) => loadItem(f, expRoot));
  const archived = listMd(path.join(expRoot, '_archived'));
  const themeCounts = new Map();
  const tagCounts = new Map();
  for (const c of cards) {
    themeCounts.set(c.theme, (themeCounts.get(c.theme) || 0) + 1);
    for (const t of c.tags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
  }
  return {
    cards,
    inbox,
    archivedCount: archived.length,
    themeCounts: Array.from(themeCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN')),
    tagCounts: Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN')),
  };
}

function buildIndexHtml(expRoot, { theme = '', tag = '', query = '' } = {}) {
  const { cards, inbox, archivedCount, themeCounts, tagCounts } = collectStats(expRoot);
  const normTheme = theme.trim();
  const normTag = tag.replace(/^#/, '').trim();
  const normQ = query.trim().toLowerCase();

  const pool = normQ
    ? cards.filter((c) => {
        const hay = `${c.id} ${c.title} ${c.theme} ${c.tags.join(' ')} ${c.triggerSnippet} ${c.doText} ${c.dontText}`.toLowerCase();
        return hay.includes(normQ);
      })
    : cards;

  const isQueryFiltered = Boolean(normQ);
  const headerHtml = `<div class="exp-header-slim">
    <h1 class="exp-title">${isQueryFiltered ? `经验搜索：${escapeHtml(query)}` : '经验总结 · 活手册'}</h1>
    <div class="exp-badges">
      <span class="badge badge-primary">母卡 ${cards.length}</span>
      <span class="badge">主题 ${themeCounts.length}</span>
      <span class="badge">标签 ${tagCounts.length}</span>
      ${inbox.length > 0 ? `<span class="badge badge-warn">暂存 ${inbox.length}</span>` : ''}
      ${archivedCount > 0 ? `<span class="badge badge-muted">归档 ${archivedCount}</span>` : ''}
    </div>
  </div>`;

  const themeStripHtml =
    themeCounts.length === 0
      ? ''
      : `<div class="exp-theme-strip">
          <button type="button" class="tag-btn${!normTheme ? ' active' : ''}" data-filter-theme="" aria-pressed="${!normTheme ? 'true' : 'false'}">全部 (${pool.length})</button>
          ${themeCounts
            .map(
              ([k, v]) =>
                `<button type="button" class="tag-btn${normTheme === k ? ' active' : ''}" data-filter-theme="${escapeHtml(k)}" aria-pressed="${normTheme === k ? 'true' : 'false'}">${escapeHtml(k)} (${v})</button>`
            )
            .join('')}
        </div>`;

  const tagFoldHtml =
    tagCounts.length === 0
      ? ''
      : `<details class="exp-tag-fold"${normTag ? ' open' : ''}>
          <summary class="exp-tag-fold-sum">
            <span>🏷 按标签筛选（${tagCounts.length}）</span>
            <span class="exp-tag-active-hint" id="exp-tag-hint">${normTag ? '已选 1 个' : ''}</span>
            <span class="exp-fold-caret">▾</span>
          </summary>
          <div class="exp-tag-fold-body">
            ${tagCounts
              .slice(0, 18)
              .map(([t, count]) => {
                const active = normTag.toLowerCase() === t.toLowerCase();
                return `<button type="button" class="tag-btn${active ? ' active' : ''}" data-filter-tag="${escapeHtml(t)}" aria-pressed="${active ? 'true' : 'false'}">#${escapeHtml(t)} (${count})</button>`;
              })
              .join('')}
            <button type="button" class="tag-btn tag-btn-clear" id="exp-clear-filter" ${normTheme || normTag ? '' : 'hidden'}>清除筛选</button>
          </div>
        </details>`;

  const detailShellHtml = `<div id="exp-detail-view" class="exp-detail-wrap" data-card-id="" hidden>
    <div class="exp-detail-bar">
      <button type="button" class="exp-cmd exp-cmd-sm" id="exp-back-btn">← 返回目录</button>
      <span class="badge badge-id" id="exp-detail-id">EXP</span>
      <span class="badge" id="exp-detail-ver">v1.0</span>
      <span class="badge badge-ok" id="exp-detail-src">融合 1 次</span>
      <span class="exp-spacer"></span>
      <button type="button" class="exp-cmd exp-cmd-sm exp-cmd-danger" id="exp-detail-arch" data-cmd="">归档</button>
    </div>
    <div id="exp-detail-mount" class="exp-detail-wrap"></div>
    ${renderComposerHtml({ initialId: '' })}
  </div>`;

  const utilStripHtml = `<div class="exp-util-strip">
    <button type="button" class="exp-cmd exp-cmd-primary exp-cmd-sm" data-cmd="立即整理全库">✦ 立即整理全库</button>
    <button type="button" class="exp-cmd exp-cmd-sm" data-cmd="查看最近变更">最近变更</button>
    <button type="button" class="exp-cmd exp-cmd-sm" data-cmd="撤销">撤销上次</button>
    ${isQueryFiltered ? `<button type="button" class="exp-cmd exp-cmd-sm" data-cmd="目录">显示全部</button>` : ''}
  </div>`;

  const makeCardFold = (it, payloadHtml) => {
    const dateLine = formatDateLine(it, { compact: true });
    const visibleTags = it.tags.slice(0, 2);
    const extraCount = it.tags.length - visibleTags.length;
    const nativeInner = payloadHtml
      ? `<div class="exp-native-detail"><div class="exp-detail-payload">${payloadHtml}</div><div class="exp-native-tip">💡 如需修改某节，发「优化 ${escapeHtml(it.id)}：- [§N] 你的建议」给经验总结</div></div>`
      : `<div class="exp-native-detail"><div class="exp-native-tip">内容较多，发「看 ${escapeHtml(it.id)}」查看完整详情</div></div>`;
    return `<details class="exp-card-fold" data-open-id="${escapeHtml(it.id)}" data-ver="${escapeHtml(it.version)}" data-src="${it.sourceCount}" data-theme="${escapeHtml(it.theme)}" data-tags="${escapeHtml(it.tags.join('\x1f'))}">
      <summary class="exp-card-link">
        <div class="exp-card-top">
          <div class="exp-card-title-wrap">
            <span class="badge badge-id">${escapeHtml(it.id)}</span>
            <span class="exp-item-title">${escapeHtml(it.title)}</span>
          </div>
          <span class="exp-chevron" aria-hidden="true">›</span>
        </div>
        <div class="exp-badges exp-badges-nowrap">
          <span class="badge badge-primary">${escapeHtml(it.theme)}</span>
          <span class="badge badge-ok">融合 ${it.sourceCount} 次</span>
          ${visibleTags.map((t) => `<span class="badge">#${escapeHtml(t)}</span>`).join('')}
          ${extraCount > 0 ? `<span class="badge badge-muted">+${extraCount}</span>` : ''}
        </div>
        ${dateLine ? `<div class="exp-date-line">${escapeHtml(dateLine)}</div>` : ''}
        ${it.doText ? `<div class="exp-rule-mini"><span class="clamp-2">✅ ${escapeHtml(it.doText.slice(0, 82))}${it.doText.length > 82 ? '…' : ''}</span></div>` : ''}
      </summary>
      ${nativeInner}
    </details>`;
  };

  // Budget guard so total HTML always stays well under 512 KB
  const baseOverhead = Buffer.byteLength(
    wrapPage('经验总结 · 活手册', headerHtml + themeStripHtml + tagFoldHtml + detailShellHtml + utilStripHtml, {
      mode: 'index',
      initTheme: normTheme,
      initTag: normTag,
    }),
    'utf8'
  );
  let usedBytes = baseOverhead;
  const cardFolds = [];
  for (const it of pool) {
    const payload = renderDetailInnerHtml(it);
    const fullFold = makeCardFold(it, payload);
    const foldBytes = Buffer.byteLength(fullFold, 'utf8');
    if (usedBytes + foldBytes <= EMBED_BUDGET_BYTES) {
      cardFolds.push(fullFold);
      usedBytes += foldBytes;
    } else {
      const lightFold = makeCardFold(it, '');
      cardFolds.push(lightFold);
      usedBytes += Buffer.byteLength(lightFold, 'utf8');
    }
  }

  const browseHtml = `<div id="exp-browse-view" class="exp-detail-wrap">
    ${headerHtml}
    ${themeStripHtml}
    ${tagFoldHtml}
    <div class="exp-list-wrap">
      <div class="exp-list-meta"><span id="exp-filter-count">共 ${pool.length} 张 · 轻点查看详情与提建议</span></div>
      ${cardFolds.join('\n')}
      <div class="exp-cat" id="exp-filter-empty" ${pool.length === 0 ? '' : 'hidden'}>
        <div class="exp-empty">没有匹配当前筛选条件的经验卡。</div>
      </div>
    </div>
    ${utilStripHtml}
  </div>`;

  const pageTitle = isQueryFiltered ? `经验搜索：${query}` : '经验总结 · 活手册';
  return {
    title: pageTitle,
    slug: isQueryFiltered ? 'exp-search' : 'exp-index',
    html: wrapPage(pageTitle, browseHtml + detailShellHtml, {
      mode: 'index',
      initTheme: normTheme,
      initTag: normTag,
    }),
  };
}

function buildInboxHtml(expRoot) {
  const inbox = listMd(path.join(expRoot, '_inbox')).map((f) => loadItem(f, expRoot));
  const headerHtml = `<div class="exp-header">
    <h1 class="exp-title">兜底暂存箱（${inbox.length}）</h1>
    <div class="exp-sub">平时投稿由 Bot 自动对比融合入库；仅 Bot 离线时暂存此处。</div>
    <div class="exp-cmd-row">
      <button type="button" class="exp-cmd exp-cmd-sm" data-cmd="目录">返回目录</button>
      ${inbox.length > 0 ? `<button type="button" class="exp-cmd exp-cmd-primary exp-cmd-sm" data-cmd="立即整理全库">自动融合入库</button>` : ''}
    </div>
  </div>`;
  const bodyHtml =
    inbox.length === 0
      ? '<div class="exp-cat"><div class="exp-empty">当前没有滞留的兜底草稿。</div></div>'
      : `<div class="exp-cat">${inbox
          .map(
            (it, idx) => `<div class="exp-item">
              <div class="exp-item-title">${idx + 1}. ${escapeHtml(it.title)}</div>
              <div class="exp-badges"><span class="badge badge-warn">待融合</span>${it.tags.map((t) => `<span class="badge">#${escapeHtml(t)}</span>`).join('')}</div>
              ${it.doText ? `<div class="exp-rule-mini">✅ ${escapeHtml(it.doText)}</div>` : ''}
            </div>`
          )
          .join('')}</div>`;
  return { title: '兜底暂存箱', slug: 'exp-inbox', html: wrapPage('兜底暂存箱', headerHtml + bodyHtml, { mode: 'inbox' }) };
}

function buildReportHtml(expRoot, { hash = '', title = '' } = {}) {
  const { cards, archivedCount, themeCounts, tagCounts } = collectStats(expRoot);
  const target = hash.trim() || 'HEAD';
  let commitInfo = { shortHash: '—', date: '', subject: '暂无 Git 提交记录', stat: '' };
  if (fs.existsSync(path.join(expRoot, '.git'))) {
    try {
      const raw = execFileSync(
        'git',
        ['-C', expRoot, 'show', '--stat', '--pretty=format:%h%x1f%aI%x1f%s', target],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      ).trim();
      const lines = raw.split('\n');
      const [shortHash, date, subject] = (lines[0] || '').split('\x1f');
      commitInfo = {
        shortHash: shortHash || '—',
        date: date ? date.slice(0, 16).replace('T', ' ') : '',
        subject: subject || '',
        stat: lines.slice(1).join('\n').trim(),
      };
    } catch {
      // keep fallback info
    }
  }

  const cardTitle = title.trim() || '经验库变更 / 整理简报';
  const htmlBody = `
  <div class="exp-header">
    <h1 class="exp-title">${escapeHtml(cardTitle)}</h1>
    <div class="exp-sub">快照 <code>${escapeHtml(commitInfo.shortHash)}</code>${commitInfo.date ? ` · ${escapeHtml(commitInfo.date)}` : ''}</div>
    <div class="exp-badges">
      <span class="badge badge-primary">母卡 ${cards.length}</span>
      <span class="badge">主题 ${themeCounts.length}</span>
      <span class="badge">标签 ${tagCounts.length}</span>
      ${archivedCount > 0 ? `<span class="badge badge-muted">归档 ${archivedCount}</span>` : ''}
    </div>
    <div class="exp-cmd-row">
      <button type="button" class="exp-cmd exp-cmd-primary exp-cmd-sm" data-cmd="目录">查看总览目录</button>
      <button type="button" class="exp-cmd exp-cmd-sm" data-cmd="撤销">↶ 撤销本次变更</button>
      <button type="button" class="exp-cmd exp-cmd-sm" data-cmd="查看变更详情">查看 Diff</button>
    </div>
  </div>
  <div class="exp-cat">
    <div class="exp-cat-head"><span>本次变更摘要</span><span class="badge">${escapeHtml(commitInfo.shortHash)}</span></div>
    <p class="exp-p">${renderInline(commitInfo.subject)}</p>
    ${commitInfo.stat ? `<pre class="exp-stat">${escapeHtml(commitInfo.stat)}</pre>` : ''}
  </div>
  <div class="exp-cat">
    <div class="exp-cat-head"><span>当前主题与标签</span></div>
    <div class="exp-badges">${themeCounts.map(([k, v]) => `<span class="badge badge-primary">${escapeHtml(k)} (${v})</span>`).join('')}</div>
    <div class="exp-tag-fold-body" style="padding:0;">${tagCounts.slice(0, 14).map(([t, v]) => `<button type="button" class="tag-btn" data-cmd="查 #${escapeHtml(t)}">#${escapeHtml(t)} (${v})</button>`).join('')}</div>
  </div>`;
  return { title: cardTitle, slug: 'exp-report', html: wrapPage(cardTitle, htmlBody, { mode: 'report' }) };
}

function resolveItemPath(expRoot, args) {
  if (args.file) return path.isAbsolute(args.file) ? args.file : path.join(expRoot, args.file);
  if (args.id) {
    const wanted = args.id.trim().toLowerCase();
    for (const dir of [path.join(expRoot, 'cards'), path.join(expRoot, '_inbox'), path.join(expRoot, '_archived')]) {
      for (const full of listMd(dir)) {
        const it = loadItem(full, expRoot);
        if (it.id.toLowerCase() === wanted || path.basename(full, '.md').toLowerCase().startsWith(wanted)) {
          return full;
        }
      }
    }
  }
  return '';
}

function buildItemHtml(item) {
  const detailView = `<div id="exp-detail-view" class="exp-detail-wrap" data-card-id="${escapeHtml(item.id)}">
    <div class="exp-detail-bar">
      <button type="button" class="exp-cmd exp-cmd-sm" data-cmd="目录">返回目录</button>
      <span class="badge badge-id" id="exp-detail-id">${escapeHtml(item.id)}</span>
      <span class="badge" id="exp-detail-ver">${escapeHtml(item.version)}</span>
      <span class="badge badge-ok" id="exp-detail-src">融合 ${item.sourceCount} 次</span>
      <span class="exp-spacer"></span>
      <button type="button" class="exp-cmd exp-cmd-sm exp-cmd-danger" data-cmd="归档 ${escapeHtml(item.id)}">归档</button>
    </div>
    <div id="exp-detail-mount" class="exp-detail-wrap">${renderDetailInnerHtml(item)}</div>
    ${renderComposerHtml({ initialId: item.id })}
  </div>`;

  return {
    title: `${item.id}：${item.title}`,
    slug: item.id.toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
    html: wrapPage(`${item.id}：${item.title}`, detailView, { mode: 'item' }),
  };
}

export function renderExperienceCard(opts = {}) {
  const expRoot = path.resolve(opts.expDir || opts.dir || DEFAULT_EXP_ROOT);
  const mode = String(opts.mode || "index");
  const scratchDir = String(opts.scratchDir || process.env.ORCA_CHAT_SCRATCH_DIR || "").trim();
  if (!scratchDir) {
    return {
      ok: false,
      skipped: true,
      code: "NO_CHAT_SCRATCH_DIR",
      message: "ORCA_CHAT_SCRATCH_DIR is unset.",
    };
  }

  let rendered;
  if (mode === "inbox") {
    rendered = buildInboxHtml(expRoot);
  } else if (mode === "report") {
    rendered = buildReportHtml(expRoot, { hash: String(opts.hash || ""), title: String(opts.title || "") });
  } else if (mode === "item") {
    const target = resolveItemPath(expRoot, { id: String(opts.id || ""), file: String(opts.file || "") });
    if (!target || !fs.existsSync(target)) {
      return { ok: false, code: "ITEM_NOT_FOUND", message: "Not found: " + (opts.id || opts.file || "") };
    }
    rendered = buildItemHtml(loadItem(target, expRoot));
  } else {
    rendered = buildIndexHtml(expRoot, {
      theme: String(opts.theme || ""),
      tag: String(opts.tag || ""),
      query: String(opts.query || ""),
    });
  }

  const bytes = Buffer.byteLength(rendered.html, "utf8");
  if (bytes >= MAX_TOTAL_BYTES) {
    return { ok: false, code: "CARD_TOO_LARGE", byteLength: bytes };
  }

  fs.mkdirSync(scratchDir, { recursive: true });
  const rand = crypto.randomBytes(2).toString("hex");
  const fileName = rendered.slug + "-" + rand + ".html";
  const filePath = path.join(scratchDir, fileName);
  fs.writeFileSync(filePath, rendered.html, "utf8");
  const safeTitle = rendered.title.replace(/["\\\r\n]/g, " ").trim();
  const directive = "::orca-visual{file=\"" + fileName + "\" title=\"" + safeTitle + "\"}";
  return { ok: true, mode, fileName, filePath, title: safeTitle, directive, byteLength: bytes };
}
