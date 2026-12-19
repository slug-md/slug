import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import {compilePublication} from '../src/build/compile-publication'
import {resolveIsoTimestamp, validateTimezone} from '../src/build/dates'
import {inferGitTimezoneOffset, inspectGitHistorySinglePass} from '../src/build/git-dates'
import type {RawGitHubProfilePayload} from '../src/build/github-profile'
import {BuildDiagnosticsError} from '../src/build/types'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function git(cwd: string, args: string[], env: Record<string, string> = {}): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf-8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Octo Author',
      GIT_AUTHOR_EMAIL: 'octo@example.com',
      GIT_COMMITTER_NAME: 'Octo Committer',
      GIT_COMMITTER_EMAIL: 'octo@example.com',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

const MINIMAL_PROFILE: RawGitHubProfilePayload = {
  user: {
    login: 'octo',
    name: 'Octo Cat',
    avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
    url: 'https://github.com/octo',
  },
  pinnedItems: [],
  repositories: [],
  repositoryLicense: null,
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true})
  }
})

describe('B2 · Timezone, ISO dates, DST rejection, and Git date inference', () => {
  it('validates IANA timezones and fixed UTC offsets, and rejects invalid zones', () => {
    expect(validateTimezone('UTC')).toEqual({ok: true, timeZone: 'UTC'})
    expect(validateTimezone('+00:00')).toEqual({ok: true, timeZone: 'UTC'})
    expect(validateTimezone('+0800')).toEqual({ok: true, timeZone: '+08:00'})
    expect(validateTimezone('UTC-5:30')).toEqual({ok: true, timeZone: '-05:30'})
    expect(validateTimezone('America/New_York').ok).toBe(true)
    expect(validateTimezone('Asia/Shanghai').ok).toBe(true)
    for (const invalid of ['Mars/Olympus_Mons', '+25:00', '+08:60']) {
      const bad = validateTimezone(invalid)
      expect(bad.ok).toBe(false)
      if (!bad.ok) expect(bad.error.code).toBe('INVALID_TIMEZONE')
    }
  })

  it('infers default site timezone offset from Git author history and survives UTC web-UI edits on workflow files', async () => {
    const repoDir = makeTempDir('slug-git-tz-')
    git(repoDir, ['init', '-b', 'main'])
    fs.mkdirSync(path.join(repoDir, 'posts'), {recursive: true})

    // Committed at 00:30 local time in +08:00 (which is 16:30 previous UTC day!)
    fs.writeFileSync(path.join(repoDir, 'posts', 'late-night.md'), '# Late Night\n\nInferred from Git.\n')
    fs.writeFileSync(
      path.join(repoDir, 'posts', 'date-only.md'),
      '---\npublished: 2026-12-05\nmodified: 2026-12-05\n---\n# Date Only\n\nUses inferred +08:00.\n',
    )
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'author post in +08:00'], {
      GIT_AUTHOR_DATE: '2026-12-01T00:30:00+08:00',
      GIT_COMMITTER_DATE: '2026-11-30T16:30:00Z',
    })

    // Simulate a subsequent GitHub web-UI workflow commit in UTC (+00:00 / Z)
    fs.mkdirSync(path.join(repoDir, '.github', 'workflows'), {recursive: true})
    fs.writeFileSync(path.join(repoDir, '.github', 'workflows', 'pages.yml'), 'name: Pages\n')
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'web ui workflow edit'], {
      GIT_AUTHOR_DATE: '2026-12-02T10:00:00Z',
      GIT_COMMITTER_DATE: '2026-12-02T10:00:00Z',
    })

    expect(inferGitTimezoneOffset(repoDir)).toBe('+08:00')

    // Omit `timezone` entirely -> must default to '+08:00' from Git!
    const compiled = await compilePublication(
      {
        contentDir: repoDir,
        outputDir: path.join(repoDir, 'out'),
        baseUrl: 'https://octo.github.io',
        owner: 'octo',
        repo: 'octo.github.io',
        sha: 'HEAD',
      },
      {rawProfileFixture: MINIMAL_PROFILE},
    )

    expect(compiled.model.site.timezone).toBe('+08:00')
    const lateNight = compiled.model.articles.find(a => a.stem === 'late-night')!
    expect(lateNight.publishedAt).toBe('2026-11-30T16:30:00.000Z')
    expect(lateNight.publishedLocalDate).toBe('2026-12-01')

    const dateOnly = compiled.model.articles.find(a => a.stem === 'date-only')!
    expect(dateOnly.publishedAt).toBe('2026-12-04T16:00:00.000Z')
    expect(dateOnly.publishedLocalDate).toBe('2026-12-05')
  })

  it('resolves explicit offset, date-only local midnight, and offset-free local timestamps', () => {
    const explicit = resolveIsoTimestamp('2024-05-04T23:30:00-04:00', 'Asia/Shanghai', 'posts/a.md', 'published')
    expect(explicit.ok).toBe(true)
    if (explicit.ok) {
      expect(explicit.utcIso).toBe('2024-05-05T03:30:00.000Z')
      expect(explicit.localDate).toBe('2024-05-05')
    }

    const dateOnly = resolveIsoTimestamp('2024-07-01', 'America/New_York', 'posts/a.md', 'published')
    expect(dateOnly.ok).toBe(true)
    if (dateOnly.ok) {
      expect(dateOnly.utcIso).toBe('2024-07-01T04:00:00.000Z')
      expect(dateOnly.localDate).toBe('2024-07-01')
    }

    const localTime = resolveIsoTimestamp('2024-11-10T00:15:00', 'Asia/Shanghai', 'posts/a.md', 'published')
    expect(localTime.ok).toBe(true)
    if (localTime.ok) {
      expect(localTime.utcIso).toBe('2024-11-09T16:15:00.000Z')
      expect(localTime.localDate).toBe('2024-11-10')
    }
  })

  it('rejects nonexistent DST spring-forward gap and ambiguous DST fall-back overlap', () => {
    const gap = resolveIsoTimestamp('2024-03-10T02:30:00', 'America/New_York', 'posts/gap.md', 'published')
    expect(gap.ok).toBe(false)
    if (!gap.ok) {
      expect(gap.error.code).toBe('DST_GAP')
      expect(gap.error.file).toBe('posts/gap.md')
      expect(gap.error.field).toBe('published')
    }

    const overlap = resolveIsoTimestamp('2024-11-03T01:30:00', 'America/New_York', 'posts/overlap.md', 'modified')
    expect(overlap.ok).toBe(false)
    if (!overlap.ok) {
      expect(overlap.error.code).toBe('DST_AMBIGUOUS')
      expect(overlap.error.file).toBe('posts/overlap.md')
      expect(overlap.error.field).toBe('modified')
    }
  })

  it('matches content-relative paths in a subdirectory and follows renames across its boundary', () => {
    const repo = makeTempDir('slug-git-subdir-')
    git(repo, ['init', '-b', 'main'])
    const site = path.join(repo, 'my site')
    fs.mkdirSync(path.join(site, 'posts'), {recursive: true})
    fs.mkdirSync(path.join(repo, 'posts'))
    fs.writeFileSync(path.join(repo, 'posts/hello.md'), '# Unrelated root post')
    git(repo, ['add', '.'])
    git(repo, ['commit', '-m', 'root post'])
    fs.writeFileSync(path.join(repo, 'original.md'), '# Original article')
    git(repo, ['add', '.'])
    git(repo, ['commit', '-m', 'add article'])
    const firstCommitSha = git(repo, ['rev-parse', 'HEAD'])
    git(repo, ['mv', 'original.md', 'my site/posts/hello.md'])
    git(repo, ['commit', '-m', 'move into site'])
    const latestCommitSha = git(repo, ['rev-parse', 'HEAD'])
    const history = inspectGitHistorySinglePass(site, 'HEAD', ['posts/hello.md'])
    expect(history.files.get('posts/hello.md')).toMatchObject({firstCommitSha, latestCommitSha})
  })

  it('stops history at the current file creation when a deleted path is reused', () => {
    const repo = makeTempDir('slug-git-reused-')
    git(repo, ['init', '-b', 'main'])
    const file = 'posts/reused.md'
    fs.mkdirSync(path.join(repo, 'posts'))
    fs.writeFileSync(path.join(repo, file), '# First article')
    git(repo, ['add', '.'])
    git(repo, ['commit', '-m', 'first article'], {GIT_COMMITTER_DATE: '2021-01-01T00:00:00Z'})
    git(repo, ['rm', file])
    git(repo, ['commit', '-m', 'remove first article'])
    expect(inspectGitHistorySinglePass(repo, 'HEAD', [file]).files.has(file)).toBe(false)

    fs.mkdirSync(path.join(repo, 'posts'), {recursive: true})
    fs.writeFileSync(path.join(repo, file), '# Different article')
    git(repo, ['add', '.'])
    git(repo, ['commit', '-m', 'second article'], {
      GIT_AUTHOR_NAME: 'New Writer',
      GIT_COMMITTER_DATE: '2025-01-01T00:00:00Z',
    })
    fs.appendFileSync(path.join(repo, file), '\nMore details')
    git(repo, ['commit', '-am', 'edit article'], {GIT_COMMITTER_DATE: '2025-02-01T00:00:00Z'})
    expect(inspectGitHistorySinglePass(repo, 'HEAD', [file]).files.get(file)).toMatchObject({
      firstCommitAuthor: 'New Writer',
      firstCommitIso: '2025-01-01T00:00:00.000Z',
      latestCommitIso: '2025-02-01T00:00:00.000Z',
    })
  })

  it('infers Git dates via single-pass history with tracked rename, honors published/date/modified precedence, ignores misleading filename dates, and is deterministic across TZ', async () => {
    const repoDir = makeTempDir('slug-git-b2-')
    git(repoDir, ['init', '-b', 'main'])
    fs.mkdirSync(path.join(repoDir, 'posts'), {recursive: true})

    const baseBody = [
      '# Renamed Post',
      '',
      'Line one of stable article content.',
      'Line two of stable article content.',
      'Line three of stable article content.',
      'Line four of stable article content.',
      'Line five of stable article content.',
    ].join('\n')
    fs.writeFileSync(path.join(repoDir, 'posts', 'old-name.md'), `${baseBody}\n`)
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'add old-name'], {
      GIT_AUTHOR_DATE: '2023-02-10T08:00:00Z',
      GIT_COMMITTER_DATE: '2023-02-10T08:00:00Z',
    })

    git(repoDir, ['mv', 'posts/old-name.md', 'posts/2099-12-31-renamed.md'])
    fs.writeFileSync(path.join(repoDir, 'posts', '2099-12-31-renamed.md'), `${baseBody}\n\nUpdated paragraph.\n`)
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'rename and update'], {
      GIT_AUTHOR_DATE: '2024-06-15T20:00:00Z',
      GIT_COMMITTER_DATE: '2024-06-15T20:00:00Z',
    })

    fs.writeFileSync(
      path.join(repoDir, 'posts', 'aliases.md'),
      `---\npublished: 2024-01-05\ndate: 2020-01-01\n---\n# Aliases\n\nBody text.\n`,
    )
    fs.writeFileSync(
      path.join(repoDir, 'posts', 'date-alias.md'),
      `---\ndate: 2024-03-01T10:00:00+02:00\nmodified: 2024-03-02\n---\n# Date Alias\n\nBody text.\n`,
    )
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'add alias posts'], {
      GIT_AUTHOR_DATE: '2024-08-01T12:00:00Z',
      GIT_COMMITTER_DATE: '2024-08-01T12:00:00Z',
    })

    const sha = git(repoDir, ['rev-parse', 'HEAD'])

    const prevTz = process.env.TZ
    try {
      process.env.TZ = 'UTC'
      const run1 = await compilePublication(
        {
          contentDir: repoDir,
          outputDir: path.join(repoDir, 'out1'),
          baseUrl: 'https://octo.github.io',
          owner: 'octo',
          repo: 'octo.github.io',
          repoId: 100,
          sha,
          timezone: 'Asia/Shanghai',
          comments: false,
        },
        {rawProfileFixture: MINIMAL_PROFILE},
      )

      process.env.TZ = 'America/Los_Angeles'
      const run2 = await compilePublication(
        {
          contentDir: repoDir,
          outputDir: path.join(repoDir, 'out2'),
          baseUrl: 'https://octo.github.io',
          owner: 'octo',
          repo: 'octo.github.io',
          repoId: 100,
          sha,
          timezone: 'Asia/Shanghai',
          comments: false,
        },
        {rawProfileFixture: MINIMAL_PROFILE},
      )

      expect(run1.atomXml).toBe(run2.atomXml)
      expect(run1.model.articles.map(a => [a.stem, a.publishedAt, a.modifiedAt, a.publishedLocalDate])).toEqual(
        run2.model.articles.map(a => [a.stem, a.publishedAt, a.modifiedAt, a.publishedLocalDate]),
      )

      const renamed = run1.model.articles.find(a => a.stem === '2099-12-31-renamed')!
      expect(renamed.publishedAt).toBe('2023-02-10T08:00:00.000Z')
      expect(renamed.modifiedAt).toBe('2024-06-15T20:00:00.000Z')
      expect(renamed.publishedLocalDate).toBe('2023-02-10')
      expect(renamed.modifiedLocalDate).toBe('2024-06-16')

      const aliases = run1.model.articles.find(a => a.stem === 'aliases')!
      expect(aliases.publishedAt).toBe('2024-01-04T16:00:00.000Z')
      expect(aliases.publishedLocalDate).toBe('2024-01-05')
      expect(aliases.modifiedAt).toBe('2024-08-01T12:00:00.000Z')

      const dateAlias = run1.model.articles.find(a => a.stem === 'date-alias')!
      expect(dateAlias.publishedAt).toBe('2024-03-01T08:00:00.000Z')
      expect(dateAlias.modifiedLocalDate).toBe('2024-03-02')
    } finally {
      if (prevTz === undefined) delete process.env.TZ
      else process.env.TZ = prevTz
    }
  })
})

