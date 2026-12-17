import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { migrate, openDb } from '../db.ts';
import { runRedaction } from '../redact/index.ts';
import { DEFAULT_GENERATE_OPTIONS, generate } from '../seed/generate.ts';
import { writeSeed } from '../seed/write.ts';
import { runIngest } from './stage.ts';

const HEADER = 'interaction_id,customer_id,channel,started_at,business_line,transcript';
const EMAIL = 'pat.quinn@example.com';
const PHONE = '(415) 555-0134';

const ROWS = [
  `t1,cust_a,ai_agent,2026-10-01T14:00:00Z,Billing,"Customer: I was charged twice. Email me at ${EMAIL}\nAgent: Refunded, you'll see it in 3 days.\nCustomer: ok thanks"`,
  `t2,cust_a,human,2026-10-04T09:30:00-04:00,billing,"Customer: Still charged twice, call ${PHONE}\nAgent: Sorry, refund done now."`,
  `t3,cust_b,hybrid,2026-10-02T08:00:00Z,Tech Support,"Customer: Router keeps dropping\nAgent: Rebooted it remotely, works now?\nCustomer: yes"`,
] as const;

function emptyDb() {
  const db = openDb(':memory:');
  migrate(db);
  return db;
}

function collect() {
  const logs: string[] = [];
  return { logs, log: (m: string) => logs.push(m) };
}

const csv = (...rows: string[]) => [HEADER, ...rows].join('\n');

