import type {
  CardStatus,
  ExperienceCardSummary,
  ExperienceCommit,
  ExperienceSnapshot,
  SettingsStatus,
} from '../protocol';

type ViewMode = 'cards' | 'list';

interface State {
  snapshot: ExperienceSnapshot | null;
  statusFilter: CardStatus;
  viewMode: ViewMode;
  search: string;
  selectedTheme: string;
  selectedTags: string[];
  tagsExpanded: boolean;
  activeCardId: string;
  botPrompt: string;
  showNewModal: boolean;
  showHistoryModal: boolean;
  showSettingsModal: boolean;
  settingsStatus: SettingsStatus | null;
  diffData: { shortHash?: string; subject?: string; stat?: string; diff?: string } | null;
  toast: string;
}

const state: State = {
  snapshot: null,
  statusFilter: 'active',
  viewMode: 'cards',
  search: '',
  selectedTheme: '',
  selectedTags: [],
  tagsExpanded: false,
  activeCardId: '',
  botPrompt: '',
  showNewModal: false,
  showHistoryModal: false,
  showSettingsModal: false,
  settingsStatus: null,
  diffData: null,
  toast: '',
};

let toastTimer: ReturnType<typeof setTimeout> | null = null;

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

async function loadSnapshot(): Promise<void> {
  try {
    state.snapshot = await orca.plugin.request('exp.snapshot', undefined);
    render();
  } catch (err) {
    showToast(`读取经验库失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function loadActiveCard(): Promise<void> {
  try {
    const active = await orca.plugin.request('exp.active', undefined);
    if (active?.id && active.id !== state.activeCardId) {
      state.activeCardId = active.id;
      render();
    }
  } catch {
    // ignore unavailable active endpoint
  }
}

async function openCardInEditor(id: string): Promise<void> {
  state.activeCardId = id;
  renderListContentOnly();
  try {
    const res = await orca.plugin.request('exp.openEditor', { id });
    if (!res.ok) {
      showToast(res.message || `未能打开 ${id}`);
    }
  } catch (err) {
    showToast(`打开失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

function getFilteredCards(): ExperienceCardSummary[] {
  const snap = state.snapshot;
  if (!snap) return [];
  const pool = state.statusFilter === 'archived' ? snap.archived : snap.cards;
  const q = state.search.trim().toLowerCase();
  return pool.filter((c) => {
    if (state.selectedTheme && c.theme !== state.selectedTheme) return false;
    if (state.selectedTags.length > 0 && !state.selectedTags.every((t) => c.tags.includes(t))) return false;
    if (q) {
      const hay = `${c.id} ${c.title} ${c.theme} ${c.tags.join(' ')} ${c.doRule} ${c.dontRule} ${c.trigger}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderBrowseView(root: HTMLElement): void {
  const snap = state.snapshot;
  const topbar = el('div', 'topbar');

  const row1 = el('div', 'topbar-row');
  row1.appendChild(el('span', 'brand', '✦ H2A'));
  row1.appendChild(el('span', 'count-pill', snap ? `${snap.cards.length} 母卡` : '--'));
  if (snap && snap.inboxCount > 0) {
    row1.appendChild(el('span', 'count-pill', `暂存 ${snap.inboxCount}`));
  }
  row1.appendChild(el('div', 'spacer'));

  const optBtn = el('button', 'btn btn-primary btn-sm', '✦ 整理');
  optBtn.title = '立即触发治理 Bot 通读全库并按 POLICY.md 自主重构';
  optBtn.addEventListener('click', async () => {
    const res = await orca.plugin.request('exp.triggerOptimize', undefined);
    showToast(res.message || (res.ok ? '已发送整理任务' : '触发失败'));
  });
  row1.appendChild(optBtn);

  const histBtn = el('button', 'btn btn-sm', '历史');
  histBtn.title = '查看 Git 快照历史与一键撤销';
  histBtn.addEventListener('click', () => {
    state.showHistoryModal = true;
    state.diffData = null;
    render();
  });
  row1.appendChild(histBtn);

  const newBtn = el('button', 'btn btn-sm', '＋新建');
  newBtn.addEventListener('click', () => {
    state.showNewModal = true;
    render();
  });
  row1.appendChild(newBtn);

  const gearBtn = el('button', 'btn btn-sm', '⚙');
  gearBtn.id = 'exp-settings-btn';
  gearBtn.title = '每周自动整理开关、Bot 绑定检测与 POLICY.md 说明';
  gearBtn.addEventListener('click', () => {
    state.showSettingsModal = true;
    render();
    void loadSettingsStatus();
  });
  row1.appendChild(gearBtn);
  topbar.appendChild(row1);

  const row2 = el('div', 'topbar-row');
  const search = el('input', 'search-input');
  search.type = 'search';
  search.placeholder = '搜索标题、内容、铁律或 #标签…';
  search.value = state.search;
  search.addEventListener('input', () => {
    state.search = search.value;
    renderListContentOnly();
  });
  row2.appendChild(search);

  const seg = el('div', 'seg');
  const cardBtn = el('button', state.viewMode === 'cards' ? 'active' : '', '卡片');
  cardBtn.addEventListener('click', () => {
    state.viewMode = 'cards';
    render();
  });
  const listBtn = el('button', state.viewMode === 'list' ? 'active' : '', '条目');
  listBtn.addEventListener('click', () => {
    state.viewMode = 'list';
    render();
  });
  seg.appendChild(cardBtn);
  seg.appendChild(listBtn);
  row2.appendChild(seg);
  topbar.appendChild(row2);
  root.appendChild(topbar);

  if (snap) {
    const filters = el('div', 'filters');
    const rowMain = el('div', 'filter-row-main');
    const themeScroll = el('div', 'theme-scroll');

    const allActive = state.statusFilter === 'active' && !state.selectedTheme;
    const allChip = el('button', `chip ${allActive ? 'active' : ''}`, `全部 (${snap.cards.length})`);
    allChip.addEventListener('click', () => {
      state.statusFilter = 'active';
      state.selectedTheme = '';
      render();
    });
    themeScroll.appendChild(allChip);

    for (const t of snap.themes) {
      const isOn = state.statusFilter === 'active' && state.selectedTheme === t.name;
      const tc = el('button', `chip ${isOn ? 'active' : ''}`, `${t.name} ${t.count}`);
      tc.addEventListener('click', () => {
        state.statusFilter = 'active';
        state.selectedTheme = state.selectedTheme === t.name ? '' : t.name;
        render();
      });
      themeScroll.appendChild(tc);
    }
    rowMain.appendChild(themeScroll);

    const filterPin = el('div', 'filter-pin');
    if (snap.tags.length > 0) {
      const tagLabel =
        state.selectedTags.length > 0
          ? `🏷 ${state.selectedTags.length} ${state.tagsExpanded ? '▴' : '▾'}`
          : `🏷 标签 ${state.tagsExpanded ? '▴' : '▾'}`;
      const tagToggle = el(
        'button',
        `chip ${state.tagsExpanded || state.selectedTags.length > 0 ? 'active' : ''}`,
        tagLabel
      );
      tagToggle.id = 'exp-tag-toggle';
      tagToggle.title = `按标签筛选（共 ${snap.tags.length} 个规范标签）`;
      tagToggle.setAttribute('aria-expanded', state.tagsExpanded ? 'true' : 'false');
      tagToggle.addEventListener('click', () => {
        state.statusFilter = 'active';
        state.tagsExpanded = !state.tagsExpanded;
        render();
      });
      filterPin.appendChild(tagToggle);
    }

    const archChip = el(
      'button',
      `chip ${state.statusFilter === 'archived' ? 'active' : 'ghost-chip'}`,
      `归档 ${snap.archived.length}`
    );
    archChip.id = 'exp-arch-toggle';
    archChip.addEventListener('click', () => {
      state.statusFilter = state.statusFilter === 'archived' ? 'active' : 'archived';
      state.tagsExpanded = false;
      if (state.statusFilter === 'archived') {
        state.selectedTheme = '';
        state.selectedTags = [];
      }
      render();
    });
    filterPin.appendChild(archChip);
    rowMain.appendChild(filterPin);
    filters.appendChild(rowMain);

    if (state.statusFilter === 'active' && state.tagsExpanded && snap.tags.length > 0) {
      const drawer = el('div', 'tag-drawer');
      for (const t of snap.tags) {
        const isSel = state.selectedTags.includes(t.name);
        const tagBtn = el('button', `chip tag-chip ${isSel ? 'active' : ''}`, `#${t.name} ${t.count}`);
        tagBtn.addEventListener('click', () => {
          if (isSel) state.selectedTags = state.selectedTags.filter((x) => x !== t.name);
          else state.selectedTags = [...state.selectedTags, t.name];
          render();
        });
        drawer.appendChild(tagBtn);
      }
      if (state.selectedTheme || state.selectedTags.length > 0 || state.search.trim()) {
        const clearBtn = el('button', 'chip ghost-chip', '清除');
        clearBtn.addEventListener('click', () => {
          state.selectedTheme = '';
          state.selectedTags = [];
          state.search = '';
          render();
        });
        drawer.appendChild(clearBtn);
      }
      filters.appendChild(drawer);
    } else if (state.statusFilter === 'active' && state.selectedTags.length > 0) {
      const selBar = el('div', 'chip-row');
      for (const tg of state.selectedTags) {
        const pill = el('button', 'chip active', `#${tg} ×`);
        pill.addEventListener('click', () => {
          state.selectedTags = state.selectedTags.filter((x) => x !== tg);
          render();
        });
        selBar.appendChild(pill);
      }
      const clearBtn = el('button', 'chip ghost-chip', '清除');
      clearBtn.addEventListener('click', () => {
        state.selectedTags = [];
        render();
      });
      selBar.appendChild(clearBtn);
      filters.appendChild(selBar);
    }

    root.appendChild(filters);
  }

  const scroll = el('div', 'scroll');
  scroll.id = 'exp-list-scroll';
  root.appendChild(scroll);
  renderListContentInto(scroll);

  const botBar = el('div', 'bot-bar');
  const askInput = el('input', 'search-input');
  askInput.placeholder = '向「经验总结」提问或记录新经验…';
  askInput.value = state.botPrompt;
  askInput.addEventListener('input', () => {
    state.botPrompt = askInput.value;
  });
  const sendBtn = el('button', 'btn btn-primary btn-sm', '发送');
  const doSend = async () => {
    const txt = state.botPrompt.trim();
    if (!txt) return;
    state.botPrompt = '';
    askInput.value = '';
    const res = await orca.plugin.request('exp.sendToBot', { instruction: txt });
    showToast(res.message || (res.ok ? '已发送' : '发送失败'));
  };
  sendBtn.addEventListener('click', () => void doSend());
  askInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void doSend();
  });
  botBar.appendChild(askInput);
  botBar.appendChild(sendBtn);
  root.appendChild(botBar);
}

function renderListContentOnly(): void {
  const scroll = document.getElementById('exp-list-scroll');
  if (!scroll) return;
  scroll.innerHTML = '';
  renderListContentInto(scroll);
}

function renderListContentInto(scroll: HTMLElement): void {
  const items = getFilteredCards();
  if (items.length === 0) {
    scroll.appendChild(el('div', 'empty', '当前筛选条件下没有匹配的经验卡。'));
    return;
  }
  for (const c of items) {
    const dateLine = formatDateLine(c);
    const isActive = state.activeCardId === c.id;
    if (state.viewMode === 'list') {
      const row = el('div', `exp-row${isActive ? ' is-active' : ''}`);
      row.setAttribute('data-card-id', c.id);
      row.title = '点击在中间编辑区打开';
      row.appendChild(el('span', 'row-id', c.id));
      const main = el('div', 'row-main');
      main.appendChild(el('div', 'row-title', c.title));
      main.appendChild(
        el('div', 'row-sub', `${c.theme} · ${dateLine || c.tags.map((t) => `#${t}`).join(' ')}`)
      );
      row.appendChild(main);
      row.appendChild(el('span', 'row-ver', `${c.version} · ×${c.sourceCount}`));
      row.appendChild(el('span', 'card-chevron', '›'));
      row.addEventListener('click', () => void openCardInEditor(c.id));
      scroll.appendChild(row);
    } else {
      const card = el('div', `exp-card${isActive ? ' is-active' : ''}`);
      card.setAttribute('data-card-id', c.id);
      card.title = '点击在中间编辑区打开';
      const head = el('div', 'card-head');
      const titleWrap = el('div', 'card-title-wrap');
      titleWrap.appendChild(el('span', 'card-id-pill', c.id));
      titleWrap.appendChild(el('span', 'card-title', c.title));
      head.appendChild(titleWrap);
      head.appendChild(el('span', 'card-chevron', '›'));
      card.appendChild(head);

      const meta = el('div', 'card-meta');
      meta.appendChild(el('span', 'badge badge-theme', c.theme));
      meta.appendChild(el('span', 'badge badge-ok', `融合 ${c.sourceCount}`));
      for (const t of c.tags.slice(0, 2)) meta.appendChild(el('span', 'badge', `#${t}`));
      if (c.tags.length > 2) meta.appendChild(el('span', 'badge badge-muted', `+${c.tags.length - 2}`));
      card.appendChild(meta);

      if (dateLine) {
        card.appendChild(el('div', 'date-line', dateLine));
      }

      if (c.doRule) {
        const box = el('div', 'mini-rule');
        box.appendChild(el('span', 'clamp-2', `✅ ${c.doRule.slice(0, 82)}${c.doRule.length > 82 ? '…' : ''}`));
        card.appendChild(box);
      }
      if (c.dontRule) {
        const box = el('div', 'mini-rule dont');
        box.appendChild(el('span', 'clamp-2', `⛔ ${c.dontRule.slice(0, 74)}${c.dontRule.length > 74 ? '…' : ''}`));
        card.appendChild(box);
      }
      card.addEventListener('click', () => void openCardInEditor(c.id));
      scroll.appendChild(card);
    }
  }
}

function renderNewModal(root: HTMLElement): void {
  const bg = el('div', 'modal-bg');
  const modal = el('div', 'modal');
  const head = el('div', 'modal-title');
  head.appendChild(el('span', '', '新建经验母卡'));
  const closeBtn = el('button', 'btn btn-sm', '关闭');
  closeBtn.addEventListener('click', () => {
    state.showNewModal = false;
    render();
  });
  head.appendChild(closeBtn);
  modal.appendChild(head);

  const titleIn = el('input', 'field-input');
  titleIn.placeholder = '标题（直观大白话）';
  const themeIn = el('input', 'field-input');
  themeIn.placeholder = '主主题（如：人机协同 / 多智能体协同 / 产品与工程）';
  themeIn.value = '人机协同';
  const tagsIn = el('input', 'field-input');
  tagsIn.placeholder = '多个标签，用逗号或空格分隔（如：提需求, 减法原则）';
  const doIn = el('input', 'field-input');
  doIn.placeholder = '✅ 要做（一句话核心原则）';
  const dontIn = el('input', 'field-input');
  dontIn.placeholder = '⛔ 忌做（红线）';

  for (const [label, input] of [
    ['标题', titleIn],
    ['主题', themeIn],
    ['标签', tagsIn],
    ['要做', doIn],
    ['忌做', dontIn],
  ] as const) {
    const r = el('div', 'field-row');
    r.appendChild(el('span', 'field-label', label));
    r.appendChild(input);
    modal.appendChild(r);
  }

  const submitBtn = el('button', 'btn btn-primary', '创建并打开到中间编辑区');
  submitBtn.addEventListener('click', async () => {
    const title = titleIn.value.trim();
    if (!title) {
      showToast('请输入标题');
      return;
    }
    const tags = tagsIn.value
      .split(/[,，\s]+/)
      .map((s) => s.replace(/^#/, '').trim())
      .filter(Boolean);
    const res = await orca.plugin.request('exp.create', {
      title,
      theme: themeIn.value.trim() || '人机协同',
      tags,
      doRule: doIn.value.trim(),
      dontRule: dontIn.value.trim(),
    });
    if (res.ok && res.card) {
      if (res.snapshot) state.snapshot = res.snapshot;
      state.showNewModal = false;
      state.activeCardId = res.card.id;
      render();
      await openCardInEditor(res.card.id);
      showToast(`已创建 ${res.card.id}`);
    } else {
      showToast(res.message || '创建失败');
    }
  });
  modal.appendChild(submitBtn);
  bg.appendChild(modal);
  root.appendChild(bg);
}

function renderHistoryModal(root: HTMLElement): void {
  const snap = state.snapshot;
  const bg = el('div', 'modal-bg');
  const modal = el('div', 'modal');
  const head = el('div', 'modal-title');
  head.appendChild(el('span', '', 'Git 快照历史与一键撤销'));
  const closeBtn = el('button', 'btn btn-sm', '关闭');
  closeBtn.addEventListener('click', () => {
    state.showHistoryModal = false;
    state.diffData = null;
    render();
  });
  head.appendChild(closeBtn);
  modal.appendChild(head);

  if (snap?.canUndo) {
    const undoBtn = el('button', 'btn btn-danger', '↶ 撤销最近一次变更（git revert）');
    undoBtn.addEventListener('click', async () => {
      const res = await orca.plugin.request('exp.undo', {});
      if (res.ok && res.snapshot) {
        state.snapshot = res.snapshot;
        state.diffData = null;
        showToast(`已回滚 ${res.revertedShort}（新快照 ${res.newShort}）`);
      } else {
        showToast(res.message || '撤销失败');
      }
    });
    modal.appendChild(undoBtn);
  }

  if (state.diffData) {
    modal.appendChild(el('div', 'row-sub', `Diff ${state.diffData.shortHash || ''}：${state.diffData.subject || ''}`));
    modal.appendChild(el('pre', 'diff-pre', state.diffData.diff || state.diffData.stat || '无差异'));
  }

  const commits: ExperienceCommit[] = snap?.history || [];
  if (commits.length === 0) {
    modal.appendChild(el('div', 'empty', '暂无 Git 快照记录。'));
  } else {
    for (const c of commits) {
      const item = el('div', 'commit-item');
      const ch = el('div', 'commit-head');
      ch.appendChild(el('span', 'commit-hash', c.shortHash));
      ch.appendChild(el('span', 'row-sub', (c.date || '').slice(0, 16).replace('T', ' ')));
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

async function loadSettingsStatus(): Promise<void> {
  try {
    state.settingsStatus = await orca.plugin.request('exp.settingsStatus', undefined);
    if (state.showSettingsModal) render();
  } catch (err) {
    showToast(`读取设置失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

function renderSettingsModal(root: HTMLElement): void {
  const st = state.settingsStatus;
  const bg = el('div', 'modal-bg');
  const modal = el('div', 'modal');
  const head = el('div', 'modal-title');
  head.appendChild(el('span', '', '⚙ 设置与每周自动整理'));
  const closeBtn = el('button', 'btn btn-sm', '关闭');
  closeBtn.addEventListener('click', () => {
    state.showSettingsModal = false;
    render();
  });
  head.appendChild(closeBtn);
  modal.appendChild(head);

  // Weekly automation toggle
  const autoBox = el('div', 'setting-box');
  const autoRow = el('div', 'setting-row');
  autoRow.appendChild(el('span', 'setting-title', '每周一 23:30 自动整理'));
  if (!st) {
    autoRow.appendChild(el('span', 'badge', '检测中…'));
  } else {
    const enabled = Boolean(st.automation.enabled);
    autoRow.appendChild(el('span', `badge ${enabled ? 'badge-ok' : 'badge-muted'}`, enabled ? '已开启' : st.automation.exists ? '已暂停' : '未创建'));
  }
  autoBox.appendChild(autoRow);
  autoBox.appendChild(
    el('div', 'setting-desc', '先跑 precheck 变更检测，无新增直接跳过；有变化时按 POLICY.md 自动合并瘦身并提交可撤销快照。')
  );
  if (st) {
    const nextEnabled = !st.automation.enabled;
    const toggleBtn = el(
      'button',
      `btn btn-sm ${nextEnabled ? 'btn-primary' : ''}`,
      nextEnabled ? (st.automation.exists ? '立即开启每周整理' : '一键创建并开启') : '暂停每周整理'
    );
    toggleBtn.id = 'exp-toggle-weekly';
    toggleBtn.addEventListener('click', async () => {
      const res = await orca.plugin.request('exp.toggleWeeklyAutomation', { enabled: nextEnabled });
      showToast(res.message || (res.ok ? '已更新定时任务' : '操作失败'));
      await loadSettingsStatus();
    });
    autoBox.appendChild(toggleBtn);
  }
  modal.appendChild(autoBox);

  // Bot binding check
  const botBox = el('div', 'setting-box');
  const botRow = el('div', 'setting-row');
  const bName = st?.botName || '经验总结';
  botRow.appendChild(el('span', 'setting-title', `治理 Bot：${bName}`));
  if (!st) {
    botRow.appendChild(el('span', 'badge', '检测中…'));
  } else {
    botRow.appendChild(el('span', `badge ${st.botReady ? 'badge-ok' : 'badge-warn'}`, st.botReady ? '已就绪' : '未绑定'));
  }
  botBox.appendChild(botRow);
  if (st && !st.botReady) {
    botBox.appendChild(
      el('div', 'setting-desc', `1. 在 Orca 新建同名 Bot「${bName}」（或到插件设置修改 botName）；2. 运行绑定脚本写入 SOUL.md：`)
    );
    botBox.appendChild(el('pre', 'code-block', `node scripts/setup-bot.mjs --bot-name "${bName}"`));
  } else {
    botBox.appendChild(el('div', 'setting-desc', '已连通治理 Bot，单卡提建议与 AI 全库整理均可直达。'));
  }
  modal.appendChild(botBox);

  // Data dir & POLICY.md info
  const dirBox = el('div', 'setting-box');
  dirBox.appendChild(el('span', 'setting-title', '经验库目录与策略层'));
  dirBox.appendChild(el('div', 'setting-desc', st?.expDir || '~/.orca/experience'));
  dirBox.appendChild(
    el('div', 'setting-desc', '修改目录内 POLICY.md 即可随时调整总结方向、准入 3 问与标签上限，无需改动插件代码。')
  );
  modal.appendChild(dirBox);

  bg.appendChild(modal);
  root.appendChild(bg);
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;
  root.innerHTML = '';
  renderBrowseView(root);
  if (state.showNewModal) renderNewModal(root);
  if (state.showHistoryModal) renderHistoryModal(root);
  if (state.showSettingsModal) renderSettingsModal(root);
  if (state.toast) root.appendChild(el('div', 'toast', state.toast));
}

async function init(): Promise<void> {
  try {
    orca.on('theme', () => render());
    orca.plugin.on('exp.updated', () => void loadSnapshot());
    orca.plugin.on('exp.activeChanged', (payload) => {
      const nextId = typeof (payload as { id?: unknown })?.id === 'string'
        ? String((payload as { id: string }).id)
        : '';
      if (nextId !== state.activeCardId) {
        state.activeCardId = nextId;
        renderListContentOnly();
      }
    });
  } catch {
    // ignore in standalone browser preview
  }
  render();
  await Promise.all([loadSnapshot(), loadActiveCard()]);
}

void init();
