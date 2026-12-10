import { initializeApp, getApps, deleteApp, FirebaseApp } from 'firebase/app';
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, updateProfile } from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import firebaseConfig from '../../firebase-applet-config.json';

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
    message: 'Bootstrap admin otomatis dinonaktifkan. Buat Super Admin melalui Firebase Console.',
  };
}

export function resetAdminBootstrapFlag(): void {
  // Browser-side credential bootstrap is intentionally disabled.
}

export function getAdminInfo() {
  return {
    email: '',
    displayName: 'Administrator SP-PPT',
  };
}
