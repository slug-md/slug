-- A verified session supplies defaults only. Public visibility still requires
-- a discussion, a comment, or an explicit forum_profiles entry.
CREATE TABLE github_profiles (
  author_id INTEGER PRIMARY KEY NOT NULL,
  author_login TEXT NOT NULL,
  name TEXT,
  bio TEXT,
  website TEXT,
  avatar_url TEXT,
  updated_at INTEGER NOT NULL
);
