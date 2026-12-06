import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'fs';
import path from 'path';
import { defineConfig, Plugin } from 'vite';

function apiDevMiddleware(): Plugin {
  return {
    name: 'api-dev-middleware',
    configureServer(server) {
      // With DUOSYNC_API_PROXY set, /api is proxied to a separately running API (e.g. scripts/dev-local.ts).
      if (process.env.DUOSYNC_API_PROXY) return;
      server.middlewares.use(async (req, res, next) => {
        if (req.url && req.url.startsWith('/api')) {
          try {
            const mod = await server.ssrLoadModule('./api/index.ts');
            const app = mod.app || mod.default;
            return app(req, res, next);
          } catch (err) {
            console.error('API dev server execution error:', err);
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
            return;
          }
        }
        next();
      });
    },
  };
}

const { version } = JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8'));

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), apiDevMiddleware()],
    // package.json is the single source of the version shown in Account & Settings.
    define: { __APP_VERSION__: JSON.stringify(version) },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/node_modules/react/') || id.includes('/node_modules/react-dom/') || id.includes('\\node_modules\\react\\') || id.includes('\\node_modules\\react-dom\\')) {
              return 'vendor-react';
            }
            if (id.includes('/node_modules/motion/') || id.includes('\\node_modules\\motion\\')) {
              return 'vendor-motion';
            }
            if (id.includes('/node_modules/lucide-react/') || id.includes('\\node_modules\\lucide-react\\')) {
              return 'vendor-icons';
            }
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      proxy: process.env.DUOSYNC_API_PROXY ? { '/api': process.env.DUOSYNC_API_PROXY } : undefined,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
