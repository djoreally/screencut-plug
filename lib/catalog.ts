// The process catalog, mirrored from the engine's own chain model
// (src/lib/uploadChain.ts in the ScreenCut app — the API cannot
// import from src/, and this project cannot import from the app,
// so the mirror is deliberate). Labels, descriptions, provider
// names, per-second rates and runner honesty are copied verbatim;
// if the app's numbers move, this file must move with them.
//
// The one addition is `agent` — what a bot-driven run through the
// Plug can honestly do with each panel today:
//   - 'available': a real server-side runner exists and the Plug
//     run executes it end to end.
//   - 'refused': the panel cannot run through the Plug. The reason
//     is the panel's own runner note from the app, named at quote
//     time — a run never fakes a result (the app's runner-honesty
//     rule, carried into the API).

export const PROCESS_KEYS = [
  'cut',
  'captions',
  'hook',
  'dressing',
  'format',
  'audio',
  'blur',
  'styles',
  'soundtrack',
] as const;

export type ProcessKey = (typeof PROCESS_KEYS)[number];

export type ProcessDefinition = {
  key: ProcessKey;
  label: string;
  description: string;
  providerLabel: string;
  /** Run cost per second of video, USD. */
  ratePerSecond: number;
  houseStep: boolean;
  runner: 'real' | 'stub' | 'designed';
  runnerNote?: string;
  agent: 'available' | 'refused';
  /** For 'available' steps: what the step hands back. */
  agentOutput?: string;
};

export const PROCESS_PANELS: readonly ProcessDefinition[] = [
  {
    key: 'cut',
    label: 'CUT',
    description: 'The trim pass — dead air out, selects kept, hook first.',
    providerLabel: 'House step',
    ratePerSecond: 0,
    houseStep: true,
    runner: 'stub',
    runnerNote:
      'CUT runs on the Editor timeline (trim/split through the editor’s scene pipeline). This screen has no server trim runner — named stub in this build.',
    agent: 'refused',
  },
  {
    key: 'captions',
    label: 'CAPTIONS',
    description: 'Transcript burned in, Luckiest Guy, two lines max.',
    providerLabel: 'Seed ASR',
    ratePerSecond: 0.002,
    houseStep: false,
    runner: 'real',
    agent: 'available',
    agentOutput:
      'The video’s transcript and timed captions, attached to the video in the Library and returned with the run. (The burned-in caption render is an Editor render; agent runs deliver the captions themselves.)',
  },
  {
    key: 'hook',
    label: 'HOOK OVERLAY',
    description: 'The hook built from the clip’s own data — vehicle, service, place.',
    providerLabel: 'House step',
    ratePerSecond: 0,
    houseStep: true,
    runner: 'stub',
    runnerNote:
      'HOOK OVERLAY is composed by the editor from the clip’s own data. This screen has no standalone overlay runner — named stub in this build.',
    agent: 'refused',
  },
  {
    key: 'dressing',
    label: 'DRESSING',
    description: 'The standard templates: logo dress + caption look, applied.',
    providerLabel: 'House step',
    ratePerSecond: 0,
    houseStep: true,
    runner: 'stub',
    runnerNote:
      'DRESSING is applied by the editor’s template render. This screen has no server dressing runner — named stub in this build.',
    agent: 'refused',
  },
  {
    key: 'format',
    label: 'FORMAT',
    description: 'Out at 9:16 vertical, framed for the feed.',
    providerLabel: 'House step',
    ratePerSecond: 0,
    houseStep: true,
    runner: 'stub',
    runnerNote:
      'FORMAT (9:16) is produced by the editor’s browser render. This screen has no server encoder — named stub in this build.',
    agent: 'refused',
  },
  {
    key: 'audio',
    label: 'AUDIO',
    description: 'Loudness leveled, road noise tamed.',
    providerLabel: 'House step',
    ratePerSecond: 0,
    houseStep: true,
    runner: 'stub',
    runnerNote:
      'AUDIO loudness leveling has no pipeline in this codebase — the editor carries per-clip volume only. Named stub in this build.',
    agent: 'refused',
  },
  {
    key: 'blur',
    label: 'BLUR',
    description: 'Per-clip toggle. Off until you turn it on — faces and plates.',
    providerLabel: 'SAM 3',
    ratePerSecond: 0.006,
    houseStep: false,
    runner: 'stub',
    runnerNote:
      'BLUR has no SAM 3 segmentation runner in this codebase. The per-clip toggle is recorded, but no blur runs — named stub in this build.',
    agent: 'refused',
  },
  {
    key: 'styles',
    label: 'STYLES',
    description: 'Bodycam, dashcam, security cam, local news — one tap per look.',
    providerLabel: 'Wan-2.6',
    ratePerSecond: 0.07,
    houseStep: false,
    runner: 'designed',
    runnerNote:
      'STYLES is a designed state only in this build. It cannot enter a chain, and no style run is faked.',
    agent: 'refused',
  },
  {
    key: 'soundtrack',
    label: 'SOUNDTRACK',
    description: 'A music bed scored to the video itself, with the speech kept.',
    providerLabel: 'Sonilo v1.1',
    ratePerSecond: 0.01,
    houseStep: false,
    runner: 'real',
    agent: 'available',
    agentOutput:
      'A new finished video in the Library: the same video with its scored music bed, speech kept. Delivered back as a downloadable video file.',
  },
];

