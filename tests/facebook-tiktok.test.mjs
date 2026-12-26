import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../src/store.mjs';
import { mediaPath } from '../src/media.mjs';
import { createFacebook } from '../src/facebook.mjs';
import { createTikTok, cleanTiktokOptions, chunkPlan } from '../src/tiktok.mjs';
import { postReadiness } from '../src/readiness.mjs';
import { createInstagram } from '../src/instagram.mjs';
import { createApp } from '../src/server.mjs';
import { platformOf, prefixOf } from '../src/platform.mjs';

const BASE = 'https://studio.example.test';
const getConfig = () => ({ publicBase: BASE, version: 'v27.0' });
const sign = id => `${BASE}/public/media/${id}?sig=1`;
async function workspace() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vayora-fbtt-')); const store = openStore(dir);
  store.set('publishingEnabled', true); store.set('paused', false);
  return { dir, store, async cleanup() { store.close(); await rm(dir, { recursive: true, force: true }); } };
}
async function addMedia(store, { id, mime = 'image/jpeg', size = 7, duration = null, width = 1080, height = 1080, bytes = Buffer.from('fakebytes') }) {
  const ext = mime === 'video/mp4' ? '.mp4' : '.jpg';
  store.run('INSERT INTO media(id,path,mime,name,size,width,height,duration,created_at) VALUES(?,?,?,?,?,?,?,?,?)', id, id + ext, mime, id + ext, size, width, height, duration, new Date().toISOString());
  const media = store.get('SELECT * FROM media WHERE id=?', id);
  await mkdir(path.dirname(mediaPath(store, media)), { recursive: true }); await writeFile(mediaPath(store, media), bytes);
  return media;
}
const scheduled = (store, item) => store.insertPost({ caption: 'Caption Vayora', title: 'Judul', alt: '', category: 'x', goal: 'y', coverId: null, coverTime: null, status: 'scheduled', approved: true, scheduleAt: new Date(Date.now() - 1000).toISOString(), ...item });

// ---------- Facebook ----------
function meta({ pages = [{ id: '111222', name: 'Vayora', access_token: 'EAApagetoken1234567890', tasks: ['CREATE_CONTENT'] }], failFinish = false, recent = [] } = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url), body = init.body ? Object.fromEntries(new URLSearchParams(init.body)) : {}; calls.push({ u, init, body });
    const p = u.pathname.replace(/^\/v27\.0\//, '');
    if (u.hostname === 'rupload.facebook.com') { assert.equal(init.headers.file_url, sign('vid')); assert.equal(init.headers.Authorization, 'OAuth EAApagetoken1234567890'); return Response.json({ success: true }); }
    if (p === 'me/accounts') return init.headers.Authorization === 'Bearer EAApagetoken1234567890' ? Response.json({ error: { message: 'pages only', code: 100 } }, { status: 400 }) : Response.json({ data: pages });
    if (p === 'me') return Response.json({ id: '111222', name: 'Vayora' });
    if (p === '111222' || p === '333444') return Response.json({ id: p, name: p === '111222' ? 'Vayora' : 'Other' });
    if (p === '111222/photos') { assert.equal(init.headers.Authorization, 'Bearer EAApagetoken1234567890'); return Response.json(body.published === 'false' ? { id: 'ph' + calls.filter(c => c.u.pathname.endsWith('/photos')).length } : { id: 'photo1', post_id: '111222_9' }); }
    if (p === '111222/feed') return Response.json({ id: '111222_10' });
    if (p === '111222/video_reels') { if (body.upload_phase === 'start') return Response.json({ video_id: 'v77', upload_url: 'https://rupload.facebook.com/x' }); if (failFinish) throw new Error('reset'); return Response.json({ success: true, post_id: '111222_11' }); }
    if (p === '111222/published_posts') return Response.json({ data: recent });
    if (/^111222_\d+$/.test(p)) return Response.json({ permalink_url: 'https://www.facebook.com/vayora/posts/' + p });
    if (p === 'v77') return Response.json({ status: { video_status: 'ready' } });
    throw new Error('Unexpected Meta request ' + u.href);
  };
  return { fetch, calls };
}

test('Facebook: a user token keeps the Page token; two Pages need a Page ID; a Page token works on its own', async () => {
  const w = await workspace();
  try {
    let m = meta(); let fb = createFacebook(w.store, getConfig, { fetch: m.fetch });
    await assert.rejects(fb.connectToken('short', 'u'), /format not recognized/);
    const s = await fb.connectToken('EAAusertoken1234567890', 'u');
    assert.deepEqual([s.connected, s.pageId, s.pageName], [true, '111222', 'Vayora']);
    assert.equal(w.store.secret('facebook.connection').token, 'EAApagetoken1234567890', 'the Page token is stored, not the user token');
    m = meta({ pages: [{ id: '111222', name: 'Vayora', access_token: 'EAApagetoken1234567890' }, { id: '333444', name: 'Other', access_token: 'EAAother' }] }); fb = createFacebook(w.store, getConfig, { fetch: m.fetch });
    await assert.rejects(fb.connectToken('EAAusertoken1234567890', 'u'), /2 Pages/);
    assert.equal((await fb.connectToken('EAAusertoken1234567890', 'u', '111222')).pageId, '111222');
    m = meta(); fb = createFacebook(w.store, getConfig, { fetch: m.fetch });
    assert.equal((await fb.connectToken('EAApagetoken1234567890', 'u')).pageName, 'Vayora', 'a Page token answers me as the Page');
  } finally { await w.cleanup(); }
});

