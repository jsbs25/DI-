import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';
import {gzipSync} from 'node:zlib';


// Round2 P1：首屏 JS 预算报警（只警告，不让构建失败）。首屏 = index 入口 + vendor-react + vendor-icons。
const bundleBudgetWarn = () => ({
  name: 'one-bundle-budget-warn',
  apply: 'build' as const,
  generateBundle(_options: unknown, bundle: Record<string, { type: string; fileName: string; code?: string }>) {
    try {
      const firstScreen = Object.values(bundle).filter(
        (c) => c.type === 'chunk' && /(^|\/)(index|vendor-react|vendor-icons)-[^/]+\.js$/.test(c.fileName),
      );
      const totalGzip = firstScreen.reduce((sum, c) => sum + (c.code ? gzipSync(c.code).length : 0), 0);
      const BUDGET = 200 * 1024;
      const kb = (totalGzip / 1024).toFixed(1);
      if (totalGzip > BUDGET) {
        console.warn(`[one-bundle-budget] 警告：首屏 JS gzip 约 ${kb} kB，超过预算 200 kB（${firstScreen.map((c) => c.fileName).join(', ')}）。请考虑继续拆分懒加载。`);
      } else {
        console.log(`[one-bundle-budget] 首屏 JS gzip 约 ${kb} kB，在预算 200 kB 内。`);
      }
    } catch {
      // 预算统计失败不影响构建
    }
  },
});

