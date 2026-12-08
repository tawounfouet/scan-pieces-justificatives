import { api } from '@core/client';

export const MAX_MB = 25;

/** The API takes PDF or JPEG; other images are re-encoded in the browser. */
export async function toUploadable(file: File): Promise<{ body: Blob; type: 'application/pdf' | 'image/jpeg' }> {
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) return { body: file, type: 'application/pdf' };
  if (file.type === 'image/jpeg') return { body: file, type: 'image/jpeg' };
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
  if (!blob) throw new Error('Image illisible');
  return { body: blob, type: 'image/jpeg' };
}

/** Creates the document, sends the file to its signed URL and submits it. Returns the document id. */
export async function uploadFile(file: File, familyHint: string, channel: 'file_import' | 'watched_folder' = 'file_import'): Promise<string> {
  if (file.size > MAX_MB * 1024 * 1024) throw new Error(`Fichier trop lourd (max ${MAX_MB} Mo)`);
  const { body, type } = await toUploadable(file);
  const created = await api.create({ family_hint: familyHint, channel, pages: 1, content_type: type, filename: file.name });
  const target = created.uploads[0];
  const res = await fetch(target.url, { method: target.method, headers: target.headers, body });
  if (!res.ok) throw new Error(`Envoi du fichier refusé (${res.status})`);
  await api.submit(created.document_id);
  return created.document_id;
}

