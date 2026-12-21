import type { CardStatus, ExperienceCardDetail, ExperienceCommit } from '../protocol';

type EditorMode = 'review' | 'source';

interface QueuedSuggestion {
  section: string;
  suggestion: string;
}

interface ParsedSection {
  key: string;
  title: string;
  isCallout: boolean;
  lines: string[];
}

interface EditorState {
  loading: boolean;
  isExperienceCard: boolean;
  card: ExperienceCardDetail | null;
  rawText: string;
  mode: EditorMode;
  draftTitle: string;
  draftTheme: string;
  draftTags: string[];
  draftTagInput: string;
  draftBody: string;
  dirty: boolean;
  anchorSection: string;
  queuedSuggestions: QueuedSuggestion[];
  botPrompt: string;
  moreOpen: boolean;
  showHistoryModal: boolean;
  commits: ExperienceCommit[];
  diffData: { shortHash?: string; subject?: string; stat?: string; diff?: string } | null;
  canUndo: boolean;
  toast: string;
}

const state: EditorState = {
  loading: true,
  isExperienceCard: false,
  card: null,
  rawText: '',
  mode: 'review',
  draftTitle: '',
  draftTheme: '',
  draftTags: [],
  draftTagInput: '',
  draftBody: '',
  dirty: false,
  anchorSection: '整卡',
  queuedSuggestions: [],
  botPrompt: '',
  moreOpen: false,
  showHistoryModal: false,
  commits: [],
  diffData: null,
  canUndo: false,
  toast: '',
};

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let docSession: {
  readonly value: string;
  readonly readOnly: boolean;
  change(next: string): void;
  flush(): Promise<void>;
  onReplace(handler: (value: string) => void): { dispose(): void };
  dispose(): void;
} | null = null;
let lastSyncedRaw = '';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = '',
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showToast(msg: string): void {
  state.toast = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = '';
    render();
  }, 2800);
  render();
}

function formatDateLine(c: { createdAt?: string; updatedAt?: string }): string {
  const created = c.createdAt || c.updatedAt || '';
  const updated = c.updatedAt || '';
  if (created && updated) return `创建 ${created} · 更新 ${updated}`;
  if (updated) return `更新 ${updated}`;
  if (created) return `创建 ${created}`;
  return '';
}

function getInlineFormattedNode(raw: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  const re = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    if (m.index > last) frag.appendChild(document.createTextNode(raw.slice(last, m.index)));
    const token = m[0];
    if (token.startsWith('`')) frag.appendChild(el('code', '', token.slice(1, -1)));
    else if (token.startsWith('**')) frag.appendChild(el('strong', '', token.slice(2, -2)));
    last = m.index + token.length;
  }
  if (last < raw.length) frag.appendChild(document.createTextNode(raw.slice(last)));
  return frag;
}

function parseCardSections(md: string): ParsedSection[] {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const sections: ParsedSection[] = [];
  let current: ParsedSection | null = null;
  const pushCurrent = () => {
    if (!current) return;
    if (current.lines.join('\n').trim() || current.title) sections.push(current);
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
      const qLines: string[] = [];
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
      sections.push({ key: calloutTitle, title: calloutTitle, isCallout: true, lines: qLines });
      continue;
    }
    const hm = /^##\s+(.+)$/.exec(line);
    if (hm) {
      pushCurrent();
      const rawTitle = hm[1].trim();
      current = { key: rawTitle, title: rawTitle, isCallout: false, lines: [] };
      i += 1;
      continue;
    }
    if (!current) current = { key: '概述', title: '概述', isCallout: false, lines: [] };
    current.lines.push(line);
    i += 1;
  }
  pushCurrent();
  return sections;
}

