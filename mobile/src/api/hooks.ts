import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { listPending, type PendingItem, subscribe } from '@/offline/queue';

import { api } from './client';

const IN_FLIGHT = new Set(['uploaded', 'processing']);

export function useDocuments(params: { status?: string; family?: string; q?: string }) {
  return useQuery({
    queryKey: ['documents', params],
    queryFn: () => api.list(params),
    // Keep polling while something is being processed.
    refetchInterval: (q) => (q.state.data?.items.some((d) => IN_FLIGHT.has(d.status)) ? 3000 : false),
  });
}

export function useDocument(id: string | undefined) {
  return useQuery({
    queryKey: ['document', id],
    queryFn: () => api.get(id!),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data && IN_FLIGHT.has(q.state.data.status) ? 2000 : false),
  });
}

export function useJourney(id: string) {
  return useQuery({ queryKey: ['journey', id], queryFn: () => api.journey(id) });
}

export function usePageUrl(id: string, page: number, enabled = true) {
  // Signed URLs expire after 10 minutes: refresh them before that.
  return useQuery({ queryKey: ['page', id, page], queryFn: () => api.page(id, page), enabled, staleTime: 5 * 60_000 });
}

export function useFamilies() {
  return useQuery({ queryKey: ['families'], queryFn: api.families, staleTime: 60 * 60_000 });
}

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: api.me, staleTime: 10 * 60_000 });
}

function useInvalidate(id: string) {
  const qc = useQueryClient();
  return (data: unknown) => {
    qc.setQueryData(['document', id], data);
    qc.invalidateQueries({ queryKey: ['documents'] });
    qc.invalidateQueries({ queryKey: ['journey', id] });
  };
}

export function useCorrect(id: string) {
  const onSuccess = useInvalidate(id);
  return useMutation({ mutationFn: (fields: Record<string, unknown>) => api.correct(id, fields), onSuccess });
}

export function useValidate(id: string) {
  const onSuccess = useInvalidate(id);
  return useMutation({ mutationFn: () => api.validate(id), onSuccess });
}

export function useReprocess(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.reprocess(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['document', id] }),
  });
}

/** Local items still waiting to be sent (offline queue). */
export function usePending(): PendingItem[] {
  const [items, setItems] = useState<PendingItem[]>([]);
  useEffect(() => {
    const load = () => listPending().then(setItems);
    load();
    const unsubscribe = subscribe(load);
    return () => {
      unsubscribe();
    };
  }, []);
  return items;
}
