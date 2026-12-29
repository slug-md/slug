-- Local demo only. Stable IDs keep repeat starts from duplicating conversations.
WITH posts(n, author, login, topic, minutes_ago, title, body) AS (VALUES
  (1, 101, 'ivyink', 'tools', 38, 'What’s the smallest tool you’ve built for your blog?',
   'Mine picks a random unfinished draft and opens it in my editor. It’s six lines of shell and it got me writing again. What’s yours?'),
  (2, 102, 'hexmoss', 'markdown', 95, 'How do you keep footnotes readable in a long draft?',
   'I keep losing my place scrolling down to the definitions. Does anyone put each note directly below the paragraph that references it?'),
  (3, 103, 'paperkoi', 'show-and-tell', 195, 'I made a bookshelf out of CSS and plain text',
   'Each spine is a link to a book review. The page count sets the width, and I pick two colors from the cover. On a phone it turns into a simple reading list.'),
  (4, 104, 'mirapixel', 'writing', 327, 'When do you stop polishing a post?',
   'I spent longer rewriting the first paragraph of my last post than I did building the thing it describes. I’d love to hear how you decide it’s time to publish.'),
  (5, 105, 'codelark', 'help', 614, 'Moving my blog without breaking old links',
   'My old posts all have the year and month in the URL. I’d like to drop both, but a few tutorials still get visitors from old conference slides. How would you handle the move?'),
  (6, 106, 'nighttype', 'design', 1280, 'Which fonts do you like for code alongside prose?',
   'My monospace font looks great in a terminal but sticks out in the middle of a sentence. I’m curious which pairs people use for technical writing.'),
  (7, 107, 'devonbyte', 'tools', 2410, 'A linter for my own writing habits',
   'I added a check for three consecutive sentences starting with “I”. The first run flagged my entire About page. I’m keeping that one as it is.'),
  (8, 108, 'otterlog', 'writing', 3860, 'What goes into your weeknotes?',
   'My favorite part of writing on Fridays is picking one thing I changed my mind about. Do you have a recurring prompt or start with a blank page?')
)
INSERT OR IGNORE INTO forum_posts (id, author_id, author_login, topic, created_at, title, body)
SELECT printf('ac120f3e-43ca-446d-964c-%012d', n), author, login, topic,
       (unixepoch() - 60 * minutes_ago) * 1000, title, body FROM posts;

WITH replies(n, post, author, login, minutes_ago, body) AS (VALUES
  (1, 1, 109, 'fernstack', 30, 'A pre-commit hook that catches links to localhost. You can probably guess why I wrote it.'),
  (2, 1, 106, 'nighttype', 23, 'A bookmarklet that swaps in a ridiculously long title so I can check the layout on my phone.'),
  (3, 1, 101, 'ivyink', 15, 'I’m borrowing that one. My test post is still called “Hello”.'),
  (4, 1, 110, 'junemap', 6, 'I use `git log --oneline --since=friday` as the first draft of my weeknotes.'),
  (5, 2, 108, 'otterlog', 76, 'Yes! I use names like `[^field-trip]` so I can move whole sections around without renumbering anything.'),
  (6, 2, 102, 'hexmoss', 54, 'Named notes are exactly what I was missing. I’ve been renumbering by hand.'),
  (7, 3, 104, 'mirapixel', 157, 'What happens when a book is too thin to fit the title? I have a lot of poetry on my shelf.'),
  (8, 3, 103, 'paperkoi', 131, 'The narrowest spine is 2.5rem wide. My haiku collection got quite the promotion.'),
  (9, 3, 111, 'pixelwren', 49, 'I’d love a shelf for the books I’m halfway through. It might need horizontal scrolling.'),
  (10, 4, 107, 'devonbyte', 265, 'I read it aloud once. If I can get through the whole thing without stopping to correct myself, I hit publish.'),
  (11, 4, 110, 'junemap', 200, 'I send the draft to the person who asked the question that inspired it. Their follow-up usually tells me which bit needs work.'),
  (12, 5, 109, 'fernstack', 540, 'Could you keep the old paths for existing posts and use the shorter ones for new posts? That saved me a pile of redirects.'),
  (13, 6, 103, 'paperkoi', 1100, 'I like IBM Plex Sans and Plex Mono together. I also turn off the background on inline code in long paragraphs.'),
  (14, 7, 101, 'ivyink', 2250, 'I need one that highlights the word “just” in tutorials. It usually marks the step where I skipped an explanation.'),
  (15, 8, 110, 'junemap', 3490, 'I finish with a photo from my walk home. It’s turned into a little record of the seasons.'),
  (16, 8, 105, 'codelark', 3200, 'One bug, one book, one good meal. I can usually manage two out of three.')
)
INSERT OR IGNORE INTO forum_comments (id, post_id, author_id, author_login, created_at, body)
SELECT printf('f44b9d30-a3c3-4ded-a173-%012d', n), printf('ac120f3e-43ca-446d-964c-%012d', post),
       author, login, (unixepoch() - 60 * minutes_ago) * 1000, body FROM replies;

