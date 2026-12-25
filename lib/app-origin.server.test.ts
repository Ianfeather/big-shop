// @vitest-environment node
//
// Server rendering, where there is no window. Apart from app-origin.test.ts because
// jsdom's window cannot be taken away.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { appOrigin, loginRedirectUri } from './app-origin';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('with no window', () => {
  it('falls back to NEXT_PUBLIC_HOST', () => {
    vi.stubEnv('NEXT_PUBLIC_HOST', 'https://www.bigshop.life');

    expect(appOrigin()).toBe('https://www.bigshop.life');
  });

  it('has no login redirect, rather than a bare "/list", when there is no host either', () => {
    vi.stubEnv('NEXT_PUBLIC_HOST', '');

    expect(loginRedirectUri()).toBeFalsy();
  });
});
