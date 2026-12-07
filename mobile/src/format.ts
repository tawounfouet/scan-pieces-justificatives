import type { CanonicalDocument } from '@/api/client';

export function amount(value: string | number | null | undefined, currency = 'EUR'): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (Number.isNaN(n)) return String(value);
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(n);
}

export function day(value: string | null | undefined): string {
  if (!value) return '—';
  const [y, m, d] = value.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export function dateTime(value: string): string {
  const d = new Date(value);
  return d.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** A displayable, editable field of the canonical result. */
export type FieldView = {
  path: string; // path accepted by PATCH /fields
  label: string;
  kind: 'text' | 'date' | 'amount';
  value: string | null;
  display: string;
  confidence: number | null;
  source: string | null;
  bbox: { page: number; x0: number; y0: number; x1: number; y1: number } | null;
};

type AnyField = { value?: unknown; confidence?: number | null; source?: string | null; bbox?: FieldView['bbox'] } | undefined;

function view(path: string, label: string, kind: FieldView['kind'], f: AnyField, currency?: string | null): FieldView | null {
  if (!f) return null;
  const raw = f.value === null || f.value === undefined ? null : String(f.value);
  return {
    path, label, kind, value: raw,
    display: raw === null ? '—' : kind === 'amount' ? amount(raw, currency ?? 'EUR') : kind === 'date' ? day(raw) : raw,
    confidence: f.confidence ?? null, source: f.source ?? null, bbox: f.bbox ?? null,
  };
}

const ROLE_LABEL: Record<string, string> = {
  supplier: 'Fournisseur', customer: 'Client', merchant: 'Marchand', bank: 'Banque', employee: 'Salarié',
  administration: 'Administration', other: 'Tiers',
};

/** The fields shown on the detail screen, in reading order, for any family. */
export function fieldsOf(r: CanonicalDocument): FieldView[] {
  const out: (FieldView | null)[] = [];
  const cur = r.currency;
  for (const p of r.parties ?? []) {
    if (r.family === 'payroll') continue; // never show employee names
    out.push(view(`parties.${p.role}.name`, ROLE_LABEL[p.role] ?? 'Tiers', 'text', p.name));
    if (p.siren?.value) out.push(view(`parties.${p.role}.siren`, 'SIREN', 'text', p.siren));
    if (p.vat_number?.value) out.push(view(`parties.${p.role}.vat_number`, 'N° TVA intracom', 'text', p.vat_number));
  }
  const payload = r.payload;
  if (payload.kind === 'invoice' || payload.kind === 'receipt') {
    if (payload.kind === 'invoice') out.push(view('document_number', 'N° de pièce', 'text', r.document_number));
    out.push(view('document_date', payload.kind === 'invoice' ? 'Date de facture' : 'Date', 'date', r.document_date));
    if (payload.kind === 'invoice') out.push(view('due_date', 'Échéance', 'date', r.due_date));
    if (payload.kind === 'receipt') out.push(view('payload.category', 'Catégorie', 'text', payload.category));
    out.push(view('totals.net', 'Total HT', 'amount', r.totals?.net, cur));
    out.push(view('totals.vat_total', `TVA${r.totals?.vat?.[0] ? ` ${String(r.totals.vat[0].rate).replace('.', ',')} %` : ''}`, 'amount', r.totals?.vat_total, cur));
    out.push(view('totals.gross', 'Total TTC', 'amount', r.totals?.gross, cur));
  } else if (payload.kind === 'statement') {
    out.push(view('payload.account_iban', 'IBAN', 'text', payload.account_iban));
    out.push(view('payload.period_start', 'Début de période', 'date', payload.period_start));
    out.push(view('payload.period_end', 'Fin de période', 'date', payload.period_end));
    out.push(view('payload.opening_balance', 'Solde initial', 'amount', payload.opening_balance, cur));
    out.push(view('payload.closing_balance', 'Solde final', 'amount', payload.closing_balance, cur));
  } else if (payload.kind === 'payslip') {
    out.push(view('payload.employee_ref', 'Salarié (matricule)', 'text', payload.employee_ref));
    out.push(view('payload.period', 'Période', 'text', payload.period));
    out.push(view('payload.gross', 'Brut', 'amount', payload.gross, cur));
    out.push(view('payload.employee_contributions', 'Cotisations salariales', 'amount', payload.employee_contributions, cur));
    out.push(view('payload.net_before_tax', 'Net avant impôt', 'amount', payload.net_before_tax, cur));
    out.push(view('payload.net_taxable', 'Net imposable', 'amount', payload.net_taxable, cur));
  } else {
    out.push(view('payload.title', 'Intitulé', 'text', payload.title));
    out.push(view('payload.reference', 'Référence', 'text', payload.reference));
    out.push(view('payload.effective_date', "Date d'effet", 'date', payload.effective_date));
    out.push(view('payload.end_date', 'Date de fin', 'date', payload.end_date));
  }
  return out.filter((f): f is FieldView => f !== null);
}

/** Field paths flagged by a check (warn/fail) or read with low confidence. */
export function flaggedPaths(r: CanonicalDocument, threshold = 0.8): Set<string> {
  const flagged = new Set<string>();
  for (const c of r.checks ?? []) if (c.status !== 'pass') (c.fields ?? []).forEach((f) => flagged.add(f));
  for (const f of fieldsOf(r)) if (f.confidence !== null && f.confidence < threshold && f.source !== 'user') flagged.add(f.path);
  return flagged;
}
