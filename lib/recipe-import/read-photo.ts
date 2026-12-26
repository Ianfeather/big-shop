// Reading a photo with the model.
//
// OpenAI does it in the background and the browser asks for the result, because a
// photo can take nearly 30 seconds and Netlify cuts a request off at 30.

import { openai, EXTRACTION_MODEL } from '../openai-client';
import { foodInPhoto } from '../inventory/extract';
import type { PhotographedItem } from '../inventory/items';
import { recordImportOutcome, recordTokenUsage } from '../telemetry/metrics';
import { llmSpan } from '../telemetry/llm-span';
import { buildRequestInput, methodInPhoto, recipesInPhoto, type PhotographedRecipe } from './extract';
import { fetchKnownNames } from './known-names';
import { imageToInput } from './photo';

const READERS = { recipes: recipesInPhoto, method: methodInPhoto, inventory: foodInPhoto };
const SOURCES = { recipes: 'photo', method: 'method-photo', inventory: 'inventory-photo' } as const;
const NO_NAMES = { knownIngredients: [], knownUnits: [] };

export type PhotoMode = keyof typeof READERS;

const isMode = (mode: unknown): mode is PhotoMode => typeof mode === 'string' && Object.hasOwn(READERS, mode);

// A method is prose, so there is no name in it to match to the catalog.
const namesFor = async (mode: PhotoMode) => (mode === 'method' ? NO_NAMES : fetchKnownNames());

/** Starts reading a photo, and returns the id to ask `photoResult` for. */
export async function startReading(mode: PhotoMode, base64: string): Promise<string> {
  const { instructions, schema } = READERS[mode].request(await namesFor(mode));
  const { id } = await llmSpan(EXTRACTION_MODEL, 'read_photo', () => openai.responses.create({
    model: EXTRACTION_MODEL,
    background: true,
    // What the photo was read for, so that the result is not taken for another kind.
    metadata: { mode },
    input: buildRequestInput(imageToInput(base64), instructions),
    text: { format: { type: 'json_schema', name: mode, schema, strict: true } },
  }, { timeout: 15_000, maxRetries: 0 }));
  return id;
}

export type PhotoResult =
  | { status: 'reading' }
  | { status: 'failed' }
  | { status: 'done'; result: { recipes: PhotographedRecipe[] } | { method: string } | { items: PhotographedItem[] } };

/** How the reading of a photo is getting on and, once it is done, what was in it. */
export async function photoResult(id: string): Promise<PhotoResult> {
  const response = await openai.responses.retrieve(id);
  const mode = response.metadata?.mode;
  if (!isMode(mode)) return { status: 'failed' };
  if (response.status === 'queued' || response.status === 'in_progress') return { status: 'reading' };

  recordTokenUsage(EXTRACTION_MODEL, response.usage);
  if (response.status !== 'completed') {
    recordImportOutcome(SOURCES[mode], 'error');
    return { status: 'failed' };
  }

  const { knownIngredients } = await namesFor(mode);
  const found = READERS[mode].result(JSON.parse(response.output_text), knownIngredients);
  recordImportOutcome(SOURCES[mode], found.length ? 'success' : 'empty');
  const key = { recipes: 'recipes', method: 'method', inventory: 'items' }[mode];
  return { status: 'done', result: { [key]: found } as Extract<PhotoResult, { status: 'done' }>['result'] };
}
