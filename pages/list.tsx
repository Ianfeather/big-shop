import styles from './list.module.css';
import Tabs from '@components/layout/Tabs';
import { useMutation } from '@tanstack/react-query';
import { ChangeEvent, useState, useEffect, useRef } from 'react';
import Layout, { MainContent, Sidebar } from '@components/layout'
import RecipeSidebar from '@components/shopping-list/Recipes';
import Regulars from '@components/shopping-list/Recipes/Regulars';
import ShoppingList from '@components/shopping-list/ShoppingList';
import Welcome from '@components/onboarding-welcome';
import useAuth0 from '@hooks/use-auth';
import useRecipes from '@hooks/use-recipes';
import useRegulars from '@hooks/use-regulars';
import AccountLinkButton from '@components/account-link';
import Button from '@components/button';
import { useDave } from '@components/dave-panel';
import { accountLinkOffer, ownRecipeCount, sampleRecipes, readPendingLink } from '../lib/account-link';
import { findExtra, hasListItems } from '../lib/shopping-list';
import { apiGet, apiPost, apiPatch, apiDelete } from '../lib/api-client';
import type { ListIngredient } from '../types/models';
import { shoppingListGenerated } from '../lib/analytics/events';


interface ShoppingListResult {
  recipes: string[];
  // Optional because the site can deploy before the API that sends it.
  people?: Record<string, number>;
  ingredients: Record<string, ListIngredient>;
  extras: Record<string, ListIngredient>;
}

interface ListState {
  recipes?: string[];
  ingredients?: Record<string, ListIngredient>;
  extras?: Record<string, ListIngredient>;
}

