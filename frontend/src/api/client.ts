/**
 * Typed HTTP + SSE client for iBot Lite backend APIs (Phases 1-6).
 */

export interface BannerItem {
  id: string;
  type: 'info' | 'warning' | 'error' | 'success' | '';
  title?: string;
  content: string;
  dismissible?: boolean;
  locale?: string;
  timestamp?: number;
}

export interface PublicConfig {
  name: string;
  version: string;
  onboarding: boolean;
  features: {
    enable_sso: boolean;
    enable_signup: boolean;
    enable_login_form: boolean;
    enable_api_keys?: boolean;
    require_mfa?: boolean;
    channels: boolean;
    notes: boolean;
    calendar: boolean;
    automations: boolean;
    apps?: boolean;
    memories?: boolean;
    folders?: boolean;
    message_rating?: boolean;
    chat_telemetry?: boolean;
    user_webhooks?: boolean;
    direct_connections?: boolean;
    direct_integrations?: boolean;
    email_notifications?: boolean;
    email_notify_min_duration?: number;
    knowledge: boolean;
    web_search: boolean;
    web_search_engines: string[];
    vector_dbs: string[];
  };
  ui?: {
    banners?: BannerItem[];
    default_interface_settings?: Record<string, unknown>;
    i18n_overrides?: Record<string, Record<string, string>>;
    response_watermark?: string;
    default_prompt_suggestions?: { title: string[]; content: string }[];
    visibility?: Record<string, boolean>;
    default_models?: string[];
    default_pinned_models?: string[];
  };
  ai_terms: {
    enabled: boolean;
    version: string;
    title_zh: string;
    title_en: string;
    content_zh: string;
    content_en: string;
    updated_at?: number | null;
  };
}

export interface AiTermsStats {
  enabled: boolean;
  version: string;
  accepted_count: number;
  total_users: number;
  updated_at?: number | null;
}

export type UnifiedLogCategory =
  | 'all'
  | 'auth'
  | 'create'
  | 'update'
  | 'delete'
  | 'import_export'
  | 'system';

export interface UnifiedLogItem {
  id: string;
  raw_id: string;
  source: 'operation' | 'login';
  user_id?: string | null;
  user_name: string;
  user_email?: string | null;
  user_role?: string | null;
  category: Exclude<UnifiedLogCategory, 'all'>;
  module: string;
  action: string;
  summary: string;
  auth_method?: string | null;
  target_type?: string | null;
  target_id?: string | null;
  status: 'success' | 'failure';
  status_code: number;
  ip_address?: string | null;
  user_agent?: string | null;
  detail: Record<string, unknown>;
  created_at: number;
}

export interface UnifiedLogsResponse {
  items: UnifiedLogItem[];
  total: number;
  page: number;
  limit: number;
  stats: {
    total: number;
    categories: Record<string, number>;
    modules: string[];
  };
}

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'user' | 'pending';
  is_active: boolean;
  auth_source: string;
  profile_image_url?: string | null;
  settings: Record<string, unknown>;
  info?: Record<string, unknown>;
  has_api_key?: boolean;
  mfa_enabled: boolean;
  terms_accepted_version?: string | null;
  terms_accepted_at?: number | null;
  last_active_at: number;
  created_at: number;
  permissions: Record<string, Record<string, boolean>>;
}

export interface SharedChatItem {
  id: string;
  chat_id: string;
  title: string;
  url: string;
  message_count: number;
  created_at: number;
}

export interface UsageHeatmapEntry {
  date: string;
  tokens: number;
  messages: number;
  chats: number;
  models: Record<string, number>;
}

export interface PersonalUsageOverview {
  totals: {
    lifetime_tokens: number;
    peak_daily_tokens: number;
    longest_chat_seconds: number;
    current_streak: number;
    longest_streak: number;
    models_used: number;
    messages: number;
    user_messages: number;
    assistant_messages: number;
    total_chats: number;
    active_days: number;
  };
  insights: {
    average_tokens_per_chat: number;
    average_messages_per_active_day: number;
    user_message_share: number;
    assistant_message_share: number;
  };
  heatmap: UsageHeatmapEntry[];
  weekly_heatmap: UsageHeatmapEntry[];
  cumulative_heatmap: UsageHeatmapEntry[];
  top_models: { model_id: string; messages: number; total_tokens: number }[];
  top_tools: { name: string; count: number }[];
}

export interface AuthResponse {
  token?: string | null;
  token_type: string;
  mfa_required: boolean;
  mfa_token?: string | null;
  user?: UserProfile | null;
}

export interface SessionItem {
  id: string;
  auth_method: string;
  ip_address?: string | null;
  user_agent?: string | null;
  is_revoked: boolean;
  is_current: boolean;
  expires_at: number;
  created_at: number;
  last_used_at: number;
}

export interface GroupItem {
  id: string;
  name: string;
  description: string;
  parent_group_id?: string | null;
  permissions: Record<string, unknown>;
  member_ids: string[];
  created_at: number;
  updated_at: number;
}

export interface LoginLogItem {
  id: string;
  user_id?: string | null;
  email?: string | null;
  auth_method: string;
  status: string;
  reason?: string | null;
  ip_address?: string | null;
  user_agent?: string | null;
  created_at: number;
}

export interface OperationLogItem {
  id: string;
  user_id?: string | null;
  user_email?: string | null;
  category: string;
  module: string;
  action: string;
  summary: string;
  target_type?: string | null;
  target_id?: string | null;
  status: string;
  status_code: number;
  ip_address?: string | null;
  detail: Record<string, unknown>;
  created_at: number;
}

export interface ModelConnectionItem {
  id: string;
  name: string;
  base_url: string;
  api_key_masked: string;
  has_api_key: boolean;
  provider_type: string;
  extra_headers?: Record<string, string>;
  config?: {
    prefix_id?: string;
    model_ids?: string[];
    tags?: string[];
  };
  cached_models: { id: string; name: string; owned_by?: string }[];
  is_active: boolean;
  created_at: number;
}

export interface AccessGrant {
  principal_type: 'user' | 'group' | 'anyone';
  principal_id: string;
  permission: 'read' | 'write';
}

export interface DirectoryUserItem {
  id: string;
  name: string;
  email: string;
  role: string;
  profile_image_url?: string | null;
}

export interface DirectoryGroupItem {
  id: string;
  name: string;
  description: string;
  member_count: number;
}

export interface WebAppGroupItem {
  id: string;
  user_id?: string | null;
  name: string;
  description: string;
  position: number;
  app_ids: string[];
  access_grants: AccessGrant[];
  is_shared: boolean;
  write_access: boolean;
  created_at?: number;
  updated_at?: number;
}

export interface ResourceVersionItem {
  id: string;
  version_num: number;
  snapshot: Record<string, unknown>;
  commit_message?: string;
  created_by?: string | null;
  created_by_name?: string;
  created_at: number;
}

export interface SkillAttachment {
  path: string;
  content: string;
  encoding?: 'utf-8' | 'base64';
  size?: number;
}

export interface ValvesSpec {
  title?: string;
  type?: string;
  properties?: Record<
    string,
    {
      title?: string;
      type?: string;
      description?: string;
      default?: unknown;
      enum?: string[];
    }
  >;
}

export interface WebAppItem {
  id: string;
  user_id?: string | null;
  owner_name?: string;
  group_id?: string | null;
  name: string;
  url: string;
  description: string;
  icon_url?: string | null;
  show_in_sidebar: boolean;
  in_sidebar?: boolean;
  is_active: boolean;
  position: number;
  access_grants: AccessGrant[];
  write_access: boolean;
  created_at?: number;
  updated_at?: number;
}

export interface ModelGroupItem {
  id: string;
  user_id?: string | null;
  name: string;
  description: string;
  position: number;
  model_ids?: string[];
  access_grants?: AccessGrant[];
  is_shared?: boolean;
  write_access?: boolean;
}

export interface ModelItem {
  id: string;
  name: string;
  base_model_id?: string | null;
  connection_id?: string | null;
  group_id?: string | null;
  user_id?: string | null;
  owner_name?: string;
  description: string;
  system_prompt: string;
  params: Record<string, unknown>;
  capabilities?: Record<string, unknown>;
  profile_image_url?: string | null;
  knowledge_ids: string[];
  tool_ids: string[];
  skill_ids: string[];
  mcp_server_ids: string[];
  access_grants?: AccessGrant[];
  write_access?: boolean;
  is_active: boolean;
  is_pinned: boolean;
  position?: number;
  is_custom: boolean;
  created_at?: number;
  updated_at?: number;
}

export interface FolderItem {
  id: string;
  name: string;
  parent_id?: string | null;
  is_expanded: boolean;
}

export interface ChatSummary {
  id: string;
  title: string;
  model_id?: string | null;
  folder_id?: string | null;
  pinned: boolean;
  archived: boolean;
  tags: string[];
  share_id?: string | null;
  created_at: number;
  updated_at: number;
}

