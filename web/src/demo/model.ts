/**
 * In-browser demo data: fictitious documents shaped exactly like the API's canonical JSON.
 * Used only by the demo build (VITE_DEMO=true); the real app never loads this folder.
 */
import { LAYOUTS } from './render';

export type Field = { value: any; confidence: number | null; source: string; bbox: any };
export type Doc = {
  id: string;
  owner: string;
  family: string;
  document_type: string;
  status: string;
  channel: string;
  created_at: string;
  version: number;
  page_count: number;
  duplicate_of: string | null;
  filename: string;
  image?: string; // object URL of an uploaded photo
  sha?: string; // stands in for the file fingerprint (its size) to spot re-uploads
  canon: any;
  history: { at: string; label: string; actor: string }[];
  distributed_at?: string;
};

export const ROLE_SENS: Record<string, string[]> = {
  internal: ['Reviewer', 'Treasury', 'Tech'],
  personal: ['Reviewer'],
  confidential: ['Reviewer', 'Treasury'],
  restricted: ['Legal'],
  highly_sensitive: ['HR'],
};

export const TARGET_LABELS: Record<string, string> = {
  erp: 'ERP comptable', hris: 'SIRH', dms: 'GED', legal_tool: 'Outil juridique', data_platform: 'Data platform',
};

type FamDef = { label: string; sensitivity: string; years: number; phase: string; real: boolean; types: string[]; targets: Record<string, string> };
export const FAMILIES: Record<string, FamDef> = {
  purchase: { label: 'Achat', sensitivity: 'internal', years: 10, phase: 'MVP', real: true, types: ['invoice', 'credit_note'],
    targets: { erp: 'Écriture fournisseur, rapprochement', dms: 'Original', legal_tool: 'Lien vers le contrat fournisseur', data_platform: 'Dépenses' } },
  expense: { label: 'Note de frais', sensitivity: 'personal', years: 10, phase: 'MVP', real: true, types: ['receipt', 'hotel_invoice', 'transport_ticket'],
    targets: { erp: 'Écriture, remboursement', dms: 'Original', data_platform: 'Dépenses' } },
  bank: { label: 'Banque', sensitivity: 'confidential', years: 10, phase: 'MVP', real: true, types: ['bank_statement'],
    targets: { erp: 'Rapprochement, trésorerie', dms: 'Original', legal_tool: 'Emprunts, garanties', data_platform: 'Trésorerie' } },
  sale: { label: 'Vente', sensitivity: 'internal', years: 10, phase: 'V1', real: false, types: ['invoice', 'credit_note'],
    targets: { erp: 'Écriture client, relances', dms: 'Original', legal_tool: 'Lien vers le contrat client', data_platform: "Chiffre d'affaires" } },
  payroll: { label: 'Paie', sensitivity: 'highly_sensitive', years: 5, phase: 'V1', real: false, types: ['payslip'],
    targets: { erp: 'Écriture de paie', hris: 'Données par salarié, bulletin', dms: 'Original, accès RH', data_platform: 'Agrégats anonymisés' } },
  contract: { label: 'Contrat', sensitivity: 'restricted', years: 5, phase: 'V2', real: false, types: ['contract', 'lease'],
    targets: { erp: 'Engagements, échéanciers', dms: 'Original', legal_tool: 'Parties, échéances, préavis', data_platform: 'Engagements' } },
  legal: { label: 'Juridique', sensitivity: 'restricted', years: 5, phase: 'V2', real: false, types: ['kbis', 'meeting_minutes'],
    targets: { dms: 'Original', legal_tool: 'Registres, mandats, dirigeants' } },
  admin: { label: 'Administratif', sensitivity: 'confidential', years: 6, phase: 'V2', real: false, types: ['vigilance_certificate', 'vehicle_registration', 'tax_notice'],
    targets: { erp: 'Écritures fiscales', dms: 'Original', legal_tool: 'Attestations de vigilance des tiers', data_platform: 'Échéances' } },
  other: { label: 'Autre', sensitivity: 'confidential', years: 10, phase: 'MVP', real: false, types: ['unknown'], targets: {} },
};

export const TYPE_LABELS: Record<string, string> = {
  invoice: 'facture', credit_note: 'avoir', receipt: 'ticket', hotel_invoice: 'hôtel', transport_ticket: 'transport',
  bank_statement: 'relevé', payslip: 'bulletin', contract: 'contrat', lease: 'bail', kbis: 'Kbis', meeting_minutes: 'procès-verbal',
  vigilance_certificate: 'attestation de vigilance', vehicle_registration: "certificat d'immatriculation", tax_notice: "avis d'imposition",
  unknown: 'pièce',
};

