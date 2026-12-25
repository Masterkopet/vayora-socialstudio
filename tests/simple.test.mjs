import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createApp } from '../src/server.mjs';
import { navigationHTML, menuGridHTML, pageIds, hiddenPageIds } from '../src/client/navigation.js';
import { createSimpleViews } from '../src/client/simple.js';

const icon = name => `<i data-icon="${name}"></i>`;

test('menu is short for editors, keeps owner settings for the owner, and hidden pages keep their URLs', () => {
  const owner = navigationHTML({ view: 'home', icon, role: 'owner' }), editor = navigationHTML({ view: 'home', icon, role: 'editor' });
  for (const id of ['home', 'create', 'library', 'blog', 'calendar', 'queue', 'assistant', 'profile', 'history']) {
    assert.ok(editor.includes(`nav:${id}"`), `editor sees ${id}`);
  }
  for (const id of ['settings', 'import']) {
    assert.ok(owner.includes(`nav:${id}"`), `owner sees ${id}`);
    assert.ok(!editor.includes(`nav:${id}"`), `editor does not see ${id}`);
  }
  for (const id of ['youtube-library', 'facebook-library', 'tiktok-library']) { assert.ok(!owner.includes(`nav:${id}"`), `${id} is a tab inside Content, not a menu entry`); assert.ok(pageIds.includes(id), `${id} keeps its URL`); }
  for (const id of hiddenPageIds) {
    assert.ok(!owner.includes(`nav:${id}"`), `${id} is not in the menu`);
    assert.ok(pageIds.includes(id), `${id} keeps its URL`);
  }
  assert.match(navigationHTML({ view: 'home', icon, alertCount: 2 }), /nav:home"[^>]*>.*vs-nav-count[^>]*>2</);
  const tiles = role => (menuGridHTML({ view: 'home', icon, role }).match(/vs-menu-tile/g) || []).length;
  assert.equal(tiles('owner'), 13); assert.equal(tiles('editor'), 11);
});

function views({ posts = [], instagram = {}, youtube = {}, facebook = {}, settings = {}, role = 'owner', health } = {}) {
  const workspace = { posts, instagram, youtube, facebook, health, settings: { notifyFailure: true, notifyReconnect: true, ...settings } };
  return createSimpleViews({ api: async () => ({}), esc: s => String(s), button: (t, a) => `<button data-action="${a}">${t}</button>`, toast() {}, stamp: s => s, previewImage: () => '', names: {}, getWorkspace: () => workspace, getUser: () => ({ name: 'Uji', role }), render() {}, reload: async () => {}, navigate() {}, root: () => null });
}

test('connection health and a switched-off publishing setting are shown as alerts', () => {
  const off = views({ instagram: { connected: true, username: 'v' }, settings: { publishingEnabled: false, paused: true } });
  assert.match(off.problemAlerts().map(x => x.text).join(' | '), /Real publishing is off, so Post now and schedules will not send anything/, 'also with nothing scheduled');
  const none = views({ settings: { publishingEnabled: false } });
  assert.deepEqual(none.problemAlerts(), [], 'nothing connected, nothing to warn about');
  const bad = views({ instagram: { connected: true }, settings: { publishingEnabled: true, paused: false }, health: { instagram: { ok: false, error: 'Meta blocked API access.' }, facebook: { ok: true } } });
  const list = bad.problemAlerts();
  assert.deepEqual(list.map(x => x.level + ': ' + x.text), ['danger: The Instagram connection check failed: Meta blocked API access.']);
});

test('problem alerts name what is wrong and who can fix it', () => {
  const ok = views({ instagram: { connected: true, username: 'v' }, youtube: { connected: true }, settings: { publishingEnabled: true, paused: false } });
  assert.deepEqual(ok.problemAlerts(), [], 'nothing to report when all is well');

  const soon = new Date(Date.now() + 3 * 86400000).toISOString();
  const broken = views({
    posts: [{ id: 'I01', format: 'Gambar', status: 'failed' }, { id: 'S01', format: 'Short', status: 'scheduled', scheduleAt: soon }, { id: 'V01', format: 'Reel', status: 'uncertain' }],
    instagram: { connected: true, expiresAt: soon }, facebook: { connected: true, expiresAt: Date.parse(soon) }, youtube: { connected: false, error: 'Izin YouTube perlu disambungkan kembali.' }, settings: { publishingEnabled: false },
  });
  const text = broken.problemAlerts().map(a => a.level + ': ' + a.text).join('\n');
  assert.match(text, /danger: 1 posts failed to publish/);
  assert.match(text, /danger: 1 posts may or may not have been published/);
  assert.match(text, /warning: Instagram access expires within 7 days/);
  assert.match(text, /warning: Facebook access expires within 7 days/);
  assert.match(text, /danger: YouTube is disconnected/);
  assert.match(text, /danger: A Short is scheduled, but the YouTube channel is not connected/);
  assert.match(text, /warning: 1 scheduled posts will not be published because real publishing is not enabled/);

  const editor = views({ youtube: { error: 'x' }, role: 'editor' }).problemAlerts();
  assert.match(editor[0].text, /Ask the workspace owner/); assert.equal(editor[0].action, null, 'editors get no settings button');

  const quiet = views({ posts: [{ id: 'I01', format: 'Gambar', status: 'failed' }], youtube: { error: 'x' }, settings: { notifyFailure: false, notifyReconnect: false } });
  assert.deepEqual(quiet.problemAlerts(), [], 'the notification switches in settings are respected');
});

test('"Buat posting" creates content without an ID code and can schedule it with approval', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vayora-simple-'));
  const runtime = createApp({ dataDir: dir, scheduler: false, origin: 'http://localhost:3210' });
  const server = runtime.app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let session = null;
  const request = (url, method = 'GET', body) => new Promise((resolve, reject) => {
    const headers = { Host: 'localhost:3210', Origin: 'http://localhost:3210' };
    if (body) headers['Content-Type'] = 'application/json';
    if (session) { headers.Cookie = session.cookie; headers['x-csrf-token'] = session.csrf; }
    const req = http.request(base + url, { method, headers }, res => { const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => { const raw = Buffer.concat(chunks).toString(); resolve({ status: res.statusCode, data: raw ? JSON.parse(raw) : null, headers: res.headers }); }); });
    req.on('error', reject); req.end(body ? JSON.stringify(body) : undefined);
  });
  try {
    const setup = await request('/api/auth/setup', 'POST', { name: 'Pemilik', email: 'owner@example.test', password: 'Test-' + randomBytes(12).toString('hex') });
    session = { cookie: setup.headers['set-cookie'][0].split(';')[0], csrf: setup.data.csrf };
    const add = (id, mime, w = 1080, h = 1350, duration = null) => runtime.store.run('INSERT INTO media(id,path,mime,name,size,width,height,duration,created_at) VALUES(?,?,?,?,?,?,?,?,?)', id, id, mime, id, 10, w, h, duration, new Date().toISOString());
    add('a'.repeat(64), 'image/jpeg'); add('b'.repeat(64), 'video/mp4', 1080, 1920, 20);
    const first = await request('/api/posts', 'POST', { format: 'Gambar', title: 'Foto kamar', caption: 'C', mediaIds: ['a'.repeat(64)] });
    assert.equal(first.status, 201); assert.equal(first.data.id, 'I01');
    const second = await request('/api/posts', 'POST', { format: 'Gambar', title: 'Foto kedua', caption: 'C', mediaIds: ['a'.repeat(64)] });
    assert.equal(second.data.id, 'I02', 'next free code');
    const short = await request('/api/posts', 'POST', { format: 'Short', title: 'Tur', caption: 'D', mediaIds: ['b'.repeat(64)] });
    assert.equal(short.status, 201, JSON.stringify(short.data)); assert.equal(short.data.id, 'S01');
    assert.equal((await request('/api/posts', 'POST', { format: 'Story', title: 'x', mediaIds: ['a'.repeat(64)] })).status, 400, 'format is still validated');
    const date = new Date(Date.now() + 3 * 86400000 + 7 * 3600000).toISOString().slice(0, 10);
    const body = { revision: first.data.revision, intent: 'scheduled', title: 'Foto kamar', caption: 'C', alt: '', mediaIds: ['a'.repeat(64)], category: first.data.category, goal: first.data.goal, coverId: null, coverTime: null, date, time: '09:00' };
    assert.equal((await request('/api/posts/I01', 'PUT', { ...body, approved: false })).status, 400, 'scheduling without approval is refused');
    const scheduled = await request('/api/posts/I01', 'PUT', { ...body, approved: true });
    assert.equal(scheduled.status, 200); assert.equal(scheduled.data.status, 'scheduled'); assert.equal(scheduled.data.approved, true);
  } finally { await new Promise(r => server.close(r)); runtime.close(); await rm(dir, { recursive: true, force: true }); }
});

