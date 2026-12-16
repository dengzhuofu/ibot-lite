import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, type BannerItem, type GroupItem, type ModelItem } from '@/api/client';
import {
  PillSelect,
  PillSwitch,
  SecondaryPillButton,
  SettingRow,
  SettingSection,
} from '@/components/ui/SettingPrimitives';
import { InterfaceSettingsPanel } from '@/components/settings/personal/InterfaceSettingsPanel';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

export interface AdminSectionProps {
  section: Record<string, unknown>;
  onChange: (key: string, val: unknown, immediate?: boolean) => void;
  onSave?: () => Promise<void>;
  busy?: boolean;
}

const inputCls =
  'h-8 w-64 rounded-xl bg-black/[0.04] px-3 text-xs outline-none transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09]';
const smallNumCls =
  'h-8 w-28 rounded-xl bg-black/[0.04] px-3 text-xs outline-none transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09]';

/* ============================================================================
 * 1. Admin -> General (Feature flags, Banners, Default UI, I18n, Event Webhooks)
 * ========================================================================== */
interface EventWebhook {
  id: string;
  name: string;
  url: string;
  events: string;
  enabled: boolean;
}

export function AdminGeneralTab({ section, onChange }: AdminSectionProps) {
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';
  const [showDefaultUi, setShowDefaultUi] = useState(false);

  const banners = Array.isArray(section.banners) ? (section.banners as BannerItem[]) : [];
  const defaultUi = (
    section.default_interface_settings && typeof section.default_interface_settings === 'object'
      ? section.default_interface_settings
      : {}
  ) as Record<string, unknown>;
  const eventHooks = Array.isArray(section.event_webhooks)
    ? (section.event_webhooks as EventWebhook[])
    : [];
  const i18nOverrides = (
    section.i18n_overrides && typeof section.i18n_overrides === 'object'
      ? section.i18n_overrides
      : {}
  ) as Record<string, Record<string, string>>;

  const [i18nLocale, setI18nLocale] = useState<'zh-CN' | 'en-US'>(isZh ? 'zh-CN' : 'en-US');
  const [newI18nKey, setNewI18nKey] = useState('');
  const [newI18nVal, setNewI18nVal] = useState('');

  const featureFlags: { key: string; zh: string; en: string }[] = [
    { key: 'enable_channels', zh: '团队频道 (Channels)', en: 'Channels' },
    { key: 'enable_notes', zh: '笔记模块 (Notes)', en: 'Notes' },
    { key: 'enable_calendar', zh: '日程日历 (Calendar)', en: 'Calendar' },
    { key: 'enable_automations', zh: '定时自动化 (Automations)', en: 'Automations' },
    { key: 'enable_apps', zh: '业务应用门户 (APP)', en: 'Web Apps' },
    { key: 'enable_memories', zh: '对话记忆 (Memories)', en: 'Memories' },
    { key: 'enable_memory_system_context', zh: '自动注入记忆上下文', en: 'Inject Memories into System Context' },
    { key: 'enable_folders', zh: '对话文件夹 (Folders)', en: 'Folders' },
    { key: 'enable_message_rating', zh: '回复点赞/点踩评分', en: 'Message Rating' },
    { key: 'enable_chat_telemetry', zh: '对话性能与上下文统计栏 (TPS / 缓存 / 上下文)', en: 'Chat Telemetry Bar (TPS / Cache / Context)' },
    { key: 'enable_skill_lazy_loading', zh: '技能按需懒加载 (Skill Lazy Loading)', en: 'Skill Lazy Loading' },
    { key: 'enable_user_webhooks', zh: '允许个人 Webhook 通知', en: 'User Webhooks' },
    { key: 'enable_user_status', zh: '用户在线状态', en: 'User Status' },
    { key: 'enable_direct_connections', zh: '允许用户配置个人直连模型', en: 'Direct User Model Connections' },
    { key: 'enable_direct_integrations', zh: '允许用户配置个人外部工具服务', en: 'Direct User Tool Servers' },
  ];

  const localeEntries = Object.entries(i18nOverrides[i18nLocale] || {});

  return (
    <div className="space-y-5">
      <SettingSection
        title={isZh ? '全站功能开关' : 'Feature Flags'}
        description={isZh ? '实时控制全站可见模块与用户能力' : 'Enable or disable enterprise modules instance-wide'}
      >
        {featureFlags.map((f) => (
          <SettingRow key={f.key} label={isZh ? f.zh : f.en}>
            <PillSwitch
              checked={Boolean(section[f.key])}
              onChange={(v) => onChange(f.key, v)}
            />
          </SettingRow>
        ))}
        <SettingRow label="iBot URL" description={isZh ? '用于生成邮件链接与回调地址' : 'Public base URL for email links'}>
          <input
            value={String(section.webui_url || '')}
            onChange={(e) => onChange('webui_url', e.target.value)}
            placeholder="https://ibot.company.com"
            className={inputCls}
          />
        </SettingRow>
        <div className="space-y-1.5 px-4 py-3">
          <div className="text-[13px] text-gray-900 dark:text-gray-100">
            {isZh ? '回复水印 (Response Watermark)' : 'Response Watermark'}
          </div>
          <textarea
            rows={2}
            value={String(section.response_watermark || '')}
            onChange={(e) => onChange('response_watermark', e.target.value)}
            placeholder={isZh ? '留空表示不添加水印...' : 'Optional watermark text appended to responses...'}
            className="w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] p-2.5 text-xs outline-none"
          />
        </div>
      </SettingSection>

      {/* Banners */}
      <SettingSection
        title={isZh ? '顶部公告横幅 (Banners)' : 'Announcement Banners'}
        description={isZh ? '向全站用户展示维护通知或重要公告' : 'Display dismissible notices across the workspace'}
      >
        <div className="space-y-3 p-4">
          {banners.map((b, idx) => (
            <div
              key={b.id}
              className="space-y-2 rounded-xl border border-black/[0.06] p-3 dark:border-white/[0.08]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <PillSelect
                  value={b.type || 'info'}
                  onChange={(v) =>
                    onChange(
                      'banners',
                      banners.map((x, i) => (i === idx ? { ...x, type: v as BannerItem['type'] } : x)),
                      true
                    )
                  }
                  options={[
                    { value: 'info', label: 'Info' },
                    { value: 'success', label: 'Success' },
                    { value: 'warning', label: 'Warning' },
                    { value: 'error', label: 'Error' },
                  ]}
                />
                <PillSelect
                  value={b.locale || ''}
                  onChange={(v) =>
                    onChange(
                      'banners',
                      banners.map((x, i) => (i === idx ? { ...x, locale: v } : x)),
                      true
                    )
                  }
                  options={[
                    { value: '', label: isZh ? '全部语言' : 'All Locales' },
                    { value: 'zh-CN', label: '简体中文' },
                    { value: 'en-US', label: 'English' },
                  ]}
                />
                <label className="ml-auto flex items-center gap-1.5 text-xs text-gray-500">
                  <input
                    type="checkbox"
                    checked={b.dismissible !== false}
                    onChange={(e) =>
                      onChange(
                        'banners',
                        banners.map((x, i) =>
                          i === idx ? { ...x, dismissible: e.target.checked } : x
                        ),
                        true
                      )
                    }
                  />
                  <span>{isZh ? '可关闭' : 'Dismissible'}</span>
                </label>
                <button
                  type="button"
                  onClick={() => onChange('banners', banners.filter((_, i) => i !== idx), true)}
                  className="rounded-full p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
              <input
                value={b.content}
                onChange={(e) =>
                  onChange(
                    'banners',
                    banners.map((x, i) => (i === idx ? { ...x, content: e.target.value } : x))
                  )
                }
                placeholder={isZh ? '输入公告内容...' : 'Enter announcement text...'}
                className="h-8 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
            </div>
          ))}
          <SecondaryPillButton
            type="button"
            onClick={() =>
              onChange('banners', [
                ...banners,
                {
                  id: crypto.randomUUID(),
                  type: 'info',
                  content: '',
                  dismissible: true,
                  locale: '',
                  timestamp: Math.floor(Date.now() / 1000),
                },
              ])
            }
          >
            <Plus className="size-3.5" />
            <span>{isZh ? '添加公告横幅' : 'Add Banner'}</span>
          </SecondaryPillButton>
        </div>
      </SettingSection>

      {/* Default Interface Settings */}
      <SettingSection
        title={isZh ? '全站默认界面设置' : 'Default Interface Settings'}
        description={isZh ? '作为所有账号的默认界面配置，用户个人设置可覆盖' : 'System-wide UI defaults overridable by individual users'}
      >
        <button
          type="button"
          onClick={() => setShowDefaultUi((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-[13px] text-gray-700 hover:bg-black/[0.02] dark:text-gray-200"
        >
          <span>
            {isZh
              ? `已配置 ${Object.keys(defaultUi).length} 项默认界面规则`
              : `${Object.keys(defaultUi).length} default settings configured`}
          </span>
          {showDefaultUi ? <ChevronDown className="size-4 text-gray-400" /> : <ChevronRight className="size-4 text-gray-400" />}
        </button>
        {showDefaultUi && (
          <div className="p-4">
            <InterfaceSettingsPanel
              value={defaultUi}
              isZh={isZh}
              onChange={(patch) => onChange('default_interface_settings', { ...defaultUi, ...patch }, true)}
            />
          </div>
        )}
      </SettingSection>

      {/* UI Translation Overrides (I18nSettings) */}
      <SettingSection
        title={isZh ? '界面文案自定义覆盖 (I18n)' : 'UI Translation Overrides'}
        description={isZh ? '按语言覆盖界面关键术语或品牌文案' : 'Override specific UI translation keys per locale'}
      >
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <PillSelect
              value={i18nLocale}
              onChange={(v) => setI18nLocale(v as 'zh-CN' | 'en-US')}
              options={[
                { value: 'zh-CN', label: '简体中文 (zh-CN)' },
                { value: 'en-US', label: 'English (en-US)' },
              ]}
            />
            <input
              value={newI18nKey}
              onChange={(e) => setNewI18nKey(e.target.value)}
              placeholder="key (e.g. nav.newChat)"
              className="h-8 w-44 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
            />
            <input
              value={newI18nVal}
              onChange={(e) => setNewI18nVal(e.target.value)}
              placeholder={isZh ? '自定义文案' : 'Custom text'}
              className="h-8 flex-1 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
            />
            <SecondaryPillButton
              type="button"
              onClick={() => {
                if (!newI18nKey.trim()) return;
                const nextLocaleMap = {
                  ...(i18nOverrides[i18nLocale] || {}),
                  [newI18nKey.trim()]: newI18nVal,
                };
                onChange('i18n_overrides', { ...i18nOverrides, [i18nLocale]: nextLocaleMap }, true);
                setNewI18nKey('');
                setNewI18nVal('');
              }}
            >
              <Plus className="size-3.5" />
              <span>{isZh ? '添加' : 'Add'}</span>
            </SecondaryPillButton>
          </div>
          {localeEntries.map(([k, v]) => (
            <div key={k} className="flex items-center justify-between gap-2 text-xs">
              <code className="rounded bg-black/[0.04] px-2 py-0.5 dark:bg-white/[0.06]">{k}</code>
              <span className="flex-1 truncate text-gray-600 dark:text-gray-300">{v}</span>
              <button
                type="button"
                onClick={() => {
                  const copy = { ...(i18nOverrides[i18nLocale] || {}) };
                  delete copy[k];
                  onChange('i18n_overrides', { ...i18nOverrides, [i18nLocale]: copy }, true);
                }}
                className="rounded-full p-1 text-gray-400 hover:text-red-600"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
      </SettingSection>

      {/* System Event Webhooks */}
      <SettingSection
        title={isZh ? '系统事件 Webhook (Events)' : 'System Event Webhooks'}
        description={isZh ? '监听 user.*、auth.*、workspace.* 等企业审计事件并推送至外部系统' : 'Forward system and audit events to external webhooks'}
      >
        <div className="space-y-2.5 p-4">
          {eventHooks.map((h, idx) => (
            <div key={h.id} className="grid gap-2 sm:grid-cols-[120px_1fr_140px_auto] items-center">
              <input
                value={h.name}
                onChange={(e) =>
                  onChange(
                    'event_webhooks',
                    eventHooks.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x))
                  )
                }
                placeholder={isZh ? '名称' : 'Name'}
                className="h-8 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
              />
              <input
                value={h.url}
                onChange={(e) =>
                  onChange(
                    'event_webhooks',
                    eventHooks.map((x, i) => (i === idx ? { ...x, url: e.target.value } : x))
                  )
                }
                placeholder="https://audit.company.com/webhook"
                className="h-8 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
              />
              <input
                value={h.events}
                onChange={(e) =>
                  onChange(
                    'event_webhooks',
                    eventHooks.map((x, i) => (i === idx ? { ...x, events: e.target.value } : x))
                  )
                }
                placeholder="user.*,auth.*"
                className="h-8 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 font-mono text-xs outline-none"
              />
              <div className="flex items-center gap-1.5">
                <PillSwitch
                  checked={h.enabled}
                  onChange={(v) =>
                    onChange(
                      'event_webhooks',
                      eventHooks.map((x, i) => (i === idx ? { ...x, enabled: v } : x)),
                      true
                    )
                  }
                />
                <button
                  type="button"
                  onClick={() => onChange('event_webhooks', eventHooks.filter((_, i) => i !== idx))}
                  className="rounded-full p-1 text-gray-400 hover:text-red-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </div>
          ))}
          <SecondaryPillButton
            type="button"
            onClick={() =>
              onChange('event_webhooks', [
                ...eventHooks,
                { id: crypto.randomUUID(), name: '', url: '', events: '*', enabled: true },
              ])
            }
          >
            <Plus className="size-3.5" />
            <span>{isZh ? '添加事件 Webhook' : 'Add Event Webhook'}</span>
          </SecondaryPillButton>
        </div>
      </SettingSection>
    </div>
  );
}

/* ============================================================================
 * 2. Admin -> Authentication (Access, MFA Policy, Pending, OAuth/OIDC, LDAP)
 * ========================================================================== */
export function AdminAuthenticationTab({ section, onChange }: AdminSectionProps) {
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';
  const [groups, setGroups] = useState<GroupItem[]>([]);

  useEffect(() => {
    api.listGroups().then(setGroups).catch(() => {});
  }, []);

  return (
    <div className="space-y-5">
      <SettingSection title={isZh ? '用户访问与注册策略' : 'User Access'}>
        <SettingRow label={isZh ? '默认新用户角色' : 'Default User Role'}>
          <PillSelect
            value={String(section.default_user_role || 'pending')}
            onChange={(v) => onChange('default_user_role', v, true)}
            options={[
              { value: 'pending', label: isZh ? '待审批 (pending)' : 'Pending' },
              { value: 'user', label: isZh ? '普通用户 (user)' : 'User' },
            ]}
          />
        </SettingRow>
        <SettingRow label={isZh ? '默认加入用户组' : 'Default User Group'}>
          <PillSelect
            value={String(section.default_group_id || '')}
            onChange={(v) => onChange('default_group_id', v, true)}
            options={[
              { value: '', label: isZh ? '无' : 'None' },
              ...groups.map((g) => ({ value: g.id, label: g.name })),
            ]}
          />
        </SettingRow>
        <SettingRow label={isZh ? '启用账号密码登录表单' : 'Enable Login Form'}>
          <PillSwitch
            checked={section.enable_login_form !== false}
            onChange={(v) => onChange('enable_login_form', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '允许新用户自助注册' : 'Enable New Sign Ups'}>
          <PillSwitch
            checked={Boolean(section.enable_signup)}
            onChange={(v) => onChange('enable_signup', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '启用个人 API 密钥' : 'Enable API Keys'}>
          <PillSwitch
            checked={section.enable_api_keys !== false}
            onChange={(v) => onChange('enable_api_keys', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '限制 API Key 可访问端点' : 'API Key Endpoint Restrictions'}>
          <PillSwitch
            checked={Boolean(section.api_key_endpoint_restrictions)}
            onChange={(v) => onChange('api_key_endpoint_restrictions', v)}
          />
        </SettingRow>
        {Boolean(section.api_key_endpoint_restrictions) && (
          <SettingRow label={isZh ? '允许端点白名单' : 'Allowed Endpoints'}>
            <input
              value={String(section.api_key_allowed_endpoints || '')}
              onChange={(e) => onChange('api_key_allowed_endpoints', e.target.value)}
              placeholder="/api/v1/chats,/api/v1/models"
              className={inputCls}
            />
          </SettingRow>
        )}
      </SettingSection>

      <SettingSection title={isZh ? '双因素认证策略 (MFA)' : 'Multi-Factor Authentication'}>
        <SettingRow
          label={isZh ? '要求所有用户启用认证器 (MFA)' : 'Require Authenticator for All Users'}
        >
          <PillSwitch
            checked={Boolean(section.require_mfa)}
            onChange={(v) => onChange('require_mfa', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '允许 OAuth 登录免二次验证' : 'Allow OAuth Sign-In Without MFA'}>
          <PillSwitch
            checked={section.mfa_allow_oauth_bypass !== false}
            onChange={(v) => onChange('mfa_allow_oauth_bypass', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '允许受信 Header 登录免二次验证' : 'Allow Trusted-Header Without MFA'}>
          <PillSwitch
            checked={section.mfa_allow_header_bypass !== false}
            onChange={(v) => onChange('mfa_allow_header_bypass', v)}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title={isZh ? '待审批账号提示' : 'Pending Accounts'}>
        <SettingRow label={isZh ? '管理员联系邮箱' : 'Admin Contact Email'}>
          <input
            value={String(section.admin_contact_email || '')}
            onChange={(e) => onChange('admin_contact_email', e.target.value)}
            placeholder="it-support@company.com"
            className={inputCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '待审批提示标题' : 'Pending Overlay Title'}>
          <input
            value={String(section.pending_user_overlay_title || '')}
            onChange={(e) => onChange('pending_user_overlay_title', e.target.value)}
            placeholder={isZh ? '账号等待管理员审批' : 'Account Pending Approval'}
            className={inputCls}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title="OAuth / OIDC (Microsoft SSO)">
        <SettingRow label={isZh ? '启用 OAuth / Microsoft SSO 登录' : 'Enable OAuth / OIDC'}>
          <PillSwitch
            checked={Boolean(section.oauth_enabled)}
            onChange={(v) => onChange('oauth_enabled', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '允许 OAuth 首次登录自动建号' : 'Enable OAuth Signup'}>
          <PillSwitch
            checked={section.oauth_signup !== false}
            onChange={(v) => onChange('oauth_signup', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '按邮箱自动合并同名本地账号' : 'Merge Accounts by Email'}>
          <PillSwitch
            checked={section.oauth_merge_accounts_by_email !== false}
            onChange={(v) => onChange('oauth_merge_accounts_by_email', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '未登录自动跳转至 SSO' : 'Auto-Redirect to SSO'}>
          <PillSwitch
            checked={Boolean(section.oauth_auto_redirect)}
            onChange={(v) => onChange('oauth_auto_redirect', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '启用 OAuth 角色映射' : 'Enable OAuth Role Mapping'}>
          <PillSwitch
            checked={Boolean(section.oauth_role_mapping)}
            onChange={(v) => onChange('oauth_role_mapping', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '同步 OAuth 用户组 / 自动建组' : 'OAuth Group Sync / Creation'}>
          <div className="flex items-center gap-3">
            <PillSwitch
              checked={Boolean(section.oauth_group_management)}
              onChange={(v) => onChange('oauth_group_management', v)}
            />
            <PillSwitch
              checked={Boolean(section.oauth_group_creation)}
              onChange={(v) => onChange('oauth_group_creation', v)}
            />
          </div>
        </SettingRow>
        <SettingRow label={isZh ? '登录时同步姓名与头像' : 'Sync Name & Picture on Sign-In'}>
          <PillSwitch
            checked={section.oauth_update_name !== false}
            onChange={(v) => {
              onChange('oauth_update_name', v);
              onChange('oauth_update_picture', v);
            }}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title="LDAP / Active Directory">
        <SettingRow label={isZh ? '启用 LDAP 认证' : 'Enable LDAP'}>
          <PillSwitch
            checked={Boolean(section.ldap_enabled)}
            onChange={(v) => onChange('ldap_enabled', v)}
          />
        </SettingRow>
        {Boolean(section.ldap_enabled) && (
          <>
            <SettingRow label="LDAP Host">
              <input
                value={String(section.ldap_server_host || '')}
                onChange={(e) => onChange('ldap_server_host', e.target.value)}
                placeholder="ldap.company.internal"
                className={inputCls}
              />
            </SettingRow>
            <SettingRow label="LDAP Port">
              <input
                type="number"
                value={Number(section.ldap_server_port || 389)}
                onChange={(e) => onChange('ldap_server_port', Number(e.target.value))}
                className={smallNumCls}
              />
            </SettingRow>
            <SettingRow label="Bind DN">
              <input
                value={String(section.ldap_bind_dn || '')}
                onChange={(e) => onChange('ldap_bind_dn', e.target.value)}
                className={inputCls}
              />
            </SettingRow>
            <SettingRow label="Search Base">
              <input
                value={String(section.ldap_search_base || '')}
                onChange={(e) => onChange('ldap_search_base', e.target.value)}
                className={inputCls}
              />
            </SettingRow>
            <SettingRow label={isZh ? '启用 TLS / 校验服务器证书' : 'TLS / Validate Certificate'}>
              <div className="flex items-center gap-3">
                <PillSwitch
                  checked={section.ldap_use_tls !== false}
                  onChange={(v) => onChange('ldap_use_tls', v)}
                />
                <PillSwitch
                  checked={section.ldap_validate_cert !== false}
                  onChange={(v) => onChange('ldap_validate_cert', v)}
                />
              </div>
            </SettingRow>
          </>
        )}
      </SettingSection>
    </div>
  );
}

/* ============================================================================
 * 3. Admin -> Email (QQ / Gmail / Microsoft 365 Presets + Notifications)
 * ========================================================================== */
const EMAIL_PRESETS = [
  {
    id: 'microsoft',
    label: 'Microsoft 365',
    host: 'smtp.office365.com',
    port: 587,
    encryption: 'starttls',
    stepsZh: [
      '在 Microsoft 365 管理中心为发件账号启用 Authenticated SMTP',
      '若账号已开启 MFA，请前往安全信息页生成应用专用密码',
      '填入企业邮箱地址与应用密码后点击“发送测试邮件”验证',
    ],
    stepsEn: [
      'Enable Authenticated SMTP for the mailbox in Microsoft 365 Admin Center',
      'Create an App Password if MFA is enforced on the sender account',
      'Fill in email address & app password, then test delivery',
    ],
  },
  {
    id: 'qq',
    label: 'QQ 邮箱',
    host: 'smtp.qq.com',
    port: 465,
    encryption: 'ssl',
    stepsZh: [
      '登录 QQ 邮箱网页版 → 设置 → 账号 → 开启 POP3/SMTP 服务',
      '按提示验证后复制生成的 16 位授权码（非 QQ 登录密码）',
      '将授权码填入下方 SMTP 密码栏并保存',
    ],
    stepsEn: [
      'Open QQ Mail Settings -> Account -> Enable POP3/SMTP service',
      'Copy the 16-character authorization code (not your QQ password)',
      'Paste the authorization code into SMTP Password and save',
    ],
  },
  {
    id: 'gmail',
    label: 'Gmail',
    host: 'smtp.gmail.com',
    port: 465,
    encryption: 'ssl',
    stepsZh: [
      '在 Google 账号安全设置中开启两步验证 (2-Step Verification)',
      '进入“应用专用密码 (App Passwords)”生成 16 位专用密码',
      '使用 Gmail 地址 + 应用专用密码配置 SMTP',
    ],
    stepsEn: [
      'Enable 2-Step Verification in your Google Account security settings',
      'Generate a 16-character App Password for Mail',
      'Use your Gmail address and App Password below',
    ],
  },
];

export function AdminEmailTab({ section, onChange }: AdminSectionProps) {
  const { user } = useAuthStore();
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';
  const [testEmail, setTestEmail] = useState(user?.email || '');
  const [testing, setTesting] = useState(false);

  const currentHost = String(section.host || '').toLowerCase();
  const activePresetId =
    EMAIL_PRESETS.find((p) => p.host === currentHost)?.id || String(section.preset || 'custom');
  const activePreset = EMAIL_PRESETS.find((p) => p.id === activePresetId);

  return (
    <div className="space-y-5">
      <SettingSection
        title={isZh ? '邮件通知策略' : 'Email Notifications'}
        description={isZh ? '开启后用户可在个人设置“通知”页配置自己的邮件提醒' : 'Allows users to opt in to email notifications'}
      >
        <SettingRow label={isZh ? '启用全局邮件通知' : 'Enable Email Notifications'}>
          <PillSwitch
            checked={Boolean(section.enabled)}
            onChange={(v) => onChange('enabled', v)}
          />
        </SettingRow>
        <SettingRow
          label={isZh ? '最短耗时触发阈值 (秒)' : 'Min Run Duration (seconds)'}
          description={isZh ? '仅当对话生成耗时超过该秒数时才发邮件（0 表示不限）' : 'Only email when response takes longer than N seconds (0 = always)'}
        >
          <input
            type="number"
            min={0}
            value={Number(section.min_duration_seconds || 0)}
            onChange={(e) => onChange('min_duration_seconds', Number(e.target.value) || 0)}
            className={smallNumCls}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title="SMTP">
        <div className="space-y-2.5 px-4 py-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs text-gray-500">
              {isZh ? '快速预设：' : 'Presets:'}
            </span>
            {EMAIL_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onChange('preset', p.id);
                  onChange('host', p.host);
                  onChange('port', p.port);
                  onChange('encryption', p.encryption);
                  onChange('use_tls', p.encryption !== 'none');
                }}
                className={`h-7 rounded-full px-3 text-xs transition ${
                  activePresetId === p.id
                    ? 'bg-[#0e385f] text-white dark:bg-[#2a689e]'
                    : 'bg-black/[0.045] text-gray-600 hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-gray-300'
                }`}
              >
                {p.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onChange('preset', 'custom', true)}
              className={`h-7 rounded-full px-3 text-xs transition ${
                activePresetId === 'custom'
                  ? 'bg-[#0e385f] text-white dark:bg-[#2a689e]'
                  : 'bg-black/[0.045] text-gray-600 hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-gray-300'
              }`}
            >
              {isZh ? '自定义' : 'Custom'}
            </button>
          </div>
          {activePreset && (
            <div className="rounded-xl border border-black/[0.05] bg-gray-50/70 px-3 py-2 text-[11px] leading-relaxed text-gray-500 dark:border-white/[0.06] dark:bg-white/[0.02] dark:text-gray-400">
              <div className="mb-1 font-medium text-gray-700 dark:text-gray-300">
                {isZh ? '获取凭证步骤：' : 'How to obtain credentials:'}
              </div>
              <ol className="list-decimal space-y-0.5 pl-4">
                {(isZh ? activePreset.stepsZh : activePreset.stepsEn).map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            </div>
          )}
        </div>

        <SettingRow label="SMTP Host">
          <input
            value={String(section.host || '')}
            onChange={(e) => onChange('host', e.target.value)}
            placeholder="smtp.office365.com"
            className={inputCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '端口与加密方式' : 'Port & Encryption'}>
          <div className="flex items-center gap-2">
            <input
              type="number"
              value={Number(section.port || 587)}
              onChange={(e) => onChange('port', Number(e.target.value))}
              className="h-8 w-24 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
            <PillSelect
              value={String(section.encryption || 'starttls')}
              onChange={(v) => {
                onChange('encryption', v, false);
                onChange('use_tls', v !== 'none', true);
              }}
              options={[
                { value: 'starttls', label: 'STARTTLS' },
                { value: 'ssl', label: 'SSL / TLS' },
                { value: 'none', label: isZh ? '无加密' : 'None' },
              ]}
            />
          </div>
        </SettingRow>
        <SettingRow label={isZh ? 'SMTP 用户名' : 'SMTP Username'}>
          <input
            value={String(section.username || '')}
            onChange={(e) => onChange('username', e.target.value)}
            className={inputCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? 'SMTP 密码 / 授权码' : 'SMTP Password'}>
          <input
            type="password"
            value={String(section.password || '')}
            onChange={(e) => onChange('password', e.target.value)}
            className={inputCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '发件人邮箱' : 'From Email'}>
          <input
            value={String(section.from_email || '')}
            onChange={(e) => onChange('from_email', e.target.value)}
            placeholder="ibot@company.com"
            className={inputCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '发件人显示名 / 超时 (秒)' : 'From Name / Timeout (s)'}>
          <div className="flex items-center gap-2">
            <input
              value={String(section.from_name || 'iBot')}
              onChange={(e) => onChange('from_name', e.target.value)}
              className="h-8 w-40 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
            <input
              type="number"
              min={5}
              max={120}
              value={Number(section.timeout || 20)}
              onChange={(e) => onChange('timeout', Number(e.target.value) || 20)}
              className="h-8 w-20 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-xs outline-none"
            />
          </div>
        </SettingRow>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5">
          <div className="flex items-center gap-2">
            <input
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              placeholder={isZh ? '测试收件邮箱' : 'Test recipient email'}
              className="h-8 w-52 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
            <SecondaryPillButton
              type="button"
              disabled={testing}
              onClick={async () => {
                if (!testEmail.trim()) return;
                setTesting(true);
                try {
                  await api.testSmtp(testEmail.trim());
                  toast.success(isZh ? '测试邮件已发送' : 'Test email sent');
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : String(err));
                } finally {
                  setTesting(false);
                }
              }}
            >
              <Send className="size-3" />
              <span>{isZh ? '发送测试邮件' : 'Send Test'}</span>
            </SecondaryPillButton>
          </div>
        </div>
      </SettingSection>
    </div>
  );
}

/* ============================================================================
 * 4. Admin -> Interface & Tasks (Task Model, Compaction, Tool Policy, Prompts)
 * ========================================================================== */
export function AdminInterfaceTab({ section, onChange }: AdminSectionProps) {
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';
  const [models, setModels] = useState<ModelItem[]>([]);

  useEffect(() => {
    api.listModels(true).then(setModels).catch(() => {});
  }, []);

  const suggestions = Array.isArray(section.default_prompt_suggestions)
    ? (section.default_prompt_suggestions as { title: string[]; content: string }[])
    : [];
  const visibility = (
    section.visibility && typeof section.visibility === 'object' ? section.visibility : {}
  ) as Record<string, boolean>;

  return (
    <div className="space-y-5">
      <SettingSection
        title={isZh ? '后台任务模型' : 'Task Model'}
        description={isZh ? '用于自动生成对话标题、标签、追问与搜索查询词的轻量模型' : 'Model used for background title, tag, follow-up, and query generation'}
      >
        <SettingRow label={isZh ? '默认任务模型' : 'Task Model'}>
          <PillSelect
            value={String(section.task_model || '')}
            onChange={(v) => onChange('task_model', v, true)}
            options={[
              { value: '', label: isZh ? '跟随当前对话模型' : 'Use Active Chat Model' },
              ...models.map((m) => ({ value: m.id, label: m.name })),
            ]}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title={isZh ? '上下文压缩与工具策略' : 'Context Compaction & Tools'}>
        <SettingRow label={isZh ? '启用自动上下文压缩' : 'Enable Context Compaction'}>
          <PillSwitch
            checked={section.enable_context_compaction !== false}
            onChange={(v) => onChange('enable_context_compaction', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '压缩触发 Token 阈值' : 'Compaction Token Threshold'}>
          <input
            type="number"
            min={2000}
            value={Number(section.compaction_token_threshold || 24000)}
            onChange={(e) => onChange('compaction_token_threshold', Number(e.target.value) || 24000)}
            className={smallNumCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '显示工具调用状态标签' : 'Show Tool Call Labels'}>
          <PillSwitch
            checked={section.enable_tool_call_labels !== false}
            onChange={(v) => onChange('enable_tool_call_labels', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '工具调用审批确认 (Tool Permissions)' : 'Require Tool Call Approval'}>
          <PillSwitch
            checked={Boolean(section.enable_tool_permissions)}
            onChange={(v) => onChange('enable_tool_permissions', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '启用工具语义检索 (Tool Search)' : 'Enable Tool Search'}>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={5}
              value={Number(section.tool_search_threshold || 15)}
              onChange={(e) => onChange('tool_search_threshold', Number(e.target.value) || 15)}
              title="Threshold"
              className="h-8 w-16 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-center text-xs outline-none"
            />
            <PillSwitch
              checked={Boolean(section.enable_tool_search)}
              onChange={(v) => onChange('enable_tool_search', v)}
            />
          </div>
        </SettingRow>
      </SettingSection>

      <SettingSection title={isZh ? '自动生成与 Prompt 模板' : 'Auto-Generation & Templates'}>
        <SettingRow label={isZh ? '标题自动生成' : 'Title Generation'}>
          <PillSwitch
            checked={section.enable_title_generation !== false}
            onChange={(v) => onChange('enable_title_generation', v)}
          />
        </SettingRow>
        {section.enable_title_generation !== false && (
          <div className="px-4 py-2.5">
            <textarea
              rows={2}
              value={String(section.title_generation_prompt || '')}
              onChange={(e) => onChange('title_generation_prompt', e.target.value)}
              placeholder={isZh ? '自定义标题生成 Prompt（留空使用内置默认）' : 'Custom title generation prompt template...'}
              className="w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] p-2 text-xs outline-none"
            />
          </div>
        )}

        <SettingRow label={isZh ? '追问建议生成' : 'Follow-Up Generation'}>
          <PillSwitch
            checked={section.enable_follow_up_generation !== false}
            onChange={(v) => onChange('enable_follow_up_generation', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '对话标签生成' : 'Tags Generation'}>
          <PillSwitch
            checked={section.enable_tags_generation !== false}
            onChange={(v) => onChange('enable_tags_generation', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? 'RAG 检索词改写' : 'Retrieval Query Generation'}>
          <PillSwitch
            checked={section.enable_retrieval_query_generation !== false}
            onChange={(v) => onChange('enable_retrieval_query_generation', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '联网搜索词改写' : 'Web Search Query Generation'}>
          <PillSwitch
            checked={section.enable_search_query_generation !== false}
            onChange={(v) => onChange('enable_search_query_generation', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '输入自动补全生成' : 'Autocomplete Generation'}>
          <PillSwitch
            checked={Boolean(section.enable_autocomplete_generation)}
            onChange={(v) => onChange('enable_autocomplete_generation', v)}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection
        title={isZh ? '首页默认快捷提示词建议' : 'Default Prompt Suggestions'}
      >
        <div className="space-y-2.5 p-4">
          {suggestions.map((s, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input
                value={s.title?.[0] || ''}
                onChange={(e) =>
                  onChange(
                    'default_prompt_suggestions',
                    suggestions.map((x, i) =>
                      i === idx ? { ...x, title: [e.target.value, x.title?.[1] || ''] } : x
                    )
                  )
                }
                placeholder={isZh ? '卡片标题' : 'Card title'}
                className="h-8 w-40 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
              />
              <input
                value={s.content}
                onChange={(e) =>
                  onChange(
                    'default_prompt_suggestions',
                    suggestions.map((x, i) => (i === idx ? { ...x, content: e.target.value } : x))
                  )
                }
                placeholder={isZh ? '点击后填入的提示词内容' : 'Prompt text'}
                className="h-8 flex-1 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  onChange(
                    'default_prompt_suggestions',
                    suggestions.filter((_, i) => i !== idx)
                  )
                }
                className="rounded-full p-1 text-gray-400 hover:text-red-600"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
          <SecondaryPillButton
            type="button"
            onClick={() =>
              onChange('default_prompt_suggestions', [
                ...suggestions,
                { title: ['', ''], content: '' },
              ])
            }
          >
            <Plus className="size-3.5" />
            <span>{isZh ? '添加推荐提示词' : 'Add Suggestion'}</span>
          </SecondaryPillButton>
        </div>
      </SettingSection>

      <SettingSection title={isZh ? '界面控件可见性 (Visibility)' : 'UI Control Visibility'}>
        {[
          { key: 'settings.usage', zh: '显示个人用量统计标签页', en: 'Show Personal Usage Tab' },
          { key: 'settings.detect_artifacts', zh: '显示制品预览配置项', en: 'Show Artifacts Controls' },
          { key: 'settings.web_search', zh: '显示对话联网搜索按钮', en: 'Show Web Search Toggle' },
          { key: 'settings.temporary_chat', zh: '显示临时对话切换按钮', en: 'Show Temporary Chat Toggle' },
        ].map((item) => (
          <SettingRow key={item.key} label={isZh ? item.zh : item.en}>
            <PillSwitch
              checked={visibility[item.key] !== false}
              onChange={(v) => onChange('visibility', { ...visibility, [item.key]: v }, true)}
            />
          </SettingRow>
        ))}
      </SettingSection>
    </div>
  );
}
