import { parse } from 'node-html-parser';

// Keep the LLM's input bounded - a full recipe page can be hundreds of KB, almost all of it
// script/style/nav noise that costs tokens without adding signal.
const MAX_TEXT_LENGTH = 60000;
const NOISE_SELECTOR = 'script, style, svg, noscript, iframe, link, meta, head';

// htmlToInput turns a fetched recipe page into the text the extractor reads.
//
// It prefers the page's schema.org JSON-LD Recipe, and falls back to the page's
// visible text. Both of those are deliberate, and both were bugs (follow-ups.md
// #40): the old version stripped every <script> - which is where the JSON-LD
// lives - and then truncated the remaining *markup* at 60,000 characters. On a
// modern recipe site that markup is mostly class attributes, so BBC Good Food's
// chicken tzatziki wraps put its ingredients at character 108,000 of 165,000 and
// the model never saw them. It dutifully returned an empty ingredients array for
// a page whose ingredients were right there in a JSON blob.
//
// Visible text rather than markup is the fix for the general case: the same page
// is 6,000 characters of text, so the limit stops being something a real page
// can hit. JSON-LD, where a site publishes it, is better still - it is the
// recipe already separated from the page, with no nav or related-recipe
// sidebars for the model to mistake for ingredients.
//
// `url` is where the page was actually served from - `res.url`, after redirects,
// not the link the cook pasted - and is optional. It only matters for sites that
// need reading differently, which today means YouTube.
export function htmlToInput(html, url) {
  const video = isYouTube(url) ? videoToText(html) : null;
  if (video) {
    return { type: 'text', source: 'page', text: video.slice(0, MAX_TEXT_LENGTH) };
  }

  const document = parsePage(html);

  const structured = recipeFromJsonLd(document);
  if (structured) {
    return { type: 'text', source: 'page', text: structured.text.slice(0, MAX_TEXT_LENGTH) };
  }

  // Read before the <head> goes: the title is often the only place the recipe's
  // name appears as plain text.
  const title = document.querySelector('title')?.text?.trim();
  document.querySelectorAll(NOISE_SELECTOR).forEach((el) => el.remove());
  const text = [title, document.structuredText].filter(Boolean).join('\n');

  return { type: 'text', source: 'page', text: text.slice(0, MAX_TEXT_LENGTH) };
}

// The name of the Recipe a page publishes as JSON-LD, or null if it publishes none
// that an import could read. Dave checks a page with this before suggesting it.
export function recipeName(html) {
  const name = recipeFromJsonLd(parsePage(html))?.recipe.name;
  // Parsed again because sites escape it: "Mac &amp; cheese".
  return name ? parse(plainText(name)).text.trim() || null : null;
}

// node-html-parser reads a doctype as a text node, so it would otherwise reach
// the extractor as a literal "<!DOCTYPE html>".
function parsePage(html) {
  return parse(html.replace(/^\s*<!doctype[^>]*>/i, ''));
}

// Matching the fetched URL is what makes youtu.be links work with no check of
// their own: they redirect to www.youtube.com.
function isYouTube(url) {
  if (!url) return false;
  const { hostname } = new URL(url);
  return hostname === 'youtube.com' || hostname.endsWith('.youtube.com');
}

// Renders a YouTube video's title and description as plain text, or null when
// they can't be read. The watch page is rendered client-side: its JSON-LD is a
// VideoObject and its static HTML has no description in it, so the only full
// copies are in its bootstrap scripts. `og:description` looks like the tidier
// source and isn't - YouTube truncates it to 160 characters, well short of the
// ingredients.
//
// There are two copies, and it takes both. The player's is the plainest, but
// YouTube leaves it out (LOGIN_REQUIRED, "confirm you're not a bot") when the
// request comes from a data centre, which is where this runs. The same response
// still carries the description in the data for the page around the player.
//
// This is YouTube's private data and may change shape without notice, so every
// failure returns null and the page is read like any other.
//
// The description is deliberately passed on whole, social links and all. The
// obvious trims can eat the recipe - a "-----" rule is as likely to underline
// "Ingredients" as to end them, and "Browning sauce: https://..." is an
// ingredient with an affiliate link - while the model already ignores the rest.
function videoToText(html) {
  for (const { title, description } of [videoFromPlayer(html), videoFromPageData(html)]) {
    if (typeof description === 'string' && description.trim()) {
      return [title ? `Name: ${plainText(title)}` : '', description.trim()].filter(Boolean).join('\n');
    }
  }

  return null;
}

