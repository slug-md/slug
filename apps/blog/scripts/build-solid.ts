import {mkdirSync, writeFileSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import solid from '@solidjs/vite-plugin'
import {build} from 'vite'
import type {PublicationModel} from '../src/build/types'
import {SocialProviderIcon, socialProviderLabel} from '../src/components/SocialProviderIcon'
import {PAGE_SIZE} from '../src/lib/pagination'
import {buildStaticSite, resolveCliBuildConfig} from './build-site'

const root = resolve(import.meta.dirname, '..')
const input = (name: string) => join(root, 'solid', name)

// Bundle the hydratable client and the static renderer from the same components.
// The server module stays in the private export directory, outside the site.
export async function renderSolid(model: PublicationModel, output: string) {
  const prefix = model.site.encodedBasePath
  const assets = join(output, 'client', prefix)
  const common = () => ({
    root,
    base: prefix + '/',
    configFile: false as const,
    publicDir: false as const,
    // A blog without documentation trees never visits the tree renderer.
    define: {'import.meta.env.SLUG_HAS_TREE': JSON.stringify(model.pages.some(page => page.tree))},
    plugins: [solid({ssr: true})],
    logLevel: 'warn' as const,
  })
  const client = await build({
    ...common(),
    build: {outDir: assets, cssCodeSplit: false, rolldownOptions: {input: input('client.tsx')}},
  })
  if (!('output' in client)) throw new Error('Expected one Solid client output')
  const entry = client.output.find(o => o.type === 'chunk' && o.isEntry)
  const css = client.output.find(o => o.fileName.endsWith('.css'))
  if (!entry || !css) throw new Error('Missing Solid entry or styles')
  const serverDir = join(output, 'server')
  await build({
    ...common(),
    ssr: {noExternal: ['@solidjs/router', '@slug/contract']},
    build: {ssr: input('server.tsx'), outDir: serverDir, rolldownOptions: {output: {entryFileNames: 'render.mjs'}}},
  })
  const {renderSite} = await import(pathToFileURL(join(serverDir, 'render.mjs')).href)

  // These SVGs come from the same trusted catalog as the Vinext version.
  const socialIcons: Record<string, string> = {}
  const socialLabels: Record<string, string | null> = {}
  for (const {provider} of model.site.profile.socialAccounts) {
    socialIcons[provider] = renderToStaticMarkup(createElement(SocialProviderIcon, {provider}))
    socialLabels[provider] = socialProviderLabel(provider)
  }
  const site = {...model.site, profile: {...model.site.profile, socialIcons, socialLabels}}
  renderSite(
    {...model, site},
    {js: prefix + '/' + entry.fileName, css: prefix + '/' + css.fileName},
    (file: string, body: string) => {
      const dest = join(output, 'client', file)
      mkdirSync(dirname(dest), {recursive: true})
      writeFileSync(dest, body)
    },
  )
  return {pageSize: PAGE_SIZE}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = resolveCliBuildConfig({...process.env, SLUG_OUTPUT_DIR: join(root, 'dist/solid')})
  const {summary} = await buildStaticSite(config, {renderPages: renderSolid})
  console.log(summary)
}
