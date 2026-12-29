-- A scheduled post can become eligible without community.json changing.
ALTER TABLE blog_sources ADD COLUMN next_publication INTEGER;

-- Only incomplete copies participate in the queue. Retain publication order
-- within a source by reading this index in rowid order.
CREATE INDEX articles_pending ON blog_articles(source_repo_id)
  WHERE body_key IS NULL AND body_hash IS NOT NULL;
