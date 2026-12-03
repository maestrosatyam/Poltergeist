import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      '@poltergeist/schema': fileURLToPath(new URL('../../packages/schema/src/index.ts', import.meta.url)),
      '@poltergeist/reducer': fileURLToPath(new URL('../../packages/reducer/src/index.ts', import.meta.url)),
    }
  },
  build: {
    target: 'es2020',
    outDir: 'dist',
  },
  server: {
    port: 5173,
  },
})
