import {copyPublicationAssets} from './copy-assets'
import type {IndexFile} from 'pagefind'
import {writeSearchFiles} from '../src/build/search-index'
import {PAGINATION_PREFIX} from '../src/lib/pagination'
import fs from 'node:fs'
import path from 'node:path'
import {countPosts, publicationManifests} from '../src/build/article-groups'
import {publicationImages} from '../src/build/assets'
import {renderAliasRedirectHtml, resolveAliasTarget} from '../src/build/aliases'
import {generateSitemapXml} from '../src/build/sitemap'
import type {PageRecord, PublicationModel} from '../src/build/types'
import {verifyPagesArtifact} from '../src/build/verify-artifact'

const DRAFT_MARKER = '.slug-draft-preview'

export interface AssemblePagesInput {
  draftPreview?: boolean
  appRoot: string
  viteOutputDir: string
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
  const unsafe = new Error(
    'Unsafe output directory: ' + output + '. Choose a separate directory for the Pages artifact.',
  )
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

/**
 * Assemble the final static GitHub Pages artifact into an isolated staging directory,
 * verify all invariants (canonical URLs, meta descriptions, assets, feed, comment embeds),
 * and atomically swap into `outputDir` so a failed build never overwrites a live artifact.
 */
export async function assemblePagesArtifact(input: AssemblePagesInput): Promise<AssemblePagesSummary> {
  const clientDir = path.join(input.viteOutputDir, 'client')
  const basePath = input.model.site.encodedBasePath
  const outputParent = path.dirname(path.resolve(input.outputDir))
  fs.mkdirSync(outputParent, {recursive: true})

  const stagingDir = fs.mkdtempSync(path.join(outputParent, '.pages-staging-'))
  try {
    // The renderer already writes the final Pages layout, including directory
    // indexes, continuation pages, and versioned navigation data.
    fs.cpSync(clientDir, stagingDir, {recursive: true})
    const documents: PageRecord[] = [...input.model.articles, ...input.model.pages]

    // Copy referenced assets before hashing images for full Community articles.
    const copiedAssetCount = copyPublicationAssets(input.model, input.contentDir, stagingDir)
    const image = input.model.site.community ? publicationImages(stagingDir, input.model.site.baseUrl) : undefined
    const manifests = publicationManifests(
      input.model,
      (file, json) => {
        const target = path.join(stagingDir, file)
        fs.mkdirSync(path.dirname(target), {recursive: true})
        fs.writeFileSync(target, json)
      },
      image,
    )
    for (const [file, manifest] of Object.entries(manifests)) {
      if (manifest !== undefined) fs.writeFileSync(path.join(stagingDir, file), manifest)
    }

    // Emit redirect HTML stubs for per-article front-matter aliases, Atom 1.0 feed, sitemap.xml, and .nojekyll.
    const sectionNames = new Set(input.model.sections.map(s => s.name.toLowerCase()))
    for (const article of documents) {
      for (const aliasPath of article.aliases ?? []) {
        const resolved = resolveAliasTarget(aliasPath, sectionNames)
        if (!resolved.ok) {
          throw new Error(resolved.message)
        }
        const root = resolved.value.outputRelPath.split('/')[0].toLowerCase()
        if (root === PAGINATION_PREFIX || root === PAGINATION_PREFIX + '.html') {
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

    // Verify the complete staged artifact BEFORE replacing outputDir.
    writeSearchFiles(input.searchFiles, stagingDir)
    verifyPagesArtifact(stagingDir, input.model, input.searchFiles)

    // Atomically swap stagingDir into outputDir.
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
      nativePrerenderedCount: documents.filter(doc => doc.stem !== 'index').length,
      fallbackRenderedCount: 0,
      fallbackRenderedStems: [],
      copiedAssetCount,
    }
  } catch (err) {
    fs.rmSync(stagingDir, {recursive: true, force: true})
    throw err
  }
}
