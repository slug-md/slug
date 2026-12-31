# Slug Community

Community is an optional forum and article reader built with Solid 2, Solid Router and Vite. Its Cloudflare Worker renders pages on the server and stores profiles, follows, bookmarks, reading lists, posts, comments, upvotes, reactions and locks in its own D1 database. Anyone can read, search and follow links with JavaScript disabled. Signing in with GitHub lets a reader participate without a blog, a repository or a GitHub App installation of their own. Forum activity never creates or updates a GitHub Discussion.

## Try it locally

From the workspace root, run `pnpm install --frozen-lockfile` once, then `pnpm dev:community`. Open the printed address or check `pnpm ports` for the community port. The main checkout uses <http://127.0.0.1:8788/>.

The local command builds the Worker and UI, applies migrations to local D1 and seeds eight sample discussions. Click **Demo sign in** to use the local moderator account `river`. Open **river** in the header to edit your profile. Try **New post**, preview Markdown, publish, edit the title and reply to a comment. Use the up arrow to vote, the smiley to add an emoji, or **Lock discussion** to stop changes. Sign out to check the public view. Restart the command after source edits. The demo persists in `apps/community/.wrangler/demo`. Restarting restores missing sample rows and keeps your own posts.

To try following, open **ivyink** while signed in and choose **Follow**. Open **Following** in the header to see their discussion. Open **Topics**, find **#tools** and follow it too. **Following** now includes posts by other authors on that topic. The post by **ivyink** still appears only once.

To try aggregation, open **river → Manage blogs**, enter `journal` and choose **Connect blog**. Open **Articles → Mapping river bends in journal** and try an upvote, an emoji and a reply. Open **Old bridges in journal** to see a post with comments turned off. The demo uses local D1 and R2, example publisher URLs and a simulated GitHub thread that resets when the Worker restarts. **Disconnect** removes those entries.

[The demo entry point](worker/local.ts) only serves loopback hosts. The [production Worker](worker/index.ts) uses the Comments service binding for identity and Pages verification. It has no demo account.

To build for production without deploying, run `pnpm --filter community build` from the workspace root. [Vite](vite.config.ts) builds the browser entry in `apps/community/dist/client` first. The Worker build in `apps/community/dist/server` uses the client manifest to reference the matching scripts and styles. The demo and Playwright use separate builds under `apps/community/out/demo` and `apps/community/out/e2e`.

## Rendering and discovery

The Worker and browser share a [Solid Router route table](src/router.ts). For a document request, the [page loaders](worker/render.ts) use the same D1 queries as the JSON API. The [server renderer](worker/server.tsx) renders the [Solid pages](pages) and [metadata](src/Metadata.tsx) and embeds the page data needed for hydration. The [browser entry](src/client.tsx) reuses the rendered article body to avoid sending a second copy. Controls for writing, voting, following and other changes stay disabled until their handlers are ready.

After hydration, the [app](src/App.tsx) handles internal page links with Solid Router. It requests fresh page data from the same URL with `Accept: application/vnd.slug.community+json`, including on Back and Forward. A redirect, failed request or mismatched client version triggers a full document load. OAuth, hosted threads, feeds, downloads and links inside Markdown use normal browser navigation.

- `/` and `/topics/<topic>` support search, filters and links to older posts. Search results and the composer at `/new` have a `noindex` directive.
- `/articles` lists connected blogs’ posts. A full article opens at `/articles/<uuid>/<slug>`. Articles with an older title redirect to the current slug. The [reader](pages/Article.tsx) renders the complete text and table of contents without JavaScript.
- `/discussions/<uuid>/<slug>` includes the post and a page of replies. The UUID identifies the discussion. An outdated title slug redirects to the current URL. Deleted discussions return HTTP 404.
- Old `?post=`, `?topic=` and `?new=1` links, including sign-in returns from Comments, redirect to the new paths.
- Public pages include canonical links and Open Graph metadata. Discussion pages also include `DiscussionForumPosting` JSON-LD. `/robots.txt` points to `/sitemap.xml`, which lists native discussions, the topic directory and public topics from both articles and discussions. `/feed.xml` is an Atom feed of the latest 20 discussions.

