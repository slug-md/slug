import {buildSearchIndex} from '../src/build/search-index'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const {parseCounter} = vi.hoisted(() => ({
  parseCounter: {count: 0},
}))

vi.mock('remark-parse', async importOriginal => {
  const actual = await importOriginal<typeof import('remark-parse')>()
  const realRemarkParse = actual.default
  function countedRemarkParse(this: unknown, ...args: unknown[]) {
    const result = (realRemarkParse as (...a: unknown[]) => unknown).apply(this, args)
    const self = this as {parser?: (...p: unknown[]) => unknown}
    if (typeof self.parser === 'function') {
      const originalParser = self.parser
      self.parser = function countedParser(this: unknown, ...parserArgs: unknown[]) {
        parseCounter.count += 1
        return originalParser.apply(this, parserArgs)
      }
    }
    return result
  }
  return {
    ...actual,
    default: countedRemarkParse,
  }
})

import {publicationManifests} from '../src/build/article-groups'
import {compilePublication} from '../src/build/compile-publication'
import {extractAndValidateFrontMatter} from '../src/build/front-matter'
import type {RawGitHubProfilePayload} from '../src/build/github-profile'
import {BuildDiagnosticsError} from '../src/build/types'
import {createMarkdownVFile} from '../src/build/vfile'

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

beforeEach(() => {
  parseCounter.count = 0
})

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true})
  }
})

describe('Single-parse regression guarantees', () => {
  it('builds Pagefind from already compiled documents without parsing Markdown again', async () => {
    const dir = makeTempDir('slug-tree-parse-')
    fs.mkdirSync(path.join(dir, 'docs'))
    fs.writeFileSync(path.join(dir, 'slug.yml'), 'sections: {docs: tree}')
    fs.writeFileSync(path.join(dir, 'docs/index.md'), '# Manual')
    fs.writeFileSync(path.join(dir, 'docs/entry.md'), '# Guide\n\nSearchable prose')
    fs.writeFileSync(path.join(dir, 'docs/hidden.md'), '---\ndraft: true\n---\nPrivate')
    const {model} = await compilePublication({
      contentDir: dir, outputDir: path.join(dir, 'out'), baseUrl: 'https://octo.github.io',
      owner: 'octo', repo: 'octo.github.io', sha: 'HEAD', timezone: 'UTC',
    }, {rawProfileFixture: MINIMAL_PROFILE})
    const {files} = await buildSearchIndex(model)
    expect(files.some(file => file.path.endsWith('.pf_index'))).toBe(true)
    expect(parseCounter.count).toBe(2)
  })

  it('never invokes remark-parse during frontmatter extraction', () => {
    const samples = [
      '---\ntitle: Hello\npublished: 2024-05-01\n---\n# Hello\n',
      '# No frontmatter\n\nBody.\n',
      '---\n---\n# Empty\n',
      '---\ntitle: [malformed\n---\n# Malformed\n',
      '---\ntitle: Unterminated\n# Body\n',
    ]

    for (const [i, sample] of samples.entries()) {
      const file = createMarkdownVFile(`posts/sample-${i}.md`, sample)
      extractAndValidateFrontMatter(file)
    }

    expect(parseCounter.count).toBe(0)
  })

  it('parses each admitted document and README exactly once, and never parses drafts', async () => {
    const dir = makeTempDir('slug-single-parse-')
    fs.mkdirSync(path.join(dir, 'posts'), {recursive: true})

    fs.writeFileSync(
      path.join(dir, 'posts', 'post-one.md'),
      '---\ntitle: One\ntranslationKey: one\npublished: 2024-05-01\nmodified: 2024-05-01\n---\n# One\n\nBody 1.\n',
    )
    fs.writeFileSync(
      path.join(dir, 'posts', 'post-two.md'),
      '---\ntitle: Un\nlang: fr\ntranslationKey: one\npublished: 2024-05-02\nmodified: 2024-05-02\n---\n# Un\n\nTexte.\n',
    )
    fs.writeFileSync(
      path.join(dir, 'posts', 'draft-post.md'),
      '---\ndraft: true\nlang: de\ntranslationKey: one\ntitle: Draft\n---\n# Draft\n\nShould never be parsed.\n',
    )
    fs.writeFileSync(path.join(dir, 'slug.yml'), 'pages: [README.md]\ncommunity: true')
    fs.writeFileSync(path.join(dir, 'README.md'), '---\ntitle: Root\n---\n# Root README\n')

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

    expect(result.model.articles).toHaveLength(2)
    const emitted: string[] = []
    const manifests = publicationManifests(result.model, file => emitted.push(file))
    expect(JSON.parse(manifests['community.json']!).articles).toHaveLength(1)
    expect(emitted).toHaveLength(1)
    for (const article of result.model.articles) {
      expect(article.translations?.map(version => version.lang)).toEqual(['en', 'fr'])
    }
    expect(result.model.pages[0]?.sourcePath).toBe('README.md')
    expect(result.model.profileReadme).toBeNull()
    // Exactly 2 admitted posts + 1 README = 3 full Markdown parses; 0 parses for the draft
    expect(parseCounter.count).toBe(3)

    // When a GitHub profile README is present, it is parsed exactly once too
    parseCounter.count = 0
    const withProfileReadme = await compilePublication(
      {
        contentDir: dir,
        outputDir: path.join(dir, 'out-2'),
        baseUrl: 'https://octo.github.io',
        owner: 'octo',
        repo: 'octo.github.io',
        repoId: 1,
        sha: 'HEAD',
        timezone: 'UTC',
        comments: false,
      },
      {
        rawProfileFixture: {
          ...MINIMAL_PROFILE,
          profileReadme: {
            repo: 'octo',
            defaultBranch: 'main',
            filename: 'README.md',
            markdown: '### Hello from profile README\n',
          },
        },
      },
    )
    expect(withProfileReadme.model.profileReadme).not.toBeNull()
    // 2 admitted posts + 1 repo README + 1 profile README = 4 full Markdown parses
    expect(parseCounter.count).toBe(4)
  })

  it('fails fast on frontmatter validation errors with zero Markdown parses', async () => {
    const dir = makeTempDir('slug-failfast-parse-')
    fs.mkdirSync(path.join(dir, 'posts'), {recursive: true})
    fs.writeFileSync(
      path.join(dir, 'posts', 'bad.md'),
      '---\npublished: not-a-valid-date\nmodified: 2024-05-01\n---\n# Bad\n',
    )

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
    ).rejects.toThrow(BuildDiagnosticsError)

    expect(parseCounter.count).toBe(0)
  })
})