const BY_KEY = new Map(PROCESS_PANELS.map((panel) => [panel.key, panel]));

export function isProcessKey(value: unknown): value is ProcessKey {
  return typeof value === 'string' && BY_KEY.has(value as ProcessKey);
}

export function processDefinition(key: ProcessKey): ProcessDefinition {
  return BY_KEY.get(key) ?? PROCESS_PANELS[0];
}

/** The chain's fixed run order — the panel grid's order, not press order. */
export function orderChain(chain: readonly ProcessKey[]): ProcessKey[] {
  return PROCESS_PANELS.filter((panel) => chain.includes(panel.key)).map((panel) => panel.key);
}

/** The raw run cost of one process for one duration, in cents.
 *  Mirrors the app's processPriceCents: house steps are free; a
 *  paid step on an unknown-length video is unpriced (null). */
export function processPriceCents(key: ProcessKey, durationSeconds: number | null): number | null {
  const panel = processDefinition(key);
  if (panel.houseStep) return 0;
  if (durationSeconds === null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
  return Math.round(panel.ratePerSecond * durationSeconds * 100);
}

/** `$0.08`, `$2.94`, `$0.00` — the money shape the app uses. */
export function formatCents(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.max(0, cents) : 0;
  return `$${(safe / 100).toFixed(2)}`;
}

/** `$0.002/s`, `$0.07/s`, `$0.01/s` — the rate shape the app uses. */
export function formatRate(ratePerSecond: number): string {
  if (!Number.isFinite(ratePerSecond) || ratePerSecond <= 0) return '$0.00/s';
  const fixed = ratePerSecond.toFixed(3);
  const trimmed = fixed.endsWith('0') ? fixed.slice(0, -1) : fixed;
  return `$${trimmed}/s`;
}

export type QuoteLine = {
  key: ProcessKey;
  label: string;
  cents: number;
  priceLine: string;
};

export type QuoteResult =
  | { ok: true; chain: ProcessKey[]; lines: QuoteLine[]; totalCents: number }
  | { ok: false; error: string };

/**
 * Price a chain for one video, or refuse it by name. Refusals, in
 * order: unknown process, a process the Plug cannot run (the
 * panel's own runner note), a paid step whose video length is
 * unknown (a price must be exact — the app's runnable rule).
 */
export function quoteChain(input: {
  chain: readonly string[];
  durationSeconds: number | null;
}): QuoteResult {
  const requested = [...new Set(input.chain)];
  if (requested.length === 0) return { ok: false, error: 'A quote needs at least one process.' };
  for (const key of requested) {
    if (!isProcessKey(key)) return { ok: false, error: `Unknown process: ${String(key)}` };
  }
  const chain = orderChain(requested as ProcessKey[]);
  const lines: QuoteLine[] = [];
  let totalCents = 0;
  for (const key of chain) {
    const panel = processDefinition(key);
    if (panel.agent !== 'available') {
      return {
        ok: false,
        error: `${panel.label} cannot run through the Plug yet. ${panel.runnerNote ?? ''}`.trim(),
      };
    }
    const cents = processPriceCents(key, input.durationSeconds);
    if (cents === null) {
      return {
        ok: false,
        error: `${panel.label} is priced per second and this video’s length is not known yet, so its price cannot be exact. Nothing was quoted.`,
      };
    }
    totalCents += cents;
    lines.push({
      key,
      label: panel.label,
      cents,
      priceLine: panel.houseStep
        ? 'House step — $0.00'
        : `${panel.providerLabel} · ${formatRate(panel.ratePerSecond)} · ${formatCents(cents)} for this video`,
    });
  }
  return { ok: true, chain, lines, totalCents };
}
