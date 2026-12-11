// src/core/draftStore.ts
// Utilitas manajemen draft input lokal (auto-save/restore) dan sanitasi input form

const DRAFT_PREFIX = 'spppt-input-draft:';

/**
 * Simpan draft form lokal dengan timestamp
 */
export function saveInputDraft<T = any>(key: string, data: T): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const payload = {
      data,
      savedAt: Date.now(),
    };
    localStorage.setItem(`${DRAFT_PREFIX}${key}`, JSON.stringify(payload));
  } catch {
    /* kuota storage aman diabaikan */
  }
}

/**
 * Ambil draft form lokal (jika belum kedaluwarsa, default 7 hari)
 */
export function loadInputDraft<T = any>(key: string, maxAgeMs = 7 * 24 * 3600 * 1000): { data: T; savedAt: number } | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${DRAFT_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.data === undefined) return null;
    if (Date.now() - (parsed.savedAt || 0) > maxAgeMs) {
      clearInputDraft(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Hapus draft form lokal setelah berhasil submit
 */
export function clearInputDraft(key: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${DRAFT_PREFIX}${key}`);
  } catch {
    /* ignore */
  }
}

/**
 * Sanitasi input nominal mata uang (mencegah NaN, negatif, string aneh)
 */
export function sanitizeCurrencyInput(val: string | number | undefined | null): number {
  if (val === undefined || val === null) return 0;
  if (typeof val === 'number') {
    return isNaN(val) || !isFinite(val) ? 0 : Math.max(0, Math.floor(val));
  }
  // Hapus "Rp", spasi, titik (pemisah ribuan), ganti koma ke titik desimal jika ada
  const cleanStr = String(val)
    .replace(/[^\d.,]/g, '')
    .replace(/\./g, '')
    .replace(/,/g, '.');
  const num = parseFloat(cleanStr);
  return isNaN(num) || !isFinite(num) ? 0 : Math.max(0, Math.floor(num));
}

/**
 * Sanitasi angka dalam rentang min-max (auto clamp)
 */
export function sanitizeNumberInRange(
  val: string | number | undefined | null,
  min: number,
  max: number,
  defaultVal = 0
): number {
  if (val === undefined || val === null || val === '') return defaultVal;
  const num = typeof val === 'number' ? val : parseFloat(String(val).replace(/,/g, '.'));
  if (isNaN(num) || !isFinite(num)) return defaultVal;
  return Math.min(max, Math.max(min, Math.round(num * 10) / 10));
}

/**
 * Sanitasi input kode kelas saat mengetik (hapus spasi, uppercase, normalkan multiple hyphen)
 */
export function sanitizeClassCode(code: string | undefined | null): string {
  if (!code) return '';
  return code
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/-+/g, '-');
}

/**
 * Normalisasi kode kelas untuk perbandingan (abaikan tanda hubung, underscore, spasi, dan huruf besar/kecil)
 */
export function normalizeClassCode(code: string | undefined | null): string {
  if (!code) return '';
  return String(code).replace(/[\s\-_]+/g, '').trim().toUpperCase();
}

/**
 * Sanitasi nomor telepon / WhatsApp
 */
export function sanitizePhoneNumber(phone: string | undefined | null): string {
  if (!phone) return '';
  let clean = phone.replace(/\D/g, '');
  if (clean.startsWith('62')) {
    clean = '0' + clean.slice(2);
  }
  return clean;
}
