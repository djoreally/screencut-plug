-- The Plug's own tables (001). Everything else the Plug reads or
-- writes — organizations, users, organization_members,
-- media_spaces, api_keys, project_assets, media_transcripts —
-- belongs to the ScreenCut engine and is only touched through
-- the engine's own shapes. These two tables are the quote/run
-- ledger: a run can only be created from an open quote, and its
-- charge is the quote's total copied verbatim.

CREATE TABLE IF NOT EXISTS plug_quotes (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  api_key_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  chain jsonb NOT NULL,
  duration_seconds numeric,
  total_cents integer NOT NULL,
  lines jsonb NOT NULL,
  status text NOT NULL DEFAULT 'open',
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS plug_quotes_org_idx ON plug_quotes (organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS plug_runs (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  api_key_id uuid NOT NULL,
  quote_id uuid NOT NULL REFERENCES plug_quotes(id),
  asset_id uuid NOT NULL,
  chain jsonb NOT NULL,
  steps jsonb NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  output_asset_id uuid,
  charge_cents integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS plug_runs_org_idx ON plug_runs (organization_id, created_at DESC);
