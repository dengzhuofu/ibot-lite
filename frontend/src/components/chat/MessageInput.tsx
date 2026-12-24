import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileStack,
  Globe,
  Paperclip,
  Plug,
  Plus,
  Search,
  Sparkles,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { FileTypeBadge, stripFileExtension } from '@/components/ui/FileTypeBadge';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

export interface AttachmentItem {
  id: string;
  filename: string;
  size_bytes: number;
}

interface MessageInputProps {
  isEmptyStage: boolean;
  prompt: string;
  setPrompt: (val: string) => void;
  streaming: boolean;
  onSubmit: () => void;
  onStop: () => void;
  attachments: AttachmentItem[];
  onUploadFiles: (files: FileList | null) => void;
  onRemoveAttachment: (id: string) => void;
  selectedKbIds: string[];
  onToggleKb: (id: string) => void;
  selectedSkillIds: string[];
  onToggleSkill: (id: string) => void;
  selectedToolIds: string[];
  onToggleTool: (id: string) => void;
  selectedMcpIds: string[];
  onToggleMcp: (id: string) => void;
  webSearch: boolean;
  onToggleWebSearch: () => void;
  webEngine: 'tavily' | 'searxng';
  onChangeWebEngine: (engine: 'tavily' | 'searxng') => void;
  isDraggingFiles?: boolean;
}

