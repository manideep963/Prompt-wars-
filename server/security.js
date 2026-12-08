import crypto from 'node:crypto';

const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
];

const SESSION_COOKIE_NAME = 'rg_operator_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

// Ephemeral fallback secret for local dev when SESSION_SECRET is not explicitly set
const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');

// Sliding-window in-memory rate limit buckets: key -> number[] (timestamps in ms)
const rateBuckets = new Map();

export function resetRateLimiterForTests() {
  rateBuckets.clear();
}

/**
 * Scrubs known API key / token / credential patterns from error messages & logs.
 */
export function redactSecrets(input, env = process.env) {
  let text = typeof input === 'string' ? input : String(input ?? '');
  if (!text) return '';

  const secretCandidates = [
    env?.GEMINI_API_KEY,
    env?.SESSION_SECRET,
    env?.OPERATOR_PASSCODE,
  ].filter((v) => typeof v === 'string' && v.trim().length >= 6);

  for (const secret of secretCandidates) {
    text = text.split(secret.trim()).join('[REDACTED]');
  }

  return text
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/AQ\.[0-9A-Za-z\-_]{16,}/g, '[REDACTED_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:key|apiKey|token)=)[^&\s]+/gi, '$1[REDACTED]');
}

export function getAllowedOrigins(env = process.env) {
  const configured = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const vercelOrigins = [
    env.VERCEL_URL ? `https://${env.VERCEL_URL}` : '',
    env.VERCEL_BRANCH_URL ? `https://${env.VERCEL_BRANCH_URL}` : '',
    env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '',
  ].filter(Boolean);
  return [...new Set([...DEFAULT_ALLOWED_ORIGINS, ...vercelOrigins, ...configured])];
}

export function applySecurityHeaders(req, res, env = process.env) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');

  const origin = req.headers?.origin;
  if (!origin) return { corsAllowed: true };

  const allowed = getAllowedOrigins(env);
  if (allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
    return { corsAllowed: true };
  }

  return { corsAllowed: false, origin };
}

export function getClientIdentifier(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || '127.0.0.1';
}

/**
 * Per-IP & endpoint sliding-window rate limiter.
 */
export function checkRateLimit(req, urlPath, env = process.env) {
  const now = Date.now();
  const windowMs = Math.max(
    5000,
    Number.parseInt(env.RATE_LIMIT_WINDOW_MS || '60000', 10) || 60000
  );

  let maxRequests = Number.parseInt(env.RATE_LIMIT_MAX_REQUESTS || '60', 10) || 60;
  let scope = 'api';
  if (urlPath === '/api/auth/login') {
    maxRequests = Number.parseInt(env.AUTH_RATE_LIMIT_MAX || '10', 10) || 10;
    scope = 'auth';
  } else if (urlPath === '/api/gemini') {
    maxRequests = Number.parseInt(env.GEMINI_RATE_LIMIT_MAX || '12', 10) || 12;
    scope = 'gemini';
  }

  const key = `${getClientIdentifier(req)}:${scope}`;
  const cutoff = now - windowMs;
  const recent = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);

  if (recent.length >= maxRequests) {
    const oldest = recent[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(key, recent);
    return { allowed: false, retryAfterSec, limit: maxRequests, remaining: 0 };
  }

  recent.push(now);
  rateBuckets.set(key, recent);
  return {
    allowed: true,
    retryAfterSec: 0,
    limit: maxRequests,
    remaining: Math.max(0, maxRequests - recent.length),
  };
}

function getSigningSecret(env = process.env) {
  if (env.SESSION_SECRET && env.SESSION_SECRET.trim()) {
    return env.SESSION_SECRET.trim();
  }
  if (env.VERCEL) {
    return crypto
      .createHmac('sha256', env.GEMINI_API_KEY || env.OPERATOR_PASSCODE || 'reliefgrid-demo-seed')
      .update(env.VERCEL_PROJECT_ID || 'reliefgrid-vercel')
      .digest('hex');
  }
  return EPHEMERAL_DEV_SECRET;
}

function signPayload(encodedPayload, secret) {
  return crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url');
}

export function createSessionToken(operator, env = process.env) {
  const payload = {
    username: operator.username,
    role: operator.role || 'COMMANDER',
    iat: Date.now(),
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(encoded, getSigningSecret(env));
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token, env = process.env) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;

  const expectedSig = signPayload(encoded, getSigningSecret(env));
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed?.username || !parsed?.exp || Date.now() > parsed.exp) {
      return null;
    }
    return { username: parsed.username, role: parsed.role || 'COMMANDER' };
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader = '') {
  const cookies = {};
  for (const part of String(cookieHeader || '').split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

export function getAuthenticatedOperator(req, env = process.env) {
  const cookies = parseCookies(req.headers?.cookie || '');
  const token = cookies[SESSION_COOKIE_NAME];
  return verifySessionToken(token, env);
}

export function buildSessionCookieHeader(token, maxAgeSec = Math.floor(SESSION_TTL_MS / 1000), isProd = false) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isProd) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearSessionCookieHeader() {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

export function verifyOperatorCredentials(username, passcode, env = process.env) {
  const expectedUser = (env.OPERATOR_USERNAME && env.OPERATOR_USERNAME.trim()) || 'commander';
  const expectedPass = (env.OPERATOR_PASSCODE && env.OPERATOR_PASSCODE.trim()) || 'relief-cmd-2026';

  const uA = Buffer.from(String(username || '').trim());
  const uB = Buffer.from(expectedUser);
  const pA = Buffer.from(String(passcode || ''));
  const pB = Buffer.from(expectedPass);

  const userOk = uA.length === uB.length && crypto.timingSafeEqual(uA, uB);
  const passOk = pA.length === pB.length && crypto.timingSafeEqual(pA, pB);

  return {
    ok: userOk && passOk,
    usingDefaultPasscode: !(env.OPERATOR_PASSCODE && env.OPERATOR_PASSCODE.trim()),
    operator: userOk && passOk ? { username: expectedUser, role: 'COMMANDER' } : null,
  };
}
