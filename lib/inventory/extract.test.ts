import { describe, expect, it, vi } from 'vitest';

// Constructs an OpenAI client when it loads, which needs a key.
vi.mock('../openai-client', () => ({ openai: {}, EXTRACTION_MODEL: 'test-model' }));

import { foodInPhoto } from './extract';

const item = (name: string, quantity = '', unit = '') => ({ name, quantity, unit, location: 'fridge', unsure: false });

const extract = (items: unknown[], newIngredients: unknown[] = []) =>
  foodInPhoto.result({ items, newIngredients }, ['Celery', 'milk']);

describe('foodInPhoto', () => {
  it('uses the catalog names, and keeps what is proposed for a new one', () => {
    const found = extract(
      [item('celery', '1'), item('oat milk', '1', 'litre')],
      [{ name: 'oat milk', baseUnit: 'millilitre', displayUnit: null, pantryStaple: false, unitSizes: [] }]
    );
    expect(found).toEqual([item('Celery', '1'), { ...item('oat milk', '1', 'litre'), baseUnit: 'millilitre' }]);
  });

  it('drops an amount the API would refuse, and an item with no name', () => {
    const found = extract([item('rice', 'some', 'bag'), item('milk', '0', 'litre'), item(' ')]);
    expect(found).toEqual([item('rice'), item('milk')]);
  });

  it('gives the model the known names', () => {
    const { instructions } = foodInPhoto.request({ knownIngredients: ['Celery', 'milk'], knownUnits: ['', 'tin'] });
    expect(instructions).toContain('Celery, milk');
  });
});
