import { create } from 'zustand';
import { api } from '@/api/client';
import { translate, type Locale } from '@/i18n';
import { notifyUpdated } from '@/utils/notify';

export type ThemeMode = 'system' | 'light' | 'sidebar-navy' | 'dark' | 'oled-dark' | 'retro-terminal';

export const FONT_PRESETS: { id: string; labelZh: string; labelEn: string; value: string }[] = [
  { id: '', labelZh: '系统默认', labelEn: 'System Default', value: '' },
  {
    id: 'sans-clean',
    labelZh: '现代无衬线 (Inter / 苹方)',
    labelEn: 'Modern Sans (Inter)',
    value: "'Inter', 'PingFang SC', 'Microsoft YaHei', sans-serif",
  },
  {
    id: 'yahei',
    labelZh: '微软雅黑 (Microsoft YaHei)',
    labelEn: 'Microsoft YaHei',
    value: "'Microsoft YaHei', 'PingFang SC', sans-serif",
  },
  {
    id: 'serif',
    labelZh: '阅读衬线 (Georgia / 宋体)',
    labelEn: 'Editorial Serif (Georgia)',
    value: "Georgia, 'Songti SC', 'SimSun', serif",
  },
  {
    id: 'mono',
    labelZh: '等宽代码 (JetBrains / Consolas)',
    labelEn: 'Monospace (Consolas)',
    value: "'JetBrains Mono', Consolas, 'Courier New', monospace",
  },
  {
    id: 'pixel',
    labelZh: 'ProteX',
    labelEn: 'ProteX',
    value: "'RetroPixel', monospace",
  },
];

export interface ShortcutBinding {
  id: string;
  category: 'chat' | 'global' | 'input' | 'message';
  labelZh: string;
  labelEn: string;
  keys: string;
}

export const DEFAULT_SHORTCUTS: ShortcutBinding[] = [
  { id: 'new_chat', category: 'chat', labelZh: '新建对话', labelEn: 'New Chat', keys: 'Ctrl+Shift+O' },
  { id: 'new_temp_chat', category: 'chat', labelZh: '新建临时对话', labelEn: 'New Temporary Chat', keys: 'Ctrl+Shift+T' },
  { id: 'delete_chat', category: 'chat', labelZh: '删除当前对话', labelEn: 'Delete Chat', keys: 'Ctrl+Shift+Backspace' },
  { id: 'model_selector', category: 'chat', labelZh: '打开模型选择器', labelEn: 'Open Model Selector', keys: 'Ctrl+K' },
  { id: 'search', category: 'global', labelZh: '全局搜索', labelEn: 'Search', keys: 'Ctrl+Shift+K' },
  { id: 'open_settings', category: 'global', labelZh: '打开设置', labelEn: 'Open Settings', keys: 'Ctrl+,' },
  { id: 'toggle_sidebar', category: 'global', labelZh: '展开/收起侧边栏', labelEn: 'Toggle Sidebar', keys: 'Ctrl+Shift+S' },
  { id: 'show_shortcuts', category: 'global', labelZh: '查看快捷键', labelEn: 'Show Shortcuts', keys: 'Ctrl+/' },
  { id: 'focus_input', category: 'input', labelZh: '聚焦输入框', labelEn: 'Focus Message Input', keys: 'Shift+Esc' },
  { id: 'copy_last_response', category: 'message', labelZh: '复制最后一条回复', labelEn: 'Copy Last Response', keys: 'Ctrl+Shift+C' },
  { id: 'regenerate', category: 'message', labelZh: '重新生成回复', labelEn: 'Regenerate Response', keys: 'Ctrl+Shift+R' },
];

