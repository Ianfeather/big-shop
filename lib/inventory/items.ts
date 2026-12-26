import type { InventoryItem } from '../../types/models';

export const PLACES = ['fridge', 'freezer', 'cupboard'] as const;
export type Place = (typeof PLACES)[number];

export const PLACE_NAMES: Record<Place, string> = { fridge: 'Fridge', freezer: 'Freezer', cupboard: 'Cupboard' };

// As a photo's reader returns it. `unsure` is about what the thing is, not how much
// of it there is.
export type PhotographedItem = InventoryItem & { unsure: boolean };

// An item read from a photo and not saved yet.
export type FoundItem = PhotographedItem & { key: string; chosen: boolean };

export const formatAmount = ({ quantity, unit }: Pick<InventoryItem, 'quantity' | 'unit'>) =>
  [quantity, unit].filter(Boolean).join(' ');

const same = (a: InventoryItem, b: InventoryItem) =>
  a.location === b.location && a.name.trim().toLowerCase() === b.name.trim().toLowerCase();

// What is already recorded for this item, whose amount saving it would replace.
export const recorded = (inventory: InventoryItem[], item: InventoryItem) =>
  inventory.find((existing) => same(existing, item));

// Adds what one photo showed. Photos of a kitchen overlap, so something found
// twice is one item and its amounts are not added up. An amount fills a gap, and a
// confident reading replaces an unsure one.
export function addFound(found: FoundItem[], items: PhotographedItem[]): FoundItem[] {
  const result = [...found];
  for (const item of items) {
    const index = result.findIndex((other) => same(other, item));
    if (index === -1) {
      // Left out until somebody says it is right.
      result.push({ ...item, key: crypto.randomUUID(), chosen: !item.unsure });
      continue;
    }
    const other = result[index];
    result[index] = {
      ...other,
      ...(other.quantity ? {} : { quantity: item.quantity, unit: item.unit }),
      ...(other.unsure && !item.unsure ? { unsure: false, chosen: true } : {}),
    };
  }
  return result;
}

// What the API takes, which refuses fields it does not know.
export function toSave({ key: _key, chosen: _chosen, unsure: _unsure, ...item }: FoundItem): InventoryItem {
  return item;
}
