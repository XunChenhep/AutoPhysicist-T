import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'
import { fileURLToPath } from 'node:url'

export default defineConfig([
  globalIgnores([
    '**/node_modules/**',
    '**/dist/**',
    '.venv/**',
    'venv/**',
    'app-data/**',
    'research-workspace/**',
    // Immutable release snapshots and run evidence are not a second source checkout.
    'output/**',
    'autophysicist-output/**',
    '.codex-tmp/**',
    '.runtime/**',
    '.tmp/**',
    '$preview/**',
    'exports/**',
    'evidence/**',
    'figures/**',
    'logs/**',
    'prepared/**',
    'records/**',
    'tmp/**',
    'tools/.tmp_*/**',
    // Historical, run-specific live-API replay fixtures. These retain the
    // exact paths, session ids, and accepted responses needed to reproduce
    // run 3/4; they are not portable product tooling. Keep the boundary
    // explicit so reusable helpers in tools/live-api remain linted.
    'tools/live-api/r3-*',
    'tools/live-api/auto-cr.js',
    'tools/live-api/auto-planner.js',
    'tools/live-api/auto-run3.js',
    'tools/live-api/auto-smoke.js',
    'tools/live-api/deliver-latex-remap.cjs',
    'tools/live-api/deliver-mapped.cjs',
    'tools/live-api/rebuild-idmap.cjs',
    '**/__pycache__/**',
  ]),
  { languageOptions: { parserOptions: { tsconfigRootDir: fileURLToPath(new URL('.', import.meta.url)) } } },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  {
    files: [
      'server/**/*.{js,mjs,cjs,ts,mts,cts}',
      'shared/**/*.{js,mjs,cjs,ts,mts,cts}',
      'tools/**/*.{js,mjs,cjs,ts,mts,cts}',
      '*.{js,mjs,cjs,ts,mts,cts}',
    ],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.node,
    },
  },
  {
    // A .cjs file declares CommonJS deliberately, so require() is the native
    // module form rather than a TypeScript import-style violation.
    files: ['tools/live-api/*.cjs'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
])
