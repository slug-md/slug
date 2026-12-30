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
