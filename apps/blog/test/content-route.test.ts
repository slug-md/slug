import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {afterEach, expect, it} from 'vitest'
import {compilePublication} from '../src/build/compile-publication'
import {exportSection, exportSlug} from '../src/lib/export-slug'
import {articleRoute, contentRouteKey, normalizeNavRoute} from '../src/lib/href'
import {contentRoutes, getPublication} from '../src/lib/publication'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, {recursive: true, force: true})
})

it('matches encoded catch-all params to decoded publication keys', () => {
  expect(contentRouteKey([])).toBe('')
  const note = articleRoute('阅读 100%', 'notes')
  expect(contentRouteKey(note.slice(1).split('/'))).toBe('notes/阅读 100%')
  expect(contentRouteKey(['%E7%AC%94%E8%AE%B0', '%2541'])).toBe('笔记/%41')
  expect(contentRouteKey(['notes', '%252F'])).toBe('notes/%2F')
  expect(contentRouteKey(['notes%2Fstory'])).toBeUndefined()
  expect(contentRouteKey(['notes', '100%'])).toBeUndefined()
})

it('normalizes nav routes across exact basePath root, SSR export aliases, and RFC 3986 sub-delimiters', () => {
  expect(normalizeNavRoute('/journal', '/journal')).toBe('/')
  expect(normalizeNavRoute('/journal/', '/journal')).toBe('/')
  expect(normalizeNavRoute('/journal/about!me', '/journal')).toBe('/about%21me')
  expect(normalizeNavRoute('/%e7%ac%94%e8%ae%b0/a(b)', '')).toBe('/%E7%AC%94%E8%AE%B0/a%28b%29')

  const exportedSec = '/' + exportSection('笔记')
  const nested = exportedSec + '/' + exportSection('API 100%')
  const aliases = {[exportedSec]: '/%E7%AC%94%E8%AE%B0', [nested]: '/%E7%AC%94%E8%AE%B0/API%20100%25'}
  expect(normalizeNavRoute('/journal' + nested + '/auth', '/journal', aliases)).toBe(
    '/%E7%AC%94%E8%AE%B0/API%20100%25/auth',
  )
  expect(normalizeNavRoute('/journal' + exportedSec, '/journal', aliases)).toBe('/%E7%AC%94%E8%AE%B0')
  expect(normalizeNavRoute('/journal' + exportedSec + '/entry', '/journal', aliases)).toBe('/%E7%AC%94%E8%AE%B0/entry')
})

it('rebases pages alongside articles in dev and gates export hashing on SLUG_STATIC_EXPORT', async () => {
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
  const modelFile = path.join(dir, 'model.json')
  fs.writeFileSync(modelFile, JSON.stringify(compiled.model))

  const prevModel = process.env.SLUG_BUILD_MODEL
  const prevBase = process.env.SLUG_BASE_PATH
  const prevExport = process.env.SLUG_STATIC_EXPORT
  try {
    process.env.SLUG_BUILD_MODEL = modelFile
    process.env.SLUG_BASE_PATH = ''
    delete process.env.SLUG_STATIC_EXPORT

    const devModel = getPublication()
    expect(devModel.site.encodedBasePath).toBe('')
    expect(devModel.pages.find(p => p.stem === 'about me')?.encodedPath).toBe('/about%20me')
    expect(devModel.pages.find(p => p.stem === 'about me')?.decodedPath).toBe('/about me')

    const devRoutes = contentRoutes()
    expect(devRoutes.has('笔记')).toBe(true)
    expect(devRoutes.has('about me')).toBe(true)

    process.env.SLUG_STATIC_EXPORT = '1'
    const exportRoutes = contentRoutes()
    expect(exportRoutes.has(exportSection('笔记'))).toBe(true)
    const aboutPage = devModel.pages.find(p => p.stem === 'about me')!
    expect(exportRoutes.has(exportSlug(aboutPage))).toBe(true)
  } finally {
    if (prevModel === undefined) delete process.env.SLUG_BUILD_MODEL
    else process.env.SLUG_BUILD_MODEL = prevModel
    if (prevBase === undefined) delete process.env.SLUG_BASE_PATH
    else process.env.SLUG_BASE_PATH = prevBase
    if (prevExport === undefined) delete process.env.SLUG_STATIC_EXPORT
    else process.env.SLUG_STATIC_EXPORT = prevExport
  }
})
