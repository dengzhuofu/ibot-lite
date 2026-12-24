import { useEffect, useState } from 'react';
import { Eye, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { api, type AiTermsStats, type PublicConfig } from '@/api/client';
import { AiTermsModal } from '@/components/auth/AiTermsModal';
import { RichTextEditor } from '@/components/ui/RichTextEditor';
import {
  PillSwitch,
  PrimaryPillButton,
  SecondaryPillButton,
} from '@/components/ui/SettingPrimitives';
import { useAuthStore } from '@/stores/auth';

const DEFAULT_CONTENT_ZH = `### 1. 授权业务使用
iBot 是公司提供的企业级人工智能平台，用于支持日常办公与业务提效。请严格遵守公司规章制度及相关法律法规。

### 2. 数据安全与保密
未经明确授权，请勿上传、输入或分享公司高度机密数据、客户个人隐私信息、密码、访问密钥或未经批准的第三方专有资料。

### 3. 内容核验与责任归属
AI 生成内容仅供参考，可能存在偏差或遗漏。在用于业务决策、对外沟通或正式交付物之前，您仍需对输出结果进行人工核验与确认。

### 4. 知识产权与合规
请确保输入的提示词、上传的文件以及后续对生成结果的使用不侵犯第三方知识产权、隐私权或合同义务。

### 5. 审计日志与条款更新
为保障系统安全与合规治理，平台将按公司安全标准记录登录与操作审计日志。当使用须知更新发布新版本时，系统会在下次登录时提示重新确认。`;

const DEFAULT_CONTENT_EN = `### 1. Authorized Business Use
iBot is an enterprise AI platform provided to support daily work and productivity. Please use this service strictly in accordance with company policies and applicable laws.

### 2. Data Security & Confidentiality
Do not upload, input, or share highly confidential company data, customer personal data, passwords, access keys, or unapproved third-party proprietary information unless explicitly authorized.

### 3. Content Verification & Responsibility
AI-generated content is for reference only and may contain inaccuracies or omissions. You remain responsible for reviewing, verifying, and approving all outputs before using them in business decisions or external communications.

### 4. Intellectual Property & Compliance
Ensure that prompts, uploaded files, and downstream use of generated results do not infringe third-party intellectual property rights, privacy rights, or contractual obligations.

### 5. Audit Logging & Policy Updates
To maintain system security and compliance, iBot records login and usage audit logs in accordance with governance standards. When these terms are updated, you will be prompted to review and accept the new version on your next login.`;

export function AdminTermsTab({ isZh }: { isZh: boolean }) {
  const { config, refreshUser } = useAuthStore();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [editLang, setEditLang] = useState<'zh' | 'en'>(isZh ? 'zh' : 'en');
  const [showPreview, setShowPreview] = useState(false);
  const [stats, setStats] = useState<AiTermsStats | null>(null);

  const [terms, setTerms] = useState<PublicConfig['ai_terms']>(
    config?.ai_terms ?? {
      enabled: false,
      version: '1.0',
      title_zh: 'iBot 企业人工智能使用须知',
      title_en: 'iBot Enterprise AI Usage Terms',
      content_zh: DEFAULT_CONTENT_ZH,
      content_en: DEFAULT_CONTENT_EN,
      updated_at: null,
    }
  );

  const loadTerms = async () => {
    setLoading(true);
    try {
      const [tRes, sRes] = await Promise.all([
        api.getTerms(),
        api.getTermsStats().catch(() => null),
      ]);
      setTerms({
        ...tRes,
        content_zh: tRes.content_zh?.trim() ? tRes.content_zh : DEFAULT_CONTENT_ZH,
        content_en: tRes.content_en?.trim() ? tRes.content_en : DEFAULT_CONTENT_EN,
      });
      if (sRes) setStats(sRes);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTerms();
  }, []);

  const currentTitle = editLang === 'zh' ? terms.title_zh : terms.title_en;
  const currentContent = editLang === 'zh' ? terms.content_zh : terms.content_en;

  const setCurrentTitle = (val: string) => {
    setTerms((prev) =>
      editLang === 'zh' ? { ...prev, title_zh: val } : { ...prev, title_en: val }
    );
  };

  const setCurrentContent = (val: string) => {
    setTerms((prev) =>
      editLang === 'zh' ? { ...prev, content_zh: val } : { ...prev, content_en: val }
    );
  };

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    if (toggling) return;
    setToggling(true);
    setTerms((prev) => ({ ...prev, enabled: nextEnabled }));
    try {
      const updated = await api.toggleTermsEnabled(nextEnabled);
      setTerms((prev) => ({ ...prev, enabled: updated.enabled, updated_at: updated.updated_at }));
      await refreshUser();
      const sRes = await api.getTermsStats().catch(() => null);
      if (sRes) setStats(sRes);
      toast.success(
        updated.enabled
          ? isZh
            ? '已开启 AI 使用须知弹窗'
            : 'AI usage notice popup enabled'
          : isZh
            ? '已隐藏 AI 使用须知弹窗'
            : 'AI usage notice popup hidden'
      );
    } catch (err) {
      setTerms((prev) => ({ ...prev, enabled: !nextEnabled }));
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setToggling(false);
    }
  };

  const handleSave = async (bumpVersion: boolean) => {
    if (saving) return;
    if (!terms.content_zh.trim() && !terms.content_en.trim()) {
      toast.error(isZh ? 'AI 使用须知内容不能为空' : 'Notice content cannot be empty');
      return;
    }
    setSaving(true);
    try {
      const res = await api.updateTerms({ ...terms, bump_version: bumpVersion });
      setTerms(res);
      await refreshUser();
      const sRes = await api.getTermsStats().catch(() => null);
      if (sRes) setStats(sRes);
      if (bumpVersion) {
        toast.success(
          res.enabled
            ? isZh
              ? `已发布新版本 (v${res.version})，所有用户下次登录时将重新提示确认`
              : `Published v${res.version}. All users will be prompted on next login.`
            : isZh
              ? `已保存为新版本 (v${res.version})，开启弹窗后生效`
              : `Saved as v${res.version}. Will take effect once popup is enabled.`
        );
      } else {
        toast.success(isZh ? `已保存当前版本 (v${res.version})` : `Saved v${res.version}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const formatTs = (ts?: number | null) => {
    if (!ts) return '';
    try {
      const d = new Date(ts * 1000);
      const p = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    } catch {
      return '';
    }
  };

  const acceptPct =
    stats && stats.total_users > 0
      ? Math.round((stats.accepted_count / stats.total_users) * 100)
      : 0;

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-8">
      {/* Top Header & Live Compliance Metrics */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[19px] font-semibold tracking-tight text-gray-900 dark:text-white">
              {isZh ? 'AI 使用须知' : 'AI Usage Notice'}
            </h1>
            <span className="inline-flex items-center rounded-full bg-black/[0.045] px-2.5 py-0.5 font-mono text-[11px] font-medium text-gray-600 tabular-nums dark:bg-white/[0.08] dark:text-gray-300">
              v{terms.version}
            </span>
          </div>
          <p className="text-[12.5px] text-gray-500 dark:text-gray-400">
            {isZh
              ? '用户首次登录或发布新版本时强制展示，确认同意后方可进入系统。'
              : 'Shown to users on first sign-in and whenever a new version is published.'}
          </p>
        </div>

        {/* Quiet Inline Metrics */}
        <div className="flex flex-wrap items-center gap-4 text-xs text-gray-500 dark:text-gray-400">
          {stats && (
            <div className="flex items-center gap-2.5">
              <div className="flex flex-col items-end">
                <span className="text-[11px] text-gray-400 dark:text-gray-500">
                  {isZh ? '当前版本确认率' : 'Acceptance'}
                </span>
                <span className="font-medium text-gray-800 tabular-nums dark:text-gray-200">
                  {stats.accepted_count} / {stats.total_users} ({acceptPct}%)
                </span>
              </div>
              <div className="h-1.5 w-16 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.09]">
                <div
                  className="h-full rounded-full bg-[#0e385f] transition-all duration-300 dark:bg-[#5ca4e6]"
                  style={{ width: `${Math.min(100, Math.max(0, acceptPct))}%` }}
                />
              </div>
            </div>
          )}
          {terms.updated_at ? (
            <div className="flex flex-col items-end">
              <span className="text-[11px] text-gray-400 dark:text-gray-500">
                {isZh ? '最近更新' : 'Last updated'}
              </span>
              <span className="tabular-nums text-gray-700 dark:text-gray-300">
                {formatTs(terms.updated_at)}
              </span>
            </div>
          ) : null}
        </div>
      </div>

      {/* Visibility Toggle Bar */}
      <div className="flex items-center justify-between gap-4 rounded-2xl bg-[#f6f7f9] px-5 py-3.5 dark:bg-white/[0.04]">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`size-2 shrink-0 rounded-full transition-colors ${
              terms.enabled ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-gray-600'
            }`}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[13.5px] font-medium text-gray-900 dark:text-gray-100">
                {isZh ? '登录时展示使用须知弹窗' : 'Require acceptance popup on sign-in'}
              </span>
              <span
                className={`text-[11px] font-medium ${
                  terms.enabled
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-gray-400 dark:text-gray-500'
                }`}
              >
                {terms.enabled ? (isZh ? '已开启' : 'Active') : isZh ? '未开启' : 'Paused'}
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-gray-500 dark:text-gray-400">
              {terms.enabled
                ? isZh
                  ? '新用户及未同意当前版本的用户登录时将看到须知弹窗。'
                  : 'Users who have not accepted this version will be prompted upon login.'
                : isZh
                  ? '当前处于关闭状态，用户登录不会触发弹窗，开启后立即生效。'
                  : 'Popup is currently paused. Toggle on to enforce immediately.'}
            </p>
          </div>
        </div>

        <PillSwitch
          checked={terms.enabled}
          disabled={loading || toggling}
          ariaLabel="Enable AI Usage Notice Popup"
          onChange={(v) => void handleToggleEnabled(v)}
        />
      </div>

      {/* WYSIWYG Editorial Document Workspace */}
      <div className="space-y-0">
        {/* Language Switcher + Quick Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <div className="inline-flex items-center gap-1 rounded-full bg-black/[0.04] p-1 text-xs dark:bg-white/[0.06]">
            <button
              type="button"
              onClick={() => setEditLang('zh')}
              className={`rounded-full px-3.5 py-1 transition ${
                editLang === 'zh'
                  ? 'bg-white font-medium text-gray-900 shadow-2xs dark:bg-gray-800 dark:text-white'
                  : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
            >
              中文条款
            </button>
            <button
              type="button"
              onClick={() => setEditLang('en')}
              className={`rounded-full px-3.5 py-1 transition ${
                editLang === 'en'
                  ? 'bg-white font-medium text-gray-900 shadow-2xs dark:bg-gray-800 dark:text-white'
                  : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
            >
              English Terms
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading || saving}
              onClick={() => {
                if (editLang === 'zh') {
                  setTerms((p) => ({
                    ...p,
                    title_zh: p.title_zh || 'iBot 企业人工智能使用须知',
                    content_zh: DEFAULT_CONTENT_ZH,
                  }));
                } else {
                  setTerms((p) => ({
                    ...p,
                    title_en: p.title_en || 'iBot Enterprise AI Usage Terms',
                    content_en: DEFAULT_CONTENT_EN,
                  }));
                }
                toast.success(isZh ? '已载入企业默认模板' : 'Default compliance template loaded');
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs text-gray-500 transition hover:bg-black/[0.045] hover:text-gray-900 disabled:opacity-40 dark:text-gray-400 dark:hover:bg-white/[0.07] dark:hover:text-white"
            >
              <RotateCcw className="size-3.5" />
              <span>{isZh ? '恢复默认模板' : 'Default Template'}</span>
            </button>

            <button
              type="button"
              disabled={loading || saving}
              onClick={() => setShowPreview(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-black/[0.045] px-3.5 text-xs font-medium text-gray-700 transition hover:bg-black/[0.08] hover:text-gray-900 disabled:opacity-40 dark:bg-white/[0.07] dark:text-gray-200 dark:hover:bg-white/[0.12]"
            >
              <Eye className="size-3.5" />
              <span>{isZh ? '预览弹窗' : 'Preview'}</span>
            </button>
          </div>
        </div>

        {/* Document Title + Version Line */}
        <div className="flex flex-wrap items-center gap-4 border-t border-b border-black/[0.06] py-3.5 dark:border-white/[0.07]">
          <input
            type="text"
            disabled={loading || saving}
            value={currentTitle}
            onChange={(e) => setCurrentTitle(e.target.value)}
            placeholder={
              editLang === 'zh' ? '输入中文须知标题...' : 'Enter English notice title...'
            }
            className="min-w-[220px] flex-1 bg-transparent text-[17px] font-medium tracking-tight text-gray-900 outline-none placeholder:text-gray-300 dark:text-white dark:placeholder:text-gray-600"
          />

          <div className="flex items-center gap-2">
            <span className="text-[11px] text-gray-400 dark:text-gray-500">
              {isZh ? '版本号' : 'Version'}
            </span>
            <input
              type="text"
              disabled={loading || saving}
              value={terms.version}
              onChange={(e) => setTerms((p) => ({ ...p, version: e.target.value }))}
              className="h-7 w-20 rounded-lg bg-black/[0.04] px-2 text-center font-mono text-xs text-gray-800 tabular-nums outline-none transition focus:bg-black/[0.07] dark:bg-white/[0.07] dark:text-gray-100"
            />
          </div>
        </div>

        {/* Real-Time WYSIWYG Rich Text Editor */}
        {loading ? (
          <div className="py-24 text-center text-xs text-gray-400">
            {isZh ? '正在加载条款...' : 'Loading terms...'}
          </div>
        ) : (
          <RichTextEditor
            key={editLang}
            value={currentContent}
            onChange={setCurrentContent}
            disabled={saving}
            isZh={isZh}
            placeholder={
              editLang === 'zh'
                ? '在此直接输入或排版中文 AI 使用须知条款...'
                : 'Type and format English AI usage notice terms...'
            }
          />
        )}

        {/* Clean Footer Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.06] pt-4 dark:border-white/[0.07]">
          <p className="text-xs text-gray-400 dark:text-gray-500">
            {isZh
              ? '「保存并发布」会自动递进版本号，并在用户下次登录时提示重新确认。'
              : 'Save & Publish bumps the version and requires all users to re-accept.'}
          </p>
          <div className="flex items-center gap-2">
            <SecondaryPillButton
              type="button"
              disabled={loading || saving}
              onClick={() => void handleSave(false)}
            >
              {isZh ? '仅保存' : 'Save Draft'}
            </SecondaryPillButton>
            <PrimaryPillButton
              type="button"
              disabled={loading || saving}
              onClick={() => void handleSave(true)}
            >
              {saving
                ? isZh
                  ? '发布中...'
                  : 'Publishing...'
                : isZh
                  ? '保存并发布'
                  : 'Save & Publish'}
            </PrimaryPillButton>
          </div>
        </div>
      </div>

      {showPreview && (
        <AiTermsModal
          preview={true}
          previewTitle={currentTitle}
          previewContent={currentContent}
          previewVersion={terms.version}
          onClosePreview={() => setShowPreview(false)}
        />
      )}
    </div>
  );
}
