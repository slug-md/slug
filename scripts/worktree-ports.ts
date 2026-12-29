import {hash} from 'node:crypto'
import {statSync} from 'node:fs'
import path from 'node:path'

export function worktreePorts(root: string, override?: string) {
  // A linked checkout has a .git file. Keep the usual ports in the main checkout and CI.
  const linked = statSync(path.join(root, '.git'), {throwIfNoEntry: false})?.isFile()
  if (!linked && override === undefined) {
    return {
      blog: 5173,
      comments: 8787,
      preview: 3000,
      blogTest: 4173,
      sectionsTest: 4174,
      docsTest: 4175,
      commentsTest: 4183,
      community: 8788,
      communityTest: 4184,
    }
  }

  // Pick a stable block for this path without a shared registry or stale leases.
  const base =
    override === undefined ? 12000 + (hash('sha256', root, 'buffer').readUInt32BE() % 4000) * 9 : Number(override)
  if (!Number.isInteger(base) || base < 1024 || base > 65527) {
    throw new Error('SLUG_PORT_BASE must be an integer between 1024 and 65527.')
  }
  return {
    blog: base,
    comments: base + 1,
    preview: base + 2,
    blogTest: base + 3,
    sectionsTest: base + 4,
    docsTest: base + 5,
    commentsTest: base + 6,
    community: base + 7,
    communityTest: base + 8,
  }
}

export const ports = worktreePorts(path.resolve(import.meta.dirname, '..'), process.env.SLUG_PORT_BASE)

if (import.meta.main) console.table(ports)
