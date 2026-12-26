import type { Macros } from '../../types/models';

export interface ExtractedIngredient {
  name: string;
  quantity: string;
  unit: string;
  // Catalog metadata proposed for an ingredient this app has not seen before.
  // Declared here so that dropping it somewhere in the chain from extraction to
  // the save payload is a type error rather than a silent loss - which is how
  // two of the three Import Sources managed to lose it.
  baseUnit?: string;
  displayUnit?: string;
  unitSizes?: Record<string, number>;
  pantryStaple?: boolean;
  macros?: Macros;
}

export interface ExtractInput {
  type: 'text' | 'image';
  // Which Import Source produced this input. It selects between two materially
  // different prompts - see buildFieldRules in extract.js - so it is required
  // rather than optional: a new Source that forgets it would silently get the
  // scraped-page rules, which is the bug this distinction exists to fix.
  source: 'ingredient-list' | 'page';
  text?: string;
  base64?: string;
}

export interface ExtractedRecipe {
  name: string;
  method: string;
  // Absent when the source does not say how many people it feeds.
  serves?: number;
  ingredients: ExtractedIngredient[];
  tags: string[];
}

// An ingredient whose printed amount was hard to read. `ingredient` is its index
// in `ingredients`; `readings` is empty when it could not be read at all.
export interface Doubt {
  ingredient: number;
  readings: string[];
}

// Any of name, ingredients and method can be empty: a photo may show only part of
// a recipe.
export interface PhotographedRecipe extends ExtractedRecipe {
  doubts: Doubt[];
}

export interface ExtractedMethod {
  method: string;
}

export function extractRecipe(args: {
  input: ExtractInput;
  knownIngredients?: string[];
  knownUnits?: string[];
}): Promise<ExtractedRecipe>;

export function extractRecipesFromPhoto(args: {
  input: ExtractInput;
  knownIngredients?: string[];
  knownUnits?: string[];
}): Promise<PhotographedRecipe[]>;

// Method Import (see extract.js). No knownIngredients/knownUnits: it returns
// prose, so there is no name or unit for a canonical list to reconcile.
export function extractMethod(args: { input: ExtractInput }): Promise<ExtractedMethod>;
