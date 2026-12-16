import { useEffect, useState } from 'react';
import { ChevronRight, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { notifyUpdated } from '@/utils/notify';
import {
  PillSelect,
  PillSwitch,
  SecondaryPillButton,
  SettingRow,
  SettingSection,
} from '@/components/ui/SettingPrimitives';
import { useAuthStore } from '@/stores/auth';
import { FONT_PRESETS, type ThemeMode, useUiStore } from '@/stores/ui';
import type { Locale } from '@/i18n';

interface CustomParamEntry {
  key: string;
  value: string;
}

export function PersonalGeneralTab() {
  const { user, refreshUser } = useAuthStore();
  const {
    theme,
    setTheme,
    locale,
    setLocale,
    textScale,
    setTextScale,
    fontFamily,
    setFontFamily,
    t,
  } = useUiStore();
  const isZh = locale === 'zh-CN';

  const isPresetFont = FONT_PRESETS.some((p) => p.id === fontFamily);
  const [fontOption, setFontOption] = useState(isPresetFont ? fontFamily : '__custom__');
  const [customFont, setCustomFont] = useState(isPresetFont ? '' : fontFamily);

  const savedSettings = (user?.settings || {}) as Record<string, unknown>;
  const savedParams = (
    savedSettings.params && typeof savedSettings.params === 'object' ? savedSettings.params : {}
  ) as Record<string, unknown>;

  const [systemPrompt, setSystemPrompt] = useState(
    typeof savedSettings.system === 'string' ? savedSettings.system : ''
  );
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [temperature, setTemperature] = useState<string>(
    savedParams.temperature != null ? String(savedParams.temperature) : ''
  );
  const [topP, setTopP] = useState<string>(savedParams.top_p != null ? String(savedParams.top_p) : '');
  const [maxTokens, setMaxTokens] = useState<string>(
    savedParams.max_tokens != null ? String(savedParams.max_tokens) : ''
  );
  const [seed, setSeed] = useState<string>(savedParams.seed != null ? String(savedParams.seed) : '');
  const [stopSeq, setStopSeq] = useState<string>(
    Array.isArray(savedParams.stop) ? savedParams.stop.join(',') : ''
  );
  const [freqPenalty, setFreqPenalty] = useState<string>(
    savedParams.frequency_penalty != null ? String(savedParams.frequency_penalty) : ''
  );
  const [presPenalty, setPresPenalty] = useState<string>(
    savedParams.presence_penalty != null ? String(savedParams.presence_penalty) : ''
  );
  const [compactThreshold, setCompactThreshold] = useState<string>(
    savedParams.compact_token_threshold != null ? String(savedParams.compact_token_threshold) : ''
  );
  const [functionCalling, setFunctionCalling] = useState<string>(
    typeof savedParams.function_calling === 'string' ? savedParams.function_calling : ''
  );
  const [reasoningEffort, setReasoningEffort] = useState<string>(
    typeof savedParams.reasoning_effort === 'string' ? savedParams.reasoning_effort : ''
  );
  const [streamResponse, setStreamResponse] = useState<boolean>(
    savedParams.stream_response !== false
  );
  const [customParams, setCustomParams] = useState<CustomParamEntry[]>(() => {
    const cp = savedParams.custom_params;
    if (cp && typeof cp === 'object' && !Array.isArray(cp)) {
      return Object.entries(cp as Record<string, unknown>).map(([k, v]) => ({
        key: k,
        value: typeof v === 'string' ? v : JSON.stringify(v),
      }));
    }
    return [];
  });
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

  useEffect(() => {
    const isP = FONT_PRESETS.some((p) => p.id === fontFamily);
    setFontOption(isP ? fontFamily : '__custom__');
    if (!isP) setCustomFont(fontFamily);
  }, [fontFamily]);

  const persistPromptAndParams = async (
    overrides?: Partial<{
      systemPrompt: string;
      streamResponse: boolean;
      functionCalling: string;
      reasoningEffort: string;
      customParams: CustomParamEntry[];
    }>
  ) => {
    const nextSystem = overrides?.systemPrompt ?? systemPrompt;
    const nextStream = overrides?.streamResponse ?? streamResponse;
    const nextFc = overrides?.functionCalling ?? functionCalling;
    const nextRe = overrides?.reasoningEffort ?? reasoningEffort;
    const nextCustom = overrides?.customParams ?? customParams;

    setSaveState('saving');
    try {
      const nextParams: Record<string, unknown> = {
        stream_response: nextStream,
      };
      const putNum = (k: string, raw: string) => {
        if (raw.trim() !== '' && !Number.isNaN(Number(raw))) nextParams[k] = Number(raw);
      };
      putNum('temperature', temperature);
      putNum('top_p', topP);
      putNum('max_tokens', maxTokens);
      putNum('seed', seed);
      putNum('frequency_penalty', freqPenalty);
      putNum('presence_penalty', presPenalty);
      putNum('compact_token_threshold', compactThreshold);
      if (stopSeq.trim()) {
        nextParams.stop = stopSeq
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }
      if (nextFc) nextParams.function_calling = nextFc;
      if (nextRe) nextParams.reasoning_effort = nextRe;

      const cpObj: Record<string, unknown> = {};
      for (const entry of nextCustom) {
        const k = entry.key.trim();
        if (!k) continue;
        try {
          cpObj[k] = JSON.parse(entry.value);
        } catch {
          cpObj[k] = entry.value;
        }
      }
      if (Object.keys(cpObj).length > 0) {
        nextParams.custom_params = cpObj;
      }

      await api.updateMe({
        settings: {
          theme,
          locale,
          textScale,
          fontFamily,
          system: nextSystem.trim() || null,
          params: nextParams,
        },
      });
      await refreshUser();
      setSaveState('saved');
      notifyUpdated(isZh, isZh ? '推理参数已更新' : 'Settings updated');
      window.setTimeout(() => {
        setSaveState((prev) => (prev === 'saved' ? 'idle' : prev));
      }, 1800);
    } catch (err) {
      setSaveState('idle');
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5">
      <SettingSection title={isZh ? '外观与语言' : 'Appearance & Language'}>
        <SettingRow label={t('settings.theme')} description={t('settings.themeDesc')}>
          <PillSelect
            value={theme}
            onChange={(v) => setTheme(v as ThemeMode, true)}
            options={[
              { value: 'system', label: isZh ? '跟随系统' : 'System' },
              { value: 'light', label: t('settings.themeLight') },
              { value: 'sidebar-navy', label: t('settings.themeNavy') },
              { value: 'dark', label: t('settings.themeDark') },
              { value: 'oled-dark', label: isZh ? 'OLED 纯黑' : 'OLED Dark' },
              { value: 'retro-terminal', label: t('settings.themeRetro') },
            ]}
          />
        </SettingRow>

        <SettingRow
          label={isZh ? '界面字体' : 'Font Family'}
          description={isZh ? '切换全局字体预设或输入本地系统字体名' : 'Choose a preset or enter a custom font stack'}
        >
          <PillSelect
            value={fontOption}
            onChange={(v) => {
              setFontOption(v);
              if (v !== '__custom__') {
                setCustomFont('');
                setFontFamily(v, true);
              }
            }}
            options={[
              ...FONT_PRESETS.map((p) => ({
                value: p.id,
                label: isZh ? p.labelZh : p.labelEn,
              })),
              { value: '__custom__', label: isZh ? '自定义字体...' : 'Custom...' },
            ]}
          />
        </SettingRow>

        {fontOption === '__custom__' && (
          <SettingRow
            label={isZh ? '自定义字体栈' : 'Custom Font Stack'}
            description={isZh ? '例如 "Source Han Sans SC", sans-serif' : 'e.g. "IBM Plex Sans", sans-serif'}
          >
            <div className="flex items-center gap-2">
              <input
                value={customFont}
                onChange={(e) => setCustomFont(e.target.value)}
                onBlur={() => setFontFamily(customFont.trim(), true)}
                placeholder="e.g. Inter, sans-serif"
                className="h-8 w-52 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
              <SecondaryPillButton type="button" onClick={() => setFontFamily(customFont.trim(), true)}>
                {isZh ? '应用' : 'Apply'}
              </SecondaryPillButton>
            </div>
          </SettingRow>
        )}

        <SettingRow label={t('settings.language')} description={t('settings.languageDesc')}>
          <PillSelect
            value={locale}
            onChange={(v) => setLocale(v as Locale, true)}
            options={[
              { value: 'zh-CN', label: 'Chinese (简体中文)' },
              { value: 'en-US', label: 'English (US)' },
            ]}
          />
        </SettingRow>

        <SettingRow label={t('settings.textScale')} description={t('settings.textScaleDesc')}>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={0.85}
              max={1.25}
              step={0.05}
              value={textScale}
              onChange={(e) => setTextScale(Number(e.target.value), true)}
              className="w-28 accent-[#0e385f] dark:accent-[#2a689e]"
            />
            <span className="w-10 text-right text-xs text-gray-500">
              {Math.round(textScale * 100)}%
            </span>
          </div>
        </SettingRow>
      </SettingSection>

      {/* Personal default System Prompt — borderless inside SettingSection matching old iBot General.svelte */}
      <SettingSection
        title={isZh ? '系统提示词' : 'System Prompt'}
        description={
          isZh
            ? '自动附加到您的所有新对话中（不会覆盖智能体专属设定）'
            : 'Applied as your default instruction across conversations'
        }
      >
        <textarea
          rows={3}
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
          onBlur={() => void persistPromptAndParams()}
          placeholder={
            isZh
              ? '在此输入系统提示词...'
              : 'Enter system prompt here...'
          }
          className="w-full resize-y border-0 bg-transparent px-4 py-3 text-[13px] text-gray-800 outline-none placeholder:text-gray-400 dark:text-gray-200 dark:placeholder:text-gray-500"
        />
      </SettingSection>

      {/* Collapsible Advanced Inference Parameters matching old iBot General.svelte */}
      <SettingSection title={isZh ? '高级参数' : 'Advanced Parameters'}>
        <SettingRow
          label={isZh ? '模型参数' : 'Model Parameters'}
          description={
            isZh
              ? '覆盖默认采样与输出行为（Temperature / Top-P / Max Tokens / 自定义参数）'
              : 'Override default sampling and output behavior'
          }
        >
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-normal text-gray-500 transition-colors hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
          >
            <span>{showAdvanced ? (isZh ? '隐藏' : 'Hide') : isZh ? '显示' : 'Show'}</span>
            <ChevronRight
              className={`size-3.5 transition-transform duration-150 ${showAdvanced ? 'rotate-90' : ''}`}
              strokeWidth={1.75}
            />
          </button>
        </SettingRow>

        {showAdvanced && (
          <div className="divide-y divide-black/[0.05] dark:divide-white/[0.05]">
            <SettingRow label={isZh ? '流式输出 (Stream)' : 'Stream Response'}>
              <PillSwitch
                checked={streamResponse}
                onChange={(v) => {
                  setStreamResponse(v);
                  void persistPromptAndParams({ streamResponse: v });
                }}
              />
            </SettingRow>
            <SettingRow label="Temperature" description="0.0 - 2.0">
              <input
                type="number"
                step="0.1"
                min="0"
                max="2"
                value={temperature}
                onChange={(e) => setTemperature(e.target.value)}
                onBlur={() => void persistPromptAndParams()}
                placeholder={isZh ? '默认' : 'Default'}
                className="h-8 w-28 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
            </SettingRow>
            <SettingRow label="Top P" description="0.0 - 1.0">
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={topP}
                onChange={(e) => setTopP(e.target.value)}
                onBlur={() => void persistPromptAndParams()}
                placeholder={isZh ? '默认' : 'Default'}
                className="h-8 w-28 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
            </SettingRow>
            <SettingRow label="Max Tokens">
              <input
                type="number"
                min="1"
                value={maxTokens}
                onChange={(e) => setMaxTokens(e.target.value)}
                onBlur={() => void persistPromptAndParams()}
                placeholder={isZh ? '默认' : 'Default'}
                className="h-8 w-28 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
            </SettingRow>
            <SettingRow label="Seed">
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                onBlur={() => void persistPromptAndParams()}
                placeholder={isZh ? '随机' : 'Random'}
                className="h-8 w-28 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
            </SettingRow>
            <SettingRow label="Stop Sequences" description={isZh ? '多个停止词用英文逗号分隔' : 'Comma-separated'}>
              <input
                value={stopSeq}
                onChange={(e) => setStopSeq(e.target.value)}
                onBlur={() => void persistPromptAndParams()}
                placeholder="e.g. END,###"
                className="h-8 w-44 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
            </SettingRow>
            <SettingRow label="Frequency / Presence Penalty">
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.1"
                  min="-2"
                  max="2"
                  value={freqPenalty}
                  onChange={(e) => setFreqPenalty(e.target.value)}
                  onBlur={() => void persistPromptAndParams()}
                  placeholder="Freq"
                  className="h-8 w-20 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-xs outline-none"
                />
                <input
                  type="number"
                  step="0.1"
                  min="-2"
                  max="2"
                  value={presPenalty}
                  onChange={(e) => setPresPenalty(e.target.value)}
                  onBlur={() => void persistPromptAndParams()}
                  placeholder="Pres"
                  className="h-8 w-20 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-xs outline-none"
                />
              </div>
            </SettingRow>
            <SettingRow
              label={isZh ? '上下文压缩阈值 (Tokens)' : 'Context Compaction Threshold'}
            >
              <input
                type="number"
                min="1000"
                value={compactThreshold}
                onChange={(e) => setCompactThreshold(e.target.value)}
                onBlur={() => void persistPromptAndParams()}
                placeholder={isZh ? '默认' : 'Default'}
                className="h-8 w-32 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
            </SettingRow>
            <SettingRow label={isZh ? '函数调用模式' : 'Function Calling'}>
              <PillSelect
                value={functionCalling}
                onChange={(v) => {
                  setFunctionCalling(v);
                  void persistPromptAndParams({ functionCalling: v });
                }}
                options={[
                  { value: '', label: isZh ? '默认' : 'Default' },
                  { value: 'native', label: 'Native' },
                ]}
              />
            </SettingRow>
            <SettingRow label={isZh ? '推理深度 (Reasoning Effort)' : 'Reasoning Effort'}>
              <PillSelect
                value={reasoningEffort}
                onChange={(v) => {
                  setReasoningEffort(v);
                  void persistPromptAndParams({ reasoningEffort: v });
                }}
                options={[
                  { value: '', label: isZh ? '默认' : 'Default' },
                  { value: 'low', label: 'Low' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'high', label: 'High' },
                ]}
              />
            </SettingRow>

            {/* Custom Key-Value Parameters */}
            <div className="space-y-2 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-gray-700 dark:text-gray-300">
                  {isZh ? '自定义透传参数 (Custom Params)' : 'Custom Parameters'}
                </span>
                <SecondaryPillButton
                  type="button"
                  onClick={() => setCustomParams((p) => [...p, { key: '', value: '' }])}
                >
                  <Plus className="size-3" />
                  <span>{isZh ? '添加参数' : 'Add'}</span>
                </SecondaryPillButton>
              </div>
              {customParams.map((item, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    value={item.key}
                    onChange={(e) =>
                      setCustomParams((p) =>
                        p.map((row, i) => (i === idx ? { ...row, key: e.target.value } : row))
                      )
                    }
                    onBlur={() => void persistPromptAndParams()}
                    placeholder="param_key"
                    className="h-8 w-40 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
                  />
                  <input
                    value={item.value}
                    onChange={(e) =>
                      setCustomParams((p) =>
                        p.map((row, i) => (i === idx ? { ...row, value: e.target.value } : row))
                      )
                    }
                    onBlur={() => void persistPromptAndParams()}
                    placeholder='JSON or string value'
                    className="h-8 flex-1 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = customParams.filter((_, i) => i !== idx);
                      setCustomParams(next);
                      void persistPromptAndParams({ customParams: next });
                    }}
                    className="rounded-full p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </SettingSection>

      {saveState !== 'idle' && (
        <div className="flex justify-end text-[11px]">
          <span
            className={`rounded-full px-2.5 py-0.5 ${
              saveState === 'saving'
                ? 'bg-black/[0.04] text-gray-500 dark:bg-white/[0.06] dark:text-gray-400'
                : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {saveState === 'saving'
              ? isZh
                ? '保存中...'
                : 'Saving...'
              : isZh
                ? '✓ 已自动保存'
                : '✓ Saved'}
          </span>
        </div>
      )}
    </div>
  );
}
