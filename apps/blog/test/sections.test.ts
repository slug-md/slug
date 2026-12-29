import {loadRepositorySiteConfig} from '../src/build/site-config'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {compilePublication} from '../src/build/compile-publication'
import {archiveGroups, countPosts, publicationManifests} from '../src/build/article-groups'
import {publicationImages} from '../src/build/assets'
import {copyPublicationAssets} from '../scripts/copy-assets'
import {
  COMMUNITY_IMAGE_MAX_BYTES,
  communityArticlePath,
  communityManifestPartPath,
  parseCommunityBody,
  parseCommunityManifest,
  parseCommunityRoot,
} from '@slug/contract'
import {previewRoutes} from '../scripts/check'
import {buildSearchIndex, searchDocuments} from '../src/build/search-index'
import {treeNavigation} from '../src/lib/tree-navigation'
import {PAGE_SIZE, pageDirectory} from '../src/lib/pagination'
import {verifyPagesArtifact} from '../src/build/verify-artifact'
import {BuildDiagnosticsError} from '../src/build/types'
import type {OctokitLike} from '../src/build/github-profile'
import {buildStaticSite, resolveCliBuildConfig} from '../scripts/build-site'
import {prepareDevPublication} from '../scripts/prepare-dev'

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'slug-sections-'))
})
afterEach(() => fs.rmSync(root, {recursive: true, force: true}))
function write(name: string, body: string) {
  fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true})
  fs.writeFileSync(path.join(root, name), body)
}
function config() {
  return {
    contentDir: root,
    outputDir: path.join(root, 'out'),
    owner: 'octo',
    repo: 'journal',
    sha: 'HEAD',
    timezone: 'UTC',
    baseUrl: 'https://octo.github.io/journal',
    profileFixturePath: path.resolve(import.meta.dirname, '../fixtures/sample-profile.json'),
  }
}
const dated = '---\npublished: 2026-01-01\nmodified: 2026-01-01\n---\n'

it('exports separate archives, an undated page, links, aliases and an ordered menu under a Pages prefix', async () => {
  write(
    'slug.yml',
    `sections:
  blog: {kind: posts, title: Writing}
  notes: {kind: posts, feed: false}
pages: [uses.md, hidden.md]
nav: [/, /blog, {path: /uses, label: Tools, icon: arrow-right}, /notes]
`,
  )
  write(
    'posts/index.md',
    '---\ntitle: Essays\naliases: [/writing]\n---\nArchive introduction. [First article](same.md)',
  )
  write('blog/index.md', 'A collection of stories. [Essays](../posts/index.md)')
  write('blog/same.md', dated + '# Blog story\n\n[Tools](../uses.md#editor)')
  write('notes/same.md', dated + '# Note\n\nSome notes')
  write('posts/same.md', dated + '# Legacy\n\nOriginal')
  write('uses.md', '---\naliases: [/kit]\n---\n# Uses\n\n[Story](blog/same.md)\n\n## Editor')
  write('hidden.md', '---\ndraft: true\n---\n# Draft')
  write('SECURITY.md', '# Internal')
  const {model, atomXml, sitemapXml} = await buildStaticSite({
    ...config(),
    comments: true,
    commentsOrigin: 'https://comments.example.org',
  })
  const read = (name: string) => fs.readFileSync(path.join(root, 'out', name), 'utf8')
  expect(model.nav.map(n => n.label)).toEqual(['Home', 'Writing', 'Tools', 'Notes'])
  expect(model.pages.filter(p => !p.sectionIndex).map(p => p.stem)).toEqual(['uses'])
  expect(model.nav[1]?.count).toBe(1)
  expect(model.nav[2]?.iconSvg).toContain('octicon-arrow-right')
  const home = read('index.html')
  expect(home).toContain('octicon-book"')
  expect(home).toContain('octicon-log"')
  expect(home).toContain('octicon-arrow-right"')
  expect(read('index.txt')).toContain('home')
  expect(read('posts/index.html')).toContain('Archive introduction.')
  expect(read('blog/index.html')).toContain('href="/journal/posts/"')
  expect(read('writing.html')).toContain('https://octo.github.io/journal/posts/')
  expect(atomXml).not.toContain('Archive introduction.')
  expect(sitemapXml.match(/<loc>https:\/\/octo.github.io\/journal\/posts\/<\/loc>/g)).toHaveLength(1)
  expect(sitemapXml).not.toContain('/index</loc>')
  expect(model.articles.map(a => a.section)).toEqual(['blog', 'notes', 'posts'])
  expect(read('blog/index.html')).toContain('href="/journal/blog/same"')
  expect(read('posts/index.html')).not.toContain('href="/journal/blog/same"')
  expect(read('notes/index.html')).toContain('href="/journal/notes/same"')
  expect(read('blog/same.html')).toContain('href="/journal/uses#editor"')
  expect(read('uses.html')).toContain('href="/journal/blog/same"')
  expect(read('kit.html')).toContain('https://octo.github.io/journal/uses')
  expect(read('index.html')).toContain('href="/journal/notes/same"')
  expect(Object.keys(JSON.parse(read('comments.json')).articles)).toEqual(['/journal/posts/same'])
  expect(atomXml).toContain('<id>https://octo.github.io/journal/blog/same</id>')
  expect(atomXml).not.toContain('/notes/same')
  expect(sitemapXml).toContain('/journal/notes/')
  expect(sitemapXml).toContain('/journal/uses</loc></url>')

  // A complete HTML export can still be missing client navigation payloads.
  for (const name of ['index.txt', 'blog.txt', 'blog/index.txt', 'blog/same.txt', 'uses.txt']) {
    const file = path.join(root, 'out', name)
    const payload = fs.readFileSync(file)
    fs.unlinkSync(file)
    expect(() => verifyPagesArtifact(config().outputDir, model)).toThrow(name)
    fs.writeFileSync(file, '')
    expect(() => verifyPagesArtifact(config().outputDir, model)).toThrow(name)
    fs.writeFileSync(file, payload)
  }
  verifyPagesArtifact(config().outputDir, model)
}, 120000)

it('publishes only live tree ancestors and traverses ordered siblings depth first', async () => {
  write('slug.yml', 'sections: {docs: tree, handbook: tree}\nnav: [/docs, /docs/guides, /handbook]')
  write('docs/index.md', '# Manual\n\n[Guide](guides/index.md)')
  write('docs/guides/index.md', '---\ntitle: Guides\norder: 1\n---\n[Setup](tools/setup.md#start) [Tools](tools/) [Install](tools/install?from=guides#start)')
  write('docs/guides/tools/setup.md', '---\nslug: install\n---\n# Setup\n\n## Start\n\n[Up](../index.md)')
  write('docs/guides/tools/first.md', '---\norder: 0\n---\n# First')
  write('docs/about.md', '# About')
  write('docs/.hidden/private.md', 'Hidden')
  write('docs/empty/draft.md', '---\ndraft: true\n---\nHidden')
  write('handbook/index.md', '---\ndraft: true\n---\n# Private title')
  write('handbook/entry.md', '# Entry')
  fs.symlinkSync(path.join(root, 'docs'), path.join(root, 'docs/loop'))
  const {model, warnings, atomXml, sitemapXml} = await compilePublication(config())
  expect(model.nav.map(item => item.label)).toEqual(['Manual', 'Guides', 'Handbook'])
  expect(model.articles).toHaveLength(0)
  expect(atomXml).not.toContain('/docs/')
  expect(sitemapXml).not.toMatch(/hidden|empty|loop|draft|\/index</)
  expect(sitemapXml).toContain('/journal/docs/guides/tools/</loc>')
  expect(warnings).toEqual([expect.stringContaining('Published children')])
  const find = (source: string) => model.pages.find(page => page.sourcePath === source)!
  const setup = find('docs/guides/tools/setup.md')
  expect(setup.html).toContain('href="/journal/docs/guides/"')
  expect(find('docs/guides/index.md').html).toContain('href="/journal/docs/guides/tools/install#start"')
  expect(find('docs/guides/index.md').html).toContain('href="/journal/docs/guides/tools/"')
  expect(find('docs/guides/index.md').html).toContain('href="/journal/docs/guides/tools/install?from=guides#start"')
  const {trail, current} = treeNavigation(model, setup)
  expect(trail.map(item => item.title)).toEqual(['Manual', 'Guides', 'Tools', 'Setup'])
  expect(current.previous?.title).toBe('First')
  expect(current.previous?.previous?.title).toBe('Guides')
  expect(current.next?.title).toBe('About')
  expect(current.next?.next).toBeUndefined()
  expect(treeNavigation(model, find('docs/index.md')).current.children.map(item => item.title)).toEqual([
    'Guides',
    'About',
  ])
})

