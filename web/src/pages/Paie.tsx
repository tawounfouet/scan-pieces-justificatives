import { useState } from 'react';
import { Link } from 'react-router-dom';

import { api, type PayrollImportResult } from '@core/client';

import { ErrorBox, Icon, PageHead, Pill, StatusPill } from '@/components/ui';
import { useRefreshAll } from '@/hooks';

export function Paie() {
  const refresh = useRefreshAll();
  const [csv, setCsv] = useState<File | null>(null);
  const [pdfs, setPdfs] = useState<File[]>([]);
  const [result, setResult] = useState<PayrollImportResult | null>(null);
  const [validated, setValidated] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'import' | 'validate' | null>(null);
  const [error, setError] = useState<unknown>(null);

  // PDFs whose name matches no line of the export would be silently ignored by the API: show them.
  const [orphans, setOrphans] = useState<string[]>([]);

  async function runImport() {
    if (!csv || !pdfs.length) return;
    setBusy('import');
    setError(null);
    try {
      const form = new FormData();
      form.append('export', csv);
      pdfs.forEach((f) => form.append('files', f));
      const r = await api.importPayroll(form);
      setResult(r);
      setValidated(new Set());
      const keys = new Set(r.rows.map((row) => `${row.employee_ref}_${row.period}`));
      setOrphans(pdfs.map((f) => f.name).filter((n) => !keys.has(n.replace(/\.pdf$/i, ''))));
      setSelected(new Set(r.rows.filter((row) => row.document_id && !row.detail).map((row) => row.document_id!)));
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  async function validate() {
    setBusy('validate');
    setError(null);
    try {
      const r = await api.validateMany([...selected]);
      setValidated((v) => new Set([...v, ...r.items.filter((i) => i.ok).map((i) => i.id)]));
      setSelected(new Set());
      const ko = r.items.filter((i) => !i.ok);
      if (ko.length) setError(new Error(`${ko.length} bulletin(s) non validé(s) : ${ko[0].detail}`));
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  const rows = result?.rows ?? [];
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <>
      <PageHead title="Import de paie"
        sub="Pour les bulletins produits par le logiciel de paie : les montants viennent de l’export, sans OCR. Les bulletins scannés passent par Importer.">
        <Pill tone="restricted"><Icon name="lock" size={12} /> Très sensible · RH uniquement</Pill>
      </PageHead>
      <div className="card card-pad stack">
        <div className="split" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <label className="stack" style={{ gap: 6 }}>
            <strong>1. Export du logiciel de paie (CSV)</strong>
            <span className="small muted">Colonnes : matricule;periode;brut;cotisations;net;net_imposable (période AAAA-MM)</span>
            <input type="file" accept=".csv,text/csv" onChange={(e) => setCsv(e.target.files?.[0] ?? null)} />
          </label>
          <label className="stack" style={{ gap: 6 }}>
            <strong>2. Bulletins PDF</strong>
            <span className="small muted">Un fichier par salarié, nommé &lt;matricule&gt;_&lt;AAAA-MM&gt;.pdf</span>
            <input type="file" accept=".pdf,application/pdf" multiple onChange={(e) => setPdfs(Array.from(e.target.files ?? []))} />
          </label>
        </div>
        <div className="row">
          <span className="small muted grow">
            {csv ? `Export : ${csv.name}` : 'Aucun export choisi'} · {pdfs.length} bulletin{pdfs.length > 1 ? 's' : ''} PDF
          </span>
          <button className="btn primary" disabled={!csv || !pdfs.length || busy !== null} onClick={runImport}>
            <Icon name="upload" size={16} /> {busy === 'import' ? 'Import en cours…' : 'Importer le lot'}
          </button>
        </div>
      </div>

      <div style={{ marginTop: 16 }}><ErrorBox error={error} /></div>

      {result ? (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="row" style={{ padding: '12px', borderBottom: '1px solid var(--border)' }}>
            <h3 className="grow">{result.created} bulletin{result.created > 1 ? 's' : ''} importé{result.created > 1 ? 's' : ''} sur {rows.length} ligne{rows.length > 1 ? 's' : ''}</h3>
            <span className="small muted">Les noms des salariés ne sont jamais affichés : seul le matricule l’est.</span>
          </div>
          <table className="table">
            <thead>
              <tr><th style={{ width: 36 }} /><th>Matricule</th><th>Période</th><th>Contrôle</th><th>Statut</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const done = r.document_id ? validated.has(r.document_id) : false;
                return (
                  <tr key={i} style={{ cursor: 'default' }}>
                    <td>
                      {r.document_id && !done ? (
                        <input type="checkbox" className="check" checked={selected.has(r.document_id)} onChange={() => toggle(r.document_id!)}
                          aria-label={`Sélectionner ${r.employee_ref} ${r.period}`} />
                      ) : null}
                    </td>
                    <td className="num" style={{ fontWeight: 600 }}>{r.employee_ref}</td>
                    <td className="num">{r.period}</td>
                    <td>{r.detail ? <span style={{ color: 'var(--warn)' }}>{r.detail}</span> : r.document_id ? <span className="muted">Montants cohérents avec le PDF</span> : null}</td>
                    <td>{r.status === 'missing_pdf' ? <Pill tone="danger">PDF manquant</Pill> : <StatusPill status={done ? 'ready' : r.status} />}</td>
                    <td className="right">{r.document_id ? <Link to={`/pieces/${r.document_id}`}>Ouvrir</Link> : null}</td>
                  </tr>
                );
              })}
              {orphans.map((n) => (
                <tr key={n} style={{ cursor: 'default' }}>
                  <td /><td colSpan={3} className="muted">{n}</td>
                  <td><Pill tone="warn">Absent de l’export</Pill></td><td />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {selected.size ? (
        <div className="bulkbar">
          <div className="grow">
            <strong>{selected.size} bulletin{selected.size > 1 ? 's' : ''} sélectionné{selected.size > 1 ? 's' : ''}</strong>
            <div className="small muted">La validation les diffuse au SIRH et à la GED (coffre RH)</div>
          </div>
          <button className="btn primary" onClick={validate} disabled={busy !== null}>
            {busy === 'validate' ? 'Validation…' : `Valider ${selected.size} bulletin${selected.size > 1 ? 's' : ''}`}
          </button>
        </div>
      ) : null}
    </>
  );
}
