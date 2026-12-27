import vinext from 'vinext'
import {defineConfig} from 'vite'

const concurrency = process.env.SLUG_PRERENDER_CONCURRENCY ? Number(process.env.SLUG_PRERENDER_CONCURRENCY) : 1

export default defineConfig({
  define: {
    PACKAGE_VERSION: JSON.stringify('3.2.1'),
    SLUG_PREVIEW_PORT: JSON.stringify(Number(process.env.SLUG_PREVIEW_PORT || 5173)),
  },
  plugins: [vinext({prerender: {routes: '*', concurrency}})],
})