export function MessageInput({
  isEmptyStage,
  prompt,
  setPrompt,
  streaming,
  onSubmit,
  onStop,
  attachments,
  onUploadFiles,
  onRemoveAttachment,
  selectedKbIds,
  onToggleKb,
  selectedSkillIds,
  onToggleSkill,
  selectedToolIds,
  onToggleTool,
  selectedMcpIds,
  onToggleMcp,
  webSearch,
  onToggleWebSearch,
  webEngine,
  onChangeWebEngine,
  isDraggingFiles = false,
}: MessageInputProps) {
  const {
    models,
    modelGroups,
    selectedModelId,
    setSelectedModelId,
    knowledgeBases,
    skills,
    prompts,
    tools,
    mcpServers,
  } = useChatStore();
  const { temporaryChat, locale, theme, t } = useUiStore();
  const isZh = locale === 'zh-CN';

  const [inputMenuOpen, setInputMenuOpen] = useState(false);
  const [inputMenuTab, setInputMenuTab] = useState<'root' | 'context' | 'knowledge' | 'skills' | 'tools'>('root');
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [slashPickerOpen, setSlashPickerOpen] = useState(false);
  const [kbPickerOpen, setKbPickerOpen] = useState(false);
  const [atPickerOpen, setAtPickerOpen] = useState(false);
  const [mascotHovered, setMascotHovered] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const selectedModel = models.find((m) => m.id === selectedModelId);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
  }, [prompt]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (containerRef.current?.contains(e.target as Node)) return;
      setInputMenuOpen(false);
      setModelMenuOpen(false);
      setSlashPickerOpen(false);
      setKbPickerOpen(false);
      setAtPickerOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const filteredModels = models.filter(
    (m) =>
      !modelSearch.trim() ||
      m.name.toLowerCase().includes(modelSearch.toLowerCase()) ||
      m.id.toLowerCase().includes(modelSearch.toLowerCase())
  );

  const canSend = Boolean(prompt.trim() || attachments.length > 0);
  const showStop = streaming && !prompt.trim() && attachments.length === 0;

  return (
    <div
      ref={containerRef}
      className={isEmptyStage ? 'relative w-full' : 'relative mx-auto w-full max-w-[48rem] px-2 sm:px-4'}
    >
      {/* Floating / Slash Command Popover */}
      {slashPickerOpen && (
        <div className="absolute bottom-full left-2 z-40 mb-2 w-80 rounded-2xl bg-white p-1.5 shadow-[0_16px_40px_-8px_rgba(14,56,95,0.2)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:ring-white/[0.08]">
          <div className="px-2.5 py-1 text-[11px] text-gray-400">
            {t('chat.skills')} & {t('chat.prompts')} (/)
          </div>
          <div className="max-h-56 space-y-0.5 overflow-y-auto">
            {skills.map((sk) => {
              const active = selectedSkillIds.includes(sk.id);
              return (
                <button
                  key={sk.id}
                  type="button"
                  onClick={() => {
                    onToggleSkill(sk.id);
                    if (prompt === '/') setPrompt('');
                    setSlashPickerOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-normal">
                      /{sk.command} · {sk.name}
                    </div>
                    <div className="text-[10px] text-gray-400">{t('chat.skills')}</div>
                  </div>
                  {active && <Check className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />}
                </button>
              );
            })}
            {prompts.map((pr) => (
              <button
                key={pr.id}
                type="button"
                onClick={() => {
                  setPrompt(pr.content);
                  setSlashPickerOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              >
                <div className="min-w-0">
                  <div className="truncate font-normal">
                    /{pr.command} · {pr.title}
                  </div>
                  <div className="text-[10px] text-gray-400">{t('chat.prompts')}</div>
                </div>
              </button>
            ))}
            {skills.length === 0 && prompts.length === 0 && (
              <div className="px-3 py-3 text-xs text-gray-400">
                Create Skills or Prompts in Workspace
              </div>
            )}
          </div>
        </div>
      )}

      {/* Floating # Knowledge Popover */}
      {kbPickerOpen && (
        <div className="absolute bottom-full left-2 z-40 mb-2 w-72 rounded-2xl bg-white p-1.5 shadow-[0_16px_40px_-8px_rgba(14,56,95,0.2)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:ring-white/[0.08]">
          <div className="px-2.5 py-1 text-[11px] text-gray-400">{t('chat.knowledge')} (#)</div>
          <div className="max-h-52 overflow-y-auto">
            {knowledgeBases.length === 0 ? (
              <div className="px-3 py-3 text-xs text-gray-400">No knowledge bases yet</div>
            ) : (
              knowledgeBases.map((kb) => {
                const active = selectedKbIds.includes(kb.id);
                return (
                  <button
                    key={kb.id}
                    type="button"
                    onClick={() => {
                      onToggleKb(kb.id);
                      if (prompt.endsWith('#')) setPrompt(prompt.slice(0, -1));
                      setKbPickerOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  >
                    <span className="truncate">
                      {kb.name} <span className="text-[10px] text-gray-400">({kb.vector_db})</span>
                    </span>
                    {active && <Check className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Floating @ Agent Popover */}
      {atPickerOpen && (
        <div className="absolute bottom-full left-2 z-40 mb-2 w-72 rounded-2xl bg-white p-1.5 shadow-[0_16px_40px_-8px_rgba(14,56,95,0.2)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:ring-white/[0.08]">
          <div className="px-2.5 py-1 text-[11px] text-gray-400">{t('nav.agents')} (@)</div>
          <div className="max-h-52 overflow-y-auto">
            {models.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setSelectedModelId(m.id);
                  if (prompt.endsWith('@')) setPrompt(prompt.slice(0, -1));
                  setAtPickerOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              >
                <span className="truncate">{m.name}</span>
                {m.id === selectedModelId && (
                  <Check className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
        className="w-full"
      >
        <div
          id="message-input-container"
          className={`relative flex w-full flex-col rounded-[1.625rem] border px-2 pt-2.5 pb-1.5 transition-all ${
            isDraggingFiles
              ? 'border-[#3b82f6] bg-[#dbeafe]/65 ring-4 ring-[#3b82f6]/15 dark:border-[#60a5fa] dark:bg-[#1e3a5f]/50 dark:ring-[#60a5fa]/15'
              : temporaryChat
                ? 'border-dashed border-gray-300 bg-white dark:border-gray-700 dark:bg-gray-850'
                : 'border-black/[0.08] bg-white dark:border-white/[0.09] dark:bg-gray-850'
          }`}
        >
          {isDraggingFiles && (
            <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-[1.625rem] bg-[#dbeafe]/45 backdrop-blur-[1px] dark:bg-[#1e3a5f]/45">
              <div className="inline-flex items-center gap-2 rounded-full bg-white/85 px-3.5 py-1.5 text-[13px] font-medium text-gray-900 shadow-sm ring-1 ring-[#3b82f6]/25 dark:bg-gray-900/85 dark:text-white dark:ring-[#60a5fa]/30">
                <Upload className="size-4 text-[#2563eb] dark:text-[#60a5fa]" />
                <span>{isZh ? '松开上传到对话' : 'Drop to upload to chat'}</span>
              </div>
            </div>
          )}
          {/* Mascot ONLY shown once conversation has messages (!isEmptyStage), hidden in Retro Terminal mode */}
          {!isEmptyStage && theme !== 'retro-terminal' && (
            <img
              src={mascotHovered ? '/ibot-assistant-hover.gif' : '/ibot-assistant.png'}
              alt="iBot"
              draggable={false}
              className="ibot-input-mark"
              onMouseEnter={() => setMascotHovered(true)}
              onMouseLeave={() => setMascotHovered(false)}
            />
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => onUploadFiles(e.target.files)}
          />

          {/* Selected Attachments / KB / Skills / Tools chips */}
          {(attachments.length > 0 ||
            selectedKbIds.length > 0 ||
            selectedSkillIds.length > 0 ||
            selectedToolIds.length > 0 ||
            selectedMcpIds.length > 0) && (
            <div className="mb-1.5 flex flex-wrap gap-1.5 px-2">
              {attachments.map((f) => (
                <span
                  key={f.id}
                  title={f.filename}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-black/[0.045] py-1 pr-2 pl-1.5 text-xs text-gray-800 dark:bg-white/[0.08] dark:text-gray-100"
                >
                  <FileTypeBadge filename={f.filename} />
                  <span className="max-w-[160px] truncate font-medium">
                    {stripFileExtension(f.filename)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(f.id)}
                    className="ml-0.5 rounded p-0.5 text-gray-400 transition hover:bg-black/[0.06] hover:text-gray-700 dark:hover:bg-white/[0.1] dark:hover:text-white"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              {selectedKbIds.map((kbId) => {
                const kb = knowledgeBases.find((k) => k.id === kbId);
                return (
                  <span
                    key={kbId}
                    className="inline-flex items-center gap-1 rounded-full bg-[#0e385f]/[0.08] px-2.5 py-0.5 text-xs text-[#0e385f] dark:bg-[#2a689e]/25 dark:text-[#84bdf0]"
                  >
                    <BookOpen className="size-3" />
                    <span>#{kb?.name || kbId}</span>
                    <button type="button" onClick={() => onToggleKb(kbId)}>
                      <X className="size-3" />
                    </button>
                  </span>
                );
              })}
              {selectedSkillIds.map((skId) => {
                const sk = skills.find((s) => s.id === skId);
                return (
                  <span
                    key={skId}
                    className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs text-amber-800 dark:text-amber-300"
                  >
                    <Sparkles className="size-3" />
                    <span>/{sk?.command || skId}</span>
                    <button type="button" onClick={() => onToggleSkill(skId)}>
                      <X className="size-3" />
                    </button>
                  </span>
                );
              })}
              {selectedMcpIds.map((mcpId) => {
                const srv = mcpServers.find((m) => m.id === mcpId);
                return (
                  <span
                    key={mcpId}
                    className="inline-flex items-center gap-1 rounded-full bg-violet-500/12 px-2.5 py-0.5 text-xs text-violet-700 dark:bg-violet-400/15 dark:text-violet-300"
                  >
                    <Plug className="size-3" />
                    <span className="max-w-[140px] truncate">{srv?.name || mcpId}</span>
                    <button type="button" onClick={() => onToggleMcp(mcpId)}>
                      <X className="size-3" />
                    </button>
                  </span>
                );
              })}
              {selectedToolIds.map((toolId) => {
                const tl = tools.find((item) => item.id === toolId);
                return (
                  <span
                    key={toolId}
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-xs text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300"
                  >
                    <Wrench className="size-3" />
                    <span className="max-w-[140px] truncate">{tl?.name || toolId}</span>
                    <button type="button" onClick={() => onToggleTool(toolId)}>
                      <X className="size-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          {/* Textarea */}
          <textarea
            ref={textareaRef}
            rows={1}
            value={prompt}
            onChange={(e) => {
              const val = e.target.value;
              setPrompt(val);
              setSlashPickerOpen(val === '/');
              setKbPickerOpen(val.endsWith('#'));
              setAtPickerOpen(val.endsWith('@'));
            }}
            onPaste={(e) => {
              const files = e.clipboardData?.files;
              if (files && files.length > 0) {
                e.preventDefault();
                onUploadFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                onSubmit();
              }
            }}
            placeholder={t('chat.placeholder')}
            className="max-h-48 min-h-[2.25rem] w-full resize-none bg-transparent px-2.5 pt-1 pb-1 text-[0.9375rem] leading-6 text-gray-900 outline-none placeholder:text-gray-400 dark:text-gray-100 dark:placeholder:text-gray-500"
          />

          {/* Bottom Action Row: Clean '+' InputMenu | Divider | Active Chips | Spacer | ModelSelector + Send/Stop */}
          <div className="mt-1 flex items-center justify-between gap-2 px-0.5">
            <div className="flex min-w-0 items-center">
              {/* Circular + Button & InputMenu */}
              <div className="relative">
                <button
                  id="input-menu-button"
                  type="button"
                  onClick={() => {
                    setInputMenuTab('root');
                    setInputMenuOpen((v) => !v);
                    setModelMenuOpen(false);
                  }}
                  aria-label="More"
                  className="flex size-[1.875rem] shrink-0 items-center justify-center rounded-full bg-transparent text-gray-700 transition hover:bg-gray-100 dark:text-white dark:hover:bg-gray-800"
                >
                  <Plus className="size-4.5" strokeWidth={1.75} />
                </button>

                {inputMenuOpen && (
                  <div
                    className={`absolute left-0 z-50 w-68 rounded-2xl bg-white p-1.5 text-[0.8125rem] text-gray-800 shadow-[0_12px_36px_-8px_rgba(0,0,0,0.16)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08] ${
                      isEmptyStage ? 'top-full mt-2' : 'bottom-full mb-2'
                    }`}
                  >
                    {inputMenuTab === 'root' && (
                      <div className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setInputMenuOpen(false);
                            fileInputRef.current?.click();
                          }}
                          className="flex h-[1.85rem] w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                        >
                          <Paperclip className="size-3.5 shrink-0" />
                          <span>{t('chat.uploadFiles')}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setInputMenuTab('context')}
                          className="flex h-[1.85rem] w-full items-center justify-between rounded-xl px-2 text-left hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                        >
                          <span className="flex items-center gap-2">
                            <FileStack className="size-3.5 shrink-0" />
                            <span>{t('chat.addContext')}</span>
                          </span>
                          <ChevronRight className="size-3.5 text-gray-400" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setInputMenuTab('tools')}
                          className="flex h-[1.85rem] w-full items-center justify-between rounded-xl px-2 text-left hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                        >
                          <span className="flex items-center gap-2">
                            <Wrench className="size-3.5 shrink-0" />
                            <span>{isZh ? '工具 (工作空间)' : 'Workspace Tools'}</span>
                          </span>
                          <span className="flex items-center gap-1 text-gray-400">
                            {selectedToolIds.length + selectedMcpIds.length > 0 && (
                              <span className="rounded-full bg-[#0e385f]/10 px-1.5 text-[10px] text-[#0e385f] dark:bg-[#2a689e]/25 dark:text-[#84bdf0]">
                                {selectedToolIds.length + selectedMcpIds.length}
                              </span>
                            )}
                            <ChevronRight className="size-3.5" />
                          </span>
                        </button>

                        <div className="mx-1 my-1 h-px bg-gray-100 dark:bg-white/[0.08]" />

                        <div className="flex items-center justify-between rounded-xl px-2 py-1 hover:bg-gray-100/70 dark:hover:bg-white/[0.06]">
                          <button
                            type="button"
                            onClick={onToggleWebSearch}
                            className="flex flex-1 items-center gap-2 text-left"
                          >
                            <Globe className={`size-3.5 ${webSearch ? 'text-sky-500' : ''}`} />
                            <span>{t('chat.webSearch')}</span>
                          </button>
                          <div className="flex items-center gap-1">
                            {webSearch && (
                              <div className="inline-flex rounded-full bg-black/[0.05] p-0.5 text-[10px] dark:bg-white/[0.08]">
                                {(['tavily', 'searxng'] as const).map((eng) => (
                                  <button
                                    key={eng}
                                    type="button"
                                    onClick={() => onChangeWebEngine(eng)}
                                    className={`rounded-full px-1.5 py-0.5 capitalize transition ${
                                      webEngine === eng
                                        ? 'bg-white text-gray-900 shadow-xs dark:bg-gray-700 dark:text-white'
                                        : 'text-gray-500'
                                    }`}
                                  >
                                    {eng === 'tavily' ? 'Tavily' : 'SearXNG'}
                                  </button>
                                ))}
                              </div>
                            )}
                            <button
                              type="button"
                              role="switch"
                              aria-checked={webSearch}
                              onClick={onToggleWebSearch}
                              className={`relative inline-flex h-[18px] w-[32px] items-center rounded-full transition-colors ${
                                webSearch ? 'bg-[#0e385f] dark:bg-[#2a689e]' : 'bg-black/[0.14] dark:bg-white/[0.16]'
                              }`}
                            >
                              <span
                                className={`block size-3.5 rounded-full bg-white transition-transform ${
                                  webSearch ? 'translate-x-[16px]' : 'translate-x-[2px]'
                                }`}
                              />
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {inputMenuTab === 'context' && (
                      <div className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => setInputMenuTab('root')}
                          className="flex h-[1.85rem] w-full items-center gap-1.5 rounded-xl px-2 text-left text-gray-500 hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                        >
                          <ChevronLeft className="size-3.5" />
                          <span>{t('chat.addContext')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setInputMenuTab('knowledge')}
                          className="flex h-[1.85rem] w-full items-center justify-between rounded-xl px-2 text-left hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                        >
                          <span className="flex items-center gap-2">
                            <BookOpen className="size-3.5" />
                            <span>{t('chat.knowledge')}</span>
                          </span>
                          <ChevronRight className="size-3.5 text-gray-400" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setInputMenuTab('skills')}
                          className="flex h-[1.85rem] w-full items-center justify-between rounded-xl px-2 text-left hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                        >
                          <span className="flex items-center gap-2">
                            <Sparkles className="size-3.5" />
                            <span>
                              {t('chat.skills')} & {t('chat.prompts')}
                            </span>
                          </span>
                          <ChevronRight className="size-3.5 text-gray-400" />
                        </button>
                      </div>
                    )}

                    {inputMenuTab === 'knowledge' && (
                      <div className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => setInputMenuTab('context')}
                          className="flex h-[1.85rem] w-full items-center gap-1.5 rounded-xl px-2 text-left text-gray-500 hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                        >
                          <ChevronLeft className="size-3.5" />
                          <span>{t('chat.knowledge')}</span>
                        </button>
                        <div className="max-h-48 overflow-y-auto">
                          {knowledgeBases.length === 0 ? (
                            <div className="px-3 py-3 text-xs text-gray-400">No knowledge bases</div>
                          ) : (
                            knowledgeBases.map((kb) => {
                              const active = selectedKbIds.includes(kb.id);
                              return (
                                <button
                                  key={kb.id}
                                  type="button"
                                  onClick={() => onToggleKb(kb.id)}
                                  className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-left text-xs hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                                >
                                  <span className="truncate">{kb.name}</span>
                                  {active && <Check className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}

                    {inputMenuTab === 'skills' && (
                      <div className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => setInputMenuTab('context')}
                          className="flex h-[1.85rem] w-full items-center gap-1.5 rounded-xl px-2 text-left text-gray-500 hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                        >
                          <ChevronLeft className="size-3.5" />
                          <span>{t('chat.skills')}</span>
                        </button>
                        <div className="max-h-48 overflow-y-auto">
                          {skills.map((sk) => {
                            const active = selectedSkillIds.includes(sk.id);
                            return (
                              <button
                                key={sk.id}
                                type="button"
                                onClick={() => onToggleSkill(sk.id)}
                                className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-left text-xs hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                              >
                                <span className="truncate">
                                  /{sk.command} · {sk.name}
                                </span>
                                {active && <Check className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />}
                              </button>
                            );
                          })}
                          {prompts.map((pr) => (
                            <button
                              key={pr.id}
                              type="button"
                              onClick={() => {
                                setPrompt(pr.content);
                                setInputMenuOpen(false);
                              }}
                              className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-left text-xs hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                            >
                              <span className="truncate">
                                /{pr.command} · {pr.title}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {inputMenuTab === 'tools' && (
                      <div className="space-y-1">
                        <button
                          type="button"
                          onClick={() => setInputMenuTab('root')}
                          className="flex h-[1.85rem] w-full items-center gap-1.5 rounded-xl px-2 text-left text-gray-500 hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                        >
                          <ChevronLeft className="size-3.5" />
                          <span>{isZh ? '工作空间工具' : 'Workspace Tools'}</span>
                        </button>
                        <div className="max-h-56 space-y-1 overflow-y-auto">
                          {mcpServers.length === 0 && tools.length === 0 ? (
                            <div className="px-3 py-3 text-xs text-gray-400">
                              {isZh
                                ? '暂无可访问的工具，请在工作空间中配置'
                                : 'No accessible tools configured in Workspace'}
                            </div>
                          ) : (
                            <>
                              {mcpServers.length > 0 && (
                                <div>
                                  <div className="px-2 py-1 text-[10.5px] text-gray-400">
                                    {isZh ? 'MCP 服务' : 'MCP Servers'}
                                  </div>
                                  {mcpServers.map((srv) => {
                                    const active = selectedMcpIds.includes(srv.id);
                                    return (
                                      <button
                                        key={srv.id}
                                        type="button"
                                        onClick={() => onToggleMcp(srv.id)}
                                        className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left text-xs hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                                      >
                                        <span className="flex min-w-0 items-center gap-1.5">
                                          <Plug className="size-3 shrink-0 text-violet-500" />
                                          <span className="truncate">{srv.name}</span>
                                          <span className="shrink-0 text-[10px] text-gray-400">
                                            ({srv.cached_tools?.length || 0})
                                          </span>
                                        </span>
                                        {active && (
                                          <Check className="size-3.5 shrink-0 text-[#0e385f] dark:text-[#84bdf0]" />
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                              {tools.length > 0 && (
                                <div>
                                  <div className="px-2 py-1 text-[10.5px] text-gray-400">
                                    {isZh ? '自定义工具' : 'Custom Tools'}
                                  </div>
                                  {tools.map((tl) => {
                                    const active = selectedToolIds.includes(tl.id);
                                    return (
                                      <button
                                        key={tl.id}
                                        type="button"
                                        onClick={() => onToggleTool(tl.id)}
                                        className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left text-xs hover:bg-gray-100/70 dark:hover:bg-white/[0.06]"
                                      >
                                        <span className="flex min-w-0 items-center gap-1.5">
                                          <Wrench className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                          <span className="truncate">{tl.name}</span>
                                        </span>
                                        {active && (
                                          <Check className="size-3.5 shrink-0 text-[#0e385f] dark:text-[#84bdf0]" />
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Hairline divider */}
              <div
                aria-hidden="true"
                className="mx-1 h-4 w-px shrink-0 bg-gray-200/60 dark:bg-gray-800/60"
              />

              {/* Active-only compact indicator pills (matching MessageInput.svelte lines 2763-2896) */}
              <div className="flex items-center gap-1">
                {webSearch && (
                  <button
                    type="button"
                    onClick={onToggleWebSearch}
                    title={`${t('chat.webSearch')} (${webEngine === 'tavily' ? 'Tavily' : 'SearXNG'})`}
                    className="flex items-center gap-1 rounded-full bg-sky-50 px-2 py-1 text-xs text-sky-600 transition hover:bg-sky-100 dark:bg-sky-400/15 dark:text-sky-300"
                  >
                    <Globe className="size-3.5" strokeWidth={1.75} />
                    <span className="hidden text-[11px] sm:inline">
                      {webEngine === 'tavily' ? 'Tavily' : 'SearXNG'}
                    </span>
                  </button>
                )}
                {selectedKbIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setKbPickerOpen((v) => !v)}
                    className="flex items-center gap-1 rounded-full px-2 py-1 text-xs text-gray-600 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
                  >
                    <BookOpen className="size-3.5" strokeWidth={1.75} />
                    <span>{selectedKbIds.length}</span>
                  </button>
                )}
                {selectedSkillIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSlashPickerOpen((v) => !v)}
                    className="flex items-center gap-1 rounded-full px-2 py-1 text-xs text-gray-600 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
                  >
                    <Sparkles className="size-3.5" strokeWidth={1.75} />
                    <span>{selectedSkillIds.length}</span>
                  </button>
                )}
                {selectedToolIds.length + selectedMcpIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setInputMenuTab('tools');
                      setInputMenuOpen(true);
                    }}
                    title={isZh ? '已挂载工具' : 'Active Tools'}
                    className="flex items-center gap-1 rounded-full px-2 py-1 text-xs text-gray-600 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
                  >
                    <Wrench className="size-3.5" strokeWidth={1.75} />
                    <span>{selectedToolIds.length + selectedMcpIds.length}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Right: Inline ModelSelector + Brand Send / Stop Button */}
            <div className="flex shrink-0 items-center gap-1">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setModelMenuOpen((v) => !v);
                    setInputMenuOpen(false);
                  }}
                  className="flex max-w-[10rem] items-center gap-1.5 rounded-lg py-1 pr-1.5 pl-2 text-[0.8125rem] font-normal text-gray-600 transition-colors hover:bg-gray-100/70 hover:text-gray-800 sm:max-w-[13rem] dark:text-gray-300 dark:hover:bg-gray-800/60 dark:hover:text-gray-100"
                >
                  <span className="truncate">
                    {selectedModel?.name ||
                      (selectedModelId !== 'default' ? selectedModelId : t('chat.selectModel'))}
                  </span>
                  <ChevronDown className="size-3.5 shrink-0 opacity-60" />
                </button>

                {modelMenuOpen && (
                  <div className="absolute right-0 bottom-full z-50 mb-2 w-72 rounded-2xl bg-white p-1.5 text-gray-800 shadow-[0_16px_40px_-8px_rgba(14,56,95,0.2)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]">
                    <div className="mb-1 flex items-center gap-1.5 rounded-xl bg-black/[0.04] px-2.5 py-1.5 dark:bg-white/[0.06]">
                      <Search className="size-3.5 text-gray-400" />
                      <input
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder={t('chat.selectModel')}
                        className="w-full bg-transparent text-xs outline-none"
                      />
                    </div>
                    <div className="max-h-72 space-y-0.5 overflow-y-auto">
                      {filteredModels.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedModelId('default');
                            setModelMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] hover:bg-black/[0.04]"
                        >
                          <span>{t('chat.defaultModel')}</span>
                          {selectedModelId === 'default' && (
                            <Check className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />
                          )}
                        </button>
                      ) : (
                        filteredModels.map((m) => {
                          const grp = modelGroups.find((g) => g.id === m.group_id);
                          const isSel = m.id === selectedModelId;
                          return (
                            <div
                              key={m.id}
                              className={`group flex w-full items-center gap-1 rounded-xl px-2.5 py-1.5 text-left text-[13px] transition ${
                                isSel
                                  ? 'bg-black/[0.05] dark:bg-white/[0.08]'
                                  : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedModelId(m.id);
                                  setModelMenuOpen(false);
                                }}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="truncate font-normal">{m.name}</div>
                                <div className="truncate text-[10px] text-gray-400">
                                  {grp ? grp.name : m.id}
                                </div>
                              </button>
                              {isSel && (
                                <Check className="size-3.5 shrink-0 text-[#0e385f] dark:text-[#84bdf0]" />
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {showStop ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label={t('chat.stop')}
                  title={t('chat.stop')}
                  className="flex size-8 items-center justify-center rounded-full bg-[#F5B325] text-white transition hover:bg-[#D99C15]"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    className="ibot-stop-sparkle size-4.5"
                    aria-hidden="true"
                  >
                    <path d="M12 2.5C12.55 7.45 16.55 11.45 21.5 12C16.55 12.55 12.55 16.55 12 21.5C11.45 16.55 7.45 12.55 2.5 12C7.45 11.45 11.45 7.45 12 2.5Z" />
                  </svg>
                </button>
              ) : (
                <button
                  id="send-message-button"
                  type="submit"
                  disabled={!canSend || streaming}
                  aria-label={t('chat.send')}
                  title={t('chat.send')}
                  className={`flex size-8 items-center justify-center rounded-full transition ${
                    canSend && !streaming
                      ? 'text-[#124A7E] hover:text-[#0E3B66] dark:text-[#2a689e] dark:hover:text-[#3579b5]'
                      : 'text-gray-200 dark:text-gray-700'
                  }`}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" className="size-7">
                    <circle cx="12" cy="12" r="11" fill="currentColor" />
                    <path
                      d="M5.9 15.6 C5.3 16.7 6.4 17.8 7.5 17.2 L10.6 14.3 C11.4 13.55 12.6 13.55 13.4 14.3 L16.5 17.2 C17.6 17.8 18.7 16.7 18.1 15.6 L13.1 7.9 C12.6 7.1 11.4 7.1 10.9 7.9 Z"
                      fill="white"
                    />
                  </svg>
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="select-none pt-1.5 text-center text-xs text-gray-400 dark:text-gray-500">
          {t('chat.disclaimer')}
        </div>
      </form>
    </div>
  );
}
