import { describe, it, expect } from "vitest";
import { roundNet, roundTransfers, simplify, outstanding, Round, Game, importGame, exportGame, encodeExport, decodeExport, playerStats } from "./model";

const rd = (winners: string[], losers: string[], diff: number, at = 0): Round =>
  ({ id: "r" + at, at, winners, losers, diff, multiplier: 10 });

describe("round payouts", () => {
  it("1v1: loser pays diff × multiplier", () => {
    expect(roundNet(rd(["A"], ["D"], 6))).toEqual({ A: 60, D: -60 });
  });
  it("2 winners split", () => {
    expect(roundNet(rd(["A", "B"], ["D"], 6))).toEqual({ A: 30, B: 30, D: -60 });
  });
  it("2 losers split", () => {
    expect(roundNet(rd(["A"], ["C", "D"], 6))).toEqual({ A: 60, C: -30, D: -30 });
  });
  it("2v2: each winner gets 30, pairs carry 15", () => {
    const r = rd(["A", "B"], ["C", "D"], 6);
    expect(roundNet(r)).toEqual({ A: 30, B: 30, C: -30, D: -30 });
    expect(roundTransfers(r).every((t) => t.amount === 15)).toBe(true);
  });
});

describe("settling", () => {
  const g: Game = { id: "g", name: "g", createdAt: 0, updatedAt: 0, multiplier: 10,
    playerIds: ["A", "B", "C"], inactiveIds: [], settlements: [],
    rounds: [rd(["A"], ["B"], 5, 1), rd(["B"], ["C"], 5, 2)] };
  it("simplifies chain debts", () => {
    expect(simplify(outstanding(g))).toEqual([{ from: "C", to: "A", amount: 50 }]);
  });
  it("settlements reduce balance", () => {
    const s = { ...g, settlements: [{ id: "s", at: 3, from: "C", to: "A", amount: 50 }] };
    expect(simplify(outstanding(s))).toEqual([]);
  });
  it("stats & streaks", () => {
    const st = playerStats(g.rounds, g.playerIds).find((s) => s.id === "B")!;
    expect(st).toMatchObject({ wins: 1, losses: 1, net: 0, currentStreak: 1 });
  });
  it("export/import roundtrip merges players by name", () => {
    const data = { version: 1 as const, players: [{ id: "A", name: "Amit" }, { id: "B", name: "Bo" }, { id: "C", name: "Cy" }], games: [g] };
    const code = encodeExport(exportGame(data, g));
    const local = { version: 1 as const, players: [{ id: "x", name: "amit" }], games: [] };
    const res = importGame(local, decodeExport(code));
    expect(res.data.players).toHaveLength(3);
    expect(res.data.games[0].rounds[0].winners).toEqual(["x"]);
  });
});

describe("decodeExport errors", () => {
  it("explains the WhatsApp summary isn't importable", () => {
    expect(() => decodeExport("🃏 *Cambio – x*\n*Standings*\n1. A: +₹30")).toThrow(/WhatsApp summary/);
  });
  it("finds a code inside surrounding chat text", () => {
    const g = { id: "g", name: "g", createdAt: 0, updatedAt: 0, multiplier: 10, playerIds: [], inactiveIds: [], rounds: [], settlements: [] };
    const code = encodeExport(exportGame({ version: 1, players: [], games: [g] }, g));
    expect(decodeExport("here you go:\n" + code + "\nthanks").game.id).toBe("g");
  });
  it("flags a truncated code", () => {
    expect(() => decodeExport("CAMBIO1:eyJr")).toThrow(/incomplete/);
  });
});
