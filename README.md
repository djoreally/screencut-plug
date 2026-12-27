# ScreenCut — The Plug

Tracked as **SC-168** on the ScreenCut Jira board. Built Dec 26,
2026 on Ty's order: a separate domain, a different URL entry
point — not a copy of the ScreenCut app, which stays exactly as
it is. Specs: `screencut-plug-and-prompt-v1-2026-12-26.md` and
`screencut-plug-development-spec-v1-2026-12-26.md`.

The agent-first public door for ScreenCut. A user signs up here,
gets an **API key** and **the Plug** (one prompt to paste into
their own bot — Grok, ChatGPT, Muse, any of them), and never
opens ScreenCut again. Their bot runs ScreenCut through this API:

| Call | What it does |
| --- | --- |
| `POST /api/signup` | Open signup. Creates the account, its Library, and a scoped agent key in one motion. The response is exactly what the success screen shows: the key, and the Plug with the key inside it. |
| `POST /api/login` | The return door (`/login.html`). Email in; a fresh key (prior return-door keys revoked, signup key untouched), the Plug with that key inside, plus the account view — Library, spend, recent runs. Raw keys are hash-only at rest, so the original key can never be read back; a fresh one is minted instead. No password: the key remains the only credential. |
| `GET /api/plug/manifest` | The live capability list: processes, plain-words descriptions, prices, rules, and the account's Library summary. The bot reads this first; nothing is hardcoded in the Plug. |
| `POST /api/plug/ingest` | `{url}` — fetch a video from a link and land it in the Library through the engine's direct-upload protocol (≤200 MB). |
| `POST /api/plug/upload` | The engine's chunked direct-upload protocol, passed through — for files of any size. |
| `GET /api/plug/library` | List/search the Library (the engine's list door). |
| `POST /api/plug/quote` | `{assetId, chain}` → the priced chain total. No charge, no run. Quotes hold 30 minutes. |
| `POST /api/plug/run` | `{quoteId}` → start a run. **A run cannot start without an open quote** — the binding is enforced here, and the charge is the quote's total copied verbatim. |
| `GET /api/plug/run?id=` | Poll a run (each read advances it one bounded pass). Finished carries a signed `deliveryUrl` (24 h, regenerated on every read). Failed names the step. |
| `GET /api/plug/spend` | The account's spend from the run ledger, plus plan/storage state. |

Auth on every `/api/plug/*` call: `Authorization: Bearer sc_...`
— the user's own agent key, org-scoped, hash-stored, exactly as
the ScreenCut engine issues it ("Connect my agent").

## The engine is not rebuilt here

This project is only the door. The Library, the direct-upload
protocol, the soundtrack door (Sonilo via Atlas), the caption
queue, storage (R2) and the database all belong to the ScreenCut
app; the Plug calls its doors server-to-server with the user's
key and mirrors its catalog numbers (`lib/catalog.ts` mirrors
`src/lib/uploadChain.ts` in the app — if the app's prices move,
this file must move with them).

Runner honesty carries into the API: a process whose runner the
app itself marks as a stub (CUT, HOOK OVERLAY, DRESSING, FORMAT,
AUDIO, BLUR) or designed-only (STYLES) is listed in the manifest
with its reason and is **refused by name at quote time**. In v1
the Plug runs CAPTIONS (transcript + timed captions on the
video) and SOUNDTRACK (a finished, scored video) end to end.
Posting does not exist in v1: delivery into the chat is the end
of the line.

## This project's own state

Two tables only — `plug_quotes` and `plug_runs`
(`sql/001_plug_tables.sql`, applied by `npm run setup-db`).
Everything else is engine data, touched only in the engine's own
shapes (signup CTE, key mint, caption queue upsert).

## Environment

- `DATABASE_URL` — the shared ScreenCut Neon database.
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
  `R2_BUCKET`, `R2_ENDPOINT` — the same R2 storage the app uses;
  here only for signing delivery URLs.
- `ENGINE_BASE_URL` — default `https://screencutt.vercel.app`.
- `PLUG_BASE_URL` — this door's own public base, written into
  the Plug text at signup.

## Develop

```
npm install
npm run typecheck
npm test
```