HTML, page data and API responses use `private, no-store` because they can include viewer-specific controls, votes and reactions. Anonymous requests to Community pages do not require a Comments lookup. The Worker serves Community scripts and styles under `/community-assets/` and forwards `/thread/` and its hashed `/assets/` scripts and styles to Comments. Each thread document keeps its own framing policy.

## Profiles, edits and replies

Select an author to open `/users/<numeric-id>/<login>`. The GitHub account ID identifies the author across login changes. The profile shows counts and the latest 20 contributions, with links to older activity. A public profile requires at least one post, comment, indexed article or saved Community profile. Just signing in, bookmarking posts, following authors, voting or reacting keeps the account private.

GitHub supplies the name, avatar, bio and HTTPS website at sign-in. You can preview these details on your profile immediately. Community caches them in D1 when you publish, edit or save your profile, so readers can browse without contacting the GitHub API. Older sessions can sign in again to pick up these defaults. If an avatar is unavailable, Community shows an identicon.

**Edit profile** lets you replace the bio and website for Community only. Saving blank fields keeps them blank even after a new sign-in. **Restore GitHub defaults** removes both overrides. If you have no contributions, this also makes your profile private again.

Authors can edit the title, topic and body of their own discussions and the text of their own comments and replies. Edits preserve votes, reactions, publication dates, parent links and feed order. The edited label shows the time on hover. If another tab saves first, the editor keeps the unsaved draft and reports a conflict. Copy the draft before reloading to compare it with the latest version.

**Write a reply** opens an inline Markdown editor. Use **Reply** on an existing reply to address its author. A single timeline keeps deeper conversations readable on small screens. Each reply links back to its parent even across pages. Select a comment timestamp to open its permalink.

Authors and moderators can open **…** in the upper-right corner of a comment or reply and select **Delete comment**. Confirming removes the comment and keeps its replies in the discussion.

## Follow authors and topics

**Topics** at `/topics` lists public topics by post count, with the date of the latest post. Search by name with or without the leading `#`. Open a topic to browse its articles and discussions and see up to five authors who posted there most recently. The directory, search and topic pages work without JavaScript. **New post** opens the composer with that topic selected. You can change it before publishing.

Sign in and select **Follow** on a topic, author’s profile, article or discussion. An empty feed suggests popular topics. **Following** at `/following` shows existing and future posts from any author or topic you follow, newest first. A post appears once even if it matches several topics and its author. Search, topic counts, filters and older pages stay within that feed. Replies, comments and reactions stay out of it. **Explore** at `/` remains the public feed.

**Manage authors** at `/following/authors` lists the people you follow, most recent first. **Manage topics** at `/following/topics` lets you search your subscriptions and unfollow a topic even after its last post disappears. Unfollowing removes posts from your feed unless they still match another subscription. Following and both lists render on the server, require a session to show personal data and use `noindex`. Profiles show a public follower count. Only you can see your subscriptions.

Community stores [author follows](migrations/0008_author_follows.sql) by numeric GitHub account ID and [topic follows](migrations/0010_topic_follows.sql) by topic name in D1. Following someone here leaves your GitHub follows unchanged. New follows require a public profile and you cannot follow yourself. If an author removes their last public contribution and has no saved profile, the list shows an unavailable author you can still unfollow. If they publish again under the same account, their posts reappear automatically.

## Bookmarks and reading lists

Sign in and select **Save** on a feed card, article or discussion. Open **Bookmarks** at `/bookmarks` to see the most recently saved posts first. Search and filter by post type across all bookmarks or within one list. Browsing works without JavaScript. The page uses `noindex` and only shows your collection when you’re signed in.

Select **Lists** on a saved post to add it to one or more private reading lists. Creating a list here adds the post immediately. **New list** on the Bookmarks page creates an empty list. You can have up to 50 lists with distinct names of 1–60 characters. Select a list to rename or delete it.

