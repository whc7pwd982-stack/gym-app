import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'node:child_process'

// 앱 버전 표시용: 빌드한 시각(한국 시간) + 커밋 앞 7자리
const kst = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date())
const part = (t: string) => kst.find((p) => p.type === t)?.value ?? ''
let sha = (process.env.GITHUB_SHA ?? '').slice(0, 7)
if (!sha) { try { sha = execSync('git rev-parse --short=7 HEAD').toString().trim() } catch { sha = 'dev' } }
const BUILD = `${part('year')}.${part('month')}.${part('day')} ${part('hour')}:${part('minute')} · ${sha}`

// GitHub Pages는 https://<user>.github.io/gym-app/ 아래에서 서비스되므로 빌드 때만 경로를 붙인다
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/gym-app/' : '/',
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [
    react(),
    // 앱이 '지금 서버에 올라간 버전'을 알 수 있게 (src/lib/appUpdate.ts)
    { name: 'version-json', generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD }) }) } },
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'icon-v3.svg', 'apple-touch-icon-v3.png'],
      manifest: {
        name: 'nextrep',
        short_name: 'nextrep',
        description: 'nextrep — 기록하면 다음 무게를 알려주는 운동 기록 앱',
        lang: 'ko',
        display: 'standalone',
        start_url: './',
        scope: './',
        theme_color: '#14172e',
        background_color: '#14172e',
        icons: [
          { src: 'icon-v3-64.png', sizes: '64x64', type: 'image/png' },
          { src: 'icon-v3-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-v3-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-v3-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      // version.json은 저장해 두면 안 됨(늘 서버 것을 봐야 함)
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,ico,json}'], globIgnores: ['**/node_modules/**/*', 'version.json'] },
    }),
  ],
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
}))
