# Slug

Publish a Markdown blog on GitHub Pages. Slug builds your posts, profile, project pages and Atom feed into a static site. Your writing stays in your repository.

**Development snapshot.** The examples below pin the publishing Action to [v0.2.0](https://github.com/slug-md/slug/tree/v0.2.0). This checkout uses [Solid 2 for the blog](apps/blog/README.md) and includes the language picker, documentation trees, search, navigation icons and standalone CLI. The workflow created by `slug init --pages` still uses v0.2.0, so test those features locally with `slug build` and `slug preview` before choosing a release that supports them.

## Publish your first post

1. [Create a blog from the template](https://github.com/new?template_owner=slug-md&template_name=template). Choose a public repository named `username.github.io`, replacing `username` with your GitHub login. A project repository also works.
2. In **Settings → Pages**, choose **GitHub Actions** as the source.
3. Edit `posts/hello-world.md` and commit to `main`. Open **Actions → Publish blog** for the deployment link.

Already have a repository? [Add the publishing workflow](#publish-an-existing-repository) and a Markdown file under `posts/`. Keep the full Git history so Slug can read publication dates.

[Comments](https://github.com/slug-md/template#enable-comments) are optional. Publishing works without installing a GitHub App.

## Configure your blog

The template works without a settings file. Add a `config` block to the Slug step in `.github/workflows/publish.yml` to customize the site. This example assumes `about.md` and a post exist.

```yaml
- uses: slug-md/slug@v0.2.0
  with:
    config: |
      lang: en
      timezone: Asia/Shanghai
      pages: [about.md]
      nav: [/, /posts, /about]
      comments: auto
```

The block accepts the same YAML as [slug.yml](slug.schema.json). Individual Action inputs override inline settings. Inline settings override matching file settings, including whole lists such as `pages` and `nav`. Local commands read the file only. Use a file when you want local previews to share your settings.

### Write in more than one language

Set `lang: zh-CN` in the site settings to open the blog in Simplified Chinese, for example. Slug uses the site's language for the static HTML, dates and Atom feed. It defaults to English. A post written in Japanese can set `lang: ja` in its own front matter. Posts in all languages share one archive and keep their original text and URLs.

Readers can use the globe beside the theme control to change built-in labels, dates and comment controls. The choices are English, Simplified Chinese, Traditional Chinese, Japanese, Korean, French, German and Spanish. Other site language tags use English labels. Custom navigation labels and authored headings stay as written.

The first visit uses the author's setting regardless of browser language. Slug saves an explicit choice in local storage for this blog's base path. **Site default** clears the choice and follows future changes by the author. With storage blocked, a choice lasts for the current page session. With JavaScript disabled, readers see the static site in the author's language.

### Link translations of an article

Write each version in its own Markdown file. Give the files the same `translationKey` and a different `lang` in front matter. The starter pairs [an English note](apps/blog/fixtures/sample-content/notes/one-sentence.md) with [its Chinese version](apps/blog/fixtures/sample-content/notes/translation.md).

| File | `translationKey` | `lang` |
| --- | --- | --- |
| `notes/one-sentence.md` | `one-sentence` | `en` |
| `notes/translation.md` | `one-sentence` | `zh-CN` |

When at least two versions are published, a row of language links appears above each article. Selecting a version opens its URL and keeps the reader's interface preference. The links work without JavaScript. Each version keeps its own canonical URL and follows its section's Atom feed settings.

Each section's archive lists the article once, at its first publication date in that section. The title and excerpt follow the reader's preferred language when available, then the author's language, then the first version. Language links let readers open any version directly.

The home timeline shows the first post and a smaller **Added a translation** entry linking to each later version. Slug uses each version's publication date, so editing a translation doesn't add another entry. The calendar counts posts and translations separately. Undated pages can have language links but never appear on the timeline.

Versions under `posts/` with comments enabled share the [discussion of the earliest enabled version](apps/comments/README.md#translated-posts). Setting `comments: false` on a version hides its widget. Slug leaves existing GitHub Discussions intact.

Use a unique key per article across the whole blog. Omitting `lang` uses the site's language. Two files with the same key and language produce a build error. Filenames and slugs can differ, and article languages can extend beyond the eight interface languages. Leave out `translationKey` for independent posts.

### Comments

Enable Discussions and [install Slug.md](https://github.com/apps/slug-md/installations/new) on your blog repository. On the next public Pages build, the Action sends the repository name and category to `comments.slug.md` to check availability. Run the workflow manually to refresh immediately. The default category is `general`.

- `comments: auto` is the default. A missing installation or disabled Discussions leaves comments off.
- `comments: true` requests hosted comments and warns about missing setup. For a custom service, specify its origin instead.
- `comments: false` skips the check and disables the widget. Set this in post front matter to disable one post.

A missing category or service outage produces a warning and the blog still publishes. Automatic checks are skipped for local development, private repositories and builds with `upload: false`. No GitHub token is sent to the comments service.

### Share posts on Community

Set `community: true` in `slug.yml` and publish to GitHub Pages to share full articles in the Community feed and on your profile. Your blog remains the canonical source. Readers can [follow you or your topics on Community](apps/community/README.md#follow-authors-and-topics) to see articles and forum discussions together. When comments are enabled, readers on both sites can participate in the same GitHub discussion.

Install the Community host's GitHub App on your public personal repository. Sign in to Community as the owner, open **Profile → Manage blogs**, enter the repository name and choose **Connect blog**. For an existing connection, use **Sync now** after publishing or wait for the scheduled check.

Sharing is off by default. Enabling it publishes a public `community.json` index and compiled articles under `community/articles/`. Larger indexes also use `community/manifests/` at the Pages base path. The separate `comments.json` file controls creation of new Discussions. The build makes no requests to Community. To stop sharing, remove the setting or set `community: false` and republish. See the [Community guide](apps/community/README.md#connect-a-blog) for limits and removal.

#### Optional deployment notifications

For a connected blog, set the repository variable `SLUG_COMMUNITY_ORIGIN` under **Settings → Secrets and variables → Actions → Variables** to the trusted Community host’s HTTPS origin, for example `https://community.example.com`. Omit the trailing slash and path. Remove the variable to disable notifications.

The [Pages workflow below](#publish-an-existing-repository) and `slug init --pages` include **Notify Slug Community**. For an existing workflow, copy that step after `actions/deploy-pages` in the `github-pages` environment. Keep `id: deployment` on the Pages step. Only the deploy job needs [`id-token: write`](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

After a successful push or manual deployment from a branch, the runner requests a short-lived [GitHub OIDC token](https://docs.github.com/en/actions/reference/security/oidc) for the Community endpoint. It sends the token with an empty POST to request an earlier pull. Community still verifies the published site. A failed notification leaves the deployment successful and periodic checks continue.

### Publishing checks

For deployment, grant the build job `pages: read` and choose **GitHub Actions** under **Settings → Pages → Source**. Slug stops if branch publishing could overwrite the deployment. A build summary lists the site link, post count and comments status. A warning identifies unlisted root Markdown files such as `Example GFM.md`; move them into `posts/` or register them under `pages`.

## Optional local CLI

Publishing through GitHub Actions requires no local setup. To work locally, install the `@slug-md/cli` tarball with Node.js 24 or newer. For example, run `npm install -g /path/to/slug-md-cli-0.2.0.tgz`. Run these commands from your Markdown repository. You can keep it free of JavaScript dependencies and configuration files.

| Command | Result |
| --- | --- |
| `slug init` | Create a dated starter post and a new .gitignore if absent. Skip this step for an existing blog. |
| `slug init --pages` | Also create a Pages workflow for pushes to main. Existing posts and workflows are never overwritten. |
| `slug dev --drafts` | Watch Markdown, configuration and assets. Omit `--drafts` for published content only. |
| `slug check --routes` | Check content and print canonical URLs, tabs, Atom membership and comment eligibility. |
| `slug build` | Assemble and verify the entire site in `dist/`. No upload. |
| `slug preview --port 4173` | Serve the last successful build at its Pages prefix, including a draft build if it was last. |

Both CLI servers listen on `127.0.0.1` at port 3000 by default. Set `PORT` or pass `--port` to choose a different port. Development rebuilds and reloads the site at its initial Pages prefix. Restart `slug dev` to change that prefix.

Use `--drafts` with dev, check or build. A draft build goes into `dist-drafts/` or `<out-dir>-drafts/`. Keep both output directories and `.slug-build/` out of Git. Use a dedicated `--out-dir` because successful builds replace that directory. The CLI keeps only preview metadata in `.slug-build/` and runs the renderer in a private temporary directory.

For dev, check and build, `--base-url` overrides `SLUG_BASE_URL`, the site configuration, CNAME and inferred Pages URL. Slug recognizes GitHub HTTPS and SSH origin URLs. Set `GITHUB_REPOSITORY=owner/repo` to override detection. Without a GitHub repository or an explicit URL, the canonical site URL defaults to `http://localhost:4173`. Set the final URL before publishing to another host, for example `slug build --base-url https://example.com/blog --out-dir public`. A local build without a GitHub token uses a neutral profile. Git history supplies missing dates. For a new uncommitted post, supply both `published` and `modified`.

### Package the CLI from source

Run `pnpm install --frozen-lockfile` and `pnpm pack:cli` in the Slug workspace. The generated npm tarball is in `dist/`. Run `pnpm test:cli` to pack, install in a temporary directory and exercise all five commands against a separate temporary blog. To check an existing installation, run `node packages/cli/smoke.mjs /absolute/path/to/node_modules/.bin/slug`.

## Try the generator

Use Node.js 24 or newer with pnpm 12.26.0. Run these commands from the workspace root.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the URL printed by the development server. On a fresh checkout with no GitHub token, Slug uses the [starter site](apps/blog/fixtures/sample-content) and a [profile fixture](apps/blog/fixtures/sample-profile.json). To try your own content, point `SLUG_CONTENT_DIR` at its absolute path. Slug uses a neutral profile for custom content when neither `GITHUB_TOKEN` nor `SLUG_PROFILE_FIXTURE` is set.

Edit Markdown, front matter, `slug.yml` or assets to trigger a rebuild. The browser reloads after the new site passes verification. A failed build leaves the previous version available. Run `pnpm check` for fast validation or `pnpm check -- --routes` to inspect the published URLs without exporting the site.

Stop the development server, then build and preview the complete GitHub Pages site locally.

```sh
pnpm build
pnpm preview
```

`pnpm build`, `pnpm --filter blog build:pages` and `pnpm --filter blog build:site` all compile, render and verify the same static site. The default output is `apps/blog/dist/pages/`. It includes the homepage, archives, articles, configured pages, full-content Atom feed at `/feed.xml`, sitemap at `/sitemap.xml`, search index and assets. Publish the whole directory. Solid Router uses the `.txt` files alongside the HTML for client navigation.

`pnpm preview` serves the last successful workspace build at its configured Pages prefix. Use `pnpm preview --port 4173` to choose a port. The [Blog guide](apps/blog/README.md) covers base paths, navigation and browser checks.

Use a dedicated artifact directory if you set `SLUG_OUTPUT_DIR`. Each successful Pages build replaces that directory in full. The generator rejects symlink destinations, the content and app roots, and their ancestors. Inside either root, choose a new directory, an empty directory, or a previous Pages build. The verifier checks the HTML and the adjacent navigation payloads before replacing the previous site.

### Develop in parallel worktrees

In Codex, select the **Slug** local environment for a new worktree. Its [setup script](.codex/environments/environment.toml) installs locked dependencies. For a manual checkout, run `git worktree add -b my-task ../slug-task main` and then `pnpm --dir ../slug-task install --frozen-lockfile`. Both use the shared pnpm store. No local secrets or databases are copied.

Run these commands at the root of each checkout.

| Command | Purpose |
| --- | --- |
| `pnpm ports` | Show the ports assigned to this checkout. |
| `pnpm dev` | Start the standalone blog. |
| `pnpm dev:comments` | Start the optional [local comments Worker](apps/comments/README.md). |
| `pnpm dev:community` | Start the [community forum](apps/community/README.md) with local D1, sample discussions and a demo login. |
| `pnpm build && pnpm preview` | Build, verify and serve the Pages artifact. |
| `pnpm lint` | Run Oxlint with Solid 2 and JSX accessibility rules, then Stylelint for CSS. |
| `pnpm verify` | Run typechecking, lint and Vitest. |
| `pnpm test:dom` | Run the Solid component tests in jsdom with reactivity diagnostics. |
| `pnpm test:workers` | Build Community and Comments, then check their service binding locally without credentials. |
| `pnpm test:cli` | Pack and smoke test the standalone CLI in a clean npm installation. |
| `pnpm test:e2e:smoke` | Run the pull request smoke tests in Chromium across all three apps. |
| `pnpm test:e2e` | Install missing browsers in the shared Playwright cache, then test the blog, comments and community. |

Run builds and browser suites one at a time in each checkout. The Blog build and browser fixtures share a Vite output lock.

Shared package versions live in the [pnpm catalog](pnpm-workspace.yaml). Update `solid-js`, `@solidjs/web` and `@solidjs/diagnostics` together. The CLI packer reads installed versions so the published package works outside this workspace.

`pnpm typecheck` checks each app and its browser code separately. Comments and Community also check Worker code with Cloudflare types and Node compatibility, without browser globals. Community checks the Solid server renderer against its Worker entry signature in the app project. See [startup JavaScript budgets](BENCHMARKS.md#startup-javascript-budgets) for the production bundle checks.

The [Browsers workflow](.github/workflows/browsers.yml) runs the Playwright tests tagged `@smoke` on pull requests. Nightly and manual runs cover the full suites in Chromium, Firefox and WebKit. The [packaged CLI workflow](.github/workflows/cli.yml) runs on pull requests that change the renderer, CLI, shared contract or workspace dependencies.

Linked worktrees derive their ports from the checkout path. If a port is busy, set `SLUG_PORT_BASE` to the start of nine free consecutive ports in each shell for that worktree, for example `export SLUG_PORT_BASE=24000`. The main checkout keeps its usual defaults.

After integrating the change, stop the servers and save any ignored files you need. Remove a manual checkout from the main one with `git worktree remove ../slug-task`. The branch remains available.

## Start from the sample

Copy the contents of [sample-content](apps/blog/fixtures/sample-content) into your content repository. Keep [sample-profile.json](apps/blog/fixtures/sample-profile.json) in the generator. Its example activity and counts are for local previews. Your published profile comes from GitHub.

The starter uses **Home · Posts · Notes · Projects · About · Uses**. Its [slug.yml](apps/blog/fixtures/sample-content/slug.yml) controls the menu. Without `slug.yml`, Slug automatically discovers conventional root content (`posts/`, `notes/`, `projects/` or `projects.md`, `about.md`, and `uses.md`) in that order while keeping `README.md` unpublished by default.

| Source | Purpose |
| --- | --- |
| `posts/` | Longer articles shown under Posts and in Atom |
| `notes/` | Short entries with their own archive, excluded from Atom in this sample |
| `projects.md` | Selected work with context and a link to the complete repository list |
| `about.md`, `uses.md` | Author introduction and a secondary page reached from About |
| `assets/` | Local downloads and images |
| `README.md` | Repository instructions, unpublished by default |

For a smaller starter, keep Home, Posts and About. Remove unused entries from `sections`, `pages` and `nav`, replace the sample writing and update links before publishing.

## Curate a project portfolio

For one page, register `pages: [projects.md]` in `slug.yml` and add `/projects` to your menu. An ordered `projects` array works on any registered standalone page. The optional Markdown body appears above the rows. For example, with the sample posts installed, use this in `projects.md`.

```markdown
---
title: Projects
projects:
  - repo: octocat/Spoon-Knife
  - repo: octocat/octocat.github.io
    page: posts/markdown-showcase.md
    title: My website
    demo: https://octocat.github.io/
  - page: posts/reading-list.md
  - title: Workshop
    url: https://example.org/workshop
---

A few things I keep coming back to.
```

The heading links to the local `page`, external `url` or GitHub repository. Choose only one of `page` and `url`. Both can accompany `repo`, which then supplies a Source link and repository metadata. Use `demo` for a separate live preview. External destinations must use HTTPS. A URL-only entry needs a title. Entry `title` and `description` override the linked document's values, which take precedence over repository metadata.

Use Markdown source paths relative to the listing file or root-relative paths starting with `/` (such as `/posts/markdown-showcase.md`, which survive moving `projects.md` into `projects/index.md`). The `.md` extension on `page` is optional. You can also write shorthand string entries (`- octocat/Spoon-Knife`, `- https://github.com/octocat/Spoon-Knife`, or `- reader.md`), and `repo` accepts full `https://github.com/owner/name` URLs as well as `owner/name` or bare repository names. The generator resolves final slugs and deployment prefixes. Drafts, missing pages, repeated destinations and duplicate repositories fail validation. A bare repo name uses the GitHub profile owner. The build reuses public repository and pin data and looks up other public repositories in batches. Fixture builds use only the supplied data. If a lookup fails, a usable local or external link remains with a build warning. A repository-only entry must resolve. The complete repository directory and pinned showcase remain independent.

### Publish longer case studies

Remove `projects.md` from `pages` and declare a project section instead. Keep `/projects` in the menu.

```yaml
sections:
  projects:
    kind: projects
```

Write a file such as `projects/reader.md`.

```markdown
---
title: Weekend reader
order: 10
repo: octocat/Hello-World
demo: https://example.org/reader
---

The first prototype was a spreadsheet I could open on the train.
```

Slug generates `/projects/` and `/projects/reader`. Direct child Markdown files are undated pages, excluded from Atom and chronological archives. Add an optional `projects/index.md` for introductory Markdown. By default the index lists published children by ascending integer `order`, then unnumbered children, with filenames breaking ties. A `projects` array on the index replaces that selection and order. For example, `projects: [{page: reader.md}]` inherits the detail page's title, description, repository and demo. An explicit empty array lists nothing. Unlisted pages remain public. Use `draft: true` on individual pages to withhold them.

When moving an existing listing to the folder, update relative links (root-relative `page: /posts/...` paths need no change). Only one source can own the route. A project index cannot override its slug or be a draft while its children are published.

## Local blog settings

`pnpm dev`, `pnpm check` and `pnpm build` all read `.env.local` in the workspace root. Shell environment variables take precedence. Restart `pnpm dev` after editing `.env.local`. For a local comments Worker, use the following settings.

```dotenv
SLUG_COMMENTS_ORIGIN=http://localhost:8787
# Optional. Defaults to general.
SLUG_DISCUSSION_CATEGORY=blog-comments
```

Start the Worker separately with `pnpm dev:comments`. In a linked worktree, replace `8787` above with the comments port from `pnpm ports`. Its credentials belong in `apps/comments/worker/.dev.vars`. Pages builds require a public HTTPS comments origin. The Worker verifies the repository and its published Pages URL. Set `comments: false` in a post’s YAML front matter to omit its widget and thread link. The Pages build also leaves that post out of `comments.json`, preventing new thread creation through Slug. Existing mapped discussions remain accessible. See the [comments guide](apps/comments/README.md) for category setup and direct thread access. For fully local iframe testing, run `pnpm exec playwright test -c apps/comments/playwright.config.ts --ui` with the provided fixtures.

### Moving an existing blog to Slug

Rename the root configuration file to `slug.yml`, `slug.yaml` or `slug.json`. Remove `drafts` from site settings, even if it was set to `false`. Keep `draft: true` on individual posts and [enable previews explicitly](#previewing-drafts). For local builds, replace the old environment prefix with `SLUG_` for generator options such as `SLUG_CONTENT_DIR` and `SLUG_BASE_URL`.

Use GitHub's own variables for repository identity. GitHub Actions provides them automatically. For local development, the following example sets both the owner and repository name.

```dotenv
GITHUB_REPOSITORY=octo/journal
```

An explicit `GITHUB_REPOSITORY_OWNER` takes precedence over the owner in `GITHUB_REPOSITORY`. Use `GITHUB_SHA` to select the source revision for links. Keep `GITHUB_TOKEN` for authenticated profile reads. The composite action passes the URL input as `INPUT_BASE_URL` and the Pages result as `PAGES_BASE_URL`.

If you use comments, publish the new `comments.json` before updating the Worker. Keep the existing Worker hostname, GitHub App and D1 binding. The renamed cookies require a fresh sign-in, and the browser theme preference resets.

## Write and publish a blog

Keep the content checkout separate from the generator workspace. By default the generator reads Markdown files directly under `posts/` (either flat `posts/first-post.md` or page bundles `posts/first-post/index.md` with co-located images/files) and referenced local assets under `assets/`. Both `posts/first-post.md` and `posts/first-post/index.md` get the permalink `/posts/first-post`. Editing its title preserves that URL. The display title comes from nonblank frontmatter `title`, the first nonempty top-level Markdown H1, or the filename with any leading date removed and hyphens and underscores replaced by spaces.

Use optional frontmatter `slug: "猫 100%"` to override the filename for the permalink. Supply a single decoded segment. Slug preserves case, dates, spaces and punctuation, normalizes Unicode to NFC and encodes links once. A literal `%41` and `A` are different slugs. Duplicate routes and case collisions fail the build. Local Markdown links can still point to the source file.

To rename a file without moving its thread, set `slug` to the previous filename stem. Changing the public path changes the thread key. An alias redirects readers but does not migrate comments.

```markdown
---
title: First post
published: 2026-12-01
modified: 2026-12-02
tags: [notes]
---

Here is what I learned this week.
```

### Previewing drafts

Set `draft: true` on each unfinished page or post. Slug excludes drafts from public builds. The field takes a boolean. A blank value, `Draft` or `drafts` stops the build so a typo cannot silently publish the page.

- Run `pnpm check -- --drafts` to validate drafts or `SLUG_DRAFTS=true pnpm dev` to read them locally.
- Run `pnpm --filter blog build:pages --drafts` and then `pnpm preview` for a static preview. Slug appends `-drafts` to the output directory, giving `dist/pages-drafts` by default or `<SLUG_OUTPUT_DIR>-drafts` with a custom path.
- In the GitHub Action, pair `drafts: true` with `upload: false`. With uploads enabled, the Action rejects the request before building. Remove any `drafts` key from site settings, including inline Action config.

Keep the preview directory private. Its pages, feeds and search index can contain drafts. Drafts have no comment widget or comment permissions. Anyone with access to the content repository can still read the source.

### Other front matter and site settings

Set `toc: false` in front matter to keep the profile sidebar instead of the table of contents, `lang` to override a post's BCP 47 language tag, or `aliases: [/old-path]` (or a single string `aliases: /old-path`, likewise `tags: notes`) to emit static HTML redirect pages. `date` is accepted as an alias for `published`, `updated` is accepted as an alias for `modified`, and most unknown front matter keys emit build warnings with typo suggestions. Dates omitted from front matter come from the file's Git history; for an uncommitted post, supply both dates. By default, the build reads the author's UTC timezone offset from Git history (falling back to `UTC`), and `SLUG_TIMEZONE` / `timezone` accepts either a fixed offset (`+08:00`) or an IANA zone (`America/New_York`). You can also store site settings (`title`, `lang`, `timezone`, `license`, `comments`, `baseUrl`) in an optional root `slug.yml`, `slug.yaml` or `slug.json` in the content repository, backed by [slug.schema.json](slug.schema.json) (`$schema` in JSON or `# yaml-language-server: $schema=...` in YAML) for editor autocomplete and validation. Under `comments:`, you can configure `{ enabled, origin, category, inputPosition, defaultCommentOrder }` (`inputPosition`: `top` or `bottom`; `defaultCommentOrder`: `oldest` or `newest`).

### Introduce a collection

Add an optional `index.md` to `posts/`, another chronological folder such as `notes/`, or a project section. The title and Markdown body appear above the list. For example, [posts/index.md](apps/blog/fixtures/sample-content/posts/index.md) can contain the following.

```markdown
---
title: Essays
---

Experiments with small tools and publishing on the web.
```

The index owns the section URL, such as `/posts/`. Link to it with `[Essays](posts/index.md)` from a root page. Relative links in the introduction start from its folder. The title supplies the default tab label unless `nav` provides one. To keep a built-in heading like **Posts** translatable, write the introduction without a `title` or H1 and leave the section title and tab label unset.

Indexes need no dates and stay out of counts, feeds, homepage activity and comments. Omit `index.md` to keep the automatic list. Avoid a slug override or a draft index with published children.

### Browse and search

Home starts with up to 25 events, including translations. Choose **Show more activity** to append older events. Posts and notes group translations under one entry and offer **Previous**, **Next** and numbered links when space permits. Readers without JavaScript can follow the archive links to reach every published entry.

Use **Search this site** in the navigation bar or press **⌘K** on Mac or **Ctrl+K** on Windows and Linux. The dialog searches articles, notes, docs, standalone pages and projects by relevance. Use the arrow keys to move between results, Enter to open one and Escape to close the dialog. Links to external projects lead to the entry on the local project list.

Slug builds one [Pagefind](https://pagefind.app/) index alongside the static site. It requires no hosted search service or configuration. Keep the generated `__slug_search/` directory in the Pages artifact. Slug uses a content hash in the URL for `pagefind-entry.json` so browsers can reuse the cached file across pages and tabs. The host's cache headers determine how long the file stays fresh.

If a deployment removes an index file that an open page still needs, a 404 triggers one automatic refresh of `pagefind-entry.json`. Slug repeats the search with the current query, filters and sort order. If the file is still missing, readers can choose **Retry**.

Global search and full-text searches in posts, notes and docs put phrases first by default. For example, `longest piece` favors those words together and still finds pages where they appear separately. Use double quotes (`"longest piece"`) to require the words together. Pagefind can match related forms such as `piece` and `pieces`.

Global search and docs group matching sections under each page title. The strongest match comes first. Choose a section to open its passage, or press Enter in the search box to open the best match on the first page. Counts and **Show more** refer to pages. Post and note listings show a single best excerpt per article.

Slug links to the highlighted words using [Text Fragments](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment/Text_fragments). Links can include nearby words to distinguish repeated matches. If the browser cannot locate the text, it opens the matching heading when available or the page itself.

Search and filter an individual collection from its own page.

- **Projects** start in the order you chose. Search titles, descriptions, repository names, topics and languages. Filter by type, primary language or repository topic, or sort by name, last repository update or stars. A project with a local write-up and GitHub source appears under both Pages and Repositories. Projects without repository data come last when sorting by update or stars.
- **Posts and notes** show the newest articles first when browsing or filtering by tag or publication year in the site's timezone. Enter a query to search the full text, title, summary, author, tags and slug. Matches in the body appear as highlighted excerpts. Searches default to **Best match**. If you sort by publication date, last update or title, that choice persists as you edit the query. Select **Best match** to restore automatic sorting.

Choose a tag from **Tags** or click one on an entry. The list highlights the selected tag wherever it appears. Choosing another tag replaces it. Click the selected tag again or choose **All** to remove the tag filter while keeping your search and other filters. On projects, tags come from GitHub repository topics.

Each filter menu shows how many results you would get by choosing an option. The count keeps the current query and selections in other menus. **All** counts each matching entry once, including entries beyond the first page of results. Options with no matches stay visible but are disabled unless already selected. You can always choose **All** to clear that filter.

**Clear filters** resets the entire search and restores the original order. Opening global search loads the Pagefind engine. Focusing the search box in posts, notes or docs also preloads the filter indexes for menu counts. Results and excerpts load only after a query or docs folder selection. Project search and browsing article lists by tag, year or sort order work locally.

### Publish a documentation tree

For a new site, copy the [Docs starter](apps/blog/fixtures/docs-content) into your content repository. It includes a guide, a reference section, and a generated folder listing. To try it from the Slug workspace root, run these commands.

```sh
export SLUG_CONTENT_DIR="$PWD/apps/blog/fixtures/docs-content"
pnpm check -- --routes
pnpm dev
```

For an existing site, add a tree to the `sections` mapping in `slug.yml`. If you set `nav` explicitly, add `/docs` where you want its tab. Adding a nested tab such as `/docs/reference` highlights that tab when readers visit its descendants.

```yaml
sections:
  docs:
    kind: tree
    title: Documentation
```

```text
docs/
  index.md
  guides/
    index.md
    tools/
      setup.md
      testing.md
```

This publishes Markdown at every depth in `docs/`, including README files. Slug skips hidden files, hidden directories and symlinks. Tree documents need no dates and stay out of Home activity, Atom and comments.

- Each folder lists its immediate children. An optional `index.md` supplies a title and introduction. Here Slug generates `/docs/guides/tools/` automatically. Adding `tools/index.md` keeps that URL. Avoid a competing `tools.md` or an `index` slug.
- Link to `[Setup](tools/setup.md)` from `guides/index.md`. A leaf's `slug` changes only the final segment. Referenced assets can live alongside the Markdown or under the repository's `assets/` folder.
- Give a document an integer `order` in frontmatter. Set a folder's order in its `index.md`. Lower numbers come first, followed by unnumbered siblings. Source names break ties. Previous and next follow the sidebar depth first and skip generated landing pages.
- **A draft introduction leaves its children public.** Slug warns and generates the folder listing without that introduction. Mark each unfinished document with `draft: true`. Folders containing only drafts disappear.

#### Search and publishing checks

Typing a query searches titles, paths and full text within the current documentation tree. Use **Folder** to browse a top-level folder and its descendants or narrow the results. Each folder count includes its landing page and nested pages that match your query. A page with several matching sections counts once. Sections appear under each page title in order of relevance. Select a section to jump to its passage, or press Enter in the search box to open the first match.

The browser prepares Pagefind when you focus the search box or select a folder. It fetches the index chunks needed for the search and loads excerpts for ten pages at a time. Readers without JavaScript can still use the folder listings, sidebar, breadcrumbs and previous/next links.

Run `pnpm check -- --routes` before moving a folder. It prints the source or generated folder, canonical URL, active tab, Atom inclusion and comment status for each published route. Update source links and add aliases for old URLs when moving pages. A link from a tree document to a missing or unpublished Markdown file fails the build. The optional `modified` or `updated` field sets that page's sitemap modification date. Leave it out when unknown.

### Additional archives, standalone pages and navigation

Use `slug.yml` in the content repository to publish extra folders and selected root Markdown files. For example, a site with `blog/launch.md`, `notes/idea.md` and `uses.md` can use these settings.

```yaml
sections:
  blog:
    kind: posts
    title: Writing
  notes:
    kind: posts
    feed: false
pages:
  - uses.md
nav:
  - /
  - /blog
  - /notes
  - path: /uses
    label: Tools
    icon: tools
```

- Each section names an existing top-level folder. `kind` defaults to `posts` when omitted (so `notes: { feed: false }` or `projects: projects` works as shorthand). Post and project sections support direct Markdown children and page bundles (`<slug>/index.md` with co-located assets). Use `kind: tree` for deeper Markdown folders.
- Each archive lists its own published entries, most recent first. Home combines all chronological sections. Atom does too unless you set `feed: false` on a section. The existing `posts/` directory remains optional unless explicitly declared. When `sections` is omitted from `slug.yml`, Slug also auto-discovers `notes/` and `projects/` if present. Extra sections with neither published entries nor an introduction have no archive route.
- List root filenames under `pages` (with or without `.md`, such as `uses.md` or `uses`). When `pages` is omitted, Slug auto-discovers conventional root pages (`projects.md`, `about.md`, `uses.md`) if present. A standalone page gets `/uses` and needs no dates. It stays out of archives and Atom. To publish the repository README, add `README.md` to `pages`. Set `slug: readme` in its frontmatter for a lowercase URL. The GitHub profile README on Home comes from the author’s profile repository. Reserve `index.md` for directory indexes.
- Omit `nav` or set `nav: auto` to include Home, active sections, and standalone root pages automatically (optionally sorted by integer `order` frontmatter on section `index.md` or root pages), or supply an array to set the complete tab order. Use decoded site paths without the deployment prefix or a trailing slash, except for `/`. A label changes only the tab text. Set `icon` to an [Octicon](https://primer.style/octicons/) name such as `tools` or `arrow-right`. Home defaults to `book` and other tabs to `log`. Unknown icon names fail the build. Duplicate or unpublished targets fail the build. Removing a tab leaves its URL public.
- Link to source files in Markdown. For example, `[Tools](../uses.md)` in `blog/launch.md` follows the page's final slug and the Pages base path. Use `draft: true` to exclude a document from public builds.
- Comments are currently limited to `/posts/{stem}`. Rename the tab with `{path: /posts, label: Blog}` to preserve existing URLs and threads. Moving a post into another section changes its URL. An alias can redirect links but cannot move a thread.

## Publish an existing repository

In the content repository, open **Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**, and add `.github/workflows/pages.yml` calling the [composite action](action.yml).

```yaml
name: Deploy blog to GitHub Pages

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions: {}

concurrency:
  group: pages
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pages: read
    steps:
      - uses: actions/checkout@v6
        with:
          fetch-depth: 0
          persist-credentials: false

      - uses: slug-md/slug@v0.2.0
        # Optional inputs (or configure in slug.yml):
        # with:
        #   lang: zh-CN
        #   comments-origin: https://comments.example.com
        #   discussion-category: blog-comments

  deploy:
    needs: build
    runs-on: ubuntu-latest
    permissions:
      pages: write
      id-token: write
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - id: deployment
        uses: actions/deploy-pages@v5

      - name: Notify Slug Community
        if: >-
          success() && steps.deployment.outcome == 'success' &&
          vars.SLUG_COMMUNITY_ORIGIN != '' && github.ref_type == 'branch' &&
          (github.event_name == 'push' || github.event_name == 'workflow_dispatch')
        continue-on-error: true
        timeout-minutes: 1
        env:
          SLUG_COMMUNITY_ORIGIN: ${{ vars.SLUG_COMMUNITY_ORIGIN }}
        run: |
          node --input-type=module <<'NODE'
          try {
            const {SLUG_COMMUNITY_ORIGIN: origin, ACTIONS_ID_TOKEN_REQUEST_URL, ACTIONS_ID_TOKEN_REQUEST_TOKEN} = process.env
            const site = new URL(origin)
            if (site.protocol !== 'https:' || site.origin !== origin) throw new Error()
            const endpoint = origin + '/api/deployments'
            const issuer = new URL(ACTIONS_ID_TOKEN_REQUEST_URL)
            if (issuer.protocol !== 'https:' || !ACTIONS_ID_TOKEN_REQUEST_TOKEN) throw new Error()
            issuer.searchParams.set('audience', endpoint)
            const options = {redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(8000)}
            const response = await fetch(issuer, {
              ...options, headers: {Authorization: 'Bearer ' + ACTIONS_ID_TOKEN_REQUEST_TOKEN},
            })
            if (!response.ok) throw new Error()
            const {value} = await response.json()
            if (typeof value !== 'string' || !value) throw new Error()
            const result = await fetch(endpoint, {
              ...options, method: 'POST', headers: {Authorization: 'Bearer ' + value},
            })
            if (!result.ok) throw new Error()
          } catch {
            console.warn('::warning::Community notification failed. The published blog will be checked on schedule.')
          }
          NODE
```

When `upload` is enabled (the default), the action resolves the site's base URL from `actions/configure-pages`—covering `<owner>.github.io`, project paths, and custom domains automatically—and stages the verified output via `actions/upload-pages-artifact`. Pass `upload: false` (and optionally `drafts: true`, or `comments-origin: false` to suppress comments configured in `slug.yml`) in pull request workflows to validate content and artifact invariants without deploying. Creative Commons and OSI licenses are detected automatically from GitHub or a root `LICENSE` file, and custom domains in a root `CNAME` file are picked up during local and dry-run builds. For a local build, see the [optional CLI](#optional-local-cli). The [shared settings resolver](apps/blog/scripts/build-config.ts) and [Action inputs](action.yml) describe environment overrides.

## How Slug fits together

All three apps use Solid 2 and Vite. Blog and Community use Solid Router. The [shared contract](packages/contract) defines article identity and how the comment widget communicates with its host.

- **[Blog](apps/blog/README.md)** generates a standalone site for GitHub Pages. Readers can follow links and read complete articles with JavaScript disabled. You can publish without running either Worker.
- **[Comments](apps/comments/README.md)** is an optional Cloudflare Worker and widget for GitHub Discussions. Readers can post Markdown comments and replies or react from an article. If a browser blocks the iframe session, the same login works on the hosted thread.
- **[Community](apps/community/README.md)** renders the feed, topics and discussions on a Cloudflare Worker. Readers can browse without JavaScript, sign in with GitHub, edit their profiles, write Markdown posts and replies, upvote discussions and top-level comments, and react with emoji. A blog is optional.

[Connect a blog](apps/community/README.md#connect-a-blog) to share full articles on the Community feed and your profile. Community imports changes from GitHub using D1, R2 and Queues. Articles use the original GitHub Discussions for comments, votes and reactions. Readers can follow authors and topics to build a private chronological feed and [organize bookmarks in private reading lists](apps/community/README.md#bookmarks-and-reading-lists).

See [AGENTS.md](AGENTS.md) for contributor guidance and checks.
