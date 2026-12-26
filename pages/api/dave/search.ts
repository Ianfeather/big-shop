import type { NextApiRequest, NextApiResponse } from 'next';
import { searchResult } from '../../../lib/dave/new-recipes';
import { authenticateAccount } from '../../../lib/authenticate';
import { withTelemetry } from '../../../lib/telemetry/api-route';
import { recordAccount, recordError } from '../../../lib/telemetry/span';

/**
 * How a web search that Dave started is getting on. His panel asks until it is done.
 *
 * The id is OpenAI's own. It cannot be guessed, and only the browser that asked
 * is given it.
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
    return res.status(400).json({ error: 'id must be the id of a search' });
  }

  try {
    return res.status(200).json(await searchResult(id));
  } catch (error) {
    recordError(error);
    return res.status(500).json({ error: 'Failed to read the search' });
  }
}

export default withTelemetry('/api/dave/search', handler);
