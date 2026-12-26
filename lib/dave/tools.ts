// Tool functions for Dave to interact with the existing Big Shop APIs

import type OpenAI from 'openai';
import type { ListIngredient, Recipe, RecipeOverview, RecipeSummary, ShoppingList, SimilarMatch } from '../../types/models';
import type { ListStep, MealPlan, PlannedMeal, RecipeSuggestion } from './types';
import { serverApiHost } from '../api-host';
import { withTraceHeaders } from '../telemetry/propagate';
import { toolSpan } from '../telemetry/tool-span';
import { recordWarning, safeErrorMessage } from '../telemetry/span';

// Where these tools reach the Go API.
//
// API_HOST_INTERNAL, not NEXT_PUBLIC_API_HOST: these run in a Netlify function,
// where the latter's production value is a relative path (see lib/api-host.ts).
// Going direct to Fly also skips a leg - the alternative is us-east-2 ->
// Netlify's edge -> Frankfurt, on several calls per turn.
export function toolApiHost(useMockApi: boolean): string | undefined {
  return useMockApi ? 'http://localhost:3001' : serverApiHost();
}

type Api = <T>(method: string, path: string, body?: unknown) => Promise<T>;

function apiFor(authToken: string, useMockApi: boolean): Api {
  return async <T>(method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (!useMockApi) {
      headers['Authorization'] = `Bearer ${authToken}`;
    }
    const response = await fetch(`${toolApiHost(useMockApi)}${path}`, {
      method,
      headers: withTraceHeaders(headers),
      ...(body !== undefined && { body: JSON.stringify(body) })
    });
    if (!response.ok) {
      throw new Error(`API request failed: ${response.status}`);
    }
    return await response.json() as T;
  };
}

