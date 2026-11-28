/// <reference types="@cloudflare/workers-types" />
import type { Me, Op, SyncResponse, WireGame, WirePlayer, WireRound, WireSettlement } from "../../src/wire";

interface Env {
  DB: D1Database;
  GOOGLE_CLIENT_ID: string;
  /** Set to "1" only for local development: enables password-less test login. */
  DEV_LOGIN?: string;
}

type Ctx = EventContext<Env, string, unknown>;
const SESSION_DAYS = 60;

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const err = (status: number, message: string) => json({ error: message }, status);
const uid = () => crypto.randomUUID().replace(/-/g, "").slice(0, 20);
const normEmail = (e: string) => e.trim().toLowerCase();
const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

/* ---------------- Input validation ---------------- */

const MAX_PLAYERS = 50;
const isId = (x: unknown): x is string => typeof x === "string" && /^[\w-]{1,64}$/.test(x);
const isNum = (x: unknown, min: number, max: number): x is number => typeof x === "number" && Number.isFinite(x) && x >= min && x <= max;
const isIdList = (x: unknown, min = 0): x is string[] => Array.isArray(x) && x.length >= min && x.length <= MAX_PLAYERS && x.every(isId);
const cleanName = (x: unknown, max: number) => {
  if (typeof x !== "string" || !x.trim()) throw new Error("Name required");
  return x.trim().slice(0, max);
};
const check = (ok: boolean, message: string) => { if (!ok) throw new Error(message); };
/** Timestamps must be plausible: after 2020 and not more than a day in the future. */
const isTime = (x: unknown) => isNum(x, 1577836800000, Date.now() + 86400_000);

async function gamePlayers(db: D1Database, gameId: string) {
  const g = await db.prepare("SELECT player_ids FROM games WHERE id = ?").bind(gameId).first<{ player_ids: string }>();
  return new Set<string>(g ? JSON.parse(g.player_ids) : []);
}

/* ---------------- Google ID token verification ---------------- */

let jwks: { keys: (JsonWebKey & { kid: string })[]; exp: number } | null = null;

async function googleKeys() {
  if (jwks && jwks.exp > Date.now()) return jwks.keys;
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  const body = (await res.json()) as { keys: (JsonWebKey & { kid: string })[] };
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1] ?? 3600);
  jwks = { keys: body.keys, exp: Date.now() + maxAge * 1000 };
  return body.keys;
}

const b64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));

async function verifyGoogle(token: string, clientId: string) {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) throw new Error("Malformed token");
  const header = JSON.parse(new TextDecoder().decode(b64url(h)));
  const jwk = (await googleKeys()).find((k) => k.kid === header.kid);
  if (!jwk || header.alg !== "RS256") throw new Error("Unknown signing key");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new Error("Bad signature");
  const claims = JSON.parse(new TextDecoder().decode(b64url(p)));
  if (claims.aud !== clientId) throw new Error("Wrong audience");
  if (!["accounts.google.com", "https://accounts.google.com"].includes(claims.iss)) throw new Error("Wrong issuer");
  if (claims.exp * 1000 < Date.now()) throw new Error("Token expired");
  if (!claims.email || !claims.email_verified) throw new Error("Email not verified");
  return { email: normEmail(claims.email), name: (claims.name as string) || claims.email.split("@")[0], picture: claims.picture as string | undefined };
}

/* ---------------- Sessions ---------------- */

