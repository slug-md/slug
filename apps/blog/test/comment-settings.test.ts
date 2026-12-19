import {resolveCommentsOrigin} from '../src/build/comments-origin'
import {loadRepositorySiteConfig} from '../src/build/site-config'
import {afterEach, expect, it, vi} from 'vitest'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {commentSettings} from '../scripts/comment-settings'
import {compilePublication} from '../src/build/compile-publication'

afterEach(() => vi.unstubAllEnvs())
it('accepts a category without a numeric repository ID', () => {
  vi.stubEnv('SLUG_COMMENTS', 'true')
  vi.stubEnv('SLUG_DISCUSSION_CATEGORY', 'blog-comments')
  expect(commentSettings()).toMatchObject({discussionCategory: 'blog-comments', comments: true})
})
it.each([
  [undefined, 'SLUG_COMMENTS_ORIGIN'],
  ['http://comments.example', 'SLUG_COMMENTS_ORIGIN'],
  ['https://comments.example/path', 'SLUG_COMMENTS_ORIGIN'],
])('rejects unusable comments configuration before compiling', async (commentsOrigin, error) => {
  await expect(
    compilePublication({
      contentDir: '.',
      outputDir: '.',
      owner: 'octo',
      repo: 'blog',
      baseUrl: 'https://octo.github.io',
      timezone: 'UTC',
      sha: 'HEAD',
      comments: true,
      commentsOrigin: commentsOrigin as string | undefined,
    }),
  ).rejects.toThrow(String(error))
})

it.each(['http://localhost:8787', 'http://127.0.0.1:8787', 'https://[::1]:8787', 'https://localhost.'])(
  'accepts %s only for local development',
  origin => {
    expect(resolveCommentsOrigin(origin, true)).toBe(origin)
    expect(() => resolveCommentsOrigin(origin)).toThrow('public HTTPS origin')
  },
)
it.each([
  'http://comments.example',
  'https://comments.example:8787',
  'http://192.168.1.2:8787',
  'http://localhost:8787/thread',
  'http://user@localhost',
  'http://localhost?query',
  'http://localhost#fragment',
])('rejects %s even in development', origin =>
  expect(() => resolveCommentsOrigin(origin, true)).toThrow('SLUG_COMMENTS_ORIGIN'),
)

it('parses and validates comments options in slug.yml', () => {
  const dir = mkdtempSync(join(tmpdir(), 'slug-comments-cfg-'))
  try {
    writeFileSync(
      join(dir, 'slug.yml'),
      [
        'comments:',
        '  origin: https://comments.example',
        '  category: blog-comments',
        '  inputPosition: top',
        '  defaultCommentOrder: newest',
      ].join('\n'),
    )
    const valid = loadRepositorySiteConfig(dir)
    expect(valid.diagnostics).toEqual([])
    expect(valid.config).toMatchObject({
      comments: true,
      commentsOrigin: 'https://comments.example',
      discussionCategory: 'blog-comments',
      commentsInputPosition: 'top',
      commentsDefaultOrder: 'newest',
    })

    writeFileSync(
      join(dir, 'slug.yml'),
      [
        'comments:',
        '  origin: https://comments.example',
        '  inputPosition: middle',
        '  defaultCommentOrder: random',
      ].join('\n'),
    )
    const invalid = loadRepositorySiteConfig(dir)
    expect(invalid.diagnostics.map(d => d.field)).toEqual([
      'comments.inputPosition',
      'comments.defaultCommentOrder',
    ])

    // Rejects unknown sub-keys inside comments object with suggestion and line number
    writeFileSync(
      join(dir, 'slug.yml'),
      [
        'comments:',
        '  origin: https://comments.example',
        '  discussionCategory: blog-comments',
      ].join('\n'),
    )
    const typo = loadRepositorySiteConfig(dir)
    expect(typo.diagnostics).toEqual([
      expect.objectContaining({
        file: 'slug.yml',
        field: 'comments.discussionCategory',
        line: 3,
        message: expect.stringContaining('Did you mean "category"?'),
      }),
    ])
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})

it('supports disabling comments via SLUG_COMMENTS_ORIGIN=false and setting inputPosition/defaultOrder env vars', async () => {
  expect(
    commentSettings({
      SLUG_COMMENTS_ORIGIN: 'false',
      SLUG_COMMENTS_INPUT_POSITION: 'top',
      SLUG_COMMENTS_DEFAULT_ORDER: 'newest',
    }),
  ).toEqual({
    comments: false,
    commentsOrigin: undefined,
    discussionCategory: undefined,
    commentsInputPosition: 'top',
    commentsDefaultOrder: 'newest',
  })

  // Disabling via comments-origin: false overrides comments.origin configured in slug.yml
  const dir = mkdtempSync(join(tmpdir(), 'slug-comments-disable-'))
  try {
    writeFileSync(join(dir, 'slug.yml'), 'comments:\n  origin: https://comments.example\n')
    const compiled = await compilePublication(
      {
        contentDir: dir,
        outputDir: join(dir, 'out'),
        owner: 'octo',
        repo: 'blog',
        baseUrl: 'https://octo.github.io',
        timezone: 'UTC',
        sha: 'HEAD',
        ...commentSettings({SLUG_COMMENTS_ORIGIN: 'false'}),
      },
      {
        rawProfileFixture: {
          user: {login: 'octo', name: 'Octo', avatarUrl: 'https://avatars.githubusercontent.com/u/1', url: 'https://github.com/octo'},
          pinnedItems: [],
          repositories: [],
          repositoryLicense: null,
        },
      },
    )
    expect(compiled.model.site.comments).toBe(false)
    expect(compiled.model.site.commentsOrigin).toBeUndefined()
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})
