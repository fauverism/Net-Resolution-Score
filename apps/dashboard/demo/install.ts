import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { createApp } from '../server/app.ts';
import { demoSettings, sqlJsDb } from './sqljs-db.ts';

/**
 * Hosted demo: answers the dashboard's `/api/*` requests in the browser, with the same Hono
 * app and data code as the real server, over a read-only copy of the seeded demo database.
 * Nothing leaves the page. Requests made while the database downloads wait for it.
 */
export function installDemoApi(dbUrl: string): void {
  const ready = (async () => {
    const [SQL, bytes] = await Promise.all([
      initSqlJs({ locateFile: () => wasmUrl }),
      fetch(dbUrl).then((res) => {
        if (!res.ok) throw new Error(`The demo data could not be loaded (${res.status}).`);
        return res.arrayBuffer();
      }),
    ]);
    const db = sqlJsDb(new SQL.Database(new Uint8Array(bytes)));
    return createApp(() => db, demoSettings(db));
  })();

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith('/api/')) return realFetch(input, init);
    const app = await ready;
    return app.request(url, init);
  };
}