async function signIn(env: Env, profile: { email: string; name: string; picture?: string }) {
  const db = env.DB;
  const now = Date.now();
  let user = await db.prepare("SELECT * FROM users WHERE email = ?").bind(profile.email).first<{ id: string }>();
  if (!user) {
    user = { id: uid() };
    await db.prepare("INSERT INTO users (id, email, name, picture, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(user.id, profile.email, profile.name, profile.picture ?? null, now).run();
  } else {
    await db.prepare("UPDATE users SET name = ?, picture = ? WHERE id = ?").bind(profile.name, profile.picture ?? null, user.id).run();
  }
  // Link (or create) this person's player record so games they were added to by email appear.
  const player = await db.prepare("SELECT id, user_id FROM players WHERE email = ? AND deleted = 0").bind(profile.email).first<{ id: string; user_id: string | null }>();
  if (!player) {
    await db.prepare("INSERT INTO players (id, name, email, user_id, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(uid(), profile.name, profile.email, user.id, user.id, now).run();
  } else if (player.user_id !== user.id) {
    await db.prepare("UPDATE players SET user_id = ?, updated_at = ? WHERE id = ?").bind(user.id, now, player.id).run();
  }
  const token = uid() + uid();
  await db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now).run();
  await db.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(token, user.id, now + SESSION_DAYS * 86400_000).run();
  const cookie = `sid=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
  return json(await getMe(env, user.id), 200, { "set-cookie": cookie });
}

function sessionToken(req: Request) {
  return /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.get("cookie") ?? "")?.[1];
}

async function currentUser(req: Request, env: Env): Promise<string | null> {
  const token = sessionToken(req);
  if (!token) return null;
  const row = await env.DB.prepare("SELECT user_id, expires_at FROM sessions WHERE token = ?").bind(token).first<{ user_id: string; expires_at: number }>();
  if (!row || row.expires_at < Date.now()) return null;
  return row.user_id;
}

async function getMe(env: Env, userId: string): Promise<Me> {
  const u = await env.DB.prepare("SELECT u.id, u.email, u.name, u.picture, p.id AS player_id FROM users u LEFT JOIN players p ON p.user_id = u.id AND p.deleted = 0 WHERE u.id = ?")
    .bind(userId).first<{ id: string; email: string; name: string; picture: string | null; player_id: string }>();
  if (!u) throw new Error("No user");
  return { id: u.id, email: u.email, name: u.name, picture: u.picture, playerId: u.player_id };
}

/* ---------------- Access rules ---------------- */
// You can see/edit a game if you created it or you're one of its players.

const VISIBLE_GAMES = `
  SELECT g.id FROM games g WHERE g.created_by = ?1
  UNION SELECT gm.game_id FROM game_members gm JOIN players p ON p.id = gm.player_id WHERE p.user_id = ?1`;

async function canAccessGame(env: Env, me: string, gameId: string) {
  const row = await env.DB.prepare(`SELECT 1 FROM (${VISIBLE_GAMES}) v WHERE v.id = ?2`).bind(me, gameId).first();
  return !!row;
}

/* ---------------- Row mapping ---------------- */

type Row = Record<string, unknown>;
const mapPlayer = (r: Row): WirePlayer => ({ id: r.id as string, name: r.name as string, email: r.email as string | null, userId: r.user_id as string | null,
  mergedInto: r.merged_into as string | null, deleted: !!r.deleted, updatedAt: r.updated_at as number });
const mapGame = (r: Row): WireGame => ({ id: r.id as string, name: r.name as string, multiplier: r.multiplier as number,
  playerIds: JSON.parse(r.player_ids as string), inactiveIds: JSON.parse(r.inactive_ids as string), createdAt: r.created_at as number,
  createdBy: r.created_by as string, deleted: !!r.deleted, updatedAt: r.updated_at as number });
const mapRound = (r: Row): WireRound => ({ id: r.id as string, gameId: r.game_id as string, at: r.at as number,
  winners: JSON.parse(r.winners as string), losers: JSON.parse(r.losers as string), diff: r.diff as number,
  multiplier: r.multiplier as number, deleted: !!r.deleted, updatedAt: r.updated_at as number });
const mapSettlement = (r: Row): WireSettlement => ({ id: r.id as string, gameId: r.game_id as string, at: r.at as number,
  from: r.from_id as string, to: r.to_id as string, amount: r.amount as number, deleted: !!r.deleted, updatedAt: r.updated_at as number });

/* ---------------- Sync ---------------- */

async function sync(env: Env, me: string, since: number): Promise<SyncResponse> {
  const now = Date.now();
  const db = env.DB;
  // Rows of a game are re-sent whenever the game row itself changes, so someone newly
  // added to a game receives its full history on their next poll.
  const [games, rounds, settlements, players] = await db.batch([
    db.prepare(`SELECT g.* FROM games g WHERE g.id IN (${VISIBLE_GAMES}) AND g.updated_at > ?2`).bind(me, since),
    db.prepare(`SELECT r.* FROM rounds r JOIN games g ON g.id = r.game_id
      WHERE g.id IN (${VISIBLE_GAMES}) AND (r.updated_at > ?2 OR g.updated_at > ?2)`).bind(me, since),
    db.prepare(`SELECT s.* FROM settlements s JOIN games g ON g.id = s.game_id
      WHERE g.id IN (${VISIBLE_GAMES}) AND (s.updated_at > ?2 OR g.updated_at > ?2)`).bind(me, since),
    db.prepare(`SELECT p.* FROM players p WHERE (p.updated_at > ?2 OR EXISTS (
        SELECT 1 FROM game_members gm JOIN games g ON g.id = gm.game_id
        WHERE gm.player_id = p.id AND g.updated_at > ?2 AND g.id IN (${VISIBLE_GAMES})))
      AND (p.created_by = ?1 OR p.user_id = ?1 OR p.id IN (
        SELECT gm.player_id FROM game_members gm WHERE gm.game_id IN (${VISIBLE_GAMES})))`).bind(me, since),
  ]);
  return {
    now,
    games: (games.results as Row[]).map(mapGame),
    rounds: (rounds.results as Row[]).map(mapRound),
    settlements: (settlements.results as Row[]).map(mapSettlement),
    players: (players.results as Row[]).map(mapPlayer),
  };
}

async function applyOps(env: Env, me: string, ops: Op[]) {
  const db = env.DB;
  const rejected: { op: Op; reason: string }[] = [];
  for (const o of ops) {
    const now = Date.now();
    try {
      check(!!o && typeof o === "object" && !!o.row && isId(o.row.id) && (o.op === "upsert" || o.op === "delete"), "Malformed op");
      if (o.kind === "player") {
        const existing = await db.prepare("SELECT * FROM players WHERE id = ?").bind(o.row.id).first<Row>();
        if (o.op === "delete") {
          if (!existing) continue;
          if (existing.created_by !== me) throw new Error("Only the creator can delete a player");
          const used = await db.prepare("SELECT 1 FROM game_members WHERE player_id = ?").bind(o.row.id).first();
          if (used) throw new Error("Player is in a game");
          await db.prepare("UPDATE players SET deleted = 1, updated_at = ? WHERE id = ?").bind(now, o.row.id).run();
        } else if (!existing) {
          // Name-only players. Players with an email are created through POST /api/players.
          await db.prepare("INSERT INTO players (id, name, created_by, updated_at) VALUES (?, ?, ?, ?)")
            .bind(o.row.id, cleanName(o.row.name, 60), me, now).run();
        } else if (existing.name !== cleanName(o.row.name, 60)) {
          const mine = existing.created_by === me || existing.user_id === me || await db.prepare(
            `SELECT 1 FROM game_members WHERE player_id = ?2 AND game_id IN (${VISIBLE_GAMES})`).bind(me, o.row.id).first();
          if (!mine) throw new Error("No access to player");
          check(!existing.user_id || existing.user_id === me, "Only that player can change their own name");
          await db.prepare("UPDATE players SET name = ?, updated_at = ? WHERE id = ?").bind(cleanName(o.row.name, 60), now, o.row.id).run();
        }
      } else if (o.kind === "game") {
        const g = o.row;
        const existing = await db.prepare("SELECT created_by FROM games WHERE id = ?").bind(g.id).first<Row>();
        if (existing && !(await canAccessGame(env, me, g.id))) throw new Error("No access to game");
        if (o.op === "delete") {
          if (!existing) continue;
          check(existing.created_by === me, "Only the person who created the game can delete it");
          await db.prepare("UPDATE games SET deleted = 1, updated_at = ? WHERE id = ?").bind(now, g.id).run();
          continue;
        }
        check(isNum(g.multiplier, 0.01, 100000), "Bad multiplier");
        check(isIdList(g.playerIds) && isIdList(g.inactiveIds), "Bad player list");
        check(isTime(g.createdAt), "Bad date");
        const ids = [...new Set(g.playerIds)];
        const inactive = [...new Set(g.inactiveIds)].filter((x) => ids.includes(x));
        const name = cleanName(g.name, 80);
        await db.batch([
          existing
            ? db.prepare("UPDATE games SET name = ?, multiplier = ?, player_ids = ?, inactive_ids = ?, deleted = 0, updated_at = ? WHERE id = ?")
                .bind(name, g.multiplier, JSON.stringify(ids), JSON.stringify(inactive), now, g.id)
            : db.prepare("INSERT INTO games (id, name, multiplier, player_ids, inactive_ids, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
                .bind(g.id, name, g.multiplier, JSON.stringify(ids), JSON.stringify(inactive), me, g.createdAt, now),
          db.prepare("DELETE FROM game_members WHERE game_id = ?").bind(g.id),
          ...ids.map((pid) => db.prepare("INSERT OR IGNORE INTO game_members (game_id, player_id) VALUES (?, ?)").bind(g.id, pid)),
        ]);
      } else if (o.kind === "round" || o.kind === "settlement") {
        const r = o.row;
        const owner = await db.prepare(`SELECT game_id FROM ${o.kind === "round" ? "rounds" : "settlements"} WHERE id = ?`).bind(r.id).first<Row>();
        const gameId = (owner?.game_id as string) ?? r.gameId;
        check(isId(gameId), "Malformed op");
        if (!(await canAccessGame(env, me, gameId))) throw new Error("No access to game");
        if (o.op === "delete") {
          await db.prepare(`UPDATE ${o.kind === "round" ? "rounds" : "settlements"} SET deleted = 1, updated_at = ? WHERE id = ?`).bind(now, r.id).run();
        } else if (o.kind === "round") {
          const x = o.row;
          check(isTime(x.at) && isNum(x.diff, 0, 10000) && isNum(x.multiplier, 0.01, 100000), "Bad round");
          check(isIdList(x.winners, 1) && isIdList(x.losers, 1) && !x.winners.some((w) => x.losers.includes(w)), "Bad winners or losers");
          const inGame = await gamePlayers(db, gameId);
          check([...x.winners, ...x.losers].every((p) => inGame.has(p)), "Player not in game");
          await db.prepare(`INSERT INTO rounds (id, game_id, at, winners, losers, diff, multiplier, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET at = excluded.at, winners = excluded.winners, losers = excluded.losers, diff = excluded.diff,
            multiplier = excluded.multiplier, deleted = 0, updated_at = excluded.updated_at`)
            .bind(x.id, gameId, x.at, JSON.stringify(x.winners), JSON.stringify(x.losers), x.diff, x.multiplier, me, now).run();
        } else {
          const x = o.row;
          check(isTime(x.at) && isNum(x.amount, 0.01, 10_000_000), "Bad payment");
          check(isId(x.from) && isId(x.to) && x.from !== x.to, "Bad payment players");
          const inGame = await gamePlayers(db, gameId);
          check(inGame.has(x.from) && inGame.has(x.to), "Player not in game");
          await db.prepare(`INSERT INTO settlements (id, game_id, at, from_id, to_id, amount, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET at = excluded.at, from_id = excluded.from_id, to_id = excluded.to_id, amount = excluded.amount,
            deleted = 0, updated_at = excluded.updated_at`)
            .bind(x.id, gameId, x.at, x.from, x.to, x.amount, me, now).run();
        }
      }
    } catch (e) {
      rejected.push({ op: o, reason: (e as Error).message });
    }
  }
  return rejected;
}

/* ---------------- Players by email ---------------- */

async function addEmailPlayer(env: Env, me: string, emailRaw: string, name?: string): Promise<WirePlayer> {
  const email = normEmail(emailRaw);
  if (!isEmail(email)) throw new Error("Invalid email");
  const db = env.DB;
  const existing = await db.prepare("SELECT * FROM players WHERE email = ? AND deleted = 0").bind(email).first<Row>();
  if (existing) return mapPlayer(existing);
  const user = await db.prepare("SELECT id, name FROM users WHERE email = ?").bind(email).first<{ id: string; name: string }>();
  const row = { id: uid(), name: (name?.trim() || user?.name || email.split("@")[0]).slice(0, 60) };
  await db.prepare("INSERT INTO players (id, name, email, user_id, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(row.id, row.name, email, user?.id ?? null, me, Date.now()).run();
  return mapPlayer((await db.prepare("SELECT * FROM players WHERE id = ?").bind(row.id).first<Row>())!);
}

/** Give a name-only player an email. If someone already has that email, merge into them. */
async function linkEmail(env: Env, me: string, playerId: string, emailRaw: string) {
  const email = normEmail(emailRaw);
  if (!isEmail(email)) throw new Error("Invalid email");
  const db = env.DB;
  const src = await db.prepare("SELECT * FROM players WHERE id = ? AND deleted = 0").bind(playerId).first<Row>();
  if (!src) throw new Error("Player not found");
  if (src.email) throw new Error("Player already has an email");
  const visible = src.created_by === me || await db.prepare(
    `SELECT 1 FROM game_members WHERE player_id = ?2 AND game_id IN (${VISIBLE_GAMES})`).bind(me, playerId).first();
  if (!visible) throw new Error("No access to player");
  const now = Date.now();
  const target = await db.prepare("SELECT * FROM players WHERE email = ? AND deleted = 0").bind(email).first<Row>();
  if (!target) {
    const user = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
    await db.prepare("UPDATE players SET email = ?, user_id = ?, updated_at = ? WHERE id = ?").bind(email, user?.id ?? null, now, playerId).run();
    return { playerId };
  }
  // Merge: rewrite every reference from src to target.
  const tid = target.id as string;
  const swap = (arr: string[]) => [...new Set(arr.map((x) => (x === playerId ? tid : x)))];
  const games = (await db.prepare("SELECT g.* FROM games g JOIN game_members gm ON gm.game_id = g.id WHERE gm.player_id = ?").bind(playerId).all<Row>()).results;
  const stmts: D1PreparedStatement[] = [];
  for (const g of games) {
    stmts.push(db.prepare("UPDATE games SET player_ids = ?, inactive_ids = ?, updated_at = ? WHERE id = ?")
      .bind(JSON.stringify(swap(JSON.parse(g.player_ids as string))), JSON.stringify(swap(JSON.parse(g.inactive_ids as string))), now, g.id));
    stmts.push(db.prepare("DELETE FROM game_members WHERE game_id = ? AND player_id = ?").bind(g.id, playerId));
    stmts.push(db.prepare("INSERT OR IGNORE INTO game_members (game_id, player_id) VALUES (?, ?)").bind(g.id, tid));
    const rounds = (await db.prepare("SELECT * FROM rounds WHERE game_id = ?").bind(g.id).all<Row>()).results;
    for (const r of rounds) {
      const w = JSON.parse(r.winners as string) as string[], l = JSON.parse(r.losers as string) as string[];
      if (w.includes(playerId) || l.includes(playerId))
        stmts.push(db.prepare("UPDATE rounds SET winners = ?, losers = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(swap(w)), JSON.stringify(swap(l)), now, r.id));
    }
    stmts.push(db.prepare("UPDATE settlements SET from_id = CASE WHEN from_id = ?1 THEN ?2 ELSE from_id END, to_id = CASE WHEN to_id = ?1 THEN ?2 ELSE to_id END, updated_at = ?3 WHERE game_id = ?4 AND (from_id = ?1 OR to_id = ?1)")
      .bind(playerId, tid, now, g.id));
  }
  stmts.push(db.prepare("UPDATE players SET deleted = 1, merged_into = ?, updated_at = ? WHERE id = ?").bind(tid, now, playerId));
  stmts.push(db.prepare("UPDATE players SET updated_at = ? WHERE id = ?").bind(now, tid));
  await db.batch(stmts);
  return { playerId: tid, merged: true };
}

/* ---------------- Router ---------------- */

export const onRequest = async (ctx: Ctx) => {
  const { request: req, env } = ctx;
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/?/, "");
  const method = req.method;
  try {
    if (path === "config") return json({ googleClientId: env.GOOGLE_CLIENT_ID || null, devLogin: env.DEV_LOGIN === "1" });

    if (path === "auth/google" && method === "POST") {
      if (!env.GOOGLE_CLIENT_ID) return err(500, "GOOGLE_CLIENT_ID not configured");
      const { credential } = (await req.json()) as { credential: string };
      try { return await signIn(env, await verifyGoogle(credential, env.GOOGLE_CLIENT_ID)); }
      catch (e) { return err(401, (e as Error).message); }
    }
    if (path === "auth/dev" && method === "POST") {
      if (env.DEV_LOGIN !== "1") return err(404, "Not found");
      const { email, name } = (await req.json()) as { email: string; name?: string };
      return signIn(env, { email: normEmail(email), name: name || email.split("@")[0] });
    }
    if (path === "auth/logout" && method === "POST") {
      const t = sessionToken(req);
      if (t) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(t).run();
      return json({ ok: true }, 200, { "set-cookie": "sid=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
    }

    const me = await currentUser(req, env);
    if (!me) return err(401, "Not signed in");

    if (path === "me") return json(await getMe(env, me));
    if (path === "sync" && method === "GET") return json(await sync(env, me, Number(url.searchParams.get("since") ?? 0)));
    if (path === "sync" && method === "POST") {
      const { ops } = (await req.json()) as { ops: Op[] };
      if (!Array.isArray(ops) || ops.length > 500) return err(400, "Bad ops");
      return json({ rejected: await applyOps(env, me, ops) });
    }
    if (path === "players" && method === "POST") {
      const { email, name } = (await req.json()) as { email: string; name?: string };
      try { return json(await addEmailPlayer(env, me, email, name)); } catch (e) { return err(400, (e as Error).message); }
    }
    const link = /^players\/([\w-]+)\/email$/.exec(path);
    if (link && method === "POST") {
      const { email } = (await req.json()) as { email: string };
      try { return json(await linkEmail(env, me, link[1], email)); } catch (e) { return err(400, (e as Error).message); }
    }
    return err(404, "Not found");
  } catch (e) {
    return err(500, (e as Error).message);
  }
};
