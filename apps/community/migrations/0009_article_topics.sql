-- Query every tag without duplicating rows in the chronological feed.
CREATE TABLE blog_article_topics (
  article_id TEXT NOT NULL REFERENCES blog_articles(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (article_id, topic),
  UNIQUE (article_id, position)
) WITHOUT ROWID;
CREATE INDEX articles_by_tag ON blog_article_topics(topic, article_id);

INSERT INTO blog_article_topics(article_id, topic, position)
SELECT id, topic, 0 FROM blog_articles WHERE topic IS NOT NULL;

-- The first topic remains on the article for the shared feed view. An
-- importer writing the primary topic replaces the full set in one batch,
-- including when the primary stays the same but other tags change.
CREATE TRIGGER index_article_topic AFTER INSERT ON blog_articles
WHEN NEW.topic IS NOT NULL
BEGIN
  INSERT INTO blog_article_topics(article_id, topic, position) VALUES (NEW.id, NEW.topic, 0);
END;

CREATE TRIGGER replace_article_topics AFTER UPDATE OF topic ON blog_articles
BEGIN
  DELETE FROM blog_article_topics WHERE article_id = NEW.id;
  INSERT INTO blog_article_topics(article_id, topic, position)
  SELECT NEW.id, NEW.topic, 0 WHERE NEW.topic IS NOT NULL;
END;
