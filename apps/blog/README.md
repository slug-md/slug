# Slug blog generator

Run `pnpm dev` from the workspace root to preview Markdown posts. Run `pnpm --filter blog build:pages` to build and verify the static site in `apps/blog/dist/pages/`.

Use `pnpm --filter blog start` to preview the assembled site, including its downloads and client navigation. The `build:site` and `build:pages` scripts produce the same artifact.

See the [publishing guide](../../README.md) for GitHub repository settings, site configuration and the Pages action.
