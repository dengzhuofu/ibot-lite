import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  Eye,
  LayoutGrid,
  List,
  PenLine,
  Pin,
  Plus,
  Search,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, type NoteItem } from '@/api/client';
import { notifyUpdated } from '@/utils/notify';
import { MarkdownContent } from '@/components/chat/MarkdownContent';
import { PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

export function NotesPage() {
  const { user } = useAuthStore();
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';

  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [q, setQ] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');

  const [selectedNote, setSelectedNote] = useState<NoteItem | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [pinned, setPinned] = useState(false);
  const [preview, setPreview] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

  const saveTimerRef = useRef<number | null>(null);
  const savedBadgeTimerRef = useRef<number | null>(null);
  const draftRef = useRef<{ id: string; title: string; content: string; pinned: boolean } | null>(
    null
  );
  const dirtyRef = useRef(false);

  const load = async (query = q) => {
    const items = await api.listNotes(query).catch(() => [] as NoteItem[]);
    setNotes(items);
  };

  useEffect(() => {
    load(q);
  }, [q]);

  const persistNote = useCallback(
    async (snapshot?: { id: string; title: string; content: string; pinned: boolean }) => {
      const target = snapshot ?? draftRef.current;
      if (!target) return;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      dirtyRef.current = false;
      setSaveState('saving');
      try {
        const updated = await api.updateNote(target.id, {
          title: target.title,
          content: target.content,
          pinned: target.pinned,
        });
        setSelectedNote((cur) => (cur && cur.id === updated.id ? updated : cur));
        setNotes((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
        setSaveState('saved');
        notifyUpdated(isZh, isZh ? '笔记已自动保存' : 'Note saved');
        if (savedBadgeTimerRef.current) window.clearTimeout(savedBadgeTimerRef.current);
        savedBadgeTimerRef.current = window.setTimeout(() => {
          setSaveState((prev) => (prev === 'saved' ? 'idle' : prev));
        }, 1800);
      } catch (err) {
        setSaveState('idle');
        toast.error(err instanceof Error ? err.message : String(err));
      }
    },
    [isZh]
  );

  const scheduleAutoSave = useCallback(
    (next: { id: string; title: string; content: string; pinned: boolean }, immediate = false) => {
      draftRef.current = next;
      dirtyRef.current = true;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (immediate) {
        void persistNote(next);
        return;
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void persistNote(next);
      }, 650);
    },
    [persistNote]
  );

  const flushPendingSave = useCallback(async () => {
    if (dirtyRef.current && draftRef.current) {
      await persistNote(draftRef.current);
    }
  }, [persistNote]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (savedBadgeTimerRef.current) window.clearTimeout(savedBadgeTimerRef.current);
    };
  }, []);

  const openNote = (n: NoteItem) => {
    if (dirtyRef.current && draftRef.current) {
      void persistNote(draftRef.current);
    }
    setSelectedNote(n);
    setTitle(n.title);
    setContent(n.content);
    setPinned(n.pinned);
    draftRef.current = { id: n.id, title: n.title, content: n.content, pinned: n.pinned };
    dirtyRef.current = false;
    setSaveState('idle');
    setPreview(false);
  };

  const handleCreate = async () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const created = await api.createNote({ title: todayStr, content: '' });
    setNotes((prev) => [created, ...prev]);
    openNote(created);
  };

  const exportNote = (n: { title: string; content: string }) => {
    const blob = new Blob([`# ${n.title}\n\n${n.content}`], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(n.title || 'note').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (selectedNote) {
    return (
      <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-gray-900">
        <div className="flex shrink-0 items-center justify-between border-b border-black/[0.05] px-5 py-3 dark:border-white/[0.06]">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <button
              type="button"
              onClick={async () => {
                await flushPendingSave();
                setSelectedNote(null);
              }}
              className="flex size-8 shrink-0 items-center justify-center rounded-full text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-900 dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              <ArrowLeft className="size-4" />
            </button>
            <input
              value={title}
              onChange={(e) => {
                const nextTitle = e.target.value;
                setTitle(nextTitle);
                scheduleAutoSave({ id: selectedNote.id, title: nextTitle, content, pinned });
              }}
              className="min-w-0 flex-1 bg-transparent text-[17px] font-normal text-gray-900 outline-none dark:text-white"
            />
          </div>

          <div className="flex shrink-0 items-center gap-2">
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
            <SecondaryPillButton
              type="button"
              onClick={() => {
                const nextPinned = !pinned;
                setPinned(nextPinned);
                scheduleAutoSave(
                  { id: selectedNote.id, title, content, pinned: nextPinned },
                  true
                );
              }}
            >
              <Pin className={`size-3.5 ${pinned ? 'text-[#0e385f] dark:text-[#84bdf0]' : ''}`} />
              <span>{pinned ? (isZh ? '已置顶' : 'Pinned') : isZh ? '置顶' : 'Pin'}</span>
            </SecondaryPillButton>
            <SecondaryPillButton type="button" onClick={() => setPreview((v) => !v)}>
              {preview ? <PenLine className="size-3.5" /> : <Eye className="size-3.5" />}
              <span>{preview ? (isZh ? '编辑' : 'Edit') : isZh ? '预览' : 'Preview'}</span>
            </SecondaryPillButton>
            <SecondaryPillButton type="button" onClick={() => exportNote({ title, content })}>
              <Download className="size-3.5" />
            </SecondaryPillButton>
            <button
              type="button"
              onClick={async () => {
                if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
                dirtyRef.current = false;
                await api.deleteNote(selectedNote.id);
                setNotes((p) => p.filter((x) => x.id !== selectedNote.id));
                setSelectedNote(null);
              }}
              className="rounded-full p-2 text-gray-400 hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-3xl">
            {preview ? (
              <MarkdownContent content={content || '*Empty note*'} />
            ) : (
              <textarea
                value={content}
                onChange={(e) => {
                  const nextContent = e.target.value;
                  setContent(nextContent);
                  scheduleAutoSave({ id: selectedNote.id, title, content: nextContent, pinned });
                }}
                placeholder={isZh ? '使用 Markdown 开始记录（自动保存）...' : 'Start writing in Markdown (auto-saves)...'}
                className="min-h-[65vh] w-full resize-none bg-transparent text-[0.9375rem] leading-relaxed text-gray-800 outline-none dark:text-gray-200"
              />
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-gray-900">
      {/* Header matching 12_notes.png */}
      <div className="flex shrink-0 items-center justify-between px-5 pt-3.5 pb-1.5">
        <div className="flex items-center gap-2">
          <h1 className="text-[14px] font-normal text-gray-900 dark:text-white">
            {isZh ? '笔记' : 'Notes'}
          </h1>
          <span className="text-sm text-gray-400">{notes.length}</span>
        </div>
        <PrimaryPillButton type="button" onClick={handleCreate} className="!h-9 !px-4">
          <Plus className="size-3.5" />
          <span>{isZh ? '创建' : 'Create'}</span>
        </PrimaryPillButton>
      </div>

      {/* Borderless inline search + view toggle matching 12_notes.png */}
      <div className="flex shrink-0 items-center justify-between gap-3 px-5 py-1.5">
        <div className="flex flex-1 items-center gap-2 text-gray-400">
          <Search className="size-3.5 shrink-0" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={isZh ? '搜索笔记' : 'Search notes'}
            className="w-full max-w-sm bg-transparent text-xs text-gray-800 outline-none placeholder:text-gray-400 dark:text-gray-200"
          />
        </div>

        <div className="flex items-center gap-1 text-xs text-gray-500">
          <button
            type="button"
            onClick={() => setViewMode(viewMode === 'list' ? 'grid' : 'list')}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
          >
            {viewMode === 'list' ? <List className="size-3.5" /> : <LayoutGrid className="size-3.5" />}
            <span>{viewMode === 'list' ? (isZh ? '列表' : 'List') : isZh ? '网格' : 'Grid'}</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-2">
        {notes.length === 0 ? (
          <div className="py-16 text-center text-xs text-gray-400">
            {isZh ? '暂无笔记，点击右上角「创建」开始记录。' : 'No notes yet.'}
          </div>
        ) : viewMode === 'list' ? (
          <div>
            <div className="flex items-center justify-between px-2 pb-2 text-[11px] text-gray-400">
              <span>{isZh ? '标题' : 'Title'}</span>
              <span>{isZh ? '更新于' : 'Updated at'}</span>
            </div>
            <div className="space-y-0.5">
              {notes.map((n) => (
                <div
                  key={n.id}
                  onClick={() => openNote(n)}
                  className="group flex min-h-8 cursor-pointer items-center justify-between rounded-xl px-2 py-1.5 transition hover:bg-gray-50 dark:hover:bg-gray-850/60"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {n.pinned && <span className="text-xs text-[#ffcc00]">★</span>}
                    <span className="truncate text-[0.8125rem] text-gray-800 group-hover:underline dark:text-gray-200">
                      {n.title}
                    </span>
                    <span className="shrink-0 text-[11px] text-gray-400">
                      {new Date(n.updated_at * 1000).toLocaleDateString()}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5 text-[11px] text-gray-400">
                    <span className="hidden items-center gap-1.5 md:flex">
                      <span className="flex size-4 items-center justify-center rounded-full bg-gray-200/80 text-gray-500 dark:bg-gray-700">
                        <UserIcon className="size-2.5" />
                      </span>
                      <span>{user?.name}</span>
                    </span>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        await api.deleteNote(n.id);
                        setNotes((p) => p.filter((x) => x.id !== n.id));
                      }}
                      className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-red-600"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-2.5">
            {notes.map((n) => (
              <div
                key={n.id}
                onClick={() => openNote(n)}
                className="group relative flex h-26 cursor-pointer flex-col justify-between rounded-xl border border-black/[0.06] bg-gray-50/40 p-3 transition hover:bg-gray-50 dark:border-white/[0.06] dark:bg-gray-900"
              >
                <div className="line-clamp-2 text-xs text-gray-800 dark:text-gray-200">
                  {n.pinned ? '★ ' : ''}
                  {n.title}
                </div>
                <div className="flex items-center justify-between text-[10px] text-gray-400">
                  <span>{new Date(n.updated_at * 1000).toLocaleDateString()}</span>
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      await api.deleteNote(n.id);
                      setNotes((p) => p.filter((x) => x.id !== n.id));
                    }}
                    className="opacity-0 transition group-hover:opacity-100 hover:text-red-600"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
