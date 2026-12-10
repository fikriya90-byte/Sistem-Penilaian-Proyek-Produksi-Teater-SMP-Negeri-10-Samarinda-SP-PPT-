import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';

function isAllowedAppsScriptUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'script.google.com' ||
      host === 'script.googleusercontent.com' ||
      host.endsWith('.googleusercontent.com')
    );
  } catch {
    return false;
  }
}

async function forwardAppsScriptRequest(
  targetUrl: string,
  method: 'GET' | 'POST',
  payloadText?: string
) {
  if (!isAllowedAppsScriptUrl(targetUrl)) {
    return {
      httpStatus: 400,
      payload: {
        proxyOk: false,
        error: 'URL harus berupa Web App Google Apps Script (https://script.google.com/...).',
      },
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);

    const upstream = await fetch(targetUrl, {
      method,
      redirect: 'follow',
      signal: controller.signal,
      headers: method === 'POST' ? { 'Content-Type': 'text/plain;charset=utf-8' } : undefined,
      body: method === 'POST' ? payloadText || '' : undefined,
    });
    clearTimeout(timer);

    const bodyText = await upstream.text();
    const contentType = upstream.headers.get('content-type') || '';
    let json: unknown = null;
    try {
      json = JSON.parse(bodyText.trim());
    } catch {
      json = null;
    }

    return {
      httpStatus: 200,
      payload: {
        proxyOk: true,
        status: upstream.status,
        ok: upstream.ok,
        contentType,
        bodyText,
        json,
      },
    };
  } catch (err: any) {
    return {
      httpStatus: 502,
      payload: {
        proxyOk: false,
        error: err?.name === 'AbortError'
          ? 'Koneksi ke Google Apps Script timeout (melebihi 20 detik).'
          : err?.message || 'Gagal menghubungi Google Apps Script dari server.',
      },
    };
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/sheet-proxy', async (req, res) => {
    const url = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const result = await forwardAppsScriptRequest(url, 'GET');
    res.status(result.httpStatus).json(result.payload);
  });

  app.post('/api/sheet-proxy', async (req, res) => {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const method: 'GET' | 'POST' = req.body?.method === 'POST' ? 'POST' : 'GET';
    const payloadText =
      typeof req.body?.payloadText === 'string'
        ? req.body.payloadText
        : req.body?.payload !== undefined
          ? JSON.stringify(req.body.payload)
          : undefined;

    const result = await forwardAppsScriptRequest(url, method, payloadText);
    res.status(result.httpStatus).json(result.payload);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(`[SP-PPT] Server running at http://${HOST}:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('[SP-PPT] Failed to start server:', err);
  process.exit(1);
});