it.each([
  ['docs/api.md', '# Duplicate', 'DUPLICATE_OUTPUT_PATH'],
  ['docs/other.md', '---\nslug: API\n---', 'DUPLICATE_OUTPUT_PATH'],
  ['docs/api/other.md', '---\nslug: index\n---', 'INVALID_STEM'],
  ['docs/api/index.md', '---\nslug: moved\n---', 'INVALID_SECTION_INDEX'],
  ['docs/other.md', '---\naliases: [/docs/api/]\n---', 'DUPLICATE_ALIAS'],
  ['docs/other.md', '---\naliases: [/docs/api.txt/old]\n---', 'DUPLICATE_ALIAS'],
  ['docs/api/other.md', '---\ncomments: true\n---', 'UNSUPPORTED_COMMENTS'],
])('rejects conflicting tree source %s (%s)', async (name, body, code) => {
  write('slug.yml', 'sections: {docs: tree}')
  write('docs/api/deep/item.md', '# Entry')
  write(name, body)
  await expect(compilePublication(config())).rejects.toThrow(code)
})

it('previews canonical routes and explicit tree sitemap dates without requiring Git history', async () => {
  write('slug.yml', 'sections: {docs: tree}\nnav: [/docs, {path: /docs/api, label: Reference}, /posts]')
  write('docs/index.md', '---\nmodified: 2026-01-04\n---\n# Manual')
  write('docs/api/help.md', '---\nupdated: 2026-03-02T14:00:00+08:00\nslug: help me\n---\n# Help')
  write('docs/draft.md', '---\ndraft: true\n---\nPrivate')
  write('posts/news.md', dated + '# News')
  const {model, sitemapXml} = await compilePublication({...config(), comments: true})
  expect(sitemapXml).toContain('/docs/</loc><lastmod>2026-01-04T00:00:00.000Z</lastmod>')
  expect(sitemapXml).toContain('/docs/api/</loc></url>')
  expect(sitemapXml).toContain('/docs/api/help%20me</loc><lastmod>2026-03-02T06:00:00.000Z</lastmod>')
  const rows = previewRoutes(model)
  expect(rows).toContainEqual({source: 'docs/api/help.md', url: config().baseUrl + '/docs/api/help%20me', tab: '/docs/api', feed: false, comments: false})
  expect(rows).toContainEqual(expect.objectContaining({source: 'docs/api/ (generated)', tab: '/docs/api'}))
  expect(rows).toContainEqual(expect.objectContaining({source: 'posts/news.md', feed: true, comments: true}))
  expect(JSON.stringify(rows)).not.toContain('draft')
  write('docs/api/help.md', '---\nupdated: invalid\n---\n# Help')
  await expect(compilePublication(config())).rejects.toThrow('INVALID_DATE')
})

it('prunes empty trees and diagnoses missing links and navigation targets', async () => {
  write('slug.yml', 'sections: {manual: tree}')
  write('manual/index.md', '  \n')
  write('manual/api/auth.md', '---\ndraft: true\n---\nPrivate')
  const {model, warnings} = await compilePublication(config())
  expect(model.pages).toHaveLength(0)
  expect(warnings).toContain('No published entries in manual/')
  expect([...searchDocuments(model)]).toHaveLength(0)
  write('slug.yml', 'sections: {manual: tree}\nnav: [/manual/api/auth]')
  await expect(compilePublication(config())).rejects.toThrow('INVALID_NAV_TARGET')
  write('slug.yml', 'sections: {manual: tree}')
  write('manual/start.md', '[Sign in](/manual/api/auth.md#login)')
  await expect(compilePublication(config())).rejects.toThrow('UNPUBLISHED_TREE_LINK')
  write('manual/start.md', '[Sign in](/manual/api/auth%2Emd#login)')
  await expect(compilePublication(config())).rejects.toThrow('UNPUBLISHED_TREE_LINK')
  const preview = await compilePublication({...config(), drafts: true})
  expect(preview.model.pages).toHaveLength(4)
  expect(preview.model.pages.find(page => page.stem === 'start')?.html).toContain('/journal/manual/api/auth#login')
})

it('keeps Pagefind folder filters exact for nested documents with encoded filenames', async () => {
  write('slug.yml', 'sections: {docs: tree}')
  write('docs/api/ref/%41.md', '# Literal escape')
  write('docs/api-v2/index.md', '# Version two')
  const {model} = await compilePublication(config())
  const docs = [...searchDocuments(model)]
  const field = 'data-pagefind-filter="folder[content]" content="/docs/api/"'
  expect(docs.filter(doc => doc.content.includes(field)).map(doc => doc.url)).toEqual([
    '/docs/api/', '/docs/api/ref/', '/docs/api/ref/%2541',
  ])
})

it('indexes articles, project pages and standalone pages without drafts or post indexes', async () => {
  write('slug.yml', 'sections: {projects: projects}\npages: [uses.md]')
  write('projects/index.md', '---\nprojects: [{page: writeup.md}, {url: https://example.org, title: "One & two"}]\n---\n# Projects')
  write('projects/writeup.md', '# Portfolio')
  write('uses.md', '# Uses')
  write('posts/index.md', '# Introduction')
  write('posts/draft.md', '---\ndraft: true\n---\n# Draft')
  write('posts/hello.md', dated + '# A "quote" & more\n\nSearch this body.')
  const {model} = await compilePublication(config())
  const docs = [...searchDocuments(model)]
  expect(docs.map(doc => doc.url)).toEqual(['/posts/hello', '/projects/', '/projects/writeup', '/uses'])
  expect(docs[1]?.content).toContain('One &amp; two')
  expect(docs[1]?.content).not.toContain('Portfolio')
  expect(docs[0]?.content).toContain('content="A &quot;quote&quot; &amp; more"')
  expect(docs[0]?.content).toContain('Search this body.')
})

it('keeps Pagefind inputs stable, scopes sections and excludes scripts and drafts', async () => {
  write('slug.yml', 'sections: {docs: tree, wiki: tree}')
  const branch = 'docs/' + 'level/'.repeat(12)
  write(branch + 'intro.md', '# Intro\n\nA quick setup\n\n<script>privateToken</script>')
  write(branch + 'other.md', '# Setup\n\nCafé 猫')
  write(branch + 'draft.md', '---\ndraft: true\n---\nSecret')
  write('wiki/readme.md', '# Unrelated')
  const {model} = await compilePublication(config())
  const index = [...searchDocuments(model)]
  const docs = index.filter(doc => doc.url.startsWith('/docs/'))
  expect(JSON.stringify(docs)).not.toMatch(/Unrelated|Secret|privateToken|draft/)
  expect(docs.every(doc => doc.content.includes('data-pagefind-filter="section[content]" content="docs"'))).toBe(true)
  expect(docs.find(doc => doc.url.endsWith('/other'))?.content).toContain('Café 猫')
  expect(index.find(doc => doc.url === '/wiki/readme')?.content).toContain('Unrelated')
  const reversed = {...model, pages: [...model.pages].reverse()}
  const page = model.pages.find(p => p.stem === 'intro')!
  const {trail, current} = treeNavigation(model, page)
  expect(trail).toHaveLength(14)
  expect(current.next?.title).toBe('Setup')
  expect(treeNavigation(reversed, page).trail[0]?.menu).toEqual(trail[0]?.menu)
  expect([...searchDocuments(reversed)]).toEqual(index)
})

it('keeps the Pagefind entry URL stable until indexed content changes', async () => {
  write('posts/story.md', dated + '# Story\n\nOriginal paragraph')
  const buildTag = async () => {
    const {model} = await compilePublication(config())
    return (await buildSearchIndex(model)).cacheTag
  }
  const initial = await buildTag()
  expect(initial).toMatch(/^[0-9a-f]{16}$/)
  write('posts/draft.md', '---\ndraft: true\n---\n# Unpublished')
  expect(await buildTag()).toEqual(initial)
  write('posts/story.md', dated + '# Story\n\nUpdated paragraph')
  expect(await buildTag()).not.toEqual(initial)
})

it('exports deep tree indexes and literal percent segments at the site root', async () => {
  write('slug.yml', 'sections: {docs: {kind: tree, title: Manual}}')
  write('docs/API 100%/猫/index.md', '# Cats\n\n[Literal](%2541.md)')
  write('docs/API 100%/猫/%41.md', '# Percent\n\n[Asset](sample.csv)')
  write('docs/API 100%/猫/sample.csv', 'a,b')
  write('docs/API 100%/猫/A.md', '# Letter')
  const {model} = await buildStaticSite({...config(), baseUrl: 'https://octo.github.io'})
  const read = (name: string) => fs.readFileSync(path.join(root, 'out/docs/API 100%', name), 'utf8')
  expect(read('index.html')).toContain('/docs/API%20100%25/%E7%8C%AB')
  expect(read('猫/index.html')).toContain('/docs/API%20100%25/%E7%8C%AB/%2541')
  expect(read('猫/%41.html')).toContain('>Percent</h1>')
  expect(read('猫/A.html')).toContain('>Letter</h1>')
  expect(read('猫.txt')).toEqual(read('猫/index.txt'))
  expect(model.nav.map(n => n.label)).toEqual(['Home', 'Posts', 'Manual'])
  const index = path.join(root, 'out/__slug_search/pagefind-entry.json')
  expect([...searchDocuments(model)].map(doc => doc.url)).toContain('/docs/API%20100%25/%E7%8C%AB/%2541')
  const entry = fs.readFileSync(index, 'utf8')
  expect(JSON.parse(entry).languages.en.page_count).toBe(model.pages.length)
  fs.writeFileSync(index, entry + '\n')
  expect(() => verifyPagesArtifact(config().outputDir, model)).toThrow('Pagefind cache tag mismatch')
  fs.writeFileSync(index, '[]')
  expect(() => verifyPagesArtifact(config().outputDir, model)).toThrow('INVALID_SEARCH_INDEX')
}, 120000)

