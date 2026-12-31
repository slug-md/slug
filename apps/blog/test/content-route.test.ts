import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it} from 'vitest'
import {compilePublication} from '../src/build/compile-publication'
import {articleRoute, contentRouteKey, normalizeNavRoute} from '../src/lib/href'
import {buildRoutes, rebaseModelForRuntime} from '../src/lib/publication'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, {recursive: true, force: true})
})

it('matches encoded search paths to decoded publication keys', () => {
  expect(contentRouteKey([])).toBe('')
  const note = articleRoute('阅读 100%', 'notes')
  expect(contentRouteKey(note.slice(1).split('/'))).toBe('notes/阅读 100%')
  expect(contentRouteKey(['%E7%AC%94%E8%AE%B0', '%2541'])).toBe('笔记/%41')
  expect(contentRouteKey(['notes', '%252F'])).toBe('notes/%2F')
  expect(contentRouteKey(['notes%2Fstory'])).toBeUndefined()
  expect(contentRouteKey(['notes', '100%'])).toBeUndefined()
})

it('normalizes nav routes across exact basePath root, nested trees, and RFC 3986 sub-delimiters', () => {
  expect(normalizeNavRoute('/journal', '/journal')).toBe('/')
  expect(normalizeNavRoute('/journal/', '/journal')).toBe('/')
  expect(normalizeNavRoute('/journal/about!me', '/journal')).toBe('/about%21me')
  expect(normalizeNavRoute('/%e7%ac%94%e8%ae%b0/a(b)', '')).toBe('/%E7%AC%94%E8%AE%B0/a%28b%29')

  expect(normalizeNavRoute('/journal/笔记/API%20100%25/auth', '/journal')).toBe('/%E7%AC%94%E8%AE%B0/API%20100%25/auth')
  expect(normalizeNavRoute('/journal/notes/%2541', '/journal')).toBe('/notes/%2541')
})

it('rebases development links without changing canonical identity or decoded export filenames', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slug-pub-'))
  tempDirs.push(dir)
  fs.mkdirSync(path.join(dir, '笔记'), {recursive: true})
  fs.writeFileSync(path.join(dir, 'slug.yml'), 'sections:\n  笔记: {kind: posts}\npages: [about me.md]\n')
  fs.writeFileSync(path.join(dir, 'about me.md'), '# About me\n')
  fs.writeFileSync(path.join(dir, '笔记', 'hello.md'), '---\npublished: 2026-01-01\nmodified: 2026-01-01\n---\n# Hi\n')

  const compiled = await compilePublication({
    contentDir: dir,
    outputDir: path.join(dir, 'out'),
    owner: 'octo',
    repo: 'journal',
    sha: 'HEAD',
    timezone: 'UTC',
    baseUrl: 'https://octo.github.io/journal',
    profileFixturePath: path.resolve(import.meta.dirname, '../fixtures/sample-profile.json'),
  })
  const devModel = rebaseModelForRuntime(compiled.model, '')
  expect(devModel.site.encodedBasePath).toBe('')
  const page = devModel.pages.find(p => p.stem === 'about me')!
  expect(page.encodedPath).toBe('/about%20me')
  expect(page.decodedPath).toBe('/about me')
  expect(page.canonicalUrl).toBe('https://octo.github.io/journal/about%20me')
  expect(devModel.articles[0].encodedPath).toBe('/%E7%AC%94%E8%AE%B0/hello')
  const files = buildRoutes(devModel).map(route => route.file)
  expect(files).toEqual(expect.arrayContaining(['笔记/index', '笔记/hello', 'about me']))
  expect(files).toEqual(buildRoutes(compiled.model).map(route => route.file))
})
