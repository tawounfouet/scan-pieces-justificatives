/**
 * A fake API that answers in the browser, for the demo build only. It implements the same
 * routes and rules as the backend (visibility by role, validation before distribution,
 * corrections, folders), on fictitious data kept in memory: a reload starts over.
 */
import {
  ago, buildCanon, COMPANY, type Doc, FAMILIES, iso, newId, ROLE_SENS, seedDocs, type Spec, TARGET_LABELS, totalsCheck, TYPE_LABELS,
} from './model';
import { renderPage } from './render';

export const DEMO_BASE = 'https://demo.api';

type User = { id: string; name: string; roles: string[] };
const docs: Doc[] = seedDocs();
const originals = new Map<string, any>(docs.map((d) => [d.id, structuredClone(d.canon)]));
const blobs = new Map<string, { url: string; type: string }>();
const pendingFamily = new Map<string, string>();

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const nowIso = () => new Date().toISOString();
const val = (f: any) => f?.value ?? null;
const sens = (d: Doc) => FAMILIES[d.family].sensitivity;
const canSee = (u: User, d: Doc) => d.owner === u.id || ROLE_SENS[sens(d)].some((r) => u.roles.includes(r));
const canEdit = (u: User, d: Doc) => (sens(d) === 'highly_sensitive' ? u.roles.includes('HR') : d.owner === u.id || u.roles.some((r) => ['Reviewer', 'Legal', 'Treasury'].includes(r)));

function userOf(req: Request): User {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
  const [, id, roles, name] = token.split(':');
  if (!id) throw new HttpError(401, 'Non authentifié');
  return { id, name: name ? decodeURIComponent(name) : id, roles: [...(roles ?? '').split(',').filter(Boolean), 'Scanner'] };
}

function find(u: User, id: string, edit = false): Doc {
  const d = docs.find((x) => x.id === id);
  if (!d || !canSee(u, d)) throw new HttpError(404, 'Pièce introuvable');
  if (edit && !canEdit(u, d)) throw new HttpError(403, 'Vous ne pouvez pas modifier cette pièce');
  return d;
}

