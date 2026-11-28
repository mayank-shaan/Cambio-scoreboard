export type ID = string;

export interface Player {
  id: ID;
  name: string;
  /** Set for players added by email; they can sign in and see their games. */
  email?: string | null;
  userId?: string | null;
}

export interface Round {
  id: ID;
  at: number;
  winners: ID[];
  losers: ID[];
  /** Difference between the winning and losing card totals. */
  diff: number;
  /** Multiplier used for this round (snapshot of game multiplier). */
  multiplier: number;
}

export interface Settlement {
  id: ID;
  at: number;
  from: ID;
  to: ID;
  amount: number;
}

export interface Game {
  id: ID;
  name: string;
  createdAt: number;
  updatedAt: number;
  multiplier: number;
  /** Every player who has ever been part of the game. */
  playerIds: ID[];
  /** Players who left the game (still kept for history). */
  inactiveIds: ID[];
  rounds: Round[];
  settlements: Settlement[];
  /** Account id of whoever created the game (synced games only). Only they can delete it. */
  createdBy?: ID;
}

export interface Data {
  version: 1;
  players: Player[];
  games: Game[];
}

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** Money is tracked in paise-free floats; round to 2 decimals for safety. */
export const r2 = (n: number) => Math.round(n * 100) / 100;

export const roundAmount = (r: Round) => r.diff * r.multiplier;

/**
 * Pairwise transfers for one round: the round amount is split equally
 * across winners (what each receives) and across losers (what each pays),
 * so each loser→winner pair carries amount / (W × L).
 */
export function roundTransfers(r: Round): { from: ID; to: ID; amount: number }[] {
  if (!r.winners.length || !r.losers.length) return [];
  const each = roundAmount(r) / (r.winners.length * r.losers.length);
  const out: { from: ID; to: ID; amount: number }[] = [];
  for (const l of r.losers) for (const w of r.winners) out.push({ from: l, to: w, amount: each });
  return out;
}

/** Per-player net change for one round (+ received, − paid). */
export function roundNet(r: Round): Record<ID, number> {
  const net: Record<ID, number> = {};
  const amt = roundAmount(r);
  for (const w of r.winners) net[w] = (net[w] ?? 0) + amt / r.winners.length;
  for (const l of r.losers) net[l] = (net[l] ?? 0) - amt / r.losers.length;
  return net;
}

/** Net from rounds only (ignores settlements). */
export function gameNet(g: Game): Record<ID, number> {
  const net: Record<ID, number> = {};
  for (const id of g.playerIds) net[id] = 0;
  for (const r of g.rounds)
    for (const [id, v] of Object.entries(roundNet(r))) net[id] = (net[id] ?? 0) + v;
  return net;
}

/** Outstanding balance: round net minus settlements already paid. */
export function outstanding(g: Game): Record<ID, number> {
  const net = gameNet(g);
  for (const s of g.settlements) {
    net[s.from] = (net[s.from] ?? 0) + s.amount;
    net[s.to] = (net[s.to] ?? 0) - s.amount;
  }
  for (const k of Object.keys(net)) net[k] = r2(net[k]);
  return net;
}

/** Minimise the number of payments needed to clear balances (greedy). */
export function simplify(balances: Record<ID, number>): { from: ID; to: ID; amount: number }[] {
  const cred = Object.entries(balances).filter(([, v]) => v > 0.005).map(([id, v]) => ({ id, v }));
  const debt = Object.entries(balances).filter(([, v]) => v < -0.005).map(([id, v]) => ({ id, v: -v }));
  cred.sort((a, b) => b.v - a.v);
  debt.sort((a, b) => b.v - a.v);
  const out: { from: ID; to: ID; amount: number }[] = [];
  let i = 0, j = 0;
  while (i < debt.length && j < cred.length) {
    const amt = Math.min(debt[i].v, cred[j].v);
    if (amt > 0.005) out.push({ from: debt[i].id, to: cred[j].id, amount: r2(amt) });
    debt[i].v -= amt;
    cred[j].v -= amt;
    if (debt[i].v < 0.005) i++;
    if (cred[j].v < 0.005) j++;
  }
  return out;
}

export interface PlayerStats {
  id: ID;
  rounds: number; // rounds where player was a winner or loser
  wins: number;
  losses: number;
  net: number;
  won: number;
  lost: number;
  biggestWin: number;
  biggestLoss: number;
  longestWinStreak: number;
  longestLossStreak: number;
  currentStreak: number; // + wins, − losses
}

/** Stats over a sequence of rounds (any number of games, chronological). */
export function playerStats(rounds: Round[], ids: ID[]): PlayerStats[] {
  const map = new Map<ID, PlayerStats>();
  const get = (id: ID) => {
    let s = map.get(id);
    if (!s) {
      s = { id, rounds: 0, wins: 0, losses: 0, net: 0, won: 0, lost: 0, biggestWin: 0, biggestLoss: 0,
        longestWinStreak: 0, longestLossStreak: 0, currentStreak: 0 };
      map.set(id, s);
    }
    return s;
  };
  ids.forEach(get);
  const sorted = [...rounds].sort((a, b) => a.at - b.at);
  for (const r of sorted) {
    const net = roundNet(r);
    for (const [id, v] of Object.entries(net)) {
      const s = get(id);
      s.rounds++;
      s.net += v;
      if (v > 0) {
        s.wins++; s.won += v; s.biggestWin = Math.max(s.biggestWin, v);
        s.currentStreak = s.currentStreak > 0 ? s.currentStreak + 1 : 1;
        s.longestWinStreak = Math.max(s.longestWinStreak, s.currentStreak);
      } else {
        s.losses++; s.lost += -v; s.biggestLoss = Math.max(s.biggestLoss, -v);
        s.currentStreak = s.currentStreak < 0 ? s.currentStreak - 1 : -1;
        s.longestLossStreak = Math.max(s.longestLossStreak, -s.currentStreak);
      }
    }
  }
  return [...map.values()].map((s) => ({ ...s, net: r2(s.net), won: r2(s.won), lost: r2(s.lost),
    biggestWin: r2(s.biggestWin), biggestLoss: r2(s.biggestLoss) }));
}

