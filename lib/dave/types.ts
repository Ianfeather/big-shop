// What Dave's API route sends the chat panel besides text. Types and small pure
// helpers only, because the browser imports this file.

/** One change to the Shopping List, as a tool call that can be replayed. */
export interface ListStep {
  name: string;
  arguments: Record<string, unknown>;
}

export interface PlanOption {
  id: string;
  name: string;
  serves: number;
}

export interface PlannedMeal {
  // Only when the user plans by day.
  day?: string;
  // Only when it differs from what the Recipe Serves.
  people?: number;
  // The Recipe chosen first, then what Swap moves through.
  options: PlanOption[];
  chosen: number;
}

export interface MealPlan {
  meals: PlannedMeal[];
  added?: boolean;
}

/** A Recipe on someone else's site, which the User can import. */
export interface RecipeSuggestion {
  name: string;
  url: string;
  site: string;
  why: string;
}

export const chosenOption = (meal: PlannedMeal): PlanOption => meal.options[meal.chosen];

export const mealPeople = (meal: PlannedMeal): number => meal.people ?? chosenOption(meal).serves;
