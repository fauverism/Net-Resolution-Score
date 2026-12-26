import type { Db } from '@nrs/pipeline';
import type { Database, SqlValue } from 'sql.js';

/**
 * The slice of better-sqlite3's API that the dashboard API uses (`prepare` → `all` / `get`,
 * optionally `pluck`), implemented over sql.js so the same server code runs in a browser.
 * Read-only: anything else throws, so a missed method fails loudly instead of misbehaving.
 */
class Statement {
  constructor(
    private readonly db: Database,
    private readonly sql: string,
    private readonly plucked = false,
  ) {}

  pluck(toggle = true): Statement {
    return new Statement(this.db, this.sql, toggle);
  }

  all(...params: SqlValue[]): unknown[] {
    const stmt = this.db.prepare(this.sql);
    try {
      stmt.bind(params);
      const out: unknown[] = [];
      while (stmt.step()) out.push(this.plucked ? stmt.get()[0] : stmt.getAsObject());
      return out;
    } finally {
      stmt.free();
    }
  }

  get(...params: SqlValue[]): unknown {
    return this.all(...params)[0];
  }
}

/**
 * The model and prompt version whose scores the demo shows: whichever has the most scores in
 * the database, so no model name is written into the code.
 */
export function demoSettings(db: Db): { model: string; promptVersion: string } {
  const row = db
    .prepare(
      `SELECT model, prompt_version FROM scores
       GROUP BY model, prompt_version ORDER BY count(*) DESC LIMIT 1`,
    )
    .get() as { model: string; prompt_version: string } | undefined;
  if (!row) throw new Error('The demo database has no scores.');
  return { model: row.model, promptVersion: row.prompt_version };
}

export function sqlJsDb(db: Database): Db {
  const adapter = {
    prepare: (sql: string) => {
      if (!/^\s*(SELECT|WITH)\b/i.test(sql)) {
        throw new Error('The demo database is read-only.');
      }
      return new Statement(db, sql);
    },
  };
  return adapter as unknown as Db;
}
