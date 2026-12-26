import type { NextApiRequest, NextApiResponse } from 'next';
import { describe, it, expect, vi, beforeEach, afterEach, Mock } from 'vitest';

vi.mock('../../lib/recipe-import/read-photo', () => ({ startReading: vi.fn() }));

// The route reads the upload with formidable and the file off disk. Neither is
// what these tests are about, so both are stood in for - `parseFields` below is
// what a given test wants the form to have carried.
let parseFields: Record<string, string[]> = {};

vi.mock('formidable', () => ({
  default: () => ({
    parse: (_req: unknown, cb: (err: unknown, fields: unknown, files: unknown) => void) =>
      cb(null, parseFields, {
        image: [{ filepath: '/tmp/upload.jpg', mimetype: 'image/jpeg', size: 1024 }]
      })
  })
}));

vi.mock('fs/promises', () => ({
  default: { readFile: vi.fn(async () => Buffer.from('image-bytes')), unlink: vi.fn(async () => {}) }
}));

import { startReading } from '../../lib/recipe-import/read-photo';
import handler from './recipe-image';

const mockedStart = startReading as unknown as Mock;

function mockReq(overrides: Partial<NextApiRequest>): NextApiRequest {
  return { headers: {}, query: {}, ...overrides } as NextApiRequest;
}

function mockRes(): NextApiResponse {
  const res: Partial<NextApiResponse> = {};
  res.status = vi.fn(() => res) as unknown as NextApiResponse['status'];
  res.json = vi.fn(() => res) as unknown as NextApiResponse['json'];
  return res as NextApiResponse;
}

// Stands in for the Go API's GET /account, which is what lib/authenticate.ts
// asks whether a token is good.
const stubAccountApi = (account: { id: number } | null) =>
  vi.stubGlobal('fetch', vi.fn(async () =>
    account ? { ok: true, json: async () => account } : { ok: false, status: 401, json: async () => ({}) }
  ));

beforeEach(() => {
  // This route authenticates through lib/authenticate.ts, which reads
  // API_HOST_INTERNAL server-side. NEXT_PUBLIC_API_HOST is stubbed relative
  // alongside it, matching the production shape, so a regression that reads the
  // browser variable fails here rather than passing via the fallback.
  vi.stubEnv('API_HOST_INTERNAL', 'http://api.test');
  vi.stubEnv('NEXT_PUBLIC_API_HOST', '/api/bigshop');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  parseFields = {};
  mockedStart.mockReset().mockResolvedValue('resp_1');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('recipe-image upload (POST)', () => {
  // An anonymous request should not reach the 5MB upload, let alone the
  // OpenAI call behind it.
  it('rejects an unauthenticated caller before parsing the form', async () => {
    stubAccountApi({ id: 7 });
    const res = mockRes();

    await handler(mockReq({ method: 'POST' }), res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Authentication required' });
  });

  it('rejects a caller whose token the API refuses', async () => {
    stubAccountApi(null);
    const res = mockRes();

    await handler(mockReq({ method: 'POST', headers: { authorization: 'Bearer forged' } }), res);

    expect(res.status).toHaveBeenCalledWith(401);
  });

  // `mode` is the only thing that tells these uploads apart, and getting it wrong
  // is quiet: a Method Import would come back with a whole Recipe.
  it.each([
    [undefined, 'recipes'],
    ['method', 'method'],
    ['inventory', 'inventory'],
    ['constructor', 'recipes'],
  ])('starts the right reading for mode=%s, and answers with its id', async (field, mode) => {
    stubAccountApi({ id: 7 });
    parseFields = field ? { mode: [field] } : {};
    const res = mockRes();

    await handler(mockReq({ method: 'POST', headers: { authorization: 'Bearer good' } }), res);

    expect(mockedStart).toHaveBeenCalledWith(mode, Buffer.from('image-bytes').toString('base64'));
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ id: 'resp_1' });
  });

  it('answers 500 when the reading cannot be started', async () => {
    stubAccountApi({ id: 7 });
    mockedStart.mockRejectedValue(new Error('model unavailable'));
    const res = mockRes();

    await handler(mockReq({ method: 'POST', headers: { authorization: 'Bearer good' } }), res);

    expect(res.status).toHaveBeenCalledWith(500);
  });
});