describe('B3 · Shallow clones, untracked files, and batched missing-date diagnostics', () => {
  it('passes without Git history when both explicit dates are provided, and batches all missing file/field diagnostics on shallow/untracked files', async () => {
    const noGitDir = makeTempDir('slug-nogit-')
    fs.mkdirSync(path.join(noGitDir, 'posts'), {recursive: true})
    fs.writeFileSync(
      path.join(noGitDir, 'posts', 'explicit-both.md'),
      `---\npublished: 2024-05-01T00:00:00Z\nmodified: 2024-05-02T00:00:00Z\n---\n# Explicit Both\n\nNo git needed.\n`,
    )

    const okResult = await compilePublication(
      {
        contentDir: noGitDir,
        outputDir: path.join(noGitDir, 'out'),
        baseUrl: 'https://octo.github.io',
        owner: 'octo',
        repo: 'octo.github.io',
        repoId: 100,
        sha: 'HEAD',
        timezone: 'UTC',
        comments: false,
      },
      {rawProfileFixture: MINIMAL_PROFILE},
    )
    expect(okResult.model.articles).toHaveLength(1)
    expect(okResult.model.pages).toEqual([])

    const originDir = makeTempDir('slug-origin-')
    git(originDir, ['init', '-b', 'main'])
    fs.mkdirSync(path.join(originDir, 'posts'), {recursive: true})
    fs.writeFileSync(path.join(originDir, 'posts', 'a.md'), '# A\n\nFirst.\n')
    git(originDir, ['add', '.'])
    git(originDir, ['commit', '-m', 'c1'])
    fs.writeFileSync(path.join(originDir, 'posts', 'b.md'), '---\npublished: 2024-01-01\n---\n# B\n\nOnly pub.\n')
    fs.writeFileSync(
      path.join(originDir, 'posts', 'c.md'),
      '---\npublished: 2024-01-01\nmodified: 2024-01-02\n---\n# C\n\nBoth explicit.\n',
    )
    git(originDir, ['add', '.'])
    git(originDir, ['commit', '-m', 'c2'])

    const shallowDir = makeTempDir('slug-shallow-')
    execFileSync('git', ['clone', '--depth=1', `file://${originDir}`, shallowDir], {stdio: 'pipe'})
    const shallowSha = git(shallowDir, ['rev-parse', 'HEAD'])

    let caught: unknown = null
    try {
      await compilePublication(
        {
          contentDir: shallowDir,
          outputDir: path.join(shallowDir, 'out'),
          baseUrl: 'https://octo.github.io',
          owner: 'octo',
          repo: 'octo.github.io',
          repoId: 100,
          sha: shallowSha,
          timezone: 'UTC',
          comments: false,
        },
        {rawProfileFixture: MINIMAL_PROFILE},
      )
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(BuildDiagnosticsError)
    const diagErr = caught as BuildDiagnosticsError
    expect(diagErr.diagnostics).toHaveLength(3)
    expect(diagErr.diagnostics.every(d => d.code === 'SHALLOW_GIT_HISTORY')).toBe(true)
    expect(diagErr.diagnostics.every(d => d.message.includes('fetch-depth: 0'))).toBe(true)
    expect(diagErr.diagnostics.map(d => `${d.file}:${d.field}`).sort()).toEqual([
      'posts/a.md:modified',
      'posts/a.md:published',
      'posts/b.md:modified',
    ])

    fs.writeFileSync(path.join(originDir, 'posts', 'untracked.md'), '# Untracked\n\nNot committed.\n')
    const fullSha = git(originDir, ['rev-parse', 'HEAD'])
    let untrackedErr: unknown = null
    try {
      await compilePublication(
        {
          contentDir: originDir,
          outputDir: path.join(originDir, 'out'),
          baseUrl: 'https://octo.github.io',
          owner: 'octo',
          repo: 'octo.github.io',
          repoId: 100,
          sha: fullSha,
          timezone: 'UTC',
          comments: false,
        },
        {rawProfileFixture: MINIMAL_PROFILE},
      )
    } catch (err) {
      untrackedErr = err
    }
    expect(untrackedErr).toBeInstanceOf(BuildDiagnosticsError)
    const uDiag = untrackedErr as BuildDiagnosticsError
    expect(uDiag.diagnostics.map(d => `${d.file}:${d.field}`).sort()).toEqual([
      'posts/untracked.md:modified',
      'posts/untracked.md:published',
    ])
  })

  it('accepts updated as an alias for modified (with modified taking precedence when both are set)', async () => {
    const dir = makeTempDir('slug-updated-alias-')
    fs.mkdirSync(path.join(dir, 'posts'), {recursive: true})
    fs.writeFileSync(
      path.join(dir, 'posts', 'date-and-updated.md'),
      '---\ndate: 2026-04-01\nupdated: 2026-04-05\n---\n# Date and Updated\n\nBody.\n',
    )
    fs.writeFileSync(
      path.join(dir, 'posts', 'both-modified-and-updated.md'),
      '---\npublished: 2026-04-01\nmodified: 2026-04-10\nupdated: 2026-04-02\n---\n# Precedence\n\nBody.\n',
    )
    const {model, warnings} = await compilePublication(
      {
        contentDir: dir,
        outputDir: path.join(dir, 'out'),
        baseUrl: 'https://octo.github.io',
        owner: 'octo',
        repo: 'octo.github.io',
        sha: 'HEAD',
        timezone: 'UTC',
        comments: false,
      },
      {rawProfileFixture: MINIMAL_PROFILE},
    )
    expect(warnings).toEqual([])
    const aliasPost = model.articles.find(a => a.stem === 'date-and-updated')!
    expect(aliasPost.publishedLocalDate).toBe('2026-04-01')
    expect(aliasPost.modifiedLocalDate).toBe('2026-04-05')
    expect(aliasPost.publishedProvenance).toEqual({source: 'front-matter', field: 'date'})
    expect(aliasPost.modifiedProvenance).toEqual({source: 'front-matter', field: 'updated'})

    const precPost = model.articles.find(a => a.stem === 'both-modified-and-updated')!
    expect(precPost.modifiedLocalDate).toBe('2026-04-10')
    expect(precPost.modifiedProvenance).toEqual({source: 'front-matter', field: 'modified'})
  })
})
