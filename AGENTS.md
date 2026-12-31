# Working on Slug

Slug has three Solid 2 applications built with Vite. A blog must remain publishable and readable without either hosted service. Use semantic HTML, keyboard-accessible controls, Primer tokens and CSS modules. Keep direct links and readable server-rendered content working without JavaScript.

## Solid 2

- Check the installed [Solid 2 cheatsheet](node_modules/solid-js/CHEATSHEET.md) for reactive props, effects and cleanup. Look up reported codes in [Solid diagnostics](node_modules/solid-js/diagnostics.json) and the [capture guide](node_modules/@solidjs/diagnostics/README.md).
- Put component and browser hook tests in each app’s `test/*.test.tsx`. Run `pnpm test:dom` for jsdom and Solid diagnostics, including disposal. Call `flush()` after synchronous signal writes before asserting on the DOM. Keep layout and hydration tests in Playwright.

## Blog

- Start with `apps/blog/src/build/compile-publication.ts` for discovery, front matter, Git history, Markdown, profile data and the feed. Parse each admitted Markdown document once and reuse the publication model across routes. Keep Octokit and the full icon catalog in the build. Use fixtures for repeatable GitHub data.
- `apps/blog/solid/` contains the static renderer and its hydrated Solid Router client. Shared presentation styles and diagram controls live in `apps/blog/src/components/`. Use the base-path helpers and `src/lib/publication.ts` for runtime links. Preserve the initial theme, page metadata, keyboard focus, scroll restoration and ordinary links when route data is missing or stale.
- Keep the homepage’s Load more control backed by static archive links. Other listings use numbered pages. Keep prefetch bounded across filtering, translation and scrolling. See [the Blog guide](apps/blog/README.md) for the navigation policy and benchmarks.
- `apps/blog/scripts/build-site.ts` compiles the publication and Pagefind index. `build-solid.ts` builds private Vite client and server bundles. `assemble-pages.ts` stages and verifies the public files before replacing the last good export. Keep the Action, CLI and development server on this path. Treat `.slug-build/` and `dist/` as generated output.
- `pnpm dev` watches content and serves the verified development export. `pnpm preview` serves the last build. When changing renderer files or dependencies, use `pnpm test:cli` to run `pnpm pack:cli`, install the resulting tarball and test all five commands.

## Identity and hosted services

- Use `packages/contract/` for canonical article URLs, opt-in paths and versioned frame messages on both sides of the embed. Keep decoded NFC filenames distinct from encoded paths. A literal percent sign must survive a round trip. Exercise changes against `packages/contract/fixtures/conformance-v1.json`.
- The Comments iframe and first-party thread share `apps/comments/app/` and `apps/comments/src/`. The Worker verifies Pages ownership and per-article opt-in. Use installation credentials for setup and thread creation, and the reader’s session for authored actions. GitHub owns discussion content. D1 stores sessions and mappings. Keep credentials out of Pages artifacts, frame messages and client storage.
- Community shares Solid buttons and reactions with Comments. Its page components live in `apps/community/pages/` and `src/`. Keep `src/router.ts` in sync with `worker/render.ts` and `worker/server.tsx`. The initial document and private navigation response use the same page loader. Preserve authentication, no-store responses and full-page fallback for redirects or version changes.
- `apps/community/worker/index.ts` owns HTTP dispatch, the Comments binding, queues and scheduled recovery. Keep D1 state, R2 article bodies, incremental imports, OIDC notifications and GitHub rate-limit protection separate from presentation. Use the local demo and simulated GitHub calls for tests. See [Community](apps/community/README.md) for the storage and deployment model.

## Working in parallel

Use Node 24 and the pinned pnpm version. Prefer separate worktrees for concurrent changes. Run `pnpm install --frozen-lockfile` in a fresh checkout. Leave `.env.local`, `.dev.vars`, `.wrangler/` and generated files in their own checkout.

Use the root commands `pnpm dev`, `pnpm dev:comments`, `pnpm dev:community` and `pnpm preview` so linked worktrees get separate ports. Check `pnpm ports` for assignments. If there is a conflict, set the same `SLUG_PORT_BASE` in all terminals for this checkout. Stop servers you started for testing before finishing.

## Checking changes

Run commands from the workspace root. Run builds and browser suites sequentially. The Blog export and browser fixtures share a Vite output lock. The sample and local browser tests need no credentials.

| Change                                  | Check                                                                                                                |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| TypeScript, JSX or styles               | `pnpm typecheck` and `pnpm lint`                                                                                     |
| Compiler, contract, UI or Worker logic  | `pnpm test` or `pnpm exec vitest run --maxWorkers=2 --testTimeout=60000 --hookTimeout=60000` on constrained machines |
| Pages, base paths or generated files    | `pnpm --filter blog build:pages`                                                                                     |
| Blog navigation or layout               | `pnpm exec playwright test`                                                                                          |
| Comments iframe or thread               | `pnpm exec playwright test -c apps/comments/playwright.config.ts`                                                    |
| Aggregation, forum or reader            | `pnpm exec playwright test -c apps/community/playwright.config.ts`                                                   |
| Worker integration and service bindings | `pnpm test:workers`                                                                                                  |

`pnpm verify` runs typechecking, lint and Vitest. `pnpm test:e2e` installs missing browsers and runs all three Playwright suites in sequence across Chromium, Firefox and WebKit. Mermaid v13 renders diagrams in Node without launching a browser during the build.
