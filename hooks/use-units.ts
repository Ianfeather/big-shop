import { useQuery } from '@tanstack/react-query';
import useApi from './use-api';
import { queryKeys } from '../lib/query-keys';
import type { Unit } from '../types/models';


// Shared ['units'] queryKey, read by components/recipe-form/Form. Invalidated
// after a Recipe save, which upserts every Unit its ingredients reference
// (addToCatalog in the Go API) and so can introduce one the cached list has
// never seen - "bunch", say, arriving via an import.
const useUnits = () => {
  const api = useApi();
  const { data } = useQuery<Unit[]>({
    queryKey: queryKeys.units,
    queryFn: () => api.get<Unit[]>('/units')
  });

  return data ?? [];
};

export default useUnits;
