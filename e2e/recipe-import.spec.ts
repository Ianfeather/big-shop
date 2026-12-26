import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { createRecipe, deleteRecipeById, deleteRecipeByName } from './api';
import { API_HOST } from './env';
import { answerPhotoReads } from './photos';

// Recipe Import, with the LLM stubbed out at the Next.js API route.
//
// Import was previously excluded from e2e because it "makes a real LLM call"
// (see the top of recipe.spec.ts). That is true of the route's *internals* and
// beside the point: intercepting the route and returning canned JSON exercises
// every line between the extractor and the database without a model being
// involved at all - and that is where the bugs have actually been.
//
// Two real defects in specs/completed/unit-normalisation.md's Phase 4 lived in
// exactly this path and no test caught either. The important one: the catalog
// metadata the extractor proposes for a brand-new ingredient (its Base Unit,
// Display Unit and Unit Sizes) was silently dropped by URL and Photo import,
// because those reached the form through `initialRecipe` while the paste box
// goes through `appendIngredients`. Pure plumbing, spread across three files
// and two languages, with every individual piece correct.
//
// Which is why all three Import Sources are covered here rather than one: two
// distinct code paths, and the bug was present in two of the three, so a test
// covering only the paste box would have passed while the rest was broken.
test.describe.configure({ mode: 'serial' });

const runId = Date.now();

// A name nothing in the catalog can match, so the server treats it as new and
// classification actually applies. An ingredient that already exists is
// deliberately left alone (see classifyNewIngredients).
const novel = (source: string) => `e2e novel ${source} ${runId}`;

function parsedRecipe(name: string, ingredientName: string) {
  return {
    name,
    method: 'Combine everything and cook until done.',
    tags: [],
    serves: 5,
    ingredients: [
      {
        name: ingredientName,
        quantity: '2',
        unit: '',
        // The fields under test. One of these is worth 150 grams, so two of
        // them plus a 300g line should combine into 600g - which is the only
        // way to observe from outside that they survived the journey.
        baseUnit: 'gram',
        unitSizes: { '': 150 },
      },
    ],
  };
}

// As /api/recipe-image/result returns it.
const photographed = (name: string, ingredientName: string) => ({ ...parsedRecipe(name, ingredientName), doubts: [] });

// Captures the body of the save request the page makes, so a test can assert
// what actually left the browser.
//
// Deliberately not asserted via the Shopping List, though that is the more
// end-to-end signal. The list is a single mutable resource shared by the whole
// account under DISABLE_AUTH, and Playwright runs spec *files* in parallel -
// shopping-list.spec.ts guards itself with serial mode within its own file, but
// nothing stops another file stomping it. An earlier version of this spec did
// exactly that and made an unrelated test time out.
//
// The boundary is honest about what it covers: this proves the classification
// survives extraction, the form and the save payload - the JS plumbing where
// both Phase 4 bugs actually were. What the server then does with it is covered
// by service.TestClassifyNewIngredients.
function captureSavePayload(page: Page) {
  const payloads: any[] = [];
  page.on('request', (request) => {
    // Built from API_HOST rather than a hardcoded suffix. This used to match
    // `endsWith('/recipes/recipe')`, which only worked because the API's base
    // path happened to end in `recipes` - changing it to /api/bigshop made this
    // capture silently stop firing, and the test failed on "no save request was
    // made" rather than on anything to do with the payload.
    if (request.method() === 'POST' && request.url() === `${API_HOST}/recipe`) {
      try {
        payloads.push(request.postDataJSON());
      } catch {
        // Not JSON; not the request we're after.
      }
    }
  });
  return payloads;
}

function expectClassificationInPayload(payloads: any[], ingredientName: string) {
  const saved = payloads.at(-1);
  expect(saved, 'a recipe save request should have been made').toBeTruthy();

  const ingredient = saved.ingredients.find((i: any) => i.name === ingredientName);
  expect(ingredient, `${ingredientName} should be in the save payload`).toBeTruthy();

  // The three fields the extractor proposed. Dropping any of them anywhere
  // between the route and here means the ingredient is never classified.
  expect(ingredient.baseUnit).toBe('gram');
  expect(ingredient.unitSizes).toEqual({ '': 150 });
}

