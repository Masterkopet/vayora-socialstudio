// Alerts outside the app: when a post fails, a connection check fails or an access token is about to expire, the owner gets a
// message on Telegram and/or a webhook (Slack, Discord, n8n, Zapier or a WhatsApp gateway). Each problem is sent once per day at most.
const DAY = 86400000, NAMES = { instagram: 'Instagram', youtube: 'YouTube', facebook: 'Facebook', tiktok: 'TikTok' };
const clip = (value, max) => String(value ?? '').slice(0, max);

function privateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === '::1'
    || /^(127|10|0)\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^f[cd]/.test(host);
}

export function createNotifier(store, options = {}) {
  const transport = options.fetch || fetch;
  const config = () => store.secret('notify.config', {});
  const fail = (message, status = 400) => Object.assign(new Error(message), { status });

  function status() {
    const c = config();
    return { webhook: !!c.webhookUrl, telegram: !!(c.telegramToken && c.telegramChatId), configured: !!(c.webhookUrl || (c.telegramToken && c.telegramChatId)) };
  }

  // Omitted fields keep their stored value; an empty string removes it.
  function configure(body = {}) {
    const next = { ...config() };
    if (body.webhookUrl !== undefined) {
      const url = clip(body.webhookUrl, 500).trim();
      if (!url) delete next.webhookUrl;
      else {
        let parsed; try { parsed = new URL(url); } catch { throw fail('Enter a valid webhook address.'); }
        if (parsed.protocol !== 'https:' || privateHost(parsed.hostname)) throw fail('The webhook address must be a public https:// address.');
        next.webhookUrl = parsed.href;
      }
    }
    if (body.telegramToken !== undefined) { const token = clip(body.telegramToken, 200).trim(); if (!token) delete next.telegramToken; else if (!/^\d{5,}:[\w-]{20,}$/.test(token)) throw fail('The Telegram bot token is not in the expected format.'); else next.telegramToken = token; }
    if (body.telegramChatId !== undefined) { const id = clip(body.telegramChatId, 40).trim(); if (!id) delete next.telegramChatId; else if (!/^-?\d{3,20}$/.test(id)) throw fail('The Telegram chat ID is a number.'); else next.telegramChatId = id; }
    store.setSecret('notify.config', next);
    return status();
  }

  async function post(url, init) {
    const response = await transport(url, { ...init, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw fail('The notification service answered ' + response.status + '.', 502);
  }

  // Sends to every configured channel; throws only if all of them failed.
  async function send(text) {
    const c = config(), jobs = [];
    if (c.webhookUrl) jobs.push(post(c.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, content: text, message: text }) }));
    if (c.telegramToken && c.telegramChatId) jobs.push(post(`https://api.telegram.org/bot${c.telegramToken}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: c.telegramChatId, text }) }));
    if (!jobs.length) throw fail('No notification channel is set up yet.');
    const results = await Promise.allSettled(jobs);
    if (results.every(r => r.status === 'rejected')) throw fail('The notification could not be delivered. Check the address or token.', 502);
    return { sent: results.filter(r => r.status === 'fulfilled').length, failed: results.filter(r => r.status === 'rejected').length };
  }

  // One message per problem key per day.
  async function once(key, text, now = Date.now()) {
    const sent = store.setting('notify.sent', {});
    if (sent[key] && now - sent[key] < DAY) return false;
    try { await send(text); } catch { return false; }
    const keep = Object.fromEntries(Object.entries({ ...sent, [key]: now }).filter(([, at]) => now - at < 3 * DAY));
    store.set('notify.sent', keep); return true;
  }

  // Looks at the current state and reports what is wrong. Safe to call often.
  async function scan({ now = Date.now(), statuses = {} } = {}) {
    if (!status().configured) return 0;
    let count = 0; const tell = async (key, text) => { if (await once(key, text, now)) count++; };
    for (const p of store.posts().filter(x => x.status === 'failed' && now - Date.parse(x.updatedAt || 0) < DAY)) await tell(`failed:${p.id}:${p.revision}`, `⚠️ Vayora Studio: konten ${p.id} "${clip(p.title, 80)}" gagal terbit. ${clip(p.error, 200)}`.trim());
    const health = store.setting('health', {});
    for (const [name, h] of Object.entries(health)) if (h && h.ok === false) await tell(`health:${name}:${clip(h.error, 60)}`, `⚠️ Vayora Studio: koneksi ${NAMES[name] || name} bermasalah. ${clip(h.error, 200)} Buka Pengaturan untuk menyambungkan ulang.`);
    for (const [name, s] of Object.entries(statuses)) {
      const at = s?.expiresAt ? (typeof s.expiresAt === 'number' ? s.expiresAt : Date.parse(s.expiresAt)) : 0;
      if (s?.connected && !s.noExpiry && at && at - now < 7 * DAY) await tell(`expiry:${name}:${new Date(at).toISOString().slice(0, 10)}`, `⏰ Vayora Studio: akses ${NAMES[name] || name} berakhir dalam kurang dari 7 hari. Sambungkan ulang agar posting tidak berhenti.`);
    }
    return count;
  }

  return { status, configure, send, once, scan };
}
