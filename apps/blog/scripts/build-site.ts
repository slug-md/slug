import {githubContext} from './github-context'
import {commentSettings, parseBoolEnv} from './comment-settings'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {compilePublication, type CompilePublicationOptions} from '../src/build/compile-publication'
import {loadRepositorySiteConfig, readRootCnameBaseUrl} from '../src/build/site-config'
import type {BuildConfig, PublicationModel} from '../src/build/types'
import {assemblePagesArtifact, assertSafeOutputDirectory, type AssemblePagesSummary} from './assemble-pages'
import {emitGitHubActionsDiagnostics, emitGitHubActionsWarnings} from './github-actions-diagnostics'

const APP_ROOT = path.resolve(import.meta.dirname, '..')
const DEFAULT_OUTPUT_DIR = path.join(APP_ROOT, 'dist', 'pages')
const DEFAULT_SAMPLE_CONTENT_DIR = path.join(APP_ROOT, 'fixtures', 'sample-content')
const DEFAULT_SAMPLE_PROFILE_PATH = path.join(APP_ROOT, 'fixtures', 'sample-profile.json')

export interface BuildStaticSiteOptions extends CompilePublicationOptions {
  /** Persist the publication model to `.slug-build/publication.json` (used for CLI/dev builds). */
  persistDefaultModel?: boolean
}

export interface BuildStaticSiteResult {
  model: PublicationModel
  atomXml: string
  sitemapXml: string
  summary: AssemblePagesSummary
  mermaidLaunchCount: number
  mermaidRenderCount: number
}

function resolveViteBin(appRoot: string): string {
  const candidates = [
    path.join(appRoot, 'node_modules', '.bin', 'vite'),
    path.resolve(appRoot, '..', '..', 'node_modules', '.bin', 'vite'),
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  throw new Error('Unable to locate vite binary in workspace node_modules')
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return Boolean(err && typeof err === 'object' && 'code' in err && (err as {code?: string}).code === 'EPERM')
  }
}

