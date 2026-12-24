// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import path from 'path';

// Nothing else notices either mistake: a class no code uses is still shipped,
// and styles.typo is just `undefined` in a className.

// Files that pick a class at runtime with styles[value], and every class each
// can pick. A new styles[value] must be listed here, or the first test fails.
const DYNAMIC: Record<string, string[]> = {
  'components/button/index.tsx': ['primary', 'danger'],
  'components/message/index.tsx': ['error'],
  'components/sidebar-item/index.tsx': ['panel', 'chip'],
};

// Known offenders on the recipe import page. Remove each when it is fixed.
const KNOWN = [
  'pages/recipes/index.module.css .cameraButton', // defined, not used
  'pages/recipes/index.module.css .loadingIngredients', // used by new.tsx, not defined
];

const files = ['components', 'pages'].flatMap(dir =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' }).map(file => path.join(dir, file))
);
const read = (file: string) =>
  readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const defined = new Set<string>();
const used = new Set<string>();
const unlisted: string[] = [];
for (const file of files.filter(f => f.endsWith('.module.css'))) {
  const css = read(file);
  for (const [, selector] of css.matchAll(/([^{};]*)\{/g)) {
    for (const [, name] of selector.matchAll(/\.([a-zA-Z_][\w-]*)/g)) defined.add(`${file} .${name}`);
  }
  for (const [, names, from] of css.matchAll(/composes:\s*([\w\s-]+?)(?:\s+from\s+'([^']+)')?;/g)) {
    const source = from ? path.join(path.dirname(file), from) : file;
    names.split(/\s+/).forEach(name => used.add(`${source} .${name}`));
  }
}

// Tests are left out so that a test alone cannot keep a class alive.
for (const file of files.filter(f => /\.tsx?$/.test(f) && !/\.test\./.test(f))) {
  const code = read(file);
  for (const [, styles, from] of code.matchAll(/import (\w+) from '([^']+\.module\.css)'/g)) {
    const names = [...code.matchAll(new RegExp(`(?<![\\w/])${styles}(?:\\.(\\w+)|\\['([^']+)'\\])`, 'g'))].map(m => m[1] ?? m[2]);
    if (new RegExp(`\\b${styles}\\[[^']`).test(code) && !DYNAMIC[file]) unlisted.push(file);
    const module = from.startsWith('@components/') ? from.slice(1) : path.join(path.dirname(file), from);
    [...names, ...(DYNAMIC[file] ?? [])].forEach(name => used.add(`${module} .${name}`));
  }
}

const missingFrom = (a: Set<string>, b: Set<string>) =>
  [...a].filter(name => !b.has(name) && !KNOWN.includes(name));

describe('CSS modules', () => {
  it('lists every file that picks a class at runtime', () => expect(unlisted).toEqual([]));
  it('defines no class that nothing uses', () => expect(missingFrom(defined, used)).toEqual([]));
  it('defines every class that code uses', () => expect(missingFrom(used, defined)).toEqual([]));
});
