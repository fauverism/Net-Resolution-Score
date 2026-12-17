import { z } from 'zod';
import { ChannelSchema, type Channel } from './schemas.ts';

/** One parsed CSV record and the 1-based line it starts on (for error messages). */
export interface CsvRecord {
  line: number;
  fields: string[];
}

/** Thrown for CSV that can't be parsed at all (e.g. an unclosed quote). */
export class CsvParseError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
    this.name = 'CsvParseError';
  }
}

/**
 * RFC 4180 CSV: comma-separated, fields optionally wrapped in double quotes, `""` is a literal
 * quote, and quoted fields may hold commas and line breaks. Accepts LF or CRLF and a leading
 * UTF-8 BOM. Blank lines are skipped. Pure: no I/O.
 */
export function parseCsv(text: string): CsvRecord[] {
  const src = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = '';
  let quoted = false; // inside a quoted field
  let fieldWasQuoted = false;
  let line = 1;
  let recordLine = 1;
  let quoteLine = 1;

  const endField = () => {
    fields.push(field);
    field = '';
    fieldWasQuoted = false;
  };
  const endRecord = () => {
    endField();
    const blank = fields.length === 1 && fields[0] === '';
    if (!blank) records.push({ line: recordLine, fields });
    fields = [];
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      if (field !== '' || fieldWasQuoted) {
        throw new CsvParseError(
          'a quote may only start a field; wrap the field in quotes and double any quotes inside it',
          line,
        );
      }
      quoted = true;
      fieldWasQuoted = true;
      quoteLine = line;
    } else if (ch === ',') {
      endField();
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRecord();
      line++;
      recordLine = line;
    } else {
      if (fieldWasQuoted) {
        throw new CsvParseError('unexpected text after a closing quote', line);
      }
      field += ch;
    }
  }
  if (quoted) throw new CsvParseError('a quoted field is never closed', quoteLine);
  if (field !== '' || fields.length > 0 || fieldWasQuoted) endRecord();
  return records;
}

