import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// GitHub Pages serves the site from https://hide-in-minion.github.io/proper-water/
/** Short commit of this build (GitHub Actions sets GITHUB_SHA; locally ask git). */
function commit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7)
  try {
    // From this folder, so it works however the build or dev server was started.
    const cwd = fileURLToPath(new URL('.', import.meta.url))
    return execSync('git rev-parse --short HEAD', { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return 'dev'
  }
}

export default defineConfig({
  base: '/proper-water/',
  define: { __APP_VERSION__: JSON.stringify(`${commit()}, ${new Date().toISOString().slice(0, 10)}`) },
  plugins: [react()],
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
