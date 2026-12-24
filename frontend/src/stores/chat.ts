import { create } from 'zustand';
import {
  api,
  type ChannelItem,
  type ChatMessageItem,
  type ChatSummary,
  type FolderItem,
  type KnowledgeBaseItem,
  type McpServerItem,
  type ModelGroupItem,
  type ModelItem,
  type NotificationItem,
  type PromptItem,
  type SkillItem,
  type ToolItem,
} from '@/api/client';

export interface PreviewTarget {
  fileId?: string;
  name: string;
  url?: string;
  size?: number;
  contentType?: string;
  /** Optional inline content for previewing HTML/SVG/code blocks directly from chat */
  inlineContent?: string;
  inlineCategory?: 'html' | 'svg' | 'markdown' | 'code' | 'json' | 'csv' | 'text';
  innerPath?: string;
}

interface ChatState {
  models: ModelItem[];
  modelGroups: ModelGroupItem[];
  selectedModelId: string;
  chats: ChatSummary[];
  folders: FolderItem[];
  activeChatId: string | null;
  activeChatTitle: string;
  messages: ChatMessageItem[];
  knowledgeBases: KnowledgeBaseItem[];
  skills: SkillItem[];
  prompts: PromptItem[];
  tools: ToolItem[];
  mcpServers: McpServerItem[];
  channels: ChannelItem[];
  notifications: NotificationItem[];
  unreadNotifications: number;
  searchModalOpen: boolean;
  previewTarget: PreviewTarget | null;

  setSelectedModelId: (id: string) => void;
  setSearchModalOpen: (open: boolean) => void;
  openPreview: (target: PreviewTarget) => void;
  closePreview: () => void;
  loadWorkspaceMeta: () => Promise<void>;
  refreshChats: (q?: string) => Promise<void>;
  refreshNotifications: () => Promise<void>;
  selectChat: (chatId: string) => Promise<void>;
  newChat: () => void;
  setMessages: (updater: ChatMessageItem[] | ((prev: ChatMessageItem[]) => ChatMessageItem[])) => void;
  setActiveChatMeta: (chatId: string | null, title: string) => void;
  updateChatTitle: (chatId: string, title: string) => void;
}

export const useChatStore = create<ChatState>((set, get) => ({
  models: [],
  modelGroups: [],
  selectedModelId: localStorage.getItem('ibot_model_id') || 'default',
  chats: [],
  folders: [],
  activeChatId: null,
  activeChatTitle: '',
  messages: [],
  knowledgeBases: [],
  skills: [],
  prompts: [],
  tools: [],
  mcpServers: [],
  channels: [],
  notifications: [],
  unreadNotifications: 0,
  searchModalOpen: false,
  previewTarget: null,

  setSelectedModelId: (id) => {
    localStorage.setItem('ibot_model_id', id);
    set({ selectedModelId: id });
  },

  setSearchModalOpen: (open) => set({ searchModalOpen: open }),
  openPreview: (target) => set({ previewTarget: target }),
  closePreview: () => set({ previewTarget: null }),

  loadWorkspaceMeta: async () => {
    const [
      models,
      modelGroups,
      chats,
      folders,
      knowledgeBases,
      skills,
      prompts,
      tools,
      mcpServers,
      channels,
      notif,
    ] = await Promise.all([
      api.listModels().catch(() => [] as ModelItem[]),
      api.listModelGroups().catch(() => [] as ModelGroupItem[]),
      api.listChats().catch(() => [] as ChatSummary[]),
      api.listFolders().catch(() => [] as FolderItem[]),
      api.listKnowledge().catch(() => [] as KnowledgeBaseItem[]),
      api.listSkills().catch(() => [] as SkillItem[]),
      api.listPrompts().catch(() => [] as PromptItem[]),
      api.listTools().catch(() => [] as ToolItem[]),
      api.listMcpServers().catch(() => [] as McpServerItem[]),
      api.listChannels().catch(() => [] as ChannelItem[]),
      api.listNotifications().catch(() => ({ unread_count: 0, items: [] as NotificationItem[] })),
    ]);

    const current = get().selectedModelId;
    const validCurrent = models.some((m) => m.id === current)
      ? current
      : models[0]?.id || 'default';

    set({
      models,
      modelGroups,
      selectedModelId: validCurrent,
      chats,
      folders,
      knowledgeBases,
      skills,
      prompts,
      tools: tools.filter((t) => t.is_active),
      mcpServers: mcpServers.filter((m) => m.is_active),
      channels,
      notifications: notif.items,
      unreadNotifications: notif.unread_count,
    });
  },

  refreshChats: async (q = '') => {
    const chats = await api.listChats(q).catch(() => [] as ChatSummary[]);
    set({ chats });
  },

  refreshNotifications: async () => {
    const notif = await api
      .listNotifications()
      .catch(() => ({ unread_count: 0, items: [] as NotificationItem[] }));
    set({ notifications: notif.items, unreadNotifications: notif.unread_count });
  },

  selectChat: async (chatId) => {
    const detail = await api.getChat(chatId);
    set({
      activeChatId: detail.id,
      activeChatTitle: detail.title,
      messages: detail.messages,
      selectedModelId: detail.model_id || get().selectedModelId,
    });
  },

  newChat: () => {
    set({ activeChatId: null, activeChatTitle: '', messages: [] });
  },

  setMessages: (updater) => {
    set((s) => ({
      messages: typeof updater === 'function' ? updater(s.messages) : updater,
    }));
  },

  setActiveChatMeta: (chatId, title) => {
    set((s) => ({
      activeChatId: chatId,
      activeChatTitle: title,
      chats:
        chatId && title
          ? s.chats.map((c) => (c.id === chatId ? { ...c, title } : c))
          : s.chats,
    }));
  },

  updateChatTitle: (chatId, title) => {
    set((s) => ({
      activeChatTitle: s.activeChatId === chatId ? title : s.activeChatTitle,
      chats: s.chats.map((c) => (c.id === chatId ? { ...c, title } : c)),
    }));
  },
}));
