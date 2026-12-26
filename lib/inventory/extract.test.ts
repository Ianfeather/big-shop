import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('../openai-client', () => ({
  openai: { responses: { create: vi.fn() } },
  EXTRACTION_MODEL: 'test-model'
}));

import { openai } from '../openai-client';
import { imageToInput } from '../recipe-import/photo';
import { extractInventory } from './extract';

const create = openai.responses.create as unknown as Mock;

const item = (name: string, quantity = '', unit = '') => ({ name, quantity, unit, location: 'fridge', unsure: false });

const extract = (items: unknown[], newIngredients: unknown[] = []) => {
  create.mockResolvedValue({ output_text: JSON.stringify({ items, newIngredients }) });
  return extractInventory({ input: imageToInput('abc'), knownIngredients: ['Celery', 'milk'], knownUnits: ['', 'tin'] });
};

beforeEach(() => create.mockReset());

describe('extractInventory', () => {
  it('uses the catalog names, and keeps what is proposed for a new one', async () => {
    const found = await extract(
      [item('celery', '1'), item('oat milk', '1', 'litre')],
      [{ name: 'oat milk', baseUnit: 'millilitre', displayUnit: null, pantryStaple: false, unitSizes: [] }]
    );
    expect(found).toEqual([item('Celery', '1'), { ...item('oat milk', '1', 'litre'), baseUnit: 'millilitre' }]);
  });

  it('drops an amount the API would refuse, and an item with no name', async () => {
    const found = await extract([item('rice', 'some', 'bag'), item('milk', '0', 'litre'), item(' ')]);
    expect(found).toEqual([item('rice'), item('milk')]);
  });

  it('sends the photo, the known names and one attempt', async () => {
    await extract([]);
    const [{ input }, options] = create.mock.calls[0];
    expect(input[0].content[1].image_url).toBe('data:image/jpeg;base64,abc');
    expect(input[0].content[0].text).toContain('Celery, milk');
    expect(options.maxRetries).toBe(0);
  });
});
