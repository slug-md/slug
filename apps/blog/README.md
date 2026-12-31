# Slug blog generator

Slug turns a Markdown repository into a static site for GitHub Pages. The workspace, standalone CLI and GitHub Action all use the same Solid 2 renderer and Vite build. Solid Router enhances navigation in the browser. The published site works without Comments, Community or a server running JavaScript.

See the [publishing guide](../../README.md) for content, site settings and the Pages workflow. To work directly in a Markdown repository, see the [standalone CLI](../../README.md#optional-local-cli).

## Build and preview the sample

Use Node.js 24 or newer and pnpm 12.26.0. From the workspace root, run `pnpm install --frozen-lockfile` once. On a fresh checkout, these commands build the [sample content](fixtures/sample-content) with the bundled profile and comments disabled.

```sh
GITHUB_TOKEN='' SLUG_PROFILE_FIXTURE="$PWD/apps/blog/fixtures/sample-profile.json" \
  SLUG_COMMENTS=false SLUG_BASE_PATH=/ pnpm build
pnpm preview
```

Open the printed URL and try `/`, `/posts/` and `/feed.xml`. The main checkout uses `http://127.0.0.1:3000/` by default. The preview server follows GitHub Pages conventions for directory redirects, extensionless article URLs and custom 404 pages. Use `pnpm preview --port 4173` for another port. Stop the server with Ctrl+C.

`pnpm build` runs the complete export. The Blog package scripts `build:pages` and `build:site` do the same. Slug compiles the publication, indexes it with Pagefind, renders the HTML and assembles the site. It verifies the new output before replacing `apps/blog/dist/pages/`. Publish that whole directory, including `.nojekyll`, the feed, sitemap, assets, search index and navigation files.

## Work on your own site

- Set `SLUG_CONTENT_DIR` to the absolute path of your Markdown repository. Use `pnpm check -- --routes` to inspect canonical URLs, navigation tabs, feed membership and comment eligibility before exporting.
- Run `pnpm dev` to watch content and source edits. Slug serves a separate development build and reloads the browser after each successful rebuild. The workspace mounts the site at `/` by default. Use `SLUG_BASE_PATH=/journal pnpm dev` to test a project prefix. Restart after changing the prefix or `.env.local`.
- Set `SLUG_BASE_URL` to your public site URL, including any project prefix, when overriding the inferred GitHub Pages URL. After a build, `pnpm preview` reads the saved output path and prefix. To serve a different export, set both `SLUG_OUTPUT_DIR` to its absolute path and `SLUG_BASE_PATH` to its URL-encoded prefix.
- To include drafts in a private preview, run `pnpm --filter blog build:pages --drafts` and then `pnpm preview`. The default draft output is `apps/blog/dist/pages-drafts/`. Keep drafts out of public deployments.

## Navigation

Each URL has readable HTML, and a separate `.txt` file contains JSON for client navigation. The initial page uses the HTML already in the document. One shared stylesheet loads before first paint. The router keeps the current content and theme artwork in place until the destination is ready, moves focus to the new main region, and restores scroll on Back and Forward. A failed navigation request or a version mismatch falls back to the complete HTML URL.

## Archive pagination

Slug starts with 25 events on Home and 25 rows on each posts index. Change `PAGE_SIZE` in `src/lib/pagination.ts` to tune this limit. A translated post occupies one row on Posts. Home counts the original publication and every translation as separate events. Smaller archives have no pagination controls.

Page one stays at the existing URL. Later pages use `/__slug_pages/home/2` or `/__slug_pages/section/posts/2` under the site's base path. Slug reserves this directory. Each page has static HTML, a canonical URL, a distinct title and a router payload. Without JavaScript, links in both archives lead to the list heading on the next or previous page. The assembler checks each continuation, both directions of navigation, the filter files and coverage of all published articles before replacing the previous build.

- On Home, **Show more activity** appends another batch in place. Back from an article restores the expanded timeline and scroll position. A reload starts at the batch in the URL. The calendar includes the publication's year range and rolling activity counts. Date and year filters load only the relevant years. Showing more within a filter reuses those entries.
- Posts and other post collections have **Previous** and **Next** links, with numbered shortcuts when the column is wide enough. Tag and year counts cover the collection. Searching, filtering or changing the sort order loads the section's grouped metadata from `all.json` on demand. This download grows with the section and contains no article bodies. Pagefind still provides full-text matches, excerpts and the Show more control. Filtered browsing uses local pages, and clearing the filters restores the original page.
- Ordinary page changes retain the current document and theme while the next payload loads. A mismatched archive data file leaves the existing entries visible and offers a retry.

## Prefetch policy

The static renderer measures each generated route file in UTF-8 bytes. Home and post indexes carry size hints for eligible articles. Home can also warm the first populated posts tab. Where the next archive page fits, the blog reserves a request for the Next link or Show more activity button and waits for it to enter the viewport. Appending events shares the current view's prefetch budget. No extra manifest request is needed.

- A touch-capable device starts one low-priority request when the first set of visible links is known. Other links wait for 80 ms of stable visibility. A title must be at least halfway in view. Scrolling, searching or changing the archive filter shares the same budget until the next navigation.
- Automatic prefetching allows up to three new requests and 48 KiB of uncompressed JSON per view. A route larger than 32 KiB is excluded. Compression and headers vary by host.
- Direct interest works independently of that budget, including on larger pages. Mouse hover and keyboard focus wait 80 ms. A touch press waits 35 ms to let swipes cancel. A tap or click proceeds immediately and can share an in-flight request.
- Hidden documents, offline browsers and connections reporting Save-Data, 2G or slow 2G skip speculation. Browsers without connection hints use the normal budget. The cache holds up to twelve pages per tab. Failed guesses leave the current view intact and can be retried on demand.

## Browser checks

Run `pnpm exec playwright test` from the workspace root to exercise Blog in Chromium, Firefox and WebKit. The suite checks animation frames during delayed navigation on touch and desktop, request limits, data-saving preferences, competing clicks, failure recovery and scroll restoration. Run builds and browser suites sequentially because the fixtures share the Blog build lock.

## Benchmark navigation

Build the sample first with `pnpm build`. Both benchmarks serve `apps/blog/dist/pages/` locally, use fresh Chromium contexts and stub external images. They expect the sample routes at `/` unless you set `SLUG_BASE_PATH` to a matching prefix. See the [migration results](../../BENCHMARKS.md).

```sh
pnpm --silent --filter blog bench:solid > blog-benchmark.json
RATES=1 ROUTE_DELAY_MS=100 pnpm --silent --filter blog bench:solid > blog-delayed.json
RATES=1 ROUTE_DELAY_MS=100 INTENT_MS=250 pnpm --silent --filter blog bench:solid > blog-hover.json
```

The desktop benchmark measures response sizes, main-thread work, heap usage after garbage collection and listing → article → Back timings. It discards one warmup per scenario and defaults to seven measured rounds with normal and 4× throttled CPU. Set `ROUNDS` and `RATES` to change them. The delay and hover runs focus on the listing. They delay only route payloads and exclude hover time from click latency.

### Compare touch prefetching

```sh
ROUNDS=9 ROUTE_DELAY_MS=100 pnpm --silent --filter blog bench:prefetch > touch.json
```

The six scenarios cover a first visible article, a scrolled article, a very early tap, a 70 ms press shortly after scrolling, Home → Posts and a desktop click without hover. Phone tests use Chromium touch input at 390 × 844. The desktop uses 1280 × 900. Each renderer gets one discarded warmup, then goes first in rotation. Set `ROUTE_DELAY_MS=0` for local latency.

`inputMs` starts at pointer down for touch or at click for desktop. `clickMs` always starts at click. Both end at the first animation frame where the destination URL and a visible heading or listing agree. `startupBytes` counts local responses before scrolling, `beforeBytes` includes responses received before input and `totalBytes` includes late requests through the destination settling. Sizes use gzip level 6 for text and exclude external assets and HTTP headers. The extra delay applies equally to all route files, including prefetches. It simulates a cache miss on a route without throttling the full page.

### Compare with an earlier build

Save the entire earlier sample export outside `apps/blog/dist/pages/` before rebuilding. Use the same content, public URL, language and profile for each build. Both benchmarks accept optional absolute paths to a previous Vinext export (`VINEXT_BASELINE_DIR`) or an earlier Solid export (`SOLID_BASELINE_DIR`). Set either or both to include those builds in the same run.

```sh
VINEXT_BASELINE_DIR="$PWD/baselines/vinext" SOLID_BASELINE_DIR="$PWD/baselines/solid" \
  pnpm --silent --filter blog bench:prefetch > touch-comparison.json
```
