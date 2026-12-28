-- The two sources can have identical IDs and timestamps without sharing a thread.
INSERT INTO blog_articles
  (id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, topic, created_at, thread_url)
SELECT id, 27, 'https://blog.example/journal/posts/100%25', author_id, author_login,
       'A post on my blog', 'Keep the canonical URL.', topic, created_at,
       'https://comments.example/thread/?owner=ivyink&repo=journal&article=https%3A%2F%2Fblog.example%2Fjournal%2Fposts%2F100%2525&category=general'
FROM forum_posts WHERE id = 'ac120f3e-43ca-446d-964c-000000000001'
ON CONFLICT(id) DO UPDATE SET thread_url = excluded.thread_url;

-- This author publishes articles without participating in native discussions.
INSERT OR IGNORE INTO blog_articles (id, source_repo_id, canonical_url, author_id, author_login, title, excerpt, created_at)
VALUES ('ac120f3e-43ca-446d-964c-000000000090', 28, 'https://reed.example/posts/notes', 199, 'reednotes',
        'Quiet notes', 'A post with comments disabled.', 1600000000900);

-- Keep older pages deterministic while other browsers publish test discussions.
WITH RECURSIVE pages(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM pages WHERE n < 21)
INSERT OR IGNORE INTO forum_posts (id, author_id, author_login, topic, created_at, title, body)
SELECT printf('bc120f3e-43ca-446d-964c-%012d', n), 109, 'fernstack', 'pagination',
       1600000000000 - n, 'Archive post ' || n, 'From the archive.' FROM pages;

WITH RECURSIVE replies(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM replies WHERE n < 31)
INSERT OR IGNORE INTO forum_comments (id, post_id, author_id, author_login, created_at, body)
SELECT printf('cc120f3e-43ca-446d-964c-%012d', n), 'bc120f3e-43ca-446d-964c-000000000001',
       110, 'junemap', 1600000000000 + n, 'Archive comment ' || n FROM replies;

-- The reply and its parent fall on opposite sides of the 30-comment boundary.
UPDATE forum_comments SET parent_id = 'cc120f3e-43ca-446d-964c-000000000001'
WHERE id = 'cc120f3e-43ca-446d-964c-000000000031';