const DAY = 86_400_000;
export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const ago = (days: number) => iso(new Date(Date.now() - days * DAY));
export const ahead = (days: number) => iso(new Date(Date.now() + days * DAY));
const stamp = (days: number, hour = 9) => {
  const d = new Date(Date.now() - days * DAY);
  d.setHours(hour, (days * 17) % 60, 0, 0);
  return d.toISOString();
};
const money = (n: number) => n.toFixed(2);

let seq = 0;
export const newId = () => `doc_demo${(++seq).toString(16).padStart(4, '0')}${Math.random().toString(16).slice(2, 10)}`;

/** A field read by the extractor; its zone comes from the page layout of the document kind. */
export function field(kind: string, path: string, value: any, confidence = 0.96, source = 'docintel'): Field {
  const box = LAYOUTS[kind]?.[path];
  return { value, confidence, source, bbox: box ? { page: 1, x0: box[0] / 595, y0: box[1] / 842, x1: box[2] / 595, y1: box[3] / 842 } : null };
}

type Line = [string, number, number, number]; // label, quantity, unit price HT, VAT rate

export type Spec = {
  family: string;
  type: string;
  status: 'ready' | 'needs_review' | 'duplicate';
  channel?: string;
  owner?: string;
  days: number; // received this many days ago
  party?: { role: string; name: string; siren?: string; vat?: string };
  number?: string;
  date?: string;
  due?: string;
  lines?: Line[];
  category?: string;
  statement?: { bank: string; iban: string; start: string; end: string; opening: number; ops: [string, string, number][] };
  payslip?: { ref: string; period: string; gross: number; contrib: number; net: number; taxable: number };
  generic?: { title: string; reference?: string; effective?: string; end?: string; body: string[] };
  conf?: Record<string, number>;
  checks?: any[];
  grossOverride?: number;
  extractor?: string;
};

function invoiceTotals(lines: Line[]) {
  const net = lines.reduce((s, [, q, p]) => s + q * p, 0);
  const byRate = new Map<number, number>();
  for (const [, q, p, r] of lines) byRate.set(r, (byRate.get(r) ?? 0) + q * p);
  const vat = [...byRate].map(([rate, base]) => ({ rate, base: money(base), amount: money((base * rate) / 100) }));
  const vatTotal = vat.reduce((s, v) => s + Number(v.amount), 0);
  return { net, vat, vatTotal, gross: net + vatTotal };
}

