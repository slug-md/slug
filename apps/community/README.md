# Slug Community

Community is an optional forum. Its Cloudflare Worker renders the forum with Vinext and stores posts, comments, likes and locks in its own D1 database. Anyone can read, search and follow links with JavaScript disabled. Signing in with GitHub lets a reader participate without a blog, a repository or a GitHub App installation of their own. Forum activity never creates or updates a GitHub Discussion.

## Try it locally

From the workspace root, run `pnpm install --frozen-lockfile` once, then `pnpm dev:community`. Open the printed address or check `pnpm ports` for the community port. The main checkout uses <http://127.0.0.1:8788/>.

The local command builds the Worker and UI, applies migrations to local D1 and seeds eight sample discussions. Click **Demo sign in** to use the local moderator account `river`. Try **New post**, preview Markdown, publish, comment, like, lock or delete. Sign out to check the public view. Restart the command after source edits. The demo persists in `apps/community/.wrangler/demo`. Restarting restores missing sample rows and keeps your own posts.

[The demo entry point](worker/local.ts) only serves loopback hosts. The [production Worker](worker/index.ts) uses the Comments service binding for identity. It has no demo account.

## Rendering and discovery

The [Vinext Pages Router](pages) renders HTML on each request. The [page loaders](worker/render.ts) read D1 directly through the same queries as the JSON API. React hydrates the page for writing, liking, moderation and sign-out. Controls that need JavaScript stay disabled until their handlers are ready.

- `/` and `/topics/<topic>` support search, filters and links to older posts. Search results and the composer at `/new` have a `noindex` directive.
- `/discussions/<uuid>/<slug>` includes the post and a page of replies. The UUID identifies the discussion. An outdated title slug redirects to the current URL. Deleted discussions return HTTP 404.
- Old `?post=`, `?topic=` and `?new=1` links, including sign-in returns from Comments, redirect to the new paths.
- Public pages include canonical links and Open Graph metadata. Discussion pages also include `DiscussionForumPosting` JSON-LD. `/robots.txt` points to `/sitemap.xml`, which lists native discussions and their topics. `/feed.xml` is an Atom feed of the latest 20 discussions.

HTML and API responses use `private, no-store` because they can include viewer-specific controls and likes. Anonymous requests to Community pages do not require a Comments lookup. Community assets live under `/community-assets/`. The Comments client keeps `/_next/` and its existing client-side rendering.

## Feed and ownership

The [D1 migration](migrations/0001_forum.sql) defines separate tables for each source. The `community_feed` view combines them. [The shared model](src/model.ts) uses `kind` to select the destination and available actions.

| Entry        | Destination                         | Content and actions                                                                                                                                          |
| ------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `discussion` | `/discussions/<uuid>/<slug>`        | D1 stores the Markdown, comments and likes. Authors can delete their own content. Moderators can also delete others' content and lock or unlock discussions. |
| `article`    | The publisher's canonical HTTPS URL | D1 indexes metadata. The original blog owns the article and its conversation. The forum cannot attach local likes or comments to an article.                 |

Deleting a post also deletes its comments and likes. Locking blocks new comments and like changes. Moderator and ownership checks use numeric account IDs. The login shown on a contribution is a snapshot from the session that created it.

- `GET /api/feed` returns 20 entries at a time, newest first. Combine optional `kind`, `topic` and `q` filters. Search matches a literal substring in titles, contents or author logins with SQLite's ASCII case folding. Topic counts span all entries.
- `GET /api/posts/<uuid>` returns the post with its newest 30 comments in chronological order. Both reads return a `next` cursor for older results. Pass it back as `cursor`, keeping the same filters.
- `POST /api/posts` accepts a title, Markdown body and optional topic. `POST /api/posts/<uuid>` supports `comment`, `like`, `delete` and `lock`. Writes require a same-origin JSON request and a first-party session.

**Aggregation is still planned.** No public endpoint imports articles and no blog build submits data. A future importer should verify the source repository and author opt-in, use the article contract for the canonical URL, and preserve its encoding. Store a stable lowercase UUID, source repository ID, author ID and login, original publication time in Unix milliseconds, title, excerpt and optional topic. The repository index lets an importer remove entries when a publisher opts out. The canonical URL is unique. Feed pagination breaks time ties by ID and source kind.

## Host the forum

Use one public origin for Community and hosted comment threads to share the first-party session. Community forwards the login, callback, logout, iframe exchange, thread, status and thread asset routes to the Comments Worker via `COMMENTS`. It asks that Worker for the numeric GitHub ID and login when a session cookie is present. GitHub tokens and session storage stay in Comments.

1. Configure the [Comments Worker](../comments/README.md#host-the-service). Set its `COMMUNITY_ORIGIN` variable to the exact public origin, for example `https://community.example.com`, without a trailing slash. Register `https://community.example.com/auth/callback` on its GitHub App. Deploy the updated Comments Worker. An older session needs a fresh sign-in to supply the numeric account ID.
2. In [the community Worker configuration](worker/wrangler.jsonc), match the `COMMENTS` service name to that deployment. Assign Community the public hostname. Only one Worker can own that custom domain. If using a new hostname, configure participating blogs to use it as their comments origin to share login. A separate comments hostname can keep serving existing blogs with its own host-only cookies.
3. Create a separate D1 database with `pnpm --filter community exec wrangler d1 create slug-community` and set its `database_id` on the `DB` binding. Optionally add a `MODERATOR_IDS` Worker variable containing comma-separated numeric GitHub user IDs. The default grants no moderator privileges.
4. Apply migrations and deploy from the workspace root. The deploy script rebuilds the production Worker and uses the generated `dist/server/wrangler.json` with assets in `dist/client`. Local builds use separate `out/demo` and `out/e2e` directories.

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
