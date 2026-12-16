import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Loader2, Search, User as UserIcon, X } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { notifyUpdated } from '@/utils/notify';
import { InterfaceSettingsPanel } from '@/components/settings/personal/InterfaceSettingsPanel';
import { PersonalGeneralTab } from '@/components/settings/personal/PersonalGeneralTab';
import { PersonalAccountTab } from '@/components/settings/personal/PersonalAccountTab';
import { PersonalNotificationsTab } from '@/components/settings/personal/PersonalNotificationsTab';
import {
  PersonalArchivedChatsTab,
  PersonalDataControlsTab,
} from '@/components/settings/personal/PersonalDataAndArchiveTabs';
import {
  PersonalAboutTab,
  PersonalDirectConnectionsTab,
  PersonalPersonalizationTab,
  PersonalSessionsTab,
  PersonalShortcutsTab,
  PersonalUsageTab,
} from '@/components/settings/personal/PersonalExtraTabs';
import {
  AdminAuthenticationTab,
  AdminEmailTab,
  AdminGeneralTab,
  AdminInterfaceTab,
} from '@/components/settings/admin/AdminSystemTabs';
import {
  AdminConnectionsTab,
  AdminModelsTab,
  AdminSubagentsTab,
} from '@/components/settings/admin/AdminAiTabs';
import {
  AdminDatabaseTab,
  AdminDocumentsTab,
  AdminIntegrationsTab,
  AdminObservabilityTab,
  AdminWebSearchTab,
} from '@/components/settings/admin/AdminToolsDataTabs';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

interface TabItem {
  id: string;
  label: string;
  group: string;
  adminOnly?: boolean;
  keywords: string;
}

