import type { Doubt, ExtractedIngredient, PhotographedRecipe } from './extract';

// A photo chosen for import. The image is kept until its Recipe is saved, so the
// cook can check one against the other, and so a failed read can be tried again.
export interface DraftPhoto {
  id: string;
  image: Blob;
  status: 'reading' | 'read' | 'failed';
  error?: string;
}

// A Recipe read from one or more photos and not saved yet.
export interface RecipeDraft {
  id: string;
  photoIds: string[];
  name: string;
  // The page showed no name, so the card asks for one.
  unnamed: boolean;
  serves: number;
  // The page did not say how many people it serves, so `serves` is a guess.
  servesGuessed: boolean;
  ingredients: ExtractedIngredient[];
  method: string;
  tags: string[];
  doubts: Doubt[];
  // The cook has said this is not the rest of the draft before it.
  separate: boolean;
}

export interface PhotoDrafts {
  photos: DraftPhoto[];
  // In the order of their photos.
  drafts: RecipeDraft[];
}

export const NO_DRAFTS: PhotoDrafts = { photos: [], drafts: [] };

// What a Recipe is taken to serve when nobody says: the API's defaultServes.
const DEFAULT_SERVES = 2;

export type DraftAction =
  | { type: 'restored'; saved: PhotoDrafts }
  | { type: 'added'; photos: { id: string; image: Blob }[] }
  | { type: 'retried'; photoId: string }
  | { type: 'read'; photoId: string; recipes: PhotographedRecipe[] }
  | { type: 'failed'; photoId: string; error: string }
  | { type: 'photoRemoved'; photoId: string }
  | { type: 'changed'; draftId: string; changes: Partial<RecipeDraft> }
  | { type: 'answered'; draftId: string; doubt: Doubt; quantity: string }
  | { type: 'joined'; draftId: string }
  | { type: 'removed'; draftId: string };

export function draftsReducer(state: PhotoDrafts, action: DraftAction): PhotoDrafts {
  switch (action.type) {
    case 'restored':
      return {
        photos: [
          // Whatever was reading them stopped when the page closed.
          ...action.saved.photos.map((photo): DraftPhoto => photo.status === 'reading'
            ? { ...photo, status: 'failed', error: 'The page was closed before this photo was read.' }
            : photo),
          ...state.photos,
        ],
        drafts: [...action.saved.drafts, ...state.drafts],
      };
    case 'added':
      return { ...state, photos: [...state.photos, ...action.photos.map((photo): DraftPhoto => ({ ...photo, status: 'reading' }))] };
    case 'retried':
      return withPhoto(state, action.photoId, { status: 'reading', error: undefined });
    case 'failed':
      return withPhoto(state, action.photoId, { status: 'failed', error: action.error });
    case 'read': {
      if (!action.recipes.length) {
        return withPhoto(state, action.photoId, { status: 'failed', error: 'No recipe was found in this photo.' });
      }
      const next = withPhoto(state, action.photoId, { status: 'read' });
      const drafts = action.recipes.map((recipe, index) => toDraft(recipe, action.photoId, index));
      const position = (draft: RecipeDraft) => next.photos.findIndex(({ id }) => id === draft.photoIds[0]);
      // Photos finish in any order. The sort is stable, so Recipes that share a
      // photo stay in the order they are printed.
      return { ...next, drafts: [...next.drafts, ...drafts].sort((a, b) => position(a) - position(b)) };
    }
    case 'photoRemoved':
      return { ...state, photos: state.photos.filter(({ id }) => id !== action.photoId) };
    case 'changed':
      return withDraft(state, action.draftId, (draft) => ({ ...draft, ...action.changes }));
    case 'answered':
      return withDraft(state, action.draftId, (draft) => ({
        ...draft,
        ingredients: draft.ingredients.map((ingredient, index) =>
          index === action.doubt.ingredient ? { ...ingredient, quantity: action.quantity } : ingredient),
        doubts: draft.doubts.filter(({ ingredient }) => ingredient !== action.doubt.ingredient),
      }));
    case 'joined': {
      const index = state.drafts.findIndex(({ id }) => id === action.draftId);
      if (index < 1) return state;
      const drafts = [...state.drafts];
      drafts.splice(index - 1, 2, joinDrafts(drafts[index - 1], drafts[index]));
      return { ...state, drafts };
    }
    case 'removed': {
      const drafts = state.drafts.filter(({ id }) => id !== action.draftId);
      const needed = new Set(drafts.flatMap(({ photoIds }) => photoIds));
      return { drafts, photos: state.photos.filter(({ id, status }) => status !== 'read' || needed.has(id)) };
    }
  }
}

