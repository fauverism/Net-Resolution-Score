/**
 * Real-browser accessibility and smoke check (npm run test:a11y).
 *
 * Builds a throwaway demo database, starts the real API and Vite dev server on free ports,
 * and drives Chromium through the dashboard:
 * - axe-core WCAG 2.1 A/AA, including color contrast (which jsdom can't check), at desktop
 *   and tablet widths, light and dark themes, plus the table view, a drill-down and a detail
 *   page;
 * - no horizontal scrolling at tablet width, no console errors;
 * - the keyboard journey: skip link → main content → a number → its drill-down → a
 *   conversation, with focus moved to the content on each navigation;
 * - no raw personal details on the conversation page.
 *
 * Exits 1 on any failure. No network calls, no API key.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { DEFAULT_PROMPT_VERSION, loadConfig, migrate, openDb } from '@nrs/pipeline';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer } from 'vite';
import { DEMO_MODEL, writeDemoScores } from '../../../packages/pipeline/src/seed/demo.ts';
import { generate } from '../../../packages/pipeline/src/seed/generate.ts';
import { writeSeed } from '../../../packages/pipeline/src/seed/write.ts';
import { createApp } from '../server/app.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const axeSource = readFileSync(
  createRequire(import.meta.url).resolve('axe-core/axe.min.js'),
  'utf8',
);

const failures: string[] = [];
const passes: string[] = [];
function check(name: string, ok: boolean, detail = '') {
  (ok ? passes : failures).push(ok ? name : `${name}${detail ? `: ${detail}` : ''}`);
}

async function axe(page: Page): Promise<string[]> {
  await page.addScriptTag({ content: axeSource });
  return page.evaluate(async () => {
    const w = window as unknown as {
      axe: {
        run: (
          n: Document,
          o: object,
        ) => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }>;
      };
    };
    const r = await w.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
    return r.violations.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0]?.target.join(' ')}`);
  });
}

const focusedId = (page: Page) => page.evaluate(() => document.activeElement?.id ?? '');

async function main() {
  // 1. Demo data in a temporary database.
  const dir = mkdtempSync(path.join(tmpdir(), 'nrs-a11y-'));
  const db = openDb(path.join(dir, 'nrs.db'));
  migrate(db);
  const data = generate();
  writeSeed(db, data, path.join(dir, 'ground-truth.json'));
  await writeDemoScores(db, data, loadConfig({}).returnWindow, () => {});
  const emails = data.groundTruth.labels.flatMap((l) =>
    l.pii.filter((p) => p.type === 'email').map((p) => p.value),
  );

  // 2. The real API and the Vite dev server (with its /api proxy), on free ports.
  const api = serve({
    fetch: createApp(() => db, { model: DEMO_MODEL, promptVersion: DEFAULT_PROMPT_VERSION }).fetch,
    port: 0,
  });
  await new Promise((r) => api.once('listening', r));
  process.env.NRS_API_PORT = String((api.address() as AddressInfo).port);
  const vite = await createServer({
    configFile: path.join(here, '..', 'vite.config.ts'),
    root: path.join(here, '..'),
    logLevel: 'error',
    server: { port: 0, strictPort: false },
  });
  await vite.listen();
  const base = vite.resolvedUrls!.local[0]!.replace(/\/$/, '');

  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();

    // 3. Each width and theme: axe (with contrast), no sideways scroll, no console errors.
    for (const [name, width, colorScheme] of [
      ['desktop light', 1280, 'light'],
      ['tablet light', 768, 'light'],
      ['desktop dark', 1280, 'dark'],
      ['tablet dark', 768, 'dark'],
    ] as const) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      await page.goto(`${base}/`);
      await page.waitForSelector('.headline__value');
      const v = await axe(page);
      check(`${name}: no WCAG 2.1 AA violations`, v.length === 0, v.join('; '));
      const sideways = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      check(`${name}: no horizontal scroll`, !sideways);
      check(`${name}: no console errors`, errors.length === 0, errors.join('; '));
      await page.close();
    }

    // 4. Keyboard journey and the other views.
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(`${base}/`);
    await page.waitForSelector('.headline__value');

    await page.keyboard.press('Tab');
    const first = await page.evaluate(() => document.activeElement?.textContent?.trim());
    check('first Tab lands on the skip link', first === 'Skip to content', `got "${first}"`);
    await page.keyboard.press('Enter');
    check('skip link moves focus to the content', (await focusedId(page)) === 'main');
    check('skip link leaves the URL alone', (await page.evaluate(() => location.hash)) === '');

    const outline = await page.evaluate(() => {
      const a = document.querySelector<HTMLAnchorElement>('.headline__value a')!;
      a.focus();
      const s = getComputedStyle(a);
      return `${s.outlineStyle} ${parseFloat(s.outlineWidth)}`;
    });
    check('focused links show a visible outline', /^solid [3-9]/.test(outline), outline);

    await page.click('.trend .button');
    await page.waitForSelector('.trend table');
    const tableView = await axe(page);
    check('table view: no WCAG 2.1 AA violations', tableView.length === 0, tableView.join('; '));

    await page.focus('a[href*="metric=false_resolution"]');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() =>
      document.querySelector('main h2')?.textContent?.includes('Told it was fixed'),
    );
    await page.waitForSelector('main tbody a');
    check(
      'Enter on a number opens its drill-down with focus on the content',
      (await focusedId(page)) === 'main',
    );
    const drill = await axe(page);
    check('drill-down: no WCAG 2.1 AA violations', drill.length === 0, drill.join('; '));

    await page.focus('main tbody a');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.transcript');
    const detail = await axe(page);
    check('conversation page: no WCAG 2.1 AA violations', detail.length === 0, detail.join('; '));
    const text = await page.evaluate(() => document.body.innerText);
    check(
      'conversation page shows why the result changed',
      text.includes('came back about the same problem'),
    );
    const leaked = emails.filter((e) => text.includes(e));
    check(
      'conversation page shows no personal emails',
      leaked.length === 0,
      `${leaked.length} found`,
    );
  } finally {
    await browser?.close();
    await vite.close();
    api.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }

  for (const p of passes) console.log(`  ✓ ${p}`);
  for (const f of failures) console.log(`  ✗ ${f}`);
  console.log(`\n${passes.length} passed, ${failures.length} failed`);
  return failures.length ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
