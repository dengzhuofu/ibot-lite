import { useEffect, useState } from 'react';
import { Loader2, Sliders, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, type ValvesSpec } from '@/api/client';
import { PillSwitch } from '@/components/ui/SettingPrimitives';
import { notifyUpdated } from '@/utils/notify';

interface ValvesModalProps {
  open: boolean;
  toolId: string | null;
  toolName?: string;
  isZh?: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

export function ValvesModal({
  open,
  toolId,
  toolName,
  isZh = true,
  onClose,
  onSaved,
}: ValvesModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [spec, setSpec] = useState<ValvesSpec | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [rawJsonMode, setRawJsonMode] = useState(false);
  const [rawJson, setRawJson] = useState('{}');

  useEffect(() => {
    if (!open || !toolId) return;
    setLoading(true);
    setSaveState('idle');
    api
      .getToolValvesSpec(toolId)
      .then((res) => {
        setSpec(res.spec);
        const initial: Record<string, unknown> = { ...(res.valves || {}) };
        if (res.spec?.properties) {
          for (const [k, prop] of Object.entries(res.spec.properties)) {
            if (initial[k] === undefined && prop.default !== undefined) {
              initial[k] = prop.default;
            }
          }
          setRawJsonMode(false);
        } else {
          setRawJsonMode(true);
        }
        setValues(initial);
        setRawJson(JSON.stringify(initial, null, 2));
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : 'Failed to load valves');
        onClose();
      })
      .finally(() => setLoading(false));
  }, [open, toolId]);

  if (!open || !toolId) return null;

  const persistValves = async (payload: Record<string, unknown>) => {
    setSaveState('saving');
    try {
      await api.updateToolValves(toolId, payload);
      setSaveState('saved');
      notifyUpdated(isZh, isZh ? 'Valves 参数已更新' : 'Valves updated');
      onSaved?.();
      window.setTimeout(() => {
        setSaveState((prev) => (prev === 'saved' ? 'idle' : prev));
      }, 1800);
    } catch (err) {
      setSaveState('idle');
      toast.error(err instanceof Error ? err.message : 'Save failed');
    }
  };

  const handleSaveRawJson = async () => {
    setSaving(true);
    try {
      const payload = JSON.parse(rawJson || '{}') as Record<string, unknown>;
      setValues(payload);
      await persistValves(payload);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid JSON');
    } finally {
      setSaving(false);
    }
  };

