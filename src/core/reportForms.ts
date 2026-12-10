// src/core/reportForms.ts

export interface FormField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'date' | 'number';
  placeholder?: string;
  hint?: string;
  required?: boolean;
  rows?: number;
}

export interface FormSection {
  title: string;
  fields: FormField[];
}

// Helper untuk field yang sering dipakai
const COMMON_IDENTITAS: FormSection = {
  title: 'Data Utama Pementasan',
  fields: [
    { key: 'judul', label: 'Judul Pementasan', type: 'text', required: true },
    { key: 'tahun', label: 'Tahun Pelajaran', type: 'text', required: true, placeholder: '2026/2027' },
    { key: 'kelompok', label: 'Nama Kelompok Produksi', type: 'text', required: true },
    { key: 'nama', label: 'Nama Lengkap', type: 'text', required: true },
    { key: 'kelas', label: 'Kelas', type: 'text', required: true },
    { key: 'peran', label: 'Peran / Divisi', type: 'text', required: true },
  ],
};

export const REPORT_FORMS: Record<string, FormSection[]> = {
  // 1. PIMPINAN PRODUKSI
  '01-pimpinan-produksi': [
    COMMON_IDENTITAS,
    {
      title: 'A. Sinopsis dan Konsep',
      fields: [
        { key: 'sinopsis', label: 'Sinopsis', type: 'textarea', required: true, hint: 'Tulis sinopsis cerita dalam beberapa kalimat' },
        { key: 'tema', label: 'Tema dan Pesan', type: 'textarea', required: true, hint: 'Tulis tema yang diangkat dan pesan yang ingin disampaikan' },
        { key: 'genre', label: 'Genre dan Gaya Pementasan', type: 'text', required: true },
        { key: 'adegan', label: 'Jumlah Adegan & Durasi', type: 'text', required: true, placeholder: 'Contoh: 5 adegan, total 45 menit' },
      ],
    },
    {
      title: 'B. Gambaran Umum Produksi',
      fields: [
        { key: 'gambaran_proses', label: 'Ceritakan proses produksi dari awal sampai akhir', type: 'textarea', required: true, rows: 5 },
        { key: 'kendala', label: 'Kendala Besar dan Penyelesaiannya', type: 'textarea', required: true, rows: 4 },
        { key: 'evaluasi_diri', label: 'Evaluasi Diri dan Saran', type: 'textarea', required: true, rows: 4 },
      ],
    },
  ],

  // 2. SEKRETARIS
  '02-sekretaris': [
    COMMON_IDENTITAS,
    {
      title: 'A. Administrasi & Notulen',
      fields: [
        { key: 'surat', label: 'Jumlah Surat Dibuat/Dikirim', type: 'text', required: true },
        { key: 'daftar_hadir', label: 'Daftar Hadir yang Dikelola', type: 'textarea', required: true, hint: 'Tulis tanggal dan jumlah hadir' },
        { key: 'kendala', label: 'Kendala Administrasi', type: 'textarea', required: true },
        { key: 'evaluasi', label: 'Evaluasi Diri dan Saran', type: 'textarea', required: true },
      ],
    },
  ],

  // 3. BENDAHARA
  '03-bendahara': [
    COMMON_IDENTITAS,
    {
      title: 'A. Laporan Keuangan',
      fields: [
        { key: 'dana_awal', label: 'Total Dana Awal (Rp)', type: 'number', required: true, placeholder: 'Contoh: 1500000' },
        { key: 'pemasukan', label: 'Total Pemasukan (Rp)', type: 'number', required: true },
        { key: 'pengeluaran', label: 'Total Pengeluaran (Rp)', type: 'number', required: true },
        { key: 'sisa_dana', label: 'Sisa Dana (Rp)', type: 'number', required: true },
        { key: 'catatan_dana', label: 'Catatan Penggunaan Dana', type: 'textarea', required: true, hint: 'Tulis rincian atau hal penting terkait dana' },
      ],
    },
  ],

  // 4. SUTRADARA
  '04-sutradara': [
    COMMON_IDENTITAS,
    {
      title: 'A. Konsep Penyutradaraan',
      fields: [
        { key: 'konsep', label: 'Konsep & Interpretasi Naskah', type: 'textarea', required: true, hint: 'Tulis konsep dan cara naskah diterjemahkan ke panggung' },
        { key: 'blocking', label: 'Catatan Blocking Penting', type: 'textarea', required: true },
        { key: 'evaluasi', label: 'Evaluasi Penyutradaraan', type: 'textarea', required: true },
      ],
    },
  ],

  // 5. ASISTEN SUTRADARA
  '05-asisten-sutradara': [
    COMMON_IDENTITAS,
    {
      title: 'A. Laporan Peran Asisten',
      fields: [
        { key: 'prompt_book', label: 'Catatan Prompt Book & Cue Sheet', type: 'textarea', required: true },
        { key: 'jadwal', label: 'Rekap Jadwal & Kehadiran', type: 'textarea', required: true },
        { key: 'koordinasi', label: 'Koordinasi dengan Sutradara & Divisi', type: 'textarea', required: true },
        { key: 'evaluasi', label: 'Evaluasi Diri dan Saran', type: 'textarea', required: true },
      ],
    },
  ],

  // 6. PEMERAN
  '06-pemeran': [
    COMMON_IDENTITAS,
    {
      title: 'A. Karakter & Latihan',
      fields: [
        { key: 'tokoh', label: 'Nama Tokoh yang Diperankan', type: 'text', required: true },
        { key: 'pendalaman', label: 'Cara Mendalami Karakter', type: 'textarea', required: true },
        { key: 'perkembangan', label: 'Perkembangan Latihan (Awal - Akhir)', type: 'textarea', required: true },
        { key: 'kendala', label: 'Kendala Selama Latihan', type: 'textarea', required: true },
        { key: 'refleksi', label: 'Refleksi Pembelajaran', type: 'textarea', required: true },
      ],
    },
  ],

  // 7. ANGGOTA DIVISI (Berlaku untuk semua anggota)
  '07-anggota-divisi': [
    COMMON_IDENTITAS,
    {
      title: 'A. Kontribusi & Refleksi',
      fields: [
        { key: 'divisi', label: 'Divisi', type: 'text', required: true, placeholder: 'Cth: Perlengkapan / Tata Rias' },
        { key: 'tugas', label: 'Tugas yang Dikerjakan', type: 'textarea', required: true },
        { key: 'kontribusi', label: 'Kontribusi Konkret', type: 'textarea', required: true, hint: 'Tulis tanggal, pekerjaan, dan hasilnya' },
        { key: 'kendala', label: 'Kendala Pribadi & Solusi', type: 'textarea', required: true },
        { key: 'pelajaran', label: 'Yang Saya Pelajari', type: 'textarea', required: true },
      ],
    },
  ],

  // 8-13. KOORDINATOR (Menggunakan template dasar yang sama, bisa disesuaikan teksnya)
  'koordinator-perlengkapan': [
    COMMON_IDENTITAS,
    {
      title: 'A. Laporan Divisi Perlengkapan',
      fields: [
        { key: 'kebutuhan', label: 'Daftar Kebutuhan & Peminjaman', type: 'textarea', required: true },
        { key: 'kondisi', label: 'Kondisi Perlengkapan Akhir', type: 'textarea', required: true },
        { key: 'kendala', label: 'Kendala & Penyelesaian', type: 'textarea', required: true },
        { key: 'evaluasi', label: 'Evaluasi Divisi', type: 'textarea', required: true },
      ],
    },
  ],
  
  'koordinator-publikasi-dokumentasi': [
    COMMON_IDENTITAS,
    {
      title: 'A. Laporan Divisi Publikasi',
      fields: [
        { key: 'poster', label: 'Rencana & Hasil Poster / Medsos', type: 'textarea', required: true },
        { key: 'dokumentasi', label: 'Jadwal & Daftar Berkas Dokumentasi', type: 'textarea', required: true },
        { key: 'kendala', label: 'Kendala & Penyelesaian', type: 'textarea', required: true },
        { key: 'evaluasi', label: 'Evaluasi Divisi', type: 'textarea', required: true },
      ],
    },
  ],

  'koordinator-tata-panggung': [
    COMMON_IDENTITAS,
    {
      title: 'A. Laporan Divisi Tata Panggung',
      fields: [
        { key: 'desain', label: 'Desain & Tata Letak Panggung', type: 'textarea', required: true },
        { key: 'properti', label: 'Daftar Properti & Pembuatannya', type: 'textarea', required: true },
        { key: 'kendala', label: 'Kendala Teknis & Penyelesaian', type: 'textarea', required: true },
        { key: 'evaluasi', label: 'Evaluasi Divisi', type: 'textarea', required: true },
      ],
    },
  ],

  'koordinator-tata-rias': [
    COMMON_IDENTITAS,
    {
      title: 'A. Laporan Divisi Tata Rias',
      fields: [
        { key: 'rancangan', label: 'Rancangan Rias per Karakter', type: 'textarea', required: true },
        { key: 'bahan', label: 'Bahan & Alat yang Digunakan', type: 'textarea', required: true },
        { key: 'kendala', label: 'Kendala & Penyelesaian', type: 'textarea', required: true },
        { key: 'evaluasi', label: 'Evaluasi Divisi', type: 'textarea', required: true },
      ],
    },
  ],

  'koordinator-tata-busana': [
    COMMON_IDENTITAS,
    {
      title: 'A. Laporan Divisi Tata Busana',
      fields: [
        { key: 'kostum', label: 'Rancangan Kostum per Karakter', type: 'textarea', required: true },
        { key: 'bahan', label: 'Bahan & Sumber Kostum', type: 'textarea', required: true },
        { key: 'kendala', label: 'Kendala & Penyelesaian', type: 'textarea', required: true },
        { key: 'evaluasi', label: 'Evaluasi Divisi', type: 'textarea', required: true },
      ],
    },
  ],

  'koordinator-tata-suara-musik': [
    COMMON_IDENTITAS,
    {
      title: 'A. Laporan Divisi Tata Musik',
      fields: [
        { key: 'lagu', label: 'Daftar Lagu & Efek Suara', type: 'textarea', required: true },
        { key: 'sumber', label: 'Sumber Bunyi & Perekaman', type: 'textarea', required: true },
        { key: 'kendala', label: 'Kendala & Penyelesaian', type: 'textarea', required: true },
        { key: 'evaluasi', label: 'Evaluasi Divisi', type: 'textarea', required: true },
      ],
    },
  ],
};

export function getReportForm(code: string): FormSection[] {
  // Jika kode tidak dikenali, gunakan form dasar (misal untuk peran lain)
  return REPORT_FORMS[code] || [
    COMMON_IDENTITAS,
    {
      title: 'Laporan Peran',
      fields: [
        { key: 'ringkasan', label: 'Ringkasan Tugas', type: 'textarea', required: true },
        { key: 'kendala', label: 'Kendala & Penyelesaian', type: 'textarea', required: true },
        { key: 'evaluasi', label: 'Evaluasi Diri & Saran', type: 'textarea', required: true },
      ]
    }
  ];
    }
