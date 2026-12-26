import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('../openai-client', () => ({ openai: { responses: { create } }, EXTRACTION_MODEL: 'test-model' }));

import { findNewRecipes } from './new-recipes';

const recipePage = (name: string) =>
  `<script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', name, recipeIngredient: ['1 onion'] })}</script>`;

const found = (...urls: string[]) => create.mockResolvedValue({
  output_text: JSON.stringify({ recipes: urls.map(url => ({ url, why: 'Like your chilli.' })) }),
  output: [{ type: 'web_search_call', action: { type: 'search' } }, { type: 'web_search_call', action: { type: 'open_page' } }]
});
const find = () => findNewRecipes({ request: 'a curry', theirRecipes: ['Balti'], alreadySuggested: ['Korma'] });

const pages = vi.fn();
beforeEach(() => {
  pages.mockReset().mockImplementation(async (url: string) => new Response(recipePage(`Recipe at ${url}`)));
  vi.stubGlobal('fetch', pages);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('findNewRecipes', () => {
  it('names each recipe from its page, and drops the tracking from its link', async () => {
    found('https://www.food.example/laksa?id=7&utm_source=openai#method');

    expect(await find()).toEqual({
      suggestions: [{ name: 'Recipe at https://www.food.example/laksa?id=7', url: 'https://www.food.example/laksa?id=7', site: 'food.example', why: 'Like your chilli.' }],
      searches: 1
    });
  });

  it('has to search, a limited number of times, knowing their taste', async () => {
    found();
    await find();

    const [params, options] = create.mock.calls.at(-1)!;
    expect(params).toMatchObject({ tool_choice: 'required', max_tool_calls: 3, tools: [{ type: 'web_search' }] });
    expect(JSON.parse(params.input)).toEqual({ request: 'a curry', theirRecipes: ['Balti'], alreadySuggested: ['Korma'] });
    expect(options.maxRetries).toBe(0);
  });

  it('leaves out pages that could not be imported', async () => {
    found('https://blocked.example/a', 'https://list.example/b', 'https://gone.example/c', 'https://food.example/d', 'https://food.example/d');
    pages.mockImplementation(async (url: string) => {
      if (url.includes('blocked')) return new Response(recipePage('Blocked'), { status: 403 });
      if (url.includes('list')) return new Response('<title>50 best curries</title>');
      if (url.includes('gone')) throw new Error('timed out');
      return new Response(recipePage('Dal'));
    });

    expect((await find()).suggestions.map(s => s.name)).toEqual(['Dal']);
  });

  it('only fetches ordinary public addresses', async () => {
    found('http://food.example/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://localhost/a', 'https://food.example:8080/a', 'nonsense');

    expect((await find()).suggestions).toEqual([]);
    expect(pages).not.toHaveBeenCalled();
  });

  it('shows at most four', async () => {
    found(...[1, 2, 3, 4, 5].map(n => `https://food.example/${n}`));
    expect((await find()).suggestions).toHaveLength(4);
  });
});