export function buildCanon(doc: Doc, s: Spec): any {
  const fam = FAMILIES[s.family];
  const kind = s.statement ? 'statement' : s.payslip ? 'payslip' : s.generic ? 'generic' : s.type === 'invoice' || s.type === 'credit_note' ? 'invoice' : 'receipt';
  const c = (path: string, def = 0.96) => s.conf?.[path] ?? def;
  const src = s.extractor === 'facturx' ? 'facturx' : s.extractor === 'payroll-export' ? 'import' : 'docintel';
  const f = (path: string, value: any) => field(kind, path, value, src === 'docintel' ? c(path) : 1, src);
  const parties: any[] = [];
  if (s.party) {
    const p = s.party;
    parties.push({
      role: p.role, name: f(`parties.${p.role}.name`, p.name),
      siren: p.siren ? f(`parties.${p.role}.siren`, p.siren) : { value: null, confidence: null, source: src, bbox: null },
      vat_number: p.vat ? f(`parties.${p.role}.vat_number`, p.vat) : { value: null, confidence: null, source: src, bbox: null },
    });
  }
  let totals: any = null;
  let payload: any;
  const checks: any[] = [];
  if (kind === 'invoice' || kind === 'receipt') {
    const t = invoiceTotals(s.lines ?? []);
    const gross = s.grossOverride ?? t.gross;
    totals = { net: f('totals.net', money(t.net)), vat_total: f('totals.vat_total', money(t.vatTotal)), gross: f('totals.gross', money(gross)), vat: t.vat };
    payload = {
      kind,
      lines: (s.lines ?? []).map(([label, q, p, r]) => ({ description: label, quantity: q, unit_price: money(p), vat_rate: r, amount: money(q * p) })),
      ...(kind === 'receipt' ? { category: f('payload.category', s.category ?? 'Divers') } : {}),
    };
    checks.push(totalsCheck(totals));
    checks.push({ rule: 'vat_rate', status: 'pass', detail: 'Taux de TVA français', fields: [] });
    if (s.party?.siren) checks.push({ rule: 'siren', status: 'pass', detail: 'SIREN valide (clé de Luhn)', fields: [`parties.${s.party.role}.siren`] });
  } else if (kind === 'statement') {
    const st = s.statement!;
    const closing = st.opening + st.ops.reduce((x, [, , a]) => x + a, 0);
    payload = {
      kind, account_iban: f('payload.account_iban', st.iban), period_start: f('payload.period_start', st.start),
      period_end: f('payload.period_end', st.end), opening_balance: f('payload.opening_balance', money(st.opening)),
      closing_balance: f('payload.closing_balance', money(closing)),
      operations: st.ops.map(([date, label, amount]) => ({ date, label, amount: money(amount) })),
    };
    checks.push({ rule: 'iban', status: 'pass', detail: 'IBAN valide (modulo 97)', fields: ['payload.account_iban'] });
    checks.push({ rule: 'balance', status: 'pass', detail: 'Solde initial + opérations = solde final', fields: ['payload.closing_balance'] });
  } else if (kind === 'payslip') {
    const p = s.payslip!;
    payload = {
      kind, employee_ref: f('payload.employee_ref', p.ref), period: f('payload.period', p.period), gross: f('payload.gross', money(p.gross)),
      employee_contributions: f('payload.employee_contributions', money(p.contrib)), net_before_tax: f('payload.net_before_tax', money(p.net)),
      net_taxable: f('payload.net_taxable', money(p.taxable)),
    };
    checks.push({ rule: 'payslip_net', status: 'pass', detail: 'Brut − cotisations = net', fields: [] });
  } else {
    const g = s.generic!;
    payload = {
      kind: 'generic', title: f('payload.title', g.title), reference: f('payload.reference', g.reference ?? null),
      effective_date: f('payload.effective_date', g.effective ?? null), end_date: f('payload.end_date', g.end ?? null), body: g.body,
    };
  }
  checks.push(...(s.checks ?? []));
  const retention = new Date(new Date(s.date ?? ago(s.days)).getFullYear() + fam.years, 11, 31);
  return {
    schema_version: '1.0', document_id: doc.id, version: doc.version, family: s.family, document_type: s.type, status: s.status,
    source: { channel: doc.channel, pages: 1, sha256: Array.from({ length: 64 }, (_, i) => '0123456789abcdef'[(i * 7 + doc.id.length + s.days) % 16]).join(''),
      structured: src !== 'docintel', filename: doc.filename },
    governance: { sensitivity: fam.sensitivity, allowed_roles: ROLE_SENS[fam.sensitivity], retention_until: iso(retention), legal_hold: false },
    parties,
    document_number: s.number ? f('document_number', s.number) : { value: null, confidence: null, source: src, bbox: null },
    document_date: f('document_date', s.date ?? null),
    due_date: s.due ? f('due_date', s.due) : { value: null, confidence: null, source: src, bbox: null },
    currency: 'EUR', totals, payload, links: [], checks,
    extraction: { extractor: s.extractor ?? (fam.real ? 'azure-docintel' : 'simulé'), llm_model: fam.real && src === 'docintel' ? 'gpt-4.1-mini (UE)' : null,
      run_id: `run_${doc.id.slice(-6)}`, processed_at: doc.created_at },
  };
}

export function totalsCheck(totals: any) {
  const net = Number(totals.net.value ?? 0);
  const vat = Number(totals.vat_total.value ?? 0);
  const gross = Number(totals.gross.value ?? 0);
  const gap = Math.abs(net + vat - gross);
  return gap <= 0.02
    ? { rule: 'totals', status: 'pass', detail: 'HT + TVA = TTC', fields: [] }
    : { rule: 'totals', status: 'fail', detail: `HT + TVA ≠ TTC (écart de ${gap.toFixed(2).replace('.', ',')} €)`, fields: ['totals.gross', 'totals.net'] };
}

const CONTOSO = 'Contoso France SAS';
export const COMPANY = CONTOSO;

