// src/core/authContext.tsx
import { doc, getDoc } from 'firebase/firestore';
import { db } from './firebase';

// Di dalam AuthProvider:
useEffect(() => {
  let isMounted = true;

  const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
    if (!isMounted) return;
    
    if (fbUser) {
      const cacheKey = `spppt-profile-cache-${fbUser.uid}`;
      const cachedProfileStr = localStorage.getItem(cacheKey);
      let profile = null;

      // ✅ 1. CEK LOCALSTORAGE DULU (0 KUOTA)
      if (cachedProfileStr) {
        try {
          const parsed = JSON.parse(cachedProfileStr);
          // Jika cache belum berumur 24 jam, pakai cache
          if (Date.now() - parsed._cachedAt < 24 * 60 * 60 * 1000) {
            profile = parsed;
            console.log('[Hemat Kuota] Profil dimuat dari LocalStorage');
          }
        } catch (e) { /* ignore */ }
      }

      // ✅ 2. JIKA CACHE KOSONG/KADALUARSA, BARU FETCH FIREBASE
      if (!profile) {
        try {
          const userSnap = await getDoc(doc(db, 'users', fbUser.uid));
          if (userSnap.exists()) {
            profile = { ...userSnap.data(), uid: fbUser.uid };
            // Simpan ke cache 24 jam
            localStorage.setItem(cacheKey, JSON.stringify({ ...profile, _cachedAt: Date.now() }));
          }
        } catch (err) {
          console.warn('Gagal fetch profil:', err);
        }
      }

      if (profile) {
        setUser(profile);
        // Auto-fill division logic (tetap dipertahankan)
        const fixedProfile = await autoFillDivision(profile);
        setUser(fixedProfile);
      } else {
        await signOut(auth);
      }
    } else {
      setUser(null);
      _setActiveClass(null);
    }
    
    setLoading(false);
  });

  return () => {
    isMounted = false;
    unsubscribe();
  };
}, []);