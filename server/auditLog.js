import { redactSecrets } from './security.js';

const MAX_AUDIT_EVENTS = 500;
const auditEvents = [];

const FORBIDDEN_DETAIL_KEYS = new Set([
  'password',
  'passcode',
  'secret',
  'token',
  'cookie',
  'apikey',
  'gemini_api_key',
  'authorization',
]);

function sanitizeDetails(details = {}, env = process.env) {
  if (!details || typeof details !== 'object') return {};
  const clean = {};
  for (const [key, val] of Object.entries(details)) {
    if (FORBIDDEN_DETAIL_KEYS.has(key.toLowerCase())) continue;
    if (typeof val === 'string') {
      clean[key] = redactSecrets(val, env);
    } else if (typeof val === 'number' || typeof val === 'boolean' || val === null) {
      clean[key] = val;
    } else if (Array.isArray(val)) {
      clean[key] = val.slice(0, 20).map((item) =>
        typeof item === 'string' ? redactSecrets(item, env) : item
      );
    }
  }
  return clean;
}

export function recordAuditEvent(
  {
    eventType,
    actor = 'SYSTEM',
    outcome = 'SUCCESS',
    targetId = null,
    summary = '',
    details = {},
  },
  env = process.env
) {
  const entry = {
    id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    eventType: String(eventType || 'SYSTEM_EVENT'),
    actor: redactSecrets(String(actor || 'SYSTEM'), env),
    outcome: String(outcome || 'SUCCESS'),
    targetId: targetId ? String(targetId) : null,
    summary: redactSecrets(String(summary || ''), env),
    details: sanitizeDetails(details, env),
  };

  auditEvents.unshift(entry);
  if (auditEvents.length > MAX_AUDIT_EVENTS) {
    auditEvents.length = MAX_AUDIT_EVENTS;
  }
  return entry;
}

export function getAuditEvents(limit = 100) {
  const bounded = Math.min(MAX_AUDIT_EVENTS, Math.max(1, Number(limit) || 100));
  return auditEvents.slice(0, bounded);
}

export function resetAuditLogForTests() {
  auditEvents.length = 0;
}
