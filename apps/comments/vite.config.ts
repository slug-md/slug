import {resolve} from 'node:path'
import solid from '@solidjs/vite-plugin'
import {defineConfig} from 'vite'
import {mathFonts} from './mathFonts.ts'

const root = resolve(import.meta.dirname, 'app')

export default defineConfig({
  root,
  plugins: [solid(), mathFonts()],
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
    cssCodeSplit: false,
    rolldownOptions: {
      input: [resolve(root, 'index.html'), resolve(root, 'thread/index.html')],
      output: {
        codeSplitting: {
          groups: [
            // Keep the two entry points separate from the lazy diagram dependencies.
            {name: 'style', test: /\/app\/style\.css$/},
            {name: 'app', test: /\/app\/thread\/index\.html$/},
            {name: 'mermaid', test: /(?:\/src\/renderMermaid\.ts|\/@mermaid-js\/core\/dist\/theme\/specs\/dark\.js)$/},
            // Pack widely shared utilities together without preloading other diagram types.
            {name: 'common', test: /\/@mermaid-js\/(?:core|shared)\/dist\/(?!ascii)/, minShareCount: 16},
          ],
        },
      },
    },
  },
  define: {
    PACKAGE_VERSION: JSON.stringify('3.2.1'),
    SLUG_PREVIEW_PORT: JSON.stringify(Number(process.env.SLUG_PREVIEW_PORT || 5173)),
  },
})