function shortDay(v: string | null) {
  if (!v) return '';
  return new Date(`${v.slice(0, 10)}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

function title(d: Doc): string {
  const c = d.canon;
  if (!c) return d.filename;
  if (c.payload?.kind === 'payslip') return `Bulletin ${val(c.payload.employee_ref)} · ${val(c.payload.period)}`;
  if (c.payload?.kind === 'generic') return val(c.payload.title) ?? d.filename;
  if (c.payload?.kind === 'statement') return `Relevé ${val(c.parties[0]?.name) ?? ''}`.trim();
  return val(c.parties[0]?.name) ?? d.filename;
}

function amountOf(d: Doc): string | null {
  const c = d.canon;
  if (!c) return null;
  if (c.payload?.kind === 'payslip') return val(c.payload.net_before_tax);
  return val(c.totals?.gross);
}

function summary(d: Doc) {
  const fam = FAMILIES[d.family];
  const c = d.canon;
  const parts = c ? [fam.label, TYPE_LABELS[d.document_type] ?? d.document_type, shortDay(val(c.document_date))] : [d.status === 'processing' ? 'Extraction en cours' : 'Envoyée'];
  if (c?.payload?.kind === 'generic' && c.parties[0]) parts.splice(2, 0, val(c.parties[0].name));
  return {
    id: d.id, status: d.status, family: c ? d.family : null, family_label: c ? fam.label : null, document_type: c ? d.document_type : null,
    channel: d.channel, sensitivity: fam.sensitivity, restricted: ['restricted', 'highly_sensitive'].includes(fam.sensitivity),
    title: title(d), subtitle: parts.filter(Boolean).join(' · '), amount: amountOf(d), page_count: d.page_count, version: d.version,
    created_at: d.created_at, duplicate_of: d.duplicate_of,
  };
}

const detail = (d: Doc) => ({ ...summary(d), error: null, result: d.canon ? { ...d.canon, status: d.status, version: d.version } : null });

function visible(u: User) {
  return docs.filter((d) => canSee(u, d) && d.status !== 'draft');
}

function sortNewest(list: Doc[]) {
  return [...list].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function docDate(d: Doc) {
  return (val(d.canon?.document_date) ?? d.created_at).slice(0, 10);
}

function partyKey(d: Doc): { id: string; name: string } | null {
  if (d.family === 'payroll') return null; // employees are never exposed as folders
  const p = d.canon?.parties?.[0];
  const name = val(p?.name);
  if (!name) return null;
  return { id: name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), name };
}

function addHistory(d: Doc, label: string, actor: string) {
  d.history.push({ at: nowIso(), label, actor });
}

function distribute(d: Doc, label: string, actor: string) {
  d.status = 'ready';
  d.distributed_at = nowIso();
  addHistory(d, label, actor);
}

/* ---------- Pipeline simulation ---------- */

const SUPPLIERS = [
  { name: 'Bureau Vallée Lyon', siren: '434812345', vat: 'FR22434812345' },
  { name: 'Lyreco France', siren: '542013208', vat: 'FR75542013208' },
  { name: 'Manutan', siren: '662044338', vat: 'FR56662044338' },
];

function guessFamily(filename: string, hint: string): string {
  if (hint !== 'auto') return hint;
  const n = filename.toLowerCase();
  if (/contrat|bail|avenant/.test(n)) return 'contract';
  if (/kbis|statuts|pv|proces/.test(n)) return 'legal';
  if (/releve|relevé|bank|banque/.test(n)) return 'bank';
  if (/ticket|resto|taxi|hotel|hôtel|frais|uber|sncf/.test(n)) return 'expense';
  if (/vigilance|urssaf|carte.?grise|immat|cfe|impot/.test(n)) return 'admin';
  if (/bulletin|paie|salaire/.test(n)) return 'payroll';
  if (/vente|client/.test(n)) return 'sale';
  return /\.(jpe?g|png)$/.test(n) ? 'expense' : 'purchase';
}

function simulatedSpec(d: Doc, family: string): Spec {
  const r = (seed: number) => ((d.id.charCodeAt(d.id.length - 1) * 7919 + seed * 104729) % 1000) / 1000;
  const s = SUPPLIERS[Math.floor(r(1) * SUPPLIERS.length)];
  const lowConf = { 'totals.vat_total': 0.68, document_date: 0.74 };
  const base = { status: 'needs_review' as const, days: 0, channel: d.channel, owner: d.owner, date: ago(Math.floor(r(2) * 10) + 1) };
  if (family === 'expense')
    return { ...base, family, type: 'receipt', category: 'Repas', party: { role: 'merchant', name: ['Le Bistrot des Halles', 'Café de la Gare', 'Pizzeria Napoli'][Math.floor(r(3) * 3)] },
      lines: [['Formule déjeuner', 2, 16 + Math.round(r(4) * 8), 10], ['Boissons', 2, 3.2, 10]], conf: lowConf };
  if (family === 'purchase' || family === 'sale')
    return { ...base, family, type: 'invoice', number: `F-2026-${1300 + Math.floor(r(5) * 600)}`, due: iso(new Date(Date.now() + 30 * 86_400_000)),
      party: { role: family === 'sale' ? 'customer' : 'supplier', ...s }, lines: [['Fournitures de bureau', 12, 8.9 + Math.round(r(6) * 10), 20], ['Livraison', 1, 15, 20]], conf: lowConf };
  if (family === 'bank')
    return { ...base, family, type: 'bank_statement', number: 'Relevé n° 12', party: { role: 'bank', name: 'Crédit Lyonnais' },
      statement: { bank: 'LCL', iban: 'FR7630002005500000157845Z02', start: ago(30), end: ago(1), opening: 12500, ops: [[ago(20), 'VIR Client', 3200], [ago(10), 'PRLV Loyer', -2900]] } };
  if (family === 'payroll')
    return { ...base, family, type: 'payslip', payslip: { ref: 'M0XX', period: ago(5).slice(0, 7), gross: 2900, contrib: 630, net: 2270, taxable: 2320 }, conf: { 'payload.employee_ref': 0.52 } };
  const titles: Record<string, string> = { contract: 'Contrat de prestation de services', legal: 'Statuts mis à jour', admin: 'Attestation fiscale', other: 'Document' };
  return { ...base, family, type: FAMILIES[family].types[0], party: { role: 'other', name: s.name, siren: s.siren },
    generic: { title: titles[family] ?? 'Document', reference: `REF-${Math.floor(r(7) * 9000) + 1000}`, effective: ago(3),
      body: ['Contenu simulé : en démonstration, les familles hors MVP sont extraites par un modèle fictif.'] }, conf: { 'payload.reference': 0.6 } };
}

function runPipeline(d: Doc, family: string) {
  d.status = 'processing';
  setTimeout(() => {
    const spec = simulatedSpec(d, family);
    // A file named like an electronic invoice is read from its embedded XML: no review needed.
    const facturx = /factur-?x/i.test(d.filename) && (family === 'purchase' || family === 'sale');
    if (facturx) Object.assign(spec, { extractor: 'facturx', status: 'ready', conf: {} });
    d.family = family;
    d.document_type = spec.type;
    d.canon = buildCanon(d, spec);
    if (d.image) strip(d.canon); // a real photo: the fictitious zones would not match it
    originals.set(d.id, structuredClone(d.canon));
    // File-level duplicate: same file name and size already received.
    const twin = docs.find((x) => x !== d && x.filename === d.filename && x.sha === d.sha && x.status !== 'duplicate' && x.canon);
    if (twin) {
      d.status = 'duplicate';
      d.duplicate_of = twin.id;
      addHistory(d, 'Doublon détecté (même fichier)', 'system');
      return;
    }
    if (facturx) {
      distribute(d, 'Distribuée (Factur-X, sans revue)', 'system');
      return;
    }
    d.status = 'needs_review';
    addHistory(d, 'Données extraites', 'system');
  }, 1600 + Math.random() * 1200);
}

function strip(c: any) {
  const walk = (o: any) => {
    if (!o || typeof o !== 'object') return;
    if ('bbox' in o) o.bbox = null;
    Object.values(o).forEach(walk);
  };
  walk(c);
}

/* ---------- Corrections ---------- */

function setPath(d: Doc, path: string, value: any) {
  const c = d.canon;
  const parts = path.split('.');
  let target: any;
  if (parts[0] === 'parties') target = c.parties.find((p: any) => p.role === parts[1])?.[parts[2]];
  else if (parts[0] === 'totals') target = c.totals?.[parts[1]];
  else if (parts[0] === 'payload') target = c.payload?.[parts[1]];
  else target = c[parts[0]];
  if (!target || typeof target !== 'object') throw new HttpError(422, `Champ inconnu : ${path}`);
  target.value = value;
  target.confidence = 1;
  target.source = 'user';
}

/* ---------- Folders ---------- */

const MONTH = (ym: string) => new Date(`${ym}-15T12:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }).replace(/^./, (x) => x.toUpperCase());
const GROUPS: Record<string, { label: string; match: (d: Doc) => boolean }> = {
  contracts: { label: 'Contrats', match: (d) => d.family === 'contract' },
  legal: { label: 'Juridique et attestations', match: (d) => d.family === 'legal' || d.family === 'admin' },
  invoices: { label: 'Factures', match: (d) => d.family === 'purchase' || d.family === 'sale' },
  expenses: { label: 'Notes de frais', match: (d) => d.family === 'expense' },
};

