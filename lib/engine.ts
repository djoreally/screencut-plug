// Server-to-server calls into the ScreenCut engine's own doors.
// The Plug never reimplements engine machinery that already has a
// door: uploads run through the Library's direct-upload protocol,
// the soundtrack through the Library's soundtrack door, library
// reads through the Library list. Every call carries the user's
// own agent key — the plug server holds no credential of its own
// and stores none of the user's.

export const ENGINE_BASE_URL = (
  process.env.ENGINE_BASE_URL || 'https://screencutt.vercel.app'
).replace(/\/+$/, '');

export type EngineResult = { status: number; json: Record<string, unknown> };

export async function engineFetch(
  rawKey: string,
  path: string,
  init: { method?: string; body?: unknown } = {}
): Promise<EngineResult> {
  const response = await fetch(`${ENGINE_BASE_URL}${path}`, {
    method: init.method || 'GET',
    headers: {
      Authorization: `Bearer ${rawKey}`,
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: response.status, json };
}

/** The engine upload door, one protocol step. The door's own
 *  contract (api/library/upload.ts): init / parts / resume /
 *  complete / abort over POST {action, ...}. */
export async function engineUploadStep(
  rawKey: string,
  body: Record<string, unknown>
): Promise<EngineResult> {
  return engineFetch(rawKey, '/api/library/upload', { method: 'POST', body });
}
