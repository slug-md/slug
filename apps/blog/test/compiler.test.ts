import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import {compilePublication} from '../src/build/compile-publication'
import type {RawGitHubProfilePayload} from '../src/build/github-profile'
import {BuildDiagnosticsError} from '../src/build/types'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

// Valid 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)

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

describe('B3, B4, B6 · Discovery, sanitization, descriptions, assets, math, and lazy Mermaid', () => {
  it('applies admission rules (drafts, dotfiles, nested folders, Draft tag) and skips launching Mermaid when unused', async () => {
    const dir = makeTempDir('slug-admit-')
    fs.mkdirSync(path.join(dir, 'posts', 'nested'), {recursive: true})

    fs.writeFileSync(
      path.join(dir, 'posts', '.hidden-dotfile.md'),
      '---\npublished: 2024-01-01\nmodified: 2024-01-01\n---\n# Hidden\n',
    )
    fs.writeFileSync(path.join(dir, 'posts', 'actual-draft.md'), '---\ndraft: true\n---\n# Draft Post\n')
    fs.writeFileSync(
      path.join(dir, 'posts', 'nested', 'ignored.md'),
      '---\npublished: 2024-01-01\nmodified: 2024-01-01\n---\n# Nested\n',
    )
    fs.writeFileSync(
      path.join(dir, 'posts', 'Tagged-Draft.MD'),
      '---\npublished: 2024-05-01\nmodified: 2024-05-01\ntags:\n  - Draft\n  - Notes\n---\nPlain body text without H1.\n',
    )

    const result = await compilePublication(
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

    expect(result.model.articles).toHaveLength(1)
    expect(result.model.articles[0]!.stem).toBe('Tagged-Draft')
    expect(result.model.articles[0]!.tags).toEqual(['Draft', 'Notes'])
    expect(result.model.articles[0]!.title).toBe('Tagged Draft')
    expect(result.model.articles[0]!.html).toContain('<h1')
    expect(result.mermaidLaunchCount).toBe(0)
    expect(result.mermaidRenderCount).toBe(0)
  })

  it('rejects escaping symlinks and duplicate normalized slugs', async () => {
    const dir = makeTempDir('slug-escape-')
    fs.mkdirSync(path.join(dir, 'posts'), {recursive: true})
    const outsideFile = path.join(makeTempDir('slug-outside-'), 'secret.md')
    fs.writeFileSync(outsideFile, '---\npublished: 2024-01-01\nmodified: 2024-01-01\n---\n# Escape\n')
    fs.symlinkSync(outsideFile, path.join(dir, 'posts', 'escape.md'))

    await expect(
      compilePublication(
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
      ),
    ).rejects.toThrow(/SYMLINK_ESCAPE/)

    // Also test case-only collision when filesystem supports case sensitivity
    const cDir = makeTempDir('slug-collide-')
    fs.mkdirSync(path.join(cDir, 'posts'), {recursive: true})
    fs.writeFileSync(
      path.join(cDir, 'posts', 'Alpha.md'),
      '---\npublished: 2024-01-01\nmodified: 2024-01-01\n---\n# One\n',
    )
    let createdBoth = false
    try {
      fs.writeFileSync(
        path.join(cDir, 'posts', 'alpha.MD'),
        '---\npublished: 2024-01-01\nmodified: 2024-01-01\n---\n# Two\n',
        {flag: 'wx'},
      )
      createdBoth = true
    } catch {
      // Case-insensitive filesystem cannot create both Alpha.md and alpha.MD
    }
    if (createdBoth) {
      await expect(
        compilePublication(
          {
            contentDir: cDir,
            outputDir: path.join(cDir, 'out'),
            baseUrl: 'https://octo.github.io',
            owner: 'octo',
            repo: 'octo.github.io',
            repoId: 1,
            sha: 'HEAD',
            timezone: 'UTC',
            comments: false,
          },
          {rawProfileFixture: MINIMAL_PROFILE},
        ),
      ).rejects.toThrow(/DUPLICATE_OUTPUT_PATH/)
    }
  })

  it('compiles GFM, safe/unsafe raw HTML, GitHub refs, emoji, math, known/unknown code, local image alt text, descriptions, and light/dark Mermaid', async () => {
    const dir = makeTempDir('slug-b6-')
    fs.mkdirSync(path.join(dir, 'posts'), {recursive: true})
    fs.mkdirSync(path.join(dir, 'assets', 'img'), {recursive: true})
    fs.writeFileSync(path.join(dir, 'assets', 'img', 'pixel.png'), TINY_PNG)

    const validLongAuthoredDesc = `Quotes "here" & Unicode 猫 — ${'a'.repeat(320)}`
    const longProse = `${'Word '.repeat(80)}end.`

    fs.writeFileSync(
      path.join(dir, 'posts', 'rich-fixture.md'),
      `---
title: Rich Fixture
description: '${validLongAuthoredDesc}'
published: 2024-05-01T00:00:00Z
modified: 2024-05-02T00:00:00Z
---
# Rich Fixture

| Col A | Col B |
| --- | --- |
| 1 | 2 |

- [x] Done task
- [ ] Todo task

See #42 and :rocket: and inline math $E = mc^2$ and color \`#0969da\` and \`rgb(9, 105, 218)\`.

> [!NOTE]
> Important callout content.

> [!CAUTION]
> Be careful here.

<details><summary>Safe HTML</summary><p>Allowed content</p></details>
<script>alert('xss')</script>
<a href="javascript:alert(1)">Bad link</a>
<img src="../assets/img/pixel.png" alt="Exact Author Alt Text" />

\`\`\`ts
const answer: number = 42
\`\`\`

\`\`\`unknownlangxyz
plain unknown language text <not-a-tag>
\`\`\`

\`\`\`mermaid
graph LR
  A[Start] --> B[End]
\`\`\`
`,
    )

    fs.writeFileSync(
      path.join(dir, 'posts', 'auto-desc.md'),
      `---
published: 2024-05-03T00:00:00Z
modified: 2024-05-03T00:00:00Z
description: "   "
---
# Auto Description Heading

\`\`\`js
const ignoredInDescription = true
\`\`\`

${longProse}
`,
    )

    const result = await compilePublication(
      {
        contentDir: dir,
        outputDir: path.join(dir, 'out'),
        baseUrl: 'https://octo.github.io/journal',
        owner: 'octo',
        repo: 'journal',
        repoId: 42,
        sha: 'HEAD',
        timezone: 'UTC',
        comments: false,
      },
      {rawProfileFixture: MINIMAL_PROFILE},
    )

    const rich = result.model.articles.find(a => a.stem === 'rich-fixture')!
    expect(rich.description).toBe(validLongAuthoredDesc)
    expect(rich.html).toContain('<table>')
    expect(rich.html).toContain('type="checkbox"')
    expect(rich.html).toContain('https://github.com/octo/journal/issues/42')
    expect(rich.html).toContain('🚀')
    expect(rich.html).toContain('<mjx-container')
    expect(rich.html).toContain('<details>')
    expect(rich.html).not.toContain('<script')
    expect(rich.html).not.toContain('javascript:')
    expect(rich.html).toContain('alt="Exact Author Alt Text"')
    expect(rich.html).toContain('src="/journal/assets/img/pixel.png"')
    expect(rich.html).toContain('width="1"')
    expect(rich.html).toContain('height="1"')
    expect(rich.html).toContain('class="pl-k"')
    expect(rich.html).toContain('plain unknown language text &#x3C;not-a-tag>')
    expect(rich.html).not.toContain('<not-a-tag>')
    expect(rich.html).toContain('class="anchor"')
    expect(rich.html).toContain('class="octicon octicon-link"')
    expect(rich.html).toContain('class="markdown-alert markdown-alert-note"')
    expect(rich.html).toContain('class="markdown-alert markdown-alert-caution"')
    expect(rich.html).toContain('class="octicon octicon-info mr-2"')
    expect(rich.html).toContain(
      'class="ml-1 d-inline-block border circle color-border-subtle" style="background-color: #0969da; height: 8px; width: 8px;"',
    )
    expect(rich.html).toContain(
      'class="ml-1 d-inline-block border circle color-border-subtle" style="background-color: rgb(9, 105, 218); height: 8px; width: 8px;"',
    )
    expect(rich.html).toContain('dir="auto"')
    expect(rich.html).toContain('notranslate')
    expect(rich.html).toContain('data-mermaid-diagram="true"')
    expect(rich.html).toContain('mermaid-diagram-light')
    expect(rich.html).toContain('mermaid-diagram-dark')
    expect(rich.html).toContain('>Start<')
    expect(rich.html).toContain('>End<')
    expect(rich.html).not.toContain('<foreignObject')
    expect(rich.assets).toEqual(['assets/img/pixel.png'])
    expect(result.mermaidLaunchCount).toBe(1)
    expect(result.mermaidRenderCount).toBe(1)

    const autoDesc = result.model.articles.find(a => a.stem === 'auto-desc')!
    expect(Array.from(autoDesc.description).length).toBe(280)
    expect(autoDesc.description.endsWith('…')).toBe(true)
    expect(autoDesc.description).not.toContain('ignoredInDescription')
  }, 30_000)

  it('rejects oversized author descriptions, missing assets, escaping assets, and invalid Mermaid diagrams', async () => {
    const dir1 = makeTempDir('slug-desc-err-')
    fs.mkdirSync(path.join(dir1, 'posts'), {recursive: true})
    fs.writeFileSync(
      path.join(dir1, 'posts', 'too-long.md'),
      `---\npublished: 2024-01-01\nmodified: 2024-01-01\ndescription: "${'x'.repeat(1001)}"\n---\n# Too Long\n`,
    )
    await expect(
      compilePublication(
        {
          contentDir: dir1,
          outputDir: path.join(dir1, 'out'),
          baseUrl: 'https://octo.github.io',
          owner: 'octo',
          repo: 'octo.github.io',
          repoId: 1,
          sha: 'HEAD',
          timezone: 'UTC',
          comments: false,
        },
        {rawProfileFixture: MINIMAL_PROFILE},
      ),
    ).rejects.toThrow(/DESCRIPTION_TOO_LONG/)

    const dir2 = makeTempDir('slug-asset-err-')
    fs.mkdirSync(path.join(dir2, 'posts'), {recursive: true})
    fs.writeFileSync(
      path.join(dir2, 'posts', 'bad-assets.md'),
      '---\npublished: 2024-01-01\nmodified: 2024-01-01\n---\n# Bad Assets\n\n![missing](../assets/nope.png)\n![escape](../../outside.png)\n',
    )
    let assetErr: unknown = null
    try {
      await compilePublication(
        {
          contentDir: dir2,
          outputDir: path.join(dir2, 'out'),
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
      assetErr = err
    }
    expect(assetErr).toBeInstanceOf(BuildDiagnosticsError)
    const codes = (assetErr as BuildDiagnosticsError).diagnostics.map(d => d.code)
    expect(codes).toContain('MISSING_ASSET')
    expect(codes).toContain('ASSET_ESCAPE')

    const dir3 = makeTempDir('mermaid-diagram-err-')
    fs.mkdirSync(path.join(dir3, 'posts'), {recursive: true})
    fs.writeFileSync(
      path.join(dir3, 'posts', 'bad-mermaid.md'),
      '---\npublished: 2024-01-01\nmodified: 2024-01-01\n---\n# Bad Diagram\n\n```mermaid\nnot_a_valid_diagram_type >>> ???\n```\n',
    )
    await expect(
      compilePublication(
        {
          contentDir: dir3,
          outputDir: path.join(dir3, 'out'),
          baseUrl: 'https://octo.github.io',
          owner: 'octo',
          repo: 'octo.github.io',
          repoId: 1,
          sha: 'HEAD',
          timezone: 'UTC',
          comments: false,
        },
        {rawProfileFixture: MINIMAL_PROFILE},
      ),
    ).rejects.toThrow(/INVALID_MERMAID_DIAGRAM/)
  }, 30_000)

  it('compiles GitHub profile README with remote GitHub asset/link rewriting, sanitization, arbitrary frontmatter, and resilient Mermaid', async () => {
    const dir = makeTempDir('slug-profile-readme-')
    fs.mkdirSync(path.join(dir, 'posts'), {recursive: true})

    const profileWithReadme: RawGitHubProfilePayload = {
      ...MINIMAL_PROFILE,
      profileReadme: {
        repo: 'octo',
        isPrivate: false,
        defaultBranch: 'main',
        filename: 'README.md',
        url: 'https://github.com/octo/octo/blob/main/README.md',
        markdown: `---
custom_key: ignored-by-slug
---
<div align="center">

### Hi there :wave:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./img/hero%20dark.png 1x, ./img/hero-dark@2x.png 2x">
  <img alt="Hero" src="./img/hero light.png">
</picture>

</div>

![Dark only](assets/badge.svg#gh-dark-mode-only)
![Light only](/assets/badge-light.svg#gh-light-mode-only)

Read my [Bio](./docs/bio.md#intro) or see #7.
<script>alert('xss')</script>
<a href="javascript:alert(1)">Bad</a>

\`\`\`mermaid
not_a_valid_diagram >>> ???
\`\`\`
`,
      },
    }

    const result = await compilePublication(
      {
        contentDir: dir,
        outputDir: path.join(dir, 'out'),
        baseUrl: 'https://octo.github.io/journal',
        owner: 'octo',
        repo: 'journal',
        sha: 'HEAD',
        timezone: 'UTC',
        comments: false,
      },
      {rawProfileFixture: profileWithReadme},
    )

    const pr = result.model.profileReadme
    expect(pr).not.toBeNull()
    expect(pr!.owner).toBe('octo')
    expect(pr!.repo).toBe('octo')
    expect(pr!.filename).toBe('README.md')
    expect(pr!.url).toBe('https://github.com/octo/octo/blob/main/README.md')
    expect(pr!.html).toContain('align="center"')
    expect(pr!.html).toContain('👋')
    expect(pr!.html).toContain(
      'srcset="https://raw.githubusercontent.com/octo/octo/main/img/hero%20dark.png 1x, https://raw.githubusercontent.com/octo/octo/main/img/hero-dark%402x.png 2x"',
    )
    expect(pr!.html).toContain('src="https://raw.githubusercontent.com/octo/octo/main/img/hero%20light.png"')
    expect(pr!.html).toContain('src="https://raw.githubusercontent.com/octo/octo/main/assets/badge.svg#gh-dark-mode-only"')
    expect(pr!.html).toContain('src="https://raw.githubusercontent.com/octo/octo/main/assets/badge-light.svg#gh-light-mode-only"')
    expect(pr!.html).toContain('href="https://github.com/octo/octo/blob/main/docs/bio.md#intro"')
    expect(pr!.html).toContain('https://github.com/octo/octo/issues/7')
    expect(pr!.html).not.toContain('<script')
    expect(pr!.html).not.toContain('javascript:')
    // Invalid Mermaid in a remote profile README falls back cleanly to a code block instead of failing the blog build
    expect(pr!.html).toContain('<code class="language-mermaid notranslate">')
  }, 30_000)
})

describe('public slug resolution', () => {
  async function compile(posts: Record<string, string>) {
    const dir = makeTempDir('slug-route-')
    fs.mkdirSync(path.join(dir, 'posts'))
    for (const [name, content] of Object.entries(posts)) {
      fs.writeFileSync(path.join(dir, 'posts', name), '---\npublished: 2025-01-01\nmodified: 2025-01-01\n' + content)
    }
    return compilePublication({
      contentDir: dir, outputDir: path.join(dir, 'out'), baseUrl: 'https://octo.github.io/journal',
      owner: 'octo', repo: 'journal', sha: 'HEAD', timezone: 'UTC', comments: false,
    }, {rawProfileFixture: MINIMAL_PROFILE})
  }

  it('resolves source links to public routes and infers the title from the original filename', async () => {
    const {model} = await compile({
      '2025-01-01-Source-name.md': 'slug: "C++ %41#?"\n---\n> # Quoted heading',
      'index-post.md': '---\n[Read](./2025-01-01-Source-name.md?x=1#details)',
    })
    const route = '/journal/posts/C%2B%2B%20%2541%23%3F'
    expect(model.articles.find(a => a.filename.startsWith('2025'))).toMatchObject({
      title: 'Source name', stem: 'C++ %41#?', encodedPath: route,
    })
    expect(model.articles.find(a => a.stem === 'index-post')?.html).toContain(route + '?x=1#details')
  })

  it.each(['""', '123', 'null', '" spaced "', '".."', '"a/b"', '"a\\b"', '"a\\n"'])('rejects slug %s', async slug => {
    await expect(compile({'post.md': 'slug: ' + slug + '\n---'})).rejects.toThrow(/INVALID_FRONT_MATTER/)
  })

  it('checks alias conflicts against the final slug', async () => {
    await expect(compile({'one.md': 'slug: moved\n---', 'two.md': 'aliases: [/posts/moved]\n---'})).rejects.toThrow(/DUPLICATE_ALIAS/)
  })

  it.each(['É', 'e\u0301'])('rejects normalized or case-colliding routes %s', async slug => {
    await expect(compile({'one.md': 'slug: é\n---', 'two.md': 'slug: ' + slug + '\n---'})).rejects.toThrow(/DUPLICATE_OUTPUT_PATH/)
  })
})
