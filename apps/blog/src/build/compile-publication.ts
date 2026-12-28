import {projectFields, resolveProjects, type ProjectFields} from './projects'
import {
  createTextFieldLocator,
  navigation,
  reservedRoot,
  reservedSegment,
  validateNavigationTargets,
  type FieldLocator,
  type NavigationDiagnosticHints,
} from './sections'
import {DEFAULT_COMMENTS_ORIGIN, resolveCommentsOrigin} from './comments-origin'
import fs from 'node:fs'
import path from 'node:path'
import {
  ARTICLE_ROUTE_SEGMENT,
  COMMUNITY_ARTICLES_DIR,
  buildArticleIdentityFromParsedBase,
  encodePathSegment,
  stemFromMarkdownFilename,
  validateDecodedSegment,
  type ArticleIdentity,
  parsePagesBaseUrl,
  validCategory,
  validCommunityOwner,
  validCommunityRepo,
} from '@slug/contract'
import type {VFile} from 'vfile'
import {resolveAliasTarget} from './aliases'
import {linkPostVersions} from './article-groups'
import {generateAtomFeed} from './atom'
import {formatSiteLocalDate, resolveIsoTimestamp, validateTimezone} from './dates'
import {discoverContent, resolveEffectiveContentSettings, type DiscoveredPostFile} from './discover'
import {articleLanguageName, defaultSectionKey, defaultSectionTitle} from '../lib/i18n'
import {searchKeywords} from '../lib/search-words'
import {extractAndValidateFrontMatter} from './front-matter'
import {fetchGitHubProfileAndProjects, type OctokitLike, type RawGitHubProfilePayload} from './github-profile'
import {
  buildMissingGitDateDiagnostic,
  getContentCommitInstant,
  inferGitTimezoneOffset,
  inspectGitHistorySinglePass,
} from './git-dates'
import {detectLicenseFromContentDir, resolveSpdxOrCustomLicense} from './license'
import {compileMarkdownDocument} from './markdown'
import {LazyMermaidRenderer} from './mermaid'
import {loadRepositorySiteConfig, readRootCnameBaseUrl, validateLanguageTag} from './site-config'
import {generateSitemapXml} from './sitemap'
import {
  BuildDiagnosticsError,
  type ArticleRecord,
  type ArticleTranslation,
  type PageRecord,
  type BuildConfig,
  type BuildDiagnostic,
  type DateProvenance,
  type ProfileReadmeRecord,
  type PublicationModel,
} from './types'
import {createMarkdownVFile, vfileMessagesToBuildDiagnostics, type ParsedFrontMatter} from './vfile'

export interface CompilePublicationOptions {
  runtimeBasePath?: string
  allowLoopbackComments?: boolean
  octokit?: OctokitLike
  rawProfileFixture?: RawGitHubProfilePayload
  mermaidRenderer?: LazyMermaidRenderer
}

export interface CompilePublicationResult {
  warnings: string[]
  diagnosticWarnings: BuildDiagnostic[]
  model: PublicationModel
  atomXml: string
  sitemapXml: string
  mermaidLaunchCount: number
  mermaidRenderCount: number
}

function normalizeProductionPagesBaseUrl(rawUrl: string, allowLocalBaseUrl?: boolean): string {
  const trimmed = rawUrl.trim()
  // Normalize http:// -> https:// for public Pages URLs (e.g. inherited custom domains where
  // actions/configure-pages reports http:// even when HTTPS certificate is approved).
  if (!allowLocalBaseUrl && trimmed.toLowerCase().startsWith('http://')) {
    return `https://${trimmed.slice('http://'.length)}`
  }
  return trimmed
}

function throwIfErrors(diagnostics: readonly BuildDiagnostic[]): void {
  const errors = diagnostics.filter(d => d.severity !== 'warning')
  if (errors.length > 0) {
    throw new BuildDiagnosticsError(errors)
  }
}

function formatWarningDiagnostic(d: BuildDiagnostic): string {
  const fileWithPos =
    d.file && d.line !== undefined
      ? d.column !== undefined
        ? `${d.file}:${d.line}:${d.column}`
        : `${d.file}:${d.line}`
      : d.file
  const prefix = [fileWithPos, d.field].filter(Boolean).join(' • ')
  return prefix ? `${prefix} • ${d.message}` : d.message
}

function createFrontMatterFieldLocator(source: string): FieldLocator {
  const lines = source.split(/\r\n|\r|\n/)
  if (!/^---[ \t]*$/.test(lines[0] ?? '')) {
    return () => ({})
  }
  let closeIdx = -1
  for (let i = 1; i < lines.length; i++) {
    if (/^---[ \t]*$/.test(lines[i]!)) {
      closeIdx = i
      break
    }
  }
  if (closeIdx === -1) return () => ({})
  const innerLocator = createTextFieldLocator(lines.slice(1, closeIdx).join('\n'))
  return (field: string) => {
    const loc = innerLocator(field)
    return loc.line !== undefined ? {line: loc.line + 1, column: loc.column} : {}
  }
}

function collectUnlistedRootPages(contentDir: string, configuredPages?: readonly string[]): Map<string, string> {
  const map = new Map<string, string>()
  if (!fs.existsSync(contentDir)) return map
  const configured = new Set((configuredPages ?? []).map(p => p.normalize('NFC').toLowerCase()))
  try {
    for (const entry of fs.readdirSync(contentDir, {withFileTypes: true})) {
      if (!entry.isFile() || entry.name.startsWith('.') || !/\.md$/i.test(entry.name) || /^index\.md$/i.test(entry.name))
        continue
      if (configured.has(entry.name.normalize('NFC').toLowerCase())) continue
      const stem = stemFromMarkdownFilename(entry.name)
      if (stem.ok) {
        map.set('/' + stem.value.toLowerCase(), entry.name)
      }
    }
  } catch {
    // Ignore unreadable contentDir here; discoverContent reports directory diagnostics.
  }
  return map
}

