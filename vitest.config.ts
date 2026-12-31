import solid from '@solidjs/vite-plugin'
import {configDefaults, defineConfig} from 'vitest/config'

const exclude = [...configDefaults.exclude, '**/dist/**', '**/.slug-build/**', '**/.wrangler/**', '**/e2e/**']
const components = '**/*.{test,spec}.tsx'

export default defineConfig({
  test: {
    projects: [
      {test: {name: 'node', environment: 'node', exclude: [...exclude, components]}},
      {
        plugins: [solid()],
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: [components],
          exclude,
          setupFiles: ['./scripts/solid-test.ts'],
          restoreMocks: true,
          unstubGlobals: true,
        },
      },
    ],
  },
})
