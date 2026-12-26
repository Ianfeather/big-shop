import type { NextApiRequest, NextApiResponse } from 'next';
import { describe, it, expect, vi, beforeEach, afterEach, Mock } from 'vitest';

const { mockCreate } = vi.hoisted(() => ({ mockCreate: vi.fn() }));

vi.mock('openai', () => ({
  default: class {
    chat: any;
    constructor() {
      this.chat = { completions: { create: mockCreate } };
    }
  }
}));

vi.mock('../../../lib/dave/tools', async () => {
  const actual = await vi.importActual('../../../lib/dave/tools');
  return { ...actual, currentShoppingList: vi.fn(), executeToolCall: vi.fn() };
});

vi.mock('../../../lib/authenticate', () => ({ authenticateAccount: vi.fn() }));

import handler from './chat';
import { authenticateAccount } from '../../../lib/authenticate';
import { currentShoppingList, executeToolCall } from '../../../lib/dave/tools';

const mockedExecuteToolCall = executeToolCall as unknown as Mock;
const mockedList = currentShoppingList as unknown as Mock;
const mockedAuthenticate = authenticateAccount as unknown as Mock;

function mockReq(overrides: Partial<NextApiRequest>): NextApiRequest {
  return { headers: { authorization: 'Bearer token-123' }, ...overrides } as NextApiRequest;
}

function mockRes(): NextApiResponse {
  const res: Partial<NextApiResponse> = {};
  res.status = vi.fn(() => res) as unknown as NextApiResponse['status'];
  res.json = vi.fn(() => res) as unknown as NextApiResponse['json'];
  return res as NextApiResponse;
}

interface MockToolCall {
  id: string;
  function: { name: string; arguments: string };
}

function assistantMessage({ content = null, tool_calls }: { content?: string | null; tool_calls?: MockToolCall[] } = {}) {
  return { choices: [{ message: { role: 'assistant', content, tool_calls } }] };
}

