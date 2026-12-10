// Local server for the IPL Auction Tracker: `node serve.mjs`, then open http://localhost:8099
// Serves the page and passes the official IPL auction feeds through (the browser can't
// read iplt20.com directly), with a short cache so we never hammer their site.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT) || 8099;
const IPL = 'https://www.iplt20.com';
const FEEDS = new Set(['details', 'teams', 'sold', 'unsold', 'squad', 'to-be-auctioned']);
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const cache = new Map(); // url -> { at, status, type, body }

async function cached(url, ttl) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit;
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (personal auction tracker)', accept: '*/*' } });
    const entry = { at: Date.now(), status: r.status, type: r.headers.get('content-type') || 'application/octet-stream', body: Buffer.from(await r.arrayBuffer()) };
    if (r.ok || !hit) cache.set(url, entry);
    return r.ok ? entry : hit || entry;
  } catch (e) {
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

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const path = decodeURIComponent(url.pathname);

  // /api/2027/teams, /api/2027/squad?team=CSK, ...
  let m = path.match(/^\/api\/(\d{4})\/([a-z-]+)$/);
  if (m && FEEDS.has(m[2])) {
    const q = new URLSearchParams();
    for (const k of ['team', 'teams']) if (url.searchParams.get(k)) q.set(k, url.searchParams.get(k).replace(/[^A-Z,]/gi, ''));
    const live = m[2] === 'sold' || m[2] === 'unsold' || m[2] === 'teams' || m[2] === 'squad';
    const e = await cached(`${IPL}/api/bff/auction/${m[1]}/${m[2]}${q.size ? '?' + q : ''}`, live ? 10_000 : 300_000);
    res.writeHead(e.status, { 'Content-Type': e.type, 'Cache-Control': 'no-store' });
    res.end(e.body); return;
  }
  // /api/player?p=/players/<id>/<name> -> { bio, batting, bowling }
  if (path === '/api/player') {
    const p = url.searchParams.get('p') || '';
    if (!/^\/players\/[0-9a-f-]{36}\/[a-z0-9-]+$/.test(p)) { res.writeHead(400).end('Bad player'); return; }
    const e = await cached(`${IPL}${p}/stats`, 6 * 3_600_000);
    if (e.status !== 200) { res.writeHead(502, { 'Content-Type': 'application/json' }).end('{"error":"Could not load stats"}'); return; }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=3600' });
    res.end(JSON.stringify(parseStats(e.body.toString('utf8')))); return;
  }
  // /logo/1622.svg -> team logo
  m = path.match(/^\/logo\/(\d+)\.svg$/);
  if (m) {
    const e = await cached(`${IPL}/api/team-assets?brand=ipl&pathname=static/teams/${m[1]}/icon-dark.svg`, 86_400_000);
    res.writeHead(e.status, { 'Content-Type': e.type, 'Cache-Control': 'max-age=86400' });
    res.end(e.body); return;
  }

  // /photo/1622/64377.png -> player headshot (team id, player id), resized small by their image service
  m = path.match(/^\/photo\/(\d+)\/(\d+)\.png$/);
  if (m) {
    const src = '/api/team-assets?pathname=' + encodeURIComponent(`player/8903/${m[1]}/${m[2]}.png`) + '&brand=ipl&fallback=fallback-player-men';
    const e = await cached(`${IPL}/_next/image?url=${encodeURIComponent(src)}&w=256&q=75`, 86_400_000);
    res.writeHead(e.status, { 'Content-Type': e.type, 'Cache-Control': 'max-age=86400' });
    res.end(e.body); return;
  }

  let file = path.endsWith('/') ? path + 'index.html' : path;
  file = normalize(join(root, file));
  if (!file.startsWith(normalize(root))) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': (types[extname(file)] || 'application/octet-stream') + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.log(`IPL Auction Tracker on http://localhost:${port}`));
