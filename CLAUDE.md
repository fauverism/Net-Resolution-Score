# nrs — Net Resolution Score

NRS replaces sentiment-only NPS with an **outcome** measure, scored from every
customer interaction, whether a human or an AI agent handled it.

## The metric

`NRS = %promoters − %detractors`, range **−100 to +100**.

| Category  | Rule                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------- |
| Promoter  | Resolved on first try **and** effort = 1                                                                |
| Passive   | Resolved, but effort 2–3                                                                                |
| Detractor | Unresolved, escalated, abandoned, **or** customer returned about the same goal within the return window |

- **Return window**: defaults to 7 days. Never hardcode it. Resolve it in this
  order: per-business-line override (`RETURN_WINDOW_DAYS_BY_LINE=billing=14,…`) → `RETURN_WINDOW_DAYS` → `7`.
- **Channels**: `ai_agent | human | hybrid`. Every metric must be reportable per channel.

## Non-negotiables

1. **Never inflate.** If the scorer is uncertain between two categories, it
   picks the LOWER one (Promoter > Passive > Detractor). This applies to
   prompts, parsing fallbacks and tie-breaks in code.
2. **Redact PII before any transcript leaves the process**: LLM calls, logs,
   exports, fixtures. Redaction runs before scoring, never after. (Seed PII is fake by design.)
   Score reads transcripts only via `loadScoringInputs()` (`RedactedTranscript`). Log counts, not values.
3. **Model comes from env `ANTHROPIC_MODEL`.** Never hardcode a model name in
   code, tests, or fixtures. Fail fast if it's unset.
4. **Validate every external boundary with Zod**: LLM output, file imports and
   API requests/responses. Invalid LLM output means retry once, then fall back to
   the lowest defensible category and flag it. Never guess upward.

## Conventions

- TypeScript `strict`, ESM only (`"type": "module"`).
- All score math (categorize, NRS, percentages, window checks) lives in
  **pure functions** in `packages/core`, each with Vitest tests. No I/O, clock or env reads.
- Keep side effects (DB, network, LLM) in `packages/pipeline` and apps.

## Layout

```
packages/core       types, Zod schemas, pure score math
packages/pipeline   CLI (src/cli.ts), db + SQL migrations (migrations/*.sql)
apps/dashboard      Vite + React on :5150; Hono API in server/ on :5151, proxied at /api
data/               SQLite db + fixtures/ground-truth.json (both gitignored, rebuilt by seed)
evals/              scorer accuracy evals against labeled transcripts
```

- **ingest** (pipeline stages, in order): `--file x.csv`, Zod-validated per row; never mixes with seed data.
- **redact**: strip PII.
- **score**: Anthropic API → Zod-validated category and effort.
- **link**: window candidates → LLM same-goal check → `reclassifications` row (score rows never edited).
- **aggregate**: NRS by channel and business line → `runs`. **drivers**: cluster detractor goals, rank by volume × severity, AI-suggested fix/owner for the top 3 → `driver_runs`. **calibrate**: latest eval → Decision-ready / Calibrating → `calibrations`.

## Commands

```bash
npm run seed       # reproducible synthetic data (--seed N); never calls the LLM
npm run pipeline   # `all`: ingest → redact → score → link → aggregate → drivers (-- --limit N)
npm run pipeline -- <stage> [opts]   # one stage, e.g. aggregate --from 2026-10-01 --to 2026-10-31
npm run eval -- --prompt scorer.v1 [--prompt scorer.v2]   # accuracy vs seed + golden set; exits 1 below evals/config.json threshold
npm run dev        # dashboard for ANTHROPIC_MODEL (demo: seed -- --demo-scores, then ANTHROPIC_MODEL=demo-answer-key)
npm test           # Vitest across all packages; `npm run check` = every gate; `npm run test:a11y` = Chromium WCAG audit
```

## Env

- `ANTHROPIC_API_KEY`: required for scoring.
- `ANTHROPIC_MODEL`: required. The scoring model.
- `RETURN_WINDOW_DAYS` (default `7`), `SCORING_CONCURRENCY` (default `5`), `SCORING_EFFORT`, `NRS_DB_PATH`.

## Before you finish a change

- Is new score math pure, and does it have a test?
- Can the change raise a score under uncertainty? If yes, fix it.
- Could any unredacted text reach the network or logs?
- Can the metric be split by channel?