async function withViteDistLock<T>(lockFile: string, fn: () => Promise<T>): Promise<T> {
  fs.mkdirSync(path.dirname(lockFile), {recursive: true})
  let fd: number | null = null
  const deadline = Date.now() + 180_000

  while (fd === null) {
    try {
      fd = fs.openSync(lockFile, 'wx')
      fs.writeFileSync(fd, String(process.pid), 'utf-8')
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err ? (err as {code?: string}).code : ''
      if (code !== 'EEXIST') throw err

      try {
        const rawPid = fs.readFileSync(lockFile, 'utf-8').trim()
        const ownerPid = Number.parseInt(rawPid, 10)
        if (Number.isInteger(ownerPid) && ownerPid > 0 && !isProcessAlive(ownerPid)) {
          fs.rmSync(lockFile, {force: true})
          continue
        }
        if (!rawPid) {
          const stat = fs.statSync(lockFile)
          if (Date.now() - stat.mtimeMs > 5_000) {
            fs.rmSync(lockFile, {force: true})
            continue
          }
        }
      } catch {
        // Lock file disappeared or is mid-write; retry below.
      }

      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for Vite build lock at ${lockFile}`, {cause: err})
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }

  try {
    return await fn()
  } finally {
    try {
      fs.closeSync(fd)
    } catch {
      // Ignore close error on cleanup
    }
    fs.rmSync(lockFile, {force: true})
  }
}

export async function buildStaticSite(
  config: BuildConfig,
  options: BuildStaticSiteOptions = {},
): Promise<BuildStaticSiteResult> {
  assertSafeOutputDirectory({appRoot: APP_ROOT, contentDir: config.contentDir, outputDir: config.outputDir})

  // 1. Compile content, resolve dates/Git history, fetch GitHub profile, build Atom feed
  const compiled = await compilePublication(config, options)
  if (process.env.GITHUB_ACTIONS === 'true') {
    emitGitHubActionsWarnings(compiled.diagnosticWarnings)
  }
  for (const warning of compiled.warnings) console.warn('[slug] ' + warning)

  // 2. Write build-private publication model. Isolate test/programmatic runs into a temp file
  //    so they never overwrite the developer's `.slug-build/publication.json`.
  const buildPrivateDir = path.join(APP_ROOT, '.slug-build')
  const useDefaultModel = Boolean(options.persistDefaultModel)
  const modelDir = useDefaultModel ? buildPrivateDir : path.join(buildPrivateDir, 'models')
  fs.mkdirSync(modelDir, {recursive: true})
  const modelPath = useDefaultModel
    ? path.join(buildPrivateDir, 'publication.json')
    : path.join(modelDir, `publication-${process.pid}-${Date.now()}.json`)
  fs.writeFileSync(modelPath, JSON.stringify(compiled.model), 'utf-8')

  const lockFile = path.join(buildPrivateDir, 'vite-dist.lock')
  try {
    return await withViteDistLock(lockFile, async () => {
      // Vinext empties its output before rendering. Keep it away from dist/pages
      // so a failed export or verification cannot remove the last working site.
      const viteOutputDir = fs.mkdtempSync(path.join(buildPrivateDir, 'export-'))
      const prevModelEnv = process.env.SLUG_BUILD_MODEL
      const prevExportEnv = process.env.SLUG_STATIC_EXPORT
      try {
        // 3. Run Vinext static export (`vite build`) cleanly with dynamic basePath
        const viteBin = resolveViteBin(APP_ROOT)
        execFileSync(viteBin, ['build', '--outDir', viteOutputDir], {
          cwd: APP_ROOT,
          env: {
            ...process.env,
            SLUG_BASE_PATH: compiled.model.site.encodedBasePath,
            SLUG_BUILD_MODEL: modelPath,
            SLUG_STATIC_EXPORT: '1',
          },
          stdio: 'pipe',
        })

        // 4. Assemble, verify, and atomically swap the final Pages output directory
        process.env.SLUG_BUILD_MODEL = modelPath
        process.env.SLUG_STATIC_EXPORT = '1'
        const summary = await assemblePagesArtifact({
          appRoot: APP_ROOT,
          viteOutputDir,
          contentDir: config.contentDir,
          outputDir: config.outputDir,
          model: compiled.model,
          atomXml: compiled.atomXml,
          sitemapXml: compiled.sitemapXml,
        })

        return {
          model: compiled.model,
          atomXml: compiled.atomXml,
          sitemapXml: compiled.sitemapXml,
          summary,
          mermaidLaunchCount: compiled.mermaidLaunchCount,
          mermaidRenderCount: compiled.mermaidRenderCount,
        }
      } finally {
        if (prevModelEnv === undefined) delete process.env.SLUG_BUILD_MODEL
        else process.env.SLUG_BUILD_MODEL = prevModelEnv
        if (prevExportEnv === undefined) delete process.env.SLUG_STATIC_EXPORT
        else process.env.SLUG_STATIC_EXPORT = prevExportEnv
        fs.rmSync(viteOutputDir, {recursive: true, force: true})
      }
    })
  } finally {
    if (!useDefaultModel) {
      fs.rmSync(modelPath, {force: true})
    }
  }
}

function inferGitHeadSha(contentDir: string): string {
  try {
    return execFileSync('git', ['-C', contentDir, 'rev-parse', 'HEAD'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return 'HEAD'
  }
}

export function resolveCliBuildConfig(
  env: Record<string, string | undefined> = process.env,
  cliArgs: readonly string[] = process.argv.slice(2),
): BuildConfig {
  const explicitContentDir = env.SLUG_CONTENT_DIR?.trim()
  const isGitHubActions = env.GITHUB_ACTIONS === 'true'

  let contentDir: string
  let usingSampleFixture = false

  if (explicitContentDir) {
    contentDir = explicitContentDir
  } else if (!isGitHubActions && fs.existsSync(DEFAULT_SAMPLE_CONTENT_DIR)) {
    contentDir = DEFAULT_SAMPLE_CONTENT_DIR
    usingSampleFixture = true
    console.warn(`[slug] SLUG_CONTENT_DIR is not set; using local sample fixture at ${DEFAULT_SAMPLE_CONTENT_DIR}`)
  } else {
    throw new Error('SLUG_CONTENT_DIR is required')
  }

  const outputDir = env.SLUG_OUTPUT_DIR?.trim() || DEFAULT_OUTPUT_DIR
  const {owner, repo: repoName, sha: githubSha} = githubContext(env)
  const repo = repoName || (usingSampleFixture ? 'slug-sample' : path.basename(path.resolve(contentDir)))
  const resolvedOwner = owner || (usingSampleFixture ? 'octo' : '')
  if (!resolvedOwner && isGitHubActions) throw new Error('Set GITHUB_REPOSITORY or GITHUB_REPOSITORY_OWNER')

  const repoSite = loadRepositorySiteConfig(contentDir)
  const explicitOrRepoBaseUrl =
    env.SLUG_BASE_URL?.trim() || repoSite.config.baseUrl || readRootCnameBaseUrl(contentDir)
  const basePathSuffix = env.SLUG_BASE_PATH?.trim() || ''
  const baseUrl =
    explicitOrRepoBaseUrl ||
    (resolvedOwner ? `https://${resolvedOwner}.github.io${basePathSuffix}` : `http://localhost:4173${basePathSuffix}`)
  const sha = githubSha || inferGitHeadSha(contentDir)
  const timezone = env.SLUG_TIMEZONE?.trim() || undefined
  const flagDrafts = cliArgs.includes('--drafts')
  const hasExplicitDrafts = env.SLUG_DRAFTS !== undefined && env.SLUG_DRAFTS.trim() !== ''

  const profileFixturePath =
    env.SLUG_PROFILE_FIXTURE?.trim() ||
    (!env.GITHUB_TOKEN?.trim() && usingSampleFixture && fs.existsSync(DEFAULT_SAMPLE_PROFILE_PATH)
      ? DEFAULT_SAMPLE_PROFILE_PATH
      : undefined)
  const allowOfflineProfile = !isGitHubActions && !env.GITHUB_TOKEN?.trim() && !profileFixturePath
  const allowLocalBaseUrl =
    parseBoolEnv(env.SLUG_ALLOW_LOCAL_BASE_URL, false) || (!isGitHubActions && !explicitOrRepoBaseUrl && !resolvedOwner)

  return {
    contentDir,
    outputDir,
    baseUrl,
    owner: resolvedOwner,
    repo,
    title: env.SLUG_TITLE?.trim() || undefined,
    lang: env.SLUG_LANG?.trim() || undefined,
    ...commentSettings(env),
    sha,
    timezone,
    license: env.SLUG_LICENSE?.trim() || undefined,
    licenseName: env.SLUG_LICENSE_NAME?.trim() || undefined,
    licenseUrl: env.SLUG_LICENSE_URL?.trim() || undefined,
    drafts: flagDrafts ? true : hasExplicitDrafts ? parseBoolEnv(env.SLUG_DRAFTS, false) : undefined,
    githubToken: env.GITHUB_TOKEN?.trim() || undefined,
    profileFixturePath,
    allowLocalBaseUrl,
    allowOfflineProfile,
  }
}

async function runCli(): Promise<void> {
  const result = await buildStaticSite(resolveCliBuildConfig(), {persistDefaultModel: true})

  // Keep preview metadata outside the public artifact and independent of dev builds.
  fs.writeFileSync(
    path.join(APP_ROOT, '.slug-build', 'preview.json'),
    JSON.stringify({
      rootDir: path.resolve(result.summary.outputDir),
      basePath: result.model.site.encodedBasePath,
    }),
  )
  console.log(
    JSON.stringify(
      {
        ...result.summary,
        mermaidLaunchCount: result.mermaidLaunchCount,
        mermaidRenderCount: result.mermaidRenderCount,
      },
      null,
      2,
    ),
  )
}

function isDirectExecution(metaUrl: string): boolean {
  if (!process.argv[1]) return false
  try {
    return fs.realpathSync(fileURLToPath(metaUrl)) === fs.realpathSync(process.argv[1])
  } catch {
    return false
  }
}

if (isDirectExecution(import.meta.url)) {
  runCli().catch(err => {
    if (process.env.GITHUB_ACTIONS === 'true') {
      emitGitHubActionsDiagnostics(err)
    }
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}
