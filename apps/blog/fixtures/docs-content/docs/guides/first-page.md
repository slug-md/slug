---
order: 10
---

# Write your first guide

Save a Markdown file in `docs/guides/`. Give it a short filename and use the first heading to tell readers what they can do.

## Link to another page

Link to the Markdown source. For example, `[Folder options](../reference/folders.md)` opens [Folder options](../reference/folders.md). Slug resolves the destination under the deployed site prefix.

## Check your draft

Set `draft: true` in frontmatter while you write. Remove that line when the page is ready. Run `pnpm check -- --routes` in the generator checkout to see its public URL.
