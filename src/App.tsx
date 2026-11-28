import { useEffect, useMemo, useRef, useState } from "react";
import { useStore, update as storeUpdate, signIn, signOut, resync, applyRemotePlayer, State } from "./store";
import { Api } from "./sync";
import {
  Data, Game, ID, Player, Round, uid, inr, r2, roundNet, roundAmount, outstanding, simplify,
  playerStats, headToHead, cumulative, exportGame, encodeExport, decodeExport, importGame, gameNet,
} from "./model";

type Update = (fn: (d: Data) => Data) => void;
type View = { name: "home" } | { name: "game"; id: ID } | { name: "player"; id: ID; from: View };
type Nav = { openGame: (id: ID) => void; openPlayer: (id: ID) => void };

export default function App() {
  const st = useStore();
  const data = st.data;
  const update = storeUpdate;
  const [view, setView] = useState<View>({ name: "home" });
  if (!st.ready) return <div className="app"><p className="empty">Loading…</p></div>;
  const nav: Nav = {
    openGame: (id) => setView({ name: "game", id }),
    openPlayer: (id) => setView((v) => ({ name: "player", id, from: v })),
  };
  if (view.name === "player" && data.players.some((p) => p.id === view.id))
    return <PlayerProfile st={st} id={view.id} nav={nav} back={() => setView(view.from)} />;
  const game = view.name === "game" ? data.games.find((g) => g.id === view.id) : undefined;
  return game
    ? <GameView data={data} update={update} game={game} nav={nav} back={() => setView({ name: "home" })} />
    : <Home st={st} update={update} nav={nav} />;
}

/* ---------------- helpers ---------------- */

const nameOf = (data: Data, id: ID) => data.players.find((p) => p.id === id)?.name ?? "?";
const fmtDate = (t: number) =>
  new Date(t).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const sign = (n: number) => (n > 0.005 ? "pos" : n < -0.005 ? "neg" : "");
const signed = (n: number) => (n > 0.005 ? "+" : n < -0.005 ? "−" : "") + inr(Math.abs(n));

function updateGame(update: Update, id: ID, fn: (g: Game) => Game) {
  update((d) => ({ ...d, games: d.games.map((g) => (g.id === id ? { ...fn(g), updatedAt: Date.now() } : g)) }));
}

function addPlayer(update: Update, data: Data, name: string): ID {
  const n = name.trim();
  const existing = data.players.find((p) => p.name.toLowerCase() === n.toLowerCase());
  if (existing) return existing.id;
  const p: Player = { id: uid(), name: n };
  update((d) => ({ ...d, players: [...d.players, p] }));
  return p.id;
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head"><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
      </div>
    </div>
  );
}

/* ---------------- Home ---------------- */