/** Required CSV columns, in the order the docs list them. Extra columns are ignored. */
export const IMPORT_COLUMNS = [
  'interaction_id',
  'customer_id',
  'channel',
  'started_at',
  'business_line',
  'transcript',
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

/** A validated, normalized interaction ready to store. Its transcript is still raw (unredacted). */
export interface ImportRow {
  line: number;
  interactionId: string;
  customerId: string;
  channel: Channel;
  /** ISO-8601 UTC, e.g. 2026-10-01T14:03:00.000Z */
  startedAt: string;
  businessLine: string;
  transcript: string;
}

/**
 * Where a row is wrong, never what it held: messages must not echo cell values, because a
 * cell can carry personal details.
 */
export interface ImportError {
  line: number;
  column?: ImportColumn;
  message: string;
}

export interface ImportValidation {
  rows: ImportRow[];
  errors: ImportError[];
  /** Header names present in the file but not used. */
  ignoredColumns: string[];
  /** Valid rows whose transcript has no "Customer:" line (scores may be less reliable). */
  withoutCustomerLines: number;
}

const ID = z.string().trim().min(1).max(200);
/** A timestamp with a time and an explicit zone (Z or ±hh:mm): naive local times are ambiguous. */
const TIMESTAMP_WITH_ZONE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i;

/** "Tech Support" / "tech-support" → "tech_support", so per-line settings match. */
export function normalizeBusinessLine(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

/** Returns the UTC ISO string, or undefined if the value isn't a zoned timestamp. */
export function normalizeTimestamp(raw: string): string | undefined {
  const value = raw.trim();
  if (!TIMESTAMP_WITH_ZONE.test(value)) return undefined;
  const ms = Date.parse(value.replace(' ', 'T'));
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

const ImportRowSchema = z.object({
  interactionId: ID,
  customerId: ID,
  channel: z.string().trim().toLowerCase().pipe(ChannelSchema),
  startedAt: z.string().transform((v, ctx) => {
    const iso = normalizeTimestamp(v);
    if (!iso) {
      ctx.addIssue({ code: 'custom', message: 'invalid timestamp' });
      return z.NEVER;
    }
    return iso;
  }),
  businessLine: z.string().transform(normalizeBusinessLine).pipe(z.string().min(1).max(64)),
  transcript: z
    .string()
    .transform((t) => t.replace(/\r\n?/g, '\n').trim())
    .pipe(z.string().min(1).max(200_000)),
});

const FIELD_COLUMN: Record<keyof z.input<typeof ImportRowSchema>, ImportColumn> = {
  interactionId: 'interaction_id',
  customerId: 'customer_id',
  channel: 'channel',
  startedAt: 'started_at',
  businessLine: 'business_line',
  transcript: 'transcript',
};

/** Fixed, value-free explanations of what each column needs. */
const COLUMN_HELP: Record<ImportColumn, string> = {
  interaction_id: 'required, at most 200 characters',
  customer_id: 'required, at most 200 characters',
  channel: 'must be one of ai_agent, human, hybrid',
  started_at: 'must be a date and time with a zone, e.g. 2026-10-01T14:03:00Z',
  business_line: 'required: letters, digits, spaces, hyphens or underscores, at most 64 characters',
  transcript: 'required, at most 200,000 characters',
};

/**
 * Checks a parsed CSV (header first) against the import format. Pure: never throws for bad
 * rows, and error messages never contain cell values.
 */
export function validateImport(records: CsvRecord[]): ImportValidation {
  const empty: ImportValidation = {
    rows: [],
    errors: [],
    ignoredColumns: [],
    withoutCustomerLines: 0,
  };
  const header = records[0];
  if (!header) return { ...empty, errors: [{ line: 1, message: 'the file is empty' }] };

  const names = header.fields.map((h) => h.trim().toLowerCase());
  const index = new Map<string, number>();
  names.forEach((n, i) => {
    if (!index.has(n)) index.set(n, i);
  });
  const missing = IMPORT_COLUMNS.filter((c) => !index.has(c));
  if (missing.length) {
    return {
      ...empty,
      errors: [{ line: header.line, message: `missing required column(s): ${missing.join(', ')}` }],
    };
  }
  const dupes = IMPORT_COLUMNS.filter((c) => names.filter((n) => n === c).length > 1);
  if (dupes.length) {
    return {
      ...empty,
      errors: [
        { line: header.line, message: `column(s) appear more than once: ${dupes.join(', ')}` },
      ],
    };
  }
  const known = new Set<string>(IMPORT_COLUMNS);
  const ignoredColumns = names.filter((n) => n !== '' && !known.has(n));

  const rows: ImportRow[] = [];
  const errors: ImportError[] = [];
  const firstLineById = new Map<string, number>();
  let withoutCustomerLines = 0;

  for (const record of records.slice(1)) {
    if (record.fields.length !== header.fields.length) {
      errors.push({
        line: record.line,
        message: `has ${record.fields.length} fields, but the header has ${header.fields.length}`,
      });
      continue;
    }
    const cell = (c: ImportColumn) => record.fields[index.get(c)!];
    const parsed = ImportRowSchema.safeParse({
      interactionId: cell('interaction_id'),
      customerId: cell('customer_id'),
      channel: cell('channel'),
      startedAt: cell('started_at'),
      businessLine: cell('business_line'),
      transcript: cell('transcript'),
    });
    if (!parsed.success) {
      const columns = new Set(
        parsed.error.issues.map((i) => FIELD_COLUMN[i.path[0] as keyof typeof FIELD_COLUMN]),
      );
      for (const column of IMPORT_COLUMNS) {
        if (columns.has(column)) {
          errors.push({ line: record.line, column, message: COLUMN_HELP[column] });
        }
      }
      continue;
    }
    const row = { line: record.line, ...parsed.data };
    const seen = firstLineById.get(row.interactionId);
    if (seen !== undefined) {
      errors.push({
        line: record.line,
        column: 'interaction_id',
        message: `repeats the interaction_id from line ${seen}`,
      });
      continue;
    }
    firstLineById.set(row.interactionId, record.line);
    if (!/^customer:/im.test(row.transcript)) withoutCustomerLines++;
    rows.push(row);
  }
  return { rows, errors, ignoredColumns, withoutCustomerLines };
}

/** "line 14, channel: must be one of …" — safe to log (no cell values). */
export function formatImportError(e: ImportError): string {
  return `line ${e.line}${e.column ? `, ${e.column}` : ''}: ${e.message}`;
}

/** Each customer's first-seen time: the earliest started_at among their imported rows. */
export function customerFirstSeen(rows: readonly ImportRow[]): Map<string, string> {
  const first = new Map<string, string>();
  for (const r of rows) {
    const prev = first.get(r.customerId);
    if (prev === undefined || r.startedAt < prev) first.set(r.customerId, r.startedAt);
  }
  return first;
}
