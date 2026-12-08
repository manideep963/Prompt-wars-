import { GoogleGenAI, Type } from '@google/genai';
import { validateGeminiAnalysis } from '../src/utils/aiValidation.js';
import { decodePolyline } from '../src/utils/geo.js';
import {
  applySecurityHeaders,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  checkRateLimit,
  createSessionToken,
  getAuthenticatedOperator,
  getClientIdentifier,
  redactSecrets,
  verifyOperatorCredentials,
} from './security.js';
import { getAuditEvents, recordAuditEvent } from './auditLog.js';
import {
  advanceDeliveryOnServer,
  approveDeliveryOnServer,
  rejectDeliveryOnServer,
  restockSupplierOnServer,
  syncOperationsState,
} from './operationsStore.js';

/**
 * Server-side API handlers for RELIEFGRID AI.
 * - Keeps GEMINI_API_KEY strictly on the server.
 * - Proxies configurable OSRM routing, NDMA SACHET, GDACS, IMD status, and OSM Overpass.
 * - Never fabricates live alerts or facilities when upstream services fail.
 */

const ALERTS_CACHE_TTL_MS = 5 * 60 * 1000;
const FACILITIES_CACHE_TTL_MS = 10 * 60 * 1000;

let alertsCache = { expiresAt: 0, payload: null };
const facilitiesCache = new Map();

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request payload too large'));
        req.destroy();
        return;
      }
      raw += chunk.toString('utf8');
    });

    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });

    req.on('error', (err) => reject(err));
  });
}

function isValidLatLng(point) {
  return (
    point &&
    typeof point.lat === 'number' &&
    typeof point.lng === 'number' &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180
  );
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function decodeXmlEntities(str = '') {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extractXmlTag(block, tagName) {
  const escaped = tagName.replace(':', '\\:');
  const re = new RegExp(`<${escaped}[^>]*>([\\s\\S]*?)<\\/${escaped}>`, 'i');
  const match = block.match(re);
  if (!match) return '';
  return decodeXmlEntities(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim());
}

export function parseGdacsRss(xml, fetchedAt = new Date().toISOString()) {
  if (!xml || typeof xml !== 'string') return [];
  const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
  return items
    .map((block, idx) => {
      const title = extractXmlTag(block, 'title');
      const description = extractXmlTag(block, 'description');
      const link = extractXmlTag(block, 'link');
      const pubDate = extractXmlTag(block, 'pubDate');
      const alertLevel = extractXmlTag(block, 'gdacs:alertlevel') || 'Green';
      const eventType = extractXmlTag(block, 'gdacs:eventtype') || 'EVENT';
      const country = extractXmlTag(block, 'gdacs:country') || '';
      const lat = Number.parseFloat(extractXmlTag(block, 'geo:lat'));
      const lng = Number.parseFloat(extractXmlTag(block, 'geo:long'));

      return {
        id: `GDACS-${idx}-${eventType}`,
        source: 'GDACS',
        title: title || 'GDACS Event',
        severity:
          alertLevel.toUpperCase() === 'RED'
            ? 'CRITICAL'
            : alertLevel.toUpperCase() === 'ORANGE'
              ? 'WARNING'
              : 'WATCH',
        alertLevel,
        disasterType: eventType,
        areaDescription: country || 'Global',
        effectiveStart: pubDate || null,
        effectiveEnd: null,
        message: description,
        link,
        coordinates: Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null,
        fetchedAt,
      };
    })
    .filter((item) => item.title);
}

export function normalizeNdmaAlerts(rawList, fetchedAt = new Date().toISOString()) {
  if (!Array.isArray(rawList)) return [];
  return rawList.slice(0, 25).map((item, idx) => {
    const sevRaw = String(item.severity || 'WATCH').toUpperCase();
    const severity =
      sevRaw === 'RED' || sevRaw === 'EXTREME' || sevRaw === 'WARNING'
        ? 'WARNING'
        : sevRaw === 'CRITICAL'
          ? 'CRITICAL'
          : 'WATCH';
    return {
      id: `NDMA-${item.identifier || idx}`,
      source: 'NDMA SACHET',
      title: `${item.disaster_type || 'Alert'} — ${item.area_description || 'India'}`,
      severity,
      alertLevel: sevRaw,
      disasterType: item.disaster_type || 'Weather/Disaster Alert',
      areaDescription: item.area_description || 'India',
      effectiveStart: item.effective_start_time || null,
      effectiveEnd: item.effective_end_time || null,
      message: item.warning_message || '',
      severityLevel: item.severity_level || '',
      language: item.actual_lang || 'en',
      fetchedAt,
    };
  });
}

async function handleGemini(req, res, env) {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return sendJson(res, 503, {
      configured: false,
      error: 'GEMINI_API_KEY is not configured on the server.',
    });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, 400, { error: err.message });
  }

  const promptText = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!promptText || promptText.length > 14000) {
    return sendJson(res, 400, {
      error: 'A valid prompt string (1-14000 chars) is required.',
    });
  }

  const model = env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model,
      contents: promptText,
      config: {
        systemInstruction:
          'You are the RELIEFGRID AI Emergency Operations Advisor. ' +
          'Analyze telemetry strictly as provided. Separate live weather/official alerts from simulated flood scenarios. ' +
          'Never claim an unverified route is safe. Always note that human commander approval is required before dispatch.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executiveSummary: { type: Type.STRING },
            severityAssessment: {
              type: Type.STRING,
              enum: ['NORMAL', 'WATCH', 'WARNING', 'CRITICAL'],
            },
            priorityZones: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            supplyRecommendations: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            routeSafetyWarnings: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            fleetRecommendations: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            approvalRequiredNotice: { type: Type.STRING },
          },
          required: [
            'executiveSummary',
            'severityAssessment',
            'priorityZones',
            'supplyRecommendations',
            'routeSafetyWarnings',
            'fleetRecommendations',
            'approvalRequiredNotice',
          ],
        },
        temperature: 0.2,
      },
    });

    const validation = validateGeminiAnalysis(response.text);
    if (!validation.valid) {
      return sendJson(res, 502, {
        configured: true,
        error: `AI response failed validation: ${validation.error}`,
      });
    }

    return sendJson(res, 200, {
      configured: true,
      model,
      structured: validation.data,
    });
  } catch (err) {
    return sendJson(res, 502, {
      configured: true,
      error: redactSecrets(err?.message || 'Gemini SDK request failed.', env),
    });
  }
}