test.describe('recipe import', () => {
  test('URL import carries an ingredient and its classification into the save payload', async ({ page, request }) => {
    const ingredientName = novel('url');
    const recipeName = `E2E URL Import ${runId}`;

    await page.route('**/api/parse-recipe-url', (route) =>
      route.fulfill({ json: parsedRecipe(recipeName, ingredientName) })
    );

    const payloads = captureSavePayload(page);

    await page.goto('/recipes/new');
    await page.getByRole('button', { name: 'Recipe Link' }).click();
    await page.getByLabel('Recipe URL').fill('https://example.com/a-recipe');
    // Filling alone does nothing: the parse fires on blur, Enter, or this
    // button. Clicking it is the least incidental of the three.
    await page.getByRole('button', { name: 'Fetch' }).click();

    // The form is populated from the parsed result before anything is saved.
    await expect(page.getByLabel('Recipe Name')).toHaveValue(recipeName);
    await expect(page.getByRole('group', { name: 'Serves' })).toContainText('5 people');
    await expect(page.getByText(ingredientName)).toBeVisible();

    await page.getByRole('button', { name: 'Save Recipe' }).click();
    await expect(page).toHaveURL(/\/recipes\/\d+$/);

    expectClassificationInPayload(payloads, ingredientName);
    expect(payloads.at(-1).serves).toBe(5);
    await deleteRecipeByName(request, recipeName);
  });

  test('photo import carries an ingredient and its classification into the save payload', async ({ page, request }) => {
    const ingredientName = novel('photo');
    const recipeName = `E2E Photo Import ${runId}`;

    await answerPhotoReads(page, () => ({ recipes: [photographed(recipeName, ingredientName)] }));

    const payloads = captureSavePayload(page);

    await page.goto('/recipes/new');
    await page.getByRole('button', { name: 'Import from Photos' }).click();
    // Any real file will do - the route is stubbed, so nothing ever reads it.
    // A path rather than an inline buffer because the e2e tsconfig has no
    // @types/node, so `Buffer` is not in scope here.
    await page.setInputFiles('input[type="file"]', 'specs/evidence/sidebar-alignment/after.png');

    const draft = page.getByRole('article', { name: recipeName });
    await expect(draft.getByText(ingredientName)).toBeVisible();
    await draft.getByRole('button', { name: 'Save recipe' }).click();
    await expect(page.getByRole('status')).toContainText(`Saved ${recipeName}`);

    expectClassificationInPayload(payloads, ingredientName);
    expect(payloads.at(-1).serves).toBe(5);
    await deleteRecipeByName(request, recipeName);
  });

  test('manual paste carries an ingredient and its classification into the save payload', async ({ page, request }) => {
    const ingredientName = novel('paste');
    const recipeName = `E2E Paste Import ${runId}`;

    // The one path that goes through appendIngredients rather than
    // initialRecipe, and the one that was already working.
    await page.route('**/api/parse-recipe-text', (route) =>
      route.fulfill({ json: { ingredients: parsedRecipe(recipeName, ingredientName).ingredients } })
    );

    const payloads = captureSavePayload(page);

    await page.goto('/recipes/new');
    await page.getByRole('button', { name: 'Enter Manually' }).click();
    await page.getByLabel('Recipe Name').fill(recipeName);
    await page.getByPlaceholder('2 tbsp olive oil').fill(`2 ${ingredientName}`);
    await page.getByRole('button', { name: 'Parse ingredients' }).click();

    await expect(page.getByText(ingredientName)).toBeVisible();

    await page.getByRole('button', { name: 'Save Recipe' }).click();
    await expect(page).toHaveURL(/\/recipes\/\d+$/);

    expectClassificationInPayload(payloads, ingredientName);
    await deleteRecipeByName(request, recipeName);
  });

  test('a saved recipe takes more ingredients and a new number of people', async ({ page, request }) => {
    const ingredientName = novel('added');
    const id = await createRecipe(request, {
      name: `E2E Added Ingredients ${runId}`,
      serves: 4,
      ingredients: [{ name: 'flour', quantity: '200', unit: 'gram' }],
    });
    await page.route('**/api/parse-recipe-text', (route) =>
      route.fulfill({ json: { ingredients: [{ name: ingredientName, quantity: '2', unit: '' }] } })
    );

    await page.goto(`/recipes/${id}/edit`);
    // What is saved comes first, so the paste box waits behind its button.
    const pasteBox = page.getByPlaceholder('2 tbsp olive oil');
    await expect(page.getByText('flour', { exact: true })).toBeVisible();
    await expect(pasteBox).toHaveCount(0);

    await page.getByRole('button', { name: 'Add ingredients' }).click();
    await pasteBox.fill(`2 ${ingredientName}`);
    await page.getByRole('button', { name: 'Parse ingredients' }).click();
    await expect(page.getByText(ingredientName)).toBeVisible();
    await page.getByRole('button', { name: 'One more person' }).click();
    await page.getByRole('button', { name: 'Update Recipe' }).click();
    await expect(page).toHaveURL(new RegExp(`/recipes/${id}(\\?|$)`));

    const saved = await (await request.get(`${API_HOST}/recipe/${id}`)).json();
    expect(saved.serves).toBe(5);
    expect(saved.ingredients.map((i: { name: string }) => i.name).sort()).toEqual([ingredientName, 'flour']);
    await deleteRecipeById(request, id);
  });
});

