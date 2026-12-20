import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import {compilePublication} from '../src/build/compile-publication'
import {extractAndValidateFrontMatter} from '../src/build/front-matter'
import type {RawGitHubProfilePayload} from '../src/build/github-profile'
import {compileMarkdownDocument, createMarkdownTransformProcessor} from '../src/build/markdown'
import {LazyMermaidRenderer} from '../src/build/mermaid'
import {BuildDiagnosticsError} from '../src/build/types'
import {createMarkdownVFile, vfileMessagesToBuildDiagnostics} from '../src/build/vfile'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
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

describe('VFile + vfile-matter frontmatter extraction and validation', () => {
  it('handles documents with and without frontmatter while preserving original source', () => {
    const withFmSource = '---\ntitle: Hello\npublished: 2024-05-04\n---\n# Heading\n\nBody text.\n'
    const withFm = createMarkdownVFile('posts/with-fm.md', withFmSource)
    const parsed = extractAndValidateFrontMatter(withFm)

    expect(vfileMessagesToBuildDiagnostics(withFm)).toEqual([])
    expect(parsed).toMatchObject({
      title: 'Hello',
      publishedRaw: '2024-05-04',
      publishedField: 'published',
      tags: [],
      draft: false,
    })
    // Original unstripped source must stay intact in `file.value` and `file.data.originalSource`
    expect(String(withFm)).toBe(withFmSource)
    expect(withFm.data.originalSource).toBe(withFmSource)
    expect(withFm.data.frontMatter).toEqual(parsed)

    const withoutFmSource = '# No Frontmatter\n\nJust markdown.\n'
    const withoutFm = createMarkdownVFile('posts/no-fm.md', withoutFmSource)
    const parsedNoFm = extractAndValidateFrontMatter(withoutFm)

    expect(vfileMessagesToBuildDiagnostics(withoutFm)).toEqual([])
    expect(parsedNoFm).toEqual({
      title: undefined,
      description: undefined,
      publishedRaw: undefined,
      publishedField: undefined,
      modifiedRaw: undefined,
      author: undefined,
      tags: [],
      draft: false,
    })
    expect(String(withoutFm)).toBe(withoutFmSource)
  })

  it('handles empty, whitespace-only, and comment-only frontmatter cleanly', () => {
    for (const raw of ['---\n---\n# Empty\n', '---\n   \n---\n# Spaces\n', '---\n# just a comment\n---\n# Comment\n']) {
      const file = createMarkdownVFile('posts/empty.md', raw)
      const parsed = extractAndValidateFrontMatter(file)
      expect(vfileMessagesToBuildDiagnostics(file)).toEqual([])
      expect(parsed.draft).toBe(false)
      expect(parsed.tags).toEqual([])
      expect(parsed.title).toBeUndefined()
    }
  })

  it.each(['drafts', 'Draft', 'Drafts'])('stops publication on the mistaken key %s', key => {
    const file = createMarkdownVFile('posts/wip.md', `---\n${key}: true\n---\n# Unfinished`)
    extractAndValidateFrontMatter(file)
    expect(vfileMessagesToBuildDiagnostics(file)[0]).toMatchObject({
      field: key,
      line: 2,
      severity: 'error',
      message: expect.stringContaining('Did you mean "draft"'),
    })
  })

  it.each(['null', '', '"true"'])('requires a boolean for draft: %s', value => {
    const file = createMarkdownVFile('posts/wip.md', `---\ndraft: ${value}\n---\n# Unfinished`)
    extractAndValidateFrontMatter(file)
    expect(vfileMessagesToBuildDiagnostics(file)[0]).toMatchObject({field: 'draft', severity: 'error'})
  })

  it('reports malformed YAML with accurate source line numbers', () => {
    const raw = ['---', 'title: Good Title', 'tags: [unclosed', '---', '# Body'].join('\n')
    const file = createMarkdownVFile('posts/malformed.md', raw)
    extractAndValidateFrontMatter(file)

    const diagnostics = vfileMessagesToBuildDiagnostics(file)
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]).toMatchObject({
      file: 'posts/malformed.md',
      field: 'front-matter',
      code: 'INVALID_FRONT_MATTER',
      severity: 'error',
    })
    expect(diagnostics[0]!.line).toBeGreaterThanOrEqual(3)
    expect(diagnostics[0]!.column).toBeGreaterThanOrEqual(1)
  })

  it('rejects unterminated frontmatter delimiters and tolerates trailing whitespace on --- fences with warnings', async () => {
    const unterminated = createMarkdownVFile('posts/unterminated.md', '---\ntitle: Oops\n# Body\n')
    extractAndValidateFrontMatter(unterminated)
    expect(vfileMessagesToBuildDiagnostics(unterminated)).toEqual([
      expect.objectContaining({
        file: 'posts/unterminated.md',
        code: 'INVALID_FRONT_MATTER',
        line: 1,
        column: 1,
      }),
    ])

    const wrongClose = createMarkdownVFile('posts/wrong-close.md', '---\ntitle: Oops\n...\n# Body\n')
    extractAndValidateFrontMatter(wrongClose)
    expect(vfileMessagesToBuildDiagnostics(wrongClose)[0]).toMatchObject({
      code: 'INVALID_FRONT_MATTER',
      line: 1,
    })

    const trailingSpaceOpen = createMarkdownVFile('posts/open-space.md', '---  \ntitle: Oops\n---\n# Body\n')
    const parsedOpen = extractAndValidateFrontMatter(trailingSpaceOpen)
    expect(parsedOpen.title).toBe('Oops')
    expect(vfileMessagesToBuildDiagnostics(trailingSpaceOpen)[0]).toMatchObject({
      code: 'FRONT_MATTER_DELIMITER_WHITESPACE',
      severity: 'warning',
      line: 1,
      column: 4,
    })

    const trailingTabClose = createMarkdownVFile('posts/close-tab.md', '---\ntitle: Oops\n---\t\n# Body\n')
    const parsedClose = extractAndValidateFrontMatter(trailingTabClose)
    expect(parsedClose.title).toBe('Oops')
    expect(vfileMessagesToBuildDiagnostics(trailingTabClose)[0]).toMatchObject({
      code: 'FRONT_MATTER_DELIMITER_WHITESPACE',
      severity: 'warning',
      line: 3,
      column: 4,
    })

    // Ensure normalized fence never leaks frontmatter into rendered HTML while preserving originalSource
    const dir = makeTempDir('slug-fence-ws-')
    const renderer = new LazyMermaidRenderer()
    const compiled = await compileMarkdownDocument(trailingSpaceOpen, {
      stem: 'open-space',
      contentDirReal: fs.realpathSync(dir),
      encodedBasePath: '',
      mermaidRenderer: renderer,
      insertMissingH1: true,
    })
    expect(compiled.html).not.toContain('title: Oops')
    expect(trailingSpaceOpen.data.originalSource).toBe('---  \ntitle: Oops\n---\n# Body\n')
  })

  it('supports single-string tags/aliases shorthands, updated date alias, and emits non-fatal warnings with hints for unknown keys', () => {
    const file = createMarkdownVFile(
      'posts/ergonomics.md',
      [
        '---',
        'title: Ergonomics',
        'tags: typescript',
        'aliases: /old-post',
        'updated: 2026-12-01',
        'updatedAt: 2026-12-02',
        'permalink: custom',
        '---',
        '# Ergonomics',
      ].join('\n'),
    )
    const parsed = extractAndValidateFrontMatter(file)
    expect(parsed.tags).toEqual(['typescript'])
    expect(parsed.aliases).toEqual(['/old-post'])
    expect(parsed.modifiedRaw).toBe('2026-12-01')
    expect(parsed.modifiedField).toBe('updated')

    const diags = vfileMessagesToBuildDiagnostics(file)
    expect(diags).toEqual([
      expect.objectContaining({
        code: 'UNKNOWN_FRONT_MATTER_KEY',
        field: 'updatedAt',
        severity: 'warning',
        line: 6,
        column: 1,
        message: expect.stringContaining('Did you mean "modified"?'),
      }),
      expect.objectContaining({
        code: 'UNKNOWN_FRONT_MATTER_KEY',
        field: 'permalink',
        severity: 'warning',
        line: 7,
        column: 1,
        message: expect.stringContaining('Did you mean "slug"?'),
      }),
    ])
  })

  it('rejects non-mapping YAML roots (sequences and scalars)', () => {
    for (const raw of ['---\n- one\n- two\n---\n# List\n', '---\n42\n---\n# Number\n', '---\nhello\n---\n# String\n']) {
      const file = createMarkdownVFile('posts/non-map.md', raw)
      extractAndValidateFrontMatter(file)
      const diags = vfileMessagesToBuildDiagnostics(file)
      expect(diags).toHaveLength(1)
      expect(diags[0]).toMatchObject({
        code: 'INVALID_FRONT_MATTER',
        line: 2,
        column: 1,
      })
    }
  })

  it('preserves YAML 1.2 core scalar and ISO date semantics', () => {
    const validFile = createMarkdownVFile(
      'posts/yaml-semantics.md',
      [
        '---',
        'title: yes',
        'author: no',
        'published: 2024-05-04',
        'modified: 2024-05-04T09:30:00+02:00',
        'draft: false',
        'tags:',
        '  - on',
        '  - off',
        '  - on',
        '---',
        '# Body',
      ].join('\n'),
    )
    const parsed = extractAndValidateFrontMatter(validFile)
    expect(vfileMessagesToBuildDiagnostics(validFile)).toEqual([])
    expect(parsed.title).toBe('yes')
    expect(parsed.author).toBe('no')
    expect(parsed.publishedRaw).toBe('2024-05-04')
    expect(parsed.modifiedRaw).toBe('2024-05-04T09:30:00+02:00')
    expect(parsed.draft).toBe(false)
    expect(parsed.tags).toEqual(['on', 'off'])

    // Naive ISO datetime stays a string without host-timezone Date coercion
    const naiveDateFile = createMarkdownVFile(
      'posts/naive.md',
      '---\ndate: 2024-05-04T09:30:00\nmodified: 2024-05-04\n---\n# Naive\n',
    )
    const naiveParsed = extractAndValidateFrontMatter(naiveDateFile)
    expect(vfileMessagesToBuildDiagnostics(naiveDateFile)).toEqual([])
    expect(naiveParsed.publishedRaw).toBe('2024-05-04T09:30:00')
    expect(naiveParsed.publishedField).toBe('date')

    // YAML 1.1 `yes` is NOT a boolean in YAML 1.2 core schema, and numeric date is rejected
    const invalidTypes = createMarkdownVFile(
      'posts/invalid-types.md',
      ['---', 'draft: yes', 'published: 20240504', 'description: 123', '---', '# Bad'].join('\n'),
    )
    extractAndValidateFrontMatter(invalidTypes)
    const typeDiags = vfileMessagesToBuildDiagnostics(invalidTypes)
    expect(typeDiags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({field: 'draft', code: 'INVALID_FRONT_MATTER', line: 2, column: 1}),
        expect.objectContaining({field: 'published', code: 'INVALID_DATE', line: 3, column: 1}),
        expect.objectContaining({field: 'description', code: 'INVALID_DESCRIPTION', line: 4, column: 1}),
      ]),
    )

    // Duplicate YAML keys are rejected by `yaml` core parser
    const dupKeys = createMarkdownVFile('posts/dup.md', '---\ntitle: First\ntitle: Second\n---\n# Dup\n')
    extractAndValidateFrontMatter(dupKeys)
    expect(vfileMessagesToBuildDiagnostics(dupKeys)).toEqual([expect.objectContaining({code: 'INVALID_FRONT_MATTER'})])
  })

  it('handles UTF-8 BOM and LF, CRLF, and CR line endings consistently', async () => {
    const dir = makeTempDir('slug-eol-')
    const renderer = new LazyMermaidRenderer()
    const cases = [
      {name: 'bom-lf', content: '\uFEFF---\ntitle: BOM LF\n---\nBody LF.\n'},
      {name: 'bom-crlf', content: '\uFEFF---\r\ntitle: BOM CRLF\r\n---\r\nBody CRLF.\r\n'},
      {name: 'cr-only', content: '---\rtitle: CR Only\r---\rBody CR.\r'},
    ]

    for (const c of cases) {
      const file = createMarkdownVFile(`posts/${c.name}.md`, c.content)
      const fm = extractAndValidateFrontMatter(file)
      expect(vfileMessagesToBuildDiagnostics(file)).toEqual([])
      expect(fm.title).toBe(c.name === 'bom-lf' ? 'BOM LF' : c.name === 'bom-crlf' ? 'BOM CRLF' : 'CR Only')

      const compiled = await compileMarkdownDocument(file, {
        stem: c.name,
        contentDirReal: fs.realpathSync(dir),
        encodedBasePath: '',
        mermaidRenderer: renderer,
        insertMissingH1: true,
      })
      expect(compiled.diagnostics).toEqual([])
      expect(compiled.title).toBe(fm.title)
      // Frontmatter must never leak into rendered HTML
      expect(compiled.html).not.toContain('title:')
      expect(compiled.html).not.toContain('---')
      expect(compiled.html).toContain('<h1')
      // Original source remains preserved on `file.data.originalSource` even after `process()` replaces `file.value`
      expect(file.data.originalSource).toBe(c.content.replace(/^\uFEFF/, ''))
    }
  })
})

