// @ts-check
// Minimal working lint gate (Savers S0). The previous config was fully commented out, so
// `npm run lint` ignored every file. The stricter type-checked + prettier config it contained
// reports ~5,500 problems in existing code (mostly formatting) and is left for a separate change.
import eslint from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Savers code is held to the full rules from day one. */
const SAVERS_FILES = [
  'src/modules/savers/**/*.ts',
  'src/modules/marketplace-core/**/*.ts',
  'src/modules/payments/**/*.ts',
  'src/modules/internal-api/**/*.ts',
  'src/modules/outbox/**/*.ts',
  'test/savers/**/*.ts',
  'test/harness/**/*.ts',
  'test/utils/**/*.ts',
  'test/setup-env.ts',
];

export default tseslint.config(
  {
    ignores: ['eslint.config.mjs', 'dist/**', 'node_modules/**'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // ESLint 9 deletes "unused" disable comments under --fix; keep existing files untouched.
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
      sourceType: 'commonjs',
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      // Existing code has a few of these; warn so the gate passes, errors for Savers below.
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-require-imports': 'warn',
    },
  },
  {
    files: SAVERS_FILES,
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-require-imports': 'error',
    },
  },
);