it.each([
  ['pages: [../outside.md]', 'INVALID_SITE_CONFIG'],
  ['pages: [missing.md]', 'MISSING_PAGE'],
  ['sections: {assets: {kind: posts}}', 'INVALID_SITE_CONFIG'],
  ['sections: {blog: {kind: unknown}}', 'INVALID_SITE_CONFIG'],
  ['sections: {blog: {kind: posts}}\npages: [Blog.md]', 'DUPLICATE_OUTPUT_PATH'],
  ['pages: [uses.md]\nnav: [/uses, /uses]', 'INVALID_NAV_TARGET'],
  ['nav: [{path: /, icon: missing-icon}]', 'INVALID_SITE_CONFIG'],
  ['nav: [{path: /, icon: true}]', 'INVALID_SITE_CONFIG'],
  ['nav: [/missing]', 'INVALID_NAV_TARGET'],
  ['pages: [draft.md]\nnav: [/draft]', 'INVALID_NAV_TARGET'],
  ['pages: [uses.md, alias.md]', 'DUPLICATE_ALIAS'],
  ['nav: [/repositories]', 'INVALID_NAV_TARGET'],
  ['nav: [/readme]', 'INVALID_NAV_TARGET'],
  ['pages: [comments.md]', 'UNSUPPORTED_COMMENTS'],
])('rejects invalid or conflicting settings %s', async (settings, code) => {
  write('slug.yml', settings)
  write('uses.md', '# Uses')
  write('Blog.md', '# Blog')
  write('blog/item.md', dated + '# Story')
  write('repositories.md', '# Repositories')
  write('alias.md', '---\naliases: [/uses/]\n---\n# Alias')
  write('draft.md', '---\ndraft: true\n---\n# Draft')
  write('comments.md', '---\ncomments: true\n---\n# Comments')
  await expect(compilePublication(config())).rejects.toThrow(code)
})

it('allows authors to opt into either former profile path as a page', async () => {
  write('slug.yml', 'pages: [repositories.md, README.md]\nnav: [/, /repositories, /readme]')
  write('repositories.md', '# Code')
  write('README.md', '---\nslug: readme\n---\n# Guide')
  const {model, sitemapXml} = await compilePublication(config())
  expect(model.nav.map(item => item.label)).toEqual(['Home', 'Code', 'Guide'])
  for (const leaf of ['repositories', 'readme']) expect(sitemapXml).toContain('/journal/' + leaf + '</loc>')
})

it('auto-populates omitted nav and reports unlinked public destinations when nav is explicit', async () => {
  write('slug.json', JSON.stringify({sections: {notes: {kind: 'posts'}}, pages: ['uses.md']}))
  write('notes/one.md', dated + '# New note')
  write('uses.md', '# My desk')
  write('posts/sub/ignored.md', '# Private')
  const autoNav = await compilePublication(config())
  expect(autoNav.model.nav.map(item => item.path)).toEqual(['/', '/posts', '/notes', '/uses'])
  expect(autoNav.model.articles).toHaveLength(1)
  expect(autoNav.warnings).toEqual([])

  write(
    'slug.json',
    JSON.stringify({sections: {notes: {kind: 'posts'}}, pages: ['uses.md'], nav: ['/', '/posts']}),
  )
  const explicitNav = await compilePublication(config())
  expect(explicitNav.model.nav.map(item => item.path)).toEqual(['/', '/posts'])
  expect(explicitNav.warnings.join(' ')).toMatch(/\/notes.*\/uses/)
})

it('rejects a directory alias that shadows a standalone page', async () => {
  write('slug.yml', 'pages: [uses.md, about.md]')
  write('uses.md', '# Uses')
  write('about.md', '---\naliases: [/uses/old]\n---\n# About')
  await expect(compilePublication(config())).rejects.toThrow('DUPLICATE_ALIAS')
})

it('rejects nested Markdown in new sections', async () => {
  write('slug.yml', 'sections: {notes: {kind: posts}}')
  write('notes/sub/hidden.md', '# Nested')
  await expect(compilePublication(config())).rejects.toThrow('NESTED_MARKDOWN')
})

it('uses index titles and keeps generated archive counts independent of the intro', async () => {
  write('posts/index.md', '# Essays')
  write('posts/story.md', dated + '# Story')
  const {model} = await compilePublication(config())
  expect(model.nav[1]).toEqual({path: '/posts', label: 'Essays', count: 1})
  expect(model.pages[0]).toMatchObject({sectionIndex: true, comments: false, headingOnly: true})
})

it.each(['slug: elsewhere', 'draft: true', 'comments: true', 'projects: []'])(
  'rejects ambiguous post index frontmatter %s',
  async field => {
    write('posts/index.md', '---\n' + field + '\n---\nIntro')
    write('posts/story.md', dated + '# Story')
    await expect(compilePublication(config())).rejects.toThrow(
      /INVALID_SECTION_INDEX|UNSUPPORTED_COMMENTS|INVALID_PROJECT/,
    )
  },
)

it('parses slug.yml with BOM, leading --- and trailing ..., and rejects multi-document YAML', async () => {
  write('slug.yml', '\uFEFF# Header comment\n---\nsections:\n  notes: {kind: posts, title: Open-Source}\npages: [about.md]\n...\n')
  write('notes/entry.md', dated + '# Entry')
  write('about.md', '# About')
  const {model} = await compilePublication(config())
  expect(model.sections.find(s => s.name === 'notes')?.title).toBe('Open-Source')
  expect(model.pages.map(p => p.stem)).toEqual(['about'])

  write('slug.yml', '---\ntitle: One\n---\ntitle: Two\n')
  await expect(compilePublication(config())).rejects.toThrow(/INVALID_SITE_CONFIG/)
})

it('preserves explicit section titles verbatim and keeps metadata-only authored index.md', async () => {
  write(
    'slug.yml',
    `sections:
  notes: {kind: posts, title: "2026-01-01-Micro_Notes"}
  projects: {kind: projects, title: "Open-Source"}
nav: [/, /notes, /projects]
`,
  )
  write('notes/index.md', '---\ndescription: Short updates\n---\n')
  write('projects/tool.md', '# Tool')
  const {model} = await compilePublication(config())
  expect(model.nav.map(n => n.label)).toEqual(['Home', '2026-01-01-Micro_Notes', 'Open-Source'])
  expect(model.pages.find(p => p.section === 'notes' && p.sectionIndex)?.description).toBe('Short updates')
})

it('handles YAML null values on optional route settings and rejects empty nav or trailing slashes', async () => {
  write('slug.yml', 'sections:\npages:\nnav:\n')
  write('posts/hello.md', dated + '# Hello')
  const {model} = await compilePublication(config())
  expect(model.nav.map(n => n.path)).toEqual(['/', '/posts'])

  write('slug.yml', 'nav: []\n')
  await expect(compilePublication(config())).rejects.toThrow(/INVALID_SITE_CONFIG/)

  write('slug.yml', 'nav: [/, /posts/]\n')
  await expect(compilePublication(config())).rejects.toThrow(/must not end with "\/"/)
})

it('fails fast on invalid nav targets before contacting GitHub', async () => {
  write('slug.yml', 'nav: [/, /missing]\n')
  write('posts/hello.md', dated + '# Hello')
  const graphql = vi.fn()
  await expect(
    compilePublication(
      {...config(), profileFixturePath: undefined},
      {octokit: {graphql} as unknown as OctokitLike},
    ),
  ).rejects.toThrow(/INVALID_NAV_TARGET/)
  expect(graphql).not.toHaveBeenCalled()
})

