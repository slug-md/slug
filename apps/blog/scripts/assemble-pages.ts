import {copyPublicationAssets} from './copy-assets'
import type {IndexFile} from 'pagefind'
import {writeSearchFiles} from '../src/build/search-index'
import {documentRoute, exportSlug, exportSection} from '../src/lib/export-slug'
import {PAGINATION_PREFIX} from '../src/lib/pagination'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {countPosts, publicationManifests} from '../src/build/article-groups'
import {publicationImages} from '../src/build/assets'
import {renderAliasRedirectHtml, resolveAliasTarget} from '../src/build/aliases'
import {generateSitemapXml} from '../src/build/sitemap'
import type {PageRecord, PublicationModel} from '../src/build/types'
import {verifyPagesArtifact} from '../src/build/verify-artifact'

const DRAFT_MARKER = '.slug-draft-preview'

export interface AssemblePagesInput {
  draftPreview?: boolean
  pageSize?: number
  appRoot: string
  viteOutputDir?: string
  contentDir: string
  outputDir: string
  model: PublicationModel
  searchFiles: IndexFile[]
  atomXml: string
  sitemapXml?: string
}

export interface AssemblePagesSummary {
  basePath: string
  outputDir: string
  totalPosts: number
  nativePrerenderedCount: number
  fallbackRenderedCount: number
  fallbackRenderedStems: string[]
  copiedAssetCount: number
}

function containsPath(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)
}

// The swap removes the entire previous directory. Check both the configured
// paths and their real locations, including aliases through symlinked parents.
export function assertSafeOutputDirectory({
  outputDir,
  contentDir,
  appRoot,
  draftPreview,
}: Pick<AssemblePagesInput, 'outputDir' | 'contentDir' | 'appRoot' | 'draftPreview'>) {
  const output = path.resolve(outputDir)
  const stat = fs.lstatSync(output, {throwIfNoEntry: false})
  if (!stat) return
  const unsafe = new Error('Unsafe output directory: ' + output + '. Choose a separate directory for the Pages artifact.')
  if (!stat.isDirectory()) throw unsafe

  // A derived preview path might already belong to another site or contain unrelated files.
  if (
    draftPreview &&
    fs.readdirSync(output).length &&
    !fs.lstatSync(path.join(output, DRAFT_MARKER), {throwIfNoEntry: false})?.isFile()
  ) {
    throw new Error('Refusing to overwrite an existing directory with a draft preview: ' + output)
  }
  const realOutput = fs.realpathSync.native(output)
  // The portable CLI accepts arbitrary --out-dir paths, including outside the blog.
  let requireBuild = process.env.SLUG_CLI === '1'
  for (const root of [contentDir, appRoot]) {
    if (containsPath(output, root)) throw unsafe
    if (!fs.existsSync(root)) continue
    const realRoot = fs.realpathSync.native(root)
    if (containsPath(realOutput, realRoot)) throw unsafe
    if (containsPath(realRoot, realOutput)) requireBuild = true
  }
  if (requireBuild && fs.readdirSync(output).length > 0) {
    const previousBuild = ['.nojekyll', 'index.html', 'feed.xml'].every(name =>
      fs.lstatSync(path.join(output, name), {throwIfNoEntry: false})?.isFile(),
    )
    if (!previousBuild) throw unsafe
  }
}

async function renderMissingDocumentFromServer(
  serverEntry: string,
  article: PageRecord,
  basePath: string,
): Promise<{html: string; rsc: Uint8Array | null}> {
  const mod = (await import(`${pathToFileURL(serverEntry).href}?t=${Date.now()}`)) as {
    default: ((req: Request) => Promise<Response>) | {fetch: (req: Request) => Promise<Response>}
  }
  const handler = typeof mod.default === 'function' ? mod.default : mod.default.fetch
  const url = 'http://localhost' + basePath + '/' + documentRoute(article, true).join('/')
  const htmlRes = await handler(new Request(url))
  if (!htmlRes.ok) {
    throw new Error(`Fallback SSR for ${article.encodedPath} failed with status ${htmlRes.status}`)
  }
  const html = await htmlRes.text()

  const rscRes = await handler(
    new Request(url, {
      headers: {Accept: 'text/x-component', RSC: '1'},
    }),
  )
  const rsc = rscRes.ok ? new Uint8Array(await rscRes.arrayBuffer()) : null
  return {html, rsc}
}

/**
 * Assemble the final static GitHub Pages artifact into an isolated staging directory,
 * verify all invariants (canonical URLs, meta descriptions, assets, feed, comment embeds),
 * and atomically swap into `outputDir` so a failed build never overwrites a live artifact.
 */
