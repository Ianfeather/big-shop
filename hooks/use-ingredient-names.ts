import { useQuery } from '@tanstack/react-query';
import useApi from './use-api';
import { queryKeys } from '../lib/query-keys';
import type { IngredientName } from '../types/models';

// Every Ingredient in the Global Catalog, to suggest while somebody types one.
const useIngredientNames = () => {
  const api = useApi();
  const { data } = useQuery<IngredientName[]>({
    queryKey: queryKeys.ingredients,
    queryFn: () => api.get<IngredientName[]>('/ingredients'),
  });
  return data ?? [];
};

export default useIngredientNames;