function Home({ st, update, nav }: { st: State; update: Update; nav: Nav }) {
  const data = st.data;
  const open = nav.openGame;
  const [tab, setTab] = useState<"games" | "players" | "stats">("games");
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [account, setAccount] = useState(false);
  const [q, setQ] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const ql = q.trim().toLowerCase();
  const games = [...data.games].sort((a, b) => b.updatedAt - a.updatedAt).filter((g) =>
    (!ql || g.name.toLowerCase().includes(ql) || g.playerIds.some((id) => nameOf(data, id).toLowerCase().includes(ql)))
    && (!onlyOpen || simplify(outstanding(g)).length > 0));
  return (
    <div className="app">
      <header className="top"><h1>Cambio</h1>
        <button className="ghost" onClick={() => setImporting(true)}>Import</button>
        <button className="account-btn" onClick={() => setAccount(true)} aria-label="Account">
          {st.me ? (st.me.picture ? <img src={st.me.picture} alt="" referrerPolicy="no-referrer" /> : st.me.name[0]) : "Sign in"}
          {st.me && <i className={"dot " + st.status} />}
        </button></header>
      <nav className="tabs">
        {(["games", "players", "stats"] as const).map((t) =>
          <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
      </nav>
      <main>
        {tab === "games" && <>
          {data.games.length > 3 && <div className="inline">
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search games or players" />
            <button className={"ghost " + (onlyOpen ? "on" : "")} onClick={() => setOnlyOpen(!onlyOpen)}>Unsettled</button>
          </div>}
          {games.length === 0 && <p className="empty">{data.games.length ? "No matching games." : "No games yet. Start one for tonight."}</p>}
          {games.map((g) => {
            const out = simplify(outstanding(g));
            return (
              <button key={g.id} className="card row-card" onClick={() => open(g.id)}>
                <div><strong>{g.name}</strong>
                  <div className="muted">{fmtDate(g.createdAt)} · {g.rounds.length} rounds · {g.playerIds.length} players · ×{g.multiplier}</div></div>
                <span className={"pill " + (out.length ? "warn" : "ok")}>{out.length ? `${out.length} to settle` : "settled"}</span>
              </button>
            );
          })}
        </>}
        {tab === "players" && <PlayersTab st={st} update={update} nav={nav} />}
        {tab === "stats" && <StatsPanel data={data} rounds={data.games.flatMap((g) => g.rounds)}
          ids={data.players.map((p) => p.id)} title="All games" onPlayer={nav.openPlayer} />}
      </main>
      {tab === "games" && <button className="fab" onClick={() => setCreating(true)}>+ New game</button>}
      {creating && <NewGame st={st} update={update} onClose={() => setCreating(false)} onCreated={open} />}
      {account && <AccountModal st={st} onClose={() => setAccount(false)} />}
      {importing && <ImportModal data={data} update={update} onClose={() => setImporting(false)} onImported={open} />}
    </div>
  );
}

function PlayersTab({ st, update, nav }: { st: State; update: Update; nav: Nav }) {
  const data = st.data;
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const [editing, setEditing] = useState<ID | null>(null);
  const [editName, setEditName] = useState("");
  const [linking, setLinking] = useState<Player | null>(null);
  const used = new Set(data.games.flatMap((g) => g.playerIds));
  const players = [...data.players].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div>
      <form className="inline" onSubmit={async (e) => { e.preventDefault();
        if (!name.trim()) return;
        try { setMsg(""); await addPlayerSmart(st, name); setName(""); } catch (ex) { setMsg((ex as Error).message); } }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={st.me ? "Name or email" : "Add player name"} />
        <button className="primary">Add</button>
      </form>
      {msg && <p className="neg">{msg}</p>}
      {players.length === 0 && <p className="empty">No players yet.</p>}
      {players.map((p) => (
        <div key={p.id} className="card row-card">
          {editing === p.id
            ? <form className="inline grow" onSubmit={(e) => { e.preventDefault();
                update((d) => ({ ...d, players: d.players.map((x) => x.id === p.id ? { ...x, name: editName.trim() || x.name } : x) }));
                setEditing(null); }}>
                <input autoFocus value={editName} onChange={(e) => setEditName(e.target.value)} />
                <button className="primary">Save</button></form>
            : <>
                <button className="link grow" onClick={() => nav.openPlayer(p.id)}>
                  <strong>{p.name}</strong>{st.me?.playerId === p.id && <span className="pill ok">you</span>}
                  {p.email && <div className="muted">{p.email}{p.userId ? " · signed up" : ""}</div>}
                </button>
                <div className="actions">
                  <button className="ghost sm" onClick={() => { setEditing(p.id); setEditName(p.name); }}>Rename</button>
                  {st.me && !p.email && <button className="ghost sm" onClick={() => setLinking(p)}>Add email</button>}
                  {!used.has(p.id) && st.me?.playerId !== p.id && <button className="ghost sm danger" onClick={() =>
                    update((d) => ({ ...d, players: d.players.filter((x) => x.id !== p.id) }))}>Delete</button>}
                </div>
              </>}
        </div>
      ))}
      {linking && <LinkEmailModal player={linking} onClose={() => setLinking(null)} />}
    </div>
  );
}

function LinkEmailModal({ player, onClose }: { player: Player; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Email for ${player.name}`} onClose={onClose}>
      <p className="muted">Once {player.name} signs in with this Google email, they'll see every game they played. If someone with this email is already a player, the two are merged and all rounds move over.</p>
      <label>Email<input type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="friend@gmail.com" /></label>
      {err && <p className="neg">{err}</p>}
      <button className="primary block" disabled={busy || !email.includes("@")} onClick={async () => {
        setBusy(true); setErr("");
        try { await Api.linkEmail(player.id, email); resync(); onClose(); }
        catch (e) { setErr((e as Error).message); setBusy(false); }
      }}>{busy ? "Saving…" : "Save email"}</button>
    </Modal>
  );
}

/** Adds by email (online, account mode) or by plain name. Returns the player id. */
async function addPlayerSmart(st: State, input: string): Promise<ID> {
  const v = input.trim();
  if (v.includes("@")) {
    if (!st.me) throw new Error("Sign in to add players by email");
    const existing = st.data.players.find((p) => p.email?.toLowerCase() === v.toLowerCase());
    if (existing) return existing.id;
    const p = await Api.addEmailPlayer(v);
    applyRemotePlayer(p);
    return p.id;
  }
  return addPlayer(storeUpdate, st.data, v);
}

function PlayerPicker({ st, players, selected, setSelected }:
  { st: State; players?: Player[]; selected: ID[]; setSelected: (ids: ID[]) => void }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const list = players ?? st.data.players;
  const toggle = (id: ID) => setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const ql = name.trim().toLowerCase();
  const shown = ql ? list.filter((p) => p.name.toLowerCase().includes(ql) || p.email?.includes(ql) || selected.includes(p.id)) : list;
  const add = async () => {
    if (!name.trim() || busy) return;
    const exact = list.find((p) => p.name.toLowerCase() === ql || p.email === ql);
    setBusy(true); setErr("");
    try {
      const id = exact?.id ?? await addPlayerSmart(st, name);
      if (!selected.includes(id)) setSelected([...selected, id]);
      setName("");
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  return (
    <>
      <div className="inline">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={st.me ? "Search, or add by name / email" : "Search or add new player"}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } }} />
        <button type="button" className="ghost" disabled={busy} onClick={() => void add()}>Add</button>
      </div>
      {err && <p className="neg">{err}</p>}
      <div className="chips">
        {[...shown].sort((a, b) => a.name.localeCompare(b.name)).map((p) => (
          <button type="button" key={p.id} className={"chip " + (selected.includes(p.id) ? "sel" : "")} onClick={() => toggle(p.id)}
            title={p.email ?? undefined}>{p.name}{p.email ? " ✉" : ""}</button>
        ))}
      </div>
    </>
  );
}

function NewGame({ st, update, onClose, onCreated }:
  { st: State; update: Update; onClose: () => void; onCreated: (id: ID) => void }) {
  const data = st.data;
  const last = [...data.games].sort((a, b) => b.createdAt - a.createdAt)[0];
  const [name, setName] = useState(new Date().toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }));
  const [mult, setMult] = useState(String(last?.multiplier ?? 10));
  const [sel, setSel] = useState<ID[]>(() => {
    const ids = last ? last.playerIds.filter((id) => !last.inactiveIds.includes(id)) : [];
    return st.me && !ids.includes(st.me.playerId) ? [st.me.playerId, ...ids] : ids;
  });
  const m = Number(mult);
  const ok = sel.length >= 2 && m > 0;
  return (
    <Modal title="New game" onClose={onClose}>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Multiplier (₹ per point of difference)<input type="number" inputMode="decimal" value={mult} onChange={(e) => setMult(e.target.value)} /></label>
      <div className="label">Players ({sel.length})</div>
      <PlayerPicker st={st} selected={sel} setSelected={setSel} />
      <button className="primary block" disabled={!ok} onClick={() => {
        const g: Game = { id: uid(), name: name.trim() || "Game", createdAt: Date.now(), updatedAt: Date.now(),
          multiplier: m, playerIds: sel, inactiveIds: [], rounds: [], settlements: [] };
        update((d) => ({ ...d, games: [g, ...d.games] }));
        onClose(); onCreated(g.id);
      }}>Start game</button>
      {sel.length < 2 && <p className="muted center">Pick at least 2 players</p>}
    </Modal>
  );
}

/* ---------------- Game ---------------- */

function GameView({ data, update, game, nav, back }: { data: Data; update: Update; game: Game; nav: Nav; back: () => void }) {
  const [tab, setTab] = useState<"rounds" | "settle" | "stats" | "players">("rounds");
  const [roundForm, setRoundForm] = useState<Round | "new" | null>(null);
  const [sharing, setSharing] = useState(false);
  const [editing, setEditing] = useState(false);
  const net = gameNet(game);
  const ranked = [...game.playerIds].sort((a, b) => net[b] - net[a]);
  return (
    <div className="app">
      <header className="top">
        <button className="icon" onClick={back} aria-label="Back">←</button>
        <h1 className="grow ellipsis" onClick={() => setEditing(true)}>{game.name}</h1>
        <button className="ghost" onClick={() => setSharing(true)}>Share</button>
      </header>
      <div className="scorebar">
        {ranked.map((id) => (
          <div key={id} className={"score " + (game.inactiveIds.includes(id) ? "inactive" : "")} onClick={() => nav.openPlayer(id)}>
            <span>{nameOf(data, id)}</span><b className={sign(net[id])}>{signed(net[id])}</b>
          </div>
        ))}
      </div>
      <nav className="tabs">
        {(["rounds", "settle", "stats", "players"] as const).map((t) =>
          <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
      </nav>
      <main>
        {tab === "rounds" && <RoundsList data={data} game={game} onEdit={(r) => setRoundForm(r)} />}
        {tab === "settle" && <SettlePanel data={data} update={update} game={game} />}
        {tab === "stats" && <StatsPanel data={data} rounds={game.rounds} ids={game.playerIds} title={game.name} onPlayer={nav.openPlayer} />}
        {tab === "players" && <GamePlayers data={data} update={update} game={game} />}
      </main>
      {tab === "rounds" && <button className="fab" onClick={() => setRoundForm("new")}>+ Round</button>}
      {roundForm && <RoundForm data={data} update={update} game={game} round={roundForm === "new" ? undefined : roundForm} onClose={() => setRoundForm(null)} />}
      {sharing && <ShareModal data={data} game={game} onClose={() => setSharing(false)} />}
      {editing && <EditGame update={update} game={game} onClose={() => setEditing(false)} onDelete={back} />}
    </div>
  );
}

function EditGame({ update, game, onClose, onDelete }: { update: Update; game: Game; onClose: () => void; onDelete: () => void }) {
  const [name, setName] = useState(game.name);
  const [mult, setMult] = useState(String(game.multiplier));
  const { me } = useStore();
  // Local games and games not yet synced have no creator yet; they belong to this phone's user.
  const canDelete = !me || !game.createdBy || game.createdBy === me.id;
  return (
    <Modal title="Game settings" onClose={onClose}>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Multiplier for new rounds<input type="number" inputMode="decimal" value={mult} onChange={(e) => setMult(e.target.value)} /></label>
      <p className="muted">Existing rounds keep the multiplier they were played with.</p>
      <button className="primary block" disabled={!(Number(mult) > 0)} onClick={() => {
        updateGame(update, game.id, (g) => ({ ...g, name: name.trim() || g.name, multiplier: Number(mult) })); onClose(); }}>Save</button>
      {canDelete ? (
        <button className="ghost block danger" onClick={() => {
          if (confirm(`Delete "${game.name}" and all its rounds?`)) {
            update((d) => ({ ...d, games: d.games.filter((g) => g.id !== game.id) })); onDelete(); } }}>Delete game</button>
      ) : <p className="muted">Only the person who created this game can delete it.</p>}
    </Modal>
  );
}

function RoundsList({ data, game, onEdit }: { data: Data; game: Game; onEdit: (r: Round) => void }) {
  if (!game.rounds.length) return <p className="empty">No rounds yet. Tap “+ Round” after each hand.</p>;
  const rounds = game.rounds.map((r, i) => ({ r, n: i + 1 })).reverse();
  return <>{rounds.map(({ r, n }) => {
    const net = roundNet(r);
    return (
      <button key={r.id} className="card round" onClick={() => onEdit(r)}>
        <div className="round-head"><span className="muted">#{n} · {fmtDate(r.at)}</span>
          <span className="muted">diff {r.diff} × {r.multiplier} = {inr(roundAmount(r))}</span></div>
        <div className="round-body">
          <div>{r.winners.map((id) => <div key={id}><span className="tag win">W</span>{nameOf(data, id)} <b className="pos">+{inr(net[id])}</b></div>)}</div>
          <div>{r.losers.map((id) => <div key={id}><span className="tag lose">L</span>{nameOf(data, id)} <b className="neg">−{inr(-net[id])}</b></div>)}</div>
        </div>
      </button>
    );
  })}</>;
}

function RoundForm({ data, update, game, round, onClose }:
  { data: Data; update: Update; game: Game; round?: Round; onClose: () => void }) {
  const [winners, setWinners] = useState<ID[]>(round?.winners ?? []);
  const [losers, setLosers] = useState<ID[]>(round?.losers ?? []);
  const [diff, setDiff] = useState(round ? String(round.diff) : "");
  const mult = round?.multiplier ?? game.multiplier;
  // Allow editing old rounds that include players who've since left.
  const ids = game.playerIds.filter((id) => !game.inactiveIds.includes(id) || round?.winners.includes(id) || round?.losers.includes(id));
  const d = Number(diff);
  const valid = winners.length > 0 && losers.length > 0 && d > 0;
  const draft: Round = { id: round?.id ?? uid(), at: round?.at ?? Date.now(), winners, losers, diff: d, multiplier: mult };
  const net = valid ? roundNet(draft) : {};
  const flip = (list: ID[], set: (x: ID[]) => void, other: ID[], setOther: (x: ID[]) => void, id: ID) => {
    if (list.includes(id)) set(list.filter((x) => x !== id));
    else { set([...list, id]); if (other.includes(id)) setOther(other.filter((x) => x !== id)); }
  };
  const save = () => {
    updateGame(update, game.id, (g) => ({ ...g, rounds: round ? g.rounds.map((x) => (x.id === round.id ? draft : x)) : [...g.rounds, draft] }));
    onClose();
  };
  return (
    <Modal title={round ? "Edit round" : "New round"} onClose={onClose}>
      <div className="label">Winner(s)</div>
      <div className="chips">{ids.map((id) => <button key={id} className={"chip " + (winners.includes(id) ? "sel win" : "")}
        onClick={() => flip(winners, setWinners, losers, setLosers, id)}>{nameOf(data, id)}</button>)}</div>
      <div className="label">Loser(s)</div>
      <div className="chips">{ids.map((id) => <button key={id} className={"chip " + (losers.includes(id) ? "sel lose" : "")}
        onClick={() => flip(losers, setLosers, winners, setWinners, id)}>{nameOf(data, id)}</button>)}</div>
      <div className="label">Card difference (loser total − winner total)</div>
      <div className="stepper">
        <button onClick={() => setDiff(String(Math.max(0, (Number(diff) || 0) - 1)))}>−</button>
        <input type="number" inputMode="numeric" value={diff} onChange={(e) => setDiff(e.target.value)} placeholder="0" />
        <button onClick={() => setDiff(String((Number(diff) || 0) + 1))}>+</button>
      </div>
      <div className="preview">
        {valid ? <>
          <div className="muted">{d} × ₹{mult} = <b>{inr(d * mult)}</b></div>
          {[...winners, ...losers].map((id) => <div key={id} className="between"><span>{nameOf(data, id)}</span><b className={sign(net[id])}>{signed(net[id])}</b></div>)}
        </> : <span className="muted">Pick winner(s), loser(s) and the difference</span>}
      </div>
      <button className="primary block" disabled={!valid} onClick={save}>{round ? "Save changes" : "Add round"}</button>
      {round && <button className="ghost block danger" onClick={() => {
        if (confirm("Delete this round?")) { updateGame(update, game.id, (g) => ({ ...g, rounds: g.rounds.filter((x) => x.id !== round.id) })); onClose(); } }}>Delete round</button>}
    </Modal>
  );
}

function GamePlayers({ data, update, game }: { data: Data; update: Update; game: Game }) {
  const [adding, setAdding] = useState(false);
  const [sel, setSel] = useState<ID[]>([]);
  const inRounds = new Set(game.rounds.flatMap((r) => [...r.winners, ...r.losers]));
  const setInactive = (id: ID, inactive: boolean) => updateGame(update, game.id, (g) => ({
    ...g, inactiveIds: inactive ? [...g.inactiveIds, id] : g.inactiveIds.filter((x) => x !== id) }));
  return (
    <div>
      <p className="muted">Players who leave stay in the history and balances; they just won't appear when adding new rounds.</p>
      {game.playerIds.map((id) => {
        const inactive = game.inactiveIds.includes(id);
        return (
          <div key={id} className="card row-card">
            <span className={inactive ? "muted" : ""}><strong>{nameOf(data, id)}</strong>{inactive && " · left"}</span>
            <div className="actions">
              {inactive
                ? <button className="ghost sm" onClick={() => setInactive(id, false)}>Rejoin</button>
                : <button className="ghost sm" onClick={() => setInactive(id, true)}>Leave</button>}
              {!inRounds.has(id) && !game.settlements.some((s) => s.from === id || s.to === id) &&
                <button className="ghost sm danger" onClick={() => updateGame(update, game.id, (g) => ({
                  ...g, playerIds: g.playerIds.filter((x) => x !== id), inactiveIds: g.inactiveIds.filter((x) => x !== id) }))}>Remove</button>}
            </div>
          </div>
        );
      })}
      <button className="ghost block" onClick={() => { setSel([]); setAdding(true); }}>+ Add players to this game</button>
      {adding && <Modal title="Add players" onClose={() => setAdding(false)}>
        <PlayerPickerFor data={data} exclude={game.playerIds} selected={sel} setSelected={setSel} />
        <button className="primary block" disabled={!sel.length} onClick={() => {
          updateGame(update, game.id, (g) => ({ ...g, playerIds: [...g.playerIds, ...sel.filter((x) => !g.playerIds.includes(x))] }));
          setAdding(false); }}>Add {sel.length || ""}</button>
      </Modal>}
    </div>
  );
}

function SettlePanel({ data, update, game }: { data: Data; update: Update; game: Game }) {
  const bal = outstanding(game);
  const plan = simplify(bal);
  const [manual, setManual] = useState(false);
  const [from, setFrom] = useState<ID>("");
  const [to, setTo] = useState<ID>("");
  const [amt, setAmt] = useState("");
  const pay = (f: ID, t: ID, a: number) => updateGame(update, game.id, (g) => ({
    ...g, settlements: [...g.settlements, { id: uid(), at: Date.now(), from: f, to: t, amount: r2(a) }] }));
  return (
    <div>
      <h3>Who pays whom</h3>
      {plan.length === 0 && <p className="empty">All settled 🎉</p>}
      {plan.map((p, i) => (
        <div key={i} className="card row-card">
          <div><strong>{nameOf(data, p.from)}</strong> → <strong>{nameOf(data, p.to)}</strong>
            <div className="big">{inr(p.amount)}</div></div>
          <button className="primary sm" onClick={() => pay(p.from, p.to, p.amount)}>Mark paid</button>
        </div>
      ))}
      <h3>Outstanding balances</h3>
      <div className="card">
        {game.playerIds.map((id) => <div key={id} className="between"><span>{nameOf(data, id)}</span>
          <b className={sign(bal[id])}>{bal[id] > 0.005 ? "gets " : bal[id] < -0.005 ? "owes " : ""}{inr(Math.abs(bal[id] ?? 0))}</b></div>)}
      </div>
      <button className="ghost block" onClick={() => { setFrom(""); setTo(""); setAmt(""); setManual(true); }}>Record a different payment</button>
      {game.settlements.length > 0 && <>
        <h3>Payments made</h3>
        {[...game.settlements].reverse().map((s) => (
          <div key={s.id} className="card row-card">
            <div>{nameOf(data, s.from)} paid {nameOf(data, s.to)} <b>{inr(s.amount)}</b><div className="muted">{fmtDate(s.at)}</div></div>
            <button className="ghost sm danger" onClick={() => updateGame(update, game.id, (g) => ({ ...g, settlements: g.settlements.filter((x) => x.id !== s.id) }))}>Undo</button>
          </div>
        ))}
      </>}
      {manual && <Modal title="Record payment" onClose={() => setManual(false)}>
        <label>From<select value={from} onChange={(e) => setFrom(e.target.value)}><option value="">—</option>
          {game.playerIds.map((id) => <option key={id} value={id}>{nameOf(data, id)}</option>)}</select></label>
        <label>To<select value={to} onChange={(e) => setTo(e.target.value)}><option value="">—</option>
          {game.playerIds.map((id) => <option key={id} value={id}>{nameOf(data, id)}</option>)}</select></label>
        <label>Amount (₹)<input type="number" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} /></label>
        <button className="primary block" disabled={!from || !to || from === to || !(Number(amt) > 0)}
          onClick={() => { pay(from, to, Number(amt)); setManual(false); }}>Save payment</button>
      </Modal>}
    </div>
  );
}

/* ---------------- Stats ---------------- */

const COLORS = ["#2a78d6", "#d64545", "#1f9d6b", "#d68a1f", "#8a4fd6", "#1fa2b3", "#c2459c", "#6b7a1f", "#555"];

function StatsPanel({ data, rounds, ids, title, onPlayer }: { data: Data; rounds: Round[]; ids: ID[]; title: string; onPlayer?: (id: ID) => void }) {
  const stats = useMemo(() => playerStats(rounds, ids).filter((s) => s.rounds > 0 || ids.length < 12).sort((a, b) => b.net - a.net), [rounds, ids]);
  const h2h = useMemo(() => headToHead(rounds), [rounds]);
  const active = stats.filter((s) => s.rounds > 0).map((s) => s.id);
  if (!rounds.length) return <p className="empty">No rounds played yet.</p>;
  const total = rounds.reduce((a, r) => a + roundAmount(r), 0);
  const biggest = rounds.reduce((a, r) => (roundAmount(r) > roundAmount(a) ? r : a), rounds[0]);
  return (
    <div>
      <div className="tiles">
        <div className="tile"><span>Rounds</span><b>{rounds.length}</b></div>
        <div className="tile"><span>Money moved</span><b>{inr(total)}</b></div>
        <div className="tile"><span>Biggest round</span><b>{inr(roundAmount(biggest))}</b></div>
      </div>
      <h3>Leaderboard · {title}</h3>
      <div className="table-wrap"><table>
        <thead><tr><th>Player</th><th>Net</th><th>W</th><th>L</th><th>Win %</th><th>Best</th><th>Worst</th><th>Streak</th></tr></thead>
        <tbody>{stats.map((s) => <tr key={s.id}>
          <td><button className="link" onClick={() => onPlayer?.(s.id)}>{nameOf(data, s.id)}</button></td><td className={sign(s.net)}>{signed(s.net)}</td><td>{s.wins}</td><td>{s.losses}</td>
          <td>{s.rounds ? Math.round((s.wins / s.rounds) * 100) + "%" : "–"}</td>
          <td className="pos">{s.biggestWin ? inr(s.biggestWin) : "–"}</td><td className="neg">{s.biggestLoss ? inr(s.biggestLoss) : "–"}</td>
          <td title={`Longest win streak ${s.longestWinStreak}, loss streak ${s.longestLossStreak}`}>
            {s.currentStreak > 0 ? `W${s.currentStreak}` : s.currentStreak < 0 ? `L${-s.currentStreak}` : "–"}
            <span className="muted"> ({s.longestWinStreak}/{s.longestLossStreak})</span></td>
        </tr>)}</tbody>
      </table></div>
      <p className="muted">W/L = rounds won/lost. Streak shows current, and (longest win / longest loss).</p>
      <h3>Net over rounds</h3>
      <Chart data={data} rounds={rounds} ids={active} />
      <h3>Head to head</h3>
      <p className="muted">Each cell is what the row player won from the column player, in total.</p>
      <div className="table-wrap"><table className="h2h">
        <thead><tr><th></th>{active.map((id) => <th key={id}>{nameOf(data, id)}</th>)}</tr></thead>
        <tbody>{active.map((a) => <tr key={a}><th>{nameOf(data, a)}</th>
          {active.map((b) => { const v = h2h[a]?.[b] ?? 0; const back = h2h[b]?.[a] ?? 0;
            return <td key={b} className={a === b ? "self" : v > back ? "pos" : v < back ? "neg" : ""}>{a === b ? "" : v ? inr(r2(v)) : "–"}</td>; })}
        </tr>)}</tbody>
      </table></div>
    </div>
  );
}

function Chart({ data, rounds, ids }: { data: Data; rounds: Round[]; ids: ID[] }) {
  const series = cumulative(rounds, ids);
  const n = rounds.length;
  const all = Object.values(series).flat();
  const max = Math.max(1, ...all), min = Math.min(-1, ...all);
  const W = 340, H = 180, P = 6;
  const x = (i: number) => P + (i / Math.max(1, n)) * (W - 2 * P);
  const y = (v: number) => P + ((max - v) / (max - min)) * (H - 2 * P);
  return (
    <div className="card">
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Cumulative net per player">
        <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} className="axis" />
        {ids.map((id, k) => <polyline key={id} fill="none" stroke={COLORS[k % COLORS.length]} strokeWidth="2" strokeLinejoin="round"
          points={series[id].map((v, i) => `${x(i)},${y(v)}`).join(" ")} />)}
      </svg>
      <div className="legend">{ids.map((id, k) => <span key={id}><i style={{ background: COLORS[k % COLORS.length] }} />{nameOf(data, id)} {signed(series[id][n])}</span>)}</div>
    </div>
  );
}

/* ---------------- Share / import ---------------- */

function summaryText(data: Data, g: Game): string {
  const net = gameNet(g);
  const plan = simplify(outstanding(g));
  const lines = [`🃏 *Cambio – ${g.name}*`, `${g.rounds.length} rounds · ×${g.multiplier}`, "", "*Standings*"];
  [...g.playerIds].sort((a, b) => net[b] - net[a]).forEach((id, i) => lines.push(`${i + 1}. ${nameOf(data, id)}: ${signed(net[id])}`));
  lines.push("", "*To settle*");
  if (!plan.length) lines.push("All settled ✅");
  plan.forEach((p) => lines.push(`${nameOf(data, p.from)} → ${nameOf(data, p.to)}: ${inr(p.amount)}`));
  return lines.join("\n");
}

function ShareModal({ data, game, onClose }: { data: Data; game: Game; onClose: () => void }) {
  const [msg, setMsg] = useState("");
  const text = summaryText(data, game);
  const code = encodeExport(exportGame(data, game));
  const fileName = `cambio-${game.name.replace(/[^\w-]+/g, "_")}.json`;
  const file = () => new File([JSON.stringify(exportGame(data, game))], fileName, { type: "application/json" });
  const copy = async (s: string, what: string) => {
    try { await navigator.clipboard.writeText(s); setMsg(`${what} copied`); } catch { setMsg("Copy failed"); }
  };
  return (
    <Modal title="Share game" onClose={onClose}>
      <pre className="summary">{text}</pre>
      <a className="primary block btn" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Send summary on WhatsApp</a>
      <button className="ghost block" onClick={() => copy(text, "Summary")}>Copy summary</button>
      <h3>Hand over the full game</h3>
      <p className="muted">Another phone can import this to see every round and keep adding to it.</p>
      <button className="ghost block" onClick={async () => {
        const f = file();
        if (navigator.canShare?.({ files: [f] })) {
          try { await navigator.share({ files: [f], title: `Cambio – ${game.name}` }); return; } catch { return; }
        }
        const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = fileName; a.click();
        setMsg("File downloaded");
      }}>Share game file</button>
      <button className="ghost block" onClick={() => copy(code, "Game code")}>Copy game code (paste in chat)</button>
      {msg && <p className="muted center">{msg}</p>}
    </Modal>
  );
}

function ImportModal({ data, update, onClose, onImported }:
  { data: Data; update: Update; onClose: () => void; onImported: (id: ID) => void }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const doImport = (raw: string) => {
    try {
      const e = decodeExport(raw);
      const existing = data.games.find((g) => g.id === e.game.id);
      if (existing && !confirm(`You already have "${existing.name}" (${existing.rounds.length} rounds). Replace it with the imported version (${e.game.rounds.length} rounds)?`)) return;
      const res = importGame(data, e);
      update(() => res.data);
      onClose(); onImported(res.gameId);
    } catch (ex) { setErr((ex as Error).message || "Could not read that"); }
  };
  return (
    <Modal title="Import game" onClose={onClose}>
      <button className="primary block" onClick={() => fileRef.current?.click()}>Choose game file</button>
      <input ref={fileRef} type="file" accept=".json,application/json" hidden
        onChange={async (e) => { const f = e.target.files?.[0]; if (f) doImport(await f.text()); }} />
      <div className="label">…or paste a game code</div>
      <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="CAMBIO1:…" />
      <button className="ghost block" disabled={!text.trim()} onClick={() => doImport(text)}>Import code</button>
      {err && <p className="neg center">{err}</p>}
      <p className="muted">Players with the same name are merged with yours.</p>
    </Modal>
  );
}

function PlayerPickerFor({ exclude, selected, setSelected }: { data: Data; exclude: ID[]; selected: ID[]; setSelected: (ids: ID[]) => void }) {
  const st = useStore();
  return <PlayerPicker st={st} players={st.data.players.filter((p) => !exclude.includes(p.id))} selected={selected} setSelected={setSelected} />;
}

/* ---------------- Account ---------------- */

declare global {
  interface Window {
    google?: { accounts: { id: {
      initialize: (o: { client_id: string; callback: (r: { credential: string }) => void }) => void;
      renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
    } } };
  }
}

function loadGis(): Promise<void> {
  if (window.google?.accounts) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = () => res(); s.onerror = () => rej(new Error("Couldn't load Google sign-in"));
    document.head.appendChild(s);
  });
}

const STATUS_TEXT: Record<State["status"], string> = {
  local: "Only on this phone", syncing: "Syncing…", synced: "Synced", offline: "Offline – changes will sync later", error: "Sync problem",
};

function AccountModal({ st, onClose }: { st: State; onClose: () => void }) {
  const btn = useRef<HTMLDivElement>(null);
  const [cfg, setCfg] = useState<{ googleClientId: string | null; devLogin: boolean } | null | "none">(null);
  const [err, setErr] = useState("");
  const [devEmail, setDevEmail] = useState("");
  useEffect(() => {
    if (st.me) return;
    Api.config().then(setCfg).catch(() => setCfg("none"));
  }, [st.me]);
  useEffect(() => {
    if (!cfg || cfg === "none" || !cfg.googleClientId || !btn.current) return;
    const clientId = cfg.googleClientId;
    loadGis().then(() => {
      window.google!.accounts.id.initialize({ client_id: clientId, callback: async ({ credential }) => {
        try { const me = await Api.google(credential); onClose(); await signIn(me); } catch (e) { setErr((e as Error).message); }
      } });
      window.google!.accounts.id.renderButton(btn.current!, { theme: "outline", size: "large", shape: "pill", text: "signin_with" });
    }).catch((e) => setErr(e.message));
  }, [cfg, onClose]);

  if (st.me) return (
    <Modal title="Account" onClose={onClose}>
      <div className="me-card">
        {st.me.picture && <img src={st.me.picture} alt="" referrerPolicy="no-referrer" />}
        <div><strong>{st.me.name}</strong><div className="muted">{st.me.email}</div></div>
      </div>
      <div className="card">
        <div className="between"><span>Status</span><b><i className={"dot inline-dot " + st.status} /> {STATUS_TEXT[st.status]}</b></div>
        <div className="between"><span>Unsynced changes</span><b>{st.pending}</b></div>
        <div className="between"><span>Last synced</span><b>{st.lastSync ? fmtDate(st.lastSync) : "–"}</b></div>
        {st.error && <p className="neg">{st.error}</p>}
      </div>
      <p className="muted">Games sync with everyone in them. Friends added by email see the game once they sign in with that Google account.</p>
      <button className="ghost block" onClick={() => resync()}>Sync now</button>
      <button className="ghost block danger" onClick={async () => { await signOut(); onClose(); }}>Sign out</button>
    </Modal>
  );
  return (
    <Modal title="Sign in" onClose={onClose}>
      <p>Sign in with Google to sync your games across phones and share them live with friends.</p>
      <p className="muted">Without signing in, everything stays on this phone (you can still share games as files).</p>
      {cfg === null && <p className="muted center">Loading…</p>}
      {cfg === "none" && <p className="neg">Sync isn't available on this server.</p>}
      {cfg && cfg !== "none" && !cfg.googleClientId && !cfg.devLogin && <p className="neg">Google sign-in isn't configured yet.</p>}
      <div ref={btn} className="gbtn" />
      {cfg && cfg !== "none" && cfg.devLogin && (
        <form className="inline" onSubmit={async (e) => { e.preventDefault();
          try { const me = await Api.dev(devEmail); onClose(); await signIn(me); } catch (ex) { setErr((ex as Error).message); } }}>
          <input value={devEmail} onChange={(e) => setDevEmail(e.target.value)} placeholder="dev login email" />
          <button className="ghost">Dev sign in</button>
        </form>)}
      {err && <p className="neg">{err}</p>}
    </Modal>
  );
}

/* ---------------- Player profile ---------------- */

function PlayerProfile({ st, id, nav, back }: { st: State; id: ID; nav: Nav; back: () => void }) {
  const data = st.data;
  const p = data.players.find((x) => x.id === id)!;
  const games = data.games.filter((g) => g.playerIds.includes(id))
    .map((g) => ({ g, net: r2(gameNet(g)[id] ?? 0), owe: outstanding(g)[id] ?? 0,
      last: Math.max(g.createdAt, ...g.rounds.map((r) => r.at)) }))
    .sort((a, b) => b.last - a.last);
  const rounds = games.flatMap(({ g }) => g.rounds);
  const s = playerStats(rounds, [id]).find((x) => x.id === id)!;
  const h2h = headToHead(rounds);
  const rivals = data.players.filter((o) => o.id !== id).map((o) => ({
    id: o.id, won: h2h[id]?.[o.id] ?? 0, lost: h2h[o.id]?.[id] ?? 0 }))
    .map((x) => ({ ...x, net: r2(x.won - x.lost) })).filter((x) => x.won || x.lost);
  const favourite = [...rivals].sort((a, b) => b.net - a.net)[0];
  const nemesis = [...rivals].sort((a, b) => a.net - b.net)[0];
  const played = games.filter((x) => x.g.rounds.some((r) => r.winners.includes(id) || r.losers.includes(id)));
  const best = [...played].sort((a, b) => b.net - a.net)[0];
  const worst = [...played].sort((a, b) => a.net - b.net)[0];
  const outstandingTotal = r2(games.reduce((a, x) => a + x.owe, 0));
  return (
    <div className="app">
      <header className="top">
        <button className="icon" onClick={back} aria-label="Back">←</button>
        <h1 className="grow ellipsis">{p.name}</h1>
      </header>
      <main>
        <div className="me-card">
          <div className="avatar">{p.name[0]?.toUpperCase()}</div>
          <div><strong>{p.name}</strong>{st.me?.playerId === id && <span className="pill ok">you</span>}
            <div className="muted">{p.email ? `${p.email}${p.userId ? " · signed up" : " · not signed up yet"}` : "No email linked"}</div></div>
        </div>
        <div className="tiles">
          <div className="tile"><span>Lifetime net</span><b className={sign(s.net)}>{signed(s.net)}</b></div>
          <div className="tile"><span>Games</span><b>{games.length}</b></div>
          <div className="tile"><span>Rounds W / L</span><b>{s.wins} / {s.losses}</b></div>
          <div className="tile"><span>Win rate</span><b>{s.rounds ? Math.round((s.wins / s.rounds) * 100) + "%" : "–"}</b></div>
          <div className="tile"><span>Best night</span><b className="pos">{best && best.net > 0 ? inr(best.net) : "–"}</b></div>
          <div className="tile"><span>Worst night</span><b className="neg">{worst && worst.net < 0 ? inr(-worst.net) : "–"}</b></div>
        </div>
        <div className="card" style={{ marginTop: 10 }}>
          <div className="between"><span>Still to settle</span>
            <b className={sign(outstandingTotal)}>{outstandingTotal > 0.005 ? "is owed " : outstandingTotal < -0.005 ? "owes " : ""}{inr(Math.abs(outstandingTotal))}</b></div>
          <div className="between"><span>Biggest round win / loss</span><b><span className="pos">{inr(s.biggestWin)}</span> / <span className="neg">{inr(s.biggestLoss)}</span></b></div>
          <div className="between"><span>Longest streak W / L</span><b>{s.longestWinStreak} / {s.longestLossStreak}</b></div>
          {favourite && favourite.net > 0 && <div className="between"><span>Wins most from</span><b>{nameOf(data, favourite.id)} <span className="pos">+{inr(favourite.net)}</span></b></div>}
          {nemesis && nemesis.net < 0 && <div className="between"><span>Loses most to</span><b>{nameOf(data, nemesis.id)} <span className="neg">−{inr(-nemesis.net)}</span></b></div>}
        </div>
        {rivals.length > 0 && <>
          <h3>Against each player</h3>
          <div className="table-wrap"><table>
            <thead><tr><th>Player</th><th>Won</th><th>Lost</th><th>Net</th></tr></thead>
            <tbody>{[...rivals].sort((a, b) => b.net - a.net).map((x) => <tr key={x.id}>
              <td><button className="link" onClick={() => nav.openPlayer(x.id)}>{nameOf(data, x.id)}</button></td>
              <td className="pos">{inr(r2(x.won))}</td><td className="neg">{inr(r2(x.lost))}</td><td className={sign(x.net)}>{signed(x.net)}</td></tr>)}</tbody>
          </table></div>
        </>}
        <h3>Games ({games.length})</h3>
        {games.length === 0 && <p className="empty">Not in any games yet.</p>}
        {games.map(({ g, net, owe }) => (
          <button key={g.id} className="card row-card" onClick={() => nav.openGame(g.id)}>
            <div><strong>{g.name}</strong>
              <div className="muted">{fmtDate(g.createdAt)} · {g.rounds.length} rounds{Math.abs(owe) > 0.005 ? ` · ${owe > 0 ? "owed" : "owes"} ${inr(Math.abs(owe))}` : ""}</div></div>
            <b className={sign(net)}>{signed(net)}</b>
          </button>
        ))}
      </main>
    </div>
  );
}
