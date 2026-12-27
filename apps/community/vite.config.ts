import {cloudflare} from '@cloudflare/vite-plugin'
import vinext from 'vinext'
import {defineConfig} from 'vite'

export default defineConfig(({mode}) => {
  const demo = mode === 'demo' || mode === 'e2e'
  const out = demo ? 'out/' + mode : 'dist'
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
      // The Comments Worker already serves /_next on this origin.
      vinext({nextConfig: {assetPrefix: '/community-assets'}}),
      cloudflare({configPath: demo ? 'worker/local.jsonc' : 'worker/wrangler.jsonc', viteEnvironment: {name: 'ssr'}}),
    ],
  }
})
