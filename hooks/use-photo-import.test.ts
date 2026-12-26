import { createElement, type ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@hooks/use-auth', () => ({ default: () => ({ getAccessTokenSilently: async () => 'test-token' }) }));

vi.mock('../lib/api-client', () => ({ nextApiPostFormData: vi.fn() }));

// Canvas has no implementation in jsdom.
vi.mock('../lib/resize-image', () => ({
  resizeImage: vi.fn(async () => new Blob(['small'], { type: 'image/jpeg' }))
}));

import { nextApiPostFormData } from '../lib/api-client';
import usePhotoImport from './use-photo-import';

const post = nextApiPostFormData as unknown as Mock;

const photo = new File(['photo-bytes'], 'page.jpg', { type: 'image/jpeg' });

function setup(mode?: 'method') {
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: new QueryClient() }, children);
  return renderHook(() => usePhotoImport<{ name: string }>(mode), { wrapper }).result;
}

beforeEach(() => {
  post.mockReset().mockResolvedValue({ name: 'Pie' });
});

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
    post.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const result = setup();

    act(() => { result.current.readPhoto(photo); });
    await waitFor(() => expect(result.current.reading).toBe(true));

    await act(async () => finish({ name: 'Pie' }));
    await waitFor(() => expect(result.current.reading).toBe(false));
  });
});
