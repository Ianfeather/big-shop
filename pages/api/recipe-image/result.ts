import type { NextApiRequest, NextApiResponse } from 'next';
import { photoResult } from '../../../lib/recipe-import/read-photo';
import { authenticateAccount } from '../../../lib/authenticate';
import { withTelemetry } from '../../../lib/telemetry/api-route';
import { recordAccount, recordError } from '../../../lib/telemetry/span';

/**
 * How the reading of a photo is getting on. The browser that sent the photo asks
 * until it is done.
 *
 * The id is OpenAI's own. It cannot be guessed, and only that browser is given it.
 */
async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const auth = await authenticateAccount(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error });
  }
  recordAccount(auth.account.id);

  const id = req.body?.id;
  if (typeof id !== 'string' || !/^resp_\w+$/.test(id)) {
    return res.status(400).json({ error: 'id must be the id of a photo being read' });
  }

  try {
    return res.status(200).json(await photoResult(id));
  } catch (error) {
    recordError(error);
    return res.status(500).json({ error: 'This photo could not be read' });
  }
}

export default withTelemetry('/api/recipe-image/result', handler);
