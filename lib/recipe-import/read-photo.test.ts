import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('../openai-client', () => ({
  openai: { responses: { create: vi.fn(), retrieve: vi.fn() } },
  EXTRACTION_MODEL: 'test-model'
}));
vi.mock('./known-names', () => ({ fetchKnownNames: vi.fn(async () => ({ knownIngredients: ['Celery'], knownUnits: ['gram'] })) }));

import { openai } from '../openai-client';
import { fetchKnownNames } from './known-names';
import { photoResult, startReading } from './read-photo';

const create = openai.responses.create as unknown as Mock;
const retrieve = openai.responses.retrieve as unknown as Mock;

const answered = (mode: string, answer: unknown) =>
  retrieve.mockResolvedValue({ status: 'completed', metadata: { mode }, output_text: JSON.stringify(answer) });

beforeEach(() => {
  create.mockReset().mockResolvedValue({ id: 'resp_1' });
  retrieve.mockReset();
  vi.mocked(fetchKnownNames).mockClear();
});

describe('startReading', () => {
  it('has the model read the photo in the background, and returns its id', async () => {
    expect(await startReading('recipes', 'abc')).toBe('resp_1');

    const [request] = create.mock.calls[0];
    expect(request).toMatchObject({ background: true, metadata: { mode: 'recipes' } });
    expect(request.input[0].content[0].text).toContain('Celery');
    expect(request.input[0].content[1].image_url).toBe('data:image/jpeg;base64,abc');
  });

  it('does not look up canonical names to read a method', async () => {
    await startReading('method', 'abc');
    expect(fetchKnownNames).not.toHaveBeenCalled();
  });
});

describe('photoResult', () => {
  it.each(['queued', 'in_progress'])('is still reading while the model is %s', async (status) => {
    retrieve.mockResolvedValue({ status, metadata: { mode: 'recipes' } });
    expect(await photoResult('resp_1')).toEqual({ status: 'reading' });
  });

  it.each([
    ['method', { method: '1. Beat the eggs' }, { method: '1. Beat the eggs' }],
    ['recipes', { recipes: [] }, { recipes: [] }],
    [
      'inventory',
      { items: [{ name: 'celery', quantity: '1', unit: '', location: 'fridge', unsure: false }], newIngredients: [] },
      { items: [{ name: 'Celery', quantity: '1', unit: '', location: 'fridge', unsure: false }] },
    ],
  ])('returns what was read for %s', async (mode, answer, result) => {
    answered(mode, answer);
    expect(await photoResult('resp_1')).toEqual({ status: 'done', result });
  });

  it('fails when the model did, and for a response that is not a photo', async () => {
    retrieve.mockResolvedValue({ status: 'failed', metadata: { mode: 'recipes' } });
    expect(await photoResult('resp_1')).toEqual({ status: 'failed' });

    retrieve.mockResolvedValue({ status: 'completed', metadata: {}, output_text: '{}' });
    expect(await photoResult('resp_2')).toEqual({ status: 'failed' });
  });
});