export const DEFAULT_UI_PREFS: Record<string, unknown> = {
  // UI
  widescreenMode: false,
  highContrastMode: false,
  backgroundImageUrl: '',
  landingPageMode: '',
  chatBubble: true,
  chatDirection: 'auto',
  showUsername: false,
  showChatTitleInTab: true,
  chatHoverPreview: true,
  // Chat
  titleAutoGenerate: true,
  autoFollowUps: true,
  autoTags: true,
  responseAutoCopy: false,
  copyFormatted: false,
  scrollOnBranchChange: true,
  scrollOnResponseGeneration: true,
  chatFadeStreamingText: true,
  collapseCodeBlocks: false,
  expandDetails: false,
  renderMarkdownInUserMessages: true,
  renderMarkdownInAssistantMessages: true,
  displayMultiModelResponsesInTabs: false,
  regenerateMenu: true,
  enableMessageQueue: true,
  temporaryChatByDefault: false,
  stylizedPdfExport: true,
  // Input
  ctrlEnterToSend: false,
  richTextInput: true,
  showFormattingToolbar: false,
  largeTextAsFile: false,
  promptAutocomplete: false,
  showFloatingActionButtons: true,
  floatingActionButtons: ['ask', 'explain', 'summarize'],
  // Artifacts
  detectArtifacts: true,
  iframeSandboxAllowScripts: true,
  iframeSandboxAllowSameOrigin: false,
  iframeSandboxAllowForms: true,
  iframeSandboxAllowDownloads: true,
  // File
  imageCompression: false,
  imageCompressionSize: { width: 1920, height: 1920 },
  imageCompressionInChannels: true,
  defaultUploadContext: 'focused',
  // Notifications & Personalization & Shortcuts
  notificationEnabled: false,
  notificationSound: true,
  notificationSoundType: 'chime',
  memoriesEnabled: true,
  shortcutsEnabled: true,
  shortcuts: {} as Record<string, string>,
};

function readJsonArray(key: string, fallback: string[]): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : fallback;
  } catch {
    return fallback;
  }
}

function readJsonObj(key: string, fallback: Record<string, unknown>): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

interface UiState {
  theme: ThemeMode;
  locale: Locale;
  textScale: number;
  fontFamily: string;
  sidebarOpen: boolean;
  sidebarWidth: number;
  temporaryChat: boolean;
  chatBubble: boolean;
  uiPrefs: Record<string, unknown>;
  dismissedBannerIds: string[];
  pinnedMenuItems: string[];
  pinnedModelIds: string[];
  settingsOpen: boolean;
  settingsTab: string;

  setTheme: (theme: ThemeMode, sync?: boolean) => void;
  setLocale: (locale: Locale, sync?: boolean) => void;
  setTextScale: (scale: number, sync?: boolean) => void;
  setFontFamily: (font: string, sync?: boolean) => void;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
  setTemporaryChat: (val: boolean) => void;
  toggleTemporaryChat: () => void;
  setChatBubble: (val: boolean) => void;
  updateUiPrefs: (patch: Record<string, unknown>, sync?: boolean) => void;
  hydrateFromServer: (
    userSettings?: Record<string, unknown> | null,
    defaultUi?: Record<string, unknown> | null
  ) => void;
  dismissBanner: (id: string) => void;
  togglePinnedMenuItem: (id: string) => void;
  togglePinnedModel: (id: string) => void;
  openSettings: (tab?: string) => void;
  setSettingsOpen: (open: boolean) => void;
  setSettingsTab: (tab: string) => void;
  t: (key: string) => string;
}

export function normalizeThemeMode(theme: string | null | undefined): ThemeMode {
  if (!theme) return 'light';
  if (theme === 'dark') return 'oled-dark';
  if (
    theme === 'system' ||
    theme === 'light' ||
    theme === 'sidebar-navy' ||
    theme === 'oled-dark' ||
    theme === 'retro-terminal'
  ) {
    return theme;
  }
  return 'light';
}

export function applyThemeToDocument(theme: ThemeMode) {
  const normalized = normalizeThemeMode(theme);
  const html = document.documentElement;
  html.classList.remove('dark', 'oled-dark', 'sidebar-navy', 'retro-terminal', 'font-pixel');
  html.style.removeProperty('background-color');
  if (normalized === 'system') {
    const prefersDark =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (prefersDark) html.classList.add('dark');
  } else if (normalized === 'oled-dark') {
    html.classList.add('dark', 'oled-dark');
  } else if (normalized === 'sidebar-navy') {
    html.classList.add('sidebar-navy');
  } else if (normalized === 'retro-terminal') {
    html.classList.add('dark', 'retro-terminal', 'font-pixel');
    html.style.backgroundColor = '#000000';
  }
}

export function applyScaleToDocument(scale: number) {
  document.documentElement.style.setProperty('--app-text-scale', String(scale));
}

export function applyFontToDocument(font: string) {
  const preset = FONT_PRESETS.find((p) => p.id === font);
  const cssVal = preset ? preset.value : font.trim();
  if (cssVal) {
    document.documentElement.style.setProperty('--app-font-family', cssVal);
  } else {
    document.documentElement.style.removeProperty('--app-font-family');
  }
}

export function applyContrastToDocument(highContrast: boolean) {
  document.documentElement.classList.toggle('high-contrast', Boolean(highContrast));
}

