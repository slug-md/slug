import {resolveBuildConfig} from './build-config'
import {rebaseModelForRuntime} from '../src/lib/publication'
import {renderSolid} from './build-solid'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {compilePublication, type CompilePublicationOptions} from '../src/build/compile-publication'
import {buildSearchIndex} from '../src/build/search-index'
import type {BuildConfig, PublicationModel} from '../src/build/types'
import {assemblePagesArtifact, assertSafeOutputDirectory, type AssemblePagesSummary} from './assemble-pages'
import {emitGitHubActionsDiagnostics, emitGitHubActionsWarnings} from './github-actions-diagnostics'

const APP_ROOT = path.resolve(import.meta.dirname, '..')

export interface BuildStaticSiteOptions extends CompilePublicationOptions {
  /** Exercise failures during staging without mutating the previous artifact. */
  renderPages?: typeof renderSolid
}

export interface BuildStaticSiteResult {
  model: PublicationModel
  atomXml: string
  sitemapXml: string
  summary: AssemblePagesSummary
  mermaidLaunchCount: number
  mermaidRenderCount: number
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
  const draftPreview = config.drafts === true
  const outputDir = draftPreview ? path.resolve(config.outputDir) + '-drafts' : config.outputDir
  const destination = {appRoot: APP_ROOT, contentDir: config.contentDir, outputDir, draftPreview}
  assertSafeOutputDirectory(destination)

  // 1. Compile content, resolve dates/Git history, fetch GitHub profile, build Atom feed
  const compiled = await compilePublication(config, options)
  if (options.runtimeBasePath !== undefined) {
    compiled.model = rebaseModelForRuntime(compiled.model, options.runtimeBasePath)
  }
  if (process.env.GITHUB_ACTIONS === 'true') {
    emitGitHubActionsWarnings(compiled.diagnosticWarnings)
  }
  for (const warning of compiled.warnings) console.warn('[slug] ' + warning)

  // 2. Render the cache tag into each page and stage the same index after export.
  const search = await buildSearchIndex(compiled.model)
  compiled.model.searchCacheTag = search.cacheTag

  // The client and SSR modules are private until the entire export verifies.
  const buildPrivateDir = path.join(APP_ROOT, '.slug-build')
  return withViteDistLock(path.join(buildPrivateDir, 'vite-dist.lock'), async () => {
    const viteOutputDir = fs.mkdtempSync(path.join(buildPrivateDir, 'export-'))
    try {
      await (options.renderPages ?? renderSolid)(compiled.model, viteOutputDir)
      const summary = await assemblePagesArtifact({
        ...destination,
        viteOutputDir,
        searchFiles: search.files,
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
      fs.rmSync(viteOutputDir, {recursive: true, force: true})
    }
  })
}

export function resolveCliBuildConfig(
  env: Record<string, string | undefined> = process.env,
  cliArgs: readonly string[] = process.argv.slice(2),
): BuildConfig {
  return resolveBuildConfig(env, 'local', cliArgs)
}

export async function runCli(stateDir = path.join(APP_ROOT, '.slug-build')): Promise<void> {
  const config = resolveCliBuildConfig()
  const result = await buildStaticSite(config)

  // Keep preview metadata outside the public artifact and independent of dev builds.
  const receipt = path.join(stateDir, 'preview-' + crypto.randomUUID() + '.json')
  fs.writeFileSync(
    receipt,
    JSON.stringify({
      configuredDir: path.resolve(config.outputDir),
      rootDir: path.resolve(result.summary.outputDir),
      basePath: result.model.site.encodedBasePath,
    }),
  )
  fs.renameSync(receipt, path.join(stateDir, 'preview.json'))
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
