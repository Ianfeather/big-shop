import type { ListIngredient } from '../types/models';

// Split out of components/shopping-list/ShoppingList so pages/list.tsx can
// ask the same question - whether the Shopping List has anything on it at
// all - without a second, hand-copied computation that could silently drift
// from the one ShoppingList itself renders against. Both now import this.
export function hasListItems(
  shoppingList: Record<string, ListIngredient>,
  extras: Record<string, ListIngredient>
): boolean {
  return !!Object.keys(shoppingList).length || !!Object.keys(extras).length;
}

// The name an Extra Item is on the list under, if it is there. "Milk" and "milk"
// are the same thing to a shopper, though the API stores them as typed.
export function findExtra(extras: Record<string, ListIngredient>, name: string): string | undefined {
  return Object.keys(extras).find(extra => extra.toLowerCase() === name.toLowerCase());
}