export function SettingsModal() {
  const { user, config, refreshUser } = useAuthStore();
  const {
    settingsOpen,
    setSettingsOpen,
    settingsTab,
    setSettingsTab,
    uiPrefs,
    updateUiPrefs,
    locale,
    t,
  } = useUiStore();

  const isAdmin = user?.role === 'admin';
  const isZh = locale === 'zh-CN';

  const [scope, setScope] = useState<'personal' | 'admin'>(
    settingsTab.startsWith('admin:') && isAdmin ? 'admin' : 'personal'
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sysSettings, setSysSettings] = useState<Record<string, Record<string, unknown>>>({});
  const [busy, setBusy] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');

  const latestSysRef = useRef<Record<string, Record<string, unknown>>>({});
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const savedHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    latestSysRef.current = sysSettings;
  }, [sysSettings]);

  useEffect(() => {
    setScope(settingsTab.startsWith('admin:') && isAdmin ? 'admin' : 'personal');
  }, [settingsTab, isAdmin]);

  const persistSectionNow = useCallback(
    async (section: string, overrideData?: Record<string, unknown>) => {
      if (timersRef.current[section]) {
        clearTimeout(timersRef.current[section]);
        delete timersRef.current[section];
      }
      const payload = overrideData ?? latestSysRef.current[section] ?? {};
      setBusy(true);
      setSaveStatus('saving');
      try {
        const updated = await api.updateSystemSetting(section, payload);
        latestSysRef.current = { ...latestSysRef.current, [section]: updated };
        setSysSettings((prev) => ({ ...prev, [section]: updated }));
        await refreshUser();
        setSaveStatus('saved');
        notifyUpdated(isZh, isZh ? '设置已更新' : 'Settings updated');
        if (savedHideTimerRef.current) clearTimeout(savedHideTimerRef.current);
        savedHideTimerRef.current = setTimeout(() => setSaveStatus('idle'), 2200);
      } catch (err) {
        setSaveStatus('idle');
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [refreshUser, isZh]
  );

  const flushPendingSaves = useCallback(() => {
    const pendingSections = Object.keys(timersRef.current);
    for (const sec of pendingSections) {
      void persistSectionNow(sec);
    }
  }, [persistSectionNow]);

  useEffect(() => {
    if (!settingsOpen) {
      flushPendingSaves();
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        flushPendingSaves();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen, setSettingsOpen, flushPendingSaves]);

  const loadSystemSettings = async () => {
    if (!isAdmin) return;
    try {
      const data = await api.getSystemSettings();
      latestSysRef.current = data;
      setSysSettings(data);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (settingsOpen && settingsTab.startsWith('admin:') && isAdmin) {
      void loadSystemSettings();
    }
  }, [settingsOpen, settingsTab, isAdmin]);

  const personalTabs: TabItem[] = useMemo(() => {
    const canInterface = isAdmin || user?.permissions?.settings?.interface !== false;
    const canMemories =
      config?.features?.memories !== false &&
      (isAdmin || user?.permissions?.features?.memories !== false);
    const canUsage = config?.ui?.visibility?.['settings.usage'] !== false;
    const canDirectConn = Boolean(config?.features?.direct_connections);
    const canDirectTools = Boolean(config?.features?.direct_integrations);

    const list: TabItem[] = [
      {
        id: 'general',
        label: isZh ? '通用' : 'General',
        group: '',
        keywords:
          'theme 主题 oled dark retro 字体 font language 语言 缩放 scale system prompt 系统提示词 temperature top_p max_tokens seed stop params 参数',
      },
      ...(canInterface
        ? [
            {
              id: 'interface',
              label: isZh ? '界面' : 'Interface',
              group: '',
              keywords:
                'bubble 气泡 widescreen 宽屏 contrast 对比度 background 背景 ctrl+enter 发送 copy 复制 code 代码块 markdown artifacts 制品 sandbox 沙箱 image compression 图片压缩 floating 浮动按钮',
            },
          ]
        : []),
      {
        id: 'notifications',
        label: isZh ? '通知' : 'Notifications',
        group: '',
        keywords:
          'notification 通知 desktop 桌面 sound 提示音 chime bell email 邮件 webhook 推送 away',
      },
      {
        id: 'shortcuts',
        label: isZh ? '快捷键' : 'Shortcuts',
        group: '',
        keywords: 'shortcut 快捷键 keyboard 键盘 ctrl keybind 绑定',
      },
      ...(canDirectConn
        ? [
            {
              id: 'connections',
              label: isZh ? '外部连接' : 'Connections',
              group: '',
              keywords: 'direct connection 直连模型 openai endpoint',
            },
          ]
        : []),
      ...(canDirectTools
        ? [
            {
              id: 'tools',
              label: isZh ? '外部工具' : 'External Tools',
              group: '',
              keywords: 'direct tool server mcp openapi 外部工具',
            },
          ]
        : []),
      ...(canMemories
        ? [
            {
              id: 'personalization',
              label: isZh ? '个性化' : 'Personalization',
              group: '',
              keywords: 'memory 记忆 personalization 个性化 clear 清空',
            },
          ]
        : []),
      {
        id: 'data_controls',
        label: isZh ? '数据控制' : 'Data Controls',
        group: isZh ? '数据' : 'Data',
        keywords:
          'import 导入 export 导出 chats 对话 shared 分享 archive 归档 delete 删除 files 文件管理',
      },
      ...(canUsage
        ? [
            {
              id: 'usage',
              label: isZh ? '使用统计' : 'Usage',
              group: isZh ? '数据' : 'Data',
              keywords: 'usage 用量 统计 token models 模型排行 tools 工具',
            },
          ]
        : []),
      {
        id: 'archived_chats',
        label: isZh ? '已归档对话' : 'Archived Chats',
        group: isZh ? '数据' : 'Data',
        keywords: 'archived 归档 unarchive 恢复 export 导出',
      },
      {
        id: 'sessions',
        label: isZh ? '设备与会话' : 'Sessions',
        group: isZh ? '数据' : 'Data',
        keywords: 'session 会话 device 设备 revoke 注销 ip',
      },
    ];
    return list;
  }, [isAdmin, isZh, user, config]);

  const adminTabs: TabItem[] = useMemo(
    () => [
      {
        id: 'admin:general',
        label: isZh ? '通用' : 'General',
        group: isZh ? '系统' : 'System',
        adminOnly: true,
        keywords:
          'features 功能开关 channels notes calendar apps memories watermark 水印 banners 横幅 公告 default interface 默认界面 i18n 翻译 events webhook',
      },
      {
        id: 'admin:authentication',
        label: isZh ? '认证与安全' : 'Authentication',
        group: isZh ? '系统' : 'System',
        adminOnly: true,
        keywords:
          'auth 认证 role 角色 signup 注册 login 登录 api key mfa 双因素 pending 待审批 oauth oidc microsoft sso ldap ad',
      },
      {
        id: 'admin:email',
        label: isZh ? '邮件通知' : 'Email',
        group: isZh ? '系统' : 'System',
        adminOnly: true,
        keywords:
          'email 邮件 smtp qq gmail microsoft 365 starttls ssl preset 预设 duration 耗时 test',
      },
      {
        id: 'admin:interface',
        label: isZh ? '界面与任务' : 'Interface',
        group: isZh ? '系统' : 'System',
        adminOnly: true,
        keywords:
          'task model 任务模型 compaction 压缩 tool permissions 权限 tool search title 标题 follow-up 追问 tags 标签 autocomplete 补全 prompt suggestions visibility 可见性',
      },
      {
        id: 'admin:connections',
        label: isZh ? '模型连接' : 'Connections',
        group: 'AI',
        adminOnly: true,
        keywords:
          'openai ollama vllm litellm azure base_url api_key prefix 白名单 whitelist verify 验证 sync 同步',
      },
      {
        id: 'admin:models',
        label: isZh ? '模型管理' : 'Models',
        group: 'AI',
        adminOnly: true,
        keywords:
          'models 模型 default 默认 pinned 置顶 reorder 排序 visibility 显示 隐藏 groups 分组 reset',
      },
      {
        id: 'admin:subagents',
        label: isZh ? '子代理' : 'Sub-Agents',
        group: 'AI',
        adminOnly: true,
        keywords: 'subagent 子代理 concurrent 并发 background 后台 iterations 循环 prompt',
      },
      {
        id: 'admin:integrations',
        label: isZh ? '外部集成' : 'Integrations',
        group: isZh ? '工具' : 'Tools',
        adminOnly: true,
        keywords: 'mcp external knowledge 外部知识库 dify ragflow sharepoint direct integrations',
      },
      {
        id: 'admin:documents',
        label: isZh ? '文档与 RAG' : 'Documents',
        group: isZh ? '工具' : 'Tools',
        adminOnly: true,
        keywords:
          'rag vector 向量 pgvector chroma milvus qdrant ocr pdf splitter 分块 chunk embedding rerank 重排 hybrid 混合检索 top_k template file limit reset',
      },
      {
        id: 'admin:web',
        label: isZh ? '联网搜索' : 'Web Search',
        group: isZh ? '工具' : 'Tools',
        adminOnly: true,
        keywords:
          'web search 联网搜索 tavily searxng domain 域名 loader 抓取 ssl proxy 代理',
      },
      {
        id: 'admin:db',
        label: isZh ? '数据库与配置' : 'Database',
        group: isZh ? '数据' : 'Data',
        adminOnly: true,
        keywords: 'database 数据库 config 配置 import 导入 export 导出 chats users 备份',
      },
      {
        id: 'admin:observability',
        label: isZh ? '可观测性' : 'Observability',
        group: isZh ? '数据' : 'Data',
        adminOnly: true,
        keywords: 'langfuse tracing 追踪 observability 可观测 token',
      },
    ],
    [isZh]
  );

  if (!settingsOpen) return null;

  const extraPersonalTabs: TabItem[] = [
    {
      id: 'account',
      label: isZh ? '账号' : 'Account',
      group: '',
      keywords:
        'account 账号 profile 头像 avatar name 姓名 bio 简介 password 密码 mfa totp api key jwt token variable 变量',
    },
    {
      id: 'about',
      label: isZh ? '关于' : 'About',
      group: '',
      keywords: 'about 关于 version 版本 ibot',
    },
  ];

  const q = searchQuery.trim().toLowerCase();
  const matchesQuery = (item: TabItem) =>
    item.label.toLowerCase().includes(q) || item.keywords.toLowerCase().includes(q);

  const visibleList = q
    ? [...personalTabs, ...extraPersonalTabs, ...(isAdmin ? adminTabs : [])].filter(matchesQuery)
    : scope === 'admin' && isAdmin
      ? adminTabs
      : personalTabs;

  const updateField = (section: string, key: string, val: unknown, immediate?: boolean) => {
    const nextSection = { ...(latestSysRef.current[section] || {}), [key]: val };
    latestSysRef.current = { ...latestSysRef.current, [section]: nextSection };
    setSysSettings((prev) => ({
      ...prev,
      [section]: nextSection,
    }));

    // Booleans (switches) and explicit immediate controls (selects, presets, list actions) save immediately;
    // text/number inputs debounce cleanly so typing never lags or loses changes.
    const shouldSaveNow = immediate === true || typeof val === 'boolean';
    if (shouldSaveNow) {
      void persistSectionNow(section, nextSection);
    } else {
      if (timersRef.current[section]) clearTimeout(timersRef.current[section]);
      setSaveStatus('saving');
      timersRef.current[section] = setTimeout(() => {
        void persistSectionNow(section);
      }, 650);
    }
  };

  const saveSection = async (section: string) => {
    await persistSectionNow(section);
  };

  const allTabMeta = [...personalTabs, ...extraPersonalTabs, ...adminTabs];
  const currentTitle = allTabMeta.find((x) => x.id === settingsTab)?.label || t('settings.title');

  const sectionProps = (sectionKey: string) => ({
    section: sysSettings[sectionKey] || {},
    onChange: (k: string, v: unknown, immediate?: boolean) =>
      updateField(sectionKey, k, v, immediate),
    onSave: () => saveSection(sectionKey),
    busy,
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-3 backdrop-blur-[2px] sm:p-8"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setSettingsOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex h-[min(660px,calc(100dvh-5rem))] max-h-[calc(100dvh-5rem)] w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-[20px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.18)] ring-1 ring-black/[0.06] md:flex-row sm:w-[min(1060px,calc(100vw-3rem))] dark:bg-[#1c1c1f] dark:ring-white/[0.08]"
      >
        {/* Left Navigation Column */}
        <nav
          id="settings-tabs-container"
          className="flex min-w-0 shrink-0 flex-col border-b border-black/[0.05] bg-[#f8f9fa] md:w-[210px] md:min-h-0 md:border-b-0 dark:border-white/[0.06] dark:bg-[#141416]"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-4 pb-1.5">
            <span className="text-[12px] font-normal text-gray-500 dark:text-gray-400">
              {scope === 'admin' && !q ? t('settings.admin') : t('settings.title')}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Search settings"
                onClick={() => {
                  setSearchOpen((v) => !v);
                  if (searchOpen) setSearchQuery('');
                }}
                className="flex size-6 items-center justify-center rounded-md text-gray-400 transition-colors hover:bg-black/[0.05] hover:text-gray-700 dark:text-gray-500 dark:hover:bg-white/[0.06] dark:hover:text-gray-200"
              >
                <Search className="size-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setSettingsOpen(false)}
                className="flex size-6 items-center justify-center rounded-md text-gray-400 hover:bg-black/[0.05] md:hidden"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>

          {(searchOpen || searchQuery) && (
            <div className="mx-2.5 mb-2 flex h-7 shrink-0 items-center rounded-lg bg-black/[0.045] px-2.5 dark:bg-white/[0.06]">
              <input
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isZh ? '搜索设置项 (如 SMTP/密码/OCR)...' : 'Search settings...'}
                className="w-full bg-transparent text-xs text-gray-800 outline-none placeholder:text-gray-400 dark:text-gray-200"
              />
            </div>
          )}

          <div className="scrollbar-none flex min-h-0 min-w-0 flex-1 gap-0.5 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-x-hidden md:overflow-y-auto">
            {visibleList.length === 0 ? (
              <div className="px-3 py-2 text-xs text-gray-400">
                {isZh ? '无匹配设置项' : 'No matches'}
              </div>
            ) : (
              visibleList.map((item, idx) => {
                const showGroup =
                  !q && Boolean(item.group) && (idx === 0 || visibleList[idx - 1].group !== item.group);
                const active = settingsTab === item.id;
                return (
                  <div key={item.id} className="contents">
                    {showGroup && (
                      <span
                        className={`hidden px-3 text-[11px] font-normal text-gray-400 md:block dark:text-gray-500 ${
                          idx === 0 ? 'mt-1 mb-1' : 'mt-3 mb-1'
                        }`}
                      >
                        {item.group}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        flushPendingSaves();
                        setSettingsTab(item.id);
                        if (q) setSearchQuery('');
                      }}
                      className={`flex h-8 shrink-0 items-center justify-between rounded-lg px-3 text-left text-[13px] font-normal transition-colors md:w-full ${
                        active
                          ? 'bg-black/[0.06] text-gray-900 dark:bg-white/[0.08] dark:text-white'
                          : 'text-gray-700 hover:bg-black/[0.035] hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/[0.04] dark:hover:text-white'
                      }`}
                    >
                      <span className="truncate">{item.label}</span>
                      {q && item.adminOnly && (
                        <span className="ml-1 shrink-0 rounded bg-[#0e385f]/10 px-1.5 py-0.2 text-[10px] text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]">
                          Admin
                        </span>
                      )}
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Sticky Bottom Controls: Admin <-> Personal Switcher + About + Profile Card */}
          <div className="hidden shrink-0 flex-col gap-1 px-2 pt-1 pb-3 md:flex">
            {isAdmin && !q && (
              <button
                type="button"
                onClick={() => {
                  if (scope === 'admin') {
                    setScope('personal');
                    setSettingsTab('general');
                  } else {
                    setScope('admin');
                    setSettingsTab('admin:general');
                  }
                }}
                className="flex h-8 w-full items-center justify-between rounded-lg bg-[#0e385f]/[0.09] px-3 text-[13px] font-medium text-[#0e385f] transition-colors hover:bg-[#0e385f]/[0.14] dark:bg-[#2a689e]/20 dark:text-[#84bdf0] dark:hover:bg-[#2a689e]/30"
              >
                <span className="truncate">
                  {scope === 'admin' ? t('settings.personalEntry') : t('settings.adminEntry')}
                </span>
                <ChevronRight
                  className={`size-3.5 shrink-0 transition-transform ${
                    scope === 'admin' ? 'rotate-180' : ''
                  }`}
                  strokeWidth={2}
                />
              </button>
            )}

            {scope === 'personal' && !q && (
              <button
                type="button"
                onClick={() => setSettingsTab('about')}
                className={`flex h-8 w-full items-center rounded-lg px-3 text-left text-[13px] font-normal transition-colors ${
                  settingsTab === 'about'
                    ? 'bg-black/[0.06] text-gray-900 dark:bg-white/[0.08] dark:text-white'
                    : 'text-gray-700 hover:bg-black/[0.035] dark:text-gray-300 dark:hover:bg-white/[0.04]'
                }`}
              >
                <span className="truncate">{t('settings.about')}</span>
              </button>
            )}

            {user && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSettingsTab('account');
                }}
                className={`mt-1 flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                  settingsTab === 'account'
                    ? 'bg-black/[0.06] dark:bg-white/[0.08]'
                    : 'hover:bg-black/[0.035] dark:hover:bg-white/[0.04]'
                }`}
              >
                {user.profile_image_url ? (
                  <img
                    src={user.profile_image_url}
                    alt={user.name}
                    className="size-7 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-gray-200/80 text-gray-500 dark:bg-gray-700 dark:text-gray-300">
                    <UserIcon className="size-3.5" strokeWidth={1.6} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-medium text-gray-800 dark:text-gray-100">
                    {user.name}
                  </div>
                  {user.email && (
                    <div className="truncate text-[11px] text-gray-500 dark:text-gray-400">
                      {user.email}
                    </div>
                  )}
                </div>
              </button>
            )}
          </div>
        </nav>

        {/* Right Content Pane */}
        <div
          data-settings-panel=""
          style={{
            ['--settings-content-max' as string]: settingsTab.startsWith('admin:') ? '780px' : '720px',
          }}
          className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-white pt-5 pb-4 md:pt-7 dark:bg-[#1c1c1f]"
        >
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            aria-label="Close"
            className="hidden size-7 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-black/[0.04] hover:text-gray-700 md:flex md:absolute md:top-5 md:right-5 dark:text-gray-500 dark:hover:bg-white/[0.06] dark:hover:text-gray-200"
          >
            <X className="size-4" strokeWidth={1.75} />
          </button>

          <div className="settings-padded flex-1 space-y-5 overflow-y-auto pb-4">
            <div className="flex items-center justify-between gap-3 pr-8">
              <h2 className="text-[20px] font-normal tracking-tight text-gray-900 dark:text-white">
                {currentTitle}
              </h2>
              {saveStatus !== 'idle' && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.04] px-2.5 py-1 text-[11px] text-gray-500 dark:bg-white/[0.06] dark:text-gray-300">
                  {saveStatus === 'saving' ? (
                    <>
                      <Loader2 className="size-3 animate-spin" />
                      <span>{isZh ? '保存中...' : 'Saving...'}</span>
                    </>
                  ) : (
                    <>
                      <Check className="size-3 text-emerald-500" />
                      <span>{isZh ? '已自动保存' : 'Saved'}</span>
                    </>
                  )}
                </span>
              )}
            </div>

            {/* PERSONAL TABS */}
            {settingsTab === 'general' && <PersonalGeneralTab />}
            {settingsTab === 'interface' && (
              <InterfaceSettingsPanel
                value={uiPrefs}
                isZh={isZh}
                onChange={(patch) => updateUiPrefs(patch, true)}
              />
            )}
            {settingsTab === 'notifications' && <PersonalNotificationsTab />}
            {settingsTab === 'shortcuts' && <PersonalShortcutsTab />}
            {settingsTab === 'connections' && <PersonalDirectConnectionsTab mode="models" />}
            {settingsTab === 'tools' && <PersonalDirectConnectionsTab mode="tools" />}
            {settingsTab === 'personalization' && <PersonalPersonalizationTab />}
            {settingsTab === 'data_controls' && <PersonalDataControlsTab />}
            {settingsTab === 'usage' && <PersonalUsageTab />}
            {settingsTab === 'archived_chats' && <PersonalArchivedChatsTab />}
            {settingsTab === 'sessions' && <PersonalSessionsTab />}
            {settingsTab === 'account' && <PersonalAccountTab />}
            {settingsTab === 'about' && <PersonalAboutTab />}

            {/* ADMIN TABS */}
            {settingsTab === 'admin:general' && isAdmin && (
              <AdminGeneralTab {...sectionProps('general_settings')} />
            )}
            {settingsTab === 'admin:authentication' && isAdmin && (
              <AdminAuthenticationTab {...sectionProps('auth_settings')} />
            )}
            {settingsTab === 'admin:email' && isAdmin && (
              <AdminEmailTab {...sectionProps('smtp_settings')} />
            )}
            {settingsTab === 'admin:interface' && isAdmin && (
              <AdminInterfaceTab {...sectionProps('interface_settings')} />
            )}
            {settingsTab === 'admin:connections' && isAdmin && <AdminConnectionsTab />}
            {settingsTab === 'admin:models' && isAdmin && (
              <AdminModelsTab {...sectionProps('models_defaults')} />
            )}
            {settingsTab === 'admin:subagents' && isAdmin && (
              <AdminSubagentsTab {...sectionProps('subagents_settings')} />
            )}
            {settingsTab === 'admin:integrations' && isAdmin && (
              <AdminIntegrationsTab {...sectionProps('integrations_settings')} />
            )}
            {settingsTab === 'admin:documents' && isAdmin && (
              <AdminDocumentsTab {...sectionProps('rag_settings')} />
            )}
            {settingsTab === 'admin:web' && isAdmin && (
              <AdminWebSearchTab {...sectionProps('web_search_settings')} />
            )}
            {settingsTab === 'admin:db' && isAdmin && (
              <AdminDatabaseTab
                onConfigImported={async () => {
                  await loadSystemSettings();
                  await refreshUser();
                }}
              />
            )}
            {settingsTab === 'admin:observability' && isAdmin && (
              <AdminObservabilityTab {...sectionProps('langfuse_settings')} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
