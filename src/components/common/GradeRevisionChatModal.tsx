import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Send,
  X,
  MessageSquare,
  Shield,
  Clock,
  ArrowRight,
  AlertTriangle,
  Award,
  CheckCheck,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db, formatFirestoreErrorMessage } from '../../core/firebase';
import { useAuth } from '../../core/authContext';
import { useToast } from './Toast';
import { GradeRevisionMessage, GradeRevisionRequest } from '../../core/types';
import {
  approveGradeRevisionRequest,
  rejectGradeRevisionRequest,
  sendGradeRevisionMessage,
  subscribeGradeRevisionMessages,
  fetchUsersByClass,
  mapComplaintDocToRevisionRequest,
} from '../../services/firestoreService';

const BAD_WORDS = [
  'anjing', 'anjg', 'anjir', 'bangsat', 'bajingan', 'kontol', 'kntl', 'memek', 'mmk',
  'ngentot', 'ngentd', 'pepek', 'peler', 'pler', 'tai', 'taik', 'titit', 'kampang',
  'asu', 'asw', 'babi', 'brengsek', 'sialan', 'setan', 'goblok', 'gblk', 'tolol',
  'tlol', 'idiot', 'dungu', 'bodoh', 'bdh', 'sinting', 'edan', 'gila', 'bgst',
  'pukimak', 'pkmk', 'kimak', 'jancuk', 'jancok', 'cok', 'coeg', 'cuk', 'tolo',
  'goblog', 'lonte', 'pelacur', 'sundal', 'jablay', 'bispak', 'perek',
  'fuck', 'fck', 'shit', 'bitch', 'bastard', 'asshole', 'dick', 'pussy', 'cunt',
  'whore', 'slut', 'damn', 'crap', 'wtf', 'stfu',
];

export function checkRevisionBadWords(text: string): { has: boolean; found: string[] } {
  if (!text) return { has: false, found: [] };
  const lower = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const found: string[] = [];
  BAD_WORDS.forEach(word => {
    const regex = new RegExp(`\\b${word}\\b|${word}`, 'i');
    if (regex.test(lower) && !found.includes(word)) found.push(word);
  });
  return { has: found.length > 0, found };
}

interface GradeRevisionChatModalProps {
  requestId: string;
  initialRequest?: GradeRevisionRequest | null;
  onClose: () => void;
}