test('Facebook publishes a photo, an album and a Reel; an interrupted publish is uncertain and confirmed from the Page', async () => {
  const w = await workspace();
  try {
    const m = meta(); const fb = createFacebook(w.store, getConfig, { fetch: m.fetch });
    w.store.setSecret('facebook.connection', { token: 'EAApagetoken1234567890', pageId: '111222', pageName: 'Vayora', invalid: false });
    await addMedia(w.store, { id: 'p1' }); await addMedia(w.store, { id: 'p2' }); await addMedia(w.store, { id: 'vid', mime: 'video/mp4', duration: 30, width: 1080, height: 1920 });
    scheduled(w.store, { id: 'F01', platform: 'facebook', format: 'Gambar', mediaIds: ['p1'] });
    const photo = await fb.run('F01', sign);
    assert.deepEqual([photo.status, photo.mediaId], ['published', '111222_9']); assert.match(photo.permalink, /facebook\.com/);
    const photoCall = m.calls.find(c => c.u.pathname.endsWith('/photos') && c.body.published === 'true');
    assert.deepEqual([photoCall.body.url, photoCall.body.caption], [sign('p1'), 'Caption Vayora']);

    scheduled(w.store, { id: 'F02', platform: 'facebook', format: 'Carousel', mediaIds: ['p1', 'p2'], scheduleAt: new Date(Date.now() - 2000).toISOString() });
    const album = await fb.run('F02', sign);
    assert.equal(album.status, 'published');
    const feed = m.calls.find(c => c.u.pathname.endsWith('/feed'));
    assert.equal(feed.body.message, 'Caption Vayora'); assert.ok(feed.body['attached_media[0]'] && feed.body['attached_media[1]'], 'both photos attached');

    scheduled(w.store, { id: 'F03', platform: 'facebook', format: 'Reel', mediaIds: ['vid'], scheduleAt: new Date(Date.now() - 3000).toISOString() });
    const reel = await fb.run('F03', sign);
    assert.deepEqual([reel.status, reel.permalink], ['published', 'https://www.facebook.com/reel/v77']);
    const finish = m.calls.find(c => c.body.upload_phase === 'finish');
    assert.deepEqual([finish.body.video_state, finish.body.description], ['PUBLISHED', 'Caption Vayora']);

    // The finish answer is lost: uncertain, never retried, then confirmed by the video status.
    const broken = meta({ failFinish: true }); const fb2 = createFacebook(w.store, getConfig, { fetch: broken.fetch });
    scheduled(w.store, { id: 'F04', platform: 'facebook', format: 'Reel', mediaIds: ['vid'], scheduleAt: new Date(Date.now() - 4000).toISOString() });
    const lost = await fb2.run('F04', sign);
    assert.equal(lost.status, 'uncertain'); await assert.rejects(fb2.run('F04', sign), /does not meet the requirements/);
    assert.equal((await fb2.reconcile('F04')).status, 'published');

    // A lost photo answer is confirmed by finding the caption among the Page's newest posts.
    const lostPhoto = meta({ recent: [{ id: '111222_99', message: 'Caption Vayora', created_time: new Date().toISOString(), permalink_url: 'https://www.facebook.com/p/99' }] });
    const fb3 = createFacebook(w.store, getConfig, { fetch: async (url, init) => { if (String(url).includes('/photos')) throw new Error('reset'); return lostPhoto.fetch(url, init); } });
    scheduled(w.store, { id: 'F05', platform: 'facebook', format: 'Gambar', mediaIds: ['p2'], scheduleAt: new Date(Date.now() - 5000).toISOString() });
    assert.equal((await fb3.run('F05', sign)).status, 'uncertain');
    const confirmed = await fb3.reconcile('F05'); assert.deepEqual([confirmed.status, confirmed.mediaId], ['published', '111222_99']);
  } finally { await w.cleanup(); }
});

