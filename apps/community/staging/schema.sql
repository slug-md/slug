CREATE TABLE IF NOT EXISTS staging_cpu (
  path TEXT PRIMARY KEY,
  cpu_ms INTEGER NOT NULL,
  wall_ms INTEGER NOT NULL,
  outcome TEXT NOT NULL
) WITHOUT ROWID;

-- Consumer records never contain a credential, message body or author URL.
CREATE TABLE IF NOT EXISTS staging_imports (
  path TEXT PRIMARY KEY,
  posts INTEGER NOT NULL,
  record TEXT NOT NULL
) WITHOUT ROWID;

-- The synthetic publisher exposes one immutable snapshot per round.
CREATE TABLE IF NOT EXISTS staging_publishers (
  owner INTEGER PRIMARY KEY,
  round INTEGER NOT NULL,
  complete INTEGER NOT NULL
);

-- Retry-safe driver actions and one injected failure per selected installation.
CREATE TABLE IF NOT EXISTS staging_mixed_actions (id TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS staging_mixed_faults (owner INTEGER PRIMARY KEY, repo_id INTEGER NOT NULL, kind TEXT NOT NULL);
