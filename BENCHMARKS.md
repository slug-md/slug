# Solid 2 migration benchmarks

The baseline is `041c035` on `solid`. Blog had a default Vinext export and an optional Solid prototype. Community served Vinext pages from its Worker. Comments already used Solid, so it is covered by regression tests and the Worker integration check.

## Build and memory

| Application | Build             | Wall time |  Peak RSS |
| ----------- | ----------------- | --------: | --------: |
| Blog        | Vinext Pages      |    9.16 s |   752 MiB |
| Blog        | Solid Pages       |    3.33 s |   593 MiB |
| Community   | Vinext production |    6.15 s | 1,488 MiB |
| Community   | Solid production  |    2.53 s |   905 MiB |

These are individual local builds with dependencies installed. Blog includes compilation, diagrams, Pagefind, rendering and artifact verification. Community includes the Vite client and Worker bundles. Peak RSS records the Linux high-water mark of the largest child process. Other concurrent processes can add to memory usage. The builds used four virtual CPUs, 16 GiB RAM, Node 24.22.3 and pnpm 12.26.0. Treat small differences as noise.

The original prototype built in 4.19 s at 622 MiB peak RSS using its build script directly. The comparison above uses pnpm for both default renderers. After restoring the 404 page’s `noindex` metadata, a repeat Solid Blog build took 3.14 s at 602 MiB. The browser benchmark uses the first export and does not request the error page.

## Blog in Chromium

The six-post sample uses the bundled profile, a root mount and comments disabled. The Solid export kept all 15 HTML paths and 13 sitemap URLs. The feed matched the baseline byte for byte. The homepage modification time in the sitemap changed with the Git revision.

| Page            | Vinext bytes | Prototype bytes | Solid bytes | Vinext heap | Prototype heap | Solid heap |
| --------------- | -----------: | --------------: | ----------: | ----------: | -------------: | ---------: |
| Home            |      374,177 |         151,325 |     151,589 |    4.67 MiB |       2.34 MiB |   2.36 MiB |
| Posts           |      379,048 |         151,706 |     151,772 |    4.21 MiB |       2.01 MiB |   2.01 MiB |
| Welcome article |      357,280 |         138,984 |     138,983 |    3.94 MiB |       1.63 MiB |   1.63 MiB |

Startup JavaScript was 260,158 bytes with Vinext, 85,993 with the prototype and 85,968 with the final renderer. The Posts page transferred about 60% fewer bytes and used about half the JavaScript heap of Vinext. The final export stayed within 0.2% of the prototype’s startup bytes on all three routes.

### Posts to Welcome

| Condition          | Renderer  | First open |    Back | Repeat open |
| ------------------ | --------- | ---------: | ------: | ----------: |
| Normal CPU         | Vinext    |    16.3 ms | 13.4 ms |     11.8 ms |
|                    | Prototype |    10.0 ms | 11.5 ms |     14.5 ms |
|                    | Solid     |     8.2 ms | 13.9 ms |     15.1 ms |
| 4× CPU slowdown    | Vinext    |    74.4 ms | 56.9 ms |     54.3 ms |
|                    | Prototype |    39.7 ms | 46.0 ms |     19.6 ms |
|                    | Solid     |    42.7 ms | 41.9 ms |     20.5 ms |
| 100 ms route delay | Vinext    |    15.9 ms | 13.5 ms |     11.5 ms |
|                    | Prototype |    15.1 ms | 15.5 ms |     12.9 ms |
|                    | Solid     |     8.0 ms | 12.9 ms |     15.0 ms |

Only route data requests received the artificial delay, including prefetches. The listing had time to prefetch before the click. Solid transferred zero additional bytes at the median during the navigation sequence in each condition. At normal CPU speed Vinext was 0.5 ms faster on Back and 3.3 ms faster on a repeat open. Small differences within one frame are sensitive to click timing. The normal and throttled runs both favored Solid for the first open.

## Community in Chromium

The local Worker served a fresh D1 database seeded with the demo posts and browser fixtures. A signed-out reader opened the first demo discussion from the feed.

| Renderer | Feed bytes | Feed JavaScript | Feed heap | Open discussion | Additional bytes |
| -------- | ---------: | --------------: | --------: | --------------: | ---------------: |
| Vinext   |    205,939 |         147,755 |  3.46 MiB |         91.3 ms |          291,361 |
| Solid    |    203,462 |         147,392 |  3.58 MiB |         48.6 ms |              955 |

The initial transfer fell by 1.2%, and the JavaScript heap grew by about 0.13 MiB. The larger change came on navigation. The previous link requested a new document and its assets. Solid Router fetched the viewer-specific page data and kept the current document. With HTTP caching enabled, a returning Vinext reader could reuse some assets, reducing the measured byte difference.

