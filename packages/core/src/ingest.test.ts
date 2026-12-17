import { describe, expect, it } from 'vitest';
import {
  CsvParseError,
  customerFirstSeen,
  formatImportError,
  normalizeBusinessLine,
  normalizeTimestamp,
  parseCsv,
  validateImport,
} from './ingest.ts';

const HEADER = 'interaction_id,customer_id,channel,started_at,business_line,transcript';

function csv(...rows: string[]): string {
  return [HEADER, ...rows].join('\n');
}

describe('parseCsv', () => {
  it('parses plain fields and records their starting lines', () => {
    expect(parseCsv('a,b\nc,d\n')).toEqual([
      { line: 1, fields: ['a', 'b'] },
      { line: 2, fields: ['c', 'd'] },
    ]);
  });

  it('handles quoted commas, doubled quotes and line breaks inside quotes', () => {
    const records = parseCsv('id,text\n1,"Customer: hi, there\nAgent: say ""ok"""\n2,x');
    expect(records[1]).toEqual({ line: 2, fields: ['1', 'Customer: hi, there\nAgent: say "ok"'] });
    expect(records[2]).toEqual({ line: 4, fields: ['2', 'x'] });
  });

  it('accepts CRLF, a BOM, empty fields and a missing final newline', () => {
    expect(parseCsv('\uFEFFa,b\r\n,"" \r\n'.replace(' ', ''))).toEqual([
      { line: 1, fields: ['a', 'b'] },
      { line: 2, fields: ['', ''] },
    ]);
    expect(parseCsv('a,b')).toEqual([{ line: 1, fields: ['a', 'b'] }]);
  });

  it('skips blank lines', () => {
    expect(parseCsv('a\n\n\nb\n').map((r) => r.fields)).toEqual([['a'], ['b']]);
  });

  it('rejects an unclosed quote, naming the line it opened on', () => {
    expect(() => parseCsv('a,b\n1,"never closed\nmore')).toThrow(CsvParseError);
    try {
      parseCsv('a,b\n1,"never closed\nmore');
    } catch (e) {
      expect((e as CsvParseError).line).toBe(2);
    }
  });

  it('rejects stray quotes and text after a closing quote', () => {
    expect(() => parseCsv('a,b"c')).toThrow(/quote may only start a field/);
    expect(() => parseCsv('"a"b,c')).toThrow(/after a closing quote/);
  });
});

describe('normalizers', () => {
  it('normalizes business lines to snake_case', () => {
    expect(normalizeBusinessLine(' Tech Support ')).toBe('tech_support');
    expect(normalizeBusinessLine('account-changes')).toBe('account_changes');
    expect(normalizeBusinessLine('Billing & Payments')).toBe('billing_payments');
    expect(normalizeBusinessLine('!!!')).toBe('');
  });

  it('accepts zoned timestamps and converts them to UTC', () => {
    expect(normalizeTimestamp('2026-10-01T14:03:00Z')).toBe('2026-10-01T14:03:00.000Z');
    expect(normalizeTimestamp('2026-10-01 10:03-04:00')).toBe('2026-10-01T14:03:00.000Z');
    expect(normalizeTimestamp('2026-10-01T10:03:00.5+0530')).toBe('2026-10-01T04:33:00.500Z');
  });

  it('rejects timestamps without a zone or time, and impossible dates', () => {
    expect(normalizeTimestamp('2026-10-01T14:03:00')).toBeUndefined();
    expect(normalizeTimestamp('2026-10-01')).toBeUndefined();
    expect(normalizeTimestamp('10/01/2026 2:03 PM')).toBeUndefined();
    expect(normalizeTimestamp('2026-13-45T25:00:00Z')).toBeUndefined();
  });
});