async function handleOsrmRoute(req, res, env) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, 400, { error: err.message });
  }

  const rawPoints = Array.isArray(body.waypoints) && body.waypoints.length >= 2
    ? body.waypoints
    : [body.origin, body.destination];

  if (rawPoints.length < 2 || rawPoints.length > 12 || rawPoints.some((pt) => !isValidLatLng(pt))) {
    return sendJson(res, 400, {
      provider: 'OSRM',
      error: 'Valid origin and destination (or 2-12 waypoints) lat/lng coordinates are required.',
    });
  }

  if (body.avoidPolygons !== undefined) {
    if (!Array.isArray(body.avoidPolygons) || body.avoidPolygons.length > 6) {
      return sendJson(res, 400, {
        provider: 'OSRM',
        error: 'avoidPolygons must be an array of at most 6 polygons.',
      });
    }
    const validPolys = body.avoidPolygons.every(
      (ring) =>
        Array.isArray(ring) &&
        ring.length >= 4 &&
        ring.length <= 60 &&
        ring.every(
          (pair) =>
            Array.isArray(pair) &&
            pair.length >= 2 &&
            Number.isFinite(pair[0]) &&
            Number.isFinite(pair[1]) &&
            pair[0] >= -180 &&
            pair[0] <= 180 &&
            pair[1] >= -90 &&
            pair[1] <= 90
        )
    );
    if (!validPolys) {
      return sendJson(res, 400, {
        provider: 'OSRM',
        error: 'avoidPolygons contains invalid polygon ring coordinates.',
      });
    }
  }

  const baseUrl = (env.OSRM_BASE_URL || 'https://router.project-osrm.org').replace(/\/+$/, '');
  const coords = rawPoints.map((pt) => `${pt.lng},${pt.lat}`).join(';');
  const url = `${baseUrl}/route/v1/driving/${coords}?overview=full&geometries=geojson&alternatives=true&steps=true`;

  try {
    const upstream = await fetchWithTimeout(
      url,
      {
        headers: { Accept: 'application/json' },
      },
      10000
    );

    const data = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      return sendJson(res, upstream.status, {
        provider: 'OSRM',
        endpoint: baseUrl,
        requestUrl: url,
        osrmCode: data?.code || `HTTP_${upstream.status}`,
        error: data?.message || `OSRM routing service returned HTTP ${upstream.status}`,
      });
    }

    if (!data || data.code !== 'Ok' || !Array.isArray(data.routes) || data.routes.length === 0) {
      return sendJson(res, 422, {
        provider: 'OSRM',
        endpoint: baseUrl,
        requestUrl: url,
        osrmCode: data?.code || 'InvalidResponse',
        error: data?.message || `OSRM error (${data?.code || 'NoRoute'}): No road route returned.`,
      });
    }

    const routes = data.routes
      .map((route, index) => {
        const rawCoords = route?.geometry?.coordinates;
        if (
          route?.geometry?.type !== 'LineString' ||
          !Array.isArray(rawCoords) ||
          rawCoords.length < 2
        ) {
          return null;
        }
        const validCoords = rawCoords.filter(
          (pair) =>
            Array.isArray(pair) &&
            pair.length >= 2 &&
            Number.isFinite(pair[0]) &&
            Number.isFinite(pair[1]) &&
            pair[0] >= -180 &&
            pair[0] <= 180 &&
            pair[1] >= -90 &&
            pair[1] <= 90
        );
        if (validCoords.length < 2) return null;

        const stepsCount = Array.isArray(route.legs)
          ? route.legs.reduce((s, leg) => s + (Array.isArray(leg.steps) ? leg.steps.length : 0), 0)
          : 0;

        return {
          index,
          distanceMeters: Math.round(route.distance || 0),
          durationSeconds: Math.round(route.duration || 0),
          // Preserve exact GeoJSON [longitude, latitude] coordinate order
          coordinates: validCoords.map(([lng, lat]) => [lng, lat]),
          coordinateCount: validCoords.length,
          stepsCount,
        };
      })
      .filter(Boolean);

    if (routes.length === 0) {
      return sendJson(res, 422, {
        provider: 'OSRM',
        endpoint: baseUrl,
        requestUrl: url,
        osrmCode: 'InvalidGeometry',
        error: 'OSRM returned routes without valid LineString road geometry.',
      });
    }

    // Optional Valhalla custom-exclusion query when hazard avoidPolygons are requested
    let valhallaError = null;
    if (Array.isArray(body.avoidPolygons) && body.avoidPolygons.length > 0 && env.ENABLE_VALHALLA !== 'false') {
      try {
        const valhallaBase = (env.VALHALLA_BASE_URL || 'https://valhalla1.openstreetmap.de').replace(/\/+$/, '');
        const valhallaRes = await fetchWithTimeout(
          `${valhallaBase}/route`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              locations: rawPoints.map((pt) => ({ lat: pt.lat, lon: pt.lng })),
              costing: 'auto',
              exclude_polygons: body.avoidPolygons.slice(0, 6),
              alternates: 1,
              units: 'kilometers',
            }),
          },
          5500
        );
        if (valhallaRes.ok) {
          const vData = await valhallaRes.json().catch(() => null);
          const tripList = [vData?.trip, ...(Array.isArray(vData?.alternates) ? vData.alternates.map((a) => a.trip) : [])].filter(Boolean);
          for (const trip of tripList) {
            const combined = [];
            for (const leg of trip.legs || []) {
              const pts = decodePolyline(leg.shape || '', 6).map((p) => [p.lng, p.lat]);
              for (const pt of pts) combined.push(pt);
            }
            if (combined.length >= 2) {
              routes.push({
                index: routes.length,
                sourceProvider: 'VALHALLA_AVOIDANCE',
                distanceMeters: Math.round((trip.summary?.length || 0) * 1000),
                durationSeconds: Math.round(trip.summary?.time || 0),
                coordinates: combined,
                coordinateCount: combined.length,
                stepsCount: (trip.legs || []).reduce((s, l) => s + (l.maneuvers?.length || 0), 0),
              });
            }
          }
        } else {
          valhallaError = `HTTP ${valhallaRes.status}`;
        }
      } catch (vErr) {
        valhallaError = vErr?.message || 'Valhalla request failed';
      }
    }

    return sendJson(res, 200, {
      provider: 'OSRM',
      endpoint: baseUrl,
      requestUrl: url,
      osrmCode: data.code,
      valhallaError,
      retrievedAt: new Date().toISOString(),
      routes,
    });
  } catch (err) {
    return sendJson(res, 502, {
      provider: 'OSRM',
      endpoint: baseUrl,
      requestUrl: url,
      osrmCode: err.name === 'AbortError' ? 'Timeout' : 'NetworkError',
      error: err.name === 'AbortError' ? 'OSRM routing request timed out' : err.message,
    });
  }
}

