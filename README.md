# Cambio Scoreboard

An installable web app (PWA) for keeping score and tracking money at Cambio card nights. It works offline and keeps its data on the phone.

## Payout rules
- Each round, enter the **winner(s)**, the **loser(s)** and the **card difference**.
- Round amount = difference × multiplier (₹10 by default; set for each game).
- Winners split the amount equally, and so do losers. Example: 2 winners and 2 losers with a difference of 6 → each winner gets ₹30 and each loser pays ₹30.

## Features
- Games made of rounds. You can edit or delete any round.
- Players can join or leave partway through a game.
- Per-game "who pays whom" with simplified debts. You can mark payments as paid or record your own.
- Stats per game and across all games: net, wins and losses, win %, biggest win and loss, streaks, a chart of net over rounds, and head to head.
- Share a summary on WhatsApp. Hand a game to another phone as a file or a copy-paste code; importing it there lets them keep adding rounds.

## Accounts and live sync
- Without signing in, everything stays on the phone, as before.
- Sign in with Google to sync. Your games appear on all your devices, and everyone in a game sees new rounds within about 5 seconds.
- Add friends **by email** (they see the game when they sign in with that Google account) or **by name**. You can add an email to a name-only player later from the Players tab; if that email already belongs to a player, the two are merged and their history moves over.
- You can see and edit a game if you created it or you're one of its players.
- Changes made offline are queued and sent when the phone is back online. If two people edit the same round, the most recent edit wins.
- Tap any player to open their profile: lifetime totals, best and worst night, results against each player, and every game they've played.

## Develop
```
npm install
npm run dev
npm test
npm run build   # output in dist/
```

Local run with the API and database (test login without Google):
```
npx wrangler d1 migrations apply cambio --local
echo DEV_LOGIN=1 > .dev.vars
npm run build && npx wrangler pages dev dist   # http://localhost:8788
```

## One-time setup for sync
1. **Database:** run `npx wrangler login`, then `npx wrangler d1 create cambio`. Paste the printed `database_id` into `wrangler.toml`.
2. **Create the tables:** `npx wrangler d1 migrations apply cambio --remote`
3. **Google sign-in:** in Google Cloud Console → APIs & Services → Credentials, create an *OAuth client ID* of type *Web application*.
   Under *Authorized JavaScript origins*, add `https://<your-project>.pages.dev` (plus any custom domain, and `http://localhost:8788` for local testing).
   Put the client ID in `GOOGLE_CLIENT_ID` in `wrangler.toml`. It isn't a secret.
4. Commit and push. Cloudflare Pages reads `wrangler.toml` for the database binding and variables.

Never set `DEV_LOGIN` in production.

## Deploy to Cloudflare Pages
Dashboard → Workers & Pages → Create → Pages → connect this repo:
- Build command: `npm run build`
- Output directory: `dist`

Or deploy from the CLI: `npx wrangler pages deploy dist --project-name cambio-scoreboard`.

On your phone, open the site and choose "Add to Home Screen" (or "Install app") to install it.
