import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Kori',
  description: 'A thin, typed handler framework on Web standards',
  base: '/kori/',

  // Internationalization configuration
  locales: {
    en: {
      label: 'English',
      lang: 'en',
      title: 'Kori',
      description: 'A thin, typed handler framework on Web standards',
    },
    ja: {
      label: '日本語',
      lang: 'ja',
      title: 'Kori',
      description: 'Web標準の上の、型付きの薄いハンドラーフレームワーク',
    },
  },

  themeConfig: {
    logo: '/logo.svg',

    // Global sidebar configuration
    sidebar: {
      '/en/': [
        {
          text: 'Introduction',
          collapsed: false,
          items: [
            { text: 'What is Kori?', link: '/en/guide/what-is-kori' },
            { text: 'Getting Started', link: '/en/guide/getting-started' },
          ],
        },
        {
          text: 'Guide',
          collapsed: false,
          items: [
            { text: 'Values and Steps', link: '/en/guide/values-and-steps' },
            { text: 'Routing', link: '/en/guide/routing' },
            { text: 'Validation', link: '/en/guide/validation' },
            { text: 'Errors', link: '/en/guide/errors' },
            { text: 'Plugins', link: '/en/guide/plugins' },
            { text: 'OpenAPI', link: '/en/guide/openapi' },
            { text: 'Logging', link: '/en/guide/logging' },
            { text: 'HTTP', link: '/en/guide/http' },
            { text: 'Runtimes', link: '/en/guide/runtimes' },
          ],
        },
      ],
      '/ja/': [
        {
          text: '紹介',
          collapsed: false,
          items: [
            { text: 'Koriとは？', link: '/ja/guide/what-is-kori' },
            { text: 'はじめる', link: '/ja/guide/getting-started' },
          ],
        },
        {
          text: 'ガイド',
          collapsed: false,
          items: [
            { text: '値とステップ', link: '/ja/guide/values-and-steps' },
            { text: 'ルーティング', link: '/ja/guide/routing' },
            { text: 'バリデーション', link: '/ja/guide/validation' },
            { text: 'エラー', link: '/ja/guide/errors' },
            { text: 'プラグイン', link: '/ja/guide/plugins' },
            { text: 'OpenAPI', link: '/ja/guide/openapi' },
            { text: 'ログ', link: '/ja/guide/logging' },
            { text: 'HTTP', link: '/ja/guide/http' },
            { text: 'ランタイム', link: '/ja/guide/runtimes' },
          ],
        },
      ],
    },

    // Internationalization theme configuration
    locales: {
      en: {
        nav: [
          { text: 'Home', link: '/en/' },
          { text: 'Guide', link: '/en/guide/what-is-kori' },
        ],
      },
      ja: {
        nav: [
          { text: 'ホーム', link: '/ja/' },
          { text: 'ガイド', link: '/ja/guide/what-is-kori' },
        ],
      },
    },

    socialLinks: [{ icon: 'github', link: 'https://github.com/bufferings/kori' }],

    search: {
      provider: 'local',
    },

    editLink: {
      pattern: 'https://github.com/bufferings/kori/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },

    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © 2025 Kori',
    },
  },

  markdown: {
    theme: {
      light: 'github-light',
      dark: 'github-dark',
    },
    lineNumbers: true,
  },
});