Removing a post from a list or deleting the list keeps the bookmark. Select **Saved** to remove the bookmark from every list. Community stores the post type and ID, so edits appear automatically. Deleting a discussion, withdrawing an article or disconnecting its blog removes the corresponding bookmarks and memberships. Saving a post leaves the author’s profile, public feed order and GitHub activity unchanged.

## Votes and reactions

Signed-in readers can upvote discussions and top-level comments once each. Select the up arrow again to remove your vote. Replies accept reactions only. If a parent is deleted, its direct replies become top-level comments and can receive votes.

Use the smiley to add any of the eight reactions (👍 👎 😄 🎉 😕 ❤️ 🚀 👀). Each reader can add each emoji once per contribution. Select a highlighted emoji to remove it. A thumbs-up is separate from an upvote, and a thumbs-down never subtracts a vote. The feed stays chronological.

Native discussions use [Solid controls](src/controls) with Primer tokens and CSS modules for comment cards, reply timelines and the Write and Preview tabs. Community shares [buttons](../comments/src/Button.tsx) and [reaction controls](../comments/src/Reactions.tsx) with Comments. Community renders Markdown locally and handles permissions and writes in its own Worker.

## Feed and ownership

The [D1 migration](migrations/0001_forum.sql) defines separate tables for each source. The `community_feed` view combines them. [The shared model](src/model.ts) uses `kind` to select the destination and available actions.