async function handleOfficialAlerts(res) {
  const now = Date.now();
  if (alertsCache.payload && now < alertsCache.expiresAt) {
    return sendJson(res, 200, { ...alertsCache.payload, cached: true });
  }

  const fetchedAt = new Date().toISOString();
  const sources = {
    ndma: { status: 'UNAVAILABLE', count: 0, error: null },
    gdacs: { status: 'UNAVAILABLE', count: 0, error: null },
    imd: { status: 'UNAVAILABLE', count: 0, error: null },
  };
  let ndmaAlerts = [];
  let gdacsAlerts = [];
  const imdAlerts = [];

  // 1. NDMA SACHET
  try {
    const ndmaRes = await fetchWithTimeout(
      'https://sachet.ndma.gov.in/cap_public_website/FetchAllAlertDetails',
      { headers: { Accept: 'application/json' } },
      8000
    );
    if (!ndmaRes.ok) {
      sources.ndma.error = `HTTP ${ndmaRes.status}`;
    } else {
      const json = await ndmaRes.json();
      ndmaAlerts = normalizeNdmaAlerts(json, fetchedAt);
      sources.ndma = { status: 'LIVE', count: ndmaAlerts.length, error: null };
    }
  } catch (err) {
    sources.ndma.error = err.name === 'AbortError' ? 'Request timed out' : err.message;
  }

  // 2. GDACS RSS
  try {
    const gdacsRes = await fetchWithTimeout(
      'https://www.gdacs.org/xml/rss.xml',
      { headers: { Accept: 'application/xml, text/xml' } },
      9000
    );
    if (!gdacsRes.ok) {
      sources.gdacs.error = `HTTP ${gdacsRes.status}`;
    } else {
      const xml = await gdacsRes.text();
      const parsed = parseGdacsRss(xml, fetchedAt);
      // Prioritize Flood (FL) & Tropical Cyclone (TC) + India events, capped cleanly
      const prioritized = parsed.filter(
        (e) =>
          e.disasterType === 'FL' ||
          e.disasterType === 'TC' ||
          String(e.areaDescription).toLowerCase().includes('india')
      );
      gdacsAlerts = (prioritized.length > 0 ? prioritized : parsed).slice(0, 12);
      sources.gdacs = { status: 'LIVE', count: gdacsAlerts.length, error: null };
    }
  } catch (err) {
    sources.gdacs.error = err.name === 'AbortError' ? 'Request timed out' : err.message;
  }

  // 3. IMD Warnings API (requires IP whitelisting for external hosts)
  try {
    const imdRes = await fetchWithTimeout(
      'https://mausam.imd.gov.in/api/warnings_district_api.php',
      { headers: { Accept: 'application/json' } },
      5000
    );
    if (imdRes.status === 401 || imdRes.status === 403) {
      sources.imd.error = 'IMD API requires IP whitelisting (HTTP 401)';
    } else if (!imdRes.ok) {
      sources.imd.error = `HTTP ${imdRes.status}`;
    } else {
      const data = await imdRes.json().catch(() => null);
      if (Array.isArray(data)) {
        sources.imd = { status: 'LIVE', count: data.length, error: null };
      } else {
        sources.imd.error = 'Unexpected IMD response format';
      }
    }
  } catch (err) {
    sources.imd.error = err.name === 'AbortError' ? 'Request timed out' : err.message;
  }

  const payload = {
    fetchedAt,
    cached: false,
    sources,
    alerts: [...ndmaAlerts, ...gdacsAlerts, ...imdAlerts],
  };

  alertsCache = { expiresAt: now + ALERTS_CACHE_TTL_MS, payload };
  return sendJson(res, 200, payload);
}

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