function renderSectionLinesInto(container: HTMLElement, lines: string[], isCallout: boolean): void {
  if (isCallout) {
    for (const ql of lines) {
      const t = ql.trim();
      if (!t) continue;
      if (/^[-*]\s+/.test(t)) {
        const item = t.replace(/^[-*]\s+/, '');
        const cls = item.includes('✅') ? 'md-rule do' : item.includes('⛔') ? 'md-rule dont' : 'md-rule';
        const row = el('div', cls);
        row.appendChild(getInlineFormattedNode(item));
        container.appendChild(row);
      } else {
        const p = el('p', 'md-p');
        p.appendChild(getInlineFormattedNode(t));
        container.appendChild(p);
      }
    }
    return;
  }
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      renderSectionLinesInto(container, qLines, true);
      continue;
    }
    const hm = /^###\s+(.+)$/.exec(line);
    if (hm) {
      const h = el('h3', 'md-h3');
      h.appendChild(getInlineFormattedNode(hm[1].trim()));
      container.appendChild(h);
      i += 1;
      continue;
    }
    if (/^[-*]\s+/.test(line.trim())) {
      const ul = el('ul', 'md-list');
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        const li = el('li');
        li.appendChild(getInlineFormattedNode(lines[i].trim().replace(/^[-*]\s+/, '')));
        ul.appendChild(li);
        i += 1;
      }
      container.appendChild(ul);
      continue;
    }
    if (/^\d+\.\s+/.test(line.trim())) {
      const ol = el('ol', 'md-list');
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const li = el('li');
        li.appendChild(getInlineFormattedNode(lines[i].trim().replace(/^\d+\.\s+/, '')));
        ol.appendChild(li);
        i += 1;
      }
      container.appendChild(ol);
      continue;
    }
    const pLines: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{2,3}\s|>\s?|[-*]\s+|\d+\.\s+)/.test(lines[i].trim())) {
      pLines.push(lines[i].trim());
      i += 1;
    }
    const p = el('p', 'md-p');
    p.appendChild(getInlineFormattedNode(pLines.join(' ')));
    container.appendChild(p);
  }
}

function markDirty(): void {
  if (state.dirty) return;
  state.dirty = true;
  const saveBtn = document.getElementById('exp-save-btn');
  if (saveBtn) {
    saveBtn.className = 'btn btn-primary';
    saveBtn.textContent = '💾 保存*';
  }
}

function autoSizeTextarea(ta: HTMLTextAreaElement): void {
  ta.style.height = 'auto';
  ta.style.height = `${Math.max(32, ta.scrollHeight)}px`;
}

function notifyFocusedSafe(): void {
  if (!state.isExperienceCard || !state.card?.id) return;
  try {
    void orca.plugin.request('exp.notifyFocused', { id: state.card.id });
  } catch {
    // ignore in standalone preview
  }
}

function applyResolvedCard(card: ExperienceCardDetail): void {
  state.isExperienceCard = true;
  state.card = card;
  state.rawText = card.raw;
  lastSyncedRaw = card.raw;
  state.draftTitle = card.title;
  state.draftTheme = card.theme;
  state.draftTags = [...card.tags];
  state.draftBody = card.body;
  state.dirty = false;
}

async function resolveRawDocument(rawText: string, notify = false): Promise<void> {
  state.rawText = rawText;
  lastSyncedRaw = rawText;
  try {
    const res = await orca.plugin.request('exp.resolveFromRaw', { rawText });
    if (res.ok && res.isExperienceCard && res.card) {
      applyResolvedCard(res.card);
      if (notify) notifyFocusedSafe();
    } else {
      state.isExperienceCard = false;
      state.card = null;
      state.draftBody = rawText;
      state.dirty = false;
    }
  } catch {
    state.isExperienceCard = false;
    state.card = null;
    state.draftBody = rawText;
  }
  state.loading = false;
  render();
}

