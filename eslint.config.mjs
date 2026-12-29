import js from '@eslint/js'
import nextPlugin from '@next/eslint-plugin-next'
import {defineConfig, globalIgnores} from 'eslint/config'
import prettier from 'eslint-config-prettier/flat'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import primerReact from 'eslint-plugin-primer-react'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig([
  globalIgnores([
    '**/node_modules/**',
    '**/.next/**',
    '**/dist/**',
    '**/.wrangler/**',
    '**/out/**',
    '**/build/**',
    '**/.slug-build/**',
    '**/coverage/**',
    '**/next-env.d.ts',
  ]),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {...reactHooks.configs.flat.recommended, ignores: ['apps/comments/**', 'apps/blog/solid/**']},
  jsxA11y.flatConfigs.recommended,
  {...nextPlugin.configs['core-web-vitals'], ignores: ['apps/comments/**', 'apps/blog/solid/**']},
  {
    files: ['apps/community/src/**/*.tsx'],
    rules: {
      // Community uses document navigation and server-rendered pages.
      '@next/next/no-html-link-for-pages': 'off',
      // Community serves inline illustrations and GitHub avatars without an image optimizer.
      '@next/next/no-img-element': 'off',
    },
  },
  {
    name: 'workspace/env-and-next',
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    settings: {
      next: {
        rootDir: 'apps/blog',
      },
    },
  },
  {
    name: 'primer-react/recommended',
    ignores: ['apps/comments/**', 'apps/blog/solid/**'],
    files: ['**/*.{js,jsx,mjs,ts,tsx}'],
    plugins: {
      'primer-react': primerReact,
    },
    settings: {
      ...primerReact.configs.recommended.settings,
    },
    rules: {
      ...primerReact.configs.recommended.rules,
    },
  },
  prettier,
])