interface AdmittedPostDraft {
  discovered: DiscoveredPostFile & {
    identity: Pick<ArticleIdentity, 'stem' | 'decodedPath' | 'encodedPath' | 'canonicalUrl' | 'discussionTitle'>
  }
  file: VFile
  frontMatter: ParsedFrontMatter
}

function collectTranslations(
  drafts: AdmittedPostDraft[],
  siteLang: string,
  encodedBasePath: string,
  diagnostics: BuildDiagnostic[],
) {
  const groups = new Map<string, Map<string, AdmittedPostDraft['discovered']>>()
  for (const {discovered, frontMatter} of drafts) {
    const key = frontMatter.translationKey
    if (!key) continue
    const lang = frontMatter.lang ?? siteLang
    const group = groups.get(key) ?? new Map<string, AdmittedPostDraft['discovered']>()
    const previous = group.get(lang)
    if (previous) {
      diagnostics.push({
        file: discovered.sourcePath,
        field: 'translationKey',
        code: 'DUPLICATE_TRANSLATION',
        message: `"${key}" already has a ${lang} version in ${previous.sourcePath}. Set a distinct lang or translationKey.`,
      })
    }
    group.set(lang, discovered)
    groups.set(key, group)
  }

  const translations = new Map<string, ArticleTranslation[]>()
  for (const [key, group] of groups) {
    if (group.size < 2) continue
    // Keep the author’s language first and avoid moving links when the reader switches versions.
    const languages = [...group.keys()].filter(lang => lang !== siteLang).sort()
    if (group.has(siteLang)) languages.unshift(siteLang)
    const labels = languages.map(articleLanguageName)
    translations.set(key, languages.map((lang, index) => {
      const {identity} = group.get(lang)!
      const label = labels[index]!
      return {
        lang,
        label: labels.indexOf(label) === labels.lastIndexOf(label) ? label : `${label} (${lang})`,
        href: identity.encodedPath.slice(encodedBasePath.length),
        canonicalUrl: identity.canonicalUrl,
      }
    }))
  }
  return translations
}

