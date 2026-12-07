/**
 * API client shared by the mobile app and the web app. Plain fetch, no framework.
 * Each app calls configureApi() once with its base URL and token provider.
 */
import type { components } from './schema';

export type Schemas = components['schemas'];
export type DocumentSummary = Schemas['DocumentSummary'];
export type DocumentDetail = Schemas['DocumentDetail'];
export type DocumentPage = Schemas['DocumentPage'];
export type DocumentCreated = Schemas['DocumentCreated'];
export type CanonicalDocument = Schemas['CanonicalDocument'];
export type Journey = Schemas['Journey'];
export type FamilyOut = Schemas['FamilyOut'];
export type Check = Schemas['Check'];
export type BBox = Schemas['BBox'];
export type Me = Schemas['Me'];
export type FolderView = Schemas['FolderView'];
export type SmartFolder = Schemas['SmartFolder'];
export type PartyOut = Schemas['PartyOut'];
export type BulkResult = Schemas['BulkResult'];
export type PayrollImportResult = Schemas['PayrollImportResult'];
export type Axis = FolderView['axis'];

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

let baseUrl = 'http://localhost:8000';
let tokenProvider: () => Promise<string | null> = async () => null;
let onUnauthorized: () => void = () => {};

export function configureApi(opts: {
  baseUrl?: string;
  getToken: () => Promise<string | null>;
  onUnauthorized?: () => void;
}) {
  if (opts.baseUrl) baseUrl = opts.baseUrl.replace(/\/$/, '');
  tokenProvider = opts.getToken;
  onUnauthorized = opts.onUnauthorized ?? (() => {});
}

export function apiUrl(path: string) {
  return `${baseUrl}${path}`;
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await tokenProvider();
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  let res: Response;
  try {
    res = await fetch(apiUrl(path), { ...init, headers });
  } catch {
    throw new ApiError(0, 'Serveur injoignable. Vérifiez la connexion.');
  }
  if (res.status === 401) onUnauthorized();
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail ?? body.title ?? detail;
    } catch {
      // not JSON
    }
    throw new ApiError(res.status, detail);
  }
  return res;
}

export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await request(path, init);
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export async function apiText(path: string): Promise<string> {
  return (await request(path)).text();
}

export async function apiBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  return (await request(path, init)).blob();
}

function qs(params: Record<string, string | number | undefined | null | string[]>) {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((x) => out.append(k, x));
    else if (v !== undefined && v !== null && v !== '') out.set(k, String(v));
  }
  return out.toString();
}

export type ListParams = {
  status?: string;
  family?: string;
  q?: string;
  party_id?: string;
  date_from?: string;
  date_to?: string;
  limit?: number;
  offset?: number;
};

export const api = {
  me: () => apiJson<Me>('/v1/me'),
  families: () => apiJson<FamilyOut[]>('/v1/families'),
  list: (params: ListParams) => apiJson<DocumentPage>(`/v1/documents?${qs(params)}`),
  get: (id: string) => apiJson<DocumentDetail>(`/v1/documents/${id}`),
  journey: (id: string) => apiJson<Journey>(`/v1/documents/${id}/journey`),
  page: (id: string, n: number) => apiJson<{ page: number; url: string }>(`/v1/documents/${id}/pages/${n}`),
  create: (body: Schemas['DocumentCreate']) =>
    apiJson<DocumentCreated>('/v1/documents', { method: 'POST', body: JSON.stringify(body) }),
  submit: (id: string) => apiJson<DocumentSummary>(`/v1/documents/${id}/submit`, { method: 'POST' }),
  correct: (id: string, fields: Record<string, unknown>) =>
    apiJson<DocumentDetail>(`/v1/documents/${id}/fields`, { method: 'PATCH', body: JSON.stringify({ fields }) }),
  validate: (id: string) => apiJson<DocumentDetail>(`/v1/documents/${id}/validate`, { method: 'POST' }),
  validateMany: (ids: string[]) =>
    apiJson<BulkResult>('/v1/documents/validate', { method: 'POST', body: JSON.stringify({ ids }) }),
  reprocess: (id: string) => apiJson<DocumentSummary>(`/v1/documents/${id}/reprocess`, { method: 'POST' }),
  reclassify: (id: string, family: string) =>
    apiJson<DocumentSummary>(`/v1/documents/${id}/reclassify`, { method: 'POST', body: JSON.stringify({ family }) }),
  markDuplicate: (id: string, of: string) =>
    apiJson<DocumentSummary>(`/v1/documents/${id}/mark-duplicate`, { method: 'POST', body: JSON.stringify({ of }) }),
  exportJson: (id: string) => apiText(`/v1/documents/${id}/export.json`),
  exportCsv: (id: string, part: 'documents' | 'lines', dialect: 'fr' | 'rfc4180') =>
    apiText(`/v1/documents/${id}/export.csv?part=${part}&dialect=${dialect}`),
  exportZip: (ids: string[], dialect: 'fr' | 'rfc4180') =>
    apiBlob('/v1/exports', { method: 'POST', body: JSON.stringify({ ids, dialect }) }),
  folders: (axis: Axis, path: string[]) => apiJson<FolderView>(`/v1/folders?${qs({ axis, path })}`),
  smartFolders: () => apiJson<SmartFolder[]>('/v1/smart-folders'),
  smartFolder: (id: string) => apiJson<FolderView>(`/v1/smart-folders/${id}`),
  parties: (q?: string) => apiJson<PartyOut[]>(`/v1/parties?${qs({ q })}`),
  importPayroll: (form: FormData) => apiJson<PayrollImportResult>('/v1/imports/payroll', { method: 'POST', body: form }),
};