export interface ToolResult {
  success: boolean;
  message?: string;
  error?: string;
  // How to reverse what this call changed, in the order it changed it. Taken off
  // before the model sees the result.
  undo?: ListStep[];
  // Set by propose_plan, for the panel to draw.
  plan?: MealPlan;
  // Set by find_new_recipes, for the panel to draw.
  suggestions?: RecipeSuggestion[];
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/**
 * Search the user's Recipes: those whose name contains the query, then the
 * Similar Recipes the Your Recipes page would list under them.
 */
async function searchRecipes({ query = '', tags = '' }: { query?: string; tags?: string }, api: Api) {
  const all = (await api<RecipeSummary[] | null>('GET', '/recipes')) ?? [];
  const term = query.trim().toLowerCase();
  const tag = tags.trim().toLowerCase();

  const inView = all.filter(recipe => !tag || recipe.tags?.some(t => t.toLowerCase().includes(tag)));
  const exact = inView.filter(recipe => recipe.name.toLowerCase().includes(term));
  const rest = inView.filter(recipe => !exact.includes(recipe));

  const found = [...exact, ...await similarRecipes(term, rest, api)];
  return {
    success: true,
    recipes: found.map(({ id, name, tags }) => ({ id: String(id), name, tags })),
    message: `Found ${found.length} recipes`
  };
}

async function similarRecipes(query: string, candidates: RecipeSummary[], api: Api): Promise<RecipeSummary[]> {
  // The API's own limits on a search and on how many Recipes it will judge.
  if (query.length < 3 || query.length > 100 || !candidates.length || candidates.length > 1000) return [];
  try {
    const { matches } = await api<{ matches: SimilarMatch[] | null }>('POST', '/recipes/similar', {
      query, candidateIds: candidates.map(recipe => recipe.id)
    });
    return (matches ?? []).flatMap(match => candidates.filter(recipe => recipe.id === match.id));
  } catch (error) {
    // Similar Recipes only ever add to a search, so without them it still answers.
    recordWarning('similar recipes failed', safeErrorMessage(error));
    return [];
  }
}

async function getRecipeDetails({ recipeId }: { recipeId: string }, api: Api) {
  return { success: true, recipe: await api<Recipe>('GET', `/recipe/${encodeURIComponent(recipeId)}`) };
}

const history = ({ timesAdded, daysSinceAdded }: RecipeOverview) =>
  daysSinceAdded === undefined ? 'never used' : `used ${timesAdded}x, last ${daysSinceAdded} days ago`;

/**
 * Every Recipe, one line each. A line rather than an object, because the whole
 * collection goes to the model and the repeated keys would be most of it.
 */
async function getAllRecipes(_: unknown, api: Api) {
  const recipes = (await api<RecipeOverview[] | null>('GET', '/recipes/overview')) ?? [];
  return {
    success: true,
    format: 'id | name | tags | serves | how often it has been put on the shopping list | ingredients',
    recipes: recipes.map(recipe => [
      recipe.id,
      recipe.name,
      (recipe.tags ?? []).join(', ') || '-',
      `serves ${recipe.serves}`,
      history(recipe),
      (recipe.ingredients ?? []).join(', ') || 'no ingredients saved'
    ].join(' | '))
  };
}

// The API sends null for an empty map or list in a few places.
async function readList(api: Api) {
  const list = await api<Partial<ShoppingList> | null>('GET', '/shopping-list');
  return listState(list);
}

function listState(list: Partial<ShoppingList> | null) {
  return {
    recipes: (list?.recipes ?? []).map(String),
    people: list?.people ?? {},
    ingredients: list?.ingredients ?? {},
    extras: list?.extras ?? {}
  };
}

const amount = (item: ListIngredient) =>
  (item.amounts ?? []).map(({ quantity, unit }) => `${quantity} ${unit}`.trim()).join(' + ');

async function getShoppingList(_: unknown, api: Api) {
  const [list, recipes] = await Promise.all([readList(api), api<RecipeSummary[] | null>('GET', '/recipes')]);
  const names = new Map((recipes ?? []).map(recipe => [String(recipe.id), recipe.name]));
  return {
    success: true,
    recipes: list.recipes.map(id => ({ id, name: names.get(id), people: list.people[id] })),
    ingredients: Object.entries(list.ingredients).map(([name, item]) => ({ name, amount: amount(item), bought: item.isBought })),
    extraItems: Object.entries(list.extras).map(([name, item]) => ({ name, bought: item.isBought }))
  };
}

/**
 * The Shopping List as it stands, for the start of a turn. Undefined if it could
 * not be read: Dave can still answer, and has get_shopping_list to try again.
 */
export async function currentShoppingList(authToken: string, useMockApi = false) {
  try {
    const { recipes, ingredients, extraItems } = await getShoppingList({}, apiFor(authToken, useMockApi));
    return { recipes, ingredients, extraItems };
  } catch (error) {
    recordWarning('reading the shopping list for Dave failed', safeErrorMessage(error));
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Changing the Shopping List
//
// Each pushes the reverse of a change onto `undo` as soon as the change is made,
// so a call that fails halfway can still be undone.
// ---------------------------------------------------------------------------

interface RecipePeople { recipeId: string; people: number }

const isPeople = (people: unknown) => Number.isInteger(people) && Number(people) >= 1 && Number(people) <= 99;

async function setPeople(wanted: RecipePeople[], current: Record<string, number>, api: Api, undo: ListStep[], isNew: (id: string) => boolean = () => false) {
  // One at a time: each recomputes the whole list.
  for (const { recipeId, people } of wanted) {
    if (current[recipeId] === people) continue;
    await api('PATCH', '/shopping-list/people', { recipeId: Number(recipeId), people });
    // Undoing the add takes the number with it.
    if (!isNew(recipeId) && current[recipeId]) {
      undo.push({ name: 'set_recipe_people', arguments: { recipeId, people: current[recipeId] } });
    }
  }
}

async function createShoppingList({ recipeIds, people = [] }: { recipeIds: string[]; people?: RecipePeople[] }, api: Api, undo: ListStep[]) {
  if (people.some(p => !isPeople(p.people))) throw new Error('people must be from 1 to 99');
  let list = await readList(api);
  const wanted = [...new Set(recipeIds.map(String))];
  const added = wanted.filter(id => !list.recipes.includes(id));

  if (added.length) {
    // The API replaces every Recipe on the list with the ones it is sent, which
    // is why failing to read the list has to stop this.
    list = listState(await api<ShoppingList>('POST', '/shopping-list', [...list.recipes, ...added]));
    undo.push({ name: 'remove_recipes', arguments: { recipeIds: added } });
  }
  await setPeople(
    people.map(p => ({ ...p, recipeId: String(p.recipeId) })).filter(p => wanted.includes(p.recipeId)),
    list.people, api, undo, id => added.includes(id)
  );

  const already = wanted.length - added.length;
  return {
    success: true,
    message: `Added ${added.length} recipes to the shopping list${already ? `; ${already} were already on it` : ''}. It now has ${list.recipes.length}.`
  };
}

async function removeRecipes({ recipeIds }: { recipeIds: string[] }, api: Api, undo: ListStep[]) {
  const before = await readList(api);
  const removed = before.recipes.filter(id => recipeIds.map(String).includes(id));
  if (!removed.length) throw new Error('None of those recipes are on the shopping list');

  const after = listState(await api<ShoppingList>('POST', '/shopping-list', before.recipes.filter(id => !removed.includes(id))));

  // Undone last to first: the Recipes come back, and then their ticks.
  const ticked = Object.keys(before.ingredients).filter(name => before.ingredients[name].isBought && !after.ingredients[name]);
  if (ticked.length) undo.push({ name: 'mark_items_bought', arguments: { names: ticked, bought: true } });
  undo.push({ name: 'create_shopping_list', arguments: {
    recipeIds: removed,
    people: removed.filter(id => before.people[id]).map(recipeId => ({ recipeId, people: before.people[recipeId] }))
  } });
  return { success: true, message: `Removed ${removed.length} recipes. ${after.recipes.length} are left on the list.` };
}

async function setRecipePeople({ recipeId, people }: RecipePeople, api: Api, undo: ListStep[]) {
  if (!isPeople(people)) throw new Error('people must be from 1 to 99');
  const list = await readList(api);
  if (!list.recipes.includes(String(recipeId))) throw new Error('That recipe is not on the shopping list');
  await setPeople([{ recipeId: String(recipeId), people }], list.people, api, undo);
  return { success: true, message: `That recipe is now for ${people} people` };
}

// The API matches an item's name exactly, and says it worked if nothing matched.
function matchNames(names: string[], available: string[]) {
  const found: string[] = [];
  const notFound: string[] = [];
  for (const name of new Set(names.map(name => name.trim()))) {
    const match = available.find(item => item.toLowerCase() === name.toLowerCase());
    if (match === undefined) notFound.push(name);
    else found.push(match);
  }
  return { found, notFound };
}

async function markItemsBought({ names, bought = true }: { names: string[]; bought?: boolean }, api: Api, undo: ListStep[]) {
  const list = await readList(api);
  const items = { ...list.extras, ...list.ingredients };
  const { found, notFound } = matchNames(names, Object.keys(items));
  if (!found.length) throw new Error('None of those are on the shopping list. Use the names get_shopping_list returns.');

  for (const name of found.filter(name => items[name].isBought !== bought)) {
    await api('PATCH', '/shopping-list/buy', { name, isBought: bought });
    undo.push({ name: 'mark_items_bought', arguments: { names: [name], bought: !bought } });
  }
  return { success: true, marked: found, notFound };
}

async function addExtraItems({ names }: { names: string[] }, api: Api, undo: ListStep[]) {
  const list = await readList(api);
  const { found, notFound } = matchNames(names, [...Object.keys(list.ingredients), ...Object.keys(list.extras)]);
  const added = notFound.filter(Boolean);
  for (const name of added) {
    await api('POST', '/shopping-list/extra', { name, isBought: false });
    undo.push({ name: 'remove_extra_items', arguments: { names: [name] } });
  }
  return { success: true, added, alreadyOnList: found };
}

async function removeExtraItems({ names }: { names: string[] }, api: Api, undo: ListStep[]) {
  const { extras } = await readList(api);
  const { found, notFound } = matchNames(names, Object.keys(extras));
  if (!found.length) throw new Error('None of those are extra items on the shopping list');
  for (const name of found) {
    await api('POST', '/shopping-list/extra/remove', { name });
    if (extras[name].isBought) undo.push({ name: 'mark_items_bought', arguments: { names: [name], bought: true } });
    undo.push({ name: 'add_extra_items', arguments: { names: [name] } });
  }
  return { success: true, removed: found, notFound };
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

interface ProposedMeal {
  recipeId: string;
  day?: string | null;
  people?: number | null;
  alternativeIds?: string[] | null;
}

/** Turn the model's choice of ids into the plan the panel draws. Changes nothing. */
async function proposePlan({ meals }: { meals: ProposedMeal[] }, api: Api) {
  if (!Array.isArray(meals) || !meals.length || meals.length > 21) throw new Error('A plan needs from 1 to 21 meals');
  const recipes = (await api<RecipeOverview[] | null>('GET', '/recipes/overview')) ?? [];
  const byId = new Map(recipes.map(({ id, name, serves }) => [String(id), { id: String(id), name, serves }]));

  const used = new Set<string>();
  // Named by position: these messages also go on the trace, and what the model
  // passed as an id could be anything the user wrote.
  for (const [index, { recipeId }] of meals.entries()) {
    const id = String(recipeId);
    if (!byId.has(id)) throw new Error(`Meal ${index + 1} has an unknown recipeId. Use the ids get_all_recipes returns.`);
    if (used.has(id)) throw new Error(`Meal ${index + 1} repeats an earlier recipe. Pick a different one.`);
    used.add(id);
  }

  const planned = meals.map(({ recipeId, day, people, alternativeIds }): PlannedMeal => {
    // No Recipe is offered in two places, so Swap can never plan one twice.
    const alternatives = (alternativeIds ?? []).map(String).filter(id => {
      if (!byId.has(id) || used.has(id)) return false;
      used.add(id);
      return true;
    });
    return {
      ...(day && { day }),
      ...(isPeople(people) && { people: Number(people) }),
      options: [String(recipeId), ...alternatives].map(id => byId.get(id)!),
      chosen: 0
    };
  });
  return { success: true, message: 'The user can see the plan. Nothing is on their list yet.', plan: { meals: planned } };
}

// ---------------------------------------------------------------------------
// Finding new Recipes
// ---------------------------------------------------------------------------

// Enough to show a household's taste.
const MAX_TASTE_RECIPES = 150;

async function findNew({ request, alreadySuggested = [] }: { request: string; alreadySuggested?: string[] }, api: Api) {
  if (!request?.trim()) throw new Error('request is required');
  const recipes = (await api<RecipeOverview[] | null>('GET', '/recipes/overview')) ?? [];
  const theirRecipes = recipes
    .toSorted((a, b) => b.timesAdded - a.timesAdded)
    .slice(0, MAX_TASTE_RECIPES)
    .map(recipe => recipe.name);

  // Loaded when used, because it needs an OpenAI key and /api/dave/apply, which
  // also imports this file, does not.
  const { findNewRecipes } = await import('./new-recipes');
  const { suggestions, searches } = await findNewRecipes({ request, theirRecipes, alreadySuggested });
  if (!suggestions.length) throw new Error('No recipes were found that the app could import');
  return { success: true, message: 'The user can see these, each with an Import button.', suggestions, searches };
}

// ---------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------

const recipeIds = {
  type: 'array',
  items: { type: 'string' },
  description: 'Recipe ids, from search_recipes, get_all_recipes or get_shopping_list.'
};
const itemNames = (description: string) => ({ type: 'array', items: { type: 'string' }, description });
const peopleCount = { type: 'integer', minimum: 1, maximum: 99 };

const tool = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): OpenAI.ChatCompletionTool => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } }
});