export interface ChatSource {
  type: 'knowledge' | 'web';
  index: number;
  title: string;
  url?: string;
  snippet: string;
  score?: number;
  page?: number | string;
  external?: boolean;
  provider?: string;
  knowledge_name?: string;
}

export interface ChatAttachmentItem {
  id?: string;
  filename: string;
  name?: string;
  content_type?: string;
  size_bytes?: number;
  size?: number;
  url?: string;
}

export interface ChatToolCallItem {
  id: string;
  name: string;
  label?: string;
  kind?: 'mcp' | 'python' | string;
  arguments?: Record<string, unknown>;
  result?: string;
  status?: 'requires_approval' | 'running' | 'done' | 'error' | 'rejected';
  approval_id?: string | null;
  duration_ms?: number;
}

export interface ChatStatusItem {
  id?: string;
  description: string;
  done?: boolean;
  hidden?: boolean;
  action?: string;
  step?: number;
  content?: string;
  duration_ms?: number;
  tool_call_id?: string;
  file_id?: string;
  filename?: string;
  detail?: string;
  timestamp?: number;
}

export interface ChatMessageItem {
  id: string;
  chat_id?: string;
  parent_id?: string | null;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  reasoning?: string | null;
  model_id?: string | null;
  attachments?: ChatAttachmentItem[];
  tool_calls?: ChatToolCallItem[];
  status_history?: ChatStatusItem[];
  sources?: ChatSource[];
  usage?: Record<string, number>;
  feedback?: number | null;
  done: boolean;
  created_at?: number;
}

export interface ExcelPreviewCell {
  c?: number;
  v: string;
  f?: string;
  rs?: number;
  cs?: number;
  bg?: string;
  fg?: string;
  fs?: number;
  b?: boolean;
  it?: boolean;
  w?: boolean;
  a?: 'left' | 'center' | 'right';
  va?: 'top' | 'center' | 'bottom';
  bd?: { t?: string; r?: string; b?: string; l?: string };
}

export interface ExcelPreviewImage {
  name: string;
  data_url: string;
  col?: number;
  row?: number;
  col_off?: number;
  row_off?: number;
  to_col?: number | null;
  to_row?: number | null;
  to_col_off?: number;
  to_row_off?: number;
  width?: number;
  height?: number;
}

export interface FilePreviewPayload {
  kind: 'excel' | 'docx' | 'zip' | 'text' | 'binary' | 'unsupported';
  category: string;
  filename: string;
  size_bytes?: number;
  // Excel
  sheet_names?: string[];
  active_sheet?: string;
  rows?: ExcelPreviewCell[][];
  col_count?: number;
  col_widths?: number[];
  row_heights?: number[];
  total_rows?: number;
  total_cols?: number;
  truncated?: boolean;
  images?: ExcelPreviewImage[];
  // Docx
  blocks?: (
    | { type: 'heading'; level: number; text: string }
    | { type: 'paragraph'; text: string }
    | { type: 'table'; rows: string[][] }
  )[];
  // Zip
  entries?: {
    path: string;
    name: string;
    size: number;
    category: string;
    previewable: boolean;
  }[];
  archive_filename?: string;
  inner_path?: string;
  // Text / Code / HTML / Markdown / CSV / SVG / JSON
  ext?: string;
  content?: string;
  // Binary (PDF / Image)
  content_type?: string;
  download_url?: string;
  data_url?: string;
}

export interface UploadedFileItem {
  id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  has_text: boolean;
  text_length: number;
  created_at: number;
}

export type ExternalKnowledgeProvider = 'qdrant' | 'milvus' | 'pgvector' | 'custom_http';

export interface ExternalKnowledgeSourceConfig {
  type?: string;
  name: string;
  config?: Record<string, string>;
}

export interface ExternalKnowledgeHealth {
  ok: boolean;
  checked_at?: number;
  latency_ms?: number;
  result_count?: number;
  error?: string | null;
}

export interface ExternalKnowledgeConnection {
  id: string;
  name: string;
  provider: ExternalKnowledgeProvider | string;
  endpoint: string;
  config?: {
    timeout?: number;
    db_name?: string;
    [key: string]: unknown;
  };
  capabilities?: Record<string, unknown>;
  health?: ExternalKnowledgeHealth | null;
  enabled: boolean;
  auth_configured: boolean;
  knowledge_count?: number;
  created_by?: string;
  created_at?: number;
  updated_at?: number;
}

export interface ExternalKnowledgeInfo {
  connection_id?: string | null;
  connection_name?: string;
  provider: ExternalKnowledgeProvider | string;
  source?: ExternalKnowledgeSourceConfig;
  auth_mode?: string;
  capabilities?: Record<string, unknown>;
  enabled?: boolean;
  auth_configured?: boolean;
  health?: ExternalKnowledgeHealth | null;
}

export interface ExternalRetrievalHit {
  knowledge_id?: string;
  knowledge_name?: string;
  filename: string;
  title?: string;
  source?: string;
  url?: string | null;
  page?: number | string | null;
  document_id?: string | null;
  provider?: string;
  external?: boolean;
  content: string;
  score: number;
  distance?: number | null;
  metadata?: Record<string, unknown>;
}

export interface ExternalRetrievalTestResult {
  ok: boolean;
  documents: string[];
  metadatas: Record<string, unknown>[];
  distances: (number | null)[];
  hits: ExternalRetrievalHit[];
  latency_ms: number;
}

export interface KnowledgeBaseItem {
  id: string;
  user_id?: string;
  owner_name?: string;
  name: string;
  description: string;
  vector_db: 'pgvector' | 'chroma' | 'milvus' | 'qdrant';
  embedding_model: string;
  chunk_size: number;
  chunk_overlap: number;
  is_external: boolean;
  external_config: Record<string, unknown>;
  external_info?: ExternalKnowledgeInfo | null;
  meta?: Record<string, unknown>;
  access_grants?: AccessGrant[];
  write_access?: boolean;
  can_manage?: boolean;
  file_count: number;
  updated_at: number;
}

export interface KnowledgeDetail extends KnowledgeBaseItem {
  directories: { id: string; parent_id?: string | null; name: string; created_at?: number }[];
  files: {
    id: string;
    file_id: string;
    directory_id?: string | null;
    filename: string;
    content_type?: string;
    size_bytes: number;
    status: string;
    chunk_count: number;
    error_message?: string | null;
    created_at?: number;
  }[];
}

export interface McpServerItem {
  id: string;
  name: string;
  url: string;
  transport: string;
  auth_type: string;
  has_token: boolean;
  headers?: Record<string, string>;
  require_approval: boolean;
  cached_tools: { name: string; description?: string; inputSchema?: Record<string, unknown> }[];
  is_active: boolean;
  access_grants?: AccessGrant[];
  write_access?: boolean;
}

export interface ToolItem {
  id: string;
  user_id?: string | null;
  owner_name?: string;
  name: string;
  description: string;
  code: string;
  specs: { name: string; description: string; parameters: string[] }[];
  valves?: Record<string, unknown>;
  meta?: Record<string, unknown>;
  version: number;
  is_active: boolean;
  access_grants?: AccessGrant[];
  write_access?: boolean;
  updated_at?: number;
}

export interface FunctionItem {
  id: string;
  name: string;
  func_type: string;
  description: string;
  code: string;
  is_active: boolean;
  is_global: boolean;
}

export interface SkillItem {
  id: string;
  user_id?: string | null;
  owner_name?: string;
  name: string;
  command: string;
  description: string;
  content: string;
  attachments?: SkillAttachment[];
  meta?: Record<string, unknown>;
  is_active: boolean;
  access_grants?: AccessGrant[];
  write_access?: boolean;
  updated_at?: number;
}

export interface PromptItem {
  id: string;
  user_id?: string | null;
  owner_name?: string;
  command: string;
  title: string;
  content: string;
  tags?: string[];
  meta?: Record<string, unknown>;
  is_active: boolean;
  access_grants?: AccessGrant[];
  write_access?: boolean;
  updated_at?: number;
}

export interface MemoryItem {
  id: string;
  content: string;
  category: string;
  updated_at: number;
}

export interface ChannelItem {
  id: string;
  name: string;
  description: string;
  is_private: boolean;
  webhook_token?: string | null;
}

export interface ChannelMessageItem {
  id: string;
  channel_id: string;
  user_id?: string | null;
  parent_id?: string | null;
  author_name: string;
  is_ai: boolean;
  model_id?: string | null;
  content: string;
  reactions: Record<string, string[]>;
  created_at: number;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  created_at: number;
  updated_at: number;
}

export interface CalendarEventItem {
  id: string;
  calendar_id: string;
  title: string;
  description: string;
  location: string;
  start_at: number;
  end_at: number;
  all_day: boolean;
  reminder_minutes: number;
}

export interface AutomationItem {
  id: string;
  name: string;
  description: string;
  cron_expr: string;
  prompt: string;
  model_id?: string | null;
  notify_channel_id?: string | null;
  notify_email?: string | null;
  is_active: boolean;
  last_run_at?: number | null;
}

