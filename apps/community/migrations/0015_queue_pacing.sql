-- A publisher may connect several repositories using the same installation.
-- The queue consumer checks all of that owner's recent claims atomically
-- through sources_by_owner. Keep retry_after independent of this throttle.
ALTER TABLE blog_sources ADD COLUMN queue_checked_at INTEGER NOT NULL DEFAULT 0;
