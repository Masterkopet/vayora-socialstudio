// "Schedule drafts" in each content library: lays the drafts that are waiting out on a posting rhythm that suits the channel,
// lets the owner adjust any slot, and schedules them in one step so they go out by themselves.
import { planSchedule } from './package-parse.js';

const DAY = 86400000, WEEKDAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const wibDate = ms => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);

// A steady rhythm beats bursts. Times are WIB, chosen for when an Indonesian audience is most active.
export const RECOMMENDED = {
  instagram: { days: [2, 4, 6], times: '19:00', note: 'Instagram: 3 posts a week (every 2–3 days: Tue, Thu, Sat) at 19:00 WIB.' },
  youtube: { days: [1, 3, 5, 0], times: '18:00', note: 'YouTube Shorts: 4 a week (every 1–2 days: Mon, Wed, Fri, Sun) at 18:00 WIB.' },
  facebook: { days: [2, 4, 6], times: '12:00', note: 'Facebook: 3 posts a week (Tue, Thu, Sat) at 12:00 WIB.' },
  tiktok: { days: [1, 3, 5, 0], times: '19:00', note: 'TikTok: 4 a week (Mon, Wed, Fri, Sun) at 19:00 WIB.' },
};
const SCHEDULABLE = ['draft', 'review', 'ready', 'failed'];

