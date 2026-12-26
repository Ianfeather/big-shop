import { ComponentProps } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const recipes = [
  { id: 1, name: "Shepherd's Pie", tags: ['Batch Cook'] },
  { id: 2, name: 'Veggie Chilli', tags: ['Vegetarian', 'Batch Cook'] },
  { id: 3, name: 'Veggie Curry', tags: ['Vegetarian'] }
];

vi.mock('@hooks/use-recipes', () => ({ default: () => [recipes] }));
vi.mock('@hooks/use-tags', () => ({ default: () => ['Vegetarian', 'Batch Cook'] }));
vi.mock('next/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));

// Stands in for the Jev round trip: `matches` is what the next render gets
// back, and `calls` records what the list asked about - the candidate ids are
// the half of the contract worth asserting on.
const similar = vi.hoisted(() => ({
  matches: [] as { id: number; probability: number }[],
  calls: [] as [string, readonly number[]][]
}));
vi.mock('@hooks/use-similar-recipes', () => ({
  default: (query: string, ids: readonly number[]) => {
    similar.calls.push([query, ids]);
    return similar.matches;
  }
}));

beforeEach(() => {
  similar.matches = [];
  similar.calls = [];
});

const lastSimilarCall = () => similar.calls[similar.calls.length - 1];

import RecipeList from './index';

async function renderList(props: Partial<ComponentProps<typeof RecipeList>> = {}) {
  render(<RecipeList {...props} />);
  await userEvent.click(screen.getByRole('button', { name: /filter/i }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Vegetarian' })).toBeInTheDocument());
}

describe('RecipeList', () => {
  it('lists every recipe by default', async () => {
    await renderList();

    expect(screen.getByText("Shepherd's Pie")).toBeInTheDocument();
    expect(screen.getByText('Veggie Chilli')).toBeInTheDocument();
    expect(screen.getByText('Veggie Curry')).toBeInTheDocument();
  });

  it('filters by the search box, case-insensitively', async () => {
    await renderList();

    await userEvent.type(screen.getByPlaceholderText('Search...'), 'chilli');

    expect(screen.getByText('Veggie Chilli')).toBeInTheDocument();
    expect(screen.queryByText("Shepherd's Pie")).not.toBeInTheDocument();
    expect(screen.queryByText('Veggie Curry')).not.toBeInTheDocument();
  });

  it('filters by tag', async () => {
    await renderList();

    await userEvent.click(screen.getByRole('button', { name: /Vegetarian/ }));

    expect(screen.getByText('Veggie Chilli')).toBeInTheDocument();
    expect(screen.getByText('Veggie Curry')).toBeInTheDocument();
    expect(screen.queryByText("Shepherd's Pie")).not.toBeInTheDocument();
  });

  it('combines multiple selected tags with OR, not AND', async () => {
    await renderList();

    await userEvent.click(screen.getByRole('button', { name: 'Vegetarian' }));
    await userEvent.click(screen.getByRole('button', { name: 'Batch Cook' }));

    // Shepherd's Pie only has Batch Cook, Veggie Curry only has Vegetarian -
    // both should still show up since either tag is enough to match.
    expect(screen.getByText("Shepherd's Pie")).toBeInTheDocument();
    expect(screen.getByText('Veggie Chilli')).toBeInTheDocument();
    expect(screen.getByText('Veggie Curry')).toBeInTheDocument();
  });

  it('toggles a tag back off when clicked again', async () => {
    await renderList();

    await userEvent.click(screen.getByRole('button', { name: 'Vegetarian' }));
    await userEvent.click(screen.getByRole('button', { name: 'Vegetarian' }));

    expect(screen.getByText("Shepherd's Pie")).toBeInTheDocument();
    expect(screen.getByText('Veggie Chilli')).toBeInTheDocument();
    expect(screen.getByText('Veggie Curry')).toBeInTheDocument();
  });

  it('combines search and tag filters', async () => {
    await renderList();

    await userEvent.click(screen.getByRole('button', { name: /Vegetarian/ }));
    await userEvent.type(screen.getByPlaceholderText('Search...'), 'curry');

    expect(screen.getByText('Veggie Curry')).toBeInTheDocument();
    expect(screen.queryByText('Veggie Chilli')).not.toBeInTheDocument();
  });

  it('applies an externally supplied filterFn on top of the built-in filters', async () => {
    await renderList({ filterFn: ({ id }) => id !== 1 });

    expect(screen.queryByText("Shepherd's Pie")).not.toBeInTheDocument();
    expect(screen.getByText('Veggie Chilli')).toBeInTheDocument();
  });

  it('moves selected recipes to the top of the list', async () => {
    await renderList({ selectedIds: { '3': true } });

    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Veggie Curry');
  });

  it('marks selected recipes as checked, and leaves others unmarked', async () => {
    await renderList({ selectedIds: { '3': true } });

    expect(screen.getByText('Veggie Curry').closest('li')!.className).toMatch(/checked/);
    expect(screen.getByText("Shepherd's Pie").closest('li')!.className).not.toMatch(/checked/);
  });

  it('tells assistive technology which recipes are selected', async () => {
    await renderList({ selectedIds: { '3': true } });

    expect(screen.getByRole('checkbox', { name: 'Veggie Curry' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: "Shepherd's Pie" })).not.toBeChecked();
  });

  describe('Similar Recipes', () => {
    it('shows nothing extra when there are none', async () => {
      await renderList();

      await userEvent.type(screen.getByPlaceholderText('Search...'), 'curry');

      expect(screen.queryByText('Similar recipes')).not.toBeInTheDocument();
      expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    });

    it('lists them beneath the Exact Matches, under a rule and a caption', async () => {
      similar.matches = [{ id: 2, probability: 0.9 }];
      await renderList();

      await userEvent.type(screen.getByPlaceholderText('Search...'), 'curry');

      const items = screen.getAllByRole('listitem');
      expect(items.map(item => item.textContent)).toEqual([
        expect.stringContaining('Veggie Curry'),
        expect.stringContaining('Veggie Chilli')
      ]);
      const section = screen.getByRole('region', { name: 'Similar recipes' });
      expect(section).toContainElement(screen.getByText('Veggie Chilli'));
      expect(section).not.toContainElement(screen.getByText('Veggie Curry'));
      expect(screen.getByRole('separator')).toBeInTheDocument();
    });

    it('asks only about Recipes that did not exact-match', async () => {
      await renderList();

      await userEvent.type(screen.getByPlaceholderText('Search...'), 'curry');

      expect(lastSimilarCall()).toEqual(['curry', [1, 2]]);
    });

    it('lets the Tag filter narrow the candidates too', async () => {
      await renderList();

      await userEvent.click(screen.getByRole('button', { name: 'Vegetarian' }));
      await userEvent.type(screen.getByPlaceholderText('Search...'), 'curry');

      // Shepherd's Pie is not Vegetarian, so it is not a candidate for a
      // vegetarian curry either.
      expect(lastSimilarCall()).toEqual(['curry', [2]]);
    });

    it('drops the rule, keeping the caption, when nothing exact-matched', async () => {
      similar.matches = [{ id: 3, probability: 0.8 }];
      await renderList();

      await userEvent.type(screen.getByPlaceholderText('Search...'), 'stew');

      expect(screen.getByRole('region', { name: 'Similar recipes' })).toContainElement(screen.getByText('Veggie Curry'));
      expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    });

    it('keeps the order it was given, most probable first', async () => {
      similar.matches = [{ id: 3, probability: 0.95 }, { id: 1, probability: 0.6 }];
      await renderList();

      await userEvent.type(screen.getByPlaceholderText('Search...'), 'stew');

      const items = screen.getAllByRole('listitem');
      expect(items[0]).toHaveTextContent('Veggie Curry');
      expect(items[1]).toHaveTextContent("Shepherd's Pie");
    });

    it('pins a selection within its own tranche, never above the line', async () => {
      similar.matches = [{ id: 2, probability: 0.9 }, { id: 1, probability: 0.7 }];
      await renderList({ selectedIds: { '1': true } });

      await userEvent.type(screen.getByPlaceholderText('Search...'), 'curry');

      const items = screen.getAllByRole('listitem');
      expect(items.map(item => item.textContent)).toEqual([
        expect.stringContaining('Veggie Curry'),
        expect.stringContaining("Shepherd's Pie"),
        expect.stringContaining('Veggie Chilli')
      ]);
    });

    it('shows nothing for a match that is no longer a candidate', async () => {
      // An answer for "curry" naming Veggie Curry - which is an Exact Match,
      // so it must not appear twice.
      similar.matches = [{ id: 3, probability: 0.9 }];
      await renderList();

      await userEvent.type(screen.getByPlaceholderText('Search...'), 'curry');

      expect(screen.getAllByText('Veggie Curry')).toHaveLength(1);
      expect(screen.queryByText('Similar recipes')).not.toBeInTheDocument();
    });
  });

  // Only for a Recipe that is on the list, which is what an entry in `people`
  // means: ticked and still waiting for the API is not there yet.
  it('offers the number of people only for a recipe on the list', async () => {
    const onPeopleChange = vi.fn();
    const handleRecipeSelect = vi.fn();
    await renderList({ selectedIds: { '1': true, '2': true }, people: { '1': 4, '3': 2 }, onPeopleChange, handleRecipeSelect });

    expect(screen.getAllByRole('group', { name: /^People for/ })).toHaveLength(1);
    const stepper = within(screen.getByRole('group', { name: "People for Shepherd's Pie" }));
    expect(stepper.getByText('4')).toBeInTheDocument();

    await userEvent.click(stepper.getByRole('button', { name: 'One more person' }));
    await userEvent.click(stepper.getByRole('button', { name: 'One fewer person' }));

    expect(onPeopleChange.mock.calls).toEqual([[1, 5], [1, 3]]);
    expect(handleRecipeSelect).not.toHaveBeenCalled();
  });

  it('does not go below one person', async () => {
    await renderList({ selectedIds: { '1': true }, people: { '1': 1 }, onPeopleChange: vi.fn() });

    expect(screen.getByRole('button', { name: 'One fewer person' })).toBeDisabled();
  });
});
