import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_PROMPT_VERSION, loadConfig, migrate, openDb, type Db } from '@nrs/pipeline';
import initSqlJs from 'sql.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEMO_MODEL, writeDemoScores } from '../../../packages/pipeline/src/seed/demo.ts';
import {
  DEFAULT_GENERATE_OPTIONS,
  generate,
} from '../../../packages/pipeline/src/seed/generate.ts';
import { writeSeed } from '../../../packages/pipeline/src/seed/write.ts';
import { createApp } from '../server/app.ts';
import { demoSettings, sqlJsDb } from './sqljs-db.ts';

// The hosted demo runs the real API over sql.js. Every response must match the server's.
let native: Db;
let browser: Db;
const Q = 'from=2026-10-16&to=2026-11-14';

beforeAll(async () => {
  native = openDb(':memory:');
  migrate(native);
  const data = generate({ ...DEFAULT_GENERATE_OPTIONS, customers: 80, interactions: 400 });
  writeSeed(native, data, path.join(mkdtempSync(path.join(tmpdir(), 'nrs-demo-')), 'gt.json'));
  await writeDemoScores(native, data, loadConfig({}).returnWindow, () => {});
  const SQL = await initSqlJs();
  browser = sqlJsDb(new SQL.Database(native.serialize()));
});

describe('sql.js demo database', () => {
  it('picks the scored model and prompt from the data', () => {
    expect(demoSettings(browser)).toEqual({
      model: DEMO_MODEL,
      promptVersion: DEFAULT_PROMPT_VERSION,
    });
  });

  it('serves the same API responses as the server', async () => {
    const settings = demoSettings(browser);
    const server = createApp(() => native, settings);
    const demo = createApp(() => browser, settings);
    const id = (
      native.prepare('SELECT id FROM interactions ORDER BY started_at DESC LIMIT 1').get() as {
        id: string;
      }
    ).id;
    const urls = [
      '/api/meta',
      `/api/summary?${Q}`,
      `/api/summary?${Q}&line=billing`,
      `/api/drill?${Q}&metric=false_resolution`,
      `/api/drill?${Q}&metric=driver&driverRank=1`,
      `/api/drill?${Q}&channel=ai_agent&category=detractor`,
      `/api/interactions/${id}`,
      '/api/interactions/nope',
      '/api/summary?from=bad',
    ];
    for (const url of urls) {
      const [a, b] = await Promise.all([server.request(url), demo.request(url)]);
      expect({ url, status: b.status }).toEqual({ url, status: a.status });
      expect(await b.json()).toEqual(await a.json());
    }
  });

  it('refuses writes', () => {
    expect(() => browser.prepare('DELETE FROM scores')).toThrow(/read-only/);
  });
});
