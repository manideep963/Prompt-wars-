import { validateGeminiAnalysis } from '../utils/aiValidation.js';

/**
 * Client-side API wrapper communicating with the RELIEFGRID AI backend (/api/*).
 * Secret keys (GEMINI_API_KEY) remain strictly on the server.
 */

export async function fetchApiStatus() {
  try {
    const res = await fetch('/api/status');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch {
    return {
      ok: false,
      geminiConfigured: false,
      maptilerConfigured: Boolean(import.meta.env.VITE_MAPTILER_API_KEY),
      osrmBaseUrl: import.meta.env.VITE_OSRM_BASE_URL || 'https://router.project-osrm.org',
      geminiModel: null,
    };
  }
}

export async function requestGeminiBrief(prompt) {
  try {
    const res = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        configured: Boolean(data.configured),
        error: data.error || `HTTP ${res.status}`,
      };
    }

    const check = validateGeminiAnalysis(data.structured);
    if (!check.valid) {
      return {
        ok: false,
        configured: true,
        error: `Client-side AI validation failed: ${check.error}`,
      };
    }

    return {
      ok: true,
      configured: true,
      model: data.model,
      structured: check.data,
    };
  } catch (err) {
    return {
      ok: false,
      configured: false,
      error: err.message,
    };
  }
}

export async function requestOsrmRoutes(origin, destination, waypoints = null, options = {}) {
  try {
    const res = await fetch('/api/routes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin,
        destination,
        waypoints,
        ...(Array.isArray(options?.avoidPolygons) && options.avoidPolygons.length > 0
          ? { avoidPolygons: options.avoidPolygons }
          : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        provider: 'OSRM',
        endpoint: data.endpoint || null,
        requestUrl: data.requestUrl || null,
        osrmCode: data.osrmCode || `HTTP_${res.status}`,
        error: data.error || `HTTP ${res.status}`,
        routes: [],
      };
    }
    return {
      ok: true,
      provider: data.provider || 'OSRM',
      endpoint: data.endpoint,
      requestUrl: data.requestUrl,
      osrmCode: data.osrmCode || 'Ok',
      retrievedAt: data.retrievedAt,
      routes: Array.isArray(data.routes) ? data.routes : [],
    };
  } catch (err) {
    return {
      ok: false,
      provider: 'OSRM',
      endpoint: null,
      requestUrl: null,
      osrmCode: 'NetworkError',
      error: err.message,
      routes: [],
    };
  }
}

export async function fetchOfficialAlerts() {
  try {
    const res = await fetch('/api/alerts');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: data.error || `HTTP ${res.status}`,
        sources: null,
        alerts: [],
      };
    }
    return { ok: true, ...data };
  } catch (err) {
    return {
      ok: false,
      error: err.message,
      sources: null,
      alerts: [],
    };
  }
}

export async function fetchNearbyFacilities(lat, lng, radiusM = 6000) {
  try {
    const url = `/api/facilities?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(
      lng
    )}&radiusM=${encodeURIComponent(radiusM)}`;
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: data.status || 'UNAVAILABLE',
        error: data.error || `HTTP ${res.status}`,
        facilities: [],
        retrievedAt: data.retrievedAt || new Date().toISOString(),
      };
    }
    return { ok: true, ...data };
  } catch (err) {
    return {
      ok: false,
      status: 'UNAVAILABLE',
      error: err.message,
      facilities: [],
      retrievedAt: new Date().toISOString(),
    };
  }
}

export async function fetchAuthSession() {
  try {
    const res = await fetch('/api/auth/session', { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch {
    return { authenticated: false, operator: null, usingDefaultPasscode: false };
  }
}

export async function loginOperator(username, passcode) {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, passcode }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, ...data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export async function logoutOperator() {
  try {
    const res = await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
    return await res.json().catch(() => ({ authenticated: false, operator: null }));
  } catch {
    return { authenticated: false, operator: null };
  }
}

async function postProtectedAction(url, body) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status, code: data.code, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, ...data };
  } catch (err) {
    return { ok: false, status: 0, error: err.message };
  }
}

export function syncServerOperations(payload) {
  return postProtectedAction('/api/operations/sync', payload);
}

export function restockSupplierRemote(supplierId, category, addQty) {
  return postProtectedAction('/api/operations/inventory/restock', {
    supplierId,
    category,
    addQty,
  });
}

export function approveDeliveryRemote(deliveryId) {
  return postProtectedAction('/api/operations/deliveries/approve', { deliveryId });
}

export function advanceDeliveryRemote(deliveryId) {
  return postProtectedAction('/api/operations/deliveries/advance', { deliveryId });
}

export function rejectDeliveryRemote(deliveryId) {
  return postProtectedAction('/api/operations/deliveries/reject', { deliveryId });
}

export function recordEmergencyActionRemote(action, emergencyId = null) {
  return postProtectedAction('/api/operations/emergency', { action, emergencyId });
}
