import Spinner from '@components/recipe-form/spinner';
import Form from '@components/recipe-form/Form';
import Layout, { MainContent } from '@components/layout'
import PageHeading from '@components/page-heading';
import styles from './index.module.css';
import { useRouter } from 'next/router';
import { useState, useEffect } from 'react';
import Button from '@components/button';
import Message from '@components/message';
import PhotoButton from '@components/photo-button';
import SourceTabs from '@components/source-tabs';
import { useMutation } from '@tanstack/react-query';
import { nextApiPost } from '../../lib/api-client';
import useAuth from '@hooks/use-auth';
import usePhotoImport from '@hooks/use-photo-import';
import type { Recipe as RecipeModel } from '../../types/models';

const SOURCE_TABS: { id: 'url' | 'camera' | 'manual'; label: string }[] = [
  { id: 'url', label: 'Recipe Link' },
  { id: 'camera', label: 'Import from Camera' },
  { id: 'manual', label: 'Enter Manually' },
];

interface ParsedIngredient {
  name?: string;
  quantity?: string;
  unit?: string;
  baseUnit?: string;
  displayUnit?: string;
  unitSizes?: Record<string, number>;
  pantryStaple?: boolean;
}

interface ParseUrlResult {
  name?: string;
  ingredients?: ParsedIngredient[];
  method?: string;
  tags?: string[];
  serves?: number;
  error?: string;
}

interface ImageJobStatus {
  status: 'completed' | 'failed' | 'processing';
  result?: { name?: string; ingredients?: ParsedIngredient[]; method?: string; tags?: string[]; serves?: number };
  error?: string;
}

// Extraction results (from either source) carry loosely-shaped ingredients -
// same normalization Form.tsx's appendIngredients already does for
// bulk-paste extraction, applied here for URL/photo extraction too.
// baseUnit/displayUnit/unitSizes are catalog metadata the extractor proposes for
// ingredients this app has not seen (CONTEXT.md's Unit Size). They must survive
// this hop: URL and Photo import reach the form through initialRecipe rather
// than appendIngredients, so anything dropped here never reaches the save
// payload and the ingredient is never classified. An earlier version of this
// function destructured only name/quantity/unit and silently lost them for two
// of the three Import Sources.
function normalizeParsedIngredients(ingredients?: ParsedIngredient[]): RecipeModel['ingredients'] {
  return (ingredients || []).map(({ name, quantity, unit, baseUnit, displayUnit, unitSizes, pantryStaple }) => ({
    name: name || '',
    quantity: quantity || '',
    unit: unit || '',
    ...(baseUnit ? { baseUnit } : {}),
    ...(displayUnit !== undefined && displayUnit !== null ? { displayUnit } : {}),
    ...(unitSizes ? { unitSizes } : {}),
    ...(pantryStaple ? { pantryStaple } : {}),
  }));
}

