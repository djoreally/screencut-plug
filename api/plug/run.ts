import type { VercelRequest, VercelResponse } from '@vercel/node';
import { errorResponse, methodNotAllowed, requirePlugKey } from '../../lib/auth.js';
import { advanceRun, createRun, loadRun, runPayload } from '../../lib/runs.js';

// POST /api/plug/run {quoteId} — start a run. Only from an open,
// unexpired quote: the platform enforces "no run without a
// priced quote" here, not in the bot's manners. The charge is
// the quote's total, copied verbatim.
//
// GET /api/plug/run?id=<run id> — poll. Each read advances the
// run one bounded pass (the platform's maybe-pass pattern), then
// answers: queued / running (which step) / finished (with the
// signed delivery URL) / failed (which step, by name).

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const identity = await requirePlugKey(req, res);
    if (!identity) return;
    if (req.method === 'POST') {
      const quoteId = String(req.body?.quoteId || '');
      if (!quoteId) {
        return res.status(400).json({
          error: 'A run needs a quoteId. Quote the chain first (POST /api/plug/quote), show the user the total, and run only after their yes.',
        });
      }
      const created = await createRun(identity, quoteId);
      if (!created.ok) return res.status(created.status).json({ error: created.error });
      return res.status(201).json(await runPayload(identity, created.run));
    }
    if (req.method === 'GET') {
      const runId = String(req.query.id || '');
      if (!runId) return res.status(400).json({ error: 'A run id is required: GET /api/plug/run?id=<run id>' });
      const run = await loadRun(identity.organizationId, runId);
      if (!run) return res.status(404).json({ error: 'That run does not exist in this workspace.' });
      const advanced = await advanceRun(identity, run);
      return res.status(200).json(await runPayload(identity, advanced));
    }
    return methodNotAllowed(res, ['POST', 'GET']);
  } catch (error) {
    return errorResponse(res, error);
  }
}
