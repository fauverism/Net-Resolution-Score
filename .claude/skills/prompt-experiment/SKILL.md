---
name: prompt-experiment
description: Safely try a change to the NRS scorer prompt. Creates the next prompt version (never edits an existing one), runs the eval side by side against the current version, and recommends keep or discard from accuracy, inflation and per-channel results. Use when asked to improve, tune, tweak or fix the scorer prompt, or when an eval shows a weakness.
---

# Prompt experiment

Prompts are versioned files in `packages/pipeline/prompts/`. Every score row records its prompt version and the cache is keyed by it, so **never edit an existing version**: a change is always a new file.

## 1. Frame the change

State the hypothesis in one sentence, for example "Bare 'ok thanks' after an agent's claim is being scored as resolved = yes". Point to the evidence: an eval result in `evals/results/`, a confusion matrix cell, or specific conversations.

## 2. Create the next version

Copy the latest `scorer.vN.md` to `scorer.v(N+1).md` and make the smallest edit that tests the hypothesis. Keep the output fields and their meanings identical (the Zod schema and `OUTPUT_JSON_SCHEMA` in `packages/pipeline/src/score/scorer.ts` must not need to change). Keep the "choose the lower category when unsure" rule: CLAUDE.md non-negotiable #1.

## 3. Run the comparison (costs money: ask first)

Each prompt costs about $1.50–$2 per 200-case run on a top model; the eval prints the estimate. Get the user's go-ahead, then:

```bash
npm run eval -- --prompt scorer.vN --prompt scorer.v(N+1)
```

Re-running the old version is free: its results are cached.

## 4. Decide

Compare, in this order:

1. **Inflation rate** (scored higher than expected): it must not rise. A version that inflates more is rejected, whatever else improves.
2. **Category accuracy**, overall and **per channel**: a gain overall that hides a drop for one channel is not a gain.
3. **The field accuracy** your hypothesis targeted (for example `resolved`).
4. **Failures to score** must not rise.

With fewer than ~50 golden (real) cases, treat differences of a few points as noise and say so.

## 5. Report and hand over

Reply with the side-by-side table, a keep or discard recommendation, and why. If keeping, the switch is a one-line change to `DEFAULT_PROMPT_VERSION` in `packages/pipeline/src/score/prompt.ts`. Make it only when the user says so, and note that existing scores stay on the old version until re-scored (`npm run pipeline -- score`).