const initialTheme = normalizeThemeMode(localStorage.getItem('ibot_theme'));
if (localStorage.getItem('ibot_theme') === 'dark') {
  localStorage.setItem('ibot_theme', 'oled-dark');
}
const initialLocale = (localStorage.getItem('ibot_locale') as Locale) || 'zh-CN';
const initialScale = Number(localStorage.getItem('ibot_text_scale') || '1') || 1;
const initialFont = localStorage.getItem('ibot_font_family') || '';
const initialChatBubble = localStorage.getItem('ibot_chat_bubble') !== 'false';
const initialUiPrefs: Record<string, unknown> = {
  ...DEFAULT_UI_PREFS,
  chatBubble: initialChatBubble,
  ...readJsonObj('ibot_ui_prefs', {}),
};
const initialPinnedMenuItems = readJsonArray('ibot_pinned_menu_items', ['notes', 'workspace']);
const initialPinnedModelIds = readJsonArray('ibot_pinned_models', []);
const initialDismissedBanners = readJsonArray('ibot_dismissed_banners', []);

applyThemeToDocument(initialTheme);
applyScaleToDocument(initialScale);
applyFontToDocument(initialFont);
applyContrastToDocument(Boolean(initialUiPrefs.highContrastMode));

function syncSettingsToBackend(patch: Record<string, unknown>) {
  if (!localStorage.getItem('ibot_token')) return;
  api.updateMe({ settings: patch }).catch(() => {
    // non-fatal background sync
  });
}

