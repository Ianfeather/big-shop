import { useQuery } from '@tanstack/react-query';
import useApi from './use-api';
import { queryKeys } from '../lib/query-keys';
import type { Recipe } from '../types/models';


const bareRecipe: Partial<Recipe> = { tags: [], ingredients: [] };

const useRecipe = (id: string | number | undefined) => {
  const api = useApi();
  // TanStack Query dedupes concurrent calls under the same queryKey, so
  // React 18 Strict Mode's double-invoked effect just reuses the first
  // request instead of racing a second one against it (see "Data Fetching" in
  // technical-architecture.md, and follow-ups.md #20).
  // Explicit null (not undefined) for "no match" - TanStack Query treats a
  // queryFn resolving to undefined as an error, not a valid "no data" result.
  const { data } = useQuery<Recipe | null>({
    queryKey: queryKeys.recipe(id),
    // Before router.isReady, id is undefined (see hooks/use-recipe-id-param.ts)
    // - skip the fetch/mock lookup entirely rather than looking up "undefined".
    enabled: id !== undefined,
    queryFn: () => api.get<Recipe>(`/recipe/${id}`)
  });

  // Partial, not Recipe: until the fetch/mock lookup resolves (or if it
  // never matches), all we have is this placeholder shape.
  return [data ?? bareRecipe] as const;
}

export default useRecipe;