export interface AutomationRunItem {
  id: string;
  status: string;
  output: string;
  error?: string | null;
  started_at: number;
  finished_at?: number | null;
}

export interface NotificationItem {
  id: string;
  title: string;
  content: string;
  category: string;
  link?: string | null;
  is_read: boolean;
  created_at: number;
}

export interface AnalyticsOverview {
  summary: {
    total_users: number;
    active_users_7d: number;
    total_chats: number;
    total_messages: number;
    total_files: number;
    total_kbs: number;
    total_mcps: number;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  top_models: { model: string; count: number }[];
  daily_trend: { date: string; messages: number; active_chats: number }[];
}

export type AnalyticsSource = 'chat' | 'temporary' | 'channel' | 'api' | null;
export type AnalyticsGranularity = '10m' | 'hourly' | '3h' | '6h' | 'daily';

export interface AnalyticsSummaryResponse {
  total_messages: number;
  total_chats: number;
  total_models: number;
  total_users: number;
  total_temporary_calls: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
}

export interface AnalyticsModelEntry {
  model_id: string;
  name: string;
  count: number;
  unique_users: number;
  unique_chats: number;
  temporary_count: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
}

export interface AnalyticsUserEntry {
  user_id: string | null;
  name?: string | null;
  email?: string | null;
  profile_image_url?: string | null;
  count: number;
  temporary_count: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
}

export interface AnalyticsDailyBucket {
  date: string;
  models: Record<string, number>;
}

export interface AnalyticsModelUserRow {
  user_id: string | null;
  name?: string | null;
  email?: string | null;
  profile_image_url?: string | null;
  count: number;
  chat_count: number;
  temporary_count: number;
  unique_chats: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  last_used_at?: number | null;
}

export interface AnalyticsModelUsersResponse {
  model_id: string;
  users: AnalyticsModelUserRow[];
  total: number;
  total_calls: number;
  total_temporary_calls: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
}

export interface AnalyticsUserModelRow {
  model_id: string;
  name: string;
  count: number;
  chat_count: number;
  temporary_count: number;
  unique_chats: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  last_used_at?: number | null;
}

export interface AnalyticsUserModelsResponse {
  user_id: string | null;
  models: AnalyticsUserModelRow[];
  total: number;
  total_calls: number;
  total_temporary_calls: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
}

export interface AnalyticsSessionItem {
  id: string;
  title: string;
  user_id: string | null;
  user_name?: string | null;
  profile_image_url?: string | null;
  folder_name?: string | null;
  prompts: number;
  responses: number;
  recorded_responses: number;
  complete_responses: number;
  tokens: number;
  errors: number;
  started_at: number | null;
  last_active: number | null;
  span_seconds: number | null;
  model_id: string | null;
  model_count: number;
}

export interface AnalyticsSessionOverview {
  sessions: number;
  prompts: number;
  responses: number;
  tokens: number;
  errors: number;
  recorded_responses: number;
  complete_responses: number;
  max_tokens: number;
  token_distribution: number[];
}

export interface AnalyticsSessionsResponse {
  items: AnalyticsSessionItem[];
  total: number;
  has_more: boolean;
  overview: AnalyticsSessionOverview;
}

export interface AnalyticsSessionDetailResponse {
  session: {
    id: string;
    title: string;
    user_id: string | null;
    user_name?: string | null;
    profile_image_url?: string | null;
    prompts: number;
    responses: number;
    tokens: number;
    started_at: number | null;
    last_active: number | null;
  };
  items: {
    id: string;
    model_id: string | null;
    model_name: string;
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
    model_time_ms?: number | null;
    tool_calls: { name: string; status: string }[];
    is_error: boolean;
    created_at: number;
  }[];
}

export type StreamEvent =
  | {
      type: 'meta';
      chat_id: string | null;
      title: string;
      user_message_id: string;
      assistant_message_id: string;
      compacted: boolean;
      sources: ChatSource[];
    }
  | { type: 'delta'; content: string }
  | { type: 'reasoning'; content: string; id?: string; step?: number }
  | { type: 'status'; status: ChatStatusItem }
  | { type: 'sources'; sources: ChatSource[] }
  | { type: 'tool_call'; tool_call: ChatToolCallItem }
  | { type: 'files'; files: ChatAttachmentItem[] }
  | { type: 'title'; chat_id: string | null; title: string }
  | { type: 'usage'; usage: Record<string, number> }
  | { type: 'error'; message: string }
  | {
      type: 'done';
      usage?: Record<string, number>;
      sources?: ChatSource[];
      tool_calls?: ChatToolCallItem[];
      status_history?: ChatStatusItem[];
      attachments?: ChatAttachmentItem[];
    };

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function getToken(): string | null {
  return localStorage.getItem('ibot_token');
}

export async function fetchAuthenticatedBlobUrl(url: string): Promise<{
  blobUrl: string;
  contentType: string;
}> {
  const token = getToken();
  const headers = new Headers();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(url, { headers, credentials: 'include' });
  if (!res.ok) {
    throw new Error(`Failed to load file (${res.status})`);
  }
  const blob = await res.blob();
  return {
    blobUrl: URL.createObjectURL(blob),
    contentType: res.headers.get('content-type') || blob.type || '',
  };
}

export async function downloadAuthenticatedFile(
  url: string,
  fallbackFilename = 'download'
): Promise<void> {
  const token = getToken();
  const headers = new Headers();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(url, { headers, credentials: 'include' });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  let filename = fallbackFilename;
  const cd = res.headers.get('content-disposition') || '';
  const utf8Match = cd.match(/filename\*=UTF-8''([^;\n]+)/i);
  const plainMatch = cd.match(/filename="?([^";\n]+)"?/i);
  if (utf8Match?.[1]) {
    try {
      filename = decodeURIComponent(utf8Match[1]);
    } catch {
      filename = utf8Match[1];
    }
  } else if (plainMatch?.[1]) {
    filename = plainMatch[1];
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (typeof data?.detail === 'string') {
        detail = data.detail;
      } else if (Array.isArray(data?.detail) && data.detail[0]?.msg) {
        detail = data.detail[0].msg;
      }
    } catch {
      // ignore non-JSON
    }
    throw new ApiError(detail, res.status);
  }

  return (await res.json()) as T;
}

export async function* streamChatCompletion(
  payload: {
    chat_id?: string | null;
    model_id: string;
    prompt: string;
    parent_id?: string | null;
    temporary?: boolean;
    web_search?: boolean;
    web_search_engine?: string | null;
    knowledge_ids?: string[];
    skill_ids?: string[];
    tool_ids?: string[];
    mcp_server_ids?: string[];
    attachments?: { id?: string; filename: string; size_bytes?: number }[];
    history_messages?: {
      role: string;
      content: string;
      attachments?: { id?: string; filename: string; size_bytes?: number }[];
    }[];
  },
  signal?: AbortSignal
): AsyncGenerator<StreamEvent> {
  const token = getToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const resp = await fetch('/api/v1/chats/completions', {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify(payload),
    signal,
  });

  if (!resp.ok || !resp.body) {
    throw new ApiError(`Completion failed (${resp.status})`, resp.status);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr || jsonStr === '[DONE]') continue;
      try {
        yield JSON.parse(jsonStr) as StreamEvent;
      } catch {
        // ignore malformed chunk
      }
    }
  }
}

