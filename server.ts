import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getCliArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefixed = process.argv.find((arg) => arg.startsWith(`${flag}=`));
  if (prefixed) return prefixed.slice(flag.length + 1);
  return undefined;
}

const PORT = Number(getCliArg('--port') || process.env.PORT || 3000);
const HOST = getCliArg('--host') || process.env.HOST || '0.0.0.0';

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
  const httpServer = http.createServer(app);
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

  let vite: Awaited<ReturnType<typeof createViteServer>> | null = null;

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        watch: process.env.DISABLE_HMR === 'true' ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.on('error', (err) => {
    console.error('[SP-PPT] HTTP server error:', err);
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(PORT, HOST, () => {
      httpServer.off('error', reject);
      console.log(`[SP-PPT] Server running at http://${HOST}:${PORT}`);
      resolve();
    });
  });

  const shutdown = async () => {
    try {
      await vite?.close();
    } catch {
      /* ignore */
    }
    httpServer.close(() => process.exit(0));
  };

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

process.on('unhandledRejection', (reason) => {
  console.error('[SP-PPT] Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[SP-PPT] Uncaught exception:', err);
});

startServer().catch(err => {
  console.error('[SP-PPT] Failed to start server:', err);
  process.exit(1);
});