export async function assemblePagesArtifact(input: AssemblePagesInput): Promise<AssemblePagesSummary> {
  const viteOutputDir = input.viteOutputDir ?? path.join(input.appRoot, 'dist')
  const clientDir = path.join(viteOutputDir, 'client')
  const serverEntry = path.join(viteOutputDir, 'server', 'index.js')

  if (!fs.existsSync(clientDir)) {
    throw new Error(`Expected Vinext export output at ${clientDir}. Run vite build first.`)
  }

  const basePath = input.model.site.encodedBasePath
  const baseSegment = basePath.replace(/^\/+/, '')
  const outputParent = path.dirname(path.resolve(input.outputDir))
  fs.mkdirSync(outputParent, {recursive: true})

  const stagingDir = path.join(outputParent, `.pages-staging-${process.pid}-${Date.now()}`)
  fs.rmSync(stagingDir, {recursive: true, force: true})
  fs.mkdirSync(stagingDir, {recursive: true})

  try {
    // 1. Copy basePath-scoped or root client assets & static HTML into stagingDir.
    const sourceRoot = baseSegment ? path.join(clientDir, baseSegment) : clientDir
    if (!fs.existsSync(sourceRoot)) {
      throw new Error(`Expected Vinext basePath output directory at ${sourceRoot}`)
    }

    const documents: PageRecord[] = [...input.model.articles, ...input.model.pages]
    const dynamic = new Set([
      ...input.model.sections.map(s => exportSection(s.name)),
      ...input.model.pages.filter(page => !page.section).map(exportSlug),
    ])
    for (const entry of fs.readdirSync(sourceRoot, {withFileTypes: true})) {
      if (entry.name === '.vite' || entry.name === 'vinext-client-entry-manifest.json') continue
      if (dynamic.has(entry.name.replace(/\.(html|txt)$/, ''))) continue
      fs.cpSync(path.join(sourceRoot, entry.name), path.join(stagingDir, entry.name), {recursive: true})
    }

    // 2. Normalize root index.html (Vinext writes `<baseSegment>.html` when basePath is set and trailingSlash is false).
    const rootHtmlSource = baseSegment
      ? path.join(clientDir, `${baseSegment}.html`)
      : path.join(clientDir, 'index.html')
    if (!fs.existsSync(rootHtmlSource)) {
      throw new Error(`Missing exported root HTML at ${rootHtmlSource}`)
    }
    fs.copyFileSync(rootHtmlSource, path.join(stagingDir, 'index.html'))
    const rootPayload = rootHtmlSource.replace(/\.html$/, '.txt')
    if (fs.existsSync(rootPayload)) fs.copyFileSync(rootPayload, path.join(stagingDir, 'index.txt'))

    // 3. Copy 404.html to site root.
    const notFoundSource = path.join(clientDir, '404.html')
    if (!fs.existsSync(notFoundSource)) {
      throw new Error(`Missing exported 404.html at ${notFoundSource}`)
    }
    fs.copyFileSync(notFoundSource, path.join(stagingDir, '404.html'))

    // Publish each archive as a directory index alongside its document files.
    const folders = [
      ...input.model.sections.map(section => section.name),
      ...input.model.pages.flatMap(page =>
        page.tree && !page.sectionIndex && page.stem === 'index' ? [page.tree.directory] : [],
      ),
    ]
    for (const name of folders) {
      const sectionDir = path.join(stagingDir, name)
      fs.mkdirSync(sectionDir, {recursive: true})
      const source = path.join(sourceRoot, ...name.split('/').map(exportSection))
      fs.copyFileSync(source + '.html', path.join(sectionDir, 'index.html'))
      if (fs.existsSync(source + '.txt')) {
        fs.copyFileSync(source + '.txt', path.join(sectionDir, 'index.txt'))
        fs.copyFileSync(source + '.txt', path.join(stagingDir, name + '.txt'))
      }
    }

    const nativePrerendered: string[] = []
    const fallbackRendered: string[] = []

    for (const article of documents) {
      if (article.stem === 'index') continue
      const source = path.join(sourceRoot, ...documentRoute(article, true))
      const documentDir = path.join(stagingDir, article.tree?.directory ?? article.section)
      fs.mkdirSync(documentDir, {recursive: true})
      const vinextHtmlPath = source + '.html'
      const targetHtmlPath = path.join(documentDir, `${article.stem}.html`)
      const targetRscPath = path.join(documentDir, `${article.stem}.txt`)

      if (fs.existsSync(vinextHtmlPath)) {
        fs.copyFileSync(vinextHtmlPath, targetHtmlPath)
        const vinextRscPath = source + '.txt'
        if (fs.existsSync(vinextRscPath)) {
          fs.copyFileSync(vinextRscPath, targetRscPath)
        }
        nativePrerendered.push(article.stem)
      } else {
        const {html, rsc} = await renderMissingDocumentFromServer(serverEntry, article, basePath)
        fs.writeFileSync(targetHtmlPath, html, 'utf-8')
        if (rsc) {
          fs.writeFileSync(targetRscPath, rsc)
        }
        fallbackRendered.push(article.stem)
      }
    }

    // 7. Copy referenced assets before hashing images for full Community articles.
    const copiedAssetCount = copyPublicationAssets(input.model, input.contentDir, stagingDir)
    const image = input.model.site.community ? publicationImages(stagingDir, input.model.site.baseUrl) : undefined
    const manifests = publicationManifests(input.model, (file, json) => {
      const target = path.join(stagingDir, file)
      fs.mkdirSync(path.dirname(target), {recursive: true})
      fs.writeFileSync(target, json)
    }, image)
    for (const [file, manifest] of Object.entries(manifests)) {
      if (manifest !== undefined) fs.writeFileSync(path.join(stagingDir, file), manifest)
    }

    // 8. Emit redirect HTML stubs for per-article front-matter aliases, Atom 1.0 feed, sitemap.xml, and .nojekyll.
    const sectionNames = new Set(input.model.sections.map(s => s.name.toLowerCase()))
    for (const article of documents) {
      for (const aliasPath of article.aliases ?? []) {
        const resolved = resolveAliasTarget(aliasPath, sectionNames)
        if (!resolved.ok) {
          throw new Error(resolved.message)
        }
        const root = resolved.value.outputRelPath.split('/')[0].toLowerCase()
        if (input.pageSize && (root === PAGINATION_PREFIX || root === PAGINATION_PREFIX + '.html')) {
          throw new Error(`Alias "${aliasPath}" conflicts with the reserved pagination directory`)
        }
        const aliasDest = path.join(stagingDir, ...resolved.value.outputRelPath.split('/'))
        fs.mkdirSync(path.dirname(aliasDest), {recursive: true})
        const redirectHtml = renderAliasRedirectHtml({
          canonicalUrl: article.canonicalUrl,
          targetHref: article.encodedPath,
          title: article.title,
          lang: article.lang || input.model.site.lang,
        })
        fs.writeFileSync(aliasDest, redirectHtml, 'utf-8')
      }
    }

    const sitemapXml = input.sitemapXml ?? generateSitemapXml(input.model)

    fs.writeFileSync(path.join(stagingDir, 'feed.xml'), input.atomXml, 'utf-8')
    fs.writeFileSync(path.join(stagingDir, 'sitemap.xml'), sitemapXml, 'utf-8')
    fs.writeFileSync(path.join(stagingDir, '.nojekyll'), '')
    if (input.draftPreview) fs.writeFileSync(path.join(stagingDir, DRAFT_MARKER), '')

    // 9. Verify the complete staged artifact BEFORE replacing outputDir.
    writeSearchFiles(input.searchFiles, stagingDir)
    verifyPagesArtifact(stagingDir, input.model, input.searchFiles, input.pageSize)

    // 10. Atomically swap stagingDir into outputDir.
    assertSafeOutputDirectory(input)
    const resolvedOutput = path.resolve(input.outputDir)
    const backupDir = `${resolvedOutput}.backup-${process.pid}-${Date.now()}`
    const hadPrevious = fs.existsSync(resolvedOutput)
    if (hadPrevious) {
      fs.renameSync(resolvedOutput, backupDir)
    }
    try {
      fs.renameSync(stagingDir, resolvedOutput)
      if (hadPrevious) {
        fs.rmSync(backupDir, {recursive: true, force: true})
      }
    } catch (swapErr) {
      if (hadPrevious && fs.existsSync(backupDir) && !fs.existsSync(resolvedOutput)) {
        fs.renameSync(backupDir, resolvedOutput)
      }
      throw swapErr
    }

    return {
      basePath: basePath || '/',
      outputDir: resolvedOutput,
      totalPosts: countPosts(input.model.articles),
      nativePrerenderedCount: nativePrerendered.length,
      fallbackRenderedCount: fallbackRendered.length,
      fallbackRenderedStems: fallbackRendered,
      copiedAssetCount,
    }
  } catch (err) {
    fs.rmSync(stagingDir, {recursive: true, force: true})
    throw err
  }
}
