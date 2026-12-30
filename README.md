# Net Resolution Score (NRS)

**Did the customer's problem actually get fixed?** NRS scores every support
conversation by its outcome, whether an AI agent or a person handled it, on
one scale. It also catches the conversations that ended as "fixed" when the
customer came back about the same problem days later.

![The NRS dashboard showing a score of −9.4, AI agent vs. people, false-resolution and abandonment rates, the top three things to fix, and a trend by channel](docs/dashboard.png)

_Demo data: synthetic conversations, scored with a built-in answer key._

**[Try the live demo →](https://fauverism.github.io/Net-Resolution-Score/)**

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

The quickest way is the [live demo](https://fauverism.github.io/Net-Resolution-Score/).
It runs entirely in your browser: the dashboard's API and a read-only copy of
the demo database load into the page, and nothing is sent anywhere.

To run it yourself, you need Node 22+.

```bash
npm install
npm run seed -- --demo-scores
ANTHROPIC_MODEL=demo-answer-key npm run dev
```

Open <http://localhost:5150>. The seed builds 500 customers and about 3,000
conversations over 60 days, with planted patterns: false resolutions, AI
escapes to people, abandonment, and an AI agent that does worse on billing.
Every number on the dashboard drills down to the conversations behind it.

![One scored conversation: an AI agent tells a billing customer their payment is fixed, the customer says "Okay, thank you," and NRS counts it as Let down because they came back about the same problem 1.5 days later](docs/conversation.png)

_A false resolution, as NRS shows it: the agent said it was fixed, the customer
came back, so it counts as a failure. The transcript has personal details removed._

## Score with a real model

```bash
cp .env.example .env   # set ANTHROPIC_API_KEY and ANTHROPIC_MODEL
npm run seed           # synthetic data, no model calls
npm run pipeline -- --limit 50   # redact → score → link → aggregate → drivers
npm run eval -- --prompt scorer.v1   # accuracy vs. labeled data; fails below threshold
```

The model is always read from `ANTHROPIC_MODEL`. Scoring is cached, runs in
parallel with backoff, and records tokens and cost per run.

## Import your own conversations

Export your conversations to a CSV with these six columns (any order, extra
columns ignored). [`examples/conversations.example.csv`](examples/conversations.example.csv)
shows the format.

| Column           | What goes in it                                                                     |
| ---------------- | ----------------------------------------------------------------------------------- |
| `interaction_id` | A unique ID for the conversation                                                    |
| `customer_id`    | The same ID every time the same customer comes back; this is how returns are found  |
| `channel`        | `ai_agent`, `human`, or `hybrid` (started with AI, finished with a person)          |
| `started_at`     | Date and time with a zone, e.g. `2026-10-01T14:03:00Z` or `2026-10-01 10:03-04:00`  |
| `business_line`  | e.g. `billing` (normalized to snake_case, so `Tech Support` becomes `tech_support`) |
| `transcript`     | The whole conversation, one turn per line, starting `Customer:` or `Agent:`         |

```bash
export NRS_DB_PATH=data/mine.db   # keep real data apart from the demo
npm run pipeline -- ingest --file path/to/conversations.csv
npm run pipeline -- --limit 50    # redact → score → link → aggregate → drivers
npm run dev                       # the dashboard, on your data
```

- **Nothing is half-imported.** If any row is invalid, the import stops and
  lists each problem by line and column. Add `--skip-invalid` to import only
  the valid rows.
- **Re-running is safe.** Conversations already imported are skipped, so you
  can import a growing export again.
- **Your transcripts stay local.** They're stored in the SQLite file you
  choose. Redaction runs before anything is sent to the model, and the import
  logs counts and line numbers, never what a cell contains.
- **Real and demo data don't mix.** The import refuses a database that holds
  seed data, and `seed` refuses to wipe one that holds imported conversations.

### Pipeline

| Stage       | What it does                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| `ingest`    | Imports a CSV of conversations, validated row by row                                                    |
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
- **CSV import only, for now.** If your conversations live in Zendesk,
  Intercom or elsewhere, export to CSV, or open an issue describing your
  format so a direct import can be added.

## Development

```bash
npm test           # unit and component tests (Vitest)
npm run check      # types, lint, format, tests
npm run test:a11y  # real-browser WCAG 2.1 AA audit (Chromium)
npm run build:demo -w @nrs/dashboard    # the static live demo, in apps/dashboard/dist-demo
npm run preview:demo -w @nrs/dashboard  # serve it on :5152
```

The live demo is published to GitHub Pages from `main` by
`.github/workflows/demo.yml`. It uses the same API code as the server, run in
the browser over [sql.js](https://sql.js.org), with raw transcripts removed
from the download.

Layout: `packages/core` holds types, schemas and the pure score math.
`packages/pipeline` holds the CLI, the database and the stages.
`apps/dashboard` is the Vite + React dashboard with a Hono API. `evals/` holds
the scorer accuracy evals. See [CLAUDE.md](CLAUDE.md) for the full
conventions.

## License

[Apache-2.0](LICENSE)
