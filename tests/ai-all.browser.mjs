// End-to-end: one click selects every place and one AI request writes a separate title and caption for each.
// Run: node tests/ai-all.browser.mjs
import { nextTestServer } from './next-server.mjs';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createApp } from '../src/server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = (() => { for (const p of [process.env.PLAYWRIGHT_PATH, 'playwright', path.join(process.env.LOCALAPPDATA || '', 'hermes/hermes-agent/node_modules/playwright')].filter(Boolean)) { try { return require(p); } catch { /* try the next location */ } } throw Error('Playwright not found: set PLAYWRIGHT_PATH'); })();
const root = path.resolve(import.meta.dirname, '..'), results = path.join(root, 'test-results');
await mkdir(results, { recursive: true });
const directory = await mkdtemp(path.join(results, 'ai-all-browser-'));

// A fake Gemini: it answers with one entry for every platform named in the instructions, and counts the requests.
let calls = 0; const bodies = [];
const mock = async (url, init) => {
  calls++; const body = JSON.parse(init.body); bodies.push(body);
  const wanted = [...body.systemInstruction.parts[0].text.matchAll(/platform "(\w+)":/g)].map(m => m[1]);
  const items = wanted.map(p => ({ platform: p, title: 'Judul ' + p, caption: 'Caption ' + p, hashtags: ['#Vayora'], tags: [], warnings: [] }));
  return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ items }) }] } }] });
};
const runtime = createApp({ dataDir: directory, port: 3218, origin: 'http://localhost:3218', scheduler: false, assistant: { fetch: mock } });
runtime.store.setSecret('assistant.config', { geminiKey: 'AIzaSyTest-private-gemini-key-0123456789', geminiModel: 'gemini-flash-latest', imageProvider: 'gemini', dailyCaptionLimit: 20, dailyImageLimit: 3, dailyHeroLimit: 30 });
const server = await nextTestServer(runtime, 3218);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage(), errors = [];
page.on('pageerror', error => errors.push(error.message));
const png = await sharp({ create: { width: 900, height: 900, channels: 3, background: '#FFF9E1' } }).png().toBuffer();
const choice = id => page.locator(`[data-create-platform="${id}"]`);
try {
  await page.goto('http://localhost:3218/#calendar');
  const password = 'Multi-' + randomBytes(16).toString('hex');
  await page.locator('#auth-name').fill('Multi Test'); await page.locator('#auth-email').fill('multi@example.test');
  await page.locator('#auth-password').fill(password); await page.locator('#auth-confirm').fill(password);
  await page.locator('#auth-submit').click(); await page.locator('#vs-title').waitFor();
  await page.goto('http://localhost:3218/create'); await choice('instagram').waitFor();

  // One click ticks every place.
  await page.locator('[data-action="create-all-places"]').click();
  for (const id of ['instagram', 'youtube', 'facebook', 'tiktok']) assert.equal(await choice(id).getAttribute('aria-pressed'), 'true', id + ' ticked by Select all');
  assert.equal(await page.locator('[data-action="create-all-places"]').count(), 0, 'the button goes away once every place is chosen');

  // The progress strip: places are chosen, nothing uploaded yet, so Media is next; clicking a step scrolls to it.
  assert.deepEqual(await page.locator('.vs-create-step').evaluateAll(els => els.map(e => e.className.replace('vs-create-step ', ''))), ['done', 'current', 'todo', 'todo']);
  await page.locator('[data-action="create-goto:4"]').click();

  // A photo drops YouTube; one AI request then writes the three remaining places.
  await page.locator('#create-files').setInputFiles({ name: 'villa.png', mimeType: 'image/png', buffer: png });
  await page.locator('.vs-create-step.done').nth(1).waitFor();
  assert.ok(await page.locator('.vs-create-step.done').count() >= 2, 'places and media are marked done once files are uploaded');
  await page.screenshot({ path: path.join(results, 'create-steps.png'), fullPage: true });
  await page.locator('#create-title').waitFor();
  await page.waitForFunction(() => (document.querySelector('#create-caption')?.value || '').includes('Caption'));
  assert.equal(calls, 1, 'one AI request for all places, not one per place');
  const tabs = await page.locator('[data-create-tab]').evaluateAll(els => els.map(e => e.dataset.createTab));
  assert.deepEqual(tabs, ['instagram', 'facebook', 'tiktok']);
  for (const p of tabs) {
    await page.locator(`[data-create-tab="${p}"]`).click();
    assert.equal(await page.locator('#create-title').inputValue(), 'Judul ' + p);
    assert.match(await page.locator('#create-caption').inputValue(), new RegExp('Caption ' + p));
  }
  assert.ok(!bodies[0].systemInstruction.parts[0].text.includes('platform "youtube"'), 'only the places that fit are asked for');

  // Rewriting every place is one more request.
  await page.locator('[data-action="create-ai-all"]').click();
  await page.waitForFunction(() => !document.querySelector('.vs-ai-note[role="status"]'));
  assert.equal(calls, 2, 'rewriting every place is again a single request');
  // Scheduling several places: spaced an hour apart, and a time that is already taken is flagged and blocks submitting.
  await page.locator('[name="create-when"][value="scheduled"]').check();
  const times = await page.locator('[data-create-time]').evaluateAll(els => els.map(e => e.value));
  assert.deepEqual(times, ['09:00', '10:00', '11:00'], 'one hour apart');
  assert.equal(await page.locator('[data-sched-clash]:visible').count(), 0);
  await page.locator('[data-create-time="facebook"]').fill('09:00');
  await page.locator('[data-sched-clash="facebook"]').waitFor({ state: 'visible' });
  await page.locator('[data-sched-clash="instagram"]').waitFor({ state: 'visible' });
  await page.locator('[data-create-approved]').evaluateAll(els => els.forEach(e => { e.checked = true; e.dispatchEvent(new Event('change', { bubbles: true })); }));
  assert.equal(await page.locator('[data-action="create-submit"]').isDisabled(), true, 'a clashing time cannot be submitted');
  await page.locator('[data-create-time="facebook"]').fill('13:00');
  await page.locator('[data-sched-clash="facebook"]').waitFor({ state: 'hidden' });
  if (errors.length) throw Error(errors.join('\n'));
  console.log('PASS one click selects all places and one AI request writes each place');
} catch (error) { console.error('FAIL', error); process.exitCode = 1; } finally { await browser.close(); await server.close?.(); runtime.close?.(); process.exit(process.exitCode || 0); }