// Method Import: the same two sources, aimed at one field of a Recipe that
// already exists. Stubbed at the route for the same reason as above - the model
// is not what can break here, the journey from the pencil to a saved method is.
//
// Worth covering end to end rather than in Vitest alone because the feature is
// mostly plumbing between four places (the pencil's ?add=method, the edit page
// reading it, the form opening the panel, and the extracted text reaching the
// save payload), and each piece is individually correct in a way that says
// nothing about whether they are joined up.
test.describe('method import', () => {
  const importedMethod = '1. Mix everything together.\n2. Bake for 30 minutes.';

  // A Recipe with ingredients and no method - which is how nearly every
  // imported Recipe arrives, and the only state that shows the pencil.
  const methodlessRecipe = (name: string) => ({
    name,
    method: '',
    ingredients: [{ name: 'flour', quantity: '200', unit: 'gram' }],
  });

  test('the Method pencil leads to an import that fills the field in from a link', async ({ page, request }) => {
    const recipeName = `E2E Method Link ${runId}`;
    const id = await createRecipe(request, methodlessRecipe(recipeName));

    await page.route('**/api/parse-method-url', (route) => route.fulfill({ json: { method: importedMethod } }));

    await page.goto(`/recipes/${id}`);
    await page.getByRole('link', { name: 'Add a method' }).click();

    // The pencil is only worth anything if it lands on the Method with the
    // import already open - the edit form is long, and Method is at the bottom
    // of it on a phone.
    await expect(page).toHaveURL(new RegExp(`/recipes/${id}/edit\\?add=method$`));
    await expect(page.getByLabel('Recipe link')).toBeVisible();

    await page.getByLabel('Recipe link').fill('https://example.com/a-recipe');
    await page.getByRole('button', { name: 'Fetch' }).click();

    await expect(page.getByLabel('Method', { exact: true })).toHaveValue(importedMethod);

    await page.getByRole('button', { name: 'Update Recipe' }).click();
    await expect(page).toHaveURL(new RegExp(`/recipes/${id}`));
    // Rendered as steps on the Recipe page, so the pencil is gone and the
    // section it pointed at is filled in.
    await expect(page.getByText('Bake for 30 minutes.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Add a method' })).toHaveCount(0);

    await deleteRecipeById(request, id);
  });

  test('a photographed page fills the method in the same way', async ({ page, request }) => {
    const recipeName = `E2E Method Photo ${runId}`;
    const id = await createRecipe(request, methodlessRecipe(recipeName));

    await answerPhotoReads(page, () => ({ method: importedMethod }));

    await page.goto(`/recipes/${id}/edit?add=method`);
    await page.getByRole('button', { name: 'From a photo' }).click();
    await page.setInputFiles('input[type="file"]', 'specs/evidence/sidebar-alignment/after.png');

    await expect(page.getByLabel('Method', { exact: true })).toHaveValue(importedMethod, { timeout: 15_000 });

    await page.getByRole('button', { name: 'Update Recipe' }).click();
    await expect(page).toHaveURL(new RegExp(`/recipes/${id}`));
    await expect(page.getByText('Bake for 30 minutes.')).toBeVisible();

    await deleteRecipeById(request, id);
  });

  // The pencil only appears on an empty Method, but the panel is on the edit
  // form regardless - and a method the cook wrote is not something to lose to a
  // fetch they may have started before remembering they had one.
  test('offers rather than overwrites a method that is already there', async ({ page, request }) => {
    const recipeName = `E2E Method Kept ${runId}`;
    const id = await createRecipe(request, {
      ...methodlessRecipe(recipeName),
      method: 'My own method.',
    });

    await page.route('**/api/parse-method-url', (route) => route.fulfill({ json: { method: importedMethod } }));

    await page.goto(`/recipes/${id}/edit?add=method`);
    await page.getByLabel('Recipe link').fill('https://example.com/a-recipe');
    await page.getByRole('button', { name: 'Fetch' }).click();

    await expect(page.getByText('There is already a method here.')).toBeVisible();
    await expect(page.getByLabel('Method', { exact: true })).toHaveValue('My own method.');

    await page.getByRole('button', { name: 'Replace the method' }).click();
    await expect(page.getByLabel('Method', { exact: true })).toHaveValue(importedMethod);

    await deleteRecipeById(request, id);
  });
});

