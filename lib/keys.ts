import crypto from 'node:crypto';

// Agent key math, mirrored from the engine's api/_lib/agentKeys.ts
// (the API tree there cannot be imported from here, so the mirror
// is deliberate and must stay byte-compatible): a key is
// `sc_` + 32 random bytes (base64url); only its SHA-256 hash is
// stored; the display prefix is first 8 + last 4.

export const AGENT_KEY_SCOPES = [
  'library:read',
  'library:write',
  'projects:read',
  'projects:write',
  'segments:read',
] as const;

export const DEFAULT_AGENT_KEY_SCOPES: readonly string[] = AGENT_KEY_SCOPES;

export function hashAgentKey(rawKey: string): string {
  return crypto.createHash('sha256').update(String(rawKey || '')).digest('hex');
}

export function agentKeyPrefix(rawKey: string): string {
  const raw = String(rawKey || '');
  return `${raw.slice(0, 8)}…${raw.slice(-4)}`;
}

export type GeneratedAgentKey = { raw: string; keyHash: string; keyPrefix: string };

export function generateAgentKey(): GeneratedAgentKey {
  const raw = `sc_${crypto.randomBytes(32).toString('base64url')}`;
  return { raw, keyHash: hashAgentKey(raw), keyPrefix: agentKeyPrefix(raw) };
}

/** The engine's password shape (api/_lib/auth.ts): scrypt with a
 *  hex salt, stored as `scrypt:<salt>:<derived hex>`. Plug users
 *  never log in — the password exists so the account row is a real
 *  ScreenCut account — but it is a real hash of a random secret,
 *  never a placeholder string. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) =>
    crypto.scrypt(password, salt, 64, (error, key) => (error ? reject(error) : resolve(key)))
  );
  return `scrypt:${salt}:${derived.toString('hex')}`;
}
