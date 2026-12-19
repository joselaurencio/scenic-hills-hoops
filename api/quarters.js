// fan-submitted quarter scores. GET ?team=vb -> {date: {us, them, by, ts}}, POST {team, date, us:[4], them:[4], by}.
// A submission only counts if the four quarters add up exactly to the official final in stats.json.
// The first good submission for a game wins; games that already have quarters in stats.json are ignored.
const { put, head } = require('@vercel/blob');

const TEAMS = ['vb', 'jvg'];
const STATS = 'https://joselaurencio.github.io/scenic-hills-hoops/stats.json';
const BAD = /(fuck|shit|bitch|nigg|fag|cunt|dick|pussy|whore|slut|rape|nazi|porn|sex)/i;
const recent = new Map();

const cors = (res) => {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type');
  res.setHeader('cache-control', 'no-store');
};
async function load(team) {
  try {
    const meta = await head(`q/${team}.json`);
    return await (await fetch(`${meta.url}?t=${Date.now()}`, { cache: 'no-store' })).json();
  } catch (e) { return {}; }
}

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  const body = req.body || {};
  const team = String((req.method === 'GET' ? req.query.team : body.team) || '');
  if (!TEAMS.includes(team)) return res.status(400).json({ error: 'unknown team' });
  try {
    if (req.method === 'GET') return res.status(200).json(await load(team));
    if (req.method !== 'POST') return res.status(405).end();

    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0];
    if (Date.now() - (recent.get(ip) || 0) < 10000) return res.status(429).json({ error: 'Slow down a little and try again.' });
    recent.set(ip, Date.now());

    const date = String(body.date || '');
    const nums = (a) => Array.isArray(a) && a.length === 4 && a.every((x) => Number.isInteger(x) && x >= 0 && x <= 80);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !nums(body.us) || !nums(body.them)) return res.status(400).json({ error: 'Fill in all 8 boxes with whole numbers.' });
    const by = String(body.by || '').replace(/[^\w .'-]/g, '').trim().slice(0, 24);
    if (by && BAD.test(by.replace(/[^a-z]/gi, ''))) return res.status(400).json({ error: 'Pick a different name.' });

    const stats = await (await fetch(`${STATS}?t=${Date.now()}`, { cache: 'no-store' })).json();
    const g = ((stats[team] || {}).games || []).find((x) => x.date === date);
    if (!g) return res.status(404).json({ error: 'That game is not on the site yet.' });
    if (g.quarters && g.quarters.us && g.quarters.us.length) return res.status(409).json({ error: 'This game already has quarter scores.' });
    const sum = (a) => a.reduce((s, x) => s + x, 0);
    if (sum(body.us) !== g.us || sum(body.them) !== g.them)
      return res.status(400).json({ error: `The quarters add up to ${sum(body.us)}-${sum(body.them)}, but the final was ${g.us}-${g.them}. Double-check them.` });

    const all = await load(team);
    if (all[date]) return res.status(409).json({ error: 'Someone already sent in this game. Thanks!' });
    all[date] = { us: body.us, them: body.them, by, ts: Date.now() };
    await put(`q/${team}.json`, JSON.stringify(all), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 60 });
    res.status(200).json({ ok: true, saved: all[date] });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
};