// Several cookbook photos at once: what a cook does between choosing them and
// having Recipes. The photos are told apart by the order they are asked about,
// which is the order they were chosen in.
test.describe('a stack of photos', () => {
  const PHOTO = 'specs/evidence/sidebar-alignment/after.png';
  const onion = { name: 'onion', quantity: '1', unit: '' };

  const answerPhotos = async (page: Page, answers: unknown[]) => {
    await answerPhotoReads(page, () => {
      const recipes = answers.shift();
      return recipes && { recipes };
    });
    await page.goto('/recipes/new?source=camera');
  };
  const choosePhotos = (page: Page, count: number) =>
    page.setInputFiles('input[type="file"]', Array.from({ length: count }, () => PHOTO));

  test('joins two pages of one recipe, asks about an unclear amount, and keeps the batch through a reload', async ({ page, request }) => {
    const recipeName = `E2E Two Pages ${runId}`;
    await answerPhotos(page, [
      [{ name: recipeName, tags: [], method: '1. Fry the onion.', ingredients: [onion, { name: 'chilli', quantity: '1', unit: '' }], doubts: [{ ingredient: 1, readings: ['1', '7'] }] }],
      [{ name: '', tags: [], method: '1. Simmer for an hour.', ingredients: [], doubts: [] }],
    ]);
    const payloads = captureSavePayload(page);
    await choosePhotos(page, 1);
    const draft = page.getByRole('article', { name: recipeName });
    await expect(draft).toBeVisible();
    await choosePhotos(page, 1);

    await page.getByRole('button', { name: 'Yes, join them' }).click();
    await draft.getByRole('button', { name: '7', exact: true }).click();
    await expect(draft.getByText('7 chilli')).toBeVisible();

    // Long enough for the batch to be written.
    await page.waitForTimeout(1000);
    await page.goto('/recipes/new?source=camera');
    await expect(page.getByRole('article')).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^Enlarge photo/ })).toHaveCount(2);

    await draft.getByRole('button', { name: 'Save recipe' }).click();
    await expect(page.getByRole('status')).toContainText(`Saved ${recipeName}`);
    await expect(page.getByRole('article')).toHaveCount(0);

    expect(payloads.at(-1)).toMatchObject({ method: '1. Fry the onion.\n2. Simmer for an hour.', serves: 2 });
    expect(payloads.at(-1).ingredients[1].quantity).toBe('7');
    await deleteRecipeByName(request, recipeName);
  });

  test('adds only the method to a recipe that has none', async ({ page, request }) => {
    const recipeName = `E2E Missing Method ${runId}`;
    const id = await createRecipe(request, { name: recipeName, method: '', ingredients: [{ name: 'flour', quantity: '200', unit: 'gram' }] });
    await answerPhotos(page, [[{ name: recipeName.toUpperCase(), tags: [], method: '1. Bake for 30 minutes.', ingredients: [onion], doubts: [] }]]);
    await choosePhotos(page, 1);

    await page.getByRole('button', { name: 'Add this method to it' }).click();
    await page.getByRole('link', { name: recipeName }).last().click();

    await expect(page).toHaveURL(new RegExp(`/recipes/${id}$`));
    await expect(page.getByText('Bake for 30 minutes.')).toBeVisible();
    const saved = await (await request.get(`${API_HOST}/recipe/${id}`)).json();
    expect(saved.ingredients.map(({ name }: { name: string }) => name.toLowerCase())).toEqual(['flour']);
    await deleteRecipeById(request, id);
  });

  test('edits one recipe in the form and comes back to the rest', async ({ page, request }) => {
    const first = `E2E Edited ${runId}`;
    const second = `E2E Waiting ${runId}`;
    await answerPhotos(page, [[
      { name: first, tags: [], method: '', ingredients: [onion], doubts: [] },
      { name: second, tags: [], method: '', ingredients: [onion], doubts: [] },
    ]]);
    await choosePhotos(page, 1);

    await page.getByRole('article', { name: first }).getByRole('button', { name: 'Edit' }).click();
    await expect(page.getByLabel('Recipe Name')).toHaveValue(first);
    await page.getByLabel('Recipe Name').fill(`${first} again`);
    await page.getByRole('button', { name: 'Save Recipe' }).click();

    await expect(page.getByRole('status')).toContainText(`Saved ${first} again`);
    await expect(page.getByRole('article', { name: second })).toBeVisible();
    await deleteRecipeByName(request, `${first} again`);
  });

  test('a photo that fails can be tried again', async ({ page }) => {
    const answers: unknown[] = [];
    await answerPhotos(page, answers);
    await choosePhotos(page, 1);
    await expect(page.getByText('This photo could not be read. Please try again.')).toBeVisible();

    answers.push([{ name: 'Dal', tags: [], method: '', ingredients: [onion], doubts: [] }]);
    await page.getByRole('button', { name: 'Try again' }).click();

    await expect(page.getByRole('article', { name: 'Dal' })).toBeVisible();
  });
});
