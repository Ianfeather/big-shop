import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import useApi from './use-api';
import { queryKeys } from '../lib/query-keys';
import type { InventoryItem } from '../types/models';

// What the Account has at home, and the ways to change it. Each component calls
// this for itself, so that it shows only its own errors.
//
// Every change answers with the whole inventory, which goes straight into the
// cache. They share a scope so that they run in order: otherwise the answer to an
// earlier change could arrive last and bring back something just removed.
const useInventory = () => {
  const api = useApi();
  const queryClient = useQueryClient();
  const scope = { id: 'inventory' };
  const onSuccess = (items: InventoryItem[]) => { queryClient.setQueryData(queryKeys.inventory, items); };

  const { data, error } = useQuery<InventoryItem[]>({
    queryKey: queryKeys.inventory,
    queryFn: () => api.get<InventoryItem[]>('/inventory'),
  });

  const add = useMutation({
    scope,
    mutationFn: (items: InventoryItem[]) => api.post<InventoryItem[]>('/inventory', items),
    onSuccess: (items) => {
      onSuccess(items);
      // Adding can create either of these, as saving a Recipe can.
      queryClient.invalidateQueries({ queryKey: queryKeys.units });
      queryClient.invalidateQueries({ queryKey: queryKeys.ingredients });
    },
  });

  const update = useMutation({
    scope,
    mutationFn: ({ id, location, quantity, unit }: InventoryItem) =>
      api.put<InventoryItem[]>(`/inventory/${id}`, { location, quantity, unit }),
    onSuccess,
  });

  const remove = useMutation({
    scope,
    mutationFn: ({ id }: InventoryItem) => api.delete<InventoryItem[]>(`/inventory/${id}`),
    onSuccess,
  });

  // `items` is undefined until it has loaded, so that a page can tell that from
  // an empty kitchen.
  return { items: data, error, add, update, remove };
};

export default useInventory;
