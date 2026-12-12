import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  initializeApp as initializeAdminApp,
  cert,
  applicationDefault,
  getApps as getAdminApps,
  App as AdminApp,
} from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWLISTED_TEACHER_EMAILS = new Set([
  'fikriya90@gmail.com',
  'fikri.yassaar15@guru.smp.belajar.id',
]);
const TEACHER_OR_ADMIN_ROLES = new Set([
  'Guru Pengampu',
  'Guru Pembina',
  'Admin',
  'Super Admin',
]);
const ADMIN_ROLES = new Set(['Admin', 'Super Admin']);

function getConfiguredFirebaseConfig(): { projectId: string; firestoreDatabaseId: string } {
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      return {
        projectId: parsed?.projectId ? String(parsed.projectId) : '',
        firestoreDatabaseId: parsed?.firestoreDatabaseId ? String(parsed.firestoreDatabaseId) : '',
      };
    }
  } catch { /* ignore */ }
  return {
    projectId: process.env.VITE_FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '',
    firestoreDatabaseId: '',
  };
}

let cachedAdminInitAttempted = false;
let cachedAdminApp: AdminApp | null = null;

function getFirebaseAdminApp(): AdminApp | null {
  if (cachedAdminInitAttempted) return cachedAdminApp;
  cachedAdminInitAttempted = true;

  try {
    const existing = getAdminApps().find((a) => a.name === 'spppt-admin');
    if (existing) {
      cachedAdminApp = existing;
      return cachedAdminApp;
    }

    const { projectId } = getConfiguredFirebaseConfig();
    const rawSa = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
    if (rawSa) {
      const jsonText = rawSa.startsWith('{')
        ? rawSa
        : Buffer.from(rawSa, 'base64').toString('utf8');
      const parsed = JSON.parse(jsonText);
      if (typeof parsed?.private_key === 'string') {
        parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
      }
      cachedAdminApp = initializeAdminApp(
        {
          credential: cert(parsed),
          ...(projectId || parsed?.project_id ? { projectId: parsed?.project_id || projectId } : {}),
        },
        'spppt-admin'
      );
      return cachedAdminApp;
    }

    cachedAdminApp = initializeAdminApp(
      {
        credential: applicationDefault(),
        ...(projectId ? { projectId } : {}),
      },
      'spppt-admin'
    );
    return cachedAdminApp;
  } catch (err) {
    console.warn('[SP-PPT] Firebase Admin initialization skipped:', (err as any)?.message || err);
    cachedAdminApp = null;
  }

  return cachedAdminApp;
}