const NewRecipe = () => {
  const title = 'Add New Recipe';
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<'url' | 'camera' | 'manual'>('url');
  // Lets a caller land straight on a specific Import Source rather than always
  // starting on the tab picker - specifically the onboarding welcome's Archive
  // CTA (/recipes/new?source=camera), which specs/onboarding.md's Stage 2
  // describes as "skipping the intermediate 'add a recipe' menu for this one
  // action". Interpreted here as zero required clicks to reach the camera
  // UI, not as removing the picker from the page: SOURCE_TABS below still
  // renders and stays switchable, deliberately, so someone who arrives this
  // way but whose cookbook page won't photograph well can still reach URL or
  // Manual without a dead end. "Skip the menu" and "the menu no longer
  // exists for anyone arriving this way" aren't the same claim; this is the
  // first, not the second.
  //
  // Same shape as pages/account.tsx's ?invite= and pages/recipes/[id]/index.
  // tsx's ?stored=: gated on router.isReady rather than read in useState's
  // initializer, since query is still empty on a hard load's first render;
  // and stripped via router.replace once consumed, so a reload doesn't need
  // the tab bar's own visible state to disagree with an address bar nobody
  // asked to keep.
  useEffect(() => {
    if (!router.isReady) return;
    const source = router.query.source;
    if (source === 'url' || source === 'camera' || source === 'manual') {
      setActiveTab(source); // eslint-disable-line react-hooks/set-state-in-effect
      router.replace('/recipes/new', undefined, { shallow: true });
    }
  }, [router.isReady]); // eslint-disable-line react-hooks/exhaustive-deps
  const [APIError, setAPIError] = useState<string | null>(null);
  const [errorDetails, setErrorDetails] = useState<string | null>(null);
  const [parsedRecipe, setParsedRecipe] = useState<Partial<RecipeModel> | null>(null);
  // Which Import Source produced `parsedRecipe`, recorded when the import lands
  // rather than read off the tab at save time. The cook can switch to Enter
  // Manually to tidy up a fetched recipe without that changing where it came
  // from, so the currently-selected tab is not the answer.
  const [parsedSource, setParsedSource] = useState<'url' | 'photo' | null>(null);
  const [urlValue, setUrlValue] = useState('');
  const [urlFetched, setUrlFetched] = useState('');
  const { getAccessTokenSilently } = useAuth();

  const showError = (error: string, details: string) => {
    setAPIError(error);
    setErrorDetails(details);
  };

  // Both import routes read the canonical Ingredient/Unit names from the
  // database themselves. Both are extraction only - they write no Big Shop
  // state, so neither invalidates anything. The Ingredients and Units an
  // import introduces are created when the Recipe is saved, and it is
  // Form.tsx's save that invalidates for them.
  const parseUrlMutation = useMutation({
    mutationFn: async (payload: { url: string }) => {
      const token = await getAccessTokenSilently();
      return nextApiPost<ParseUrlResult>('/api/parse-recipe-url', payload, token);
    }
  });

  const { importPhoto, importing } = usePhotoImport<ImageJobStatus['result']>({
    onStart: () => {
      setAPIError(null);
      setErrorDetails(null);
      setParsedRecipe(null);
      setParsedSource(null);
    },
    onInvalidFile: () => showError('Invalid file type', 'Please select an image file (JPEG, PNG, etc.).'),
    onUploadError: () => showError('Failed to process image', 'An unexpected error occurred. Please try again.'),
    onFailed: (job) => showError('Processing failed', job.error || 'An error occurred while processing the image.'),
    onCompleted: (job) => {
      const { name, ingredients, method, tags, serves } = job.result || {};
      setParsedRecipe({ name, ingredients: normalizeParsedIngredients(ingredients), method, tags, serves });
      setParsedSource('photo');
    }
  });

  const fetchFromUrl = async (rawUrl: string) => {
    const trimmed = (rawUrl || '').trim();
    if (!trimmed || trimmed === urlFetched) return;

    let parsedUrl;
    try {
      parsedUrl = new URL(trimmed);
    } catch {
      // Not a full URL yet - wait for more input rather than erroring on every keystroke.
      return;
    }

    setAPIError(null);
    setErrorDetails(null);

    try {
      const result = await parseUrlMutation.mutateAsync({ url: parsedUrl.href });
      setUrlFetched(trimmed);
      setParsedRecipe({
        name: result.name || '',
        ingredients: normalizeParsedIngredients(result.ingredients),
        method: result.method || '',
        remoteUrl: parsedUrl.href,
        tags: result.tags || [],
        serves: result.serves
      });
      setParsedSource('url');
    } catch (err) {
      setAPIError('Failed to fetch recipe');
      setErrorDetails(err instanceof Error ? err.message : 'Could not extract a recipe from that link. Please check it and try again, or use Enter Manually.');
    }
  };

  // A link to import a particular recipe (/recipes/new?url=...), which is what
  // Import on one of Dave's suggestions is. His panel opens over this page too, so
  // unlike ?source= this can arrive when the page is already showing.
  const requestedUrl = router.isReady && typeof router.query.url === 'string' ? router.query.url : null;
  useEffect(() => {
    if (!requestedUrl) return;
    // On a timer because React mounts a page twice in development, and a request
    // started by the first mount would never be seen to finish by the second.
    const timer = setTimeout(() => {
      setActiveTab('url');
      setUrlValue(requestedUrl);
      fetchFromUrl(requestedUrl);
      router.replace('/recipes/new', undefined, { shallow: true });
    });
    return () => clearTimeout(timer);
  }, [requestedUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Layout pageTitle={title}>
      <MainContent>
        <PageHeading subheading="Paste a link, photograph a page, or type it in yourself.">
          {title}
        </PageHeading>

        <SourceTabs tabs={SOURCE_TABS} selected={activeTab} onSelect={setActiveTab} className={styles.sourceTabs} />

        { activeTab === 'url' && (
          <div className={styles.sourceSection}>
            <label htmlFor="recipe-url-input">Recipe URL</label>
            <div className={styles.sourceInputGroup}>
              <input
                id="recipe-url-input"
                placeholder="https://"
                autoComplete="off"
                type="text"
                value={urlValue}
                onChange={(e) => setUrlValue(e.target.value)}
                onBlur={(e) => fetchFromUrl(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); fetchFromUrl(urlValue); } }}
              />
              <Button style="primary" disabled={parseUrlMutation.isPending} onClick={(e) => { e.preventDefault(); fetchFromUrl(urlValue); }}>
                Fetch
                { parseUrlMutation.isPending && <Spinner /> }
              </Button>
            </div>
          </div>
        )}

        { activeTab === 'camera' && (
          <div className={styles.sourceSection}>
            <PhotoButton label="Take or upload a photo" onPhoto={importPhoto} importing={importing} />
          </div>
        )}

        { APIError && <Message status="error" message={APIError} details={errorDetails} /> }

        { (activeTab === 'manual' || parsedRecipe) && (
          // `importSource` is how this Recipe arrived, for the analytics event
          // the Form fires on a successful save. `parsedSource` is set when an
          // extraction lands, so it survives the cook switching tabs afterwards
          // to tidy the result up. The Form upgrades 'manual' to 'text' if the
          // bulk paste box is used - see there.
          <Form
            initialRecipe={parsedRecipe || {}}
            mode="new"
            importSource={parsedSource ?? 'manual'}
          />
        )}
      </MainContent>
    </Layout>
  )
}

export default NewRecipe
