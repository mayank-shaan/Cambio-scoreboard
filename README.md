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

## Production
Live at **https://cambio.bymsd.com** (also https://cambio-scoreboard.pages.dev).
Cloudflare account: *MSD Tech*. Pages project `cambio-scoreboard`, D1 database `cambio`, custom domain via a proxied
`cambio` CNAME in the bymsd.com zone. Google OAuth client origins: the two URLs above plus `http://localhost:8788`.
Privacy policy: `/privacy` (needed by Google's consent screen).

Never set `DEV_LOGIN` in production.

### Deploying
Every push to `claude/cambio-scoreboard-app-cfewvd` runs `.github/workflows/deploy.yml`: tests, build, D1 migrations,
then a production deploy. It needs two repository secrets:
- `CLOUDFLARE_API_TOKEN`: a token with *Account → Cloudflare Pages → Edit* and *Account → D1 → Edit*.
- `CLOUDFLARE_ACCOUNT_ID`: `ea32de48360f726ad07ff2037787b528`.

Manual deploy from your machine (your wrangler login sees two accounts, so the account id is required):
```
npm run build
export CLOUDFLARE_ACCOUNT_ID=ea32de48360f726ad07ff2037787b528
npx wrangler d1 migrations apply cambio --remote   # only when migrations/ changed
npx wrangler pages deploy dist --project-name cambio-scoreboard --branch main
```

### Deleting someone's account
The privacy policy promises deletion on request:
```
./scripts/delete-account.sh someone@example.com          # dry run
./scripts/delete-account.sh someone@example.com --apply
```
Their sessions and account are removed and their player record is renamed "Deleted player"; games stay so
other players' scores still add up.

### Setting it up from scratch
1. `npx wrangler d1 create cambio`, put the `database_id` in `wrangler.toml`, then `npx wrangler d1 migrations apply cambio --remote`.
2. `npx wrangler pages project create cambio-scoreboard --production-branch main`, then deploy as above.
3. Google Cloud Console → Google Auth Platform: External audience, Branding (home page, privacy policy link,
   authorized domain), publish the app, and create a *Web application* client with the origins above.
   Put the client ID in `GOOGLE_CLIENT_ID` in `wrangler.toml`. It isn't a secret.

On your phone, open the site and choose "Add to Home Screen" (or "Install app") to install it.
