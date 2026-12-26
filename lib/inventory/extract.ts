import { openai, EXTRACTION_MODEL } from '../openai-client';
import {
  buildRequestInput, ingredientNameRules, newIngredientRules, PHOTO_REQUEST, SCHEMA, toIngredients,
  type ExtractInput,
} from '../recipe-import/extract';
import { recordTokenUsage } from '../telemetry/metrics';
import { llmSpan } from '../telemetry/llm-span';
import { PLACES, type PhotographedItem } from './items';

const ITEMS_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          quantity: { type: 'string' },
          unit: { type: 'string' },
          location: { type: 'string', enum: PLACES },
          unsure: { type: 'boolean' },
        },
        required: ['name', 'quantity', 'unit', 'location', 'unsure'],
        additionalProperties: false,
      },
    },
    newIngredients: SCHEMA.properties.newIngredients,
  },
  required: ['items', 'newIngredients'],
  additionalProperties: false,
};

const buildInstructions = (knownIngredients: string[], knownUnits: string[]) => `
    This is a photo of food somebody has at home, such as an open fridge, a cupboard shelf or
    shopping on a worktop. List the food and drink in it, so that they can check the list and keep
    it as a record of what they have. These names are later matched against the ingredients in
    their recipes.

    - items: one entry for each different food or drink you can see. Put several of the same thing
      in one entry. Ignore everything that is not food or drink, including pet food, medicine,
      cleaning products and crockery. Return an empty array if there is no food in the photo.
    - name: what it is, never the brand: a jar of Hellmann's is "mayonnaise". For a branded product
      with no plain name of its own, say what kind of thing it is. Tinned, dried and frozen foods
      are not the fresh one, so say which it is: a tin of peaches is "tinned peach", not "peach".
    - unsure: true if you are not confident what it is, because it is blurred, partly hidden, in an
      unlabelled container or could be one of several things. Give your best guess as the name.
      Leave out anything you could only guess at blindly. Never add something because a kitchen
      usually has it: only list what is visible.
    - quantity and unit: only what the photo shows, as a decimal number and one of the units below.
        * Loose things you can count: the count, with an empty unit. 3 lemons is "3" and "".
        * Tins and cans, drinks included: how many, with the unit "tin", never "can".
        * Other packaging with a weight or volume you can read on it: the total, in grams or
          millilitres. Two 500g packets of pasta are "1000" and "gram".
        * Other packaging: how many of the container, such as "1" and "bottle".
        * If you can't count it or read it, use an empty quantity and an empty unit. Never estimate
          a weight by eye.
    - units: ${knownUnits.filter(Boolean).join(', ') || 'gram, kilogram, millilitre, litre, tin, packet, bottle'}.
      Use a new one, lowercase and singular, only when none of these fits, such as "jar".
    - location: where it is kept: "fridge", "freezer" or "cupboard". Go by what the photo shows. For
      food on a worktop or in a bag, use where it is normally kept.
${ingredientNameRules(knownIngredients)}${newIngredientRules(knownIngredients)}`;

// The food in one photo of a cupboard, fridge or freezer.
export async function extractInventory({ input, knownIngredients, knownUnits }: {
  input: ExtractInput;
  knownIngredients: string[];
  knownUnits: string[];
}): Promise<PhotographedItem[]> {
  const response = await llmSpan(EXTRACTION_MODEL, 'extract_inventory', async () => {
    const r = await openai.responses.create({
      model: EXTRACTION_MODEL,
      input: buildRequestInput(input, buildInstructions(knownIngredients, knownUnits)),
      text: { format: { type: 'json_schema', name: 'inventory', schema: ITEMS_SCHEMA, strict: true } },
    }, PHOTO_REQUEST);
    recordTokenUsage(EXTRACTION_MODEL, r.usage);
    return r;
  });

  const { items, newIngredients }: { items: PhotographedItem[]; newIngredients: unknown[] } = JSON.parse(response.output_text);
  return toIngredients(items, newIngredients, knownIngredients)
    .filter(({ name }) => name)
    // The API refuses a whole batch for one amount it can't read.
    .map((item) => (Number(item.quantity) > 0 ? item : { ...item, quantity: '', unit: '' }));
}
