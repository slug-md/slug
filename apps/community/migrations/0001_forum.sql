CREATE TABLE forum_posts (
  id TEXT PRIMARY KEY NOT NULL,
  author_id INTEGER NOT NULL,
  author_login TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  topic TEXT,
  created_at INTEGER NOT NULL,
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1))
);
CREATE INDEX posts_by_date ON forum_posts(created_at DESC, id DESC);
CREATE INDEX posts_by_topic ON forum_posts(topic, created_at DESC, id DESC);

CREATE TABLE forum_comments (
  id TEXT PRIMARY KEY NOT NULL,
  post_id TEXT NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL,
  author_login TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX comments_by_post ON forum_comments(post_id, created_at, id);

CREATE TABLE post_likes (
  post_id TEXT NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id)
);
CREATE TABLE comment_likes (
  comment_id TEXT NOT NULL REFERENCES forum_comments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL,
  PRIMARY KEY (comment_id, user_id)
);

-- Future opt-in imports own only metadata. Comments and likes can reference
-- native content only, even if an imported article has the same title or URL.
CREATE TABLE blog_articles (
  id TEXT PRIMARY KEY NOT NULL,
  source_repo_id INTEGER NOT NULL,
  canonical_url TEXT NOT NULL UNIQUE CHECK (canonical_url GLOB 'https://?*'),
  author_id INTEGER NOT NULL,
  author_login TEXT NOT NULL,
  title TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  topic TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX articles_by_source ON blog_articles(source_repo_id);
CREATE INDEX articles_by_date ON blog_articles(created_at DESC, id DESC);
CREATE INDEX articles_by_topic ON blog_articles(topic, created_at DESC, id DESC);

-- Matching column affinities let SQLite merge the two date indexes before
-- applying the page limit rather than sorting a copy of every post.
CREATE VIEW community_feed AS
  SELECT 'discussion' AS kind, id, author_id, author_login, title, body AS content,
         topic, created_at, locked, CAST(NULL AS TEXT) AS canonical_url
  FROM forum_posts
  UNION ALL
  SELECT 'article', id, author_id, author_login, title, excerpt, topic, created_at, CAST(NULL AS INTEGER), canonical_url
  FROM blog_articles;
