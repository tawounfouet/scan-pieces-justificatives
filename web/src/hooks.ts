import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api, type Axis, type ListParams } from '@core/client';
import { IN_FLIGHT } from '@core/labels';

/** Poll every 2 s while a document is still in the pipeline. */
const poll = (status?: string) => (status && IN_FLIGHT.has(status) ? 2000 : false);

export const useFamilies = () => useQuery({ queryKey: ['families'], queryFn: api.families, staleTime: 3_600_000 });

export const useDocuments = (params: ListParams) =>
  useQuery({
    queryKey: ['documents', params],
    queryFn: () => api.list(params),
    refetchInterval: (q) => (q.state.data?.items.some((d) => IN_FLIGHT.has(d.status)) ? 3000 : false),
  });

export const useReviewCount = () =>
  useQuery({ queryKey: ['documents', 'count', 'needs_review'], queryFn: () => api.list({ status: 'needs_review', limit: 1 }), refetchInterval: 30_000 });

export const useDocument = (id: string | undefined) =>
  useQuery({
    queryKey: ['document', id],
    queryFn: () => api.get(id!),
    enabled: !!id,
    refetchInterval: (q) => poll(q.state.data?.status),
  });

export const usePage = (id: string | undefined, n: number, version: number | undefined) =>
  useQuery({
    queryKey: ['page', id, n, version],
    queryFn: () => api.page(id!, n),
    enabled: !!id && version !== undefined,
    staleTime: 10 * 60_000, // signed URLs last longer than this
  });

export const useJourney = (id: string | undefined) =>
  useQuery({ queryKey: ['journey', id], queryFn: () => api.journey(id!), enabled: !!id });

export const useFolders = (axis: Axis, path: string[], enabled = true) =>
  useQuery({ queryKey: ['folders', axis, path], queryFn: () => api.folders(axis, path), enabled });

export const useSmartFolders = () => useQuery({ queryKey: ['smart-folders'], queryFn: api.smartFolders });

export const useSmartFolder = (id: string | null) =>
  useQuery({ queryKey: ['smart-folder', id], queryFn: () => api.smartFolder(id!), enabled: !!id });

/** Invalidate everything that shows document state after a mutation. */
export function useRefreshAll() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      ['documents', 'document', 'journey', 'folders', 'smart-folders', 'smart-folder'].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    );
}

export function useDocumentActions(id: string | undefined) {
  const refresh = useRefreshAll();
  const opts = { onSuccess: () => refresh() };
  return {
    correct: useMutation({ mutationFn: (fields: Record<string, unknown>) => api.correct(id!, fields), ...opts }),
    validate: useMutation({ mutationFn: () => api.validate(id!), ...opts }),
    reclassify: useMutation({ mutationFn: (family: string) => api.reclassify(id!, family), ...opts }),
    markDuplicate: useMutation({ mutationFn: (of: string) => api.markDuplicate(id!, of), ...opts }),
    reprocess: useMutation({ mutationFn: () => api.reprocess(id!), ...opts }),
  };
}