export const availableTools: OpenAI.ChatCompletionTool[] = [
  tool('search_recipes',
    'Search the user\'s recipes by name or by meaning: "curry" also finds Rogan Josh. Leave query out to list every recipe.', {
      query: { type: 'string', description: 'A dish, cuisine, style or main ingredient, such as "curry", "Thai" or "chicken".' },
      tags: { type: 'string', enum: ['Vegetarian', 'Batch Cook'], description: 'Only recipes with this tag. No other tags exist.' }
    }),
  tool('get_all_recipes',
    'Get every recipe with its main ingredients, how many it serves, and how often and how recently it was used. Use this to plan meals, to use up an ingredient, or to answer what they cook most or have not had lately.'),
  tool('get_recipe_details', 'Get one recipe in full, with quantities and method.', {
    recipeId: { type: 'string', description: 'The recipe\'s id' }
  }, ['recipeId']),
  tool('get_shopping_list',
    'Get what is on the shopping list now: recipes and how many people each is for, ingredients, and extra items.'),
  tool('propose_plan',
    'Show the user a plan of several meals as a card, with a button to swap each meal and one to add them all to the shopping list. Use it whenever they ask for a plan or for several meals, and again to change a plan. It changes nothing on the list. Your turn ends once it is shown.', {
      note: { type: 'string', description: 'One or two short sentences shown above the card, such as why these. Do not list the meals: the card does.' },
      meals: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            recipeId: { type: 'string' },
            day: { type: 'string', description: 'Such as "Mon". Only if the user plans by day or named one.' },
            people: { ...peopleCount, description: 'Only if the user said how many. Otherwise it is what the recipe serves.' },
            alternativeIds: { type: 'array', items: { type: 'string' }, description: 'Two or three other recipes that would suit this meal, for the swap button. None may be used elsewhere in the plan. What they asked for applies to these too, and so does avoiding what they used lately.' }
          },
          required: ['recipeId', 'alternativeIds']
        }
      }
    }, ['note', 'meals']),
  tool('find_new_recipes',
    'Search the web for recipes the user does not have yet, and show a few as a card with a link and an Import button for each. It already knows what they cook. Use it only when they want something new or from the internet, or say yes to your offer to look online. It is slow and costs money, so call it once per message, with everything they want in one request. Your turn ends once the card is shown.', {
      note: { type: 'string', description: 'One short sentence shown above the card. You have not seen the results, so do not name any or say how many. If they mentioned an allergy, tell them to check each recipe.' },
      request: { type: 'string', description: 'What to look for, with every limit they gave, such as "a quick vegetarian curry, no nuts". About the food only, nothing personal.' },
      alreadySuggested: { type: 'array', items: { type: 'string' }, description: 'Names of recipes you have already suggested from the web in this conversation.' }
    }, ['note', 'request']),
  tool('create_shopping_list',
    'Add recipes to the shopping list, keeping what is already on it. Use it whenever the user wants recipes added, however casually they say so.', {
      recipeIds,
      people: {
        type: 'array',
        items: { type: 'object', properties: { recipeId: { type: 'string' }, people: peopleCount }, required: ['recipeId', 'people'] },
        description: 'Only for recipes the user said a number of people for.'
      }
    }, ['recipeIds']),
  tool('remove_recipes', 'Take recipes off the shopping list, with the ingredients only they needed.', { recipeIds }, ['recipeIds']),
  tool('set_recipe_people', 'Change how many people a recipe already on the shopping list is for. Its quantities are scaled.', {
    recipeId: { type: 'string' }, people: peopleCount
  }, ['recipeId', 'people']),
  tool('mark_items_bought',
    'Tick items off the shopping list, or untick them. Use it when the user has bought something or already has it at home. Get the exact names from get_shopping_list first.', {
      names: itemNames('Names of items on the list'),
      bought: { type: 'boolean', description: 'false to untick. Defaults to true.' }
    }, ['names']),
  tool('add_extra_items', 'Add things that are not part of a recipe to the shopping list, such as milk or bin bags.', {
    names: itemNames('One name per item. Put any quantity in the name, such as "2 pints of milk".')
  }, ['names']),
  tool('remove_extra_items', 'Remove extra items from the shopping list. Ingredients that came from a recipe cannot be removed this way; tick them off instead.', {
    names: itemNames('Names of extra items on the list')
  }, ['names'])
];

