# Slug comments

The Cloudflare Worker serves a static Solid 2 + Vite thread page at `/thread/` and the same page inside a blog iframe. GitHub Discussions holds every comment, reply and reaction. D1 holds the article-to-discussion mapping, short-lived OAuth state and encrypted session credentials.

To share first-party sign-in with [Slug Community](../community/README.md), set `COMMUNITY_ORIGIN` to its exact HTTPS origin and register its callback with the GitHub App. Leave this variable unset for a standalone comments deployment. Only the configured origin can request the Community sign-in destinations or call `/auth/viewer`. This endpoint returns the numeric GitHub ID, login and, for new sessions, the public name, avatar URL, bio and website captured by the existing GitHub sign-in request. The profile data stays out of iframe messages and the thread API. Community sign-ins can return to the Following feed with `following=1`, Bookmarks with `bookmarks=1`, an author with `profile=<numeric-id>`, the topic directory with `topics=1` or a topic with `topic=<slug>`. Community stores follows, bookmarks and reading lists in its own database.

For [connected blogs](../community/README.md#connect-a-blog), Community also calls `GET /auth/pages?owner=…&repo=…` through its service binding on the configured origin. Comments uses the GitHub App installation to verify a public personal repository and its public Pages site. It returns the numeric owner and repository IDs, login, repository name and HTTPS base URL. This lookup needs no reader session or enabled Discussions. The public Community router blocks direct access to this endpoint.

Comments uses GitHub for Markdown previews, votes, reactions and permissions. A sign-in started on one origin must finish on that same origin. A sign-in already in progress during the upgrade may need to be restarted.

### Inline discussions on Community

When a blog publishes with `community: true`, the [Community article reader](../community/README.md#reading-full-articles) loads the existing [discussion UI](src/Discussion.tsx) after the article renders. The [inline entry point](src/inline.tsx) mounts Solid into a host element and returns a cleanup function. Document styles and frame messaging stay with the standalone thread. The first-party `/api/thread` proxy uses the same repository, category and original Pages article URL as the blog widget. GitHub owns the comments, replies, votes and reactions. An article with no comments can start a discussion on its first supported interaction, subject to the same published opt-in check.

The login endpoint accepts a `reader` path for Community sign-ins. It validates the article UUID and slug, then returns to that article's comments. Set Community's `COMMENTS_ORIGIN` only to the public origin of the Worker bound as `COMMENTS`. Other comment services open as external threads.

## Enable comments on a blog

1. In your public blog repository, enable **Settings → General → Features → Discussions**.
2. [Install Slug.md](https://github.com/apps/slug-md/installations/new) on that repository.

The next Pages build checks `GET https://comments.slug.md/api/status/{owner}/{repo}?category=general`. To publish immediately, run **Actions → Publish blog → Run workflow**. Changes to the App installation do not trigger a deployment.

Use `comments: false` in a post's front matter to omit its widget. For a self-hosted service, set `comments-origin` to its HTTPS origin and install its GitHub App. Override the default discussion category with `discussion-category`.

### Interface language

The blog sends its [selected language](../../README.md#write-in-more-than-one-language) to the iframe in a version 1 `language` message. The frame accepts messages from its expected parent and updates controls in place so an unfinished comment stays in the editor. The hosted thread carries the selection through sign-in using the optional `lang` query parameter. Missing or unsupported values use English. Changing language leaves the article URL, discussion mapping and reader-written comments unchanged.

### Translated posts

Posts with the same [`translationKey`](../../README.md#link-translations-of-an-article) share one Discussion. The generator points the iframe and the full-page thread link to the earliest published version under `posts/` with comments enabled. If dates tie, the first encoded path in ascending order wins. Only that post's decoded path and metadata appear in `comments.json` for the group. Each article keeps its own canonical URL.

Changing the interface language or adding a later translation keeps the same thread. Removing, renaming, backdating or disabling comments on a version can change the shared destination. Slug doesn't move comments between pre-existing Discussions. Their original links continue to work.

### How thread creation works

A comments-enabled build publishes `comments.json` at the Pages base path. This public file contains version 1, the category slug (default `general`) and a map of enabled decoded article paths to their titles and descriptions. The paths include the project base path. The build and Worker enforce a 4 MiB limit. Disabling comments site-wide omits the file.

The Worker verifies the public repository and Pages URL. Before reserving a new thread, it fetches the manifest from that site and requires both the exact article path and the configured category. A missing file or unlisted article blocks creation. A temporary fetch or parsing failure can be retried. The Worker does not cache the file across requests. Pages cache propagation can delay changes.

A signed-in reader's first comment, positive thread reaction or upvote can open the Discussion. The app creates it with the decoded path as title and a canonical link with escaped labels from the published manifest. The reader's account performs the requested action. An ordinary read of an empty thread creates nothing.

Setting `comments: false` hides the embed and prevents a new thread for that post. Existing D1 mappings remain readable and writable from direct thread links, even after changing categories or disabling comments. GitHub Discussions remain public.

**Upgrading** — Rebuild and publish each blog with the new generator before deploying the updated Worker. Verify that the manifest is available at the Pages base. Earlier manifest filenames and category files cannot authorize new threads. Existing D1 mappings need no migration.

The Worker reuses Octokit's installation token cache and caches public repository, category and Pages settings for ten minutes per warm isolate. The readiness endpoint checks GitHub afresh and updates those settings for subsequent thread requests. The Worker validates every incoming article URL against the verified Pages base. Restart local development to pick up changed settings immediately.

## GitHub requests in Workers

The Worker uses `@octokit/core` and `@octokit/app`. The full SDK's throttling plugin shares queues across invocations, which can stall concurrent requests in workerd. Keep the full SDK in the Node.js blog build.

Overlapping requests in the same isolate can share repository setup, read-only recovery scans, and anonymous initial reads of the same mapped discussion. The Worker shares only pending work and drops each result on completion. Reader-specific queries, cursor requests, and mutations run independently. The browser also combines overlapping background refreshes when a tab regains focus or connectivity.

The first read fetches up to 15 comments. When another page is needed, the Worker remembers how many comments to request from the end, up to 15, for at most 128 discussions per cached repository. Subsequent reads can fetch both ends in one GraphQL query. The current result determines whether to merge the pages, show a gap or request more comments. The Worker keeps no cache of comment bodies or reader reactions.

For a signed-in read the Worker looks up the session and article mapping together in D1. The first-party session takes precedence over a partitioned session while valid. Writes still authenticate first and check the live discussion, repository and lock state before mutating GitHub.

The Worker retries GET requests and explicit GraphQL queries once on HTTP 502, 503 or 504 unless GitHub asks it to wait. The retry hook skips mutations. GitHub rate limits return HTTP 429 with `Retry-After` and preserve the installation and repository caches. When GitHub sends HTTP 503 with `Retry-After`, the Worker returns HTTP 503 with the delay.

Run `pnpm exec vitest run apps/comments/test` from the workspace root to check the service against local D1 and exercise the real Octokit clients in workerd with simulated GitHub responses.

## Recovering a missing mapping

The Worker uses the repository ID and decoded path to look up a Discussion node ID in D1. A missing mapping triggers a paginated scan across all categories. The Worker checks the installed app's bot identity and the canonical link in the first line of the opening post. A path title must agree with that link. A unique match restores the D1 mapping on the first read, even after a category change or a rename to a non-path title. This requires no new manifest permission. Unrelated authors are ignored. Conflicting candidates return HTTP 409 for manual review.

Completed scans are reused for up to one minute per warm Worker. A first write without a mapping and a pending reservation both check GitHub again before creation. Keep D1 backups for session data, in-flight operations and mappings that cannot be inferred after editing links or moving a site.

## Embedded sign-in

The comments iframe opens a new tab on the reader’s click. The browser may choose a window. The tab reuses a valid first-party session or starts GitHub OAuth. After sign-in, the tab sends a ready signal to the comments iframe. The iframe verifies the origin and tab, reads a single-use code from the same-origin completion page and exchanges it with a private verifier within 60 seconds. The blog receives neither value.

The Worker sets a partitioned, HttpOnly cookie that references the same D1 session. Signing out revokes that session and its linked cookies across sites. If the browser separates the tab from its opener, sign-in continues on the hosted thread. If the embedded cookie is blocked, use **Use my signed-in session** or **Continue on the thread page**.

Existing deployments need [migration 0003](migrations/0003_embed_sessions.sql) before running the updated Worker.

## Host the service

Run the following commands from `apps/comments` after installing workspace dependencies.

- Register a GitHub App with repository **Discussions · read and write**, **Pages · read**, and **Metadata · read** permissions. Allow installation by other accounts if hosting for multiple blogs. Enable expiring user tokens, disable webhooks, and set the user authorization callback to `https://YOUR-COMMENTS-HOST/auth/callback`. [GitHub App permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps)
- Create the database with `pnpm exec wrangler d1 create slug-comments`. Put its ID in the `DB` binding in [the Worker configuration](worker/wrangler.jsonc). Choose the Worker name and hostname for this installation.
- Set `GITHUB_APP_ID`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_PRIVATE_KEY` and `SESSION_KEY` with `pnpm exec wrangler secret put NAME -c worker/wrangler.jsonc`. Use the App's PEM private key and a base64-encoded, random 32-byte AES key. Keep the session key stable across deployments. The blog build only needs the public service origin.
- Apply the schema and deploy.

```sh
pnpm exec wrangler d1 migrations apply DB --remote -c worker/wrangler.jsonc
pnpm run deploy
```

## Asset delivery

Cloudflare serves Vite's hashed files under `/assets/` directly. Vite copies [the cache rules](app/public/_headers) into the build. Browsers can reuse these files for a year, so keep unversioned files out of that directory.

The [Worker routes](worker/wrangler.jsonc) cover both HTML pages, API calls and sign-in. The Worker sets `private, no-store` and computes the allowed iframe parent for each embedded thread. Include any new HTML entry points in those routes. Unmatched files fall back to the Worker, which also keeps missing chunks uncached. An explicit `!/assets/*` rule would send even missing files to the static service and apply the long cache lifetime to a 404.

The thread loads MathJax and Mermaid independently when a comment or reply with matching markup approaches the viewport. A cross-origin iframe may have to wait until the card is visible. Composer previews start immediately. The original sanitized source stays in place while the renderer loads or if a request fails.

The [MathJax build plugin](mathFonts.ts) keeps character metrics and common SVG outlines in the math renderer. A formula that needs other outlines loads those files in parallel and redraws the SVG from the compiled equation. Mermaid shares its dark theme and common utilities across diagram types. When updating either library, check the generated chunks and run the browser tests, which cover deferred loading, a failed font request and theme switching.

## Local development

Run `pnpm --filter comments build` from the workspace root to produce both HTML entry points in `apps/comments/dist/client`. The landing page is static. The hosted thread and the iframe share one Solid application, with a loading indicator in the HTML while JavaScript starts. The UI uses native controls, Primer tokens, CSS modules and individual Octicons.

Run `pnpm exec playwright test -c apps/comments/playwright.config.ts` to exercise both thread modes in Chromium, Firefox and WebKit.

Browser and integration tests use fixtures and run without GitHub credentials. To try real discussions, put development credentials in the ignored `apps/comments/worker/.dev.vars`. From the workspace root, run `pnpm ports` and register `http://localhost:<comments-port>/auth/callback` as the development callback. Apply migrations to this checkout's local D1 database and start the Worker.

```sh
pnpm --filter comments exec wrangler d1 migrations apply DB --local -c worker/wrangler.jsonc
pnpm dev:comments
```

In a second terminal, set `SLUG_COMMENTS_ORIGIN` to `http://localhost:<comments-port>` and `SLUG_BASE_URL` to the published Pages URL for article verification. Run `pnpm dev` and open `http://localhost:<blog-port>`. The Worker and iframe check the preview's exact origin using its referrer. Use the same hostname for both servers. Use separate browser profiles for parallel sign-ins because cookies are shared across ports. Restart the Worker after changing its credentials or UI.

### Share Discussions with the public demo

The [demo blog](https://slug-md.github.io/demo/) and a local preview can use the same GitHub Discussion for each post. **Local comments, replies, votes and reactions on the demo are public.** Use the simulated GitHub responses in the browser and Worker tests for automated writes.

For the default ports, set these values in the workspace `.env.local` and run the two development servers as described above.

```dotenv
GITHUB_REPOSITORY=slug-md/demo
SLUG_BASE_URL=https://slug-md.github.io/demo
SLUG_COMMENTS=true
SLUG_COMMENTS_ORIGIN=http://localhost:8787
```

The local Worker uses the Slug.md Dev installation and the hosted Worker uses Slug.md. Each keeps its own GitHub credentials, OAuth sessions and D1 database. Only the hosted Worker owns the demo’s article mappings and creation leases. It checks the published `comments.json` before opening a Discussion. A local preview of a new post cannot open one until the demo publishes that post.

Both Workers need the same dedicated `DEMO_DISCUSSION_KEY` (32 random bytes encoded as unpadded base64url). Store it as a secret on `slug-comments` and in the ignored `apps/comments/worker/.dev.vars` for authorized local development. Keep it out of the blog configuration. Rotate both copies together and restart the local Worker. Other blogs need no key.

For this repository only, the loopback Worker asks `https://comments.slug.md/api/demo/discussion` for the Discussion ID. A GET looks up the article. A POST allows creation after local reader authentication for a first comment, thread reaction or upvote. The request carries the dedicated key, canonical URL and category. The reader’s credentials and comment text stay with the Worker handling their action. A failed lookup never triggers local creation. If another request holds the creation lease, retry shortly.

## Verify a deployment

Publish an article with comments enabled to a test repository. Read it while signed out, authorize the GitHub App, preview Markdown, and submit the first comment. Check GitHub for **one** discussion titled with the decoded article path, with the comment attributed to the reader. Reply and toggle a reaction from the widget, then check the hosted thread. With third-party cookies blocked, follow **Continue on the thread page** and confirm the same login works there. Sign out and confirm the composer requires login again.

If setup fails, check the installation, category slug, public Pages URL and published manifest entry for the exact decoded path. For a recovery conflict, check for duplicate app-authored Discussions or a mismatch between the path title and opening link.
