import type { NextApiRequest, NextApiResponse } from 'next';
import { describe, it, expect, vi, beforeEach, afterEach, Mock } from 'vitest';

vi.mock('../../lib/recipe-import/extract', () => ({
  extractRecipe: vi.fn()
}));

vi.mock('../../lib/authenticate', () => ({ authenticateAccount: vi.fn() }));

import { authenticateAccount } from '../../lib/authenticate';
import { extractRecipe } from '../../lib/recipe-import/extract';
import handler from './parse-recipe-url';

const mockedExtractRecipe = extractRecipe as unknown as Mock;

function mockReq(overrides: Partial<NextApiRequest>): NextApiRequest {
  return overrides as NextApiRequest;
}

function mockRes(): NextApiResponse {
  const res: Partial<NextApiResponse> = {};
  res.status = vi.fn(() => res) as unknown as NextApiResponse['status'];
  res.json = vi.fn(() => res) as unknown as NextApiResponse['json'];
  return res as NextApiResponse;
}

beforeEach(() => {
  vi.mocked(authenticateAccount).mockResolvedValue({ ok: true, account: { id: 1 } });
  mockedExtractRecipe.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parse-recipe-url handler', () => {
  it('rejects non-POST methods', async () => {
    const res = mockRes();
    await handler(mockReq({ method: 'GET', body: {} }), res);

    expect(res.status).toHaveBeenCalledWith(405);
  });

  // Each call spends OpenAI credit.
  it('refuses a caller it cannot authenticate, before doing any work', async () => {
    vi.mocked(authenticateAccount).mockResolvedValue({ ok: false, status: 401, error: 'Authentication required' });
    const res = mockRes();
    await handler(mockReq({ method: 'POST', body: { url: 'https://example.com/recipe' } }), res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(fetch).not.toHaveBeenCalled();
    expect(extractRecipe).not.toHaveBeenCalled();
  });

  it('says so when it runs out of time', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(AbortSignal.abort());
    (fetch as unknown as Mock).mockRejectedValue(new Error('Request was aborted.'));
    const res = mockRes();
    await handler(mockReq({ method: 'POST', body: { url: 'https://example.com/recipe' } }), res);

    expect(res.status).toHaveBeenCalledWith(504);
    expect(res.json).toHaveBeenCalledWith({ error: 'This took too long to read. Please try again.' });
  });

  it('requires a url', async () => {
    const res = mockRes();
    await handler(mockReq({ method: 'POST', body: {} }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'url is required' });
  });

  it('rejects a malformed url', async () => {
    const res = mockRes();
    await handler(mockReq({ method: 'POST', body: { url: 'not a url' } }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'url is not a valid URL' });
  });

  it('fetches the page, strips noise, and returns the extraction result directly', async () => {
    const html = '<html><head><script>bad()</script></head><body><p>2 eggs</p></body></html>';
    (fetch as unknown as Mock).mockResolvedValue({ text: async () => html });
    mockedExtractRecipe.mockResolvedValue({
      name: 'Omelette',
      ingredients: [{ name: 'egg', quantity: '2', unit: '' }],
      method: '1. Beat eggs',
      tags: []
    });
    const res = mockRes();

    await handler(mockReq({ method: 'POST', body: { url: 'https://example.com/recipe' } }), res);

    expect(fetch).toHaveBeenCalledWith('https://example.com/recipe', { signal: expect.any(AbortSignal) });
    const [{ input }] = mockedExtractRecipe.mock.calls[0];
    expect(input.type).toBe('text');
    expect(input.text).not.toContain('<script>');
    expect(input.text).toContain('2 eggs');

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      name: 'Omelette',
      ingredients: [{ name: 'egg', quantity: '2', unit: '' }],
      method: '1. Beat eggs',
      tags: []
    });
  });

  // The pasted link is not a youtube.com one; only the URL the redirect ended at is.
  it('reads the description of a YouTube video reached through a youtu.be link', async () => {
    const player = JSON.stringify({ videoDetails: { title: 'Pancakes', shortDescription: '2 eggs, fried' } });
    (fetch as unknown as Mock).mockResolvedValue({
      url: 'https://www.youtube.com/watch?v=abc&feature=youtu.be',
      text: async () => `<script>var ytInitialPlayerResponse = ${player};</script>`
    });
    mockedExtractRecipe.mockResolvedValue({ name: 'Pancakes', ingredients: [{ name: 'egg', quantity: '2', unit: '' }], method: '', tags: [] });

    await handler(mockReq({ method: 'POST', body: { url: 'https://youtu.be/abc' } }), mockRes());

    const [{ input }] = mockedExtractRecipe.mock.calls[0];
    expect(input.text).toBe('Name: Pancakes\n2 eggs, fried');
  });

  // An empty Recipe reaching the form looks like the page had no ingredients
  // rather than like the extraction failed - follow-ups.md #40.
  it('fails visibly rather than returning a recipe with no ingredients', async () => {
    (fetch as unknown as Mock).mockResolvedValue({ text: async () => '<html><body>hello</body></html>' });
    mockedExtractRecipe.mockResolvedValue({ name: 'Something', ingredients: [], method: '', tags: [] });
    const res = mockRes();

    await handler(mockReq({ method: 'POST', body: { url: 'https://example.com/recipe' } }), res);

    expect(res.status).toHaveBeenCalledWith(422);
    expect(res.json).toHaveBeenCalledWith({
      error: 'No ingredients could be read from that page. Try another link, or use Enter Manually.'
    });
  });

  it('returns a 500 with the error message when fetching/extraction fails', async () => {
    (fetch as unknown as Mock).mockRejectedValue(new Error('network down'));
    const res = mockRes();

    await handler(mockReq({ method: 'POST', body: { url: 'https://example.com/recipe' } }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: 'network down' });
  });
});