beforeEach(() => {
  mockCreate.mockReset();
  mockedExecuteToolCall.mockReset();
  mockedAuthenticate.mockReset();
  mockedList.mockReset();
  mockedAuthenticate.mockResolvedValue({ ok: true, account: { id: 1 } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('dave chat handler', () => {
  it('never calls the model for a caller it cannot authenticate', async () => {
    mockedAuthenticate.mockResolvedValue({ ok: false, status: 401, error: 'Authentication required' });
    mockCreate.mockResolvedValue(assistantMessage({ content: 'Hi there!' }));
    const res = mockRes();

    await handler(mockReq({ method: 'POST', headers: {}, body: { messages: [{ role: 'user', content: 'hello' }] } }), res);

    expect(mockCreate).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('does not let useMockApi skip the check in a production build', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    mockedAuthenticate.mockResolvedValue({ ok: false, status: 401, error: 'Authentication required' });
    mockCreate.mockResolvedValue(assistantMessage({ content: 'Hi there!' }));
    const res = mockRes();

    await handler(mockReq({ method: 'POST', headers: {}, body: { messages: [{ role: 'user', content: 'hello' }], useMockApi: true } }), res);

    expect(mockCreate).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('lets the evals use the mock API without an account outside production', async () => {
    mockCreate.mockResolvedValue(assistantMessage({ content: 'Hi there!' }));
    const res = mockRes();

    await handler(mockReq({ method: 'POST', headers: {}, body: { messages: [{ role: 'user', content: 'hello' }], useMockApi: true } }), res);

    expect(authenticateAccount).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
  });

  // OpenAI's reasoning models can reject max_tokens, and it documents tools with
  // this one only with reasoning off. The stubbed model would accept anything.
  it('calls a current model with the parameters it accepts', async () => {
    mockCreate.mockResolvedValue(assistantMessage({ content: 'Hi there!' }));

    await handler(mockReq({ method: 'POST', body: { messages: [{ role: 'user', content: 'hello' }] } }), mockRes());

    const [params] = mockCreate.mock.calls[0];
    expect(params).toMatchObject({ model: 'gpt-5.6-terra', reasoning_effort: 'none', max_completion_tokens: 2000 });
    expect(params).not.toHaveProperty('max_tokens');
  });

  it('rejects non-POST methods', async () => {
    const res = mockRes();
    await handler(mockReq({ method: 'GET', body: {} }), res);

    expect(res.status).toHaveBeenCalledWith(405);
  });

  it('requires a messages array', async () => {
    const res = mockRes();
    await handler(mockReq({ method: 'POST', body: { messages: 'not an array' } }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Messages array is required' });
  });

  it('returns the assistant message directly when no tool call is made', async () => {
    mockCreate.mockResolvedValueOnce(assistantMessage({ content: 'Hi there!' }));
    const res = mockRes();

    await handler(mockReq({ method: 'POST', body: { messages: [{ role: 'user', content: 'hello' }] } }), res);

    expect(res.status).toHaveBeenCalledWith(200);
    const [payload] = (res.json as unknown as Mock).mock.calls[0];
    expect(payload.message.content).toBe('Hi there!');
    expect(payload.toolCalls).toEqual([]);
    expect(executeToolCall).not.toHaveBeenCalled();
  });

  it('removes Markdown the chat would show as literal characters', async () => {
    mockCreate.mockResolvedValueOnce(assistantMessage({
      content: '## Curries\n1. **Prawn Balti**\n2. **Thai Green Curry** (2 * 400g tins)'
    }));
    const res = mockRes();

    await handler(mockReq({ method: 'POST', body: { messages: [{ role: 'user', content: 'curries?' }] } }), res);

    const [payload] = (res.json as unknown as Mock).mock.calls[0];
    expect(payload.message.content).toBe('Curries\n1. Prawn Balti\n2. Thai Green Curry (2 * 400g tins)');
  });

  it('executes a tool call and returns the follow-up assistant message', async () => {
    mockCreate
      .mockResolvedValueOnce(assistantMessage({
        tool_calls: [{ id: 't1', function: { name: 'search_recipes', arguments: JSON.stringify({ query: 'egg' }) } }]
      }))
      .mockResolvedValueOnce(assistantMessage({ content: 'Found 1 recipe' }));
    mockedExecuteToolCall.mockResolvedValueOnce({ success: true, recipes: [] });
    const res = mockRes();

    await handler(mockReq({ method: 'POST', body: { messages: [{ role: 'user', content: 'find egg recipes' }] } }), res);

    expect(executeToolCall).toHaveBeenCalledWith('search_recipes', { query: 'egg' }, 'token-123', false);
    const [payload] = (res.json as unknown as Mock).mock.calls[0];
    expect(payload.message.content).toBe('Found 1 recipe');
    expect(payload.toolCalls).toEqual([
      { name: 'search_recipes', arguments: { query: 'egg' }, result: { success: true, recipes: [] } }
    ]);
    expect(payload.debug.toolsUsed).toBe(1);
  });

  const call = (name: string, args = {}) => ({ id: name, function: { name, arguments: JSON.stringify(args) } });
  const ask = async (messages: any[]) => {
    const res = mockRes();
    await handler(mockReq({ method: 'POST', body: { messages } }), res);
    return (res.json as unknown as Mock).mock.calls[0][0];
  };

  it('ends the turn on a plan, with the note as what Dave says', async () => {
    const plan = { meals: [{ options: [{ id: '1', name: 'Fish Pie', serves: 4 }], chosen: 0 }] };
    mockCreate.mockResolvedValueOnce(assistantMessage({ tool_calls: [call('propose_plan', { note: 'One **big** pie.' })] }));
    mockedExecuteToolCall.mockResolvedValueOnce({ success: true, plan });

    const { message } = await ask([{ role: 'user', content: 'plan a dinner' }]);

    expect(message).toMatchObject({ content: 'One big pie.', plan });
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('returns how to undo everything the turn changed, last change first, and keeps it from the model', async () => {
    const step = (name: string) => ({ name, arguments: {} });
    mockCreate
      .mockResolvedValueOnce(assistantMessage({ tool_calls: [call('remove_recipes')] }))
      .mockResolvedValueOnce(assistantMessage({ tool_calls: [call('add_extra_items')] }))
      .mockResolvedValueOnce(assistantMessage({ content: 'Done' }));
    mockedExecuteToolCall
      .mockResolvedValueOnce({ success: true, undo: [step('a'), step('b')] })
      .mockResolvedValueOnce({ success: false, undo: [step('c')] });

    const { message } = await ask([{ role: 'user', content: 'drop the pie and add milk' }]);

    expect(message.undo).toEqual([step('c'), step('b'), step('a')]);
    expect(JSON.stringify(mockCreate.mock.calls.at(-1)![0].messages)).not.toContain('undo');
  });

  const suggestions = [{ name: 'Keralan Fish Curry', url: 'https://food.example/keralan', site: 'food.example', why: 'Like your balti.' }];

  it('ends the turn once a web search has started, and starts only one for a message', async () => {
    mockCreate.mockResolvedValueOnce(assistantMessage({ tool_calls: [
      { ...call('find_new_recipes', { note: 'Some new curries.', request: 'curry' }), id: 'a' },
      { ...call('find_new_recipes', { note: 'And puddings.', request: 'pudding' }), id: 'b' }
    ] }));
    mockedExecuteToolCall.mockResolvedValue({ success: true, searchId: 'resp_1' });

    const { message } = await ask([{ role: 'user', content: 'something new?' }]);

    expect(message).toMatchObject({ content: 'Some new curries.', searchId: 'resp_1' });
    expect(mockedExecuteToolCall).toHaveBeenCalledTimes(1);
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('lets Dave explain when a web search cannot be started', async () => {
    mockCreate
      .mockResolvedValueOnce(assistantMessage({ tool_calls: [call('find_new_recipes', { note: 'Here.', request: 'curry' })] }))
      .mockResolvedValueOnce(assistantMessage({ content: 'I could not find any.' }));
    mockedExecuteToolCall.mockResolvedValueOnce({ success: false, error: 'none' });

    const { message } = await ask([{ role: 'user', content: 'something new?' }]);

    expect(message.content).toBe('I could not find any.');
    expect(message).not.toHaveProperty('searchId');
  });

  it('shows the model which recipes it suggested earlier', async () => {
    mockCreate.mockResolvedValueOnce(assistantMessage({ content: 'ok' }));

    await ask([{ role: 'assistant', content: 'Some new curries.', suggestions }, { role: 'user', content: 'others?' }]);

    const [, madeIt, result, said] = sentToModel();
    expect(madeIt.tool_calls[0]).toMatchObject({ id: result.tool_call_id, function: { name: 'find_new_recipes' } });
    expect(JSON.parse(result.content)).toEqual({ suggestedFromTheWeb: [{ name: 'Keralan Fish Curry', site: 'food.example' }] });
    expect(said).toEqual({ role: 'assistant', content: 'Some new curries.' });
  });

  const plan = { meals: [
    { day: 'Sat', people: 6, chosen: 1, options: [{ id: '1', name: 'Fish Pie', serves: 4 }, { id: '7', name: 'Lamb Hotpot', serves: 2 }] },
    { chosen: 0, options: [{ id: '3', name: 'Daal', serves: 4 }] }
  ] };
  const list = { recipes: [{ id: '7', name: 'Lamb Hotpot', people: 6 }], ingredients: [], extraItems: [{ name: 'milk', bought: false }] };
  const sentToModel = () => mockCreate.mock.calls[0][0].messages;

  // The user said "add those", then dropped the daal: nothing marks the plan as
  // added, and only one of its meals is still on the list.
  it('shows the model an earlier plan as it stands now, and which meals are on the list', async () => {
    mockCreate.mockResolvedValueOnce(assistantMessage({ content: 'ok' }));
    mockedList.mockResolvedValue(list);

    await ask([{ role: 'assistant', content: 'Two dinners.', plan }, { role: 'user', content: 'drop that' }]);

    const [, madeIt, result, said] = sentToModel();
    expect(madeIt.tool_calls[0].id).toBe(result.tool_call_id);
    expect(JSON.parse(result.content)).toEqual({ planAsItStandsNow: [
      { day: 'Sat', recipeId: '7', name: 'Lamb Hotpot', people: 6, onShoppingList: true },
      { recipeId: '3', name: 'Daal', people: 4, onShoppingList: false }
    ] });
    expect(said).toEqual({ role: 'assistant', content: 'Two dinners.' });
  });

  it('gives the model the shopping list with every message', async () => {
    mockCreate.mockResolvedValueOnce(assistantMessage({ content: 'ok' }));
    mockedList.mockResolvedValue(list);

    await ask([{ role: 'user', content: 'make that six' }]);

    expect(currentShoppingList).toHaveBeenCalledWith('token-123', false);
    expect(sentToModel()[0].content).toContain(JSON.stringify(list));
  });

  it('still answers when the shopping list cannot be read', async () => {
    mockCreate.mockResolvedValueOnce(assistantMessage({ content: 'ok' }));

    const { message } = await ask([{ role: 'assistant', content: 'Two dinners.', plan: { ...plan, added: true } }, { role: 'user', content: 'thanks' }]);

    expect(message.content).toBe('ok');
    expect(sentToModel()[0].content).toContain('Call get_shopping_list if you need it');
    expect(JSON.parse(sentToModel()[2].content).planAsItStandsNow.map((meal: any) => meal.onShoppingList)).toEqual([true, true]);
  });

  it('records a failed tool call but continues the conversation', async () => {
    mockCreate
      .mockResolvedValueOnce(assistantMessage({
        tool_calls: [{ id: 't1', function: { name: 'search_recipes', arguments: JSON.stringify({}) } }]
      }))
      .mockResolvedValueOnce(assistantMessage({ content: 'Something went wrong' }));
    mockedExecuteToolCall.mockRejectedValueOnce(new Error('tool broke'));
    const res = mockRes();

    await handler(mockReq({ method: 'POST', body: { messages: [{ role: 'user', content: 'hi' }] } }), res);

    const [payload] = (res.json as unknown as Mock).mock.calls[0];
    expect(payload.toolCalls).toEqual([
      { name: 'search_recipes', arguments: {}, error: 'tool broke' }
    ]);
  });

  it('stops after the max iteration count and returns a fallback message', async () => {
    mockCreate.mockResolvedValue(assistantMessage({
      tool_calls: [{ id: 't1', function: { name: 'search_recipes', arguments: '{}' } }]
    }));
    mockedExecuteToolCall.mockResolvedValue({ success: true });
    const res = mockRes();

    await handler(mockReq({ method: 'POST', body: { messages: [{ role: 'user', content: 'hi' }] } }), res);

    expect(mockCreate).toHaveBeenCalledTimes(6);
    expect(res.status).toHaveBeenCalledWith(200);
    const [payload] = (res.json as unknown as Mock).mock.calls[0];
    expect(payload.debug.maxIterationsReached).toBe(true);
    expect(payload.message.content).toMatch(/multiple attempts/);
  });

  it('returns 400 when OpenAI reports an insufficient quota error', async () => {
    mockCreate.mockRejectedValue(Object.assign(new Error('quota exceeded'), { code: 'insufficient_quota' }));
    const res = mockRes();

    await handler(mockReq({ method: 'POST', body: { messages: [{ role: 'user', content: 'hi' }] } }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'OpenAI API quota exceeded. Please check your OpenAI account.' });
  });

  it('returns a generic 500 for any other error', async () => {
    mockCreate.mockRejectedValue(new Error('boom'));
    const res = mockRes();

    await handler(mockReq({ method: 'POST', body: { messages: [{ role: 'user', content: 'hi' }] } }), res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: 'Failed to process chat message' });
  });
});
