import { useState, useEffect, useCallback } from 'react';
import {
  getOfflineOutbox,
  subscribeOfflineOutbox,
  flushOfflineOutbox,
  OfflineOutboxItem,
} from '../core/offlineCache';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

let deferredPromptGlobal: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPromptGlobal = e as BeforeInstallPromptEvent;
    installListeners.forEach((fn) => fn());
  });
  window.addEventListener('appinstalled', () => {
    deferredPromptGlobal = null;
    installListeners.forEach((fn) => fn());
  });
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return online;
}

export function usePWAInstall() {
  const [canInstall, setCanInstall] = useState<boolean>(() => !!deferredPromptGlobal);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as any)?.standalone === true
    );
  });

  useEffect(() => {
    const sync = () => {
      setCanInstall(!!deferredPromptGlobal);
      const standalone =
        window.matchMedia?.('(display-mode: standalone)').matches ||
        (window.navigator as any)?.standalone === true;
      setIsInstalled(standalone);
    };
    installListeners.add(sync);
    sync();
    return () => {
      installListeners.delete(sync);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<boolean> => {
    if (!deferredPromptGlobal) return false;
    try {
      await deferredPromptGlobal.prompt();
      const choice = await deferredPromptGlobal.userChoice;
      if (choice.outcome === 'accepted') {
        deferredPromptGlobal = null;
        setCanInstall(false);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, []);

  return { canInstall, isInstalled, promptInstall };
}

export function useOfflineOutbox() {
  const [items, setItems] = useState<OfflineOutboxItem[]>(() => getOfflineOutbox());
  const [flushing, setFlushing] = useState(false);

  useEffect(() => {
    return subscribeOfflineOutbox(setItems);
  }, []);

  const flushNow = useCallback(async () => {
    setFlushing(true);
    try {
      return await flushOfflineOutbox();
    } finally {
      setFlushing(false);
    }
  }, []);

  return { items, count: items.length, flushing, flushNow };
}
