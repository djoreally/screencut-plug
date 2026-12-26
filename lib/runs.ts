import crypto from 'node:crypto';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { sql } from './db.js';
import type { PlugIdentity } from './auth.js';
import { engineFetch } from './engine.js';
import {
  formatCents,
  processDefinition,
  quoteChain,
  type ProcessKey,
  type QuoteLine,
} from './catalog.js';

// Quotes and runs. The binding rule is the platform's, not the
// bot's politeness: a run row can only be created from an open,
// unexpired quote row, and the run's charge is the quote's total
// copied verbatim (quote = the price, run = the charge, no drift).
//
// Runs advance on the maybe-pass pattern the codebase already
// uses (processing runs advance when read): creating a run takes
// its first step, and every status read advances it one bounded
// pass. Steps run in the chain's fixed order, one at a time; a
// failed step names itself and the chain stops on it.

export const QUOTE_TTL_MINUTES = 30;
const CAPTION_PROVIDER = 'faster-whisper';
const CAPTION_MODEL = 'small';
const DELIVERY_URL_TTL_SECONDS = 24 * 60 * 60;

export type StepRun = {
  key: ProcessKey;
  label: string;
  state: 'waiting' | 'running' | 'done' | 'failed';
  detail: string | null;
  error: string | null;
  predictionId?: string;
  outputAssetId?: string;
};

export type RunRow = {
  id: string;
  organization_id: string;
  quote_id: string;
  asset_id: string;
  chain: ProcessKey[];
  steps: StepRun[];
  status: 'queued' | 'running' | 'finished' | 'failed';
  output_asset_id: string | null;
  charge_cents: number;
  created_at: string;
};

type AssetRow = {
  id: string;
  title: string | null;
  original_name: string | null;
  mime_type: string | null;
  status: string | null;
  duration_seconds: number | null;
};

export async function loadAsset(organizationId: string, assetId: string): Promise<AssetRow | null> {
  const rows = await sql`
    SELECT id, title, original_name, mime_type, status, duration_seconds
    FROM project_assets
    WHERE organization_id = ${organizationId} AND id = ${assetId} AND status <> 'deleted'
    LIMIT 1`;
  const row = rows[0] as AssetRow | undefined;
  if (!row) return null;
  return { ...row, duration_seconds: row.duration_seconds === null ? null : Number(row.duration_seconds) };
}

export type QuoteOutcome =
  | {
      ok: true;
      quoteId: string;
      assetId: string;
      chain: ProcessKey[];
      lines: QuoteLine[];
      totalCents: number;
      expiresAt: string;
    }
  | { ok: false; status: number; error: string };

