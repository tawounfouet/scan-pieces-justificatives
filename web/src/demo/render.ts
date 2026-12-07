/**
 * Draws a fictitious page as SVG for each demo document. The zones in LAYOUTS are both where
 * the text is drawn and the bounding boxes the "extractor" reports, so highlights line up.
 */
type Box = [number, number, number, number];

const PARTY_GENERIC = (role: string): Record<string, Box> => ({
  [`parties.${role}.name`]: [56, 148, 540, 170],
  [`parties.${role}.siren`]: [56, 172, 330, 190],
});

export const LAYOUTS: Record<string, Record<string, Box>> = {
  invoice: {
    'parties.supplier.name': [36, 34, 330, 60], 'parties.supplier.siren': [36, 64, 260, 82], 'parties.supplier.vat_number': [36, 84, 280, 102],
    'parties.customer.name': [36, 172, 330, 194], 'parties.customer.siren': [36, 196, 260, 214], 'parties.customer.vat_number': [36, 216, 280, 234],
    document_number: [340, 82, 560, 100], document_date: [340, 102, 560, 120], due_date: [340, 122, 560, 140],
    'totals.net': [340, 560, 560, 580], 'totals.vat_total': [340, 582, 560, 602], 'totals.gross': [340, 606, 560, 632],
  },
  receipt: {
    'parties.merchant.name': [176, 60, 420, 88], document_date: [176, 100, 420, 118], 'payload.category': [176, 120, 420, 138],
    'totals.net': [176, 404, 420, 422], 'totals.vat_total': [176, 424, 420, 442], 'totals.gross': [176, 448, 420, 474],
  },
  statement: {
    'parties.bank.name': [36, 34, 330, 60], 'payload.account_iban': [36, 108, 420, 128], 'payload.period_start': [36, 132, 250, 150],
    'payload.period_end': [250, 132, 470, 150], 'payload.opening_balance': [330, 178, 560, 198], 'payload.closing_balance': [330, 432, 560, 454],
    document_number: [340, 40, 560, 58],
  },
  payslip: {
    'payload.employee_ref': [36, 118, 300, 138], 'payload.period': [330, 118, 560, 138], 'payload.gross': [330, 350, 560, 370],
    'payload.employee_contributions': [330, 372, 560, 392], 'payload.net_before_tax': [330, 408, 560, 432], 'payload.net_taxable': [330, 434, 560, 454],
  },
  generic: {
    'payload.title': [56, 66, 540, 100], 'payload.reference': [56, 106, 540, 126],
    ...PARTY_GENERIC('supplier'), ...PARTY_GENERIC('other'), ...PARTY_GENERIC('administration'), ...PARTY_GENERIC('customer'),
    'payload.effective_date': [56, 206, 300, 226], 'payload.end_date': [300, 206, 540, 226],
    document_date: [56, 640, 300, 660], due_date: [300, 640, 540, 660],
  },
};

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const eur = (v: unknown) => (v === null || v === undefined || v === '' ? '' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(Number(v)));
const dmy = (v: unknown) => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '');
const val = (f: any) => f?.value ?? null;

