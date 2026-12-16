/**
 * Runtime bridge for static hosting (e.g. GitHub Pages) connecting to a remote
 * or locally tunneled iBot Lite FastAPI backend.
 *
 * When running on the same origin as the backend (default local / single-port
 * deployment with BASE_URL === '/' and no configured remote API base), this
 * module is a complete no-op.
 */

const STORAGE_KEY = 'ibot_backend_url';
const BASE_URL = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
const ENV_API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) || '')
  .trim()
  .replace(/\/+$/, '');

const STATIC_PUBLIC_PREFIXES = [
  '/ibot-',
  '/favicon.png',
  '/user.png',
  '/static/',
  '/assets/',
];

function isGitHubPagesHost(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.endsWith('.github.io');
}

function normalizeBackendUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function getBackendBaseUrl(): string {
  if (typeof window === 'undefined') return ENV_API_BASE;
  const saved = window.localStorage.getItem(STORAGE_KEY) || '';
  return normalizeBackendUrl(saved) || ENV_API_BASE;
}

export function setBackendBaseUrl(url: string): void {
  if (typeof window === 'undefined') return;
  const normalized = normalizeBackendUrl(url);
  if (normalized) {
    window.localStorage.setItem(STORAGE_KEY, normalized);
  } else {
    window.localStorage.removeItem(STORAGE_KEY);
  }
}

function captureQueryParam(): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  const backendParam = params.get('backend');
  if (backendParam !== null) {
    setBackendBaseUrl(backendParam);
    params.delete('backend');
    const cleanSearch = params.toString();
    const nextUrl =
      window.location.pathname + (cleanSearch ? `?${cleanSearch}` : '') + window.location.hash;
    window.history.replaceState({}, '', nextUrl);
  }
}

function rewriteApiPath(url: string, backendBase: string): string {
  if (!backendBase) return url;
  if (url.startsWith('/api/') || url === '/api') {
    return `${backendBase}${url}`;
  }
  if (url.startsWith('/ws/') || url === '/ws') {
    return `${backendBase}${url}`;
  }
  return url;
}

function rewriteWebSocketUrl(rawUrl: string | URL, backendBase: string): string {
  const urlStr = typeof rawUrl === 'string' ? rawUrl : rawUrl.toString();
  if (!backendBase) return urlStr;

  try {
    const parsed = new URL(urlStr, window.location.href);
    const sameOrigin = parsed.origin === window.location.origin;
    const isApiOrWs =
      parsed.pathname.startsWith('/api/') ||
      parsed.pathname.startsWith('/ws') ||
      (BASE_URL && parsed.pathname.startsWith(`${BASE_URL}/api/`));

    if (sameOrigin && isApiOrWs) {
      const target = new URL(backendBase);
      const wsProtocol = target.protocol === 'https:' ? 'wss:' : 'ws:';
      const cleanPath =
        BASE_URL && parsed.pathname.startsWith(`${BASE_URL}/api/`)
          ? parsed.pathname.slice(BASE_URL.length)
          : parsed.pathname;
      return `${wsProtocol}//${target.host}${cleanPath}${parsed.search}`;
    }
  } catch {
    // Fall back to original URL if parsing fails.
  }
  return urlStr;
}

function patchFetch(): void {
  const nativeFetch = window.fetch.bind(window);
  let bannerShown = false;

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const backendBase = getBackendBaseUrl();
    let targetInput: RequestInfo | URL = input;

    if (backendBase) {
      if (typeof input === 'string') {
        targetInput = rewriteApiPath(input, backendBase);
      } else if (input instanceof URL) {
        if (input.origin === window.location.origin) {
          const rewritten = rewriteApiPath(input.pathname + input.search, backendBase);
          if (rewritten !== input.pathname + input.search) {
            targetInput = new URL(rewritten);
          }
        }
      } else if (input instanceof Request) {
        try {
          const reqUrl = new URL(input.url);
          if (reqUrl.origin === window.location.origin) {
            const rewritten = rewriteApiPath(reqUrl.pathname + reqUrl.search, backendBase);
            if (rewritten !== reqUrl.pathname + reqUrl.search) {
              targetInput = new Request(rewritten, input);
            }
          }
        } catch {
          // Keep original request.
        }
      }
    }

    try {
      return await nativeFetch(targetInput, init);
    } catch (err) {
      if (!bannerShown && (isGitHubPagesHost() || Boolean(ENV_API_BASE))) {
        bannerShown = true;
        showBackendConfigModal(true);
      }
      throw err;
    }
  };
}

function patchWebSocket(): void {
  const NativeWebSocket = window.WebSocket;
  const PatchedWebSocket = function (
    this: WebSocket,
    url: string | URL,
    protocols?: string | string[]
  ) {
    const rewritten = rewriteWebSocketUrl(url, getBackendBaseUrl());
    return protocols !== undefined
      ? new NativeWebSocket(rewritten, protocols)
      : new NativeWebSocket(rewritten);
  } as unknown as typeof WebSocket;

  PatchedWebSocket.prototype = NativeWebSocket.prototype;
  Object.defineProperties(PatchedWebSocket, {
    CONNECTING: { value: NativeWebSocket.CONNECTING },
    OPEN: { value: NativeWebSocket.OPEN },
    CLOSING: { value: NativeWebSocket.CLOSING },
    CLOSED: { value: NativeWebSocket.CLOSED },
  });
  window.WebSocket = PatchedWebSocket;
}

