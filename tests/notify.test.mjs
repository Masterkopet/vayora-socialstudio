import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../src/store.mjs';
import { createNotifier } from '../src/notify.mjs';

async function setup(handler) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vayora-notify-')), store = openStore(dir), sent = [];
  const fetch = async (url, init) => { sent.push({ url: String(url), body: JSON.parse(init.body) }); return handler ? handler(url, init) : Response.json({ ok: true }); };
  return { store, sent, notify: createNotifier(store, { fetch }), async cleanup() { store.close(); await rm(dir, { recursive: true, force: true }); } };
}
const post = (store, extra) => store.insertPost({ id: 'I01', title: 'Villa', caption: 'c', status: 'failed', error: 'Meta rejected the request.', mediaIds: [], format: 'Gambar', ...extra });

test('alerts: nothing is sent until a channel is set up; secrets are validated and never returned', async () => {
  const t = await setup();
  try {
    assert.deepEqual(t.notify.status(), { webhook: false, telegram: false, configured: false });
    post(t.store);
    assert.equal(await t.notify.scan(), 0); assert.equal(t.sent.length, 0);
    assert.throws(() => t.notify.configure({ webhookUrl: 'http://example.com/hook' }), /public https/);
    assert.throws(() => t.notify.configure({ webhookUrl: 'https://localhost/hook' }), /public https/);
    assert.throws(() => t.notify.configure({ webhookUrl: 'https://192.168.1.5/hook' }), /public https/);
    assert.throws(() => t.notify.configure({ telegramToken: 'nope' }), /expected format/);
    assert.throws(() => t.notify.configure({ telegramChatId: 'abc' }), /number/);
    const status = t.notify.configure({ webhookUrl: 'https://hooks.example.com/abc', telegramToken: '123456:ABCDEFGHIJKLMNOPQRSTUVWX', telegramChatId: '99887766' });
    assert.deepEqual(status, { webhook: true, telegram: true, configured: true });
    assert.ok(!JSON.stringify(status).includes('hooks.example.com'));
    assert.equal(t.notify.configure({ webhookUrl: '' }).webhook, false, 'an empty value removes a channel');
    assert.equal(t.notify.status().telegram, true, 'omitted fields keep what was saved');
  } finally { await t.cleanup(); }
});

test('alerts: a failed post, a failed connection check and an expiring token are each sent once a day', async () => {
  const t = await setup();
  try {
    t.notify.configure({ webhookUrl: 'https://hooks.example.com/abc' });
    post(t.store);
    t.store.set('health', { facebook: { ok: false, error: 'Facebook Page permission needs to be reconnected.', checkedAt: new Date().toISOString() }, youtube: { ok: true } });
    const now = Date.now(), statuses = { instagram: { connected: true, expiresAt: new Date(now + 3 * 86400000).toISOString() }, facebook: { connected: true, expiresAt: 0 } };
    assert.equal(await t.notify.scan({ now, statuses }), 3);
    const texts = t.sent.map(x => x.body.text).join('\n');
    assert.match(texts, /konten I01 "Villa" gagal terbit/); assert.match(texts, /koneksi Facebook bermasalah/); assert.match(texts, /akses Instagram berakhir/);
    assert.deepEqual(Object.keys(t.sent[0].body).sort(), ['content', 'message', 'text'], 'works with Slack, Discord and generic webhooks');
    assert.equal(await t.notify.scan({ now: now + 3600000, statuses }), 0, 'the same problems are not repeated within a day');
    assert.equal(await t.notify.scan({ now: now + 25 * 3600000, statuses }), 2, 'the failed post is too old to report again, the others are repeated after a day');
  } finally { await t.cleanup(); }
});

test('alerts: a channel that cannot be reached does not mark the problem as sent', async () => {
  const t = await setup(() => new Response('no', { status: 500 }));
  try {
    t.notify.configure({ webhookUrl: 'https://hooks.example.com/abc' }); post(t.store);
    assert.equal(await t.notify.scan(), 0);
    await assert.rejects(t.notify.send('x'), /could not be delivered/);
    assert.deepEqual(t.store.setting('notify.sent', {}), {}, 'it will be tried again on the next scan');
  } finally { await t.cleanup(); }
});
