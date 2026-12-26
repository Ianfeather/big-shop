import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import useAuth from './use-auth';
import { apiDelete, apiGet, apiPost, apiPut } from '../lib/api-client';
import { queryKeys } from '../lib/query-keys';
import type { InventoryItem } from '../types/models';

// What the Account has at home, and the ways to change it. Each component calls
// this for itself, so that it shows only its own errors.
//
// Every change answers with the whole inventory, which goes straight into the
// cache. They share a scope so that they run in order: otherwise the answer to an
// earlier change could arrive last and bring back something just removed.
const useInventory = () => {
  const { getAccessTokenSilently } = useAuth();
  const queryClient = useQueryClient();
  const scope = { id: 'inventory' };
  const onSuccess = (items: InventoryItem[]) => { queryClient.setQueryData(queryKeys.inventory, items); };

  const { data, error } = useQuery<InventoryItem[]>({
    queryKey: queryKeys.inventory,
    queryFn: async () => apiGet<InventoryItem[]>('/inventory', await getAccessTokenSilently()),
  });

  const add = useMutation({
    scope,
    mutationFn: async (items: InventoryItem[]) =>
      apiPost<InventoryItem[]>('/inventory', await getAccessTokenSilently(), items),
    onSuccess: (items) => {
      onSuccess(items);
      // Adding can create either of these, as saving a Recipe can.
      queryClient.invalidateQueries({ queryKey: queryKeys.units });
      queryClient.invalidateQueries({ queryKey: queryKeys.ingredients });
    },
  });

  const update = useMutation({
    scope,
    mutationFn: async ({ id, location, quantity, unit }: InventoryItem) =>
      apiPut<InventoryItem[]>(`/inventory/${id}`, await getAccessTokenSilently(), { location, quantity, unit }),
    onSuccess,
  });

  const remove = useMutation({
    scope,
    mutationFn: async ({ id }: InventoryItem) =>
      apiDelete<InventoryItem[]>(`/inventory/${id}`, await getAccessTokenSilently()),
    onSuccess,
  });

  // `items` is undefined until it has loaded, so that a page can tell that from
  // an empty kitchen.
  return { items: data, error, add, update, remove };
};

export default useInventory;