test('breadcrumb trails: Home › group › page, details hang under their page, Home has none', async () => {
  const { crumbs, parentOf } = await import('../src/client/navigation.js');
  assert.deepEqual(crumbs('home'), []);
  assert.deepEqual(crumbs('library'), [{ label: 'Home', view: 'home' }, { label: 'Content' }, { label: 'Instagram library', current: true }]);
  assert.deepEqual(crumbs('profile').map(c => c.label), ['Home', 'Settings', 'Team account']);
  assert.deepEqual(crumbs('all-library').map(c => c.label), ['Home', 'Content', 'All content']);
  assert.ok(pageIds.includes('all-library'), 'the All tab keeps its own URL');
  assert.deepEqual(crumbs('blog', 'Edit article'), [{ label: 'Home', view: 'home' }, { label: 'Content' }, { label: 'Blog', view: 'blog' }, { label: 'Edit article', current: true }], 'something open inside a page makes the page a link');
  assert.deepEqual(crumbs('delivery'), [{ label: 'Home', view: 'home' }, { label: 'Content' }, { label: 'Queue', view: 'queue' }, { label: 'Publishing details', current: true }]);
  assert.deepEqual(crumbs('knowledge').map(c => c.label), ['Home', 'Settings', 'Brand knowledge']);
  assert.deepEqual(crumbs('settings', 'Facebook').map(c => c.label), ['Home', 'Settings', 'Facebook'], 'the Settings group is not repeated before the Settings page');
  assert.deepEqual([parentOf('delivery'), parentOf('knowledge'), parentOf('calendar')], ['queue', 'settings', 'home']);
});

