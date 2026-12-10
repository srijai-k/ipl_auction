# IPL Auction Tracker

Live IPL auction numbers, pulled from the official IPL site (iplt20.com). You don't type anything in.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer. Nothing else to install.

```
git clone https://github.com/srijai-k/ipl_auction.git
cd ipl_auction
node serve.mjs
```

Then open http://localhost:8099. To use another port: `PORT=3000 node serve.mjs` (on Windows PowerShell: `$env:PORT=3000; node serve.mjs`).

## Put it online (free)

Import this repo on [Vercel](https://vercel.com) (free Hobby plan) with the default settings. `vercel.json` and `api/proxy.mjs` run the same IPL data passthrough as `serve.mjs`, so nothing else is needed.

## Fake auction

On your own computer (http://localhost:8099) there is a **Run a fake auction** button under the top bar. It plays out a pretend auction on the real 2027 players and purses so you can see how the live card, sales and purses will look. Nothing is saved; **Stop** puts the real data back. It doesn't show on the hosted site.

## What you see

- **Home**: a big live card with the player up now, what he's going for, and who he's sold to, next to the latest sales. Below it, every team's logo and the money it has left, richest first. Tap a team to see its squad.
- **Sold**: every player sold, with price. Tap a team logo to filter by team. Unsold players are listed below.
- **Auction list**: the full list of players in the auction, set by set, with filters (to come, sold, unsold) and a search box.
- **Tap any player** (in a squad, the sold list, the auction list or the live card) for his IPL stats: matches, runs, wickets, averages, strike rate, season by season, and when he was born and debuted. Stats come from his profile page on iplt20.com. Players new to the IPL have none yet.
- The pill at the top says when the auction starts, then **Live** while it's on.
- **2027 / 2026** at the top switches to last year's auction, which is handy to see how it looks with sales in it.

## During the auction (16 Dec 2026, 11:00 AM IST)

Leave the page open. It checks for new sales every 15 seconds while the auction is live. Each sale flashes on the live card as **Sold** with the price and team, lands in the latest sales list, and shows a pop-up, and the team that bought gets a "Just bought" badge for 3 minutes.

## How it gets the data

`serve.mjs` fetches the same feeds the official auction pages use (`/api/bff/auction/<year>/teams`, `sold`, `unsold`, `squad`, `to-be-auctioned`, and the team logos). It keeps a copy for 10 seconds, so there is at most one request to their site every 10 seconds, however many tabs you open. If their site changes these feeds, the tracker will show "Can't reach the IPL site" until it's updated.
