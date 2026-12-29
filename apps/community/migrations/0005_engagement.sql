-- An upvote is independent of all eight reactions, including THUMBS_UP.
-- Keep each subject's groups together for indexed counts and viewer lookups.
CREATE TABLE post_engagement (
  post_id TEXT NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (content IN (
    'UPVOTE', 'THUMBS_UP', 'THUMBS_DOWN', 'LAUGH', 'HOORAY', 'CONFUSED', 'HEART', 'ROCKET', 'EYES'
  )),
  user_id INTEGER NOT NULL,
  PRIMARY KEY (post_id, content, user_id)
) WITHOUT ROWID;

CREATE TABLE comment_engagement (
  comment_id TEXT NOT NULL REFERENCES forum_comments(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (content IN (
    'UPVOTE', 'THUMBS_UP', 'THUMBS_DOWN', 'LAUGH', 'HOORAY', 'CONFUSED', 'HEART', 'ROCKET', 'EYES'
  )),
  user_id INTEGER NOT NULL,
  PRIMARY KEY (comment_id, content, user_id)
) WITHOUT ROWID;

INSERT INTO post_engagement (post_id, content, user_id)
SELECT post_id, 'HEART', user_id FROM post_likes;
INSERT INTO comment_engagement (comment_id, content, user_id)
SELECT comment_id, 'HEART', user_id FROM comment_likes;

DROP TABLE post_likes;
DROP TABLE comment_likes;
