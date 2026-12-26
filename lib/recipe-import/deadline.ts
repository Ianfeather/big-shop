// Netlify cuts a request off at 30 seconds (measured on the live site; its docs say
// 60), and the cook then sees an error that explains nothing. An import that
// answers in its request stops a little sooner, so that it can say what happened.
//
// Photos take longest, so they are read in the background instead: see read-photo.ts.
const DEADLINE_MS = 25_000;

export const importDeadline = () => AbortSignal.timeout(DEADLINE_MS);

export const TOO_SLOW = 'This took too long to read. Please try again.';