it('enforces stem, section-key, alias-shadowing, custom-section alias, and decoded-% alias rules', async () => {
  write('slug.yml', 'sections:\n  " notes ": {kind: posts}\n')
  write(' notes /a.md', dated + '# A')
  await expect(compilePublication(config())).rejects.toThrow(/INVALID_SITE_CONFIG/)

  write('slug.yml', 'sections:\n  blog: {kind: posts}\n')
  write('blog/a.md', dated + '# A')
  for (const badSlug of ['foo.html', 'foo.txt', '.hidden']) {
    write('blog/bad.md', `---\npublished: 2026-01-01\nmodified: 2026-01-01\nslug: "${badSlug}"\n---\n# Bad`)
    await expect(compilePublication(config())).rejects.toThrow(/INVALID_STEM/)
  }
  fs.rmSync(path.join(root, 'blog/bad.md'))

  // Alias-vs-alias directory shadowing rejected in both orders
  write('blog/a.md', '---\npublished: 2026-01-01\nmodified: 2026-01-01\naliases: [/old]\n---\n# A')
  write('blog/b.md', '---\npublished: 2026-01-01\nmodified: 2026-01-01\naliases: [/old/sub]\n---\n# B')
  await expect(compilePublication(config())).rejects.toThrow(/DUPLICATE_ALIAS/)

  write('blog/a.md', '---\npublished: 2026-01-01\nmodified: 2026-01-01\naliases: [/old/sub]\n---\n# A')
  write('blog/b.md', '---\npublished: 2026-01-01\nmodified: 2026-01-01\naliases: [/old]\n---\n# B')
  await expect(compilePublication(config())).rejects.toThrow(/DUPLICATE_ALIAS/)

  // Trailing-slash directory alias coexists with child alias; custom section dotted slug and decoded % work
  write(
    'blog/a.md',
    '---\npublished: 2026-01-01\nmodified: 2026-01-01\naliases: [/old/, /blog/v1.0, "/old 100%", "/posts/%41"]\n---\n# A',
  )
  write('blog/b.md', '---\npublished: 2026-01-01\nmodified: 2026-01-01\naliases: [/old/sub, /posts/A]\n---\n# B')
  const ok = await compilePublication(config())
  expect(ok.model.articles.find(a => a.stem === 'a')?.aliases).toContain('/old 100%')

  // .startsWith("posts") bypass is closed and .txt in sections is rejected
  for (const badAlias of ['/posts-old/foo.txt', '/blog/foo.txt', '/CNAME']) {
    write('blog/a.md', `---\npublished: 2026-01-01\nmodified: 2026-01-01\naliases: ["${badAlias}"]\n---\n# A`)
    await expect(compilePublication(config())).rejects.toThrow(/INVALID_ALIAS/)
  }
})

it('rebases root-relative Markdown links, omits unpublished sections from pagePaths, warns on unpublished .md links, and computes per-section sitemap lastmod', async () => {
  write(
    'slug.yml',
    `sections:
  notes: {kind: posts}
  empty: {kind: posts}
pages: [about.md, uses.md, orphan.md]
nav: [/, /posts, /notes, /about]
`,
  )
  write('posts/p.md', '---\npublished: 2026-01-01\nmodified: 2026-01-10T00:00:00Z\n---\n# P')
  write('notes/n.md', '---\npublished: 2026-02-01\nmodified: 2026-02-20T00:00:00Z\n---\n# N')
  write('empty/d.md', '---\ndraft: true\npublished: 2026-03-01\nmodified: 2026-03-01\n---\n# D')
  write(
    'about.md',
    '# About\n\n[Home](/), [Notes](/notes), [NotesIdx](notes/index.md), [Uses](/uses), [Empty](/empty), [Other](/other-repo), [Missing](secret.md)',
  )
  write('uses.md', '# Uses')
  write('orphan.md', '# Orphan\n\n[Self](orphan.md)')

  const prod = await compilePublication(config())
  const aboutHtml = prod.model.pages.find(p => p.stem === 'about')!.html
  expect(aboutHtml).toContain('href="/journal/" data-slug-page="true"')
  expect(aboutHtml).toContain('href="/journal/notes" data-slug-page="true"')
  expect(aboutHtml).toContain('href="/journal/notes/" data-slug-page="true"')
  expect(aboutHtml).toContain('href="/journal/uses" data-slug-page="true"')
  expect(aboutHtml).not.toContain('href="/journal/empty"')
  expect(aboutHtml).toContain('href="/other-repo"')
  expect(aboutHtml).not.toContain('href="/journal/other-repo"')
  expect(prod.warnings.some(w => w.includes('secret.md'))).toBe(true)
  expect(prod.warnings.some(w => w.includes('/orphan'))).toBe(true)
  expect(prod.warnings.some(w => w.includes('/uses'))).toBe(false)

  // Per-section sitemap lastmod
  expect(prod.sitemapXml).toContain('<loc>https://octo.github.io/journal/posts/</loc><lastmod>2026-01-10T00:00:00.000Z</lastmod>')
  expect(prod.sitemapXml).toContain('<loc>https://octo.github.io/journal/notes/</loc><lastmod>2026-02-20T00:00:00.000Z</lastmod>')

  // Dev runtimeBasePath: '' must not cause false-positive orphan warnings for /uses
  const dev = await compilePublication(config(), {runtimeBasePath: ''})
  expect(dev.warnings.some(w => w.includes('/uses'))).toBe(false)
})

it('reports clean diagnostics for non-regular section index and broken symlinks, and avoids noisy comments warning on standalone pages', async () => {
  write('slug.yml', 'pages: [about.md]\nnav: [/, /posts, /about]\n')
  write('posts/a.md', dated + '# A')
  write('about.md', '# About')
  const withComments = await compilePublication({
    ...config(),
    comments: true,
    commentsOrigin: 'https://comments.example.org',
  })
  expect(withComments.warnings.some(w => w.includes('Comments are only available'))).toBe(false)

  // Broken symlink in pages should emit BROKEN_SYMLINK without redundant MISSING_PAGE
  write('slug.yml', 'pages: [broken.md]\n')
  fs.symlinkSync(path.join(root, 'nonexistent.md'), path.join(root, 'broken.md'))
  let caught: unknown
  try {
    await compilePublication(config())
  } catch (err) {
    caught = err
  }
  expect(caught).toBeInstanceOf(BuildDiagnosticsError)
  const pageCodes = (caught as BuildDiagnosticsError).diagnostics.map(d => d.code)
  expect(pageCodes).toContain('BROKEN_SYMLINK')
  expect(pageCodes).not.toContain('MISSING_PAGE')

  // Broken symlink for declared section emits BROKEN_SYMLINK (not MISSING_SECTION)
  fs.rmSync(path.join(root, 'broken.md'))
  write('slug.yml', 'sections:\n  broken-sec: {kind: posts}\n')
  fs.symlinkSync(path.join(root, 'no-such-dir'), path.join(root, 'broken-sec'))
  try {
    await compilePublication(config())
  } catch (err) {
    caught = err
  }
  const secCodes = (caught as BuildDiagnosticsError).diagnostics.map(d => d.code)
  expect(secCodes).toContain('BROKEN_SYMLINK')
  expect(secCodes).not.toContain('MISSING_SECTION')

  // Non-regular projects/index.md directory fails cleanly with INVALID_SECTION_INDEX
  fs.rmSync(path.join(root, 'broken-sec'))
  write('slug.yml', 'sections:\n  projects: {kind: projects}\n')
  fs.mkdirSync(path.join(root, 'projects', 'index.md'), {recursive: true})
  write('projects/tool.md', '# Tool')
  await expect(compilePublication(config())).rejects.toThrow(/INVALID_SECTION_INDEX/)
})

it('exports non-ASCII section archive with h1, metadata, and SSR active nav state', async () => {
  write('slug.yml', 'sections:\n  笔记: {kind: posts}\nnav: [/, /笔记]\n')
  write('笔记/first.md', dated + '# First Note')
  await buildStaticSite(config())
  const html = fs.readFileSync(path.join(root, 'out', '笔记', 'index.html'), 'utf8')
  expect(html).toContain('<h1')
  expect(html).toContain('笔记')
  expect(html).toContain('og:title')
  expect(html).toContain('aria-current="page"')
}, 120000)

it('supports section shorthands, extensionless pages, nav: auto, and specific nav/section hints', async () => {
  write(
    'slug.yml',
    `sections:
  notes:
    feed: false
  journal:
  projects: projects
pages: [about, uses]
nav: auto
`,
  )
  write('posts/hello.md', dated + '# Hello')
  write('notes/n1.md', dated + '# Note 1')
  write('journal/j1.md', dated + '# Journal 1')
  write('projects/p1.md', '# Project 1')
  write('about.md', '# About')
  write('uses.md', '# Uses')
  const {model, warnings} = await compilePublication(config())
  expect(warnings).toEqual([])
  expect(model.nav.map(n => [n.path, n.label])).toEqual([
    ['/', 'Home'],
    ['/posts', 'Posts'],
    ['/notes', 'Notes'],
    ['/journal', 'Journal'],
    ['/projects', 'Projects'],
    ['/about', 'About'],
    ['/uses', 'Uses'],
  ])

  // Draft nav hint vs unlisted root Markdown file nav hint
  write('draft-page.md', '---\ndraft: true\n---\n# WIP')
  write('unlisted.md', '# Unlisted')
  write('slug.yml', 'pages: [draft-page]\nnav: [/, /draft-page, /unlisted]\n')
  await expect(compilePublication(config())).rejects.toThrow(/draft: true[\s\S]*add "unlisted\.md" to "pages"/)
})

// 1x1 valid PNG binary for testing co-located image dimension inference
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

