import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'node:crypto';
import { sql } from '../lib/db.js';
import { DEFAULT_AGENT_KEY_SCOPES, generateAgentKey, hashPassword } from '../lib/keys.js';
import { buildPlug } from '../lib/plug.js';
import { errorResponse, methodNotAllowed } from '../lib/auth.js';

// POST /api/signup — the Plug's only public door. Open and
// self-serve: the account, its Library (organization + media
// space), and a scoped agent key are created in one motion — the
// engine's own signup shape (api/auth/signup.ts) — and the
// response carries exactly what the success screen shows: the
// key, and the Plug with the key already inside it.
//
// The account's password is a random secret, hashed with the
// engine's scrypt shape. Plug users never log in; the account
// exists so the workspace and key have a real owner, and the
// owner can sign into ScreenCut itself whenever they want a
// password reset to take the seat.

function normalizeEmail(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const email = normalizeEmail(req.body?.email);
    const displayName = String(req.body?.displayName || '').trim().slice(0, 120);
    const organizationName = String(req.body?.organizationName || '').trim().slice(0, 120);
    if (!email || !email.includes('@') || !displayName || !organizationName) {
      return res.status(400).json({ error: 'Your name, a workspace name, and a valid email are required.' });
    }
    const passwordHash = await hashPassword(crypto.randomBytes(32).toString('base64url'));
    const slugBase =
      organizationName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'workspace';
    const slug = `${slugBase}-${crypto.randomBytes(3).toString('hex')}`;
    const rows = await sql`WITH new_user AS (
      INSERT INTO users (email, password_hash, display_name)
      VALUES (${email}, ${passwordHash}, ${displayName})
      RETURNING id, email, display_name
    ), new_org AS (
      INSERT INTO organizations (name, slug, created_by, shell)
      SELECT ${organizationName}, ${slug}, id, 'lite' FROM new_user
      RETURNING id, name, slug, created_by
    ), membership AS (
      INSERT INTO organization_members (organization_id, user_id, role, mode)
      SELECT new_org.id, new_user.id, 'owner', 'one-man-team' FROM new_org CROSS JOIN new_user
    ), new_space AS (
      INSERT INTO media_spaces (organization_id)
      SELECT id FROM new_org
    )
    SELECT new_user.id AS user_id, new_org.id AS organization_id, new_org.name AS organization_name
    FROM new_user CROSS JOIN new_org`;
    const userId = String(rows[0].user_id);
    const organizationId = String(rows[0].organization_id);
    const generated = generateAgentKey();
    await sql`
      INSERT INTO api_keys (organization_id, name, key_hash, key_prefix, scopes, created_by)
      VALUES (${organizationId}, 'The Plug', ${generated.keyHash}, ${generated.keyPrefix},
              ${JSON.stringify([...DEFAULT_AGENT_KEY_SCOPES])}::jsonb, ${userId})`;
    // The raw key exists in exactly this one response. It is
    // never stored and can never be read back.
    return res.status(201).json({
      key: generated.raw,
      plug: buildPlug({ rawKey: generated.raw, organizationName }),
      organizationName,
    });
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === '23505') {
      return res.status(409).json({ error: 'An account with that email already exists' });
    }
    return errorResponse(res, error);
  }
}
