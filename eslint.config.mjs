// ESLint (npm run lint): the main process, the shared code and the tests are
// CommonJS for Node; the page is React in the browser; scripts/*.mjs are
// modules for Node. Only rules that find mistakes: the look of the code is
// Prettier's (.prettierrc).
import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

const unused = ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_' }];

export default [
  { ignores: ['dist/**', 'release/**', 'node_modules/**', 'build/**', 'fixtures/**', 'src/renderer/lib/i18n-en.js', 'src/renderer/components/icons-bold.js', 'src/renderer/lib/icon-symbols.js', 'src/renderer/lib/mc-symbols.js'] },
  js.configs.recommended,
  // (texts are cleaned of control characters on purpose)
  { rules: { 'no-control-regex': 'off' } },
  {
    files: ['src/main/**/*.js', 'src/cli/**/*.js', 'src/shared/**/*.js', 'tests/**/*.js', 'scripts/**/*.js', 'scripts/**/*.cjs'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'commonjs', globals: { ...globals.node, __APP_VERSION__: 'readonly', __BUILD_COMMIT__: 'readonly' } },
    rules: { 'no-unused-vars': unused, 'no-empty': ['error', { allowEmptyCatch: true }] },
  },
  {
    // (the e2e scripts run some of their code in the page: browser names too)
    files: ['scripts/**/*.mjs', 'eslint.config.mjs'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node, ...globals.browser } },
    rules: { 'no-unused-vars': unused, 'no-empty': ['error', { allowEmptyCatch: true }] },
  },
  {
    files: ['src/renderer/**/*.{js,jsx}'],
    plugins: { react, 'react-hooks': reactHooks },
    settings: { react: { version: '18' } },
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } }, globals: { ...globals.browser } },
    rules: {
      'no-unused-vars': unused,
      'no-empty': ['error', { allowEmptyCatch: true }],
      'react/jsx-uses-vars': 'error',
      'react/jsx-uses-react': 'error',
      'react/jsx-key': 'error',
      'react/jsx-no-undef': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
];
