import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import type { DocumentDetail } from '@core/client';
import { amount, dateTime, fieldsOf, flaggedPaths } from '@core/format';
import { CHANNEL_LABELS } from '@core/labels';

import { DocViewer, isTyping } from '@/components/DocViewer';
import { FieldsPanel, type FieldsPanelHandle } from '@/components/FieldsPanel';
import { ErrorBox, Icon, Loading, PageHead, Pill, StatusPill } from '@/components/ui';
import { useDocument, useDocumentActions, useDocuments, useFamilies } from '@/hooks';

export function Revue() {
  const { id: routeId } = useParams();
  const navigate = useNavigate();
  const queue = useDocuments({ status: 'needs_review', limit: 200 });
  const items = useMemo(() => queue.data?.items ?? [], [queue.data]);
  const id = routeId ?? items[0]?.id;
  const index = items.findIndex((d) => d.id === id);
  const doc = useDocument(id);

  const go = (offset: number) => {
    if (!items.length) return;
    const next = items[Math.min(items.length - 1, Math.max(0, (index < 0 ? 0 : index) + offset))];
    if (next) navigate(`/revue/${next.id}`, { replace: true });
  };

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'j' || e.key === 'J') go(1);
      if (e.key === 'k' || e.key === 'K') go(-1);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /** After validating, move to the next document that still waits, or back to the list. */
  function afterValidate(doneId: string) {
    const rest = items.filter((d) => d.id !== doneId);
    const next = rest[Math.min(Math.max(index, 0), rest.length - 1)];
    navigate(next ? `/revue/${next.id}` : '/revue', { replace: true });
  }

  return (
    <>
      <PageHead title="À valider"
        sub={<>Contrôlez les champs signalés puis validez.<span className="kbd-hint"> <kbd>J</kbd>/<kbd>K</kbd> pièce suivante / précédente, <kbd>E</kbd> corriger, <kbd>Z</kbd> zones lues, <kbd>Ctrl</kbd>+<kbd>Entrée</kbd> valider et passer à la suivante.</span></>} />
      <ErrorBox error={queue.error} />
      {queue.isLoading ? <Loading /> : !items.length && !routeId ? (
        <div className="card empty">
          <div style={{ fontWeight: 600, color: 'var(--ink)', marginBottom: 4 }}>Rien à valider</div>
          Toutes les pièces sont traitées. <Link to="/">Voir toutes les pièces</Link>
        </div>
      ) : (
        <div className="review">
          <div className="card queue sticky" aria-label="File de validation">
            <div className="row" style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
              <strong className="grow">File</strong>
              <span className="small muted">{items.length} pièce{items.length > 1 ? 's' : ''}</span>
            </div>
            {items.map((d) => (
              <button key={d.id} className={d.id === id ? 'on' : ''} onClick={() => navigate(`/revue/${d.id}`, { replace: true })}>
                <div className="cell-title">{d.title}</div>
                <div className="cell-sub">{d.family_label ?? 'À classer'} · {CHANNEL_LABELS[d.channel] ?? d.channel}</div>
                <div className="row small" style={{ marginTop: 4 }}>
                  <span className="num">{d.amount ? amount(d.amount) : ''}</span>
                  <span className="grow" />
                  <span className="muted">{dateTime(d.created_at)}</span>
                </div>
              </button>
            ))}
          </div>
          {doc.isLoading || !doc.data ? (
            <div className="card">{doc.error ? <div className="card-pad"><ErrorBox error={doc.error} /></div> : <Loading />}</div>
          ) : (
            <ReviewPane key={`${doc.data.id}-${doc.data.version}`} doc={doc.data} onValidated={afterValidate} />
          )}
        </div>
      )}
    </>
  );
}

