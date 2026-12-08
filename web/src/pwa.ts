/**
 * Installed-app ("PWA") features: service worker, install button, taskbar badge,
 * online status and PDFs opened with the app from the file explorer.
 * Everything degrades silently in browsers that lack a feature.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useSyncExternalStore } from 'react';

import { ApiError } from '@core/client';

import { call, IS_DESKTOP, takeLaunchedFiles, useDesktopEvent } from './desktop';
import { DEMO, toast } from './env';

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
type LaunchParams = { files: { getFile: () => Promise<File> }[] };
declare global {
  interface Window {
    launchQueue?: { setConsumer: (consumer: (params: LaunchParams) => void) => void };
  }
}

let deferred: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Registers the service worker (production builds only; the demo runs in a frame that forbids it). */
export function setupPwa() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own button instead of the browser's mini bar
    deferred = e as InstallPrompt;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
    toast('Application installée : retrouvez « Pièces justificatives » dans le menu Démarrer ou le Dock.');
  });
  if (DEMO || !import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      // no offline shell; the app works the same online
    });
  });
}

export function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

/** The browser's install prompt, when it offers one (Edge, Chrome). */
export function useInstall() {
  const canInstall = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => deferred !== null,
  );
  async function install() {
    if (!deferred) return;
    await deferred.prompt();
    await deferred.userChoice;
    deferred = null;
    notify();
  }
  return { canInstall: canInstall && !isStandalone() && !IS_DESKTOP, install };
}

export function useOnline() {
  return useSyncExternalStore(
    (l) => {
      window.addEventListener('online', l);
      window.addEventListener('offline', l);
      return () => {
        window.removeEventListener('online', l);
        window.removeEventListener('offline', l);
      };
    },
    () => navigator.onLine,
  );
}

/**
 * True when the last API calls failed at the network level. The browser's online flag alone
 * misses a VPN that dropped or a server that is down, so both signals feed the banner.
 */
export function useApiUnreachable() {
  const qc = useQueryClient();
  return useSyncExternalStore(
    (l) => qc.getQueryCache().subscribe(l),
    () => qc.getQueryCache().findAll().some((q) => q.state.status === 'error' && q.state.error instanceof ApiError && q.state.error.status === 0),
  );
}

/** Number on the app icon in the taskbar or Dock (installed app only). */
export function useAppBadge(count: number) {
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (IS_DESKTOP) call('set_review_count', { count }).catch(() => {});
    if (!nav.setAppBadge) return;
    (count > 0 ? nav.setAppBadge(count) : nav.clearAppBadge?.())?.catch(() => {});
  }, [count]);
}

/** Files the user opened with the app ("Ouvrir avec › Pièces justificatives"). */
export function useLaunchedFiles(onFiles: (files: File[]) => void) {
  const handlerRef = useRef(onFiles);
  useEffect(() => {
    handlerRef.current = onFiles;
  });
  useEffect(() => {
    window.launchQueue?.setConsumer(async (params) => {
      if (!params.files?.length) return;
      const files = await Promise.all(params.files.map((f) => f.getFile()));
      handlerRef.current(files);
    });
    // Desktop app: files given on the command line or forwarded by a second launch.
    takeLaunchedFiles().then((files) => files.length && handlerRef.current(files)).catch(() => {});
  }, []);
  useDesktopEvent('launch:files', () => {
    takeLaunchedFiles().then((files) => files.length && handlerRef.current(files)).catch(() => {});
  });
}
