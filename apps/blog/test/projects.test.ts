import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {buildStaticSite} from '../scripts/build-site'
import {compilePublication} from '../src/build/compile-publication'
import {lookupPublicRepositories, type OctokitLike} from '../src/build/github-profile'

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'slug-projects-'))
})
afterEach(() => fs.rmSync(root, {recursive: true, force: true}))
function write(name: string, body: string) {
  const full = path.join(root, name)
  fs.mkdirSync(path.dirname(full), {recursive: true})
  fs.writeFileSync(full, body)
}
function config() {
  return {
    contentDir: root,
    outputDir: path.join(root, 'out'),
    baseUrl: 'https://octo.github.io/journal',
    owner: 'octo',
    repo: 'journal',
    sha: 'HEAD',
    timezone: 'UTC',
    profileFixturePath: path.resolve(import.meta.dirname, '../fixtures/sample-profile.json'),
  }
}
const folder = 'sections: {projects: {kind: projects}}\nnav: [/, /projects]'
const page = 'pages: [projects.md, about.md]\nnav: [/projects]'
const md = (fields: string, body = '') => '---\n' + fields + '\n---\n' + body
it('exports a curated project archive and undated details with slug, intro, actions, aliases and assets', async () => {
  write('slug.yml', folder + '\npages: [about.md]')
  write('about.md', '[Work](projects/index.md)')
  write(
    'projects/index.md',
    md(
      `title: My work
aliases: [/portfolio]
projects:
  - page: case.md
    title: A case study
  - repo: octocat/Spoon-Knife
  - page: ../about.md`,
      'Start [here](../assets/list.csv).',
    ),
  )
  write('assets/list.csv', 'day,minutes')
  write(
    'projects/case.md',
    md('title: Original\nrepo: octocat/Hello-World\nslug: "猫 100%"\ndemo: https://example.org/demo', 'A long story.'),
  )
  write('projects/extra.md', '# Extra')
  const {model, atomXml, sitemapXml} = await buildStaticSite(config())
  const read = (name: string) => fs.readFileSync(path.join(root, 'out', name), 'utf8')
  const html = read('projects/index.html')
  expect(model.nav[1]?.label).toBe('My work')
  expect(model.articles).toEqual([])
  expect(html).toContain('href="/journal/projects/%E7%8C%AB%20100%25"')
  expect(html).toContain('href="/journal/about"')
  expect(html).toContain('href="https://github.com/octocat/Hello-World"')
  expect(html).toContain('href="https://example.org/demo"')
  expect(html.indexOf('Start ')).toBeLessThan(html.indexOf('A case study'))
  expect(html).not.toContain('href="/journal/projects/extra"')
  expect(read('projects/猫 100%.html')).toContain('href="https://example.org/demo"')
  expect(read('projects/extra.html')).toContain('Extra')
  expect(read('about.html')).toContain('href="/journal/projects/"')
  expect(read('portfolio.html')).toContain('https://octo.github.io/journal/projects/')
  expect(read('assets/list.csv')).toBe('day,minutes')
  expect(atomXml).not.toContain('<entry')
  expect(sitemapXml.match(/<loc>https:\/\/octo.github.io\/journal\/projects\/<\/loc>/g)).toHaveLength(1)
  expect(sitemapXml).not.toContain('/projects/index')
}, 120000)

it('generates a listing with ordered children, drops drafts, and distinguishes an empty explicit list', async () => {
  write('slug.yml', folder)
  write('projects/z.md', md('order: 2', '# First'))
  write('projects/b.md', '# B')
  write('projects/a.md', '# A')
  write('projects/private.md', md('draft: true', '# Secret'))
  const {model} = await compilePublication(config())
  const listing = model.pages.find(p => p.sectionIndex)
  expect(listing?.headingOnly).toBe(true)
  expect(listing?.projects?.map(p => p.title)).toEqual(['First', 'A', 'B'])
  expect(model.pages).toHaveLength(4)
  write('projects/index.md', md('projects: []', '# Hidden list'))
  expect((await compilePublication(config())).model.pages.find(p => p.sectionIndex)?.projects).toEqual([])
})

it('automatically lists bundles alongside flat project files in source order and respects slugs', async () => {
  write('projects/zeta/index.md', md('order: 1', '# First'))
  write('projects/alpha/index.md', md('slug: reader\nrepo: octocat/Hello-World', '# Reader'))
  write('projects/bravo.md', '# Bravo')
  write('projects/charlie/index.md', '# Charlie')
  write('projects/draft/index.md', md('draft: true'))
  const {model} = await compilePublication(config())
  const listing = model.pages.find(p => p.sectionIndex)
  expect(listing?.projects?.map(p => p.href)).toEqual([
    '/projects/zeta',
    '/projects/reader',
    '/projects/bravo',
    '/projects/charlie',
  ])
  expect(listing?.projects?.[1]).toMatchObject({title: 'Reader', repository: {name: 'Hello-World'}})
})

it('uses local content before repository defaults and keeps public repository records independent', async () => {
  write('slug.yml', page)
  write('about.md', '# Original\n\nMy words.')
  write(
    'projects.md',
    md(`title: Portfolio
projects:
  - repo: OCTOCAT/hello-world
    title: A different title
    page: about.md
  - repo: missing
    title: Fallback
    url: https://example.org/
  - repo: octocat/Spoon-Knife`),
  )
  const {model, warnings} = await compilePublication(config())
  const listing = model.pages.find(p => p.stem === 'projects')
  expect(listing?.headingOnly).toBe(true)
  expect(listing?.projects?.[0]).toMatchObject({
    title: 'A different title',
    href: '/about',
    description: 'My words.',
    repository: {name: 'Hello-World'},
  })
  expect(listing?.projects?.[1]?.repository).toBeUndefined()
  expect(warnings).toHaveLength(1)
  expect(model.repositories.find(r => r.name === 'Hello-World')?.description).not.toBe('My words.')
})

