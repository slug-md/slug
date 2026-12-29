import {resolveBuildConfig} from './build-config'
import {execFileSync} from 'node:child_process'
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
  /** Persist a successful public build to `.slug-build/publication.json`. Draft previews always stay private. */
  persistDefaultModel?: boolean
  /** Opt-in renderers share the same private build, verification and atomic publication. */
  renderPages?: (model: PublicationModel, output: string) => Promise<{pageSize: number} | void>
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
  if (process.env.GITHUB_ACTIONS === 'true') {
    emitGitHubActionsWarnings(compiled.diagnosticWarnings)
  }
  for (const warning of compiled.warnings) console.warn('[slug] ' + warning)

  // 2. Render the cache tag into each page and stage the same index after export.
  const search = await buildSearchIndex(compiled.model)
  compiled.model.searchCacheTag = search.cacheTag

  // A dev server may refresh its own draft model while Pages is rendering.
  // Always render from a private snapshot of this build's admitted documents.
  const buildPrivateDir = path.join(APP_ROOT, '.slug-build')
  const modelDir = path.join(buildPrivateDir, 'models')
  fs.mkdirSync(modelDir, {recursive: true})
  const modelPath = path.join(modelDir, `publication-${process.pid}-${crypto.randomUUID()}.json`)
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
        let pageSize: number | undefined
        if (options.renderPages) {
          const pagination = await options.renderPages(compiled.model, viteOutputDir)
          pageSize = pagination?.pageSize
        } else {
          // 3. Run Vinext static export (`vite build`) cleanly with dynamic basePath
          const viteBin = fileURLToPath(new URL('./bin/vite.js', import.meta.resolve('vite/package.json')))
          execFileSync(process.execPath, [viteBin, 'build', '--outDir', viteOutputDir], {
            cwd: APP_ROOT,
            env: {
              ...process.env,
              SLUG_BASE_PATH: compiled.model.site.encodedBasePath,
              SLUG_BUILD_MODEL: modelPath,
              SLUG_STATIC_EXPORT: '1',
            },
            stdio: 'pipe',
          })
        }

        // 4. Assemble, verify, and atomically swap the final Pages output directory
        process.env.SLUG_BUILD_MODEL = modelPath
        process.env.SLUG_STATIC_EXPORT = '1'
        const summary = await assemblePagesArtifact({
          ...destination,
          pageSize,
          viteOutputDir,
          searchFiles: search.files,
          model: compiled.model,
          atomXml: compiled.atomXml,
          sitemapXml: compiled.sitemapXml,
        })

        if (options.persistDefaultModel && !draftPreview) {
          fs.renameSync(modelPath, path.join(buildPrivateDir, 'publication.json'))
        }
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
    fs.rmSync(modelPath, {force: true})
  }
}

export function resolveCliBuildConfig(
  env: Record<string, string | undefined> = process.env,
  cliArgs: readonly string[] = process.argv.slice(2),
): BuildConfig {
  return resolveBuildConfig(env, 'local', cliArgs)
}

export async function runCli(stateDir = path.join(APP_ROOT, '.slug-build')): Promise<void> {
  const config = resolveCliBuildConfig()
  const result = await buildStaticSite(config, {persistDefaultModel: true})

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
