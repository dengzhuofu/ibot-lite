import { useRef, useState } from 'react';
import { Image as ImageIcon, Trash2 } from 'lucide-react';
import {
  PillSelect,
  PillSwitch,
  SecondaryPillButton,
  SettingRow,
  SettingSection,
} from '@/components/ui/SettingPrimitives';
import { DEFAULT_UI_PREFS } from '@/stores/ui';

type CategoryKey = 'ui' | 'chat' | 'input' | 'artifacts' | 'file';

const FLOATING_ACTION_OPTIONS = [
  { id: 'ask', zh: '追问', en: 'Ask' },
  { id: 'explain', zh: '解释', en: 'Explain' },
  { id: 'summarize', zh: '总结', en: 'Summarize' },
  { id: 'translate', zh: '翻译', en: 'Translate' },
];

export function InterfaceSettingsPanel({
  value,
  onChange,
  isZh,
}: {
  value: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
  isZh: boolean;
}) {
  const [category, setCategory] = useState<CategoryKey>('ui');
  const bgInputRef = useRef<HTMLInputElement | null>(null);
  const prefs = { ...DEFAULT_UI_PREFS, ...value };

  const bool = (k: string) => Boolean(prefs[k]);
  const str = (k: string, fb = '') => (typeof prefs[k] === 'string' ? (prefs[k] as string) : fb);

  const fabList = Array.isArray(prefs.floatingActionButtons)
    ? (prefs.floatingActionButtons as string[])
    : ['ask', 'explain', 'summarize'];

  const imgSize =
    prefs.imageCompressionSize && typeof prefs.imageCompressionSize === 'object'
      ? (prefs.imageCompressionSize as { width?: number; height?: number })
      : { width: 1920, height: 1920 };

  const categories: { id: CategoryKey; label: string }[] = [
    { id: 'ui', label: isZh ? '界面' : 'UI' },
    { id: 'chat', label: isZh ? '对话' : 'Chat' },
    { id: 'input', label: isZh ? '输入' : 'Input' },
    { id: 'artifacts', label: isZh ? '制品' : 'Artifacts' },
    { id: 'file', label: isZh ? '文件' : 'File' },
  ];

  const handleBgUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onChange({ backgroundImageUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-4">
      {/* Segmented category pill bar matching iBot commit 99bf365 */}
      <div className="inline-flex flex-wrap items-center gap-1 rounded-full bg-black/[0.045] p-1 dark:bg-white/[0.06]">
        {categories.map((c) => {
          const active = category === c.id;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`h-7 rounded-full px-3 text-xs transition-all ${
                active
                  ? 'bg-white font-medium text-gray-900 shadow-2xs ring-1 ring-black/[0.05] dark:bg-white/[0.12] dark:text-white dark:ring-white/[0.08]'
                  : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
            >
              {c.label}
            </button>
          );
        })}
      </div>

      {category === 'ui' && (
        <SettingSection title={isZh ? '界面显示' : 'UI Display'}>
          <SettingRow
            label={isZh ? '对话气泡样式' : 'Chat Bubble UI'}
            description={isZh ? '使用圆角气泡展示用户消息' : 'Display user messages in rounded bubbles'}
          >
            <PillSwitch checked={bool('chatBubble')} onChange={(v) => onChange({ chatBubble: v })} />
          </SettingRow>
          <SettingRow
            label={isZh ? '宽屏模式' : 'Widescreen Mode'}
            description={isZh ? '扩展对话区域最大宽度以展示更多表格与代码' : 'Expand chat container width for wide tables and code'}
          >
            <PillSwitch
              checked={bool('widescreenMode')}
              onChange={(v) => onChange({ widescreenMode: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '高对比度模式' : 'High Contrast Mode'}
            description={isZh ? '增强文字与边框对比度以提升可读性' : 'Increase text and border contrast for readability'}
          >
            <PillSwitch
              checked={bool('highContrastMode')}
              onChange={(v) => onChange({ highContrastMode: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '首页着陆模式' : 'Landing Page Mode'}
            description={isZh ? '打开应用时进入的默认视图' : 'Default layout shown when starting a new chat'}
          >
            <PillSelect
              value={str('landingPageMode', '')}
              onChange={(v) => onChange({ landingPageMode: v })}
              options={[
                { value: '', label: isZh ? '默认居中' : 'Default' },
                { value: 'chat', label: isZh ? '直接对话流' : 'Chat' },
              ]}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '文字排版方向' : 'Chat Direction'}
            description={isZh ? '自动识别或固定从左到右 / 从右到左' : 'Auto-detect or force LTR / RTL text direction'}
          >
            <PillSelect
              value={str('chatDirection', 'auto')}
              onChange={(v) => onChange({ chatDirection: v })}
              options={[
                { value: 'auto', label: isZh ? '自动' : 'Auto' },
                { value: 'LTR', label: 'LTR' },
                { value: 'RTL', label: 'RTL' },
              ]}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '消息显示用户名' : 'Display Username'}
            description={isZh ? '在用户消息气泡旁展示姓名而非“你”' : 'Show account name instead of "You" on messages'}
          >
            <PillSwitch
              checked={bool('showUsername')}
              onChange={(v) => onChange({ showUsername: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '标签页显示对话标题' : 'Show Chat Title in Tab'}
            description={isZh ? '将当前对话标题同步到浏览器标签页' : 'Sync active chat title to the browser tab'}
          >
            <PillSwitch
              checked={bool('showChatTitleInTab')}
              onChange={(v) => onChange({ showChatTitleInTab: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '侧边栏悬停预览' : 'Chat Hover Preview'}
            description={isZh ? '鼠标悬停在历史对话上时预览摘要' : 'Preview conversation snippet on sidebar hover'}
          >
            <PillSwitch
              checked={bool('chatHoverPreview')}
              onChange={(v) => onChange({ chatHoverPreview: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '对话背景图片' : 'Chat Background Image'}
            description={
              str('backgroundImageUrl')
                ? isZh
                  ? '已设置自定义背景图'
                  : 'Custom background active'
                : isZh
                  ? '为对话区域上传自定义背景图片'
                  : 'Upload a custom background image for chat'
            }
          >
            <div className="flex items-center gap-2">
              <input
                ref={bgInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleBgUpload(f);
                  e.target.value = '';
                }}
              />
              <SecondaryPillButton type="button" onClick={() => bgInputRef.current?.click()}>
                <ImageIcon className="size-3.5" />
                <span>{isZh ? '上传图片' : 'Upload'}</span>
              </SecondaryPillButton>
              {str('backgroundImageUrl') && (
                <button
                  type="button"
                  onClick={() => onChange({ backgroundImageUrl: '' })}
                  className="rounded-full p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                  title={isZh ? '清除背景' : 'Clear'}
                >
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </div>
          </SettingRow>
        </SettingSection>
      )}

      {category === 'chat' && (
        <SettingSection title={isZh ? '对话行为与渲染' : 'Chat Behavior & Rendering'}>
          <SettingRow
            label={isZh ? '默认开启临时对话' : 'Temporary Chat by Default'}
            description={isZh ? '新建对话默认不写入历史记录' : 'Start new chats in non-persistent temporary mode'}
          >
            <PillSwitch
              checked={bool('temporaryChatByDefault')}
              onChange={(v) => onChange({ temporaryChatByDefault: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '自动生成对话标题' : 'Title Auto-Generation'}
            description={isZh ? '首轮对话后自动提炼简短标题' : 'Automatically summarize a title after the first turn'}
          >
            <PillSwitch
              checked={bool('titleAutoGenerate')}
              onChange={(v) => onChange({ titleAutoGenerate: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '自动生成追问建议' : 'Follow-Up Suggestions'}
            description={isZh ? '回复完成后在底部推荐后续问题' : 'Suggest follow-up questions after assistant replies'}
          >
            <PillSwitch
              checked={bool('autoFollowUps')}
              onChange={(v) => onChange({ autoFollowUps: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '自动生成对话标签' : 'Chat Tags Auto-Generation'}
            description={isZh ? '根据内容自动归类对话标签' : 'Automatically tag conversations by topic'}
          >
            <PillSwitch checked={bool('autoTags')} onChange={(v) => onChange({ autoTags: v })} />
          </SettingRow>
          <SettingRow
            label={isZh ? '自动复制最新回复' : 'Auto-Copy Response to Clipboard'}
            description={isZh ? '模型生成结束后自动复制到剪贴板' : 'Copy completed assistant response automatically'}
          >
            <PillSwitch
              checked={bool('responseAutoCopy')}
              onChange={(v) => onChange({ responseAutoCopy: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '复制时保留富文本格式' : 'Copy Formatted Text'}
            description={isZh ? '复制到 Word/邮件时保留标题与表格样式' : 'Preserve rich text formatting when copying'}
          >
            <PillSwitch
              checked={bool('copyFormatted')}
              onChange={(v) => onChange({ copyFormatted: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '生成时自动滚动到底部' : 'Scroll on Response Generation'}
          >
            <PillSwitch
              checked={bool('scrollOnResponseGeneration')}
              onChange={(v) => onChange({ scrollOnResponseGeneration: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '切换分支时自动滚动' : 'Scroll on Branch Change'}
          >
            <PillSwitch
              checked={bool('scrollOnBranchChange')}
              onChange={(v) => onChange({ scrollOnBranchChange: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '流式输出淡入动画' : 'Fade Streaming Text'}
          >
            <PillSwitch
              checked={bool('chatFadeStreamingText')}
              onChange={(v) => onChange({ chatFadeStreamingText: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '默认折叠代码块' : 'Always Collapse Code Blocks'}
          >
            <PillSwitch
              checked={bool('collapseCodeBlocks')}
              onChange={(v) => onChange({ collapseCodeBlocks: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '默认展开思考过程与折叠块' : 'Always Expand Details / Thinking'}
          >
            <PillSwitch
              checked={bool('expandDetails')}
              onChange={(v) => onChange({ expandDetails: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '渲染用户消息中的 Markdown' : 'Render Markdown in User Messages'}
          >
            <PillSwitch
              checked={bool('renderMarkdownInUserMessages')}
              onChange={(v) => onChange({ renderMarkdownInUserMessages: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '启用消息发送队列' : 'Enable Message Queue'}
            description={isZh ? '允许在模型回复期间继续输入并排队发送' : 'Queue follow-up prompts while a response is streaming'}
          >
            <PillSwitch
              checked={bool('enableMessageQueue')}
              onChange={(v) => onChange({ enableMessageQueue: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '多模型回复以标签页展示' : 'Display Multi-Model Responses in Tabs'}
          >
            <PillSwitch
              checked={bool('displayMultiModelResponsesInTabs')}
              onChange={(v) => onChange({ displayMultiModelResponsesInTabs: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '导出美观排版 PDF' : 'Stylized PDF Export'}
          >
            <PillSwitch
              checked={bool('stylizedPdfExport')}
              onChange={(v) => onChange({ stylizedPdfExport: v })}
            />
          </SettingRow>
        </SettingSection>
      )}

      {category === 'input' && (
        <SettingSection title={isZh ? '输入与交互体验' : 'Input & Composer'}>
          <SettingRow
            label={isZh ? '按 Ctrl+Enter 发送消息' : 'Ctrl+Enter to Send'}
            description={isZh ? '开启后 Enter 键换行，Ctrl+Enter 发送' : 'Enter inserts newline, Ctrl+Enter submits'}
          >
            <PillSwitch
              checked={bool('ctrlEnterToSend')}
              onChange={(v) => onChange({ ctrlEnterToSend: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '富文本输入框' : 'Rich Text Input'}
            description={isZh ? '支持斜杠命令、知识库引用与格式粘贴' : 'Enable slash commands and rich pasting'}
          >
            <PillSwitch
              checked={bool('richTextInput')}
              onChange={(v) => onChange({ richTextInput: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '显示格式工具栏' : 'Show Formatting Toolbar'}
          >
            <PillSwitch
              checked={bool('showFormattingToolbar')}
              onChange={(v) => onChange({ showFormattingToolbar: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '超长粘贴自动转为文本附件' : 'Paste Large Text as File'}
            description={isZh ? '粘贴超长文本时自动转为 .txt 附件避免撑爆输入框' : 'Convert very large pasted snippets into a text attachment'}
          >
            <PillSwitch
              checked={bool('largeTextAsFile')}
              onChange={(v) => onChange({ largeTextAsFile: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '输入自动补全建议' : 'Prompt Autocomplete'}
          >
            <PillSwitch
              checked={bool('promptAutocomplete')}
              onChange={(v) => onChange({ promptAutocomplete: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '选中文本浮动操作按钮' : 'Floating Action Buttons'}
            description={isZh ? '划选回复文字时弹出快捷追问/解释/总结菜单' : 'Show quick actions when selecting text in responses'}
          >
            <PillSwitch
              checked={bool('showFloatingActionButtons')}
              onChange={(v) => onChange({ showFloatingActionButtons: v })}
            />
          </SettingRow>
          {bool('showFloatingActionButtons') && (
            <div className="flex flex-wrap items-center gap-2 px-4 py-3">
              <span className="text-xs text-gray-500">
                {isZh ? '启用快捷动作：' : 'Active actions:'}
              </span>
              {FLOATING_ACTION_OPTIONS.map((opt) => {
                const active = fabList.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      const next = active
                        ? fabList.filter((x) => x !== opt.id)
                        : [...fabList, opt.id];
                      onChange({ floatingActionButtons: next });
                    }}
                    className={`rounded-full px-2.5 py-1 text-xs transition ${
                      active
                        ? 'bg-[#0e385f] text-white dark:bg-[#2a689e]'
                        : 'bg-black/[0.05] text-gray-600 dark:bg-white/[0.08] dark:text-gray-300'
                    }`}
                  >
                    {isZh ? opt.zh : opt.en}
                  </button>
                );
              })}
            </div>
          )}
        </SettingSection>
      )}

      {category === 'artifacts' && (
        <SettingSection
          title={isZh ? '制品预览与沙箱安全' : 'Artifacts & Iframe Sandbox'}
          description={isZh ? '控制 HTML/SVG 制品渲染时的 iframe 权限策略' : 'Control iframe sandbox permissions for rendered artifacts'}
        >
          <SettingRow label={isZh ? '自动识别并预览制品 (Artifacts)' : 'Detect Artifacts'}>
            <PillSwitch
              checked={bool('detectArtifacts')}
              onChange={(v) => onChange({ detectArtifacts: v })}
            />
          </SettingRow>
          <SettingRow label={isZh ? '允许沙箱执行脚本 (allow-scripts)' : 'Allow Scripts in Sandbox'}>
            <PillSwitch
              checked={bool('iframeSandboxAllowScripts')}
              onChange={(v) => onChange({ iframeSandboxAllowScripts: v })}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '允许同源访问 (allow-same-origin)' : 'Allow Same-Origin in Sandbox'}
            description={isZh ? '仅在信任代码时开启，谨慎启用' : 'Enable only for trusted content'}
          >
            <PillSwitch
              checked={bool('iframeSandboxAllowSameOrigin')}
              onChange={(v) => onChange({ iframeSandboxAllowSameOrigin: v })}
            />
          </SettingRow>
          <SettingRow label={isZh ? '允许表单提交 (allow-forms)' : 'Allow Forms in Sandbox'}>
            <PillSwitch
              checked={bool('iframeSandboxAllowForms')}
              onChange={(v) => onChange({ iframeSandboxAllowForms: v })}
            />
          </SettingRow>
          <SettingRow label={isZh ? '允许文件下载 (allow-downloads)' : 'Allow Downloads in Sandbox'}>
            <PillSwitch
              checked={bool('iframeSandboxAllowDownloads')}
              onChange={(v) => onChange({ iframeSandboxAllowDownloads: v })}
            />
          </SettingRow>
        </SettingSection>
      )}

      {category === 'file' && (
        <SettingSection title={isZh ? '文件与图片上传' : 'Files & Image Uploads'}>
          <SettingRow
            label={isZh ? '默认上传上下文模式' : 'Default Upload Context'}
            description={isZh ? '决定对话上传文档时采用摘要检索还是全文注入' : 'Choose focused RAG retrieval or full-document context'}
          >
            <PillSelect
              value={str('defaultUploadContext', 'focused')}
              onChange={(v) => onChange({ defaultUploadContext: v })}
              options={[
                { value: 'focused', label: isZh ? '精准检索 (Focused)' : 'Focused (RAG)' },
                { value: 'full', label: isZh ? '全文模式 (Full)' : 'Full Context' },
              ]}
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '上传前自动压缩图片' : 'Compress Uploaded Images'}
            description={isZh ? '降低多模态对话中的图片体积与 Token 消耗' : 'Resize large images before sending to vision models'}
          >
            <PillSwitch
              checked={bool('imageCompression')}
              onChange={(v) => onChange({ imageCompression: v })}
            />
          </SettingRow>
          {bool('imageCompression') && (
            <SettingRow
              label={isZh ? '最大尺寸限制 (px)' : 'Max Dimensions (px)'}
              description={isZh ? '宽度 × 高度上限' : 'Max width × height'}
            >
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={256}
                  max={4096}
                  value={imgSize.width ?? 1920}
                  onChange={(e) =>
                    onChange({
                      imageCompressionSize: { ...imgSize, width: Number(e.target.value) || 1920 },
                    })
                  }
                  className="h-8 w-20 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-center text-xs outline-none"
                />
                <span className="text-xs text-gray-400">×</span>
                <input
                  type="number"
                  min={256}
                  max={4096}
                  value={imgSize.height ?? 1920}
                  onChange={(e) =>
                    onChange({
                      imageCompressionSize: { ...imgSize, height: Number(e.target.value) || 1920 },
                    })
                  }
                  className="h-8 w-20 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-center text-xs outline-none"
                />
              </div>
            </SettingRow>
          )}
          <SettingRow
            label={isZh ? '频道中启用图片压缩' : 'Compress Images in Channels'}
          >
            <PillSwitch
              checked={bool('imageCompressionInChannels')}
              onChange={(v) => onChange({ imageCompressionInChannels: v })}
            />
          </SettingRow>
        </SettingSection>
      )}
    </div>
  );
}
