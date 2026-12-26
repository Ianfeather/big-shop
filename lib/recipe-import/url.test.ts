import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from 'vitest';
import { htmlToInput, recipeName } from './url';

// A verbatim saved copy of a page that used to import as an empty Recipe
// (follow-ups.md #40). It is here at full size on purpose: the bug was that a
// real page's markup is big enough to blow past the truncation limit before the
// ingredients appear, so a trimmed-down fixture would pass against the broken
// code it exists to catch.
const bbcGoodFood = readFileSync(
  join(__dirname, '__fixtures__', 'bbcgoodfood-chicken-tzatziki-wraps.html'),
  'utf8'
);

// Also a full-size saved page, verbatim but for Google's API keys, the visitor
// token and the server's IP address, blanked at their original lengths. It was
// saved from a cloud server on 2026-12-24, and that matters: YouTube answers a data centre with a player response that has no
// videoDetails ("Sign in to confirm you're not a bot"), so this is the page the
// deployed route has to cope with rather than the one a browser sees.
const youTubeJerkMarinade = readFileSync(
  join(__dirname, '__fixtures__', 'youtube-jerk-marinade.html'),
  'utf8'
);

describe('htmlToInput', () => {
  describe('against a saved real page', () => {
    const { text } = htmlToInput(bbcGoodFood);

    it('includes every ingredient the page lists', () => {
      for (const ingredient of ['cucumber', 'Greek yogurt', 'chicken breast', 'olive oil', 'wholemeal wraps', 'tomatoes']) {
        expect(text).toContain(ingredient);
      }
    });

    it('includes the name and the method', () => {
      expect(text).toContain('Chicken & tzatziki wraps');
      expect(text).toContain('Warm the wraps');
    });

    it('stays comfortably inside the length the extractor is given', () => {
      // The regression itself: the page is over 500KB, and the ingredients used
      // to sit beyond the cut.
      expect(bbcGoodFood.length).toBeGreaterThan(100000);
      expect(text!.length).toBeLessThan(60000);
    });
  });

  it('prefers the JSON-LD recipe over the page text', () => {
    const html = `
      <html><head><script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Recipe',
        name: 'Omelette',
        recipeIngredient: ['3 eggs', '20g butter'],
        recipeInstructions: [
          { '@type': 'HowToStep', text: 'Beat the eggs.' },
          { '@type': 'HowToStep', text: 'Fry them.' }
        ]
      })}</script></head>
      <body><p>Sponsored: buy our pans</p></body></html>`;

    const { text } = htmlToInput(html);

    expect(text).toBe(
      ['Name: Omelette', 'Ingredients:', '- 3 eggs', '- 20g butter', 'Method:', '1. Beat the eggs.', '2. Fry them.'].join('\n')
    );
  });

  it('decodes the entities sites leave in their JSON-LD', () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      '@type': 'Recipe',
      name: 'Mac &amp; cheese',
      recipeYield: '4 &ndash; 6',
      recipeIngredient: ['&frac12; tsp salt', '<b>2</b> eggs'],
      recipeInstructions: 'Bake until &quot;just set&quot;.'
    })}</script>`;

    expect(htmlToInput(html).text).toBe(
      ['Name: Mac & cheese', 'Serves: 4 – 6', 'Ingredients:', '- ½ tsp salt', '- 2 eggs', 'Method:', '1. Bake until "just set".'].join('\n')
    );
  });

  it('finds a recipe nested in a @graph, with an array @type', () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      '@graph': [
        { '@type': 'WebPage', name: 'Not the recipe' },
        { '@type': ['Recipe', 'NewsArticle'], name: 'Soup', recipeIngredient: ['1 onion'] }
      ]
    })}</script>`;

    expect(htmlToInput(html).text).toBe(['Name: Soup', 'Ingredients:', '- 1 onion'].join('\n'));
  });

  it('flattens HowToSections and strips markup out of JSON-LD strings', () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      '@type': 'Recipe',
      name: 'Pie',
      recipeIngredient: ['<span>200g</span> flour'],
      recipeInstructions: [
        { '@type': 'HowToSection', itemListElement: [{ '@type': 'HowToStep', text: 'Make the pastry.' }] },
        { '@type': 'HowToSection', itemListElement: [{ '@type': 'HowToStep', text: '<p>Bake it.</p>' }] }
      ]
    })}</script>`;

    const { text } = htmlToInput(html);

    expect(text).toContain('- 200g flour');
    expect(text).toContain('1. Make the pastry.');
    expect(text).toContain('2. Bake it.');
    expect(text).not.toContain('<span>');
  });

  it('skips a malformed block and keeps reading the rest', () => {
    const html = `
      <script type="application/ld+json">{ not json at all </script>
      <script type="application/ld+json">${JSON.stringify({
        '@type': 'Recipe',
        name: 'Stew',
        recipeIngredient: ['500g beef']
      })}</script>`;

    expect(htmlToInput(html).text).toContain('- 500g beef');
  });

  it('falls back to the page text when there is no JSON-LD recipe', () => {
    const html = `
      <html><head><title>Pancakes</title><script>tracking()</script><style>.a{color:red}</style></head>
      <body><h1>Pancakes</h1><ul><li>2 eggs</li><li>300ml milk</li></ul></body></html>`;

    const { text } = htmlToInput(html);

    expect(text).toContain('Pancakes');
    expect(text).toContain('2 eggs');
    expect(text).toContain('300ml milk');
    expect(text).not.toContain('tracking()');
    expect(text).not.toContain('color:red');
  });

  it('falls back when the JSON-LD recipe carries no ingredients', () => {
    const html = `
      <script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', name: 'Toast' })}</script>
      <body><ul><li>2 slices of bread</li></ul></body>`;

    expect(htmlToInput(html).text).toContain('2 slices of bread');
  });

  it('does not pass the doctype on as page text', () => {
    const { text } = htmlToInput('<!DOCTYPE html><html><body><p>2 eggs</p></body></html>');

    expect(text).toContain('2 eggs');
    expect(text).not.toMatch(/doctype/i);
  });

  describe('YouTube', () => {
    const watchUrl = 'https://www.youtube.com/watch?v=abc';

    describe('against a saved real page', () => {
      const url = 'https://www.youtube.com/watch?v=buq4Bbpe-RY';

      it('includes the title and the ingredients from the description', () => {
        const { text, source } = htmlToInput(youTubeJerkMarinade, url);

        expect(source).toBe('page');
        expect(text).toContain('Name: Jerk Marinade | The Best Homemade Jerk Seasoning!');
        for (const ingredient of ['Scotch Bonnet', 'Browning Sauce', 'Pimento']) {
          expect(text).toContain(ingredient);
        }
      });

      it('has none of them in the page text, so only the description can supply them', () => {
        expect(htmlToInput(youTubeJerkMarinade).text).not.toMatch(/scotch bonnet|browning sauce|pimento/i);
      });
    });

    function watchPage(videoDetails: object) {
      return `<html><head><title>Fallback title - YouTube</title></head><body>
        <script>var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails })};var meta = 1;</script>
      </body></html>`;
    }

    it('reads the title and description as a scraped page', () => {
      const html = watchPage({ title: 'Best Pancakes', shortDescription: 'Ingredients\n2 eggs\n300ml milk\n' });

      expect(htmlToInput(html, watchUrl)).toEqual({
        type: 'text',
        source: 'page',
        text: 'Name: Best Pancakes\nIngredients\n2 eggs\n300ml milk'
      });
    });

    it('is not cut short by a "};" inside the description', () => {
      const html = watchPage({ title: 'Pancakes', shortDescription: 'So good {yum};\n2 eggs' });

      expect(htmlToInput(html, watchUrl).text).toContain('2 eggs');
    });

    // Both are what a careless trim of the description would throw away.
    it('keeps ingredients that sit below a rule or carry a link', () => {
      const html = watchPage({
        title: 'Jerk',
        shortDescription: 'INGREDIENTS\n----------\n2 onions\nBrowning sauce: https://example.com/a'
      });

      const { text } = htmlToInput(html, watchUrl);

      expect(text).toContain('2 onions');
      expect(text).toContain('Browning sauce');
    });

    it.each([
      ['no bootstrap data', '<title>Pancakes - YouTube</title><body>About</body>'],
      ['malformed bootstrap data', '<title>Pancakes - YouTube</title><script>var ytInitialPlayerResponse = {nope};</script>'],
      ['no videoDetails', '<title>Pancakes - YouTube</title><script>var ytInitialPlayerResponse = {};</script>'],
      ['an empty description', `<title>Pancakes - YouTube</title>${watchPage({ title: 'X', shortDescription: ' ' })}`]
    ])('falls back to the page text given %s', (_case, html) => {
      expect(htmlToInput(html, watchUrl).text).toContain('Pancakes - YouTube');
    });

    it.each(['https://example.com/recipe', 'https://notyoutube.com/watch', undefined])(
      'leaves a page from %s on the JSON-LD path',
      (url) => {
        const html = `${watchPage({ title: 'A video', shortDescription: 'Not this' })}
          <script type="application/ld+json">${JSON.stringify({
            '@type': 'Recipe',
            name: 'Stew',
            recipeIngredient: ['500g beef']
          })}</script>`;

        expect(htmlToInput(html, url).text).toBe('Name: Stew\nIngredients:\n- 500g beef');
      }
    );
  });
});

describe('recipeName', () => {
  const page = (recipe: object) => `<!doctype html><script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', ...recipe })}</script>`;

  it('reads the name of a recipe that can be imported', () => {
    expect(recipeName(bbcGoodFood)).toBe('Chicken & tzatziki wraps');
    expect(recipeName(page({ name: 'Mac &amp; cheese', recipeIngredient: ['Macaroni'] }))).toBe('Mac & cheese');
  });

  it('is null for a page without one', () => {
    expect(recipeName(page({ name: 'Members only', recipeIngredient: [] }))).toBeNull();
    expect(recipeName('<title>50 best curries</title>')).toBeNull();
  });
});
