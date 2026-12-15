---
name: launch-check
description: Go / no-go readiness check for shipping NRS. Runs every quality gate (types, lint, format, unit and component tests, real-browser accessibility), checks the CLAUDE.md non-negotiables, reads the scorer's calibration, and reports what blocks launch. Use when asked "are we ready to launch?", "run the launch check", before a release or demo, or on a schedule.
---

# Launch check

Produce a short go / no-go report. Run the steps in order. Don't fix anything unless the user asks; report what you find.

## 1. Quality gates (free, no API calls)

```bash
npm ci
npm run check        # typecheck, lint, format, all unit + component tests
npm run test:a11y    # Chromium: WCAG 2.1 AA incl. contrast, keyboard journey, no PII on screen
```

Record each as pass or fail, with the first failure's message.

## 2. Non-negotiables (CLAUDE.md), by search

- **No hardcoded model:** `grep -rnE "claude-(opus|sonnet|haiku|fable|mythos)" --include=*.ts packages apps evals | grep -v pricing.ts | grep -v test` must be empty. (`pricing.ts` holds the price table only.)
- **No sampling parameters:** `grep -rn "temperature" --include=*.ts packages apps evals | grep -v "\.test\."` must be empty (the current API rejects them).
- **Redaction gate:** reads of the raw transcript column,
  `grep -rnE "i\.transcript( AS|,|\s+FROM)|transcript FROM interactions" --include=*.ts packages apps evals | grep -v "\.test\."`,
  should be exactly four: `seed/write.ts` (writes it), `redact/stage.ts` (redacts it), `apps/dashboard/server/data.ts` and `evals/src/cases.ts` (both call `redact()` before use). Inspect any other hit: it may let unredacted text reach the model, logs or the browser.
- **Never inflate:** `finalCategory` takes the lowest category and `enforceCategory` only lowers; their tests in `packages/core` must pass (covered by step 1).

## 3. Is the scoring trustworthy? (calibration)

- If `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` are set **and the user has approved the cost**, run `npm run eval` (about $1.50–$2 for the default 200-case sample on a top model; the run prints the estimate) and then `npm run pipeline -- calibrate`. Never run the eval without that approval.
- Otherwise read the latest saved calibration:
  `sqlite3 data/nrs.db "select status, reasons_json, created_at from calibrations order by id desc limit 1"`
  (or `npm run pipeline -- calibrate` to recompute from the latest file in `evals/results/`).
- "Calibrating" is a launch blocker for showing numbers to executives; list its reasons verbatim.

## 4. Repo state

- Is all work merged to `main`? `git fetch origin main && git log --oneline origin/main..HEAD` should be empty on the release branch.
- Is CI green on the latest commit? `gh api repos/{owner}/{repo}/commits/$(git rev-parse HEAD)/check-runs --jq '.check_runs[] | [.name, .conclusion] | @tsv'`

## 5. Report

Reply with a table: gate, status (pass / fail / not run), and one line of evidence. Then:

- **Verdict:** Go, or No-go with the blocking items first.
- **Next actions:** the smallest steps to clear each blocker, and who owns them (engineering, data labeling for the golden set, leadership sign-off).

Keep it to one screen. Don't paste logs; quote only the failing line.