it('copies local srcset candidates, preserving descriptors, URL suffixes, and external URLs', async () => {
  write(
    'posts/photo/index.md',
    dated +
      '# Photo\n\n' +
      '<picture><source srcset="dark.png 1x, dark%202.png?v=1#pic 2x">' +
      '<img src="day.png" srcset="/assets/small.png 320w, https://cdn.example.org/a,b.png 640w"></picture>',
  )
  for (const file of ['posts/photo/day.png', 'posts/photo/dark.png', 'posts/photo/dark 2.png', 'assets/small.png']) {
    write(file, file)
  }
  const {model} = await buildStaticSite(config())
  const html = model.articles[0]!.html
  expect(html).toContain(
    'srcset="/journal/__slug_assets/posts/photo/dark.png 1x, /journal/__slug_assets/posts/photo/dark%202.png?v=1#pic 2x"',
  )
  expect(html).toContain('srcset="/journal/assets/small.png 320w, https://cdn.example.org/a,b.png 640w"')
  for (const name of ['dark.png', 'dark 2.png']) {
    expect(fs.readFileSync(path.join(root, 'out/__slug_assets/posts/photo', name), 'utf8')).toBe('posts/photo/' + name)
  }
  expect(fs.readFileSync(path.join(root, 'out/assets/small.png'), 'utf8')).toBe('assets/small.png')
  const dev = await compilePublication(config(), {runtimeBasePath: ''})
  expect(dev.model.articles[0]?.html).toContain('srcset="/__slug_assets/posts/photo/dark.png 1x')
  expect(dev.model.articles[0]?.html).toContain('srcset="/assets/small.png 320w')
}, 120000)

it.each([
  ['missing.png', 'MISSING_ASSET'],
  ['../outside.png', 'ASSET_ESCAPE'],
  ['bad%ZZ.png', 'INVALID_ASSET_URL'],
])('checks every local srcset candidate including %s', async (candidate, code) => {
  write('posts/photo/index.md', dated + '<picture><source srcset="ok.png 1x, ' + candidate + ' 2x"></picture>')
  write('posts/photo/ok.png', 'ok')
  await expect(compilePublication(config())).rejects.toThrow(code)
})

it('supports page bundles with co-located assets, bundle links, project bundles, and containment guards', async () => {
  write('posts/hello/index.md', dated + '# Hello Bundle\n\n![Cover](./cover.png)\n\n[Data](data.csv) and [Flat](../flat.md)')
  fs.writeFileSync(path.join(root, 'posts', 'hello', 'cover.png'), TINY_PNG)
  write('posts/hello/data.csv', 'k,v\n1,2')
  write('posts/flat.md', dated + '# Flat Post\n\n[Bundle File](hello/index.md) and [Bundle Dir](hello/)')
  write('projects/reader/index.md', '---\nrepo: octocat/Hello-World\n---\n# Reader Bundle\n\n![Shot](./shot.png)')
  fs.writeFileSync(path.join(root, 'projects', 'reader', 'shot.png'), TINY_PNG)
  write('projects/index.md', '---\nprojects:\n  - page: reader\n---\n# Projects')

  const {model} = await buildStaticSite(config())
  const read = (name: string) => fs.readFileSync(path.join(root, 'out', name), 'utf8')
  const bundle = model.articles.find(a => a.stem === 'hello')!
  expect(bundle.sourcePath).toBe('posts/hello/index.md')
  expect(bundle.encodedPath).toBe('/journal/posts/hello')
  expect(bundle.assets).toEqual(['posts/hello/cover.png', 'posts/hello/data.csv'])
  expect(bundle.html).toContain('src="/journal/__slug_assets/posts/hello/cover.png"')
  expect(bundle.html).toContain('width="1"')
  expect(bundle.html).toContain('height="1"')
  expect(bundle.html).toContain('href="/journal/__slug_assets/posts/hello/data.csv"')
  expect(bundle.html).toContain('href="/journal/posts/flat"')

  const flat = model.articles.find(a => a.stem === 'flat')!
  expect(flat.html).toContain('href="/journal/posts/hello"')

  // Slashless article HTML must NOT be shadowed by a posts/hello/ directory
  expect(fs.existsSync(path.join(root, 'out', 'posts', 'hello.html'))).toBe(true)
  expect(fs.existsSync(path.join(root, 'out', 'posts', 'hello'))).toBe(false)
  expect(fs.existsSync(path.join(root, 'out', '__slug_assets', 'posts', 'hello', 'cover.png'))).toBe(true)
  expect(read('__slug_assets/posts/hello/data.csv')).toBe('k,v\n1,2')
  expect(read('projects/reader.html')).toContain('src="/journal/__slug_assets/projects/reader/shot.png"')

  // Dev runtimeBasePath rewrites bundle asset URLs locally
  const dev = await compilePublication(config(), {runtimeBasePath: ''})
  expect(dev.model.articles.find(a => a.stem === 'hello')?.html).toContain('src="/__slug_assets/posts/hello/cover.png"')

  // Flat-vs-bundle collision fails loudly
  write('posts/hello.md', dated + '# Duplicate')
  await expect(compilePublication(config())).rejects.toThrow('DUPLICATE_OUTPUT_PATH')
  fs.rmSync(path.join(root, 'posts', 'hello.md'))

  // Extra Markdown inside bundle fails loudly
  write('posts/hello/extra.md', dated + '# Extra')
  await expect(compilePublication(config())).rejects.toThrow('NESTED_MARKDOWN')
  fs.rmSync(path.join(root, 'posts', 'hello', 'extra.md'))

  // Escaping image outside bundle dir or dotfile inside bundle fails ASSET_ESCAPE
  write('posts/secret.png', 'secret')
  write('posts/hello/.env', 'SECRET=1')
  write('posts/hello/index.md', dated + '# Escape\n\n![Escape](../secret.png)')
  await expect(compilePublication(config())).rejects.toThrow('ASSET_ESCAPE')
  write('posts/hello/index.md', dated + '# Dot\n\n![Dot](./.env)')
  await expect(compilePublication(config())).rejects.toThrow('ASSET_ESCAPE')
}, 120000)

function translatedPost(fields: string, title: string, date = '2026-01-01') {
  return dated.replaceAll('2026-01-01', date).replace('published:', fields + '\npublished:') + '# ' + title
}

async function loadSolidRenderer(): Promise<typeof import('../scripts/build-solid')> {
  // The app preserves JSX for its own Vite plugins. Use the production script
  // loader for the renderer and its build-only React icon component.
  const {tsImport} = await import('tsx/esm/api')
  return tsImport('../scripts/build-solid.ts', import.meta.url)
}

