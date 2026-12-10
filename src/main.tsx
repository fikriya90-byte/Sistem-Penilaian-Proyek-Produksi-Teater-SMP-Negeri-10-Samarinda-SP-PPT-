import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

let appMounted = false;

// =========================================================
// 1. SERVICE WORKER SEMI-OFFLINE REGISTRATION
// =========================================================
function registerSemiOfflineSW() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      if (reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            worker.postMessage({ type: 'SKIP_WAITING' });
          }
        });
      });
    } catch (err) {
      console.warn('Service Worker registration skipped:', err);
    }
  });
}

// =========================================================
// 2. PRE-MOUNT FATAL ERROR HANDLER
//    Hanya aktif jika React belum ter-mount agar error async
//    saat offline/jaringan tidak menghapus UI aplikasi.
// =========================================================
function renderFatalError(message: string, detail?: string) {
  if (appMounted) return;
  const root = document.getElementById('root');
  if (!root) return;
  root.innerHTML = `
    <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;padding:16px;font-family:system-ui,sans-serif;">
      <div style="max-width:540px;background:#1e293b;border:1px solid rgba(244,63,94,0.6);border-radius:24px;padding:24px;color:#fff;">
        <div style="text-align:center;margin-bottom:16px;">
          <h2 style="font-size:18px;font-weight:800;margin:0 0 4px;color:#fda4af;">Aplikasi Gagal Dimuat</h2>
          <p style="font-size:12px;color:#94a3b8;margin:0;">SP-PPT — SMPN 10 Samarinda</p>
        </div>
        <div style="padding:12px;border-radius:12px;background:rgba(244,63,94,0.1);border:1px solid rgba(244,63,94,0.3);margin-bottom:12px;">
          <p style="font-size:12px;color:#fee2e2;font-family:monospace;word-break:break-all;margin:0;line-height:1.5;">${message}</p>
        </div>
        ${detail ? `
        <details style="padding:12px;border-radius:12px;background:#0f172a;border:1px solid #334155;margin-bottom:12px;">
          <summary style="font-size:11px;font-weight:700;color:#cbd5e1;cursor:pointer;">Detail Teknis</summary>
          <pre style="font-size:10px;color:#94a3b8;overflow:auto;max-height:150px;white-space:pre-wrap;word-break:break-all;margin:8px 0 0;">${detail}</pre>
        </details>` : ''}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <button id="btn-reload" style="padding:12px;border-radius:12px;background:#334155;color:#fff;border:none;font-weight:700;font-size:12px;cursor:pointer;">
            Muat Ulang
          </button>
          <button id="btn-reset" style="padding:12px;border-radius:12px;background:#e11d48;color:#fff;border:none;font-weight:700;font-size:12px;cursor:pointer;">
            Hard Reset
          </button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('btn-reload')?.addEventListener('click', () => {
    window.location.reload();
  });
  document.getElementById('btn-reset')?.addEventListener('click', async () => {
    try {
      localStorage.clear();
      sessionStorage.clear();
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const r of regs) await r.unregister();
      }
      if ('caches' in window) {
        const names = await caches.keys();
        for (const n of names) await caches.delete(n);
      }
    } catch { /* ignore */ }
    setTimeout(() => {
      window.location.href = window.location.pathname + '?v=' + Date.now();
    }, 300);
  });
}

window.addEventListener('error', (event) => {
  console.error('GLOBAL ERROR:', event.error || event.message);
  renderFatalError(
    event.message || 'Unknown error',
    (event.error && event.error.stack) || ''
  );
});

window.addEventListener('unhandledrejection', (event) => {
  console.warn('UNHANDLED PROMISE:', event.reason);
  if (!appMounted) {
    const msg = event.reason?.message || String(event.reason);
    renderFatalError('Promise Rejection: ' + msg, event.reason?.stack || '');
  }
});

// =========================================================
// 3. REACT ERROR BOUNDARY (aman tanpa menghapus state browser)
// =========================================================
class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Terjadi kesalahan tampilan' };
  }

  componentDidCatch(error: Error) {
    console.error('React ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-4 bg-slate-950/90 text-white">
          <div className="max-w-md w-full bg-slate-900 border border-rose-500/40 rounded-3xl p-6 text-center space-y-4 shadow-2xl">
            <h2 className="text-lg font-extrabold text-rose-300">Terjadi Kendala Tampilan</h2>
            <p className="text-xs text-slate-300 font-mono break-words bg-slate-950 p-3 rounded-xl border border-slate-800">
              {this.state.message}
            </p>
            <div className="flex gap-2 justify-center">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, message: '' })}
                className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-bold text-xs"
              >
                Coba Lagi
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-xl bg-slate-700 text-white font-bold text-xs"
              >
                Muat Ulang
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// =========================================================
// 4. APPLY THEME SEBELUM RENDER — Default AUTO
// =========================================================
(function applyThemeEarly() {
  const STORAGE_KEY = 'spppt-theme-v3';
  try {
    localStorage.removeItem('spppt-theme-v2');
    localStorage.removeItem('spppt-theme');
  } catch { /* ignore */ }

  let saved: string | null = null;
  try { saved = localStorage.getItem(STORAGE_KEY); } catch { /* ignore */ }

  const prefersDark = (() => {
    try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch { return false; }
  })();

  const mode = saved === 'light' || saved === 'dark' || saved === 'auto' ? saved : 'auto';
  const effective = mode === 'auto' ? (prefersDark ? 'dark' : 'light') : mode;

  const root = document.documentElement;
  if (effective === 'dark') {
    root.classList.add('dark');
    root.classList.remove('light');
    root.style.colorScheme = 'dark';
  } else {
    root.classList.remove('dark');
    root.classList.add('light');
    root.style.colorScheme = 'light';
  }
})();

// =========================================================
// 5. BOOTSTRAP
// =========================================================
(() => {
  registerSemiOfflineSW();
  try {
    const rootEl = document.getElementById('root');
    if (!rootEl) {
      renderFatalError('Elemen #root tidak ditemukan di HTML', 'Cek index.html');
      return;
    }
    createRoot(rootEl).render(
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    );
    appMounted = true;
  } catch (err: any) {
    console.error('RENDER ERROR:', err);
    renderFatalError(
      err?.message || 'Gagal render aplikasi',
      err?.stack || ''
    );
  }
})();
