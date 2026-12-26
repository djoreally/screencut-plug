import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql } from './db.js';
import { hashAgentKey } from './keys.js';

// Plug key resolution: every /api/plug/* call carries the user's
// agent key as `Authorization: Bearer sc_...`. The key resolves to
// exactly its own organization — the same rule the engine's
// resolveAgentKey enforces (api/_lib/auth.ts), including the
// revoked-key refusal and the owner-must-change-password refusal.
// The raw key is used transiently (it is the credential the bot
// presents on every call) and is never stored or logged here.

export type PlugIdentity = {
  keyId: string;
  userId: string;
  organizationId: string;
  organizationName: string;
  shell: string;
  rawKey: string;
};

export function bearerKey(req: VercelRequest): string {
  const authorization = String(req.headers.authorization || '');
  return authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
}

export async function requirePlugKey(
  req: VercelRequest,
  res: VercelResponse
): Promise<PlugIdentity | null> {
  const rawKey = bearerKey(req);
  if (!rawKey) {
    res.status(401).json({ error: 'A ScreenCut API key is required. Send it as: Authorization: Bearer <key>' });
    return null;
  }
  const rows = await sql`
    SELECT k.id AS key_id, k.organization_id, k.revoked_at,
           u.id AS user_id, u.must_change_password,
           o.name AS organization_name, o.shell
    FROM api_keys k
    JOIN users u ON u.id = k.created_by
    JOIN organizations o ON o.id = k.organization_id
    WHERE k.key_hash = ${hashAgentKey(rawKey)}
    LIMIT 1`;
  const row = rows[0] as
    | {
        key_id: string;
        organization_id: string;
        revoked_at: string | null;
        user_id: string;
        must_change_password: boolean;
        organization_name: string;
        shell: string;
      }
    | undefined;
  if (!row) {
    res.status(401).json({ error: 'That API key is not recognized.' });
    return null;
  }
  if (row.revoked_at) {
    res.status(401).json({ error: 'This agent key has been revoked' });
    return null;
  }
  if (row.must_change_password) {
    res.status(403).json({ error: 'The key owner must change their password before this key can be used' });
    return null;
  }
  await sql`UPDATE api_keys SET last_used_at = now() WHERE id = ${row.key_id}`;
  return {
    keyId: String(row.key_id),
    userId: String(row.user_id),
    organizationId: String(row.organization_id),
    organizationName: String(row.organization_name || ''),
    shell: String(row.shell || 'lite'),
    rawKey,
  };
}

export function errorResponse(res: VercelResponse, error: unknown): void {
  const message = error instanceof Error ? error.message : 'Something went wrong';
  res.status(500).json({ error: message });
}

export function methodNotAllowed(res: VercelResponse, methods: string[]): void {
  res.setHeader('Allow', methods.join(', '));
  res.status(405).json({ error: `Method not allowed. Use ${methods.join(' or ')}.` });
}
