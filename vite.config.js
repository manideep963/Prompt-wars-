import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv } from 'vite';
import { handleApiRequest } from './server/apiHandlers.js';

function reliefgridApiPlugin() {
  return {
    name: 'reliefgrid-api-proxy',
    configureServer(server) {
      const env = loadEnv(server.config.mode, process.cwd(), '');
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/')) {
          return next();
        }
        const handled = await handleApiRequest(req, res, { ...process.env, ...env });
        if (handled === false) {
          return next();
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), reliefgridApiPlugin()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.{js,jsx}'],
  },
});
