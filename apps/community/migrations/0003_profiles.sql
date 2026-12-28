CREATE TABLE forum_profiles (
  author_id INTEGER PRIMARY KEY NOT NULL,
  author_login TEXT NOT NULL,
  bio TEXT NOT NULL,
  website TEXT,
  updated_at INTEGER NOT NULL
);

CREATE INDEX posts_by_author ON forum_posts(author_id, created_at DESC, id DESC);
CREATE INDEX comments_by_author ON forum_comments(author_id, created_at DESC, id DESC);
