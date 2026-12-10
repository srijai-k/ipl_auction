// Local server for the IPL Auction Tracker: `node serve.mjs`, then open http://localhost:8099
// Serves the page and passes the official IPL auction feeds through (see lib/ipl.mjs).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from './lib/ipl.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT) || 8099;
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const path = decodeURIComponent(url.pathname);

  const r = await handle(path, url.searchParams);
  if (r) { res.writeHead(r.status, r.headers); res.end(r.body); return; }

  let file = path.endsWith('/') ? path + 'index.html' : path;
  file = normalize(join(root, file));
  if (!file.startsWith(normalize(root)) || file.includes(`${normalize('/lib/')}`)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': (types[extname(file)] || 'application/octet-stream') + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.log(`IPL Auction Tracker on http://localhost:${port}`));
