// Performance numbers (likes, comments, views) of published posts, read back from each platform and kept next to the post.
// Best effort: a platform that refuses (missing permission, post removed) is skipped and retried much later, never an error in the app.
import { platformOf } from './platform.mjs';

const HOUR = 3600000, DAY = 24 * HOUR, FRESH = 6 * HOUR, RETRY = 24 * HOUR, WINDOW = 45 * DAY, PER_RUN = 8;
const count = value => (Number.isFinite(Number(value)) && Number(value) >= 0 ? Math.round(Number(value)) : null);

export function createInsights(store, services = {}) {
  // Each reader returns { likes, comments, views } with null for whatever the platform does not tell us.
  const readers = {
    async instagram(id) {
      const base = await services.instagram.graph(id, { fields: 'like_count,comments_count' });
      let views = null;
      try { const insight = await services.instagram.graph(`${id}/insights`, { metric: 'views' }); views = count(insight.data?.[0]?.values?.[0]?.value ?? insight.data?.[0]?.total_value?.value); } catch { /* the insights permission is optional */ }
      return { likes: count(base.like_count), comments: count(base.comments_count), views };
    },
    async facebook(id) {
      const data = await services.facebook.graph(id, { fields: 'reactions.summary(true).limit(0),comments.summary(true).limit(0)' });
      return { likes: count(data.reactions?.summary?.total_count), comments: count(data.comments?.summary?.total_count), views: null };
    },
    async youtube(id) { return services.youtube.metrics(id); },
  };

  const all = () => store.setting('insights', {});
  const score = m => (m.likes || 0) + (m.comments || 0) * 3 + (m.views || 0) / 100;

  // Reads a few of the posts that are due and saves the result; returns how many were updated.
  async function refresh(now = Date.now()) {
    const known = all(); let updated = 0;
    const due = store.posts().filter(p => p.status === 'published' && p.mediaId && readers[platformOf(p)] && now - Date.parse(p.publishedAt || 0) < WINDOW
      && now - Date.parse(known[p.id]?.at || 0) > (known[p.id]?.error ? RETRY : FRESH)).slice(0, PER_RUN);
    for (const p of due) {
      try { known[p.id] = { ...(await readers[platformOf(p)](p.mediaId)), at: new Date(now).toISOString() }; updated++; }
      catch { known[p.id] = { ...(known[p.id] || {}), error: true, at: new Date(now).toISOString() }; }
    }
    // Numbers of posts that no longer exist or were deleted are dropped.
    const live = Object.fromEntries(Object.entries(known).filter(([id]) => { const p = store.post(id); return p && p.status !== 'deleted'; }));
    if (due.length || Object.keys(live).length !== Object.keys(all()).length) store.set('insights', live);
    return updated;
  }

  // The best performing posts, for the dashboard.
  function top(limit = 3) {
    const known = all();
    return Object.entries(known).filter(([, m]) => score(m) > 0).sort((a, b) => score(b[1]) - score(a[1])).slice(0, limit).map(([id, m]) => ({ id, ...m }));
  }

  return { refresh, top, all, score };
}
