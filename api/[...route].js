import { handleApiRequest } from '../server/apiHandlers.js';

// Disable Vercel's pre-parser so server/apiHandlers.js reads & validates raw streams identically to Node/Vite.
export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  const handled = await handleApiRequest(req, res, process.env);
  if (handled === false) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'API endpoint not found' }));
  }
}
