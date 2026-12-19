ALTER TABLE oauth_states ADD COLUMN challenge TEXT;
CREATE TABLE embed_codes (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX embed_codes_session ON embed_codes(session_id);
CREATE INDEX embed_codes_expiry ON embed_codes(expires);
CREATE TABLE embed_sessions (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE INDEX embed_sessions_session ON embed_sessions(session_id);
