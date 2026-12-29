-- Only a verified owner can connect a Pages repository. The revision guards
-- against a late refresh resurrecting a disconnected blog or overwriting a newer sync.
CREATE TABLE blog_sources (
  repo_id INTEGER PRIMARY KEY NOT NULL,
  author_id INTEGER NOT NULL,
  author_login TEXT NOT NULL,
  repo TEXT NOT NULL,
  base_url TEXT NOT NULL,
  community_origin TEXT NOT NULL,
  revision TEXT NOT NULL,
  manifest_hash TEXT NOT NULL,
  synced_at INTEGER NOT NULL,
  next_check INTEGER NOT NULL
);
CREATE INDEX sources_by_owner ON blog_sources(author_id, repo_id);
CREATE INDEX sources_due ON blog_sources(next_check);

ALTER TABLE blog_articles ADD COLUMN thread_url TEXT;
ALTER TABLE blog_articles ADD COLUMN revision TEXT;
CREATE INDEX articles_by_author ON blog_articles(author_id, created_at DESC, id DESC);

DROP VIEW community_feed;
CREATE VIEW community_feed AS
  SELECT 'discussion' AS kind, id, author_id, author_login, title, body AS content,
         topic, created_at, locked, CAST(NULL AS TEXT) AS canonical_url, CAST(NULL AS TEXT) AS thread_url
  FROM forum_posts
  UNION ALL
  SELECT 'article', id, author_id, author_login, title, excerpt, topic, created_at,
         CAST(NULL AS INTEGER), canonical_url, thread_url
  FROM blog_articles;
