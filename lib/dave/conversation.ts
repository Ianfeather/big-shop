import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { chosenOption, mealPeople, type MealPlan } from './types';

interface ChatMessage {
  role: string;
  content: string;
  plan?: MealPlan;
}

/**
 * The conversation as the model should see it.
 *
 * A plan is put back as the propose_plan call that made it, with the meals as
 * they stand now, so "not the prawns" or "add those" has recipe ids to work from
 * and reflects any the user has swapped. Each says whether it is on the Shopping
 * List, going by `listRecipeIds`: a plan accepted in words is never marked as
 * added. If the list could not be read, the mark is all there is to go on.
 *
 * The messages are request-body JSON. A malformed plan throws, and the route
 * answers that with an error.
 */
export function toModelMessages(messages: ChatMessage[], listRecipeIds?: string[]): ChatCompletionMessageParam[] {
  return messages.flatMap(({ role, content, plan }, index) => {
    const message = { role, content } as ChatCompletionMessageParam;
    if (!plan) return [message];

    const id = `plan_${index}`;
    const meals = plan.meals.map(meal => ({
      ...(meal.day && { day: meal.day }),
      recipeId: chosenOption(meal).id,
      name: chosenOption(meal).name,
      people: mealPeople(meal),
      onShoppingList: listRecipeIds ? listRecipeIds.includes(chosenOption(meal).id) : !!plan.added
    }));
    return [
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id, type: 'function', function: {
          name: 'propose_plan',
          arguments: JSON.stringify({ note: content, meals: meals.map(({ day, recipeId }) => ({ day, recipeId })) })
        } }]
      },
      {
        role: 'tool',
        tool_call_id: id,
        content: JSON.stringify({ planAsItStandsNow: meals })
      },
      message
    ];
  });
}

/** The date in words, so "Saturday" and "this week" mean something. */
export const today = () => new Intl.DateTimeFormat('en-GB', { dateStyle: 'full' }).format(new Date());
