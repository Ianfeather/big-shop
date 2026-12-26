import styles from './form.module.css';
import { MouseEvent, useState, useEffect, useMemo, useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/router'
import Button from '@components/button';
import Message from '@components/message';
import { MIN_PEOPLE, MAX_PEOPLE } from '@components/people-stepper';
import MethodImport from '@components/method-import';
import Spinner from './spinner';
import useUnits from '@hooks/use-units';
import useTags from '@hooks/use-tags';
import useAuth from '@hooks/use-auth';
import useUser from '@hooks/use-user';
import { apiPost, apiPut, apiDelete, nextApiPost } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import type { Recipe as RecipeModel, Ingredient, CreatedResponse } from '../../types/models';
import { recipeImported, RecipeSource } from '../../lib/analytics/events';

const capitalize = (str: string) => {
  if (!str) {
    return str;
  }
  const [first, ...rest] = str;
  return [first.toUpperCase(), ...rest].join('');
}

interface FormRecipe {
  id?: number;
  name: string;
  remoteUrl: string;
  notes: string;
  method: string;
  ingredients: Ingredient[];
  tags: string[];
  // How many people the quantities feed. Undefined while the box is empty, which
  // the API reads as "not given": 2 for a new Recipe, unchanged for an edit.
  serves?: number;
  // Whether this Recipe is published for any Account to copy (CONTEXT.md's
  // Featured Recipe). Optional, and the undefined case is load-bearing: the API
  // reads a missing `featured` as "no opinion, leave it as it is", so a form
  // that never learned about the field cannot un-publish one. See
  // common.Recipe.Featured in the Go API.
  featured?: boolean;
}

// units carries both real, fetched Units (numeric id) and ones synthesized
// locally for an extracted unit the /units list doesn't know about yet
// (string id, see the reconciliation effect below).
interface FormUnit {
  id: number | string;
  name: string;
}

interface FormProps {
  initialRecipe?: Partial<RecipeModel>;
  mode?: 'new' | 'edit';
  // How this Recipe arrived, for the analytics event fired on a successful
  // create. Ignored in edit mode - an edit is not an import, and counting it as
  // one would make the "how do recipes get in" numbers meaningless.
  importSource?: RecipeSource;
  // What to do once a new Recipe is saved, in place of going to its page.
  onCreated?: (recipe: { id: number; name: string }) => void;
  // Which part of the form the cook came here to fill in, from the pencil beside
  // an empty section on the Recipe page (?add=method). The form is two columns
  // of fields on a desktop and a long scroll on a phone, so "we opened the edit
  // page for you" is not on its own an answer to "add a method".
  focusSection?: 'method';
}

interface ParseTextResult {
  ingredients?: Partial<Ingredient>[];
  error?: string;
}

// What a Recipe is taken to serve until somebody says otherwise - the same
// number as the API's defaultServes.
const DEFAULT_SERVES = 2;

// initialRecipe's tags/ingredients can be null (see Recipe's OpenAPI schema)
// - bareRecipe's [] is the fallback, same as every other field's fallback.
function normalizeInitialRecipe(initialRecipe: Partial<RecipeModel>, bareRecipe: FormRecipe): FormRecipe {
  return {
    ...bareRecipe,
    ...initialRecipe,
    ingredients: (initialRecipe.ingredients ?? bareRecipe.ingredients) as Ingredient[],
    tags: (initialRecipe.tags ?? bareRecipe.tags) as string[],
    serves: initialRecipe.serves ?? bareRecipe.serves,
  };
}

export default function Form({initialRecipe = {}, mode = 'new', focusSection, importSource = 'manual', onCreated}: FormProps) {
  const bareRecipe: FormRecipe = { name: '', remoteUrl: '', notes: '', method: '', ingredients: [], tags: [], serves: DEFAULT_SERVES};

  let useInitialRecipe = Object.keys(initialRecipe).length > 0;
  let [recipe, setRecipe] = useState<FormRecipe>(useInitialRecipe ? normalizeInitialRecipe(initialRecipe, bareRecipe) : bareRecipe);
  const fetchedUnits = useUnits();
  const tags = useTags();
  // Whether to offer the Featured checkbox at all. This is presentation and
  // nothing more - the permission is enforced by the API against the *stored*
  // value (service.resolveFeatured), because a client can send whatever it
  // likes and a hidden control is not a permission. Undefined while GET /user
  // is in flight, which reads as "not an admin" and simply hides the control.
  const isAdmin = useUser()?.isAdmin ?? false;
  let [deleted, setDeleted] = useState(false);
  let [bulkText, setBulkText] = useState('');
  let [bulkError, setBulkError] = useState<string | null>(null);

  const router = useRouter();
  const { getAccessTokenSilently } = useAuth();
  const queryClient = useQueryClient();
  const methodSection = useRef<HTMLDivElement>(null);
  const scrolledToFocus = useRef(false);
  // Whether the bulk paste box was used during this form's life. A ref rather
  // than state because nothing renders from it - it only changes which Source
  // the save reports.
  const pastedText = useRef(false);

  const saveMutation = useMutation({
    mutationFn: async (recipeToSave: FormRecipe): Promise<CreatedResponse | undefined> => {
      const token = await getAccessTokenSilently();
      if (mode === 'edit') {
        await apiPut('/recipe', token, recipeToSave);
        return undefined;
      }
      // POST /recipe returns the new recipe's id (CreatedResponse) so we can
      // redirect straight to its detail page without a follow-up GET.
      return apiPost<CreatedResponse>('/recipe', token, recipeToSave);
    },
    onSuccess: (result) => {
      // The Recipe summary list carries name and tags, both editable here, and
      // gains a whole entry on create. The redirect below happens to remount a
      // consumer either way, but relying on that is what follow-ups.md #30 was
      // about: staleTime is 0, so the remount serves the stale list first and
      // only then refetches - the just-saved Recipe is briefly missing or
      // out of date. Invalidating makes the refetch the point rather than a
      // side effect of navigating.
      queryClient.invalidateQueries({ queryKey: queryKeys.recipes });
      // A save upserts every Unit its ingredients reference (insertUnits in
      // the Go API), so a Recipe that introduced "bunch" has just created a
      // Unit the cached /units list doesn't have. Exactly the shape of the
      // ['ingredients'] staleness that prompted #30.
      queryClient.invalidateQueries({ queryKey: queryKeys.units });
      // ['tags'] deliberately not invalidated: the `tag` table is a fixed list
      // the app never inserts into (see hooks/use-tags.ts).
      if (mode === 'edit') {
        queryClient.invalidateQueries({ queryKey: queryKeys.recipe(recipe.id) });
        router.push(`/recipes/${recipe.id}?stored=updated`);
      } else {
        // Counted here, on the save succeeding, rather than when an extraction
        // returns: a fetched recipe the cook abandons never became a Recipe, and
        // counting it would report an import rate the collection does not show.
        //
        // `pastedText` refines 'manual' into 'text', and *only* 'manual'.
        // Choosing Enter Manually and then pasting the ingredient list in one
        // lump is a text extraction rather than typing, and telling those apart
        // is the whole point of having both values.
        //
        // The condition is deliberately not `pastedText.current ? 'text' : ...`,
        // which was the first version and reported the wrong thing: importing
        // from a URL and then pasting one missing ingredient would overwrite a
        // real `url` attribution with `text`, quietly under-counting the
        // extractor that did the actual work.
        const source = importSource === 'manual' && pastedText.current ? 'text' : importSource;
        recipeImported(source);
        // Nothing has cached the new Recipe yet - there is no entry to invalidate.
        if (onCreated && result) {
          onCreated({ id: result.id, name: recipe.name });
          return;
        }
        router.push(`/recipes/${result?.id}?stored=new`);
      }
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const token = await getAccessTokenSilently();
      return apiDelete('/recipe', token, { id: recipe.id });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.recipes });
      // Remove rather than invalidate: the Recipe is gone, so a refetch would
      // just 404. Removing is safe with this page's useRecipe still mounted -
      // an observer whose query is removed keeps rendering its last value
      // instead of refetching - and we navigate away immediately anyway. The
      // point is that a later visit to this URL starts from nothing rather
      // than rendering a deleted Recipe from cache.
      queryClient.removeQueries({ queryKey: queryKeys.recipe(recipe.id) });
      setDeleted(true);
      router.push('/recipes');
    }
  });

  // The route reads the canonical Ingredient/Unit names from the database
  // itself; the token is forwarded purely so it can make that call. Extraction
  // only - it writes nothing, so there is nothing to invalidate. The new
  // Ingredients and Units land when the Recipe itself is saved, above.
  const parseTextMutation = useMutation({
    mutationFn: async (payload: { text: string }) => {
      const token = await getAccessTokenSilently();
      return nextApiPost<ParseTextResult>('/api/parse-recipe-text', payload, token);
    }
  });

  const loading = saveMutation.isPending;
  const error = saveMutation.error || deleteMutation.error;

  // Resets the form when a fresh import lands (URL/photo extraction resolves
  // after this component has already mounted with an empty recipe). Kept as an
  // effect deliberately: `recipe` has to stay locally editable, so it cannot be
  // derived from the prop, and the documented alternative - remounting via a
  // `key` on <Form> - would discard anything the cook had already typed. The
  // extra render this causes happens once per import, not per keystroke.
  useEffect(() => {
    if (Object.keys(initialRecipe).length > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- see above (follow-ups.md #32)
      setRecipe(normalizeInitialRecipe(initialRecipe, bareRecipe));
    }
  }, [initialRecipe]); // eslint-disable-line react-hooks/exhaustive-deps

  // Takes the cook to the section they clicked the pencil for. Deliberately not
  // an autoFocus on the textarea: the point of arriving here from the Method
  // pencil is usually to import the method rather than to start typing, and
  // focusing the box would put a caret in the one thing the import is about to
  // fill in. Runs once - `recipe.id` is in the deps because in edit mode this
  // component renders nothing at all until the Recipe has loaded, so on a cold
  // page load there is no section to scroll to on the first pass.
  useEffect(() => {
    if (focusSection !== 'method' || scrolledToFocus.current) return;
    const node = methodSection.current;
    if (!node) return;
    scrolledToFocus.current = true;
    // Guarded: jsdom has no layout, so it does not implement scrollIntoView.
    node.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [focusSection, recipe.id]);

  // The fetched Unit list, plus synthetic entries for any unit the extractor
  // introduced that isn't in the catalog yet (e.g. "bunch") - whether those
  // ingredients arrived via appendIngredients or via initialRecipe (URL/photo
  // import). Fetch ordering between the units request and an in-flight
  // extraction isn't guaranteed, which is why this reconciles both sources
  // rather than being done inline at each call site.
  //
  // This was previously two effects writing a `units` useState: one seeding
  // from fetchedUnits, one appending the missing names. Nothing else ever
  // called setUnits, so the state was pure duplication of these two inputs -
  // deriving it removes both the state and the cascading extra render that
  // react-hooks/set-state-in-effect was flagging (follow-ups.md #32).
  const units: FormUnit[] = useMemo(() => {
    const catalogUnits = fetchedUnits.map(unit => ({ ...unit, name: capitalize(unit.name) }));
    const unitNamesInRecipe = [...new Set(recipe.ingredients.map(i => i.unit).filter(Boolean))];
    const missing = unitNamesInRecipe.filter(
      unit => !catalogUnits.some(u => u.name.toLowerCase() === unit.toLowerCase())
    );
    return [...catalogUnits, ...missing.map(name => ({ id: `new-${name}`, name: capitalize(name) }))];
  }, [fetchedUnits, recipe.ingredients]);

  function updateRecipe<K extends keyof FormRecipe>(key: K, value: FormRecipe[K]) {
    const updatedRecipe = { ...recipe, [key]: value};
    setRecipe(updatedRecipe)
  }

  function updateServes(value: string) {
    const serves = parseInt(value, 10);
    updateRecipe('serves', serves >= MIN_PEOPLE ? Math.min(serves, MAX_PEOPLE) : undefined);
  }

  function updateRecipeTags(value: string) {
    const exists = recipe.tags.includes(value);
    let newTags: string[];
    if (exists) {
      newTags = recipe.tags.filter(tag => tag != value)
    } else {
      // tags.find always succeeds here: value only ever comes from a
      // checkbox whose value={tag} was itself sourced from this same tags
      // array (see the render below).
      newTags = [...recipe.tags, tags.find(t => t === value)!]
    }
    const updatedRecipe = { ...recipe, tags: newTags};
    setRecipe(updatedRecipe)
  }

  // baseUnit/displayUnit/unitSizes are catalog metadata the extractor proposes
  // for ingredients this app has never seen (see CONTEXT.md's Unit Size). They
  // are carried straight through to the save payload rather than shown in the
  // form: there is nothing useful for a cook to do with "one onion is 150g"
  // while writing a recipe, and the server ignores them for any ingredient that
  // already has values.
  function appendIngredients(parsedIngredients: Partial<Ingredient>[]) {
    const newIngredients = parsedIngredients.map(({ name, quantity, unit, baseUnit, displayUnit, unitSizes, pantryStaple }) => ({
      name: (name || '').trim(),
      quantity: quantity || '',
      unit: unit || '',
      ...(baseUnit ? { baseUnit } : {}),
      ...(displayUnit !== undefined && displayUnit !== null ? { displayUnit } : {}),
      ...(unitSizes ? { unitSizes } : {}),
      ...(pantryStaple ? { pantryStaple } : {}),
    }));
    setRecipe(prevRecipe => ({
      ...prevRecipe,
      ingredients: [...prevRecipe.ingredients, ...newIngredients]
    }));
  }

  async function handleParseIngredients(e: { preventDefault: () => void }) {
    e.preventDefault();
    if (!bulkText.trim()) return;
    setBulkError(null);
    try {
      const result = await parseTextMutation.mutateAsync({
        text: bulkText,
      });
      appendIngredients(result?.ingredients || []);
      pastedText.current = true;
      setBulkText('');
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Failed to parse ingredients');
    }
  }

  function updateIngredient(i: number, key: 'quantity' | 'unit', value: string) {
    // A new object, not a write to the old one: that one can be the query cache's.
    setRecipe({
      ...recipe,
      ingredients: recipe.ingredients.map((ingredient, idx) => idx === i ? { ...ingredient, [key]: value } : ingredient)
    });
  }

  function submitRecipe(e: MouseEvent) {
    e.preventDefault();
    saveMutation.mutate(recipe);
  }

  function deleteRecipe(e: MouseEvent) {
    e.preventDefault();
    deleteMutation.mutate();
  }

  function deleteIngredient(e: MouseEvent, i: number) {
    e.preventDefault();
    setRecipe({
      ...recipe,
      ingredients: recipe.ingredients.filter((_, idx) => idx !== i)
    })
  }

  if (mode === 'edit' && !recipe.id) {
    return false;
  }

  return (
    <form className={styles.form}>
      <div className={styles.grid}>
        <div className={styles.gridCell}>
          <div className={styles.group}>
            <label htmlFor="recipe-name">Recipe Name <span className={styles.required}>*</span></label>
            <input placeholder="Shepherds Pie" value={recipe.name} autoComplete="off" type="text" id="recipe-name" onChange={(e) => updateRecipe('name', e.target.value)}/>
          </div>
          <div className={styles.group}>
            <label htmlFor="recipe-remote-url">Link to the original recipe</label>
            <input placeholder="https://" value={recipe.remoteUrl} autoComplete="off" type="text" id="recipe-remote-url" onChange={(e) => updateRecipe('remoteUrl', e.target.value)}/>
          </div>
          <div className={`${styles.group} ${styles.serves}`}>
            <label htmlFor="recipe-serves">Serves</label>
            <input type="number" inputMode="numeric" min={MIN_PEOPLE} max={MAX_PEOPLE} value={recipe.serves ?? ''} autoComplete="off" id="recipe-serves" aria-describedby="recipe-serves-hint" onChange={(e) => updateServes(e.target.value)}/>
            <p id="recipe-serves-hint" className={styles.hint}>How many people the ingredient quantities feed. The shopping list scales from this.</p>
          </div>
        </div>

        <div className={styles.gridCell}>
          <div className={styles.group}>
            <label htmlFor="recipe-tags">Tags</label>
            {
              tags.map((tag, idx) => (
                <div key={tag} className={styles.tagContainer}>
                  <input
                    type="checkbox"
                    value={tag}
                    id={`tag-${idx}`}
                    checked={recipe.tags.includes(tag)}
                    onChange={(e) => updateRecipeTags(e.target.value)}
                    />
                  <label htmlFor={`tag-${idx}`} className={styles.tagLabel}>{tag}</label>
                </div>
              ))
            }
          </div>
        </div>

        {isAdmin && (
          <div className={styles.gridCell}>
            <div className={styles.group}>
              <label htmlFor="recipe-featured">Featured</label>
              <div className={styles.tagContainer}>
                <input
                  type="checkbox"
                  id="recipe-featured"
                  checked={recipe.featured ?? false}
                  onChange={(e) => updateRecipe('featured', e.target.checked)}
                  />
                <label htmlFor="recipe-featured" className={styles.tagLabel}>
                  Anyone can add this recipe to their own collection
                </label>
              </div>
            </div>
          </div>
        )}

        <div className={styles.gridCell}>
          <div className={styles.group}>
            <label htmlFor="add-ingredients">Ingredients</label>
            <div className={styles.addIngredientSection}>
              <div className={styles.addIngredientHint}>Paste or type a full ingredient list, one per line - fractions, dual units (&quot;200g/7oz&quot;) and prep notes are all handled automatically.</div>
              <textarea
                id="add-ingredients"
                className={styles.bulkTextarea}
                rows={6}
                placeholder={'2 tbsp olive oil\n½ tsp ground cinnamon\n1 red chilli, chopped'}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
              />
              <Button
                style="primary"
                className={`${parseTextMutation.isPending ? styles.loading : ''}`}
                disabled={parseTextMutation.isPending}
                onClick={handleParseIngredients}
              >
                Parse ingredients
                { parseTextMutation.isPending && <Spinner className={styles.loadingIngredients}>Parsing...</Spinner>}
              </Button>
              { bulkError && (
                <div className={styles.bulkError}>
                  <Message message={bulkError} status='error' />
                </div>
              )}
            </div>

            { recipe.ingredients.length > 0 && (
              <div className={styles.ingredientsGroup}>
                {
                  recipe.ingredients.map((ingredient, i) => {
                    return (
                      <div className={styles.ingredientGroup} key={i}>
                        <div className={styles.ingredientName}>
                          <label id={ingredient.name.split(' ').join('=')} htmlFor={`ingredient-name-${i}`} className={i != 0 ? styles.srOnly: ''}>Ingredient </label>
                          {ingredient.name}
                        </div>

                        <div className={styles.ingredientQuantity}>
                          <label htmlFor={`ingredient-quantity-${i}`} className={i != 0 ? styles.srOnly : ''}>Quantity</label>
                          <input placeholder="Quantity" value={ingredient.quantity} autoComplete="off" type="text" id={`ingredient-quantity-${i}`} onChange={(e) => updateIngredient(i, 'quantity', e.target.value)} />
                        </div>

                        <div className={styles.unit}>
                          <label htmlFor={`ingredient-unit-${i}`} className={i != 0 ? styles.srOnly : ''}>Unit</label>
                          <select id={`ingredient-unit-${i}`} className={styles.ingredientUnit} onChange={(e) => updateIngredient(i, 'unit', e.target.value)} value={ingredient.unit.toLowerCase()}>
                            {
                              units.map(({ id, name}) => (
                                <option key={id} id={String(id)} value={name.toLowerCase()}>{name}</option>
                              ))
                            }
                          </select>
                        </div>

                        <div className={styles.deleteColumn}>
                          <label className={styles.srOnly}>Delete</label>
                          <button className={styles.trash} aria-label="trash" id={String(i)} onClick={(e) => deleteIngredient(e, i)}>×</button>
                        </div>

                      </div>
                    )
                  })
                }
              </div>
            )}
          </div>
        </div>

        <div className={styles.gridCell}>
          <div className={styles.group} ref={methodSection}>
            <label htmlFor="recipe-method">Method</label>
            {/* Edit only. On a new Recipe the page above this form already
                offers the same two sources for the whole recipe, method
                included, so a second method-only importer would be a choice
                between two things that do the same job. */}
            { mode === 'edit' && (
              <MethodImport
                currentMethod={recipe.method}
                onMethod={(method) => setRecipe(prev => ({ ...prev, method }))}
                defaultOpen={focusSection === 'method'}
              />
            )}
            <textarea placeholder="1. Cook until done" value={recipe.method} autoComplete="off" id="recipe-method" rows={5} onChange={(e) => updateRecipe('method', e.target.value)}/>
          </div>
          <div className={styles.group}>
            <label htmlFor="recipe-notes">Notes</label>
            <textarea placeholder="Go heavy on the pepper" value={recipe.notes} autoComplete="off" id="recipe-notes" rows={3} onChange={(e) => updateRecipe('notes', e.target.value)}/>
          </div>
        </div>
      </div>

      {/* A single row, not the two opposite corners of the whole two-column
          grid it used to be: with Method/Notes and Ingredients landing in
          different columns depending on isAdmin (grid auto-placement), a
          `justify-content: space-between` footer sent Update and Delete to
          the page's far left and right edges - visually unrelated buttons
          rather than the one action group they are. */}
      <div className={styles.buttonContainer}>
        <Button style="primary" disabled={loading} onClick={submitRecipe}>
          { mode === 'edit' ? 'Update Recipe' : 'Save Recipe'}
          { loading && <Spinner className={styles.loadingIngredients}>Saving...</Spinner>}
        </Button>
        {
          mode === 'edit' && (
            <>
              <Button style="danger" icon="trash" onClick={deleteRecipe}>Delete Recipe</Button>
              {
                deleted && <span className={styles.deletedNotice}>Deleted</span>
              }
            </>
          )
        }
      </div>
      { error && (
        <Message message={error.message} status='error' />
      )}
    </form>
  )
}
