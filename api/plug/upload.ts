import type { VercelRequest, VercelResponse } from '@vercel/node';
import { errorResponse, methodNotAllowed, requirePlugKey } from '../../lib/auth.js';
import { engineUploadStep } from '../../lib/engine.js';

// POST /api/plug/upload — the Library's direct-upload door,
// passed through under the Plug's own address so a bot holding a
// file can run the same signed, chunked protocol the app uses:
//   {action:"init", fileName, mimeType, bytes} → a session with
//   presigned part URLs; PUT the parts to those URLs;
//   {action:"complete", uploadId} → the registered Library asset.
// Phone-sized and chat-sized videos land through the same door;
// the storage itself is ScreenCut's. The bot's key rides on every
// step, exactly as it would against the engine door directly.

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const identity = await requirePlugKey(req, res);
    if (!identity) return;
    const body = (req.body || {}) as Record<string, unknown>;
    if (typeof body.action !== 'string') {
      return res.status(400).json({ error: 'An upload action is required: init, parts, resume, complete, or abort.' });
    }
    const result = await engineUploadStep(identity.rawKey, body);
    return res.status(result.status).json(result.json);
  } catch (error) {
    return errorResponse(res, error);
  }
}
