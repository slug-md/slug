import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {compilePublication} from '../src/build/compile-publication'
import {resolveCliBuildConfig} from './build-site'
import {emitGitHubActionsDiagnostics, emitGitHubActionsWarnings} from './github-actions-diagnostics'

export async function runCheck(
  env: Record<string, string | undefined> = process.env,
  cliArgs: readonly string[] = process.argv.slice(2),
) {
  const config = resolveCliBuildConfig(env, cliArgs)
  const compiled = await compilePublication(config)
  if (env.GITHUB_ACTIONS === 'true') {
    emitGitHubActionsWarnings(compiled.diagnosticWarnings)
  }
  for (const warning of compiled.warnings) {
    console.warn('[slug] ' + warning)
  }
  const standalonePages = compiled.model.pages.filter(p => !p.sectionIndex).length
  console.log(
    `[slug] Checked ${compiled.model.articles.length} post(s), ${standalonePages} page(s), and ${compiled.model.sections.length} section(s) for ${compiled.model.site.baseUrl}`,
  )
  return compiled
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
  runCheck().catch(err => {
    if (process.env.GITHUB_ACTIONS === 'true') {
      emitGitHubActionsDiagnostics(err)
    }
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}
