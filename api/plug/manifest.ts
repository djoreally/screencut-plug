import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql } from '../../lib/db.js';
import { errorResponse, methodNotAllowed, requirePlugKey } from '../../lib/auth.js';
import { PROCESS_PANELS, formatCents, formatRate } from '../../lib/catalog.js';
import { engineFetch } from '../../lib/engine.js';

// GET /api/plug/manifest — the one call the bot makes first:
// what ScreenCut can do and what it costs, right now. Processes,
// plain-words descriptions, prices and the rules, read live from
// the catalog mirror, plus the account's own Library summary.
// Nothing in the Plug hardcodes any of this.

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  try {
    const identity = await requirePlugKey(req, res);
    if (!identity) return;
    const counts = await sql`
      SELECT COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE mime_type LIKE 'video/%')::int AS videos
      FROM project_assets
      WHERE organization_id = ${identity.organizationId} AND status <> 'deleted' AND library_status = 'active'`;
    const space = await engineFetch(identity.rawKey, '/api/media-space');
    return res.status(200).json({
      platform: 'ScreenCut',
      whatItIs:
        'A video processor, not an editor. Videos live in the Library; work happens by running processes on a video. Each process is optional, each has a price, and processes chain.',
      workspace: identity.organizationName,
      library: {
        items: Number(counts[0]?.total ?? 0),
        videos: Number(counts[0]?.videos ?? 0),
        storage: space.status === 200 ? space.json : null,
      },
      processes: PROCESS_PANELS.map((panel) => ({
        key: panel.key,
        label: panel.label,
        description: panel.description,
        provider: panel.providerLabel,
        price: panel.houseStep ? 'House step — $0.00' : `${formatRate(panel.ratePerSecond)} per second of video`,
        pricePerSecondUsd: panel.ratePerSecond,
        availableThroughPlug: panel.agent === 'available',
        ...(panel.agent === 'available'
          ? { output: panel.agentOutput }
          : { unavailableReason: panel.runnerNote }),
        ...(panel.houseStep ? { exampleTotal: formatCents(0) } : {}),
      })),
      rules: [
        'No run starts without a priced quote: quote first, show the user the total, run only after their yes. The platform enforces this — a run call without a quote id is refused.',
        'Prices come only from this manifest and the quote, read live. Never quote a price from memory.',
        'Nothing posts anywhere automatically. Delivery of the finished video back into the chat is the end of the line.',
        'A failed step is reported by name. Never call the whole platform broken.',
        'Quote = the price, run = the charge. A run charges exactly its quote total.',
      ],
      flow: [
        'GET /api/plug/manifest — this list',
        'POST /api/plug/ingest {url} or POST /api/plug/upload — put a video in the Library',
        'GET /api/plug/library — list the Library',
        'POST /api/plug/quote {assetId, chain} — the priced total',
        'POST /api/plug/run {quoteId} — start the run after the user approves the total',
        'GET /api/plug/run?id=<run id> — poll status; finished carries the deliveryUrl',
        'GET /api/plug/spend — what the account has spent',
      ],
    });
  } catch (error) {
    return errorResponse(res, error);
  }
}
