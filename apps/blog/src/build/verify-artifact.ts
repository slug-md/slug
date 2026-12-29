import fs from 'node:fs'
import path from 'node:path'
import {COMMUNITY_ARTICLES_DIR, COMMUNITY_MANIFESTS_DIR, encodePathSegment} from '@slug/contract'
import {countPosts, publicationManifests} from './article-groups'
import {resolveAliasTarget} from './aliases'
import {searchCacheTag} from './search-index'
import {searchablePage} from '../lib/search'
import {pageDirectory} from '../lib/pagination'
import type {IndexFile} from 'pagefind'
import {publicationAssetOutputPath, publicationImages} from './assets'
import {BuildDiagnosticsError, type ArticleRecord, type BuildDiagnostic, type PublicationModel} from './types'

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
}

function extractAttr(tag: string, attrName: string): string | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')
  const match = re.exec(tag)
  if (!match) return null
  return decodeHtmlEntities(match[1] ?? match[2] ?? '')
}

function findMetaContent(html: string, attr: 'name' | 'property', value: string): string | null {
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? []
  for (const tag of metaTags) {
    if (extractAttr(tag, attr)?.toLowerCase() === value.toLowerCase()) {
      return extractAttr(tag, 'content')
    }
  }
  return null
}

function findCanonicalHref(html: string): string | null {
  const linkTags = html.match(/<link\b[^>]*>/gi) ?? []
  for (const tag of linkTags) {
    if (extractAttr(tag, 'rel')?.toLowerCase() === 'canonical') {
      return extractAttr(tag, 'href')
    }
  }
  return null
}

// Derive page counts independently of the renderer so an omitted last page
// cannot pass verification. A translation is a Home event but shares a Posts row.
function verifyArchivePages(
  outputDir: string,
  model: PublicationModel,
  pageSize: number,
  diagnostics: BuildDiagnostic[],
) {
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) throw new Error('Invalid archive page size')
  function check(articles: ArticleRecord[], section?: string) {
    const total = section ? countPosts(articles) : articles.length
    const pages = Math.max(1, Math.ceil(total / pageSize))
    const directory = pageDirectory(section)
    const encoded = section && encodePathSegment(section)
    const first = (encoded ? '/' + encoded : '') + '/'
    const route = (n: number) => (n === 1 ? first : '/' + pageDirectory(encoded) + '/' + n)
    const href = (n: number) => model.site.encodedBasePath + route(n)
    const links = new Set<string>()
    function requireData(name: string) {
      const file = directory + '/' + name
      const stat = fs.statSync(path.join(outputDir, file), {throwIfNoEntry: false})
      if (!stat?.isFile() || !stat.size) {
        diagnostics.push({file, code: 'MISSING_ARTIFACT_FILE', message: 'Missing or empty archive data'})
      }
    }
    if (pages > 1) {
      if (section) requireData('all.json')
      else {
        const years = new Set(articles.map(article => article.publishedLocalDate.slice(0, 4)))
        for (const year of years) requireData(year + '.json')
      }
    }
    for (let n = 1; n <= pages; n++) {
      const file = n === 1 ? path.join(section ?? '', 'index.html') : directory + '/' + n + '.html'
      if (n > 1) requireData(n + '.txt')
      const target = path.join(outputDir, file)
      if (!fs.statSync(target, {throwIfNoEntry: false})?.isFile()) {
        diagnostics.push({file, code: 'MISSING_ARTIFACT_FILE', message: 'Missing archive'})
        continue
      }
      const html = fs.readFileSync(target, 'utf8')
      if (n > 1 && findCanonicalHref(html) !== model.site.baseUrl + route(n)) {
        diagnostics.push({file, code: 'CANONICAL_MISMATCH', message: 'Incorrect archive canonical URL'})
      }
      const adjacent = new Map<string, string>()
      if (n > 1) adjacent.set('prev', href(n - 1))
      if (n < pages) adjacent.set('next', href(n + 1))
      for (const [tag] of html.matchAll(/<a\b[^>]*>/gi)) {
        const url = extractAttr(tag, 'href')
        if (!url) continue
        links.add(url)
        const rel = extractAttr(tag, 'rel')
        if (rel && adjacent.get(rel) === url.split('#')[0]) adjacent.delete(rel)
      }
      for (const [rel, url] of adjacent) {
        diagnostics.push({file, code: 'MISSING_PAGINATION_LINK', message: `Missing ${rel} link to "${url}"`})
      }
    }
    for (const article of articles) {
      if (!links.has(article.encodedPath)) {
        diagnostics.push({
          file: path.join(section ?? '', 'index.html'),
          field: article.stem,
          code: section ? 'MISSING_POSTS_INDEX_LINK' : 'MISSING_HOME_LINK',
          message: `Archive does not contain link to "${article.encodedPath}"`,
        })
      }
    }
  }
  check(model.articles)
  const bySection = Object.groupBy(model.articles, article => article.section)
  for (const section of model.sections) {
    if (section.kind === 'posts') check(bySection[section.name] ?? [], section.name)
  }
}

