import js from '@eslint/js'
import {defineConfig, globalIgnores} from 'eslint/config'
import prettier from 'eslint-config-prettier/flat'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig([
  globalIgnores([
    '**/node_modules/**',
    '**/dist/**',
    '**/.wrangler/**',
    '**/out/**',
    '**/build/**',
    '**/.slug-build/**',
    '**/coverage/**',
  ]),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  jsxA11y.flatConfigs.recommended,
  {
    name: 'workspace/solid',
    languageOptions: {globals: {...globals.browser, ...globals.node}},
    settings: {'jsx-a11y': {attributes: {for: ['for', 'htmlFor']}}},
  },
  prettier,
])
