import { defineConfig } from 'i18next-cli';

export default defineConfig({
  locales: ['de', 'en'],
  extract: {
    input: ['components/**/*.{ts,tsx}', 'pages/**/*.{ts,tsx}', 'lib/**/*.{ts,tsx}'],
    ignore: ['**/__tests__/**', 'components/guest-menu/shell/**'],
    output: 'locales/{{language}}/{{namespace}}.json',
    defaultNS: 'common',
    defaultValue: (key) => key,
    removeUnusedKeys: false,
    sort: false,
  },
});