export const SEEDS: Spec[] = [
  { family: 'purchase', type: 'invoice', status: 'needs_review', days: 1, channel: 'mobile_scan', number: 'F-2026-1187', date: ago(9), due: ahead(21),
    party: { role: 'supplier', name: 'ACME Fournitures SAS', siren: '552100554', vat: 'FR96552100554' },
    lines: [['Ramettes papier A4 80 g', 40, 4.5, 20], ['Toner HP 305A noir', 6, 89, 20], ['Classeurs à levier', 50, 3.9, 20], ['Livraison', 1, 35, 20]],
    conf: { due_date: 0.58, 'totals.vat_total': 0.74 } },
  { family: 'purchase', type: 'invoice', status: 'ready', days: 6, channel: 'file_import', extractor: 'facturx', number: 'F-2026-1201', date: ago(7), due: ahead(23),
    party: { role: 'supplier', name: 'Papeterie Martin', siren: '412345675', vat: 'FR07412345675' },
    lines: [['Enveloppes C4 kraft', 10, 12.4, 20], ['Stylos bille bleus (boîte de 50)', 3, 41.6, 20]] },
  { family: 'purchase', type: 'invoice', status: 'needs_review', days: 2, channel: 'file_import', number: 'AN-2026-8542', date: ago(11), due: ahead(19),
    party: { role: 'supplier', name: 'Atelier Numérique SARL', siren: '812345676', vat: 'FR19812345676' },
    lines: [['Développement module portail fournisseurs', 8, 550, 20], ['Recette et mise en production', 1, 350, 20]],
    conf: { 'parties.supplier.vat_number': 0.66 } },
  { family: 'purchase', type: 'invoice', status: 'ready', days: 12, channel: 'file_import', number: 'OBS-11-2026-77812', date: ago(14), due: ago(-16),
    party: { role: 'supplier', name: 'Orange Business', siren: '380129866', vat: 'FR89380129866' },
    lines: [['Forfait fibre entreprise 1 Gb/s', 1, 189, 20], ['Lignes mobiles (12)', 12, 24.9, 20]] },
  { family: 'purchase', type: 'invoice', status: 'ready', days: 15, channel: 'file_import', number: 'EDF-2026-1104-339', date: ago(18), due: ago(-12),
    party: { role: 'supplier', name: 'EDF Entreprises', siren: '552081317', vat: 'FR03552081317' },
    lines: [['Consommation électricité octobre (38 420 kWh)', 1, 6915.6, 20], ['Abonnement et acheminement', 1, 742.3, 20]] },
  { family: 'purchase', type: 'invoice', status: 'needs_review', days: 0, channel: 'mobile_scan', number: 'F-2026-1187', date: ago(9), due: ahead(21),
    party: { role: 'supplier', name: 'ACME Fournitures SAS', siren: '552100554', vat: 'FR96552100554' },
    lines: [['Ramettes papier A4 80 g', 40, 4.5, 20], ['Toner HP 305A noir', 6, 89, 20], ['Classeurs à levier', 50, 3.9, 20], ['Livraison', 1, 35, 20]],
    checks: [{ rule: 'duplicate', status: 'warn', detail: 'Même fournisseur, même n° de pièce et même montant qu’une pièce déjà reçue', fields: ['document_number'] }] },
  { family: 'purchase', type: 'invoice', status: 'ready', days: 20, channel: 'file_import', number: 'TL-26-0912', date: ago(22), due: ago(-8),
    party: { role: 'supplier', name: 'Transports Leroy SAS', siren: '732829320', vat: 'FR44732829320' },
    lines: [['Transport palettes Lyon → Lille (6)', 6, 185, 20], ['Hayon et rendez-vous', 1, 60, 20]] },
  { family: 'expense', type: 'receipt', status: 'needs_review', days: 2, channel: 'mobile_scan', owner: 'compta', date: ago(2), category: 'Repas',
    party: { role: 'merchant', name: 'Brasserie du Port' }, lines: [['Menu du jour', 2, 24.55, 10], ['Café', 2, 2.73, 10]], conf: { 'totals.vat_total': 0.71 } },
  { family: 'expense', type: 'hotel_invoice', status: 'ready', days: 4, channel: 'mobile_scan', owner: 'compta', date: ago(5), category: 'Hébergement',
    party: { role: 'merchant', name: 'Hôtel Le Central' }, lines: [['Nuitée chambre double', 1, 145.45, 10], ['Petit-déjeuner', 1, 16.0, 10], ['Taxe de séjour', 1, 3.3, 0]] },
  { family: 'expense', type: 'transport_ticket', status: 'ready', days: 8, channel: 'mobile_scan', owner: 'compta', date: ago(8), category: 'Transport',
    party: { role: 'merchant', name: 'SNCF Voyageurs' }, lines: [['Paris → Lyon, 2de classe, aller-retour', 1, 101.82, 10]] },
  { family: 'expense', type: 'receipt', status: 'ready', days: 3, channel: 'mobile_scan', owner: 'compta', date: ago(3), category: 'Transport',
    party: { role: 'merchant', name: 'Taxi Parisien' }, lines: [['Course gare de Lyon → siège', 1, 27.83, 10]] },
  { family: 'bank', type: 'bank_statement', status: 'ready', days: 6, channel: 'file_import', date: ago(7), number: 'Relevé n° 11',
    party: { role: 'bank', name: 'BNP Paribas' },
    statement: { bank: 'BNP Paribas', iban: 'FR7630004000031234567890143', start: ago(37), end: ago(7), opening: 48210.35,
      ops: [[ago(35), 'VIR Durand Industrie V-2026-0398', 6120], [ago(31), 'PRLV Orange Business', -514.8], [ago(28), 'VIR ACME Fournitures SAS', -1250.4],
        [ago(24), 'PRLV URSSAF', -9874.12], [ago(20), 'VIR Transports Leroy SAS', -1404], [ago(15), 'CB Hôtel Le Central', -164.75],
        [ago(12), 'VIR Boulangeries Morel', 2340], [ago(9), 'PRLV EDF Entreprises', -9189.48]] } },
  { family: 'sale', type: 'invoice', status: 'ready', days: 5, channel: 'file_import', number: 'V-2026-0412', date: ago(6), due: ahead(24),
    party: { role: 'customer', name: 'Durand Industrie', siren: '443061841', vat: 'FR31443061841' },
    lines: [['Audit processus achats', 3, 1100, 20], ['Paramétrage workflow de validation', 1, 850, 20]] },
  { family: 'sale', type: 'invoice', status: 'needs_review', days: 1, channel: 'file_import', number: 'V-2026-0415', date: ago(2), due: ahead(28),
    party: { role: 'customer', name: 'Boulangeries Morel', siren: '510765432', vat: 'FR58510765432' },
    lines: [['Formation équipe comptable (jour)', 2, 900, 20], ['Support de formation', 12, 15, 20]], grossOverride: 2364, conf: { 'totals.gross': 0.63 } },
  { family: 'contract', type: 'contract', status: 'ready', days: 30, channel: 'file_import', owner: 'juridique', date: ago(400),
    party: { role: 'supplier', name: 'Atelier Numérique SARL', siren: '812345676' },
    generic: { title: 'Contrat de maintenance applicative', reference: 'CT-2024-018', effective: ago(1000), end: ahead(115),
      body: ['Objet : maintenance corrective et évolutive du portail fournisseurs.', 'Durée : trois ans à compter de la date d’effet.',
        'Préavis de non-reconduction : trois mois avant l’échéance.', 'Redevance annuelle : 14 400 € HT, payable trimestriellement.'] } },
  { family: 'contract', type: 'lease', status: 'ready', days: 45, channel: 'file_import', owner: 'juridique', date: ago(800),
    party: { role: 'other', name: 'SCI Les Tilleuls', siren: '398765437' },
    generic: { title: 'Bail commercial — siège social', reference: 'BAIL-2022-01', effective: ago(1500), end: ahead(1785),
      body: ['Locaux : 620 m² de bureaux, 12 rue des Tilleuls, Lyon.', 'Durée : neuf ans, résiliation triennale.', 'Loyer annuel : 98 000 € HT, indexé sur l’ILAT.'] } },
  { family: 'legal', type: 'kbis', status: 'ready', days: 10, channel: 'mobile_scan', owner: 'juridique', date: ago(12),
    party: { role: 'supplier', name: 'Transports Leroy SAS', siren: '732829320' },
    generic: { title: 'Extrait Kbis', reference: 'RCS Lyon 732 829 320', effective: ago(12),
      body: ['Forme : société par actions simplifiée.', 'Capital : 150 000 €.', 'Président : M. Paul Leroy.', 'Activité : transport routier de marchandises.'] } },
  { family: 'legal', type: 'meeting_minutes', status: 'needs_review', days: 1, channel: 'file_import', owner: 'juridique', date: ago(4),
    generic: { title: 'Procès-verbal d’assemblée générale ordinaire', reference: 'AGO 2026', effective: ago(4),
      body: ['Approbation des comptes de l’exercice clos.', 'Affectation du résultat au compte report à nouveau.', 'Renouvellement du mandat du commissaire aux comptes.'] },
    conf: { 'payload.reference': 0.55 } },
  { family: 'admin', type: 'vigilance_certificate', status: 'ready', days: 150, channel: 'file_import', date: ago(160),
    party: { role: 'supplier', name: 'Transports Leroy SAS', siren: '732829320' },
    generic: { title: 'Attestation de vigilance URSSAF', reference: 'VIG-2026-77231', effective: ago(160), end: ahead(22),
      body: ['L’entreprise est à jour de ses obligations déclaratives et de paiement.', 'Valable six mois à compter de sa date d’émission.'] } },
  { family: 'admin', type: 'vehicle_registration', status: 'ready', days: 60, channel: 'mobile_scan', date: ago(70),
    generic: { title: 'Certificat d’immatriculation FR-482-KT', reference: 'FR-482-KT', effective: ago(70),
      body: ['Véhicule : Renault Master utilitaire.', 'Titulaire : Contoso France SAS.'] } },
  { family: 'admin', type: 'tax_notice', status: 'ready', days: 25, channel: 'file_import', date: ago(28), due: ahead(8),
    party: { role: 'administration', name: 'DGFiP' },
    generic: { title: 'Avis de cotisation foncière des entreprises 2026', reference: 'CFE-2026-691', effective: ago(28),
      body: ['Montant à payer : 3 412 €.', 'Date limite de paiement : 15 décembre.'] } },
  ...['M001', 'M002', 'M003', 'M004'].map((ref, i): Spec => ({
    family: 'payroll', type: 'payslip', status: 'ready', days: 37, channel: 'batch_import', extractor: 'payroll-export', date: ago(37),
    payslip: { ref, period: ago(37).slice(0, 7), gross: 3000 + i * 420, contrib: 654.33 + i * 91.5, net: 2345.67 + i * 328.5, taxable: 2400 + i * 336 } })),
  { family: 'payroll', type: 'payslip', status: 'needs_review', days: 2, channel: 'mobile_scan', owner: 'rh', date: ago(6),
    payslip: { ref: 'M005', period: ago(6).slice(0, 7), gross: 2850, contrib: 619.65, net: 2230.35, taxable: 2280 }, conf: { 'payload.net_before_tax': 0.61 } },
];