it('verifies the full Solid archive under a project prefix before replacing the site', async () => {
  const {renderSolid} = await loadSolidRenderer()
  const section = '湖 100%'
  write('slug.yml', `lang: en\ncommunity: true\ncomments: true\nsections: {"${section}": posts}`)
  for (let n = 1; n <= PAGE_SIZE; n++) {
    write(section + '/' + n + '.md', dated + '# Note ' + n)
    if (n < PAGE_SIZE) write('posts/' + n + '.md', dated + '# Post ' + n)
  }
  write('posts/lake.md', translatedPost('translationKey: lake', 'Lake'))
  write('posts/see.md', translatedPost('translationKey: lake\nlang: de', 'See', '2026-01-02'))
  write(section + '/%41.md', dated.replaceAll('2026', '2024') + '# Oldest')
  const {model} = await buildStaticSite(config(), {renderPages: renderSolid})
  const dir = config().outputDir
  const read = (file: string) => fs.readFileSync(path.join(dir, file), 'utf8')
  const home = pageDirectory()
  const notes = pageDirectory(section)
  const encoded = '/journal/%E6%B9%96%20100%25/%2541'
  expect(read(notes + '/2.html')).toContain('href="' + encoded + '"')
  expect(read(home + '/3.html')).toContain('href="' + encoded + '"')
  // In Posts the two translations share the final row. Home counts both events.
  expect(read('posts/index.html').match(/data-post-row="/g)).toHaveLength(PAGE_SIZE)
  expect(fs.existsSync(path.join(dir, pageDirectory('posts')))).toBe(false)

  // Community indexes only posts, independent of how Home paginates activity.
  const manifest = parseCommunityManifest(JSON.parse(read('community.json')))
  expect(manifest.articles).toHaveLength(PAGE_SIZE)
  const lake = manifest.articles.find(item => item.title === 'Lake')!
  expect(lake.discussionUrl).toBe(config().baseUrl + '/posts/lake')
  const bodyFile = communityArticlePath(lake.bodyHash)
  expect(parseCommunityBody(JSON.parse(read(bodyFile))).translations).toHaveLength(2)
  const verify = () => verifyPagesArtifact(dir, model, [], PAGE_SIZE)
  function corrupt(file: string, change: (html: string) => string, expected: string) {
    const original = read(file)
    fs.writeFileSync(path.join(dir, file), change(original))
    expect(verify).toThrow(expected)
    fs.writeFileSync(path.join(dir, file), original)
  }
  for (const file of [home + '/3.txt', home + '/2024.json', notes + '/all.json']) {
    corrupt(file, () => '', 'MISSING_ARTIFACT_FILE')
  }
  corrupt(bodyFile, () => '{}', 'INVALID_COMMUNITY_BODY')
  corrupt(home + '/3.html', html => html.replace(encoded, '/wrong'), 'MISSING_HOME_LINK')
  corrupt(notes + '/2.html', html => html.replace(encoded, '/wrong'), 'MISSING_POSTS_INDEX_LINK')
  corrupt(notes + '/2.html', html => html.replace('rel="canonical"', ''), 'CANONICAL_MISMATCH')
  corrupt(home + '/2.html', html => html.replace('rel="prev"', ''), 'MISSING_PAGINATION_LINK')
  corrupt(home + '/2.html', html => html.replace('rel="next"', ''), 'MISSING_PAGINATION_LINK')
  verify()

  const previous = read('index.html')
  await expect(
    buildStaticSite(config(), {
      renderPages: async (publication, output) => {
        const result = await renderSolid(publication, output)
        fs.unlinkSync(path.join(output, 'client/journal', home, '3.html'))
        return result
      },
    }),
  ).rejects.toThrow('MISSING_ARTIFACT_FILE')
  expect(read('index.html')).toBe(previous)
  write('posts/alias.md', dated.replace('published:', 'aliases: [/__slug_pages/home/2]\npublished:') + '# Alias')
  await expect(buildStaticSite(config(), {renderPages: renderSolid})).rejects.toThrow('reserved pagination directory')
  expect(read('index.html')).toBe(previous)
}, 120000)

it('packages and verifies every hashed Community manifest part under the project prefix', async () => {
  const {renderSolid} = await loadSolidRenderer()
  write('slug.yml', 'community: true')
  // Cross the 1 MiB threshold with four real pages instead of rendering thousands.
  for (let i = 1; i <= 4; i++) {
    write('posts/' + i + '.md', translatedPost('title: ' + '猫'.repeat(90_000), 'Post ' + i))
  }
  const {model} = await buildStaticSite({...config(), comments: false}, {renderPages: renderSolid})
  const dir = config().outputDir
  const root = parseCommunityRoot(JSON.parse(fs.readFileSync(path.join(dir, 'community.json'), 'utf8')))
  if (root.version !== 2) throw new Error('Expected a multipart Community archive.')
  expect(root.parts).toHaveLength(2)
  expect(fs.existsSync(path.join(dir, 'comments.json'))).toBe(false)
  const verify = () => verifyPagesArtifact(dir, model, [], PAGE_SIZE)
  for (const part of root.parts) {
    const file = path.join(dir, communityManifestPartPath(part.hash))
    const bytes = fs.readFileSync(file)
    expect(bytes.length).toBe(part.bytes)
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(part.hash)
    fs.writeFileSync(file, '[]')
    expect(verify).toThrow('INVALID_MANIFEST')
    fs.writeFileSync(file, bytes)
  }
  const stray = path.join(dir, communityManifestPartPath('0'.repeat(64)))
  fs.writeFileSync(stray, '[]')
  expect(verify).toThrow('INVALID_MANIFEST')
  fs.unlinkSync(stray)
  verify()
}, 60_000)

it('indexes only published posts and preserves the first public translation and shared discussion', async () => {
  write(
    'slug.yml',
    'community: true\ncomments: {origin: https://comments.example.org, category: journal}\npages: [about.md]',
  )
  write('about.md', '# About')
  write('notes/note.md', dated + '# Note')
  write('posts/draft.md', translatedPost('translationKey: lake\nlang: de\ndraft: true', 'Hidden', '2024-01-01'))
  write(
    'posts/first.md',
    translatedPost(
      'translationKey: lake\ncomments: false\ntags: [two words, Travel, photos, travel]',
      'Lake',
      '2024-02-01',
    ),
  )
  write('posts/%41.md', translatedPost('translationKey: lake\nlang: fr', 'Lac', '2024-03-01'))
  write('posts/lake.md', translatedPost('translationKey: lake\nlang: it', 'Lago'))
  write('posts/other.md', translatedPost('comments: false', 'Other'))
  const {model} = await compilePublication({...config(), drafts: true})
  const manifests = publicationManifests(model)
  const baseUrl = config().baseUrl
  expect(JSON.parse(manifests['community.json']!)).toEqual({
    version: 1,
    owner: 'octo',
    repo: 'journal',
    baseUrl,
    commentsOrigin: 'https://comments.example.org',
    category: 'journal',
    articles: [
      {
        title: 'Other',
        canonicalUrl: baseUrl + '/posts/other',
        bodyHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        description: 'Other',
        topics: [],
        publishedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        title: 'Lake',
        canonicalUrl: baseUrl + '/posts/first',
        bodyHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        description: 'Lake',
        topics: ['travel', 'photos'],
        publishedAt: '2024-02-01T00:00:00.000Z',
        discussionUrl: baseUrl + '/posts/%2541',
      },
    ],
  })
  expect(Object.keys(JSON.parse(manifests['comments.json']!).articles)).toEqual(['/journal/posts/%41'])
  const {model: published} = await compilePublication(config())
  expect(publicationManifests(published)).toEqual(manifests)
})

it('shares one compiled version and only public posts as translations when explicitly opted in', async () => {
  write('slug.yml', 'community: true\ncomments: {origin: https://comments.example.org}\npages: [about.md]')
  write('posts/first.md', translatedPost('translationKey: lake\ncomments: false', 'Lake\n\n## Birds', '2024-01-01'))
  write('posts/%41.md', translatedPost('translationKey: lake\nlang: fr', 'Lac'))
  write('posts/draft.md', translatedPost('translationKey: lake\nlang: de\ndraft: true', 'Hidden', '2022-01-01'))
  write('notes/extra.md', translatedPost('translationKey: lake\nlang: es', 'Notes'))
  write('about.md', '---\ntranslationKey: lake\nlang: ja\n---\n# Page')
  const {model} = await compilePublication({...config(), drafts: true})
  const bodies: string[] = []
  const manifests = publicationManifests(model, (_, json) => bodies.push(json))
  const {articles} = JSON.parse(manifests['community.json']!)
  const prefix = config().baseUrl + '/posts/'
  expect(articles).toHaveLength(1)
  expect(articles[0]).toMatchObject({canonicalUrl: prefix + 'first', discussionUrl: prefix + '%2541'})
  expect(bodies).toHaveLength(1)
  expect(JSON.parse(bodies[0]!)).toMatchObject({
    canonicalUrl: prefix + 'first',
    html: expect.stringContaining('Birds'),
    toc: [{depth: 2, text: 'Birds'}],
    translations: [
      {lang: 'en', canonicalUrl: prefix + 'first'},
      {lang: 'fr', canonicalUrl: prefix + '%2541'},
    ],
  })
  const {model: published} = await compilePublication(config())
  expect(publicationManifests(published)).toEqual(manifests)
  published.articles.find(post => post.stem === 'first')!.html += '<p>Edit</p>'
  const edited = JSON.parse(publicationManifests(published)['community.json']!).articles[0]
  expect(edited.bodyHash).not.toEqual(articles[0].bodyHash)
  const disabled = await compilePublication({...config(), community: false})
  const emit = vi.fn()
  expect(publicationManifests(disabled.model, emit)['community.json']).toBeUndefined()
  expect(emit).not.toHaveBeenCalled()
})

it('reserves the body directory only when Community is enabled', async () => {
  write('slug.yml', 'pages: [community.md]')
  write('community.md', '# Local community')
  await expect(compilePublication(config())).resolves.toBeDefined()
  await expect(compilePublication({...config(), community: true})).rejects.toThrow(/DUPLICATE_OUTPUT_PATH/)
  write('slug.yml', 'community: true')
  write('posts/test.md', dated.replace('published:', 'aliases: [/community/articles/example]\npublished:') + '# Test')
  await expect(compilePublication(config())).rejects.toThrow(/DUPLICATE_ALIAS/)
})

it('includes the exact staged image digests for a full article and updates the body hash when only an image changes', async () => {
  write('slug.yml', 'community: true')
  write(
    'posts/photo/index.md',
    dated + '# Photo\n\n![Local](cover.webp) ![Again](cover.webp) ![Global](/assets/%E7%8C%AB%20100%25.JPG?v=1#pic)\n\n' +
      '[Download](data.csv) ![Vector](map.svg) ![Large](large.gif) ![External](https://cdn.example.org/remote.jpg)',
  )
  write('posts/photo/cover.webp', 'cover')
  write('posts/photo/data.csv', 'data')
  write('posts/photo/map.svg', '<svg></svg>')
  write('posts/photo/large.gif', '')
  fs.truncateSync(path.join(root, 'posts/photo/large.gif'), COMMUNITY_IMAGE_MAX_BYTES + 1)
  write('assets/猫 100%.JPG', 'x'.repeat(200000))
  const {model} = await compilePublication(config())
  const out = config().outputDir
  copyPublicationAssets(model, root, out)
  const image = publicationImages(out, model.site.baseUrl)
  expect(image('assets/猫 100%.JPG')).toBe(image('assets/猫 100%.JPG'))
  const bodies: string[] = []
  const emit = (_: string, json: string) => bodies.push(json)
  const before = publicationManifests(model, emit, image)
  const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex')
  const body = parseCommunityBody(JSON.parse(bodies[0]!))
  expect(body.images).toHaveLength(2)
  expect(body.html).toContain('/journal/__slug_assets/posts/photo/large.gif')
  expect(body.images).toContainEqual({url: model.site.baseUrl + '/__slug_assets/posts/photo/cover.webp', hash: hash('cover')})
  expect(body.images).toContainEqual({url: model.site.baseUrl + '/assets/%E7%8C%AB%20100%25.JPG', hash: hash('x'.repeat(200000))})
  fs.writeFileSync(path.join(out, 'assets/猫 100%.JPG'), 'edited')
  const after = publicationManifests(model, emit, publicationImages(out, model.site.baseUrl))
  expect(after['community.json']).not.toEqual(before['community.json'])
  expect(bodies[1]).toContain(hash('edited'))
})

it('requires explicit Community opt-in, supports inline overrides, and skips local-only previews', async () => {
  write('slug.yml', 'community: false')
  const inline = (source: string) => loadRepositorySiteConfig(root, 'community: ' + source)
  expect(inline('true').config.community).toBe(true)
  expect(inline('full').diagnostics).toMatchObject([{field: 'community', file: 'Action config', line: 1}])
  expect(inline('"true"').diagnostics).toMatchObject([{field: 'community', file: 'Action config', line: 1}])
  write('slug.yml', 'community: true')
  expect(inline('false').config.community).toBe(false)
  const {model, warnings} = await compilePublication({
    ...config(),
    allowLocalBaseUrl: true,
    baseUrl: 'http://localhost:4173',
  })
  expect(warnings.join('\n')).toContain('Skipping community.json')
  expect(publicationManifests(model)['community.json']).toBeUndefined()
  const noRemote = await compilePublication({...config(), owner: ''})
  expect(publicationManifests(noRemote.model)['community.json']).toBeUndefined()
})

it('leaves local Comments preview URLs out of the public Community manifest', async () => {
  write('slug.yml', 'community: true\ncomments: {origin: http://localhost:8787}')
  write('posts/entry.md', dated + '# Post')
  const {model} = await compilePublication({...config(), allowLocalBaseUrl: true})
  const manifests = publicationManifests(model)
  expect(manifests['comments.json']).toContain('/journal/posts/entry')
  const manifest = JSON.parse(manifests['community.json']!)
  expect(manifest).not.toHaveProperty('commentsOrigin')
  expect(manifest.articles[0]).not.toHaveProperty('discussionUrl')
})

it('links translated articles using published routes, with the configured language first', async () => {
  write('slug.yml', 'lang: zh-CN\npages: [walk.md]\nnav: [/, /posts]')
  write('posts/lake.md', translatedPost('translationKey: walk\nslug: "湖 100%"', '湖边'))
  write('walk.md', '---\ntranslationKey: walk\nlang: en\nslug: "%41"\n---\n# By the lake')
  write('posts/alone.md', translatedPost('translationKey: solo', '独立'))
  write('posts/draft.md', '---\ntranslationKey: solo\ndraft: true\nlang: en\n---\n# Hidden')

  const {model} = await buildStaticSite(config())
  const chinese = '/journal/posts/%E6%B9%96%20100%25'
  const english = '/journal/%2541'
  const expected = [
    {
      lang: 'zh-CN',
      label: '简体中文',
      href: chinese.slice('/journal'.length),
      canonicalUrl: 'https://octo.github.io' + chinese,
    },
    {lang: 'en', label: 'English', href: '/%2541', canonicalUrl: 'https://octo.github.io' + english},
  ]
  expect(model.articles.find(a => a.stem === '湖 100%')?.translations).toEqual(expected)
  expect(model.pages.find(a => a.stem === '%41')?.translations).toEqual(expected)
  expect(model.articles.find(a => a.stem === 'alone')?.translations).toBeUndefined()
  const read = (file: string) => fs.readFileSync(path.join(root, 'out', file), 'utf8')
  expect(read('posts/alone.html')).not.toMatch(/hreflang=/i)
  expect(read('posts/湖 100%.html')).toContain('aria-label="文章语言"')
  expect(read('%41.html')).toContain('href="' + chinese + '"')
  expect(read('posts/湖 100%.html')).toContain('href="' + english + '"')
  const damaged = read('%41.html').replace(/<link\b[^>]*hreflang="zh-CN"[^>]*>/i, '')
  fs.writeFileSync(path.join(root, 'out', '%41.html'), damaged)
  expect(() => verifyPagesArtifact(config().outputDir, model)).toThrow('INVALID_TRANSLATION_LINK')
}, 120000)

it('publishes one archive row and shares the oldest opted-in discussion across translated posts', async () => {
  write('slug.yml', 'lang: zh-CN')
  write('posts/disabled.md', translatedPost('translationKey: walk\nlang: it\ncomments: false', 'Il lago', '2024-04-10'))
  write('posts/walk.md', translatedPost('translationKey: walk\nlang: en\nslug: "%41"', 'A walk', '2025-03-05'))
  write('posts/lake.md', translatedPost('translationKey: walk\nslug: "湖 100%"', '湖边'))
  const {model, summary, atomXml} = await buildStaticSite({
    ...config(),
    comments: true,
    commentsOrigin: 'https://comments.example.org',
  })
  expect(summary.totalPosts).toBe(1)
  expect(model.nav.find(item => item.path === '/posts')?.count).toBe(1)
  const [chinese, english, italian] = model.articles
  expect(chinese.translationOf).toBe(italian.canonicalUrl)
  expect(english.translationOf).toBe(italian.canonicalUrl)
  expect(italian.translationOf).toBeUndefined()
  expect(chinese.sharedDiscussion).toMatchObject({title: 'A walk', canonicalUrl: english.canonicalUrl})
  const read = (file: string) => fs.readFileSync(path.join(root, 'out', file), 'utf8')
  const index = read('posts/index.html')
  expect(index.match(/data-post-row="/g)).toHaveLength(1)
  expect(index).toMatch(/<h2[^>]*lang="zh-CN"[^>]*><a[^>]*>湖边<\/a>/)
  expect(index).toMatch(/<time datetime="2024-04-10/i)
  const home = read('index.html')
  expect(home.match(/data-archive-post="/g)).toHaveLength(1)
  expect(home.match(/data-archive-translation="/g)).toHaveLength(2)
  for (const post of model.articles) expect(atomXml).toContain('<id>' + post.canonicalUrl + '</id>')

  expect(Object.keys(JSON.parse(read('comments.json')).articles)).toEqual(['/journal/posts/%41'])
  expect(read('posts/disabled.html')).not.toContain('data-comment-embed="true"')
  const target = 'article=' + encodeURIComponent('https://octo.github.io/journal/posts/%2541')
  const translated = read('posts/湖 100%.html')
  for (const html of [read('posts/%41.html'), translated]) {
    expect(html.match(/<iframe\b[^>]*>/)?.[0]).toContain(target)
    expect(html.match(/<a\b[^>]*comments\.example\.org[^>]*>/)?.[0]).toContain(target)
    expect(html).toContain('data-discussion-title="' + english.discussionTitle + '"')
  }
  expect(translated).toContain('data-canonical-url="' + chinese.canonicalUrl + '"')
  const damaged = translated.replace(target, 'article=' + encodeURIComponent(chinese.canonicalUrl))
  fs.writeFileSync(path.join(root, 'out/posts/湖 100%.html'), damaged)
  expect(() => verifyPagesArtifact(config().outputDir, model)).toThrow('INVALID_COMMENT_EMBED')
}, 120000)

it('breaks publication ties by encoded path independently of the language menu and later translations', async () => {
  write('posts/a.md', translatedPost('translationKey: walk\nlang: ja', '散歩'))
  write('posts/b.md', translatedPost('translationKey: walk\nlang: en', 'Walk'))
  for (const lang of ['en', 'ja']) {
    write('slug.yml', 'lang: ' + lang)
    if (lang === 'ja') write('posts/c.md', translatedPost('translationKey: walk\nlang: de', 'Spaziergang', '2026-03-12'))
    const {model} = await compilePublication({...config(), comments: true})
    const original = model.articles.find(post => !post.translationOf)!
    expect(original.stem).toBe('a')
    for (const version of model.articles.filter(post => post !== original)) {
      expect(version.translationOf).toBe(original.canonicalUrl)
      expect(version.sharedDiscussion?.canonicalUrl).toBe(original.canonicalUrl)
    }
  }
})

it('keeps one original across sections and lists each section’s first version in its own archive', async () => {
  write('notes/first.md', translatedPost('translationKey: walk\nlang: ja', '散歩', '2025-12-20'))
  write('posts/walk.md', translatedPost('translationKey: walk\nlang: en', 'A walk'))
  write('posts/winter.md', dated.replaceAll('2026-01-01', '2026-01-10') + '# Winter')
  write('posts/lake.md', translatedPost('translationKey: walk\nlang: zh', '散步', '2026-01-15'))
  const {model} = await compilePublication({...config(), comments: true})
  expect(countPosts(model.articles)).toBe(2)
  expect(model.nav.find(item => item.path === '/notes')?.count).toBe(1)
  expect(model.nav.find(item => item.path === '/posts')?.count).toBe(2)
  const rows = archiveGroups(model.articles.filter(post => post.section === 'posts'))
  expect(rows.map(row => row.post.stem)).toEqual(['winter', 'walk'])
  expect(rows[1].versions.map(post => post.stem)).toEqual(['walk', 'lake'])
  expect(model.articles.map(post => post.stem)).toEqual(['lake', 'winter', 'walk', 'first'])
  expect(model.articles[0].translationOf).toBe(model.articles[3].canonicalUrl)
  expect(model.articles[0].sharedDiscussion?.canonicalUrl).toBe(model.articles[2].canonicalUrl)
})

it('rejects duplicate languages in a translation group, including implicit site defaults', async () => {
  write('slug.yml', 'lang: fr-CA')
  write('posts/first.md', translatedPost('translationKey: walk', 'First'))
  write('posts/second.md', translatedPost('lang: fr-ca\ntranslationKey: walk', 'Second'))
  await expect(compilePublication(config())).rejects.toThrow(/DUPLICATE_TRANSLATION.*fr-CA/)
})

it('keeps regional versions distinguishable and accepts languages outside the UI catalogs', async () => {
  for (const lang of ['en-US', 'en-GB', 'it']) {
    write('posts/' + lang + '.md', translatedPost('translationKey: walk\nlang: ' + lang, 'Walk'))
  }
  const {model} = await compilePublication(config())
  const versions = model.articles[0]!.translations!
  expect(versions.map(v => v.lang)).toEqual(['en-GB', 'en-US', 'it'])
  expect(new Set(versions.map(v => v.label)).size).toBe(3)
  expect(versions[2]?.label).toMatch(/italiano/i)
})

it.each(['""', '[]', 'true', 'null'])('rejects an invalid translationKey of %s', async value => {
  write('posts/entry.md', translatedPost('translationKey: ' + value, 'Post'))
  await expect(compilePublication(config())).rejects.toThrow(/INVALID_FRONT_MATTER.*translationKey/)
})

it('reports translation keys on listings that do not render articles', async () => {
  write('posts/index.md', '---\ntranslationKey: archive\n---\n# Posts')
  await expect(compilePublication(config())).rejects.toThrow(/INVALID_TRANSLATION_TARGET.*posts\/index.md/)
})

it('distinguishes generated labels from identical author-supplied titles and navigation', async () => {
  write('slug.yml', 'sections: {notes: posts, projects: projects}\nnav: [{path: /, label: Home}, /posts, /notes, /projects]\n')
  write('posts/index.md', 'A short introduction.')
  write('posts/first.md', dated + '# Entry')
  write('notes/index.md', '# Notes')
  write('notes/first.md', dated + '# Entry')
  write('projects/index.md', '---\ntitle: Projects\n---\nSelected work.')
  const {model} = await compilePublication(config())
  expect(model.nav.map(item => [item.label, item.labelKey])).toEqual([
    ['Home', undefined],
    ['Posts', 'posts'],
    ['Notes', undefined],
    ['Projects', undefined],
  ])
  const intro = model.pages.find(page => page.section === 'posts')!
  expect(intro.html).toContain('A short introduction.')
  expect(intro.html).not.toContain('<h1')
})

it('discovers conventional root sections/pages in default order without slug.yml, supports nav order, and localizes the static interface', async () => {
  write('posts/first.md', dated + '# First Post')
  write('notes/note.md', dated + '# Quick Note')
  write('projects/tool.md', '# Tool')
  write('about.md', '# About')
  write('uses.md', '# Uses')
  write('README.md', '# Repo docs stay private by default')

  const zeroConfig = await compilePublication(config())
  expect(zeroConfig.warnings).toEqual([])
  expect(zeroConfig.model.nav.map(n => [n.path, n.label])).toEqual([
    ['/', 'Home'],
    ['/posts', 'Posts'],
    ['/notes', 'Notes'],
    ['/projects', 'Projects'],
    ['/about', 'About'],
    ['/uses', 'Uses'],
  ])
  expect(zeroConfig.model.pages.some(p => /readme/i.test(p.sourcePath))).toBe(false)

  // Frontmatter order reorders auto nav without requiring slug.yml nav
  write('about.md', '---\norder: 1\n---\n# About')
  write('notes/index.md', '---\norder: 2\n---\n# Field Notes')
  const reordered = await compilePublication(config())
  expect(reordered.model.nav.map(n => [n.path, n.label])).toEqual([
    ['/', 'Home'],
    ['/about', 'About'],
    ['/notes', 'Field Notes'],
    ['/posts', 'Posts'],
    ['/projects', 'Projects'],
    ['/uses', 'Uses'],
  ])

  // The author’s configured language controls the static export.
  fs.rmSync(path.join(root, 'notes', 'index.md'))
  write('about.md', '# 关于我')
  write('slug.yml', 'lang: zh-CN\n')
  const zhBuild = await buildStaticSite(config())
  expect(zhBuild.model.nav.map(n => [n.path, n.label])).toEqual([
    ['/', '首页'],
    ['/posts', '文章'],
    ['/notes', '随笔'],
    ['/projects', '项目'],
    ['/about', '关于我'],
    ['/uses', 'Uses'],
  ])
  const postsHtml = fs.readFileSync(path.join(root, 'out', 'posts', 'index.html'), 'utf8')
  expect(postsHtml).toContain('发布于')
  expect(postsHtml).toContain('阅读时间：')
  const homeHtml = fs.readFileSync(path.join(root, 'out', 'index.html'), 'utf8')
  expect(homeHtml).toContain('归档')
}, 120000)

it('uses a neutral offline default profile locally without leaking sample Octo data while keeping CI fail-closed', async () => {
  write('slug.yml', 'title: Local Notes\n')
  write('posts/hello.md', dated + '# Hello Offline\n\nPlain local folder.')

  const cliConfig = resolveCliBuildConfig({SLUG_CONTENT_DIR: root}, [])
  expect(cliConfig.allowOfflineProfile).toBe(true)
  expect(cliConfig.profileFixturePath).toBeUndefined()

  // CI mode still requires explicit GitHub repository context
  expect(() => resolveCliBuildConfig({SLUG_CONTENT_DIR: root, GITHUB_ACTIONS: 'true'}, [])).toThrow(
    /GITHUB_REPOSITORY/,
  )

  const built = await buildStaticSite({
    ...cliConfig,
    outputDir: path.join(root, 'out'),
  })
  expect(built.model.site.profile.login).toBe('')
  expect(built.model.site.profile.avatarUrl).toBe('')
  expect(built.model.site.profile.name).toBe('Local Notes')
  expect(built.model.repositories).toEqual([])
  expect(built.model.showcase.mode).toBe('empty')
  expect(built.atomXml).toContain('<name>Local Notes</name>')

  const homeHtml = fs.readFileSync(path.join(root, 'out', 'index.html'), 'utf8')
  expect(homeHtml).toContain('data-avatar-fallback="true"')
  expect(homeHtml).not.toContain('@octo')

  // prepareDevPublication also uses neutral offline profile for explicit SLUG_CONTENT_DIR
  const devResult = await prepareDevPublication({SLUG_CONTENT_DIR: root})
  expect(devResult.contentDir).toBe(path.resolve(root))
}, 120000)

it('merges inline site settings and warns about unpublished root Markdown', async () => {
  write('slug.yml', 'title: File\nlang: fr\ncomments: false\n')
  write('posts/post.md', dated + '# Post')
  write('extra.md', '# Extra')
  write('README.md', 'Help')
  write('Example GFM.md', '# Lost')
  const inlineConfig = 'title: Inline\npages: [extra.md]\nnav: [/, /extra]\ncomments: true'
  const siteSettings = loadRepositorySiteConfig(root, inlineConfig)
  const {model, diagnosticWarnings} = await compilePublication({...config(), siteSettings})
  expect(model.site).toMatchObject({title: 'Inline', lang: 'fr', commentsOrigin: 'https://comments.slug.md'})
  expect(model.nav).toHaveLength(2)
  expect(diagnosticWarnings.filter(d => d.code === 'UNPUBLISHED_MARKDOWN').map(d => d.file)).toEqual(['Example GFM.md'])
  const override = await compilePublication({...config(), siteSettings, title: 'Input', comments: false})
  expect(override.model.site).toMatchObject({title: 'Input', comments: false})
  await expect(compilePublication({...config(), siteSettings: loadRepositorySiteConfig(root, 'titel: typo')})).rejects.toThrow('Action config')
})
