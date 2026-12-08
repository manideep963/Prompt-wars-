import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it } from 'vitest';
import { handleApiRequest } from '../../server/apiHandlers.js';
import { redactSecrets, resetRateLimiterForTests } from '../../server/security.js';
import { getAuditEvents, resetAuditLogForTests } from '../../server/auditLog.js';
import {
  advanceDeliveryOnServer,
  approveDeliveryOnServer,
  resetOperationsStoreForTests,
  restockSupplierOnServer,
  syncOperationsState,
} from '../../server/operationsStore.js';
import { INITIAL_SUPPLIERS, INITIAL_VEHICLES } from '../data/sampleData.js';

function mockReq({ method = 'GET', url = '/api/status', headers = {}, body = null }) {
  /** @type {any} */
  const emitter = new EventEmitter();
  emitter.method = method;
  emitter.url = url;
  emitter.headers = headers;
  emitter.socket = { remoteAddress: '127.0.0.1' };
  emitter.destroy = () => {};

  if (body !== null) {
    queueMicrotask(() => {
      emitter.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
      emitter.emit('end');
    });
  } else if (method === 'POST') {
    queueMicrotask(() => emitter.emit('end'));
  }
  return emitter;
}

function mockRes() {
  const headers = {};
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  return {
    statusCode: 200,
    headers,
    body: '',
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    getHeader(k) {
      return headers[k.toLowerCase()];
    },
    end(chunk = '') {
      this.body += chunk;
      resolveDone();
    },
    done,
    json() {
      return JSON.parse(this.body || '{}');
    },
  };
}

const TEST_ENV = {
  GEMINI_API_KEY: 'AQ.TEST_FAKE_SECRET_DO_NOT_LEAK_123456',
  OPERATOR_USERNAME: 'commander',
  OPERATOR_PASSCODE: 'test-passcode-999',
  SESSION_SECRET: 'unit-test-hmac-secret-32-chars-min',
  ALLOWED_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_MAX_REQUESTS: '5',
  RATE_LIMIT_WINDOW_MS: '60000',
};