/** Head-to-head: h2h[a][b] = total a has won from b (gross, from rounds). */
export function headToHead(rounds: Round[]): Record<ID, Record<ID, number>> {
  const m: Record<ID, Record<ID, number>> = {};
  for (const r of rounds)
    for (const t of roundTransfers(r)) {
      m[t.to] ??= {};
      m[t.to][t.from] = (m[t.to][t.from] ?? 0) + t.amount;
    }
  return m;
}

/** Cumulative net per player after each round. */
export function cumulative(rounds: Round[], ids: ID[]): Record<ID, number[]> {
  const out: Record<ID, number[]> = {};
  const cur: Record<ID, number> = {};
  for (const id of ids) { out[id] = [0]; cur[id] = 0; }
  for (const r of [...rounds].sort((a, b) => a.at - b.at)) {
    const n = roundNet(r);
    for (const id of ids) { cur[id] += n[id] ?? 0; out[id].push(r2(cur[id])); }
  }
  return out;
}

export const inr = (n: number) =>
  "₹" + (Math.abs(n) < 0.005 ? 0 : n).toLocaleString("en-IN", { maximumFractionDigits: 2 });

/* ---------- Export / import ---------- */

export interface GameExport {
  kind: "cambio-game";
  version: 1;
  exportedAt: number;
  players: Player[];
  game: Game;
}

export function exportGame(data: Data, g: Game): GameExport {
  return {
    kind: "cambio-game", version: 1, exportedAt: Date.now(),
    players: data.players.filter((p) => g.playerIds.includes(p.id)), game: g,
  };
}

export function isGameExport(x: unknown): x is GameExport {
  const e = x as GameExport;
  return !!e && e.kind === "cambio-game" && !!e.game && Array.isArray(e.players) && Array.isArray(e.game.rounds);
}

/**
 * Merge an imported game into local data. Players are matched by id, then by
 * name (case-insensitive) so the same friends aren't duplicated across phones.
 * A game with the same id is replaced (the import is treated as newer).
 */
export function importGame(data: Data, e: GameExport): { data: Data; gameId: ID; replaced: boolean } {
  const players = [...data.players];
  const remap: Record<ID, ID> = {};
  for (const p of e.players) {
    const byId = players.find((x) => x.id === p.id);
    const byName = players.find((x) => x.name.trim().toLowerCase() === p.name.trim().toLowerCase());
    if (byId) remap[p.id] = byId.id;
    else if (byName) remap[p.id] = byName.id;
    else { players.push({ ...p }); remap[p.id] = p.id; }
  }
  const m = (id: ID) => remap[id] ?? id;
  const g = e.game;
  const game: Game = {
    ...g,
    playerIds: g.playerIds.map(m),
    inactiveIds: (g.inactiveIds ?? []).map(m),
    rounds: g.rounds.map((r) => ({ ...r, winners: r.winners.map(m), losers: r.losers.map(m) })),
    settlements: (g.settlements ?? []).map((s) => ({ ...s, from: m(s.from), to: m(s.to) })),
  };
  const replaced = data.games.some((x) => x.id === game.id);
  const games = replaced ? data.games.map((x) => (x.id === game.id ? game : x)) : [game, ...data.games];
  return { data: { ...data, players, games }, gameId: game.id, replaced };
}

export function encodeExport(e: GameExport): string {
  const bytes = new TextEncoder().encode(JSON.stringify(e));
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return "CAMBIO1:" + btoa(bin);
}

export function decodeExport(text: string): GameExport {
  const t = text.trim();
  // The code may arrive with chat text around it, or wrapped across lines.
  const tight = /CAMBIO1:([A-Za-z0-9+/=]+)/.exec(t)?.[1];
  const loose = /CAMBIO1:([A-Za-z0-9+/=\s]+)/.exec(t)?.[1]?.replace(/\s/g, "");
  const fromCode = (c: string) => {
    const bin = atob(c);
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)))) as unknown;
  };
  let json: unknown;
  try {
    if (tight) { try { json = fromCode(tight); } catch { json = fromCode(loose!); } }
    else json = JSON.parse(t);
  } catch {
    if (tight) throw new Error("This game code is incomplete. Copy the whole code again, from CAMBIO1: to the end.");
    if (/cambio/i.test(t) && /standings|to settle/i.test(t))
      throw new Error("That's the WhatsApp summary, which is only for reading. Ask for the game code (Share → Copy game code) or the game file instead.");
    throw new Error("Couldn't read that. Paste a game code (it starts with CAMBIO1:) or choose a game file.");
  }
  if (!isGameExport(json)) throw new Error("That isn't a Cambio game. Paste a game code (it starts with CAMBIO1:) or choose a game file.");
  return json;
}
