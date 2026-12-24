import { readdirSync, readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';

// Keeps pages/styles.css the one place a design value is defined. Each failure
// says what to write instead.

// Literals that equal a token but stay, as 'file property: value'.
const ALLOWED_LITERALS = [
  // Being reworked separately; delete these two once the spinner uses tokens.
  'components/recipe-form/spinner.module.css margin-left: 10px',
  'components/recipe-form/spinner.module.css border-radius: 50%',
  // .checkboxContainer is unused; delete this with the class.
  'components/recipe-form/form.module.css margin: 0 0 0 10px'
];

// Tokens nothing uses. Delete the entry with the token.
const ALLOWED_UNUSED = ['--shadow-card'];

// Which properties a token is for, so that a 4px gap is not told to use
// --radius-sm. A token whose value is a hex colour suits any property.
const PROPERTIES_FOR: [RegExp, RegExp][] = [
  [/^--space-/, /^(margin|padding|gap|row-gap|column-gap|grid-gap)/],
  [/^--text-/, /^font(-size)?$/],
  [/^--font-/, /^font(-family)?$/],
  [/^--radius-/, /^border-.*radius$/],
  [/^--shadow-/, /^box-shadow$/]
];

const PAGE = 'pages/dev/design-system.tsx';

const files = ['components', 'hooks', 'lib', 'pages'].flatMap(dir =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' }).map(file => `${dir}/${file}`)
).filter(file => /\.(css|tsx?)$/.test(file) && !/\.test\./.test(file));

const read = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const sources = files.map(file => ({ file, text: read(file) }));
const declarations = (text: string) =>
  [...text.matchAll(/([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)].map(([, prop, value]) => ({ prop, value: value.trim() }));

const root = read('pages/styles.css').match(/:root\s*{([^}]*)}/)![1];
const tokens = new Map(declarations(root).map(({ prop, value }) => [prop, value]));

// #FFF and #ffffff are the same colour.
const normalise = (value: string) => value.toLowerCase().replace(/#([\da-f])([\da-f])([\da-f])\b/g, '#$1$1$2$2$3$3');

const contains = (value: string, literal: string) => {
  const escaped = normalise(literal).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w.#-])${escaped}(?![\\w.%-])`).test(normalise(value));
};

const suits = (token: string, prop: string) =>
  tokens.get(token)!.startsWith('#') || PROPERTIES_FOR.some(([name, props]) => name.test(token) && props.test(prop));

describe('design tokens', () => {
  it('are used wherever a stylesheet writes a value that equals one', () => {
    const problems = sources.filter(({ file }) => file.endsWith('.css')).flatMap(({ file, text }) =>
      declarations(text)
        .filter(({ prop, value }) => !tokens.has(prop) && !ALLOWED_LITERALS.includes(`${file} ${prop}: ${value}`))
        .flatMap(({ prop, value }) => [...tokens]
          .filter(([token, literal]) => suits(token, prop) && contains(value, literal))
          .map(([token, literal]) => `${file} "${prop}: ${value}": use var(${token}) instead of ${literal}`)));
    expect(problems).toEqual([]);
  });

  it('are defined wherever they are used', () => {
    // A component can also set a property inline, as tag-pill does with --tag-color.
    const defined = new Set(sources.flatMap(({ text }) => [...text.matchAll(/(--[\w-]+)['"]?\s*:/g)].map(m => m[1])));
    const problems = sources.flatMap(({ file, text }) => [...text.matchAll(/var\(\s*(--[\w-]+)/g)]
      .filter(([, name]) => !defined.has(name))
      .map(([, name]) => `${file} uses var(${name}), which nothing defines: use a token from pages/styles.css`));
    expect(problems).toEqual([]);
  });

  it('are all used somewhere other than the design system page', () => {
    const used = sources.filter(({ file }) => !file.startsWith('pages/dev/')).map(({ text }) => text).join();
    const problems = [...tokens.keys()]
      .filter(token => !ALLOWED_UNUSED.includes(token) && !new RegExp(`var\\(\\s*${token}(?![\\w-])`).test(used))
      .map(token => `${token} is used nowhere: delete it from pages/styles.css and ${PAGE}`);
    expect(problems).toEqual([]);
  });

  it('have the values the design system page shows', () => {
    const shown = [...read(PAGE).matchAll(/'(--[\w-]+)',\s*(?:value:\s*)?'([^']+)'/g)];
    expect(shown.length).toBeGreaterThan(0);
    const problems = shown.filter(([, token, value]) => tokens.get(token) !== value)
      .map(([, token, value]) => `${PAGE} shows ${token} as ${value}: pages/styles.css has ${tokens.get(token) ?? 'no such token'}`);
    expect(problems).toEqual([]);
  });
});
