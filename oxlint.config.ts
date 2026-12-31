import solid from 'eslint-plugin-solid/configs/v2'
import {defineConfig} from 'oxlint'

export default defineConfig({
  plugins: ['typescript', 'jsx-a11y'],
  jsPlugins: ['eslint-plugin-solid'],
  categories: {correctness: 'error'},
  settings: {...solid.settings, 'jsx-a11y': {attributes: {for: ['for', 'htmlFor']}}},
  rules: {
    // A live status or named group doesn't necessarily describe an output or fieldset.
    'jsx-a11y/prefer-tag-over-role': 'off',
    // Retain the recommended JS and TypeScript checks outside Oxlint's correctness category.
    'no-array-constructor': 'error',
    'no-case-declarations': 'error',
    'no-empty': 'error',
    'no-fallthrough': 'error',
    'no-prototype-builtins': 'error',
    'no-regex-spaces': 'error',
    'no-useless-assignment': 'error',
    'no-var': 'error',
    'prefer-const': 'error',
    'prefer-rest-params': 'error',
    'prefer-spread': 'error',
    'preserve-caught-error': 'error',
    'typescript/ban-ts-comment': 'error',
    'typescript/no-empty-object-type': 'error',
    'typescript/no-explicit-any': 'error',
    'typescript/no-namespace': 'error',
    'typescript/no-require-imports': 'error',
    'typescript/no-unnecessary-type-constraint': 'error',
    'typescript/no-unsafe-function-type': 'error',
  },
  overrides: [
    {
      files: ['**/*.{js,mjs,cjs}'],
      env: {browser: true, node: true},
      rules: {'no-undef': 'error', 'no-redeclare': 'error'},
    },
    {files: ['apps/**/*.{ts,tsx}'], rules: solid.rules},
  ],
})
