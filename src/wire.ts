// Shapes exchanged between the app and the sync API.

export interface WirePlayer {
  id: string; name: string; email?: string | null; userId?: string | null;
  mergedInto?: string | null; deleted?: boolean; updatedAt?: number;
}
export interface WireGame {
  id: string; name: string; multiplier: number; playerIds: string[]; inactiveIds: string[];
  createdAt: number; createdBy?: string; deleted?: boolean; updatedAt?: number;
}
export interface WireRound {
  id: string; gameId: string; at: number; winners: string[]; losers: string[];
  diff: number; multiplier: number; deleted?: boolean; updatedAt?: number;
}
export interface WireSettlement {
  id: string; gameId: string; at: number; from: string; to: string; amount: number;
  deleted?: boolean; updatedAt?: number;
}

export type Op =
  | { kind: "player"; op: "upsert" | "delete"; row: WirePlayer }
  | { kind: "game"; op: "upsert" | "delete"; row: WireGame }
  | { kind: "round"; op: "upsert" | "delete"; row: WireRound }
  | { kind: "settlement"; op: "upsert" | "delete"; row: WireSettlement };

export interface SyncResponse {
  now: number;
  players: WirePlayer[];
  games: WireGame[];
  rounds: WireRound[];
  settlements: WireSettlement[];
}

export interface Me {
  id: string; email: string; name: string; picture?: string | null; playerId: string;
}
