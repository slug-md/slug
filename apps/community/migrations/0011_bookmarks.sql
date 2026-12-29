-- Retain only source identities. Article copies and discussion text remain
-- subject to their original publication and deletion rules.
CREATE TABLE bookmarks (
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('discussion', 'article')),
  entry_id TEXT NOT NULL,
  saved_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, entry_id)
) WITHOUT ROWID;
CREATE INDEX bookmarks_by_date ON bookmarks(user_id, saved_at DESC, entry_id DESC, kind DESC);
CREATE INDEX bookmarks_by_entry ON bookmarks(kind, entry_id);

CREATE TABLE reading_lists (
  user_id INTEGER NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  name_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, name_key)
) WITHOUT ROWID;

-- Both foreign keys include the owner so a list can never reference
-- another reader's bookmarks. Deleting a list leaves its bookmarks intact.
CREATE TABLE reading_list_items (
  user_id INTEGER NOT NULL,
  list_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  PRIMARY KEY (user_id, list_id, kind, entry_id),
  FOREIGN KEY (user_id, list_id) REFERENCES reading_lists(user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, kind, entry_id) REFERENCES bookmarks(user_id, kind, entry_id) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX memberships_by_bookmark ON reading_list_items(user_id, kind, entry_id);

-- Independent article and discussion IDs may collide.
CREATE TRIGGER forget_discussion AFTER DELETE ON forum_posts
BEGIN
  DELETE FROM bookmarks WHERE kind = 'discussion' AND entry_id = OLD.id;
END;

CREATE TRIGGER forget_article AFTER DELETE ON blog_articles
BEGIN
  DELETE FROM bookmarks WHERE kind = 'article' AND entry_id = OLD.id;
END;
