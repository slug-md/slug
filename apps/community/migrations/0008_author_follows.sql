-- GitHub IDs outlive renames and the removal of a last public contribution.
-- Neither side needs a saved profile, and following someone is private.
CREATE TABLE author_follows (
  follower_id INTEGER NOT NULL,
  author_id INTEGER NOT NULL,
  followed_at INTEGER NOT NULL,
  PRIMARY KEY (follower_id, author_id),
  CHECK (follower_id <> author_id)
) WITHOUT ROWID;
CREATE INDEX follows_by_author ON author_follows(author_id);
CREATE INDEX follows_by_date ON author_follows(follower_id, followed_at DESC, author_id DESC);