function patchStaticSubpathAssets(): void {
  if (!BASE_URL && !getBackendBaseUrl()) return;

  const fixElement = (el: Element) => {
    const attr = el.tagName === 'A' ? 'href' : 'src';
    const val = el.getAttribute(attr);
    if (!val || !val.startsWith('/') || val.startsWith('//')) return;

    const backendBase = getBackendBaseUrl();
    if (backendBase && val.startsWith('/api/')) {
      el.setAttribute(attr, `${backendBase}${val}`);
      return;
    }

    if (
      BASE_URL &&
      !val.startsWith(`${BASE_URL}/`) &&
      STATIC_PUBLIC_PREFIXES.some((prefix) => val.startsWith(prefix))
    ) {
      el.setAttribute(attr, `${BASE_URL}${val}`);
    }
  };

  const scan = (root: ParentNode) => {
    root.querySelectorAll('img[src^="/"], a[href^="/api/"]').forEach(fixElement);
  };

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'attributes' && m.target instanceof Element) {
        fixElement(m.target);
      } else if (m.type === 'childList') {
        m.addedNodes.forEach((node) => {
          if (node instanceof Element) {
            if (node.matches('img[src^="/"], a[href^="/api/"]')) {
              fixElement(node);
            }
            scan(node);
          }
        });
      }
    }
  });

  const start = () => {
    scan(document);
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['src', 'href'],
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}

function showBackendConfigModal(connectionFailed = false): void {
  if (typeof document === 'undefined') return;
  const existing = document.getElementById('ibot-backend-config-modal');
  if (existing) existing.remove();

  const current = getBackendBaseUrl();
  const overlay = document.createElement('div');
  overlay.id = 'ibot-backend-config-modal';
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,0.55);display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,sans-serif;';

  const card = document.createElement('div');
  card.style.cssText =
    'width:100%;max-width:460px;background:#ffffff;color:#0f172a;border-radius:14px;padding:22px 24px;box-shadow:0 20px 50px rgba(0,0,0,0.22);';

  const statusText = connectionFailed
    ? 'Unable to reach the configured iBot backend. Make sure your local server and tunnel are running.'
    : 'Configure your local or tunneled iBot backend URL so GitHub Pages can talk to your server.';

  card.innerHTML = `
    <div style="font-size:16px;font-weight:600;margin-bottom:6px;">iBot Backend Connection</div>
    <p style="font-size:13px;line-height:1.5;color:#475569;margin:0 0 14px 0;">${statusText}</p>
    <label style="display:block;font-size:12px;font-weight:500;color:#334155;margin-bottom:6px;">Backend URL</label>
    <input id="ibot-backend-url-input" type="url" placeholder="https://xxxx.trycloudflare.com or http://127.0.0.1:6173"
      value="${current.replace(/"/g, '&quot;')}"
      style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid #cbd5e1;font-size:13px;outline:none;margin-bottom:10px;" />
    <div style="font-size:12px;color:#64748b;margin-bottom:16px;">
      Tip: You can also open this page with <code>?backend=https://your-tunnel-url</code> to set it automatically.
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;">
      <button id="ibot-backend-cancel" type="button"
        style="padding:8px 14px;border-radius:8px;border:1px solid #e2e8f0;background:#fff;color:#334155;font-size:13px;cursor:pointer;">Cancel</button>
      <button id="ibot-backend-save" type="button"
        style="padding:8px 16px;border-radius:8px;border:none;background:#0f172a;color:#fff;font-size:13px;font-weight:500;cursor:pointer;">Save & Reload</button>
    </div>
  `;

  overlay.appendChild(card);
  document.body.appendChild(overlay);

  const input = document.getElementById('ibot-backend-url-input') as HTMLInputElement | null;
  const saveBtn = document.getElementById('ibot-backend-save');
  const cancelBtn = document.getElementById('ibot-backend-cancel');

  const submit = () => {
    if (!input) return;
    setBackendBaseUrl(input.value);
    window.location.reload();
  };

  saveBtn?.addEventListener('click', submit);
  cancelBtn?.addEventListener('click', () => overlay.remove());
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
  input?.focus();
}

function mountConfigTriggerButton(): void {
  const mount = () => {
    if (document.getElementById('ibot-backend-trigger')) return;
    const btn = document.createElement('button');
    btn.id = 'ibot-backend-trigger';
    btn.type = 'button';
    btn.title = 'Configure iBot backend URL';
    btn.textContent = getBackendBaseUrl() ? 'API' : 'Set API';
    btn.style.cssText =
      'position:fixed;right:12px;bottom:12px;z-index:9999;padding:5px 10px;border-radius:999px;border:1px solid rgba(148,163,184,0.45);background:rgba(15,23,42,0.82);color:#f8fafc;font-size:11px;font-weight:500;cursor:pointer;backdrop-filter:blur(6px);';
    btn.addEventListener('click', () => showBackendConfigModal(false));
    document.body.appendChild(btn);

    if (!getBackendBaseUrl()) {
      showBackendConfigModal(false);
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
}

export function initBackendBridge(): void {
  if (typeof window === 'undefined') return;
  captureQueryParam();

  const shouldActivate =
    isGitHubPagesHost() || Boolean(ENV_API_BASE) || Boolean(getBackendBaseUrl()) || Boolean(BASE_URL);

  if (!shouldActivate) return;

  patchFetch();
  patchWebSocket();
  patchStaticSubpathAssets();

  if (isGitHubPagesHost() || Boolean(ENV_API_BASE)) {
    mountConfigTriggerButton();
  }
}