function hue(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

function text(box: Box | undefined, content: string, opts: { size?: number; weight?: number; anchor?: 'start' | 'end' | 'middle'; color?: string } = {}) {
  if (!box || !content) return '';
  const { size = 11, weight = 400, anchor = 'start', color = '#1b1f24' } = opts;
  const x = anchor === 'end' ? box[2] - 4 : anchor === 'middle' ? (box[0] + box[2]) / 2 : box[0] + 4;
  const y = box[3] - (box[3] - box[1] - size * 0.72) / 2;
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${color}">${esc(content)}</text>`;
}

function label(x: number, y: number, s: string, size = 9, color = '#6b7280', anchor = 'start', weight = 400) {
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="${anchor}" font-weight="${weight}">${esc(s)}</text>`;
}

function logo(name: string, x: number, y: number) {
  const h = hue(name);
  return `<rect x="${x}" y="${y}" width="26" height="26" rx="6" fill="hsl(${h} 55% 42%)"/><text x="${x + 13}" y="${y + 18}" font-size="13" font-weight="700" fill="#fff" text-anchor="middle">${esc(name[0])}</text>`;
}

function invoice(c: any, company: string): string {
  const L = LAYOUTS.invoice;
  const p = c.parties[0];
  const isSale = p?.role === 'customer';
  const issuer = isSale ? company : val(p?.name);
  const lines: any[] = c.payload.lines ?? [];
  let s = logo(issuer ?? '?', 36, 6);
  s += isSale ? text(L['parties.supplier.name'], company, { size: 15, weight: 700 }) + label(40, 78, 'SIREN 000 000 000 · 12 rue des Tilleuls, 69003 Lyon')
    : text(L['parties.supplier.name'], val(p.name), { size: 15, weight: 700 }) + text(L['parties.supplier.siren'], p.siren?.value ? `SIREN ${p.siren.value}` : '', { size: 9, color: '#4b5563' })
      + text(L['parties.supplier.vat_number'], p.vat_number?.value ? `TVA ${p.vat_number.value}` : '', { size: 9, color: '#4b5563' });
  s += label(560, 54, c.document_type === 'credit_note' ? 'AVOIR' : 'FACTURE', 20, '#111827', 'end', 700);
  s += text(L.document_number, `N° ${val(c.document_number) ?? ''}`, { anchor: 'end', weight: 600 });
  s += text(L.document_date, `Date : ${dmy(val(c.document_date))}`, { anchor: 'end' });
  s += text(L.due_date, val(c.due_date) ? `Échéance : ${dmy(val(c.due_date))}` : '', { anchor: 'end' });
  s += `<rect x="32" y="152" width="300" height="88" rx="6" fill="#f6f7f9"/>` + label(40, 166, 'Facturé à', 8);
  s += isSale ? text(L['parties.customer.name'], val(p.name), { size: 12, weight: 600 }) + text(L['parties.customer.siren'], p.siren?.value ? `SIREN ${p.siren.value}` : '', { size: 9 })
      + text(L['parties.customer.vat_number'], p.vat_number?.value ? `TVA ${p.vat_number.value}` : '', { size: 9 })
    : text(L['parties.customer.name'], company, { size: 12, weight: 600 }) + label(40, 210, 'Service comptabilité fournisseurs') + label(40, 226, '12 rue des Tilleuls, 69003 Lyon');
  s += `<rect x="32" y="262" width="531" height="22" fill="#eef0f3"/>`;
  s += label(40, 277, 'Désignation', 9, '#374151') + label(380, 277, 'Qté', 9, '#374151', 'end') + label(460, 277, 'PU HT', 9, '#374151', 'end') + label(500, 277, 'TVA', 9, '#374151', 'end') + label(556, 277, 'Montant HT', 9, '#374151', 'end');
  lines.slice(0, 10).forEach((l, i) => {
    const y = 304 + i * 24;
    s += label(40, y, l.description, 10, '#1b1f24') + label(380, y, String(l.quantity), 10, '#1b1f24', 'end') + label(460, y, eur(l.unit_price), 10, '#1b1f24', 'end')
      + label(500, y, `${l.vat_rate} %`, 10, '#1b1f24', 'end') + label(556, y, eur(l.amount), 10, '#1b1f24', 'end');
    s += `<line x1="32" x2="563" y1="${y + 8}" y2="${y + 8}" stroke="#e5e7eb"/>`;
  });
  s += label(344, 574, 'Total HT', 10) + text(L['totals.net'], eur(val(c.totals?.net)), { anchor: 'end' });
  s += label(344, 596, 'TVA', 10) + text(L['totals.vat_total'], eur(val(c.totals?.vat_total)), { anchor: 'end' });
  s += `<rect x="338" y="605" width="224" height="28" rx="4" fill="#111827"/>` + label(346, 623, 'Total TTC', 11, '#fff', 'start', 600)
    + text(L['totals.gross'], eur(val(c.totals?.gross)), { anchor: 'end', weight: 700, color: '#fff', size: 12 });
  s += label(36, 700, 'Conditions : paiement à 30 jours. Pénalités de retard : 3 fois le taux d’intérêt légal. Indemnité forfaitaire de recouvrement : 40 €.', 8);
  s += label(36, 714, isSale ? 'IBAN FR76 3000 4000 0312 3456 7890 143 · BIC BNPAFRPP' : 'Escompte pour paiement anticipé : néant.', 8);
  return s;
}

function receipt(c: any): string {
  const L = LAYOUTS.receipt;
  const lines: any[] = c.payload.lines ?? [];
  let s = `<rect x="0" y="0" width="595" height="842" fill="#d9d6cf"/>`;
  s += `<path d="M160 30 H436 V500 ${Array.from({ length: 12 }, (_, i) => `L${436 - (i * 2 + 1) * 11.5} 510 L${436 - (i * 2 + 2) * 11.5} 500`).join(' ')} Z" fill="#fffef9" filter="url(#sh)"/>`;
  s += text(L['parties.merchant.name'], String(val(c.parties[0]?.name) ?? '').toUpperCase(), { anchor: 'middle', size: 14, weight: 700 });
  s += label(298, 52, 'Merci de votre visite', 8, '#6b7280', 'middle');
  s += text(L.document_date, `Le ${dmy(val(c.document_date))} à 12:47`, { anchor: 'middle', size: 10 });
  s += text(L['payload.category'], String(val(c.payload.category) ?? ''), { anchor: 'middle', size: 9, color: '#6b7280' });
  s += `<line x1="176" x2="420" y1="150" y2="150" stroke="#9ca3af" stroke-dasharray="3 3"/>`;
  lines.slice(0, 8).forEach((l, i) => {
    const y = 176 + i * 22;
    s += label(180, y, `${l.quantity} × ${l.description}`.slice(0, 34), 10, '#1b1f24') + label(416, y, eur(Number(l.amount) * (1 + l.vat_rate / 100)), 10, '#1b1f24', 'end');
  });
  s += `<line x1="176" x2="420" y1="396" y2="396" stroke="#9ca3af" stroke-dasharray="3 3"/>`;
  s += label(180, 417, 'Total HT', 10) + text(L['totals.net'], eur(val(c.totals?.net)), { anchor: 'end' });
  s += label(180, 437, 'dont TVA', 10) + text(L['totals.vat_total'], eur(val(c.totals?.vat_total)), { anchor: 'end' });
  s += label(180, 466, 'TOTAL TTC', 12, '#111827', 'start', 700) + text(L['totals.gross'], eur(val(c.totals?.gross)), { anchor: 'end', size: 13, weight: 700 });
  s += label(298, 490, 'CB SANS CONTACT · TICKET CLIENT', 8, '#6b7280', 'middle');
  return s;
}

function statement(c: any): string {
  const L = LAYOUTS.statement;
  const p = c.payload;
  let s = logo(val(c.parties[0]?.name) ?? 'B', 36, 6) + text(L['parties.bank.name'], val(c.parties[0]?.name), { size: 15, weight: 700 });
  s += label(560, 32, 'RELEVÉ DE COMPTE', 14, '#111827', 'end', 700) + text(L.document_number, val(c.document_number) ?? '', { anchor: 'end', size: 10 });
  s += label(40, 98, 'Titulaire : Contoso France SAS · Compte courant professionnel', 9);
  s += text(L['payload.account_iban'], `IBAN ${String(val(p.account_iban) ?? '').replace(/(.{4})/g, '$1 ')}`, { weight: 600 });
  s += text(L['payload.period_start'], `Du ${dmy(val(p.period_start))}`) + text(L['payload.period_end'], `au ${dmy(val(p.period_end))}`);
  s += label(40, 192, 'Solde au début de la période', 10) + text(L['payload.opening_balance'], eur(val(p.opening_balance)), { anchor: 'end', weight: 600 });
  s += `<rect x="32" y="206" width="531" height="20" fill="#eef0f3"/>` + label(40, 220, 'Date', 9, '#374151') + label(110, 220, 'Libellé', 9, '#374151')
    + label(470, 220, 'Débit', 9, '#374151', 'end') + label(556, 220, 'Crédit', 9, '#374151', 'end');
  (p.operations ?? []).slice(0, 9).forEach((o: any, i: number) => {
    const y = 244 + i * 21;
    const a = Number(o.amount);
    s += label(40, y, dmy(o.date).slice(0, 5), 10, '#1b1f24') + label(110, y, o.label, 10, '#1b1f24')
      + label(a < 0 ? 470 : 556, y, eur(Math.abs(a)), 10, '#1b1f24', 'end') + `<line x1="32" x2="563" y1="${y + 7}" y2="${y + 7}" stroke="#eef0f3"/>`;
  });
  s += `<rect x="326" y="430" width="236" height="26" rx="4" fill="#f6f7f9"/>` + label(40, 448, 'Solde à la fin de la période', 10, '#111827', 'start', 600)
    + text(L['payload.closing_balance'], eur(val(p.closing_balance)), { anchor: 'end', weight: 700 });
  return s;
}

function payslip(c: any, company: string): string {
  const L = LAYOUTS.payslip;
  const p = c.payload;
  let s = logo(company, 36, 22) + label(70, 40, company, 13, '#111827', 'start', 700) + label(560, 40, 'BULLETIN DE PAIE', 14, '#111827', 'end', 700);
  s += label(70, 56, 'SIRET 000 000 000 00012 · Convention Syntec', 9);
  s += `<rect x="32" y="108" width="531" height="36" rx="6" fill="#f6f7f9"/>`;
  s += text(L['payload.employee_ref'], `Salarié : matricule ${val(p.employee_ref)}`, { weight: 600 }) + text(L['payload.period'], `Période : ${val(p.period)}`, { anchor: 'end' });
  const rows: [string, string][] = [['Salaire de base', eur(val(p.gross))], ['Sécurité sociale plafonnée', ''], ['Retraite complémentaire', ''], ['Prévoyance et mutuelle', ''], ['CSG / CRDS', '']];
  s += `<rect x="32" y="160" width="531" height="20" fill="#eef0f3"/>` + label(40, 174, 'Rubrique', 9, '#374151') + label(556, 174, 'Montant', 9, '#374151', 'end');
  rows.forEach(([r, v], i) => { s += label(40, 200 + i * 24, r, 10, '#1b1f24') + label(556, 200 + i * 24, v, 10, '#1b1f24', 'end'); });
  s += label(340, 364, 'Salaire brut', 10) + text(L['payload.gross'], eur(val(p.gross)), { anchor: 'end' });
  s += label(340, 386, 'Cotisations salariales', 10) + text(L['payload.employee_contributions'], `− ${eur(val(p.employee_contributions))}`, { anchor: 'end' });
  s += `<rect x="326" y="406" width="236" height="28" rx="4" fill="#111827"/>` + label(334, 424, 'Net à payer avant impôt', 10, '#fff', 'start', 600)
    + text(L['payload.net_before_tax'], eur(val(p.net_before_tax)), { anchor: 'end', color: '#fff', weight: 700 });
  s += label(340, 448, 'Net imposable', 10) + text(L['payload.net_taxable'], eur(val(p.net_taxable)), { anchor: 'end' });
  s += label(36, 760, 'Dans votre intérêt, conservez ce bulletin sans limitation de durée.', 8);
  return s;
}

function generic(c: any, company: string): string {
  const L = LAYOUTS.generic;
  const p = c.payload;
  const party = c.parties[0];
  let s = label(56, 46, company.toUpperCase(), 9, '#6b7280', 'start', 600);
  s += text(L['payload.title'], val(p.title), { size: 18, weight: 700 }) + text(L['payload.reference'], val(p.reference) ? `Référence : ${val(p.reference)}` : '', { color: '#4b5563' });
  if (party) {
    s += label(60, 144, 'Partie', 8) + text(L[`parties.${party.role}.name`], val(party.name), { weight: 600, size: 12 });
    s += text(L[`parties.${party.role}.siren`], party.siren?.value ? `SIREN ${party.siren.value}` : '', { size: 9 });
  }
  s += text(L['payload.effective_date'], val(p.effective_date) ? `Date d’effet : ${dmy(val(p.effective_date))}` : '');
  s += text(L['payload.end_date'], val(p.end_date) ? `Échéance : ${dmy(val(p.end_date))}` : '');
  s += `<line x1="56" x2="540" y1="240" y2="240" stroke="#e5e7eb"/>`;
  (p.body ?? []).forEach((b: string, i: number) => { s += label(60, 272 + i * 28, `${i + 1}. ${b}`, 11, '#1b1f24'); });
  for (let i = 0; i < 6; i++) s += `<rect x="60" y="${420 + i * 22}" width="${360 + ((i * 53) % 110)}" height="7" rx="3" fill="#eceef1"/>`;
  s += text(L.document_date, val(c.document_date) ? `Fait le ${dmy(val(c.document_date))}` : '', { color: '#4b5563' });
  s += text(L.due_date, val(c.due_date) ? `À payer avant le ${dmy(val(c.due_date))}` : '', { anchor: 'end', weight: 600 });
  s += `<path d="M380 700 c20 -30 40 10 60 -12 s30 20 50 -4" stroke="#1f4fd1" stroke-width="2" fill="none"/>` + label(380, 724, 'Signature', 8);
  return s;
}

/** An SVG data URL showing the document as it was received. */
export function renderPage(c: any, scanned: boolean, company: string): string {
  const kind = c.payload?.kind;
  const body = kind === 'invoice' ? invoice(c, company) : kind === 'receipt' ? receipt(c) : kind === 'statement' ? statement(c)
    : kind === 'payslip' ? payslip(c, company) : generic(c, company);
  const paper = scanned ? '#fbfaf6' : '#ffffff';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595 842" width="1190" height="1684" font-family="Inter, Helvetica, Arial, sans-serif">
<defs><filter id="sh"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-opacity=".18"/></filter></defs>
<rect width="595" height="842" fill="${paper}"/>${body}
<text x="297" y="826" font-size="7" fill="#9ca3af" text-anchor="middle">Document fictif — démonstration</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
