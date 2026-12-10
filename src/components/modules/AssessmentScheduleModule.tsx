import React, { useState, useEffect } from 'react';
import { doc } from 'firebase/firestore';
import { db } from '../../core/firebase';
import { qSetDoc, qOnSnapshot } from '../../core/firestoreQueue';
import { useAuth } from '../../core/authContext';
import { useToast } from '../common/Toast';
import { Save, Clock, Calendar, CheckCircle2 } from 'lucide-react';
import { STAGES } from '../../core/constants';

export const AssessmentScheduleModule: React.FC = () => {
  const { activeClass } = useAuth();
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);
  
  // State form jadwal
  const [scheduleData, setScheduleData] = useState<any>({
    PERSIAPAN: { enabled: false, startDate: '', startTime: '00:00', endDate: '', endTime: '23:59' },
    PELAKSANAAN: { enabled: false, startDate: '', startTime: '00:00', endDate: '', endTime: '23:59' },
    PERTUNJUKAN: { enabled: false, startDate: '', startTime: '00:00', endDate: '', endTime: '23:59' },
    PASCA: { enabled: false, startDate: '', startTime: '00:00', endDate: '', endTime: '23:59' },
  });

  useEffect(() => {
    if (!activeClass) return;
    const ref = doc(db, 'classes', activeClass.id, 'config', 'stageManager');
    
    const unsub = qOnSnapshot(ref, (snap: any) => {
      if (snap.exists() && snap.data().stageDeadlines) {
        // Gabungkan data dari DB dengan default state
        const dbData = snap.data().stageDeadlines;
        setScheduleData((prev: any) => {
          const merged = { ...prev };
          Object.keys(prev).forEach((key) => {
            if (dbData[key]) {
              merged[key] = { ...prev[key], ...dbData[key] };
            }
          });
          return merged;
        });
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

      showToast('Jadwal penilaian berhasil disimpan!', 'success');
    } catch (error: any) {
      showToast('Gagal menyimpan: ' + error.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (stageId: string, field: string, value: any) => {
    setScheduleData((prev: any) => ({
      ...prev,
      [stageId]: {
        ...prev[stageId],
        [field]: value
      }
    }));
  };

  if (!activeClass) return <div className="p-8 text-center text-slate-500">Pilih kelas terlebih dahulu.</div>;

  return (
    <div className="space-y-6 max-w-4xl mx-auto pb-24">
      {/* Header */}
      <div className="p-6 rounded-3xl bg-gradient-to-r from-purple-900 via-indigo-900 to-slate-900 text-white shadow-xl">
        <div className="flex items-center gap-3 mb-4">
          <span className="p-3 rounded-2xl bg-purple-500/20 text-purple-300 border border-purple-500/30">
            <Calendar className="w-7 h-7" />
          </span>
          <div>
            <h2 className="text-xl font-black">Jadwal Penilaian 360</h2>
            <p className="text-xs text-slate-300">Atur kapan siswa boleh mengisi nilai di setiap tahap</p>
          </div>
        </div>
        <button 
          onClick={handleSaveAll} 
          disabled={loading}
          className="w-full py-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold flex items-center justify-center gap-2 shadow-lg transition"
        >
          <Save className="w-5 h-5" />
          {loading ? 'Menyimpan...' : 'Simpan Semua'}
        </button>
      </div>

      <div className="p-4 rounded-2xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 text-xs text-indigo-800 dark:text-indigo-200">
        <p className="font-bold mb-1">Halaman ini HANYA untuk jadwal penilaian.</p>
        <ul className="list-disc pl-5 space-y-1 mt-2">
          <li>Aktifkan <strong>toggle</strong> di tahap yang mau dibuka penilaiannya.</li>
          <li>Isi <strong>tanggal + jam mulai</strong> dan <strong>tanggal + jam selesai</strong>.</li>
          <li>Di luar rentang tersebut, siswa <strong>tidak bisa</strong> mengisi nilai.</li>
        </ul>
      </div>

      {/* List Tahapan */}
      <div className="space-y-4">
        {STAGES.map((stage) => {
          const data = scheduleData[stage.id] || {};
          const isActive = data.enabled === true || data.enabled === 'true';

          return (
            <div key={stage.id} className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm overflow-hidden">
              <div className={`p-4 flex items-center justify-between border-b ${isActive ? 'bg-purple-50 dark:bg-purple-500/10 border-purple-100 dark:border-purple-500/30' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}>
                <div className="flex items-center gap-3">
                  <div className={`p-2 rounded-xl ${isActive ? 'bg-purple-600 text-white' : 'bg-slate-200 text-slate-500'}`}>
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-slate-900 dark:text-white">{stage.name}</h3>
                    <p className="text-[10px] text-slate-500">{stage.desc}</p>
                  </div>
                </div>
                <label className="flex items-center cursor-pointer">
                  <div className="relative">
                    <input 
                      type="checkbox" 
                      className="sr-only" 
                      checked={isActive}
                      onChange={(e) => handleChange(stage.id, 'enabled', e.target.checked)}
                    />
                    <div className={`block w-12 h-7 rounded-full transition ${isActive ? 'bg-purple-600' : 'bg-slate-300 dark:bg-slate-600'}`}></div>
                    <div className={`absolute left-1 top-1 bg-white w-5 h-5 rounded-full transition transform ${isActive ? 'translate-x-5' : ''}`}></div>
                  </div>
                </label>
              </div>

              {isActive && (
                <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Mulai */}
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" /> Mulai Dibuka
                    </label>
                    <div className="flex gap-2">
                      <input 
                        type="date" 
                        value={data.startDate || ''} 
                        onChange={(e) => handleChange(stage.id, 'startDate', e.target.value)}
                        className="flex-1 px-3 py-2 border rounded-xl text-xs dark:bg-slate-800 dark:border-slate-600 dark:text-white" 
                      />
                      <input 
                        type="time" 
                        value={data.startTime || ''} 
                        onChange={(e) => handleChange(stage.id, 'startTime', e.target.value)}
                        className="w-24 px-3 py-2 border rounded-xl text-xs dark:bg-slate-800 dark:border-slate-600 dark:text-white" 
                      />
                    </div>
                  </div>

                  {/* Selesai */}
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" /> Ditutup
                    </label>
                    <div className="flex gap-2">
                      <input 
                        type="date" 
                        value={data.endDate || ''} 
                        onChange={(e) => handleChange(stage.id, 'endDate', e.target.value)}
                        className="flex-1 px-3 py-2 border rounded-xl text-xs dark:bg-slate-800 dark:border-slate-600 dark:text-white" 
                      />
                      <input 
                        type="time" 
                        value={data.endTime || ''} 
                        onChange={(e) => handleChange(stage.id, 'endTime', e.target.value)}
                        className="w-24 px-3 py-2 border rounded-xl text-xs dark:bg-slate-800 dark:border-slate-600 dark:text-white" 
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