// ---------- TikTok ----------
function tiktokApi({ privacy = ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'], statuses = ['PUBLISH_COMPLETE'], initError = null } = {}) {
  const calls = []; let polls = 0;
  const fetch = async (url, init = {}) => {
    const u = new URL(url); calls.push({ u, init });
    if (u.pathname === '/v2/oauth/token/') {
      const b = Object.fromEntries(new URLSearchParams(init.body));
      if (b.grant_type === 'authorization_code') { assert.equal(b.redirect_uri, BASE + '/auth/tiktok/callback'); return Response.json({ access_token: 'act.1', expires_in: 86400, refresh_token: 'rft.1', refresh_expires_in: 31536000, open_id: 'open1', scope: 'user.info.basic,video.publish,video.upload' }); }
      return Response.json({ access_token: 'act.2', expires_in: 86400, refresh_token: 'rft.2', refresh_expires_in: 31536000 });
    }
    const ok = data => Response.json({ data, error: { code: 'ok', message: '' } });
    if (u.pathname === '/v2/post/publish/creator_info/query/') return ok({ creator_username: 'vayora.id', creator_nickname: 'Vayora', privacy_level_options: privacy, max_video_post_duration_sec: 600, comment_disabled: false, duet_disabled: false, stitch_disabled: false });
    if (u.pathname === '/v2/post/publish/video/init/') { calls.init = JSON.parse(init.body); if (initError) return Response.json({ data: {}, error: { code: initError, message: 'x' } }, { status: 403 }); return ok({ publish_id: 'pub1', upload_url: 'https://open-upload.tiktokapis.com/upload?id=1' }); }
    if (u.pathname === '/v2/post/publish/inbox/video/init/') { calls.inboxInit = JSON.parse(init.body); return ok({ publish_id: 'pub3', upload_url: 'https://open-upload.tiktokapis.com/upload?id=3' }); }
    if (u.pathname === '/v2/post/publish/content/init/') { calls.photo = JSON.parse(init.body); return ok({ publish_id: 'pub2' }); }
    if (u.hostname === 'open-upload.tiktokapis.com') { (calls.puts ||= []).push(init.headers['Content-Range']); return new Response(null, { status: 201 }); }
    if (u.pathname === '/v2/post/publish/status/fetch/') { const status = statuses[Math.min(polls++, statuses.length - 1)]; return ok({ status, publicaly_available_post_id: status === 'PUBLISH_COMPLETE' ? ['7300000000000000001'] : [] }); }
    throw new Error('Unexpected TikTok request ' + u.href);
  };
  return { fetch, calls };
}
function connectTikTok(store, privacy = 'SELF_ONLY', mode = 'direct') {
  store.setSecret('tiktok.config', { clientKey: 'awclientkey123', clientSecret: 'secret-fixture', mode, privacy, brandOrganic: true });
  store.setSecret('tiktok.connection', { accessToken: 'act.1', expiresAt: Date.now() + 3600000, refreshToken: 'rft.1', refreshExpiresAt: Date.now() + 86400000 * 300, username: 'vayora.id', privacyOptions: ['SELF_ONLY'], invalid: false });
}

test('TikTok OAuth: Client Key config, session-bound state, posting scope required, creator info stored', async () => {
  const w = await workspace();
  try {
    const t = tiktokApi(); const tt = createTikTok(w.store, () => BASE, { fetch: t.fetch });
    assert.throws(() => tt.saveConfig({ clientKey: 'bad key!', clientSecret: 'x' }), /Invalid Client Key/);
    assert.throws(() => tt.start('u', 's'), /Client Key and Client Secret/);
    tt.saveConfig({ clientKey: 'awclientkey123', clientSecret: 'secret-fixture' });
    // Inbox mode (the default) only asks for upload permission, which TikTok grants without the Direct Post review.
    assert.equal(new URL(tt.start('u', 's')).searchParams.get('scope'), 'user.info.basic,video.upload');
    tt.saveConfig({ mode: 'direct' });
    const url = new URL(tt.start('u', 's'));
    assert.equal(url.origin + url.pathname, 'https://www.tiktok.com/v2/auth/authorize/');
    assert.equal(url.searchParams.get('scope'), 'user.info.basic,video.publish,video.upload');
    assert.equal(url.searchParams.get('redirect_uri'), BASE + '/auth/tiktok/callback');
    const state = url.searchParams.get('state');
    await assert.rejects(tt.callback({ state, code: 'c' }, 'u', 'other'), /different session/);
    const s = await tt.callback({ state, code: 'c' }, 'u', 's');
    assert.deepEqual([s.connected, s.username, s.privacyOptions], [true, 'vayora.id', ['SELF_ONLY', 'PUBLIC_TO_EVERYONE']]);
    assert.equal(s.privacy, '', 'no visibility is chosen for the person');
    assert.throws(() => tt.saveConfig({ privacy: 'EVERYONE' }), /Invalid TikTok visibility/);
    assert.equal(tt.saveConfig({ privacy: 'SELF_ONLY' }).privacy, 'SELF_ONLY');
    // Inbox mode connects with only the upload scope granted and does not ask for creator rules.
    const lean = tiktokApi(); lean.fetch.inboxScope = true;
    const w2 = await workspace();
    try {
      const inboxApi = { fetch: async (u, i = {}) => { const url = new URL(u); if (url.pathname === '/v2/oauth/token/') return Response.json({ access_token: 'a', expires_in: 86400, refresh_token: 'r', refresh_expires_in: 31536000, scope: 'user.info.basic,video.upload' }); if (url.pathname === '/v2/user/info/') return Response.json({ data: { user: { display_name: 'Vayora' } }, error: { code: 'ok', message: '' } }); throw new Error('Unexpected TikTok request ' + url.pathname); } };
      const inbox = createTikTok(w2.store, () => BASE, inboxApi);
      inbox.saveConfig({ clientKey: 'awclientkey123', clientSecret: 'secret-fixture' });
      const st = new URL(inbox.start('u', 's')).searchParams.get('state');
      const ok = await inbox.callback({ state: st, code: 'c' }, 'u', 's');
      assert.deepEqual([ok.connected, ok.displayName, ok.error], [true, 'Vayora', null]);
      inbox.saveConfig({ mode: 'direct' });
      assert.match(inbox.status().error, /Direct Post needs another permission/, 'switching to Direct Post asks for a reconnect');
    } finally { await w2.cleanup(); }
    assert.equal(tt.saveConfig({ clientKey: 'anotherkey999' }).connected, false, 'a different app drops the old connection');
  } finally { await w.cleanup(); }
});

test('TikTok posts a video in chunks with the chosen visibility and disclosures, a photo post from signed links, and follows processing', async () => {
  const w = await workspace();
  try {
    assert.deepEqual(chunkPlan(5), { chunkSize: 5, count: 1 }); assert.deepEqual(chunkPlan(100 * 1024 * 1024), { chunkSize: 10485760, count: 10 });
    connectTikTok(w.store);
    await addMedia(w.store, { id: 'vid', mime: 'video/mp4', duration: 35, size: 9, width: 1080, height: 1920, bytes: Buffer.from('ninebytes') });
    await addMedia(w.store, { id: 'p1' }); await addMedia(w.store, { id: 'p2' });
    let t = tiktokApi({ statuses: ['PROCESSING_UPLOAD', 'PUBLISH_COMPLETE'] }); let tt = createTikTok(w.store, () => BASE, { fetch: t.fetch, pollMs: 0 });
    scheduled(w.store, { id: 'T01', platform: 'tiktok', format: 'Reel', mediaIds: ['vid'], syntheticMedia: true, coverTime: 2 });
    const video = await tt.run('T01', sign);
    assert.deepEqual([video.status, video.permalink], ['published', 'https://www.tiktok.com/@vayora.id/video/7300000000000000001']);
    assert.deepEqual(t.calls.init.source_info, { source: 'FILE_UPLOAD', video_size: 9, chunk_size: 9, total_chunk_count: 1 });
    assert.equal(t.calls.init.post_info.privacy_level, 'SELF_ONLY'); assert.equal(t.calls.init.post_info.is_aigc, true); assert.equal(t.calls.init.post_info.brand_organic_toggle, true);
    assert.equal(t.calls.init.post_info.video_cover_timestamp_ms, 2000); assert.deepEqual(t.calls.puts, ['bytes 0-8/9']);

    t = tiktokApi(); tt = createTikTok(w.store, () => BASE, { fetch: t.fetch, pollMs: 0 });
    scheduled(w.store, { id: 'T02', platform: 'tiktok', format: 'Carousel', mediaIds: ['p1', 'p2'], scheduleAt: new Date(Date.now() - 2000).toISOString() });
    assert.equal((await tt.run('T02', sign)).status, 'published');
    assert.deepEqual(t.calls.photo.source_info.photo_images, [sign('p1'), sign('p2')]); assert.equal(t.calls.photo.post_mode, 'DIRECT_POST'); assert.equal(t.calls.photo.media_type, 'PHOTO');

    // Still processing after the checks: uncertain; the scheduler follow-up later finds it finished.
    t = tiktokApi({ statuses: [...Array(8).fill('PROCESSING_DOWNLOAD'), 'PUBLISH_COMPLETE'] }); tt = createTikTok(w.store, () => BASE, { fetch: t.fetch, pollMs: 0 });
    scheduled(w.store, { id: 'T03', platform: 'tiktok', format: 'Reel', mediaIds: ['vid'], scheduleAt: new Date(Date.now() - 3000).toISOString() });
    const slow = await tt.run('T03', sign);
    assert.deepEqual([slow.status, slow.errorCode], ['uncertain', 'TIKTOK_PROCESSING']);
    await assert.rejects(tt.run('T03', sign), /does not meet the requirements/, 'never posted twice');
    await tt.followUp(); assert.equal(w.store.post('T03').status, 'uncertain', 'checked again only after a few minutes');
    const later = w.store.post('T03'); later.job.checkedAt = new Date(Date.now() - 600000).toISOString(); w.store.savePost(later);
    await tt.followUp(); assert.equal(w.store.post('T03').status, 'published');
  } finally { await w.cleanup(); }
});

test('TikTok refuses before posting when no visibility is chosen; an unaudited app error leaves nothing posted', async () => {
  const w = await workspace();
  try {
    connectTikTok(w.store, '');
    await addMedia(w.store, { id: 'vid', mime: 'video/mp4', duration: 35, size: 9, width: 1080, height: 1920 });
    let t = tiktokApi(); let tt = createTikTok(w.store, () => BASE, { fetch: t.fetch, pollMs: 0 });
    scheduled(w.store, { id: 'T01', platform: 'tiktok', format: 'Reel', mediaIds: ['vid'] });
    const held = await tt.run('T01', sign);
    assert.equal(held.status, 'failed'); assert.match(held.error, /Choose who can see TikTok posts/); assert.ok(!t.calls.init, 'nothing was sent to TikTok');
    connectTikTok(w.store, 'PUBLIC_TO_EVERYONE');
    t = tiktokApi({ initError: 'unaudited_client_can_only_post_to_private_accounts', privacy: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'] }); tt = createTikTok(w.store, () => BASE, { fetch: t.fetch, pollMs: 0 });
    scheduled(w.store, { id: 'T02', platform: 'tiktok', format: 'Reel', mediaIds: ['vid'], scheduleAt: new Date(Date.now() - 2000).toISOString() });
    const rejected = await tt.run('T02', sign);
    assert.equal(rejected.status, 'failed', 'TikTok refused the init: nothing went live, so it may be retried'); assert.match(rejected.error, /audited/); assert.ok(!rejected.job?.publishRequested);
  } finally { await w.cleanup(); }
});

test('TikTok inbox mode: no creator rules, no caption sent, the video lands in the inbox and is reported as sent', async () => {
  const w = await workspace();
  try {
    connectTikTok(w.store, '', 'inbox');
    await addMedia(w.store, { id: 'vid', mime: 'video/mp4', duration: 35, size: 9, width: 1080, height: 1920, bytes: Buffer.from('ninebytes') });
    await addMedia(w.store, { id: 'p1' });
    let t = tiktokApi({ statuses: ['SEND_TO_USER_INBOX'] }); let tt = createTikTok(w.store, () => BASE, { fetch: t.fetch, pollMs: 0 });
    assert.equal(tt.status().mode, 'inbox');
    scheduled(w.store, { id: 'T01', platform: 'tiktok', format: 'Reel', mediaIds: ['vid'], caption: 'Hello' });
    const video = await tt.run('T01', sign);
    assert.deepEqual([video.status, video.inbox, video.permalink || ''], ['published', true, '']);
    assert.deepEqual(t.calls.inboxInit, { source_info: { source: 'FILE_UPLOAD', video_size: 9, chunk_size: 9, total_chunk_count: 1 } });
    assert.ok(!t.calls.init, 'the Direct Post endpoint is not used');
    assert.ok(!t.calls.some(c => c.u.pathname === '/v2/post/publish/creator_info/query/'), 'no creator query in inbox mode');
    scheduled(w.store, { id: 'T02', platform: 'tiktok', format: 'Gambar', mediaIds: ['p1'], scheduleAt: new Date(Date.now() - 2000).toISOString() });
    assert.equal((await tt.run('T02', sign)).inbox, true);
    assert.equal(t.calls.photo.post_mode, 'MEDIA_UPLOAD'); assert.ok(!t.calls.photo.post_info);
    assert.equal(tt.saveConfig({ mode: 'direct' }).mode, 'direct'); assert.throws(() => tt.saveConfig({ mode: 'x' }), /Invalid TikTok posting mode/);
    // Installs that already chose a visibility keep Direct Post until the mode is changed.
    w.store.setSecret('tiktok.config', { clientKey: 'awclientkey123', clientSecret: 'secret-fixture', privacy: 'SELF_ONLY', brandOrganic: true });
    assert.equal(createTikTok(w.store, () => BASE, { fetch: t.fetch }).status().mode, 'direct');
  } finally { await w.cleanup(); }
});

test('TikTok per-post options: own visibility, interactions off by default, disclosure flags, and the music consent is required', async () => {
  const w = await workspace();
  try {
    connectTikTok(w.store, '', 'direct');
    await addMedia(w.store, { id: 'vid', mime: 'video/mp4', duration: 35, size: 9, width: 1080, height: 1920, bytes: Buffer.from('ninebytes') });
    assert.deepEqual(cleanTiktokOptions({ privacy: 'NOPE', comment: 'yes' }), { privacy: '', comment: false, duet: false, stitch: false, brandOrganic: false, brandedContent: false, musicConsent: false });
    assert.equal(cleanTiktokOptions(null), null);
    let t = tiktokApi({ privacy: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'] }); let tt = createTikTok(w.store, () => BASE, { fetch: t.fetch, pollMs: 0 });
    scheduled(w.store, { id: 'T01', platform: 'tiktok', format: 'Reel', mediaIds: ['vid'], tiktokOptions: cleanTiktokOptions({ privacy: '', musicConsent: true }) });
    assert.match((await tt.run('T01', sign)).error, /Choose who can see this TikTok post/); assert.ok(!t.calls.init);
    scheduled(w.store, { id: 'T02', platform: 'tiktok', format: 'Reel', mediaIds: ['vid'], scheduleAt: new Date(Date.now() - 2000).toISOString(), tiktokOptions: cleanTiktokOptions({ privacy: 'PUBLIC_TO_EVERYONE' }) });
    assert.match((await tt.run('T02', sign)).error, /Music Usage Confirmation/); assert.ok(!t.calls.init);
    scheduled(w.store, { id: 'T03', platform: 'tiktok', format: 'Reel', mediaIds: ['vid'], scheduleAt: new Date(Date.now() - 3000).toISOString(), tiktokOptions: cleanTiktokOptions({ privacy: 'SELF_ONLY', brandedContent: true, musicConsent: true }) });
    assert.match((await tt.run('T03', sign)).error, /Branded content cannot be private/); assert.ok(!t.calls.init);
    scheduled(w.store, { id: 'T04', platform: 'tiktok', format: 'Reel', mediaIds: ['vid'], scheduleAt: new Date(Date.now() - 4000).toISOString(), tiktokOptions: cleanTiktokOptions({ privacy: 'PUBLIC_TO_EVERYONE', comment: true, brandOrganic: true, musicConsent: true }) });
    assert.equal((await tt.run('T04', sign)).status, 'published');
    const info = t.calls.init.post_info;
    assert.deepEqual([info.privacy_level, info.disable_comment, info.disable_duet, info.disable_stitch, info.brand_organic_toggle, info.brand_content_toggle], ['PUBLIC_TO_EVERYONE', false, true, true, true, false]);
  } finally { await w.cleanup(); }
});

test('health check: a platform that stops answering is recorded, and recovery clears it', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'vayora-health-'));
  let broken = false; const good = tiktokApi({ privacy: ['SELF_ONLY'] });
  const runtime = createApp({ dataDir: directory, scheduler: false, origin: 'http://localhost:3299', tiktok: { fetch: async (url, init) => broken ? Response.json({ data: {}, error: { code: 'access_token_invalid', message: 'The access token is invalid.' } }, { status: 401 }) : good.fetch(url, init), pollMs: 0 } });
  try {
    connectTikTok(runtime.store, 'SELF_ONLY', 'direct');
    assert.deepEqual(await runtime.runHealth(), { tiktok: { ok: true, error: '', checkedAt: runtime.store.setting('health').tiktok.checkedAt } }, 'only connected platforms are checked');
    broken = true;
    const bad = (await runtime.runHealth()).tiktok;
    assert.equal(bad.ok, false); assert.ok(bad.error.length > 0);
    assert.equal(runtime.store.setting('health').tiktok.ok, false, 'the result is stored for the workspace');
    assert.match(bad.error, /reconnect/i, "a rejected token says to reconnect");
    assert.equal((await runtime.runHealth()).tiktok.ok, false, "still reported, not silently dropped");
    broken = false; connectTikTok(runtime.store, "SELF_ONLY", "direct");
    assert.equal((await runtime.runHealth()).tiktok.ok, true, 'reconnecting clears the alert');
  } finally { runtime.close(); await rm(directory, { recursive: true, force: true }); }
});

test('platforms: codes, readiness and Post now routing for Facebook and TikTok posts', async () => {
  assert.deepEqual([platformOf({ format: 'Short' }), platformOf({ format: 'Reel' }), platformOf({ format: 'Reel', platform: 'tiktok' })], ['youtube', 'instagram', 'tiktok']);
  assert.deepEqual([prefixOf({ format: 'Carousel' }), prefixOf({ platform: 'facebook', format: 'Reel' }), prefixOf({ platform: 'tiktok', format: 'Gambar' })], ['C', 'F', 'T']);
  const w = await workspace();
  try {
    connectTikTok(w.store);
    await addMedia(w.store, { id: 'vid', mime: 'video/mp4', duration: 120, size: 9, width: 1080, height: 1920 });
    w.store.insertPost({ id: 'F01', platform: 'facebook', format: 'Reel', mediaIds: ['vid'], caption: 'x', title: 'y', status: 'draft', approved: true });
    const ig = createInstagram(w.store, getConfig, {});
    const fbReady = postReadiness(w.store, w.store.post('F01'), ig, null, { facebook: createFacebook(w.store, getConfig, {}), tiktok: null });
    assert.equal(fbReady.channel, 'facebook'); assert.equal(fbReady.checks.find(c => c.id === 'media').ok, false, 'a 120 s video is too long for a Facebook Reel');
    assert.equal(fbReady.checks.find(c => c.id === 'facebook').ok, false);
    w.store.insertPost({ id: 'T01', platform: 'tiktok', format: 'Reel', mediaIds: ['vid'], caption: 'x', title: 'y', status: 'draft', approved: true });
    const ttReady = postReadiness(w.store, w.store.post('T01'), ig, null, { tiktok: createTikTok(w.store, () => BASE, {}) });
    assert.equal(ttReady.checks.find(c => c.id === 'media').ok, true); assert.equal(ttReady.checks.find(c => c.id === 'tiktok').ok, true); assert.equal(ttReady.checks.find(c => c.id === 'privacy').ok, true);
    assert.ok(!ttReady.checks.some(c => c.id === 'https'), 'TikTok videos are uploaded, so no public link is needed');
  } finally { await w.cleanup(); }
  // Through the API: codes and the format/platform rule.
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vayora-fbtt-app-'));
  const calls = [];
  const runtime = createApp({ dataDir: dir, scheduler: false, origin: 'http://localhost:3210', facebook: { fetch: async (url, init) => { calls.push(String(url)); return meta().fetch(url, init); } } });
  try {
    runtime.store.setSecret('instagram.config', { publicBase: BASE });
    runtime.store.setSecret('facebook.connection', { token: 'EAApagetoken1234567890', pageId: '111222', pageName: 'Vayora', invalid: false });
    runtime.store.set('publishingEnabled', true); runtime.store.set('paused', false);
    await addMedia(runtime.store, { id: 'p1' });
    scheduled(runtime.store, { id: 'F01', platform: 'facebook', format: 'Gambar', mediaIds: ['p1'] });
    await runtime.tick();
    assert.equal(runtime.store.post('F01').status, 'published', 'the scheduler sends a Facebook post to Facebook');
    assert.ok(calls.some(c => c.includes('/111222/photos')) && !calls.some(c => c.includes('graph.instagram.com')));
  } finally { runtime.close(); await rm(dir, { recursive: true, force: true }); }
});

test('Facebook: with the Meta App configured, a pasted user token is exchanged for a long-lived one and the Page token expiry is recorded', async () => {
  const w = await workspace();
  try {
    const seen = []; let expiresAt = 0;
    const fetch = async (url, init = {}) => {
      const u = new URL(url), p = u.pathname.replace(/^\/v27\.0\//, ''); seen.push(p);
      if (p === 'oauth/access_token') { const b = Object.fromEntries(new URLSearchParams(init.body)); assert.equal(b.grant_type, 'fb_exchange_token'); assert.equal(b.fb_exchange_token, 'EAAshorttoken1234567890'); assert.equal(b.client_secret, 'secret'); return Response.json({ access_token: 'EAAlongtoken12345678901' }); }
      if (p === 'me/accounts') { assert.equal(init.headers.Authorization, 'Bearer EAAlongtoken12345678901', 'the Pages are listed with the long-lived token'); return Response.json({ data: [{ id: '111222', name: 'Vayora', access_token: 'EAApagetoken1234567890', tasks: ['CREATE_CONTENT'] }] }); }
      if (p === '111222') return Response.json({ id: '111222', name: 'Vayora' });
      if (p === 'debug_token') { assert.equal(u.searchParams.get('access_token'), 'app|secret'); return Response.json({ data: { expires_at: expiresAt } }); }
      throw new Error('Unexpected Meta request ' + u.href);
    };
    const cfg = () => ({ publicBase: BASE, version: 'v27.0', appId: 'app', appSecret: 'secret' });
    const fb = createFacebook(w.store, cfg, { fetch });
    assert.equal((await fb.connectToken('EAAshorttoken1234567890', 'u')).expiresAt, 0, 'a token that never expires is recorded as 0');
    expiresAt = Math.floor(Date.now() / 1000) + 3 * 86400;
    assert.ok(Math.abs((await fb.connectToken('EAAshorttoken1234567890', 'u')).expiresAt - expiresAt * 1000) < 1000);
    // Without the App ID and Secret nothing is exchanged and the expiry stays unknown.
    seen.length = 0; const plain = createFacebook(w.store, getConfig, { fetch: meta().fetch });
    assert.equal((await plain.connectToken('EAAusertoken1234567890', 'u')).expiresAt, null);
    assert.ok(!seen.includes('oauth/access_token'));
  } finally { await w.cleanup(); }
});

test('Facebook: Connect with Facebook swaps the code for a long-lived Page token, with the Meta app saved on its own', async () => {
  const w = await workspace();
  try {
    const seen = [];
    const fetch = async (url, init = {}) => {
      const u = new URL(url), p = u.pathname.replace(/^\/v27\.0\//, ''); seen.push(p);
      if (p === 'oauth/access_token' && u.searchParams.get('code')) { assert.equal(u.searchParams.get('client_id'), '1234567890'); assert.equal(u.searchParams.get('redirect_uri'), BASE + '/auth/facebook/callback'); return Response.json({ access_token: 'EAAshorttoken1234567890' }); }
      if (p === 'oauth/access_token') { const b = Object.fromEntries(new URLSearchParams(init.body)); assert.equal(b.grant_type, 'fb_exchange_token'); assert.equal(b.client_id, '1234567890'); return Response.json({ access_token: 'EAAlongtoken12345678901' }); }
      if (p === 'me/accounts') return Response.json({ data: [{ id: '111222', name: 'Vayora', access_token: 'EAApagetoken1234567890', tasks: ['CREATE_CONTENT'] }] });
      if (p === '111222') return Response.json({ id: '111222', name: 'Vayora' });
      if (p === 'debug_token') return Response.json({ data: { expires_at: 0 } });
      throw new Error('Unexpected Meta request ' + u.href);
    };
    const fb = createFacebook(w.store, getConfig, { fetch });
    assert.throws(() => fb.start('u', 's'), /App ID and App Secret/);
    assert.throws(() => fb.saveConfig({ appId: 'abc', appSecret: 'x' }), /App ID is a number/);
    const saved = fb.saveConfig({ appId: '1234567890', appSecret: 'abcdef0123456789abcdef' });
    assert.deepEqual([saved.configured, saved.appId, saved.callbackUrl], [true, '1234567890', BASE + '/auth/facebook/callback']);
    const url = new URL(fb.start('u', 's'));
    assert.equal(url.origin + url.pathname, 'https://www.facebook.com/v27.0/dialog/oauth');
    assert.equal(url.searchParams.get('scope'), 'pages_show_list,pages_manage_posts,pages_read_engagement');
    const state = url.searchParams.get('state');
    await assert.rejects(fb.callback({ state, code: 'c' }, 'u', 'other'), /different session/);
    const s = await fb.callback({ state, code: 'c' }, 'u', 's');
    assert.deepEqual([s.connected, s.pageName, s.expiresAt], [true, 'Vayora', 0], 'the Page token does not expire');
    assert.ok(seen.filter(x => x === 'oauth/access_token').length >= 2, 'the code is swapped, then the user token is made long-lived');
    await assert.rejects(fb.callback({ state, code: 'c' }, 'u', 's'), /expired or came from/, 'a state works once');
    const denied = new URL(fb.start('u', 's')).searchParams.get('state');
    await assert.rejects(fb.callback({ state: denied, error: 'access_denied' }, 'u', 's'), /cancelled/);
  } finally { await w.cleanup(); }
});

test('Facebook: a login that lists several Pages offers a choice instead of an error; the checklist names what is missing', async () => {
  const w = await workspace();
  try {
    const pages = [{ id: '111222', name: 'Vayora', access_token: 'EAApagetoken1234567890', tasks: ['CREATE_CONTENT'] }, { id: '333444', name: 'Vayora Villas', access_token: 'EAAsecondpage12345678', tasks: ['MANAGE'] }];
    const fetch = async (url, init = {}) => {
      const u = new URL(url), p = u.pathname.replace(/^\/v27\.0\//, '');
      if (p === 'oauth/access_token' && u.searchParams.get('code')) return Response.json({ access_token: 'EAAshorttoken1234567890' });
      if (p === 'oauth/access_token') return Response.json({ access_token: 'EAAlongtoken12345678901' });
      if (p === 'me/accounts') return Response.json({ data: pages });
      if (p === '333444') { assert.equal(init.headers.Authorization, 'Bearer EAAsecondpage12345678'); return Response.json({ id: '333444', name: 'Vayora Villas' }); }
      if (p === 'debug_token') return Response.json({ data: { expires_at: 0, is_valid: true, scopes: ['pages_manage_posts'] } });
      throw new Error('Unexpected Meta request ' + u.href);
    };
    const fb = createFacebook(w.store, getConfig, { fetch });
    fb.saveConfig({ appId: '1234567890', appSecret: 'abcdef0123456789abcdef' });
    const state = new URL(fb.start('u', 's')).searchParams.get('state');
    await fb.callback({ state, code: 'c' }, 'u', 's');
    assert.equal(fb.status().connected, false);
    assert.deepEqual(fb.status().choose, [{ id: '111222', name: 'Vayora' }, { id: '333444', name: 'Vayora Villas' }], 'only names are exposed');
    await assert.rejects(fb.pickPage('999', 'u'), /Choose one of the listed Pages/);
    const s = await fb.pickPage('333444', 'u');
    assert.deepEqual([s.connected, s.pageName, s.choose], [true, 'Vayora Villas', null]);
    const report = await fb.diagnose();
    assert.equal(report.checks.find(c => c.label === 'Permission pages_read_engagement').ok, false, 'a missing permission is listed');
    assert.equal(report.checks.find(c => c.label === 'Token does not expire').ok, true);
    assert.equal(report.ok, false);
  } finally { await w.cleanup(); }
});

test('TikTok: the checklist and the refusals say what to do', async () => {
  const w = await workspace();
  try {
    const tt = createTikTok(w.store, () => BASE, { fetch: tiktokApi().fetch });
    tt.saveConfig({ clientKey: 'awclientkey123', clientSecret: 'secret-fixture' });
    const first = await tt.diagnose();
    assert.equal(first.checks.find(c => c.label === 'Account connected').ok, false);
    assert.match(first.checks.find(c => c.label === 'Redirect URI to register in Login Kit').hint + ' ' + BASE, /auth\/tiktok\/callback|studio\.example/);
    const state = () => new URL(tt.start('u', 's')).searchParams.get('state');
    await assert.rejects(tt.callback({ state: state(), error: 'invalid_scope' }, 'u', 's'), /inbox posting mode/);
    await assert.rejects(tt.callback({ state: state(), error: 'unauthorized_client' }, 'u', 's'), /Target User/);
    await assert.rejects(tt.callback({ state: state(), error: 'weird_error', error_description: 'Something went wrong' }, 'u', 's'), /weird_error.*Something went wrong.*Target User/);
  } finally { await w.cleanup(); }
});

test('Facebook: the token describes itself without the Meta app, and a token past its expiry stops counting as connected', async () => {
  const w = await workspace();
  try {
    const soon = Math.floor(Date.now() / 1000) + 3600;
    const fetch = async url => {
      const u = new URL(url), p = u.pathname.replace(/^\/v27\.0\//, '');
      if (p === 'me/accounts') return Response.json({ data: [{ id: '111222', name: 'Vayora', access_token: 'EAApagetoken1234567890', tasks: ['CREATE_CONTENT'] }] });
      if (p === '111222') return Response.json({ id: '111222', name: 'Vayora' });
      if (p === 'debug_token') { assert.equal(u.searchParams.get('access_token'), 'EAApagetoken1234567890', 'the token inspects itself'); return Response.json({ data: { expires_at: soon } }); }
      throw new Error('Unexpected Meta request ' + u.href);
    };
    const fb = createFacebook(w.store, getConfig, { fetch });
    const s = await fb.connectToken('EAAusertoken1234567890', 'u');
    assert.ok(Math.abs(s.expiresAt - soon * 1000) < 1000, 'the expiry is known even without the app credentials');
    w.store.setSecret('facebook.connection', { ...w.store.secret('facebook.connection'), expiresAt: Date.now() - 1000 });
    const lapsed = fb.status();
    assert.equal(lapsed.connected, false);
    assert.match(lapsed.error, /token has expired/);
  } finally { await w.cleanup(); }
});

test('Facebook login without a listed Page: a clear reason instead of saving the person as the Page; a Business-owned Page connects by its ID', async () => {
  const w = await workspace();
  try {
    const fetch = async (url, init = {}) => {
      const u = new URL(url), p = u.pathname.replace(/^\/v27\.0\//, '');
      if (p === 'oauth/access_token' && u.searchParams.get('code')) return Response.json({ access_token: 'EAAshorttoken1234567890' });
      if (p === 'oauth/access_token') return Response.json({ access_token: 'EAAlongtoken12345678901' });
      if (p === 'me/accounts') return Response.json({ data: [] }); // a Page owned by a Business portfolio is often not listed
      if (p === 'me') return Response.json({ id: '10001', name: 'Owner Person' });
      if (p === '555666' && u.searchParams.get('fields') === 'id,name,access_token') { assert.equal(init.headers.Authorization, 'Bearer EAAlongtoken12345678901'); return Response.json({ id: '555666', name: 'Vayora', access_token: 'EAAbusinesspage1234567' }); }
      if (p === '555666') { assert.equal(init.headers.Authorization, 'Bearer EAAbusinesspage1234567'); return Response.json({ id: '555666', name: 'Vayora' }); }
      if (p === 'debug_token') return Response.json({ data: { expires_at: 0, type: 'USER' } });
      throw new Error('Unexpected Meta request ' + u.href);
    };
    const fb = createFacebook(w.store, getConfig, { fetch });
    fb.saveConfig({ appId: '1234567890', appSecret: 'abcdef0123456789abcdef' });
    const login = () => fb.callback({ state: new URL(fb.start('u', 's')).searchParams.get('state'), code: 'c' }, 'u', 's');
    await assert.rejects(login(), /did not list any Page.*tick the Vayora Page/s);
    assert.equal(fb.status().connected, false, 'the person is not saved as if they were a Page');
    await assert.rejects(fb.connectToken('EAAusertoken1234567890', 'u'), /did not list any Page/, 'a pasted user token without Pages gets the same reason');
    fb.noteFailure('Example reason');
    assert.equal(fb.status().lastFailure.message, 'Example reason', 'the reason stays visible in Settings');
    fb.saveConfig({ pageId: '555666' });
    const s = await login();
    assert.deepEqual([s.connected, s.pageId, s.pageName, s.expiresAt, s.lastFailure], [true, '555666', 'Vayora', 0, null], 'connected by Page ID, and the old reason is cleared');
  } finally { await w.cleanup(); }
});
