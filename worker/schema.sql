-- 阿祖喵斯快跑 Cloudflare D1 数据库结构
-- 使用命令初始化: npx wrangler d1 execute miaosirun-db --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  username_norm TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  best_score INTEGER NOT NULL DEFAULT 0,
  best_combo INTEGER NOT NULL DEFAULT 0,
  best_perfect INTEGER NOT NULL DEFAULT 0,
  best_boss_clear INTEGER NOT NULL DEFAULT 0,
  best_rank TEXT NOT NULL DEFAULT 'C',
  best_char TEXT NOT NULL DEFAULT 'player1',
  games_played INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_leaderboard
  ON users (best_score DESC, best_combo DESC, updated_at ASC);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user
  ON sessions (user_id);

CREATE TABLE IF NOT EXISTS score_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  score INTEGER NOT NULL,
  max_combo INTEGER NOT NULL,
  perfect_count INTEGER NOT NULL,
  boss_kills INTEGER NOT NULL,
  rank TEXT NOT NULL,
  char_id TEXT NOT NULL,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_scores_user
  ON score_history (user_id, created_at DESC);