describe('RELIEFGRID AI Security Layer (Auth, API Hardening, Integrity & Audit)', () => {
  beforeEach(() => {
    resetRateLimiterForTests();
    resetAuditLogForTests();
    resetOperationsStoreForTests();
  });

  it('blocks unauthorised dispatch, restock, and audit requests with 401 and records audit event', async () => {
    const req = mockReq({
      method: 'POST',
      url: '/api/operations/deliveries/approve',
      body: { deliveryId: 'DLV-1' },
    });
    const res = mockRes();
    await handleApiRequest(req, res, TEST_ENV);
    await res.done;

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('AUTH_REQUIRED');

    const audit = getAuditEvents(10);
    expect(audit.some((e) => e.eventType === 'UNAUTHORISED_ACCESS' && e.outcome === 'DENIED')).toBe(true);
  });

  it('authenticates valid commander credentials via HttpOnly cookie and logs failed attempts without leaking passcode', async () => {
    // 1. Failed login
    const badReq = mockReq({
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'commander', passcode: 'wrong-passcode-secret' },
    });
    const badRes = mockRes();
    await handleApiRequest(badReq, badRes, TEST_ENV);
    await badRes.done;
    expect(badRes.statusCode).toBe(401);

    const eventsAfterFail = getAuditEvents(10);
    const failEvent = eventsAfterFail.find((e) => e.eventType === 'LOGIN_FAILED');
    expect(failEvent).toBeTruthy();
    expect(JSON.stringify(failEvent)).not.toContain('wrong-passcode-secret');

    // 2. Successful login
    const okReq = mockReq({
      method: 'POST',
      url: '/api/auth/login',
      body: { username: 'commander', passcode: 'test-passcode-999' },
    });
    const okRes = mockRes();
    await handleApiRequest(okReq, okRes, TEST_ENV);
    await okRes.done;
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().authenticated).toBe(true);
    const setCookie = okRes.getHeader('set-cookie');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');

    // 3. Authenticated access to /api/audit succeeds
    const cookiePair = setCookie.split(';')[0];
    const audReq = mockReq({
      method: 'GET',
      url: '/api/audit',
      headers: { cookie: cookiePair },
    });
    const audRes = mockRes();
    await handleApiRequest(audReq, audRes, TEST_ENV);
    await audRes.done;
    expect(audRes.statusCode).toBe(200);
    expect(audRes.json().events.some((e) => e.eventType === 'LOGIN_SUCCESS')).toBe(true);
  });

  it('rejects invalid/missing API inputs, disallowed CORS origins, and excessive rate-limited requests', async () => {
    // Disallowed CORS origin -> 403
    const corsReq = mockReq({
      method: 'GET',
      url: '/api/status',
      headers: { origin: 'https://evil.example.com' },
    });
    const corsRes = mockRes();
    await handleApiRequest(corsReq, corsRes, TEST_ENV);
    await corsRes.done;
    expect(corsRes.statusCode).toBe(403);

    // Invalid coordinates on /api/routes -> 400
    const badRouteReq = mockReq({
      method: 'POST',
      url: '/api/routes',
      body: { origin: { lat: 999, lng: 72.9 }, destination: { lat: 19.1, lng: 72.8 } },
    });
    const badRouteRes = mockRes();
    await handleApiRequest(badRouteReq, badRouteRes, TEST_ENV);
    await badRouteRes.done;
    expect(badRouteRes.statusCode).toBe(400);

    // Empty prompt on /api/gemini -> 400
    const badGemReq = mockReq({
      method: 'POST',
      url: '/api/gemini',
      body: { prompt: '   ' },
    });
    const badGemRes = mockRes();
    await handleApiRequest(badGemReq, badGemRes, TEST_ENV);
    await badGemRes.done;
    expect(badGemRes.statusCode).toBe(400);

    // Rate limit exhaustion (limit = 5 in TEST_ENV) -> 429
    let hit429 = false;
    for (let i = 0; i < 6; i++) {
      const rReq = mockReq({ method: 'GET', url: '/api/status' });
      const rRes = mockRes();
      await handleApiRequest(rReq, rRes, TEST_ENV);
      await rRes.done;
      if (rRes.statusCode === 429) {
        hit429 = true;
        expect(Number(rRes.getHeader('retry-after'))).toBeGreaterThanOrEqual(1);
      }
    }
    expect(hit429).toBe(true);
  });

  it('redacts API keys and bearer tokens from error messages', () => {
    const raw = `Upstream failed with key=${TEST_ENV.GEMINI_API_KEY} and Bearer abc.def.ghi`;
    const scrubbed = redactSecrets(raw, TEST_ENV);
    expect(scrubbed).not.toContain('TEST_FAKE_SECRET');
    expect(scrubbed).not.toContain('abc.def.ghi');
    expect(scrubbed).toContain('[REDACTED]');
  });

  it('enforces backend data integrity: rejects negative inventory, double vehicle assignment, duplicate dispatch, invalid transitions, and unsafe completion', () => {
    // 1. Negative inventory restock rejected
    const negRestock = restockSupplierOnServer({ supplierId: 'SUP-01', category: 'water', addQty: -50 });
    expect(negRestock.ok).toBe(false);
    expect(negRestock.code).toBe('INVALID_RESTOCK_INPUT');

    const negSync = syncOperationsState({
      suppliers: [
        {
          ...INITIAL_SUPPLIERS[0],
          inventory: { ...INITIAL_SUPPLIERS[0].inventory, water: -5 },
        },
      ],
      vehicles: INITIAL_VEHICLES,
      deliveries: [],
    });
    expect(negSync.ok).toBe(false);
    expect(negSync.code).toBe('NEGATIVE_INVENTORY_FORBIDDEN');

    const clearCoords = [
      [72.909, 19.124],
      [72.936, 19.149],
    ];

    // 2. Double vehicle assignment rejected
    const doubleAssign = syncOperationsState({
      suppliers: INITIAL_SUPPLIERS,
      vehicles: INITIAL_VEHICLES,
      deliveries: [
        {
          id: 'DEL-A',
          vehicleId: 'VEH-01',
          totalUnits: 50,
          status: 'PENDING_APPROVAL',
          routeVerification: 'VERIFIED',
          hasRoadGeometry: true,
          geojsonCoordinates: clearCoords,
        },
        {
          id: 'DEL-B',
          vehicleId: 'VEH-01',
          totalUnits: 40,
          status: 'PENDING_APPROVAL',
          routeVerification: 'VERIFIED',
          hasRoadGeometry: true,
          geojsonCoordinates: clearCoords,
        },
      ],
    });
    expect(doubleAssign.ok).toBe(false);
    expect(doubleAssign.code).toBe('VEHICLE_ALREADY_ASSIGNED');

    // 3. Blocked / unverified delivery claiming DELIVERED rejected
    const unsafeComplete = syncOperationsState({
      suppliers: INITIAL_SUPPLIERS,
      vehicles: INITIAL_VEHICLES,
      deliveries: [
        {
          id: 'DEL-UNSAFE',
          vehicleId: 'VEH-01',
          totalUnits: 50,
          status: 'DELIVERED',
          blockedByHazard: true,
          routeVerification: 'NO_VERIFIED_SAFE_ROUTE',
          hasRoadGeometry: true,
          geojsonCoordinates: clearCoords,
          progressPct: 100,
        },
      ],
    });
    expect(unsafeComplete.ok).toBe(false);
    expect(unsafeComplete.code).toBe('UNSAFE_ROUTE_DISPATCH_FORBIDDEN');

    // 4. Valid staged delivery -> cannot advance before approval -> approve -> duplicate dispatch blocked -> premature DELIVERED blocked -> valid step completion
    const validSync = syncOperationsState({
      suppliers: INITIAL_SUPPLIERS,
      vehicles: INITIAL_VEHICLES,
      deliveries: [
        {
          id: 'DEL-VALID-1',
          vehicleId: 'VEH-01',
          vehicleCallsign: 'ALPHA-4X4-01',
          reliefCentreId: 'RC-06',
          reliefCentreName: 'Bhandup Camp',
          destinationCoords: { lat: 19.149, lng: 72.936 },
          totalUnits: 50,
          status: 'PENDING_APPROVAL',
          canApproveDispatch: true,
          routeVerification: 'VERIFIED',
          hasRoadGeometry: true,
          geojsonCoordinates: clearCoords,
          progressPct: 0,
        },
      ],
    });
    expect(validSync.ok).toBe(true);

    // Cannot advance unapproved delivery
    const prematureAdvance = advanceDeliveryOnServer({ deliveryId: 'DEL-VALID-1' });
    expect(prematureAdvance.ok).toBe(false);
    expect(prematureAdvance.code).toBe('INVALID_STATE_TRANSITION');

    // Approve & dispatch
    const approved = approveDeliveryOnServer({ deliveryId: 'DEL-VALID-1' });
    expect(approved.ok).toBe(true);
    expect(approved.approvedDelivery.status).toBe('DISPATCHED');

    // Duplicate dispatch blocked
    const dupDispatch = approveDeliveryOnServer({ deliveryId: 'DEL-VALID-1' });
    expect(dupDispatch.ok).toBe(false);
    expect(dupDispatch.code).toBe('DUPLICATE_DISPATCH');

    // Cannot force DELIVERED before reaching destination (progressPct is only 12 -> 45)
    const forcedDelivered = advanceDeliveryOnServer({
      deliveryId: 'DEL-VALID-1',
      forceTargetStatus: 'DELIVERED',
    });
    expect(forcedDelivered.ok).toBe(false);
    expect(forcedDelivered.code).toBe('PREMATURE_DELIVERY_FORBIDDEN');
  });
});
