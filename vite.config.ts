import { execSync } from 'node:child_process'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** Short commit hash for the ABOUT window. Cloudflare builds also set WORKERS_CI_COMMIT_SHA. */
function commit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return process.env.WORKERS_CI_COMMIT_SHA?.slice(0, 7) ?? 'dev'
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // The manifest lets scripts/check-size.mjs tell first-load files from on-demand ones.
  build: { manifest: true },
  define: {
    __BUILD__: JSON.stringify({ commit: commit(), date: new Date().toISOString().slice(0, 10) }),
  },
})