  const properties = spec?.properties ? Object.entries(spec.properties) : [];

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[480px] overflow-hidden rounded-[20px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.22)] ring-1 ring-black/[0.06] dark:bg-[#1c1c1f] dark:ring-white/[0.08]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-black/[0.06] px-5 py-3.5 dark:border-white/[0.07]">
          <div className="flex items-center gap-2">
            <Sliders className="size-4 text-[#0e385f] dark:text-[#84bdf0]" />
            <h3 className="text-[14px] font-semibold text-gray-900 dark:text-white">
              {isZh ? 'Valves 配置' : 'Valves'}
              {toolName ? ` · ${toolName}` : ''}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex size-7 items-center justify-center rounded-full text-gray-400 hover:bg-black/[0.05] hover:text-gray-700"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex items-center justify-center py-10 text-gray-400">
              <Loader2 className="size-5 animate-spin" />
            </div>
          ) : !rawJsonMode && properties.length > 0 ? (
            <div className="space-y-3.5">
              {properties.map(([key, prop]) => {
                const val = values[key];
                const label = prop.title || key;
                const type = prop.type || 'string';
                return (
                  <div key={key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-gray-700 dark:text-gray-200">
                        {label}
                      </label>
                      {type === 'boolean' && (
                        <PillSwitch
                          checked={Boolean(val)}
                          onChange={(checked) => {
                            const next = { ...values, [key]: checked };
                            setValues(next);
                            void persistValves(next);
                          }}
                        />
                      )}
                    </div>
                    {prop.description && (
                      <p className="text-[11px] text-gray-400">{prop.description}</p>
                    )}
                    {type === 'boolean' ? null : prop.enum && prop.enum.length > 0 ? (
                      <select
                        value={String(val ?? '')}
                        onChange={(e) => {
                          const next = { ...values, [key]: e.target.value };
                          setValues(next);
                          void persistValves(next);
                        }}
                        className="h-9 w-full rounded-xl border border-black/[0.08] bg-gray-50/70 px-3 text-xs text-gray-800 outline-none focus:border-[#0e385f]"
                      >
                        {prop.enum.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : type === 'integer' || type === 'number' ? (
                      <input
                        type="number"
                        step={type === 'integer' ? 1 : 'any'}
                        value={val === undefined || val === null ? '' : String(val)}
                        onChange={(e) =>
                          setValues((prev) => ({
                            ...prev,
                            [key]: e.target.value === '' ? null : Number(e.target.value),
                          }))
                        }
                        onBlur={() => void persistValves(values)}
                        className="h-9 w-full rounded-xl border border-black/[0.08] bg-gray-50/70 px-3 text-xs text-gray-800 outline-none focus:border-[#0e385f]"
                      />
                    ) : (
                      <input
                        type={/key|secret|token|password/i.test(key) ? 'password' : 'text'}
                        value={
                          Array.isArray(val) ? val.join(', ') : val === undefined || val === null ? '' : String(val)
                        }
                        onChange={(e) =>
                          setValues((prev) => ({
                            ...prev,
                            [key]:
                              type === 'array'
                                ? e.target.value
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean)
                                : e.target.value,
                          }))
                        }
                        onBlur={() => void persistValves(values)}
                        placeholder={prop.default !== undefined ? String(prop.default) : ''}
                        className="h-9 w-full rounded-xl border border-black/[0.08] bg-gray-50/70 px-3 text-xs text-gray-800 outline-none focus:border-[#0e385f]"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-gray-500">
                {isZh
                  ? '该工具未在代码中声明 Pydantic Valves 类，可直接以 JSON 键值对配置运行时参数：'
                  : 'No Valves schema found in Python code. Configure key-value JSON directly:'}
              </p>
              <textarea
                rows={8}
                value={rawJson}
                onChange={(e) => setRawJson(e.target.value)}
                className="w-full rounded-xl border border-black/[0.08] bg-gray-50/70 p-3 font-mono text-xs text-gray-800 outline-none focus:border-[#0e385f]"
              />
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-black/[0.06] px-5 py-3 dark:border-white/[0.07]">
          {properties.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                if (!rawJsonMode) setRawJson(JSON.stringify(values, null, 2));
                else {
                  try {
                    setValues(JSON.parse(rawJson || '{}'));
                  } catch {
                    toast.error('Invalid JSON');
                    return;
                  }
                }
                setRawJsonMode((v) => !v);
              }}
              className="text-[11.5px] text-gray-500 hover:text-gray-800"
            >
              {rawJsonMode ? (isZh ? '切回表单视图' : 'Form view') : 'JSON'}
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            {saveState !== 'idle' && (
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] ${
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
            )}
            {rawJsonMode ? (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-8 rounded-full px-3.5 text-xs font-medium text-gray-600 hover:bg-black/[0.05]"
                >
                  {isZh ? '取消' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={saving || loading}
                  onClick={handleSaveRawJson}
                  className="h-8 rounded-full bg-[#0e385f] px-4 text-xs font-medium text-white hover:bg-[#0a2c4b] disabled:opacity-50"
                >
                  {saving ? (isZh ? '保存中...' : 'Saving...') : isZh ? '保存 JSON' : 'Save JSON'}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="h-8 rounded-full bg-[#0e385f] px-4 text-xs font-medium text-white hover:bg-[#0a2c4b]"
              >
                {isZh ? '完成' : 'Done'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
