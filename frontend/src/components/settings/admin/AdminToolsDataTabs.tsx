import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { notifyUpdated } from '@/utils/notify';
import { api, type McpServerItem } from '@/api/client';
import { Modal } from '@/components/ui/Modal';
import {
  PillSelect,
  PillSwitch,
  PrimaryPillButton,
  SecondaryPillButton,
  SettingRow,
  SettingSection,
} from '@/components/ui/SettingPrimitives';
import { ConfirmDialog } from '@/components/workspace/ConfirmDialog';
import type { AdminSectionProps } from '@/components/settings/admin/AdminSystemTabs';
import { useUiStore } from '@/stores/ui';

const inputCls =
  'h-8 w-64 rounded-xl border border-black/[0.08] bg-transparent px-3 text-xs outline-none dark:border-white/[0.12]';
const numCls =
  'h-8 w-28 rounded-xl border border-black/[0.08] bg-transparent px-3 text-xs outline-none dark:border-white/[0.12]';

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/* ============================================================================
 * 1. Admin -> Documents & RAG (Vector DBs, Extraction, Embedding, Rerank, Limits)
 * ========================================================================== */
export function AdminDocumentsTab({ section, onChange }: AdminSectionProps) {
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';
  const [resetOpen, setResetOpen] = useState(false);
  const [testingBackend, setTestingBackend] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});

  const runVectorTest = async (backend: 'pgvector' | 'chroma' | 'milvus' | 'qdrant') => {
    setTestingBackend(backend);
    try {
      const res = await api.testVectorBackend({
        backend,
        chroma_persist_dir: String(section.chroma_persist_dir || ''),
        milvus_uri: String(section.milvus_uri || ''),
        milvus_token: String(section.milvus_token || ''),
        qdrant_url: String(section.qdrant_url || ''),
        qdrant_api_key: String(section.qdrant_api_key || ''),
      });
      if (res.ok) {
        const msg = `${res.detail || 'Connected'} (${res.elapsed_ms}ms)`;
        setTestResults((p) => ({ ...p, [backend]: { ok: true, text: msg } }));
        toast.success(`${backend}: ${msg}`);
      } else {
        const msg = res.error || (isZh ? '连接失败' : 'Connection failed');
        setTestResults((p) => ({ ...p, [backend]: { ok: false, text: msg } }));
        toast.error(`${backend}: ${msg}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTestResults((p) => ({ ...p, [backend]: { ok: false, text: msg } }));
      toast.error(msg);
    } finally {
      setTestingBackend(null);
    }
  };

  const renderTestBadge = (backend: string) => {
    const r = testResults[backend];
    if (!r) return null;
    return (
      <div
        className={`px-4 py-1.5 text-[11px] ${
          r.ok
            ? 'bg-emerald-500/8 text-emerald-700 dark:text-emerald-300'
            : 'bg-red-500/8 text-red-600 dark:text-red-400'
        }`}
      >
        {r.ok ? '✓ ' : '✕ '}
        {r.text}
      </div>
    );
  };

  const selectedBackend = String(section.vector_db || 'pgvector') as
    | 'pgvector'
    | 'chroma'
    | 'milvus'
    | 'qdrant';

  return (
    <div className="space-y-5">
      <SettingSection
        title={isZh ? '向量数据库后端' : 'Vector Database Backends'}
      >
        <SettingRow label={isZh ? '默认向量数据库' : 'Default Vector Backend'}>
          <div className="flex items-center gap-2">
            <PillSelect
              value={selectedBackend}
              onChange={(v) => onChange('vector_db', v, true)}
              options={[
                { value: 'pgvector', label: 'PostgreSQL pgvector' },
                { value: 'chroma', label: 'ChromaDB' },
                { value: 'milvus', label: 'Milvus' },
                { value: 'qdrant', label: 'Qdrant' },
              ]}
            />
            <SecondaryPillButton
              type="button"
              disabled={testingBackend !== null}
              onClick={() => runVectorTest(selectedBackend)}
            >
              <CheckCircle2 className="size-3.5" />
              <span>
                {testingBackend === selectedBackend
                  ? isZh
                    ? '测试中...'
                    : 'Testing...'
                  : isZh
                    ? '测试当前后端'
                    : 'Test'}
              </span>
            </SecondaryPillButton>
          </div>
        </SettingRow>
        {(selectedBackend === 'pgvector' || selectedBackend === 'chroma') &&
          renderTestBadge(selectedBackend)}

        <SettingRow label="Milvus URI / Token">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <input
              value={String(section.milvus_uri || '')}
              onChange={(e) => onChange('milvus_uri', e.target.value)}
              placeholder="http://127.0.0.1:19530"
              className="h-8 w-44 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
            />
            <input
              type="password"
              value={String(section.milvus_token || '')}
              onChange={(e) => onChange('milvus_token', e.target.value)}
              placeholder="Token"
              className="h-8 w-24 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
            />
            <SecondaryPillButton
              type="button"
              disabled={testingBackend !== null}
              onClick={() => runVectorTest('milvus')}
            >
              {testingBackend === 'milvus'
                ? isZh
                  ? '测试中...'
                  : 'Testing...'
                : isZh
                  ? '测试连接'
                  : 'Test'}
            </SecondaryPillButton>
          </div>
        </SettingRow>
        {renderTestBadge('milvus')}

        <SettingRow label="Qdrant URL / API Key">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <input
              value={String(section.qdrant_url || '')}
              onChange={(e) => onChange('qdrant_url', e.target.value)}
              placeholder="http://127.0.0.1:6333"
              className="h-8 w-44 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
            />
            <input
              type="password"
              value={String(section.qdrant_api_key || '')}
              onChange={(e) => onChange('qdrant_api_key', e.target.value)}
              placeholder="API Key"
              className="h-8 w-24 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
            />
            <SecondaryPillButton
              type="button"
              disabled={testingBackend !== null}
              onClick={() => runVectorTest('qdrant')}
            >
              {testingBackend === 'qdrant'
                ? isZh
                  ? '测试中...'
                  : 'Testing...'
                : isZh
                  ? '测试连接'
                  : 'Test'}
            </SecondaryPillButton>
          </div>
        </SettingRow>
        {renderTestBadge('qdrant')}
      </SettingSection>

      <SettingSection
        title={isZh ? '文档解析与分块 (Content Extraction)' : 'Content Extraction & Chunking'}
        description={
          isZh
            ? '内置支持 PyMuPDF/PDF、Word、Excel、PPT、Markdown/代码；需扫描件 OCR 可切换 Tika / Docling / 外部解析服务'
            : 'Built-in PyMuPDF/PDF, Word, Excel, PPT, Markdown; use Tika/Docling/External for OCR'
        }
      >
        <SettingRow label={isZh ? '内容提取引擎' : 'Extraction Engine'}>
          <PillSelect
            value={String(section.content_extraction_engine || 'default')}
            onChange={(v) => onChange('content_extraction_engine', v, true)}
            options={[
              { value: 'default', label: isZh ? '内置解析器 (PyMuPDF/DOCX/XLSX/PPTX)' : 'Built-in Default' },
              { value: 'tika', label: 'Apache Tika Server' },
              { value: 'docling', label: 'Docling Serve' },
              { value: 'external', label: isZh ? '外部解析接口 (HTTP)' : 'External Extractor API' },
            ]}
          />
        </SettingRow>
        {String(section.content_extraction_engine || 'default') === 'tika' && (
          <SettingRow label="Apache Tika Server URL">
            <input
              value={String(section.tika_server_url || '')}
              onChange={(e) => onChange('tika_server_url', e.target.value)}
              placeholder="http://127.0.0.1:9998"
              className={inputCls}
            />
          </SettingRow>
        )}
        {String(section.content_extraction_engine || 'default') === 'docling' && (
          <SettingRow label="Docling Server URL">
            <input
              value={String(section.docling_server_url || '')}
              onChange={(e) => onChange('docling_server_url', e.target.value)}
              placeholder="http://127.0.0.1:5001"
              className={inputCls}
            />
          </SettingRow>
        )}
        {String(section.content_extraction_engine || 'default') === 'external' && (
          <>
            <SettingRow label={isZh ? '外部解析接口 URL' : 'External Extractor URL'}>
              <input
                value={String(section.external_extractor_url || '')}
                onChange={(e) => onChange('external_extractor_url', e.target.value)}
                placeholder="https://ocr.internal/extract"
                className={inputCls}
              />
            </SettingRow>
            <SettingRow label={isZh ? '外部解析 API Key' : 'External Extractor API Key'}>
              <input
                type="password"
                value={String(section.external_extractor_api_key || '')}
                onChange={(e) => onChange('external_extractor_api_key', e.target.value)}
                className={inputCls}
              />
            </SettingRow>
          </>
        )}
        <SettingRow label={isZh ? '文本分块器 (Text Splitter)' : 'Text Splitter'}>
          <PillSelect
            value={String(section.text_splitter || 'recursive')}
            onChange={(v) => onChange('text_splitter', v, true)}
            options={[
              { value: 'recursive', label: isZh ? '递归字符分块 (中英文句界)' : 'Recursive Character' },
              { value: 'token', label: 'Token 分块 (tiktoken cl100k)' },
            ]}
          />
        </SettingRow>
        <SettingRow label={isZh ? '按 Markdown 标题分块' : 'Markdown Header Text Splitter'}>
          <PillSwitch
            checked={Boolean(section.markdown_header_splitter)}
            onChange={(v) => onChange('markdown_header_splitter', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '默认分块大小 / 重叠字符数' : 'Chunk Size / Overlap'}>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={100}
              value={Number(section.chunk_size || 1000)}
              onChange={(e) => onChange('chunk_size', Number(e.target.value) || 1000)}
              className={numCls}
            />
            <input
              type="number"
              min={0}
              value={Number(section.chunk_overlap || 100)}
              onChange={(e) => onChange('chunk_overlap', Number(e.target.value) || 0)}
              className="h-8 w-24 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
          </div>
        </SettingRow>
      </SettingSection>

      <SettingSection title={isZh ? '向量化模型 (Embedding)' : 'Embedding'}>
        <SettingRow label={isZh ? 'Embedding 引擎' : 'Embedding Engine'}>
          <PillSelect
            value={String(section.embedding_engine || 'openai')}
            onChange={(v) => onChange('embedding_engine', v, true)}
            options={[
              { value: 'openai', label: 'OpenAI Compatible' },
              { value: 'ollama', label: 'Ollama' },
              { value: 'local', label: isZh ? '本地 384 维回退' : 'Local 384-d Fallback' },
            ]}
          />
        </SettingRow>
        <SettingRow label="Embedding API Base">
          <input
            value={String(section.embedding_api_base || '')}
            onChange={(e) => onChange('embedding_api_base', e.target.value)}
            placeholder={isZh ? '留空则使用本地 384 维回退' : 'Blank = local 384-d fallback'}
            className={inputCls}
          />
        </SettingRow>
        <SettingRow label="Embedding API Key">
          <input
            type="password"
            value={String(section.embedding_api_key || '')}
            onChange={(e) => onChange('embedding_api_key', e.target.value)}
            className={inputCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? 'Embedding 模型名称' : 'Embedding Model'}>
          <input
            value={String(section.embedding_model || 'local-384')}
            onChange={(e) => onChange('embedding_model', e.target.value)}
            placeholder="text-embedding-3-small / bge-m3"
            className={inputCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '批大小 / 并发请求数' : 'Batch Size / Concurrency'}>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              value={Number(section.embedding_batch_size || 16)}
              onChange={(e) => onChange('embedding_batch_size', Number(e.target.value) || 16)}
              className="h-8 w-20 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-xs outline-none"
            />
            <input
              type="number"
              min={1}
              value={Number(section.embedding_concurrent_requests || 4)}
              onChange={(e) =>
                onChange('embedding_concurrent_requests', Number(e.target.value) || 4)
              }
              className="h-8 w-20 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-xs outline-none"
            />
          </div>
        </SettingRow>
      </SettingSection>

      <SettingSection title={isZh ? '检索与重排 (Retrieval & Rerank)' : 'Retrieval & Reranking'}>
        <SettingRow label="Top-K">
          <input
            type="number"
            min={1}
            max={50}
            value={Number(section.top_k || 5)}
            onChange={(e) => onChange('top_k', Number(e.target.value) || 5)}
            className={numCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '相关性阈值 (Relevance Threshold)' : 'Relevance Threshold'}>
          <input
            type="number"
            step="0.05"
            min={0}
            max={1}
            value={Number(section.relevance_threshold || 0)}
            onChange={(e) => onChange('relevance_threshold', Number(e.target.value) || 0)}
            className={numCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '混合检索 (向量 + BM25 关键词)' : 'Hybrid Search'}>
          <PillSwitch
            checked={Boolean(section.hybrid_search)}
            onChange={(v) => onChange('hybrid_search', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '全文上下文模式 (Full Context)' : 'Full Context Mode'}>
          <PillSwitch
            checked={Boolean(section.full_context_mode)}
            onChange={(v) => onChange('full_context_mode', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '重排引擎 (Reranking)' : 'Reranking Engine'}>
          <PillSelect
            value={String(section.reranking_engine || '')}
            onChange={(v) => onChange('reranking_engine', v, true)}
            options={[
              { value: '', label: isZh ? '关闭' : 'Disabled' },
              { value: 'external', label: 'External Rerank API (Cohere/BGE/Jina)' },
            ]}
          />
        </SettingRow>
        {Boolean(section.reranking_engine) && (
          <>
            <SettingRow label="Rerank Model / API Base">
              <div className="flex items-center gap-2">
                <input
                  value={String(section.reranking_model || '')}
                  onChange={(e) => onChange('reranking_model', e.target.value)}
                  placeholder="bge-reranker-v2-m3"
                  className="h-8 w-36 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
                />
                <input
                  value={String(section.reranking_api_base || '')}
                  onChange={(e) => onChange('reranking_api_base', e.target.value)}
                  placeholder="https://.../rerank"
                  className="h-8 w-44 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
                />
              </div>
            </SettingRow>
            <SettingRow label="Rerank API Key">
              <input
                type="password"
                value={String(section.reranking_api_key || '')}
                onChange={(e) => onChange('reranking_api_key', e.target.value)}
                className={inputCls}
              />
            </SettingRow>
          </>
        )}
        <div className="space-y-1.5 px-4 py-3">
          <div className="text-[13px] text-gray-900 dark:text-gray-100">
            {isZh ? 'RAG 检索提示词模板 (RAG Template)' : 'RAG Prompt Template'}
          </div>
          <textarea
            rows={3}
            value={String(section.rag_template || '')}
            onChange={(e) => onChange('rag_template', e.target.value)}
            placeholder={isZh ? '留空使用内置默认模板（支持 {{CONTEXT}} 与 {{QUERY}} 占位符）' : 'Leave blank for default template ({{CONTEXT}}, {{QUERY}})'}
            className="w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] p-2.5 text-xs outline-none"
          />
        </div>
      </SettingSection>

      <SettingSection title={isZh ? '全局文件限制与维护' : 'File Limits & Maintenance'}>
        <SettingRow label={isZh ? '单文件大小上限 (MB)' : 'Max File Size (MB)'}>
          <input
            type="number"
            min={1}
            value={Number(section.max_file_size_mb || 50)}
            onChange={(e) => onChange('max_file_size_mb', Number(e.target.value) || 50)}
            className={numCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '单次最大上传文件数' : 'Max Upload Count'}>
          <input
            type="number"
            min={1}
            value={Number(section.max_file_count || 20)}
            onChange={(e) => onChange('max_file_count', Number(e.target.value) || 20)}
            className={numCls}
          />
        </SettingRow>
        <SettingRow
          label={isZh ? '重置向量索引分块 (危险区)' : 'Reset Vector Store Chunks'}
          description={isZh ? '清空所有已入库的向量分块，需手动重新索引知识库' : 'Delete all indexed vector chunks across the instance'}
        >
          <button
            type="button"
            onClick={() => setResetOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-red-500/10 px-3.5 text-xs text-red-600 hover:bg-red-500/15 dark:text-red-400"
          >
            <Trash2 className="size-3.5" />
            <span>{isZh ? '清空向量分块' : 'Reset Vectors'}</span>
          </button>
        </SettingRow>
      </SettingSection>

      <ConfirmDialog
        open={resetOpen}
        title={isZh ? '确定清空全部向量分块？' : 'Reset All Vector Chunks?'}
        description={isZh ? '此操作将删除所有知识库的向量检索索引，文件本身保留。' : 'All RAG chunks will be deleted.'}
        confirmLabel={isZh ? '确认清空' : 'Reset'}
        danger
        onClose={() => setResetOpen(false)}
        onConfirm={async () => {
          const res = await api.resetVectorStore();
          setResetOpen(false);
          toast.success(
            isZh ? `已清理 ${res.deleted_chunks} 条向量分块` : `Cleared ${res.deleted_chunks} chunks`
          );
        }}
      />
    </div>
  );
}

/* ============================================================================
 * 2. Admin -> Web Search (Tavily + SearXNG + Domain Filter + Web Loader)
 * ========================================================================== */
export function AdminWebSearchTab({ section, onChange }: AdminSectionProps) {
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';

  return (
    <div className="space-y-5">
      <SettingSection
        title={isZh ? '联网搜索引擎' : 'Web Search Engine'}
        description={isZh ? '精简保留双引擎：Tavily 与 SearXNG' : 'Retained dual engines: Tavily & SearXNG'}
      >
        <SettingRow label={isZh ? '启用联网搜索' : 'Enable Web Search'}>
          <PillSwitch
            checked={section.enabled !== false}
            onChange={(v) => onChange('enabled', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '搜索前需要用户确认' : 'Require Search Confirmation'}>
          <PillSwitch
            checked={Boolean(section.require_confirmation)}
            onChange={(v) => onChange('require_confirmation', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '默认搜索引擎' : 'Default Search Engine'}>
          <PillSelect
            value={String(section.engine || 'tavily')}
            onChange={(v) => onChange('engine', v, true)}
            options={[
              { value: 'tavily', label: 'Tavily' },
              { value: 'searxng', label: 'SearXNG' },
            ]}
          />
        </SettingRow>
        <SettingRow label="Tavily API Key">
          <input
            type="password"
            value={String(section.tavily_api_key || '')}
            onChange={(e) => onChange('tavily_api_key', e.target.value)}
            className={inputCls}
          />
        </SettingRow>
        <SettingRow label="SearXNG Base URL">
          <input
            value={String(section.searxng_url || '')}
            onChange={(e) => onChange('searxng_url', e.target.value)}
            placeholder="https://searx.internal"
            className={inputCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '返回结果条数 / 并发请求数' : 'Max Results / Concurrency'}>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={20}
              value={Number(section.max_results || 5)}
              onChange={(e) => onChange('max_results', Number(e.target.value) || 5)}
              className="h-8 w-20 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-xs outline-none"
            />
            <input
              type="number"
              min={1}
              max={20}
              value={Number(section.concurrent_requests || 5)}
              onChange={(e) => onChange('concurrent_requests', Number(e.target.value) || 5)}
              className="h-8 w-20 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-xs outline-none"
            />
          </div>
        </SettingRow>
        <SettingRow
          label={isZh ? '域名过滤列表 (Domain Filter)' : 'Domain Filter List'}
          description={isZh ? '逗号分隔，前缀 ! 表示黑名单排除' : 'Comma-separated; prefix with ! to exclude'}
        >
          <input
            value={String(section.domain_filter_list || '')}
            onChange={(e) => onChange('domain_filter_list', e.target.value)}
            placeholder="gov.cn, !spam.com"
            className={inputCls}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title={isZh ? '网页抓取器 (Web Loader)' : 'Web Content Loader'}>
        <SettingRow label={isZh ? '绕过向量嵌入直接注入结果' : 'Bypass Embedding & Retrieval'}>
          <PillSwitch
            checked={Boolean(section.bypass_embedding)}
            onChange={(v) => onChange('bypass_embedding', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '网页加载引擎' : 'Web Loader Engine'}>
          <PillSelect
            value={String(section.web_loader_engine || 'default')}
            onChange={(v) => onChange('web_loader_engine', v, true)}
            options={[
              { value: 'default', label: isZh ? '内置 HTTP 抓取' : 'Built-in HTTP' },
              { value: 'tavily', label: 'Tavily Extract' },
              { value: 'jina', label: 'Jina Reader' },
            ]}
          />
        </SettingRow>
        <SettingRow label={isZh ? '校验 SSL 证书' : 'Verify SSL Certificate'}>
          <PillSwitch
            checked={section.verify_ssl !== false}
            onChange={(v) => onChange('verify_ssl', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '信任系统代理环境变量' : 'Trust Proxy Environment'}>
          <PillSwitch
            checked={Boolean(section.trust_proxy)}
            onChange={(v) => onChange('trust_proxy', v)}
          />
        </SettingRow>
      </SettingSection>
    </div>
  );
}

/* ============================================================================
 * 3. Admin -> Integrations (Global MCP overview + External Knowledge Sources)
 * ========================================================================== */
interface ExternalKnowledgeSource {
  id: string;
  name: string;
  provider: string;
  description: string;
  endpoint: string;
  api_key: string;
  timeout: number;
  enabled: boolean;
}

export function AdminIntegrationsTab({ section, onChange }: AdminSectionProps) {
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';
  const [mcps, setMcps] = useState<McpServerItem[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ExternalKnowledgeSource | null>(null);
  const [ekName, setEkName] = useState('');
  const [ekProvider, setEkProvider] = useState('custom');
  const [ekDesc, setEkDesc] = useState('');
  const [ekEndpoint, setEkEndpoint] = useState('');
  const [ekKey, setEkKey] = useState('');
  const [ekTimeout, setEkTimeout] = useState(15);
  const [ekTestResult, setEkTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const sources = Array.isArray(section.external_knowledge_sources)
    ? (section.external_knowledge_sources as ExternalKnowledgeSource[])
    : [];

  useEffect(() => {
    api.listMcpServers().then(setMcps).catch(() => {});
  }, []);

  const openSourceModal = (src: ExternalKnowledgeSource | null) => {
    setEditing(src);
    setEkName(src?.name || '');
    setEkProvider(src?.provider || 'custom');
    setEkDesc(src?.description || '');
    setEkEndpoint(src?.endpoint || '');
    setEkKey(src?.api_key || '');
    setEkTimeout(src?.timeout || 15);
    setEkTestResult(null);
    setModalOpen(true);
  };

  return (
    <div className="space-y-5">
      <SettingSection
        title={isZh ? '全局 MCP 工具服务' : 'Global MCP Servers'}
        description={isZh ? '详细新增与工具调试可在「工作空间 → 工具」中管理' : 'Manage full MCP server configuration in Workspace -> Tools'}
      >
        {mcps.length === 0 ? (
          <div className="px-4 py-5 text-center text-xs text-gray-400">
            {isZh ? '暂无 MCP 服务' : 'No MCP servers configured'}
          </div>
        ) : (
          mcps.map((m) => (
            <SettingRow
              key={m.id}
              label={m.name}
              description={`${m.url} · ${(m.cached_tools || []).length} tools`}
            >
              <div className="flex items-center gap-2">
                <SecondaryPillButton
                  type="button"
                  onClick={async () => {
                    const res = await api.syncMcpServer(m.id);
                    toast.success(`Synced ${res.count} tools`);
                    setMcps(await api.listMcpServers());
                  }}
                >
                  <RefreshCw className="size-3" />
                  <span>{isZh ? '同步' : 'Sync'}</span>
                </SecondaryPillButton>
                <PillSwitch
                  checked={m.is_active}
                  onChange={async (v) => {
                    try {
                      await api.updateMcpServer(m.id, { is_active: v });
                      setMcps(await api.listMcpServers());
                      notifyUpdated(
                        isZh,
                        v
                          ? isZh
                            ? `已启用 MCP「${m.name}」`
                            : `Enabled "${m.name}"`
                          : isZh
                            ? `已停用 MCP「${m.name}」`
                            : `Disabled "${m.name}"`
                      );
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : String(err));
                    }
                  }}
                />
              </div>
            </SettingRow>
          ))
        )}
      </SettingSection>

      <SettingSection
        title={isZh ? '外部知识库源 (External Knowledge)' : 'External Knowledge Sources'}
        description={isZh ? '接入 Dify、RAGFlow、SharePoint 或企业自建检索接口，支持保存前测试查询' : 'Connect external RAG endpoints with live query testing'}
      >
        <div className="flex justify-end px-4 py-3">
          <PrimaryPillButton type="button" onClick={() => openSourceModal(null)}>
            <Plus className="size-3.5" />
            <span>{isZh ? '添加外部知识源' : 'Add Knowledge Source'}</span>
          </PrimaryPillButton>
        </div>
        {sources.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-gray-400">
            {isZh ? '暂未配置外部知识库连接' : 'No external knowledge sources configured'}
          </div>
        ) : (
          sources.map((src) => (
            <SettingRow
              key={src.id}
              label={`${src.name} (${src.provider})`}
              description={src.endpoint}
            >
              <div className="flex items-center gap-2">
                <PillSwitch
                  checked={src.enabled}
                  onChange={(v) =>
                    onChange(
                      'external_knowledge_sources',
                      sources.map((x) => (x.id === src.id ? { ...x, enabled: v } : x))
                    )
                  }
                />
                <SecondaryPillButton type="button" onClick={() => openSourceModal(src)}>
                  {isZh ? '编辑' : 'Edit'}
                </SecondaryPillButton>
                <button
                  type="button"
                  onClick={() =>
                    onChange(
                      'external_knowledge_sources',
                      sources.filter((x) => x.id !== src.id)
                    )
                  }
                  className="rounded-full p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </SettingRow>
          ))
        )}
      </SettingSection>

      <SettingSection title={isZh ? '用户级集成权限' : 'User Integrations'}>
        <SettingRow label={isZh ? '允许用户添加个人外部工具服务' : 'Allow Direct User Integrations'}>
          <PillSwitch
            checked={Boolean(section.enable_direct_integrations)}
            onChange={(v) => onChange('enable_direct_integrations', v)}
          />
        </SettingRow>
      </SettingSection>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? (isZh ? '编辑外部知识源' : 'Edit Knowledge Source') : isZh ? '添加外部知识源' : 'Add Knowledge Source'}
        size="md"
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              value={ekName}
              onChange={(e) => setEkName(e.target.value)}
              placeholder={isZh ? '名称 (如：研发知识库)' : 'Name'}
              className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
            <PillSelect
              value={ekProvider}
              onChange={setEkProvider}
              options={[
                { value: 'custom', label: 'Custom HTTP RAG' },
                { value: 'dify', label: 'Dify Knowledge API' },
                { value: 'ragflow', label: 'RAGFlow' },
                { value: 'sharepoint', label: 'SharePoint / Graph' },
              ]}
            />
          </div>
          <input
            value={ekEndpoint}
            onChange={(e) => setEkEndpoint(e.target.value)}
            placeholder="https://rag.internal/api/v1/retrieve"
            className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
          <div className="grid gap-3 sm:grid-cols-[1fr_110px]">
            <input
              type="password"
              value={ekKey}
              onChange={(e) => setEkKey(e.target.value)}
              placeholder="API Key / Bearer Token"
              className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
            <input
              type="number"
              min={3}
              max={60}
              value={ekTimeout}
              onChange={(e) => setEkTimeout(Number(e.target.value) || 15)}
              placeholder="Timeout (s)"
              className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
          </div>
          <input
            value={ekDesc}
            onChange={(e) => setEkDesc(e.target.value)}
            placeholder={isZh ? '描述 (可选)' : 'Description'}
            className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
          {ekTestResult && (
            <div
              className={`rounded-xl px-3 py-2 text-xs ${
                ekTestResult.ok
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'bg-red-500/10 text-red-600 dark:text-red-400'
              }`}
            >
              {ekTestResult.text}
            </div>
          )}
          <div className="flex items-center justify-between pt-2">
            <SecondaryPillButton
              type="button"
              onClick={async () => {
                if (!ekEndpoint.trim()) return;
                const res = await api.testExternalKnowledge({
                  endpoint: ekEndpoint.trim(),
                  api_key: ekKey.trim(),
                  timeout: ekTimeout,
                });
                setEkTestResult(
                  res.ok
                    ? { ok: true, text: `HTTP ${res.status_code} (${res.elapsed_ms}ms)` }
                    : { ok: false, text: res.error || `HTTP ${res.status_code}` }
                );
              }}
            >
              <CheckCircle2 className="size-3.5" />
              <span>{isZh ? '测试查询' : 'Test Query'}</span>
            </SecondaryPillButton>
            <PrimaryPillButton
              type="button"
              onClick={() => {
                if (!ekName.trim() || !ekEndpoint.trim()) {
                  toast.error(isZh ? '请填写名称与接口地址' : 'Name and endpoint required');
                  return;
                }
                const nextItem: ExternalKnowledgeSource = {
                  id: editing?.id || crypto.randomUUID(),
                  name: ekName.trim(),
                  provider: ekProvider,
                  description: ekDesc.trim(),
                  endpoint: ekEndpoint.trim(),
                  api_key: ekKey.trim(),
                  timeout: ekTimeout,
                  enabled: editing?.enabled ?? true,
                };
                const nextList = editing
                  ? sources.map((x) => (x.id === editing.id ? nextItem : x))
                  : [...sources, nextItem];
                onChange('external_knowledge_sources', nextList, true);
                setModalOpen(false);
                toast.success(isZh ? '外部知识源已保存' : 'External knowledge source saved');
              }}
            >
              {isZh ? '确定' : 'Confirm'}
            </PrimaryPillButton>
          </div>
        </div>
      </Modal>
    </div>
  );
}

/* ============================================================================
 * 4. Admin -> Database & Config Import/Export + Observability
 * ========================================================================== */
export function AdminDatabaseTab({ onConfigImported }: { onConfigImported: () => Promise<void> }) {
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <div className="space-y-5">
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          setBusy(true);
          try {
            const parsed = JSON.parse(await f.text());
            const cfg = parsed?.config && typeof parsed.config === 'object' ? parsed.config : parsed;
            const res = await api.importSystemConfig(cfg);
            await onConfigImported();
            toast.success(
              isZh
                ? `已导入 ${res.imported.length} 个配置段`
                : `Imported ${res.imported.length} config sections`
            );
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
          } finally {
            setBusy(false);
            e.target.value = '';
          }
        }}
      />

      <SettingSection title={isZh ? '系统配置迁移' : 'Configuration'}>
        <SettingRow
          label={isZh ? '导出系统配置 (JSON)' : 'Export Config (JSON)'}
          description={isZh ? '导出全部系统设置、功能开关、RAG/搜索/邮件配置用于备份或跨环境迁移' : 'Download all persisted system settings as JSON'}
        >
          <SecondaryPillButton
            type="button"
            disabled={busy}
            onClick={async () => {
              const data = await api.exportSystemConfig();
              downloadJson(`ibot-config-${Date.now()}.json`, data);
              toast.success(isZh ? '配置已导出' : 'Configuration exported');
            }}
          >
            <Download className="size-3.5" />
            <span>{isZh ? '导出配置' : 'Export Config'}</span>
          </SecondaryPillButton>
        </SettingRow>
        <SettingRow
          label={isZh ? '导入系统配置 (JSON)' : 'Import Config (JSON)'}
          description={isZh ? '从配置文件恢复并覆盖对应设置段' : 'Restore system configuration from a JSON backup'}
        >
          <SecondaryPillButton
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            <Upload className="size-3.5" />
            <span>{isZh ? '导入配置' : 'Import Config'}</span>
          </SecondaryPillButton>
        </SettingRow>
      </SettingSection>

      <SettingSection title={isZh ? '数据导出 (Export)' : 'Data Export'}>
        <SettingRow
          label={isZh ? '导出全站对话记录 (JSON)' : 'Export All Chats (JSON)'}
          description={isZh ? '管理员全量导出所有用户对话与消息用于审计备份' : 'Export all conversations across all accounts'}
        >
          <SecondaryPillButton
            type="button"
            disabled={busy}
            onClick={async () => {
              const data = await api.adminExportAllChats();
              downloadJson(`ibot-all-chats-${Date.now()}.json`, data);
              toast.success(isZh ? `已导出 ${data.length} 条对话` : `Exported ${data.length} chats`);
            }}
          >
            <Database className="size-3.5" />
            <span>{isZh ? '导出全部对话' : 'Export Chats'}</span>
          </SecondaryPillButton>
        </SettingRow>
        <SettingRow
          label={isZh ? '导出用户清单 (JSON)' : 'Export Users (JSON)'}
          description={isZh ? '导出用户账号、角色、认证来源与 MFA 状态（不含密码哈希）' : 'Export user directory without credentials'}
        >
          <SecondaryPillButton
            type="button"
            disabled={busy}
            onClick={async () => {
              const data = await api.adminExportAllUsers();
              downloadJson(`ibot-users-${Date.now()}.json`, data);
              toast.success(isZh ? `已导出 ${data.length} 位用户` : `Exported ${data.length} users`);
            }}
          >
            <Download className="size-3.5" />
            <span>{isZh ? '导出用户列表' : 'Export Users'}</span>
          </SecondaryPillButton>
        </SettingRow>
      </SettingSection>
    </div>
  );
}

export function AdminObservabilityTab({ section, onChange }: AdminSectionProps) {
  return (
    <SettingSection
      title="Langfuse Observability Tracing"
      description="Stream token usage and prompt/completion traces asynchronously"
    >
      <SettingRow label="Enable Langfuse Tracing">
        <PillSwitch
          checked={Boolean(section.enabled)}
          onChange={(v) => onChange('enabled', v)}
        />
      </SettingRow>
      <SettingRow label="Langfuse Host">
        <input
          value={String(section.host || '')}
          onChange={(e) => onChange('host', e.target.value)}
          className={inputCls}
        />
      </SettingRow>
      <SettingRow label="Public Key">
        <input
          value={String(section.public_key || '')}
          onChange={(e) => onChange('public_key', e.target.value)}
          className={inputCls}
        />
      </SettingRow>
      <SettingRow label="Secret Key">
        <input
          type="password"
          value={String(section.secret_key || '')}
          onChange={(e) => onChange('secret_key', e.target.value)}
          className={inputCls}
        />
      </SettingRow>
    </SettingSection>
  );
}
