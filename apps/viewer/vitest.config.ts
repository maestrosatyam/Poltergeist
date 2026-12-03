import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  test: {
    globals: true,
    environment: 'jsdom',
  },
  resolve: {
    alias: {
      '@poltergeist/schema': fileURLToPath(new URL('../../packages/schema/src/index.ts', import.meta.url)),
      '@poltergeist/reducer': fileURLToPath(new URL('../../packages/reducer/src/index.ts', import.meta.url)),
    }
  },
})
