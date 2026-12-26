// End-to-end: Facebook and TikTok in the UI. Settings tabs and forms, Create post to TikTok (saved as a T-code draft in the
// TikTok library), and the destinations offered on the Import page. Run: node tests/channels.browser.mjs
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
const directory = await mkdtemp(path.join(results, 'channels-browser-'));
const runtime = createApp({ dataDir: directory, port: 3216, origin: 'http://localhost:3216', scheduler: false });
runtime.store.setSecret('instagram.config', { publicBase: 'https://studio.example.test' });
const server = await nextTestServer(runtime, 3216);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage(), errors = [];
page.on('pageerror', error => errors.push(error.message));
const png = await sharp({ create: { width: 900, height: 900, channels: 3, background: '#FFF9E1' } }).png().toBuffer();
try {
  await page.goto('http://localhost:3216/#calendar');
  const password = 'Channels-' + randomBytes(16).toString('hex');
  await page.locator('#auth-name').fill('Channel Test'); await page.locator('#auth-email').fill('channels@example.test');
  await page.locator('#auth-password').fill(password); await page.locator('#auth-confirm').fill(password);
  await page.locator('#auth-submit').click(); await page.locator('#vs-title').waitFor();

  // Settings: Facebook and TikTok tabs.
  await page.goto('http://localhost:3216/settings'); await page.locator('#tab-settings-facebook').waitFor();
  await page.locator('#tab-settings-facebook').click();
  assert.ok(await page.locator('#fb-config-form').isVisible(), 'Meta app form is open until it is saved');
  assert.equal(await page.locator('[data-action="fb-connect"]').count(), 0, 'no Connect button before the Meta app is saved');
  await page.getByText('Or paste an access token').click();
  assert.ok(await page.locator('#fb-token-form').isVisible(), 'Facebook token form');
  assert.equal(await page.locator('#notify-form').count(), 1, 'the owner can set up alerts outside the app');
  // The token status shows once a Page is connected: never expires, or the date it ends.
  const panelText = () => page.locator('#panel-settings-facebook, [aria-labelledby="tab-settings-facebook"]').first().innerText();
  runtime.store.setSecret('facebook.connection', { token: 'EAApagetoken1234567890', pageId: '111222', pageName: 'Vayora', invalid: false, expiresAt: 0 });
  await page.goto('http://localhost:3216/settings'); await page.locator('#tab-settings-facebook').click();
  assert.match(await panelText(), /This Page token does not expire./);
  runtime.store.setSecret('facebook.connection', { token: 'EAApagetoken1234567890', pageId: '111222', pageName: 'Vayora', invalid: false, expiresAt: Date.now() + 5 * 86400000 });
  await page.goto('http://localhost:3216/settings'); await page.locator('#tab-settings-facebook').click();
  assert.match(await panelText(), /Token expires on/);
  runtime.store.run("DELETE FROM settings WHERE key='facebook.connection'");
  await page.goto('http://localhost:3216/settings'); await page.locator('#tab-settings-facebook').click();
  // The login callbacks answer (a redirect with the reason), never the Next.js "page could not be found".
  for (const name of ['facebook', 'tiktok', 'instagram']) assert.equal((await page.request.get('http://localhost:3216/auth/' + name + '/callback?state=bad', { maxRedirects: 0 })).status(), 302, name + ' callback is routed');
  // Test connection: a checklist that says what is missing, with the reason next to each item.
  await page.locator('[data-action="fb-diagnose"]').click(); await page.locator('.vs-diagnosis').waitFor();
  assert.match(await page.locator('.vs-diagnosis').innerText(), /Meta App ID and Secret saved[\s\S]*Save them under Meta app for Facebook/, 'the checklist names the missing Meta app');
  await page.screenshot({ path: path.join(results, 'fb-diagnose.png'), fullPage: true });
  // YouTube has the same checklist.
  await page.locator('#tab-settings-youtube').click(); await page.locator('[data-action="diagnose:youtube"]').click();
  await page.locator('.vs-diagnosis').filter({ hasText: 'Client ID and Secret saved' }).waitFor();
  assert.match(await page.locator('.vs-diagnosis').innerText(), /Channel connected[\s\S]*Videos can be public/);
  await page.screenshot({ path: path.join(results, 'yt-diagnose.png'), fullPage: true });
  await page.locator('#tab-settings-facebook').click();
  await page.locator('#tab-settings-tiktok').click();
  assert.ok(await page.locator('#tt-config-form').isVisible(), 'TikTok app form');
  assert.equal(await page.locator('#tt-mode').inputValue(), 'inbox', 'the inbox is the default posting mode');
  assert.equal(await page.locator('#tt-privacy').isVisible(), false, 'visibility only matters for Direct Post');
  await page.locator('#tt-mode').selectOption('direct'); assert.equal(await page.locator('#tt-privacy').isVisible(), true);
  assert.equal(await page.locator('#tt-privacy').inputValue(), '', 'no TikTok visibility is preselected');
  await page.locator('#tt-client-key').fill('awclientkey123'); await page.locator('#tt-client-secret').fill('secret-fixture');
  await page.locator('#tt-config-form button[type=submit]').click();
  await page.locator('#vs-toast').filter({ hasText: 'TikTok app saved' }).waitFor();
  await page.locator('#tab-settings-tiktok').click();
  assert.ok(await page.locator('[data-action="tt-connect"]').isVisible(), 'Connect TikTok appears once the app is saved');
  assert.match(await page.locator('#panel-settings-tiktok').textContent(), /https:\/\/studio\.example\.test\/auth\/tiktok\/callback/);
  await page.locator('#tt-mode').selectOption('direct'); await page.locator('#tt-privacy').selectOption('SELF_ONLY'); await page.locator('#tt-post-form button[type=submit]').click();
  await page.locator('#vs-toast').filter({ hasText: 'TikTok posting settings saved' }).waitFor();
  await page.screenshot({ path: path.join(results, 'channels-settings-tiktok.png'), fullPage: true });

  // Create post → TikTok photo post saved as a draft with a T code.
  await page.goto('http://localhost:3216/create'); await page.locator('[data-create-platform="tiktok"]').click(); await page.locator('[data-create-platform="instagram"]').click(); // TikTok only
  await page.locator('#create-files').setInputFiles({ name: 'villa.png', mimeType: 'image/png', buffer: png });
  await page.locator('#create-title').waitFor();
  assert.match(await page.locator('#create-post').innerText(), /TikTok photo post/);
  await page.locator('#create-title').fill('Villa siap tamu'); await page.locator('#create-caption').fill('Caption TikTok #vayora');
  await page.locator('[name="create-when"][value="draft"]').check();
  await page.screenshot({ path: path.join(results, 'channels-create-tiktok.png'), fullPage: true });
  await page.locator('[data-action="create-submit"]').click();
  await page.waitForURL(/tiktok-library/);
  const card = page.locator('.vs-content-card').first(); await card.waitFor();
  assert.match(await card.innerText(), /T01/); assert.match(await card.innerText(), /Photo/i);
  assert.equal(runtime.store.post('T01').platform, 'tiktok');
  await page.goto('http://localhost:3216/library'); await page.locator('#library-search').waitFor();
  assert.equal(await page.locator('.vs-content-card').count(), 0, 'the TikTok post is not in the Instagram library');

  // TikTok post settings on the post itself: nothing preselected, interactions off, saved with the post.
  runtime.store.setSecret('tiktok.connection', { accessToken: 'act.1', expiresAt: Date.now() + 3600000, refreshToken: 'rft.1', refreshExpiresAt: Date.now() + 86400000 * 300, username: 'vayora.id', displayName: 'Vayora', privacyOptions: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'], invalid: false });
  await page.goto('http://localhost:3216/tiktok-library'); await page.locator('.vs-content-card').first().waitFor();
  await page.locator('[data-action^="edit:"]').first().click();
  await page.locator('[data-action="enter-edit"]:visible').first().click();
  await page.locator('#tt-options').waitFor();
  assert.equal(await page.locator('#tt-opt-privacy').inputValue(), '', 'no TikTok visibility is preselected on the post');
  assert.equal(await page.locator('#tt-opt-comment').isChecked(), false, 'interactions start off');
  assert.equal(await page.locator('#tt-opt-duet').count(), 0, 'Duet and Stitch only exist for videos');
  assert.ok((await page.locator('#tt-options').innerText()).includes('Vayora (@vayora.id)'));
  assert.deepEqual(await page.locator('#tt-opt-privacy option').evaluateAll(o => o.map(x => x.value)), ['', 'SELF_ONLY', 'PUBLIC_TO_EVERYONE']);
  await page.locator('#tt-opt-privacy').selectOption('PUBLIC_TO_EVERYONE'); await page.locator('#tt-opt-comment').check(); await page.locator('#tt-opt-consent').check();
  await page.screenshot({ path: path.join(results, 'channels-tiktok-post-options.png'), fullPage: true });
  await page.locator('[data-action="save:draft"]:visible').first().click();
  await page.locator('#vs-toast').filter({ hasText: 'Draft saved' }).waitFor();
  assert.deepEqual(runtime.store.post('T01').tiktokOptions, { privacy: 'PUBLIC_TO_EVERYONE', comment: true, duet: false, stitch: false, brandOrganic: false, brandedContent: false, musicConsent: true });

  // Delete straight from the library card, with a confirmation, without opening the details.
  const base = { ...runtime.store.post('T01') };
  await page.goto('http://localhost:3216/tiktok-library'); await page.locator('.vs-content-card').first().waitFor();
  await page.locator('.vs-content-card [data-action="delete:T01"]').click();
  assert.notEqual(runtime.store.post('T01').status, 'deleted', 'nothing is deleted before the confirmation');
  await page.locator('dialog button, [role="dialog"] button, .vs-modal button').filter({ hasText: /^Delete$/ }).last().click();
  await page.locator('#vs-toast').filter({ hasText: 'Content deleted' }).waitFor();
  assert.equal(await page.locator('.vs-content-card').count(), 0, 'the card is gone from the library');
  assert.equal(runtime.store.post('T01').status, 'deleted');

  // Bulk delete: tick two cards, one confirmation removes both.
  for (const id of ['T90', 'T91']) runtime.store.insertPost({ ...base, id, title: 'Bulk ' + id, status: 'draft', revision: 1 });
  runtime.store.set('insights', { T90: { likes: 12, comments: 3, views: 1500 } });
  await page.goto('http://localhost:3216/tiktok-library'); await page.locator('.vs-content-card').nth(1).waitFor();
  assert.match(await page.locator('[data-post-id="T90"] .vs-metrics').innerText(), /12[\s\S]*3[\s\S]*1[.,]5/i, 'likes, comments and views show on the card');
  // Home: stat cards, a call to schedule the waiting drafts, and the connections beside the next posts.
  await page.goto('http://localhost:3216/'); await page.locator('.vs-home-stats').waitFor();
  assert.equal(await page.locator('.vs-home-stats > *').count(), 4, 'four stat cards');
  assert.equal(await page.locator('.vs-home-stats button').count(), 3, 'three of them open a page');
  // The sidebar: one Create button, five everyday pages, the rest under More, Settings at the foot.
  assert.ok(await page.locator('.vs-nav .vs-nav-cta[data-action="nav:create"]').isVisible(), 'Create post button in the sidebar');
  assert.deepEqual(await page.locator('.vs-nav-primary button').evaluateAll(els => els.map(e => e.dataset.action)), ['nav:home', 'nav:library', 'nav:calendar', 'nav:blog', 'nav:assistant']);
  assert.equal(await page.locator('.vs-nav-foot [data-action="nav:settings"]').count(), 1, 'Settings sits at the foot');
  assert.equal(await page.locator('.vs-nav-more button').count(), 5, 'the other pages stay reachable under More');
  assert.match(await page.locator('#vs-title').innerText(), /^Good (morning|day|afternoon|evening)$/, 'Home greets instead of repeating its name');
  assert.equal(await page.locator('#vs-trail .vs-today').count(), 1, 'with the date above it');
  assert.match(await page.locator('.vs-home-cta').innerText(), /2 draft/i, 'the drafts waiting are called out');
  assert.ok(await page.locator('.vs-home-side').isVisible(), 'connections sit in the side column');
  await page.screenshot({ path: path.join(results, 'home-redesign.png'), fullPage: true });
  // The All tab lists every platform together and says which platform each card belongs to.
  await page.goto('http://localhost:3216/all-library'); await page.locator('.vs-content-card').first().waitFor();
  assert.equal(await page.locator('.vs-content-card').count(), runtime.store.posts().length, 'All shows every post');
  assert.equal(await page.locator('.vs-channel-tabs [data-action="nav:all-library"]').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('.vs-content-card').first().innerText(), /TikTok/);
  // A click on a card previews it in the side panel; the full details open from there.
  assert.ok(await page.locator('#library-peek').isVisible(), 'the preview panel shows beside the list');
  assert.equal(await page.locator('.vs-content-card.peeked').count(), 1, 'one card is marked as previewed');
  const second = page.locator('.vs-content-card').nth(1), secondTitle = await second.locator('h3').innerText();
  await second.locator('.vs-card-open').click();
  assert.equal(await page.locator('#library-peek h2').innerText(), secondTitle, 'the panel follows the clicked card');
  assert.equal(await second.evaluate(el => el.classList.contains('peeked')), true);
  assert.equal(await page.locator('#vs-detail[open]').count(), 0, 'the list stays in view');
  await page.screenshot({ path: path.join(results, 'library-all.png'), fullPage: true });
  await page.locator('#library-peek [data-action^="edit:"]').click(); await page.locator('#vs-detail[open]').waitFor();
  assert.match(await page.locator('#vs-detail .vs-summary-copy h2').innerText(), new RegExp(secondTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  await page.locator('#vs-detail [data-action="close-detail"]').first().click();
  // The Content entry of the menu opens the All tab.
  await page.locator('.vs-nav [data-action="nav:home"]').click(); await page.locator('.vs-home-stats').waitFor();
  await page.locator('.vs-nav [data-action="nav:library"]').click(); await page.waitForURL('**/all-library');
  assert.equal(await page.locator('.vs-channel-tabs [data-action="nav:all-library"]').getAttribute('aria-pressed'), 'true');
  // Phone: the new Home, the All tab and Create post stay inside the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [name, url] of [['home', '/'], ['all', '/all-library'], ['create', '/create']]) {
    await page.goto('http://localhost:3216' + url); await page.waitForTimeout(600);
    if (name === 'all') { await page.locator('.vs-card-open').first().click(); await page.locator('#vs-detail[open]').waitFor(); assert.equal(await page.locator('#library-peek').isVisible(), false, 'on a phone a card opens the full details'); await page.locator('#vs-detail [data-action="close-detail"]').first().click(); }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), name + ' does not scroll sideways on a phone');
    await page.screenshot({ path: path.join(results, 'phone-' + name + '.png'), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto('http://localhost:3216/tiktok-library'); await page.locator('.vs-content-card').nth(1).waitFor();
  assert.equal(await page.locator('[data-post-id="T91"] .vs-metrics').count(), 0, 'no numbers, no line');
  assert.equal(await page.locator('.vs-bulk').count(), 0, 'no bulk bar until something is ticked');
  await page.locator('[data-pick="T90"]').check();
  assert.match(await page.locator('.vs-bulk').innerText(), /^1$/m);
  assert.ok(await page.locator('[data-action="duplicate:T90"]').count(), 'a card can be duplicated without opening the details');
  await page.locator('.vs-library-advanced>summary').click();
  await page.selectOption('#filter-period', '7'); assert.equal(await page.locator('.vs-content-card').count(), 2, 'both were updated just now');
  await page.selectOption('#filter-period', 'All');
  await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: path.join(results, 'library-mobile-bulk.png'), fullPage: true }); await page.setViewportSize({ width: 1280, height: 1000 });
  await page.locator('[data-action="bulk-all"]').click();
  assert.match(await page.locator('.vs-bulk').innerText(), /^2$/m);
  await page.locator('[data-action="bulk-status:review"]').click();
  await page.locator('#vs-toast').filter({ hasText: 'Selected content updated' }).waitFor();
  assert.equal(runtime.store.post('T90').status, 'review'); assert.equal(runtime.store.post('T91').status, 'review');
  assert.match(await page.locator('.vs-bulk').innerText(), /^2$/m, 'the selection is kept after the status change');
  await page.locator('[data-action="bulk-delete"]').click();
  assert.notEqual(runtime.store.post('T91').status, 'deleted', 'nothing is deleted before the confirmation');
  await page.locator('dialog button, [role="dialog"] button, .vs-modal button').filter({ hasText: /^Delete$/ }).last().click();
  await page.locator('#vs-toast').filter({ hasText: 'Selected content deleted' }).waitFor();
  assert.equal(await page.locator('.vs-content-card').count(), 0);
  assert.equal(runtime.store.post('T90').status, 'deleted'); assert.equal(runtime.store.post('T91').status, 'deleted');

  // Recently deleted: the two bulk-deleted cards can be restored from the library.
  await page.locator('[data-action="trash-toggle"]').click();
  await page.locator('.vs-trash-list li').first().waitFor();
  assert.equal(await page.locator('.vs-trash-list li').count(), 3, 'T01, T90 and T91 are listed');
  await page.locator('[data-action="trash-restore:T90"]').click();
  await page.locator('#vs-toast').filter({ hasText: 'Content restored' }).waitFor();
  assert.equal(runtime.store.post('T90').status, 'draft');
  await page.locator('.vs-content-card').first().waitFor();

  // Import: a photo offers Instagram, Facebook and TikTok; a video also YouTube.
  await page.goto('http://localhost:3216/import'); await page.locator('#pkg-page').waitFor();
  await page.locator('#pkg-files').setInputFiles([{ name: 'front.jpg', mimeType: 'image/jpeg', buffer: png }, { name: 'tour.mp4', mimeType: 'video/mp4', buffer: Buffer.from('x') }]);
  await page.locator('.vs-pkg-table tbody tr').first().waitFor();
  const photoRow = page.locator('.vs-pkg-table tbody tr', { hasText: 'front.jpg' }).first();
  assert.deepEqual(await photoRow.locator('[data-pkg-target]').evaluateAll(els => els.map(e => e.dataset.pkgTarget)), ['instagram', 'facebook', 'tiktok']);
  await photoRow.locator('[data-pkg-target="tiktok"]').check();
  assert.equal(await page.locator('.vs-pkg-table tbody tr', { hasText: 'front.jpg' }).count(), 2, 'Instagram + TikTok rows for the photo');
  const videoTargets = await page.locator('.vs-pkg-table tbody tr', { hasText: 'tour.mp4' }).first().locator('[data-pkg-target]').evaluateAll(els => els.map(e => e.dataset.pkgTarget));
  assert.deepEqual(videoTargets, ['instagram', 'youtube', 'facebook', 'tiktok']);
  await page.screenshot({ path: path.join(results, 'channels-import.png'), fullPage: true });
  if (errors.length) throw Error(errors.join('\n'));
  console.log('PASS channels: Facebook/TikTok settings, TikTok create → T01 in the TikTok library, import destinations per media type');
} catch (error) { console.error('FAIL', error); process.exitCode = 1; } finally { await browser.close(); await server.close?.(); runtime.close?.(); process.exit(process.exitCode || 0); }
