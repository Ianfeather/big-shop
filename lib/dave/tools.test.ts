import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { availableTools, changesList, currentShoppingList, executeToolCall, toolApiHost } from './tools';
import { findNewRecipes } from './new-recipes';
import type { ListStep } from './types';

vi.mock('./new-recipes', () => ({ findNewRecipes: vi.fn(async () => ({ suggestions: [], searches: 1 })) }));

function jsonResponse(body: any, ok = true) {
  return { ok, status: ok ? 200 : 500, json: async () => body };
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// Every other test in this file passes useMockApi = true, which short-circuits
// the host lookup entirely - so without these, the path Dave actually takes in
// production has no coverage at all.
describe('toolApiHost', () => {
  it('uses API_HOST_INTERNAL when not mocking', () => {
    vi.stubEnv('API_HOST_INTERNAL', 'https://big-shop-api.fly.dev/api/bigshop');
    vi.stubEnv('NEXT_PUBLIC_API_HOST', '/api/bigshop');

    expect(toolApiHost(false)).toBe('https://big-shop-api.fly.dev/api/bigshop');
  });

  it('does not reach for the relative browser value', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('API_HOST_INTERNAL', '');
    vi.stubEnv('NEXT_PUBLIC_API_HOST', '/api/bigshop');

    expect(toolApiHost(false)).toBeUndefined();
  });

  it('still points at the local mock server when mocking', () => {
    vi.stubEnv('API_HOST_INTERNAL', 'https://big-shop-api.fly.dev/api/bigshop');

    expect(toolApiHost(true)).toBe('http://localhost:3001');
  });
});


const RECIPES = [
  { id: 1, name: 'Chicken Curry', tags: ['Batch Cook'], serves: 4, ingredients: ['Chicken'], timesAdded: 3, daysSinceAdded: 12 },
  { id: 2, name: 'Veggie Chilli', tags: ['Vegetarian'], serves: 2, ingredients: ['Beans', 'Onion'], timesAdded: 0 },
  { id: 3, name: 'Rogan Josh', tags: [], serves: 2, ingredients: [], timesAdded: 1, daysSinceAdded: 0 }
];

const item = (isBought = false) => ({ amounts: [{ quantity: '2', unit: 'tin' }], department: '', isBought, recipe_id: 0 });

/** The parts of the Go API the tools use, keeping a Shopping List. */
function fakeApi() {
  const state = {
    people: {} as Record<string, number>,
    ingredients: {} as Record<string, ReturnType<typeof item>>,
    extras: {} as Record<string, ReturnType<typeof item>>,
    // "METHOD /path" of requests to answer with a 500.
    failing: [] as string[],
    similar: [] as { id: number; probability: number }[],
    requests: [] as { route: string; body: any; headers: Record<string, string>; url: string }[]
  };
  const list = () => ({
    recipes: Object.keys(state.people), people: state.people, ingredients: state.ingredients, extras: state.extras
  });
  const routes: Record<string, (body: any) => unknown> = {
    'GET /recipes': () => RECIPES.map(({ id, name, tags }) => ({ id, name, tags })),
    'GET /recipes/overview': () => RECIPES,
    'POST /recipes/similar': () => ({ matches: state.similar }),
    'GET /recipe/1': () => RECIPES[0],
    'GET /shopping-list': list,
    'POST /shopping-list': (ids: string[]) => {
      const bought = state.ingredients;
      state.people = Object.fromEntries(ids.map(id => [id, state.people[id] ?? RECIPES.find(r => String(r.id) === id)!.serves]));
      state.ingredients = Object.fromEntries(RECIPES.filter(r => state.people[r.id]).flatMap(r => r.ingredients)
        .map(name => [name, item(bought[name]?.isBought)]));
      return list();
    },
    'PATCH /shopping-list/people': ({ recipeId, people }) => { state.people = { ...state.people, [recipeId]: people }; return list(); },
    'PATCH /shopping-list/buy': ({ name, isBought }) => {
      for (const items of [state.ingredients, state.extras]) if (items[name]) items[name] = item(isBought);
      return { status: 'ok' };
    },
    'POST /shopping-list/extra': ({ name, isBought }) => { state.extras[name] = item(isBought); return { status: 'ok' }; },
    'POST /shopping-list/extra/remove': ({ name }) => { delete state.extras[name]; return { status: 'ok' }; }
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
    const route = `${init.method} ${url.replace('http://localhost:3001', '')}`;
    const body = init.body && JSON.parse(init.body);
    state.requests.push({ route, body, headers: init.headers, url });
    const answer = routes[route];
    if (!answer || state.failing.includes(route)) return jsonResponse(null, false);
    return jsonResponse(structuredClone(answer(body)));
  }));
  return state;
}

