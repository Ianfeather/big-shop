import { useQuery } from '@tanstack/react-query';
import useAuth from './use-auth';
import { apiGet } from '../lib/api-client';
import { queryKeys } from '../lib/query-keys';
import type { IngredientName } from '../types/models';

// Every Ingredient in the Global Catalog, to suggest while somebody types one.
const useIngredientNames = () => {
  const { getAccessTokenSilently } = useAuth();
  const { data } = useQuery<IngredientName[]>({
    queryKey: queryKeys.ingredients,
    queryFn: async () => apiGet<IngredientName[]>('/ingredients', await getAccessTokenSilently()),
  });
  return data ?? [];
};

export default useIngredientNames;
