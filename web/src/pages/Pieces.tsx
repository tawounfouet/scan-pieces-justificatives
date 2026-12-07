import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { api, type DocumentSummary } from '@core/client';
import { amount, dateTime } from '@core/format';
import { CHANNEL_LABELS } from '@core/labels';

import { ErrorBox, Icon, Loading, PageHead, Pill, saveFile, StatusPill } from '@/components/ui';
import { useDocuments, useFamilies, useRefreshAll } from '@/hooks';

const PAGE = 100;

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function DocumentTable({ items, selected, onToggle, onToggleAll, onOpen, compact = false }: {
  items: DocumentSummary[];
  /** Narrow layout (next to a preview): family, date and channel columns are dropped. */
  compact?: boolean;
  selected?: Set<string>;
  onToggle?: (id: string) => void;
  onToggleAll?: () => void;
  onOpen: (d: DocumentSummary) => void;
}) {
  const allOn = !!selected && items.length > 0 && items.every((d) => selected.has(d.id));
  return (
    <table className="table">
      <thead>
        <tr>
          {selected ? (
            <th style={{ width: 36 }}>
              <input type="checkbox" className="check" checked={allOn} onChange={onToggleAll} aria-label="Tout sélectionner" />
            </th>
          ) : null}
          <th>Pièce</th>
          {compact ? null : <th className="opt">Famille</th>}
          {compact ? null : <th className="opt">Reçue le</th>}
          <th className="right">Montant</th>
          <th>Statut</th>
          {compact ? null : <th className="opt">Canal</th>}
        </tr>
      </thead>
      <tbody>
        {items.map((d) => (
          <tr key={d.id} className={selected?.has(d.id) ? 'sel' : ''} onClick={() => onOpen(d)}>
            {selected ? (
              <td onClick={(e) => e.stopPropagation()}>
                <input type="checkbox" className="check" checked={selected.has(d.id)} onChange={() => onToggle?.(d.id)}
                  aria-label={`Sélectionner ${d.title}`} />
              </td>
            ) : null}
            <td>
              <div className="cell-title row">
                {d.restricted ? <Icon name="lock" size={14} /> : null}
                {d.title}
              </div>
              <div className="cell-sub">{d.subtitle}</div>
            </td>
            {compact ? null : <td className="opt">{d.family_label ?? <span className="muted">À classer</span>}</td>}
            {compact ? null : <td className="num muted opt">{dateTime(d.created_at)}</td>}
            <td className="right num" style={{ whiteSpace: 'nowrap' }}>{d.amount ? amount(d.amount) : <span className="muted">—</span>}</td>
            <td>
              <div className="row">
                <StatusPill status={d.status} />
                {d.duplicate_of ? <Pill tone="neutral">doublon</Pill> : null}
              </div>
            </td>
            {compact ? null : <td className="muted opt">{CHANNEL_LABELS[d.channel] ?? d.channel}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Pieces() {
  const navigate = useNavigate();
  const families = useFamilies();
  const refresh = useRefreshAll();
  const [family, setFamily] = useState<string>('all');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialect, setDialect] = useState<'fr' | 'rfc4180'>('fr');
  const [busy, setBusy] = useState<'zip' | 'validate' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const query = useDebounced(q);

  const params = useMemo(
    () => ({ family: family === 'all' ? undefined : family, status: status || undefined, q: query || undefined,
      date_from: from || undefined, date_to: to || undefined, limit }),
    [family, status, query, from, to, limit],
  );
  const list = useDocuments(params);
  const items = list.data?.items ?? [];
  const chosen = items.filter((d) => selected.has(d.id));
  const toValidate = chosen.filter((d) => d.status === 'needs_review');

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function exportZip() {
    setBusy('zip');
    setError(null);
    try {
      const blob = await api.exportZip([...selected], dialect);
      saveFile(blob, `pieces-${new Date().toISOString().slice(0, 10)}.zip`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  async function validateSelection() {
    setBusy('validate');
    setError(null);
    try {
      const r = await api.validateMany(toValidate.map((d) => d.id));
      const failed = r.items.filter((i) => !i.ok);
      setNotice(`${r.validated} pièce${r.validated > 1 ? 's' : ''} validée${r.validated > 1 ? 's' : ''}` +
        (failed.length ? ` · ${failed.length} refusée${failed.length > 1 ? 's' : ''} : ${failed[0].detail}` : ''));
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHead title="Pièces" sub="Toutes les pièces que vous pouvez consulter, toutes familles et tous canaux confondus">
        <Link to="/import" className="btn"><Icon name="upload" size={16} /> Importer</Link>
        <Link to="/revue" className="btn primary"><Icon name="check" size={16} /> Valider les pièces en attente</Link>
      </PageHead>

      <div className="stack" style={{ marginBottom: 16 }}>
        <div className="row wrap">
          <div className="search">
            <Icon name="search" size={16} />
            <input className="input" placeholder="Rechercher un tiers, un n° de pièce, un fichier…" value={q}
              onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
          </div>
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Statut">
            <option value="">Statut : tous</option>
            <option value="needs_review">À valider</option>
            <option value="ready">Prête</option>
            <option value="processing">En cours</option>
            <option value="duplicate">Doublon</option>
            <option value="failed">Échec</option>
          </select>
          <label className="row small muted">Du <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="row small muted">au <input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <span className="grow" />
          <button className="btn ghost sm" onClick={() => list.refetch()} title="Actualiser"><Icon name="refresh" size={16} /></button>
        </div>
        <div className="chips" role="group" aria-label="Familles">
          <button className={`chip${family === 'all' ? ' on' : ''}`} onClick={() => setFamily('all')}>Toutes</button>
          {(families.data ?? []).map((f) => (
            <button key={f.id} className={`chip${family === f.id ? ' on' : ''}`} disabled={!f.accessible}
              title={f.accessible ? undefined : 'Famille réservée à un autre profil'} onClick={() => setFamily(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {notice ? <div className="notice" style={{ marginBottom: 12 }}>{notice}</div> : null}
      <ErrorBox error={error ?? list.error} />

      <div className="card" style={{ marginTop: 8 }}>
        {list.isLoading ? <Loading /> : items.length === 0 ? (
          <div className="empty">Aucune pièce ne correspond à ces filtres.</div>
        ) : (
          <DocumentTable items={items} selected={selected} onToggle={toggle}
            onToggleAll={() => setSelected(chosen.length === items.length ? new Set() : new Set(items.map((d) => d.id)))}
            onOpen={(d) => navigate(d.status === 'needs_review' ? `/revue/${d.id}` : `/pieces/${d.id}`)} />
        )}
      </div>
      {list.data && list.data.total > items.length ? (
        <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
          <button className="btn" onClick={() => setLimit((l) => l + PAGE)}>
            Afficher plus ({items.length} sur {list.data.total})
          </button>
        </div>
      ) : null}

      {chosen.length ? (
        <div className="bulkbar">
          <div className="grow">
            <strong>{chosen.length} pièce{chosen.length > 1 ? 's' : ''} sélectionnée{chosen.length > 1 ? 's' : ''}</strong>
            <div className="small muted">Export en lot : un ZIP avec export.json par pièce, documents.csv et lines.csv</div>
          </div>
          {toValidate.length ? (
            <button className="btn" onClick={validateSelection} disabled={busy !== null}>
              Valider {toValidate.length} pièce{toValidate.length > 1 ? 's' : ''}
            </button>
          ) : null}
          <select className="select" value={dialect} onChange={(e) => setDialect(e.target.value as 'fr' | 'rfc4180')} aria-label="Format CSV">
            <option value="fr">CSV Excel français (; et ,)</option>
            <option value="rfc4180">CSV standard RFC 4180 (, et .)</option>
          </select>
          <button className="btn primary" onClick={exportZip} disabled={busy !== null}>
            <Icon name="download" size={16} /> {busy === 'zip' ? 'Préparation…' : 'Télécharger le ZIP'}
          </button>
          <button className="btn ghost sm" style={{ color: '#fff' }} onClick={() => setSelected(new Set())}>Annuler</button>
        </div>
      ) : null}
    </>
  );
}
