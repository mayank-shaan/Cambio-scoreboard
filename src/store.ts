import { useSyncExternalStore } from "react";
import type { Data } from "./model";
import type { Me, Op } from "./wire";
import { Api, ApiError, diff, merge, opKey, sortOps, fromWirePlayer } from "./sync";

const LOCAL_KEY = "cambio-scoreboard-v1";
const LAST_ME_KEY = "cambio-last-me";
const acctKey = (id: string) => "cambio-acct-" + id;
const empty = (): Data => ({ version: 1, players: [], games: [] });
const POLL_MS = 5000;

export type SyncStatus = "local" | "syncing" | "synced" | "offline" | "error";

export interface State {
  ready: boolean;
  me: Me | null;
  data: Data;
  status: SyncStatus;
  pending: number;
  lastSync: number | null;
  error?: string;
}

/* ---------------- persistence ---------------- */

const read = <T,>(k: string): T | null => { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) as T : null; } catch { return null; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } };
const loadLocal = (): Data => ({ ...empty(), ...(read<Data>(LOCAL_KEY) ?? {}) });

interface AcctCache { data: Data; since: number; pending: Op[] }

/* ---------------- store ---------------- */

let state: State = { ready: false, me: null, data: loadLocal(), status: "local", pending: 0, lastSync: null };
let since = 0;
let pending: Op[] = [];
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let inflight = false;

function set(patch: Partial<State>) {
  state = { ...state, ...patch, pending: pending.length };
  if (state.me) write(acctKey(state.me.id), { data: state.data, since, pending } satisfies AcctCache);
  else write(LOCAL_KEY, state.data);
  listeners.forEach((l) => l());
}

function queue(ops: Op[]) {
  // Keep only the latest op per entity, preserving parent-before-child order.
  for (const o of ops) {
    const k = opKey(o);
    const i = pending.findIndex((p) => opKey(p) === k);
    if (i >= 0) pending.splice(i, 1);
    pending.push(o);
  }
}

/** All UI changes go through here. In account mode they're also queued for the server. */
export function update(fn: (d: Data) => Data) {
  const next = fn(state.data);
  if (next === state.data) return;
  if (state.me) { queue(diff(state.data, next)); set({ data: next }); schedule(300); }
  else set({ data: next });
}

/** Insert server-provided rows locally without queuing them back to the server. */
export function applyRemotePlayer(p: Parameters<typeof fromWirePlayer>[0]) {
  const pl = fromWirePlayer(p);
  set({ data: { ...state.data, players: [...state.data.players.filter((x) => x.id !== pl.id), pl] } });
}

function schedule(ms = POLL_MS) {
  clearTimeout(timer);
  if (!state.me) return;
  timer = setTimeout(tick, ms);
}

export async function tick() {
  if (!state.me || inflight) return;
  if (document.visibilityState === "hidden") return schedule(POLL_MS);
  inflight = true;
  try {
    set({ status: "syncing" });
    if (pending.length) {
      const sent = sortOps(pending);
      const { rejected } = await Api.push(sent);
      if (rejected.length) console.warn("Rejected changes", rejected);
      pending = pending.filter((p) => !sent.includes(p));
      if (rejected.length) since = 0; // re-pull to restore server truth
    }
    const res = await Api.pull(Math.max(0, since - 5000));
    const keys = new Set(pending.map(opKey));
    let data = merge(state.data, res, keys);
    // A merged player means references changed everywhere: start fresh from the server.
    if (since > 0 && res.players.some((p) => p.mergedInto)) {
      data = merge(empty(), await Api.pull(0), keys);
    }
    since = res.now;
    set({ data, status: pending.length ? "syncing" : "synced", lastSync: Date.now(), error: undefined });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { await signOutLocal(); return; }
    set({ status: navigator.onLine ? "error" : "offline", error: (e as Error).message });
  } finally {
    inflight = false;
    schedule(pending.length ? 1000 : POLL_MS);
  }
}

function enterAccount(me: Me) {
  const cache = read<AcctCache>(acctKey(me.id));
  since = cache?.since ?? 0;
  pending = cache?.pending ?? [];
  write(LAST_ME_KEY, me);
  set({ ready: true, me, data: cache?.data ?? empty(), status: "syncing" });
  void tick();
}

async function signOutLocal() {
  clearTimeout(timer);
  localStorage.removeItem(LAST_ME_KEY);
  since = 0; pending = [];
  state = { ...state, me: null };
  set({ ready: true, data: loadLocal(), status: "local", lastSync: null });
}

export async function boot() {
  try {
    enterAccount(await Api.me());
  } catch (e) {
    const last = read<Me>(LAST_ME_KEY);
    if (!(e instanceof ApiError) && last) enterAccount(last); // offline: use cached account
    else set({ ready: true, status: "local" });
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void tick(); });
  window.addEventListener("online", () => void tick());
}

export async function signIn(me: Me) {
  const local = loadLocal();
  enterAccount(me);
  if (local.games.length || local.players.length) {
    const n = local.games.length;
    if (confirm(`Copy ${n} game${n === 1 ? "" : "s"} and ${local.players.length} players from this phone into your account?`)) {
      const ids = new Set(state.data.games.map((g) => g.id));
      update((d) => ({ ...d,
        players: [...d.players, ...local.players.filter((p) => !d.players.some((x) => x.id === p.id))],
        games: [...d.games, ...local.games.filter((g) => !ids.has(g.id))] }));
    }
  }
}

export async function signOut() {
  if (pending.length && !confirm(`${pending.length} change(s) haven't synced yet and will be lost. Sign out anyway?`)) return;
  try { await Api.logout(); } catch { /* ignore */ }
  if (state.me) localStorage.removeItem(acctKey(state.me.id));
  await signOutLocal();
}

/** Force the next poll to fetch everything. */
export function resync() { since = 0; void tick(); }

export function useStore(): State {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
}
