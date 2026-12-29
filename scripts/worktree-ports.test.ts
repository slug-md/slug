import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {expect, it} from 'vitest'
import {worktreePorts} from './worktree-ports'

it('keeps the main checkout defaults and picks stable, separate ports in a linked checkout', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'slug-ports-'))
  try {
    mkdirSync(path.join(root, '.git'))
    const defaults = worktreePorts(root)
    expect(defaults).toMatchObject({blog: 5173, comments: 8787, preview: 3000, blogTest: 4173, commentsTest: 4183})

    const linked = path.join(root, 'linked')
    mkdirSync(linked)
    writeFileSync(path.join(linked, '.git'), 'gitdir: ../.git/worktrees/linked')
    const ports = worktreePorts(linked)
    expect(ports).toEqual(worktreePorts(linked))
    const all = [...Object.values(defaults), ...Object.values(ports)]
    expect(new Set(all).size).toBe(all.length)
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
})

it('moves the entire block together and rejects overrides that leave a listener out of range', () => {
  expect(worktreePorts('.', '30000')).toMatchObject({blog: 30000, comments: 30001, commentsTest: 30006})
  expect(worktreePorts('.', '65527').communityTest).toBe(65535)
  for (const invalid of ['foo', '1.5', '1023', '65528']) {
    expect(() => worktreePorts('.', invalid)).toThrow('SLUG_PORT_BASE')
  }
})