async function saveCurrentDocument(): Promise<void> {
  if (state.isExperienceCard && state.card) {
    const res = await orca.plugin.request('exp.save', {
      id: state.card.id,
      title: state.draftTitle.trim() || state.card.title,
      theme: state.draftTheme.trim() || state.card.theme,
      tags: state.draftTags,
      body: state.draftBody,
      bumpVersion: state.dirty,
    });
    if (!res.ok || !res.card) {
      showToast(res.message || '保存失败');
      return;
    }
    applyResolvedCard(res.card);
    if (docSession) {
      try {
        docSession.change(res.card.raw);
        await docSession.flush();
      } catch {
        // ignore if host read-only
      }
    }
    showToast(`已保存 ${res.card.id}（${res.card.version}）并提交 Git 快照`);
    return;
  }

  if (docSession) {
    try {
      lastSyncedRaw = state.draftBody;
      docSession.change(state.draftBody);
      await docSession.flush();
      state.dirty = false;
      showToast('已保存 Markdown 文件');
    } catch (err) {
      showToast(`保存失败：${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    state.dirty = false;
    showToast('预览模式已模拟保存');
  }
}

async function openHistoryModal(): Promise<void> {
  state.moreOpen = false;
  state.showHistoryModal = true;
  state.diffData = null;
  try {
    const [histRes, snapRes] = await Promise.all([
      orca.plugin.request('exp.history', { limit: 15 }),
      orca.plugin.request('exp.snapshot', undefined),
    ]);
    state.commits = histRes?.commits || [];
    state.canUndo = Boolean(snapRes?.canUndo);
  } catch {
    state.commits = [];
    state.canUndo = false;
  }
  render();
}

async function copyCardMarkdown(): Promise<void> {
  state.moreOpen = false;
  const text = state.isExperienceCard && state.card ? state.card.raw : state.draftBody;
  try {
    await navigator.clipboard.writeText(text);
    showToast('已复制整卡 Markdown');
  } catch {
    showToast('复制失败，请切换到源码模式全选复制');
  }
}

function renderTopbar(root: HTMLElement): void {
  const bar = el('div', 'topbar');
  const left = el('div', 'topbar-left');
  if (state.isExperienceCard && state.card) {
    const c = state.card;
    left.appendChild(el('span', 'id-pill', c.id));
    left.appendChild(el('span', 'pill', c.version));
    left.appendChild(el('span', 'pill pill-ok', `融合 ${c.sourceCount} 次`));
    const dl = formatDateLine(c);
    if (dl) left.appendChild(el('span', 'date-meta', dl));
  } else {
    left.appendChild(el('span', 'id-pill', 'Markdown'));
    left.appendChild(el('span', 'date-meta', '通用审阅与源码编辑'));
  }
  bar.appendChild(left);

  const right = el('div', 'topbar-right');
  const seg = el('div', 'seg');
  const revBtn = el('button', state.mode === 'review' ? 'active' : '', '📖 审阅');
  revBtn.addEventListener('click', () => {
    state.mode = 'review';
    render();
  });
  const srcBtn = el('button', state.mode === 'source' ? 'active' : '', '</> 源码');
  srcBtn.addEventListener('click', () => {
    state.mode = 'source';
    render();
  });
  seg.appendChild(revBtn);
  seg.appendChild(srcBtn);
  right.appendChild(seg);

  const saveBtn = el('button', `btn ${state.dirty ? 'btn-primary' : ''}`, state.dirty ? '💾 保存*' : '💾 保存');
  saveBtn.id = 'exp-save-btn';
  saveBtn.title = '保存并提交 Git 快照 (⌘S / Ctrl+S)';
  saveBtn.addEventListener('click', () => void saveCurrentDocument());
  right.appendChild(saveBtn);

  if (state.isExperienceCard && state.card) {
    const c = state.card;
    const isActive = c.status === 'active';
    const archBtn = el('button', `btn ${isActive ? 'btn-danger' : ''}`, isActive ? '归档' : '恢复');
    archBtn.addEventListener('click', async () => {
      const nextStatus: CardStatus = isActive ? 'archived' : 'active';
      const res = await orca.plugin.request('exp.setStatus', { id: c.id, status: nextStatus });
      if (res.ok) {
        c.status = nextStatus;
        showToast(nextStatus === 'archived' ? `已软归档 ${c.id}` : `已恢复 ${c.id}`);
      } else {
        showToast(res.message || '操作失败');
      }
    });
    right.appendChild(archBtn);

    const moreWrap = el('div', 'more-wrap');
    const moreBtn = el('button', 'btn', '⋯');
    moreBtn.title = '更多操作';
    moreBtn.setAttribute('aria-expanded', state.moreOpen ? 'true' : 'false');
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.moreOpen = !state.moreOpen;
      if (state.moreOpen && state.toast) state.toast = '';
      render();
    });
    moreWrap.appendChild(moreBtn);
    if (state.moreOpen) {
      const menu = el('div', 'more-menu');
      const histItem = el('button', 'menu-item', '查看 Git 历史 / Diff');
      histItem.addEventListener('click', () => void openHistoryModal());
      const copyItem = el('button', 'menu-item', '复制整卡 Markdown');
      copyItem.addEventListener('click', () => void copyCardMarkdown());
      const undoItem = el('button', 'menu-item', '↶ 撤销最近一次变更');
      undoItem.addEventListener('click', async () => {
        state.moreOpen = false;
        const res = await orca.plugin.request('exp.undo', {});
        if (res.ok) {
          const fresh = await orca.plugin.request('exp.get', { id: c.id });
          if (fresh.ok && fresh.card) applyResolvedCard(fresh.card);
          showToast(`已回滚 ${res.revertedShort}（新快照 ${res.newShort}）`);
        } else {
          showToast(res.message || '撤销失败');
        }
      });
      menu.appendChild(histItem);
      menu.appendChild(copyItem);
      menu.appendChild(undoItem);
      moreWrap.appendChild(menu);
    }
    right.appendChild(moreWrap);
  }

  bar.appendChild(right);
  root.appendChild(bar);
}

function renderContent(root: HTMLElement): void {
  const scroll = el('div', 'scroll-area');
  const inner = el('div', 'inner');

  if (state.loading) {
    inner.appendChild(el('div', 'empty', '正在加载文档…'));
    scroll.appendChild(inner);
    root.appendChild(scroll);
    return;
  }

  if (!state.isExperienceCard) {
    inner.appendChild(el('div', 'notice-bar', '当前文件不是经验母卡，已以通用 Markdown 模式打开（保存直写原文件）。'));
  }

  if (state.isExperienceCard && state.card) {
    const metaCard = el('div', 'meta-card');
    const titleTa = el('textarea', 'title-input');
    titleTa.rows = 1;
    titleTa.value = state.draftTitle;
    titleTa.placeholder = '输入经验卡标题…';
    titleTa.addEventListener('input', () => {
      state.draftTitle = titleTa.value;
      markDirty();
      autoSizeTextarea(titleTa);
    });
    metaCard.appendChild(titleTa);

    const row = el('div', 'meta-row');
    row.appendChild(el('span', 'meta-label', '主题'));
    const themeIn = el('input', 'theme-input');
    themeIn.value = state.draftTheme;
    themeIn.addEventListener('input', () => {
      state.draftTheme = themeIn.value;
      markDirty();
    });
    row.appendChild(themeIn);

    row.appendChild(el('span', 'meta-label', '标签'));
    for (const tg of state.draftTags) {
      const chip = el('span', 'chip');
      chip.appendChild(document.createTextNode(`#${tg}`));
      const rm = el('span', 'tag-x', '×');
      rm.addEventListener('click', () => {
        state.draftTags = state.draftTags.filter((x) => x !== tg);
        state.dirty = true;
        render();
      });
      chip.appendChild(rm);
      row.appendChild(chip);
    }
    const tagAdd = el('input', 'tag-add-input');
    tagAdd.placeholder = '+ 添加标签回车';
    tagAdd.value = state.draftTagInput;
    tagAdd.addEventListener('input', () => {
      state.draftTagInput = tagAdd.value;
    });
    tagAdd.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && tagAdd.value.trim()) {
        e.preventDefault();
        const v = tagAdd.value.replace(/^#/, '').trim();
        if (v && !state.draftTags.includes(v)) {
          state.draftTags = [...state.draftTags, v];
          state.dirty = true;
        }
        state.draftTagInput = '';
        render();
      }
    });
    row.appendChild(tagAdd);
    metaCard.appendChild(row);
    inner.appendChild(metaCard);
    requestAnimationFrame(() => autoSizeTextarea(titleTa));
  }

  if (state.mode === 'review') {
    const secList = el('div', 'sec-list');
    const sections = parseCardSections(state.draftBody);
    if (sections.length === 0) {
      secList.appendChild(el('div', 'empty', '正文为空，切换到 </> 源码模式开始编写。'));
    } else {
      for (const sec of sections) {
        const isAnchored = state.isExperienceCard && state.anchorSection !== '整卡' && state.anchorSection === sec.key;
        const box = el('section', `sec-card${isAnchored ? ' is-anchored' : ''}`);
        box.setAttribute('data-sec-key', sec.key);
        const head = el('div', 'sec-head');
        const h = el('h2', 'sec-title');
        h.appendChild(getInlineFormattedNode(sec.title));
        head.appendChild(h);
        if (state.isExperienceCard) {
          const sugBtn = el('button', 'sec-suggest-btn', '✦ 提建议');
          sugBtn.setAttribute('data-suggest-sec', sec.key);
          sugBtn.addEventListener('click', () => {
            state.anchorSection = sec.key;
            render();
            const input = document.getElementById('exp-editor-suggest-input') as HTMLTextAreaElement | null;
            if (input) input.focus();
          });
          head.appendChild(sugBtn);
        }
        box.appendChild(head);
        const bodyWrap = el('div', '');
        bodyWrap.style.display = 'flex';
        bodyWrap.style.flexDirection = 'column';
        bodyWrap.style.gap = '7px';
        bodyWrap.title = '双击切换到源码编辑';
        bodyWrap.addEventListener('dblclick', () => {
          state.mode = 'source';
          render();
        });
        renderSectionLinesInto(bodyWrap, sec.lines, sec.isCallout);
        box.appendChild(bodyWrap);
        secList.appendChild(box);
      }
    }
    inner.appendChild(secList);
  } else {
    const ta = el('textarea', 'src-editor');
    ta.value = state.draftBody;
    ta.addEventListener('input', () => {
      state.draftBody = ta.value;
      markDirty();
    });
    inner.appendChild(ta);
  }

  scroll.appendChild(inner);
  root.appendChild(scroll);
}