const run = (name: string, args: any = {}) => executeToolCall(name, args, 'token', true);
const undoAll = async (steps: ListStep[] = []) => {
  for (const step of [...steps].reverse()) expect((await run(step.name, step.arguments)).success).toBe(true);
};
const snapshot = ({ people, ingredients, extras }: ReturnType<typeof fakeApi>) => structuredClone({ people, ingredients, extras });

let api: ReturnType<typeof fakeApi>;
beforeEach(() => { api = fakeApi(); });

describe('executeToolCall', () => {
  it('calls API_HOST_INTERNAL with the caller\'s token', async () => {
    vi.stubEnv('API_HOST_INTERNAL', 'https://big-shop-api.fly.dev/api/bigshop');
    vi.stubEnv('NEXT_PUBLIC_API_HOST', '/api/bigshop');

    await executeToolCall('search_recipes', {}, 'token-123', false);

    expect(api.requests[0].url).toBe('https://big-shop-api.fly.dev/api/bigshop/recipes');
    expect(api.requests[0].headers).toMatchObject({ Authorization: 'Bearer token-123' });
  });

  it('can run every tool the model is offered, and no other', async () => {
    for (const tool of availableTools) {
      if (tool.type !== 'function') continue;
      await expect(run(tool.function.name, {})).resolves.toHaveProperty('success');
    }
    await expect(run('toString')).rejects.toThrow('Unknown tool: toString');
    expect(changesList('toString')).toBe(false);
    expect(changesList('search_recipes')).toBe(false);
  });
});

describe('search_recipes', () => {
  const names = async (args: any) => ((await run('search_recipes', args)).recipes as { name: string }[]).map(r => r.name);

  it('lists the recipes named for the search, then the similar ones', async () => {
    api.similar = [{ id: 3, probability: 0.9 }];

    expect(await names({ query: 'Curry' })).toEqual(['Chicken Curry', 'Rogan Josh']);
    // Only the ones the name did not already find are judged.
    expect(api.requests.at(-1)!.body).toEqual({ query: 'curry', candidateIds: [2, 3] });
  });

  it('still answers when similar recipes cannot be found', async () => {
    api.failing = ['POST /recipes/similar'];
    expect(await names({ query: 'curry' })).toEqual(['Chicken Curry']);
  });

  it('filters by tag, and lists everything without a search', async () => {
    expect(await names({ tags: 'vegetarian' })).toEqual(['Veggie Chilli']);
    expect(await names({})).toHaveLength(3);
    expect(api.requests.map(r => r.route)).not.toContain('POST /recipes/similar');
  });

  it('fails when the recipes cannot be read', async () => {
    api.failing = ['GET /recipes'];
    expect(await run('search_recipes')).toMatchObject({ success: false, error: 'API request failed: 500' });
  });
});

it('get_all_recipes gives each recipe with its history and ingredients on one line', async () => {
  expect((await run('get_all_recipes')).recipes).toEqual([
    '1 | Chicken Curry | Batch Cook | serves 4 | used 3x, last 12 days ago | Chicken',
    '2 | Veggie Chilli | Vegetarian | serves 2 | never used | Beans, Onion',
    '3 | Rogan Josh | - | serves 2 | used 1x, last 0 days ago | no ingredients saved'
  ]);
});

it('get_shopping_list names what is on it', async () => {
  api.people = { 2: 6 };
  api.ingredients = { Beans: item(true) };
  api.extras = { Milk: item() };
  expect(await run('get_shopping_list')).toMatchObject({
    recipes: [{ id: '2', name: 'Veggie Chilli', people: 6 }],
    ingredients: [{ name: 'Beans', amount: '2 tin', bought: true }],
    extraItems: [{ name: 'Milk', bought: false }]
  });
});

it('currentShoppingList is undefined, not an error, when the list cannot be read', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  api.people = { 2: 6 };
  expect((await currentShoppingList('token', true))?.recipes).toEqual([{ id: '2', name: 'Veggie Chilli', people: 6 }]);
  api.failing = ['GET /shopping-list'];
  expect(await currentShoppingList('token', true)).toBeUndefined();
});

