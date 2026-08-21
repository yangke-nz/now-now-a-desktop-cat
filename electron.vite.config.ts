import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: resolve(__dirname, 'src/main/index.ts') } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: resolve(__dirname, 'src/preload/index.ts') } }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    // Generated art lives in assets/ at the project root (see scripts/).
    // Vite serves publicDir at '/', so the renderer loads './cat.json' and the
    // layer PNGs in both dev and build without any path juggling.
    publicDir: resolve(__dirname, 'assets'),
    build: { rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') } }
  }
})
