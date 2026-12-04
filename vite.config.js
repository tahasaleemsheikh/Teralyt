/**
 * vite.config.js: build settings for the site (Vite with React).
 *
 * Serves data/ during development and copies it into dist/ when building, and builds with
 * relative paths so the site works from any folder (GitHub Pages).
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Vite plugin for the map data in data/ (written by tools/make_data.py): served at /data/ by the
 * dev server, copied to dist/data/ by the build.
 */
function mapData() {
  const dir = path.resolve('data');
  /** Content type for a data file. */
  const type = f =>
    f.endsWith('.json') || f.endsWith('.geojson') ? 'application/json' : 'application/octet-stream';
  return {
    name: 'terralyt-map-data',
    /**
     * Development server: serve data/ at /data/ (never cached, so a regenerated file shows at
     * once).
     */
    configureServer(server) {
      server.middlewares.use('/data', (req, res, next) => {
        const f = path.join(dir, decodeURIComponent((req.url || '').split('?')[0]));
        if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return next();
        res.setHeader('Content-Type', type(f));
        res.setHeader('Cache-Control', 'no-cache');
        fs.createReadStream(f).pipe(res);
      });
    },
    /** After the build: copy data/ into dist/data/. */
    closeBundle() {
      if (fs.existsSync('dist')) fs.cpSync(dir, path.resolve('dist/data'), { recursive: true });
    }
  };
}

export default defineConfig({
  base: './', // the built site works from any folder (pages use hash routes: index.html#/map)
  plugins: [react(), mapData()],
  build: { chunkSizeWarningLimit: 1600, sourcemap: false },
  server: { port: 5173, open: false }
});
