/**
 * Offline send queue: a capture is saved locally first (SQLite + app documents folder),
 * then sent when the network allows. Each item follows: create → upload pages → submit.
 * A partly sent item resumes where it stopped, so a document is never ingested twice.
 */
import { Directory, File, Paths, UploadType } from 'expo-file-system';
import * as SQLite from 'expo-sqlite';

import { api, ApiError, type DocumentCreated } from '@/api/client';

export type PendingItem = {
  id: string;
  created_at: string;
  family_hint: string;
  channel: 'mobile_scan' | 'file_import';
  content_type: 'image/jpeg' | 'application/pdf';
  filename: string | null;
  files: string[]; // local file URIs (app documents folder)
  document_id: string | null;
  uploads: DocumentCreated['uploads'] | null;
  uploaded: number; // pages already uploaded
  state: 'queued' | 'sending' | 'error';
  error: string | null;
};

const db = SQLite.openDatabaseSync('queue.db');
db.execSync(`CREATE TABLE IF NOT EXISTS pending (
  id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, family_hint TEXT NOT NULL, channel TEXT NOT NULL,
  content_type TEXT NOT NULL, filename TEXT, files TEXT NOT NULL, document_id TEXT, uploads TEXT,
  uploaded INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'queued', error TEXT)`);

const listeners = new Set<() => void>();
export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const notify = () => listeners.forEach((fn) => fn());

type Row = Omit<PendingItem, 'files' | 'uploads'> & { files: string; uploads: string | null };
const parse = (r: Row): PendingItem => ({ ...r, files: JSON.parse(r.files), uploads: r.uploads ? JSON.parse(r.uploads) : null });

export async function listPending(): Promise<PendingItem[]> {
  const rows = await db.getAllAsync<Row>('SELECT * FROM pending ORDER BY created_at DESC');
  return rows.map(parse);
}

function newId() {
  return `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Copy the captured files into the app folder (the scanner's cache can be purged) and queue them. */
export async function enqueue(input: {
  uris: string[];
  familyHint: string;
  channel: PendingItem['channel'];
  contentType: PendingItem['content_type'];
  filename?: string | null;
}): Promise<string> {
  const id = newId();
  const dir = new Directory(Paths.document, 'pending', id);
  dir.create({ intermediates: true, idempotent: true });
  const ext = input.contentType === 'application/pdf' ? 'pdf' : 'jpg';
  const files = input.uris.map((uri, i) => {
    const dest = new File(dir, `${i + 1}.${ext}`);
    new File(uri).copy(dest);
    return dest.uri;
  });
  await db.runAsync(
    'INSERT INTO pending (id, created_at, family_hint, channel, content_type, filename, files) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, new Date().toISOString(), input.familyHint, input.channel, input.contentType, input.filename ?? null, JSON.stringify(files),
  );
  notify();
  return id;
}

async function update(id: string, patch: Partial<Row>) {
  const keys = Object.keys(patch);
  await db.runAsync(`UPDATE pending SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`,
    ...keys.map((k) => (patch as Record<string, string | number | null>)[k]), id);
  notify();
}

/** Send one item, resuming from its last completed step. Returns the server document id. */
export async function sendOne(item: PendingItem): Promise<string> {
  await update(item.id, { state: 'sending', error: null });
  let { document_id, uploads, uploaded } = item;
  if (!document_id || !uploads) {
    const created = await api.create({
      family_hint: item.family_hint,
      channel: item.channel,
      pages: item.files.length,
      content_type: item.content_type,
      filename: item.filename,
    });
    document_id = created.document_id;
    uploads = created.uploads;
    await update(item.id, { document_id, uploads: JSON.stringify(uploads) });
  }
  for (let i = uploaded; i < uploads.length; i++) {
    const target = uploads[i];
    const result = await new File(item.files[i]).upload(target.url, {
      httpMethod: 'PUT',
      uploadType: UploadType.BINARY_CONTENT,
      headers: target.headers,
    });
    if (result.status < 200 || result.status >= 300) throw new ApiError(result.status, 'Envoi de la page refusé');
    uploaded = i + 1;
    await update(item.id, { uploaded });
  }
  await api.submit(document_id);
  await db.runAsync('DELETE FROM pending WHERE id = ?', item.id);
  new Directory(Paths.document, 'pending', item.id).delete();
  notify();
  return document_id;
}

let running = false;

/** Try to send everything that is waiting. Safe to call often (on start, on foreground, after a capture). */
export async function flush(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (const item of await listPending()) {
      try {
        await sendOne(item);
      } catch (e) {
        const offline = e instanceof ApiError && e.status === 0;
        // Expired upload URLs: start the item again from the creation step.
        const restart = e instanceof ApiError && (e.status === 403 || e.status === 409);
        await update(item.id, {
          state: offline ? 'queued' : 'error',
          error: e instanceof Error ? e.message : String(e),
          ...(restart ? { document_id: null, uploads: null, uploaded: 0 } : {}),
        });
        if (offline) break; // no network: stop and retry later
      }
    }
  } finally {
    running = false;
  }
}
