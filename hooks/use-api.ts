import useAuth from './use-auth';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, nextApiPost, nextApiPostFormData } from '../lib/api-client';

// The helpers in lib/api-client.ts, signed in as the current User.
//
// The token is fetched on every call, because Auth0 caches it and replaces one that
// has expired. An error from fetching it is thrown as it is: components/session-guard
// recognises those to send somebody whose session has ended back to log in.
const useApi = () => {
  const { getAccessTokenSilently: token } = useAuth();

  return {
    get: async <T>(path: string) => apiGet<T>(path, await token()),
    post: async <T>(path: string, ...rest: [body?: unknown, signal?: AbortSignal]) => apiPost<T>(path, await token(), ...rest),
    put: async <T>(path: string, body?: unknown) => apiPut<T>(path, await token(), body),
    patch: async <T>(path: string, body?: unknown) => apiPatch<T>(path, await token(), body),
    delete: async <T>(path: string, body?: unknown) => apiDelete<T>(path, await token(), body),
    // This app's own routes, under /api.
    nextPost: async <T>(url: string, body: unknown) => nextApiPost<T>(url, body, await token()),
    nextPostFormData: async <T>(url: string, formData: FormData) => nextApiPostFormData<T>(url, formData, await token()),
  };
};

export default useApi;
