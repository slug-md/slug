-- Keep subscriptions when the last post in a topic is withdrawn.
CREATE TABLE topic_follows (
  follower_id INTEGER NOT NULL,
  topic TEXT NOT NULL,
  followed_at INTEGER NOT NULL,
  PRIMARY KEY (follower_id, topic)
) WITHOUT ROWID;

-- One row per (kind, id, topic), even when an article and a discussion
-- happen to share an ID. Untagged posts have no topic activity.
CREATE VIEW community_topic_entries AS
  SELECT 'discussion' AS kind, id, author_id, author_login, topic, created_at
  FROM forum_posts WHERE topic IS NOT NULL
  UNION ALL
  SELECT 'article', a.id, a.author_id, a.author_login, t.topic, a.created_at
  FROM blog_article_topics t JOIN blog_articles a ON a.id = t.article_id;
