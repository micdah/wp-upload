import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// `npm run dev` starts the server (PORT, default 3001; see dev/dev.env) and Vite side by side.
// The same environment reaches both, so Vite proxies to the server's port. WPU_VITE_PORT pins
// Vite's own port.
const apiTarget = `http://localhost:${process.env.PORT || '3001'}`
const vitePort = Number(process.env.WPU_VITE_PORT) || undefined

export default defineConfig({
  // Relative asset URLs so the built app works at `/` and under any sub-path
  // behind a prefix-stripping reverse proxy.
  base: './',
  plugins: [react()],
  server: {
    host: true,
    port: vitePort,
    // A pinned port must not drift to another one.
    strictPort: vitePort !== undefined,
    proxy: {
      '/api': apiTarget,
      // Login/logout live at the app root, not under /api - see
      // server/src/lib/session.ts for why.
      '/session': apiTarget,
    },
  },
})