| Entry        | Destination                     | Content and actions                                                                                                                                                     |
| ------------ | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discussion` | `/discussions/<uuid>/<slug>`    | D1 stores the Markdown, comments, votes and reactions. Authors can delete their own content. Moderators can also delete others' content and lock or unlock discussions. |
| `article`    | Article reader or original blog | D1 indexes metadata. R2 holds opted-in article copies. Comments, votes and reactions belong to the original GitHub Discussion.                                          |

Deleting a post also deletes its comments, votes and reactions. Locking blocks new comments, replies, edits and changes to votes or reactions. Moderators can delete content, but only the author can edit it. Moderator and ownership checks use numeric account IDs. The login shown on a contribution is a snapshot from the session that created it.

- `GET /api/feed` returns 20 entries at a time, newest first. Combine optional `kind`, `topic` and `q` filters. Search matches a literal substring in titles, contents or author logins with SQLite's ASCII case folding. Add `scope=following` for the signed-in reader’s feed. Topic counts cover all entries in the selected feed.
- `GET /api/topics` lists up to 20 topics with post counts, latest publication times and the viewer’s follow state. Use `q` to search and `cursor` for the next page. `GET /api/topics/<topic>` includes active authors.
- `GET /api/following/topics` searches only the signed-in reader’s topics. Send `{"topic":"tools","following":true}` to `POST /api/following/topics` to follow a topic, or set `following` to `false` to unfollow. Retrying is safe.
- `GET /api/following` returns the signed-in reader’s followed authors, 20 per page, with a total and a `next` cursor. Pass it back as `cursor` for the next page.
- `POST /api/following` accepts `{"authorId":101,"following":true}`. Set `following` to `false` to unfollow. The response includes `following` and `followerCount`. Retrying the same request is safe.
- `GET /api/bookmarks` returns the signed-in reader’s `items`, `next` cursor, reading `lists` with counts and `total` bookmark count. Use `list=<uuid>`, `kind`, `q` and `cursor` to narrow the page of up to 20 posts. `GET /api/bookmarks/item?kind=article&id=<uuid>` returns the post’s `saved` state and `listIds` with the list overview.
- `POST /api/bookmarks` accepts `{"action":"save","kind":"discussion","id":"<uuid>","saved":true}`. Use `false` to remove a bookmark. The `membership` action takes `kind`, `id`, `listId` and an `included` boolean. Adding a post also bookmarks it. Both actions are safe to retry.
- On the same endpoint, `create` takes a `name` and returns a `listId`. Include `kind` and `id` to save a post in the new list in the same transaction. Use `rename` with `listId` and `name`, or `delete` with `listId`.
- `GET /api/posts/<uuid>` returns the post with its newest 30 comments in chronological order. Add `?comment=<uuid>` to end the page at a specific comment. The feed and discussion endpoints return a `next` cursor for older results. Pass it back as `cursor`, keeping the same filters.
- `POST /api/posts` accepts a title, Markdown body and optional topic. `POST /api/posts/<uuid>` supports `comment`, `edit`, `upvote`, `react`, `delete` and `lock`. Pass `parentId` with `comment` to reply within the discussion. Pass `commentId` with `edit` to edit a comment. Each edit requires the body and the last observed `editedAt`, initially `null`. A stale version returns HTTP 409.
- Send `{"action":"upvote","upvoted":true}` or `{"action":"react","content":"HEART","reacted":true}` to `POST /api/posts/<uuid>`. Include `commentId` to target a comment. Use a [reaction name](../../packages/contract/src/constants.ts) and set the boolean to `false` to remove a selection. Retrying the same state is safe. Responses include the updated counts and the viewer's selections.
- `POST /api/profile` saves the signed-in account’s plain-text `bio` (up to 280 characters) and optional HTTPS `website`. Send `{"useGitHub":true}` to restore both GitHub defaults. All writes require a same-origin JSON request and a first-party session.

## Connect a blog

1. Choose a public GitHub Pages repository owned by your personal GitHub account. Install the Community host's GitHub App on that repository so it can read repository metadata and Pages settings. GitHub Discussions and the comment widget are optional.
2. Set `community: true` at the top level of `slug.yml` and publish the blog to share full articles. Check that `community.json` is available at the root of the published site, including any project path. The default is off. The build never contacts Community.
3. Sign in to Community as the repository owner. Select your login, open **Manage blogs** and enter just the repository name. **Connect blog** verifies ownership and imports the published entries. Only you can manage your blogs at `/blogs`.

The [manifest](../../packages/contract/src/community.ts) lists one entry per published post under `posts/`, using the earliest public version of a translation group. Drafts, standalone pages and other sections stay out. Every tag of 1–30 ASCII letters, digits or hyphens becomes a topic. The `topics` array lists unique lowercase names in tag order. Other tags remain visible on the article. Discussions still use a single optional topic. Community skips future publication dates until a later sync. The feed and profile link to the original post while its body is being imported, then to the Community reader.

**Sync now** checks for changes immediately. The scheduled Worker looks for due blogs once a minute. A completed blog becomes due in an hour or at the next scheduled publication, whichever comes first. Unfinished imports also send a continuation to Cloudflare Queues. Deployment notifications still bring the next periodic check forward. A busy queue or a failed check can delay publication.

Every check asks the Comments Worker for the current GitHub App installation, repository and public Pages settings. Community compares the numeric GitHub owner ID with the signed-in account on connection and with the saved owner on refresh. It also checks the repository ID on refresh. It reads `community.json` only at the verified HTTPS Pages base, without redirects. The owner, repository, base URL and article identities in that file must agree with GitHub. The published file expresses permission to share posts. It cannot prove account ownership.

### Optional GitHub Actions notifications

The host can enable [the deployment endpoint](worker/deployments.ts) by setting `DEPLOYMENT_ORIGIN` in the [Worker configuration](worker/wrangler.jsonc) to its exact public Community HTTPS origin, such as `https://community.example.com`. Omit paths and trailing slashes. Leaving it unset disables this endpoint. Install [migration 0013](migrations/0013_background_imports.sql) before upgrading the Worker even if notifications are off.

