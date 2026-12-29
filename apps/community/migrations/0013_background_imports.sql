-- A due source is the durable queue entry. Keep its original position while
-- leased, so an interrupted Worker is retried automatically after expiry.
ALTER TABLE blog_sources ADD COLUMN lease_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE blog_sources ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;

-- Retain only the signed issuance time and run/attempt, never the JWT.
ALTER TABLE blog_sources ADD COLUMN deployment_at INTEGER;
ALTER TABLE blog_sources ADD COLUMN deployment_run TEXT;
