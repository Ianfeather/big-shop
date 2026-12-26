import { describe, expect, it } from 'vitest';
import { addFound, recorded, toSave, type PhotographedItem } from './items';

const seen = (name: string, changes: Partial<PhotographedItem> = {}): PhotographedItem =>
  ({ name, quantity: '', unit: '', location: 'fridge', unsure: false, ...changes });

describe('addFound', () => {
  it('leaves an unsure item out until somebody chooses it', () => {
    const found = addFound([], [seen('milk'), seen('pesto', { unsure: true })]);
    expect(found.map(({ name, chosen }) => [name, chosen])).toEqual([['milk', true], ['pesto', false]]);
  });

  it('counts something in two overlapping photos once', () => {
    const first = addFound([], [seen('egg', { quantity: '6' })]);
    expect(addFound(first, [seen('Egg', { quantity: '4' })])).toMatchObject([{ name: 'egg', quantity: '6' }]);
  });

  it('takes the amount and the certainty from whichever photo has them', () => {
    const first = addFound([], [seen('pesto', { unsure: true })]);
    expect(addFound(first, [seen('pesto', { quantity: '1', unit: 'jar' })]))
      .toMatchObject([{ quantity: '1', unit: 'jar', unsure: false, chosen: true }]);
  });

  it('keeps the same food in two places apart', () => {
    expect(addFound([], [seen('butter'), seen('butter', { location: 'freezer' })])).toHaveLength(2);
  });
});

it('finds what is recorded whatever its capitals', () => {
  const saved = { id: 1, name: 'Celery', quantity: '1', unit: '', location: 'fridge' as const };
  expect(recorded([saved], seen('celery'))).toBe(saved);
  expect(recorded([saved], seen('celery', { location: 'freezer' }))).toBeUndefined();
});

it('saves what was proposed for a new ingredient, and nothing the API would refuse', () => {
  const [found] = addFound([], [seen('oat milk', { baseUnit: 'millilitre' })]);
  expect(toSave(found)).toEqual({ name: 'oat milk', quantity: '', unit: '', location: 'fridge', baseUnit: 'millilitre' });
});
