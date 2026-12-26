import type { NextApiRequest, NextApiResponse } from 'next';
import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';

vi.mock('../../../lib/dave/new-recipes', () => ({ searchResult: vi.fn() }));
vi.mock('../../../lib/authenticate', () => ({ authenticateAccount: vi.fn() }));

import handler from './search';
import { authenticateAccount } from '../../../lib/authenticate';
import { searchResult } from '../../../lib/dave/new-recipes';

const post = async (body: unknown) => {
  const res = {} as { status: Mock; json: Mock };
  res.status = vi.fn(() => res);
  res.json = vi.fn(() => res);
  await handler({ method: 'POST', headers: {}, body } as NextApiRequest, res as unknown as NextApiResponse);
  return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0] };
};

beforeEach(() => {
  vi.mocked(searchResult).mockReset();
  vi.mocked(authenticateAccount).mockResolvedValue({ ok: true, account: { id: 1 } } as never);
});

describe('dave search handler', () => {
  it('returns how the search is getting on', async () => {
    vi.mocked(searchResult).mockResolvedValue({ status: 'searching' });
    expect(await post({ id: 'resp_1' })).toEqual({ status: 200, body: { status: 'searching' } });
    expect(searchResult).toHaveBeenCalledWith('resp_1');
  });

  it('refuses a caller it cannot authenticate, and anything that is not a search id', async () => {
    expect((await post({ id: 'resp_1/../files' })).status).toBe(400);
    vi.mocked(authenticateAccount).mockResolvedValue({ ok: false, status: 401, error: 'no' } as never);
    expect((await post({ id: 'resp_1' })).status).toBe(401);
    expect(searchResult).not.toHaveBeenCalled();
  });
});
