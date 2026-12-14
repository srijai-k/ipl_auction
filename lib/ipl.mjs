// Passes the official IPL auction feeds through to the page (a browser can't read
// iplt20.com directly), with a short cache so we never hammer their site.
// Used by serve.mjs on your computer and by api/proxy.mjs on Vercel.
const IPL = 'https://www.iplt20.com';
const FEEDS = new Set(['details', 'teams', 'sold', 'unsold', 'squad', 'to-be-auctioned']);
const cache = new Map(); // url -> { at, status, type, body }

async function cached(url, ttl) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit;
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (personal auction tracker)', accept: '*/*' } });
    const entry = { at: Date.now(), status: r.status, type: r.headers.get('content-type') || 'application/octet-stream', body: Buffer.from(await r.arrayBuffer()) };
    if (r.ok || !hit) cache.set(url, entry);
    return r.ok ? entry : hit || entry;
  } catch {
    if (hit) return hit; // keep showing the last good copy if the network blips
    return { status: 502, type: 'application/json', body: Buffer.from(JSON.stringify({ error: 'Could not reach iplt20.com' })) };
  }
}

// A player's IPL stats live on his profile page on iplt20.com, not in a feed, so read them off the page.
const strip = h => h.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
function parseStats(html) {
  const bio = {};
  for (const m of html.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)) bio[strip(m[1])] = strip(m[2]);
  const table = kind => {
    const t = html.match(new RegExp(`<table[^>]*data-testid="ipl-player-stats-${kind}-table"[\\s\\S]*?<\\/table>`));
    if (!t) return null;
    const head = t[0].match(/<thead[\s\S]*?<\/thead>/)?.[0] || '';
    const cols = [...head.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(m => strip(m[1].split('<span')[0]));
    const body = t[0].replace(/<thead[\s\S]*?<\/thead>/, '');
    const rows = [...body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(r => [...r[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(c => strip(c[1]))).filter(r => r.length > 2);
    return { cols, rows };
  };
  return { bio, batting: table('batting'), bowling: table('bowling') };
}

const reply = (e, maxAge, stale = maxAge * 3) => ({
  status: e.status, body: e.body,
  headers: { 'Content-Type': e.type, 'Cache-Control': `public, max-age=${maxAge >= 3600 ? maxAge : 0}, s-maxage=${maxAge}, stale-while-revalidate=${stale}` },
});
const json = (status, obj, maxAge = 0) => reply({ status, type: 'application/json', body: Buffer.from(JSON.stringify(obj)) }, maxAge);

// Returns { status, headers, body } for an IPL route, or null if the path isn't one.
export async function handle(path, params) {
  // /api/2027/teams, /api/2027/squad?team=CSK, ...
  let m = path.match(/^\/api\/(\d{4})\/([a-z-]+)$/);
  if (m) {
    if (!FEEDS.has(m[2])) return json(404, { error: 'Unknown feed' });
    const q = new URLSearchParams();
    for (const k of ['team', 'teams']) if (params.get(k)) q.set(k, params.get(k).replace(/[^A-Z,]/gi, ''));
    const live = m[2] !== 'details'; // everything but the event details changes during the auction
    const e = await cached(`${IPL}/api/bff/auction/${m[1]}/${m[2]}${q.size ? '?' + q : ''}`, live ? 5_000 : 300_000);
    return reply(e, live ? 5 : 300, live ? 5 : 900);
  }
  // /api/player?p=/players/<id>/<name> -> { bio, batting, bowling }
  if (path === '/api/player') {
    const p = params.get('p') || '';
    if (!/^\/players\/[0-9a-f-]{36}\/[a-z0-9-]+$/.test(p)) return json(400, { error: 'Bad player' });
    const e = await cached(`${IPL}${p}/stats`, 6 * 3_600_000);
    if (e.status !== 200) return json(502, { error: 'Could not load stats' });
    return json(200, parseStats(e.body.toString('utf8')), 21_600);
  }
  // /logo/1622.svg -> team logo
  m = path.match(/^\/logo\/(\d+)\.svg$/);
  if (m) return reply(await cached(`${IPL}/api/team-assets?brand=ipl&pathname=static/teams/${m[1]}/icon-dark.svg`, 86_400_000), 86_400);
  // /photo/1622/64377.png -> player headshot (team id, player id), resized small by their image service
  m = path.match(/^\/photo\/(\d+)\/(\d+)\.png$/);
  if (m) {
    const src = '/api/team-assets?pathname=' + encodeURIComponent(`player/8903/${m[1]}/${m[2]}.png`) + '&brand=ipl&fallback=fallback-player-men';
    return reply(await cached(`${IPL}/_next/image?url=${encodeURIComponent(src)}&w=256&q=75`, 86_400_000), 86_400);
  }
  // /photo/bcci/65705.png -> BCCI headshot, for players new to the IPL (domestic cricket profiles)
  m = path.match(/^\/photo\/bcci\/(\d+)\.png$/);
  if (m) {
    const src = '/api/team-assets?pathname=' + encodeURIComponent(`squad/${m[1]}.png`) + '&brand=bcci';
    return reply(await cached(`https://www.bcci.tv/_next/image?url=${encodeURIComponent(src)}&w=256&q=75`, 86_400_000), 86_400);
  }
  return null;
}