function count<T>(items: T[], key: (t: T) => string | null) {
  const m = new Map<string, number>();
  for (const i of items) {
    const k = key(i);
    if (k) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m].sort((a, b) => b[1] - a[1]);
}

function hiddenFamilies(u: User) {
  return Object.entries(FAMILIES).filter(([, f]) => f.sensitivity === 'highly_sensitive' && !ROLE_SENS[f.sensitivity].some((r) => u.roles.includes(r))).map(([, f]) => f.label);
}

function folders(u: User, axis: string, path: string[]) {
  const items = visible(u).filter((d) => d.canon);
  const crumbs: { id: string; label: string }[] = [];
  let sub: { id: string; label: string; count: number; meta: string | null }[] = [];
  let selected: Doc[] = [];
  const parties = new Map(items.map((d) => partyKey(d)).filter(Boolean).map((p) => [p!.id, p!.name]));
  if (axis === 'domain') {
    if (!path.length) sub = count(items, (d) => d.family).map(([f, n]) => ({ id: f, label: FAMILIES[f].label, count: n, meta: null }));
    else {
      crumbs.push({ id: path[0], label: FAMILIES[path[0]]?.label ?? path[0] });
      selected = items.filter((d) => d.family === path[0]);
      if (path.length === 1) {
        sub = path[0] === 'payroll'
          ? count(selected, (d) => docDate(d).slice(0, 7)).map(([m, n]) => ({ id: `m:${m}`, label: MONTH(m), count: n, meta: null }))
          : count(selected, (d) => partyKey(d)?.id ?? '_none').map(([p, n]) => ({ id: p, label: p === '_none' ? 'Sans tiers' : parties.get(p) ?? p, count: n, meta: null }));
        selected = [];
      } else {
        const k = path[1];
        crumbs.push({ id: k, label: k.startsWith('m:') ? MONTH(k.slice(2)) : k === '_none' ? 'Sans tiers' : parties.get(k) ?? k });
        selected = selected.filter((d) => (k.startsWith('m:') ? docDate(d).startsWith(k.slice(2)) : (partyKey(d)?.id ?? '_none') === k));
        if (path.length === 2 && !k.startsWith('m:')) {
          sub = count(selected, (d) => docDate(d).slice(0, 4)).map(([y, n]) => ({ id: y, label: y, count: n, meta: null }));
          if (sub.length > 1) selected = [];
          else sub = [];
        } else if (path.length >= 3) {
          crumbs.push({ id: path[2], label: path[2] });
          selected = selected.filter((d) => docDate(d).startsWith(path[2]));
        }
      }
    }
  } else if (axis === 'party') {
    if (!path.length) sub = count(items, (d) => partyKey(d)?.id ?? null).map(([p, n]) => ({ id: p, label: parties.get(p) ?? p, count: n, meta: null }));
    else {
      const name = parties.get(path[0]) ?? path[0];
      crumbs.push({ id: path[0], label: name });
      const mine = items.filter((d) => partyKey(d)?.id === path[0]);
      const payments = items.filter((d) => d.family === 'bank' && (d.canon.payload.operations ?? []).some((o: any) => o.label.toLowerCase().includes(name.toLowerCase())));
      const groups = Object.entries(GROUPS).map(([id, g]) => ({ id, label: g.label, docs: mine.filter(g.match) }));
      groups.push({ id: 'payments', label: 'Paiements (relevés)', docs: payments });
      if (path.length === 1) sub = groups.filter((g) => g.docs.length).map((g) => ({ id: g.id, label: g.label, count: g.docs.length, meta: null }));
      else {
        const g = groups.find((x) => x.id === path[1]);
        crumbs.push({ id: path[1], label: g?.label ?? path[1] });
        selected = g?.docs ?? [];
      }
    }
  } else {
    if (!path.length) sub = count(items, (d) => docDate(d).slice(0, 7)).sort((a, b) => b[0].localeCompare(a[0])).map(([m, n]) => ({ id: m, label: MONTH(m), count: n, meta: null }));
    else {
      crumbs.push({ id: path[0], label: MONTH(path[0]) });
      selected = items.filter((d) => docDate(d).startsWith(path[0]));
      if (path.length === 1) {
        sub = count(selected, (d) => d.family).map(([f, n]) => ({ id: f, label: FAMILIES[f].label, count: n, meta: null }));
        selected = [];
      } else {
        crumbs.push({ id: path[1], label: FAMILIES[path[1]]?.label ?? path[1] });
        selected = selected.filter((d) => d.family === path[1]);
      }
    }
  }
  return { axis, path: crumbs, folders: sub, documents: sortNewest(selected).map(summary), total: selected.length,
    hidden: axis === 'domain' && !path.length ? hiddenFamilies(u) : [] };
}