function ReviewPane({ doc, onValidated }: { doc: DocumentDetail; onValidated: (id: string) => void }) {
  const families = useFamilies();
  const actions = useDocumentActions(doc.id);
  const panel = useRef<FieldsPanelHandle>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const result = doc.result;
  const fields = useMemo(() => (result ? fieldsOf(result) : []), [result]);
  const flagged = useMemo(() => (result ? flaggedPaths(result) : new Set<string>()), [result]);
  const checks = (result?.checks ?? []).filter((c) => c.status !== 'pass');
  const blocking = checks.some((c) => c.status === 'fail');
  const dup = result?.links?.find((l) => l.kind === 'possible_duplicate_of');
  const editable = doc.status === 'needs_review' || doc.status === 'ready';
  const busy = actions.correct.isPending || actions.validate.isPending || actions.reclassify.isPending || actions.markDuplicate.isPending;

  async function save() {
    setError(null);
    const edits = panel.current?.edits() ?? {};
    if (!Object.keys(edits).length) return;
    try {
      await actions.correct.mutateAsync(edits);
      setSaved(true);
    } catch (e) {
      setError(e);
    }
  }

  async function validate() {
    setError(null);
    try {
      const edits = panel.current?.edits() ?? {};
      if (Object.keys(edits).length) await actions.correct.mutateAsync(edits);
      await actions.validate.mutateAsync();
      onValidated(doc.id);
    } catch (e) {
      setError(e);
    }
  }

  const [askFamily, setAskFamily] = useState<string | null>(null);
  const askLabel = families.data?.find((f) => f.id === askFamily)?.label ?? askFamily;

  async function reclassify(family: string) {
    setAskFamily(null);
    try {
      await actions.reclassify.mutateAsync(family);
      onValidated(doc.id);
    } catch (e) {
      setError(e);
    }
  }

  async function confirmDuplicate(of: string) {
    try {
      await actions.markDuplicate.mutateAsync(of);
      onValidated(doc.id);
    } catch (e) {
      setError(e);
    }
  }

  const validateRef = useRef(validate);
  useEffect(() => {
    validateRef.current = validate;
  });
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        validateRef.current();
      } else if (!isTyping(e) && !e.metaKey && !e.ctrlKey && (e.key === 'e' || e.key === 'E')) {
        e.preventDefault();
        panel.current?.focusFirst();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <DocViewer doc={doc} fields={fields} flagged={flagged} focus={focus} />
      <div className="stack sticky">
        <div className="card card-pad stack">
          <div className="row">
            <div className="grow">
              <h2>{doc.title}</h2>
              <div className="small muted">{doc.subtitle}</div>
            </div>
            <StatusPill status={doc.status} />
          </div>
          <label className="row small muted">
            Famille
            <select className="select grow" value={askFamily ?? doc.family ?? ''} disabled={busy}
              onChange={(e) => setAskFamily(e.target.value && e.target.value !== doc.family ? e.target.value : null)}>
              {!doc.family ? <option value="">À classer</option> : null}
              {(families.data ?? []).filter((f) => f.accessible || f.id === doc.family).map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </select>
          </label>
          {askFamily ? (
            <div className="row small wrap" style={{ padding: 10, background: 'var(--accent-soft)', borderRadius: 8 }}>
              <span className="grow">Reclasser en « {askLabel} » ? La pièce sera ré-extraite avec le modèle de cette famille.</span>
              <button className="btn sm" onClick={() => setAskFamily(null)}>Annuler</button>
              <button className="btn primary sm" onClick={() => reclassify(askFamily)} disabled={busy}>Reclasser</button>
            </div>
          ) : null}
          {checks.length ? (
            <div className="stack" style={{ gap: 6 }}>
              {checks.map((c, i) => (
                <div key={i} className="row small" style={{ alignItems: 'flex-start' }}>
                  <Pill tone={c.status === 'fail' ? 'danger' : 'warn'}>{c.status === 'fail' ? 'Bloquant' : 'À vérifier'}</Pill>
                  <span>{c.detail ?? c.rule}</span>
                </div>
              ))}
            </div>
          ) : null}
          {dup ? (
            <div className="row small wrap" style={{ padding: 10, background: 'var(--neutral-soft)', borderRadius: 8 }}>
              <Icon name="copy" size={16} />
              <span className="grow">Doublon probable d’une pièce déjà reçue.</span>
              <Link to={`/pieces/${dup.to_document_id}`} target="_blank">Voir l’original</Link>
              <button className="btn sm" onClick={() => confirmDuplicate(dup.to_document_id)} disabled={busy}>Confirmer le doublon</button>
            </div>
          ) : null}
        </div>
        <div className="card">
          <div className="row" style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
            <h3 className="grow">Champs extraits</h3>
            {flagged.size ? <Pill tone="warn">{flagged.size} à vérifier</Pill> : <Pill tone="ok">Tout est cohérent</Pill>}
          </div>
          <FieldsPanel ref={panel} fields={fields} flagged={flagged} editable={editable} focus={focus} onFocus={setFocus} />
        </div>
        <ErrorBox error={error} />
        {saved ? <div className="notice small">Corrections enregistrées.</div> : null}
        <div className="row">
          <button className="btn" onClick={save} disabled={busy || !editable}>Enregistrer</button>
          <span className="grow" />
          <Link className="btn ghost" to={`/pieces/${doc.id}`}>Détail</Link>
          <button className="btn primary" onClick={validate} disabled={busy || !editable}
            title={blocking ? 'Corrigez les contrôles bloquants avant de valider' : 'Ctrl+Entrée'}>
            {actions.validate.isPending ? 'Validation…' : 'Valider et suivante'}
          </button>
        </div>
        <div className="small muted">Total {result?.totals?.gross?.value ? amount(result.totals.gross.value, result.currency ?? 'EUR') : '—'} · extrait par {result?.extraction?.extractor ?? '—'}</div>
      </div>
    </>
  );
}