function renderComposer(root: HTMLElement): void {
  if (!state.isExperienceCard || !state.card) return;
  const card = state.card;
  const bar = el('div', 'composer-bar');
  const inner = el('div', 'composer-inner');

  const head = el('div', 'composer-head');
  head.appendChild(el('span', 'anchor-pill', `🎯 锚定：${card.id} · ${state.anchorSection}`));
  if (state.anchorSection !== '整卡') {
    const resetBtn = el('button', 'chip chip-btn', '× 切回整卡');
    resetBtn.addEventListener('click', () => {
      state.anchorSection = '整卡';
      render();
    });
    head.appendChild(resetBtn);
  }
  inner.appendChild(head);

  if (state.queuedSuggestions.length > 0) {
    const qList = el('div', 'queue-list');
    state.queuedSuggestions.forEach((it, idx) => {
      const row = el('div', 'queue-item');
      const txt = el('div');
      txt.appendChild(el('span', 'queue-item-sec', `[${it.section}] `));
      txt.appendChild(document.createTextNode(it.suggestion));
      const rm = el('button', 'queue-item-rm', '×');
      rm.setAttribute('aria-label', '删除暂存建议');
      rm.addEventListener('click', () => {
        state.queuedSuggestions = state.queuedSuggestions.filter((_, i) => i !== idx);
        render();
      });
      row.appendChild(txt);
      row.appendChild(rm);
      qList.appendChild(row);
    });
    inner.appendChild(qList);
  }

  const row = el('div', 'composer-row');
  const input = el('textarea', 'composer-input');
  input.id = 'exp-editor-suggest-input';
  input.rows = 2;
  input.placeholder = state.anchorSection === '整卡' ? '对整卡输入文字/语音建议…' : '对本节输入文字/语音建议…';
  input.value = state.botPrompt;
  input.addEventListener('input', () => {
    state.botPrompt = input.value;
  });

  const actions = el('div', 'composer-actions');
  const stageBtn = el('button', 'btn', '＋ 暂存');
  stageBtn.addEventListener('click', () => {
    const txt = state.botPrompt.trim();
    if (!txt) {
      showToast('请先输入本节建议再暂存');
      return;
    }
    state.queuedSuggestions = [...state.queuedSuggestions, { section: state.anchorSection, suggestion: txt }];
    state.botPrompt = '';
    render();
  });

  const sendLabel =
    state.queuedSuggestions.length > 0 ? `发送全部 (${state.queuedSuggestions.length})` : '发送给治理 Bot';
  const sendBtn = el('button', 'btn btn-primary', sendLabel);
  const doSend = async () => {
    const items = [...state.queuedSuggestions];
    const txt = state.botPrompt.trim();
    if (txt) items.push({ section: state.anchorSection, suggestion: txt });
    if (items.length === 0) {
      showToast('请先输入文字或语音建议');
      return;
    }
    state.botPrompt = '';
    state.queuedSuggestions = [];
    input.value = '';
    const res = await orca.plugin.request('exp.sendToBot', {
      id: card.id,
      section: state.anchorSection,
      items,
    });
    showToast(res.message || (res.ok ? '已发送优化请求' : '发送失败'));
  };
  sendBtn.addEventListener('click', () => void doSend());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void doSend();
    }
  });

  actions.appendChild(stageBtn);
  actions.appendChild(sendBtn);
  row.appendChild(input);
  row.appendChild(actions);
  inner.appendChild(row);
  bar.appendChild(inner);
  if (state.toast) {
    bar.appendChild(el('div', 'toast', state.toast));
  }
  root.appendChild(bar);
}

