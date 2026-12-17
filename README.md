# Net Resolution Score (NRS)

**Did the customer's problem actually get fixed?** NRS scores every support
conversation by its outcome, whether an AI agent or a person handled it, on
one scale. It also catches the conversations that ended as "fixed" when the
customer came back about the same problem days later.

![The NRS dashboard showing a score of −9.4, AI agent vs. people, false-resolution and abandonment rates, the top three things to fix, and a trend by channel](docs/dashboard.png)

_Demo data: synthetic conversations, scored with a built-in answer key._

## Why

- **NPS measures mood, from the few who answer surveys.** NRS covers every
  conversation and asks a narrower, harder question: was it resolved, and how
  much effort did it take?
- **AI agent resolution rates are usually self-reported.** When the vendor
  decides what "resolved" means, and some charge per resolution, buyers need
  an independent check. NRS links a "resolved" conversation to the customer's
  return about the same goal and counts it as a failure.
- **People and AI on the same scale.** Every number splits by channel:
  `ai_agent`, `human` and `hybrid` (AI, then a person).

## The metric

`NRS = % promoters − % detractors`, from −100 to +100.

| Category  | Rule                                                                                                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Promoter  | Resolved on the first try **and** effort = 1                                                                                    |
| Passive   | Resolved, but effort 2–3                                                                                                        |
| Detractor | Unresolved, escalated, abandoned, **or** the customer returned about the same goal within the return window (7 days by default) |

Three rules hold everywhere in the code:

1. **Never inflate.** When the scorer is unsure between two categories, it
   picks the lower one. Invalid model output is retried once, then scored at
   the lowest defensible category and flagged.
2. **Redact first.** Names, emails, phone numbers, account numbers and
   addresses are removed before any transcript reaches the model, logs or
   exports.
3. **Validate every boundary.** Model output, imports and API responses are
   checked with Zod.

## Try the demo (no API key needed)

Requires Node 22+.

```bash
npm install
npm run seed -- --demo-scores
ANTHROPIC_MODEL=demo-answer-key npm run dev
```

Open <http://localhost:5150>. The seed builds 500 customers and about 3,000
conversations over 60 days, with planted patterns: false resolutions, AI
escapes to people, abandonment, and an AI agent that does worse on billing.
Every number on the dashboard drills down to the conversations behind it.

## Score with a real model

```bash
cp .env.example .env   # set ANTHROPIC_API_KEY and ANTHROPIC_MODEL
npm run seed           # synthetic data, no model calls
npm run pipeline -- --limit 50   # redact → score → link → aggregate → drivers
npm run eval -- --prompt scorer.v1   # accuracy vs. labeled data; fails below threshold
```

The model is always read from `ANTHROPIC_MODEL`. Scoring is cached, runs in
parallel with backoff, and records tokens and cost per run.

### Pipeline

| Stage       | What it does                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| `redact`    | Strips personal details; logs counts, never values                                                      |
| `score`     | Asks the model for resolution and effort, validates it, enforces the category                           |
| `link`      | Finds returns within the window and asks the model whether it was the same goal                         |
| `aggregate` | NRS by channel and business line for a period, with change vs. the prior period                         |
| `drivers`   | Groups detractor goals, ranks them by volume × severity, suggests a fix and owner (marked AI-suggested) |
| `calibrate` | Marks results "Decision-ready" only after enough labeled real conversations pass the eval               |

## Status

NRS is early. Be clear about what it is today:

- **Calibrating, not validated.** Accuracy has only been measured on synthetic
  data. A result is marked "Decision-ready" only after at least 50 labeled
  real conversations pass the eval with an inflation rate under 5%.
- **Importing your own conversations isn't built yet.** The `ingest` stage is
  next. If you'd like to try NRS on your own data, open an issue describing
  your format (Zendesk, Intercom, CSV, etc.).

## Development

```bash
npm test           # unit and component tests (Vitest)
npm run check      # types, lint, format, tests
npm run test:a11y  # real-browser WCAG 2.1 AA audit (Chromium)
```

Layout: `packages/core` holds types, schemas and the pure score math.
`packages/pipeline` holds the CLI, the database and the stages.
`apps/dashboard` is the Vite + React dashboard with a Hono API. `evals/` holds
the scorer accuracy evals. See [CLAUDE.md](CLAUDE.md) for the full
conventions.

## License

[Apache-2.0](LICENSE)
