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

export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8000').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

let tokenProvider: () => Promise<string | null> = async () => null;
let onUnauthorized: () => void = () => {};

export function configureApi(opts: { getToken: () => Promise<string | null>; onUnauthorized: () => void }) {
  tokenProvider = opts.getToken;
  onUnauthorized = opts.onUnauthorized;
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await tokenProvider();
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, 'Serveur injoignable. Vérifiez la connexion.');
  }
  if (res.status === 401) onUnauthorized();
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail ?? body.title ?? detail;
    } catch {}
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

export const api = {
  me: () => apiJson<Me>('/v1/me'),
  families: () => apiJson<FamilyOut[]>('/v1/families'),
  list: (params: { status?: string; family?: string; q?: string }) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => !!v) as [string, string][]);
    return apiJson<DocumentPage>(`/v1/documents?${qs}`);
  },
  get: (id: string) => apiJson<DocumentDetail>(`/v1/documents/${id}`),
  journey: (id: string) => apiJson<Journey>(`/v1/documents/${id}/journey`),
  page: (id: string, n: number) => apiJson<{ page: number; url: string }>(`/v1/documents/${id}/pages/${n}`),
  create: (body: Schemas['DocumentCreate']) =>
    apiJson<DocumentCreated>('/v1/documents', { method: 'POST', body: JSON.stringify(body) }),
  submit: (id: string) => apiJson<DocumentSummary>(`/v1/documents/${id}/submit`, { method: 'POST' }),
  correct: (id: string, fields: Record<string, unknown>) =>
    apiJson<DocumentDetail>(`/v1/documents/${id}/fields`, { method: 'PATCH', body: JSON.stringify({ fields }) }),
  validate: (id: string) => apiJson<DocumentDetail>(`/v1/documents/${id}/validate`, { method: 'POST' }),
  reprocess: (id: string) => apiJson<DocumentSummary>(`/v1/documents/${id}/reprocess`, { method: 'POST' }),
  exportJson: (id: string) => apiText(`/v1/documents/${id}/export.json`),
  exportCsv: (id: string, part: 'documents' | 'lines', dialect: 'fr' | 'rfc4180') =>
    apiText(`/v1/documents/${id}/export.csv?part=${part}&dialect=${dialect}`),
};
