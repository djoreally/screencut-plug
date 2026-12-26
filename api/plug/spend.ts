import type { VercelRequest, VercelResponse } from '@vercel/node';
import { errorResponse, methodNotAllowed, requirePlugKey } from '../../lib/auth.js';
import { spendFor } from '../../lib/runs.js';

// GET /api/plug/spend — what the account has spent, read from the
// run ledger, plus the workspace's plan and storage state. So
// the bot can answer "what did that cost me" in the chat.

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  try {
    const identity = await requirePlugKey(req, res);
    if (!identity) return;
    return res.status(200).json(await spendFor(identity));
  } catch (error) {
    return errorResponse(res, error);
  }
}
