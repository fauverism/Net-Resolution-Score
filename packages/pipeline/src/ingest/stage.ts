import {
  CsvParseError,
  customerFirstSeen,
  formatImportError,
  parseCsv,
  validateImport,
} from '@nrs/core';
import type { Db } from '../db.ts';

export interface IngestOptions {
  /** Import the valid rows even if some rows are invalid. Default: import nothing. */
  skipInvalid?: boolean;
  /** Allow importing into a db that also holds synthetic seed data. Default: refuse. */
  allowMixed?: boolean;
}

export interface IngestSummary {
  /** Data rows in the file (header excluded). */
  read: number;
  imported: number;
  /** Valid rows whose interaction_id was already in the db (left unchanged). */
  alreadyPresent: number;
  invalid: number;
  customersAdded: number;
}

/** How many row errors to print before summarizing the rest. */
const MAX_ERRORS_SHOWN = 20;

/**
 * Imports interactions from CSV text (see README, "Import your own conversations").
 * Raw transcripts are stored as-is and must go through `redact` before `score`.
 * Logs counts, line numbers and column names only: never a cell value.
 */
export function runIngest(
  db: Db,
  csvText: string,
  options: IngestOptions,
  log: (msg: string) => void,
): IngestSummary {
  let records;
  try {
    records = parseCsv(csvText);
  } catch (e) {
    if (e instanceof CsvParseError) {
      throw new Error(`[ingest] line ${e.line}: ${e.message}. Nothing was imported.`, {
        cause: e,
      });
    }
    throw e;
  }
  const result = validateImport(records);
  const read = Math.max(records.length - 1, 0);
  if (result.ignoredColumns.length) {
    log(`[ingest] ignoring extra column(s): ${result.ignoredColumns.join(', ')}`);
  }

  const shown = result.errors.slice(0, MAX_ERRORS_SHOWN).map(formatImportError);
  for (const line of shown) log(`[ingest] ${line}`);
  if (result.errors.length > shown.length) {
    log(`[ingest] …and ${result.errors.length - shown.length} more error(s)`);
  }
  const badRows = new Set(result.errors.map((e) => e.line)).size;
  if (result.errors.length && (!options.skipInvalid || result.rows.length === 0)) {
    throw new Error(
      result.rows.length === 0
        ? '[ingest] no valid rows. Nothing was imported.'
        : `[ingest] ${badRows} invalid row(s). Nothing was imported. Fix them, or rerun with --skip-invalid to import the ${result.rows.length} valid row(s).`,
    );
  }

  const seeded = db
    .prepare("SELECT count(*) FROM interactions WHERE source = 'seed'")
    .pluck()
    .get() as number;
  if (seeded > 0 && !options.allowMixed) {
    throw new Error(
      `[ingest] this database holds ${seeded} synthetic seed interactions, and mixing them with real ones would distort every score. ` +
        'Import into a fresh database (e.g. NRS_DB_PATH=data/mine.db), or pass --allow-mixed if you really mean it.',
    );
  }

  const exists = db.prepare('SELECT 1 FROM interactions WHERE id = ?').pluck();
  const fresh = result.rows.filter((r) => !exists.get(r.interactionId));
  const firstSeen = customerFirstSeen(fresh);
  const customerExists = db.prepare('SELECT 1 FROM customers WHERE id = ?').pluck();
  const customersAdded = [...firstSeen.keys()].filter((id) => !customerExists.get(id)).length;

  const upsertCustomer = db.prepare(
    `INSERT INTO customers (id, created_at) VALUES (?, ?)
     ON CONFLICT (id) DO UPDATE SET created_at = min(created_at, excluded.created_at)`,
  );
  const insertInteraction = db.prepare(
    `INSERT INTO interactions (id, customer_id, channel, started_at, transcript, business_line, source)
     VALUES (?, ?, ?, ?, ?, ?, 'import')`,
  );
  db.transaction(() => {
    for (const [id, at] of firstSeen) upsertCustomer.run(id, at);
    for (const r of fresh) {
      insertInteraction.run(
        r.interactionId,
        r.customerId,
        r.channel,
        r.startedAt,
        r.transcript,
        r.businessLine,
      );
    }
  })();

  const summary: IngestSummary = {
    read,
    imported: fresh.length,
    alreadyPresent: result.rows.length - fresh.length,
    invalid: badRows,
    customersAdded,
  };
  log(
    `[ingest] ${summary.read} rows read: ${summary.imported} imported, ` +
      `${summary.alreadyPresent} already present, ${summary.invalid} invalid; ` +
      `${summary.customersAdded} new customers`,
  );
  if (result.withoutCustomerLines) {
    log(
      `[ingest] ${result.withoutCustomerLines} transcript(s) have no "Customer:" line; scores for them may be less reliable`,
    );
  }
  if (summary.imported) log('[ingest] next: redact runs before scoring (npm run pipeline)');
  return summary;
}
