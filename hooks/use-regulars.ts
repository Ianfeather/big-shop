import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import useAuth from './use-auth';
import { apiDelete, apiGet, apiPost } from '../lib/api-client';
import { queryKeys } from '../lib/query-keys';
import type { RegularItem } from '../types/models';

// The Account's Regular Items, and the ways to change them.
//
// Every change answers with all of them, which goes straight into the cache. The
// two share a scope so that they run in order, and the answer to an earlier one
// can't arrive last and bring back something just removed.
const useRegulars = () => {
  const { getAccessTokenSilently } = useAuth();
  const queryClient = useQueryClient();
  const options = {
    scope: { id: 'regulars' },
    onSuccess: (items: RegularItem[]) => { queryClient.setQueryData(queryKeys.regulars, items); }
  };

  const { data } = useQuery<RegularItem[]>({
    queryKey: queryKeys.regulars,
    queryFn: async () => apiGet<RegularItem[]>('/regulars', await getAccessTokenSilently())
  });

  const add = useMutation({
    ...options,
    mutationFn: async (name: string) =>
      apiPost<RegularItem[]>('/regulars', await getAccessTokenSilently(), { name })
  });

  const remove = useMutation({
    ...options,
    mutationFn: async (id: number) =>
      apiDelete<RegularItem[]>(`/regulars/${id}`, await getAccessTokenSilently())
  });

  return {
    regulars: data ?? [],
    addRegular: (name: string) => add.mutate(name),
    removeRegular: (id: number) => remove.mutate(id),
    regularsFailed: add.isError || remove.isError
  };
};

export default useRegulars;
