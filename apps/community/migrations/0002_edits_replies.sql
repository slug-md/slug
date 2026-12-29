ALTER TABLE forum_posts ADD COLUMN edited_at INTEGER;
ALTER TABLE forum_comments ADD COLUMN edited_at INTEGER;

-- Keep replies when the comment they refer to is removed.
ALTER TABLE forum_comments ADD COLUMN parent_id TEXT REFERENCES forum_comments(id) ON DELETE SET NULL;
CREATE INDEX comments_by_parent ON forum_comments(parent_id);
