import type { NextApiRequest, NextApiResponse } from 'next';
import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';

vi.mock('../../../lib/recipe-import/read-photo', () => ({ photoResult: vi.fn() }));
vi.mock('../../../lib/authenticate', () => ({ authenticateAccount: vi.fn() }));

import handler from './result';
import { authenticateAccount } from '../../../lib/authenticate';
import { photoResult } from '../../../lib/recipe-import/read-photo';

const post = async (body: unknown) => {
  const res = {} as { status: Mock; json: Mock };
  res.status = vi.fn(() => res);
  res.json = vi.fn(() => res);
  await handler({ method: 'POST', headers: {}, body } as NextApiRequest, res as unknown as NextApiResponse);
  return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0] };
};

beforeEach(() => {
  vi.mocked(photoResult).mockReset();
  vi.mocked(authenticateAccount).mockResolvedValue({ ok: true, account: { id: 1 } });
});

describe('recipe-image result handler', () => {
  it('returns how the reading is getting on', async () => {
    vi.mocked(photoResult).mockResolvedValue({ status: 'reading' });
    expect(await post({ id: 'resp_1' })).toEqual({ status: 200, body: { status: 'reading' } });
    expect(photoResult).toHaveBeenCalledWith('resp_1');
  });

  it('refuses a caller it cannot authenticate, and anything that is not an id', async () => {
    expect((await post({ id: 'resp_1/../files' })).status).toBe(400);
    vi.mocked(authenticateAccount).mockResolvedValue({ ok: false, status: 401, error: 'no' });
    expect((await post({ id: 'resp_1' })).status).toBe(401);
    expect(photoResult).not.toHaveBeenCalled();
  });
});
