import { neon } from '@neondatabase/serverless';

// The Plug shares ScreenCut's database — the same organizations,
// users, api_keys, project_assets and media_transcripts the app
// itself reads. This project adds only its own two tables
// (plug_quotes, plug_runs; see sql/001_plug_tables.sql). It never
// writes an engine table except through the engine's own shapes:
// the signup CTE mirrors api/auth/signup.ts, key minting mirrors
// api/agent-keys.ts, and the caption queue mirrors
// api/_lib/processingRuns.ts.

const url = (process.env.DATABASE_URL || '').trim();
if (!url) throw new Error('DATABASE_URL is not set');

export const sql = neon(url);