export const useUiStore = create<UiState>((set, get) => ({
  theme: initialTheme,
  locale: initialLocale,
  textScale: initialScale,
  fontFamily: initialFont,
  sidebarOpen: localStorage.getItem('ibot_sidebar_open') !== 'false',
  sidebarWidth: Number(localStorage.getItem('ibot_sidebar_width') || '238') || 238,
  temporaryChat: Boolean(initialUiPrefs.temporaryChatByDefault),
  chatBubble: Boolean(initialUiPrefs.chatBubble),
  uiPrefs: initialUiPrefs,
  dismissedBannerIds: initialDismissedBanners,
  pinnedMenuItems: initialPinnedMenuItems,
  pinnedModelIds: initialPinnedModelIds,
  settingsOpen: false,
  settingsTab: 'general',

  setTheme: (theme, sync = true) => {
    const nextTheme = normalizeThemeMode(theme);
    localStorage.setItem('ibot_theme', nextTheme);
    applyThemeToDocument(nextTheme);
    set({ theme: nextTheme });
    if (sync) {
      syncSettingsToBackend({ theme: nextTheme });
      const isZh = get().locale === 'zh-CN';
      notifyUpdated(isZh, isZh ? '主题已更新' : 'Theme updated');
    }
  },

  setLocale: (locale, sync = true) => {
    localStorage.setItem('ibot_locale', locale);
    document.documentElement.lang = locale;
    set({ locale });
    if (sync) {
      syncSettingsToBackend({ locale });
      const isZh = locale === 'zh-CN';
      notifyUpdated(isZh, isZh ? '语言已切换为简体中文' : 'Language updated to English');
    }
  },

  setTextScale: (scale, sync = true) => {
    const clamped = Math.min(1.25, Math.max(0.85, scale));
    localStorage.setItem('ibot_text_scale', String(clamped));
    applyScaleToDocument(clamped);
    set({ textScale: clamped });
    if (sync) {
      syncSettingsToBackend({ textScale: clamped });
      const isZh = get().locale === 'zh-CN';
      notifyUpdated(isZh, isZh ? `字号缩放已更新 (${Math.round(clamped * 100)}%)` : `Text scale updated (${Math.round(clamped * 100)}%)`);
    }
  },

  setFontFamily: (font, sync = true) => {
    localStorage.setItem('ibot_font_family', font);
    applyFontToDocument(font);
    set({ fontFamily: font });
    if (sync) {
      syncSettingsToBackend({ fontFamily: font });
      const isZh = get().locale === 'zh-CN';
      notifyUpdated(isZh, isZh ? '字体已更新' : 'Font updated');
    }
  },

  setSidebarOpen: (open) => {
    localStorage.setItem('ibot_sidebar_open', String(open));
    set({ sidebarOpen: open });
  },

  toggleSidebar: () => {
    const next = !get().sidebarOpen;
    localStorage.setItem('ibot_sidebar_open', String(next));
    set({ sidebarOpen: next });
  },

  setSidebarWidth: (width) => {
    const clamped = Math.min(360, Math.max(220, width));
    localStorage.setItem('ibot_sidebar_width', String(clamped));
    set({ sidebarWidth: clamped });
  },

  setTemporaryChat: (val) => set({ temporaryChat: val }),
  toggleTemporaryChat: () => set((s) => ({ temporaryChat: !s.temporaryChat })),

  setChatBubble: (val) => {
    localStorage.setItem('ibot_chat_bubble', String(val));
    get().updateUiPrefs({ chatBubble: val }, true);
  },

  updateUiPrefs: (patch, sync = true) => {
    const merged = { ...get().uiPrefs, ...patch };
    localStorage.setItem('ibot_ui_prefs', JSON.stringify(merged));
    if ('chatBubble' in patch) {
      localStorage.setItem('ibot_chat_bubble', String(Boolean(patch.chatBubble)));
    }
    if ('highContrastMode' in patch) {
      applyContrastToDocument(Boolean(patch.highContrastMode));
    }
    set({
      uiPrefs: merged,
      chatBubble: Boolean(merged.chatBubble),
      temporaryChat:
        'temporaryChatByDefault' in patch ? Boolean(patch.temporaryChatByDefault) : get().temporaryChat,
    });
    if (sync) {
      syncSettingsToBackend({ ui: merged });
      const isZh = get().locale === 'zh-CN';
      notifyUpdated(isZh, isZh ? '界面偏好已更新' : 'Interface preference updated');
    }
  },

  hydrateFromServer: (userSettings, defaultUi) => {
    const us = (userSettings || {}) as Record<string, unknown>;
    const du = (defaultUi || {}) as Record<string, unknown>;
    const serverUi = (us.ui && typeof us.ui === 'object' ? us.ui : {}) as Record<string, unknown>;
    const mergedUi = { ...DEFAULT_UI_PREFS, ...du, ...get().uiPrefs, ...serverUi };

    const nextTheme = normalizeThemeMode((us.theme as string) || get().theme);
    const nextLocale = (us.locale as Locale) || get().locale;
    const nextScale = typeof us.textScale === 'number' ? us.textScale : get().textScale;
    const nextFont = typeof us.fontFamily === 'string' ? us.fontFamily : get().fontFamily;

    applyThemeToDocument(nextTheme);
    applyScaleToDocument(nextScale);
    applyFontToDocument(nextFont);
    applyContrastToDocument(Boolean(mergedUi.highContrastMode));
    localStorage.setItem('ibot_ui_prefs', JSON.stringify(mergedUi));

    set({
      theme: nextTheme,
      locale: nextLocale,
      textScale: nextScale,
      fontFamily: nextFont,
      uiPrefs: mergedUi,
      chatBubble: Boolean(mergedUi.chatBubble),
    });
  },

  dismissBanner: (id) => {
    const next = Array.from(new Set([...get().dismissedBannerIds, id]));
    localStorage.setItem('ibot_dismissed_banners', JSON.stringify(next));
    set({ dismissedBannerIds: next });
  },

  togglePinnedMenuItem: (id) => {
    const curr = get().pinnedMenuItems;
    const pinned = !curr.includes(id);
    const next = pinned ? [...curr, id] : curr.filter((x) => x !== id);
    localStorage.setItem('ibot_pinned_menu_items', JSON.stringify(next));
    set({ pinnedMenuItems: next });
    const isZh = get().locale === 'zh-CN';
    notifyUpdated(isZh, pinned ? (isZh ? '已固定到侧边栏' : 'Pinned to sidebar') : isZh ? '已取消侧边栏固定' : 'Unpinned from sidebar');
  },

  togglePinnedModel: (id) => {
    const curr = get().pinnedModelIds;
    const pinned = !curr.includes(id);
    const next = pinned ? [...curr, id] : curr.filter((x) => x !== id);
    localStorage.setItem('ibot_pinned_models', JSON.stringify(next));
    set({ pinnedModelIds: next });
    const isZh = get().locale === 'zh-CN';
    notifyUpdated(isZh, pinned ? (isZh ? '已置顶模型' : 'Pinned model') : isZh ? '已取消置顶模型' : 'Unpinned model');
  },

  openSettings: (tab = 'general') => set({ settingsOpen: true, settingsTab: tab }),
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  setSettingsTab: (tab) => set({ settingsTab: tab }),
  t: (key) => translate(get().locale, key),
}));