function videoFromPlayer(html) {
  const details = bootstrapData(html, 'ytInitialPlayerResponse')?.videoDetails;
  return { title: details?.title, description: details?.shortDescription };
}

function videoFromPageData(html) {
  const contents = bootstrapData(html, 'ytInitialData')?.contents?.twoColumnWatchNextResults?.results?.results?.contents;
  const sections = Array.isArray(contents) ? contents : [];
  const titleRuns = sections.find((s) => s?.videoPrimaryInfoRenderer)?.videoPrimaryInfoRenderer.title?.runs;
  const secondary = sections.find((s) => s?.videoSecondaryInfoRenderer)?.videoSecondaryInfoRenderer;

  return {
    title: Array.isArray(titleRuns) ? titleRuns.map((run) => run?.text ?? '').join('') : undefined,
    description: secondary?.attributedDescription?.content,
  };
}

// Reads the object a YouTube page assigns to `var <name>`, or null.
function bootstrapData(html, name) {
  // Requiring the next statement or the end of the script after "};" stops a
  // "};" inside the description from ending the match early.
  const match = html.match(new RegExp(`var ${name}\\s*=\\s*(\\{.*?\\})\\s*;\\s*(?:var\\s|</script>)`, 's'));
  if (!match) return null;

  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

// The page's schema.org Recipe, with its plain text, or null when the page has
// none - or has one carrying no ingredients, which is no better than the page
// text and worth falling back from rather than trusting.
function recipeFromJsonLd(document) {
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    let parsed;
    try {
      parsed = JSON.parse(script.text);
    } catch {
      // A single malformed block is normal on a page carrying several; it must
      // not take the whole import down when another block holds the recipe.
      continue;
    }

    for (const recipe of recipeNodes(parsed)) {
      const text = recipeToText(recipe);
      if (text) return { recipe, text };
    }
  }

  return null;
}

// Finds the Recipe nodes in a JSON-LD block. Sites nest them every way the spec
// allows: a bare object, a top-level array, or a `@graph` of every entity on the
// page, with `@type` itself sometimes an array.
function recipeNodes(value) {
  if (Array.isArray(value)) return value.flatMap(recipeNodes);
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value['@graph'])) return recipeNodes(value['@graph']);

  const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
  return types.includes('Recipe') ? [value] : [];
}

function recipeToText(recipe) {
  const ingredients = toArray(recipe.recipeIngredient)
    .filter((line) => typeof line === 'string')
    .map(plainText)
    .filter(Boolean);

  if (!ingredients.length) return null;

  const steps = instructionSteps(recipe.recipeInstructions);

  return [
    recipe.name ? `Name: ${plainText(recipe.name)}` : '',
    recipe.recipeYield ? `Serves: ${toArray(recipe.recipeYield).join(', ')}` : '',
    'Ingredients:',
    ...ingredients.map((line) => `- ${line}`),
    ...(steps.length ? ['Method:', ...steps.map((step, i) => `${i + 1}. ${step}`)] : []),
  ]
    .filter(Boolean)
    .join('\n');
}

// recipeInstructions is the least consistently modelled field in the whole
// schema: a single prose string, an array of strings, an array of HowToStep
// objects, or HowToSections each wrapping their own list of steps.
function instructionSteps(value) {
  if (typeof value === 'string') return [plainText(value)].filter(Boolean);
  if (Array.isArray(value)) return value.flatMap(instructionSteps);
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value.itemListElement)) return instructionSteps(value.itemListElement);

  return typeof value.text === 'string' ? [plainText(value.text)].filter(Boolean) : [];
}

// Some sites put markup inside their JSON-LD strings. It reaches the model as
// tags otherwise, which is exactly the noise the structured path exists to avoid.
function plainText(value) {
  const text = String(value ?? '');
  return (text.includes('<') ? parse(text).structuredText : text).replace(/\s+/g, ' ').trim();
}

function toArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}
