import type { NextApiRequest, NextApiResponse } from 'next';
import { changesList, executeToolCall } from '../../../lib/dave/tools';
import type { ListStep } from '../../../lib/dave/types';
import { authenticateAccount } from '../../../lib/authenticate';
import { withTelemetry } from '../../../lib/telemetry/api-route';
import { recordAccount } from '../../../lib/telemetry/span';

// More than a plan of 21 meals, or the undo of one, can need.
const MAX_STEPS = 100;

const isStep = (step: any): step is ListStep =>
  typeof step?.name === 'string' && changesList(step.name) && typeof step.arguments === 'object' && step.arguments !== null;

/**
 * Runs changes to the Shopping List that the user made by tapping a button in
 * Dave's panel, "Add to list" or "Undo", without asking the model.
 *
 * They are the calls Dave himself makes, sent with the user's own token, so this
 * allows nothing the user could not already do.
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

  const steps = req.body?.steps;
  if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS || !steps.every(isStep)) {
    return res.status(400).json({ error: 'steps must be a list of changes to the shopping list' });
  }

  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const undo: ListStep[] = [];
  let success = true;
  // In order, and past a failure: the rest of an undo is still worth doing when
  // one item has since gone from the list.
  for (const step of steps) {
    const result = await executeToolCall(step.name, step.arguments, token);
    success &&= result.success;
    undo.push(...(result.undo ?? []));
  }
  return res.status(200).json({ success, undo: undo.reverse() });
}

export default withTelemetry('/api/dave/apply', handler);
