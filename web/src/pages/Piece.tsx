import { useQuery } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { api, type DocumentDetail } from '@core/client';
import { dateTime, day, fieldsOf, flaggedPaths } from '@core/format';
import { CHANNEL_LABELS, DELIVERY_LABELS, SENSITIVITY_LABELS } from '@core/labels';

import { useAuth } from '@/auth';
import { DocViewer } from '@/components/DocViewer';
import { FieldsPanel, type FieldsPanelHandle } from '@/components/FieldsPanel';
import { ErrorBox, Icon, Loading, Pill, saveFile, StatusPill } from '@/components/ui';
import { useDocument, useDocumentActions, useJourney } from '@/hooks';

type Tab = 'fields' | 'data' | 'journey';

export function Piece() {
  const { id } = useParams();
  const navigate = useNavigate();
  const doc = useDocument(id);
  const [tab, setTab] = useState<Tab>('fields');

  if (doc.isLoading) return <Loading />;
  if (!doc.data) return <ErrorBox error={doc.error ?? new Error('Pièce introuvable')} />;
  const d = doc.data;

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn ghost sm" onClick={() => navigate(-1)}><Icon name="back" size={16} /> Retour</button>
      </div>
      <div className="page-head">
        <div>
          <div className="row">
            <h1>{d.title}</h1>
            <StatusPill status={d.status} />
            {d.restricted ? <Pill tone="restricted"><Icon name="lock" size={12} /> {SENSITIVITY_LABELS[d.sensitivity] ?? d.sensitivity}</Pill> : null}
          </div>
          <p>{d.subtitle} · {CHANNEL_LABELS[d.channel] ?? d.channel} · reçue {dateTime(d.created_at)} · version {d.version}</p>
        </div>
        {d.status === 'needs_review' ? <Link className="btn primary" to={`/revue/${d.id}`}>Vérifier et valider</Link> : null}
      </div>
      {d.error ? <div className="error-box" style={{ marginBottom: 12 }}>{d.error}</div> : null}
      <div className="split">
        <DocViewer doc={d} fields={d.result ? fieldsOf(d.result) : []} flagged={d.result ? flaggedPaths(d.result) : undefined} />
        <div>
          <div className="tabs" role="tablist">
            {([['fields', 'Champs'], ['data', 'Données'], ['journey', 'Parcours']] as const).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>
            ))}
          </div>
          {tab === 'fields' ? <FieldsTab key={`${d.id}-${d.version}`} doc={d} /> : tab === 'data' ? <DataTab doc={d} /> : <JourneyTab id={d.id} />}
        </div>
      </div>
    </>
  );
}

function FieldsTab({ doc }: { doc: DocumentDetail }) {
  const actions = useDocumentActions(doc.id);
  const { hasRole } = useAuth();
  const panel = useRef<FieldsPanelHandle>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const result = doc.result;
  const fields = useMemo(() => (result ? fieldsOf(result) : []), [result]);
  const flagged = useMemo(() => (result ? flaggedPaths(result) : new Set<string>()), [result]);
  const editable = doc.status === 'needs_review' || doc.status === 'ready';

  async function run(fn: () => Promise<unknown>, done: string) {
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(done);
    } catch (e) {
      setError(e);
    }
  }

  if (!result) {
    return (
      <div className="card empty stack" style={{ alignItems: 'center' }}>
        {doc.status === 'failed' ? 'L’extraction a échoué.' : 'Extraction en cours…'}
        {doc.status === 'failed' && hasRole('Tech') ? (
          <button className="btn" onClick={() => run(() => actions.reprocess.mutateAsync(), 'Relancée')}>Relancer le traitement</button>
        ) : null}
        <ErrorBox error={error} />
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="card">
        <FieldsPanel ref={panel} fields={fields} flagged={flagged} editable={editable} focus={null} onFocus={() => {}} />
      </div>
      {(result.checks ?? []).length ? (
        <div className="card card-pad stack" style={{ gap: 6 }}>
          <h3>Contrôles</h3>
          {(result.checks ?? []).map((c, i) => (
            <div key={i} className="row small">
              <Pill tone={c.status === 'pass' ? 'ok' : c.status === 'fail' ? 'danger' : 'warn'}>{c.status === 'pass' ? 'OK' : c.status === 'fail' ? 'Échec' : 'Alerte'}</Pill>
              <span>{c.detail ?? c.rule}</span>
            </div>
          ))}
        </div>
      ) : null}
      <ErrorBox error={error} />
      {notice ? <div className="notice small">{notice}</div> : null}
      <div className="row">
        {editable ? (
          <button className="btn" disabled={actions.correct.isPending}
            onClick={() => run(async () => {
              const edits = panel.current?.edits() ?? {};
              if (Object.keys(edits).length) await actions.correct.mutateAsync(edits);
            }, doc.status === 'ready' ? 'Corrections enregistrées et rediffusées (nouvelle version)' : 'Corrections enregistrées')}>
            Enregistrer les corrections
          </button>
        ) : null}
        <span className="grow" />
        {hasRole('Tech') ? <button className="btn ghost" onClick={() => run(() => actions.reprocess.mutateAsync(), 'Traitement relancé')}>Relancer</button> : null}
        {doc.status === 'needs_review' ? (
          <button className="btn primary" disabled={actions.validate.isPending}
            onClick={() => run(async () => {
              const edits = panel.current?.edits() ?? {};
              if (Object.keys(edits).length) await actions.correct.mutateAsync(edits);
              await actions.validate.mutateAsync();
            }, 'Pièce validée et diffusée')}>
            Valider
          </button>
        ) : null}
      </div>
    </div>
  );
}