describe('runIngest', () => {
  it('imports valid rows as normalized, source-tagged interactions', () => {
    const db = emptyDb();
    const { log } = collect();
    const summary = runIngest(db, csv(...ROWS), {}, log);
    expect(summary).toEqual({
      read: 3,
      imported: 3,
      alreadyPresent: 0,
      invalid: 0,
      customersAdded: 2,
    });

    const rows = db
      .prepare(
        'SELECT id, customer_id, channel, started_at, business_line, source FROM interactions ORDER BY id',
      )
      .all();
    expect(rows).toEqual([
      {
        id: 't1',
        customer_id: 'cust_a',
        channel: 'ai_agent',
        started_at: '2026-10-01T14:00:00.000Z',
        business_line: 'billing',
        source: 'import',
      },
      {
        id: 't2',
        customer_id: 'cust_a',
        channel: 'human',
        started_at: '2026-10-04T13:30:00.000Z',
        business_line: 'billing',
        source: 'import',
      },
      {
        id: 't3',
        customer_id: 'cust_b',
        channel: 'hybrid',
        started_at: '2026-10-02T08:00:00.000Z',
        business_line: 'tech_support',
        source: 'import',
      },
    ]);
    expect(db.prepare("SELECT created_at FROM customers WHERE id = 'cust_a'").pluck().get()).toBe(
      '2026-10-01T14:00:00.000Z',
    );
  });

  it('never logs transcript text or personal details', () => {
    const db = emptyDb();
    const { logs, log } = collect();
    runIngest(
      db,
      csv(...ROWS, `t4,cust_c,${EMAIL},soon,billing,"Customer: ${PHONE}"`),
      { skipInvalid: true },
      log,
    );
    const logged = logs.join('\n');
    expect(logged).toContain('line 10, channel');
    for (const secret of [EMAIL, PHONE, 'charged twice', 'Router']) {
      expect(logged).not.toContain(secret);
    }
  });

  it('is safe to re-run: existing interactions are left unchanged', () => {
    const db = emptyDb();
    runIngest(db, csv(...ROWS), {}, () => {});
    const edited = ROWS[0].replace('charged twice', 'charged three times');
    const again = runIngest(db, csv(edited, ROWS[1]), {}, () => {});
    expect(again).toMatchObject({ imported: 0, alreadyPresent: 2, customersAdded: 0 });
    expect(
      db.prepare("SELECT transcript FROM interactions WHERE id = 't1'").pluck().get(),
    ).toContain('charged twice');
  });

  it('moves a customer’s first-seen date earlier when older rows arrive later', () => {
    const db = emptyDb();
    runIngest(db, csv(ROWS[1]), {}, () => {});
    runIngest(db, csv(ROWS[0]), {}, () => {});
    expect(db.prepare("SELECT created_at FROM customers WHERE id = 'cust_a'").pluck().get()).toBe(
      '2026-10-01T14:00:00.000Z',
    );
  });

  it('imports nothing when any row is invalid, unless told to skip them', () => {
    const db = emptyDb();
    const bad = 't9,cust_z,robot,2026-10-01T00:00:00Z,billing,"Customer: hi"';
    expect(() => runIngest(db, csv(ROWS[0], bad), {}, () => {})).toThrow(
      /1 invalid row\(s\). Nothing was imported.*--skip-invalid.*1 valid row/,
    );
    expect(db.prepare('SELECT count(*) FROM interactions').pluck().get()).toBe(0);

    const summary = runIngest(db, csv(ROWS[0], bad), { skipInvalid: true }, () => {});
    expect(summary).toMatchObject({ read: 2, imported: 1, invalid: 1 });
  });

  it('fails clearly when no row is valid or the CSV is malformed', () => {
    const db = emptyDb();
    expect(() => runIngest(db, 'interaction_id\nx', { skipInvalid: true }, () => {})).toThrow(
      /no valid rows/,
    );
    expect(() =>
      runIngest(db, csv('t1,c,human,2026-10-01T00:00:00Z,billing,"open'), {}, () => {}),
    ).toThrow(/line 2: a quoted field is never closed\. Nothing was imported/);
  });

  it('refuses to mix real conversations into a seeded database', () => {
    const db = emptyDb();
    const data = generate({ ...DEFAULT_GENERATE_OPTIONS, customers: 10, interactions: 30 });
    writeSeed(db, data, path.join(mkdtempSync(path.join(tmpdir(), 'nrs-')), 'gt.json'));
    expect(() => runIngest(db, csv(...ROWS), {}, () => {})).toThrow(
      /30 synthetic seed interactions/,
    );
    expect(runIngest(db, csv(...ROWS), { allowMixed: true }, () => {}).imported).toBe(3);
  });

  it('feeds the redact stage, which strips the personal details', () => {
    const db = emptyDb();
    runIngest(db, csv(...ROWS), {}, () => {});
    const { logs, log } = collect();
    expect(runRedaction(db, log).redacted).toBe(3);
    const redacted = db
      .prepare('SELECT transcript FROM redacted_transcripts')
      .pluck()
      .all()
      .join('\n');
    expect(redacted).toContain('[EMAIL]');
    expect(redacted).toContain('[PHONE]');
    expect(redacted).not.toContain(EMAIL);
    expect(logs.join('\n')).not.toContain(EMAIL);
  });

  it('counts transcripts that have no Customer: line', () => {
    const db = emptyDb();
    const { logs, log } = collect();
    runIngest(db, csv('t1,c1,human,2026-10-01T00:00:00Z,billing,"Agent: hello?"'), {}, log);
    expect(logs.join('\n')).toMatch(/1 transcript\(s\) have no "Customer:" line/);
  });
});

describe('writeSeed', () => {
  it('refuses to wipe a database that holds imported conversations', () => {
    const db = emptyDb();
    runIngest(db, csv(...ROWS), {}, () => {});
    const data = generate({ ...DEFAULT_GENERATE_OPTIONS, customers: 10, interactions: 30 });
    expect(() =>
      writeSeed(db, data, path.join(mkdtempSync(path.join(tmpdir(), 'nrs-')), 'gt.json')),
    ).toThrow(/holds 3 imported interactions/);
    expect(db.prepare('SELECT count(*) FROM interactions').pluck().get()).toBe(3);
  });
});
