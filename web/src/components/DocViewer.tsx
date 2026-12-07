import { useEffect, useState } from 'react';

import type { DocumentDetail } from '@core/client';
import type { FieldView } from '@core/format';

import { usePage } from '@/hooks';

import { Icon, Spinner } from './ui';

type Props = {
  doc: DocumentDetail;
  fields?: FieldView[];
  flagged?: Set<string>;
  focus?: string | null;
  /** Restricted families are only previewed by people allowed to see them; the API enforces it. */
  height?: string;
};

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** Page images with zoom and the zones each field was read from. */
export function DocViewer({ doc, fields = [], flagged, focus, height = 'calc(100vh - 170px)' }: Props) {
  const [zoom, setZoom] = useState(2);
  const [showZones, setShowZones] = useState(true);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (isTyping(e) || e.metaKey || e.ctrlKey) return;
      if (e.key === 'z' || e.key === 'Z') setShowZones((v) => !v);
      if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(ZOOMS.length - 1, z + 1));
      if (e.key === '-') setZoom((z) => Math.max(0, z - 1));
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const pages = Array.from({ length: Math.max(doc.page_count, 1) }, (_, i) => i + 1);
  const width = `${ZOOMS[zoom] * 100}%`; // 100 % = page fitted to the panel width

  return (
    <div className="card" style={{ overflow: 'hidden' }}>
      <div className="viewer-tools">
        <button className="btn ghost sm" onClick={() => setZoom((z) => Math.max(0, z - 1))} disabled={zoom === 0} title="Zoom arrière (−)">
          <Icon name="zoomOut" size={16} />
        </button>
        <span className="small muted num" style={{ width: 44, textAlign: 'center' }}>{Math.round(ZOOMS[zoom] * 100)} %</span>
        <button className="btn ghost sm" onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))} disabled={zoom === ZOOMS.length - 1} title="Zoom avant (+)">
          <Icon name="zoomIn" size={16} />
        </button>
        <span className="grow" />
        {fields.some((f) => f.bbox) ? (
          <label className="row small muted" style={{ cursor: 'pointer' }}>
            <input type="checkbox" className="check" checked={showZones} onChange={(e) => setShowZones(e.target.checked)} />
            Zones lues <kbd>Z</kbd>
          </label>
        ) : null}
        <span className="small muted">{doc.page_count} page{doc.page_count > 1 ? 's' : ''}</span>
      </div>
      <div className="viewer" style={{ maxHeight: height, borderRadius: 0 }}>
        <div className="viewer-pages">
          {pages.map((n) => (
            <PageImage key={n} doc={doc} n={n} width={width}
              zones={showZones ? fields.filter((f) => f.bbox && f.bbox.page === n) : []} flagged={flagged} focus={focus} />
          ))}
        </div>
      </div>
    </div>
  );
}

function PageImage({ doc, n, width, zones, flagged, focus }: {
  doc: DocumentDetail; n: number; width: string; zones: FieldView[]; flagged?: Set<string>; focus?: string | null;
}) {
  const page = usePage(doc.id, n, doc.version);
  return (
    <div className="page" style={{ width, flex: 'none', aspectRatio: page.data ? undefined : '1 / 1.414' }}>
      {page.data ? (
        <img src={page.data.url} alt={`Page ${n} de ${doc.title}`} />
      ) : (
        <div className="row" style={{ justifyContent: 'center', height: '100%' }}>
          {page.isError ? <span className="muted">Aperçu indisponible</span> : <Spinner />}
        </div>
      )}
      {zones.map((f) => {
        const b = f.bbox!;
        const cls = f.path === focus ? 'zone focus' : flagged?.has(f.path) ? 'zone flag' : 'zone';
        return (
          <div key={f.path} className={cls} title={f.label}
            style={{ left: `${b.x0 * 100}%`, top: `${b.y0 * 100}%`, width: `${(b.x1 - b.x0) * 100}%`, height: `${(b.y1 - b.y0) * 100}%` }} />
        );
      })}
    </div>
  );
}

/** True when the key press goes to a text field, so screen shortcuts must not fire. */
export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}
