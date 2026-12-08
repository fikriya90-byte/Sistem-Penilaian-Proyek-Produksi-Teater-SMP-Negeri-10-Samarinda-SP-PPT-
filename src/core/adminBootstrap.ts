import { initializeApp, getApps, deleteApp, FirebaseApp } from 'firebase/app';
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, updateProfile } from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { db } from './firebase';
import firebaseConfig from '../../firebase-applet-config.json';

// Admin bootstrap must not be self-service. Credentials are supplied explicitly
// during controlled setup and are never stored in Firestore as plaintext.
const SECONDARY_APP_NAME = 'AdminBootstrapApp';

export interface AdminBootstrapResult {
  success: boolean;
  action: 'created' | 'exists' | 'restored' | 'skipped' | 'error';
  uid?: string;
  message: string;
}

export async function ensureAdminAccount(): Promise<AdminBootstrapResult> {
  return {
    success: false,
    action: 'skipped',
    message: 'Bootstrap admin otomatis dinonaktifkan. Buat akun Super Admin dari Firebase Console, lalu sinkronkan profil users/{uid} melalui halaman Admin.',
  };
}

export function resetAdminBootstrapFlag(): void {
  // Kept for backward compatibility; no browser-side credential bootstrap remains.
}

export function getAdminInfo() {
  return {
    email: '',
    displayName: 'Administrator SP-PPT',
  };
}
