import type { Data, Game, Player, Round, Settlement } from "./model";
import type { Me, Op, SyncResponse, WireGame, WirePlayer, WireRound, WireSettlement } from "./wire";

/* ---------------- Diffing local changes into ops ---------------- */

type Flat = Map<string, { op: Op; key: string; sig: string }>;

const toWireGame = (g: Game): WireGame => ({ id: g.id, name: g.name, multiplier: g.multiplier,
  playerIds: g.playerIds, inactiveIds: g.inactiveIds, createdAt: g.createdAt });
const toWireRound = (g: Game, r: Round): WireRound => ({ id: r.id, gameId: g.id, at: r.at, winners: r.winners,
  losers: r.losers, diff: r.diff, multiplier: r.multiplier });
const toWireSettlement = (g: Game, s: Settlement): WireSettlement => ({ id: s.id, gameId: g.id, at: s.at,
  from: s.from, to: s.to, amount: s.amount });

export function flatten(d: Data): Flat {
  const m: Flat = new Map();
  const put = (key: string, op: Op, sigObj: unknown) => m.set(key, { key, op, sig: JSON.stringify(sigObj) });
  for (const p of d.players) put("p:" + p.id, { kind: "player", op: "upsert", row: { id: p.id, name: p.name } }, p.name);
  for (const g of d.games) {
    const wg = toWireGame(g);
    put("g:" + g.id, { kind: "game", op: "upsert", row: wg }, wg);
    for (const r of g.rounds) { const w = toWireRound(g, r); put("r:" + r.id, { kind: "round", op: "upsert", row: w }, w); }
    for (const s of g.settlements) { const w = toWireSettlement(g, s); put("s:" + s.id, { kind: "settlement", op: "upsert", row: w }, w); }
  }
  return m;
}

/** Ops needed to turn `before` into `after`. Parents (players, games) go first. */
export function diff(before: Data, after: Data): Op[] {
  const a = flatten(before), b = flatten(after);
  const ops: Op[] = [];
  for (const [k, v] of b) if (a.get(k)?.sig !== v.sig) ops.push(v.op);
  for (const [k, v] of a) if (!b.has(k)) ops.push({ ...v.op, op: "delete" } as Op);
  return sortOps(ops);
}

const base = { player: 0, game: 1, round: 2, settlement: 2 };
/** Create parents before children; delete children before parents. Stable. */
export const sortOps = (ops: Op[]) => {
  const rank = (o: Op) => (o.op === "upsert" ? base[o.kind] : 10 - base[o.kind]);
  return ops.slice().sort((x, y) => rank(x) - rank(y));
};

export const opKey = (o: Op) => ({ player: "p:", game: "g:", round: "r:", settlement: "s:" }[o.kind] + o.row.id);

/* ---------------- Merging server changes into local data ---------------- */

/**
 * Apply a sync response. Rows with unsent local changes are skipped so a poll
 * never clobbers something the user just did.
 */
export function merge(d: Data, res: Pick<SyncResponse, "players" | "games" | "rounds" | "settlements">, pending: Set<string>): Data {
  const players = new Map(d.players.map((p) => [p.id, p]));
  for (const p of res.players) {
    if (pending.has("p:" + p.id)) continue;
    if (p.deleted) players.delete(p.id);
    else players.set(p.id, fromWirePlayer(p));
  }
  const games = new Map(d.games.map((g) => [g.id, { ...g, rounds: [...g.rounds], settlements: [...g.settlements] }]));
  for (const g of res.games) {
    if (pending.has("g:" + g.id)) continue;
    if (g.deleted) { games.delete(g.id); continue; }
    const cur = games.get(g.id);
    games.set(g.id, { id: g.id, name: g.name, multiplier: g.multiplier, playerIds: g.playerIds, inactiveIds: g.inactiveIds,
      createdAt: g.createdAt, createdBy: g.createdBy, updatedAt: Math.max(cur?.updatedAt ?? 0, g.updatedAt ?? 0),
      rounds: cur?.rounds ?? [], settlements: cur?.settlements ?? [] });
  }
  const upsertChild = <T extends { id: string }>(list: T[], item: T | null, id: string) => {
    const i = list.findIndex((x) => x.id === id);
    if (!item) { if (i >= 0) list.splice(i, 1); }
    else if (i >= 0) list[i] = item; else list.push(item);
  };
  for (const r of res.rounds) {
    const g = games.get(r.gameId);
    if (!g || pending.has("r:" + r.id)) continue;
    upsertChild(g.rounds, r.deleted ? null : { id: r.id, at: r.at, winners: r.winners, losers: r.losers, diff: r.diff, multiplier: r.multiplier }, r.id);
    g.updatedAt = Math.max(g.updatedAt, r.updatedAt ?? 0);
  }
  for (const s of res.settlements) {
    const g = games.get(s.gameId);
    if (!g || pending.has("s:" + s.id)) continue;
    upsertChild(g.settlements, s.deleted ? null : { id: s.id, at: s.at, from: s.from, to: s.to, amount: s.amount }, s.id);
    g.updatedAt = Math.max(g.updatedAt, s.updatedAt ?? 0);
  }
  for (const g of games.values()) { g.rounds.sort((a, b) => a.at - b.at); g.settlements.sort((a, b) => a.at - b.at); }
  return { ...d, players: [...players.values()], games: [...games.values()] };
}

export const fromWirePlayer = (p: WirePlayer): Player => ({ id: p.id, name: p.name, email: p.email ?? null, userId: p.userId ?? null });

/* ---------------- API ---------------- */

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function api<T>(path: string, init?: RequestInit & { body?: string }): Promise<T> {
  const res = await fetch("/api/" + path, { credentials: "same-origin", ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (body as { error?: string }).error ?? res.statusText);
  return body as T;
}

export const Api = {
  config: () => api<{ googleClientId: string | null; devLogin: boolean }>("config"),
  me: async () => {
    const me = await api<Me>("me");
    // Without the API (e.g. a static preview) the page itself comes back: not an account.
    if (!me || typeof me.id !== "string" || typeof me.name !== "string") throw new ApiError(404, "No sync server");
    return me;
  },
  google: (credential: string) => api<Me>("auth/google", { method: "POST", body: JSON.stringify({ credential }) }),
  dev: (email: string, name?: string) => api<Me>("auth/dev", { method: "POST", body: JSON.stringify({ email, name }) }),
  logout: () => api<{ ok: true }>("auth/logout", { method: "POST" }),
  pull: (since: number) => api<SyncResponse>("sync?since=" + since),
  push: (ops: Op[]) => api<{ rejected: { op: Op; reason: string }[] }>("sync", { method: "POST", body: JSON.stringify({ ops }) }),
  addEmailPlayer: (email: string, name?: string) => api<WirePlayer>("players", { method: "POST", body: JSON.stringify({ email, name }) }),
  linkEmail: (id: string, email: string) => api<{ playerId: string; merged?: boolean }>(`players/${id}/email`, { method: "POST", body: JSON.stringify({ email }) }),
};