const List = () => {
  let [recipeList, setRecipeList] = useState<Record<string, boolean>>({});
  let [shoppingList, setShoppingList] = useState<Record<string, ListIngredient>>({});
  let [extras, setExtras] = useState<Record<string, ListIngredient>>({});
  // How many people each Recipe on the list is being shopped for. Only the API
  // knows how many a newly ticked one starts at (what the Recipe serves), so an
  // entry appears here once the regenerate call answers.
  let [people, setPeople] = useState<Record<string, number>>({});
  let [hydrateFlag, setHydrateFlag] = useState(false);
  // React 18 Strict Mode double-invokes effects in dev (mount, cleanup, mount
  // again). Without this, the throwaway first mount's in-flight requests can
  // resolve after the real ones and stomp good state with stale/empty data.
  const cancelledRef = useRef(false);
  // getShoppingList() also fires on the very first mount (recipeList starts
  // as {}), before hydrateShoppingList's fetch has populated it from the
  // server. Without this guard that fires a regenerate call with an empty
  // recipe list and wipes out whatever was actually stored server-side.
  const hasHydratedRef = useRef(false);
  // Counts the requests that recompute the list, so an answer is only shown if
  // nothing has been asked since. Tapping "+" three times would otherwise walk
  // the number back to 3 on its way to 5.
  const latestRequestRef = useRef(0);
  useEffect(() => {
    cancelledRef.current = false;
    return () => { cancelledRef.current = true; };
  }, []);

  const handleRecipeSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const newList = { ...recipeList,
      [e.target.id]: !recipeList[e.target.id]
    };
    setRecipeList(newList);
  };

  const { getAccessTokenSilently } = useAuth0();
  // Dave opens over this page and can add Recipes to the list. Without re-reading
  // it, the next tick here would send a set of Recipes that lacks his.
  const { turns: daveTurns } = useDave();

  // Shopping List state stays in useState above rather than in a TanStack
  // Query cache, and none of the mutations below invalidate anything. That is
  // a decision, not an omission (follow-ups.md #30):
  //
  //  - Nothing outside this page reads Shopping List data, so there is no
  //    second consumer to keep in sync - which is the problem a shared cache
  //    exists to solve. The cross-page staleness that motivated #30 (['recipes'],
  //    ['units']) is real precisely because those *are* read from several places.
  //  - The regenerate call returns the recomputed list, so the page already
  //    receives authoritative server state on every change that alters it.
  //    A query alongside it would be a second copy of the same data.
  //  - Buying an item and adding an Extra Item are deliberately optimistic:
  //    the checkbox flips immediately and the request follows. Through a cache
  //    that becomes the same optimistic write via setQueryData, plus rollback
  //    plumbing, to reach the behaviour the local update already has.
  //  - The hydrate/regenerate sequencing below (hydrateFlag, hasHydratedRef) is
  //    ordering logic, not caching, and would survive the move unchanged.
  //
  // Deleting a Recipe that is on the list doesn't need invalidating here
  // either: the list is stored server-side by recipe id and re-read on mount,
  // so it corrects itself on the next visit.
  const buyMutation = useMutation({
    mutationFn: async (vars: { name: string; isBought: boolean }) => {
      const token = await getAccessTokenSilently();
      return apiPatch('/shopping-list/buy', token, vars);
    }
  });

  // Both of these rewrite the whole list, so they share a scope: TanStack Query
  // runs mutations with the same scope one at a time, in order. Changing the
  // people for a Recipe is refused if it reaches the API before the request that
  // put that Recipe on the list.
  const recomputeScope = { id: 'recompute-shopping-list' };

  const regenerateMutation = useMutation({
    scope: recomputeScope,
    mutationFn: async (selectedRecipes: string[]) => {
      const token = await getAccessTokenSilently();
      return apiPost<ShoppingListResult>('/shopping-list', token, selectedRecipes);
    },
    // Counted on success, not on the click: a generation that failed produced no
    // list to shop from. No parameter - not the Recipe count, not their names -
    // because the question is whether the core loop is used at all, and how that
    // tracks against the onboarding work (follow-ups.md #42).
    onSuccess: () => shoppingListGenerated()
  });

  const peopleMutation = useMutation({
    scope: recomputeScope,
    mutationFn: async (vars: { recipeId: number; people: number }) => {
      const token = await getAccessTokenSilently();
      return apiPatch<ShoppingListResult>('/shopping-list/people', token, vars);
    }
  });

  const clearMutation = useMutation({
    mutationFn: async () => {
      const token = await getAccessTokenSilently();
      return apiDelete('/shopping-list/clear', token);
    }
  });

  // In order, so that a quick tick and untick of a Regular Item can't reach the
  // API the other way round.
  const extrasScope = { id: 'extra-items' };

  const addExtraMutation = useMutation({
    scope: extrasScope,
    mutationFn: async (vars: { name: string; isBought: boolean }) => {
      const token = await getAccessTokenSilently();
      return apiPost('/shopping-list/extra', token, vars);
    }
  });

  const removeExtraMutation = useMutation({
    scope: extrasScope,
    mutationFn: async (name: string) => {
      const token = await getAccessTokenSilently();
      return apiPost('/shopping-list/extra/remove', token, { name });
    },
    onError: () => getListState()
  });

  const addRegularsMutation = useMutation({
    scope: extrasScope,
    mutationFn: async () => {
      const token = await getAccessTokenSilently();
      return apiPost('/shopping-list/regulars', token);
    },
    onError: () => getListState()
  });

  const { regulars, addRegular, removeRegular, regularsFailed } = useRegulars();

  const setListState = ({ ingredients, extras, people = {} }: ShoppingListResult) => {
    setShoppingList(ingredients);
    setExtras(extras);
    setPeople(people);
  }

  // Shows what a recompute answered, unless a later one has been asked for. A
  // failure falls back to reading the list, because the page may already be
  // showing a number of people the server refused.
  //
  // A recompute leaves Extra Items alone, so its copy of them is ignored: it was
  // read before anything the User has added since, and would take that off again.
  async function recompute(request: () => Promise<ShoppingListResult>) {
    const id = ++latestRequestRef.current;
    try {
      const result = await request();
      if (!cancelledRef.current && id === latestRequestRef.current) {
        setShoppingList(result.ingredients);
        setPeople(result.people ?? {});
      }
    } catch (e) {
      console.error(e);
      try {
        const result = await fetchList();
        if (!cancelledRef.current && id === latestRequestRef.current) setListState(result);
      } catch (e) {
        console.error(e);
      }
    }
  }

  function changePeople(recipeId: number, count: number) {
    setPeople({ ...people, [recipeId]: count });
    recompute(() => peopleMutation.mutateAsync({ recipeId, people: count }));
  }

  async function buyIngredient(name: string, type: 'ingredient' | 'extra') {
    const list = type === 'ingredient' ? shoppingList : extras;
    const newList = {
      ...list,
      [name]: {
        ...list[name],
        isBought: !list[name].isBought
      }
    };
    if (type === 'ingredient') {
      setShoppingList(newList);
    } else {
      setExtras(newList);
    }

    buyMutation.mutate({ name, isBought: newList[name].isBought }, {
      // todo: move the bought item back into not-bought
      onError: (e) => console.error(e)
    });
  }

  const fetchList = async () => {
    const token = await getAccessTokenSilently();
    return apiGet<ShoppingListResult>('/shopping-list', token);
  }

  const getListState = async (): Promise<ListState> => {
    const id = latestRequestRef.current;
    try {
      const result = await fetchList();
      // A Recipe was ticked while this was in flight, so its answer is newer.
      if (cancelledRef.current || id !== latestRequestRef.current) return {};
      // Hydrate from whatever came back, including an empty Recipe list. This
      // used to be gated on `result.recipes.length`, which conflated "no
      // Recipes are selected" with "the list is empty" - and Extra Items are
      // stored independently of Recipes (GenerateShoppingList clears only
      // `type = 'ingredient'` rows; GetShoppingList returns Extras
      // unconditionally). So an Extra added with nothing selected was written,
      // returned by the server on the next load, and then thrown away here.
      setListState(result);
      return result;
    } catch (e) {
      console.error(e);
    }
    return {};
  }

  // Runs on load, and again each time Dave finishes a turn
  async function hydrateShoppingList() {
    const { recipes } = await getListState();
    if (cancelledRef.current) return;
    // A re-read that failed keeps what is on screen, rather than unticking it all.
    if (!recipes && hasHydratedRef.current) return;
    hasHydratedRef.current = true;
    setHydrateFlag(true);
    setRecipeList((recipes ?? []).reduce<Record<string, boolean>>((acc, recipe) => {
      acc[recipe] = true;
      return acc;
    }, {}));
  }

  async function getShoppingList() {
    if (!hasHydratedRef.current) {
      return;
    }
    // This isn't an ideal way of handling the interaction between this function and hydrateShoppingList
    // The problem is that hydrating will often lead to a change in the recipes which this fn depends on
    // However the way the shoppinglist calculation works is based on recipe id only so calling this function
    // without an actual recipe change will lead to `isBought` data being deleted.
    // Long term it would be nice to find a way to merge `isBought` data server side.
    if (hydrateFlag) {
      setHydrateFlag(false);
      return;
    }
    const selectedRecipes = Object.keys(recipeList).filter(k => !!recipeList[k]);

    await recompute(() => regenerateMutation.mutateAsync(selectedRecipes));
  }

  async function clearList() {
    setShoppingList({});
    setExtras({});
    setRecipeList({});
    clearMutation.mutate();
  }

  function showExtras(names: string[]) {
    // An Extra Item is a plain checklist entry with no meaningful amount (see
    // CONTEXT.md's Shopping List Item entry), so it carries no Amounts at all;
    // department/recipe_id remain placeholders, never rendered for an extra.
    setExtras(names.reduce((list, name) => findExtra(list, name) ? list : {
      ...list,
      [name]: { amounts: [], department: '', recipe_id: 0, isBought: false }
    }, extras));
  }

  function addExtraItem(typed: string, regular = false) {
    const extraItem = typed.trim();
    if (!extraItem) { return; }
    if (regular) { addRegular(extraItem); }
    if (findExtra(extras, extraItem)) { return; }
    showExtras([extraItem]);
    addExtraMutation.mutate({ name: extraItem, isBought: false });
  }

  function toggleRegular(name: string) {
    const onList = findExtra(extras, name);
    if (!onList) { return addExtraItem(name); }
    const { [onList]: _removed, ...rest } = extras;
    setExtras(rest);
    removeExtraMutation.mutate(onList);
  }

  function addAllRegulars() {
    showExtras(regulars.map(({ name }) => name));
    addRegularsMutation.mutate();
  }

  // Both of these load data on mount / on recipe-selection change, and both
  // reach setState synchronously before their first await (getShoppingList's
  // hydrateFlag early-return in particular). Left as-is: the hydrate/regenerate
  // interaction they implement is the delicate part this file already warns
  // about above - regenerating without a real recipe change deletes isBought
  // data - and untangling it is its own piece of work, not something to do
  // while re-enabling a lint rule. (follow-ups.md #32)
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => { hydrateShoppingList() }, [daveTurns]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { getShoppingList() }, [recipeList]); // eslint-disable-line react-hooks/exhaustive-deps
  /* eslint-enable react-hooks/set-state-in-effect */

  // The account-linking recovery offer - see lib/account-link.ts's
  // accountLinkOffer for what decides it, which is where the reasoning lives
  // and where it is tested.
  //
  // The sidebar below already loads the account's recipes through this same
  // hook, and TanStack dedupes on queryKeys.recipes, so asking here costs no
  // extra request.
  //
  // The pending link is read in an effect rather than during render: it comes
  // from localStorage, which does not exist while Next renders this on the
  // server, so reading it in the render body makes the first client render
  // disagree with the server's HTML.
  const [accountRecipes, recipesResolved] = useRecipes();
  const [hasPendingLink, setHasPendingLink] = useState(false);
  useEffect(() => {
    setHasPendingLink(readPendingLink() !== null); // eslint-disable-line react-hooks/set-state-in-effect
  }, []);
  const linkOffer = accountLinkOffer({
    recipesResolved,
    recipeCount: ownRecipeCount(accountRecipes),
    hasPendingLink
  });

  // specs/onboarding.md Stage 2: the welcome replaces ShoppingList's generic
  // empty-state copy while the Account holds no Recipe it actually added
  // itself, and nothing is currently ticked - once something is ticked, the
  // populated list is the payoff and a welcome banner above it would be
  // redundant. Shares ShoppingList's own hasListItems (lib/shopping-list.ts)
  // rather than a second, hand-copied computation that could silently drift.
  //
  // The account-link quiet line does NOT live inside this condition - see
  // the notice prop below for why, and the bug it would otherwise be.
  const listHasItems = hasListItems(shoppingList, extras);
  const starterRecipes = sampleRecipes(accountRecipes);
  const showWelcome = recipesResolved && ownRecipeCount(accountRecipes) === 0 && !listHasItems;

  function combineStarterRecipes() {
    setRecipeList(starterRecipes.reduce<Record<string, boolean>>((acc, { id }) => {
      acc[String(id)] = true;
      return acc;
    }, {}));
  }

  return (
    <Layout>
      <Tabs buttonsClassName={styles.tabButtons} maxWidth={800}>
        <MainContent name="Your list">
          <ShoppingList
            clearList={clearList}
            shoppingList={shoppingList}
            extras={extras}
            buyIngredient={buyIngredient}
            notice={linkOffer !== 'none' && (
              /* The one surface account linking recovery is offered from, and
                 the only screen an affected person is guaranteed to reach: the
                 Auth0 callback lands here (lib/app-origin.ts's
                 loginRedirectUri), so it is the first thing they see.

                 /recipes deliberately does not get a second copy. Its empty
                 state is arguably where "where are my recipes?" forms most
                 sharply, but one surface is one thing to get right, and a
                 message that can appear twice in a session reads as a bug.

                 'finish' is what a person sees if they came back from Auth0
                 without the navigation that should have carried them to
                 /link/confirm, and it keeps full prominence whatever their
                 recipe count, because by then they are signed in as the
                 account that *has* the recipes.

                 'start' is specs/onboarding.md Stage 1's quiet secondary
                 line - rendered here, in this always-present slot, rather
                 than nested inside the welcome below. That was tried first
                 and was wrong: the welcome (and therefore the line) was
                 gated on !listHasItems, so ticking the welcome's own Combine
                 CTA made the line disappear - exactly the harm Stage 1 was
                 written to prevent ("doesn't just mislabel the recovery
                 offer... it silences it"), reproduced by this page rather
                 than by seeding. accountLinkOffer's 'start' means "recipeCount
                 is 0", full stop; nothing about whether the list is ticked
                 enters into it, so neither should this. */
              linkOffer === 'finish' ? (
                <div className={styles.linkPrompt}>
                  <p className={styles.linkPromptCopy}>You have a sign-in waiting to be linked.</p>
                  <Button style="primary" href="/link/confirm">Finish linking</Button>
                </div>
              ) : (
                <p className={styles.quietAccountLink}>
                  Signed in before?{' '}
                  <AccountLinkButton text>Link that account</AccountLinkButton>
                </p>
              )
            )}
            emptyState={showWelcome && (
              <Welcome
                starterRecipeCount={starterRecipes.length}
                onCombine={combineStarterRecipes}
              />
            )}
          />
        </MainContent>
        <Sidebar name="Pick recipes">
          <RecipeSidebar recipeList={recipeList} addExtraItem={addExtraItem} handleRecipeSelect={handleRecipeSelect} people={people} onPeopleChange={changePeople} regulars={
            <Regulars regulars={regulars} isOnList={(name) => !!findExtra(extras, name)} onToggle={toggleRegular} onAddAll={addAllRegulars} onRemove={removeRegular} failed={regularsFailed} />
          }/>
        </Sidebar>
      </Tabs>
    </Layout>
  )
}

export default List