export function seedDocs(): Doc[] {
  const docs: Doc[] = [];
  for (const s of SEEDS) {
    const id = newId();
    const created = stamp(s.days, 9 + (docs.length % 8));
    const doc: Doc = {
      id, owner: s.owner ?? 'import', family: s.family, document_type: s.type, status: s.status, channel: s.channel ?? 'file_import',
      created_at: created, version: 1, page_count: 1, duplicate_of: null,
      filename: `${(s.number ?? s.generic?.title ?? s.payslip?.ref ?? s.type).replace(/[^\w-]+/g, '_')}.${s.channel === 'mobile_scan' ? 'jpg' : 'pdf'}`,
      canon: null, history: [],
    };
    doc.canon = buildCanon(doc, s);
    const actor = s.channel === 'mobile_scan' ? (s.owner ?? 'compta') : s.channel === 'batch_import' ? 'rh' : 'compta';
    doc.history.push({ at: created, label: 'Créée', actor }, { at: created, label: 'Envoyée', actor },
      { at: new Date(Date.parse(created) + 40_000).toISOString(), label: 'Données extraites', actor: 'system' });
    if (s.status === 'ready') {
      doc.distributed_at = new Date(Date.parse(created) + 3_600_000).toISOString();
      doc.history.push({ at: doc.distributed_at, label: s.extractor === 'facturx' ? 'Distribuée (Factur-X, sans revue)' : 'Validée et distribuée', actor: s.extractor ? 'system' : 'compta' });
    }
    docs.push(doc);
  }
  // The second ACME invoice is a probable duplicate of the first one.
  const [first, , , , , dup] = docs;
  dup.canon.links.push({ to_document_id: first.id, kind: 'possible_duplicate_of', source: 'rule' });
  return docs;
}