function endDate(d: Doc): string | null {
  const p = d.canon?.payload;
  if (val(p?.end_date)) return val(p.end_date);
  return null;
}

function smart(u: User) {
  const items = visible(u).filter((d) => d.canon || d.status === 'duplicate');
  const today = iso(new Date());
  const horizon = iso(new Date(Date.now() + 60 * 86_400_000));
  const minus90 = (v: string) => iso(new Date(Date.parse(`${v}T12:00:00`) - 90 * 86_400_000));
  return {
    to_validate: { label: 'À valider', docs: items.filter((d) => d.status === 'needs_review') },
    expiring: { label: 'Attestations qui expirent', docs: items.filter((d) => ['admin', 'legal'].includes(d.family) && (endDate(d) ?? '') >= today && (endDate(d) ?? '9') <= horizon) },
    notice_soon: { label: 'Contrats à préavis proche', docs: items.filter((d) => d.family === 'contract' && endDate(d) && minus90(endDate(d)!) >= today && minus90(endDate(d)!) <= horizon) },
    duplicates: { label: 'Doublons écartés', docs: items.filter((d) => d.status === 'duplicate') },
  };
}

/* ---------- Exports ---------- */

function csv(rows: (string | number | null)[][], dialect: string) {
  const sep = dialect === 'fr' ? ';' : ',';
  const cell = (v: string | number | null) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (dialect === 'fr' && /^-?\d+\.\d+$/.test(s)) s = s.replace('.', ',');
    return /[";,\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `${dialect === 'fr' ? '\ufeff' : ''}${rows.map((r) => r.map(cell).join(sep)).join('\r\n')}\r\n`;
}

function documentsCsv(d: Doc, dialect: string) {
  const c = d.canon;
  const p = c.parties[0];
  return csv([
    ['document_id', 'version', 'famille', 'type', 'statut', 'tiers', 'siren', 'numero', 'date', 'echeance', 'devise', 'montant_ht', 'tva', 'montant_ttc'],
    [d.id, d.version, d.family, d.document_type, d.status, val(p?.name), val(p?.siren), val(c.document_number), val(c.document_date), val(c.due_date), c.currency,
      val(c.totals?.net), val(c.totals?.vat_total), val(c.totals?.gross) ?? val(c.payload?.net_before_tax)],
  ], dialect);
}

function linesCsv(d: Doc, dialect: string) {
  const p = d.canon.payload;
  if (p.kind === 'statement')
    return csv([['document_id', 'date', 'libelle', 'montant'], ...(p.operations ?? []).map((o: any) => [d.id, o.date, o.label, o.amount])], dialect);
  return csv([['document_id', 'ligne', 'libelle', 'quantite', 'prix_unitaire_ht', 'taux_tva', 'montant_ht'],
    ...(p.lines ?? []).map((l: any, i: number) => [d.id, i + 1, l.description, l.quantity, l.unit_price, l.vat_rate, l.amount])], dialect);
}

/* ---------- Router ---------- */

async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const m = (re: RegExp) => path.match(re);
  const method = req.method;
  let r: RegExpMatchArray | null;

  if ((r = m(/^\/_blobs\/(.+)$/))) {
    if (method === 'PUT') {
      const b = await req.blob();
      blobs.set(r[1], { url: URL.createObjectURL(b), type: b.type || req.headers.get('Content-Type') || '' });
      const d = docs.find((x) => x.id === r![1]);
      if (d) d.sha = `${b.size}`;
      return new Response(null, { status: 201 });
    }
    throw new HttpError(404, 'Fichier introuvable');
  }

  const u = userOf(req);
  const body = async () => (method === 'GET' ? null : req.headers.get('Content-Type')?.includes('json') ? JSON.parse(await req.text()) : null);

  if (path === '/v1/me') return json({ id: u.id, name: u.name, roles: u.roles });
  if (path === '/v1/families')
    return json(Object.entries(FAMILIES).map(([id, f]) => ({ id, label: f.label, sensitivity: f.sensitivity, phase: f.phase, real_extraction: f.real,
      accessible: ROLE_SENS[f.sensitivity].some((x) => u.roles.includes(x)), document_types: f.types, targets: f.targets })));

  if (path === '/v1/documents' && method === 'GET') {
    const q = url.searchParams;
    let list = visible(u);
    if (q.get('status')) list = list.filter((d) => d.status === q.get('status'));
    if (q.get('family')) {
      const fams = q.get('family')!.split(',');
      list = list.filter((d) => d.canon && fams.includes(d.family));
    }
    if (q.get('q')) {
      const needle = q.get('q')!.toLowerCase();
      list = list.filter((d) => [title(d), d.filename, val(d.canon?.document_number), summary(d).subtitle].join(' ').toLowerCase().includes(needle));
    }
    if (q.get('party_id')) list = list.filter((d) => partyKey(d)?.id === q.get('party_id'));
    if (q.get('date_from')) list = list.filter((d) => docDate(d) >= q.get('date_from')!);
    if (q.get('date_to')) list = list.filter((d) => docDate(d) <= q.get('date_to')!);
    const total = list.length;
    const offset = Number(q.get('offset') ?? 0);
    const limit = Number(q.get('limit') ?? 50);
    return json({ items: sortNewest(list).slice(offset, offset + limit).map(summary), total });
  }

  if (path === '/v1/documents' && method === 'POST') {
    const b = await body();
    const id = newId();
    const d: Doc = { id, owner: u.id, family: b.family_hint === 'auto' ? 'other' : b.family_hint, document_type: 'unknown', status: 'draft', channel: b.channel,
      created_at: nowIso(), version: 1, page_count: 1, duplicate_of: null, filename: b.filename ?? 'document', canon: null, history: [] };
    pendingFamily.set(id, guessFamily(d.filename, b.family_hint ?? 'auto'));
    addHistory(d, 'Créée', u.id);
    docs.push(d);
    return json({ document_id: id, uploads: [{ page: 1, url: `${DEMO_BASE}/_blobs/${id}`, method: 'PUT', headers: { 'Content-Type': b.content_type },
      expires_at: new Date(Date.now() + 900_000).toISOString() }] }, 201);
  }

  if (path === '/v1/documents/validate' && method === 'POST') {
    const b = await body();
    const items = b.ids.map((id: string) => {
      try {
        validate(u, find(u, id, true));
        return { id, ok: true, detail: null };
      } catch (e) {
        return { id, ok: false, detail: (e as Error).message };
      }
    });
    return json({ validated: items.filter((i: any) => i.ok).length, items });
  }

  if ((r = m(/^\/v1\/documents\/([^/]+)(\/.*)?$/))) {
    const [, id, rest = ''] = r;
    if (rest === '/submit') {
      const d = find(u, id, true);
      d.status = 'uploaded';
      if (blobs.get(id)?.type.startsWith('image/')) d.image = blobs.get(id)!.url;
      addHistory(d, 'Envoyée', u.id);
      runPipeline(d, pendingFamily.get(id) ?? 'purchase');
      return json(summary(d), 202);
    }
    if (rest === '' && method === 'GET') return json(detail(find(u, id)));
    if (rest === '' && method === 'DELETE') {
      const d = find(u, id, true);
      docs.splice(docs.indexOf(d), 1);
      return new Response(null, { status: 204 });
    }
    if ((r = rest.match(/^\/pages\/(\d+)$/))) {
      const d = find(u, id);
      const url = d.image ?? renderPage(originals.get(d.id) ?? d.canon ?? { payload: { kind: 'generic', title: { value: d.filename }, body: [] }, parties: [] },
        d.channel === 'mobile_scan', COMPANY);
      return json({ page: Number(r[1]), url });
    }
    if (rest === '/fields' && method === 'PATCH') {
      const d = find(u, id, true);
      if (!d.canon) throw new HttpError(409, 'Extraction en cours');
      const b = await body();
      const wasReady = d.status === 'ready';
      for (const [k, v] of Object.entries(b.fields)) setPath(d, k, v);
      if (d.canon.totals) d.canon.checks = d.canon.checks.map((c: any) => (c.rule === 'totals' ? totalsCheck(d.canon.totals) : c));
      addHistory(d, `Corrigée (${Object.keys(b.fields).length} champ${Object.keys(b.fields).length > 1 ? 's' : ''})`, u.id);
      if (wasReady) {
        d.version += 1;
        distribute(d, `Version ${d.version} rediffusée`, 'system');
      }
      return json(detail(d));
    }
    if (rest === '/validate') {
      const d = find(u, id, true);
      validate(u, d);
      return json(detail(d));
    }
    if (rest === '/reclassify') {
      const d = find(u, id, true);
      const b = await body();
      if (d.status === 'ready') throw new HttpError(409, 'Pièce déjà distribuée : la famille ne peut plus changer');
      if (b.family === 'payroll' && !u.roles.includes('HR')) throw new HttpError(403, 'Seuls les RH peuvent classer une pièce en paie');
      addHistory(d, `Famille changée (${FAMILIES[d.family].label} → ${FAMILIES[b.family].label})`, u.id);
      d.status = 'uploaded';
      runPipeline(d, b.family);
      return json(summary(d));
    }
    if (rest === '/mark-duplicate') {
      const d = find(u, id, true);
      const b = await body();
      const original = find(u, b.of);
      if (d.status === 'ready') throw new HttpError(409, 'Pièce déjà distribuée');
      d.status = 'duplicate';
      d.duplicate_of = original.id;
      addHistory(d, 'Marquée comme doublon', u.id);
      return json(summary(d));
    }
    if (rest === '/reprocess') {
      if (!u.roles.includes('Tech')) throw new HttpError(403, 'Réservé au profil technique');
      const d = find(u, id);
      addHistory(d, 'Traitement relancé', u.id);
      const keep = d.canon;
      d.status = 'processing';
      setTimeout(() => {
        d.canon = keep;
        d.status = 'needs_review';
        addHistory(d, 'Données extraites', 'system');
      }, 1500);
      return json(summary(d), 202);
    }
    if (rest === '/journey') {
      const d = find(u, id);
      const fam = FAMILIES[d.family];
      const deliveries = Object.keys(TARGET_LABELS).map((t) => {
        const base = { target: t, label: TARGET_LABELS[t], external_ref: null as string | null, version: null as number | null, updated_at: null as string | null };
        if (!fam.targets[t]) return { ...base, status: 'not_applicable', detail: `Non concerné (${fam.label.toLowerCase()})` };
        if (d.status === 'duplicate') return { ...base, status: 'not_applicable', detail: 'Doublon écarté' };
        if (d.status !== 'ready') return { ...base, status: 'waiting_validation', detail: `${fam.targets[t]} · envoi après validation` };
        const ref = { erp: `Écriture 2026-${d.id.slice(-4).toUpperCase()}`, hris: 'Bulletin déposé', dms: `Original scellé · empreinte ${String(d.canon?.source?.sha256 ?? '').slice(0, 6)}…`,
          legal_tool: 'Fiche tiers mise à jour', data_platform: 'Tables canoniques à jour' }[t]!;
        return { ...base, status: 'delivered', detail: ref, version: d.version, updated_at: d.distributed_at ?? null };
      });
      return json({ document_id: d.id, version: d.version, channel: d.channel, pages: d.page_count, family: d.family, sensitivity: fam.sensitivity,
        retention_until: d.canon?.governance?.retention_until ?? null, duplicate_of: d.duplicate_of, deliveries, history: d.history });
    }
    if (rest === '/export.json') {
      const d = find(u, id);
      addHistory(d, 'Exportée (JSON)', u.id);
      return new Response(JSON.stringify(detail(d).result), { headers: { 'Content-Type': 'application/json' } });
    }
    if (rest === '/export.csv') {
      const d = find(u, id);
      if (!d.canon) throw new HttpError(409, 'Extraction en cours');
      const dialect = url.searchParams.get('dialect') ?? 'fr';
      return new Response(url.searchParams.get('part') === 'lines' ? linesCsv(d, dialect) : documentsCsv(d, dialect), { headers: { 'Content-Type': 'text/csv' } });
    }
  }

  if (path === '/v1/exports' && method === 'POST') {
    const b = await body();
    const chosen = b.ids.map((id: string) => find(u, id)).filter((d: Doc) => d.canon);
    return new Response(new Blob([chosen.map((d: Doc) => documentsCsv(d, b.dialect)).join('')], { type: 'application/zip' }));
  }

  if (path === '/v1/imports/payroll' && method === 'POST') {
    if (!u.roles.includes('HR')) throw new HttpError(403, 'Réservé aux RH');
    const form = await req.formData();
    const exportFile = form.get('export') as File;
    const pdfs = new Map((form.getAll('files') as File[]).map((f) => [f.name.replace(/\.pdf$/i, ''), f]));
    const lines = (await exportFile.text()).replace(/^\ufeff/, '').split(/\r?\n/).filter(Boolean);
    const head = lines[0].split(';').map((h) => h.trim());
    const rows: any[] = [];
    let created = 0;
    for (const line of lines.slice(1)) {
      const rec = Object.fromEntries(line.split(';').map((v, i) => [head[i], v.trim()]));
      const ref = rec.matricule;
      const period = rec.periode;
      const file = pdfs.get(`${ref}_${period}`);
      if (!file) {
        rows.push({ employee_ref: ref, period, document_id: null, status: 'missing_pdf', detail: 'Bulletin PDF absent du lot' });
        continue;
      }
      const num = (v: string) => Number(String(v ?? '0').replace(/\s/g, '').replace(',', '.'));
      const d: Doc = { id: newId(), owner: u.id, family: 'payroll', document_type: 'payslip', status: 'needs_review', channel: 'batch_import',
        created_at: nowIso(), version: 1, page_count: 1, duplicate_of: null, filename: file.name, canon: null, history: [] };
      d.canon = buildCanon(d, { family: 'payroll', type: 'payslip', status: 'needs_review', days: 0, channel: 'batch_import', extractor: 'payroll-export', date: `${period}-28`,
        payslip: { ref, period, gross: num(rec.brut), contrib: num(rec.cotisations), net: num(rec.net), taxable: num(rec.net_imposable) } });
      const again = docs.some((x) => x.family === 'payroll' && val(x.canon?.payload?.employee_ref) === ref && val(x.canon?.payload?.period) === period);
      if (again) d.canon.checks.push({ rule: 'duplicate', status: 'warn', detail: 'Bulletin déjà reçu pour ce salarié et cette période', fields: [] });
      originals.set(d.id, structuredClone(d.canon));
      d.history.push({ at: d.created_at, label: 'Créée (import de paie)', actor: u.id }, { at: d.created_at, label: 'Données lues dans l’export', actor: 'system' });
      docs.push(d);
      created += 1;
      rows.push({ employee_ref: ref, period, document_id: d.id, status: d.status, detail: again ? 'Bulletin déjà reçu pour ce salarié et cette période' : null });
    }
    return json({ created, rows });
  }

  if (path === '/v1/folders') return json(folders(u, url.searchParams.get('axis') ?? 'domain', url.searchParams.getAll('path')));
  if (path === '/v1/smart-folders') return json(Object.entries(smart(u)).map(([id, g]) => ({ id, label: g.label, count: g.docs.length })));
  if ((r = m(/^\/v1\/smart-folders\/(.+)$/))) {
    const g = (smart(u) as any)[r[1]];
    if (!g) throw new HttpError(404, 'Dossier introuvable');
    return json({ axis: 'domain', path: [{ id: r[1], label: g.label }], folders: [], documents: sortNewest(g.docs).map(summary), total: g.docs.length, hidden: [] });
  }
  if (path === '/v1/parties') {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const items = visible(u).filter((d) => d.canon);
    return json(count(items, (d) => partyKey(d)?.id ?? null).map(([id, n]) => {
      const d = items.find((x) => partyKey(x)?.id === id)!;
      const p = d.canon.parties[0];
      return { id, kind: p.role, name: val(p.name), identifier: val(p.siren) ?? '', count: n };
    }).filter((p) => !q || p.name.toLowerCase().includes(q)));
  }
  throw new HttpError(404, `Route inconnue : ${method} ${path}`);
}

function validate(u: User, d: Doc) {
  if (!['needs_review', 'ready'].includes(d.status)) throw new HttpError(409, 'Cette pièce ne peut pas être validée dans son état actuel');
  const blocking = (d.canon?.checks ?? []).filter((c: any) => c.status === 'fail');
  if (blocking.length) throw new HttpError(409, `Contrôles en échec : ${blocking.map((c: any) => c.detail).join(' ; ')}`);
  if (d.status !== 'ready') distribute(d, 'Validée et distribuée', u.id);
}

/** Route every request to DEMO_BASE through the fake API; other requests are untouched. */
export function installDemoApi() {
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (!req.url.startsWith(DEMO_BASE)) return real(input, init);
    await new Promise((r) => setTimeout(r, 120 + Math.random() * 180)); // feel of a network round trip
    try {
      return await handle(req);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      return json({ type: 'about:blank', title: 'Erreur', status, detail: (e as Error).message }, status);
    }
  };
}