export const api = {
  getConfig: () => apiRequest<PublicConfig>('/api/config'),
  getHealth: () => apiRequest<Record<string, unknown>>('/api/health'),

  // Auth & Profile
  signIn: (email: string, password: string) =>
    apiRequest<AuthResponse>('/api/v1/auths/signin', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  signUp: (name: string, email: string, password: string) =>
    apiRequest<AuthResponse>('/api/v1/auths/signup', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    }),
  verifyMfaChallenge: (mfa_token: string, code: string) =>
    apiRequest<AuthResponse>('/api/v1/auths/mfa/challenge', {
      method: 'POST',
      body: JSON.stringify({ mfa_token, code }),
    }),
  signOut: () => apiRequest<{ status: string }>('/api/v1/auths/signout', { method: 'POST' }),
  getMe: () => apiRequest<UserProfile>('/api/v1/auths/me'),
  updateMe: (payload: {
    name?: string;
    profile_image_url?: string | null;
    settings?: Record<string, unknown>;
    info?: Record<string, unknown>;
  }) =>
    apiRequest<UserProfile>('/api/v1/auths/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updatePassword: (current_password: string, new_password: string) =>
    apiRequest<{ status: string }>('/api/v1/auths/me/password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    }),
  getApiKey: () => apiRequest<{ api_key: string | null }>('/api/v1/auths/api-key'),
  createApiKey: () => apiRequest<{ api_key: string }>('/api/v1/auths/api-key', { method: 'POST' }),
  revokeApiKey: () => apiRequest<{ status: string }>('/api/v1/auths/api-key', { method: 'DELETE' }),
  testUserNotificationEmail: (to_email?: string) =>
    apiRequest<{ status: string; to: string }>('/api/v1/auths/notifications/test-email', {
      method: 'POST',
      body: JSON.stringify({ to_email: to_email || null }),
    }),
  testUserNotificationWebhook: (url: string) =>
    apiRequest<{ ok: boolean; status_code: number }>('/api/v1/auths/notifications/test-webhook', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  getSessions: () => apiRequest<SessionItem[]>('/api/v1/auths/sessions'),
  revokeSession: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/auths/sessions/${id}`, { method: 'DELETE' }),
  setupMfa: () =>
    apiRequest<{ secret: string; otpauth_uri: string; qr_data_url: string }>(
      '/api/v1/auths/mfa/setup',
      { method: 'POST' }
    ),
  enableMfa: (code: string) =>
    apiRequest<{ status: string; mfa_enabled: boolean }>('/api/v1/auths/mfa/enable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  disableMfa: (code: string) =>
    apiRequest<{ status: string; mfa_enabled: boolean }>('/api/v1/auths/mfa/disable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  getTerms: () => apiRequest<PublicConfig['ai_terms']>('/api/v1/terms/'),
  getTermsStats: () => apiRequest<AiTermsStats>('/api/v1/terms/stats'),
  toggleTermsEnabled: (enabled: boolean) =>
    apiRequest<PublicConfig['ai_terms']>('/api/v1/terms/enabled', {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),
  acceptTerms: () =>
    apiRequest<{ status: string; version: string }>('/api/v1/terms/accept', { method: 'POST' }),
  updateTerms: (payload: PublicConfig['ai_terms'] & { bump_version?: boolean }) =>
    apiRequest<PublicConfig['ai_terms']>('/api/v1/terms/', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Admin Users & Groups & Logs + Sharing Directory
  listUserDirectory: (q = '') =>
    apiRequest<DirectoryUserItem[]>(`/api/v1/users/directory?q=${encodeURIComponent(q)}`),
  listGroupDirectory: () => apiRequest<DirectoryGroupItem[]>('/api/v1/groups/directory'),
  listUsers: (q = '') =>
    apiRequest<UserProfile[]>(`/api/v1/users/?q=${encodeURIComponent(q)}&limit=200`),
  createUser: (payload: { name: string; email: string; password: string; role: string }) =>
    apiRequest<UserProfile>('/api/v1/users/', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateUser: (
    id: string,
    payload: { name?: string; email?: string; password?: string; role?: string; is_active?: boolean }
  ) =>
    apiRequest<UserProfile>(`/api/v1/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteUser: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/users/${id}`, { method: 'DELETE' }),

  listGroups: () => apiRequest<GroupItem[]>('/api/v1/groups/'),
  getDefaultPermissions: () =>
    apiRequest<Record<string, Record<string, boolean>>>('/api/v1/groups/default-permissions'),
  updateDefaultPermissions: (payload: Record<string, Record<string, boolean>>) =>
    apiRequest<Record<string, Record<string, boolean>>>('/api/v1/groups/default-permissions', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  createGroup: (payload: {
    name: string;
    description: string;
    parent_group_id?: string | null;
    permissions?: Record<string, unknown>;
  }) =>
    apiRequest<GroupItem>('/api/v1/groups/', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateGroup: (
    id: string,
    payload: {
      name?: string;
      description?: string;
      parent_group_id?: string | null;
      permissions?: Record<string, unknown>;
    }
  ) =>
    apiRequest<GroupItem>(`/api/v1/groups/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateGroupMembers: (groupId: string, userIds: string[]) =>
    apiRequest<GroupItem>(`/api/v1/groups/${groupId}/members`, {
      method: 'PUT',
      body: JSON.stringify({ user_ids: userIds }),
    }),
  deleteGroup: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/groups/${id}`, { method: 'DELETE' }),

  listUnifiedLogs: (params: {
    category?: UnifiedLogCategory;
    module?: string;
    status?: string;
    q?: string;
    start_time?: number;
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.category) qs.set('category', params.category);
    if (params.module) qs.set('module', params.module);
    if (params.status) qs.set('status', params.status);
    if (params.q) qs.set('q', params.q);
    if (params.start_time) qs.set('start_time', String(params.start_time));
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    return apiRequest<UnifiedLogsResponse>(`/api/v1/logs/entries?${qs.toString()}`);
  },
  exportUnifiedLogsCsv: async (payload: {
    ids?: string[];
    category?: string;
    module?: string;
    status?: string;
    q?: string;
    start_time?: number;
  }) => {
    const token = getToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch('/api/v1/logs/export', {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Export failed (${res.status})`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ibot-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  },
  deleteUnifiedLogs: (ids: string[]) =>
    apiRequest<{ deleted: number }>('/api/v1/logs/delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  listLoginLogs: () => apiRequest<LoginLogItem[]>('/api/v1/logs/login'),
  listOperationLogs: () => apiRequest<OperationLogItem[]>('/api/v1/logs/operations'),

  // Connections & Models
  listConnections: () => apiRequest<ModelConnectionItem[]>('/api/v1/connections/'),
  verifyConnection: (payload: {
    base_url: string;
    api_key?: string;
    provider_type?: string;
    extra_headers?: Record<string, string>;
  }) =>
    apiRequest<{ ok: boolean; count: number; models?: { id: string; name: string }[]; error?: string }>(
      '/api/v1/connections/verify',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  createConnection: (payload: {
    name: string;
    base_url: string;
    api_key: string;
    provider_type?: string;
    extra_headers?: Record<string, string>;
    config?: Record<string, unknown>;
    is_active?: boolean;
  }) =>
    apiRequest<ModelConnectionItem>('/api/v1/connections/', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateConnection: (
    id: string,
    payload: {
      name: string;
      base_url: string;
      api_key?: string;
      provider_type?: string;
      extra_headers?: Record<string, string>;
      config?: Record<string, unknown>;
      is_active?: boolean;
    }
  ) =>
    apiRequest<ModelConnectionItem>(`/api/v1/connections/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ api_key: '', ...payload }),
    }),
  syncConnection: (id: string) =>
    apiRequest<{ status: string; count: number }>(`/api/v1/connections/${id}/sync`, {
      method: 'POST',
    }),
  deleteConnection: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/connections/${id}`, { method: 'DELETE' }),

  listModelGroups: () => apiRequest<ModelGroupItem[]>('/api/v1/models/groups'),
  createModelGroup: (payload: {
    name: string;
    description?: string;
    position?: number;
    access_grants?: AccessGrant[];
  }) =>
    apiRequest<ModelGroupItem>('/api/v1/models/groups', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateModelGroup: (
    id: string,
    payload: {
      name: string;
      description?: string;
      position?: number;
      access_grants?: AccessGrant[];
    }
  ) =>
    apiRequest<ModelGroupItem>(`/api/v1/models/groups/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateModelGroupAccess: (id: string, access_grants: AccessGrant[]) =>
    apiRequest<ModelGroupItem>(`/api/v1/models/groups/${id}/access`, {
      method: 'PUT',
      body: JSON.stringify({ access_grants }),
    }),
  reorderModelGroups: (group_ids: string[]) =>
    apiRequest<{ status: string }>('/api/v1/models/groups/reorder', {
      method: 'POST',
      body: JSON.stringify({ group_ids }),
    }),
  deleteModelGroup: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/models/groups/${id}`, { method: 'DELETE' }),

  listModels: (includeInactive = false) =>
    apiRequest<ModelItem[]>(`/api/v1/models/?include_inactive=${includeInactive}`),
  upsertModel: (payload: Partial<ModelItem> & { id: string; name: string; commit_message?: string }) =>
    apiRequest<ModelItem>('/api/v1/models/', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateModelAccess: (id: string, access_grants: AccessGrant[]) =>
    apiRequest<ModelItem & { removed_from_groups?: string[] }>(
      `/api/v1/models/${encodeURIComponent(id)}/access`,
      {
        method: 'PUT',
        body: JSON.stringify({ access_grants }),
      }
    ),
  listModelVersions: (id: string) =>
    apiRequest<ResourceVersionItem[]>(
      `/api/v1/models/${encodeURIComponent(id)}/versions`
    ),
  promoteModelVersion: (id: string, versionId: string) =>
    apiRequest<ModelItem>(
      `/api/v1/models/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/promote`,
      { method: 'POST' }
    ),
  deleteModel: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/models/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  reorderModels: (model_ids: string[]) =>
    apiRequest<{ status: string }>('/api/v1/models/reorder', {
      method: 'POST',
      body: JSON.stringify({ model_ids }),
    }),
  setAllModelsVisibility: (is_active: boolean) =>
    apiRequest<{ status: string; count: number }>('/api/v1/models/visibility', {
      method: 'POST',
      body: JSON.stringify({ is_active }),
    }),
  resetAllModels: () =>
    apiRequest<{ status: string; count: number }>('/api/v1/models/reset-all', {
      method: 'POST',
    }),

  // Chats & Folders
  listFolders: () => apiRequest<FolderItem[]>('/api/v1/chats/folders'),
  createFolder: (name: string) =>
    apiRequest<FolderItem>('/api/v1/chats/folders', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  updateFolder: (id: string, payload: { name?: string; description?: string; is_expanded?: boolean }) =>
    apiRequest<FolderItem>(`/api/v1/chats/folders/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteFolder: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/chats/folders/${id}`, { method: 'DELETE' }),

  listChats: (q = '', archived = false) =>
    apiRequest<ChatSummary[]>(
      `/api/v1/chats/?q=${encodeURIComponent(q)}&archived=${archived ? 'true' : 'false'}`
    ),
  createChat: (payload: { title?: string; model_id?: string | null; folder_id?: string | null }) =>
    apiRequest<ChatSummary>('/api/v1/chats/', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  exportUserChats: (archived?: boolean) =>
    apiRequest<Record<string, unknown>[]>(
      archived === undefined
        ? '/api/v1/chats/export'
        : `/api/v1/chats/export?archived=${archived ? 'true' : 'false'}`
    ),
  importUserChats: (chats: Record<string, unknown>[]) =>
    apiRequest<{ status: string; imported: number }>('/api/v1/chats/import', {
      method: 'POST',
      body: JSON.stringify({ chats }),
    }),
  archiveAllChats: () =>
    apiRequest<{ status: string; count: number }>('/api/v1/chats/archive-all', { method: 'POST' }),
  unarchiveAllChats: () =>
    apiRequest<{ status: string; count: number }>('/api/v1/chats/unarchive-all', {
      method: 'POST',
    }),
  deleteAllChats: () =>
    apiRequest<{ status: string; deleted: number }>('/api/v1/chats/all', { method: 'DELETE' }),
  listSharedChats: () => apiRequest<SharedChatItem[]>('/api/v1/chats/shared'),
  deleteSharedChat: (shareId: string) =>
    apiRequest<{ status: string }>(`/api/v1/chats/shared/${shareId}`, { method: 'DELETE' }),
  getChat: (id: string) =>
    apiRequest<ChatSummary & { messages: ChatMessageItem[] }>(`/api/v1/chats/${id}`),
  updateChat: (
    id: string,
    payload: Partial<Pick<ChatSummary, 'title' | 'folder_id' | 'pinned' | 'archived' | 'tags'>>
  ) =>
    apiRequest<ChatSummary>(`/api/v1/chats/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteChat: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/chats/${id}`, { method: 'DELETE' }),
  shareChat: (id: string) =>
    apiRequest<{ share_id: string; url: string }>(`/api/v1/chats/${id}/share`, { method: 'POST' }),
  cloneChat: (id: string) =>
    apiRequest<ChatSummary>(`/api/v1/chats/${id}/clone`, { method: 'POST' }),
  generateChatTitle: (id: string) =>
    apiRequest<ChatSummary>(`/api/v1/chats/${id}/generate-title`, { method: 'POST' }),
  regenerateChatTitles: (limit = 40) =>
    apiRequest<{ updated: number; chats: ChatSummary[] }>(
      `/api/v1/chats/regenerate-titles?limit=${limit}`,
      { method: 'POST' }
    ),
  getSharedChat: (shareId: string) =>
    apiRequest<{ id: string; title: string; messages: ChatMessageItem[]; created_at: number }>(
      `/api/v1/chats/shared/${shareId}`
    ),
  setFeedback: (chatId: string, msgId: string, feedback: number | null) =>
    apiRequest<{ status: string; feedback: number | null }>(
      `/api/v1/chats/${chatId}/messages/${msgId}/feedback`,
      { method: 'POST', body: JSON.stringify({ feedback }) }
    ),

  // Files & Knowledge
  listFiles: () => apiRequest<UploadedFileItem[]>('/api/v1/files/'),
  deleteFile: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/files/${id}`, { method: 'DELETE' }),
  uploadFile: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiRequest<UploadedFileItem>('/api/v1/files/upload', { method: 'POST', body: fd });
  },
  previewFile: (fileId: string, opts?: { sheet?: string; innerPath?: string }) => {
    const qs = new URLSearchParams();
    if (opts?.sheet) qs.set('sheet', opts.sheet);
    if (opts?.innerPath) qs.set('inner_path', opts.innerPath);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<FilePreviewPayload>(`/api/v1/files/${encodeURIComponent(fileId)}/preview${suffix}`);
  },
  listKnowledge: (source?: 'local' | 'external') =>
    apiRequest<KnowledgeBaseItem[]>(
      source ? `/api/v1/knowledge/?source=${encodeURIComponent(source)}` : '/api/v1/knowledge/'
    ),
  listExternalKnowledgeConnections: () =>
    apiRequest<{ items: ExternalKnowledgeConnection[]; total: number }>(
      '/api/v1/knowledge/external/connections'
    ),
  updateExternalKnowledgeConnection: (
    connId: string,
    payload: {
      name: string;
      provider: string;
      endpoint: string;
      auth_config?: Record<string, string> | null;
      config?: Record<string, unknown>;
      capabilities?: Record<string, unknown>;
      enabled: boolean;
    }
  ) =>
    apiRequest<ExternalKnowledgeConnection>(
      `/api/v1/knowledge/external/connections/${encodeURIComponent(connId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),
  deleteExternalKnowledgeConnection: (connId: string) =>
    apiRequest<{ status: string }>(
      `/api/v1/knowledge/external/connections/${encodeURIComponent(connId)}`,
      { method: 'DELETE' }
    ),
  testExternalKnowledgeSource: (payload: {
    connection_id?: string | null;
    connection: {
      name: string;
      provider: string;
      endpoint: string;
      auth_config?: Record<string, string> | null;
      config?: Record<string, unknown>;
      capabilities?: Record<string, unknown>;
      enabled?: boolean;
    };
    source: ExternalKnowledgeSourceConfig;
    query: string;
    count?: number;
  }) =>
    apiRequest<ExternalRetrievalTestResult>('/api/v1/knowledge/external/source/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createExternalKnowledgeSource: (payload: {
    name: string;
    description?: string;
    connection_id?: string | null;
    connection?: {
      name: string;
      provider: string;
      endpoint: string;
      auth_config?: Record<string, string> | null;
      config?: Record<string, unknown>;
      capabilities?: Record<string, unknown>;
      enabled?: boolean;
    };
    source: ExternalKnowledgeSourceConfig;
    access_grants?: AccessGrant[];
    test_query: string;
    test_count?: number;
  }) =>
    apiRequest<KnowledgeBaseItem>('/api/v1/knowledge/external/source/create', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateExternalKnowledgeSource: (
    kbId: string,
    payload: {
      name: string;
      description?: string;
      connection: {
        name: string;
        provider: string;
        endpoint: string;
        auth_config?: Record<string, string> | null;
        config?: Record<string, unknown>;
        capabilities?: Record<string, unknown>;
        enabled?: boolean;
      };
      source: ExternalKnowledgeSourceConfig;
      access_grants?: AccessGrant[];
      test_query: string;
      test_count?: number;
    }
  ) =>
    apiRequest<KnowledgeBaseItem>(
      `/api/v1/knowledge/external/source/${encodeURIComponent(kbId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),
  createKnowledge: (payload: {
    name: string;
    description?: string;
    vector_db: 'pgvector' | 'chroma' | 'milvus' | 'qdrant';
    chunk_size?: number;
    chunk_overlap?: number;
    is_external?: boolean;
    external_config?: Record<string, string>;
    meta?: Record<string, unknown>;
    access_grants?: AccessGrant[];
  }) =>
    apiRequest<KnowledgeBaseItem>('/api/v1/knowledge/', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateKnowledge: (
    id: string,
    payload: {
      name?: string;
      description?: string;
      chunk_size?: number;
      chunk_overlap?: number;
      is_external?: boolean;
      external_config?: Record<string, string>;
      meta?: Record<string, unknown>;
    }
  ) =>
    apiRequest<KnowledgeBaseItem>(`/api/v1/knowledge/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateKnowledgeAccess: (id: string, access_grants: AccessGrant[]) =>
    apiRequest<{ id: string; access_grants: AccessGrant[] }>(`/api/v1/knowledge/${id}/access`, {
      method: 'PUT',
      body: JSON.stringify({ access_grants }),
    }),
  getKnowledgeDetail: (id: string) => apiRequest<KnowledgeDetail>(`/api/v1/knowledge/${id}`),
  createKnowledgeDir: (kbId: string, name: string, parent_id?: string | null) =>
    apiRequest<{ id: string; parent_id?: string | null; name: string }>(
      `/api/v1/knowledge/${kbId}/directories`,
      {
        method: 'POST',
        body: JSON.stringify({ name, parent_id }),
      }
    ),
  updateKnowledgeDir: (kbId: string, dirId: string, payload: { name?: string; parent_id?: string | null }) =>
    apiRequest<{ id: string; parent_id?: string | null; name: string }>(
      `/api/v1/knowledge/${kbId}/directories/${dirId}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),
  deleteKnowledgeDir: (kbId: string, dirId: string) =>
    apiRequest<{ status: string }>(`/api/v1/knowledge/${kbId}/directories/${dirId}`, {
      method: 'DELETE',
    }),
  attachFileToKnowledge: (kbId: string, file_id: string, directory_id?: string | null) =>
    apiRequest<{ status: string; chunk_count: number; error?: string }>(
      `/api/v1/knowledge/${kbId}/files`,
      { method: 'POST', body: JSON.stringify({ file_id, directory_id }) }
    ),
  ingestWebpageToKnowledge: (kbId: string, url: string, directory_id?: string | null) =>
    apiRequest<{ file_id: string; filename: string; status: string; chunk_count: number; error?: string }>(
      `/api/v1/knowledge/${kbId}/webpage`,
      { method: 'POST', body: JSON.stringify({ url, directory_id }) }
    ),
  getKnowledgeFileContent: (kbId: string, fileId: string) =>
    apiRequest<{
      file_id: string;
      filename: string;
      content_type: string;
      size_bytes: number;
      content: string;
      chunk_count: number;
      status: string;
    }>(`/api/v1/knowledge/${kbId}/files/${fileId}/content`),
  updateKnowledgeFileContent: (kbId: string, fileId: string, content: string) =>
    apiRequest<{ file_id: string; content: string; chunk_count: number; status: string }>(
      `/api/v1/knowledge/${kbId}/files/${fileId}/content`,
      { method: 'PUT', body: JSON.stringify({ content }) }
    ),
  resetKnowledge: (kbId: string) =>
    apiRequest<{ status: string }>(`/api/v1/knowledge/${kbId}/reset`, { method: 'POST' }),
  removeFileFromKnowledge: (kbId: string, fileId: string) =>
    apiRequest<{ status: string }>(`/api/v1/knowledge/${kbId}/files/${fileId}`, {
      method: 'DELETE',
    }),
  queryKnowledge: (kbId: string, query: string, top_k = 5) =>
    apiRequest<{
      query: string;
      results: ExternalRetrievalHit[];
      latency_ms?: number;
      external?: boolean;
    }>(`/api/v1/knowledge/${kbId}/query`, {
      method: 'POST',
      body: JSON.stringify({ query, top_k }),
    }),
  deleteKnowledge: (kbId: string) =>
    apiRequest<{ status: string }>(`/api/v1/knowledge/${kbId}`, { method: 'DELETE' }),
  webSearch: (query: string, engine?: 'tavily' | 'searxng') =>
    apiRequest<{ query: string; results: { title: string; url: string; snippet: string }[] }>(
      '/api/v1/knowledge/web-search',
      { method: 'POST', body: JSON.stringify({ query, engine }) }
    ),

  // Extensions: MCP, Tools, Functions, Skills, Prompts, Memories
  listMcpServers: () => apiRequest<McpServerItem[]>('/api/v1/extensions/mcp'),
  resolveToolApproval: (approvalId: string, action: 'approve' | 'approve_all' | 'reject') =>
    apiRequest<{ status: string; approval_id: string; action: string }>(
      `/api/v1/chats/tool-approvals/${encodeURIComponent(approvalId)}`,
      { method: 'POST', body: JSON.stringify({ action }) }
    ),
  testMcpConnection: (payload: {
    url: string;
    auth_type?: string;
    auth_token?: string;
    headers?: Record<string, string>;
  }) =>
    apiRequest<{ ok: boolean; count: number; tools: { name: string; description?: string }[] }>(
      '/api/v1/extensions/mcp/test',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  createMcpServer: (payload: {
    name: string;
    url: string;
    transport?: string;
    auth_type?: string;
    auth_token?: string;
    headers?: Record<string, string>;
    require_approval?: boolean;
    access_grants?: AccessGrant[];
  }) =>
    apiRequest<McpServerItem>('/api/v1/extensions/mcp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  syncMcpServer: (id: string) =>
    apiRequest<{ status: string; count: number }>(`/api/v1/extensions/mcp/${id}/sync`, {
      method: 'POST',
    }),
  invokeMcpTool: (id: string, tool_name: string, args: Record<string, unknown>) =>
    apiRequest<{ result: unknown }>(`/api/v1/extensions/mcp/${id}/invoke`, {
      method: 'POST',
      body: JSON.stringify({ tool_name, arguments: args }),
    }),
  updateMcpServer: (
    id: string,
    payload: {
      name?: string;
      url?: string;
      transport?: string;
      auth_type?: string;
      auth_token?: string;
      headers?: Record<string, string>;
      require_approval?: boolean;
      is_active?: boolean;
    }
  ) =>
    apiRequest<McpServerItem>(`/api/v1/extensions/mcp/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateMcpAccess: (id: string, access_grants: AccessGrant[]) =>
    apiRequest<McpServerItem>(`/api/v1/extensions/mcp/${id}/access`, {
      method: 'PUT',
      body: JSON.stringify({ access_grants }),
    }),
  deleteMcpServer: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/extensions/mcp/${id}`, { method: 'DELETE' }),

  listTools: () => apiRequest<ToolItem[]>('/api/v1/extensions/tools'),
  createTool: (payload: {
    name: string;
    description?: string;
    code: string;
    meta?: Record<string, unknown>;
    access_grants?: AccessGrant[];
    commit_message?: string;
  }) =>
    apiRequest<ToolItem>('/api/v1/extensions/tools', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importToolFromUrl: (url: string) =>
    apiRequest<ToolItem>('/api/v1/extensions/tools/import-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  cloneTool: (id: string) =>
    apiRequest<ToolItem>(`/api/v1/extensions/tools/${id}/clone`, { method: 'POST' }),
  getToolValvesSpec: (id: string) =>
    apiRequest<{ spec: ValvesSpec | null; valves: Record<string, unknown> }>(
      `/api/v1/extensions/tools/${id}/valves/spec`
    ),
  updateToolValves: (id: string, valves: Record<string, unknown>) =>
    apiRequest<{ id: string; valves: Record<string, unknown> }>(
      `/api/v1/extensions/tools/${id}/valves`,
      { method: 'POST', body: JSON.stringify({ valves }) }
    ),
  listToolVersions: (id: string) =>
    apiRequest<ResourceVersionItem[]>(`/api/v1/extensions/tools/${id}/versions`),
  promoteToolVersion: (id: string, versionId: string) =>
    apiRequest<ToolItem>(`/api/v1/extensions/tools/${id}/versions/${versionId}/promote`, {
      method: 'POST',
    }),
  updateTool: (
    id: string,
    payload: {
      name?: string;
      description?: string;
      code?: string;
      meta?: Record<string, unknown>;
      is_active?: boolean;
      commit_message?: string;
    }
  ) =>
    apiRequest<ToolItem>(`/api/v1/extensions/tools/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateToolAccess: (id: string, access_grants: AccessGrant[]) =>
    apiRequest<{ id: string; access_grants: AccessGrant[] }>(`/api/v1/extensions/tools/${id}/access`, {
      method: 'PUT',
      body: JSON.stringify({ access_grants }),
    }),
  executeTool: (
    id: string,
    method: string,
    args: Record<string, unknown>,
    fileIds?: string[]
  ) =>
    apiRequest<{ output: unknown }>(`/api/v1/extensions/tools/${id}/execute`, {
      method: 'POST',
      body: JSON.stringify({
        method,
        arguments: args,
        ...(fileIds && fileIds.length > 0 ? { file_ids: fileIds } : {}),
      }),
    }),
  deleteTool: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/extensions/tools/${id}`, { method: 'DELETE' }),

  listFunctions: () => apiRequest<FunctionItem[]>('/api/v1/extensions/functions'),
  createFunction: (payload: {
    name: string;
    func_type: string;
    description?: string;
    code: string;
    is_global?: boolean;
  }) =>
    apiRequest<FunctionItem>('/api/v1/extensions/functions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteFunction: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/extensions/functions/${id}`, { method: 'DELETE' }),

  listSkills: () => apiRequest<SkillItem[]>('/api/v1/extensions/skills'),
  createSkill: (payload: {
    name: string;
    command: string;
    description?: string;
    content: string;
    attachments?: SkillAttachment[];
    meta?: Record<string, unknown>;
    access_grants?: AccessGrant[];
    commit_message?: string;
  }) =>
    apiRequest<SkillItem>('/api/v1/extensions/skills', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importSkillBundle: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiRequest<SkillItem>('/api/v1/extensions/skills/import-bundle', {
      method: 'POST',
      body: fd,
    });
  },
  importSkillFromUrl: (url: string) =>
    apiRequest<SkillItem>('/api/v1/extensions/skills/import-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  cloneSkill: (id: string) =>
    apiRequest<SkillItem>(`/api/v1/extensions/skills/${id}/clone`, { method: 'POST' }),
  listSkillVersions: (id: string) =>
    apiRequest<ResourceVersionItem[]>(`/api/v1/extensions/skills/${id}/versions`),
  promoteSkillVersion: (id: string, versionId: string) =>
    apiRequest<SkillItem>(`/api/v1/extensions/skills/${id}/versions/${versionId}/promote`, {
      method: 'POST',
    }),
  updateSkill: (
    id: string,
    payload: {
      name?: string;
      command?: string;
      description?: string;
      content?: string;
      attachments?: SkillAttachment[];
      meta?: Record<string, unknown>;
      is_active?: boolean;
      commit_message?: string;
    }
  ) =>
    apiRequest<SkillItem>(`/api/v1/extensions/skills/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateSkillAccess: (id: string, access_grants: AccessGrant[]) =>
    apiRequest<{ id: string; access_grants: AccessGrant[] }>(`/api/v1/extensions/skills/${id}/access`, {
      method: 'PUT',
      body: JSON.stringify({ access_grants }),
    }),
  deleteSkill: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/extensions/skills/${id}`, { method: 'DELETE' }),

  listPrompts: () => apiRequest<PromptItem[]>('/api/v1/extensions/prompts'),
  createPrompt: (payload: {
    command: string;
    title: string;
    content: string;
    tags?: string[];
    meta?: Record<string, unknown>;
    is_active?: boolean;
    access_grants?: AccessGrant[];
    commit_message?: string;
  }) =>
    apiRequest<PromptItem>('/api/v1/extensions/prompts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  clonePrompt: (id: string) =>
    apiRequest<PromptItem>(`/api/v1/extensions/prompts/${id}/clone`, { method: 'POST' }),
  listPromptVersions: (id: string) =>
    apiRequest<ResourceVersionItem[]>(`/api/v1/extensions/prompts/${id}/versions`),
  promotePromptVersion: (id: string, versionId: string) =>
    apiRequest<PromptItem>(`/api/v1/extensions/prompts/${id}/versions/${versionId}/promote`, {
      method: 'POST',
    }),
  updatePrompt: (
    id: string,
    payload: {
      command?: string;
      title?: string;
      content?: string;
      tags?: string[];
      meta?: Record<string, unknown>;
      is_active?: boolean;
      commit_message?: string;
    }
  ) =>
    apiRequest<PromptItem>(`/api/v1/extensions/prompts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updatePromptAccess: (id: string, access_grants: AccessGrant[]) =>
    apiRequest<{ id: string; access_grants: AccessGrant[] }>(`/api/v1/extensions/prompts/${id}/access`, {
      method: 'PUT',
      body: JSON.stringify({ access_grants }),
    }),
  deletePrompt: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/extensions/prompts/${id}`, { method: 'DELETE' }),

  // Web Apps & Web App Groups
  listWebAppGroups: () => apiRequest<WebAppGroupItem[]>('/api/v1/apps/groups'),
  createWebAppGroup: (payload: {
    name: string;
    description?: string;
    position?: number;
    access_grants?: AccessGrant[];
  }) =>
    apiRequest<WebAppGroupItem>('/api/v1/apps/groups', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  reorderWebAppGroups: (group_ids: string[]) =>
    apiRequest<{ status: string }>('/api/v1/apps/groups/reorder', {
      method: 'POST',
      body: JSON.stringify({ group_ids }),
    }),
  updateWebAppGroup: (
    id: string,
    payload: {
      name: string;
      description?: string;
      position?: number;
      access_grants?: AccessGrant[];
    }
  ) =>
    apiRequest<WebAppGroupItem>(`/api/v1/apps/groups/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateWebAppGroupAccess: (id: string, access_grants: AccessGrant[]) =>
    apiRequest<WebAppGroupItem>(`/api/v1/apps/groups/${id}/access`, {
      method: 'PUT',
      body: JSON.stringify({ access_grants }),
    }),
  deleteWebAppGroup: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/apps/groups/${id}`, { method: 'DELETE' }),

  listWebApps: () => apiRequest<WebAppItem[]>('/api/v1/apps/'),
  createWebApp: (payload: {
    name: string;
    url: string;
    description?: string;
    group_id?: string | null;
    show_in_sidebar?: boolean;
    access_grants?: AccessGrant[];
  }) =>
    apiRequest<WebAppItem>('/api/v1/apps/', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateWebApp: (
    id: string,
    payload: {
      name?: string;
      url?: string;
      description?: string;
      group_id?: string | null;
      clear_group?: boolean;
      show_in_sidebar?: boolean;
      is_active?: boolean;
      access_grants?: AccessGrant[];
    }
  ) =>
    apiRequest<WebAppItem>(`/api/v1/apps/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  setWebAppSidebar: (id: string, in_sidebar: boolean) =>
    apiRequest<{ id: string; in_sidebar: boolean }>(`/api/v1/apps/${id}/sidebar`, {
      method: 'PUT',
      body: JSON.stringify({ in_sidebar }),
    }),
  updateWebAppAccess: (id: string, access_grants: AccessGrant[]) =>
    apiRequest<WebAppItem & { removed_from_groups?: string[] }>(`/api/v1/apps/${id}/access`, {
      method: 'PUT',
      body: JSON.stringify({ access_grants }),
    }),
  createWebAppHandoff: (id: string) =>
    apiRequest<{ url: string; handoff: boolean; handoff_url: string; original_url?: string }>(
      `/api/v1/apps/${id}/handoff`,
      { method: 'POST' }
    ),
  deleteWebApp: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/apps/${id}`, { method: 'DELETE' }),

  listMemories: () => apiRequest<MemoryItem[]>('/api/v1/extensions/memories'),
  createMemory: (content: string, category = 'general') =>
    apiRequest<MemoryItem>('/api/v1/extensions/memories', {
      method: 'POST',
      body: JSON.stringify({ content, category }),
    }),
  updateMemory: (id: string, content: string, category = 'general') =>
    apiRequest<MemoryItem>(`/api/v1/extensions/memories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ content, category }),
    }),
  clearAllMemories: () =>
    apiRequest<{ status: string; deleted: number }>('/api/v1/extensions/memories', {
      method: 'DELETE',
    }),
  deleteMemory: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/extensions/memories/${id}`, { method: 'DELETE' }),

  // Collaboration: Channels, Notes, Calendar, Automations, Notifications
  listChannels: () => apiRequest<ChannelItem[]>('/api/v1/channels/'),
  createChannel: (payload: { name: string; description?: string; is_private?: boolean }) =>
    apiRequest<ChannelItem>('/api/v1/channels/', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listChannelMessages: (channelId: string) =>
    apiRequest<ChannelMessageItem[]>(`/api/v1/channels/${channelId}/messages`),
  postChannelMessage: (
    channelId: string,
    payload: { content: string; model_id?: string; invoke_ai?: boolean }
  ) =>
    apiRequest<{ message: ChannelMessageItem; ai_reply?: ChannelMessageItem | null }>(
      `/api/v1/channels/${channelId}/messages`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  reactChannelMessage: (channelId: string, messageId: string, emoji: string) =>
    apiRequest<{ reactions: Record<string, string[]> }>(
      `/api/v1/channels/${channelId}/messages/${messageId}/react`,
      { method: 'POST', body: JSON.stringify({ emoji }) }
    ),

  listNotes: (q = '') => apiRequest<NoteItem[]>(`/api/v1/notes/?q=${encodeURIComponent(q)}`),
  createNote: (payload: { title: string; content: string; pinned?: boolean; tags?: string[] }) =>
    apiRequest<NoteItem>('/api/v1/notes/', { method: 'POST', body: JSON.stringify(payload) }),
  updateNote: (
    id: string,
    payload: { title: string; content: string; pinned?: boolean; tags?: string[] }
  ) =>
    apiRequest<NoteItem>(`/api/v1/notes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteNote: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/notes/${id}`, { method: 'DELETE' }),

  listCalendarEvents: () =>
    apiRequest<{ calendar_id: string; events: CalendarEventItem[] }>('/api/v1/calendars/events'),
  createCalendarEvent: (payload: {
    title: string;
    description?: string;
    location?: string;
    start_at: number;
    end_at: number;
    all_day?: boolean;
  }) =>
    apiRequest<CalendarEventItem>('/api/v1/calendars/events', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteCalendarEvent: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/calendars/events/${id}`, { method: 'DELETE' }),

  listAutomations: () => apiRequest<AutomationItem[]>('/api/v1/automations/'),
  createAutomation: (payload: {
    name: string;
    cron_expr: string;
    prompt: string;
    model_id?: string;
    notify_channel_id?: string | null;
    notify_email?: string | null;
  }) =>
    apiRequest<AutomationItem>('/api/v1/automations/', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  runAutomation: (id: string) =>
    apiRequest<AutomationRunItem>(`/api/v1/automations/${id}/run`, { method: 'POST' }),
  listAutomationRuns: (id: string) =>
    apiRequest<AutomationRunItem[]>(`/api/v1/automations/${id}/runs`),
  updateAutomation: (
    id: string,
    payload: Partial<{
      name: string;
      cron_expr: string;
      prompt: string;
      model_id: string;
      notify_channel_id: string | null;
      notify_email: string | null;
      is_active: boolean;
    }>
  ) =>
    apiRequest<{ id: string; name: string; is_active: boolean; cron_expr: string }>(
      `/api/v1/automations/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),
  deleteAutomation: (id: string) =>
    apiRequest<{ status: string }>(`/api/v1/automations/${id}`, { method: 'DELETE' }),

  listNotifications: () =>
    apiRequest<{ unread_count: number; items: NotificationItem[] }>('/api/v1/notifications/'),
  markAllNotificationsRead: () =>
    apiRequest<{ status: string }>('/api/v1/notifications/read-all', { method: 'POST' }),

  // Analytics & Admin Settings
  getPersonalUsage: (days = 365) =>
    apiRequest<PersonalUsageOverview>(`/api/v1/analytics/me?days=${days}`),
  getAnalyticsOverview: () => apiRequest<AnalyticsOverview>('/api/v1/analytics/overview'),
  getAnalyticsSummary: (params: {
    start_date?: number | null;
    end_date?: number | null;
    group_id?: string | null;
    source?: AnalyticsSource;
  }) => {
    const q = new URLSearchParams();
    if (params.start_date != null) q.set('start_date', String(params.start_date));
    if (params.end_date != null) q.set('end_date', String(params.end_date));
    if (params.group_id) q.set('group_id', params.group_id);
    if (params.source) q.set('source', params.source);
    return apiRequest<AnalyticsSummaryResponse>(`/api/v1/analytics/summary?${q.toString()}`);
  },
  getAnalyticsModels: (params: {
    start_date?: number | null;
    end_date?: number | null;
    group_id?: string | null;
    source?: AnalyticsSource;
  }) => {
    const q = new URLSearchParams();
    if (params.start_date != null) q.set('start_date', String(params.start_date));
    if (params.end_date != null) q.set('end_date', String(params.end_date));
    if (params.group_id) q.set('group_id', params.group_id);
    if (params.source) q.set('source', params.source);
    return apiRequest<{ models: AnalyticsModelEntry[] }>(`/api/v1/analytics/models?${q.toString()}`);
  },
  getAnalyticsUsers: (params: {
    start_date?: number | null;
    end_date?: number | null;
    limit?: number;
    group_id?: string | null;
    metric?: 'messages' | 'tokens';
    source?: AnalyticsSource;
  }) => {
    const q = new URLSearchParams();
    if (params.start_date != null) q.set('start_date', String(params.start_date));
    if (params.end_date != null) q.set('end_date', String(params.end_date));
    if (params.limit != null) q.set('limit', String(params.limit));
    if (params.group_id) q.set('group_id', params.group_id);
    if (params.metric) q.set('metric', params.metric);
    if (params.source) q.set('source', params.source);
    return apiRequest<{ users: AnalyticsUserEntry[] }>(`/api/v1/analytics/users?${q.toString()}`);
  },
  getAnalyticsDaily: (params: {
    start_date?: number | null;
    end_date?: number | null;
    granularity?: AnalyticsGranularity;
    group_id?: string | null;
    metric?: 'messages' | 'tokens';
    source?: AnalyticsSource;
  }) => {
    const q = new URLSearchParams();
    if (params.start_date != null) q.set('start_date', String(params.start_date));
    if (params.end_date != null) q.set('end_date', String(params.end_date));
    if (params.granularity) q.set('granularity', params.granularity);
    if (params.group_id) q.set('group_id', params.group_id);
    if (params.metric) q.set('metric', params.metric);
    if (params.source) q.set('source', params.source);
    return apiRequest<{ data: AnalyticsDailyBucket[] }>(`/api/v1/analytics/daily?${q.toString()}`);
  },
  getAnalyticsModelUsers: (
    modelId: string,
    params: {
      start_date?: number | null;
      end_date?: number | null;
      group_id?: string | null;
      source?: AnalyticsSource;
      metric?: 'messages' | 'tokens';
    }
  ) => {
    const q = new URLSearchParams();
    if (params.start_date != null) q.set('start_date', String(params.start_date));
    if (params.end_date != null) q.set('end_date', String(params.end_date));
    if (params.group_id) q.set('group_id', params.group_id);
    if (params.source) q.set('source', params.source);
    if (params.metric) q.set('metric', params.metric);
    return apiRequest<AnalyticsModelUsersResponse>(
      `/api/v1/analytics/models/${encodeURIComponent(modelId)}/users?${q.toString()}`
    );
  },
  getAnalyticsUserModels: (
    userId: string | null,
    params: {
      start_date?: number | null;
      end_date?: number | null;
      source?: AnalyticsSource;
      metric?: 'messages' | 'tokens';
    }
  ) => {
    const q = new URLSearchParams();
    if (params.start_date != null) q.set('start_date', String(params.start_date));
    if (params.end_date != null) q.set('end_date', String(params.end_date));
    if (params.source) q.set('source', params.source);
    if (params.metric) q.set('metric', params.metric);
    const uid = userId ? encodeURIComponent(userId) : '__anonymous__';
    return apiRequest<AnalyticsUserModelsResponse>(
      `/api/v1/analytics/users/${uid}/models?${q.toString()}`
    );
  },
  getAnalyticsSessions: (params: {
    start_date?: number | null;
    end_date?: number | null;
    group_id?: string | null;
    query?: string;
    model_id?: string;
    order_by?: string;
    direction?: 'asc' | 'desc';
    token_min?: number | null;
    token_max?: number | null;
    skip?: number;
    limit?: number;
  }) => {
    const q = new URLSearchParams();
    if (params.start_date != null) q.set('start_date', String(params.start_date));
    if (params.end_date != null) q.set('end_date', String(params.end_date));
    if (params.group_id) q.set('group_id', params.group_id);
    if (params.query) q.set('query', params.query);
    if (params.model_id) q.set('model_id', params.model_id);
    if (params.order_by) q.set('order_by', params.order_by);
    if (params.direction) q.set('direction', params.direction);
    if (params.token_min != null) q.set('token_min', String(params.token_min));
    if (params.token_max != null) q.set('token_max', String(params.token_max));
    if (params.skip != null) q.set('skip', String(params.skip));
    if (params.limit != null) q.set('limit', String(params.limit));
    return apiRequest<AnalyticsSessionsResponse>(`/api/v1/analytics/sessions?${q.toString()}`);
  },
  getAnalyticsSessionDetail: (chatId: string) =>
    apiRequest<AnalyticsSessionDetailResponse>(
      `/api/v1/analytics/sessions/${encodeURIComponent(chatId)}`
    ),
  getSystemSettings: () => apiRequest<Record<string, Record<string, unknown>>>('/api/v1/settings/'),
  updateSystemSetting: (section: string, payload: Record<string, unknown>) =>
    apiRequest<Record<string, unknown>>(`/api/v1/settings/${section}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testSmtp: (to_email: string) =>
    apiRequest<{ status: string; to?: string }>('/api/v1/settings/smtp/test', {
      method: 'POST',
      body: JSON.stringify({ to_email }),
    }),
  testExternalKnowledge: (payload: {
    endpoint: string;
    api_key?: string;
    query?: string;
    timeout?: number;
  }) =>
    apiRequest<{ ok: boolean; status_code: number; elapsed_ms?: number; preview?: string; error?: string }>(
      '/api/v1/settings/external-knowledge/test',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  testVectorBackend: (payload: {
    backend: 'pgvector' | 'chroma' | 'milvus' | 'qdrant';
    chroma_persist_dir?: string;
    milvus_uri?: string;
    milvus_token?: string;
    qdrant_url?: string;
    qdrant_api_key?: string;
  }) =>
    apiRequest<{ ok: boolean; backend: string; elapsed_ms: number; detail?: string; error?: string }>(
      '/api/v1/settings/rag/test-vector',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  resetVectorStore: () =>
    apiRequest<{ status: string; deleted_chunks: number }>('/api/v1/settings/rag/reset-vectors', {
      method: 'POST',
    }),
  exportSystemConfig: () =>
    apiRequest<{ exported_at: number; version: string; config: Record<string, Record<string, unknown>> }>(
      '/api/v1/settings/db/export-config'
    ),
  importSystemConfig: (config: Record<string, Record<string, unknown>>) =>
    apiRequest<{ status: string; imported: string[] }>('/api/v1/settings/db/import-config', {
      method: 'POST',
      body: JSON.stringify({ config }),
    }),
  adminExportAllChats: () => apiRequest<Record<string, unknown>[]>('/api/v1/settings/db/export-chats'),
  adminExportAllUsers: () => apiRequest<Record<string, unknown>[]>('/api/v1/settings/db/export-users'),
};
