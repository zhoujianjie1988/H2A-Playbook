export type CardStatus = 'active' | 'archived';

export interface ExperienceCardSummary {
  id: string;
  title: string;
  theme: string;
  tags: string[];
  version: string;
  sourceCount: number;
  status: CardStatus;
  createdAt: string;
  updatedAt: string;
  relPath: string;
  filePath: string;
  doRule: string;
  dontRule: string;
  trigger: string;
}

export interface ExperienceCardDetail extends ExperienceCardSummary {
  raw: string;
  body: string;
}

export interface ExperienceCommit {
  hash: string;
  shortHash: string;
  date: string;
  subject: string;
}

export interface CountItem {
  name: string;
  count: number;
}

export interface ExperienceSnapshot {
  expDir: string;
  cards: ExperienceCardSummary[];
  archived: ExperienceCardSummary[];
  inboxCount: number;
  themes: CountItem[];
  tags: CountItem[];
  history: ExperienceCommit[];
  canUndo: boolean;
}

export interface SaveCardInput {
  id: string;
  title?: string;
  theme?: string;
  tags?: string[];
  body: string;
  bumpVersion?: boolean;
  commitMessage?: string;
}

export interface CreateCardInput {
  title: string;
  theme: string;
  tags: string[];
  doRule: string;
  dontRule: string;
  body?: string;
}

export interface BotSendResult {
  ok: boolean;
  chatId?: string;
  message?: string;
  fallbackInboxPath?: string;
}

export interface OpenEditorResult {
  ok: boolean;
  mode?: 'custom-editor' | 'editor' | 'skipped' | 'none';
  id?: string;
  path?: string;
  sourcePath?: string;
  bridged?: boolean;
  message?: string;
}

export interface AutomationStatus {
  exists: boolean;
  id?: string;
  name?: string;
  enabled: boolean;
  schedule?: string | null;
  timezone?: string;
}

export interface SettingsStatus {
  expDir: string;
  botName: string;
  defaultAgent: string;
  botReady: boolean;
  botReason?: string;
  automation: AutomationStatus;
}

export interface ExperienceRequests {
  'exp.snapshot': { input: undefined; output: ExperienceSnapshot };
  'exp.get': { input: { id: string }; output: { ok: boolean; card?: ExperienceCardDetail; message?: string } };
  'exp.save': {
    input: SaveCardInput;
    output: { ok: boolean; card?: ExperienceCardDetail; snapshot?: ExperienceSnapshot; commitHash?: string; message?: string };
  };
  'exp.create': {
    input: CreateCardInput;
    output: { ok: boolean; card?: ExperienceCardDetail; snapshot?: ExperienceSnapshot; commitHash?: string; message?: string };
  };
  'exp.setStatus': {
    input: { id: string; status: CardStatus };
    output: { ok: boolean; snapshot?: ExperienceSnapshot; message?: string };
  };
  'exp.history': { input: { limit?: number }; output: { ok: boolean; commits: ExperienceCommit[] } };
  'exp.diff': {
    input: { hash?: string };
    output: { ok: boolean; hash?: string; shortHash?: string; date?: string; subject?: string; stat?: string; diff?: string; message?: string };
  };
  'exp.undo': {
    input: { hash?: string };
    output: { ok: boolean; revertedShort?: string; newShort?: string; snapshot?: ExperienceSnapshot; message?: string };
  };
  'exp.sendToBot': {
    input: {
      id?: string;
      instruction?: string;
      section?: string;
      items?: Array<{ section: string; suggestion: string }>;
    };
    output: BotSendResult;
  };
  'exp.triggerOptimize': { input: undefined; output: BotSendResult };
  'exp.openEditor': { input: { id: string }; output: OpenEditorResult };
  'exp.notifyFocused': { input: { id: string }; output: { ok: boolean } };
  'exp.resolveFromRaw': {
    input: { rawText: string };
    output: { ok: boolean; isExperienceCard: boolean; card?: ExperienceCardDetail };
  };
  'exp.active': { input: undefined; output: { id: string; title?: string } };
  'exp.settingsStatus': { input: undefined; output: SettingsStatus };
  'exp.toggleWeeklyAutomation': {
    input: { enabled: boolean };
    output: { ok: boolean; enabled: boolean; automationId?: string; message?: string };
  };
}
