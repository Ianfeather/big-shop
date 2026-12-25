import type { NextApiRequest, NextApiResponse } from 'next';
import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';

vi.mock('../../../lib/dave/tools', async () => ({
  ...await vi.importActual<object>('../../../lib/dave/tools'), executeToolCall: vi.fn()
}));
vi.mock('../../../lib/authenticate', () => ({ authenticateAccount: vi.fn() }));

import handler from './apply';
import { authenticateAccount } from '../../../lib/authenticate';
import { executeToolCall } from '../../../lib/dave/tools';

const execute = executeToolCall as unknown as Mock;
const authenticate = authenticateAccount as unknown as Mock;

async function post(steps: unknown) {
  const res = { status: vi.fn(() => res), json: vi.fn(() => res) } as any;
  await handler({ method: 'POST', headers: { authorization: 'Bearer token-123' }, body: { steps } } as unknown as NextApiRequest, res as NextApiResponse);
  return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0] };
}

const step = (name: string, args = {}) => ({ name, arguments: args });

beforeEach(() => {
  execute.mockReset();
  authenticate.mockResolvedValue({ ok: true, account: { id: 1 } });
});

describe('dave apply handler', () => {
  it('changes nothing for a caller it cannot authenticate', async () => {
    authenticate.mockResolvedValue({ ok: false, status: 401, error: 'Authentication required' });
    expect((await post([step('remove_recipes')])).status).toBe(401);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ['no steps', []],
    ['something that is not a list', 'remove_recipes'],
    ['a tool that changes nothing', [step('remove_recipes'), step('get_all_recipes')]],
    ['a name from Object.prototype', [step('constructor')]],
    ['a step with no arguments', [{ name: 'remove_recipes' }]],
    ['too many steps', Array(101).fill(step('remove_recipes'))]
  ])('refuses %s before running any of them', async (_, steps) => {
    expect((await post(steps)).status).toBe(400);
    expect(execute).not.toHaveBeenCalled();
  });

  it('runs every step in order, past a failure, and says how to reverse them', async () => {
    execute
      .mockResolvedValueOnce({ success: true, undo: [step('a')] })
      .mockResolvedValueOnce({ success: false })
      .mockResolvedValueOnce({ success: true, undo: [step('b'), step('c')] });

    const { status, body } = await post([step('remove_recipes', { recipeIds: ['1'] }), step('mark_items_bought'), step('add_extra_items')]);

    expect(execute.mock.calls.map(([name]) => name)).toEqual(['remove_recipes', 'mark_items_bought', 'add_extra_items']);
    expect(execute).toHaveBeenCalledWith('remove_recipes', { recipeIds: ['1'] }, 'token-123');
    expect(status).toBe(200);
    expect(body).toEqual({ success: false, undo: [step('c'), step('b'), step('a')] });
  });
});
