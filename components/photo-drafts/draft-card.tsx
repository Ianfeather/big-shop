import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Button from '@components/button';
import Message from '@components/message';
import PeopleStepper from '@components/people-stepper';
import Spinner from '@components/recipe-form/spinner';
import TagPill from '@components/tag-pill';
import useAuth from '@hooks/use-auth';
import useRecipe from '@hooks/use-recipe';
import useRecipes from '@hooks/use-recipes';
import useTags from '@hooks/use-tags';
import { recipeImported } from '../../lib/analytics/events';
import { apiGet, apiPost, apiPut } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { findByName, type DraftAction, type RecipeDraft } from '../../lib/recipe-import/drafts';
import type { CreatedResponse, Recipe } from '../../types/models';
import styles from './index.module.css';

interface DraftCardProps {
  draft: RecipeDraft;
  // The draft above this one, if there is one to join it to.
  previous?: RecipeDraft;
  // Whether this looks like the rest of `previous`.
  asksToJoin: boolean;
  dispatch: (action: DraftAction) => void;
  onEdit: () => void;
  onSaved: (recipe: { id: number; name: string }, message: string) => void;
}

const DraftCard = ({ draft, previous, asksToJoin, dispatch, onEdit, onSaved }: DraftCardProps) => {
  const { name, ingredients, method, serves, tags, doubts } = draft;
  const id = useId();
  const allTags = useTags();
  const [recipes] = useRecipes();
  const { getAccessTokenSilently } = useAuth();
  const queryClient = useQueryClient();
  const [chosenId, setChosenId] = useState<number>();

  // A page of instructions alone belongs to a Recipe that is already saved, or to
  // another photo. The name finds the first kind; without a match the cook picks.
  const methodOnly = !!method && !ingredients.length;
  const named = findByName(recipes, name);
  const existingId = named?.id ?? (methodOnly ? chosenId : undefined);
  const [existing] = useRecipe(existingId);
  const existingLoaded = existingId !== undefined && existing.id === existingId;
  const fillsMethod = existingLoaded && !!method && !existing.method;

  const title = name || 'this recipe';
  const change = (changes: Partial<RecipeDraft>) => dispatch({ type: 'changed', draftId: draft.id, changes });

  const create = useMutation({
    mutationFn: async () => apiPost<CreatedResponse>('/recipe', await getAccessTokenSilently(), {
      name, ingredients, method, serves, tags, notes: '', remoteUrl: '',
    }),
    onSuccess: (created) => {
      // The same as a save from the form: components/recipe-form/Form.tsx.
      queryClient.invalidateQueries({ queryKey: queryKeys.recipes });
      queryClient.invalidateQueries({ queryKey: queryKeys.units });
      recipeImported('photo');
      onSaved({ id: created.id, name }, 'Saved');
    },
  });

  const addMethod = useMutation({
    mutationFn: async (recipeId: number) => {
      const token = await getAccessTokenSilently();
      // A save replaces the whole Recipe, so it starts from what is stored now.
      const current = await apiGet<Recipe>(`/recipe/${recipeId}`, token);
      if (current.method) throw new Error(`${current.name} already has a method, so it was left alone.`);
      await apiPut('/recipe', token, { ...current, method });
      return current.name;
    },
    onSuccess: (recipeName, recipeId) => onSaved({ id: recipeId, name: recipeName }, 'Method added to'),
    onSettled: (_name, _error, recipeId) => queryClient.invalidateQueries({ queryKey: queryKeys.recipe(recipeId) }),
  });

  const saving = create.isPending || addMethod.isPending;
  const error = create.error ?? addMethod.error;

  return (
    <article className={styles.recipe} aria-label={title}>
      {asksToJoin && previous && (
        <div className={styles.question}>
          <p>Is this the rest of {previous.name || 'the recipe above'}?</p>
          <Button type="button" style="primary" disabled={saving} onClick={() => dispatch({ type: 'joined', draftId: draft.id })}>Yes, join them</Button>
          <Button type="button" disabled={saving} onClick={() => change({ separate: true })}>No</Button>
        </div>
      )}

      {draft.unnamed ? (
        <div className={styles.field}>
          <label htmlFor={`${id}-name`}>Recipe name</label>
          <input
            id={`${id}-name`}
            value={name}
            autoComplete="off"
            placeholder="The page doesn’t show one"
            onChange={(e) => change({ name: e.target.value })}
          />
        </div>
      ) : <h2 className={styles.name}>{name}</h2>}

      {existingLoaded && !fillsMethod && (
        <p className={styles.note}>
          You already have <a href={`/recipes/${existing.id}`} target="_blank" rel="noreferrer">{existing.name}</a>
          {method && existing.method ? ', with a method.' : '.'}
        </p>
      )}
      {fillsMethod && (
        <div className={styles.question}>
          <p>You already have {existing.name}, without a method.</p>
          <Button type="button" style="primary" disabled={saving} onClick={() => addMethod.mutate(existingId!)}>
            Add this method to it
            {addMethod.isPending && <Spinner />}
          </Button>
        </div>
      )}
      {methodOnly && !named && recipes.length > 0 && (
        <div className={styles.field}>
          <label htmlFor={`${id}-existing`}>Is this the method for a recipe you already have?</label>
          <select id={`${id}-existing`} value={chosenId ?? ''} onChange={(e) => setChosenId(Number(e.target.value) || undefined)}>
            <option value="">No, it’s new</option>
            {recipes.map((recipe) => <option key={recipe.id} value={recipe.id}>{recipe.name}</option>)}
          </select>
        </div>
      )}

      {doubts.map((doubt) => {
        const { name: ingredient, unit } = ingredients[doubt.ingredient];
        return (
          <div key={doubt.ingredient} className={styles.question}>
            <p>
              {doubt.readings.length
                ? `The amount of ${ingredient} was hard to read. Which is it?`
                : `The amount of ${ingredient} couldn’t be read.`}
            </p>
            {doubt.readings.map((quantity) => (
              <Button key={quantity} type="button" onClick={() => dispatch({ type: 'answered', draftId: draft.id, doubt, quantity })}>
                {[quantity, unit].filter(Boolean).join(' ') || 'No amount'}
              </Button>
            ))}
            <Button type="button" text onClick={onEdit}>{doubt.readings.length ? 'Something else' : 'Type it in'}</Button>
          </div>
        );
      })}

      <div className={styles.serves}>
        <PeopleStepper recipeName={title} people={serves} onChange={(people) => change({ serves: people, servesGuessed: false })} />
        {draft.servesGuessed && <span className={styles.note}>The page doesn’t say how many it serves.</span>}
      </div>

      {ingredients.length ? (
        <ul className={styles.ingredients}>
          {ingredients.map((ingredient, index) => (
            <li key={index}>{[ingredient.quantity, ingredient.unit, ingredient.name].filter(Boolean).join(' ')}</li>
          ))}
        </ul>
      ) : <p className={styles.note}>No ingredients in this photo.</p>}

      {method ? <p className={styles.method}>{method}</p> : <p className={styles.note}>No method in this photo.</p>}

      <div>
        {allTags.map((tag) => (
          <TagPill
            key={tag}
            tag={tag}
            selected={tags.includes(tag)}
            onClick={() => change({ tags: tags.includes(tag) ? tags.filter((other) => other !== tag) : [...tags, tag] })}
          />
        ))}
      </div>

      {error && <Message status="error" message="That didn’t save" details={error.message} />}

      <div className={styles.actions}>
        <Button type="button" style={fillsMethod ? undefined : 'primary'} outline={fillsMethod} disabled={saving || !name.trim()} onClick={() => create.mutate()}>
          {existingLoaded ? 'Save as a new recipe' : 'Save recipe'}
          {create.isPending && <Spinner />}
        </Button>
        <Button type="button" disabled={saving} onClick={onEdit}>Edit</Button>
        {previous && !asksToJoin && (
          <Button type="button" text disabled={saving} onClick={() => dispatch({ type: 'joined', draftId: draft.id })}>Join to the recipe above</Button>
        )}
        <Button type="button" text disabled={saving} onClick={() => dispatch({ type: 'removed', draftId: draft.id })}>Discard</Button>
      </div>
    </article>
  );
};

export default DraftCard;
