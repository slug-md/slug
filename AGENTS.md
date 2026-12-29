# Working on Slug

Finish the standalone generator and optional comments service first. Aggregation and the forum are later milestones. A blog must remain publishable and readable when its author uses none of the hosted features.

## Where to make changes

- **Content and build logic** live in `apps/blog/src/build/`. Start with `compile-publication.ts` for discovery, front matter, Git history, Markdown, profile data and the feed. Preserve one Markdown parse per admitted document and reuse the resulting publication model across routes. Use fixtures for repeatable GitHub data in tests.
- **Routes and presentation** live in `apps/blog/app/` and `apps/blog/src/components/`. Keep blog routes statically exportable with Vinext. Use the existing Primer React components, CSS modules, theme handling and base-path-aware link helpers. Keep Octokit profile reads in the build.
- **Pages packaging** starts in `apps/blog/scripts/build-site.ts`. Keep assembly and artifact verification in that path so a failed build cannot publish a partially assembled site. Treat `.slug-build/` and `dist/` as generated output.
- **Article identity and embed messages** belong to `packages/contract/`. Use its helpers for canonical URLs, opt-in paths and versioned frame messages on both sides of the embed. Keep decoded NFC filenames distinct from URL-encoded paths. A literal percent sign in a filename must survive a round trip. Exercise these rules using `packages/contract/fixtures/conformance-v1.json` when changing these rules.

## Comments service

The Solid 2 + Vite UI in `apps/comments/app/` and `apps/comments/src/` serves both the iframe and the first-party thread. Build comments controls with Primer tokens and CSS modules. The Worker verifies the repository's Pages URL and per-article opt-in before reading or writing GitHub Discussions. Use installation credentials for setup and thread creation, and the reader's session for authored actions. GitHub owns discussion content. D1 owns session and mapping state. Keep credentials out of Pages artifacts, frame messages and client storage.

The legacy projects are references for product ideas. Their interfaces and behavior can change freely during the rewrite. Use the local D1 tests for sessions and concurrent writes, and run `pnpm exec playwright test -c apps/comments/playwright.config.ts` for the comments browser flows.

## Working in parallel

For concurrent tasks, prefer separate worktrees. The Slug local environment in Codex runs `pnpm install --frozen-lockfile` for new worktrees. Run it in a fresh manual checkout too. Leave `.env.local`, `.dev.vars`, `.wrangler/` and generated files in their own checkout. The sample blog and browser tests work without credentials.

Use the root commands `pnpm dev`, `pnpm dev:comments` and `pnpm preview` so linked worktrees get separate ports. Check `pnpm ports` for the assignments. If another process already uses one, set the same `SLUG_PORT_BASE` in all terminals for this checkout. Stop servers you started for testing before finishing.

## Checking changes

Run commands from the workspace root. Choose checks that exercise the changed path. `pnpm verify` runs typechecking, lint and Vitest. `pnpm test:e2e` installs missing browser binaries and runs both Playwright suites in sequence.

| Change                                               | Check                                                                             |
| ---------------------------------------------------- | --------------------------------------------------------------------------------- |
| TypeScript, JSX or CSS                               | `pnpm typecheck` and `pnpm lint`                                                  |
| Compiler, Markdown, GitHub normalization or contract | `pnpm test` (Vitest suites under `apps/blog/test/` and `packages/contract/test/`) |
| Routes, base paths, feed or exported files           | `pnpm --filter blog build:pages` to assemble and verify the sample Pages artifact |
| Browser behavior or navigation on Pages              | `pnpm exec playwright test` against the Pages-like fixture server                 |

Playwright covers Chromium, Firefox and WebKit. Install the configured browsers with `pnpm exec playwright install` when needed. Mermaid v13 renders diagrams natively in Node without launching a browser during the build.
