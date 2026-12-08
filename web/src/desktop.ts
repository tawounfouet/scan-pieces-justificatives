/**
 * Bridge to the desktop app (Tauri). In a browser none of this runs: IS_DESKTOP is false and
 * the Tauri modules are never loaded. The desktop side finds files; this side uploads them
 * with the signed-in user's token, exactly like the Import page.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';

import { ApiError } from '@core/client';

import { errorText } from './components/ui';
import { toast } from './env';
import { uploadFile } from './upload';

export const IS_DESKTOP = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export type AfterSend = 'keep' | 'move';
export type WatchStatus = 'pending' | 'sent' | 'error' | 'skipped';

export type WatchedFolder = {
  id: string;
  path: string;
  family: string;
  after_send: AfterSend;
  paused: boolean;
  since: number;
  exists: boolean;
  pending: number;
  sent: number;
  errors: number;
};

export type WatchEntry = {
  path: string;
  name: string;
  folder_id: string;
  family: string;
  size: number;
  status: WatchStatus;
  document_id: string | null;
  error: string | null;
  moved_to: string | null;
  detected_at: number;
  updated_at: number;
};

export type DesktopInfo = { version: string; platform: string; app_url: string; paused: boolean; autostart: boolean };

export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new Error(typeof e === 'string' ? e : errorText(e), { cause: e });
  }
}

async function on(event: string, handler: () => void): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  return listen(event, handler);
}

/** Subscribes to a desktop event for the life of a component. */
export function useDesktopEvent(event: string, handler: () => void) {
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  });
  useEffect(() => {
    if (!IS_DESKTOP) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    on(event, () => handlerRef.current()).then((un) => (cancelled ? un() : (stop = un)));
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [event]);
}

const MIME: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
const mimeOf = (name: string) => MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

/** A file on disk as a browser File, read through the desktop side (pending or opened files only). */
export async function readAsFile(path: string, name: string): Promise<File> {
  const bytes = await call<ArrayBuffer>('read_file', { path });
  return new File([bytes], name, { type: mimeOf(name) });
}

let running = false;

/** Uploads every file waiting in the watched folders. Stops at the first network or sign-in error. */
export async function sendPending(): Promise<{ sent: number; failed: number }> {
  if (running) return { sent: 0, failed: 0 };
  running = true;
  let sent = 0;
  let failed = 0;
  try {
    const pending = await call<WatchEntry[]>('pending_files');
    for (const entry of pending) {
      try {
        const file = await readAsFile(entry.path, entry.name);
        const id = await uploadFile(file, entry.family, 'watched_folder');
        await call('mark_result', { path: entry.path, status: 'sent', documentId: id, error: null });
        sent += 1;
      } catch (e) {
        // Offline or signed out: leave the file pending and try again later.
        if (e instanceof ApiError && (e.status === 0 || e.status === 401)) break;
        failed += 1;
        await call('mark_result', { path: entry.path, status: 'error', documentId: null, error: errorText(e) }).catch(() => {});
      }
    }
  } finally {
    running = false;
  }
  return { sent, failed };
}

/**
 * Mounted once in the signed-in layout: sends files as they arrive, on start and every minute,
 * and opens the Import page when files are opened with the app.
 */
export function useDesktopSync() {
  const qc = useQueryClient();
  const navigate = useNavigate();

  async function run() {
    const { sent, failed } = await sendPending().catch(() => ({ sent: 0, failed: 0 }));
    if (sent || failed) {
      qc.invalidateQueries({ queryKey: ['documents'] });
      qc.invalidateQueries({ queryKey: ['desktop'] });
      const text = `${sent} pièce${sent > 1 ? 's' : ''} envoyée${sent > 1 ? 's' : ''} depuis les dossiers surveillés` +
        (failed ? ` · ${failed} en erreur` : '');
      toast(text);
      call('notify', { title: 'Pièces justificatives', body: text }).catch(() => {});
    }
  }

  useEffect(() => {
    if (!IS_DESKTOP) return;
    run();
    const t = setInterval(run, 60_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useDesktopEvent('watch:changed', () => {
    qc.invalidateQueries({ queryKey: ['desktop'] });
    run();
  });
  useDesktopEvent('launch:files', () => navigate('/import'));
}

/** Files opened with the desktop app ("Ouvrir avec"), handed to the Import page. */
export async function takeLaunchedFiles(): Promise<File[]> {
  if (!IS_DESKTOP) return [];
  const items = await call<{ path: string; name: string }[]>('take_launched');
  return Promise.all(items.map((i) => readAsFile(i.path, i.name)));
}