## Browser methodology

The [shared harness](scripts/bench-browser.ts) uses Chromium 159.0.8154.6 at 1280 × 900 and reports metric medians from seven fresh contexts after one discarded warmup. It blocks service workers, stubs external images and rejects other off-origin traffic. Request interception disables the browser HTTP cache. Byte counts include local responses and prefetches, with gzip level 6 for text and SVG and raw sizes for other binary data. They exclude HTTP headers and external resources. Heap is Chromium’s used JavaScript heap after forced garbage collection.

- [Blog](apps/blog/scripts/bench-solid.ts) alternates the order of the saved exports. It waits for each implementation’s readiness marker and a further 150 ms plus any route delay before clicking without a hover. It times the first animation frame where the URL and visible content agree.
- [Community](apps/community/scripts/bench-browser.ts) waits 400 ms after the discussion link appears. It measures from click through URL commit to an animation frame with a visible comments heading, using a clock shared across document loads. The navigation byte window includes another 400 ms for late responses.

These are local fixture measurements. They do not estimate CDN cache hit rates, remote Worker latency or Cloudflare scheduling performance.

## Startup JavaScript budgets

CI checks the production client builds during the sample publication and Worker integration steps. The [Vite plugin](apps/blog/src/build/client-bundle.ts) sums the gzip level 6 sizes of a browser entry and its static imports. Each chunk counts once per entry. Lazy imports, inline HTML scripts and other assets are outside this measurement. Use the browser benchmark above to measure what a particular route actually requests.

| Client          | Initial measurement (gzip bytes) | Limit (KiB) |
| --------------- | -------------------------------: | ----------: |
| Blog sample     |                           86,399 |          92 |
| Comments thread |                           62,527 |          67 |
| Community feed  |                          147,578 |         158 |

The limits leave roughly 10% headroom. When a build exceeds its budget, inspect the reported chunks for dependencies that can load on demand. For intentional growth, measure the affected route and explain the change alongside any limit increase.

The plugin also checks module IDs in every chunk, including lazy imports. It rejects Worker and Blog compiler code, test tooling, Solid diagnostics, Octokit, the Pagefind build package and the full Octicons catalog. Individual SVGs are allowed. The Blog client also leaves Markdown and diagram rendering to the compiler. Comments and Community need those features for reader input.

To run the same checks locally from the workspace root, use the sample data and run the builds in sequence.

```sh
SLUG_CHECK_BUNDLES=1 SLUG_CONTENT_DIR="$PWD/apps/blog/fixtures/sample-content" \
  SLUG_PROFILE_FIXTURE="$PWD/apps/blog/fixtures/sample-profile.json" pnpm --filter blog build:pages
SLUG_CHECK_BUNDLES=1 pnpm test:workers
```

## Reproduce the comparison

Use separate checkouts at the baseline and current commits. Run `pnpm install --frozen-lockfile` in each. Install the configured Playwright Chromium binary if needed. Run the builds and measurements one at a time with no other builds, test runs or active development work. Use the following environment in each checkout, with no local credential files.

```sh
unset GITHUB_TOKEN
export SLUG_PROFILE_FIXTURE="$PWD/apps/blog/fixtures/sample-profile.json"
export SLUG_COMMENTS=false SLUG_BASE_PATH=/
pnpm --filter blog build:pages
pnpm --filter community build
```

To capture wall time and peak RSS, prefix either build command with this Python wrapper.

```sh
python3 -c 'import resource, subprocess, sys, time
start = time.monotonic()
subprocess.run(sys.argv[1:], check=True)
print(time.monotonic() - start, "seconds", resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss, "KiB")' pnpm --filter blog build:pages
```

In the baseline checkout, also run `pnpm --filter blog build:solid` for the prototype. In the current checkout, point the benchmark at the two saved exports. Both baseline directories are optional. Without them the script measures just the current export. See [the Blog guide](apps/blog/README.md#benchmark-navigation) for touch and prefetch scenarios.

```sh
export VINEXT_BASELINE_DIR=/absolute/path/to/baseline/apps/blog/dist/pages
export SOLID_BASELINE_DIR=/absolute/path/to/baseline/apps/blog/dist/solid
pnpm --filter blog exec tsx scripts/bench-solid.ts > blog.json
RATES=1 ROUTE_DELAY_MS=100 pnpm --filter blog exec tsx scripts/bench-solid.ts > delayed.json
```

For Community, start `pnpm dev:community --test-db --port 4310` in one checkout at a time using fresh local fixture state. Run `pnpm exec tsx apps/community/scripts/bench-browser.ts` from the current checkout against each server. Save each JSON result separately and stop the server before switching builds. This uses the local Worker entry and simulated identity. No staging environment, remote D1, GitHub requests or production credentials are required.