export default defineConfig(() => {
  const isAndroidBuild = process.env.CAPACITOR_PLATFORM === 'android' || process.env.VITE_PLATFORM === 'android';
  return {
    // VITE_BASE: '/' for local/same-origin/Capacitor, '/DI-/' for GitHub Pages project site
    base: process.env.VITE_BASE || '/',
    plugins: [
      react(),
      bundleBudgetWarn(),
      tailwindcss(),
      ...(!isAndroidBuild
        ? [
            VitePWA({
              registerType: 'prompt', // Round2 P1：新版就绪出提示条，用户点刷新才更新（main.tsx onNeedRefresh 派发事件）
              includeAssets: [
                'favicon.ico',
                'favicon.svg',
                'apple-touch-icon.png',
                'earth-one-icon.png',
                'earth-one-symbol.png',
                // earth-one-cover.jpg（525KB 分享封面）不再进预缓存：只作 og 图，
                // 需要时走下方图片运行时缓存，首装不再白下半兆。
              ],
              manifest: {
                id: '/',
                name: 'ONE 独一',
                short_name: 'ONE 独一',
                description:
                  '独一·燃灯同学学习庭院：AI 伙伴、语言中心、图书馆、音乐与通讯中心，陪你读书学语言。',
                lang: 'zh-CN',
                dir: 'ltr',
                orientation: 'any',
                theme_color: '#F1F2F3',
                background_color: '#F1F2F3',
                display: 'standalone',
                display_override: ['standalone', 'minimal-ui'],
                start_url: '/',
                scope: '/',
                prefer_related_applications: false,
                categories: ['social', 'communication', 'music', 'education'],
                // 从其他 App 分享链接/文字到 EARTH ONE，直接交给 AI 处理
                share_target: {
                  action: '/',
                  method: 'GET',
                  params: { title: 'share_title', text: 'share_text', url: 'share_url' },
                },
                shortcuts: [
                  {
                    name: '信息聊天',
                    short_name: '信息',
                    description: '直接打开独立聊天信息界面',
                    url: '/?module=chat',
                    icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
                  },
                  {
                    name: '音乐空间',
                    short_name: '音乐',
                    description: '打开独立音乐播放器',
                    url: '/?module=venus',
                    icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
                  },
                  {
                    name: '语言学习',
                    short_name: '语言',
                    description: '打开语言学习中心',
                    url: '/?module=arabic-learning',
                    icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
                  },
                ],
                icons: [
                  {
                    src: '/pwa-192x192.png',
                    sizes: '192x192',
                    type: 'image/png',
                    purpose: 'any',
                  },
                  {
                    src: '/pwa-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'any',
                  },
                  {
                    src: '/pwa-maskable-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'maskable',
                  },
                ],
              },
              workbox: {
                importScripts: ['/sw-push.js'],
                cleanupOutdatedCaches: true,
                skipWaiting: true,
                clientsClaim: true,
                // 预缓存瘦身（2026-11-27）：伙伴图/书图/品牌图不再进预缓存（此前 39MB），
                // 只预缓存应用外壳（JS/CSS/HTML/图标），图片走运行时 CacheFirst 按需缓存。
                // 前端性能深查（2026-11-29）：此前 glob 全量匹配把全部懒加载工作区 +
                // three/pdfjs/epub/livekit + woff/woff2 双份字体都塞进预缓存（实测
                // 70 条 7.5MB，首装后台白下）。改为白名单只预缓存外壳：主包/样式/
                // 图标运行时/woff2 字体/安装图标；其余带哈希的 JS/CSS/字体走运行时
                // 缓存，首次访问后离线照常可用，未访问过的模块不预下。
                maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
                globPatterns: [
                  'index.html',
                  'manifest.webmanifest',
                  'registerSW.js',
                  'sw-push.js',
                  'assets/index-*.js',
                  'assets/index-*.css',
                  'assets/vendor-icons-*.js',
                  'assets/rolldown-runtime-*.js',
                  'assets/*.woff2',
                  '*.png',
                  '*.ico',
                  '*.svg',
                ],
                globIgnores: ['companions/**', 'brand-identity/**'],
                navigateFallbackDenylist: [/^\/api\//, /^\/ws/, /^\/pdfjs-assets\//],
                runtimeCaching: [
                  {
                    urlPattern: /\/assets\/[^/]+\.(?:js|css)$/i,
                    handler: 'StaleWhileRevalidate',
                    options: {
                      // v2：清掉旧缓存里可能被 HTML 回退污染的分块（2026-12-01 AI 中心打不开）
                      cacheName: 'one-assets-v3',
                      expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 },
                      cacheableResponse: { statuses: [0, 200] },
                    },
                  },
                  {
                    urlPattern: /\/assets\/[^/]+\.woff2?$/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'one-fonts',
                      expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 365 },
                      cacheableResponse: { statuses: [0, 200] },
                    },
                  },
                  {
                    urlPattern: /\.(?:png|jpg|jpeg|svg|webp)$/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'one-fonts',
                      expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 365 },
                      cacheableResponse: { statuses: [0, 200] },
                    },
                  },
                  {
                    // Round2 P1：账号/钥匙码等接口绝不缓存（显式 NetworkOnly，不依赖默认行为）
                    urlPattern: /\/api\//i,
                    handler: 'NetworkOnly',
                  },
                  {
                    // Round2 P1：图片改 StaleWhileRevalidate——先出缓存图保速度，后台拉新图，
                    // 避免 CacheFirst 30 天内换图不生效（书封/伙伴图会更新）。
                    urlPattern: /\.(?:png|jpg|jpeg|svg|webp)$/i,
                    handler: 'StaleWhileRevalidate',
                    options: {
                      cacheName: 'one-images',
                      expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30 },
                      cacheableResponse: { statuses: [0, 200] },
                    },
                  },
                ],
              },
              devOptions: {
                enabled: false,
              },
            }),
          ]
        : []),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'lucide-react',
        'motion/react',
        'pdfjs-dist/legacy/build/pdf.mjs',
        'epubjs',
        'livekit-client',
        'cmdk',
        'vaul',
      ],
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) return 'vendor-react';
            if (id.includes('node_modules/three/')) return 'vendor-three';
            if (id.includes('node_modules/livekit-client/')) return 'vendor-livekit';
            if (id.includes('node_modules/pdfjs-dist/')) return 'vendor-pdfjs';
            if (id.includes('node_modules/epubjs/')) return 'vendor-epub';
            if (id.includes('node_modules/motion/') || id.includes('node_modules/motion-dom/') || id.includes('node_modules/motion-utils/') || id.includes('node_modules/framer-motion/')) return 'vendor-motion';
            if (id.includes('node_modules/lucide-react/')) return 'vendor-icons';
          },
        },
      },
    },
    server: {
      // Allow production domain (燃灯同学.com) and AI Studio preview hosts without disabling host checks.
      allowedHosts: ['xn--dqry4os3s3gb.com', '.xn--dqry4os3s3gb.com', '.run.app', 'localhost', '127.0.0.1'],
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      ws: process.env.DISABLE_HMR === 'true' ? false : undefined,
      forwardConsole: false,
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
