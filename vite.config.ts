import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    react(),
    // REVINZO_STATE_DIR lets the end-to-end tests use their own throwaway database.
    cloudflare({
      persistState: process.env.REVINZO_STATE_DIR ? { path: process.env.REVINZO_STATE_DIR } : true,
    }),
  ],
  server: { port: 5173 },
  preview: { port: 4173 },
})