it.each([
  '{repo: missing}',
  '{title: NoLink}',
  '{page: projects.md}',
  '{page: hidden.md}',
  '{page: ../about.md}',
  '{url: "javascript:bad", title: Test}',
  '{page: about.md, url: "https://example.org"}',
  '{page: about.md, typo: hello}',
  '{demo: "http://example.org", page: about.md}',
])('rejects invalid entry %s', async entry => {
  write('slug.yml', page)
  write('about.md', '# About')
  write('projects.md', md('projects: [' + entry + ']'))
  await expect(compilePublication(config())).rejects.toThrow('INVALID_PROJECT')
})

it('rejects duplicate references and conflicting index ownership', async () => {
  write('slug.yml', page)
  write('about.md', '# About')
  write('projects.md', md('projects: [{repo: octocat/Hello-World}, {repo: octocat/hello-world}]'))
  await expect(compilePublication(config())).rejects.toThrow('DUPLICATE_PROJECT')
  write('slug.yml', folder + '\npages: [projects.md]')
  write('projects/index.md', '# Duplicate')
  await expect(compilePublication(config())).rejects.toThrow('DUPLICATE_OUTPUT_PATH')
})

it('batches additional lookups, retaining only explicitly public results from a partial response', async () => {
  const publicRepo = {
    id: 123,
    name: 'example',
    url: 'https://github.com/org/example',
    visibility: 'PUBLIC',
    isPrivate: false,
  }
  const graphql = vi
    .fn()
    .mockRejectedValue({data: {r0: publicRepo, r1: {...publicRepo, visibility: 'INTERNAL'}, r2: null}})
  const repos = await lookupPublicRepositories(['org/example', 'org/internal', 'org/missing'], {
    octokit: {graphql} as unknown as OctokitLike,
  })
  expect(graphql).toHaveBeenCalledTimes(1)
  expect([...repos.keys()]).toEqual(['org/example'])
})

it('rejects a draft index with live children and a conflicting repo on a case study', async () => {
  write('slug.yml', folder)
  write('projects/reader.md', md('repo: octocat/Hello-World', '# Reader'))
  write('projects/index.md', md('draft: true', '# Work'))
  await expect(compilePublication(config())).rejects.toThrow('INVALID_SECTION_INDEX')
  write('projects/index.md', md('projects: [{page: reader.md, repo: octocat/Spoon-Knife}]'))
  await expect(compilePublication(config())).rejects.toThrow('Repository conflicts')
})

it('omits a section with only drafts, while an intro alone still publishes', async () => {
  write('slug.yml', 'sections: {projects: {kind: projects}}')
  write('projects/item.md', md('draft: true', '# Private'))
  const empty = await compilePublication(config())
  expect(empty.model.pages).toHaveLength(0)
  expect(empty.sitemapXml).not.toContain('/projects/')
  write('projects/index.md', '# Work in progress')
  const intro = await compilePublication(config())
  expect(intro.model.pages[0]?.canonicalUrl).toBe('https://octo.github.io/journal/projects/')
})

it('preserves authored projects: [] index with no body/children, allows YAML null fields, and deduplicates unavailable repos and equivalent URLs', async () => {
  write('slug.yml', folder)
  write('projects/index.md', md('projects: []'))
  const emptyExplicit = await compilePublication(config())
  expect(emptyExplicit.model.pages.find(p => p.sectionIndex)?.projects).toEqual([])
  expect(emptyExplicit.model.nav.map(n => n.path)).toEqual(['/', '/projects'])

  write('projects/index.md', md('projects:\n'))
  write('projects/detail.md', md('repo:\ndemo:\norder:\n', '# Detail'))
  const withNulls = await compilePublication(config())
  expect(withNulls.model.pages.find(p => p.sectionIndex)?.projects?.map(p => p.title)).toEqual(['Detail'])

  write('slug.yml', page)
  write('about.md', '# About')
  write(
    'projects.md',
    md(`projects:
  - repo: missing/repo
    page: about.md
  - repo: MISSING/REPO
    title: Fallback
    url: https://example.org/one`),
  )
  await expect(compilePublication(config())).rejects.toThrow('DUPLICATE_PROJECT')

  write(
    'projects.md',
    md(`projects:
  - title: First
    url: https://example.org/app
  - title: Second
    url: https://EXAMPLE.ORG/app/`),
  )
  await expect(compilePublication(config())).rejects.toThrow('DUPLICATE_PROJECT')
})

it('accepts GitHub repo URLs, string shorthands, and root-relative/extensionless page paths in projects', async () => {
  write('slug.yml', folder + '\npages: [about]')
  write('about.md', '# About Page\n\nSummary text.')
  write('projects/reader.md', '# Weekend Reader\n\nCase study.')
  write(
    'projects/index.md',
    md(`title: Work
projects:
  - https://github.com/octocat/Spoon-Knife
  - reader.md
  - repo: https://github.com/octocat/Hello-World/
    page: /about`),
  )
  const {model} = await compilePublication(config())
  const listing = model.pages.find(p => p.sectionIndex && p.section === 'projects')
  expect(listing?.projects?.map(p => [p.title, p.href])).toEqual([
    ['Spoon-Knife', 'https://github.com/octocat/Spoon-Knife'],
    ['Weekend Reader', '/projects/reader'],
    ['About Page', '/about'],
  ])
  expect(listing?.projects?.[2]?.repository?.name).toBe('Hello-World')
})
