import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {encodePathSegment} from '@slug/contract'
import type {PageRecord, PublicationModel} from '../src/build/types'
import {countPosts} from '../src/build/article-groups'
import {compilePublication} from '../src/build/compile-publication'
import {resolveCliBuildConfig} from './build-site'
import {emitGitHubActionsDiagnostics, emitGitHubActionsWarnings} from './github-actions-diagnostics'

/** Use the same published routes and deepest matching tab as the reader sees. */
export function previewRoutes(model: PublicationModel) {
  const {site, sections, articles, pages, nav} = model
  const tabs = [...nav].sort((a, b) => b.path.length - a.path.length)
  const feeds = new Set(sections.filter(s => s.feed).map(s => s.name))
  function row(source: string, url: string, feed = false, comments = false) {
    const path = url.slice(site.baseUrl.length).replace(/\/$/, '') || '/'
    const tab = tabs.find(t => path === t.path || path.startsWith(t.path + '/'))
    return {source, url, tab: tab?.path ?? null, feed, comments}
  }
  const documents: PageRecord[] = [...articles, ...pages]
  const rows = [row('(home)', site.baseUrl + '/')]
  for (const section of sections) {
    if (pages.some(page => page.sectionIndex && page.section === section.name)) continue
    rows.push(row(section.name + '/ (generated)', site.baseUrl + '/' + encodePathSegment(section.name) + '/'))
  }
  for (const page of documents) {
    const generated = page.generated
    rows.push(
      row(
        generated ? (page.tree?.directory ?? page.section) + '/ (generated)' : page.sourcePath,
        page.canonicalUrl,
        'publishedAt' in page && feeds.has(page.section),
        page.comments,
      ),
    )
  }
  return rows.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))
}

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
  if (cliArgs.includes('--routes')) {
    console.log('Source\tCanonical URL\tActive tab\tAtom\tComments')
    for (const {source, url, tab, feed, comments} of previewRoutes(compiled.model)) {
      console.log([source, url, tab ?? '-', feed ? 'yes' : 'no', comments ? 'yes' : 'no'].join('\t'))
    }
  }
  const standalonePages = compiled.model.pages.filter(p => !p.sectionIndex && !p.generated).length
  console.log(
    `[slug] Checked ${countPosts(compiled.model.articles)} post(s), ${standalonePages} page(s), and ${compiled.model.sections.length} section(s) for ${compiled.model.site.baseUrl}`,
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