function DataTab({ doc }: { doc: DocumentDetail }) {
  const [view, setView] = useState<'json' | 'documents' | 'lines'>('json');
  const [dialect, setDialect] = useState<'fr' | 'rfc4180'>('fr');
  const q = useQuery({
    queryKey: ['export', doc.id, doc.version, view, dialect],
    queryFn: async () => {
      if (view === 'json') return JSON.stringify(JSON.parse(await api.exportJson(doc.id)), null, 2);
      return api.exportCsv(doc.id, view, dialect);
    },
  });
  const text = q.data ?? null;
  const error = q.error;

  const filename = view === 'json' ? `${doc.id}.json` : `${doc.id}-${view}.csv`;
  return (
    <div className="stack">
      <div className="row wrap">
        <div className="seg" role="group" aria-label="Format">
          {([['json', 'JSON'], ['documents', 'CSV pièce'], ['lines', 'CSV lignes']] as const).map(([k, l]) => (
            <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>
          ))}
        </div>
        {view !== 'json' ? (
          <select className="select" value={dialect} onChange={(e) => setDialect(e.target.value as 'fr' | 'rfc4180')} aria-label="Format CSV">
            <option value="fr">Excel français (; et ,)</option>
            <option value="rfc4180">RFC 4180 (, et .)</option>
          </select>
        ) : null}
        <span className="grow" />
        <button className="btn" disabled={!text} onClick={() => navigator.clipboard.writeText(text ?? '')}><Icon name="copy" size={16} /> Copier</button>
        <button className="btn primary" disabled={!text}
          onClick={() => saveFile(view === 'json' ? text! : `\ufeff${text!.replace(/^\ufeff/, '')}`, filename, view === 'json' ? 'application/json' : 'text/csv;charset=utf-8')}>
          <Icon name="download" size={16} /> Télécharger
        </button>
      </div>
      <ErrorBox error={error} />
      {text === null && !error ? <Loading /> : <pre className="code">{text}</pre>}
    </div>
  );
}

function JourneyTab({ id }: { id: string }) {
  const j = useJourney(id);
  if (j.isLoading) return <Loading />;
  if (!j.data) return <ErrorBox error={j.error} />;
  const info: [string, string][] = [
    ['Canal', CHANNEL_LABELS[j.data.channel] ?? j.data.channel],
    ['Pages', String(j.data.pages)],
    ['Version', String(j.data.version)],
    ['Sensibilité', SENSITIVITY_LABELS[j.data.sensitivity] ?? j.data.sensitivity],
    ['Conservation jusqu’au', day(j.data.retention_until)],
  ];
  return (
    <div className="stack">
      <div className="card card-pad">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 12 }}>
          {info.map(([k, v]) => (
            <div key={k}>
              <div className="small muted">{k}</div>
              <div style={{ fontWeight: 600 }}>{v}</div>
            </div>
          ))}
        </div>
        {j.data.duplicate_of ? <div className="small" style={{ marginTop: 12 }}>Doublon de <Link to={`/pieces/${j.data.duplicate_of}`}>la pièce d’origine</Link></div> : null}
      </div>
      <div className="card">
        <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
          <h3>Diffusion — saisie une fois, utilisée partout</h3>
        </div>
        {j.data.deliveries.map((d) => {
          const s = DELIVERY_LABELS[d.status] ?? { label: d.status, tone: 'neutral' as const };
          return (
            <div key={d.target} className="row" style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{d.label}</div>
                <div className="small muted">{d.detail ?? (d.external_ref ? `Réf. ${d.external_ref}` : '')}{d.version ? ` · v${d.version}` : ''}</div>
              </div>
              {d.updated_at ? <span className="small muted">{dateTime(d.updated_at)}</span> : null}
              <Pill tone={s.tone}>{s.label}</Pill>
            </div>
          );
        })}
      </div>
      <div className="card card-pad">
        <h3 style={{ marginBottom: 10 }}>Historique</h3>
        <ol style={{ margin: 0, paddingLeft: 18 }} className="stack">
          {j.data.history.map((h, i) => (
            <li key={i}>
              <span style={{ fontWeight: 550 }}>{h.label}</span>
              <span className="small muted"> · {h.actor} · {dateTime(h.at)}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
