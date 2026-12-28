# Slug Community

Community is an optional forum. Its Cloudflare Worker renders the forum with Vinext and stores profiles, posts, comments, upvotes, reactions and locks in its own D1 database. Anyone can read, search and follow links with JavaScript disabled. Signing in with GitHub lets a reader participate without a blog, a repository or a GitHub App installation of their own. Forum activity never creates or updates a GitHub Discussion.

## Try it locally

From the workspace root, run `pnpm install --frozen-lockfile` once, then `pnpm dev:community`. Open the printed address or check `pnpm ports` for the community port. The main checkout uses <http://127.0.0.1:8788/>.

The local command builds the Worker and UI, applies migrations to local D1 and seeds eight sample discussions. Click **Demo sign in** to use the local moderator account `river`. Open **river** in the header to edit your profile. Try **New post**, preview Markdown, publish, edit the title and reply to a comment. Use the up arrow to vote, the smiley to add an emoji, or **Lock discussion** to stop changes. Sign out to check the public view. Restart the command after source edits. The demo persists in `apps/community/.wrangler/demo`. Restarting restores missing sample rows and keeps your own posts.

To try aggregation, open **river → Manage blogs**, enter `journal` and choose **Connect blog**. Check the **Articles** filter and your public profile. The demo uses local fixtures with example destinations. **Disconnect** removes those entries.

[The demo entry point](worker/local.ts) only serves loopback hosts. The [production Worker](worker/index.ts) uses the Comments service binding for identity and Pages verification. It has no demo account.

## Rendering and discovery

The [Vinext Pages Router](pages) renders HTML on each request. The [page loaders](worker/render.ts) read D1 directly through the same queries as the JSON API. React hydrates the page for writing, voting, reacting, moderation and sign-out. Controls that need JavaScript stay disabled until their handlers are ready.

- `/` and `/topics/<topic>` support search, filters and links to older posts. Search results and the composer at `/new` have a `noindex` directive.
- `/discussions/<uuid>/<slug>` includes the post and a page of replies. The UUID identifies the discussion. An outdated title slug redirects to the current URL. Deleted discussions return HTTP 404.
- Old `?post=`, `?topic=` and `?new=1` links, including sign-in returns from Comments, redirect to the new paths.
- Public pages include canonical links and Open Graph metadata. Discussion pages also include `DiscussionForumPosting` JSON-LD. `/robots.txt` points to `/sitemap.xml`, which lists native discussions and their topics. `/feed.xml` is an Atom feed of the latest 20 discussions.

HTML and API responses use `private, no-store` because they can include viewer-specific controls, votes and reactions. Anonymous requests to Community pages do not require a Comments lookup. Community assets live under `/community-assets/`. The Comments client keeps `/_next/` and its existing client-side rendering.

## Profiles, edits and replies

Select an author to open `/users/<numeric-id>/<login>`. The GitHub account ID identifies the author across login changes. The profile shows counts and the latest 20 contributions, with links to older activity. A public profile requires at least one post, comment, indexed article or saved Community profile. Just signing in, voting or reacting keeps the account private.

GitHub supplies the name, avatar, bio and HTTPS website at sign-in. You can preview these details on your profile immediately. Community caches them in D1 when you publish, edit or save your profile, so readers can browse without contacting the GitHub API. Older sessions can sign in again to pick up these defaults. If an avatar is unavailable, Community shows an identicon.

**Edit profile** lets you replace the bio and website for Community only. Saving blank fields keeps them blank even after a new sign-in. **Restore GitHub defaults** removes both overrides. If you have no contributions, this also makes your profile private again.

Authors can edit the title, topic and body of their own discussions and the text of their own comments and replies. Edits preserve votes, reactions, publication dates, parent links and feed order. The edited label shows the time on hover. If another tab saves first, the editor keeps the unsaved draft and reports a conflict. Copy the draft before reloading to compare it with the latest version.

**Write a reply** opens an inline Markdown editor. Use **Reply** on an existing reply to address its author. A single timeline keeps deeper conversations readable on small screens. Each reply links back to its parent even across pages. Select a comment timestamp to open its permalink.