export async function createQuote(
  identity: PlugIdentity,
  assetId: string,
  chainInput: readonly string[]
): Promise<QuoteOutcome> {
  const asset = await loadAsset(identity.organizationId, assetId);
  if (!asset) return { ok: false, status: 404, error: 'That video is not in this workspace’s Library.' };
  if (!String(asset.mime_type || '').startsWith('video/')) {
    return { ok: false, status: 400, error: 'Processes run on videos; that Library item is not a video.' };
  }
  const quoted = quoteChain({ chain: chainInput, durationSeconds: asset.duration_seconds });
  if (!quoted.ok) return { ok: false, status: 400, error: quoted.error };
  const quoteId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + QUOTE_TTL_MINUTES * 60_000);
  await sql`
    INSERT INTO plug_quotes (id, organization_id, api_key_id, asset_id, chain, duration_seconds, total_cents, lines, status, expires_at)
    VALUES (${quoteId}, ${identity.organizationId}, ${identity.keyId}, ${assetId},
            ${JSON.stringify(quoted.chain)}::jsonb, ${asset.duration_seconds}, ${quoted.totalCents},
            ${JSON.stringify(quoted.lines)}::jsonb, 'open', ${expiresAt.toISOString()})`;
  return {
    ok: true,
    quoteId,
    assetId,
    chain: quoted.chain,
    lines: quoted.lines,
    totalCents: quoted.totalCents,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function createRun(
  identity: PlugIdentity,
  quoteId: string
): Promise<{ ok: true; run: RunRow } | { ok: false; status: number; error: string }> {
  const rows = await sql`
    SELECT id, asset_id, chain, total_cents, status, expires_at
    FROM plug_quotes
    WHERE id = ${quoteId} AND organization_id = ${identity.organizationId}
    LIMIT 1`;
  const quote = rows[0] as
    | { id: string; asset_id: string; chain: ProcessKey[]; total_cents: number; status: string; expires_at: string }
    | undefined;
  if (!quote) return { ok: false, status: 404, error: 'That quote does not exist in this workspace.' };
  if (quote.status === 'consumed') {
    return { ok: false, status: 409, error: 'That quote already started its run. Ask for a fresh quote to run again.' };
  }
  if (quote.status !== 'open' || new Date(quote.expires_at).getTime() < Date.now()) {
    return { ok: false, status: 410, error: 'That quote has expired. Ask for a fresh quote so the price is current.' };
  }
  const chain = quote.chain;
  const steps: StepRun[] = chain.map((key) => ({
    key,
    label: processDefinition(key).label,
    state: 'waiting',
    detail: null,
    error: null,
  }));
  const runId = crypto.randomUUID();
  await sql`UPDATE plug_quotes SET status = 'consumed' WHERE id = ${quoteId}`;
  await sql`
    INSERT INTO plug_runs (id, organization_id, api_key_id, quote_id, asset_id, chain, steps, status, charge_cents)
    VALUES (${runId}, ${identity.organizationId}, ${identity.keyId}, ${quoteId}, ${quote.asset_id},
            ${JSON.stringify(chain)}::jsonb, ${JSON.stringify(steps)}::jsonb, 'queued', ${quote.total_cents})`;
  const run = await loadRun(identity.organizationId, runId);
  if (!run) return { ok: false, status: 500, error: 'The run was created but could not be read back.' };
  const advanced = await advanceRun(identity, run);
  return { ok: true, run: advanced };
}

export async function loadRun(organizationId: string, runId: string): Promise<RunRow | null> {
  const rows = await sql`
    SELECT id, organization_id, quote_id, asset_id, chain, steps, status, output_asset_id, charge_cents, created_at
    FROM plug_runs WHERE id = ${runId} AND organization_id = ${organizationId} LIMIT 1`;
  const row = rows[0] as RunRow | undefined;
  return row ?? null;
}

async function saveRun(run: RunRow): Promise<void> {
  await sql`
    UPDATE plug_runs
    SET steps = ${JSON.stringify(run.steps)}::jsonb, status = ${run.status},
        output_asset_id = ${run.output_asset_id}, charge_cents = ${run.charge_cents}, updated_at = now()
    WHERE id = ${run.id}`;
}

/** Advance the captions step against the asset's transcript row:
 *  queue the row if none exists (the engine's library caption
 *  queue shape), then read its state honestly. */
async function advanceCaptionsStep(identity: PlugIdentity, run: RunRow, step: StepRun): Promise<void> {
  const rows = await sql`
    SELECT status, error_message FROM media_transcripts
    WHERE organization_id = ${identity.organizationId} AND source_asset_id = ${run.asset_id}
      AND provider = ${CAPTION_PROVIDER}
    LIMIT 1`;
  const row = rows[0] as { status: string; error_message: string | null } | undefined;
  if (!row) {
    await sql`
      INSERT INTO media_transcripts
        (organization_id, project_id, source_asset_id, provider, model, status, error_message, updated_at)
      VALUES (${identity.organizationId}, NULL, ${run.asset_id}, ${CAPTION_PROVIDER}, ${CAPTION_MODEL}, 'processing', NULL, now())
      ON CONFLICT (organization_id, source_asset_id, provider)
      DO UPDATE SET status = 'processing', error_message = NULL, updated_at = now()`;
    step.state = 'running';
    step.detail = 'Transcription queued — waiting on the caption worker.';
    return;
  }
  if (row.status === 'ready') {
    step.state = 'done';
    step.detail = 'Transcript and timed captions are on the video in the Library.';
    return;
  }
  if (row.status === 'failed') {
    step.state = 'failed';
    step.error = `CAPTIONS — the last transcript attempt failed${row.error_message ? `: ${row.error_message}` : '.'}`;
    return;
  }
  step.state = 'running';
  step.detail = 'Transcribing — waiting on the caption worker.';
}

/** The engine's soundtrack door already prefixes its errors with
 *  "SOUNDTRACK — "; don't stack a second one. */
function soundtrackError(message: string): string {
  return `SOUNDTRACK — ${message.replace(/^SOUNDTRACK — /, '')}`;
}

/** Advance the soundtrack step through the engine's own door:
 *  POST starts the job (the start is recorded on the asset's
 *  event stream by the door itself), GET polls it, and on
 *  completion the door registers the finished video. */
async function advanceSoundtrackStep(identity: PlugIdentity, run: RunRow, step: StepRun): Promise<void> {
  if (!step.predictionId) {
    const started = await engineFetch(identity.rawKey, '/api/library/soundtrack', {
      method: 'POST',
      body: { assetId: run.asset_id },
    });
    if (started.status !== 200 || typeof started.json.predictionId !== 'string') {
      step.state = 'failed';
      step.error = soundtrackError(String(started.json.error || `the soundtrack door answered ${started.status}`));
      return;
    }
    step.predictionId = started.json.predictionId;
    step.state = 'running';
    step.detail = 'Scoring the music bed to the video, speech kept.';
    return;
  }
  const polled = await engineFetch(
    identity.rawKey,
    `/api/library/soundtrack?assetId=${encodeURIComponent(run.asset_id)}&predictionId=${encodeURIComponent(step.predictionId)}`
  );
  if (polled.status !== 200) {
    step.state = 'failed';
    step.error = soundtrackError(String(polled.json.error || `the soundtrack door answered ${polled.status}`));
    return;
  }
  if (polled.json.status === 'working') {
    step.state = 'running';
    step.detail = 'Scoring the music bed to the video, speech kept.';
    return;
  }
  if (polled.json.status === 'failed') {
    step.state = 'failed';
    step.error = soundtrackError(String(polled.json.error || 'the scoring job finished without a file.'));
    return;
  }
  if (polled.json.status === 'done' && typeof polled.json.outputAssetId === 'string') {
    step.state = 'done';
    step.outputAssetId = polled.json.outputAssetId;
    step.detail = 'The scored video is finished and in the Library.';
    return;
  }
  step.state = 'running';
  step.detail = 'Scoring the music bed to the video, speech kept.';
}

/**
 * One bounded advance pass: work the first unfinished step (start
 * it or poll it), then roll the run's status up. A finished run's
 * output is the last step that produced a new video, or the
 * source video itself when no step did.
 */
export async function advanceRun(identity: PlugIdentity, run: RunRow): Promise<RunRow> {
  if (run.status === 'finished' || run.status === 'failed') return run;
  const current = run.steps.find((step) => step.state !== 'done');
  if (!current) {
    run.status = 'finished';
  } else if (current.state === 'failed') {
    run.status = 'failed';
  } else {
    run.status = 'running';
    if (current.key === 'captions') await advanceCaptionsStep(identity, run, current);
    else if (current.key === 'soundtrack') await advanceSoundtrackStep(identity, run, current);
    else {
      current.state = 'failed';
      current.error = `${current.label} cannot run through the Plug yet.`;
    }
    if (current.state === 'failed') run.status = 'failed';
    else if (run.steps.every((step) => step.state === 'done')) run.status = 'finished';
  }
  if (run.status === 'finished') {
    const produced = [...run.steps].reverse().find((step) => step.outputAssetId);
    run.output_asset_id = produced?.outputAssetId ?? run.asset_id;
  }
  if (run.status === 'failed') {
    // A failed run charges nothing. The quote row keeps the
    // quoted total as the record; the run's charge is what the
    // account actually paid, and a failure pays zero.
    run.charge_cents = 0;
  }
  await saveRun(run);
  return run;
}

function r2Client(): { client: S3Client; bucket: string } | null {
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucket = (process.env.R2_BUCKET || '').trim();
  if (!accessKeyId || !secretAccessKey || !bucket) return null;
  const endpoint = (process.env.R2_ENDPOINT || `https://${accountId}.r2.cloudflarestorage.com`).replace(/\/+$/, '');
  return {
    client: new S3Client({
      region: 'auto',
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    }),
    bucket,
  };
}

/** A signed delivery URL for a finished run's video: minted fresh
 *  on every read, good for 24 hours — long enough for a chat
 *  round trip, and regenerable by asking again. */
export async function deliveryUrlFor(organizationId: string, assetId: string): Promise<string | null> {
  const r2 = r2Client();
  if (!r2) return null;
  const rows = await sql`
    SELECT provider_asset_id FROM project_assets
    WHERE organization_id = ${organizationId} AND id = ${assetId} AND provider = 'r2'
    LIMIT 1`;
  const key = rows[0]?.provider_asset_id as string | undefined;
  if (!key) return null;
  return getSignedUrl(r2.client, new GetObjectCommand({ Bucket: r2.bucket, Key: key }), {
    expiresIn: DELIVERY_URL_TTL_SECONDS,
  });
}

export async function runPayload(identity: PlugIdentity, run: RunRow): Promise<Record<string, unknown>> {
  const payload: Record<string, unknown> = {
    runId: run.id,
    status: run.status,
    assetId: run.asset_id,
    steps: run.steps.map((step) => ({
      process: step.key,
      label: step.label,
      state: step.state,
      detail: step.detail,
      ...(step.error ? { error: step.error } : {}),
    })),
    charge: formatCents(run.charge_cents),
    chargeCents: run.charge_cents,
    createdAt: run.created_at,
  };
  if (run.status === 'finished') {
    payload.outputAssetId = run.output_asset_id;
    payload.deliveryUrl = run.output_asset_id
      ? await deliveryUrlFor(identity.organizationId, run.output_asset_id)
      : null;
    const captionsStep = run.steps.find((step) => step.key === 'captions' && step.state === 'done');
    if (captionsStep) {
      const rows = await sql`
        SELECT transcript_text, captions FROM media_transcripts
        WHERE organization_id = ${identity.organizationId} AND source_asset_id = ${run.asset_id}
          AND provider = ${CAPTION_PROVIDER} AND status = 'ready'
        LIMIT 1`;
      if (rows[0]) {
        payload.transcript = rows[0].transcript_text ?? null;
        payload.captions = rows[0].captions ?? null;
      }
    }
  }
  if (run.status === 'failed') {
    const failed = run.steps.find((step) => step.state === 'failed');
    if (failed) payload.failedStep = { process: failed.key, label: failed.label, error: failed.error };
  }
  return payload;
}

/** The account's spend, read from the run ledger itself: every
 *  run's charge was its quote's total, copied verbatim. Plus the
 *  workspace's plan/storage state as the engine reports it. */
export async function spendFor(identity: PlugIdentity): Promise<Record<string, unknown>> {
  const rows = await sql`
    SELECT COUNT(*)::int AS runs, COALESCE(SUM(charge_cents), 0)::int AS total_cents
    FROM plug_runs WHERE organization_id = ${identity.organizationId}`;
  const totals = rows[0] as { runs: number; total_cents: number };
  const space = await engineFetch(identity.rawKey, '/api/media-space');
  return {
    runs: totals.runs,
    totalSpent: formatCents(totals.total_cents),
    totalSpentCents: totals.total_cents,
    plan: identity.shell,
    storage: space.status === 200 ? space.json : null,
    note: 'Spend is the sum of run charges. Each run charges exactly its approved quote total — no drift between quote and charge.',
  };
}
