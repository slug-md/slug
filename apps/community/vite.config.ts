import {cloudflare} from '@cloudflare/vite-plugin'
import solid from '@solidjs/vite-plugin'
import {mathFonts} from '../comments/mathFonts.ts'
import {defineConfig} from 'vite'
import {clientBundleCheck} from '../blog/src/build/client-bundle'

export default defineConfig(({mode}) => {
  const demo = mode === 'demo' || mode === 'e2e'
  const staging = mode === 'staging'
  const configPath = staging ? 'staging/stage.generated.json' : demo ? 'worker/local.jsonc' : 'worker/wrangler.jsonc'
  const out = demo || staging ? 'out/' + mode : 'dist'
  return {
    // The shared origin reserves /assets/ for the bound Comments service.
    build: {outDir: out, assetsDir: 'community-assets'},
    environments: {
      client: {
        build: {
          outDir: out + '/client',
          // Solid builds this entry first and exposes its hashed files to the Worker.
          manifest: true,
          rolldownOptions: {input: 'src/client.tsx'},
        },
      },
      ssr: {build: {outDir: out + '/server'}},
    },
    plugins: [
      solid({ssr: true}),
      mathFonts(),
      clientBundleCheck('community'),
      cloudflare({configPath, viteEnvironment: {name: 'ssr'}}),
    ],
  }
})
