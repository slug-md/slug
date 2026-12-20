import {githubContext} from './github-context'
import {commentSettings, parseBoolEnv} from './comment-settings'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {encodePathSegment} from '@slug/contract'
import {loadRepositorySiteConfig, readRootCnameBaseUrl} from '../src/build/site-config'
import type {BuildConfig} from '../src/build/types'

const APP_ROOT = path.resolve(import.meta.dirname, '..')
const DEFAULT_OUTPUT_DIR = path.join(APP_ROOT, 'dist', 'pages')
const DEFAULT_SAMPLE_CONTENT_DIR = path.join(APP_ROOT, 'fixtures', 'sample-content')
const DEFAULT_SAMPLE_PROFILE_PATH = path.join(APP_ROOT, 'fixtures', 'sample-profile.json')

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

export function inferDefaultPagesBaseUrl(owner: string, repo: string, explicitBasePath?: string): string {
  const host = `https://${owner.trim().toLowerCase()}.github.io`
  const rawBasePath = explicitBasePath?.trim()
  if (rawBasePath !== undefined && rawBasePath !== '') {
    const trimmed = rawBasePath.replace(/^\/+|\/+$/g, '')
    return trimmed ? `${host}/${trimmed}` : host
  }
  if (repo.trim().toLowerCase() === `${owner.trim().toLowerCase()}.github.io`) {
    return host
  }
  return `${host}/${encodePathSegment(repo.trim())}`
}

function inferRepository(contentDir: string) {
  try {
    const origin = execFileSync('git', ['-C', contentDir, 'config', '--get', 'remote.origin.url'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    const match =
      /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(
        origin,
      )
    return match ? match[1] + '/' + match[2] : undefined
  } catch {
    return undefined
  }
}

export function resolveBuildConfig(
  env: Record<string, string | undefined>,
  mode: 'action' | 'local' | 'dev',
  args: readonly string[] = [],
): BuildConfig {
  const action = mode === 'action'
  const ci = action || env.GITHUB_ACTIONS === 'true'
  const sample = !env.SLUG_CONTENT_DIR?.trim()
  if (sample && (ci || !fs.existsSync(DEFAULT_SAMPLE_CONTENT_DIR))) throw new Error('SLUG_CONTENT_DIR is required')
  if (sample && mode === 'local') console.warn('[slug] Using the local sample fixture at ' + DEFAULT_SAMPLE_CONTENT_DIR)
  const contentDir = path.resolve(env.SLUG_CONTENT_DIR?.trim() || DEFAULT_SAMPLE_CONTENT_DIR)
  if (action && !env.SLUG_OUTPUT_DIR?.trim()) throw new Error('SLUG_OUTPUT_DIR is required')

  const github = githubContext(env)
  const inferred =
    !ci && !sample && !github.owner && !github.repo
      ? githubContext({GITHUB_REPOSITORY: inferRepository(contentDir)})
      : undefined
  const owner = github.owner || inferred?.owner || (sample ? 'octo' : '')
  const repo = github.repo || inferred?.repo || (sample ? 'slug-sample' : path.basename(contentDir))
  if (!owner && ci) throw new Error('Set GITHUB_REPOSITORY or GITHUB_REPOSITORY_OWNER')

  const repoSite = loadRepositorySiteConfig(contentDir, action ? env.SLUG_INLINE_CONFIG : undefined)
  const explicit =
    (action && env.INPUT_BASE_URL?.trim()) ||
    env.SLUG_BASE_URL?.trim() ||
    repoSite.config.baseUrl ||
    (action && env.PAGES_BASE_URL?.trim()) ||
    readRootCnameBaseUrl(contentDir)
  const basePath = env.SLUG_BASE_PATH?.trim()
  const baseUrl =
    explicit ||
    (owner
      ? inferDefaultPagesBaseUrl(owner, repo, basePath || (sample ? '/' : undefined))
      : 'http://localhost:4173' + (basePath ? '/' + basePath.replace(/^\/+|\/+$/g, '') : ''))
  const githubToken = env.GITHUB_TOKEN?.trim() || undefined
  const profileFixturePath =
    env.SLUG_PROFILE_FIXTURE?.trim() || (!githubToken && sample ? DEFAULT_SAMPLE_PROFILE_PATH : undefined)
  return {
    siteSettings: repoSite,
    contentDir,
    outputDir: path.resolve(env.SLUG_OUTPUT_DIR?.trim() || DEFAULT_OUTPUT_DIR),
    baseUrl,
    owner,
    repo,
    title: env.SLUG_TITLE?.trim() || undefined,
    lang: env.SLUG_LANG?.trim() || undefined,
    sha: github.sha || inferGitHeadSha(contentDir),
    timezone: env.SLUG_TIMEZONE?.trim() || undefined,
    ...commentSettings(env),
    license: env.SLUG_LICENSE?.trim() || undefined,
    licenseName: env.SLUG_LICENSE_NAME?.trim() || undefined,
    licenseUrl: env.SLUG_LICENSE_URL?.trim() || undefined,
    drafts: args.includes('--drafts') || parseBoolEnv(env.SLUG_DRAFTS, false),
    githubToken,
    profileFixturePath,
    allowLocalBaseUrl:
      mode === 'dev' || parseBoolEnv(env.SLUG_ALLOW_LOCAL_BASE_URL, false) || (!ci && !owner && !explicit),
    allowOfflineProfile: !ci && !githubToken && !profileFixturePath,
  }
}
