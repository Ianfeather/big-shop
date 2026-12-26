import formidable, { File as FormidableFile } from 'formidable';
import fs from 'fs/promises';
import type { NextApiRequest, NextApiResponse } from 'next';
import type { PageConfig } from 'next';
import { extractRecipesFromPhoto, extractMethod } from '../../lib/recipe-import/extract';
import { extractInventory } from '../../lib/inventory/extract';
import { imageToInput } from '../../lib/recipe-import/photo';
import { fetchKnownNames } from '../../lib/recipe-import/known-names';
import { authenticateAccount } from '../../lib/authenticate';
import { withTelemetry } from '../../lib/telemetry/api-route';
import { recordAccount, recordError } from '../../lib/telemetry/span';
import { recordImportOutcome, type ImportSource } from '../../lib/telemetry/metrics';

// Configure API route to handle form data
export const config: PageConfig = {
  api: {
    bodyParser: false,
    responseLimit: '10mb',
  },
};

// Helper function to parse form data with timeout
const parseForm = async (req: NextApiRequest): Promise<{ fields: import('formidable').Fields; files: import('formidable').Files }> => {
  return new Promise((resolve, reject) => {
    const form = formidable({
      maxFileSize: 5 * 1024 * 1024,
      keepExtensions: true,
    });

    const timeout = setTimeout(() => {
      reject(new Error('Form parsing timed out'));
    }, 10000);

    form.parse(req, (err, fields, files) => {
      clearTimeout(timeout);
      if (err) reject(err);
      resolve({ fields, files });
    });
  });
};

// Helper function to validate image
function validateImage(file?: FormidableFile): asserts file is FormidableFile {
  if (!file) {
    throw new Error('No image file provided');
  }

  if (!file.mimetype?.startsWith('image/')) {
    throw new Error('File must be an image');
  }

  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Image size must be less than 5MB');
  }
};

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Before the form is parsed, so an unauthenticated caller never gets as far
  // as uploading 5MB, let alone as far as an OpenAI call on this account's
  // quota.
  const auth = await authenticateAccount(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error });
  }
  recordAccount(auth.account.id);

  // Declared out here so the catch below can attribute a failure to the right
  // Source. It starts as 'photo' because most of what can fail before the mode
  // field has been read - a 5MB upload, a malformed form, a missing file - is
  // reached by both Sources, and whole-recipe Photo Import is overwhelmingly the
  // commoner of the two.
  let source: ImportSource = 'photo';

  try {
    // Parse the form data
    const { fields, files } = await parseForm(req);
    const [imageFile] = files.image || [];

    // Validate the image
    validateImage(imageFile);

    // formidable returns every field as an array. No mode is a whole-recipe
    // import.
    const [mode] = fields.mode || [];
    const methodOnly = mode === 'method';
    if (methodOnly) source = 'method-photo';
    if (mode === 'inventory') source = 'inventory-photo';

    const imageBuffer = await fs.readFile(imageFile.filepath);
    const input = imageToInput(imageBuffer.toString('base64'));
    await fs.unlink(imageFile.filepath);

    // Read while the caller waits. This used to answer with a job to poll, kept in
    // Netlify Blobs, and carry on after the response, which Netlify does not
    // promise to let finish. One photo fits inside the 60 seconds a request gets.
    if (methodOnly) {
      const { method } = await extractMethod({ input });
      recordImportOutcome(source, method ? 'success' : 'empty');
      return res.status(200).json({ method });
    }

    const { knownIngredients, knownUnits } = await fetchKnownNames();
    if (mode === 'inventory') {
      const items = await extractInventory({ input, knownIngredients, knownUnits });
      recordImportOutcome(source, items.length ? 'success' : 'empty');
      return res.status(200).json({ items });
    }

    const recipes = (await extractRecipesFromPhoto({ input, knownIngredients, knownUnits }))
      .filter(({ name, ingredients, method }) => name || ingredients.length || method);
    recordImportOutcome(source, recipes.length ? 'success' : 'empty');
    return res.status(200).json({ recipes });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    // Classified before it is recorded, because three of the five answers below
    // are 400s about what the caller sent - no file, not an image, over 5MB.
    // Counting those as `error` and marking the span red would undo, one file
    // away, the discipline lib/telemetry/api-route.ts sets out: a 400 is this
    // route working, and "show me the errors" must not come to mean "show me
    // the traffic". They are still counted - a Source that suddenly rejects
    // every upload is worth seeing - just not as failures of this app.
    const rejected =
      message.includes('No image file provided') ||
      message.includes('File must be an image') ||
      message.includes('Image size must be less than 5MB');

    if (rejected) {
      recordImportOutcome(source, 'rejected');
    } else {
      recordImportOutcome(source, 'error');
      recordError(error);
    }

    // Handle specific error cases
    if (message.includes('timed out')) {
      return res.status(504).json({
        error: 'The image processing took too long. Please try again with a smaller or clearer image.',
        details: 'The request timed out while processing the image.'
      });
    }

    if (message.includes('No image file provided')) {
      return res.status(400).json({
        error: 'No image was provided',
        details: 'Please select an image to process.'
      });
    }

    if (message.includes('File must be an image')) {
      return res.status(400).json({
        error: 'Invalid file type',
        details: 'Please upload an image file (JPEG, PNG, etc.).'
      });
    }

    if (message.includes('Image size must be less than 5MB')) {
      return res.status(400).json({
        error: 'Image too large',
        details: 'Please upload an image smaller than 5MB.'
      });
    }

    // Generic error
    return res.status(500).json({
      error: 'This photo could not be read',
      details: 'An unexpected error occurred. Please try again.'
    });
  }
}

export default withTelemetry('/api/recipe-image', handler);
