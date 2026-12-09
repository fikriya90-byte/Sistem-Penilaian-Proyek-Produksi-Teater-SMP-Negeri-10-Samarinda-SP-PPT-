import React, { useState, useEffect } from 'react';
import { doc } from 'firebase/firestore';
import { db } from '../../core/firebase';
import { qSetDoc, qOnSnapshot } from '../../core/firestoreQueue';
import { useAuth } from '../../core/authContext';
import { useToast } from '../common/Toast';
import { Save, Clock, Calendar } from 'lucide-react';

export const AssessmentScheduleModule: React.FC = () => {
  const { activeClass } = useAuth();
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);
  
  // State form jadwal Anda (sesuaikan dengan kebutuhan)
  const [scheduleData, setScheduleData] = useState<any>({
    PERSIAPAN: { enabled: false, startDate: '', endDate: '' },
    PELAKSANAAN: { enabled: false, startDate: '', endDate: '' },
    PERTUNJUKAN: { enabled: false, startDate: '', endDate: '' },
    PASCA: { enabled: false, startDate: '', endDate: '' },
  });

  useEffect(() => {
    if (!activeClass) return;
    const ref = doc(db, 'classes', activeClass.id, 'config', 'stageManager');
    
    // Menggunakan Antrian onSnapshot
    const unsub = qOnSnapshot(ref, (snap) => {
      if (snap.exists() && snap.data().stageDeadlines) {
        setScheduleData(snap.data().stageDeadlines);
      }
    });
    return () => unsub();
  }, [activeClass]);

  const handleSaveAll = async () => {
    if (!activeClass) return;
    setLoading(true);
    try {
      const ref = doc(db, 'classes', activeClass.id, 'config', 'stageManager');
      
      // ✅ SIMPAN MENGGUNAKAN ANTRIAN
      await qSetDoc(ref, {
        stageDeadlines: scheduleData,
        updatedAt: new Date().toISOString()
      }, { merge: true });

      showToast('Jadwal penilaian berhasil disimpan ke antrian!', 'success');
    } catch (error: any) {
      showToast('Gagal menyimpan: ' + error.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto p-4">
      {/* Header */}
      <div className="p-6 rounded-3xl bg-gradient-to-r from-purple-900 to-slate-900 text-white shadow-xl">
        <h2 className="text-xl font-black">Jadwal Penilaian 360</h2>
        <p className="text-xs text-slate-300">Atur kapan siswa boleh mengisi nilai di setiap tahap</p>
      </div>

      <button 
        onClick={handleSaveAll} 
        disabled={loading}
        className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold flex items-center justify-center gap-2"
      >
        <Save className="w-5 h-5" />
        {loading ? 'Menyimpan ke Antrian...' : 'Simpan Semua'}
      </button>

      {/* Render Form Tahapan di sini (PERSIAPAN, PELAKSANAAN, dll) */}
      {/* ... kode UI form Anda ... */}
    </div>
  );
};
