import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql } from '../lib/db.js';
import { DEFAULT_AGENT_KEY_SCOPES, generateAgentKey } from '../lib/keys.js';
import { buildPlug } from '../lib/plug.js';
import { engineFetch } from '../lib/engine.js';
import { spendFor } from '../lib/runs.js';
import { formatCents } from '../lib/catalog.js';
import { errorResponse, methodNotAllowed, type PlugIdentity } from '../lib/auth.js';

// POST /api/login — the return door. A Plug account's raw key is
// never stored (api_keys holds only its SHA-256 hash), so the
// original key cannot be read back. Logging back in therefore
// mints a FRESH key for the workspace, revokes the previous
// return-door keys so they don't pile up, and returns exactly
// what signup returned — the key and the Plug with the key
// inside — plus the account view: Library, spend, recent runs.
// The signup key is untouched and keeps working; the API key
// remains the only credential. There is no password here by
// design (Ty's order, Dec 26, 2026): the email is the door.

const LOGIN_KEY_NAME = 'The Plug (log back in)';

function normalizeEmail(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const email = normalizeEmail(req.body?.email);
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Enter the email you signed up with.' });
    }
    const rows = await sql`
      SELECT u.id AS user_id, u.display_name, o.id AS organization_id,
             o.name AS organization_name, o.shell
      FROM users u
      JOIN organization_members m ON m.user_id = u.id
      JOIN organizations o ON o.id = m.organization_id
      WHERE lower(u.email) = ${email}
      ORDER BY (m.role = 'owner') DESC
      LIMIT 1`;
    const account = rows[0] as
      | {
          user_id: string;
          display_name: string | null;
          organization_id: string;
          organization_name: string;
          shell: string;
        }
      | undefined;
    if (!account) {
      return res.status(404).json({ error: 'No Plug account with that email. Sign up first — it takes one form.' });
    }
    const userId = String(account.user_id);
    const organizationId = String(account.organization_id);
    const organizationName = String(account.organization_name || '');

    await sql`
      UPDATE api_keys SET revoked_at = now()
      WHERE organization_id = ${organizationId} AND name = ${LOGIN_KEY_NAME} AND revoked_at IS NULL`;
    const generated = generateAgentKey();
    const inserted = await sql`
      INSERT INTO api_keys (organization_id, name, key_hash, key_prefix, scopes, created_by)
      VALUES (${organizationId}, ${LOGIN_KEY_NAME}, ${generated.keyHash}, ${generated.keyPrefix},
              ${JSON.stringify([...DEFAULT_AGENT_KEY_SCOPES])}::jsonb, ${userId})
      RETURNING id`;
    const identity: PlugIdentity = {
      keyId: String(inserted[0].id),
      userId,
      organizationId,
      organizationName,
      shell: String(account.shell || 'lite'),
      rawKey: generated.raw,
    };

    const libraryResult = await engineFetch(generated.raw, '/api/library/list?limit=50&offset=0');
    const spend = await spendFor(identity).catch(() => null);
    const runRows = await sql`
      SELECT id, asset_id, chain, status, charge_cents, created_at
      FROM plug_runs WHERE organization_id = ${organizationId}
      ORDER BY created_at DESC LIMIT 10`;
    const runs = (runRows as Array<Record<string, unknown>>).map((run) => ({
      runId: String(run.id),
      assetId: String(run.asset_id),
      chain: run.chain,
      status: String(run.status),
      charge: formatCents(Number(run.charge_cents)),
      chargeCents: Number(run.charge_cents),
      createdAt: run.created_at,
    }));

    return res.status(200).json({
      key: generated.raw,
      plug: buildPlug({ rawKey: generated.raw, organizationName }),
      organizationName,
      displayName: account.display_name,
      email,
      library: libraryResult.status === 200 ? libraryResult.json : null,
      spend,
      runs,
    });
  } catch (error) {
    return errorResponse(res, error);
  }
}
