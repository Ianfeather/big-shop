import { describe, it, expect } from 'vitest';
import { draftsReducer, findByName, mayContinue, NO_DRAFTS, type DraftAction, type PhotoDrafts } from './drafts';
import type { PhotographedRecipe } from './extract';

const image = new Blob(['x']);
const onion = { name: 'onion', quantity: '1', unit: '' };
const lentils = { name: 'red lentils', quantity: '300', unit: 'gram' };

const recipe = (overrides: Partial<PhotographedRecipe> = {}): PhotographedRecipe => ({
  name: 'Dal', ingredients: [onion], method: '1. Fry.\n2. Simmer.', tags: ['Vegetarian'], doubts: [], ...overrides
});

const after = (...actions: DraftAction[]) => actions.reduce(draftsReducer, NO_DRAFTS);
const added = (...ids: string[]): DraftAction => ({ type: 'added', photos: ids.map((id) => ({ id, image })) });
const read = (photoId: string, ...recipes: PhotographedRecipe[]): DraftAction => ({ type: 'read', photoId, recipes });
const asks = (state: PhotoDrafts) => mayContinue(state, state.drafts[0], state.drafts[1]);

describe('reading photos', () => {
  it('orders drafts by photo, whichever finishes first', () => {
    const { drafts } = after(added('a', 'b'), read('b', recipe({ name: 'Second' }), recipe({ name: 'Third' })), read('a', recipe({ name: 'First' })));

    expect(drafts.map(({ name }) => name)).toEqual(['First', 'Second', 'Third']);
  });

  it('assumes two people when the page does not say, and records that it did', () => {
    const { drafts } = after(added('a'), read('a', recipe(), recipe({ serves: 4 })));

    expect(drafts.map(({ serves, servesGuessed }) => [serves, servesGuessed])).toEqual([[2, true], [4, false]]);
  });

  it('counts a photo with no recipe in it as failed', () => {
    expect(after(added('a'), read('a')).photos[0]).toMatchObject({ status: 'failed', error: 'No recipe was found in this photo.' });
  });

  it('offers to try a photo again if the page closed while it was being read', () => {
    const saved = after(added('a', 'b'), read('a', recipe()));

    const { photos, drafts } = after(added('c'), { type: 'restored', saved });

    expect(photos.map(({ id, status }) => [id, status])).toEqual([['a', 'read'], ['b', 'failed'], ['c', 'reading']]);
    expect(drafts).toHaveLength(1);
  });

  it('keeps a photo until every recipe from it is dealt with', () => {
    const state = after(added('a'), read('a', recipe(), recipe({ name: 'Raita' })));

    const one = draftsReducer(state, { type: 'removed', draftId: state.drafts[0].id });
    expect(one.photos).toHaveLength(1);
    expect(draftsReducer(one, { type: 'removed', draftId: one.drafts[0].id })).toEqual(NO_DRAFTS);
  });
});

describe('answering a doubt', () => {
  it('sets that amount and stops asking', () => {
    const doubt = { ingredient: 1, readings: ['300', '800'] };
    const state = after(added('a'), read('a', recipe({ ingredients: [onion, lentils], doubts: [doubt] })));

    const [draft] = draftsReducer(state, { type: 'answered', draftId: state.drafts[0].id, doubt, quantity: '800' }).drafts;

    expect(draft.ingredients.map(({ quantity }) => quantity)).toEqual(['1', '800']);
    expect(draft.doubts).toEqual([]);
  });
});

describe('two photos of one recipe', () => {
  const pair = (first: Partial<PhotographedRecipe>, second: Partial<PhotographedRecipe>) =>
    after(added('a', 'b'), read('a', recipe(first)), read('b', recipe(second)));

  it.each([
    ['the second has no name', {}, { name: '' }],
    ['they share a name', { name: 'Black Daal' }, { name: 'BLACK DAAL' }],
    ['one has the ingredients and the other the method', { method: '' }, { name: 'To cook', ingredients: [] }],
    ['the method comes first', { ingredients: [] }, { name: 'You need', method: '' }]
  ])('asks when %s', (_when, first, second) => {
    expect(asks(pair(first, second))).toBe(true);
  });

  it('does not ask about two whole recipes, or once told they are separate', () => {
    expect(asks(pair({}, { name: 'Raita' }))).toBe(false);

    const state = pair({}, { name: '' });
    expect(asks(draftsReducer(state, { type: 'changed', draftId: state.drafts[1].id, changes: { separate: true } }))).toBe(false);
  });

  it('does not ask across a photo that has not been read yet', () => {
    expect(asks(after(added('a', 'b', 'c'), read('a', recipe({ method: '' })), read('c', recipe({ name: '' }))))).toBe(false);
  });

  it('joins them, numbering the steps on and moving doubts with their ingredients', () => {
    const state = pair(
      { method: '1. Fry.\n2. Simmer for 1.5 hours.' },
      { name: '', serves: 4, ingredients: [lentils], method: '1. Rest.\n2. Serve.', doubts: [{ ingredient: 0, readings: ['300', '800'] }] }
    );

    const { drafts } = draftsReducer(state, { type: 'joined', draftId: state.drafts[1].id });

    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      name: 'Dal',
      photoIds: ['a', 'b'],
      serves: 4,
      servesGuessed: false,
      ingredients: [onion, lentils],
      method: '1. Fry.\n2. Simmer for 1.5 hours.\n3. Rest.\n4. Serve.',
      doubts: [{ ingredient: 1, readings: ['300', '800'] }]
    });
  });

  it('is vegetarian only if every page with ingredients is', () => {
    const tagsOf = (first: Partial<PhotographedRecipe>, second: Partial<PhotographedRecipe>) => {
      const state = pair(first, second);
      return draftsReducer(state, { type: 'joined', draftId: state.drafts[1].id }).drafts[0].tags;
    };

    expect(tagsOf({}, { name: '', ingredients: [], tags: [] })).toEqual(['Vegetarian']);
    expect(tagsOf({}, { name: '', tags: [] })).toEqual([]);
  });
});

describe('findByName', () => {
  it('ignores case, punctuation and &', () => {
    const recipes = [{ name: 'Mac and Cheese' }];

    expect(findByName(recipes, 'MAC & CHEESE')).toBe(recipes[0]);
    expect(findByName(recipes, 'Mac')).toBeUndefined();
    expect(findByName([{ name: '' }], '')).toBeUndefined();
  });
});
