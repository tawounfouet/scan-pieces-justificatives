import { useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import type { Axis } from '@core/client';
import { amount, fieldsOf } from '@core/format';

import { DocViewer } from '@/components/DocViewer';
import { ErrorBox, Icon, Loading, PageHead, StatusPill } from '@/components/ui';
import { useDocument, useFolders, useSmartFolder, useSmartFolders } from '@/hooks';

import { DocumentTable } from './Pieces';

const AXES: { id: Axis; label: string; hint: string }[] = [
  { id: 'domain', label: 'Domaine', hint: 'Famille › tiers › année' },
  { id: 'party', label: 'Tiers', hint: 'Tout ce qui concerne un fournisseur ou un client' },
  { id: 'period', label: 'Période', hint: 'Mois › famille' },
];

export function Centre() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const axis = (params.get('axis') as Axis) || 'domain';
  const path = params.getAll('path');
  const smart = params.get('smart');
  const selected = params.get('doc');

  function update(next: { axis?: Axis; path?: string[]; smart?: string | null; doc?: string | null }) {
    const p = new URLSearchParams();
    const a = next.axis ?? axis;
    const s = next.smart === undefined ? smart : next.smart;
    p.set('axis', a);
    if (!s) (next.path ?? path).forEach((x) => p.append('path', x));
    if (s) p.set('smart', s);
    const d = next.doc === undefined ? selected : next.doc;
    if (d) p.set('doc', d);
    setParams(p);
  }

  const folders = useFolders(axis, path, !smart);
  const smartList = useSmartFolders();
  const smartView = useSmartFolder(smart);
  const view = smart ? smartView : folders;
  const data = view.data;
  const smartLabel = smartList.data?.find((f) => f.id === smart)?.label;

  return (
    <>
      <PageHead title="Centre documentaire"
        sub="Vos pièces rangées en dossiers. Les dossiers sont des vues : une pièce n’existe qu’une fois et peut apparaître sous plusieurs axes." />
      <div className={`centre${selected ? '' : ' nopreview'}`}>
        <div className="card tree sticky" style={{ padding: 8 }}>
          <div className="tree-title">Ranger par</div>
          {AXES.map((a) => (
            <button key={a.id} className={!smart && axis === a.id ? 'on' : ''} title={a.hint}
              onClick={() => update({ axis: a.id, path: [], smart: null, doc: null })}>
              <Icon name="folder" size={16} /> {a.label}
            </button>
          ))}
          <div className="tree-title">Dossiers intelligents</div>
          {(smartList.data ?? []).map((f) => (
            <button key={f.id} className={smart === f.id ? 'on' : ''} onClick={() => update({ smart: f.id, doc: null })}>
              <Icon name={f.id === 'to_validate' ? 'check' : f.id === 'duplicates' ? 'copy' : 'clock'} size={16} />
              {f.label}
              <span className="count">{f.count}</span>
            </button>
          ))}
        </div>

        <div className="stack" style={{ minWidth: 0 }}>
          <nav className="crumbs" aria-label="Fil d’Ariane">
            {smart ? (
              <>
                <button onClick={() => update({ smart: null, path: [], doc: null })}>Dossiers intelligents</button>
                <Icon name="chevron" size={14} />
                <button className="last">{smartLabel ?? '…'}</button>
              </>
            ) : (
              <>
                <button className={path.length ? '' : 'last'} onClick={() => update({ path: [], doc: null })}>
                  {AXES.find((a) => a.id === axis)?.label}
                </button>
                {(data?.path ?? []).map((c, i) => (
                  <span key={c.id} className="row" style={{ gap: 4 }}>
                    <Icon name="chevron" size={14} />
                    <button className={i === path.length - 1 ? 'last' : ''} onClick={() => update({ path: path.slice(0, i + 1), doc: null })}>
                      {c.label}
                    </button>
                  </span>
                ))}
              </>
            )}
          </nav>

          <ErrorBox error={view.error} />
          {view.isLoading ? <Loading /> : data ? (
            <>
              {data.folders.length || data.hidden.length ? (
                <div className="folders">
                  {data.folders.map((f) => (
                    <button key={f.id} className="folder" onClick={() => update({ path: [...path, f.id], doc: null })}>
                      <span className="ico"><Icon name="folder" /></span>
                      <span className="grow">
                        <span style={{ display: 'block', fontWeight: 600 }}>{f.label}</span>
                        <span className="small muted">{f.count} pièce{f.count > 1 ? 's' : ''}{f.meta ? ` · ${f.meta}` : ''}</span>
                      </span>
                    </button>
                  ))}
                  {data.hidden.map((h) => (
                    <div key={h} className="folder locked" title="Réservé à un autre profil (ex. RH pour la paie)">
                      <span className="ico"><Icon name="lock" /></span>
                      <span className="grow">
                        <span style={{ display: 'block', fontWeight: 600 }}>{h}</span>
                        <span className="small muted">Accès restreint</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
              {data.documents.length ? (
                <div className="card">
                  <div className="row" style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
                    <h3 className="grow">Pièces</h3>
                    <span className="small muted">{data.total} au total</span>
                  </div>
                  <DocumentTable items={data.documents} compact={!!selected} onOpen={(d) => update({ doc: d.id })} />
                </div>
              ) : !data.folders.length ? (
                <div className="card empty">Ce dossier est vide.</div>
              ) : null}
            </>
          ) : null}
        </div>

        {selected ? <Preview id={selected} onClose={() => update({ doc: null })} onOpen={() => navigate(`/pieces/${selected}`)} /> : null}
      </div>
    </>
  );
}

function Preview({ id, onClose, onOpen }: { id: string; onClose: () => void; onOpen: () => void }) {
  const doc = useDocument(id);
  const fields = useMemo(() => (doc.data?.result ? fieldsOf(doc.data.result).slice(0, 8) : []), [doc.data]);
  return (
    <div className="stack sticky preview-col">
      <div className="card card-pad stack" style={{ gap: 8 }}>
        <div className="row">
          <h2 className="grow">{doc.data?.title ?? 'Aperçu'}</h2>
          <button className="btn ghost sm" onClick={onClose} aria-label="Fermer l’aperçu">✕</button>
        </div>
        {doc.data ? (
          <div className="row small">
            <StatusPill status={doc.data.status} />
            <span className="muted">{doc.data.family_label}</span>
            <span className="grow" />
            <span className="num" style={{ fontWeight: 600 }}>{doc.data.amount ? amount(doc.data.amount) : ''}</span>
          </div>
        ) : null}
      </div>
      {doc.isLoading ? <Loading /> : doc.data ? (
        <>
          <DocViewer doc={doc.data} fields={doc.data.result ? fieldsOf(doc.data.result) : []} height="380px" />
          {fields.length ? (
            <div className="card fields">
              {fields.map((f) => (
                <div key={f.path} className="field" style={{ gridTemplateColumns: '130px 1fr' }}>
                  <label>{f.label}</label>
                  <span className="value num">{f.display}</span>
                </div>
              ))}
            </div>
          ) : null}
          <div className="row">
            <button className="btn primary grow" onClick={onOpen}>Ouvrir la pièce</button>
            {doc.data.status === 'needs_review' ? <Link className="btn" to={`/revue/${id}`}>Valider</Link> : null}
          </div>
        </>
      ) : (
        <ErrorBox error={doc.error} />
      )}
    </div>
  );
}
