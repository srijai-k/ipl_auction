/* IPL Auction Tracker — reads the official IPL auction feeds (through serve.mjs)
   and keeps refreshing on its own while the auction is live. Nothing to type in. */
(() => {
  const COLORS = { CSK: '#F9CD05', MI: '#0B5CB8', RCB: '#D1171F', KKR: '#5B2D90', SRH: '#F26522', DC: '#1F5BC4', PBKS: '#DD1F2D', RR: '#EA1A85', GT: '#3A5BA0', LSG: '#00A7E1' };
  const MAX_SQUAD = 25, MAX_OVERSEAS = 8;

  const ui = { season: localStorage.getItem('ipl-season') || '2027', tab: 'teams', team: null, player: null, soldFilter: 'all', listFilter: 'all', search: '' };
  let flash = null; // the sale shown big on the live card for a few seconds
  let data = { details: null, teams: [], sold: [], unsold: [], pool: [], status: 'loading', loadedAt: 0, error: '' };
  let squad = { team: null, players: null };
  let timer = 0;

  // ---------- helpers ----------
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = n => Math.round((n || 0) * 100) / 100;
  const money = cr => { cr = r2(cr); return cr !== 0 && Math.abs(cr) < 1 ? `₹${Math.round(cr * 100)} L` : `₹${+cr.toFixed(2)} Cr`; };
  const big = cr => { cr = r2(cr); return cr !== 0 && Math.abs(cr) < 1 ? `₹${Math.round(cr * 100)}<span class="unit">L</span>` : `₹${+cr.toFixed(2)}<span class="unit">Cr</span>`; };
  const logo = (t, cls = '') => t ? `<img class="logo ${cls}" src="/logo/${esc(t.id)}.svg" alt="${esc(t.shortName)}" loading="lazy">` : '';
  const color = short => COLORS[short] || '#E0896A';
  const teamOf = short => data.teams.find(t => t.shortName === short);
  const role = r => ({ 'All-Rounder': 'All-rounder', Wicketkeeper: 'Keeper' }[r] || r || '');
  const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

  async function getJSON(path) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    return j.data;
  }

  // ---------- "just sold": remember when we first saw each sale ----------
  const seenKey = () => `ipl-seen-${ui.season}`;
  function markSeen(sold) {
    let seen = {};
    try { seen = JSON.parse(localStorage.getItem(seenKey())) || {}; } catch {}
    const first = !localStorage.getItem(seenKey());
    const fresh = [], now = Date.now();
    for (const p of sold) {
      if (!(p.id in seen)) { seen[p.id] = first ? 0 : now; if (!first) fresh.push(p); }
    }
    localStorage.setItem(seenKey(), JSON.stringify(seen));
    for (const p of sold) p.seenAt = seen[p.id] || 0;
    return fresh;
  }

  // ---------- load ----------
  async function load() {
    if (demo.on) return; // a fake auction is running
    const y = ui.season;
    try {
      const [teams, sold, unsold, pool, details] = await Promise.all([
        getJSON(`/api/${y}/teams`),
        getJSON(`/api/${y}/sold`),
        getJSON(`/api/${y}/unsold`).catch(() => ({ players: [] })),
        getJSON(`/api/${y}/to-be-auctioned`).catch(() => ({ players: [] })),
        data.details && data.details.seasonYear == y ? data.details : getJSON(`/api/${y}/details`).catch(() => null),
      ]);
      if (y !== ui.season) return; // season changed while loading
      data = {
        details, status: liveStatus(teams.auctionStatus, details, sold.players, unsold.players),
        teams: teams.teams || [], sold: sold.players || [], unsold: unsold.players || [], pool: pool.players || [],
        loadedAt: Date.now(), error: '',
      };
      const fresh = markSeen([...data.sold, ...data.unsold]);
      if (fresh.length) {
        const p = fresh.filter(x => x.soldTeam).pop() || fresh[fresh.length - 1], t = teamOf(p.soldTeam?.shortName);
        toast(p.soldTeam ? `${logo(t, 'xs')}${esc(p.displayName)} to ${esc(p.soldTeam?.shortName)} for ${money(p.winningBid)}` : `${esc(p.displayName)} goes unsold`);
        flash = { player: p, until: Date.now() + 12000 };
        setTimeout(() => { if (flash && Date.now() >= flash.until) { flash = null; renderLive(); } }, 12100);
      }
      if (ui.team && squad.team === ui.team) loadSquad(ui.team, true);
    } catch (e) {
      data.error = "Can't reach the IPL site right now. Trying again shortly.";
    }
    render();
    schedule();
  }
  // The official status flag can lag on the day: once the start time has passed and players
  // are being sold, treat it as live whatever the flag says.
  function liveStatus(flag, details, sold, unsold) {
    const f = String(flag || 'upcoming').toLowerCase();
    if (/complete|finish|over|ended|closed/.test(f)) return 'completed';
    if (f !== 'upcoming') return f;
    const t = details?.auctionDate ? new Date(`${details.auctionDate}T${details.auctionTime || '11:00:00'}+05:30`) : null;
    return t && Date.now() >= t && ((sold || []).length || (unsold || []).length) ? 'live' : 'upcoming';
  }
  function schedule() {
    clearTimeout(timer);
    const s = data.status, t = startTime();
    // check every 8 seconds from 15 minutes before the start, even if the flag still says upcoming
    const soon = t && Date.now() >= t - 15 * 60000;
    const wait = data.error ? 15000 : s === 'completed' ? 0 : s === 'upcoming' && !soon ? 60000 : 8000;
    if (wait) timer = setTimeout(load, wait);
  }
  // Refresh right away when you come back to the tab.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - data.loadedAt > 10000 && data.status !== 'completed') load(); });

  async function loadSquad(short, quiet) {
    if (!quiet) { squad = { team: short, players: null }; renderSheet(); }
    try {
      const d = await getJSON(`/api/${ui.season}/squad?team=${encodeURIComponent(short)}`);
      if (ui.team !== short) return;
      squad = { team: short, players: [...(d.players || []), ...(demo.on ? demo.squads[short] || [] : [])] };
    } catch { if (!quiet) squad = { team: short, players: [] }; }
    renderSheet();
  }

  // ---------- status pill ----------
  function startTime() {
    const d = data.details;
    if (!d || !d.auctionDate) return null;
    return new Date(`${d.auctionDate}T${d.auctionTime || '11:00:00'}+05:30`);
  }
  function renderStatus() {
    const el = $('#status'), txt = $('#status-text');
    el.className = 'status';
    if (demo.on) { el.classList.add(data.status === 'completed' ? 'soon' : 'live'); txt.textContent = data.status === 'completed' ? 'Fake auction over' : 'Fake auction'; return; }
    if (data.status === 'loading') { txt.textContent = 'Loading'; return; }
    if (data.error && !data.teams.length) { txt.textContent = 'Offline'; return; }
    if (data.status === 'completed') { txt.textContent = 'Finished'; return; }
    if (data.status === 'upcoming') {
      el.classList.add('soon');
      const t = startTime();
      if (!t) { txt.textContent = 'Coming up'; return; }
      const ms = t - Date.now();
      if (ms <= 0) { txt.textContent = 'Starting now'; return; }
      const d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4);
      txt.textContent = d ? `Starts in ${d}d ${h}h` : h ? `Starts in ${h}h ${m}m` : `Starts in ${m}m`;
      return;
    }
    el.classList.add('live');
    const ago = Math.round((Date.now() - data.loadedAt) / 1000);
    txt.textContent = ago < 5 ? 'Live' : `Live · ${ago}s ago`;
  }
  setInterval(renderStatus, 1000);

  // ---------- teams ----------
  function renderTeams() {
    const teams = [...data.teams].sort((a, b) => b.purseRemaining - a.purseRemaining);
    const left = r2(teams.reduce((a, t) => a + t.purseRemaining, 0));
    const spots = teams.reduce((a, t) => a + Math.max(0, MAX_SQUAD - t.totalPlayers), 0);
    const when = startTime();
    $('#teams-title').innerHTML = teams.length
      ? `${money(left)} left <span class="soft">across ${teams.length} teams.</span>` : '&nbsp;';
    $('#teams-sub').textContent = data.error && !teams.length ? data.error
      : data.status === 'upcoming' && when
        ? `${plural(spots, 'spot', 'spots')} to fill. Auction on ${when.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' })}, ${when.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })} IST in ${data.details.venue || 'India'}.`
        : data.status === 'completed' ? `${plural(data.sold.length, 'player', 'players')} were sold. The auction is over.`
        : `${plural(data.sold.length, 'player', 'players')} sold so far. ${plural(spots, 'spot', 'spots')} still open.`;

    const maxPurse = Math.max(...teams.map(t => t.purseTotal || 0), 1);
    const freshTeams = new Set(data.sold.filter(p => p.seenAt && Date.now() - p.seenAt < 180000).map(p => p.soldTeam?.shortName));
    $('#team-grid').innerHTML = teams.map((t, i) => {
      const spotsLeft = Math.max(0, MAX_SQUAD - t.totalPlayers);
      return `<button class="tcard" data-team="${esc(t.shortName)}" style="--tc:${color(t.shortName)};animation-delay:${i * 30}ms">
        ${freshTeams.has(t.shortName) ? '<span class="t-new">Just bought</span>' : ''}
        <div class="t-head">${logo(t)}<div><div class="t-short">${esc(t.shortName)}</div><div class="t-full">${esc(t.name)}</div></div>${freshTeams.has(t.shortName) ? '' : '<span class="t-go">›</span>'}</div>
        <div class="t-purse num">${big(t.purseRemaining)}</div>
        <div class="t-cap">left of ${money(t.purseTotal)}</div>
        <div class="bar"><i style="width:${(t.purseRemaining / maxPurse * 100).toFixed(1)}%"></i></div>
        <div class="t-facts"><span><b>${t.totalPlayers}</b> players</span><span><b>${spotsLeft}</b> spots left</span></div>
      </button>`;
    }).join('') || (data.error ? `<p class="empty">${esc(data.error)}</p>` : '');
  }
  $('#team-grid').addEventListener('click', e => { const c = e.target.closest('.tcard'); if (c) openTeam(c.dataset.team); });

  // ---------- players you can tap ----------
  const people = new Map(); // id -> everything we know about him, merged across feeds
  const tap = p => { const k = String(p.id); people.set(k, { ...(people.get(k) || {}), ...p }); return `data-pid="${esc(k)}"`; };

  // ---------- player photos ----------
  // The IPL site keeps a headshot per player under their team. Players new to the
  // IPL have none, so they get their initials.
  // A traded player may not have a photo under his new team yet, so try his old team next.
  // Extra photos for players the IPL site has none for: BCCI domestic profiles, then free Wikimedia Commons photos.
  let extraPhotos = {};
  fetch('/photos.json').then(r => r.ok ? r.json() : {}).then(m => { extraPhotos = m || {}; if (data.teams.length) render(); }).catch(() => {});
  function photoSrcs(p) {
    const ipl = p.cricvizId ? [...new Set([p.team?.id, p.soldTeam?.id, p.previousTeam?.id].filter(Boolean))].map(t => `/photo/${t}/${p.cricvizId}.png`) : [];
    const x = extraPhotos[p.id];
    // photos added by hand to the photos/ folder win over everything else
    if (x?.file) return [`/photos/${x.file.split('/').map(encodeURIComponent).join('/')}`, ...ipl];
    const more = !x ? [] : x.bcci ? [`/photo/bcci/${x.bcci}.png`] : x.commons ? [`https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(x.commons)}?width=400`] : [];
    return [...ipl, ...more];
  }
  const imgTag = (p, cls, alt = '') => { const [a, ...rest] = photoSrcs(p); return a ? `<img${cls ? ` class="${cls}"` : ''} src="${a}" data-next="${rest.join(' ')}" alt="${alt}" loading="lazy" onerror="nextPhoto(this)">` : ''; };
  window.nextPhoto = img => { const [n, ...rest] = (img.dataset.next || '').split(' ').filter(Boolean); if (n) { img.dataset.next = rest.join(' '); img.src = n; } else img.remove(); };
  const initials = n => esc((n || '').split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase());
  function photo(p, cls = '') {
    return `<span class="ph ${cls}"><b>${initials(p.displayName)}</b>${imgTag(p)}</span>`;
  }
  const bigPhoto = p => `<span class="lv-initials">${initials(p.displayName)}</span>${imgTag(p, 'lv-photo', esc(p.displayName))}`;

  // ---------- live card on the home page ----------
  // Who is up now, what he is going for, and who he was sold to.
  // The official feed gives sold/unsold the moment the hammer falls; if it also
  // starts carrying a live bid on the day, it is shown as it changes.
  const LIVE_STATUS = /live|in[_-]?auction|on[_-]?auction|bidding|current|ongoing|in[_-]?progress/i;
  const bidOf = p => p.currentBid ?? p.liveBid ?? p.highestBid ?? p.currentPrice ?? null;
  const bidTeamOf = p => p.currentBidTeam || p.biddingTeam || p.highestBidder || p.leadingTeam || null;
  // The official feed doesn't say who is under the hammer, and the order inside a set is drawn
  // on the day, so (outside the fake auction) we show the set in play and who's left in it.
  function upNow() {
    const sorted = [...data.pool].sort((a, b) => ((a.setNo ?? 1e9) - (b.setNo ?? 1e9)) || ((a.lotNo || 1e9) - (b.lotNo || 1e9)));
    const marked = sorted.find(p => LIVE_STATUS.test(p.status || '') || bidOf(p) != null);
    if (marked || demo.on || sorted[0]?.setNo == null) return { now: marked || sorted[0] || null, next: sorted.filter(p => p !== (marked || sorted[0])).slice(0, 3) };
    // the set in play is the latest one getting results; players skipped in earlier sets
    // (held back or withdrawn) stay in the feed and mustn't pin the card to an old set
    const lastDone = Math.max(-Infinity, ...[...data.sold, ...data.unsold].map(p => p.setNo).filter(n => n != null));
    const no = sorted.some(p => p.setNo === lastDone) ? lastDone : (sorted.find(p => p.setNo > lastDone) || sorted[0]).setNo;
    const inSet = sorted.filter(p => p.setNo === no);
    const nextSet = sorted.filter(p => p.setNo > no);
    return { set: { no, players: inSet, nextNo: nextSet[0]?.setNo, nextRole: setRole(nextSet.filter(p => p.setNo === nextSet[0]?.setNo)) }, now: null, next: [] };
  }
  function setRole(ps) {
    const r = [...new Set(ps.map(p => role(p.role)))];
    return r.length === 1 ? r[0] + (ps.length > 1 ? 's' : '') : 'mixed';
  }
  // The right side of the live card: his photo with the team bidding (or that bought him)
  // centred behind it. Animations are timed from when things changed, not from each redraw,
  // so a new bid never restarts them: the photo eases in once, logos crossfade slowly.
  const FADE = 1400;
  const fig = { pid: null, pidAt: 0, team: null, prev: null, at: 0, from: 1 };
  function figure(p, t) {
    const now = Date.now(), short = t?.shortName || null;
    if (p.id !== fig.pid) Object.assign(fig, { pid: p.id, pidAt: now, team: short, prev: null, at: now });
    // the old logo fades out from wherever it had got to, so nothing jumps
    else if (short !== fig.team) Object.assign(fig, { prev: fig.team, from: fig.team ? Math.min(1, (now - fig.at) / FADE) : 0, team: short, at: now });
    const since = now - fig.at, d = ms => `animation-delay:-${ms}ms`;
    const logoImg = (sh, cls) => { const tm = teamOf(sh); return tm ? `<img class="lv-teamlogo lv-anim ${cls}" style="${d(since)}${cls === 'out' ? `;--from:${fig.from.toFixed(3)}` : ''}" src="/logo/${esc(tm.id)}.svg" alt="">` : ''; };
    const logos = (fig.prev && since < FADE ? logoImg(fig.prev, 'out') : '') + (fig.team ? logoImg(fig.team, 'in') : '');
    const photo = imgTag(p, 'lv-photo lv-anim', esc(p.displayName)).replace('<img ', `<img style="${d(now - fig.pidAt)}" `);
    return `<span class="lv-fig${photo ? ' has-photo' : ''}">${logos}${photo}</span>${fig.team || photo ? '' : `<span class="lv-initials">${initials(p.displayName)}</span>`}`;
  }
  function renderLive() {
    const el = $('#live');
    if (!data.teams.length) { el.innerHTML = ''; return; }
    const { now, next, set } = upNow();
    const latest = [...data.sold, ...data.unsold].sort((a, b) => (b.seenAt - a.seenAt) || ((b.winningBid || 0) - (a.winningBid || 0))).slice(0, 5);
    const when = startTime();
    const isLive = data.status !== 'upcoming' && data.status !== 'completed';
    const f = flash && Date.now() < flash.until ? flash.player : null;

    let main;
    if (f && !f.soldTeam) {
      main = `<div class="lv-main sold" ${tap(f)}>${figure(f, null)}
        <p class="lv-k"><span class="hammer unsold">Unsold</span></p>
        <h2 class="lv-name">${esc(f.displayName)}</h2>
        <p class="lv-meta">${esc(role(f.role))} · ${esc(f.nationality)}</p>
        <div class="lv-price num soft">${big(f.basePrice)}</div>
        <p class="lv-cap">base price · no team bid</p>
      </div>`;
    } else if (f) {
      const t = teamOf(f.soldTeam?.shortName);
      main = `<div class="lv-main sold" ${tap(f)}>${figure(f, t)}
        <p class="lv-k"><span class="hammer">Sold</span></p>
        <h2 class="lv-name">${esc(f.displayName)}</h2>
        <p class="lv-meta">${esc(role(f.role))} · ${esc(f.nationality)}</p>
        <div class="lv-price num">${big(f.winningBid)}</div>
        <div class="lv-to">${logo(t, 'sm')}<span>to <b>${esc(t?.name || f.soldTeam?.shortName)}</b></span></div>
      </div>`;
    } else if (set && data.status !== 'completed') {
      main = `<div class="lv-main lv-set">
        <p class="lv-k">${isLive ? '<span class="pulse"></span>In play now' : 'First up'} · set ${esc(set.no)}</p>
        <h2 class="lv-name">${esc(setRole(set.players))}</h2>
        <p class="lv-meta">${plural(set.players.length, 'player', 'players')} left in this set, in an order drawn on the day</p>
        <ul class="lv-setlist">${set.players.map(p => `<li ${tap(p)}>${photo(p)}<div><div class="who">${esc(p.displayName)}</div><div class="meta">${esc(p.nationality)} · base ${money(p.basePrice)}</div></div></li>`).join('')}</ul>
        ${set.nextNo != null ? `<p class="lv-next">Then set ${esc(set.nextNo)}: ${esc(set.nextRole)}</p>` : ''}
      </div>`;
    } else if (now && data.status !== 'completed') {
      const bid = bidOf(now), bt = bidTeamOf(now), btTeam = bt && teamOf(bt.shortName || bt);
      main = `<div class="lv-main" ${tap(now)}>${figure(now, btTeam)}
        <p class="lv-k">${isLive ? '<span class="pulse"></span>On the block now' : 'First up'}${now.lotNo ? ` · lot ${esc(now.lotNo)}` : ''}</p>
        <h2 class="lv-name">${esc(now.displayName)}</h2>
        <p class="lv-meta">${esc(role(now.role))} · ${esc(now.nationality)}${now.isOverseas ? ' · overseas' : ''}</p>
        <div class="lv-price num">${big(bid ?? now.basePrice)}</div>
        <p class="lv-cap">${bid != null ? (btTeam ? `current bid · ${logo(btTeam, 'xs')} ${esc(btTeam.shortName)}` : 'current bid') : isLive ? 'base price · bidding now' : `base price · bidding starts ${when ? when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) + ', ' + when.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : 'soon'}`}</p>
        ${next.length ? `<p class="lv-next">Then: ${next.map(p => esc(p.displayName)).join(' · ')}</p>` : ''}
      </div>`;
    } else if (latest[0]) {
      const top = [...data.sold].sort((a, b) => b.winningBid - a.winningBid)[0], t = teamOf(top.soldTeam?.shortName);
      main = `<div class="lv-main sold" ${tap(top)}>${figure(top, t)}
        <p class="lv-k">Biggest buy</p>
        <h2 class="lv-name">${esc(top.displayName)}</h2>
        <p class="lv-meta">${esc(role(top.role))} · ${esc(top.nationality)}</p>
        <div class="lv-price num">${big(top.winningBid)}</div>
        <div class="lv-to">${logo(t, 'sm')}<span>to <b>${esc(t?.name || top.soldTeam?.shortName)}</b></span></div>
      </div>`;
    } else { main = ''; }

    const feed = latest.length ? latest.map(p => {
      const t = teamOf(p.soldTeam?.shortName);
      return `<li ${tap(p)} class="${p.seenAt && Date.now() - p.seenAt < 180000 ? 'fresh' : ''}${p.soldTeam ? '' : ' unsold'}">${photo(p)}
        <div><div class="who">${esc(p.displayName)}</div><div class="meta">${p.soldTeam ? `to ${esc(p.soldTeam.shortName)}` : 'unsold'}</div></div>
        <div class="amt num">${p.soldTeam ? money(p.winningBid) : '—'}</div></li>`;
    }).join('') : '';
    // the card's colour fades into the team bidding (or the buyer): set on the box that stays, so it can transition
    const who = f ? f.soldTeam?.shortName : now && data.status !== 'completed' ? bidTeamOf(now)?.shortName : latest[0] ? [...data.sold].sort((a, b) => b.winningBid - a.winningBid)[0].soldTeam?.shortName : null;
    el.style.setProperty('--tc', who ? color(who) : '#E0896A');
    // only animate when something new is shown (new player, a sale), not on every bid
    const key = (f ? 'sold:' + f.id : set ? 'set:' + set.no + ':' + set.players.length : now ? 'up:' + now.id : 'top') + '|' + latest.map(p => p.id).join(',');
    el.classList.toggle('still', key === renderLive.key); renderLive.key = key;
    el.innerHTML = `${main}
      <div class="lv-feed">
        <p class="lv-k">${data.status === 'completed' ? 'Top sales' : 'Latest results'}</p>
        ${feed ? `<ol class="rows">${feed}</ol>` : `<p class="lv-empty">Sales show up here as they happen.</p>`}
        ${latest.length ? '<button class="lv-all" data-go="sold">See all sold ›</button>' : '<button class="lv-all" data-go="list">See the full auction list ›</button>'}
      </div>`;
  }
  $('#live').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) setTab(b.dataset.go); });

  // ---------- one team ----------
  // The sheet grows out of the card you tapped and shrinks back into it (like Tint's Morph).
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const cardOf = short => document.querySelector(`.tcard[data-team="${CSS.escape(short)}"]`);
  const TEAM = { sheet: '#team-sheet', body: '#team-body', close: '#team-close', back: '#team-back' };
  const PLAYER = { sheet: '#player-sheet', body: '#player-body', close: '#player-close', back: '#player-back' };
  // Grows a page out of what you tapped, or shrinks it back. done runs at the end.
  function morph(open, card, done, ids = TEAM) {
    const sheet = $(ids.sheet), body = $(ids.body);
    if (sheet._m) { const m = sheet._m; sheet._m = null; m.onfinish = null; m.cancel(); }
    sheet._c?.(); // finish the last one's tidy-up now, so we measure the real sheet
    if (!card || !card.isConnected || calm.matches || !sheet.animate) {
      // nothing to grow out of: a quick fade instead
      if (sheet.animate && !calm.matches) sheet.animate(open ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], 200).onfinish = () => done?.();
      else done?.();
      return;
    }
    sheet.getAnimations().forEach(x => x.cancel());
    const to = sheet.getBoundingClientRect(), from = card.getBoundingClientRect();
    if (!from.width) { done?.(); return; }
    const r = parseFloat(getComputedStyle(card).borderTopLeftRadius) || 20;
    // The page sits still at full size; a rounded window over it opens from the card (like Tint).
    const a = { clipPath: `inset(${from.top - to.top}px ${to.right - from.right}px ${to.bottom - from.bottom}px ${from.left - to.left}px round ${r}px)` };
    const b = { clipPath: 'inset(0px 0px 0px 0px round 0px)' };
    sheet.classList.add('morphing'); card.style.visibility = 'hidden';
    // what you tapped, fading out as the page grows over it
    let cover = card.cloneNode(true); cover.style.visibility = ''; cover.removeAttribute('id');
    if (card.tagName === 'LI') { const ol = document.createElement('ol'); ol.className = 'rows'; ol.append(cover); cover = ol; }
    cover.classList.add('morph-cover');
    if (card.style.getPropertyValue('--tc')) cover.style.setProperty('--tc', card.style.getPropertyValue('--tc'));
    const place = { left: from.left - to.left + 'px', top: from.top - to.top + sheet.scrollTop + 'px', right: 'auto', bottom: 'auto', width: from.width + 'px', height: from.height + 'px' };
    for (const [k, v] of Object.entries(place)) cover.style.setProperty(k, v, 'important');
    sheet.append(cover);
    const opts = open ? { duration: 520, easing: 'cubic-bezier(.32,.72,0,1)' } : { duration: 360, easing: 'cubic-bezier(.4,0,.2,1)' };
    const fade = { duration: opts.duration, easing: 'linear' }; // fades keep an even pace, separate from the size curve
    const m = sheet._m = sheet.animate(open ? [a, b] : [b, a], opts);
    body.animate(open ? [{ opacity: 0 }, { opacity: 0, offset: .2 }, { opacity: 1, offset: .6 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0, offset: .5 }, { opacity: 0 }], fade);
    $(ids.close).animate(open ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], fade);
    cover.animate(open ? [{ opacity: 1 }, { opacity: 1, offset: .08 }, { opacity: 0, offset: .4 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 0, offset: .6 }, { opacity: 1 }], fade);
    $(ids.back).animate(open ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], fade);
    sheet._c = () => { sheet._c = null; sheet._m = null; cover.remove(); sheet.classList.remove('morphing'); card.style.visibility = ''; done?.(); };
    m.onfinish = () => sheet._c?.();
  }
  function openTeam(short) {
    ui.team = short;
    $('#team-back').hidden = false; $('#team-sheet').hidden = false; document.body.classList.add('locked');
    $('#team-sheet').scrollTop = 0;
    renderGlow(); loadSquad(short); renderSheet();
    morph(true, cardOf(short));
  }
  function closeTeam() {
    const short = ui.team; if (!short) return;
    ui.team = null; renderGlow();
    const hide = () => { if (ui.team) return; $('#team-back').hidden = true; $('#team-sheet').hidden = true; if (!ui.player) document.body.classList.remove('locked'); };
    morph(false, cardOf(short), hide);
  }
  $('#team-close').addEventListener('click', closeTeam);
  $('#team-back').addEventListener('click', closeTeam);
  document.addEventListener('keydown', e => { if (e.key !== 'Escape') return; if (ui.player) closePlayer(); else if (ui.team) closeTeam(); });

  function playerRow(p) {
    return `<li ${tap(p)}>${photo(p)}
      <div><div class="who">${esc(p.displayName)}${p.isOverseas ? '<span class="tag">✈ Overseas</span>' : ''}${p.rtmUsed ? '<span class="tag">RTM</span>' : ''}${p.squadStatus === 'traded' && p.previousTeam ? `<span class="tag">Traded from ${esc(p.previousTeam.shortName)}</span>` : ''}</div>
      <div class="meta">${esc(role(p.role))} · ${esc(p.nationality)}</div></div>
      <div class="amt num">${money(p.winningBid)}</div></li>`;
  }

  function renderSheet() {
    if (!ui.team) return;
    const t = teamOf(ui.team); if (!t) return;
    $('#team-sheet').style.setProperty('--tc', color(t.shortName));
    const atAuction = r2((t.purseSpent || 0) - (t.retainedSpent || 0));
    const players = squad.team === ui.team ? squad.players : null;
    const bought = players ? players.filter(p => p.squadStatus === 'new').sort((a, b) => b.winningBid - a.winningBid) : [];
    const kept = players ? players.filter(p => p.squadStatus !== 'new').sort((a, b) => b.winningBid - a.winningBid) : [];
    $('#team-body').innerHTML = `
      <div class="ts-head">${logo(t)}<div><h2>${esc(t.name)}</h2><p>${esc(t.shortName)}</p></div></div>
      <div class="ts-purse num">${big(t.purseRemaining)}</div>
      <p class="ts-cap">left to spend, out of ${money(t.purseTotal)}</p>
      <div class="facts">
        <div class="fact"><div class="k">Spent at auction</div><div class="v num">${big(atAuction)}</div></div>
        <div class="fact"><div class="k">Players</div><div class="v num">${t.totalPlayers}<small> / ${MAX_SQUAD}</small></div></div>
        <div class="fact"><div class="k">Overseas</div><div class="v num">${t.overseas}<small> / ${MAX_OVERSEAS}</small></div></div>
        <div class="fact"><div class="k">Spots left</div><div class="v num">${Math.max(0, MAX_SQUAD - t.totalPlayers)}</div></div>
      </div>
      ${players === null ? `<p class="empty">Loading players…</p>` : `
        <p class="label">Bought at this auction · ${bought.length}</p>
        ${bought.length ? `<ol class="rows">${bought.map(playerRow).join('')}</ol>` : `<p class="empty" style="padding-top:0">No one yet.</p>`}
        <p class="label">Already in the squad · ${kept.length}</p>
        ${kept.length ? `<ol class="rows">${kept.map(playerRow).join('')}</ol>` : `<p class="empty" style="padding-top:0">None.</p>`}
      `}`;
  }

  // ---------- sold ----------
  function renderSold() {
    const total = r2(data.sold.reduce((a, p) => a + (p.winningBid || 0), 0));
    $('#sold-title').innerHTML = data.sold.length
      ? `${plural(data.sold.length, 'player', 'players')} sold <span class="soft">for ${money(total)}.</span>`
      : `Nothing sold <span class="soft">yet.</span>`;
    const when = startTime();
    $('#sold-sub').textContent = data.sold.length
      ? (data.status === 'completed' ? 'The auction is over.' : 'Updates by itself while the auction is on.')
      : data.status === 'upcoming' && when ? `Players show up here the moment they're sold, from ${when.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' })}.` : '';

    const teams = [...data.teams].sort((a, b) => a.shortName.localeCompare(b.shortName));
    $('#sold-filter').hidden = !data.sold.length;
    $('#sold-filter').innerHTML = `<button class="all ${ui.soldFilter === 'all' ? 'on' : ''}" data-f="all">All</button>` +
      teams.map(t => `<button data-f="${esc(t.shortName)}" class="${ui.soldFilter === t.shortName ? 'on' : ''}">${logo(t, 'xs')}${esc(t.shortName)}</button>`).join('');

    const list = data.sold
      .filter(p => ui.soldFilter === 'all' || p.soldTeam?.shortName === ui.soldFilter)
      .sort((a, b) => (b.seenAt - a.seenAt) || (b.winningBid - a.winningBid));
    $('#sold-list').innerHTML = list.map(p => {
      const t = teamOf(p.soldTeam?.shortName);
      return `<li ${tap(p)} class="${p.seenAt && Date.now() - p.seenAt < 180000 ? 'fresh' : ''}">${photo(p)}
        <div><div class="who">${esc(p.displayName)}${p.isOverseas ? '<span class="tag">Overseas</span>' : ''}${p.rtmUsed ? '<span class="tag">RTM</span>' : ''}</div>
        <div class="meta">${esc(p.soldTeam?.shortName)} · ${esc(role(p.role))} · ${esc(p.nationality)}</div></div>
        <div class="amt num">${money(p.winningBid)}<small>base ${money(p.basePrice)}</small></div></li>`;
    }).join('');

    $('#unsold-wrap').hidden = !data.unsold.length || ui.soldFilter !== 'all';
    $('#unsold-list').innerHTML = data.unsold.map(p => `<li ${tap(p)}>${photo(p)}
      <div><div class="who">${esc(p.displayName)}</div><div class="meta">${esc(role(p.role))} · ${esc(p.nationality)}</div></div>
      <div class="amt num" style="color:var(--ink-42)">${money(p.basePrice)}<small>base</small></div></li>`).join('');
  }
  $('#sold-filter').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { ui.soldFilter = b.dataset.f; renderSold(); } });

  // ---------- full auction list ----------
  function renderList() {
    const all = [
      ...data.pool.map(p => ({ ...p, _s: 'tocome' })),
      ...data.sold.map(p => ({ ...p, _s: 'sold' })),
      ...data.unsold.map(p => ({ ...p, _s: 'unsold' })),
    ];
    const counts = { all: all.length, tocome: data.pool.length, sold: data.sold.length, unsold: data.unsold.length };
    $('#list-title').innerHTML = all.length ? `${plural(all.length, 'player', 'players')} <span class="soft">in the auction.</span>` : 'No list <span class="soft">yet.</span>';
    $('#list-sub').textContent = all.length ? `${counts.tocome} to come · ${counts.sold} sold · ${counts.unsold} unsold` : '';
    const F = [['all', 'All'], ['tocome', 'To come'], ['sold', 'Sold'], ['unsold', 'Unsold']];
    $('#list-filter').innerHTML = F.filter(([k]) => k === 'all' || counts[k]).map(([k, l]) =>
      `<button class="all ${ui.listFilter === k ? 'on' : ''}" data-f="${k}">${l} · ${counts[k]}</button>`).join('');
    $('#list-search').hidden = !all.length;
    const q = ui.search.trim().toLowerCase();
    const list = all
      .filter(p => ui.listFilter === 'all' || p._s === ui.listFilter)
      .filter(p => !q || p.displayName.toLowerCase().includes(q) || (p.nationality || '').toLowerCase().includes(q) || role(p.role).toLowerCase().includes(q) || (p.soldTeam?.shortName || '').toLowerCase() === q);
    const order = { tocome: 0, sold: 1, unsold: 2 };
    list.sort((a, b) => (order[a._s] - order[b._s]) || ((a.lotNo || 1e9) - (b.lotNo || 1e9)) || ((b.winningBid || 0) - (a.winningBid || 0)));
    const groups = new Map();
    for (const p of list) {
      const k = p._s === 'tocome' ? `Set ${p.setNo ?? p.setNumber ?? '–'}` : p._s === 'sold' ? 'Sold' : 'Unsold';
      if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p);
    }
    $('#list-body').innerHTML = [...groups].map(([g, ps]) => `<p class="set-title">${esc(g)} · ${ps.length}</p>
      <ol class="rows">${ps.map(p => {
        const t = p._s === 'sold' ? teamOf(p.soldTeam?.shortName) : null;
        const right = p._s === 'sold' ? `<div class="amt num">${money(p.winningBid)}<small>to ${esc(p.soldTeam?.shortName)}</small></div>`
          : p._s === 'unsold' ? `<div class="amt num dim">Unsold<small>base ${money(p.basePrice)}</small></div>`
          : `<div class="amt num">${money(p.basePrice)}<small>base</small></div>`;
        return `<li ${tap(p)}>${photo(p)}
          <div><div class="who">${esc(p.displayName)}${p.isOverseas ? '<span class="tag">Overseas</span>' : ''}</div>
          <div class="meta">${esc(role(p.role))} · ${esc(p.nationality)}${p.capped === false ? ' · uncapped' : ''}</div></div>${right}</li>`;
      }).join('')}</ol>`).join('')
      || (q ? `<p class="empty">No one matches “${esc(ui.search)}”.</p>` : '');
  }
  $('#list-search').addEventListener('input', e => { ui.search = e.target.value; renderList(); });
  $('#list-filter').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { ui.listFilter = b.dataset.f; renderList(); } });

  // ---------- season ----------
  $('#season').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.dataset.y === ui.season) return;
    if (demo.on) stopDemo();
    ui.season = b.dataset.y; localStorage.setItem('ipl-season', ui.season);
    data = { details: null, teams: [], sold: [], unsold: [], pool: [], status: 'loading', loadedAt: 0, error: '' };
    ui.soldFilter = 'all'; ui.listFilter = 'all'; flash = null; if (ui.player) closePlayer(); if (ui.team) closeTeam();
    render(); load();
  });

  // ---------- player page ----------
  const stats = new Map(); // profile path -> stats | 'loading' | 'error'
  function openPlayer(id, from) {
    if (!people.has(id)) return;
    ui.player = id;
    $('#player-back').hidden = false; $('#player-sheet').hidden = false; document.body.classList.add('locked');
    $('#player-sheet').scrollTop = 0;
    renderPlayer(); renderGlow();
    slideSheet(true);
    const p = people.get(id);
    if (p.profilePath && !stats.has(p.profilePath)) {
      stats.set(p.profilePath, 'loading');
      fetch('/api/player?p=' + encodeURIComponent(p.profilePath)).then(r => r.ok ? r.json() : Promise.reject())
        .then(s => stats.set(p.profilePath, s), () => stats.set(p.profilePath, 'error'))
        .then(() => { if (ui.player === id) renderPlayer(); });
    } else if (stats.get(p.profilePath) === 'error') {
      stats.delete(p.profilePath);
    }
  }
  // The player sheet rises from the bottom of the screen (a bar that opens), not a full page.
  function slideSheet(open, done) {
    const sheet = $('#player-sheet'), back = $('#player-back');
    sheet.getAnimations().forEach(x => x.cancel()); back.getAnimations().forEach(x => x.cancel());
    if (calm.matches || !sheet.animate) { done?.(); return; }
    const opts = open ? { duration: 460, easing: 'cubic-bezier(.32,.72,0,1)' } : { duration: 280, easing: 'cubic-bezier(.4,0,1,1)' };
    const down = 'translate(-50%, 100%)', up = 'translate(-50%, 0)';
    const m = sheet.animate(open ? [{ transform: down }, { transform: up }] : [{ transform: up }, { transform: down }], opts);
    back.animate(open ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], { duration: opts.duration, easing: 'linear' });
    m.onfinish = () => done?.();
  }
  function closePlayer() {
    const id = ui.player; if (!id) return;
    ui.player = null; renderGlow();
    const q = `[data-pid="${CSS.escape(id)}"]`;
    const from = $('#team-sheet').hidden ? document.querySelector(`.view.active ${q}`) : document.querySelector(`#team-sheet ${q}`);
    const hide = () => { if (ui.player) return; $('#player-back').hidden = true; $('#player-sheet').hidden = true; if (!ui.team) document.body.classList.remove('locked'); };
    slideSheet(false, hide);
  }
  $('#player-close').addEventListener('click', closePlayer);
  $('#player-back').addEventListener('click', closePlayer);
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-pid]');
    if (el && !el.closest('#player-sheet') && !el.closest('.morph-cover')) openPlayer(el.dataset.pid, el);
  });

  const SHORT = { 'Chennai Super Kings': 'CSK', 'Mumbai Indians': 'MI', 'Royal Challengers Bengaluru': 'RCB', 'Royal Challengers Bangalore': 'RCB', 'Kolkata Knight Riders': 'KKR',
    'Sunrisers Hyderabad': 'SRH', 'Delhi Capitals': 'DC', 'Delhi Daredevils': 'DD', 'Punjab Kings': 'PBKS', 'Kings XI Punjab': 'KXIP', 'Rajasthan Royals': 'RR',
    'Gujarat Titans': 'GT', 'Lucknow Super Giants': 'LSG', 'Deccan Chargers': 'DCG', 'Pune Warriors': 'PWI', 'Rising Pune Supergiant': 'RPS', 'Rising Pune Supergiants': 'RPS', 'Gujarat Lions': 'GL', 'Kochi Tuskers Kerala': 'KTK' };
  const shortTeam = name => SHORT[name] || (name || '').split(' ').map(w => w[0]).join('').toUpperCase();
  // turn {cols, rows} into objects keyed by column name
  const tableRows = t => t ? t.rows.map(r => Object.fromEntries(t.cols.map((c, i) => [c, r[i]]))) : [];
  const num = v => Number(String(v ?? '').replace('*', '')) || 0;

  function priceLine(p) {
    const team = teamOf(p.soldTeam?.shortName || p.team?.shortName);
    const tn = esc(team?.name || p.soldTeam?.shortName || p.team?.shortName || '');
    if (p.status === 'sold' || p.soldTeam) return `Sold to <b>${tn}</b> for <b>${money(p.winningBid)}</b>${p.basePrice ? ` <span class="soft">· base ${money(p.basePrice)}</span>` : ''}`;
    if (p.status === 'unsold') return `Unsold <span class="soft">· base ${money(p.basePrice)}</span>`;
    if (p.squadStatus === 'retained') return `Retained by <b>${tn}</b> for <b>${money(p.winningBid)}</b>`;
    if (p.squadStatus === 'traded') return `Traded to <b>${tn}</b>${p.previousTeam ? ` from ${esc(p.previousTeam.shortName)}` : ''} · <b>${money(p.winningBid)}</b>`;
    if (p.squadStatus === 'new') return `Bought by <b>${tn}</b> for <b>${money(p.winningBid)}</b>`;
    if (p.basePrice != null) return `Up for auction · base price <b>${money(p.basePrice)}</b>${p.lotNo ? ` <span class="soft">· set ${esc(p.setNo)}, lot ${esc(p.lotNo)}</span>` : ''}`;
    return '';
  }

  function renderPlayer() {
    const p = people.get(ui.player); if (!p) return;
    const team = teamOf(p.soldTeam?.shortName || p.team?.shortName || p.previousTeam?.shortName);
    $('#player-sheet').style.setProperty('--tc', color(team?.shortName));
    const s = p.profilePath ? stats.get(p.profilePath) : null;
    const tags = [p.isOverseas ? '✈ Overseas' : '', p.capped === false ? 'Uncapped' : p.capped ? 'Capped' : '', p.age ? `${p.age} years old` : ''].filter(Boolean);
    const bioList = rows => `<dl class="bio">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;

    let body = '';
    if (!p.profilePath) body = `<p class="pp-note">New to the IPL, so there are no IPL stats yet.</p>`;
    else if (s === 'loading' || !s) body = `<p class="pp-note">Loading stats…</p>`;
    else if (s === 'error') body = `<p class="pp-note">Couldn't load stats from the IPL site. Close and try again in a bit.</p>`;
    else {
      const bat = tableRows(s.batting), bowl = tableRows(s.bowling);
      const batCareer = bat.find(r => r.Year === 'Career'), bowlCareer = bowl.find(r => r.Year === 'Career');
      const batSeasons = bat.filter(r => r.Year !== 'Career'), bowlSeasons = bowl.filter(r => r.Year !== 'Career');
      const bowls = !!bowlCareer && num(bowlCareer.Balls) > 0;
      const bats = !!batCareer && (num(batCareer.BF) > 0 || num(batCareer.Runs) > 0);
      const fact = (k, v) => `<div class="fact"><div class="k">${k}</div><div class="v num">${esc(v || '–')}</div></div>`;
      const matches = num(batCareer?.Matches || bowlCareer?.Matches);
      const batBlock = bats ? `<p class="label">Batting</p><div class="facts">
          ${fact('Runs', batCareer.Runs)}${fact('Average', batCareer['Avg.'])}${fact('Strike rate', batCareer['S/R'])}${fact('Best', batCareer.HS)}
          ${fact('50s / 100s', `${batCareer['50']} / ${batCareer['100']}`)}${fact('Fours', batCareer['4s'])}${fact('Sixes', batCareer['6s'])}${fact('Catches', batCareer.CT)}</div>` : '';
      const bowlBlock = bowls ? `<p class="label">Bowling</p><div class="facts">
          ${fact('Wickets', bowlCareer.Wickets)}${fact('Economy', bowlCareer['Econ.'])}${fact('Average', bowlCareer['Avg.'])}${fact('Best', bowlCareer.BBM)}</div>` : '';
      const bowlerFirst = /bowl/i.test(p.role || '');
      const maxRuns = Math.max(1, ...batSeasons.map(r => num(r.Runs))), maxW = Math.max(1, ...bowlSeasons.map(r => num(r.Wickets)));
      const years = [...new Set([...batSeasons, ...bowlSeasons].map(r => r.Year))].sort((a, b) => b - a);
      const seasons = years.map(y => {
        const b = batSeasons.find(r => r.Year === y), w = bowlSeasons.find(r => r.Year === y), any = b || w;
        return `<li><span class="yr num">${esc(y)}</span><span class="tm">${esc(shortTeam(any.Team))}</span><span class="mt num">${esc(any.Matches)}<small> m</small></span>
          ${bats ? `<span class="sv"><i style="width:${(num(b?.Runs) / maxRuns * 100).toFixed(0)}%"></i><b class="num">${esc(b?.Runs ?? '0')}</b><small> runs</small></span>` : ''}
          ${bowls ? `<span class="sv w"><i style="width:${(num(w?.Wickets) / maxW * 100).toFixed(0)}%"></i><b class="num">${esc(w?.Wickets ?? '0')}</b><small> wkts</small></span>` : ''}</li>`;
      }).join('');
      const bio = s.bio || {};
      const bioRows = [['Born', bio.Born], ['Bats', bio['Batting Style']], ['Bowls', bio['Bowling Style']], ['IPL debut', bio['IPL Debut']]].filter(([, v]) => v && v !== '-');
      body = matches ? `
        <div class="pp-hero-stats"><div><div class="num big1">${matches}</div><div class="k">IPL matches</div></div>
          ${bats ? `<div><div class="num big1">${esc(batCareer.Runs)}</div><div class="k">runs</div></div>` : ''}
          ${bowls ? `<div><div class="num big1">${esc(bowlCareer.Wickets)}</div><div class="k">wickets</div></div>` : ''}</div>
        ${bowlerFirst ? bowlBlock + batBlock : batBlock + bowlBlock}
        ${seasons ? `<p class="label">Season by season</p><ol class="seasons">${seasons}</ol>` : ''}
        ${bioRows.length ? `<p class="label">About</p>${bioList(bioRows)}` : ''}
        <p class="pp-src">Stats from iplt20.com</p>`
        : `<p class="pp-note">Hasn't played an IPL match yet.</p>${bioRows.length ? bioList(bioRows) : ''}`;
    }
    $('#player-body').innerHTML = `
      <div class="pp-head">
        <div class="pp-photo"><span class="pp-ini">${initials(p.displayName)}</span>${imgTag(p, 'pp-img', esc(p.displayName))}</div>
        <div class="pp-id">
          <p class="pp-team">${team ? logo(team, 'xs') + ' ' + esc(team.name) : ''}</p>
          <h2 class="pp-name">${esc(p.displayName)}</h2>
          <p class="pp-meta">${esc(role(p.role))} · ${esc(p.nationality)}</p>
          ${tags.length ? `<p class="pp-tags">${tags.map(t => `<span class="tag">${t}</span>`).join('')}</p>` : ''}
        </div>
      </div>
      <p class="pp-price">${priceLine(p)}</p>
      ${body}
      ${!p.cricvizId && extraPhotos[p.id]?.commons ? `<p class="pp-src">Photo: <a href="https://commons.wikimedia.org/wiki/File:${encodeURIComponent(extraPhotos[p.id].commons)}" target="_blank" rel="noopener">Wikimedia Commons</a></p>` : ''}`;
  }

  // ---------- background light: the team you are looking at ----------
  function renderGlow() {
    $('#glow').style.setProperty('--glow', ui.team ? color(ui.team) : '#E0896A');
  }

  // ---------- toast ----------
  let toastTimer;
  function toast(html) {
    const el = $('#toast');
    el.innerHTML = html; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
  }

  // ---------- tabs ----------
  function setTab(tab) {
    ui.tab = tab;
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + tab));
    lensbar.sync(tab);
    window.scrollTo({ top: 0 });
  }

  // ---------- Tint's lens tab bar ----------
  // A glass capsule of icons with labels and one lens over the tab you are on.
  // Tap a tab and the lens slides there. Drag it and it lifts out of the bar,
  // grows and magnifies what is under it, stretches with speed, then drops
  // onto the nearest tab when you let go. (Ported from Tint's LensTabBar.)
  const TABS = [
    { id: 'teams', label: 'Home', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5H15v-5.5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5.5H5.5A1.5 1.5 0 0 1 4 19Z"/></svg>' },
    { id: 'sold', label: 'Sold', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 4.5 5 5M12 7l5 5M4 20l7.5-7.5M9.5 9.5l5 5"/><path d="M3 21h8"/></svg>' },
    { id: 'list', label: 'Auction list', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>' },
  ];
  const lensbar = (() => {
    const el = $('#lensbar');
    const H = 64, PAD = 5, n = TABS.length;
    const row = a11y => `<div class="lb-row">${TABS.map((t, i) => a11y
      ? `<button type="button" class="lb-item" role="tab" data-i="${i}" aria-label="${t.label}">${t.icon}<span>${t.label}</span></button>`
      : `<div class="lb-item">${t.icon}<span>${t.label}</span></div>`).join('')}</div>`;
    el.innerHTML = `<div class="lb-glass"></div><div class="lb-rim"></div>${row(true)}
      <div class="lb-lens"><div class="lb-inside"><div class="lb-edges"></div><div class="lb-mag">${row(false)}</div></div><div class="lb-lensrim"></div></div>`;
    const lens = el.querySelector('.lb-lens'), mag = el.querySelector('.lb-mag');
    const edges = [el.querySelector('.lb-edges'), el.querySelector('.lb-lensrim')];
    let W = 0, slot = 0;
    const centre = i => PAD + (i + 0.5) * slot;
    const nearest = px => Math.max(0, Math.min(n - 1, Math.round((px - PAD) / slot - 0.5)));
    const rubber = (v, lo, hi, over = 14) =>
      v < lo ? lo - over * (1 - Math.exp(-(lo - v) / 42)) : v > hi ? hi + over * (1 - Math.exp(-(v - hi) / 42)) : v;

    let x = 0, vx = 0, tx = 0, lift = 0, vl = 0, tl = 0, dragging = false, raf = 0, last = 0;
    function size() {
      W = Math.min(window.innerWidth - 32, 320); slot = (W - PAD * 2) / n;
      el.style.width = W + 'px';
      el.querySelectorAll('.lb-row').forEach(r => { r.style.width = W + 'px'; });
      mag.style.width = W + 'px'; mag.style.height = H + 'px';
    }
    function draw() {
      const l = Math.max(0, Math.min(1.18, lift)), seen = Math.min(1, l);
      const speed = Math.min(1, Math.abs(vx) / 1150);
      const w = (slot + 24 * l) * (1 + speed * 0.28 * seen);
      const restH = H - 8;
      const h = Math.max(restH, (restH + 26 * l) * (1 - speed * 0.14 * seen));
      lens.style.width = w + 'px'; lens.style.height = h + 'px';
      lens.style.transform = `translate(${x - w / 2}px, ${H / 2 - h / 2}px)`;
      lens.style.boxShadow = `0 8px 18px rgba(0,0,0,${(0.45 * seen).toFixed(3)})`;
      const m = 1 + 0.16 * seen;
      mag.style.transform = `translateX(${w / 2 - W / 2 - (x - W / 2) * m}px) translateY(${h / 2 - H / 2}px) scale(${m})`;
      const o = Math.min(1, lift * 1.25);
      edges.forEach(e => { e.style.opacity = o; });
    }
    function step(now) {
      const dt = Math.min(0.032, Math.max(0.001, (now - (last || now - 16)) / 1000)); last = now;
      const k = dragging ? 540 : 280, d = dragging ? 31 : 20.5;
      vx += ((tx - x) * k - vx * d) * dt; x += vx * dt;
      const up = tl > lift;
      vl += ((tl - lift) * (up ? 420 : 280) - vl * (up ? 23 : 22)) * dt;
      lift = Math.max(0, lift + vl * dt);
      draw();
      const still = !dragging && Math.abs(tx - x) < 0.05 && Math.abs(vx) < 0.05 && lift < 0.001 && Math.abs(vl) < 0.01;
      if (still) { x = tx; lift = 0; vx = vl = 0; draw(); raf = 0; last = 0; return; }
      raf = requestAnimationFrame(step);
    }
    const kick = () => { if (!raf) raf = requestAnimationFrame(step); };

    let from = 0, startX = 0, moved = false, pid = null;
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      pid = e.pointerId; try { el.setPointerCapture(pid); } catch {} el.classList.add('grabbing');
      const i = nearest(e.clientX - el.getBoundingClientRect().left);
      moved = false; from = centre(i); startX = e.clientX;
      dragging = true; tx = from; kick();
    });
    el.addEventListener('pointermove', e => {
      if (e.pointerId !== pid) return;
      const dx = e.clientX - startX;
      if (!moved && Math.abs(dx) <= 3) return;
      if (!moved) tl = 1;
      moved = true;
      tx = rubber(from + dx, centre(0), centre(n - 1)); kick();
    });
    const end = cancel => e => {
      if (e.pointerId !== pid) return;
      pid = null; dragging = false; el.classList.remove('grabbing');
      const i = nearest(moved ? tx + vx * 0.03 : tx);
      tx = centre(i); tl = 0; kick();
      if (!cancel) setTab(TABS[i].id);
    };
    el.addEventListener('pointerup', end(false));
    el.addEventListener('pointercancel', end(true));
    el.addEventListener('keydown', e => {
      const b = e.target.closest('.lb-item[data-i]');
      if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setTab(TABS[+b.dataset.i].id); }
    });

    function sync(tab) {
      const i = TABS.findIndex(t => t.id === tab);
      el.querySelectorAll('.lb-item[data-i]').forEach((b, j) => b.setAttribute('aria-selected', String(j === i)));
      if (!dragging) { tx = centre(i); kick(); }
    }
    const reset = () => { size(); x = tx = centre(TABS.findIndex(t => t.id === ui.tab)); draw(); };
    reset();
    window.addEventListener('resize', reset);
    return { sync };
  })();

  // ---------- render ----------
  function render() {
    $('#season-label').textContent = ui.season;
    $$('#season button').forEach(b => b.classList.toggle('on', b.dataset.y === ui.season));
    renderStatus(); renderDemo(); renderTeams(); renderLive(); renderSold(); renderList(); renderSheet(); renderGlow();
  }

  // ---------- fake auction (only when running on this computer) ----------
  // Plays out a pretend auction on a copy of the real 2027 data: players come up in
  // lot order, teams bid against each other, then each is sold or goes unsold.
  // Nothing is saved; Stop puts the real data back.
  const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const demo = { on: false, speed: 1, timer: 0, real: null, squads: {}, lot: null };
  const later = (fn, ms) => { clearTimeout(demo.timer); demo.timer = setTimeout(fn, ms / demo.speed); };
  const pick = a => a[Math.floor(Math.random() * a.length)];
  // IPL bid steps: 5 L up to 1 Cr, then 10 L, 20 L, 25 L
  const bump = bid => bid < 1 ? 0.05 : bid < 2 ? 0.1 : bid < 5 ? 0.2 : 0.25;
  const canBuy = (t, p, price) => t.purseRemaining >= price && t.totalPlayers < MAX_SQUAD && (!p.isOverseas || t.overseas < MAX_OVERSEAS);
  const teamRef = t => ({ id: t.id, name: t.name, shortName: t.shortName });

  function startDemo() {
    if (demo.on || !data.pool.length) return;
    clearTimeout(timer); // pause the real refreshing
    demo.real = data;
    data = structuredClone(data);
    data.status = 'live'; data.sold = []; data.unsold = []; data.loadedAt = Date.now();
    data.pool.sort((a, b) => (a.lotNo || 1e9) - (b.lotNo || 1e9));
    demo.on = true; demo.squads = {}; flash = null;
    people.clear();
    setTab('teams'); window.scrollTo({ top: 0, behavior: 'smooth' });
    render(); nextLot();
  }
  function stopDemo() {
    if (!demo.on) return;
    clearTimeout(demo.timer);
    demo.on = false; data = demo.real; demo.real = null; flash = null;
    people.clear();
    if (ui.player) closePlayer();
    if (ui.team) loadSquad(ui.team, true);
    render(); load();
  }

  function nextLot() {
    flash = null;
    const p = data.pool[0];
    if (!p) { data.status = 'completed'; render(); toast('The fake auction is over.'); return; }
    // how high the room will go for him: most go near base, a few spark a bidding war
    const r = Math.random();
    p._value = r < 0.22 ? 0 : p.basePrice * (1 + Math.pow(Math.random(), 1.8) * (p.capped ? 9 : 4));
    p.status = 'in_auction'; p.currentBid = null; p.currentBidTeam = null;
    demo.lot = p; data.loadedAt = Date.now();
    render();
    later(bid, 1800);
  }
  function bid() {
    const p = demo.lot; if (!p || !demo.on) return;
    data.loadedAt = Date.now();
    if (p.currentBid == null) {
      // opening bid at base price, or nobody wants him
      const keen = data.teams.filter(t => canBuy(t, p, p.basePrice));
      if (p._value < p.basePrice || !keen.length) return hammer(null);
      p.currentBid = p.basePrice; p.currentBidTeam = teamRef(pick(keen));
    } else {
      // quick back-and-forth: sometimes two or three steps at once
      let next = p.currentBid;
      for (let i = 0, n = 1 + Math.floor(Math.random() * 3); i < n; i++) next = r2(next + bump(next));
      const rivals = data.teams.filter(t => t.shortName !== p.currentBidTeam.shortName && canBuy(t, p, next));
      if (next > p._value || !rivals.length) return hammer(teamOf(p.currentBidTeam.shortName));
      p.currentBid = next; p.currentBidTeam = teamRef(pick(rivals));
    }
    renderLive();
    later(bid, 650 + Math.random() * 650);
  }
  function hammer(t) {
    const p = demo.lot; demo.lot = null;
    data.pool = data.pool.filter(x => x !== p);
    const price = p.currentBid;
    delete p._value; delete p.currentBid; delete p.currentBidTeam;
    if (t) {
      const s = { ...p, status: 'sold', squadStatus: 'new', winningBid: price, soldTeam: teamRef(t), team: teamRef(t), seenAt: Date.now() };
      data.sold.push(s);
      t.purseSpent = r2((t.purseSpent || 0) + price); t.purseRemaining = r2(t.purseRemaining - price);
      t.totalPlayers++; t.playersBought = (t.playersBought || 0) + 1; if (p.isOverseas) t.overseas++;
      (demo.squads[t.shortName] ||= []).push(s);
      if (squad.team === t.shortName && squad.players) squad.players.push(s);
      toast(`${logo(t, 'xs')}${esc(p.displayName)} to ${esc(t.shortName)} for ${money(price)}`);
      flash = { player: s, until: Date.now() + 1e9 };
    } else {
      data.unsold.push({ ...p, status: 'unsold' });
      toast(`${esc(p.displayName)} goes unsold`);
    }
    render();
    later(nextLot, t ? 3600 : 2200);
  }

  function renderDemo() {
    const el = $('#demo-bar');
    const show = LOCAL && (demo.on || (data.pool.length > 0 && data.status !== 'completed'));
    el.hidden = !show;
    if (!show) return;
    el.classList.toggle('on', demo.on);
    el.innerHTML = demo.on
      ? `<span class="db-dot"></span><span class="db-text"><b>Fake auction</b><span class="soft"> · not real, uses the real players and purses</span></span>
         <span class="db-speed">${[1, 3].map(s => `<button data-speed="${s}" class="${demo.speed === s ? 'on' : ''}">${s}×</button>`).join('')}</span>
         <button class="db-stop" data-demo="stop">Stop</button>`
      : `<span class="db-text soft">See how it will look on the day</span><button class="db-go" data-demo="start">▶ Run a fake auction</button>`;
  }
  $('#demo-bar').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.demo === 'start') startDemo();
    else if (b.dataset.demo === 'stop') stopDemo();
    else if (b.dataset.speed) { demo.speed = +b.dataset.speed; renderDemo(); }
  });

  render();
  load();
})();