test('status dots: only the libraries named in `health` get one, with text for screen readers, in both menus', async () => {
  const health = { 'facebook-library': 'bad', 'tiktok-library': 'idle' };
  const side = navigationHTML({ view: 'home', icon, role: 'owner', health });
  assert.ok(!/nav:(youtube|facebook|tiktok)-library/.test(side), 'the platform libraries share one Content entry');
  assert.match(side, /data-action="nav:library"[^>]*title="Content, a platform is not connected"[\s\S]*?vs-health-dot bad" role="img" aria-label="Not connected"/);
  assert.equal((side.match(/vs-health-dot/g) || []).length, 1, 'one dot on Content, none for a platform that is only not set up');
  assert.ok(!/vs-health-dot/.test(navigationHTML({ view: 'home', icon, role: 'owner', health: { 'tiktok-library': 'idle' } })), 'not set up alone does not flag Content');
  assert.match(navigationHTML({ view: 'youtube-library', icon, role: 'owner' }), /data-action="nav:library" aria-current="page"/, 'Content stays highlighted inside any platform library');
  assert.ok(!/vs-health-dot/.test(navigationHTML({ view: 'home', icon, role: 'owner' })), 'no dots without health');
  const tiles = menuGridHTML({ view: 'home', icon, role: 'owner', health });
  assert.match(tiles, /aria-label="Content, a platform is not connected"[\s\S]*?vs-health-dot bad/);
  assert.equal((tiles.match(/vs-health-dot/g) || []).length, 1);
});

test('legal pages: privacy and terms have the same sections in Indonesian and English', async () => {
  const { privacy, terms } = await import('../src/legal/content.js');
  for (const doc of [privacy, terms]) {
    assert.equal(doc.id.sections.length, doc.en.sections.length, 'both languages cover the same sections');
    for (const lang of ['id', 'en']) for (const s of doc[lang].sections) assert.ok((s.p?.length || 0) + (s.ul?.length || 0) > 0, 'every section has text: ' + s.h);
  }
  assert.ok(privacy.en.sections.some(s => /TikTok/.test(s.h)) && privacy.id.sections.some(s => /TikTok/.test(s.h)));
});

test('home shows when each connection was last checked and flags a failed check', () => {
  const v = views({ instagram: { connected: true, username: 'v' }, health: { instagram: { ok: false, error: 'x', checkedAt: '2030-01-01T00:00:00Z' } } });
  const html = v.homePage();
  assert.match(html, /Check failed/); assert.match(html, /Checked /); assert.match(html, /data-action="health-check"/);
  assert.doesNotMatch(views({ instagram: { connected: true }, role: 'editor' }).homePage(), /health-check/, 'only owners and admins can run it');
});