export function createLibraryPlanner(ctx) {
  const { api, esc, button, toast, run } = ctx;
  let plan = null;
  const byId = (a, b) => a.id.localeCompare(b.id, undefined, { numeric: true });
  const candidates = channelPosts => channelPosts.filter(p => SCHEDULABLE.includes(p.status)).sort(byId);
  const taken = () => (ctx.getWorkspace().posts || []).filter(p => p.status === 'scheduled' && p.scheduleAt).map(p => p.scheduleAt);

  function rows() {
    // Every waiting draft is listed; the ones that are unticked get no slot.
    const everyone = candidates(ctx.channelPosts()), active = everyone.filter(p => !plan.skip.has(p.id));
    const fixed = active.map(p => plan.override[p.id] || null);
    const slots = planSchedule(active.length, { start: plan.start, days: plan.days, times: plan.times.split(/[,\s]+/), taken: taken(), fixed });
    const bySlot = new Map(active.map((p, i) => [p.id, slots[i]]));
    return everyone.map(p => ({ item: p, slot: bySlot.get(p.id) || null, skipped: plan.skip.has(p.id) }));
  }
  const open = channel => { const r = RECOMMENDED[channel] || RECOMMENDED.instagram; plan = { channel, start: wibDate(Date.now() + DAY), days: [...r.days], times: r.times, approved: false, busy: false, override: {}, skip: new Set(), results: null }; ctx.render(); setTimeout(() => ctx.root().querySelector('#lib-plan')?.scrollIntoView({ block: 'nearest' }), 0); };

  // The button that opens the planner; hidden when no draft is waiting.
  function trigger(channelPosts) {
    const n = candidates(channelPosts).length;
    return n && !(plan && plan.channel === ctx.channel()) ? `<div class="vs-actions">${button('Schedule drafts', 'lib-plan-open', 'vs-text-button', 'calendar-clock')}<span class="vs-mini">${n === 1 ? '<span>One draft is waiting.</span>' : `<strong>${n}</strong> <span>drafts are waiting.</span>`}</span></div>` : '';
  }

  function panel() {
    if (!plan || plan.channel !== ctx.channel()) return '';
    const list = rows(), usable = list.filter(r => r.slot), r = RECOMMENDED[plan.channel] || RECOMMENDED.instagram;
    const days = WEEKDAYS.map(([d, label]) => `<label class="vs-check vs-day"><input type="checkbox" data-lib-day="${d}" ${plan.days.includes(d) ? 'checked' : ''}><span>${label}</span></label>`).join('');
    const table = list.map(({ item, slot, skipped }) => `<tr><td><input type="checkbox" data-lib-skip="${esc(item.id)}" ${skipped ? '' : 'checked'} aria-label="${esc(item.id)}"></td><td>${esc(item.id)}</td><td data-user-content>${esc(item.title)}</td><td class="vs-pkg-when">${slot ? `<input class="vs-input" type="date" data-lib-date="${esc(item.id)}" value="${slot.date}" ${plan.busy ? 'disabled' : ''}><input class="vs-input" type="time" data-lib-time="${esc(item.id)}" value="${slot.time}" ${plan.busy ? 'disabled' : ''}>` : '—'}</td><td class="vs-mini">${esc(plan.results?.[item.id] || '')}</td></tr>`).join('');
    return `<section class="vs-panel vs-pad vs-stack" id="lib-plan"><div class="vs-row"><h2>Schedule ${list.length} draft${list.length === 1 ? '' : 's'}</h2>${button('Close', 'lib-plan-close', 'vs-text-button')}</div>
<p class="vs-sub">${esc(r.note)} A steady rhythm works better than posting everything at once.</p>
<div class="vs-two"><label class="vs-label">Start date<input class="vs-input" type="date" id="lib-plan-start" value="${esc(plan.start)}"></label><label class="vs-label">Post time (WIB)<input class="vs-input" id="lib-plan-times" value="${esc(plan.times)}" placeholder="19:00"><small>Separate with commas for more than one time per day.</small></label></div>
<div><span class="vs-label">Post days</span><div class="vs-day-row">${days}</div></div>
${list.length ? `<div class="vs-table-wrap"><table class="vs-pkg-table"><thead><tr><th></th><th>ID</th><th>Title</th><th>Post (WIB)</th><th></th></tr></thead><tbody>${table}</tbody></table></div>
<label class="vs-check"><input type="checkbox" id="lib-plan-approved" ${plan.approved ? 'checked' : ''}><span>I have checked the photo/video and caption of these posts, and they may go live on schedule.</span></label>
<div class="vs-actions">${button(plan.busy ? 'Scheduling…' : `Schedule ${usable.length}`, 'lib-plan-apply', 'vs-primary', 'calendar-clock', !plan.approved || plan.busy || !usable.length ? 'disabled' : '')}</div>
<p class="vs-mini">Posts go out automatically when live publishing is on and the queue is not paused. A post whose media or caption is not ready is reported here and stays a draft.</p>` : '<p class="vs-mini">No drafts left to schedule.</p>'}</section>`;
  }

  async function apply() {
    const usable = rows().filter(r => r.slot); if (!usable.length) return;
    plan.busy = true; plan.results = {}; ctx.render();
    let message = null;
    try {
      const out = await api('/api/posts/bulk-schedule', 'POST', { approved: true, items: usable.map(r => ({ id: r.item.id, date: r.slot.date, time: r.slot.time })) });
      for (const s of out.skipped) plan.results[s.id] = s.reason;
      for (const id of out.scheduled) plan.results[id] = 'Scheduled';
      await ctx.reload();
      message = [out.skipped.length ? `${out.scheduled.length} scheduled, ${out.skipped.length} could not be scheduled.` : `${out.scheduled.length} scheduled.`, !!out.skipped.length];
      if (!out.skipped.length) plan = null;
    } catch (error) { message = [error.message, true]; }
    if (plan) plan.busy = false;
    ctx.render();
    if (message) toast(...message);
  }

  // Returns true when the click belonged to the planner.
  async function action(name, id) {
    if (name === 'lib-plan-open') { open(ctx.channel()); return true; }
    if (name === 'lib-plan-close') { plan = null; ctx.render(); return true; }
    if (name === 'lib-plan-apply') { await apply(); return true; }
    return false;
  }

  // Returns true when the change belonged to the planner.
  function change(event) {
    const el = event.target; if (!plan || !el.matches) return false;
    if (el.id === 'lib-plan-start') { plan.start = el.value; plan.override = {}; ctx.render(); return true; }
    if (el.id === 'lib-plan-times') { plan.times = el.value; plan.override = {}; ctx.render(); return true; }
    if (el.matches('[data-lib-day]')) { const d = Number(el.dataset.libDay); plan.days = el.checked ? [...plan.days, d] : plan.days.filter(x => x !== d); plan.override = {}; ctx.render(); return true; }
    if (el.matches('[data-lib-skip]')) { el.checked ? plan.skip.delete(el.dataset.libSkip) : plan.skip.add(el.dataset.libSkip); plan.override = {}; ctx.render(); return true; }
    if (el.matches('[data-lib-date],[data-lib-time]')) {
      const id = el.dataset.libDate || el.dataset.libTime, row = rows().find(r => r.item.id === id), cur = plan.override[id] || row?.slot || { date: plan.start, time: '19:00' };
      plan.override[id] = el.matches('[data-lib-date]') ? { ...cur, date: el.value } : { ...cur, time: el.value }; ctx.render(); return true;
    }
    if (el.id === 'lib-plan-approved') { plan.approved = el.checked; const b = ctx.root().querySelector('[data-action="lib-plan-apply"]'); if (b) b.disabled = !el.checked || plan.busy; return true; }
    return false;
  }

  return { trigger, panel, action, change, close() { plan = null; }, isOpen: () => !!plan };
}
