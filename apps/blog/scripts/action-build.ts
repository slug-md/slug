import {detectComments} from './detect-comments'
import {githubContext} from './github-context'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {encodePathSegment} from '@slug/contract'
import {loadRepositorySiteConfig, readRootCnameBaseUrl} from '../src/build/site-config'
import type {BuildConfig} from '../src/build/types'
import {writeGitHubOutput} from './action-prepare.mjs'
import {buildStaticSite, type BuildStaticSiteOptions, type BuildStaticSiteResult} from './build-site'
import {commentSettings, parseBoolEnv} from './comment-settings'
import {emitGitHubActionsDiagnostics} from './github-actions-diagnostics'

export interface ActionBuildOutputs {
  path: string
  base_url: string
  total_posts: string
}

export interface RunActionBuildResult {
  build: BuildStaticSiteResult
  outputs: ActionBuildOutputs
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

export function resolveActionBuildConfig(env: Record<string, string | undefined> = process.env): BuildConfig {
  const contentDir = env.SLUG_CONTENT_DIR?.trim()
  if (!contentDir) {
    throw new Error('SLUG_CONTENT_DIR is required')
  }
  const outputDir = env.SLUG_OUTPUT_DIR?.trim()
  if (!outputDir) {
    throw new Error('SLUG_OUTPUT_DIR is required')
  }

  const {owner, repo: repoName, sha} = githubContext(env)
  if (!owner) throw new Error('Set GITHUB_REPOSITORY or GITHUB_REPOSITORY_OWNER')

  const resolvedContentDir = path.resolve(contentDir)
  const repo = repoName || path.basename(resolvedContentDir)
  const repoSite = loadRepositorySiteConfig(resolvedContentDir, env.SLUG_INLINE_CONFIG)

  const baseUrl =
    env.INPUT_BASE_URL?.trim() ||
    env.SLUG_BASE_URL?.trim() ||
    repoSite.config.baseUrl ||
    env.PAGES_BASE_URL?.trim() ||
    readRootCnameBaseUrl(resolvedContentDir) ||
    inferDefaultPagesBaseUrl(owner, repo, env.SLUG_BASE_PATH)

  const timezone = env.SLUG_TIMEZONE?.trim() || undefined
  const hasExplicitDrafts = env.SLUG_DRAFTS !== undefined && env.SLUG_DRAFTS.trim() !== ''

  return {
    siteSettings: repoSite,
    contentDir: resolvedContentDir,
    outputDir: path.resolve(outputDir),
    baseUrl,
    owner,
    repo,
    title: env.SLUG_TITLE?.trim() || undefined,
    lang: env.SLUG_LANG?.trim() || undefined,
    sha: sha || inferGitHeadSha(resolvedContentDir),
    timezone,
    ...commentSettings(env),
    license: env.SLUG_LICENSE?.trim() || undefined,
    licenseName: env.SLUG_LICENSE_NAME?.trim() || undefined,
    licenseUrl: env.SLUG_LICENSE_URL?.trim() || undefined,
    drafts: hasExplicitDrafts ? parseBoolEnv(env.SLUG_DRAFTS, false) : undefined,
    githubToken: env.GITHUB_TOKEN?.trim() || undefined,
    profileFixturePath: env.SLUG_PROFILE_FIXTURE?.trim() || undefined,
    allowLocalBaseUrl: parseBoolEnv(env.SLUG_ALLOW_LOCAL_BASE_URL, false),
  }
}

export async function runActionBuild(
  env: Record<string, string | undefined> = process.env,
  options: BuildStaticSiteOptions = {},
): Promise<RunActionBuildResult> {
  const config = resolveActionBuildConfig(env)
  const settings = config.siteSettings
  if (settings && !settings.diagnostics.length) {
    const decision = await detectComments(config, settings.config, env.SLUG_PUBLIC_BUILD === 'true')
    config.comments = decision.enabled
    if (decision.warning) console.warn('::warning title=Comments::' + decision.warning)
  }
  const build = await buildStaticSite(config, options)
  if (env.GITHUB_STEP_SUMMARY) {
    const comments = build.model.site.comments ? 'Enabled' : 'Off'
    const url = build.model.site.baseUrl.replaceAll(')', '%29')
    fs.appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      [
        '## Slug build',
        '',
        '| Site | Posts | Comments |',
        '| --- | --- | --- |',
        `| [Open site](${url}) | ${build.summary.totalPosts} | ${comments} |`,
        '',
        env.SLUG_UPLOAD === 'false'
          ? 'Build only. No deployment requested.'
          : 'The site updates after the deployment job succeeds.',
        '',
      ].join('\n'),
    )
  }
  const outputs: ActionBuildOutputs = {
    path: build.summary.outputDir,
    base_url: build.model.site.baseUrl,
    total_posts: String(build.summary.totalPosts),
  }

  if (env.GITHUB_OUTPUT?.trim()) {
    writeGitHubOutput(env.GITHUB_OUTPUT.trim(), {
      path: outputs.path,
      base_url: outputs.base_url,
      total_posts: outputs.total_posts,
    })
  }

  return {build, outputs}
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
  runActionBuild(process.env, {persistDefaultModel: true})
    .then(({build}) => {
      console.log(
        JSON.stringify(
          {
            ...build.summary,
            mermaidLaunchCount: build.mermaidLaunchCount,
            mermaidRenderCount: build.mermaidRenderCount,
          },
          null,
          2,
        ),
      )
    })
    .catch(err => {
      if (process.env.GITHUB_ACTIONS === 'true') {
        emitGitHubActionsDiagnostics(err)
      }
      console.error(err instanceof Error ? err.message : String(err))
      process.exit(1)
    })
}
