import type { VercelRequest, VercelResponse } from '@vercel/node';
import { errorResponse, methodNotAllowed, requirePlugKey } from '../../lib/auth.js';
import { engineFetch } from '../../lib/engine.js';

// GET /api/plug/library?q=&limit=&offset= — the workspace's
// Library, through the engine's own list door (which searches
// titles, descriptions, tags and transcripts). The bot refers to
// videos by the names it reads here.

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  try {
    const identity = await requirePlugKey(req, res);
    if (!identity) return;
    const params = new URLSearchParams();
    for (const key of ['q', 'limit', 'offset'] as const) {
      const value = req.query[key];
      if (typeof value === 'string' && value) params.set(key, value);
    }
    if (!params.has('limit')) params.set('limit', '50');
    const result = await engineFetch(identity.rawKey, `/api/library/list?${params.toString()}`);
    return res.status(result.status).json(result.json);
  } catch (error) {
    return errorResponse(res, error);
  }
}
