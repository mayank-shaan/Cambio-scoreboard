-- Accounts (Google sign-in)
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  picture TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL
);

-- A player is anyone who appears in a game. Players with an email are global
-- (one row per email) and linked to a user once that person signs in.
CREATE TABLE players (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  user_id TEXT REFERENCES users(id),
  created_by TEXT NOT NULL,
  merged_into TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX players_user ON players(user_id);
CREATE INDEX players_creator ON players(created_by);

CREATE TABLE games (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  multiplier REAL NOT NULL,
  player_ids TEXT NOT NULL,    -- JSON array
  inactive_ids TEXT NOT NULL,  -- JSON array
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE game_members (
  game_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  PRIMARY KEY (game_id, player_id)
);
CREATE INDEX game_members_player ON game_members(player_id);

CREATE TABLE rounds (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  winners TEXT NOT NULL,  -- JSON array
  losers TEXT NOT NULL,   -- JSON array
  diff REAL NOT NULL,
  multiplier REAL NOT NULL,
  created_by TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX rounds_game ON rounds(game_id, updated_at);

CREATE TABLE settlements (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  amount REAL NOT NULL,
  created_by TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX settlements_game ON settlements(game_id, updated_at);
