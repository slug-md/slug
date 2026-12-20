import {detectComments} from './detect-comments'
import {resolveBuildConfig} from './build-config'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import type {BuildConfig} from '../src/build/types'
import {assertDraftPolicy, writeGitHubOutput} from './action-prepare.mjs'
import {buildStaticSite, type BuildStaticSiteOptions, type BuildStaticSiteResult} from './build-site'
import {parseBoolEnv} from './comment-settings'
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

export {inferDefaultPagesBaseUrl} from './build-config'

export function resolveActionBuildConfig(env: Record<string, string | undefined> = process.env): BuildConfig {
  // Require an explicit non-upload build even when this entry point runs without preparation.
  const drafts = parseBoolEnv(env.SLUG_DRAFTS, false)
  assertDraftPolicy(drafts, parseBoolEnv(env.SLUG_UPLOAD, true) || parseBoolEnv(env.SLUG_PUBLIC_BUILD, false))
  return resolveBuildConfig(env, 'action')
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
