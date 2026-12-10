// Vercel function: the same IPL passthrough as serve.mjs, for the hosted site.
// vercel.json sends /api/<year>/<feed>, /api/player, /logo/* and /photo/* here,
// with the original path in ?_p= (the rest of the query string comes along).
import { handle } from '../lib/ipl.mjs';

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const path = url.searchParams.get('_p') || url.pathname;
  const r = await handle(path, url.searchParams);
  if (!r) { res.statusCode = 404; res.end('Not found'); return; }
  res.statusCode = r.status;
  for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
  res.end(r.body);
}
