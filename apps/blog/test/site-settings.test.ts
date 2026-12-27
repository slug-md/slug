import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import {buildStaticSite} from '../scripts/build-site'
import {compilePublication} from '../src/build/compile-publication'
import type {RawGitHubProfilePayload} from '../src/build/github-profile'
import {BuildDiagnosticsError} from '../src/build/types'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

const NOASSERTION_PROFILE: RawGitHubProfilePayload = {
  user: {
    login: 'octo',
    name: 'Octo Cat',
    avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
    url: 'https://github.com/octo',
  },
  pinnedItems: [],
  repositories: [],
  // GitHub's GraphQL API returns NOASSERTION / Other for Creative Commons prose licenses
  repositoryLicense: {
    name: 'Other',
    spdxId: 'NOASSERTION',
    url: null,
  },
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, {recursive: true, force: true})
  }
})

describe('Site settings, slug.yml, CNAME, LICENSE detection, aliases, sitemap & full-HTML Atom', () => {
  it('loads slug.yml, auto-detects CNAME and Creative Commons LICENSE, compiles drafts/lang/toc:false/aliases, and emits sitemap.xml + Atom HTML', async () => {
    const contentDir = makeTempDir('slug-settings-content-')
    const publicDir = path.join(makeTempDir('slug-settings-out-'), 'pages')
    const outDir = publicDir + '-drafts'
    fs.mkdirSync(publicDir)
    fs.writeFileSync(path.join(publicDir, 'index.html'), 'Live site')
    fs.mkdirSync(path.join(contentDir, 'posts'), {recursive: true})

    fs.writeFileSync(path.join(contentDir, 'CNAME'), 'notes.example.org\n')
    fs.writeFileSync(
      path.join(contentDir, 'LICENSE'),
      'Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International Public License\nhttps://creativecommons.org/licenses/by-nc-sa/4.0/\n',
    )
    fs.writeFileSync(
      path.join(contentDir, 'slug.yml'),
      [
        'title: "Octo 笔记"',
        'lang: zh-cn',
        'timezone: "+08:00"',
        'comments:',
        '  origin: https://comments.example.org',
        '  category: blog-comments',
      ].join('\n'),
    )

    fs.writeFileSync(
      path.join(contentDir, 'posts', 'migrated-post.md'),
      [
        '---',
        'title: Migrated Article',
        'published: 2026-11-20',
        'modified: 2026-11-21',
        'toc: false',
        'aliases:',
        '  - /2024/05/old-link',
        '  - /legacy-dir/',
        '  - /posts/former-slug',
        '---',
        '# Migrated Article',
        '',
        '## Section One',
        '',
        'Body paragraph in Chinese site.',
      ].join('\n'),
    )

    fs.writeFileSync(
      path.join(contentDir, 'posts', 'preview-draft.md'),
      [
        '---',
        'title: Japanese Draft Note',
        'draft: true',
        'lang: ja',
        'published: 2026-11-22',
        'modified: 2026-11-22',
        '---',
        '# Japanese Draft Note',
        '',
        'Draft body previewed explicitly.',
      ].join('\n'),
    )

    const result = await buildStaticSite(
      {
        contentDir,
        outputDir: publicDir,
        drafts: true,
        owner: 'octo',
        repo: 'octo.github.io',
        sha: 'HEAD',
      },
      {rawProfileFixture: NOASSERTION_PROFILE},
    )

    expect(result.model.site.baseUrl).toBe('https://notes.example.org')
    expect(result.model.site.title).toBe('Octo 笔记')
    expect(result.model.site.lang).toBe('zh-CN')
    expect(result.model.site.timezone).toBe('+08:00')
    expect(result.model.site.comments).toBe(true)
    expect(result.model.site.commentsOrigin).toBe('https://comments.example.org')
    expect(result.model.site.discussionCategory).toBe('blog-comments')
    expect(result.model.site.license).toEqual({
      name: 'CC BY-NC-SA 4.0',
      spdxId: 'CC-BY-NC-SA-4.0',
      url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
    })

    expect(result.summary.outputDir).toBe(outDir)
    expect(fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8')).toBe('Live site')
    expect(fs.readdirSync(publicDir)).toEqual(['index.html'])
    expect(result.model.articles).toHaveLength(2)
    const migrated = result.model.articles.find(a => a.stem === 'migrated-post')!
    expect(migrated.toc).toBeUndefined()

    // Check rendered HTML lang, custom site title, and profile sidebar kept when toc: false
    const migratedHtml = fs.readFileSync(path.join(outDir, 'posts', 'migrated-post.html'), 'utf-8')
    expect(migratedHtml).toContain('lang="zh-CN"')
    expect(migratedHtml).toContain('<title>Migrated Article · Octo 笔记</title>')
    expect(migratedHtml).toContain('data-profile-sidebar="true"')

    const draftHtml = fs.readFileSync(path.join(outDir, 'posts', 'preview-draft.html'), 'utf-8')
    expect(draftHtml).toContain('lang="ja"')
    expect(draftHtml).not.toContain('https://comments.example.org/thread/')
    expect(migratedHtml).toContain('https://comments.example.org/thread/')
    expect(migratedHtml).toMatch(/<iframe\b[^>]*title="评论"/)
    expect(migratedHtml).toContain('lang=zh-Hans')
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'comments.json'), 'utf8'))
    expect(Object.keys(manifest.articles)).toEqual(['/posts/migrated-post'])

    // Check generated static HTML alias redirects
    for (const relAlias of ['2024/05/old-link.html', 'legacy-dir/index.html', 'posts/former-slug.html']) {
      const aliasHtml = fs.readFileSync(path.join(outDir, relAlias), 'utf-8')
      expect(aliasHtml).toContain('<link rel="canonical" href="https://notes.example.org/posts/migrated-post">')
      expect(aliasHtml).toContain('url=/posts/migrated-post"')
    }

    // Check full-HTML Atom <content type="html"> + xml:base + xml:lang and sitemap.xml
    const feedXml = fs.readFileSync(path.join(outDir, 'feed.xml'), 'utf-8')
    expect(feedXml).toContain('xml:lang="zh-CN"')
    expect(feedXml).toContain('<title>Octo 笔记</title>')
    expect(feedXml).toContain('<content type="html">')
    expect(feedXml).toContain('xml:base="https://notes.example.org/posts/migrated-post"')
    expect(feedXml).toContain('xml:lang="ja"')

    const sitemapXml = fs.readFileSync(path.join(outDir, 'sitemap.xml'), 'utf-8')
    expect(sitemapXml).toContain('<loc>https://notes.example.org/</loc>')
    expect(sitemapXml).toContain('<loc>https://notes.example.org/posts/migrated-post</loc>')
    expect(sitemapXml).toContain('<loc>https://notes.example.org/posts/preview-draft</loc>')
  }, 60_000)

  it('resolves SPDX license IDs directly and rejects colliding or reserved aliases and invalid config keys', async () => {
    const dir = makeTempDir('slug-spdx-')
    fs.mkdirSync(path.join(dir, 'posts'), {recursive: true})
    fs.writeFileSync(
      path.join(dir, 'posts', 'one.md'),
      '---\npublished: 2026-10-01\nmodified: 2026-10-01\naliases:\n  - /posts/two\n  - /feed.xml\n---\n# One\n',
    )
    fs.writeFileSync(
      path.join(dir, 'posts', 'two.md'),
      '---\npublished: 2026-10-02\nmodified: 2026-10-02\n---\n# Two\n',
    )

    let err: unknown = null
    try {
      await compilePublication(
        {
          contentDir: dir,
          outputDir: path.join(dir, 'out'),
          baseUrl: 'https://octo.github.io',
          owner: 'octo',
          repo: 'octo.github.io',
          sha: 'HEAD',
          license: 'CC-BY-4.0',
        },
        {rawProfileFixture: NOASSERTION_PROFILE},
      )
    } catch (caught) {
      err = caught
    }

    expect(err).toBeInstanceOf(BuildDiagnosticsError)
    const codes = (err as BuildDiagnosticsError).diagnostics.map(d => d.code)
    expect(codes).toContain('INVALID_ALIAS')
    expect(codes).toContain('DUPLICATE_ALIAS')

    // Valid SPDX license string resolves canonical name + URL
    fs.writeFileSync(
      path.join(dir, 'posts', 'one.md'),
      '---\npublished: 2026-10-01\nmodified: 2026-10-01\n---\n# One\n',
    )
    const ok = await compilePublication(
      {
        contentDir: dir,
        outputDir: path.join(dir, 'out'),
        baseUrl: 'https://octo.github.io',
        owner: 'octo',
        repo: 'octo.github.io',
        sha: 'HEAD',
        license: 'CC-BY-4.0',
      },
      {rawProfileFixture: NOASSERTION_PROFILE},
    )
    expect(ok.model.site.license).toEqual({
      name: 'CC BY 4.0',
      spdxId: 'CC-BY-4.0',
      url: 'https://creativecommons.org/licenses/by/4.0/',
    })

    // Unknown key in slug.yml fails closed with INVALID_SITE_CONFIG and line/column + typo hint
    fs.writeFileSync(path.join(dir, 'slug.yml'), 'title: Valid\ncomments-origin: https://comments.example.org\n')
    let cfgErr: unknown = null
    try {
      await compilePublication(
        {
          contentDir: dir,
          outputDir: path.join(dir, 'out'),
          baseUrl: 'https://octo.github.io',
          owner: 'octo',
          repo: 'octo.github.io',
          sha: 'HEAD',
        },
        {rawProfileFixture: NOASSERTION_PROFILE},
      )
    } catch (caught) {
      cfgErr = caught
    }
    expect(cfgErr).toBeInstanceOf(BuildDiagnosticsError)
    const cfgDiag = (cfgErr as BuildDiagnosticsError).diagnostics[0]!
    expect(cfgDiag).toMatchObject({
      file: 'slug.yml',
      field: 'comments-origin',
      code: 'INVALID_SITE_CONFIG',
      line: 2,
      column: 1,
    })
    expect(cfgDiag.message).toContain('Did you mean "commentsOrigin"?')

    // $schema in slug.json is accepted cleanly, while unknown nested license/comments keys fail with hints
    fs.rmSync(path.join(dir, 'slug.yml'))
    fs.writeFileSync(
      path.join(dir, 'slug.json'),
      JSON.stringify({$schema: './slug.schema.json', title: 'Schema Site'}, null, 2),
    )
    const withSchema = await compilePublication(
      {
        contentDir: dir,
        outputDir: path.join(dir, 'out'),
        baseUrl: 'https://octo.github.io',
        owner: 'octo',
        repo: 'octo.github.io',
        sha: 'HEAD',
      },
      {rawProfileFixture: NOASSERTION_PROFILE},
    )
    expect(withSchema.model.site.title).toBe('Schema Site')

    fs.writeFileSync(
      path.join(dir, 'slug.json'),
      JSON.stringify({license: {name: 'MIT', link: 'https://opensource.org/licenses/MIT'}}, null, 2),
    )
    await expect(
      compilePublication(
        {
          contentDir: dir,
          outputDir: path.join(dir, 'out'),
          baseUrl: 'https://octo.github.io',
          owner: 'octo',
          repo: 'octo.github.io',
          sha: 'HEAD',
        },
        {rawProfileFixture: NOASSERTION_PROFILE},
      ),
    ).rejects.toThrow(/Did you mean "url"\?/)
  })
})