export const GradeRevisionChatModal: React.FC<GradeRevisionChatModalProps> = ({
  requestId,
  initialRequest = null,
  onClose,
}) => {
  const { user, isTeacher, isGuruPengampu, isAdminRole } = useAuth();
  const { showToast } = useToast();

  const canConfirm = isTeacher || isGuruPengampu || isAdminRole;
  const [request, setRequest] = useState<GradeRevisionRequest | null>(initialRequest);
  const [messages, setMessages] = useState<GradeRevisionMessage[]>(initialRequest?.chatMessages || []);
  const [loadingReq, setLoadingReq] = useState(!initialRequest);
  const [storageMode, setStorageMode] = useState<'gradeRevisionRequests' | 'complaints'>(
    initialRequest?._storage || 'gradeRevisionRequests'
  );
  const [guruPhone, setGuruPhone] = useState<string>('');
  const [guruName, setGuruName] = useState<string>('');
  const [chatText, setChatText] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);

  const [teacherNote, setTeacherNote] = useState('');
  const [processingDecision, setProcessingDecision] = useState<'approve' | 'reject' | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!requestId) return;
    let cancelled = false;
    setLoadingReq(!initialRequest);
    if (initialRequest) {
      setRequest(initialRequest);
      if (initialRequest._storage) setStorageMode(initialRequest._storage);
      if (Array.isArray(initialRequest.chatMessages)) {
        setMessages(initialRequest.chatMessages);
      }
    }

    let unsubReq: (() => void) | null = null;
    let unsubMsg: (() => void) | null = null;
    let unsubFallback: (() => void) | null = null;

    const activateFallbackSubscription = () => {
      if (cancelled || unsubFallback) return;
      unsubReq?.();
      unsubMsg?.();
      unsubReq = null;
      unsubMsg = null;
      setStorageMode('complaints');
      unsubFallback = onSnapshot(
        doc(db, 'complaints', requestId),
        snap => {
          if (cancelled) return;
          if (snap.exists()) {
            const mapped = mapComplaintDocToRevisionRequest(snap.id, snap.data());
            setRequest(mapped);
            const list = Array.isArray(mapped.chatMessages) ? [...mapped.chatMessages] : [];
            list.sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
            setMessages(list);
          }
          setLoadingReq(false);
        },
        err => {
          console.warn('[GradeRevisionChatModal] fallback req error:', err);
          if (!cancelled) setLoadingReq(false);
        }
      );
    };

    if (initialRequest?._storage === 'complaints') {
      activateFallbackSubscription();
    } else {
      unsubReq = onSnapshot(
        doc(db, 'gradeRevisionRequests', requestId),
        snap => {
          if (cancelled) return;
          if (snap.exists()) {
            setStorageMode('gradeRevisionRequests');
            setRequest({ ...snap.data(), id: snap.id, _storage: 'gradeRevisionRequests' } as GradeRevisionRequest);
            setLoadingReq(false);
          } else {
            activateFallbackSubscription();
          }
        },
        () => {
          activateFallbackSubscription();
        }
      );

      unsubMsg = subscribeGradeRevisionMessages(
        requestId,
        list => {
          if (!cancelled) setMessages(list);
        },
        () => {
          activateFallbackSubscription();
        }
      );
    }

    return () => {
      cancelled = true;
      unsubReq?.();
      unsubMsg?.();
      unsubFallback?.();
    };
  }, [requestId]);

  const [targetPhone, setTargetPhone] = useState<string>('');
  const [targetPersonName, setTargetPersonName] = useState<string>('');

  useEffect(() => {
    const clsId = request?.classId || initialRequest?.classId;
    if (!clsId) return;
    let active = true;
    fetchUsersByClass(clsId)
      .then(list => {
        if (!active) return;
        const guru = list.find(u => ['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'].includes(u.role) && u.phone);
        if (guru) {
          setGuruPhone(guru.phone || '');
          setGuruName(guru.displayName || '');
        }
        if (request) {
          // Jika EDIT_GIVEN (mengubah nilai ke teman), penilai adalah request.studentId, dan yang dinilai adalah request.targetStudentId.
          // Jika REVIEW_RECEIVED (meninjau nilai diterima), pemohon adalah request.studentId.
          const personUidToContact = request.requestType === 'EDIT_GIVEN' ? request.studentId : (request.targetStudentId || request.studentId);
          const foundPerson = list.find(u => u.uid === personUidToContact);
          if (foundPerson) {
            setTargetPhone(foundPerson.phone || '');
            setTargetPersonName(foundPerson.displayName || '');
          }
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [request?.classId, initialRequest?.classId, request?.studentId, request?.targetStudentId, request?.requestType]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!user || !request) return;
    const text = chatText.trim();
    if (!text) return;

    const bad = checkRevisionBadWords(text);
    if (bad.has) {
      showToast(`Pesan mengandung kata tidak pantas (${bad.found.join(', ')}). Mohon gunakan bahasa sopan.`, 'error');
      return;
    }

    setSendingMsg(true);
    try {
      const isStudentSender = user.uid === request.studentId && !canConfirm;
      await sendGradeRevisionMessage({
        requestId: request.id,
        classId: request.classId,
        sender: { uid: user.uid, displayName: user.displayName, role: user.role },
        text,
        notifyTeachersFlag: isStudentSender,
        recipientUserIds: !isStudentSender ? [request.studentId] : undefined,
        storage: request._storage || storageMode,
      });
      setChatText('');
    } catch (err: any) {
      showToast('Gagal mengirim pesan: ' + formatFirestoreErrorMessage(err), 'error');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleApprove = async () => {
    if (!user || !request || !canConfirm) return;
    setProcessingDecision('approve');
    try {
      await approveGradeRevisionRequest({
        request,
        teacher: { uid: user.uid, displayName: user.displayName, role: user.role },
        teacherNote: teacherNote.trim(),
      });
      showToast(
        request.requestType === 'EDIT_GIVEN'
          ? `✅ Izin ubah nilai ${request.studentName} disetujui & kunci nilai dibuka!`
          : `✅ Peninjauan nilai ${request.studentName} disetujui.`,
        'success'
      );
      setTeacherNote('');
    } catch (err: any) {
      showToast('Gagal menyetujui pengajuan: ' + formatFirestoreErrorMessage(err), 'error');
    } finally {
      setProcessingDecision(null);
    }
  };

  const handleReject = async () => {
    if (!user || !request || !canConfirm) return;
    if (!teacherNote.trim()) {
      showToast('Tuliskan alasan penolakan pada kolom catatan guru terlebih dahulu.', 'warning');
      return;
    }
    setProcessingDecision('reject');
    try {
      await rejectGradeRevisionRequest({
        request,
        teacher: { uid: user.uid, displayName: user.displayName, role: user.role },
        teacherNote: teacherNote.trim(),
      });
      showToast('Pengajuan revisi nilai ditolak dan siswa telah diberi tahu.', 'info');
      setTeacherNote('');
    } catch (err: any) {
      showToast('Gagal menolak pengajuan: ' + formatFirestoreErrorMessage(err), 'error');
    } finally {
      setProcessingDecision(null);
    }
  };

  const statusMeta: Record<string, { label: string; cls: string }> = {
    PENDING: {
      label: 'Menunggu Konfirmasi Guru',
      cls: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40',
    },
    APPROVED: {
      label: 'Disetujui Guru',
      cls: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40',
    },
    REJECTED: {
      label: 'Ditolak Guru',
      cls: 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/40',
    },
    COMPLETED: {
      label: 'Nilai Diperbarui',
      cls: 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/40',
    },
  };

  const whatsAppHref = (() => {
    if (!request) return '#';
    let phoneClean = guruPhone.replace(/\D/g, '');
    if (phoneClean.startsWith('0')) phoneClean = '62' + phoneClean.slice(1);
    const targetName = request.targetStudentName || request.studentName || 'rekan';
    const guruLabel = guruName ? ` (${guruName})` : '';
    const msg = `Halo Bapak/Ibu Guru${guruLabel}, saya ${user?.displayName} (${user?.role}) telah mengusulkan revisi nilai untuk ${targetName} pada Tahap ${request.stage} dari ${request.currentScore ?? '-'} menjadi ${request.proposedTotalScore ?? '-'}. Alasan: ${request.reason}. Mohon konfirmasi dan persetujuannya. Terima kasih.`;
    return phoneClean
      ? `https://wa.me/${phoneClean}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
  })();

  const teacherWhatsAppHref = (() => {
    if (!request) return '#';
    let phoneClean = targetPhone.replace(/\D/g, '');
    if (phoneClean.startsWith('0')) phoneClean = '62' + phoneClean.slice(1);
    const personName = targetPersonName || (request.requestType === 'EDIT_GIVEN' ? request.studentName : (request.targetStudentName || 'Siswa'));
    const msg = `Halo ${personName}, saya ${user?.displayName || 'Guru'} terkait penilaian Anda pada Tahap ${request.stage}.`;
    return phoneClean
      ? `https://wa.me/${phoneClean}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
  })();

  const st = request ? (statusMeta[request.status] || statusMeta.PENDING) : statusMeta.PENDING;
  const badWordCheck = checkRevisionBadWords(chatText);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/75 backdrop-blur-sm">
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-700 flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-5 bg-gradient-to-r from-indigo-900 via-purple-900 to-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="p-2.5 rounded-2xl bg-white/15 border border-white/25 shrink-0">
              <MessageSquare className="w-5 h-5 text-amber-300" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-black truncate">
                Chat &amp; Konfirmasi Revisi Nilai
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                {request
                  ? `${request.studentName} (${request.role}) • Tahap ${request.stage}`
                  : 'Memuat pengajuan...'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-white/15 text-slate-200 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {loadingReq ? (
          <div className="p-10 text-center text-xs text-slate-400">Memuat ruang chat revisi...</div>
        ) : !request ? (
          <div className="p-10 text-center space-y-2">
            <AlertTriangle className="w-10 h-10 mx-auto text-amber-500" />
            <p className="text-xs font-bold text-slate-700 dark:text-slate-200">Data pengajuan revisi tidak ditemukan.</p>
          </div>
        ) : (
          <>
            {/* WhatsApp Guru Prompt for Student */}
            {!canConfirm && request.status === 'PENDING' && (
              <div className="px-4 py-3 bg-emerald-50 dark:bg-emerald-500/10 border-b border-emerald-200 dark:border-emerald-500/30 flex items-center justify-between gap-3 shrink-0">
                <div className="text-xs text-emerald-900 dark:text-emerald-200">
                  <p className="font-black">Minta Persetujuan ke WhatsApp Guru</p>
                  <p className="text-[11px] opacity-90">Guru tidak menerima notifikasi aplikasi. Klik untuk kirim pesan ke WA Guru.</p>
                </div>
                <a
                  href={whatsAppHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs shrink-0"
                >
                  💬 WhatsApp Guru
                </a>
              </div>
            )}

            {/* WhatsApp Student/Assessor Prompt for Teacher */}
            {canConfirm && (
              <div className="px-4 py-3 bg-blue-50 dark:bg-blue-500/10 border-b border-blue-200 dark:border-blue-500/30 flex items-center justify-between gap-3 shrink-0">
                <div className="text-xs text-blue-900 dark:text-blue-200">
                  <p className="font-black">Hubungi Penilai ({targetPersonName || 'Siswa'}) via WhatsApp</p>
                  <p className="text-[11px] opacity-90">
                    {targetPhone ? `No. WA: ${targetPhone}` : 'Nomor WhatsApp belum terdaftar.'}
                  </p>
                </div>
                <a
                  href={teacherWhatsAppHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs shrink-0"
                >
                  💬 Chat WhatsApp Penilai
                </a>
              </div>
            )}
            {/* Ringkasan Pengajuan */}
            <div className="p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[10px] font-extrabold px-2.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-500/20 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/30">
                  {request.requestType === 'EDIT_GIVEN'
                    ? 'Usulan Revisi Nilai ke Teman'
                    : 'Tinjau Nilai yang Diterima'}
                </span>
                <span className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-md border ${st.cls}`}>
                  {st.label}
                </span>
              </div>

              <div className="text-xs text-slate-700 dark:text-slate-200 space-y-1.5">
                {request.targetStudentName && (
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-1">
                    <p className="text-[11px] font-bold text-slate-800 dark:text-white">
                      Sasaran: {request.targetStudentName} ({request.stage})
                    </p>
                    <div className="flex items-center gap-3 text-xs font-mono">
                      <span className="text-slate-500">Skor Lama: <strong>{request.currentScore ?? '-'}</strong></span>
                      <span className="text-slate-400">➔</span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-black">
                        Usulan Skor Baru: {request.proposedTotalScore ?? '-'}
                      </span>
                    </div>
                  </div>
                )}
                <p className="text-[11px] bg-white dark:bg-slate-900 rounded-xl px-3 py-2 border border-slate-200 dark:border-slate-700">
                  <strong className="text-slate-500 dark:text-slate-400">Alasan Siswa:</strong> {request.reason}
                </p>
                {request.teacherNote && request.status !== 'PENDING' && (
                  <p className="text-[11px] text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-500/10 rounded-xl px-3 py-1.5 border border-emerald-200 dark:border-emerald-500/30">
                    <strong>Catatan {request.approvedBy || 'Guru'}:</strong> {request.teacherNote}
                  </p>
                )}
              </div>
            </div>

            {/* Daftar Chat */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-white dark:bg-slate-900">
              {messages.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-400">
                  Belum ada percakapan. Mulailah diskusi dengan sopan.
                </div>
              ) : (
                messages.map(m => {
                  const isMine = m.senderId === user?.uid;
                  const isTeacherSender = ['Guru Pengampu', 'Guru Pembina', 'Admin', 'Super Admin'].includes(m.senderRole);
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      <div className="flex items-center gap-1.5 mb-1 px-1">
                        <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300">
                          {m.senderName}
                        </span>
                        <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded ${
                          isTeacherSender
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                        }`}>
                          {m.senderRole}
                        </span>
                      </div>
                      <div
                        className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-xs ${
                          isMine
                            ? 'bg-indigo-600 text-white rounded-br-sm'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-bl-sm'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{m.text}</p>
                        <p className={`text-[9px] mt-1 text-right ${isMine ? 'text-indigo-200' : 'text-slate-400'}`}>
                          {m.createdAt
                            ? new Date(m.createdAt).toLocaleString('id-ID', {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            {/* Panel Konfirmasi Khusus Guru (di dalam chat/notifikasi) */}
            {canConfirm && request.status === 'PENDING' && (
              <div className="p-3.5 sm:p-4 bg-amber-50 dark:bg-amber-500/10 border-t border-amber-200 dark:border-amber-500/30 space-y-2.5 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-black text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                    <Shield className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    Konfirmasi Guru (Tinjau Usulan &amp; Terapkan Nilai)
                  </p>
                  {request.requestType === 'REVIEW_RECEIVED' && (
                    <button
                      type="button"
                      onClick={() => {
                        window.dispatchEvent(new CustomEvent('spppt-navigate', { detail: { module: 'rekap-nilai' } }));
                        onClose();
                      }}
                      className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300 hover:underline flex items-center gap-1"
                    >
                      Buka Rekap Nilai <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={teacherNote}
                  onChange={e => setTeacherNote(e.target.value)}
                  placeholder="Catatan guru (opsional saat konfirmasi, wajib jika menolak)..."
                  className="w-full px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-500/40 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-white"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleApprove}
                    disabled={processingDecision !== null}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {processingDecision === 'approve'
                      ? 'Menerapkan...'
                      : request.requestType === 'EDIT_GIVEN'
                        ? 'Konfirmasi & Terapkan Nilai Baru'
                        : 'Setujui Peninjauan Nilai'}
                  </button>
                  <button
                    type="button"
                    onClick={handleReject}
                    disabled={processingDecision !== null}
                    className="py-2.5 px-3.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/15 dark:hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-500/40 font-bold text-xs flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <XCircle className="w-4 h-4" />
                    {processingDecision === 'reject' ? 'Menolak...' : 'Tolak'}
                  </button>
                </div>
              </div>
            )}

            {/* Shortcut ke Menu Penilaian jika siswa disetujui ubah nilai rekan */}
            {!canConfirm && request.status === 'APPROVED' && request.requestType === 'EDIT_GIVEN' && (
              <div className="p-3.5 bg-emerald-50 dark:bg-emerald-500/10 border-t border-emerald-200 dark:border-emerald-500/30 flex items-center justify-between gap-3 shrink-0">
                <div className="text-[11px] text-emerald-900 dark:text-emerald-200">
                  <p className="font-black flex items-center gap-1">
                    <CheckCheck className="w-4 h-4 text-emerald-600" /> Izin Ubah Nilai Aktif!
                  </p>
                  <p className="opacity-90">
                    Guru telah membuka kunci penilaian untuk {request.targetStudentName || 'teman'} ({request.stage}).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent('spppt-navigate', { detail: { module: 'nilai' } }));
                    onClose();
                  }}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shrink-0 shadow-sm"
                >
                  <Award className="w-3.5 h-3.5" /> Ubah Nilai Sekarang
                </button>
              </div>
            )}

            {/* Input Chat */}
            {!canConfirm && (request._storage === 'complaints' || storageMode === 'complaints') && request.status !== 'PENDING' ? (
              <div className="p-3.5 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 text-center text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                Pengajuan revisi ini sudah selesai diproses guru. Silakan ajukan revisi baru jika ada perubahan nilai lagi.
              </div>
            ) : (
              <form
                onSubmit={handleSend}
                className="p-3.5 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 space-y-1.5 shrink-0"
              >
                {badWordCheck.has && (
                  <p className="text-[10px] font-bold text-rose-600 flex items-center gap-1 px-1">
                    <AlertTriangle className="w-3 h-3" /> Pesan mengandung kata tidak pantas ({badWordCheck.found.join(', ')})
                  </p>
                )}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={chatText}
                    onChange={e => setChatText(e.target.value)}
                    maxLength={500}
                    placeholder={
                      canConfirm
                        ? 'Tulis balasan chat kepada siswa...'
                        : 'Tulis pesan diskusi kepada guru...'
                    }
                    className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={sendingMsg || !chatText.trim() || badWordCheck.has}
                    className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 disabled:opacity-50 shadow-xs shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Kirim
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
};
