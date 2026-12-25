// End-to-end: "Schedule drafts" in the Instagram library lays drafts out on the recommended rhythm and schedules them in one step.
// Run: node tests/plan.browser.mjs
import { nextTestServer } from './next-server.mjs';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.mjs';
import { mediaPath } from '../src/media.mjs';

const require = createRequire(import.meta.url);
const { chromium } = (() => { for (const p of [process.env.PLAYWRIGHT_PATH, 'playwright', path.join(process.env.LOCALAPPDATA || '', 'hermes/hermes-agent/node_modules/playwright')].filter(Boolean)) { try { return require(p); } catch { /* try the next location */ } } throw Error('Playwright not found: set PLAYWRIGHT_PATH'); })();
const root = path.resolve(import.meta.dirname, '..'), results = path.join(root, 'test-results');
await mkdir(results, { recursive: true });
const directory = await mkdtemp(path.join(results, 'plan-browser-'));
const runtime = createApp({ dataDir: directory, port: 3219, origin: 'http://localhost:3219', scheduler: false });
runtime.store.run('INSERT INTO media(id,path,mime,name,size,width,height,duration,created_at) VALUES(?,?,?,?,?,?,?,?,?)', 'm1', 'm1.jpg', 'image/jpeg', 'm1.jpg', 9, 1080, 1080, null, new Date().toISOString());
const media = runtime.store.get('SELECT * FROM media WHERE id=?', 'm1'); await mkdir(path.dirname(mediaPath(runtime.store, media)), { recursive: true }); await writeFile(mediaPath(runtime.store, media), Buffer.from('fakebytes'));
const base = { caption: 'Caption Vayora', alt: '', category: 'x', goal: 'y', coverId: null, coverTime: null, format: 'Gambar', status: 'draft' };
for (const id of ['I01', 'I02', 'I03']) runtime.store.insertPost({ ...base, id, title: 'Draft ' + id, mediaIds: ['m1'] });
runtime.store.insertPost({ ...base, id: 'I04', title: 'Draft I04 tanpa media', mediaIds: [] });
const server = await nextTestServer(runtime, 3219);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage(), errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto('http://localhost:3219/#calendar');
  const password = 'Plan-' + randomBytes(16).toString('hex');
  await page.locator('#auth-name').fill('Plan Test'); await page.locator('#auth-email').fill('plan@example.test');
  await page.locator('#auth-password').fill(password); await page.locator('#auth-confirm').fill(password);
  await page.locator('#auth-submit').click(); await page.locator('#vs-title').waitFor();
  await page.goto('http://localhost:3219/library'); await page.locator('#library-search').waitFor();

  await page.locator('[data-action="lib-plan-open"]').click();
  await page.locator('#lib-plan').waitFor();
  assert.match(await page.locator('#lib-plan').innerText(), /3 posts a week.*19:00 WIB/s, 'the recommended rhythm is shown');
  const dates = await page.locator('[data-lib-date]').evaluateAll(els => els.map(e => e.value));
  assert.equal(dates.length, 4, 'every waiting draft is listed');
  const weekdays = dates.map(d => new Date(d + 'T12:00:00Z').getUTCDay());
  assert.ok(weekdays.every(d => [2, 4, 6].includes(d)), 'only Tue, Thu and Sat: ' + weekdays);
  assert.deepEqual([...dates].sort(), dates, 'in order');
  assert.equal(new Set(dates).size, 4, 'one slot per draft, no two on the same day');
  assert.equal(await page.locator('[data-action="lib-plan-apply"]').isDisabled(), true, 'cannot schedule before confirming the review');
  await page.locator('#lib-plan-approved').check();
  assert.equal(await page.locator('[data-action="lib-plan-apply"]').isDisabled(), false);
  await page.screenshot({ path: path.join(results, 'library-plan.png'), fullPage: true });
  await page.locator('[data-action="lib-plan-apply"]').click();
  await page.locator('#vs-toast').filter({ hasText: /3 scheduled, 1 could not be scheduled/ }).waitFor();
  for (const id of ['I01', 'I02', 'I03']) assert.equal(runtime.store.post(id).status, 'scheduled', id);
  assert.equal(runtime.store.post('I04').status, 'draft', 'a draft without media stays a draft');
  assert.match(await page.locator('#lib-plan').innerText(), /Upload the media again|media/i, 'the reason is shown next to it');
  // Calendar: drag a scheduled post's chip onto the next day; it keeps its time.
  const moved = runtime.store.post('I01'), target = new Date(moved.date + 'T12:00:00Z'); target.setUTCDate(target.getUTCDate() + 1);
  const targetDate = target.toISOString().slice(0, 10);
  await page.goto('http://localhost:3219/calendar'); await page.locator('[data-action="mode:month"]').click();
  for (let i = 0; i < 3 && !(await page.locator('[data-drag-post="I01"]').count()); i++) await page.locator('[data-action="next-period"]').click();
  await page.locator('[data-drag-post="I01"]').dragTo(page.locator('[data-action="day:' + targetDate + '"]'));
  await page.locator('#vs-toast').filter({ hasText: /Schedule moved/ }).waitFor();
  assert.equal(runtime.store.post('I01').date, targetDate, 'the post moved to the dropped day');
  assert.equal(runtime.store.post('I01').time, moved.time, 'the time of day is kept');
  assert.equal(runtime.store.post('I01').status, 'scheduled');
  if (errors.length) throw Error(errors.join('\n'));
  console.log('PASS Instagram library: drafts scheduled on the recommended rhythm, unready ones reported');
} catch (error) { console.error('FAIL', error); process.exitCode = 1; } finally { await browser.close(); await server.close?.(); runtime.close?.(); process.exit(process.exitCode || 0); }
