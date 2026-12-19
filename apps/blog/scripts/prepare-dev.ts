import {copyPublicationAssets} from './copy-assets'
import {githubContext} from './github-context'
import {commentSettings, parseBoolEnv} from './comment-settings'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {compilePublication} from '../src/build/compile-publication'
import {loadRepositorySiteConfig, readRootCnameBaseUrl} from '../src/build/site-config'
import {normalizeBasePath} from '../src/lib/href'

const APP_ROOT = path.resolve(import.meta.dirname, '..')
const MODEL_PATH = path.join(APP_ROOT, '.slug-build', 'publication.json')
const SAMPLE_CONTENT_DIR = path.join(APP_ROOT, 'fixtures', 'sample-content')
const SAMPLE_PROFILE_PATH = path.join(APP_ROOT, 'fixtures', 'sample-profile.json')

export function resolveDevContentDir(env: Record<string, string | undefined> = process.env): string {
  return path.resolve(env.SLUG_CONTENT_DIR?.trim() || SAMPLE_CONTENT_DIR)
}

export async function prepareDevPublication(env: Record<string, string | undefined> = process.env): Promise<{
  contentDir: string
  warnings: string[]
}> {
  const settings = commentSettings(env)
  const basePath = normalizeBasePath(env.SLUG_BASE_PATH)

  const hasExplicitContentDir = Boolean(env.SLUG_CONTENT_DIR?.trim())
  const contentDir = resolveDevContentDir(env)
  const repoSite = loadRepositorySiteConfig(contentDir)
  const github = githubContext(env)
  const owner = github.owner || (hasExplicitContentDir ? '' : 'octo')
  const repo = github.repo || (hasExplicitContentDir ? path.basename(contentDir) : 'slug-sample')
  const baseUrl =
    env.SLUG_BASE_URL?.trim() ||
    repoSite.config.baseUrl ||
    readRootCnameBaseUrl(contentDir) ||
    (owner ? `https://${owner}.github.io${basePath}` : `http://localhost:3000${basePath}`)
  const profileFixturePath =
    env.SLUG_PROFILE_FIXTURE?.trim() ||
    (!env.GITHUB_TOKEN?.trim() && !hasExplicitContentDir ? SAMPLE_PROFILE_PATH : undefined)
  const allowOfflineProfile = !env.GITHUB_TOKEN?.trim() && !profileFixturePath
  const hasExplicitDrafts = env.SLUG_DRAFTS !== undefined && env.SLUG_DRAFTS.trim() !== ''

  const compiled = await compilePublication(
    {
      contentDir,
      outputDir: path.join(APP_ROOT, 'dist', 'pages'),
      baseUrl,
      owner,
      repo,
      title: env.SLUG_TITLE?.trim() || undefined,
      lang: env.SLUG_LANG?.trim() || undefined,
      ...settings,
      sha: github.sha || 'HEAD',
      timezone: env.SLUG_TIMEZONE?.trim() || undefined,
      license: env.SLUG_LICENSE?.trim() || undefined,
      licenseName: env.SLUG_LICENSE_NAME?.trim() || undefined,
      licenseUrl: env.SLUG_LICENSE_URL?.trim() || undefined,
      drafts: hasExplicitDrafts ? parseBoolEnv(env.SLUG_DRAFTS, false) : undefined,
      githubToken: env.GITHUB_TOKEN?.trim() || undefined,
      profileFixturePath,
      allowLocalBaseUrl: true,
      allowOfflineProfile,
    },
    {allowLoopbackComments: true, runtimeBasePath: basePath},
  )

  fs.mkdirSync(path.dirname(MODEL_PATH), {recursive: true})
  for (const warning of compiled.warnings) console.warn('[slug] ' + warning)
  const publicDir = path.join(APP_ROOT, '.slug-build', 'dev-public')
  const stagingPublicDir = path.join(APP_ROOT, '.slug-build', `dev-public-staging-${process.pid}`)
  fs.rmSync(stagingPublicDir, {recursive: true, force: true})
  fs.mkdirSync(stagingPublicDir, {recursive: true})
  copyPublicationAssets(compiled.model, contentDir, stagingPublicDir)
  fs.rmSync(publicDir, {recursive: true, force: true})
  fs.renameSync(stagingPublicDir, publicDir)

  const tempModelPath = `${MODEL_PATH}.tmp-${process.pid}`
  fs.writeFileSync(tempModelPath, JSON.stringify(compiled.model), 'utf-8')
  fs.renameSync(tempModelPath, MODEL_PATH)

  return {contentDir, warnings: compiled.warnings}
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
  prepareDevPublication().catch(err => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}
