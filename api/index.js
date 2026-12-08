import { handleApiRequest } from '../server/apiHandlers.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  const parsed = new URL(req.url || '/', 'http://localhost');
  const rgPath = parsed.searchParams.get('__rgPath');
  if (rgPath !== null) {
    parsed.searchParams.delete('__rgPath');
    const restQs = parsed.searchParams.toString();
    req.url = `/api/${rgPath.replace(/^\/+/, '')}${restQs ? `?${restQs}` : ''}`;
  }

  const handled = await handleApiRequest(req, res, process.env);
  if (handled === false) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'API endpoint not found' }));
  }
}