Authors and moderators can open **…** in the upper-right corner of a comment or reply and select **Delete comment**. Confirming removes the comment and keeps its replies in the discussion.

## Votes and reactions

Signed-in readers can upvote discussions and top-level comments once each. Select the up arrow again to remove your vote. Replies accept reactions only. If a parent is deleted, its direct replies become top-level comments and can receive votes.

Use the smiley to add any of the eight reactions (👍 👎 😄 🎉 😕 ❤️ 🚀 👀). Each reader can add each emoji once per contribution. Select a highlighted emoji to remove it. A thumbs-up is separate from an upvote, and a thumbs-down never subtracts a vote. The feed stays chronological.

Community and Comments share [comment cards, reply timelines, the Write and Preview tabs, upvote buttons and emoji pickers](../../packages/comment-ui). Community renders Markdown locally and handles permissions and writes in its own Worker.

## Feed and ownership

The [D1 migration](migrations/0001_forum.sql) defines separate tables for each source. The `community_feed` view combines them. [The shared model](src/model.ts) uses `kind` to select the destination and available actions.

| Entry        | Destination                         | Content and actions                                                                                                                                                     |
| ------------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discussion` | `/discussions/<uuid>/<slug>`        | D1 stores the Markdown, comments, votes and reactions. Authors can delete their own content. Moderators can also delete others' content and lock or unlock discussions. |
| `article`    | The publisher's canonical HTTPS URL | D1 indexes metadata. The original blog owns the article and its conversation. The forum cannot attach local votes, reactions or comments to an article.                 |

Deleting a post also deletes its comments, votes and reactions. Locking blocks new comments, replies, edits and changes to votes or reactions. Moderators can delete content, but only the author can edit it. Moderator and ownership checks use numeric account IDs. The login shown on a contribution is a snapshot from the session that created it.

- `GET /api/feed` returns 20 entries at a time, newest first. Combine optional `kind`, `topic` and `q` filters. Search matches a literal substring in titles, contents or author logins with SQLite's ASCII case folding. Topic counts span all entries.
- `GET /api/posts/<uuid>` returns the post with its newest 30 comments in chronological order. Add `?comment=<uuid>` to end the page at a specific comment. Both reads return a `next` cursor for older results. Pass it back as `cursor`, keeping the same filters.
- `POST /api/posts` accepts a title, Markdown body and optional topic. `POST /api/posts/<uuid>` supports `comment`, `edit`, `upvote`, `react`, `delete` and `lock`. Pass `parentId` with `comment` to reply within the discussion. Pass `commentId` with `edit` to edit a comment. Each edit requires the body and the last observed `editedAt`, initially `null`. A stale version returns HTTP 409.
- Send `{"action":"upvote","upvoted":true}` or `{"action":"react","content":"HEART","reacted":true}` to `POST /api/posts/<uuid>`. Include `commentId` to target a comment. Use a [reaction name](../../packages/contract/src/constants.ts) and set the boolean to `false` to remove a selection. Retrying the same state is safe. Responses include the updated counts and the viewer's selections.
- `POST /api/profile` saves the signed-in account’s plain-text `bio` (up to 280 characters) and optional HTTPS `website`. Send `{"useGitHub":true}` to restore both GitHub defaults. All writes require a same-origin JSON request and a first-party session.

## Connect a blog

1. Choose a public GitHub Pages repository owned by your personal GitHub account. Install the Community host's GitHub App on that repository so it can read repository metadata and Pages settings. GitHub Discussions and the comment widget are optional.
2. Set `community: true` at the top level of `slug.yml` and publish the blog. Check that `community.json` is available at the root of the published site, including any project path. The default is off. The build never contacts Community.
3. Sign in to Community as the repository owner. Select your login, open **Manage blogs** and enter just the repository name. **Connect blog** verifies ownership and imports the published entries. Only you can manage your blogs at `/blogs`.

The [manifest](../../packages/contract/src/community.ts) lists one entry per published post under `posts/`, using the earliest public version of a translation group. Drafts, standalone pages and other sections stay out. The first tag of up to 30 ASCII letters, digits or hyphens becomes the topic. Community skips future publication dates until a later sync. Readers follow the canonical link to your site. When enabled, **Comments** opens the same hosted thread as the blog widget, including shared translation threads.

**Sync now** checks for changes immediately. The scheduled Worker checks up to eight due blogs every 15 minutes. A blog becomes due an hour after its last check. Each sync verifies the repository and owner IDs through the Comments Worker and fetches only `community.json` from the verified HTTPS Pages URL, without following redirects. The [importer](worker/blogs.ts) validates the entire file (up to 4 MiB) before updating D1. It preserves article IDs for unchanged canonical URLs and removes missing entries. Timeouts, malformed files and temporary service failures leave the previous index intact.

**Disconnect** removes your blog's entries from Community immediately and leaves the blog and its comments online. To withdraw the published manifest too, remove `community: true` and republish. A missing manifest (HTTP 404 or 410) or a repository that no longer qualifies also disconnects the blog on the next check.

For API clients, `GET /api/blogs` lists the signed-in owner's sources. Send `{"action":"connect","repo":"journal"}`, `{"action":"sync","repoId":123}` or `{"action":"disconnect","repoId":123}` to `POST /api/blogs` as same-origin JSON. Community accepts no submitted URLs or article data.

## Host the forum

Use one public origin for Community and hosted comment threads to share the first-party session. Community forwards the login, callback, logout, iframe exchange, thread, status and thread asset routes to the Comments Worker via `COMMENTS`. It asks that Worker for the numeric GitHub ID, login and public profile defaults when a session cookie is present. GitHub tokens and session storage stay in Comments.

1. Configure the [Comments Worker](../comments/README.md#host-the-service). Set its `COMMUNITY_ORIGIN` variable to the exact public origin, for example `https://community.example.com`, without a trailing slash. Register `https://community.example.com/auth/callback` on its GitHub App. Deploy the updated Comments Worker. An older session needs a fresh sign-in to supply the numeric account ID.
2. In [the community Worker configuration](worker/wrangler.jsonc), match the `COMMENTS` service name to that deployment. Assign Community the public hostname. Only one Worker can own that custom domain. If using a new hostname, configure participating blogs to use it as their comments origin to share login. A separate comments hostname can keep serving existing blogs with its own host-only cookies.
3. Create a separate D1 database with `pnpm --filter community exec wrangler d1 create slug-community` and set its `database_id` on the `DB` binding. Optionally add a `MODERATOR_IDS` Worker variable containing comma-separated numeric GitHub user IDs. The default grants no moderator privileges.
4. Apply migrations and deploy from the workspace root. Existing installations need the migrations for [edits and replies](migrations/0002_edits_replies.sql), [profile overrides](migrations/0003_profiles.sql), [GitHub defaults](migrations/0004_github_profiles.sql), [votes and reactions](migrations/0005_engagement.sql) and [blog sources](migrations/0006_blog_sources.sql). Migration 0005 converts every existing like to a heart from the same account and replaces the old likes tables. Migration 0006 records verified sites, adds thread links and updates the mixed feed. Deploy Comments with the internal `/auth/pages` lookup before deploying Community. The deploy script rebuilds the production Worker and uses the generated `dist/server/wrangler.json` with assets in `dist/client`. Local builds use separate `out/demo` and `out/e2e` directories.

```sh
pnpm --filter community exec wrangler d1 migrations apply DB --remote -c worker/wrangler.jsonc
pnpm --filter community run deploy
```

On the public host, check that the feed starts empty, sign in from **New post** and publish a test discussion. Check the same login on a hosted blog thread served through that origin. Signing out on either surface should end the session for both.

## Checks

```sh
pnpm verify
pnpm --filter community run deploy --dry-run
pnpm exec playwright test -c apps/community/playwright.config.ts
pnpm exec playwright test -c apps/comments/playwright.config.ts
```

Vitest uses local D1 for concurrent writes, moderation, pagination and mixed feed fixtures. Playwright uses an isolated local database under `.wrangler/e2e` and runs Chromium, Firefox and WebKit with and without JavaScript. No Cloudflare account or GitHub credentials are required for these checks.