describe('Pipeline compilation, source positions, README diagnostics, and architecture', () => {
  it('excludes frontmatter from rendered HTML and reports accurate unshifted source positions', async () => {
    const dir = makeTempDir('slug-positions-')
    fs.mkdirSync(path.join(dir, 'posts'), {recursive: true})

    // Lines 1..6 are frontmatter; body starts on line 7
    const postLines = [
      '---', // 1
      'title: Positioned Post', // 2
      'published: 2024-05-01', // 3
      'modified: 2024-05-01', // 4
      'tags:', // 5
      '  - diagnostics', // 6
      '---', // 7
      '# Positioned Post', // 8
      '', // 9
      '![missing](../assets/missing.png)', // 10
      '', // 11
      '<img src="../../escape.png" alt="bad" />', // 12
      '', // 13
      '```mermaid', // 14
      'not_valid_mermaid >>>', // 15
      '```', // 16
    ]
    fs.writeFileSync(path.join(dir, 'posts', 'positions.md'), `${postLines.join('\n')}\n`)

    let thrown: unknown = null
    try {
      await compilePublication(
        {
          contentDir: dir,
          outputDir: path.join(dir, 'out'),
          baseUrl: 'https://octo.github.io',
          owner: 'octo',
          repo: 'octo.github.io',
          repoId: 1,
          sha: 'HEAD',
          timezone: 'UTC',
          comments: false,
        },
        {rawProfileFixture: MINIMAL_PROFILE},
      )
    } catch (err) {
      thrown = err
    }

    expect(thrown).toBeInstanceOf(BuildDiagnosticsError)
    const diags = (thrown as BuildDiagnosticsError).diagnostics
    const missingDiag = diags.find(d => d.code === 'MISSING_ASSET')
    const escapeDiag = diags.find(d => d.code === 'ASSET_ESCAPE')
    const mermaidDiag = diags.find(d => d.code === 'INVALID_MERMAID_DIAGRAM')

    expect(missingDiag).toMatchObject({
      file: 'posts/positions.md',
      line: 10,
      severity: 'error',
    })
    expect(escapeDiag).toMatchObject({
      file: 'posts/positions.md',
      line: 12,
      severity: 'error',
    })
    expect(mermaidDiag).toMatchObject({
      file: 'posts/positions.md',
      line: 14,
      severity: 'error',
    })
  }, 30_000)

  it('aggregates diagnostics across multiple files (including root README) before failing', async () => {
    const dir = makeTempDir('slug-agg-')
    fs.mkdirSync(path.join(dir, 'posts'), {recursive: true})

    fs.writeFileSync(
      path.join(dir, 'posts', 'bad-desc.md'),
      `---\npublished: 2024-01-01\nmodified: 2024-01-01\ndescription: "${'a'.repeat(1001)}"\n---\n# Bad Desc\n`,
    )
    fs.writeFileSync(path.join(dir, 'posts', 'bad-yaml.md'), '---\ntitle: [unclosed\n---\n# Bad YAML\n')
    // Root README frontmatter errors must NOT be silently discarded
    fs.writeFileSync(path.join(dir, 'slug.yml'), 'pages: [README.md]')
    fs.writeFileSync(path.join(dir, 'README.md'), '---\ntitle: Unterminated README frontmatter\n# Hello\n')

    let thrown: unknown = null
    try {
      await compilePublication(
        {
          contentDir: dir,
          outputDir: path.join(dir, 'out'),
          baseUrl: 'https://octo.github.io',
          owner: 'octo',
          repo: 'octo.github.io',
          repoId: 1,
          sha: 'HEAD',
          timezone: 'UTC',
          comments: false,
        },
        {rawProfileFixture: MINIMAL_PROFILE},
      )
    } catch (err) {
      thrown = err
    }

    expect(thrown).toBeInstanceOf(BuildDiagnosticsError)
    const diags = (thrown as BuildDiagnosticsError).diagnostics
    expect(diags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({file: 'posts/bad-desc.md', code: 'DESCRIPTION_TOO_LONG', line: 4}),
        expect.objectContaining({file: 'posts/bad-yaml.md', code: 'INVALID_FRONT_MATTER'}),
        expect.objectContaining({file: 'README.md', code: 'INVALID_FRONT_MATTER', line: 1}),
      ]),
    )
  })

  it('skips draft compilation completely even if draft body has broken assets or Mermaid, and compiles valid README with frontmatter', async () => {
    const dir = makeTempDir('slug-draft-readme-')
    fs.mkdirSync(path.join(dir, 'posts'), {recursive: true})

    // Draft with invalid local image & broken Mermaid: must never be compiled
    fs.writeFileSync(
      path.join(dir, 'posts', 'wip-draft.md'),
      '---\ndraft: true\n---\n# WIP\n\n![missing](../assets/nope.png)\n\n```mermaid\nbroken >>>\n```\n',
    )
    // Published post
    fs.writeFileSync(
      path.join(dir, 'posts', 'published-post.md'),
      '---\ntitle: Published Post\npublished: 2024-06-01T12:00:00Z\nmodified: 2024-06-02T12:00:00Z\n---\nBody paragraph without H1.\n',
    )
    // Valid root README with frontmatter
    fs.writeFileSync(path.join(dir, 'slug.yml'), 'pages: [README.md]')
    fs.writeFileSync(path.join(dir, 'README.md'), '---\ntitle: Welcome Home\n---\nHello from the root README.\n')

    const result = await compilePublication(
      {
        contentDir: dir,
        outputDir: path.join(dir, 'out'),
        baseUrl: 'https://octo.github.io/journal',
        owner: 'octo',
        repo: 'journal',
        repoId: 1,
        sha: 'HEAD',
        timezone: 'UTC',
        comments: false,
      },
      {rawProfileFixture: MINIMAL_PROFILE},
    )

    expect(result.mermaidLaunchCount).toBe(0)
    expect(result.model.articles).toHaveLength(1)
    expect(result.model.articles[0]!.title).toBe('Published Post')
    expect(result.model.articles[0]!.html).not.toContain('published:')
    expect(result.model.articles[0]!.html).toContain('<h1')

    expect(result.model.pages[0]?.sourcePath).toBe('README.md')
    expect(result.model.pages[0]!.title).toBe('Welcome Home')
    expect(result.model.pages[0]!.html).toContain('Hello from the root README.')
    expect(result.model.pages[0]!.html).not.toContain('title: Welcome Home')

    // Atom feed still reflects published article accurately
    expect(result.atomXml).toContain('<title>Published Post</title>')
    expect(result.atomXml).not.toContain('wip-draft')

    // PublicationModel must be plain serializable data (no VFile instances leaked)
    const roundTripped = JSON.parse(JSON.stringify(result.model))
    expect(roundTripped).toEqual(result.model)
  })

  it('exposes createMarkdownTransformProcessor separately from HTML stringification', async () => {
    const dir = makeTempDir('slug-hast-')
    const renderer = new LazyMermaidRenderer()
    const file = createMarkdownVFile('posts/hast.md', '---\ntitle: HAST Test\n---\n# HAST Test\n\nParagraph.\n')
    extractAndValidateFrontMatter(file)
    file.data.stem = 'hast'

    const processor = await createMarkdownTransformProcessor({
      contentDirReal: fs.realpathSync(dir),
      encodedBasePath: '',
      mermaidRenderer: renderer,
      insertMissingH1: true,
    })

    const mdast = processor.parse(file)
    const hast = await processor.run(mdast, file)
    expect(hast.type).toBe('root')
    expect(file.data.title).toBe('HAST Test')
    expect(file.data.description).toBe('Paragraph.')
    // `run()` transforms to HAST without serializing/overwriting `file.value`
    expect(String(file)).toBe(file.data.originalSource)
  })
})
