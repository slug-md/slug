import {gzipSync} from 'node:zlib'
import {expect, it} from 'vitest'
import {checkClientBundle} from '../src/build/client-bundle'

const entry = {fileName: 'main.js', isEntry: true, code: 'start()', imports: [], moduleIds: []}
const lazy = {...entry, isEntry: false, fileName: 'lazy.js', code: 'load()'}

it('measures each entry independently, counting shared and cyclic static dependencies once', () => {
  const shared = {...lazy, fileName: 'shared.js', code: 'shared()', imports: ['util.js']}
  const util = {...lazy, fileName: 'util.js', code: 'util()', imports: ['shared.js']}
  const main = {...entry, imports: ['util.js', 'shared.js'], dynamicImports: ['lazy.js']}
  const other = {...entry, fileName: 'other.js'}
  const measurements = checkClientBundle('comments', [main, shared, util, lazy, other])
  const size = (code: string) => gzipSync(code, {level: 6}).length
  expect(measurements).toMatchObject([
    {entry: 'main.js', bytes: size(main.code) + size(util.code) + size(shared.code)},
    {entry: 'other.js', bytes: size(other.code)},
  ])
})

it('rejects oversized startup dependencies and reports the chunks involved', () => {
  const code = Array.from({length: 100_000}, (_, i) => i).join(',')
  const dependency = {...lazy, code}
  expect(() => checkClientBundle('blog', [entry, dependency])).not.toThrow()
  expect(() => checkClientBundle('blog', [{...entry, imports: ['lazy.js']}, dependency])).toThrow(
    /exceeds .*main.js, lazy.js/,
  )
})

it.each([
  '/repo/node_modules/.pnpm/@octokit+core@7/node_modules/@octokit/core/dist-src/index.js',
  'node_modules/octokit/index.js',
  '/repo/node_modules/@primer/octicons/build/data.json',
  '/repo/node_modules/pagefind/lib/index.js',
  '/repo/node_modules/@solidjs/diagnostics/dist/index.js',
  '/repo/node_modules/@solidjs/testing-library/dist/index.js',
  '/repo/apps/blog/src/build/compile-publication.ts',
  'C:\\repo\\apps\\community\\worker\\server.tsx',
])('rejects %s even in a lazy chunk', id => {
  expect(() => checkClientBundle('community', [entry, {...lazy, moduleIds: [id]}])).toThrow(/forbidden.*lazy.js/)
})

it.each(['mermaid', 'remark-parse', 'rehype-sanitize'])(
  'allows individual Octicons and keeps %s out of Blog only',
  pkg => {
    const icon = {...entry, moduleIds: ['/repo/node_modules/@primer/octicons/build/svg/mail-16.svg?raw']}
    const renderer = {...lazy, moduleIds: ['/repo/node_modules/' + pkg + '/dist/index.js']}
    expect(() => checkClientBundle('blog', [icon])).not.toThrow()
    expect(() => checkClientBundle('community', [icon, renderer])).not.toThrow()
    expect(() => checkClientBundle('blog', [icon, renderer])).toThrow(/forbidden.*lazy.js/)
  },
)

it('fails if the startup graph is missing or incomplete', () => {
  expect(() => checkClientBundle('community', [lazy])).toThrow(/no JavaScript entry/)
  expect(() => checkClientBundle('community', [{...entry, imports: ['missing.js']}])).toThrow(/missing.js/)
})
