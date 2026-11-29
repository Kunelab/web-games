import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig, type Plugin } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));
const EDITS_LIMIT = 64e6;

/**
 * The terrain editor's save, in development only: PUT /__city/edits/<area> writes
 * public/terrain-edits/<area>.json. Only from this machine (the dev server also listens on the
 * network), only that one file per area, and only a body that reads as an edits file.
 */
function terrainEdits(): Plugin {
  return {
    name: 'city-terrain-edits',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__city/edits/', (req, res) => {
        const area = (req.url ?? '').replace(/^\//, '');
        const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
        if (req.method !== 'PUT' || !local || !/^[a-z0-9-]+$/.test(area)) {
          res.statusCode = req.method !== 'PUT' ? 405 : 403;
          res.end();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        req.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > EDITS_LIMIT) req.destroy();
          else chunks.push(chunk);
        });
        req.on('end', async () => {
          try {
            const file = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { version?: number; area?: string; tiles?: unknown };
            if (file.version !== 2 || file.area !== area || !Array.isArray(file.tiles)) throw new Error('not an edits file');
            const target = path.join(root, 'public/terrain-edits', `${area}.json`);
            await mkdir(path.dirname(target), { recursive: true });
            await writeFile(target, JSON.stringify(file));
            res.end('saved');
          } catch (error) {
            res.statusCode = 400;
            res.end(String(error));
          }
        });
      });
    }
  };
}

export default defineConfig({
  plugins: [terrainEdits()],
  build: {
    sourcemap: true,
    outDir: 'dist',
    target: 'es2022'
  },
  server: {
    host: true,
    port: 5180,
    // A save rewrites the edits file under public/: no reload for that.
    watch: { ignored: ['**/public/terrain-edits/**'] }
  }
});
