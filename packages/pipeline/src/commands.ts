import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { requireModel, type Config } from './config.ts';
import { migrate, openDb } from './db.ts';
import { resolveFromRoot } from './paths.ts';
import { runIngest } from './ingest/stage.ts';
import { runRedaction } from './redact/index.ts';
import { defaultPeriod, runAggregate } from './aggregate/stage.ts';
import { runCalibrate } from './calibrate/stage.ts';
import { DEFAULT_CLUSTER_PROMPT_VERSION, DEFAULT_SUGGEST_PROMPT_VERSION } from './drivers/llm.ts';
import { runDrivers } from './drivers/stage.ts';
import { DEFAULT_LINKER_PROMPT_VERSION, runLinking } from './link/index.ts';
import { DEFAULT_PROMPT_VERSION, loadPrompt } from './score/prompt.ts';
import { anthropicScorerClient } from './score/scorer.ts';
import { runScoring } from './score/stage.ts';
import { writeDemoScores } from './seed/demo.ts';
import { DEFAULT_GENERATE_OPTIONS, generate, summarize, writeSeed } from './seed/index.ts';

export const GROUND_TRUTH_PATH = 'data/fixtures/ground-truth.json';

export interface CommandContext {
  config: Config;
  log: (msg: string) => void;
}

export type Command = (ctx: CommandContext, args?: string[]) => Promise<void>;

/**
 * Migrates the db and replaces its contents with reproducible synthetic data.
 * Hidden labels go to data/fixtures/ground-truth.json (never into the db).
 */
const seed: Command = async ({ config, log }, args = []) => {
  const d = DEFAULT_GENERATE_OPTIONS;
  const { values } = parseArgs({
    args,
    options: {
      seed: { type: 'string', default: String(d.seed) },
      customers: { type: 'string', default: String(d.customers) },
      interactions: { type: 'string', default: String(d.interactions) },
      days: { type: 'string', default: String(d.days) },
      end: { type: 'string', default: d.end.toISOString() },
      /** Also fill scores from the answer key (model "demo-answer-key") for a demo without an API key. */
      'demo-scores': { type: 'boolean', default: false },
    },
  });
  const int = (name: string, v: string) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n <= 0) throw new Error(`--${name} must be a positive integer`);
    return n;
  };
  const end = new Date(values.end);
  if (Number.isNaN(end.getTime())) throw new Error('--end must be an ISO date');

  const data = generate({
    ...d,
    seed: int('seed', values.seed),
    customers: int('customers', values.customers),
    interactions: int('interactions', values.interactions),
    days: int('days', values.days),
    end,
    returnWindowDays: config.returnWindowDays,
  });

  const db = openDb(config.dbPath);
  try {
    const applied = migrate(db);
    if (applied.length) log(`[seed] applied migrations: ${applied.join(', ')}`);
    writeSeed(db, data, resolveFromRoot(GROUND_TRUTH_PATH));
    if (values['demo-scores']) await writeDemoScores(db, data, config.returnWindow, log);
  } finally {
    db.close();
  }
  log(`[seed] db: ${config.dbPath}`);
  log(`[seed] ground truth: ${GROUND_TRUTH_PATH}`);
  log(summarize(data));
};

const withDb =
  (fn: (db: ReturnType<typeof openDb>, ctx: CommandContext) => void): Command =>
  async (ctx) => {
    const db = openDb(ctx.config.dbPath);
    try {
      migrate(db);
      fn(db, ctx);
    } finally {
      db.close();
    }
  };

/**
 * Imports conversations from a CSV file: `ingest --file conversations.csv`.
 * `--skip-invalid` imports the valid rows when some are invalid; `--allow-mixed` permits a db
 * that also holds seed data. Without --file (e.g. inside `all`) it keeps the db as it is.
 */
const ingest: Command = async ({ config, log }, args = []) => {
  const { values } = parseArgs({
    args,
    options: {
      file: { type: 'string' },
      'skip-invalid': { type: 'boolean', default: false },
      'allow-mixed': { type: 'boolean', default: false },
    },
    strict: false,
  });
  if (typeof values.file !== 'string') {
    log('[ingest] no --file given; using the interactions already in the db');
    return;
  }
  // npm runs workspace scripts from the package folder; resolve from where the user typed it.
  const file = path.resolve(process.env.INIT_CWD ?? process.cwd(), values.file);
  const text = readFileSync(file, 'utf8');
  const db = openDb(config.dbPath);
  try {
    migrate(db);
    runIngest(
      db,
      text,
      { skipInvalid: values['skip-invalid'] === true, allowMixed: values['allow-mixed'] === true },
      log,
    );
  } finally {
    db.close();
  }
};

/** Must run before score: score only ever sees redacted transcripts. */
const redactStage = withDb((db, { log }) => {
  runRedaction(db, log);
});

/**
 * Scores redacted transcripts with the Anthropic API. `--limit N` caps how many
 * unscored interactions this run sends (cheap test runs).
 */
function parseLimit(args: string[]): number | undefined {
  const { values } = parseArgs({ args, options: { limit: { type: 'string' } }, strict: false });
  if (typeof values.limit !== 'string') return undefined;
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 0)
    throw new Error('--limit must be a non-negative integer');
  return limit;
}

