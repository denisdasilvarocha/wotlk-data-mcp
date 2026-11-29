import { defineConfig } from 'vite-plus'

export default defineConfig({
  staged: {
    '*': 'vp check --fix'
  },
  pack: {
    entry: ['src/index.ts'],
    format: 'esm',
    onSuccess: 'node scripts/restore-catalog.mjs',
    outExtensions: () => ({ js: '.mjs' }),
    dts: false,
    exports: false
  },
  lint: {
    categories: {
      correctness: 'error',
      perf: 'error',
      suspicious: 'error'
    },
    ignorePatterns: ['dist/**'],
    jsPlugins: ['vite-plus/oxlint-plugin'],
    options: {
      typeAware: true,
      typeCheck: true
    },
    plugins: [
      'eslint',
      'import',
      'jsdoc',
      'node',
      'oxc',
      'promise',
      'typescript',
      'unicorn',
      'vitest'
    ],
    rules: {
      'prefer-const': 'error',
      curly: 'error',
      'func-style': ['error', 'declaration'],
      'prefer-destructuring': ['error', { array: true, object: true }],
      'prefer-object-spread': 'error',
      'prefer-template': 'error',
      'typescript/array-type': ['error', { default: 'array' }],
      'typescript/consistent-type-assertions': [
        'error',
        {
          arrayLiteralTypeAssertions: 'never',
          assertionStyle: 'never',
          objectLiteralTypeAssertions: 'never'
        }
      ],
      'typescript/explicit-function-return-type': 'error',
      'typescript/no-non-null-assertion': 'error',
      'typescript/prefer-nullish-coalescing': 'error',
      'typescript/prefer-optional-chain': 'error',
      'vite-plus/prefer-vite-plus-imports': 'error'
    }
  },
  fmt: {
    ignorePatterns: ['dist/**'],
    printWidth: 100,
    proseWrap: 'never',
    semi: false,
    singleAttributePerLine: true,
    singleQuote: true,
    sortImports: {
      groups: ['value-import', 'type-import'],
      newlinesBetween: true
    },
    sortPackageJson: { sortScripts: true },
    tabWidth: 2,
    trailingComma: 'none',
    useTabs: false
  }
})