type ReadTool = (args: any, api: Api) => Promise<ToolResult>;
type WriteTool = (args: any, api: Api, undo: ListStep[]) => Promise<ToolResult>;

const readTools: Record<string, ReadTool> = {
  search_recipes: searchRecipes,
  get_all_recipes: getAllRecipes,
  get_recipe_details: getRecipeDetails,
  get_shopping_list: getShoppingList,
  propose_plan: proposePlan,
  find_new_recipes: findNew
};

const writeTools: Record<string, WriteTool> = {
  create_shopping_list: createShoppingList,
  remove_recipes: removeRecipes,
  set_recipe_people: setRecipePeople,
  mark_items_bought: markItemsBought,
  add_extra_items: addExtraItems,
  remove_extra_items: removeExtraItems
};

export const changesList = (toolName: string) => Object.hasOwn(writeTools, toolName);

// Execute tool calls
//
// The one place every tool call passes through, so the span is taken here. Each
// tool's own fetch then runs inside it, which is what gives the traceparent
// something to name - and what makes the Go API's server span, and the `otelsql`
// query spans beneath it, hang off the tool that caused them.
//
// An unknown tool throws before a span is started. It is a programming error in
// availableTools rather than something that happened to a request, and there is
// nothing about it worth a trace.
export async function executeToolCall(toolName: string, args: any, authToken: string, useMockApi = false): Promise<ToolResult> {
  const isWrite = changesList(toolName);
  if (!isWrite && !Object.hasOwn(readTools, toolName)) {
    throw new Error(`Unknown tool: ${toolName}`);
  }
  const api = apiFor(authToken, useMockApi);
  return await toolSpan(toolName, async () => {
    const undo: ListStep[] = [];
    let result: ToolResult;
    try {
      result = isWrite ? await writeTools[toolName](args, api, undo) : await readTools[toolName](args, api);
    } catch (error) {
      result = { success: false, error: safeErrorMessage(error), message: `${toolName} did not finish` };
    }
    return undo.length ? { ...result, undo } : result;
  });
}
