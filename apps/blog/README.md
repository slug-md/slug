# Slug blog generator

Run `pnpm dev` from the workspace root to preview Markdown posts. Run `pnpm --filter blog build:pages` to build and verify the static site in `apps/blog/dist/pages/`.

Use `pnpm --filter blog start` to preview the assembled site, including its downloads and client navigation. The `build:site` and `build:pages` scripts produce the same artifact.

See the [publishing guide](../../README.md) for GitHub repository settings, site configuration and the Pages action.

## Solid routing prototype

The optional Solid 2 build uses Vite, Solid Router and the same publication compiler, Pagefind index, Pages assembler and artifact checks as Vinext. Vinext remains the default for development, the CLI and the Pages action. Run these commands from the workspace root for the bundled sample.

```sh
pnpm --filter blog build:solid
SLUG_OUTPUT_DIR="$PWD/apps/blog/dist/solid" SLUG_BASE_PATH=/ pnpm preview
```

The preview serves the complete static artifact. For a custom site, set the same content, profile, base URL and language environment variables for both builds and pass its encoded project prefix as `SLUG_BASE_PATH` to preview. The prototype writes to `apps/blog/dist/solid` or `solid-drafts` with `--drafts`.

Each URL has readable HTML, and a separate `.txt` file contains JSON for client navigation. The initial page uses the HTML already in the document. One shared stylesheet loads before first paint. The router keeps the current content and theme artwork in place until the destination is ready, moves focus to the new main region, and restores scroll on Back and Forward. A failed navigation request or a version mismatch falls back to the complete HTML URL.

### Solid archive pagination

The Solid build starts with 25 events on Home and 25 rows on each posts index. Change `PAGE_SIZE` in `src/lib/pagination.ts` to tune this limit. A translated post occupies one row on Posts. Home counts the original publication and every translation as separate events. Smaller archives have no pagination controls.

Page one stays at the existing URL. Later pages use `/__slug_pages/home/2` or `/__slug_pages/section/posts/2` under the site's base path. The Solid build reserves this directory. Each page has static HTML, a canonical URL, a distinct title and a router payload. Without JavaScript, links in both archives lead to the list heading on the next or previous page. The assembler checks each continuation, both directions of navigation, the filter files and coverage of all published articles before replacing the previous build.

- On Home, **Show more activity** appends another batch in place. Back from an article restores the expanded timeline and scroll position. A reload starts at the batch in the URL. The calendar includes the publication's year range and rolling activity counts. Date and year filters load only the relevant years. Showing more within a filter reuses those entries.
- Posts and other post collections have **Previous** and **Next** links, with numbered shortcuts when the column is wide enough. Tag and year counts cover the collection. Searching, filtering or changing the sort order loads the section's grouped metadata from `all.json` on demand. This download grows with the section and contains no article bodies. Pagefind still provides full-text matches, excerpts and the Show more control. Filtered browsing uses local pages, and clearing the filters restores the original page.
- Ordinary page changes retain the current document and theme while the next payload loads. A mismatched archive data file leaves the existing entries visible and offers a retry.

### Solid prefetch policy

The static renderer measures each generated route file in UTF-8 bytes. Home and post indexes carry size hints for eligible articles. Home can also warm the first populated posts tab. Where the next archive page fits, the blog reserves a request for the Next link or Show more activity button and waits for it to enter the viewport. Appending events shares the current view's prefetch budget. No extra manifest request is needed.

- A touch-capable device starts one low-priority request when the first set of visible links is known. Other links wait for 80 ms of stable visibility. A title must be at least halfway in view. Scrolling, searching or changing the archive filter shares the same budget until the next navigation.
- Automatic prefetching allows up to three new requests and 48 KiB of uncompressed JSON per view. A route larger than 32 KiB is excluded. Compression and headers vary by host.
- Direct interest works independently of that budget, including on larger pages. Mouse hover and keyboard focus wait 80 ms. A touch press waits 35 ms to let swipes cancel. A tap or click proceeds immediately and can share an in-flight request.
- Hidden documents, offline browsers and connections reporting Save-Data, 2G or slow 2G skip speculation. Browsers without connection hints use the normal budget. The cache holds up to twelve pages per tab. Failed guesses leave the current view intact and can be retried on demand.

Run both browser suites in sequence since they share local test ports. The Solid run also checks touch and desktop animation frames during delayed navigation, request limits, data-saving preferences, competing clicks, failure recovery and scroll restoration.

```sh
pnpm exec playwright test
SLUG_TEST_RENDERER=solid pnpm exec playwright test
```

### Compare the two builds

Build the same sample in both renderers before running the benchmark. The script starts and closes two local Pages-like servers. Each sample uses a fresh Chromium context, stubs external images and measures gzip body sizes, main-thread work, collected heap and listing → article → Back timings. One warmup is excluded per scenario. The first command below rebuilds the Vinext sample in its usual output directory.

```sh
pnpm --filter blog build:pages
pnpm --filter blog build:solid
pnpm --filter blog bench:solid > blog-benchmark.json
RATES=1 ROUTE_DELAY_MS=100 pnpm --filter blog bench:solid > blog-delayed.json
RATES=1 ROUTE_DELAY_MS=100 INTENT_MS=250 pnpm --filter blog bench:solid > blog-hover.json
```

The default is seven measured rounds with normal and 4× throttled CPU. Set `ROUNDS` and `RATES` to change them. The delay and hover runs focus on the listing. They delay only route payloads, with any hover time excluded from click latency. The benchmark uses the sample’s routes and expects a root deployment unless `SLUG_BASE_PATH` is set.

### Compare touch prefetching

Build both renderers as above. To include an earlier Solid renderer, save its entire static output in a separate directory **before** rebuilding. Pass its absolute path in `SOLID_BASELINE_DIR`. Without this variable the benchmark compares Vinext and the current Solid build.

```sh
ROUNDS=9 ROUTE_DELAY_MS=100 pnpm --filter blog bench:prefetch > touch.json
SOLID_BASELINE_DIR="$PWD/apps/blog/dist/baseline" ROUNDS=9 ROUTE_DELAY_MS=100 pnpm --filter blog bench:prefetch > touch-three.json
```

The six scenarios cover a first visible article, a scrolled article, a very early tap, a 70 ms press shortly after scrolling, Home → Posts and a desktop click without hover. Phone tests use Chromium touch input at 390 × 844. The desktop uses 1280 × 900. Each renderer gets one discarded warmup, then goes first in rotation. Set `ROUTE_DELAY_MS=0` for local latency.

`inputMs` starts at pointer down for touch or at click for desktop. `clickMs` always starts at click. Both end at the first animation frame where the destination URL and a visible heading or listing agree. `startupBytes` counts local responses before scrolling, `beforeBytes` includes responses received before input and `totalBytes` includes late requests through the destination settling. Sizes use gzip level 6 for text and exclude external assets and HTTP headers. The extra delay applies equally to all route files, including prefetches. It simulates a cache miss on a route without throttling the full page.
