CREATE TABLE sessions (
  id TEXT PRIMARY KEY, login TEXT NOT NULL, credentials TEXT NOT NULL,
  expires INTEGER NOT NULL, refresh_lock INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE oauth_states (
  id TEXT PRIMARY KEY, destination TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE threads (
  repo_id INTEGER NOT NULL, path TEXT NOT NULL, discussion TEXT,
  PRIMARY KEY (repo_id, path)
);
