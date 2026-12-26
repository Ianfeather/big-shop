import { createElement, type ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach, Mock } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@hooks/use-auth', () => ({ default: () => ({ getAccessTokenSilently: async () => 'test-token' }) }));

vi.mock('../lib/api-client', () => ({ nextApiPost: vi.fn(), nextApiPostFormData: vi.fn() }));

// Canvas has no implementation in jsdom.
vi.mock('../lib/resize-image', () => ({
  resizeImage: vi.fn(async () => new Blob(['small'], { type: 'image/jpeg' }))
}));

import { nextApiPost, nextApiPostFormData } from '../lib/api-client';
import usePhotoImport from './use-photo-import';

const post = nextApiPostFormData as unknown as Mock;
const poll = nextApiPost as unknown as Mock;

const photo = new File(['photo-bytes'], 'page.jpg', { type: 'image/jpeg' });

function setup(mode?: 'method') {
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: new QueryClient() }, children);
  return renderHook(() => usePhotoImport<{ name: string }>(mode), { wrapper }).result;
}

beforeEach(() => {
  // Skips the wait between polls, and leaves every other timer alone.
  const { setTimeout } = globalThis;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) =>
    setTimeout(run, ms === 1500 ? 0 : ms)) as typeof globalThis.setTimeout);
  post.mockReset().mockResolvedValue({ id: 'resp_1' });
  poll.mockReset().mockResolvedValue({ status: 'done', result: { name: 'Pie' } });
});

afterEach(() => { vi.restoreAllMocks(); });

describe('usePhotoImport', () => {
  it('uploads the resized photo with the token and returns what was read', async () => {
    const result = setup();

    await expect(act(() => result.current.readPhoto(photo))).resolves.toEqual({ name: 'Pie' });

    const [url, formData, token] = post.mock.calls[0];
    expect(url).toBe('/api/recipe-image');
    expect(token).toBe('test-token');
    expect(formData.get('image').size).toBe('small'.length);
    expect(formData.has('mode')).toBe(false);
  });

  it('sends the mode when there is one', async () => {
    const result = setup('method');

    await act(() => result.current.readPhoto(photo));

    expect(post.mock.calls[0][1].get('mode')).toBe('method');
  });

  it('is reading until the photo has been read', async () => {
    let finish = (_result: unknown) => {};
    poll.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const result = setup();

    act(() => { result.current.readPhoto(photo); });
    await waitFor(() => expect(result.current.reading).toBe(true));
    await waitFor(() => expect(poll).toHaveBeenCalled());

    await act(async () => finish({ status: 'done', result: { name: 'Pie' } }));
    await waitFor(() => expect(result.current.reading).toBe(false));
  });

  it('asks again until the photo has been read, through a lost connection', async () => {
    poll.mockResolvedValueOnce({ status: 'reading' }).mockRejectedValueOnce(new Error('Failed to fetch'));
    const result = setup();

    await expect(act(() => result.current.readPhoto(photo))).resolves.toEqual({ name: 'Pie' });

    expect(post).toHaveBeenCalledTimes(1);
    expect(poll).toHaveBeenCalledTimes(3);
    expect(poll).toHaveBeenCalledWith('/api/recipe-image/result', { id: 'resp_1' }, 'test-token');
  });

  it('fails when the photo could not be read, or the answer cannot be fetched', async () => {
    const result = setup();

    poll.mockResolvedValue({ status: 'failed' });
    await expect(act(() => result.current.readPhoto(photo))).rejects.toThrow('This photo could not be read. Please try again.');

    poll.mockRejectedValue(new Error('Failed to fetch'));
    await expect(act(() => result.current.readPhoto(photo))).rejects.toThrow('Failed to fetch');
  });
});
