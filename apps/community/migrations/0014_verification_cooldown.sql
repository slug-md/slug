-- A deployment can move next_check forward and invalidate a lease, but must
-- never shorten a GitHub verification cooldown (UTC epoch milliseconds).
ALTER TABLE blog_sources ADD COLUMN retry_after INTEGER NOT NULL DEFAULT 0;
