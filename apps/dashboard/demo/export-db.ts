/**
 * Builds the hosted demo's database: seeds synthetic data with demo scores into a scratch
 * database, then writes a slim, read-only copy to demo/public/demo.db.
 *
 * The copy keeps only what the dashboard reads. Raw transcripts are blanked (the dashboard
 * serves the redacted ones, and the export fails if any is missing), and caches are dropped.
 * The seed's personal details are fake by design; this keeps even those out of the download.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, REPO_ROOT } from '@nrs/pipeline';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'public', 'demo.db');
const scratch = mkdtempSync(path.join(tmpdir(), 'nrs-demo-'));
const seedDb = path.join(scratch, 'seed.db');

try {
  execFileSync('npm', ['run', 'seed', '--silent', '--', '--demo-scores'], {
    cwd: REPO_ROOT,
    env: { ...process.env, NRS_DB_PATH: seedDb },
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  const db = openDb(seedDb);
  try {
    const missing = db
      .prepare(
        `SELECT count(*) FROM interactions i
         LEFT JOIN redacted_transcripts r ON r.interaction_id = i.id
         WHERE r.interaction_id IS NULL`,
      )
      .pluck()
      .get() as number;
    if (missing > 0) throw new Error(`${missing} interactions have no redacted transcript`);

    db.exec(`
      UPDATE interactions SET transcript = '';
      DELETE FROM score_cache;
      DELETE FROM link_cache;
      DELETE FROM llm_cache;
    `);
    mkdirSync(path.dirname(out), { recursive: true });
    rmSync(out, { force: true });
    db.prepare('VACUUM INTO ?').run(out);
  } finally {
    db.close();
  }
  const mb = (statSync(out).size / 1024 / 1024).toFixed(1);
  console.log(`[demo] wrote ${path.relative(REPO_ROOT, out)} (${mb} MB)`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