function withPhoto(state: PhotoDrafts, photoId: string, changes: Partial<DraftPhoto>): PhotoDrafts {
  return { ...state, photos: state.photos.map((photo) => (photo.id === photoId ? { ...photo, ...changes } : photo)) };
}

function withDraft(state: PhotoDrafts, draftId: string, change: (draft: RecipeDraft) => RecipeDraft): PhotoDrafts {
  return { ...state, drafts: state.drafts.map((draft) => (draft.id === draftId ? change(draft) : draft)) };
}

function toDraft({ name, serves, ingredients, method, tags, doubts }: PhotographedRecipe, photoId: string, index: number): RecipeDraft {
  return {
    id: `${photoId}-${index}`,
    photoIds: [photoId],
    name,
    unnamed: !name,
    serves: serves ?? DEFAULT_SERVES,
    servesGuessed: serves === undefined,
    ingredients,
    method,
    tags,
    doubts,
    separate: false,
  };
}

// Whether a draft may be the rest of the one before it: the next photo along, and
// one of the two is missing what the other has.
export function mayContinue({ photos }: PhotoDrafts, previous: RecipeDraft | undefined, draft: RecipeDraft): boolean {
  if (!previous || draft.separate) return false;
  const position = (id: string | undefined) => photos.findIndex((photo) => photo.id === id);
  if (position(draft.photoIds[0]) !== position(previous.photoIds.at(-1)) + 1) return false;

  return draft.unnamed
    || sameName(previous.name, draft.name)
    || (!previous.method && !draft.ingredients.length)
    || (!previous.ingredients.length && !draft.method);
}

function joinDrafts(first: RecipeDraft, second: RecipeDraft): RecipeDraft {
  const ingredients = [...first.ingredients, ...second.ingredients];
  return {
    ...first,
    photoIds: [...new Set([...first.photoIds, ...second.photoIds])],
    name: first.name || second.name,
    unnamed: first.unnamed && second.unnamed,
    serves: first.servesGuessed ? second.serves : first.serves,
    servesGuessed: first.servesGuessed && second.servesGuessed,
    ingredients,
    method: joinMethods(first.method, second.method),
    tags: joinTags(first, second),
    doubts: [
      ...first.doubts,
      ...second.doubts.map((doubt) => ({ ...doubt, ingredient: doubt.ingredient + first.ingredients.length })),
    ],
  };
}

// A page of meatless method says nothing about the ingredients on the other one.
function joinTags(first: RecipeDraft, second: RecipeDraft): string[] {
  const vegetarian = [first, second].every(({ ingredients, tags }) => !ingredients.length || tags.includes('Vegetarian'));
  return [...new Set([...first.tags, ...second.tags])].filter((tag) => tag !== 'Vegetarian' || vegetarian);
}

// Each page is read alone, so both methods may start at step 1.
function joinMethods(first: string, second: string): string {
  if (!first || !second) return first || second;
  let step = 0;
  return `${first}\n${second}`.replace(/^\d+\.(?=\s)/gm, () => `${++step}.`);
}

function sameName(a: string, b: string): boolean {
  const plain = (name: string) => name.toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return plain(a) !== '' && plain(a) === plain(b);
}

// The saved Recipe with this name, if there is one.
export function findByName<R extends { name: string }>(recipes: readonly R[], name: string): R | undefined {
  return recipes.find((recipe) => sameName(recipe.name, name));
}
