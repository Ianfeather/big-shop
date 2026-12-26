import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import useApi from './use-api';
import { queryKeys } from '../lib/query-keys';
import type { RegularItem } from '../types/models';

// The Account's Regular Items, and the ways to change them.
//
// Every change answers with all of them, which goes straight into the cache. The
// two share a scope so that they run in order, and the answer to an earlier one
// can't arrive last and bring back something just removed.
const useRegulars = () => {
  const api = useApi();
  const queryClient = useQueryClient();
  const options = {
    scope: { id: 'regulars' },
    onSuccess: (items: RegularItem[]) => { queryClient.setQueryData(queryKeys.regulars, items); }
  };

  const { data } = useQuery<RegularItem[]>({
    queryKey: queryKeys.regulars,
    queryFn: () => api.get<RegularItem[]>('/regulars')
  });

  const add = useMutation({
    ...options,
    mutationFn: (name: string) => api.post<RegularItem[]>('/regulars', { name })
  });

  const remove = useMutation({
    ...options,
    mutationFn: (id: number) => api.delete<RegularItem[]>(`/regulars/${id}`)
  });

  return {
    regulars: data ?? [],
    addRegular: (name: string) => add.mutate(name),
    removeRegular: (id: number) => remove.mutate(id),
    regularsFailed: add.isError || remove.isError
  };
};

export default useRegulars;
