const EARTH_RADIUS_KM = 6371;

export function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle Haversine distance in kilometers between two { lat, lng } points.
 */
export function haversineDistanceKm(a, b) {
  if (!a || !b) return 0;
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Local tangent-plane projection in km relative to a reference latitude/longitude.
 */
function toLocalKm(point, ref) {
  const kx = 111.32 * Math.cos(toRadians(ref.lat));
  const ky = 110.574;
  return {
    x: (point.lng - ref.lng) * kx,
    y: (point.lat - ref.lat) * ky,
  };
}

function fromLocalKm(local, ref) {
  const kx = 111.32 * Math.cos(toRadians(ref.lat));
  const ky = 110.574;
  return {
    lat: ref.lat + local.y / ky,
    lng: ref.lng + local.x / kx,
  };
}

/**
 * Checks whether line segment p1->p2 intersects or enters a circular hazard zone.
 */
export function segmentIntersectsCircle(p1, p2, center, radiusKm) {
  const a = toLocalKm(p1, center);
  const b = toLocalKm(p2, center);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) {
    return Math.hypot(a.x, a.y) <= radiusKm;
  }

  const t = Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lenSq));
  const closestX = a.x + t * dx;
  const closestY = a.y + t * dy;
  const dist = Math.hypot(closestX, closestY);
  return dist <= radiusKm;
}

export function pointInsideCircle(point, center, radiusKm) {
  return haversineDistanceKm(point, center) <= radiusKm;
}

/**
 * Computes heuristic detour waypoints around circular hazard zones when a direct
 * segment crosses a hazard zone (unless origin or destination itself is inside).
 */
export function computeDetourWaypoints(origin, destination, hazardZones = []) {
  const activeHazards = hazardZones.filter(
    (z) => z.riskLevel === 'CRITICAL' || z.riskLevel === 'WARNING'
  );

  if (activeHazards.length === 0) {
    return { waypoints: [origin, destination], avoidedZones: [], intersectsActiveHazard: false };
  }

  let waypoints = [origin, destination];
  const avoidedZones = [];
  let intersectsActiveHazard = false;

  for (const zone of activeHazards) {
    const originInside = pointInsideCircle(origin, zone.center, zone.radiusKm);
    const destInside = pointInsideCircle(destination, zone.center, zone.radiusKm);

    if (originInside || destInside) {
      // Destination or origin lies inside the hazard zone; cannot fully bypass.
      intersectsActiveHazard = true;
      continue;
    }

    const updated = [waypoints[0]];
    for (let i = 0; i < waypoints.length - 1; i++) {
      const p1 = waypoints[i];
      const p2 = waypoints[i + 1];

      if (segmentIntersectsCircle(p1, p2, zone.center, zone.radiusKm)) {
        const a = toLocalKm(p1, zone.center);
        const b = toLocalKm(p2, zone.center);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        // Perpendicular unit normal
        const nx = -dy / len;
        const ny = dx / len;
        const clearance = zone.radiusKm + 0.65;

        const cand1 = { x: nx * clearance, y: ny * clearance };
        const cand2 = { x: -nx * clearance, y: -ny * clearance };

        const d1 = Math.hypot(cand1.x - a.x, cand1.y - a.y) + Math.hypot(b.x - cand1.x, b.y - cand1.y);
        const d2 = Math.hypot(cand2.x - a.x, cand2.y - a.y) + Math.hypot(b.x - cand2.x, b.y - cand2.y);

        const chosen = d1 <= d2 ? cand1 : cand2;
        updated.push(fromLocalKm(chosen, zone.center));
        avoidedZones.push(zone.id);
      }
      updated.push(p2);
    }
    waypoints = updated;
  }

  return {
    waypoints,
    avoidedZones: [...new Set(avoidedZones)],
    intersectsActiveHazard,
  };
}

export function totalPathDistanceKm(waypoints) {
  let total = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    total += haversineDistanceKm(waypoints[i], waypoints[i + 1]);
  }
  return Number(total.toFixed(2));
}

/**
 * Normalizes either { lat, lng } or GeoJSON [lng, lat] into { lat, lng }.
 */
export function toLatLng(pt) {
  if (!pt) return null;
  if (Array.isArray(pt) && pt.length >= 2) {
    return { lat: Number(pt[1]), lng: Number(pt[0]) };
  }
  if (typeof pt.lat === 'number' && typeof pt.lng === 'number') {
    return { lat: pt.lat, lng: pt.lng };
  }
  return null;
}

/**
 * Interpolates a coordinate along a polyline ([lng, lat][] or {lat, lng}[]) given progress 0..100.
 */
export function interpolateAlongWaypoints(waypoints, progressPct) {
  if (!waypoints || waypoints.length === 0) return null;
  const pts = waypoints.map(toLatLng).filter(Boolean);
  if (pts.length === 0) return null;
  if (pts.length === 1 || progressPct <= 0) return pts[0];
  if (progressPct >= 100) return pts[pts.length - 1];

  const segLengths = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const len = haversineDistanceKm(pts[i], pts[i + 1]);
    segLengths.push(len);
    total += len;
  }
  if (total === 0) return pts[0];

  let targetDist = (progressPct / 100) * total;
  for (let i = 0; i < segLengths.length; i++) {
    const segLen = segLengths[i];
    if (targetDist <= segLen || i === segLengths.length - 1) {
      const ratio = segLen === 0 ? 0 : Math.min(1, Math.max(0, targetDist / segLen));
      return {
        lat: pts[i].lat + (pts[i + 1].lat - pts[i].lat) * ratio,
        lng: pts[i].lng + (pts[i + 1].lng - pts[i].lng) * ratio,
      };
    }
    targetDist -= segLen;
  }
  return pts[pts.length - 1];
}

/**
 * Decodes an encoded polyline string (Google precision 5 default, Valhalla precision 6) into [{ lat, lng }].
 */
export function decodePolyline(encoded, precision = 5) {
  if (!encoded || typeof encoded !== 'string') return [];
  const factor = 10 ** precision;
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let b;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dlat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dlng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    points.push({ lat: lat / factor, lng: lng / factor });
  }
  return points;
}

/**
 * Deterministic signature for a [lng, lat][] route path so rerouting never reuses
 * an identical previously failed road geometry as a "new" alternative.
 */
export function computeRouteSignature(coords = []) {
  if (!Array.isArray(coords) || coords.length < 2) return '';
  const sampleCount = Math.min(8, coords.length);
  const step = Math.max(1, Math.floor((coords.length - 1) / (sampleCount - 1)));
  const pts = [];
  for (let i = 0; i < coords.length; i += step) {
    pts.push(`${Number(coords[i][0]).toFixed(4)},${Number(coords[i][1]).toFixed(4)}`);
  }
  const last = coords[coords.length - 1];
  pts.push(`${Number(last[0]).toFixed(4)},${Number(last[1]).toFixed(4)}`);
  return `${coords.length}:${pts.join('|')}`;
}

/**
 * Generates a closed GeoJSON polygon ring approximating a circle around { lat, lng }.
 */
export function circlePolygonCoordinates(center, radiusKm, steps = 40) {
  const coords = [];
  const latDegPerKm = 1 / 110.574;
  const lngDegPerKm = 1 / (111.32 * Math.cos((center.lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * 2 * Math.PI;
    coords.push([
      center.lng + Math.cos(theta) * radiusKm * lngDegPerKm,
      center.lat + Math.sin(theta) * radiusKm * latDegPerKm,
    ]);
  }
  return [coords];
}
