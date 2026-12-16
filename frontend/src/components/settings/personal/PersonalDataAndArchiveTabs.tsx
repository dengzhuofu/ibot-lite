import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Download,
  ExternalLink,
  FileText,
  Search,
  Share2,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  api,
  type ChatSummary,
  type SharedChatItem,
  type UploadedFileItem,
} from '@/api/client';
import { Modal } from '@/components/ui/Modal';
import {
  SecondaryPillButton,
  SettingRow,
  SettingSection,
} from '@/components/ui/SettingPrimitives';
import { ConfirmDialog } from '@/components/workspace/ConfirmDialog';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function PersonalDataControlsTab() {
  const { locale } = useUiStore();
  const { refreshChats } = useChatStore();
  const isZh = locale === 'zh-CN';
  const importRef = useRef<HTMLInputElement | null>(null);

  const [busy, setBusy] = useState(false);
  const [sharedOpen, setSharedOpen] = useState(false);
  const [sharedChats, setSharedChats] = useState<SharedChatItem[]>([]);
  const [filesOpen, setFilesOpen] = useState(false);
  const [files, setFiles] = useState<UploadedFileItem[]>([]);
  const [confirmAction, setConfirmAction] = useState<'archive' | 'delete' | null>(null);

  const openSharedModal = async () => {
    setSharedOpen(true);
    try {
      setSharedChats(await api.listSharedChats());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const openFilesModal = async () => {
    setFilesOpen(true);
    try {
      setFiles(await api.listFiles());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportFile = async (file: File) => {
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.chats) ? parsed.chats : [parsed];
      const res = await api.importUserChats(list);
      await refreshChats();
      toast.success(
        isZh ? `已成功导入 ${res.imported} 条对话` : `Imported ${res.imported} conversations`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <input
        ref={importRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportFile(f);
          e.target.value = '';
        }}
      />

      <SettingSection title={isZh ? '对话数据管理' : 'Chats Data'}>
        <SettingRow
          label={isZh ? '导入对话' : 'Import Chats'}
          description={isZh ? '从 JSON 导出文件导入历史对话（兼容原 iBot 导出格式）' : 'Import conversations from a JSON export file'}
        >
          <SecondaryPillButton
            type="button"
            disabled={busy}
            onClick={() => importRef.current?.click()}
          >
            <Upload className="size-3.5" />
            <span>{isZh ? '导入 JSON' : 'Import'}</span>
          </SecondaryPillButton>
        </SettingRow>

        <SettingRow
          label={isZh ? '导出全部对话' : 'Export Chats'}
          description={isZh ? '将您的所有对话及消息下载为 JSON 文件' : 'Download all your conversations as JSON'}
        >
          <SecondaryPillButton
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const data = await api.exportUserChats();
                downloadJson(`ibot-chats-${Date.now()}.json`, data);
                toast.success(isZh ? `已导出 ${data.length} 条对话` : `Exported ${data.length} chats`);
              } catch (err) {
                toast.error(err instanceof Error ? err.message : String(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Download className="size-3.5" />
            <span>{isZh ? '导出 JSON' : 'Export'}</span>
          </SecondaryPillButton>
        </SettingRow>

        <SettingRow
          label={isZh ? '管理已分享对话' : 'Shared Chats'}
          description={isZh ? '查看或随时撤销您创建的外部分享链接' : 'Inspect and revoke your shared conversation links'}
        >
          <SecondaryPillButton type="button" onClick={openSharedModal}>
            <Share2 className="size-3.5" />
            <span>{isZh ? '管理分享' : 'Manage'}</span>
          </SecondaryPillButton>
        </SettingRow>

        <SettingRow
          label={isZh ? '归档全部对话' : 'Archive All Chats'}
          description={isZh ? '将当前侧边栏中的所有活跃对话移入归档箱' : 'Move all active conversations to Archived Chats'}
        >
          <SecondaryPillButton type="button" onClick={() => setConfirmAction('archive')}>
            <Archive className="size-3.5" />
            <span>{isZh ? '全部归档' : 'Archive All'}</span>
          </SecondaryPillButton>
        </SettingRow>

        <SettingRow
          label={isZh ? '删除全部对话' : 'Delete All Chats'}
          description={isZh ? '永久清除您的所有历史对话（不可恢复）' : 'Permanently delete all your conversations'}
        >
          <button
            type="button"
            onClick={() => setConfirmAction('delete')}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-red-500/10 px-3.5 text-xs text-red-600 transition hover:bg-red-500/15 dark:text-red-400"
          >
            <Trash2 className="size-3.5" />
            <span>{isZh ? '全部删除' : 'Delete All'}</span>
          </button>
        </SettingRow>
      </SettingSection>

      <SettingSection title={isZh ? '文件存储' : 'Files'}>
        <SettingRow
          label={isZh ? '管理已上传文件' : 'Manage Uploaded Files'}
          description={isZh ? '查看、下载或清理您在对话与知识库中上传的文件' : 'View, download, or remove your uploaded files'}
        >
          <SecondaryPillButton type="button" onClick={openFilesModal}>
            <FileText className="size-3.5" />
            <span>{isZh ? '查看文件' : 'Manage Files'}</span>
          </SecondaryPillButton>
        </SettingRow>
      </SettingSection>

      {/* Shared Chats Modal */}
      <Modal
        open={sharedOpen}
        onClose={() => setSharedOpen(false)}
        title={isZh ? '已分享的对话' : 'Shared Chats'}
        size="md"
      >
        <div className="max-h-[420px] space-y-2 overflow-y-auto">
          {sharedChats.length === 0 ? (
            <div className="py-10 text-center text-xs text-gray-400">
              {isZh ? '暂无已分享对话' : 'No shared conversations'}
            </div>
          ) : (
            sharedChats.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] px-3.5 py-2.5 dark:border-white/[0.08]"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-gray-900 dark:text-white">
                    {s.title}
                  </div>
                  <div className="text-[11px] text-gray-400">
                    {s.message_count} {isZh ? '条消息' : 'messages'} ·{' '}
                    {new Date(s.created_at * 1000).toLocaleString()}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg p-1.5 text-gray-400 hover:bg-black/[0.05] hover:text-gray-700"
                    title={isZh ? '打开链接' : 'Open link'}
                  >
                    <ExternalLink className="size-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteSharedChat(s.id);
                      setSharedChats((p) => p.filter((x) => x.id !== s.id));
                      toast.success(isZh ? '已撤销分享' : 'Share link revoked');
                    }}
                    className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                    title={isZh ? '撤销分享' : 'Revoke'}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>

      {/* Personal Files Modal */}
      <Modal
        open={filesOpen}
        onClose={() => setFilesOpen(false)}
        title={isZh ? '我的已上传文件' : 'My Uploaded Files'}
        size="md"
      >
        <div className="max-h-[420px] space-y-2 overflow-y-auto">
          {files.length === 0 ? (
            <div className="py-10 text-center text-xs text-gray-400">
              {isZh ? '暂无已上传文件' : 'No uploaded files'}
            </div>
          ) : (
            files.map((f) => (
              <div
                key={f.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] px-3.5 py-2.5 dark:border-white/[0.08]"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-gray-900 dark:text-white">
                    {f.filename}
                  </div>
                  <div className="text-[11px] text-gray-400">
                    {(f.size_bytes / 1024).toFixed(1)} KB · {new Date(f.created_at * 1000).toLocaleDateString()}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <a
                    href={`/api/v1/files/${f.id}/download`}
                    className="rounded-lg p-1.5 text-gray-400 hover:bg-black/[0.05] hover:text-gray-700"
                    title={isZh ? '下载' : 'Download'}
                  >
                    <Download className="size-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteFile(f.id);
                      setFiles((p) => p.filter((x) => x.id !== f.id));
                      toast.success(isZh ? '文件已删除' : 'File deleted');
                    }}
                    className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                    title={isZh ? '删除' : 'Delete'}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction === 'delete'
            ? isZh
              ? '确定删除全部对话？'
              : 'Delete All Conversations?'
            : isZh
              ? '确定归档全部对话？'
              : 'Archive All Conversations?'
        }
        description={
          confirmAction === 'delete'
            ? isZh
              ? '此操作将永久删除您的全部对话记录且无法撤销。'
              : 'This permanently deletes all your conversations and cannot be undone.'
            : isZh
              ? '全部活跃对话将移至“已归档对话”，您可随时恢复。'
              : 'All active chats will move to Archived Chats.'
        }
        confirmLabel={
          confirmAction === 'delete' ? (isZh ? '永久删除' : 'Delete All') : isZh ? '全部归档' : 'Archive All'
        }
        danger={confirmAction === 'delete'}
        onClose={() => setConfirmAction(null)}
        onConfirm={async () => {
          if (confirmAction === 'delete') {
            const res = await api.deleteAllChats();
            toast.success(isZh ? `已删除 ${res.deleted} 条对话` : `Deleted ${res.deleted} chats`);
          } else if (confirmAction === 'archive') {
            const res = await api.archiveAllChats();
            toast.success(isZh ? `已归档 ${res.count} 条对话` : `Archived ${res.count} chats`);
          }
          setConfirmAction(null);
          await refreshChats();
        }}
      />
    </div>
  );
}

export function PersonalArchivedChatsTab() {
  const { locale } = useUiStore();
  const { refreshChats } = useChatStore();
  const isZh = locale === 'zh-CN';

  const [query, setQuery] = useState('');
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [unarchiveAllOpen, setUnarchiveAllOpen] = useState(false);

  const fetchArchived = async (q = query) => {
    setLoading(true);
    try {
      setChats(await api.listChats(q, true));
    } catch {
      setChats([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchArchived('');
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex h-8 flex-1 min-w-[200px] items-center gap-2 rounded-full bg-black/[0.045] px-3 dark:bg-white/[0.06]">
          <Search className="size-3.5 text-gray-400" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              void fetchArchived(e.target.value);
            }}
            placeholder={isZh ? '搜索已归档对话...' : 'Search archived chats...'}
            className="w-full bg-transparent text-xs outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <SecondaryPillButton
            type="button"
            disabled={chats.length === 0}
            onClick={async () => {
              const data = await api.exportUserChats(true);
              downloadJson(`ibot-archived-chats-${Date.now()}.json`, data);
              toast.success(isZh ? '已导出归档对话' : 'Archived chats exported');
            }}
          >
            <Download className="size-3.5" />
            <span>{isZh ? '导出归档' : 'Export'}</span>
          </SecondaryPillButton>
          <SecondaryPillButton
            type="button"
            disabled={chats.length === 0}
            onClick={() => setUnarchiveAllOpen(true)}
          >
            <ArchiveRestore className="size-3.5" />
            <span>{isZh ? '全部取消归档' : 'Unarchive All'}</span>
          </SecondaryPillButton>
        </div>
      </div>

      <SettingSection>
        {loading ? (
          <div className="py-8 text-center text-xs text-gray-400">
            {isZh ? '加载中...' : 'Loading...'}
          </div>
        ) : chats.length === 0 ? (
          <div className="py-10 text-center text-xs text-gray-400">
            {isZh ? '暂无已归档对话' : 'You have no archived conversations'}
          </div>
        ) : (
          chats.map((c) => (
            <SettingRow
              key={c.id}
              label={c.title}
              description={new Date(c.updated_at * 1000).toLocaleString()}
            >
              <div className="flex items-center gap-1.5">
                <SecondaryPillButton
                  type="button"
                  onClick={async () => {
                    await api.updateChat(c.id, { archived: false });
                    setChats((p) => p.filter((x) => x.id !== c.id));
                    await refreshChats();
                    toast.success(isZh ? '已恢复至对话列表' : 'Chat unarchived');
                  }}
                >
                  <ArchiveRestore className="size-3.5" />
                  <span>{isZh ? '取消归档' : 'Unarchive'}</span>
                </SecondaryPillButton>
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteChat(c.id);
                    setChats((p) => p.filter((x) => x.id !== c.id));
                    toast.success(isZh ? '已删除' : 'Deleted');
                  }}
                  className="rounded-full p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </SettingRow>
          ))
        )}
      </SettingSection>

      <ConfirmDialog
        open={unarchiveAllOpen}
        title={isZh ? '确定恢复全部已归档对话？' : 'Unarchive All Chats?'}
        confirmLabel={isZh ? '全部恢复' : 'Unarchive All'}
        onClose={() => setUnarchiveAllOpen(false)}
        onConfirm={async () => {
          await api.unarchiveAllChats();
          setChats([]);
          setUnarchiveAllOpen(false);
          await refreshChats();
          toast.success(isZh ? '已恢复全部对话' : 'All chats unarchived');
        }}
      />
    </div>
  );
}