function renderHistoryModal(root: HTMLElement): void {
  const bg = el('div', 'modal-bg');
  const modal = el('div', 'modal');
  const head = el('div', 'modal-title');
  head.appendChild(el('span', '', 'Git 快照历史与 Diff'));
  const closeBtn = el('button', 'btn btn-sm', '关闭');
  closeBtn.addEventListener('click', () => {
    state.showHistoryModal = false;
    state.diffData = null;
    render();
  });
  head.appendChild(closeBtn);
  modal.appendChild(head);

  if (state.canUndo && state.card) {
    const cardId = state.card.id;
    const undoBtn = el('button', 'btn btn-danger', '↶ 撤销最近一次变更（git revert）');
    undoBtn.addEventListener('click', async () => {
      const res = await orca.plugin.request('exp.undo', {});
      if (res.ok) {
        const fresh = await orca.plugin.request('exp.get', { id: cardId });
        if (fresh.ok && fresh.card) applyResolvedCard(fresh.card);
        state.diffData = null;
        showToast(`已回滚 ${res.revertedShort}（新快照 ${res.newShort}）`);
        void openHistoryModal();
      } else {
        showToast(res.message || '撤销失败');
      }
    });
    modal.appendChild(undoBtn);
  }

  if (state.diffData) {
    modal.appendChild(el('div', 'date-meta', `Diff ${state.diffData.shortHash || ''}：${state.diffData.subject || ''}`));
    modal.appendChild(el('pre', 'diff-pre', state.diffData.diff || state.diffData.stat || '无差异'));
  }

  if (state.commits.length === 0) {
    modal.appendChild(el('div', 'empty', '暂无 Git 快照记录。'));
  } else {
    for (const c of state.commits) {
      const item = el('div', 'commit-item');
      const ch = el('div', 'commit-head');
      ch.appendChild(el('span', 'commit-hash', c.shortHash));
      ch.appendChild(el('span', 'date-meta', (c.date || '').slice(0, 16).replace('T', ' ')));
      const diffBtn = el('button', 'btn btn-sm', '看 Diff');
      diffBtn.addEventListener('click', async () => {
        const res = await orca.plugin.request('exp.diff', { hash: c.hash });
        if (res.ok) {
          state.diffData = res;
          render();
        } else {
          showToast(res.message || '读取 Diff 失败');
        }
      });
      ch.appendChild(diffBtn);
      item.appendChild(ch);
      item.appendChild(el('div', 'commit-subj', c.subject));
      modal.appendChild(item);
    }
  }

  bg.appendChild(modal);
  root.appendChild(bg);
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;
  root.innerHTML = '';
  renderTopbar(root);
  renderContent(root);
  renderComposer(root);
  if (state.showHistoryModal) renderHistoryModal(root);
  if (state.toast && !(state.isExperienceCard && state.card)) {
    root.appendChild(el('div', 'toast', state.toast));
  }
}

