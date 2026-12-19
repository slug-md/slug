import path from 'node:path'
import {expect, it} from 'vitest'
import {compilePublication} from '../src/build/compile-publication'

it('keeps the starter navigable under a project base and the full repository list separate from Projects', async () => {
  const fixtures = path.resolve(import.meta.dirname, '../fixtures')
  const {model, atomXml, warnings} = await compilePublication({
    contentDir: path.join(fixtures, 'sample-content'),
    profileFixturePath: path.join(fixtures, 'sample-profile.json'),
    outputDir: path.join(fixtures, 'unused'),
    owner: 'octo',
    repo: 'journal',
    sha: 'HEAD',
    timezone: 'UTC',
    baseUrl: 'https://octo.github.io/journal',
  })
  expect(warnings).toEqual([])
  expect(model.nav.map(({label, path}) => [label, path])).toEqual([
    ['Home', '/'],
    ['Posts', '/posts'],
    ['Notes', '/notes'],
    ['Projects', '/projects'],
    ['About', '/about'],
    ['Uses', '/uses'],
  ])
  const projects = model.pages.find(p => p.stem === 'projects')?.projects
  expect(projects?.map(p => p.href)).toEqual([
    '/posts/reading-list',
    '/posts/markdown-showcase',
    'https://github.com/octocat/Spoon-Knife',
    'https://docs.github.com/en/get-started/start-your-journey/hello-world',
  ])
  expect(projects?.[1]?.repository?.name).toBe('octocat.github.io')
  expect(model.showcase.items.length).toBeLessThan(model.repositories.length)
  expect(model.pages.find(p => p.stem === 'projects')?.assets).toContain('assets/reading-list.csv')
  expect(model.pages.find(p => p.stem === 'uses')?.aliases).toContain('/toolbox')
  expect(model.articles.find(a => a.lang === 'zh-CN')?.encodedPath).toMatch(/%20100%25$/)
  expect(atomXml).toContain('<id>https://octo.github.io/journal/posts/reading-list</id>')
  expect(atomXml).not.toContain('<id>https://octo.github.io/journal/notes/')
  const docs = [...model.pages, ...model.articles]
  const destinations = new Map(docs.map(doc => [doc.encodedPath, doc.html]))
  const routes = new Set([...model.sections.map(s => '/journal/' + s.name + '/'), ...destinations.keys()])
  for (const [source, html] of destinations) {
    for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
      if (!href || href.startsWith('#')) continue
      const link = new URL(href, 'https://octo.github.io' + source)
      if (link.origin !== 'https://octo.github.io' || link.pathname.startsWith('/journal/assets/')) continue
      expect(routes.has(link.pathname), source + ' → ' + href).toBe(true)
      if (link.hash) expect(destinations.get(link.pathname)).toContain('id="' + link.hash.slice(1) + '"')
    }
  }
}, 30000)

it('keeps development asset URLs local when the publication URL has a Pages prefix', async () => {
  const fixtures = path.resolve(import.meta.dirname, '../fixtures')
  const {model} = await compilePublication(
    {
      contentDir: path.join(fixtures, 'sample-content'),
      profileFixturePath: path.join(fixtures, 'sample-profile.json'),
      outputDir: path.join(fixtures, 'unused'),
      owner: 'octo',
      repo: 'journal',
      sha: 'HEAD',
      timezone: 'UTC',
      baseUrl: 'https://octo.github.io/journal',
    },
    {runtimeBasePath: ''},
  )
  const story = model.articles.find(a => a.sourcePath === 'posts/reading-list.md')!
  expect(story.canonicalUrl).toBe('https://octo.github.io/journal/posts/reading-list')
  expect(story.html).toContain('href="/assets/reading-list.csv"')
  expect(story.html).toContain('href="/notes/reading-list"')
  expect(story.html).not.toContain('href="/journal/')
})