-- A few conversations have follow-ups. Preserve any subsequent edits.
WITH pairs(child, parent) AS (VALUES (3,2), (6,5), (8,7))
UPDATE forum_comments
SET parent_id = printf('f44b9d30-a3c3-4ded-a173-%012d', pairs.parent)
FROM pairs WHERE id = printf('f44b9d30-a3c3-4ded-a173-%012d', pairs.child);

INSERT OR IGNORE INTO forum_profiles (author_id, author_login, bio, updated_at)
VALUES (101, 'ivyink', 'I write about tiny tools, unfinished drafts and the habits that help me publish.', 1),
       (106, 'nighttype', 'Exploring typography and the small details of reading on screens.', 1);

WITH hearts(post, voter) AS (VALUES
  (1,102),(1,103),(1,104),(1,106),(1,107),(1,109),(1,110),
  (2,101),(2,108),(2,109),
  (3,101),(3,102),(3,104),(3,105),(3,106),(3,107),(3,108),(3,110),(3,111),
  (4,103),(4,106),(4,107),(4,110),(4,111),
  (5,109),(6,103),(6,104),(6,111),(6,108),
  (7,101),(7,102),(7,104),(7,108),(7,109),(7,111),
  (8,105),(8,110)
)
INSERT OR IGNORE INTO post_engagement (post_id, content, user_id)
SELECT printf('ac120f3e-43ca-446d-964c-%012d', post), 'HEART', voter FROM hearts;

WITH hearts(reply, voter) AS (VALUES
  (1,101),(1,103),(1,105),(1,110),(2,101),(2,104),(4,108),
  (5,102),(5,104),(5,109),(7,103),(8,104),(8,110),(9,103),
  (10,104),(10,106),(11,104),(12,105),(13,106),(14,107),(14,109),(15,108)
)
INSERT OR IGNORE INTO comment_engagement (comment_id, content, user_id)
SELECT printf('f44b9d30-a3c3-4ded-a173-%012d', reply), 'HEART', voter FROM hearts;

WITH activity(post, content, voter) AS (VALUES
  (1,'UPVOTE',102),(1,'UPVOTE',109),(1,'ROCKET',104),(1,'ROCKET',108),
  (2,'UPVOTE',101),(2,'THUMBS_UP',109),
  (3,'UPVOTE',102),(3,'UPVOTE',104),(3,'UPVOTE',111),(3,'HOORAY',105),
  (4,'UPVOTE',107),(5,'EYES',101),(6,'UPVOTE',108),
  (7,'UPVOTE',101),(7,'LAUGH',104),(8,'UPVOTE',110)
)
INSERT OR IGNORE INTO post_engagement (post_id, content, user_id)
SELECT printf('ac120f3e-43ca-446d-964c-%012d', post), content, voter FROM activity;

WITH activity(reply, content, voter) AS (VALUES
  (1,'UPVOTE',101),(1,'UPVOTE',110),(1,'LAUGH',102),
  (2,'UPVOTE',101),(3,'LAUGH',106),(5,'UPVOTE',102),(8,'HOORAY',104),
  (10,'UPVOTE',104),(12,'UPVOTE',105),(14,'LAUGH',107)
)
INSERT OR IGNORE INTO comment_engagement (comment_id, content, user_id)
SELECT printf('f44b9d30-a3c3-4ded-a173-%012d', reply), content, voter FROM activity;
