import type { VercelRequest, VercelResponse } from '@vercel/node';
import { errorResponse, methodNotAllowed, requirePlugKey } from '../../lib/auth.js';
import { engineUploadStep } from '../../lib/engine.js';

// POST /api/plug/ingest {url, fileName?} — the bot hands over a
// link to the user's video; this door fetches it and lands it in
// the Library through the engine's own direct-upload protocol
// (init → presigned part PUTs → complete), so the bytes end in
// ScreenCut storage exactly as an app upload would. Returns the
// Library asset id the bot refers to from then on.
//
// Size honesty: this door buffers the file in one function, so
// it takes files up to 200 MB. Bigger files use the chunked
// protocol at /api/plug/upload, which has no such ceiling — the
// refusal names that door instead of failing quietly.

const MAX_INGEST_BYTES = 200 * 1024 * 1024;
const PART_BYTES = 5 * 1024 * 1024;

function fileNameFromUrl(url: URL, override: unknown): string {
  if (typeof override === 'string' && override.trim()) return override.trim().slice(0, 200);
  const base = url.pathname.split('/').filter(Boolean).pop() || 'video.mp4';
  try {
    return decodeURIComponent(base).slice(0, 200);
  } catch {
    return base.slice(0, 200);
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const identity = await requirePlugKey(req, res);
    if (!identity) return;
    const rawUrl = String(req.body?.url || '');
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      return res.status(400).json({ error: 'A valid video URL is required.' });
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return res.status(400).json({ error: 'The URL must be http or https.' });
    }

    const fetched = await fetch(url.toString(), {
      redirect: 'follow',
      // Some hosts refuse requests with no user agent at all;
      // identify as a browser-class fetch so a link the user can
      // open in their browser also opens here.
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ScreenCutPlug/1.0; +https://screencut-plug.vercel.app)' },
    });
    if (!fetched.ok) {
      return res.status(502).json({ error: `The video could not be fetched from that link (${fetched.status}).` });
    }
    const declared = Number(fetched.headers.get('content-length') || 0);
    if (declared > MAX_INGEST_BYTES) {
      return res.status(413).json({
        error:
          'That video is over this door’s 200 MB limit. Use the chunked upload protocol at /api/plug/upload instead — it takes phone-sized files of any size.',
      });
    }
    const mimeType = (fetched.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!/^(video|audio|image)\//.test(mimeType)) {
      return res.status(415).json({ error: `That link did not return a video, audio, or image file (it said ${mimeType || 'no type'}).` });
    }
    const bytes = Buffer.from(await fetched.arrayBuffer());
    if (bytes.length === 0) return res.status(502).json({ error: 'That link returned an empty file.' });
    if (bytes.length > MAX_INGEST_BYTES) {
      return res.status(413).json({
        error:
          'That video is over this door’s 200 MB limit. Use the chunked upload protocol at /api/plug/upload instead.',
      });
    }
    const fileName = fileNameFromUrl(url, req.body?.fileName);

    const init = await engineUploadStep(identity.rawKey, {
      action: 'init',
      fileName,
      mimeType,
      bytes: bytes.length,
    });
    if (init.status !== 200 || typeof init.json.uploadId !== 'string') {
      return res.status(init.status >= 400 ? init.status : 502).json({
        error: String(init.json.error || 'The Library upload door refused to open a session.'),
      });
    }
    const uploadId = init.json.uploadId;

    if (init.json.mode === 'single' && typeof init.json.uploadUrl === 'string') {
      const put = await fetch(init.json.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': mimeType },
        body: bytes,
      });
      if (!put.ok) {
        await engineUploadStep(identity.rawKey, { action: 'abort', uploadId }).catch(() => undefined);
        return res.status(502).json({ error: `The storage PUT failed (${put.status}). Nothing was registered.` });
      }
    } else {
      const partCount = Math.ceil(bytes.length / PART_BYTES);
      const partNumbers = Array.from({ length: partCount }, (_, i) => i + 1);
      const partsResult = await engineUploadStep(identity.rawKey, { action: 'parts', uploadId, partNumbers });
      const parts = (partsResult.json.parts || []) as { partNumber: number; url: string }[];
      if (partsResult.status !== 200 || parts.length !== partCount) {
        await engineUploadStep(identity.rawKey, { action: 'abort', uploadId }).catch(() => undefined);
        return res.status(502).json({ error: 'The Library upload door did not return every part URL. Nothing was registered.' });
      }
      for (const part of parts) {
        const slice = bytes.subarray(
          (part.partNumber - 1) * PART_BYTES,
          Math.min(bytes.length, part.partNumber * PART_BYTES)
        );
        const put = await fetch(part.url, {
          method: 'PUT',
          headers: { 'Content-Type': mimeType },
          body: slice,
        });
        if (!put.ok) {
          await engineUploadStep(identity.rawKey, { action: 'abort', uploadId }).catch(() => undefined);
          return res.status(502).json({ error: `Part ${part.partNumber} of the upload failed (${put.status}). Nothing was registered.` });
        }
      }
    }

    const complete = await engineUploadStep(identity.rawKey, { action: 'complete', uploadId });
    if (complete.status !== 200 || typeof complete.json.assetId !== 'string') {
      return res.status(complete.status >= 400 ? complete.status : 502).json({
        error: String(complete.json.error || 'The Library upload did not complete.'),
      });
    }
    return res.status(201).json({
      assetId: complete.json.assetId,
      status: complete.json.status,
      fileName,
      bytes: bytes.length,
      note:
        complete.json.status === 'duplicate'
          ? 'Those exact bytes were already in the Library — this is the existing copy.'
          : 'The video is in the Library. Quote a chain for it whenever the user wants work done.',
    });
  } catch (error) {
    return errorResponse(res, error);
  }
}
