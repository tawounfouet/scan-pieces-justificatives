import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { api } from '@core/client';
import { amount } from '@core/format';
import { IN_FLIGHT } from '@core/labels';

import { errorText, Icon, PageHead, Pill, Spinner, StatusPill } from '@/components/ui';
import { useDocument, useFamilies, useRefreshAll } from '@/hooks';
import { useLaunchedFiles } from '@/pwa';

type Item = { key: string; name: string; size: number; state: 'sending' | 'sent' | 'error'; id?: string; error?: string };

const MAX_MB = 25;
const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

/** The API takes PDF or JPEG; other images are re-encoded in the browser. */
async function toUploadable(file: File): Promise<{ body: Blob; type: 'application/pdf' | 'image/jpeg' }> {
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

async function send(file: File, familyHint: string): Promise<string> {
  if (file.size > MAX_MB * 1024 * 1024) throw new Error(`Fichier trop lourd (max ${MAX_MB} Mo)`);
  const { body, type } = await toUploadable(file);
  const created = await api.create({ family_hint: familyHint, channel: 'file_import', pages: 1, content_type: type, filename: file.name });
  const target = created.uploads[0];
  const res = await fetch(target.url, { method: target.method, headers: target.headers, body });
  if (!res.ok) throw new Error(`Envoi du fichier refusé (${res.status})`);
  await api.submit(created.document_id);
  return created.document_id;
}

export function Import() {
  const families = useFamilies();
  const refresh = useRefreshAll();
  const input = useRef<HTMLInputElement>(null);
  const [hint, setHint] = useState('auto');
  const [over, setOver] = useState(false);
  const [items, setItems] = useState<Item[]>([]);

  function patch(key: string, p: Partial<Item>) {
    setItems((list) => list.map((i) => (i.key === key ? { ...i, ...p } : i)));
  }

  async function addFiles(files: FileList | File[]) {
    const batch = Array.from(files).map((f) => ({ file: f, item: { key: crypto.randomUUID(), name: f.name, size: f.size, state: 'sending' as const } }));
    setItems((list) => [...batch.map((b) => b.item), ...list]);
    // Three uploads at a time keeps large batches fast without flooding the API.
    const queue = [...batch];
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
      for (let b = queue.shift(); b; b = queue.shift()) {
        try {
          patch(b.item.key, { state: 'sent', id: await send(b.file, hint) });
        } catch (e) {
          patch(b.item.key, { state: 'error', error: errorText(e) });
        }
      }
    }));
    refresh();
  }

  // PDFs opened with the installed app from the file explorer land here.
  useLaunchedFiles((files) => addFiles(files));

  return (
    <>
      <PageHead title="Importer" sub="Déposez des PDF ou des photos de pièces. Les factures Factur-X sont lues directement depuis leur XML, sans OCR." />
      <div className="stack">
        <div className="row">
          <label className="row small muted">
            Famille
            <select className="select" value={hint} onChange={(e) => setHint(e.target.value)}>
              <option value="auto">Détection automatique</option>
              {(families.data ?? []).filter((f) => f.accessible).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          <span className="small muted">Paie : utilisez l’import de paie (export du logiciel + bulletins).</span>
        </div>
        <div
          className={`drop${over ? ' over' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }}
        >
          <div style={{ color: 'var(--accent)' }}><Icon name="upload" size={32} /></div>
          <div style={{ fontWeight: 600, marginTop: 8 }}>Glissez vos fichiers ici ou cliquez pour choisir</div>
          <p>PDF, JPEG ou PNG · {MAX_MB} Mo maximum par fichier · une pièce par fichier</p>
          <input ref={input} type="file" accept={ACCEPT} multiple hidden
            onChange={(e) => { if (e.target.files?.length) addFiles(e.target.files); e.target.value = ''; }} />
        </div>
        {items.length ? (
          <div className="card">
            <table className="table">
              <thead>
                <tr><th>Fichier</th><th>Résultat</th><th className="right">Montant</th><th>Statut</th><th /></tr>
              </thead>
              <tbody>
                {items.map((i) => <ImportRow key={i.key} item={i} />)}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </>
  );
}

function ImportRow({ item }: { item: Item }) {
  const doc = useDocument(item.id);
  const d = doc.data;
  const facturx = d?.result?.extraction?.extractor === 'facturx';
  return (
    <tr style={{ cursor: 'default' }}>
      <td>
        <div className="cell-title">{item.name}</div>
        <div className="cell-sub">{(item.size / 1024).toFixed(0)} Ko</div>
      </td>
      <td>
        {item.state === 'error' ? <span style={{ color: 'var(--danger)' }}>{item.error}</span>
          : !d || IN_FLIGHT.has(d.status) ? <span className="row muted"><Spinner /> {item.state === 'sending' ? 'Envoi…' : 'Extraction…'}</span>
            : (
              <div>
                <div className="cell-title row">{d.title} {facturx ? <Pill tone="info"><Icon name="zap" size={12} /> Factur-X</Pill> : null}</div>
                <div className="cell-sub">{d.subtitle}</div>
              </div>
            )}
      </td>
      <td className="right num">{d?.amount ? amount(d.amount) : ''}</td>
      <td>{d ? <StatusPill status={d.status} /> : item.state === 'error' ? <Pill tone="danger">Échec</Pill> : null}</td>
      <td className="right">
        {d && d.status === 'needs_review' ? <Link to={`/revue/${d.id}`}>Vérifier</Link>
          : d && !IN_FLIGHT.has(d.status) ? <Link to={`/pieces/${d.id}`}>{d.status === 'duplicate' ? 'Voir le doublon' : 'Ouvrir'}</Link> : null}
      </td>
    </tr>
  );
}
