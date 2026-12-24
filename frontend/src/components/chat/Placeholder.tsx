import { CheckCircle2, EyeOff } from 'lucide-react';
import { MessageInput, type AttachmentItem } from '@/components/chat/MessageInput';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

interface PlaceholderProps {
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

export function Placeholder(props: PlaceholderProps) {
  const { models, selectedModelId } = useChatStore();
  const { temporaryChat, setTemporaryChat, theme, t } = useUiStore();
  const isRetroTheme = theme === 'retro-terminal';

  const selectedModel = models.find((m) => m.id === selectedModelId);

  return (
    <div className="ibot-newchat-stage relative flex min-h-full w-full flex-col">
      {!isRetroTheme && (
        <div className="ibot-newchat-aura-wrap" aria-hidden="true">
          <div className="ibot-newchat-aura" />
        </div>
      )}

      <div className="relative z-10 m-auto flex w-full max-w-6xl flex-col items-center px-3 pb-10 sm:px-8 lg:px-20">
        {!isRetroTheme && (
          <img
            src="/ibot-newchat-logo.png"
            alt="iBot"
            className="ibot-newchat-logo mb-3"
            draggable={false}
          />
        )}

        {/* Compact model badge matching 01_home_newchat.png */}
        <div className="mb-4 flex items-center justify-center gap-2">
          {!isRetroTheme && (
            <img
              src="/ibot-avatar.png"
              alt=""
              className="size-5 rounded-full object-cover"
              draggable={false}
            />
          )}
          <span className="text-[0.9375rem] font-normal text-gray-700 dark:text-gray-200">
            {selectedModel?.name || t('chat.defaultModel')}
          </span>
        </div>

        {selectedModel?.description && (
          <div className="ibot-newchat-model-desc -mt-2 mb-4 max-w-md line-clamp-2 text-center text-xs text-gray-500 dark:text-gray-400">
            {selectedModel.description}
          </div>
        )}

        <div className="w-full max-w-[48rem] py-2">
          <MessageInput {...props} isEmptyStage={true} />
        </div>

        {/* Exact Temporary / Persistent segmented pill toggle from Placeholder.svelte */}
        <div className="mt-2.5 flex items-center justify-center text-xs">
          <div
            role="group"
            aria-label="Chat persistence mode"
            className="inline-flex items-center gap-0.5 rounded-full bg-black/[0.045] p-0.5 backdrop-blur-sm dark:bg-white/[0.06]"
          >
            <button
              type="button"
              id="placeholder-switch-temporary-chat-button"
              aria-pressed={temporaryChat}
              title={t('chat.tempHint')}
              onClick={() => setTemporaryChat(true)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 transition-all duration-150 ${
                temporaryChat
                  ? 'bg-white font-medium text-gray-900 shadow-[0_1px_3px_rgba(14,56,95,0.10)] dark:bg-gray-800 dark:text-white'
                  : 'font-normal text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
            >
              <EyeOff className="size-3.5" strokeWidth={1.75} />
              <span>{t('chat.temporaryMode')}</span>
            </button>

            <button
              type="button"
              id="placeholder-switch-persistent-chat-button"
              aria-pressed={!temporaryChat}
              title={t('chat.persistHint')}
              onClick={() => setTemporaryChat(false)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 transition-all duration-150 ${
                !temporaryChat
                  ? 'bg-white font-medium text-gray-900 shadow-[0_1px_3px_rgba(14,56,95,0.10)] dark:bg-gray-800 dark:text-white'
                  : 'font-normal text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
            >
              <CheckCircle2 className="size-3.5" strokeWidth={1.75} />
              <span>{t('chat.persistentMode')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
