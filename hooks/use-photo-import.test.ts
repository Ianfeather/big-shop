import { createElement, type ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach, Mock } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@hooks/use-auth', () => ({ default: () => ({ getAccessTokenSilently: async () => 'test-token' }) }));

vi.mock('../lib/api-client', () => ({ nextApiGet: vi.fn(), nextApiPostFormData: vi.fn() }));

// Canvas has no implementation in jsdom.
vi.mock('../lib/resize-image', () => ({
  resizeImage: vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' }))
}));

import { nextApiGet, nextApiPostFormData } from '../lib/api-client';
import usePhotoImport from './use-photo-import';

const get = nextApiGet as unknown as Mock;
const post = nextApiPostFormData as unknown as Mock;

const photo = () => new File(['photo-bytes'], 'page.jpg', { type: 'image/jpeg' });
const makeCallbacks = () => ({
  onStart: vi.fn(),
  onInvalidFile: vi.fn(),
  onUploadError: vi.fn(),
  onCompleted: vi.fn(),
  onFailed: vi.fn()
});

function setup(options: { mode?: 'method' } = {}) {
  const callbacks = makeCallbacks();
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  const hook = renderHook((props) => usePhotoImport<{ name: string }>(props), {
    wrapper,
    initialProps: { ...options, ...callbacks }
  });
  const importFile = (file: File) => act(async () => {
    await hook.result.current.importPhoto(file);
    // Long enough for the first poll to be delivered, short of the second.
    await vi.advanceTimersByTimeAsync(100);
  });
  return { ...hook, callbacks, importFile };
}

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  get.mockReset();
  post.mockReset().mockResolvedValue({ jobId: 'job-1' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('usePhotoImport', () => {
  it('uploads the photo, polls until the job completes, reports it once and stops polling', async () => {
    const done = { status: 'completed', result: { name: 'Pie' } };
    get.mockResolvedValueOnce({ status: 'processing' }).mockResolvedValue(done);
    const { result, rerender, callbacks, importFile } = setup();

    await importFile(photo());

    const [url, formData, token] = post.mock.calls[0];
    expect(url).toBe('/api/recipe-image');
    expect(token).toBe('test-token');
    expect(formData.get('image').name).toBe('page.jpg');
    expect(formData.has('mode')).toBe(false);
    expect(get).toHaveBeenCalledExactlyOnceWith('/api/recipe-image?jobId=job-1', 'test-token');
    expect(result.current.importing).toBe(true);
    expect(callbacks.onCompleted).not.toHaveBeenCalled();

    await wait(2000);
    expect(callbacks.onCompleted).toHaveBeenCalledExactlyOnceWith(done);
    expect(result.current.importing).toBe(false);

    rerender(callbacks);
    await wait(10_000);
    expect(get).toHaveBeenCalledTimes(2);
    expect(callbacks.onStart).toHaveBeenCalledTimes(1);
    expect(callbacks.onCompleted).toHaveBeenCalledTimes(1);
    expect(callbacks.onFailed).not.toHaveBeenCalled();
    expect(callbacks.onUploadError).not.toHaveBeenCalled();
  });

  it('sends the mode when there is one', async () => {
    get.mockResolvedValue({ status: 'completed' });
    const { importFile } = setup({ mode: 'method' });

    await importFile(photo());

    expect(post.mock.calls[0][1].get('mode')).toBe('method');
  });

  it('reports a failed job once and stops polling', async () => {
    const failed = { status: 'failed', error: 'Too blurry.' };
    get.mockResolvedValue(failed);
    const { result, callbacks, importFile } = setup();

    await importFile(photo());
    await wait(10_000);

    expect(callbacks.onFailed).toHaveBeenCalledExactlyOnceWith(failed);
    expect(callbacks.onCompleted).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(1);
    expect(result.current.importing).toBe(false);
  });

  it('reports an upload error and never polls', async () => {
    const error = new Error('Too large.');
    post.mockRejectedValue(error);
    const { result, callbacks, importFile } = setup();

    await importFile(photo());
    await wait(10_000);

    expect(callbacks.onUploadError).toHaveBeenCalledExactlyOnceWith(error);
    expect(get).not.toHaveBeenCalled();
    expect(result.current.importing).toBe(false);
  });

  it('refuses a file that is not an image without uploading it', async () => {
    const { callbacks, importFile } = setup();

    await importFile(new File(['hello'], 'notes.txt', { type: 'text/plain' }));

    expect(callbacks.onStart).toHaveBeenCalledTimes(1);
    expect(callbacks.onInvalidFile).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
  });

  it('calls the callbacks of the latest render, not of the one that started the import', async () => {
    get.mockResolvedValueOnce({ status: 'processing' }).mockResolvedValue({ status: 'completed' });
    const { rerender, callbacks, importFile } = setup();

    await importFile(photo());
    const later = makeCallbacks();
    rerender(later);
    await wait(2000);

    expect(later.onCompleted).toHaveBeenCalledTimes(1);
    expect(callbacks.onCompleted).not.toHaveBeenCalled();
  });

  it('can import a second photo after the first', async () => {
    get.mockResolvedValue({ status: 'completed' });
    const { callbacks, importFile } = setup();

    await importFile(photo());
    post.mockResolvedValue({ jobId: 'job-2' });
    await importFile(photo());

    expect(get).toHaveBeenLastCalledWith('/api/recipe-image?jobId=job-2', 'test-token');
    expect(callbacks.onCompleted).toHaveBeenCalledTimes(2);
  });
});
