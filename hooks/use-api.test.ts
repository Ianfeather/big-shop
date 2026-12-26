import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import useApi from './use-api';

const getAccessTokenSilently = vi.hoisted(() => vi.fn<() => Promise<string>>());
vi.mock('./use-auth', () => ({ default: () => ({ getAccessTokenSilently }) }));

const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, text: async () => '{}' }));
const tokensSent = () => fetchMock.mock.calls.map(([, init]) => (init.headers as Record<string, string>).Authorization);

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  getAccessTokenSilently.mockReset().mockResolvedValue('token');
});

describe('useApi', () => {
  it('fetches the token again for every call', async () => {
    getAccessTokenSilently.mockResolvedValueOnce('first').mockResolvedValueOnce('second');
    const { result } = renderHook(() => useApi());

    await result.current.get('/recipes');
    await result.current.get('/recipes');

    expect(tokensSent()).toEqual(['Bearer first', 'Bearer second']);
  });

  it('signs in every kind of call', async () => {
    const { result: { current: api } } = renderHook(() => useApi());

    await api.get('/a');
    await api.post('/a');
    await api.put('/a');
    await api.patch('/a');
    await api.delete('/a');
    await api.nextPost('/api/a', {});
    await api.nextPostFormData('/api/a', new FormData());

    expect(tokensSent()).toEqual(Array(7).fill('Bearer token'));
    expect(fetchMock.mock.calls.map(([, init]) => init.method)).toEqual([undefined, 'POST', 'PUT', 'PATCH', 'DELETE', 'POST', 'POST']);
  });

  // components/session-guard tells an ended session from the error itself.
  it('throws an error from fetching the token unchanged, and sends nothing', async () => {
    const ended = Object.assign(new Error('Unknown or invalid refresh token.'), { error: 'invalid_grant' });
    getAccessTokenSilently.mockRejectedValue(ended);
    const { result } = renderHook(() => useApi());

    await expect(result.current.post('/recipe', {})).rejects.toBe(ended);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('passes on the signal that abandons a call', async () => {
    const { signal } = new AbortController();
    const { result } = renderHook(() => useApi());

    await result.current.post('/recipes/similar', {}, signal);

    expect(fetchMock.mock.calls[0][1].signal).toBe(signal);
  });
});