export async function compilePublication(
  config: BuildConfig,
  options: CompilePublicationOptions = {},
): Promise<CompilePublicationResult> {
  const diagnostics: BuildDiagnostic[] = []

  // 0. Load optional root slug.yml / slug.yaml / slug.json configuration
  const repoSite = config.siteSettings ?? loadRepositorySiteConfig(config.contentDir)
  diagnostics.push(...repoSite.diagnostics)

  // 1. Validate language tag, resolve conventional root defaults, validate timezone & Pages base URL
  const langFromRepoConfig = !config.lang?.trim() && Boolean(repoSite.config.lang)
  const rawLang = config.lang?.trim() || repoSite.config.lang || 'en'
  const langResult = validateLanguageTag(
    rawLang,
    langFromRepoConfig ? repoSite.file : undefined,
    'lang',
    langFromRepoConfig ? repoSite.locate?.('lang') : undefined,
  )
  if (!langResult.ok) {
    diagnostics.push(langResult.error)
  }
  const siteLang = langResult.ok ? langResult.lang : 'en'

  const effectiveContentSettings = resolveEffectiveContentSettings(config.contentDir, repoSite.config, siteLang)

  const configuredPostDirs = Array.from(
    new Set([
      ARTICLE_ROUTE_SEGMENT,
      ...(effectiveContentSettings.sections ?? []).filter(s => s.kind === 'posts').map(s => s.name),
    ]),
  )
  const tzFromRepoConfig = !config.timezone?.trim() && Boolean(repoSite.config.timezone)
  const rawTimezone =
    config.timezone?.trim() ||
    repoSite.config.timezone ||
    inferGitTimezoneOffset(config.contentDir, config.sha || 'HEAD', configuredPostDirs) ||
    'UTC'
  const tzResult = validateTimezone(rawTimezone)
  if (!tzResult.ok) {
    diagnostics.push({
      ...tzResult.error,
      ...(tzFromRepoConfig && repoSite.file ? {file: repoSite.file, ...repoSite.locate?.('timezone')} : {}),
    })
  }
  const timeZone = tzResult.ok ? tzResult.timeZone : 'UTC'

  const baseFromRepoConfig = !config.baseUrl?.trim() && Boolean(repoSite.config.baseUrl)
  const rawBaseUrl = config.baseUrl?.trim() || repoSite.config.baseUrl || readRootCnameBaseUrl(config.contentDir) || ''
  const normalizedBaseUrl = normalizeProductionPagesBaseUrl(rawBaseUrl, config.allowLocalBaseUrl)
  const baseUrlOptions = config.allowLocalBaseUrl
    ? {allowHttp: true, allowNonStandardPort: true, allowLocalOrIp: true}
    : {allowHttp: false, allowNonStandardPort: false, allowLocalOrIp: false}

  const allowLoopbackComments = options.allowLoopbackComments ?? Boolean(config.allowLocalBaseUrl)
  const originFromRepoConfig = !config.commentsOrigin?.trim() && Boolean(repoSite.config.commentsOrigin)
  const categoryFromRepoConfig = !config.discussionCategory?.trim() && Boolean(repoSite.config.discussionCategory)
  const rawCommentsOrigin = config.commentsOrigin?.trim() || repoSite.config.commentsOrigin
  const mode = config.comments ?? repoSite.config.comments
  const commentsEnabled = mode === true || (mode === undefined && Boolean(rawCommentsOrigin))
  const discussionCategory = config.discussionCategory?.trim() || repoSite.config.discussionCategory
  const commentsInputPosition = config.commentsInputPosition ?? repoSite.config.commentsInputPosition
  const commentsDefaultOrder = config.commentsDefaultOrder ?? repoSite.config.commentsDefaultOrder
  const includeDrafts = config.drafts === true

  let commentsOrigin: string | undefined
  if (commentsEnabled) {
    try {
      commentsOrigin = resolveCommentsOrigin(rawCommentsOrigin ?? DEFAULT_COMMENTS_ORIGIN, allowLoopbackComments)
    } catch (err) {
      const originLoc = originFromRepoConfig
        ? (repoSite.locate?.('comments.origin').line !== undefined
            ? repoSite.locate?.('comments.origin')
            : repoSite.locate?.('commentsOrigin').line !== undefined
              ? repoSite.locate?.('commentsOrigin')
              : repoSite.locate?.('comments')) ?? {}
        : {}
      diagnostics.push({
        ...(originFromRepoConfig && repoSite.file ? {file: repoSite.file} : {}),
        ...originLoc,
        field: originFromRepoConfig ? 'comments.origin' : 'commentsOrigin',
        code: 'INVALID_COMMENTS_ORIGIN',
        message: `${err instanceof Error ? err.message : String(err)} (configure via comments.origin in slug.yml, comments-origin input, or SLUG_COMMENTS_ORIGIN)`,
      })
    }
    if (discussionCategory && !validCategory(discussionCategory)) {
      const catLoc = categoryFromRepoConfig
        ? (repoSite.locate?.('comments.category').line !== undefined
            ? repoSite.locate?.('comments.category')
            : repoSite.locate?.('discussionCategory')) ?? {}
        : {}
      diagnostics.push({
        ...(categoryFromRepoConfig && repoSite.file ? {file: repoSite.file} : {}),
        ...catLoc,
        field: categoryFromRepoConfig ? 'comments.category' : 'discussionCategory',
        code: 'INVALID_DISCUSSION_CATEGORY',
        message: `Invalid SLUG_DISCUSSION_CATEGORY slug "${discussionCategory}" (configure via comments.category in slug.yml, discussion-category input, or SLUG_DISCUSSION_CATEGORY)`,
      })
    }
  }
  const parsedBaseResult = parsePagesBaseUrl(normalizedBaseUrl, baseUrlOptions)
  if (!parsedBaseResult.ok) {
    diagnostics.push({
      ...(baseFromRepoConfig && repoSite.file ? {file: repoSite.file, ...repoSite.locate?.('baseUrl')} : {}),
      field: 'baseUrl',
      code: parsedBaseResult.error.code,
      message: parsedBaseResult.error.message,
    })
  }

  throwIfErrors(diagnostics)
  const parsedBase = parsedBaseResult.ok ? parsedBaseResult.value : (() => {
    throw new BuildDiagnosticsError(diagnostics)
  })()

  let community = config.community ?? repoSite.config.community ?? false
  if (
    community &&
    (!validCommunityOwner(config.owner) || !validCommunityRepo(config.repo) || !parsePagesBaseUrl(parsedBase.baseUrl).ok)
  ) {
    // A local checkout without a remote can still preview every document.
    community = false
    diagnostics.push({
      file: repoSite.file,
      ...repoSite.locate?.('community'),
      field: 'community',
      severity: 'warning',
      code: 'COMMUNITY_UNAVAILABLE',
      message: 'Skipping community.json until a GitHub repository and public HTTPS base URL are available.',
    })
  }

  // 2. Discover configured (or conventional) content
  const discovery = discoverContent(config.contentDir, effectiveContentSettings)
  diagnostics.push(...discovery.diagnostics)

  const contentDirReal = fs.existsSync(config.contentDir) ? fs.realpathSync(config.contentDir) : config.contentDir

  // 3. Load each source into a VFile, extract & validate frontmatter via vfile-matter (no Markdown parse),
  //    and apply draft admission rule so drafts never undergo full Markdown parsing unless drafts preview is enabled.
  const sections = (effectiveContentSettings.sections ?? []).map(s => ({
    kind: s.kind,
    name: s.name.normalize('NFC'),
    titleKey: s.explicitTitle ? undefined : defaultSectionKey(s.name),
    title: s.explicitTitle ? s.title : defaultSectionTitle(s.name, siteLang),
    feed: s.feed,
  }))
  if (!sections.some(s => s.name === ARTICLE_ROUTE_SEGMENT))
    sections.unshift({
      name: ARTICLE_ROUTE_SEGMENT,
      kind: 'posts',
      title: defaultSectionTitle(ARTICLE_ROUTE_SEGMENT, siteLang),
      titleKey: defaultSectionKey(ARTICLE_ROUTE_SEGMENT),
      feed: true,
    })
  const sectionByName = new Map(sections.map(s => [s.name, s]))
  const sectionNames = new Set(sections.map(s => s.name.toLowerCase()))
  const fields = new Map<string, ProjectFields>()
  const indexes = new Set<string>()
  const draftIndexes = new Set<string>()
  const draftNavPaths = new Set<string>()
  const admittedDrafts: AdmittedPostDraft[] = []
  const treeFolders = new Set<string>()
  const treeModified = new Map<string, string>()
  function admitIndex(post: DiscoveredPostFile, file: VFile, frontMatter: ParsedFrontMatter) {
    const folder = (post.treeDir ?? post.section).normalize('NFC')
    if (frontMatter.slug || indexes.has(folder))
      diagnostics.push({
        file: post.sourcePath,
        code: 'INVALID_SECTION_INDEX',
        message: 'A folder has one index with no slug override',
      })
    indexes.add(folder)
    const decodedPath = parsedBase.decodedBasePath + '/' + folder + '/'
    const encodedPath = parsedBase.encodedBasePath + '/' + folder.split('/').map(encodePathSegment).join('/') + '/'
    admittedDrafts.push({
      discovered: {
        ...post,
        identity: {
          stem: 'index',
          decodedPath,
          encodedPath,
          canonicalUrl: parsedBase.origin + encodedPath,
          discussionTitle: decodedPath,
        },
      },
      file,
      frontMatter,
    })
  }

  for (const post of discovery.posts) {
    const section = sectionByName.get(post.section)
    const projectSection = section?.kind === 'projects'
    const index = !!section && !post.bundleDir && /^index\.md$/i.test(post.filename)
    const directory = (post.treeDir ?? post.section).normalize('NFC')
    const rawContent = post.generated ? '' : fs.readFileSync(post.absolutePath, 'utf-8')
    if (post.treeDir && index && !rawContent.trim()) continue
    const file = createMarkdownVFile(post.sourcePath, rawContent)
    const frontMatter = extractAndValidateFrontMatter(file, {sectionNames})
    diagnostics.push(...vfileMessagesToBuildDiagnostics(file))
    if (frontMatter.draft && !includeDrafts) {
      if (index) {
        draftIndexes.add(directory)
        draftNavPaths.add('/' + directory)
      } else {
        const draftSegs = [directory, frontMatter.slug ?? post.sourceStem].filter(Boolean)
        draftNavPaths.add('/' + draftSegs.join('/'))
      }
      continue
    }
    if ((index || post.section !== ARTICLE_ROUTE_SEGMENT) && frontMatter.comments) {
      diagnostics.push({
        file: post.sourcePath,
        code: 'UNSUPPORTED_COMMENTS',
        message: 'Comments currently require /posts/{stem}',
      })
    }
    if (post.treeDir) {
      const {modifiedRaw, modifiedField, publishedRaw, publishedField} = frontMatter
      if (publishedRaw && publishedField) {
        const date = resolveIsoTimestamp(publishedRaw, timeZone, post.sourcePath, publishedField)
        if (!date.ok) diagnostics.push(date.error)
      }
      if (modifiedRaw && modifiedField) {
        const date = resolveIsoTimestamp(modifiedRaw, timeZone, post.sourcePath, modifiedField)
        if (date.ok) treeModified.set(post.sourcePath, date.utcIso)
        else diagnostics.push(date.error)
      }
      for (let dir = post.treeDir; dir !== '.' && !treeFolders.has(dir); dir = path.posix.dirname(dir)) {
        treeFolders.add(dir)
      }
    }
    const role = post.treeDir
      ? 'tree'
      : projectSection
        ? index
          ? 'index'
          : 'detail'
        : section
          ? index
            ? 'post-index'
            : 'post'
          : 'page'
    const fmLocator = createFrontMatterFieldLocator(file.data.originalSource ?? rawContent)
    const project = projectFields(post.sourcePath, file.data.matter, role, diagnostics, fmLocator)
    fields.set(post.sourcePath, project)
    if (frontMatter.translationKey && ((index && !post.treeDir) || project.projects !== undefined)) {
      diagnostics.push({
        file: post.sourcePath,
        ...fmLocator('translationKey'),
        code: 'INVALID_TRANSLATION_TARGET',
        field: 'translationKey',
        message: 'translationKey applies to individual articles and pages. Remove it from this listing.',
      })
    }
    if (index) {
      admitIndex(post, file, frontMatter)
      continue
    }
    const stem = validateDecodedSegment(frontMatter.slug ?? post.sourceStem, 'stem')
    if (!stem.ok || !stem.value.trim() || reservedSegment(stem.value) || (!post.section && reservedRoot(stem.value))) {
      diagnostics.push({file: post.sourcePath, code: 'INVALID_STEM', message: 'Invalid or reserved route name'})
      continue
    }
    // Existing posts share their exact canonical identity with the comments Worker.
    if (post.section === ARTICLE_ROUTE_SEGMENT) {
      const identity = buildArticleIdentityFromParsedBase(parsedBase, stem.value)
      if (!identity.ok) {
        diagnostics.push({file: post.sourcePath, code: identity.error.code, message: identity.error.message})
        continue
      }
      admittedDrafts.push({discovered: {...post, identity: identity.value}, file, frontMatter})
      continue
    }
    const segments = [...directory.split('/'), stem.value].filter(Boolean)
    const decodedPath = parsedBase.decodedBasePath + '/' + segments.join('/')
    const encodedPath = parsedBase.encodedBasePath + '/' + segments.map(encodePathSegment).join('/')
    admittedDrafts.push({
      discovered: {
        ...post,
        identity: {
          stem: stem.value,
          encodedPath,
          decodedPath,
          canonicalUrl: parsedBase.origin + encodedPath,
          discussionTitle: decodedPath,
        },
      },
      file,
      frontMatter,
    })
  }

  // Only admitted sources contribute ancestors. Draft introductions cannot hide published children.
  for (const treeDir of treeFolders) {
    const folder = treeDir.normalize('NFC')
    if (indexes.has(folder)) continue
    const sourcePath = treeDir + '/index.md'
    if (draftIndexes.has(folder)) {
      diagnostics.push({
        file: sourcePath,
        severity: 'warning',
        code: 'DRAFT_TREE_INDEX',
        message: 'Published children remain visible with a generated landing page.',
      })
    }
    const post = {
      section: folder.split('/')[0]!,
      treeDir,
      generated: true,
      sourcePath,
      absolutePath: path.join(config.contentDir, sourcePath),
      filename: 'index.md',
      sourceStem: 'index',
    }
    admitIndex(post, createMarkdownVFile(sourcePath, ''), {tags: [], draft: false})
  }
  for (const section of sectionByName.keys()) {
    if (sectionByName.get(section)?.kind === 'tree') continue
    const members = admittedDrafts.filter(d => d.discovered.section === section)
    const index = members.find(d => d.discovered.identity.stem === 'index')
    const children = members.filter(d => d !== index)
    if (draftIndexes.has(section) && children.length)
      diagnostics.push({
        file: section,
        code: 'INVALID_SECTION_INDEX',
        message: 'Cannot publish documents under a draft index',
      })
    if (index && index.discovered.generated && !children.length) {
      admittedDrafts.splice(admittedDrafts.indexOf(index), 1)
    }
  }
  // Validate cross-post alias collisions against admitted post routes and other aliases
  const reservedArticleOutputs = new Map<string, string>()
  const leaves = new Map<string, string>([['index', 'Home'], ['404', '404']])
  // GitHub Pages serves a directory before the matching extensionless HTML page.
  // Only Community publications need the generated article directory.
  if (community) {
    const root = COMMUNITY_ARTICLES_DIR.split('/')[0]!
    reservedArticleOutputs.set(root + '.html', COMMUNITY_ARTICLES_DIR)
    leaves.set(root, COMMUNITY_ARTICLES_DIR)
  }
  const folders = [...sections.map(s => s.name), ...[...treeFolders].filter(folder => folder.includes('/'))]
  for (const folder of folders) {
    const key = folder.normalize('NFC').toLowerCase()
    const previous = reservedArticleOutputs.get(key + '.html')
    if (previous)
      diagnostics.push({code: 'DUPLICATE_OUTPUT_PATH', file: folder, message: 'Conflicting folder ' + previous})
    reservedArticleOutputs.set(key + '.html', folder + '/')
    reservedArticleOutputs.set(key + '/index.html', folder + '/')
  }
  const articleRoutes = new Map<string, string>()

  for (const {discovered: post} of admittedDrafts) {
    articleRoutes.set(post.sourcePath.normalize('NFC'), post.identity.encodedPath)
    if (post.treeDir && post.identity.stem === 'index') {
      articleRoutes.set(post.treeDir.normalize('NFC'), post.identity.encodedPath)
      articleRoutes.set(post.treeDir.normalize('NFC') + '/index.md', post.identity.encodedPath)
    }
    if (post.bundleDir) {
      articleRoutes.set(post.bundleDir.normalize('NFC'), post.identity.encodedPath)
    }
    if (post.identity.stem === 'index') continue
    const output = post.identity.decodedPath.slice(parsedBase.decodedBasePath.length + 1).toLowerCase() + '.html'
    const previous = reservedArticleOutputs.get(output)
    if (previous) {
      const migrationHint =
        !post.section && previous.endsWith('/')
          ? ` (move "${post.sourcePath}" to "${previous}index.md" and remove "${post.filename}" from "pages" in ${repoSite.file ?? 'slug.yml'})`
          : ''
      diagnostics.push({
        file: post.sourcePath,
        field: 'slug',
        code: 'DUPLICATE_OUTPUT_PATH',
        message: `Route "${post.identity.decodedPath}" conflicts with "${previous}"${migrationHint}`,
      })
    }
    reservedArticleOutputs.set(output, post.sourcePath)
  }
  for (const {discovered: post} of admittedDrafts) {
    const key = post.identity.decodedPath.slice(parsedBase.decodedBasePath.length + 1).toLowerCase()
    leaves.set(key, post.sourcePath)
  }
  const claimedAliasOutputs = new Map<string, string>()
  const claimedAliasLeaves = new Map<string, string>()
  const claimedAliasDirs = new Map<string, string>()
  for (const draft of admittedDrafts) {
    for (const aliasPath of draft.frontMatter.aliases ?? []) {
      const resolved = resolveAliasTarget(aliasPath, sectionNames)
      if (!resolved.ok) continue
      const rawLowerOut = resolved.value.outputRelPath.toLowerCase()
      const isDirIndex = rawLowerOut.endsWith('/index.html')
      const lowerOut = isDirIndex ? rawLowerOut.slice(0, -'/index.html'.length) + '.html' : rawLowerOut
      const leafKey = lowerOut.slice(0, -5)
      const dirParts = rawLowerOut.split('/')
      dirParts.pop()
      const createdDirs: string[] = []
      let ancestor = ''
      for (const part of dirParts) {
        ancestor = ancestor ? ancestor + '/' + part : part
        createdDirs.push(ancestor)
      }
      let articleOwner = reservedArticleOutputs.get(lowerOut) ?? leaves.get(leafKey)
      for (const dir of createdDirs) {
        // Each HTML route also owns its sibling .txt navigation payload.
        articleOwner ??= leaves.get(dir) ?? reservedArticleOutputs.get(dir.replace(/\.txt$/, '.html'))
      }
      if (articleOwner) {
        diagnostics.push({
          file: draft.discovered.sourcePath,
          field: 'aliases',
          code: 'DUPLICATE_ALIAS',
          message: `Alias "${aliasPath}" collides with route owned by "${articleOwner}"`,
        })
        continue
      }
      let prevAliasOwner = claimedAliasOutputs.get(lowerOut)
      if (!isDirIndex) {
        prevAliasOwner ??= claimedAliasDirs.get(leafKey)
      }
      for (const dir of createdDirs) {
        prevAliasOwner ??= claimedAliasLeaves.get(dir)
      }
      if (prevAliasOwner) {
        diagnostics.push({
          file: `${prevAliasOwner}, ${draft.discovered.sourcePath}`,
          field: 'aliases',
          code: 'DUPLICATE_ALIAS',
          message: `Alias "${aliasPath}" is claimed by both "${prevAliasOwner}" and "${draft.discovered.sourcePath}"`,
        })
        continue
      }
      claimedAliasOutputs.set(lowerOut, draft.discovered.sourcePath)
      if (!isDirIndex) {
        claimedAliasLeaves.set(leafKey, draft.discovered.sourcePath)
      }
      for (const dir of createdDirs) {
        if (!claimedAliasDirs.has(dir)) claimedAliasDirs.set(dir, draft.discovered.sourcePath)
      }
    }
  }

  const activeSections = sections.filter(
    s =>
      s.name === ARTICLE_ROUTE_SEGMENT ||
      admittedDrafts.some(
        d => d.discovered.section === s.name && (d.discovered.identity.stem === 'index' || s.kind === 'posts'),
      ),
  )
  for (const section of activeSections) {
    const indexSource = section.name + '/index.md'
    if (!articleRoutes.has(indexSource)) {
      articleRoutes.set(indexSource, parsedBase.encodedBasePath + '/' + encodePathSegment(section.name) + '/')
    }
  }
  const validNavPaths = new Set<string>([
    '/',
    ...activeSections.map(s => '/' + s.name),
    ...admittedDrafts.map(d =>
      d.discovered.identity.decodedPath.slice(parsedBase.decodedBasePath.length).replace(/\/$/, ''),
    ),
  ])
  const navOrder = new Map<string, number>()
  for (const draft of admittedDrafts) {
    const order = fields.get(draft.discovered.sourcePath)?.order
    if (order === undefined) continue
    if (draft.discovered.identity.stem === 'index') {
      if (!draft.discovered.treeDir?.includes('/')) navOrder.set('/' + draft.discovered.section, order)
    } else if (!draft.discovered.section) {
      navOrder.set(draft.discovered.identity.decodedPath.slice(parsedBase.decodedBasePath.length), order)
    }
  }
  const unlistedRootPages = collectUnlistedRootPages(config.contentDir, effectiveContentSettings.pages)
  const navHints: NavigationDiagnosticHints = {
    file: repoSite.file,
    locate: repoSite.locate,
    draftPaths: draftNavPaths,
    unlistedRootPages,
    navOrder,
  }
  for (const file of unlistedRootPages.values()) {
    if (/^(readme|license|licence|contributing|security|code_of_conduct|changelog|agents|support|notice)\.md$/i.test(file)) continue
    diagnostics.push({
      file, severity: 'warning', code: 'UNPUBLISHED_MARKDOWN',
      message: 'This file will not be published. Move it to posts/ or list it under pages in the site configuration.',
    })
  }
  validateNavigationTargets(validNavPaths, repoSite.config.nav, diagnostics, navHints)
  const translations = collectTranslations(admittedDrafts, siteLang, parsedBase.encodedBasePath, diagnostics)

  // 4. Single-pass Git history inspection (only if any admitted post needs inferred dates or author)
  const postDrafts = admittedDrafts.filter(
    d => d.discovered.identity.stem !== 'index' && sectionByName.get(d.discovered.section)?.kind === 'posts',
  )
  const pathsNeedingHistory = postDrafts
    .filter(d => !d.frontMatter.publishedRaw || !d.frontMatter.modifiedRaw || !d.frontMatter.author)
    .map(d => d.discovered.sourcePath)

  const gitHistory =
    pathsNeedingHistory.length > 0
      ? inspectGitHistorySinglePass(config.contentDir, config.sha || 'HEAD', pathsNeedingHistory)
      : null

  // 5. Resolve published & modified timestamps independently and batch all diagnostics
  interface ResolvedPostSchedule {
    publishedAt: string
    publishedLocalDate: string
    publishedProvenance: DateProvenance
    modifiedAt: string
    modifiedLocalDate: string
    modifiedProvenance: DateProvenance
    author: string | null
  }

  const scheduledPosts = new Map<AdmittedPostDraft, ResolvedPostSchedule>()
  for (const draft of postDrafts) {
    const sourcePath = draft.discovered.sourcePath
    const fm = draft.frontMatter
    const fileGit = gitHistory?.files.get(sourcePath)

    let publishedAt = ''
    let publishedLocalDate = ''
    let publishedProvenance: DateProvenance | null = null

    if (fm.publishedRaw && fm.publishedField) {
      const resolved = resolveIsoTimestamp(fm.publishedRaw, timeZone, sourcePath, fm.publishedField)
      if (!resolved.ok) {
        diagnostics.push(resolved.error)
      } else {
        publishedAt = resolved.utcIso
        publishedLocalDate = resolved.localDate
        publishedProvenance = {source: 'front-matter', field: fm.publishedField}
      }
    } else if (fileGit && !fileGit.ambiguousRename) {
      publishedAt = fileGit.firstCommitIso
      publishedLocalDate = formatSiteLocalDate(fileGit.firstCommitIso, timeZone)
      publishedProvenance = {source: 'git', commitSha: fileGit.firstCommitSha}
    } else {
      diagnostics.push(
        buildMissingGitDateDiagnostic({
          file: sourcePath,
          field: 'published',
          isGitRepo: gitHistory?.isGitRepo ?? false,
          isShallow: gitHistory?.isShallow ?? false,
          ambiguousRename: fileGit?.ambiguousRename,
        }),
      )
    }

    let modifiedAt = ''
    let modifiedLocalDate = ''
    let modifiedProvenance: DateProvenance | null = null

    if (fm.modifiedRaw && fm.modifiedField) {
      const resolved = resolveIsoTimestamp(fm.modifiedRaw, timeZone, sourcePath, fm.modifiedField)
      if (!resolved.ok) {
        diagnostics.push(resolved.error)
      } else {
        modifiedAt = resolved.utcIso
        modifiedLocalDate = resolved.localDate
        modifiedProvenance = {source: 'front-matter', field: fm.modifiedField}
      }
    } else if (fileGit && !fileGit.ambiguousRename) {
      modifiedAt = fileGit.latestCommitIso
      modifiedLocalDate = formatSiteLocalDate(fileGit.latestCommitIso, timeZone)
      modifiedProvenance = {source: 'git', commitSha: fileGit.latestCommitSha}
    } else {
      diagnostics.push(
        buildMissingGitDateDiagnostic({
          file: sourcePath,
          field: 'modified',
          isGitRepo: gitHistory?.isGitRepo ?? false,
          isShallow: gitHistory?.isShallow ?? false,
          ambiguousRename: fileGit?.ambiguousRename,
        }),
      )
    }

    const author = fm.author ?? (fileGit?.firstCommitAuthor?.trim() || null)

    if (publishedProvenance && modifiedProvenance) {
      scheduledPosts.set(draft, {
        publishedAt,
        publishedLocalDate,
        publishedProvenance,
        modifiedAt,
        modifiedLocalDate,
        modifiedProvenance,
        author,
      })
    }
  }

  // Fail fast with all discovery/front-matter/date/git error diagnostics before launching Mermaid or hitting GitHub
  throwIfErrors(diagnostics)

  // 6. Fetch public GitHub profile, paginated repositories, showcase, and optional license (fail closed)
  const explicitLicense = config.license?.trim() || config.licenseName?.trim() || repoSite.config.license
  const explicitLicenseUrl = config.licenseUrl?.trim() || repoSite.config.licenseUrl
  const licenseOverride = resolveSpdxOrCustomLicense(explicitLicense, explicitLicenseUrl)

  const githubData = await fetchGitHubProfileAndProjects({
    owner: config.owner,
    repo: config.repo,
    title: config.title?.trim() || repoSite.config.title,
    token: config.githubToken,
    octokit: options.octokit,
    fixturePath: config.profileFixturePath,
    rawFixture: options.rawProfileFixture,
    licenseOverride,
    allowOfflineFallback: config.allowOfflineProfile,
  })
  const resolvedLicense = githubData.license ?? detectLicenseFromContentDir(config.contentDir)

  // 7. Compile admitted documents and the optional GitHub profile README once per build
  const pagePaths = new Set(
    [
      ...articleRoutes.values(),
      parsedBase.encodedBasePath + '/',
      ...activeSections.map(s => parsedBase.encodedBasePath + '/' + encodePathSegment(s.name)),
    ].map(route => route.replace(/\/$/, '')),
  )
  const mermaidRenderer = options.mermaidRenderer ?? new LazyMermaidRenderer()
  const ownsRenderer = !options.mermaidRenderer
  const pages: PageRecord[] = []
  const articles: ArticleRecord[] = []
  const warnings: string[] = []
  let profileReadme: ProfileReadmeRecord | null = null

  try {
    const githubRepoSlug = config.owner && config.repo ? `${config.owner}/${config.repo}` : undefined

    for (const draft of admittedDrafts) {
      const {discovered, file, frontMatter} = draft
      const directory = discovered.treeDir?.normalize('NFC')
      const index = discovered.identity.stem === 'index'
      const sectionIndex = index && !directory?.includes('/')
      const section = sectionIndex ? sectionByName.get(discovered.section) : undefined
      const listing = sectionIndex || fields.get(discovered.sourcePath)?.projects !== undefined
      const assetDir = discovered.bundleDir ?? discovered.treeDir
      const bundleDirReal = assetDir ? fs.realpathSync(path.join(contentDirReal, ...assetDir.split('/'))) : undefined
      let keywords = ''
      const needsWords = !/^(zh|ja|th)(-|$)/i.test(siteLang)
      const compiled = await compileMarkdownDocument(file, {
        captureText: needsWords ? text => { keywords = searchKeywords(text) } : undefined,
        stem: discovered.sourceStem,
        fallbackTitle:
          section?.title ?? (index && directory ? defaultSectionTitle(path.posix.basename(directory), siteLang) : undefined),
        contentDirReal,
        encodedBasePath: parsedBase.encodedBasePath,
        articleRoutes,
        pagePaths,
        runtimeBasePath: options.runtimeBasePath,
        bundleDirReal,
        githubRepository: githubRepoSlug,
        mermaidRenderer,
        // The listing renders a translatable heading separately from the author's Markdown.
        insertMissingH1: !section?.titleKey || Boolean(directory || frontMatter.title),
      })
      if (section && file.data.hasAuthoredTitle) section.titleKey = undefined
      diagnostics.push(...compiled.diagnostics)
      for (const unresolved of compiled.unresolvedMarkdownLinks) {
        if (directory) {
          diagnostics.push({file: discovered.sourcePath, code: 'UNPUBLISHED_TREE_LINK', message: 'No published Markdown target for "' + unresolved + '"'})
        } else warnings.push(`${discovered.sourcePath} links to unpublished Markdown file "${unresolved}"`)
      }

      const versions = frontMatter.translationKey && translations.get(frontMatter.translationKey)
      const document: PageRecord = {
        ...(frontMatter.draft ? {draft: true} : {}),
        ...(versions ? {translations: versions} : {}),
        ...(sectionIndex ? {sectionIndex: true} : {}),
        ...(discovered.generated ? {generated: true} : {}),
        ...(treeModified.has(discovered.sourcePath) ? {sitemapModifiedAt: treeModified.get(discovered.sourcePath)} : {}),
        ...(directory
          ? {tree: {directory, order: fields.get(discovered.sourcePath)?.order}}
          : {}),
        ...(listing && file.data.headingOnly ? {headingOnly: true} : {}),
        section: discovered.section,
        sourcePath: discovered.sourcePath,
        filename: discovered.filename,
        stem: discovered.identity.stem,
        encodedPath: discovered.identity.encodedPath,
        decodedPath: discovered.identity.decodedPath,
        canonicalUrl: discovered.identity.canonicalUrl,
        discussionTitle: discovered.identity.discussionTitle,
        comments:
          !frontMatter.draft &&
          !sectionIndex &&
          discovered.section === ARTICLE_ROUTE_SEGMENT &&
          commentsEnabled &&
          frontMatter.comments !== false,
        title: compiled.title,
        description: compiled.description,
        ...(frontMatter.lang ? {lang: frontMatter.lang} : {}),
        author: frontMatter.author ?? null,
        tags: frontMatter.tags,
        readingTime: compiled.readingTime,
        html: compiled.html,
        ...(keywords ? {searchKeywords: keywords} : {}),
        assets: compiled.assets,
        toc: frontMatter.toc === false ? undefined : compiled.toc,
        ...(frontMatter.aliases ? {aliases: frontMatter.aliases} : {}),
      }
      const schedule = scheduledPosts.get(draft)
      if (schedule) {
        articles.push({...document, ...schedule})
      } else pages.push(document)
    }

    if (githubData.profileReadme) {
      const pr = githubData.profileReadme
      const prFile = createMarkdownVFile(`${pr.owner}/${pr.repo}/${pr.filename}`, pr.markdown)
      const compiledProfileReadme = await compileMarkdownDocument(prFile, {
        stem: 'README',
        contentDirReal,
        encodedBasePath: parsedBase.encodedBasePath,
        githubRepository: `${pr.owner}/${pr.repo}`,
        remoteGitHubAssets: {
          owner: pr.owner,
          repo: pr.repo,
          branch: pr.branch,
        },
        mermaidRenderer,
        insertMissingH1: false,
        fallbackInvalidMermaid: true,
      })
      diagnostics.push(...compiledProfileReadme.diagnostics)

      profileReadme = {
        owner: pr.owner,
        repo: pr.repo,
        branch: pr.branch,
        filename: pr.filename,
        url: pr.url,
        html: compiledProfileReadme.html,
      }
    }
  } finally {
    if (ownsRenderer) {
      await mermaidRenderer.close()
    }
  }

  throwIfErrors(diagnostics)

  linkPostVersions(articles, translations.values())

  // 8. Sort articles by publishedAt descending, then canonical path ascending for deterministic ties
  articles.sort((a, b) => {
    const msDiff = Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
    if (msDiff !== 0) return msDiff
    if (a.encodedPath < b.encodedPath) return -1
    if (a.encodedPath > b.encodedPath) return 1
    return 0
  })

  const commitInstant =
    gitHistory?.commitInstant ??
    getContentCommitInstant(config.contentDir, config.sha || 'HEAD') ??
    articles[0]?.modifiedAt ??
    '1970-01-01T00:00:00.000Z'

  const authorName = githubData.profile.name?.trim() || githubData.profile.login || 'Blog'
  const siteTitle = config.title?.trim() || repoSite.config.title || authorName

  const model: PublicationModel = {
    site: {
      owner: config.owner,
      repo: config.repo,
      title: siteTitle,
      lang: siteLang,
      discussionCategory,
      sha: config.sha,
      baseUrl: parsedBase.baseUrl,
      origin: parsedBase.origin,
      encodedBasePath: parsedBase.encodedBasePath,
      decodedBasePath: parsedBase.decodedBasePath,
      timezone: timeZone,
      community,
      comments: commentsEnabled,
      commentsOrigin,
      ...(commentsInputPosition ? {commentsInputPosition} : {}),
      ...(commentsDefaultOrder ? {commentsDefaultOrder} : {}),
      license: resolvedLicense,
      profile: githubData.profile,
    },
    showcase: githubData.showcase,
    repositories: githubData.repositories,
    articles,
    pages,
    sections: activeSections,
    nav: [],
    profileReadme,
    commitInstant,
  }

  await resolveProjects(
    model,
    fields,
    diagnostics,
    warnings,
    options.rawProfileFixture || config.profileFixturePath || (!config.githubToken && !options.octokit)
      ? undefined
      : {token: config.githubToken, octokit: options.octokit},
  )
  model.nav = navigation(model, repoSite.config.nav, diagnostics, navHints)
  throwIfErrors(diagnostics)

  const diagnosticWarnings = diagnostics.filter(d => d.severity === 'warning')
  for (const d of diagnosticWarnings) {
    warnings.push(formatWarningDiagnostic(d))
  }

  for (const section of sections) {
    if (!model.sections.includes(section)) warnings.push('No published entries in ' + section.name + '/')
  }
  if (commentsEnabled && (articles.some(doc => doc.section !== ARTICLE_ROUTE_SEGMENT) || pages.some(page => page.tree))) {
    warnings.push('Comments are only available on /posts/{stem}. Other documents will omit the widget.')
  }
  const inbound = new Set(model.nav.map(item => item.path))
  for (const group of translations.values()) {
    for (const version of group) inbound.add(version.href.replace(/\/$/, ''))
  }
  for (const page of pages) for (const entry of page.projects ?? []) inbound.add(entry.href.replace(/\/$/, ''))
  const hrefBase = options.runtimeBasePath ?? parsedBase.encodedBasePath
  for (const doc of [...articles, ...pages]) {
    const selfPath = doc.encodedPath.slice(parsedBase.encodedBasePath.length).replace(/\/$/, '') || '/'
    for (const match of doc.html.matchAll(/href="([^"#?]+)/g)) {
      const href = match[1]!
      if (href.startsWith(hrefBase + '/')) {
        const target = href.slice(hrefBase.length).replace(/\/$/, '') || '/'
        if (target !== selfPath) inbound.add(target)
      }
    }
  }
  for (const route of [
    ...model.sections.filter(s => s.name !== ARTICLE_ROUTE_SEGMENT).map(s => '/' + s.name),
    ...pages.filter(p => !p.sectionIndex && !p.tree).map(p => p.decodedPath.slice(parsedBase.decodedBasePath.length)),
  ]) {
    if (!inbound.has(route.split('/').map(encodePathSegment).join('/')))
      warnings.push(
        'No menu or Markdown link to ' + route + '. Add ' + JSON.stringify(route) + ' to nav to include it.',
      )
  }
  const feedSections = new Set(sections.filter(s => s.feed).map(s => s.name))
  const atomXml = generateAtomFeed({
    site: model.site,
    articles: model.articles.filter(a => feedSections.has(a.section)),
    commitInstant: model.commitInstant,
  })

  const sitemapXml = generateSitemapXml(model)
  return {
    model,
    warnings,
    diagnosticWarnings,
    atomXml,
    sitemapXml,
    mermaidLaunchCount: mermaidRenderer.launchCount,
    mermaidRenderCount: mermaidRenderer.renderCount,
  }
}