const score: Command = async ({ config, log }, args = []) => {
  const limit = parseLimit(args);
  const model = requireModel(config); // fail fast before touching anything
  const db = openDb(config.dbPath);
  try {
    migrate(db);
    // Our own backoff handles 429/529, so turn off the SDK's built-in retries.
    const client = anthropicScorerClient(new Anthropic({ maxRetries: 0 }));
    await runScoring(
      db,
      client,
      {
        model,
        prompt: loadPrompt(),
        effort: config.scoringEffort,
        concurrency: config.scoringConcurrency,
        limit,
      },
      log,
    );
  } finally {
    db.close();
  }
};

/**
 * Finds false resolutions: deterministic (A, B) candidates within the return window,
 * confirmed by the LLM. `--limit N` caps how many new pairs this run judges.
 */
const link: Command = async ({ config, log }, args = []) => {
  const limit = parseLimit(args);
  const model = requireModel(config);
  const db = openDb(config.dbPath);
  try {
    migrate(db);
    await runLinking(
      db,
      anthropicScorerClient(new Anthropic({ maxRetries: 0 })),
      {
        model,
        prompt: loadPrompt(DEFAULT_LINKER_PROMPT_VERSION),
        effort: config.scoringEffort,
        concurrency: config.scoringConcurrency,
        limit,
        window: config.returnWindow,
        scorer: { model, promptVersion: DEFAULT_PROMPT_VERSION },
      },
      log,
    );
  } finally {
    db.close();
  }
};

/**
 * Builds the PeriodReport for --from/--to (inclusive YYYY-MM-DD, UTC) and saves it to
 * `runs`. Without dates: the 30 days ending on the latest interaction.
 */
const aggregate: Command = async ({ config, log }, args = []) => {
  const model = requireModel(config);
  const db = openDb(config.dbPath);
  try {
    migrate(db);
    const { from, to } = resolvePeriod(args, db);
    runAggregate(db, { from, to, model, promptVersion: DEFAULT_PROMPT_VERSION }, log);
  } finally {
    db.close();
  }
};

/** --from/--to (inclusive YYYY-MM-DD, UTC), or the 30 days ending on the latest interaction. */
function resolvePeriod(
  args: string[],
  db: ReturnType<typeof openDb>,
): { from: string; to: string } {
  const { values } = parseArgs({
    args,
    options: { from: { type: 'string' }, to: { type: 'string' } },
    strict: false,
  });
  const from = typeof values.from === 'string' ? values.from : undefined;
  const to = typeof values.to === 'string' ? values.to : undefined;
  if (from && to) return { from, to };
  if (from || to) throw new Error('Pass both --from and --to (YYYY-MM-DD), or neither.');
  return defaultPeriod(db);
}

/**
 * Clusters the period's detractors by goal, ranks clusters by volume × severity, and
 * adds AI-suggested fixes and owners for the top 3. Same --from/--to as aggregate.
 */
const drivers: Command = async ({ config, log }, args = []) => {
  const model = requireModel(config);
  const db = openDb(config.dbPath);
  try {
    migrate(db);
    const { from, to } = resolvePeriod(args, db);
    await runDrivers(
      db,
      anthropicScorerClient(new Anthropic({ maxRetries: 0 })),
      {
        from,
        to,
        model,
        effort: config.scoringEffort,
        scorerPromptVersion: DEFAULT_PROMPT_VERSION,
        clusterPrompt: loadPrompt(DEFAULT_CLUSTER_PROMPT_VERSION),
        suggestPrompt: loadPrompt(DEFAULT_SUGGEST_PROMPT_VERSION),
      },
      log,
    );
  } finally {
    db.close();
  }
};

/** Is the scorer trustworthy enough to act on? Reads the latest eval result; no LLM calls. */
const calibrate: Command = async ({ config, log }) => {
  const model = requireModel(config);
  const db = openDb(config.dbPath);
  try {
    migrate(db);
    runCalibrate(
      db,
      {
        model,
        promptVersion: DEFAULT_PROMPT_VERSION,
        evalConfigPath: resolveFromRoot('evals/config.json'),
      },
      log,
    );
  } finally {
    db.close();
  }
};

/** Pipeline order for `all`. Seed is separate: it's a setup step, not a pipeline stage. */
export const PIPELINE_STAGES = [
  'ingest',
  'redact',
  'score',
  'link',
  'aggregate',
  'drivers',
  'calibrate',
] as const;

export const COMMANDS = {
  seed,
  ingest,
  redact: redactStage,
  score,
  link,
  aggregate,
  drivers,
  calibrate,
  // Flags go to ingest, score, link, aggregate and drivers, e.g. `npm run pipeline -- --limit 20`.
  all: async (ctx, args = []) => {
    for (const stage of PIPELINE_STAGES) {
      await COMMANDS[stage](
        ctx,
        ['ingest', 'score', 'link', 'aggregate', 'drivers'].includes(stage) ? args : [],
      );
    }
  },
} satisfies Record<string, Command>;

export type CommandName = keyof typeof COMMANDS;

export function isCommandName(name: string): name is CommandName {
  return Object.hasOwn(COMMANDS, name);
}