function classifyOsmFacility(tags = {}) {
  const amenity = String(tags.amenity || '').toLowerCase();
  const social = String(tags.social_facility || '').toLowerCase();
  if (amenity === 'hospital' || amenity === 'clinic') return 'hospital';
  if (amenity === 'pharmacy') return 'pharmacy';
  if (amenity === 'fire_station' || amenity === 'police') return 'emergency';
  if (amenity === 'shelter' || amenity === 'community_centre' || social === 'shelter') {
    return 'shelter';
  }
  return 'emergency';
}

async function handleFacilities(reqUrl, res) {
  const parsedUrl = new URL(reqUrl, 'http://localhost');
  const lat = Number.parseFloat(parsedUrl.searchParams.get('lat') || '19.076');
  const lng = Number.parseFloat(parsedUrl.searchParams.get('lng') || '72.8777');
  const radiusM = Math.min(
    12000,
    Math.max(1000, Number.parseInt(parsedUrl.searchParams.get('radiusM') || '6000', 10) || 6000)
  );

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return sendJson(res, 400, { error: 'Invalid lat/lng parameters.' });
  }

  const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)},${radiusM}`;
  const cached = facilitiesCache.get(cacheKey);
  const now = Date.now();
  if (cached && now < cached.expiresAt) {
    return sendJson(res, 200, { ...cached.payload, cached: true });
  }

  const query = `[out:json][timeout:10];node["amenity"~"hospital|pharmacy|fire_station|shelter|community_centre"](around:${radiusM},${lat},${lng});out 35;`;
  const errors = [];

  for (const endpoint of OVERPASS_MIRRORS) {
    try {
      const upstream = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
            'User-Agent': 'RELIEFGRID-AI/1.0',
          },
          body: `data=${encodeURIComponent(query)}`,
        },
        9500
      );

      if (upstream.status === 429) {
        errors.push(`${endpoint}: Rate limited (HTTP 429)`);
        continue;
      }
      if (!upstream.ok) {
        errors.push(`${endpoint}: HTTP ${upstream.status}`);
        continue;
      }
      const ct = upstream.headers.get('content-type') || '';
      if (!ct.includes('json')) {
        errors.push(`${endpoint}: Non-JSON response (${ct || 'unknown'})`);
        continue;
      }

      const data = await upstream.json();
      const retrievedAt = new Date().toISOString();
      const facilities = (data.elements || [])
        .map((el) => {
          const elLat = el.lat ?? el.center?.lat;
          const elLng = el.lon ?? el.center?.lon;
          if (!Number.isFinite(elLat) || !Number.isFinite(elLng)) return null;
          const tags = el.tags || {};
          const category = classifyOsmFacility(tags);
          return {
            id: `OSM-${el.type}-${el.id}`,
            name: tags.name || tags['name:en'] || `Unnamed ${category}`,
            category,
            amenity: tags.amenity || category,
            lat: elLat,
            lng: elLng,
            address: tags['addr:full'] || tags['addr:street'] || null,
            phone: tags.phone || tags['contact:phone'] || null,
            source: 'OpenStreetMap (Overpass API)',
            retrievedAt,
          };
        })
        .filter(Boolean)
        .slice(0, 40);

      const payload = {
        status: 'LIVE',
        source: 'OpenStreetMap (Overpass API)',
        mirror: endpoint,
        retrievedAt,
        cached: false,
        facilities,
      };
      facilitiesCache.set(cacheKey, { expiresAt: now + FACILITIES_CACHE_TTL_MS, payload });
      return sendJson(res, 200, payload);
    } catch (err) {
      errors.push(`${endpoint}: ${err.name === 'AbortError' ? 'Timeout' : err.message}`);
    }
  }

  return sendJson(res, 503, {
    status: 'UNAVAILABLE',
    source: 'OpenStreetMap (Overpass API)',
    retrievedAt: new Date().toISOString(),
    facilities: [],
    error: `All Overpass mirrors unavailable (${errors.join('; ')})`,
  });
}

function requireOperatorAuth(req, res, env, actionLabel) {
  const operator = getAuthenticatedOperator(req, env);
  if (!operator) {
    recordAuditEvent(
      {
        eventType: 'UNAUTHORISED_ACCESS',
        actor: getClientIdentifier(req),
        outcome: 'DENIED',
        summary: `Blocked unauthenticated request to ${actionLabel}`,
      },
      env
    );
    sendJson(res, 401, {
      code: 'AUTH_REQUIRED',
      error: 'Authentication required. Sign in as Commander to perform this action.',
    });
    return null;
  }
  return operator;
}

export async function handleApiRequest(req, res, env = process.env) {
  const urlPath = (req.url || '').split('?')[0];

  const cors = applySecurityHeaders(req, res, env);
  if (!cors.corsAllowed) {
    return sendJson(res, 403, {
      code: 'CORS_ORIGIN_FORBIDDEN',
      error: 'Origin not allowed by CORS policy.',
    });
  }

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return true;
  }

  const rate = checkRateLimit(req, urlPath, env);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    recordAuditEvent(
      {
        eventType: 'RATE_LIMIT_EXCEEDED',
        actor: getClientIdentifier(req),
        outcome: 'BLOCKED',
        targetId: urlPath,
        summary: `Rate limit exceeded on ${urlPath}`,
      },
      env
    );
    return sendJson(res, 429, {
      code: 'RATE_LIMIT_EXCEEDED',
      error: 'Too many requests. Please wait before retrying.',
      retryAfterSec: rate.retryAfterSec,
    });
  }

  if (req.method === 'GET' && urlPath === '/api/status') {
    return sendJson(res, 200, {
      ok: true,
      geminiConfigured: Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim()),
      maptilerConfigured: Boolean(env.VITE_MAPTILER_API_KEY && env.VITE_MAPTILER_API_KEY.trim()),
      osrmBaseUrl: env.OSRM_BASE_URL || 'https://router.project-osrm.org',
      geminiModel: env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    });
  }

  if (req.method === 'GET' && urlPath === '/api/auth/session') {
    const operator = getAuthenticatedOperator(req, env);
    return sendJson(res, 200, {
      authenticated: Boolean(operator),
      operator,
      usingDefaultPasscode: !(env.OPERATOR_PASSCODE && env.OPERATOR_PASSCODE.trim()),
    });
  }

  if (req.method === 'POST' && urlPath === '/api/auth/login') {
    let body;
    try {
      body = await readJsonBody(req, 4096);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }

    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const passcode = typeof body.passcode === 'string' ? body.passcode : '';
    if (!username || username.length > 64 || !passcode || passcode.length > 128) {
      return sendJson(res, 400, { error: 'Valid username and passcode are required.' });
    }

    const authRes = verifyOperatorCredentials(username, passcode, env);
    if (!authRes.ok) {
      recordAuditEvent(
        {
          eventType: 'LOGIN_FAILED',
          actor: username,
          outcome: 'DENIED',
          summary: `Failed operator login attempt for "${username}" from ${getClientIdentifier(req)}`,
        },
        env
      );
      return sendJson(res, 401, {
        code: 'INVALID_CREDENTIALS',
        error: 'Invalid commander credentials.',
      });
    }

    const token = createSessionToken(authRes.operator, env);
    const isHttpsProd =
      env.NODE_ENV === 'production' && req.headers?.['x-forwarded-proto'] === 'https';
    res.setHeader('Set-Cookie', buildSessionCookieHeader(token, undefined, isHttpsProd));
    recordAuditEvent(
      {
        eventType: 'LOGIN_SUCCESS',
        actor: authRes.operator.username,
        outcome: 'SUCCESS',
        summary: `Operator "${authRes.operator.username}" signed in`,
      },
      env
    );
    return sendJson(res, 200, {
      authenticated: true,
      operator: authRes.operator,
      usingDefaultPasscode: authRes.usingDefaultPasscode,
    });
  }

  if (req.method === 'POST' && urlPath === '/api/auth/logout') {
    const operator = getAuthenticatedOperator(req, env);
    res.setHeader('Set-Cookie', buildClearSessionCookieHeader());
    if (operator) {
      recordAuditEvent(
        {
          eventType: 'LOGOUT',
          actor: operator.username,
          outcome: 'SUCCESS',
          summary: `Operator "${operator.username}" signed out`,
        },
        env
      );
    }
    return sendJson(res, 200, { authenticated: false, operator: null });
  }

  if (req.method === 'POST' && urlPath === '/api/operations/sync') {
    const operator = requireOperatorAuth(req, res, env, urlPath);
    if (!operator) return;
    let body;
    try {
      body = await readJsonBody(req, 512 * 1024);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    const result = syncOperationsState(body, operator.username);
    return sendJson(res, result.status, result.ok ? { ok: true, updatedAt: result.snapshot.updatedAt } : result);
  }

  if (req.method === 'POST' && urlPath === '/api/operations/inventory/restock') {
    const operator = requireOperatorAuth(req, res, env, urlPath);
    if (!operator) return;
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    const result = restockSupplierOnServer(body, operator.username);
    return sendJson(res, result.status, result);
  }

  if (req.method === 'POST' && urlPath === '/api/operations/deliveries/approve') {
    const operator = requireOperatorAuth(req, res, env, urlPath);
    if (!operator) return;
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    const result = approveDeliveryOnServer(body, operator.username);
    return sendJson(res, result.status, result);
  }

  if (req.method === 'POST' && urlPath === '/api/operations/deliveries/advance') {
    const operator = requireOperatorAuth(req, res, env, urlPath);
    if (!operator) return;
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    const result = advanceDeliveryOnServer(body, operator.username);
    return sendJson(res, result.status, result);
  }

  if (req.method === 'POST' && urlPath === '/api/operations/deliveries/reject') {
    const operator = requireOperatorAuth(req, res, env, urlPath);
    if (!operator) return;
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    const result = rejectDeliveryOnServer(body, operator.username);
    return sendJson(res, result.status, result);
  }

  if (req.method === 'POST' && urlPath === '/api/operations/emergency') {
    const operator = requireOperatorAuth(req, res, env, urlPath);
    if (!operator) return;
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    const action = body.action === 'ACTIVATE' || body.action === 'RESET' ? body.action : null;
    if (!action) {
      return sendJson(res, 400, { error: 'Valid emergency action (ACTIVATE or RESET) is required.' });
    }
    const entry = recordAuditEvent(
      {
        eventType: 'EMERGENCY_ACTION',
        actor: operator.username,
        outcome: 'SUCCESS',
        targetId: body.emergencyId || 'EMG-SIM-FLOOD-01',
        summary: `Emergency ${action} executed by ${operator.username}`,
      },
      env
    );
    return sendJson(res, 200, { ok: true, auditId: entry.id });
  }

  if (req.method === 'GET' && urlPath === '/api/audit') {
    const operator = requireOperatorAuth(req, res, env, urlPath);
    if (!operator) return;
    return sendJson(res, 200, { ok: true, events: getAuditEvents(100) });
  }

  if (req.method === 'POST' && urlPath === '/api/gemini') {
    return handleGemini(req, res, env);
  }

  if (req.method === 'POST' && urlPath === '/api/routes') {
    return handleOsrmRoute(req, res, env);
  }

  if (req.method === 'GET' && urlPath === '/api/alerts') {
    return handleOfficialAlerts(res);
  }

  if (req.method === 'GET' && urlPath === '/api/facilities') {
    return handleFacilities(req.url, res);
  }

  return false;
}