describe('changing the shopping list', () => {
  beforeEach(async () => {
    api.people = { 2: 5 };
    api.ingredients = { Beans: item(true), Onion: item() };
    api.extras = { Milk: item(true) };
  });

  // Each change, then its undo, which has to leave the list exactly as it was.
  it.each([
    ['create_shopping_list', { recipeIds: ['1', '2'], people: [{ recipeId: '1', people: 6 }, { recipeId: '2', people: 3 }] },
      () => expect(api.people).toEqual({ 1: 6, 2: 3 })],
    ['remove_recipes', { recipeIds: ['2'] },
      () => expect([api.people, api.ingredients]).toEqual([{}, {}])],
    ['set_recipe_people', { recipeId: '2', people: 8 },
      () => expect(api.people).toEqual({ 2: 8 })],
    ['mark_items_bought', { names: ['onion', 'Beans'] },
      () => expect([api.ingredients.Onion.isBought, api.ingredients.Beans.isBought]).toEqual([true, true])],
    ['mark_items_bought', { names: ['Beans'], bought: false },
      () => expect(api.ingredients.Beans.isBought).toBe(false)],
    ['add_extra_items', { names: ['Bin bags', 'milk', 'Onion'] },
      () => expect(Object.keys(api.extras)).toEqual(['Milk', 'Bin bags'])],
    ['remove_extra_items', { names: ['milk'] },
      () => expect(api.extras).toEqual({})]
  ])('%s %j does it, and can be undone', async (name, args, check) => {
    const before = snapshot(api);

    const result = await run(name, args);

    expect(result.success).toBe(true);
    check();
    await undoAll(result.undo);
    expect(snapshot(api)).toEqual(before);
  });

  it('never replaces the list when the existing one cannot be read', async () => {
    api.failing = ['GET /shopping-list'];
    for (const name of ['create_shopping_list', 'remove_recipes']) {
      expect((await run(name, { recipeIds: ['2'] })).success).toBe(false);
    }
    expect(api.requests.map(r => r.route)).not.toContain('POST /shopping-list');
  });

  it('can undo the half that worked when the rest failed', async () => {
    api.failing = ['PATCH /shopping-list/people'];
    const before = snapshot(api);

    const result = await run('create_shopping_list', { recipeIds: ['1'], people: [{ recipeId: '1', people: 6 }] });

    expect(result.success).toBe(false);
    expect(api.people).toHaveProperty('1');
    await undoAll(result.undo);
    expect(snapshot(api)).toEqual(before);
  });

  it('says what it could not find, rather than claiming to have done it', async () => {
    expect(await run('mark_items_bought', { names: ['Onion', 'Caviar'] })).toMatchObject({ marked: ['Onion'], notFound: ['Caviar'] });
    expect((await run('mark_items_bought', { names: ['Caviar'] })).success).toBe(false);
    expect((await run('remove_extra_items', { names: ['Beans'] })).success).toBe(false);
    expect((await run('remove_recipes', { recipeIds: ['1'] })).success).toBe(false);
    expect((await run('set_recipe_people', { recipeId: '1', people: 3 })).success).toBe(false);
    expect((await run('set_recipe_people', { recipeId: '2', people: 0 })).success).toBe(false);
  });
});

describe('find_new_recipes', () => {
  it('searches with what they cook, most used first', async () => {
    const suggestions = [{ name: 'Pie', url: 'https://food.example/pie', site: 'food.example', why: 'Pie.' }];
    vi.mocked(findNewRecipes).mockResolvedValueOnce({ suggestions, searches: 1 });

    expect(await run('find_new_recipes', { note: 'New.', request: 'a pie' })).toMatchObject({ success: true, suggestions });
    expect(findNewRecipes).toHaveBeenLastCalledWith({
      request: 'a pie', theirRecipes: ['Chicken Curry', 'Rogan Josh', 'Veggie Chilli'], alreadySuggested: []
    });
  });

  it('fails when there is nothing to show, so that Dave says so', async () => {
    const result = await run('find_new_recipes', { note: 'New.', request: 'a pie' });
    expect(result.success).toBe(false);
    expect(result).not.toHaveProperty('suggestions');
  });
});

describe('propose_plan', () => {
  it('fills in the recipes, offers each only once, and leaves the list alone', async () => {
    const result = await run('propose_plan', { note: 'Two dinners.', meals: [
      { recipeId: '1', day: 'Sat', people: 6, alternativeIds: ['3', '2', '99'] },
      { recipeId: '2', alternativeIds: ['3'] }
    ] });

    const [curry, chilli, rogan] = RECIPES.map(({ id, name, serves }) => ({ id: String(id), name, serves }));
    expect(result.plan).toEqual({ meals: [
      { day: 'Sat', people: 6, options: [curry, rogan], chosen: 0 },
      { options: [chilli], chosen: 0 }
    ] });
    expect(api.requests.map(r => r.route)).toEqual(['GET /recipes/overview']);
  });

  it.each([
    ['an unknown recipe', [{ recipeId: '1' }, { recipeId: '99' }], /Meal 2 has an unknown recipeId/],
    ['the same recipe twice', [{ recipeId: '1' }, { recipeId: '1' }], /Meal 2 repeats/],
    ['no meals', [], /from 1 to 21/]
  ])('is refused with %s, so that Dave tries again', async (_, meals, error) => {
    const result = await run('propose_plan', { note: '', meals });
    expect(result).toMatchObject({ success: false, error: expect.stringMatching(error) });
    expect(result).not.toHaveProperty('plan');
  });
});