Authors who already connected a blog can follow [the workflow instructions](../../README.md#optional-deployment-notifications). Set the repository variable `SLUG_COMMUNITY_ORIGIN` to the same trusted origin. Only the successful Pages deploy job needs access to the GitHub OIDC token. The build and deployment still work without Community. Removing the variable stops notifications.

The deploy step sends an empty `POST /api/deployments` with a short-lived GitHub Actions bearer token. The audience is the exact endpoint URL, including `/api/deployments`. The Worker verifies the signature against [GitHub’s public keys](https://token.actions.githubusercontent.com/.well-known/openid-configuration), checks issuer, audience and lifetime, and accepts the legacy and immutable [GitHub subject formats](https://docs.github.com/en/actions/reference/security/oidc). It requires a public repository, the `github-pages` environment, a branch push or manual dispatch, and the repository’s own workflow path at the signed ref. Custom subjects, environments and events can still use periodic pulls.

A valid notification receives HTTP 202 even if no matching blog exists. The Worker only advances the next check for an existing connection matching the host, repository and owner names and numeric IDs. A token attests to a workflow job. Only the verified Pages site can supply content or withdraw consent. Notifications cannot create connections, post content or provide URLs. The database stores a signed issuance timestamp and run/attempt identifier to ignore repeats and older notifications. It never stores the token. Multiple deployments before a tick share one due time in D1. A newer hint fences off an in-flight check of an earlier deployment.

### Background scheduling

After connecting or refreshing a blog, the [importer](worker/blogs.ts) sends one message to `IMPORTS` if published bodies remain. The message keeps the repository ID and committed revision for compatibility with older consumers. It wakes a consumer, which can serve any eligible blog. This keeps [queue delivery order](https://developers.cloudflare.com/queues/reference/how-queues-works/) from deciding which publisher gets the next turn.

One D1 update selects the earliest due source with pending bodies, breaking ties by repository ID. It reserves the owner's slot, changes the revision and takes a five-minute lease atomically. The existing `sources_due`, `articles_pending` and `sources_by_owner` indexes support that lookup. The consumer verifies GitHub ownership and the current Pages manifest before copying up to 1,024 bodies. If work remains, the source gets a new due time and sends one follow-up. The order is by `next_check`, which can differ from the order of sends or completions.

The [default configuration](worker/wrangler.jsonc) processes one batch at a time with up to two messages in parallel, a one-second batch timeout and three retries. See the [oldest-first concurrency measurements](staging/oldest-results.md) for the impact of raising that cap. In the [earlier direct-delivery benchmark](staging/queue-results.md), two 10,000-post blogs finished in 3 min 56 s at the median, compared with an estimated 9 min 43 s on minute cron. This trades higher median CPU and a few more simulated GitHub requests for earlier availability. A slow job can delay the next batch.

Cloudflare Queues [can redeliver messages](https://developers.cloudflare.com/queues/reference/delivery-guarantees/). A five-minute lease and a new source revision fence concurrent cron, queue and interactive work. Even an old or duplicate wakeup can advance current eligible work. It cannot claim a disconnected source or resurrect a previous revision. With no eligible work the consumer acknowledges the message, or retries in six seconds if pending work is briefly paced. A manual sync, deployment or disconnect can invalidate an in-flight check. The consumer acknowledges each message independently. A transient D1 failure can retry the individual delivery. Failed pulls use D1 backoff, starting at one minute and doubling up to an hour. The first recovery attempt after a failure or expired lease copies at most 128 bodies.

Cron remains active every minute. It handles periodic checks, scheduled publication, deployment hints, cleanup and recovery from a lost send, exhausted delivery retries or an interrupted Worker. Each tick selects up to eight due, unleased connections. Two sources can run concurrently. The scheduler divides 2,048 pending copies across them, up to 1,024 per blog, and stops starting sources after 45 seconds. Each source can download three files at once. A tick with no due sources makes no GitHub requests.

With Queues enabled, cron and queue handlers reserve an owner-wide verification slot in D1 before calling Comments. A six-second minimum interval limits automated starts across repositories of the same publisher. A competing job can retry after six seconds. A 429 from Comments pauses the owner's connected repositories at this Community origin. A 503 with `Retry-After` pauses the affected source. The longer of the upstream delay (capped at one day) and the retry interval applies. Signed hints and manual syncs cannot clear these deadlines. New connections also wait while any of the owner's sources at this origin has a verification cooldown. Disconnect remains available. Other GitHub clients can consume the same [installation quota](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).

### Publication format and incremental sync

- Small sites keep the version 1 file. The [importer](worker/blogs.ts) accepts existing version 1 files up to 4 MiB. Above 1 MiB, new builds normally emit a version 2 index and up to 16 parts of at most 1 MiB each, with at most 32,768 articles in total. A single entry too large for a part can still use version 1 if the whole file fits. The generator fills parts from the oldest end to keep full parts stable when a new post appears.
- The root lists each part’s SHA-256 digest, byte length and article count. Community derives `community/manifests/<sha256>.json` from the digest and checks each part before fetching the next. A changed root or newly due publication requires validating the complete snapshot. Missing parts, conflicting URLs, malformed responses and temporary errors leave the previous index intact.
- The [indexer](worker/article-index.ts) compares the indexed metadata, thread link, ordered topics and body hash for each canonical URL. One D1 transaction updates only changed entries, inserts new posts and deletes withdrawals. Edits retain IDs and bookmarks. A concurrent sync or disconnect invalidates an older attempt.
- With the same verified identity and root digest, Community can skip the parts and query only posts awaiting a body. Both the Comments and Community files come from the same publication model. They have independent opt-ins. The [Comments manifest](../comments/README.md) authorizes new Discussions, while Community can import articles even with Discussions disabled.

**Disconnect** removes your blog's entries from Community immediately and leaves the blog and its comments online. To withdraw the published manifest too, set `community: false` and republish. A missing manifest (HTTP 404 or 410) or a repository that no longer qualifies also disconnects the blog on the next check.

For API clients, `GET /api/blogs` lists the signed-in owner's sources. Send `{"action":"connect","repo":"journal"}`, `{"action":"sync","repoId":123}` or `{"action":"disconnect","repoId":123}` to `POST /api/blogs` as same-origin JSON. Community accepts no submitted URLs or article data.

## Reading full articles

With `community: true`, the generator publishes each article under `community/articles/<sha256>.json` using the same parsed Markdown as the standalone site. Each file contains compiled HTML, language, tags, reading time, section headings, modification time and optional translation and image references. The 4 MiB limit applies to each body separately. Translation links open the corresponding language on the original blog. The reader preserves the publisher's canonical URL and includes `BlogPosting` structured data.

The [importer](worker/publication.ts) verifies each file’s hash and canonical URL, [sanitizes the markup](worker/sanitize-article.ts) and stores it privately in R2 before switching D1 references. A new snapshot copies up to eight bodies. **Sync now** can advance an unchanged snapshot by up to 128 more. Both use individual objects and a 2 MiB source budget. Unfinished entries still link to the publisher.

Cron and queue continuations with more than eight pending articles [group the sanitized bodies](worker/article-store.ts) into objects of at most 32 posts or 512 KiB. A singleton or larger body gets its own object. Each source gets 12 KiB of source budget per allotted copy, up to 12 MiB. The importer checks the byte budget and a 30-second deadline after each group of three downloads. Retries after failures use the smaller manual limits. D1 stores one private key per article. A key can designate a byte range, so reading an article or checking its image list takes one R2 GET without downloading neighboring articles. Every image cache stays specific to its article revision.

D1 reserves each unique upload prefix before the first write. Only the winning revision releases that reservation. The scheduler collects failed attempts after a day. Withdrawal blocks access as soon as D1 commits. Cleanup deletes the associated image cache and either removes the object or overwrites the withdrawn range with zeros, retaining sibling offsets. An ETag condition prevents concurrent cleanup from restoring removed content. Empty objects are deleted. A partial deletion can cost a read and rewrite of up to 512 KiB and leaves the empty space allocated until the object is deleted.

Existing single-object copies remain readable. No D1 migration or reimport is needed for packing. For a gradual rollout, set the Worker variable `SINGLE_ARTICLE_OBJECTS` to the JSON boolean `true` until all readers and cleanup jobs understand packed keys. Set it to `true` again to pause new packs. Once packs exist, keep the range-aware reader and cleanup code on rollback.

Links and external media resolve against the original article. The reader serves local PNG, JPEG, GIF, WebP and AVIF images up to 8 MiB through `/article-media/`. It verifies the published bytes on first access and caches them in R2 for the active article revision. Larger images and other formats keep their publisher URLs. Math and Mermaid use static SVG with a restricted set of shapes. Publisher scripts, custom styles and interactive SVG are removed.

**Comments** jumps to the [discussion below the article](src/ArticleThread.tsx). The Worker renders the article and a link to the original thread. For a recognized Comments origin, the reader loads the [inline discussion](../comments/src/inline.tsx) after hydration and disposes it when you leave the page. The discussion uses the original Pages article identity, including the shared destination for translations. Community owns the document title, navigation, sign-out and sign-in return path. MathJax and Mermaid load only for comments that need them. Sign in with GitHub to comment, reply, upvote or react. The hosted thread link stays available if JavaScript is off, the discussion fails to load or the comments origin belongs to another service. An article with comments disabled has no discussion controls. Forum actions and moderator roles apply only to native forum posts.

## Host the forum

Use one public origin for Community and hosted comment threads to share the first-party session. Community forwards the login, callback, logout, iframe exchange, thread, status and thread asset routes to the Comments Worker via `COMMENTS`. It asks that Worker for the numeric GitHub ID, login and public profile defaults when a session cookie is present. GitHub tokens and session storage stay in Comments.

1. Configure the [Comments Worker](../comments/README.md#host-the-service). Set its `COMMUNITY_ORIGIN` variable to the exact public origin, for example `https://community.example.com`, without a trailing slash. Register `https://community.example.com/auth/callback` on its GitHub App. Deploy the updated Comments Worker. An older session needs a fresh sign-in to supply the numeric account ID.
2. In [the community Worker configuration](worker/wrangler.jsonc), match the `COMMENTS` service name to that deployment. Set `COMMENTS_ORIGIN` to the exact public HTTPS origin of that same Comments deployment (default `https://comments.slug.md`). If it only serves the Community origin, remove the alias. Assign Community the public hostname. Only one Worker can own that custom domain. If using a new hostname, configure participating blogs to use it as their comments origin to share login. A separate comments hostname can keep serving existing blogs with its own host-only cookies.
3. Create a separate D1 database with `pnpm --filter community exec wrangler d1 create slug-community` and set its `database_id` on the `DB` binding. Optionally add a `MODERATOR_IDS` Worker variable containing comma-separated numeric GitHub user IDs. The default grants no moderator privileges.
4. Create a private R2 bucket with `pnpm --filter community exec wrangler r2 bucket create slug-community-articles` and match the `ARTICLES` binding to its name. The Worker serves only active article copies and verified images. Leave public bucket access disabled.
5. Create a dedicated queue with `pnpm --filter community exec wrangler queues create slug-community-imports`. The same Worker produces and consumes jobs. Keep both queue names in [the configuration](worker/wrangler.jsonc) identical. For cron-only deployments omit the entire `queues` block. Keep the minute cron in either configuration.
6. Apply all [Community migrations](migrations) before deploying the updated Worker. For older installations, [migration 0005](migrations/0005_engagement.sql) converts likes to hearts, [0006](migrations/0006_blog_sources.sql) adds verified blogs, [0007](migrations/0007_article_reader.sql) adds article object references and the removal queue, and [0008](migrations/0008_author_follows.sql) adds author follows. [Migration 0009](migrations/0009_article_topics.sql) indexes the first topic of existing articles. Previously published manifests still import. Republish each blog and sync it to add the remaining eligible tags. [Migration 0010](migrations/0010_topic_follows.sql) stores private topic follows and combines article and discussion topics for discovery. [Migration 0011](migrations/0011_bookmarks.sql) adds bookmarks, reading lists and automatic cleanup when posts disappear. [Migration 0012](migrations/0012_incremental_sync.sql) records upcoming publication dates and indexes unfinished imports. Upgrade the Worker before publishing version 2 indexes. On its first check of each legacy source it refreshes metadata once and reuses matching body copies. [Migration 0013](migrations/0013_background_imports.sql) adds leases, retry state and notification deduplication. [Migration 0014](migrations/0014_verification_cooldown.sql) preserves verification cooldowns. [Migration 0015](migrations/0015_queue_pacing.sql) stores the last automated claim time. Apply it before deploying the updated Worker even when running cron only.
7. Deploy Comments with the internal `/auth/pages` lookup and the sign-in returns for articles, profiles, topics, Following and Bookmarks before deploying Community. The Community deploy script rebuilds the production Worker and uses the generated `dist/server/wrangler.json` with assets in `dist/client`. Local builds use separate `out/demo` and `out/e2e` directories.

Run the migration and Community deployment commands from the workspace root.

```sh
pnpm --filter community exec wrangler d1 migrations apply DB --remote -c worker/wrangler.jsonc
pnpm --filter community run deploy
```

On the public host, check that the feed starts empty, sign in from **New post** and publish a test discussion. Check the same login on a hosted blog thread served through that origin. Signing out on either surface should end the session for both.

## Checks

Stop the demo and run each command separately from the workspace root. Let each build or browser suite finish before starting the next.

```sh
pnpm verify
pnpm test:workers
pnpm --filter community run deploy --dry-run
pnpm exec playwright test -c apps/community/playwright.config.ts
pnpm exec playwright test -c apps/comments/playwright.config.ts
```

`pnpm test:workers` builds both production apps and starts them together on loopback with a temporary Comments database. It checks server-rendered Community HTML, the content security policy, hashed client assets, private navigation data and HTTP 404 responses. It also checks the real service binding, thread assets, frame policy, anonymous and invalid sessions, OAuth redirect and private route isolation. It stops before contacting GitHub.

Vitest uses local D1 and R2 for concurrent writes, moderation, pagination, article publication, image integrity and cleanup. Playwright uses an isolated local database under `.wrangler/e2e` and runs Chromium, Firefox and WebKit with and without JavaScript. No Cloudflare account or GitHub credentials are required for these checks.

## Measure aggregation locally

From the workspace root, run the [sync benchmark](scripts/bench-sync.ts) with the current publisher.

```sh
pnpm exec tsx apps/community/scripts/bench-sync.ts --background --v2 100 1000 10000 > scheduled.ndjson
pnpm exec tsx apps/community/scripts/bench-sync.ts --notify --v2 100 1000 10000 > notified.ndjson
```

Omit `--v2` to exercise the version 1 compatibility path. The script uses disposable local D1 and R2, both Workers’ verification and sync code, simulated GitHub and Pages responses and deterministic two-topic posts. It repeats scheduled ticks until all bodies are readable, checks the unchanged site, then edits one post and adds another. The `--background` mode makes the edited site due as if an hour elapsed. The `--notify` mode uses a locally signed notification to make the edited site due. Its overall time and writes include notification processing. Signing happens outside the timer. Key fetches are reported separately from GitHub API requests. Omit both flags to exercise **Sync now**. Each phase ends with a total. D1 writes include index and trigger effects reported by local D1. The counters separate GitHub installation, repository and Pages lookups from token issuance. Time covers the back-to-back operations and excludes cron waits, setup, progress probes and live network latency.

## Measure concurrent imports on Cloudflare

See the [staging runbook](staging/README.md), [mixed publications and GitHub rate limits](staging/mixed-results.md), [oldest-first scheduling and concurrency](staging/oldest-results.md), [sustained imports from 10–50 publishers](staging/sustained-results.md), [Queues comparison](staging/queue-results.md), [batched import measurements](staging/packed-results.md) and [original R2 measurements](staging/r2-results.md). Staging uses synthetic publications and a private GitHub fixture. Retire disposable deployments after collecting the traces. Keep the public staging site read-only.
