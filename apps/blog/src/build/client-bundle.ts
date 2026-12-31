import {gzipSync} from 'node:zlib'
import type {Plugin, Rolldown} from 'vite'

// Per browser entry, in KiB. See BENCHMARKS.md for the measurement and update policy.
const budgets = {blog: 92, comments: 67, community: 158}
type App = keyof typeof budgets
type Chunk = Pick<Rolldown.OutputChunk, 'fileName' | 'isEntry' | 'code' | 'imports' | 'moduleIds'>

function forbiddenInClient(app: App, id: string) {
  const path = '/' + id.replaceAll('\\', '/')
  if (/\/apps\/(?:blog\/src\/build|comments\/worker|community\/worker)\//.test(path)) return true
  // Use the last node_modules segment so pnpm's package directories and peer suffixes don't match.
  const prefix = '/node_modules/'
  const offset = path.lastIndexOf(prefix)
  if (offset < 0) return false
  const pkg = path.slice(offset + prefix.length)
  if (/^(?:@octokit|octokit|@pagefind|pagefind)\//.test(pkg)) return true
  if (/^(?:@solidjs\/(?:diagnostics|testing-library|vite-plugin)|@testing-library|vitest|jsdom)\//.test(pkg))
    return true
  if (pkg.startsWith('@primer/octicons/')) return !pkg.startsWith('@primer/octicons/build/svg/')
  // Comments and Community render user input. Blog renders Markdown and diagrams at publication time.
  return (
    app === 'blog' &&
    /^(?:@mermaid-js|mermaid|mathjax-full|@wooorm\/starry-night|unified|remark-[^/]+|rehype-[^/]+)\//.test(pkg)
  )
}

export function checkClientBundle(app: App, chunks: Chunk[]) {
  const byName = new Map(chunks.map(chunk => [chunk.fileName, chunk]))
  for (const chunk of chunks) {
    const forbidden = chunk.moduleIds.find(id => forbiddenInClient(app, id))
    if (forbidden)
      throw new Error(app + ' ships a forbidden client dependency in ' + chunk.fileName + ' — ' + forbidden)
  }

  const entries = chunks.filter(chunk => chunk.isEntry)
  if (!entries.length) throw new Error(app + ' has no JavaScript entry to measure')
  return entries.map(entry => {
    // A browser requests each static dependency once. A dynamic import only counts if also loaded eagerly.
    const startup = new Set([entry.fileName])
    let bytes = 0
    for (const name of startup) {
      const chunk = byName.get(name)
      if (!chunk) throw new Error(app + ' cannot measure an external startup import — ' + name)
      bytes += gzipSync(chunk.code, {level: 6}).length
      for (const dependency of chunk.imports) startup.add(dependency)
    }
    const limit = budgets[app] * 1024
    if (bytes > limit) {
      throw new Error(
        app + ' startup JavaScript exceeds ' + limit + ' gzip bytes (' + bytes + ') in ' + [...startup].join(', '),
      )
    }
    return {entry: entry.fileName, bytes, limit}
  })
}

export function clientBundleCheck(app: App): Plugin | false {
  if (process.env.SLUG_CHECK_BUNDLES !== '1') return false
  return {
    name: 'slug-client-bundle-check',
    apply: 'build',
    applyToEnvironment: environment => environment.name === 'client',
    writeBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter(file => file.type === 'chunk')
      for (const {entry, bytes, limit} of checkClientBundle(app, chunks)) {
        console.log(
          '[slug] ' + app + ' ' + entry + ' startup JavaScript uses ' + bytes + ' of ' + limit + ' gzip bytes',
        )
      }
    },
  }
}
