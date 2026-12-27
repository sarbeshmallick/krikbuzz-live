export const migration = `
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('fan','admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  team_a TEXT NOT NULL,
  team_b TEXT NOT NULL,
  status TEXT NOT NULL,
  total_overs INT NOT NULL,
  current_innings INT NOT NULL DEFAULT 1,
  target INT,
  cycle_number INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS balls (
  seq BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  cycle_number INT NOT NULL,
  innings INT NOT NULL,
  over_number INT NOT NULL,
  ball_in_over INT NOT NULL,
  legal_ball_count INT NOT NULL,
  is_legal BOOLEAN NOT NULL,
  batter TEXT NOT NULL,
  bowler TEXT NOT NULL,
  runs_off_bat INT NOT NULL,
  extras_runs INT NOT NULL,
  extra_type TEXT,
  total_runs INT NOT NULL,
  is_wicket BOOLEAN NOT NULL,
  wicket_type TEXT,
  dismissed_player TEXT,
  commentary TEXT,
  commentary_source TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS balls_match_seq ON balls(match_id, seq);
ALTER TABLE balls ADD COLUMN IF NOT EXISTS score JSONB;
CREATE INDEX IF NOT EXISTS balls_innings_seq ON balls(match_id, cycle_number, innings, seq);
CREATE TABLE IF NOT EXISTS predictions (
  id UUID PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  cycle_number INT NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id),
  innings INT NOT NULL,
  over_number INT NOT NULL,
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5','6-10','11+')),
  status TEXT NOT NULL CHECK (status IN ('pending','locked','scored')),
  actual_runs INT,
  points INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(match_id, cycle_number, user_id, innings, over_number)
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  user_id UUID NOT NULL REFERENCES users(id),
  user_name TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_match_created ON chat_messages(match_id, created_at);
CREATE TABLE IF NOT EXISTS innings_summaries (
  id UUID PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  cycle_number INT NOT NULL,
  innings INT NOT NULL,
  summary_text TEXT NOT NULL,
  highlights JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(match_id, cycle_number, innings)
);
`
