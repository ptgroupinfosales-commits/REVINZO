import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Vite only builds the website into dist/. Wrangler serves it together with the API, as in production.
export default defineConfig({
  plugins: [react()],
  // The CSP allows no data: URLs for fonts, so nothing may be inlined.
  build: { assetsInlineLimit: 0 },
})