/**
 * Post-build verifier asserting output completeness, metadata round-trip parity,
 * asset existence, and comment embeds before publishing the artifact.
 */
export function verifyPagesArtifact(
  outputDir: string,
  model: PublicationModel,
  searchFiles: IndexFile[] = [],
  pageSize?: number,
): void {
  const diagnostics: BuildDiagnostic[] = []

  const requiredFiles = [
    'index.html',
    '404.html',
    'feed.xml',
    'sitemap.xml',
    '.nojekyll',
  ]
  for (const rel of requiredFiles) {
    if (!fs.existsSync(path.join(outputDir, rel))) {
      diagnostics.push({
        file: rel,
        code: 'MISSING_ARTIFACT_FILE',
        message: `Expected generated file "${rel}" is missing from artifact output`,
      })
    }
  }

  const searchCount = model.articles.length + model.pages.filter(searchablePage).length
  if (searchCount) {
    const file = '__slug_search/pagefind-entry.json'
    try {
      const bytes = fs.readFileSync(path.join(outputDir, file))
      const entry = JSON.parse(bytes.toString('utf8'))
      const tag = searchCacheTag(bytes)
      const root = fs.readFileSync(path.join(outputDir, 'index.html'), 'utf8').match(/<html\b[^>]*>/i)?.[0] ?? ''
      if (model.searchCacheTag !== tag || extractAttr(root, 'data-search-cache-tag') !== tag) {
        diagnostics.push({file: 'index.html', code: 'INVALID_SEARCH_INDEX', message: 'Pagefind cache tag mismatch'})
      }
      const languages = Object.values<{page_count: number; hash: string; wasm?: string}>(entry.languages)
      const language = languages[0]
      if (languages.length !== 1 || language?.page_count !== searchCount) throw new Error('Invalid page count')
      const core = [
        'pagefind.js',
        'pagefind-worker.js',
        'pagefind.' + language.hash + '.pf_meta',
        'wasm.' + (language.wasm || 'unknown') + '.pagefind',
      ]
      for (const name of core) {
        const stat = fs.statSync(path.join(outputDir, '__slug_search', name))
        if (!stat.isFile() || !stat.size) throw new Error('Missing search asset')
      }
    } catch {
      diagnostics.push({file, code: 'INVALID_SEARCH_INDEX', message: 'Missing or incomplete Pagefind index'})
    }
  }
  for (const {path: name, content} of searchFiles) {
    const file = '__slug_search/' + name
    const target = path.join(outputDir, file)
    if (!fs.statSync(target, {throwIfNoEntry: false})?.isFile() || !fs.readFileSync(target).equals(content)) {
      diagnostics.push({file, code: 'INVALID_SEARCH_INDEX', message: 'Missing or outdated Pagefind file'})
    }
  }

  const documents = [...model.articles, ...model.pages]
  const directory = (doc: (typeof documents)[number]) => ('tree' in doc && doc.tree ? doc.tree.directory : doc.section)
  const payloads = [
    'index.txt',
    ...model.sections.flatMap(({name}) => [name + '.txt', path.join(name, 'index.txt')]),
    ...documents
      .filter(doc => !('sectionIndex' in doc && doc.sectionIndex))
      .flatMap(doc => {
        const payload = path.join(directory(doc), doc.stem + '.txt')
        return doc.stem === 'index' ? [directory(doc) + '.txt', payload] : [payload]
      }),
  ]
  for (const file of payloads) {
    const stat = fs.statSync(path.join(outputDir, file), {throwIfNoEntry: false})
    if (!stat?.isFile() || stat.size === 0) {
      diagnostics.push({file, code: 'MISSING_ARTIFACT_FILE', message: 'Missing or empty navigation payload'})
    }
  }

  const feedPath = path.join(outputDir, 'feed.xml')
  const feedXml = fs.existsSync(feedPath) ? fs.readFileSync(feedPath, 'utf-8') : ''
  const sitemapPath = path.join(outputDir, 'sitemap.xml')
  const sitemapXml = fs.existsSync(sitemapPath) ? fs.readFileSync(sitemapPath, 'utf-8') : ''
  const archives = new Map<string, string>()
  const feedSections = new Set<string>()
  if (pageSize !== undefined) verifyArchivePages(outputDir, model, pageSize, diagnostics)
  for (const section of model.sections) {
    if (section.feed) feedSections.add(section.name)
    if (pageSize !== undefined && section.kind === 'posts') continue
    const index = path.join(outputDir, section.name, 'index.html')
    if (!fs.existsSync(index))
      diagnostics.push({file: index, code: 'MISSING_ARTIFACT_FILE', message: 'Missing archive'})
    else archives.set(section.name, fs.readFileSync(index, 'utf8'))
  }

  const allReferencedAssets = new Set<string>()
  const sectionNames = new Set(model.sections.map(s => s.name.toLowerCase()))

  for (const article of documents) {
    for (const a of article.assets) allReferencedAssets.add(a)

    const articleRel = path.join(directory(article), article.stem + '.html')
    const articleFull = path.join(outputDir, articleRel)
    if (!fs.existsSync(articleFull)) {
      diagnostics.push({
        file: articleRel,
        code: 'MISSING_ARTICLE_HTML',
        message: `Admitted post "${article.sourcePath}" has no generated HTML at "${articleRel}"`,
      })
      continue
    }

    const html = fs.readFileSync(articleFull, 'utf-8')

    // 1. Canonical URL check
    const canonical = findCanonicalHref(html)
    if (canonical !== article.canonicalUrl) {
      diagnostics.push({
        file: articleRel,
        field: 'canonical',
        code: 'CANONICAL_MISMATCH',
        message: `Expected canonical "${article.canonicalUrl}", found "${canonical ?? '(missing)'}"`,
      })
    }

    // 2. All three description meta tags must round-trip to the exact resolved plain-text description
    if (article.translations) {
      const alternates = (html.match(/<link\b[^>]*\bhreflang=[^>]*>/gi) ?? []).filter(
        tag => extractAttr(tag, 'rel') === 'alternate',
      )
      const links = html.match(/<a\b[^>]*\bhreflang=[^>]*>/gi) ?? []
      for (const version of article.translations) {
        const current = version.canonicalUrl === article.canonicalUrl
        const alternate = alternates.some(
          tag => extractAttr(tag, 'hreflang') === version.lang && extractAttr(tag, 'href') === version.canonicalUrl,
        )
        const linked = links.some(
          tag =>
            extractAttr(tag, 'hreflang') === version.lang &&
            extractAttr(tag, 'href') === model.site.encodedBasePath + version.href &&
            (extractAttr(tag, 'aria-current') === 'page') === current,
        )
        if (!alternate || !linked) {
          diagnostics.push({
            file: articleRel,
            code: 'INVALID_TRANSLATION_LINK',
            message: `Expected a ${version.lang} article link and alternate for "${version.canonicalUrl}"`,
          })
        }
      }
    }

    const metaDesc = findMetaContent(html, 'name', 'description')
    const ogDesc = findMetaContent(html, 'property', 'og:description')
    const twDesc = findMetaContent(html, 'name', 'twitter:description')

    for (const [label, actual] of [
      ['meta[name="description"]', metaDesc],
      ['meta[property="og:description"]', ogDesc],
      ['meta[name="twitter:description"]', twDesc],
    ] as const) {
      if (actual !== article.description) {
        diagnostics.push({
          file: articleRel,
          field: label,
          code: 'DESCRIPTION_META_MISMATCH',
          message: `Expected ${label} to equal resolved description`,
        })
      }
    }

    if ('projects' in article && article.projects) {
      const links = new Set((html.match(/<a\b[^>]*>/gi) ?? []).map(tag => extractAttr(tag, 'href')))
      for (const project of article.projects) {
        const primary = project.href.startsWith('/') ? model.site.encodedBasePath + project.href : project.href
        for (const href of [primary, project.demo, project.repository?.url]) {
          if (href && !links.has(href))
            diagnostics.push({file: articleRel, code: 'MISSING_PROJECT_LINK', message: 'Missing project link ' + href})
        }
      }
    }
    if ('project' in article && article.project) {
      const links = new Set((html.match(/<a\b[^>]*>/gi) ?? []).map(tag => extractAttr(tag, 'href')))
      const {demo, repository, href: projectHref} = article.project
      const source = repository?.url !== projectHref ? repository?.url : undefined
      for (const href of [source, demo]) {
        if (href && !links.has(href))
          diagnostics.push({file: articleRel, code: 'MISSING_PROJECT_LINK', message: 'Missing project link ' + href})
      }
    }

    // 3. Posts index must link to this article's slashless encodedPath
    if (
      pageSize === undefined &&
      'publishedAt' in article &&
      !archives.get(article.section)?.includes(`href="${article.encodedPath}"`)
    ) {
      diagnostics.push({
        file: article.section + '/index.html',
        field: article.stem,
        code: 'MISSING_POSTS_INDEX_LINK',
        message: `Posts index does not contain link to "${article.encodedPath}"`,
      })
    }

    // 4. Atom feed and sitemap.xml must contain entries for this article's canonicalUrl
    if (
      ('publishedAt' in article && feedSections.has(article.section)) !==
      feedXml.includes(`<id>${article.canonicalUrl}</id>`)
    ) {
      diagnostics.push({
        file: 'feed.xml',
        field: article.stem,
        code: 'MISSING_ATOM_ENTRY',
        message: `Incorrect Atom inclusion for "${article.canonicalUrl}"`,
      })
    }
    if (!sitemapXml.includes(`<loc>${article.canonicalUrl}</loc>`)) {
      diagnostics.push({
        file: 'sitemap.xml',
        field: article.stem,
        code: 'MISSING_SITEMAP_ENTRY',
        message: `Sitemap does not contain entry loc "${article.canonicalUrl}"`,
      })
    }

    // 5. Verify any front-matter redirect aliases point canonically to this article
    for (const aliasPath of article.aliases ?? []) {
      const resolved = resolveAliasTarget(aliasPath, sectionNames)
      if (!resolved.ok) continue
      const aliasFull = path.join(outputDir, ...resolved.value.outputRelPath.split('/'))
      if (!fs.existsSync(aliasFull)) {
        diagnostics.push({
          file: resolved.value.outputRelPath,
          field: 'aliases',
          code: 'MISSING_ALIAS_HTML',
          message: `Expected redirect page for alias "${aliasPath}" at "${resolved.value.outputRelPath}"`,
        })
        continue
      }
      const aliasHtml = fs.readFileSync(aliasFull, 'utf-8')
      if (findCanonicalHref(aliasHtml) !== article.canonicalUrl) {
        diagnostics.push({
          file: resolved.value.outputRelPath,
          field: 'aliases',
          code: 'ALIAS_CANONICAL_MISMATCH',
          message: `Redirect alias "${aliasPath}" canonical href does not match "${article.canonicalUrl}"`,
        })
      }
    }

    const embeds = html.match(/<iframe\b[^>]*\bdata-comment-embed="true"[^>]*>/gi) ?? []
    const src = embeds[0] && extractAttr(embeds[0], 'src')
    const thread = src ? URL.parse(src)?.searchParams.get('article') : undefined
    const expectedThread = article.sharedDiscussion?.canonicalUrl ?? article.canonicalUrl
    if (embeds.length !== Number(article.comments) || (article.comments && thread !== expectedThread)) {
      diagnostics.push({
        file: articleRel,
        code: 'INVALID_COMMENT_EMBED',
        message: 'Comment iframe does not match the article settings',
      })
    }
  }
  const communityFiles = new Set<string>()
  const image = model.site.community ? publicationImages(outputDir, model.site.baseUrl) : undefined
  function invalidFile(file: string, reason: string) {
    const body = file.startsWith(COMMUNITY_ARTICLES_DIR + '/')
    diagnostics.push({
      file,
      code: body ? 'INVALID_COMMUNITY_BODY' : 'INVALID_MANIFEST',
      message: reason + (body ? ' Community article body' : ' Community manifest part'),
    })
  }
  const manifests = publicationManifests(model, (file, expected) => {
    communityFiles.add(file)
    const target = path.join(outputDir, file)
    if (!fs.statSync(target, {throwIfNoEntry: false})?.isFile() || !fs.readFileSync(target).equals(Buffer.from(expected))) {
      invalidFile(file, 'Missing or outdated')
    }
  }, image)
  for (const directory of [COMMUNITY_ARTICLES_DIR, COMMUNITY_MANIFESTS_DIR]) {
    const target = path.join(outputDir, directory)
    if (!fs.existsSync(target)) continue
    for (const name of fs.readdirSync(target)) {
      const file = directory + '/' + name
      if (name.endsWith('.json') && !communityFiles.has(file)) invalidFile(file, 'Unlisted')
    }
  }
  for (const [file, expected] of Object.entries(manifests)) {
    const manifest = path.join(outputDir, file)
    if ((fs.existsSync(manifest) ? fs.readFileSync(manifest, 'utf8') : undefined) !== expected) {
      diagnostics.push({
        file,
        code: 'INVALID_MANIFEST',
        message: `${file} does not match the publication`,
      })
    }
  }

  // Ensure all referenced local assets were copied into the artifact
  for (const relAsset of allReferencedAssets) {
    const outputRel = publicationAssetOutputPath(relAsset)
    if (!fs.existsSync(path.join(outputDir, ...outputRel.split('/')))) {
      diagnostics.push({
        file: relAsset,
        code: 'MISSING_COPIED_ASSET',
        message: `Referenced local asset "${relAsset}" was not copied into the Pages artifact`,
      })
    }
  }

  if (diagnostics.length > 0) {
    throw new BuildDiagnosticsError(diagnostics)
  }
}
