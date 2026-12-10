import React, { useState, useEffect } from 'react';
import {
  Database, Download, Upload, ShieldCheck, AlertTriangle, CheckCircle,
  HardDrive, RefreshCw, X, CloudDownload, Link2, Layers, WifiOff, Wifi,
  Send, Code2, Copy, Check, History,
} from 'lucide-react';
import { useAuth } from '../../core/authContext';
import { useToast } from '../common/Toast';
import {
  createBackup, downloadBackupJSON, restoreBackup, validateBackupFile,
  getLatestLocalBackup, BackupData,
} from '../../utils/backupRestore';
import { recordAuditLog } from '../../services/firestoreService';
import {
  getSheetBackupUrl, saveSheetBackupUrl, fetchSheetAssessments,
  syncSheetRowsToFirestore, loadSharedSheetBackupUrl,
  EXTRA_SYNC_MODULES, syncFullClassBackupToSheet,
  fetchExtraDatasetFromSheet,
} from '../../core/sheetBackup';
import { FULL_CODE_GS } from '../../core/appsScriptTemplate';
import { useOnlineStatus, useOfflineOutbox } from '../../hooks/usePWA';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../../core/firebase';

export const BackupModule: React.FC = () => {
  const { user, activeClass, isGuruPengampu, isAdminRole } = useAuth();
  const { showToast } = useToast();
  const isOnline = useOnlineStatus();
  const { items: outboxItems, count: outboxCount, flushing: isFlushingOutbox, flushNow } = useOfflineOutbox();

  const [isBackingUp, setIsBackingUp] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreData, setRestoreData] = useState<BackupData | null>(null);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);

  const [sheetUrl, setSheetUrl] = useState(() => getSheetBackupUrl());
  const [sheetStatus, setSheetStatus] = useState<{ count: number | null; error: string | null }>({ count: null, error: null });
  const [isSyncingSheet, setIsSyncingSheet] = useState(false);

  const [selectedExtraModules, setSelectedExtraModules] = useState<string[]>(() =>
    EXTRA_SYNC_MODULES.map((m) => m.id)
  );
  const [isSyncingExtra, setIsSyncingExtra] = useState(false);
  const [isPullingExtra, setIsPullingExtra] = useState(false);
  const [extraSyncResult, setExtraSyncResult] = useState<string | null>(null);
  const [localSnapshot, setLocalSnapshot] = useState<BackupData | null>(null);
  const [showCodeGuide, setShowCodeGuide] = useState(true);
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    loadSharedSheetBackupUrl().then(url => {
      if (url) setSheetUrl(url);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!activeClass) {
      setLocalSnapshot(null);
      return;
    }
    setLocalSnapshot(getLatestLocalBackup(activeClass.id)?.snapshot ?? null);
  }, [activeClass?.id]);

  const canAccess = isGuruPengampu || isAdminRole;

  if (!canAccess) {
    return (
      <div className="p-12 text-center bg-white/85 dark:bg-slate-900/85 backdrop-blur-md rounded-3xl border border-slate-200/80 dark:border-slate-700/80">
        <ShieldCheck className="w-12 h-12 mx-auto text-slate-300 mb-3" />
        <h3 className="text-sm font-extrabold text-slate-700 dark:text-slate-200">Akses Terbatas</h3>
        <p className="text-xs text-slate-500 mt-1">Hanya Guru Pengampu dan Admin yang dapat mengakses backup.</p>
      </div>
    );
  }

  const toggleExtraModule = (id: string) => {
    setSelectedExtraModules((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleBackup = async () => {
    if (!activeClass) return;
    setIsBackingUp(true);
    try {
      const backup = await createBackup(activeClass.id);
      backup.className = activeClass.name;
      setLocalSnapshot(backup);
      downloadBackupJSON(backup);
      await recordAuditLog({
        userId: user!.uid,
        userName: user!.displayName,
        role: user!.role,
        action: 'CREATE',
        targetType: 'Backup',
        targetId: activeClass.id,
        details: `Backup data ${activeClass.name}`,
      });
      showToast('Backup JSON berhasil diunduh & disimpan ke cache offline!', 'success');
    } catch (err: any) {
      showToast('Gagal backup: ' + err.message, 'error');
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleSyncExtraToSheet = async () => {
    if (!activeClass) return;
    if (selectedExtraModules.length === 0) {
      showToast('Pilih minimal 1 paket data untuk disinkronkan.', 'warning');
      return;
    }
    setIsSyncingExtra(true);
    setExtraSyncResult(null);
    try {
      const backup = await createBackup(activeClass.id);
      backup.className = activeClass.name;
      setLocalSnapshot(backup);
      const res = await syncFullClassBackupToSheet(backup, selectedExtraModules);
      setExtraSyncResult(res.message);
      if (res.status === 'synced') {
        showToast(res.message, 'success');
        await recordAuditLog({
          userId: user!.uid,
          userName: user!.displayName,
          role: user!.role,
          action: 'UPDATE',
          targetType: 'SheetBackupExtra',
          targetId: activeClass.id,
          details: `Sinkronisasi ${res.syncedGroups.length} modul ke Google Sheet`,
        });
      } else {
        showToast(res.message, 'info');
      }
    } catch (err: any) {
      showToast('Gagal sinkronisasi ekstra: ' + (err?.message || 'Unknown'), 'error');
    } finally {
      setIsSyncingExtra(false);
    }
  };

  const handlePullExtraFromSheet = async () => {
    if (!activeClass) return;
    if (!sheetUrl.trim()) {
      showToast('Isi dan simpan URL Apps Script terlebih dahulu.', 'warning');
      return;
    }
    if (selectedExtraModules.length === 0) {
      showToast('Pilih minimal 1 paket data yang ingin dipulihkan.', 'warning');
      return;
    }
    setIsPullingExtra(true);
    setExtraSyncResult(null);
    try {
      const collections: Record<string, any[]> = {};
      const configs: Record<string, any> = {};
      const stats: Record<string, number> = {};
      let foundModules = 0;
      let totalDocs = 0;

      const selectedDefs = EXTRA_SYNC_MODULES.filter((m) => selectedExtraModules.includes(m.id));
      for (const mod of selectedDefs) {
        const records = await fetchExtraDatasetFromSheet(activeClass.id, mod.id);
        if (!records || typeof records !== 'object') continue;
        let hasAny = false;
        Object.entries(records).forEach(([col, val]) => {
          if ((col === 'stageManager' || col === 'assessorWeights' || col === 'booking') && val && !Array.isArray(val)) {
            configs[col] = val;
            hasAny = true;
          } else if (Array.isArray(val)) {
            collections[col] = val;
            stats[col] = val.length;
            totalDocs += val.length;
            if (val.length > 0) hasAny = true;
          }
        });
        if (hasAny) foundModules++;
      }

      if (foundModules === 0) {
        setExtraSyncResult('Belum ada backup modul ekstra di Google Sheet untuk kelas ini.');
        showToast('Belum ada data backup ekstra di Google Sheet untuk kelas ini.', 'warning');
        return;
      }

      const assembled: BackupData = {
        version: '2.0-sheet',
        createdAt: new Date().toISOString(),
        classId: activeClass.id,
        className: activeClass.name,
        collections,
        configs,
        stats,
      };
      setExtraSyncResult(`Ditemukan ${foundModules} modul (${totalDocs} dokumen) dari Google Sheet siap dipulihkan.`);
      setRestoreData(assembled);
      setIsConfirmOpen(true);
    } catch (err: any) {
      showToast('Gagal menarik modul ekstra dari Sheet: ' + (err?.message || 'Unknown'), 'error');
    } finally {
      setIsPullingExtra(false);
    }
  };

  const handleFlushOutbox = async () => {
    const res = await flushNow();
    if (res.flushed > 0) {
      showToast(`${res.flushed} antrean offline berhasil dikirim ke Google Sheet!`, 'success');
    } else if (res.remaining > 0) {
      showToast(`Masih ada ${res.remaining} antrean menunggu koneksi / URL Apps Script.`, 'warning');
    } else {
      showToast('Tidak ada antrean yang tertunda.', 'info');
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = await validateBackupFile(file);
      setRestoreData(data);
      setIsConfirmOpen(true);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
    e.target.value = '';
  };

  const handleSelectLocalSnapshot = () => {
    if (!localSnapshot) return;
    setRestoreData(localSnapshot);
    setIsConfirmOpen(true);
  };

  const handleConfirmRestore = async () => {
    if (!restoreData || !user) return;
    setIsRestoring(true);
    setIsConfirmOpen(false);
    try {
      const result = await restoreBackup(restoreData);
      await recordAuditLog({
        userId: user.uid,
        userName: user.displayName,
        role: user.role,
        action: 'UPDATE',
        targetType: 'Restore',
        targetId: restoreData.classId,
        details: `Restore data dari backup`,
      });
      showToast(`${result.restored} dokumen berhasil dipulihkan!`, 'success');
      setRestoreData(null);
    } catch (err: any) {
      showToast('Gagal restore: ' + err.message, 'error');
    } finally {
      setIsRestoring(false);
    }
  };

  const handleSaveAndPullSheet = async () => {
    if (!activeClass) return;
    setIsSyncingSheet(true);
    setSheetStatus({ count: null, error: null });
    try {
      const saved = await saveSheetBackupUrl(sheetUrl, true);
      setSheetUrl(saved);
      if (!saved) {
        showToast('URL Apps Script dihapus.', 'info');
        return;
      }
      const rows = await fetchSheetAssessments(activeClass.id);
      setSheetStatus({ count: rows.length, error: null });
      showToast(`Terhubung! Ditemukan ${rows.length} data nilai di Google Sheet untuk kelas ${activeClass.name}.`, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Gagal terhubung ke Apps Script';
      setSheetStatus({ count: null, error: msg });
      showToast('Gagal: ' + msg, 'error');
    } finally {
      setIsSyncingSheet(false);
    }
  };

  const handleRestoreSheetToFirestore = async () => {
    if (!activeClass || !user) return;
    setIsSyncingSheet(true);
    try {
      const rows = await fetchSheetAssessments(activeClass.id);
      if (rows.length === 0) {
        showToast('Tidak ada data nilai di Google Sheet untuk kelas ini.', 'warning');
        return;
      }
      const snap = await getDocs(query(collection(db, 'assessments'), where('classId', '==', activeClass.id)));
      const fsRows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      const res = await syncSheetRowsToFirestore(fsRows, rows);
      await recordAuditLog({
        userId: user.uid,
        userName: user.displayName,
        role: user.role,
        action: 'UPDATE',
        targetType: 'SheetRestore',
        targetId: activeClass.id,
        details: `Pulihkan ${res.synced} nilai dari Google Sheet ke Firestore`,
      });
      setSheetStatus({ count: rows.length, error: null });
      showToast(`${res.synced} nilai dipulihkan ke Firestore (${res.skipped} sudah ada, ${res.failed} gagal).`, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Gagal memulihkan dari Sheet';
      setSheetStatus({ count: null, error: msg });
      showToast('Gagal: ' + msg, 'error');
    } finally {
      setIsSyncingSheet(false);
    }
  };

  const handleCopyCodeSnippet = async () => {
    try {
      await navigator.clipboard.writeText(FULL_CODE_GS);
      setCopiedCode(true);
      showToast('Seluruh skrip Code.gs lengkap berhasil disalin!', 'success');
      setTimeout(() => setCopiedCode(false), 2500);
    } catch {
      showToast('Gagal menyalin otomatis, silakan gunakan tombol Unduh Code.gs.', 'warning');
    }
  };

  const handleDownloadCodeGs = () => {
    const blob = new Blob([FULL_CODE_GS], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Code.gs';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('File Code.gs lengkap berhasil diunduh!', 'success');
  };

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="p-6 rounded-3xl bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white shadow-xl border border-indigo-500/20">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="p-3 rounded-2xl bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
              <Database className="w-7 h-7" />
            </span>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-300 bg-indigo-500/20 px-2.5 py-0.5 rounded-full border border-indigo-500/30">
                Backup & Semi-Offline Sync
              </span>
              <h2 className="text-xl font-black text-white mt-1 font-display">Pusat Cadangan & Hemat Kuota</h2>
              <p className="text-xs text-slate-300 mt-0.5">
                Simpan cadangan ke Google Sheet, file JSON, dan cache lokal agar tetap lancar saat kuota terbatas
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border ${
              isOnline
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
            }`}>
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {isOnline ? 'Mode Online' : 'Mode Semi-Offline'}
            </span>
          </div>
        </div>
      </div>

      {/* ANTREAN SINKRONISASI OFFLINE */}
      {(outboxCount > 0 || localSnapshot) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-5 rounded-3xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border border-amber-200/80 dark:border-amber-500/30 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                  <Send className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Antrean Outbox Offline ({outboxCount})
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Otomatis dikirim ke Google Sheet saat koneksi tersedia
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleFlushOutbox}
                disabled={isFlushingOutbox || outboxCount === 0 || !isOnline}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs disabled:opacity-50 flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isFlushingOutbox ? 'animate-spin' : ''}`} />
                Kirim Sekarang
              </button>
            </div>
            {outboxCount > 0 ? (
              <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                {outboxItems.slice(0, 5).map((item) => (
                  <div key={item.id} className="px-3 py-2 rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200/60 dark:border-amber-500/20 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">{item.label}</span>
                    <span className="text-[10px] text-slate-500 shrink-0 ml-2 tabular-nums">
                      {new Date(item.createdAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold">
                Semua perubahan sudah tersinkronisasi.
              </p>
            )}
          </div>

          <div className="p-5 rounded-3xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/80 shadow-sm flex flex-col justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400">
                <History className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Snapshot Offline Terakhir</h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {localSnapshot
                    ? `Disimpan ${new Date(localSnapshot.createdAt).toLocaleString('id-ID')}`
                    : 'Belum ada snapshot lokal untuk kelas ini'}
                </p>
              </div>
            </div>
            {localSnapshot && (
              <button
                type="button"
                onClick={handleSelectLocalSnapshot}
                disabled={isRestoring}
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                Pulihkan dari Snapshot Perangkat
              </button>
            )}
          </div>
        </div>
      )}

      {/* BACKUP / RESTORE JSON */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-6 rounded-3xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border border-emerald-200/80 dark:border-emerald-500/30 shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-3 rounded-2xl bg-emerald-500 text-white">
              <Download className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">Backup Lengkap (JSON)</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Unduh file cadangan + simpan ke memori offline perangkat</p>
            </div>
          </div>
          <button onClick={handleBackup} disabled={isBackingUp || !activeClass}
            className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-xs shadow-md disabled:opacity-50 flex items-center justify-center gap-2">
            {isBackingUp ? <><RefreshCw className="w-4 h-4 animate-spin" /> Sedang backup...</> : <><Download className="w-4 h-4" /> Unduh Backup Sekarang</>}
          </button>
        </div>

        <div className="p-6 rounded-3xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border border-amber-200/80 dark:border-amber-500/30 shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-3 rounded-2xl bg-amber-500 text-white">
              <Upload className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">Restore dari File</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Pulihkan seluruh koleksi & bobot nilai dari file JSON</p>
            </div>
          </div>
          <label className={`w-full py-3 rounded-xl font-bold text-xs shadow-md flex items-center justify-center gap-2 cursor-pointer ${
            isRestoring ? 'bg-slate-300 text-slate-500' : 'bg-amber-500 hover:bg-amber-600 text-slate-950'
          }`}>
            <input type="file" accept=".json" className="hidden" onChange={handleFileSelect} disabled={isRestoring} />
            {isRestoring ? <><RefreshCw className="w-4 h-4 animate-spin" /> Sedang restore...</> : <><Upload className="w-4 h-4" /> Pilih File Backup (.json)</>}
          </label>
        </div>
      </div>

      {/* INTEGRASI APPS SCRIPT / GOOGLE SHEET */}
      <div className="p-6 rounded-3xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border border-indigo-200/80 dark:border-indigo-500/30 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-2xl bg-indigo-600 text-white">
              <CloudDownload className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Integrasi Apps Script & Google Sheet Backup
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Cadangkan nilai serta data ekstra kelas ke Google Sheet untuk meringankan kuota baca/tulis Firestore
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowCodeGuide(!showCodeGuide)}
            className="px-3 py-1.5 rounded-xl border border-indigo-200 dark:border-indigo-500/40 bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-xs font-bold flex items-center gap-1.5 hover:bg-indigo-100 dark:hover:bg-indigo-500/20"
          >
            <Code2 className="w-3.5 h-3.5" />
            {showCodeGuide ? 'Tutup Panduan Code.gs' : 'Lihat Panduan Code.gs'}
          </button>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5 text-indigo-600" /> URL Web App Apps Script (<code>.../exec</code>)
          </label>
          <input
            type="url"
            value={sheetUrl}
            onChange={(e) => setSheetUrl(e.target.value)}
            placeholder="https://script.google.com/macros/s/.../exec"
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono text-slate-800 dark:text-white"
          />
        </div>

        {sheetStatus.error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
            {sheetStatus.error}
          </div>
        )}
        {sheetStatus.count !== null && !sheetStatus.error && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-300 font-semibold">
            Ditemukan <strong className="tabular-nums">{sheetStatus.count}</strong> data penilaian di Google Sheet untuk kelas {activeClass?.name}.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={handleSaveAndPullSheet}
            disabled={isSyncingSheet || !activeClass}
            className="py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-md disabled:opacity-50 flex items-center justify-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncingSheet ? 'animate-spin' : ''}`} />
            Simpan URL & Cek Nilai Sheet
          </button>
          <button
            type="button"
            onClick={handleRestoreSheetToFirestore}
            disabled={isSyncingSheet || !activeClass || !sheetUrl.trim()}
            className="py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md disabled:opacity-50 flex items-center justify-center gap-2"
          >
            <Upload className="w-4 h-4" />
            Pulihkan Nilai Sheet ke Firestore
          </button>
        </div>

        {/* SINKRONISASI EKSTRA KE GOOGLE SHEET */}
        <div className="pt-4 border-t border-slate-200/70 dark:border-slate-700/70 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-indigo-500" /> Sinkronisasi Ekstra Data Kelas ke Sheet
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Pilih modul tambahan yang ingin dicadangkan ke Google Sheet & penyimpanan offline perangkat
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setSelectedExtraModules((prev) =>
                  prev.length === EXTRA_SYNC_MODULES.length ? [] : EXTRA_SYNC_MODULES.map((m) => m.id)
                )
              }
              className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              {selectedExtraModules.length === EXTRA_SYNC_MODULES.length ? 'Kosongkan Pilihan' : 'Pilih Semua'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {EXTRA_SYNC_MODULES.map((mod) => {
              const checked = selectedExtraModules.includes(mod.id);
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => toggleExtraModule(mod.id)}
                  className={`p-3 rounded-2xl border text-left transition ${
                    checked
                      ? 'bg-indigo-50/90 dark:bg-indigo-500/15 border-indigo-400 dark:border-indigo-500/60'
                      : 'bg-slate-50/70 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">{mod.label}</span>
                    <span className={`w-4 h-4 rounded flex items-center justify-center text-[10px] font-black ${
                      checked ? 'bg-indigo-600 text-white' : 'bg-slate-200 dark:bg-slate-700 text-transparent'
                    }`}>
                      ✓
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">{mod.description}</p>
                </button>
              );
            })}
          </div>

          {extraSyncResult && (
            <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 text-xs text-indigo-900 dark:text-indigo-200 font-medium">
              {extraSyncResult}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleSyncExtraToSheet}
              disabled={isSyncingExtra || isPullingExtra || !activeClass || selectedExtraModules.length === 0}
              className="py-3 rounded-xl bg-slate-900 dark:bg-amber-500 hover:bg-slate-800 dark:hover:bg-amber-600 text-white dark:text-slate-950 font-bold text-xs shadow-md disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <RefreshCw className={`w-4 h-4 ${isSyncingExtra ? 'animate-spin' : ''}`} />
              {isSyncingExtra
                ? 'Mengirim ke Sheet...'
                : `Kirim ${selectedExtraModules.length} Modul ke Sheet`}
            </button>

            <button
              type="button"
              onClick={handlePullExtraFromSheet}
              disabled={isPullingExtra || isSyncingExtra || !activeClass || !sheetUrl.trim() || selectedExtraModules.length === 0}
              className="py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-md disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <CloudDownload className={`w-4 h-4 ${isPullingExtra ? 'animate-spin' : ''}`} />
              {isPullingExtra
                ? 'Menarik Data dari Sheet...'
                : `Pulihkan ${selectedExtraModules.length} Modul dari Sheet`}
            </button>
          </div>
        </div>

        {showCodeGuide && (
          <div className="p-4 sm:p-5 rounded-2xl bg-slate-900 text-slate-100 border border-slate-700 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold text-amber-300">
                  Skrip Lengkap Apps Script (`Code.gs`) — Siap Pakai
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Mendukung Nilai 360, Nilai Pertunjukan, Config Tahapan, Kode Kelas, dan Backup Ekstra (auto-chunking)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadCodeGs}
                  className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh Code.gs
                </button>
                <button
                  type="button"
                  onClick={handleCopyCodeSnippet}
                  className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold flex items-center gap-1"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedCode ? 'Tersalin!' : 'Salin Semua'}
                </button>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-800/80 border border-slate-700 text-[11px] text-slate-200 space-y-1">
              <p className="font-bold text-amber-300">Langkah Pemasangan (2 menit):</p>
              <ol className="list-decimal pl-4 space-y-0.5 text-slate-300">
                <li>Buka Google Sheet cadangan Anda lalu klik <strong>Ekstensi &rarr; Apps Script</strong>.</li>
                <li>Hapus isi lama di <code>Code.gs</code>, lalu tempel skrip lengkap di bawah dan tekan <strong>Simpan (Ctrl+S)</strong>.</li>
                <li>Klik <strong>Deploy &rarr; New deployment</strong> (atau <em>Manage deployments &rarr; Edit &rarr; New version</em>) &rarr; pilih <strong>Web app</strong>.</li>
                <li>Atur <strong>Execute as: Me</strong> dan <strong>Who has access: Anyone</strong>, lalu salin URL <code>.../exec</code> ke kolom di atas dan klik <strong>Simpan URL &amp; Cek Nilai Sheet</strong>.</li>
              </ol>
            </div>

            <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto max-h-80 overflow-y-auto p-3 rounded-xl bg-slate-950 border border-slate-800 leading-relaxed">
              {FULL_CODE_GS}
            </pre>
          </div>
        )}
      </div>

      <div className="p-5 rounded-3xl bg-blue-50/90 dark:bg-blue-950/40 backdrop-blur-sm border border-blue-200 dark:border-blue-500/30">
        <div className="flex items-start gap-3">
          <HardDrive className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
          <div className="text-xs text-blue-900 dark:text-blue-200">
            <p className="font-bold">Tips Penghematan Kuota & Semi-Offline:</p>
            <ul className="list-disc pl-4 mt-1 space-y-0.5 text-[11px]">
              <li>Aplikasi otomatis menyimpan cache data kelas, rekap nilai, dan antrean offline di perangkat.</li>
              <li>Sinkronkan modul ekstra ke Google Sheet secara berkala agar data tetap aman meski kuota Firestore penuh.</li>
              <li>Unduh file JSON minimal 1x per minggu dan simpan di Google Drive sekolah.</li>
            </ul>
          </div>
        </div>
      </div>

      {isConfirmOpen && restoreData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/70 backdrop-blur-sm">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl shadow-2xl p-6 border border-slate-200 dark:border-slate-700">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-500" /> Konfirmasi Restore
              </h3>
              <button onClick={() => setIsConfirmOpen(false)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs mb-3">
              <p className="text-slate-500 dark:text-slate-400">File / Snapshot Backup:</p>
              <p className="font-bold text-slate-900 dark:text-white">Kelas {restoreData.className || restoreData.classId}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Dibuat: {new Date(restoreData.createdAt).toLocaleString('id-ID')}</p>
            </div>
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 mb-4">
              <p className="text-[11px] text-rose-800 dark:text-rose-200">
                <AlertTriangle className="w-3.5 h-3.5 inline mr-1" /> Data saat ini akan <strong>ditimpa</strong>.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setIsConfirmOpen(false)} className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">Batal</button>
              <button onClick={handleConfirmRestore} disabled={isRestoring}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-sm flex items-center gap-2">
                <CheckCircle className="w-3.5 h-3.5" /> Ya, Restore
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
