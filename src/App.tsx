import { useMemo, useRef, useState } from "react";
import { useData } from "./store";
import {
  Data, Game, ID, Player, Round, uid, inr, r2, roundNet, roundAmount, outstanding, simplify,
  playerStats, headToHead, cumulative, exportGame, encodeExport, decodeExport, importGame, gameNet,
} from "./model";

type Update = (fn: (d: Data) => Data) => void;
type View = { name: "home" } | { name: "game"; id: ID };

export default function App() {
  const [data, update] = useData();
  const [view, setView] = useState<View>({ name: "home" });
  const game = view.name === "game" ? data.games.find((g) => g.id === view.id) : undefined;
  return game
    ? <GameView data={data} update={update} game={game} back={() => setView({ name: "home" })} />
    : <Home data={data} update={update} open={(id) => setView({ name: "game", id })} />;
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

function Home({ data, update, open }: { data: Data; update: Update; open: (id: ID) => void }) {
  const [tab, setTab] = useState<"games" | "players" | "stats">("games");
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const games = [...data.games].sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <div className="app">
      <header className="top"><h1>Cambio</h1>
        <button className="ghost" onClick={() => setImporting(true)}>Import</button></header>
      <nav className="tabs">
        {(["games", "players", "stats"] as const).map((t) =>
          <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
      </nav>
      <main>
        {tab === "games" && <>
          {games.length === 0 && <p className="empty">No games yet. Start one for tonight.</p>}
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
        {tab === "players" && <PlayersTab data={data} update={update} />}
        {tab === "stats" && <StatsPanel data={data} rounds={data.games.flatMap((g) => g.rounds)}
          ids={data.players.map((p) => p.id)} title="All games" />}
      </main>
      {tab === "games" && <button className="fab" onClick={() => setCreating(true)}>+ New game</button>}
      {creating && <NewGame data={data} update={update} onClose={() => setCreating(false)} onCreated={open} />}
      {importing && <ImportModal data={data} update={update} onClose={() => setImporting(false)} onImported={open} />}
    </div>
  );
}

function PlayersTab({ data, update }: { data: Data; update: Update }) {
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<ID | null>(null);
  const [editName, setEditName] = useState("");
  const used = new Set(data.games.flatMap((g) => g.playerIds));
  return (
    <div>
      <form className="inline" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { addPlayer(update, data, name); setName(""); } }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Add player name" />
        <button className="primary">Add</button>
      </form>
      {data.players.length === 0 && <p className="empty">No players yet.</p>}
      {data.players.map((p) => (
        <div key={p.id} className="card row-card">
          {editing === p.id
            ? <form className="inline grow" onSubmit={(e) => { e.preventDefault();
                update((d) => ({ ...d, players: d.players.map((x) => x.id === p.id ? { ...x, name: editName.trim() || x.name } : x) }));
                setEditing(null); }}>
                <input autoFocus value={editName} onChange={(e) => setEditName(e.target.value)} />
                <button className="primary">Save</button></form>
            : <>
                <strong>{p.name}</strong>
                <div className="actions">
                  <button className="ghost sm" onClick={() => { setEditing(p.id); setEditName(p.name); }}>Rename</button>
                  {!used.has(p.id) && <button className="ghost sm danger" onClick={() =>
                    update((d) => ({ ...d, players: d.players.filter((x) => x.id !== p.id) }))}>Delete</button>}
                </div>
              </>}
        </div>
      ))}
    </div>
  );
}

function PlayerPicker({ data, update, selected, setSelected }:
  { data: Data; update: Update; selected: ID[]; setSelected: (ids: ID[]) => void }) {
  const [name, setName] = useState("");
  const toggle = (id: ID) => setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <>
      <div className="chips">
        {data.players.map((p) => (
          <button type="button" key={p.id} className={"chip " + (selected.includes(p.id) ? "sel" : "")} onClick={() => toggle(p.id)}>{p.name}</button>
        ))}
      </div>
      <div className="inline">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New player"
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (name.trim()) { const id = addPlayer(update, data, name); if (!selected.includes(id)) setSelected([...selected, id]); setName(""); } } }} />
        <button type="button" className="ghost" onClick={() => { if (name.trim()) { const id = addPlayer(update, data, name); if (!selected.includes(id)) setSelected([...selected, id]); setName(""); } }}>Add</button>
      </div>
    </>
  );
}

function NewGame({ data, update, onClose, onCreated }:
  { data: Data; update: Update; onClose: () => void; onCreated: (id: ID) => void }) {
  const last = [...data.games].sort((a, b) => b.createdAt - a.createdAt)[0];
  const [name, setName] = useState(new Date().toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }));
  const [mult, setMult] = useState(String(last?.multiplier ?? 10));
  const [sel, setSel] = useState<ID[]>(last ? last.playerIds.filter((id) => !last.inactiveIds.includes(id)) : []);
  const m = Number(mult);
  const ok = sel.length >= 2 && m > 0;
  return (
    <Modal title="New game" onClose={onClose}>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Multiplier (₹ per point of difference)<input type="number" inputMode="decimal" value={mult} onChange={(e) => setMult(e.target.value)} /></label>
      <div className="label">Players ({sel.length})</div>
      <PlayerPicker data={data} update={update} selected={sel} setSelected={setSel} />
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

function GameView({ data, update, game, back }: { data: Data; update: Update; game: Game; back: () => void }) {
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
          <div key={id} className={"score " + (game.inactiveIds.includes(id) ? "inactive" : "")}>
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
        {tab === "stats" && <StatsPanel data={data} rounds={game.rounds} ids={game.playerIds} title={game.name} />}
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
  return (
    <Modal title="Game settings" onClose={onClose}>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Multiplier for new rounds<input type="number" inputMode="decimal" value={mult} onChange={(e) => setMult(e.target.value)} /></label>
      <p className="muted">Existing rounds keep the multiplier they were played with.</p>
      <button className="primary block" disabled={!(Number(mult) > 0)} onClick={() => {
        updateGame(update, game.id, (g) => ({ ...g, name: name.trim() || g.name, multiplier: Number(mult) })); onClose(); }}>Save</button>
      <button className="ghost block danger" onClick={() => {
        if (confirm(`Delete "${game.name}" and all its rounds?`)) {
          update((d) => ({ ...d, games: d.games.filter((g) => g.id !== game.id) })); onDelete(); } }}>Delete game</button>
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
        <PlayerPicker data={{ ...data, players: data.players.filter((p) => !game.playerIds.includes(p.id)) }}
          update={update} selected={sel} setSelected={setSel} />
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

function StatsPanel({ data, rounds, ids, title }: { data: Data; rounds: Round[]; ids: ID[]; title: string }) {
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
          <td>{nameOf(data, s.id)}</td><td className={sign(s.net)}>{signed(s.net)}</td><td>{s.wins}</td><td>{s.losses}</td>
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
