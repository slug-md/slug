import {cloudflare} from '@cloudflare/vite-plugin'
import solid from '@solidjs/vite-plugin'
import {mathFonts} from '../comments/mathFonts.ts'
import vinext from 'vinext'
import {defineConfig} from 'vite'

export default defineConfig(({mode}) => {
  const comments = /\/apps\/comments\/src\//
  const demo = mode === 'demo' || mode === 'e2e'
  const staging = mode === 'staging'
  const configPath = staging ? 'staging/stage.generated.json' : demo ? 'worker/local.jsonc' : 'worker/wrangler.jsonc'
  const out = demo || staging ? 'out/' + mode : 'dist'
  return {
    // Vinext cleans the top-level output before building either environment.
    build: {outDir: out},
    environments: {
      client: {build: {outDir: out + '/client'}},
      ssr: {
        // Primer's live region has a DOM-free server export under the node condition.
        resolve: {conditions: ['workerd', 'worker', 'node', 'module', 'production']},
        build: {outDir: out + '/server'},
      },
    },
    plugins: [
      // Only the reader's on-demand thread is Solid. Vinext still renders every page.
      solid({include: comments}),
      mathFonts(),
      vinext({react: {exclude: comments}, nextConfig: {assetPrefix: '/community-assets'}}),
      cloudflare({configPath, viteEnvironment: {name: 'ssr'}}),
    ],
  }
})
