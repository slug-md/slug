-- Each key identifies one sanitized, immutable R2 object. A pending copy
-- keeps the original publisher link until its body is ready.
ALTER TABLE blog_articles ADD COLUMN body_hash TEXT;
ALTER TABLE blog_articles ADD COLUMN body_key TEXT;
CREATE INDEX articles_by_hash ON blog_articles(body_hash) WHERE body_key IS NOT NULL;

-- Register uploads here until the D1 batch commits. Unfinished imports and
-- superseded revisions can be reclaimed without touching a newer upload.
CREATE TABLE article_cleanup (
  object_key TEXT PRIMARY KEY NOT NULL,
  delete_after INTEGER NOT NULL
);
CREATE INDEX cleanup_due ON article_cleanup(delete_after);

CREATE TRIGGER release_article AFTER DELETE ON blog_articles
WHEN OLD.body_key IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO article_cleanup VALUES (OLD.body_key, 0);
END;
CREATE TRIGGER replace_article AFTER UPDATE OF body_key ON blog_articles
WHEN OLD.body_key IS NOT NULL AND OLD.body_key IS NOT NEW.body_key
BEGIN
  INSERT OR IGNORE INTO article_cleanup VALUES (OLD.body_key, 0);
END;

DROP VIEW community_feed;
CREATE VIEW community_feed AS
  SELECT 'discussion' AS kind, id, author_id, author_login, title, body AS content,
         topic, created_at, locked, CAST(NULL AS TEXT) AS canonical_url,
         CAST(NULL AS TEXT) AS thread_url, 0 AS has_body
  FROM forum_posts
  UNION ALL
  SELECT 'article', id, author_id, author_login, title, excerpt, topic, created_at,
         CAST(NULL AS INTEGER), canonical_url, thread_url, body_key IS NOT NULL
  FROM blog_articles;
