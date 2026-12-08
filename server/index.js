import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApiRequest } from './apiHandlers.js';

try {
  process.loadEnvFile?.();
} catch {
  // .env is optional in production environments using injected env vars
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');
const port = Number.parseInt(process.env.PORT || '4173', 10);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath.startsWith('/api/')) {
    const handled = await handleApiRequest(req, res, process.env);
    if (handled !== false) return;
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'API endpoint not found' }));
    return;
  }

  const requestedPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const resolvedPath = path.resolve(distDir, requestedPath);

  if (resolvedPath !== distDir && !resolvedPath.startsWith(distDir + path.sep)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  const targetFile = fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()
    ? resolvedPath
    : path.join(distDir, 'index.html');

  if (!fs.existsSync(targetFile)) {
    res.statusCode = 404;
    res.end('Production build not found. Run "npm run build" first.');
    return;
  }

  const ext = path.extname(targetFile);
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  fs.createReadStream(targetFile).pipe(res);
});

server.listen(port, () => {
  console.log(`RELIEFGRID AI server listening on http://localhost:${port}`);
});