describe('validateImport', () => {
  const good = 'i1,c1,AI_Agent,2026-10-01T14:03:00Z,Billing,"Customer: my bill\nAgent: fixed"';

  it('normalizes a valid row', () => {
    const v = validateImport(parseCsv(csv(good)));
    expect(v.errors).toEqual([]);
    expect(v.rows).toEqual([
      {
        line: 2,
        interactionId: 'i1',
        customerId: 'c1',
        channel: 'ai_agent',
        startedAt: '2026-10-01T14:03:00.000Z',
        businessLine: 'billing',
        transcript: 'Customer: my bill\nAgent: fixed',
      },
    ]);
  });

  it('accepts columns in any order and case, and lists the ignored ones', () => {
    const v = validateImport(
      parseCsv(
        'Transcript,Business_Line,Started_At,Channel,Customer_ID,Interaction_ID,agent_name\n' +
          '"Customer: hi",billing,2026-10-01T14:03:00Z,human,c1,i1,Sam',
      ),
    );
    expect(v.errors).toEqual([]);
    expect(v.rows[0]).toMatchObject({ interactionId: 'i1', channel: 'human' });
    expect(v.ignoredColumns).toEqual(['agent_name']);
  });

  it('reports missing and duplicated columns without reading rows', () => {
    expect(validateImport(parseCsv('interaction_id,channel\ni1,human')).errors[0]!.message).toBe(
      'missing required column(s): customer_id, started_at, business_line, transcript',
    );
    expect(validateImport(parseCsv(`${HEADER},channel\n`)).errors[0]!.message).toMatch(
      /more than once: channel/,
    );
    expect(validateImport([]).errors[0]!.message).toBe('the file is empty');
  });

  it('reports each bad field by line and column, never echoing the value', () => {
    const secret = 'jane.doe@example.com';
    const v = validateImport(parseCsv(csv(`,c1,${secret},yesterday,  ,"   "`)));
    expect(v.rows).toEqual([]);
    expect(v.errors.map((e) => e.column)).toEqual([
      'interaction_id',
      'channel',
      'started_at',
      'business_line',
      'transcript',
    ]);
    expect(v.errors.every((e) => e.line === 2)).toBe(true);
    expect(v.errors.map(formatImportError).join('\n')).not.toContain(secret);
  });

  it('flags rows with the wrong number of fields', () => {
    const v = validateImport(parseCsv(csv('i1,c1,human')));
    expect(v.errors).toEqual([{ line: 2, message: 'has 3 fields, but the header has 6' }]);
  });

  it('rejects a repeated interaction_id, keeping the first', () => {
    const v = validateImport(parseCsv(csv(good, good.replace('c1', 'c2'))));
    expect(v.rows.map((r) => r.customerId)).toEqual(['c1']);
    expect(formatImportError(v.errors[0]!)).toBe(
      'line 4, interaction_id: repeats the interaction_id from line 2',
    );
  });

  it('counts transcripts with no Customer: line', () => {
    const v = validateImport(
      parseCsv(csv(good, 'i2,c1,human,2026-10-02T09:00:00Z,billing,"Agent: only the agent spoke"')),
    );
    expect(v.rows).toHaveLength(2);
    expect(v.withoutCustomerLines).toBe(1);
  });

  it('keeps valid rows when others fail', () => {
    const v = validateImport(parseCsv(csv(good, 'i2,c1,robot,2026-10-02T09:00:00Z,billing,"x"')));
    expect(v.rows.map((r) => r.interactionId)).toEqual(['i1']);
    expect(formatImportError(v.errors[0]!)).toBe(
      'line 4, channel: must be one of ai_agent, human, hybrid',
    );
  });
});

describe('customerFirstSeen', () => {
  it('uses each customer’s earliest interaction', () => {
    const v = validateImport(
      parseCsv(
        csv(
          'i1,c1,human,2026-10-05T00:00:00Z,billing,"Customer: a"',
          'i2,c1,human,2026-10-01T00:00:00Z,billing,"Customer: b"',
          'i3,c2,human,2026-10-03T00:00:00Z,billing,"Customer: c"',
        ),
      ),
    );
    expect(Object.fromEntries(customerFirstSeen(v.rows))).toEqual({
      c1: '2026-10-01T00:00:00.000Z',
      c2: '2026-10-03T00:00:00.000Z',
    });
  });
});
