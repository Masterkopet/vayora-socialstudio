import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../src/store.mjs';
import { createInsights } from '../src/insights.mjs';

async function setup(services) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vayora-insights-')), store = openStore(dir);
  return { store, insights: createInsights(store, services), async cleanup() { store.close(); await rm(dir, { recursive: true, force: true }); } };
}
const published = (store, id, platform, mediaId, publishedAt = new Date().toISOString()) => store.insertPost({ id, platform, title: 'Post ' + id, caption: 'c', status: 'published', mediaId, publishedAt, mediaIds: [], format: platform === 'youtube' ? 'Short' : 'Gambar' });

test('insights: likes, comments and views are read per platform, refreshed on a schedule and ranked', async () => {
  const calls = [];
  const services = {
    instagram: { graph: async (p, params) => { calls.push('ig:' + p); if (p.endsWith('/insights')) return { data: [{ values: [{ value: 1200 }] }] }; return { like_count: 40, comments_count: 5 }; } },
    facebook: { graph: async p => { calls.push('fb:' + p); return { reactions: { summary: { total_count: 9 } }, comments: { summary: { total_count: 1 } } }; } },
    youtube: { metrics: async id => { calls.push('yt:' + id); return { views: 5000, likes: 100, comments: 12 }; } },
  };
  const t = await setup(services);
  try {
    published(t.store, 'I01', 'instagram', 'ig1'); published(t.store, 'F01', 'facebook', '111_9'); published(t.store, 'Y01', 'youtube', 'vid1');
    published(t.store, 'I02', 'instagram', 'ig-old', new Date(Date.now() - 90 * 86400000).toISOString());
    published(t.store, 'T01', 'tiktok', 'tt1');
    const now = Date.now();
    assert.equal(await t.insights.refresh(now), 3, 'old posts and platforms without a reader are skipped');
    assert.deepEqual(t.insights.all().I01, { likes: 40, comments: 5, views: 1200, at: new Date(now).toISOString() });
    assert.deepEqual([t.insights.all().F01.likes, t.insights.all().F01.views], [9, null]);
    assert.deepEqual(t.insights.top().map(x => x.id), ['Y01', 'I01', 'F01']);
    const before = calls.length;
    assert.equal(await t.insights.refresh(now + 3600000), 0, 'fresh numbers are not read again within 6 hours');
    assert.equal(calls.length, before);
    assert.equal(await t.insights.refresh(now + 7 * 3600000), 3, 'and are refreshed afterwards');
  } finally { await t.cleanup(); }
});

test('insights: a platform that refuses is skipped quietly, keeps the old numbers and is retried only after a day', async () => {
  let fail = false, reads = 0;
  const t = await setup({ facebook: { graph: async () => { reads++; if (fail) throw new Error('(#10) permission'); return { reactions: { summary: { total_count: 3 } }, comments: { summary: { total_count: 0 } } }; } } });
  try {
    published(t.store, 'F01', 'facebook', '111_9');
    const now = Date.now(); await t.insights.refresh(now); fail = true;
    assert.equal(await t.insights.refresh(now + 7 * 3600000), 0);
    assert.equal(t.insights.all().F01.likes, 3, 'the earlier numbers stay'); assert.equal(t.insights.all().F01.error, true);
    const seen = reads; await t.insights.refresh(now + 10 * 3600000); assert.equal(reads, seen, 'not retried within a day');
    fail = false; assert.equal(await t.insights.refresh(now + 32 * 3600000), 1);
    assert.equal(t.insights.all().F01.error, undefined);
    t.store.savePost({ ...t.store.post('F01'), status: 'deleted' }); await t.insights.refresh(now + 80 * 3600000);
    assert.deepEqual(t.insights.all(), {}, 'numbers of removed posts are dropped');
  } finally { await t.cleanup(); }
});