function getAdminFirestoreInstance(adminApp: AdminApp) {
  const { firestoreDatabaseId } = getConfiguredFirebaseConfig();
  return firestoreDatabaseId && firestoreDatabaseId !== '(default)'
    ? getAdminFirestore(adminApp, firestoreDatabaseId)
    : getAdminFirestore(adminApp);
}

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

  app.get('/api/admin/auth-capabilities', (_req, res) => {
    const adminApp = getFirebaseAdminApp();
    res.json({
      ok: true,
      directAdminResetAvailable: Boolean(adminApp),
    });
  });

  app.post('/api/admin/set-student-password', async (req, res) => {
    const adminApp = getFirebaseAdminApp();
    if (!adminApp) {
      res.status(503).json({
        ok: false,
        code: 'admin_not_configured',
        error: 'Layanan ubah password langsung server belum aktif (membutuhkan kredensial Firebase Admin).',
      });
      return;
    }

    const authHeader = String(req.headers.authorization || '');
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      res.status(401).json({ ok: false, code: 'unauthorized', error: 'Token otentikasi diperlukan.' });
      return;
    }

    const adminAuth = getAdminAuth(adminApp);
    const adminDb = getAdminFirestoreInstance(adminApp);

    try {
      const decoded = await adminAuth.verifyIdToken(match[1].trim());
      const callerUid = decoded.uid;
      const callerEmail = String(decoded.email || '').trim().toLowerCase();

      const callerSnap = await adminDb.collection('users').doc(callerUid).get();
      const callerData = callerSnap.exists ? callerSnap.data() || {} : {};
      const callerRole = String(callerData.role || '');
      const isAllowlistedTeacher = ALLOWLISTED_TEACHER_EMAILS.has(callerEmail);

      if (!isAllowlistedTeacher && !TEACHER_OR_ADMIN_ROLES.has(callerRole)) {
        res.status(403).json({ ok: false, code: 'forbidden', error: 'Hanya Guru atau Admin yang dapat mengubah password siswa.' });
        return;
      }

      const studentUid = String(req.body?.studentUid || '').trim();
      const newPassword = String(req.body?.newPassword || '')
        .replace(/[\u200B-\u200D\uFEFF\r\n]/g, '')
        .trim();

      if (!studentUid || studentUid.includes('/') || studentUid.length > 128) {
        res.status(400).json({ ok: false, code: 'invalid_uid', error: 'UID siswa tidak valid.' });
        return;
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        res.status(400).json({ ok: false, code: 'invalid_password', error: 'Password baru harus 6 hingga 128 karakter.' });
        return;
      }

      const targetSnap = await adminDb.collection('users').doc(studentUid).get();
      if (!targetSnap.exists) {
        res.status(404).json({ ok: false, code: 'student_not_found', error: 'Profil siswa tidak ditemukan di database.' });
        return;
      }

      const targetData = targetSnap.data() || {};
      const targetRole = String(targetData.role || 'Pemeran');
      if (TEACHER_OR_ADMIN_ROLES.has(targetRole)) {
        res.status(403).json({ ok: false, code: 'forbidden_target', error: 'Endpoint ini hanya dapat digunakan untuk akun siswa.' });
        return;
      }

      const isAdminCaller = ADMIN_ROLES.has(callerRole);
      if (!isAdminCaller && !isAllowlistedTeacher) {
        const callerClassIds = Array.isArray(callerData.classIds) && callerData.classIds.length > 0
          ? callerData.classIds.map(String)
          : (callerData.classId ? [String(callerData.classId)] : []);
        const targetClassId = String(targetData.classId || '');
        let teachesTargetClass = Boolean(targetClassId && callerClassIds.includes(targetClassId));

        if (!teachesTargetClass && targetClassId) {
          const classSnap = await adminDb.collection('classes').doc(targetClassId).get();
          if (classSnap.exists && String(classSnap.data()?.teacherId || '') === callerUid) {
            teachesTargetClass = true;
          }
        }

        if (!teachesTargetClass) {
          res.status(403).json({ ok: false, code: 'forbidden_class', error: 'Anda tidak mengampu kelas siswa ini.' });
          return;
        }
      }

      const updatedUser = await adminAuth.updateUser(studentUid, { password: newPassword });
      const authEmail = String(updatedUser.email || targetData.email || '').trim().toLowerCase();
      const nowIso = new Date().toISOString();

      let firestoreSyncedOnServer = false;
      try {
        await adminDb.collection('userCredentials').doc(studentUid).set({
          uid: studentUid,
          email: authEmail,
          password: newPassword,
          previousPassword: null,
          passwordOutOfSync: false,
          passwordChangedByTeacher: true,
          passwordUpdatedAt: nowIso,
          displayName: targetData.displayName || updatedUser.displayName || '',
          role: targetRole,
          classId: targetData.classId || '',
          className: targetData.className || '',
          phone: targetData.phone || '',
          updatedAt: nowIso,
        }, { merge: true });

        await adminDb.collection('users').doc(studentUid).set({
          ...(authEmail ? { email: authEmail } : {}),
          updatedAt: nowIso,
        }, { merge: true }).catch(() => {});
        firestoreSyncedOnServer = true;
      } catch {
        firestoreSyncedOnServer = false;
      }

      res.json({
        ok: true,
        mode: 'admin_direct',
        firestoreSyncedOnServer,
        email: authEmail,
        password: newPassword,
        displayName: targetData.displayName || '',
      });
    } catch (err: any) {
      const code = err?.code || '';
      const rawMsg = String(err?.message || '');
      if (code === 'auth/id-token-expired' || code === 'auth/argument-error' || code === 'auth/invalid-id-token') {
        res.status(401).json({ ok: false, code: 'invalid_token', error: 'Sesi guru kedaluwarsa. Silakan muat ulang halaman atau login ulang.' });
        return;
      }
      if (code === 'auth/user-not-found') {
        res.status(404).json({ ok: false, code: 'auth_user_not_found', error: 'Akun siswa tidak ditemukan di Firebase Authentication.' });
        return;
      }
      if (
        code === 7 ||
        code === '7' ||
        code === 'permission-denied' ||
        code === 'auth/insufficient-permission' ||
        code === 'app/invalid-credential' ||
        /PERMISSION_DENIED|insufficient|Could not load the default credentials/i.test(rawMsg)
      ) {
        res.status(503).json({
          ok: false,
          code: 'admin_permission_denied',
          error: 'Server aplikasi belum memiliki izin akses Firebase Admin (IAM) pada proyek Firebase.',
        });
        return;
      }
      console.error('[SP-PPT] Failed admin password update:', code || rawMsg);
      res.status(500).json({
        ok: false,
        code: 'server_error',
        error: 'Gagal memperbarui password siswa di Firebase Auth.',
      });
    }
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
