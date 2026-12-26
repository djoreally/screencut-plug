import type { VercelRequest, VercelResponse } from '@vercel/node';
import { errorResponse, methodNotAllowed, requirePlugKey } from '../../lib/auth.js';
import { formatCents } from '../../lib/catalog.js';
import { QUOTE_TTL_MINUTES, createQuote } from '../../lib/runs.js';

// POST /api/plug/quote {assetId, chain} — price a chain for one
// video. No charge, no run: the answer is the total the user
// approves. The quote is stored; a run can only start from it.

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const identity = await requirePlugKey(req, res);
    if (!identity) return;
    const assetId = String(req.body?.assetId || '');
    const chain = Array.isArray(req.body?.chain) ? (req.body.chain as unknown[]).map(String) : [];
    if (!assetId) return res.status(400).json({ error: 'assetId is required — the Library id of the video.' });
    const quote = await createQuote(identity, assetId, chain);
    if (!quote.ok) return res.status(quote.status).json({ error: quote.error });
    return res.status(201).json({
      quoteId: quote.quoteId,
      assetId: quote.assetId,
      chain: quote.chain,
      lines: quote.lines.map((line) => ({ process: line.key, label: line.label, price: formatCents(line.cents), priceLine: line.priceLine })),
      total: formatCents(quote.totalCents),
      totalCents: quote.totalCents,
      expiresAt: quote.expiresAt,
      note: `Show the user this total and wait for their yes. The quote holds for ${QUOTE_TTL_MINUTES} minutes; a run can only start from this quote, and it charges exactly this total.`,
    });
  } catch (error) {
    return errorResponse(res, error);
  }
}