async function init(): Promise<void> {
  document.addEventListener('click', () => {
    if (state.moreOpen) {
      state.moreOpen = false;
      render();
    }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void saveCurrentDocument();
    }
  });
  window.addEventListener('focus', () => notifyFocusedSafe());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') notifyFocusedSafe();
  });

  try {
    orca.on('theme', () => render());
    orca.plugin.on('exp.updated', () => {
      if (!state.isExperienceCard || !state.card || state.dirty) return;
      void (async () => {
        const fresh = await orca.plugin.request('exp.get', { id: state.card!.id });
        if (fresh.ok && fresh.card && fresh.card.raw !== lastSyncedRaw) {
          applyResolvedCard(fresh.card);
          if (docSession) {
            try {
              docSession.change(fresh.card.raw);
              await docSession.flush();
            } catch {
              // ignore
            }
          }
          render();
        }
      })();
    });
  } catch {
    // ignore in standalone preview
  }

  render();

  if (typeof orca !== 'undefined' && orca.document) {
    try {
      docSession = await orca.document.session<string>({
        decode: (content) => (content.kind === 'text' ? content.text : ''),
        encode: (text) => ({ kind: 'text', text }),
        debounceMs: 250,
      });
      await resolveRawDocument(docSession.value, true);
      docSession.onReplace((nextRaw) => {
        if (nextRaw === lastSyncedRaw) return;
        if (state.dirty) {
          showToast('磁盘文件已更新，当前有未保存修改；请核对后再保存。');
          return;
        }
        void resolveRawDocument(nextRaw, false);
      });
      return;
    } catch (err) {
      showToast(`读取文档失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const previewRaw = (window as unknown as { __PREVIEW_RAW__?: string }).__PREVIEW_RAW__ || '';
  if (previewRaw) {
    await resolveRawDocument(previewRaw, false);
  } else {
    state.loading = false;
    render();
  }
}

void init();
