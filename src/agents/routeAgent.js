import {
  circlePolygonCoordinates,
  computeDetourWaypoints,
  computeRouteSignature,
  haversineDistanceKm,
  pointInsideCircle,
  segmentIntersectsCircle,
  toLatLng,
} from '../utils/geo.js';
import { requestOsrmRoutes } from '../services/apiService.js';

/**
 * Evaluates a GeoJSON LineString ([lng, lat][]) or {lat, lng}[] path against
 * active hazard polygons. Classifies intersections into:
 *  - prohibited (CRITICAL) vs elevated (WARNING)
 *  - verified (real external hazard) vs simulated hazard
 */
export function evaluatePathAgainstHazards(coordinates = [], hazardZones = []) {
  const activeHazards = hazardZones.filter(
    (z) => z.riskLevel === 'CRITICAL' || z.riskLevel === 'WARNING'
  );
  const pts = coordinates.map(toLatLng).filter(Boolean);

  const intersectingZones = [];
  for (const zone of activeHazards) {
    let hits = false;
    for (let i = 0; i < pts.length - 1; i++) {
      if (segmentIntersectsCircle(pts[i], pts[i + 1], zone.center, zone.radiusKm)) {
        hits = true;
        break;
      }
    }
    if (!hits && pts.length > 0) {
      hits = pts.some((p) => pointInsideCircle(p, zone.center, zone.radiusKm));
    }
    if (hits) {
      intersectingZones.push({
        id: zone.id,
        riskLevel: zone.riskLevel,
        prohibited: zone.riskLevel === 'CRITICAL',
        isSimulated: Boolean(zone.isSimulated),
      });
    }
  }

  const prohibitedIntersection = intersectingZones.some((z) => z.prohibited);
  const verifiedHazardIntersection = intersectingZones.some((z) => !z.isSimulated);
  const simulatedHazardIntersection = intersectingZones.some((z) => z.isSimulated);

  return {
    intersectsHazard: intersectingZones.length > 0,
    prohibitedIntersection,
    intersectingZones,
    intersectionCount: intersectingZones.length,
    verifiedHazardIntersection,
    simulatedHazardIntersection,
  };
}

/**
 * Validates raw GeoJSON [lng, lat][] coordinates returned by OSRM.
 */
export function isValidRoadGeometry(coords) {
  if (!Array.isArray(coords) || coords.length < 2) return false;
  return coords.every(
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
}

/**
 * 3. Route Intelligence Agent
 * Requests real road routes from OSRM for a concrete delivery assignment
 * (vehicle origin -> optional pickup supplier -> destination relief centre),
 * validates full road geometry against hazard polygons, rejects hazard-intersecting
 * paths, evaluates OSRM alternatives independently, and NEVER creates misleading
 * straight-line fallback routes when OSRM fails or returns invalid geometry.
 */
export async function computeRouteForAssignment({
  vehicleId = null,
  origin,
  pickup = null,
  destinationId = null,
  destination,
  hazardZones = [],
  failedRouteSignatures = [],
  tryAvoidanceDetour = true,
  osrmFetcher = requestOsrmRoutes,
}) {
  const activeHazards = hazardZones.filter(
    (z) => z.riskLevel === 'CRITICAL' || z.riskLevel === 'WARNING'
  );

  // Build waypoint sequence: include pickup supplier only if vehicle isn't already there
  const needsPickupLeg =
    pickup && haversineDistanceKm(origin, pickup) > 0.05;
  const routingWaypoints = needsPickupLeg ? [origin, pickup, destination] : [origin, destination];

  const estimatedStraightLineKm = Number(
    (needsPickupLeg
      ? haversineDistanceKm(origin, pickup) + haversineDistanceKm(pickup, destination)
      : haversineDistanceKm(origin, destination)
    ).toFixed(2)
  );

  // Build non-enclosing avoidPolygons for Valhalla when hazard avoidance may bypass intermediate floods
  const avoidPolygons = activeHazards
    .filter((z) => {
      const points = routingWaypoints.filter(Boolean);
      return points.every((pt) => !pointInsideCircle(pt, z.center, z.radiusKm));
    })
    .map((z) => circlePolygonCoordinates(z.center, z.radiusKm, 18)[0]);

  const osrmRes =
    avoidPolygons.length > 0 && failedRouteSignatures.length > 0
      ? await osrmFetcher(origin, destination, routingWaypoints, { avoidPolygons })
      : await osrmFetcher(origin, destination, routingWaypoints);

  const debugTrace = {
    vehicleId,
    origin,
    pickup: needsPickupLeg ? pickup : null,
    destinationId,
    destination,
    requestUrl: osrmRes.requestUrl || null,
    osrmCode: osrmRes.osrmCode || (osrmRes.ok ? 'Ok' : 'Error'),
    coordinateCount: 0,
    distanceKm: null,
    etaMinutes: null,
    hazardIntersectionCount: 0,
    verificationStatus: 'UNAVAILABLE',
  };

  // Case A: OSRM failed, returned NoRoute/NoSegment, or returned invalid geometry
  if (!osrmRes.ok || !Array.isArray(osrmRes.routes) || osrmRes.routes.length === 0) {
    return {
      vehicleId,
      originCoords: origin,
      pickupCoords: needsPickupLeg ? pickup : null,
      destinationId,
      destinationCoords: destination,
      provider: 'OSRM_UNAVAILABLE',
      osrmEndpoint: osrmRes.endpoint || null,
      requestUrl: osrmRes.requestUrl || null,
      osrmCode: osrmRes.osrmCode || 'Unavailable',
      osrmError: osrmRes.error || 'Routing service unavailable',
      hasRoadGeometry: false,
      geojsonCoordinates: [],
      coordinateCount: 0,
      distanceKm: null,
      etaMinutes: null,
      estimatedStraightLineKm,
      rejectedRoutes: [],
      blockedByHazard: false,
      intersectsActiveHazard: false,
      verifiedHazardIntersection: false,
      simulatedHazardIntersection: false,
      hazardClassification: 'ROUTE_UNAVAILABLE',
      visualState: 'UNAVAILABLE',
      isSafeVerified: false,
      canApproveDispatch: false,
      verificationStatus: 'ROUTE_UNAVAILABLE',
      safetyNotice: `Routing service unavailable (${osrmRes.error || osrmRes.osrmCode}). No road route drawn; retry route calculation.`,
      debugTrace,
    };
  }

  // Filter to candidates with valid [lng, lat] GeoJSON road geometry
  let validCandidates = osrmRes.routes.filter((r) => isValidRoadGeometry(r.coordinates));
  if (validCandidates.length === 0) {
    return {
      vehicleId,
      originCoords: origin,
      pickupCoords: needsPickupLeg ? pickup : null,
      destinationId,
      destinationCoords: destination,
      provider: 'OSRM_INVALID_GEOMETRY',
      osrmEndpoint: osrmRes.endpoint || null,
      requestUrl: osrmRes.requestUrl || null,
      osrmCode: osrmRes.osrmCode || 'InvalidGeometry',
      osrmError: 'OSRM returned empty or invalid road geometry coordinates.',
      hasRoadGeometry: false,
      geojsonCoordinates: [],
      coordinateCount: 0,
      distanceKm: null,
      etaMinutes: null,
      estimatedStraightLineKm,
      rejectedRoutes: [],
      blockedByHazard: false,
      intersectsActiveHazard: false,
      verifiedHazardIntersection: false,
      simulatedHazardIntersection: false,
      hazardClassification: 'ROUTE_UNAVAILABLE',
      visualState: 'UNAVAILABLE',
      isSafeVerified: false,
      canApproveDispatch: false,
      verificationStatus: 'ROUTE_UNAVAILABLE',
      safetyNotice: 'Route unavailable: OSRM returned invalid road geometry. Retry route calculation.',
      debugTrace,
    };
  }

  const failedSigSet = new Set(failedRouteSignatures.filter(Boolean));

  // Evaluate initial candidates against hazard polygons and previously failed signatures
  const evalCandidate = (candidate) => {
    const signature = computeRouteSignature(candidate.coordinates);
    const hazardCheck = evaluatePathAgainstHazards(candidate.coordinates, activeHazards);
    const matchesPreviouslyFailed = failedSigSet.has(signature);
    return {
      candidate,
      signature,
      hazardCheck,
      matchesPreviouslyFailed,
      blocked: hazardCheck.intersectsHazard || matchesPreviouslyFailed,
    };
  };

  let evaluated = validCandidates.map(evalCandidate);

  // If all direct candidates intersect hazards (or match failed signatures), query OSRM
  // with perimeter detour waypoints around non-enclosing hazard polygons.
  const hasInitialClean = evaluated.some((e) => !e.blocked);
  if (!hasInitialClean && tryAvoidanceDetour && activeHazards.length > 0) {
    const bypassableHazards = activeHazards.filter((z) =>
      routingWaypoints.every((pt) => !pointInsideCircle(pt, z.center, z.radiusKm))
    );
    if (bypassableHazards.length > 0) {
      const detourLegs = [];
      for (let i = 0; i < routingWaypoints.length - 1; i++) {
        const legDetour = computeDetourWaypoints(
          routingWaypoints[i],
          routingWaypoints[i + 1],
          bypassableHazards
        );
        if (i === 0) {
          detourLegs.push(...legDetour.waypoints);
        } else {
          detourLegs.push(...legDetour.waypoints.slice(1));
        }
      }
      // Even if direct chord missed the polygon, the OSRM road path may have bent into a bypassable hazard:
      // add a perimeter bypass waypoint on the clear side of the intersected hazard center.
      if (detourLegs.length === routingWaypoints.length) {
        const hitZoneIds = new Set(
          evaluated.flatMap((e) => e.hazardCheck.intersectingZones.map((z) => z.id))
        );
        const roadHitHazard = bypassableHazards.find((z) => hitZoneIds.has(z.id));
        if (roadHitHazard) {
          const midLat = (origin.lat + destination.lat) / 2;
          const midLng = (origin.lng + destination.lng) / 2;
          const dLat = midLat - roadHitHazard.center.lat;
          const dLng = midLng - roadHitHazard.center.lng;
          const norm = Math.hypot(dLat, dLng) || 0.01;
          const offsetDeg = ((roadHitHazard.radiusKm + 1.2) / 111) / norm;
          const bypassPt = {
            lat: roadHitHazard.center.lat + dLat * offsetDeg,
            lng: roadHitHazard.center.lng + dLng * offsetDeg,
          };
          detourLegs.splice(1, 0, bypassPt);
        }
      }

      if (detourLegs.length > routingWaypoints.length) {
        const detourRes = await osrmFetcher(origin, destination, detourLegs);
        if (detourRes?.ok && Array.isArray(detourRes.routes)) {
          const seenSigs = new Set(evaluated.map((e) => e.signature));
          const detourValid = detourRes.routes
            .filter(
              (r) =>
                isValidRoadGeometry(r.coordinates) &&
                !seenSigs.has(computeRouteSignature(r.coordinates))
            )
            .map((r, idx) => ({
              ...r,
              index: validCandidates.length + idx,
              sourceProvider: r.sourceProvider || 'OSRM_DETOUR_AVOIDANCE',
            }));
          if (detourValid.length > 0) {
            validCandidates = [...validCandidates, ...detourValid];
            evaluated = [...evaluated, ...detourValid.map(evalCandidate)];
          }
        }
      }
    }
  }

  const rejectedRoutes = evaluated
    .filter((e) => e.blocked)
    .map((e) => ({
      index: e.candidate.index,
      signature: e.signature,
      distanceKm: Number((e.candidate.distanceMeters / 1000).toFixed(2)),
      coordinateCount: e.candidate.coordinates.length,
      reason: e.matchesPreviouslyFailed && !e.hazardCheck.intersectsHazard
        ? 'Previously rejected route geometry excluded'
        : e.hazardCheck.intersectingZones
            .map((z) => `${z.id} (${z.riskLevel}${z.isSimulated ? ' SIMULATED' : ' VERIFIED'})`)
            .join(', '),
      prohibitedIntersection: e.hazardCheck.prohibitedIntersection,
      verifiedHazardIntersection: e.hazardCheck.verifiedHazardIntersection,
      simulatedHazardIntersection: e.hazardCheck.simulatedHazardIntersection,
    }));

  // Compare eligible clean candidates by (1) hazard exposure, (2) duration, (3) distance
  const eligibleClean = evaluated
    .filter((e) => !e.blocked)
    .sort((a, b) => {
      if (a.hazardCheck.intersectionCount !== b.hazardCheck.intersectionCount) {
        return a.hazardCheck.intersectionCount - b.hazardCheck.intersectionCount;
      }
      const durDiff = (a.candidate.durationSeconds || 0) - (b.candidate.durationSeconds || 0);
      if (durDiff !== 0) return durDiff;
      return (a.candidate.distanceMeters || 0) - (b.candidate.distanceMeters || 0);
    });

  const cleanMatch = eligibleClean[0];

  if (cleanMatch) {
    const coords = cleanMatch.candidate.coordinates;
    const distanceKm = Number((cleanMatch.candidate.distanceMeters / 1000).toFixed(2));
    const etaMinutes = Math.max(3, Math.round(cleanMatch.candidate.durationSeconds / 60));
    const provider =
      cleanMatch.candidate.sourceProvider ||
      (cleanMatch.candidate.index > 0 ? 'OSRM_ALTERNATIVE_ROUTE' : 'OSRM_PRIMARY_ROUTE');

    debugTrace.coordinateCount = coords.length;
    debugTrace.distanceKm = distanceKm;
    debugTrace.etaMinutes = etaMinutes;
    debugTrace.hazardIntersectionCount = 0;
    debugTrace.verificationStatus = 'UNVERIFIED_FIELD_CONDITIONS';

    const safetyNotice =
      rejectedRoutes.length > 0
        ? `Alternative OSRM road route selected (${rejectedRoutes.length} hazard-intersecting path(s) blocked). Unverified field conditions — ground check required.`
        : 'UNVERIFIED ROAD ROUTE: OSRM road geometry clear of active hazard polygons, but ground passability is unverified.';

    return {
      vehicleId,
      originCoords: origin,
      pickupCoords: needsPickupLeg ? pickup : null,
      destinationId,
      destinationCoords: destination,
      provider,
      osrmEndpoint: osrmRes.endpoint || null,
      requestUrl: osrmRes.requestUrl || null,
      osrmCode: osrmRes.osrmCode || 'Ok',
      osrmError: null,
      hasRoadGeometry: true,
      geojsonCoordinates: coords,
      routeSignature: cleanMatch.signature,
      coordinateCount: coords.length,
      distanceKm,
      etaMinutes,
      estimatedStraightLineKm,
      rejectedRoutes,
      blockedByHazard: false,
      intersectsActiveHazard: false,
      verifiedHazardIntersection: false,
      simulatedHazardIntersection: false,
      hazardClassification: 'UNVERIFIED_ROUTE',
      visualState: 'UNVERIFIED',
      isSafeVerified: false, // Never label an unverified route as safe
      canApproveDispatch: true,
      verificationStatus: 'UNVERIFIED_FIELD_CONDITIONS',
      safetyNotice,
      debugTrace,
    };
  }

  // Every OSRM road route intersects a hazard zone: keep actual OSRM road geometry (red),
  // never substitute a straight line, and block dispatch if prohibited zone intersected.
  const shortestEvaluated = [...evaluated].sort(
    (a, b) => a.candidate.distanceMeters - b.candidate.distanceMeters
  )[0];

  const coords = shortestEvaluated.candidate.coordinates;
  const check = shortestEvaluated.hazardCheck;
  const distanceKm = Number((shortestEvaluated.candidate.distanceMeters / 1000).toFixed(2));
  const etaMinutes = Math.max(4, Math.round(shortestEvaluated.candidate.durationSeconds / 60));
  const blockedByProhibited = check.prohibitedIntersection;

  let hazardClassification = 'UNVERIFIED_ROUTE';
  if (check.verifiedHazardIntersection) {
    hazardClassification = 'VERIFIED_HAZARD_INTERSECTION';
  } else if (check.simulatedHazardIntersection) {
    hazardClassification = 'SIMULATED_HAZARD_INTERSECTION';
  }

  const verificationStatus = blockedByProhibited
    ? 'NO_VERIFIED_SAFE_ROUTE'
    : 'HAZARD_EXPOSURE_UNVERIFIED';

  debugTrace.coordinateCount = coords.length;
  debugTrace.distanceKm = distanceKm;
  debugTrace.etaMinutes = etaMinutes;
  debugTrace.hazardIntersectionCount = check.intersectionCount;
  debugTrace.verificationStatus = verificationStatus;

  const zoneLabels = check.intersectingZones.map((z) => `${z.id} (${z.riskLevel})`).join(', ');
  const safetyNotice = blockedByProhibited
    ? `No verified safe route available — all ${evaluated.length} OSRM road route(s) intersect prohibited hazard zone(s): ${zoneLabels}. Dispatch blocked; human intervention required.`
    : `HAZARD INTERSECTION WARNING (UNVERIFIED): OSRM road route intersects ${zoneLabels}. Field reconnaissance required before dispatch.`;

  return {
    vehicleId,
    originCoords: origin,
    pickupCoords: needsPickupLeg ? pickup : null,
    destinationId,
    destinationCoords: destination,
    provider: 'OSRM_HAZARD_BLOCKED',
    osrmEndpoint: osrmRes.endpoint || null,
    requestUrl: osrmRes.requestUrl || null,
    osrmCode: osrmRes.osrmCode || 'Ok',
    osrmError: null,
    hasRoadGeometry: true,
    geojsonCoordinates: coords,
    routeSignature: computeRouteSignature(coords),
    coordinateCount: coords.length,
    distanceKm,
    etaMinutes,
    estimatedStraightLineKm,
    rejectedRoutes,
    blockedByHazard: blockedByProhibited,
    intersectsActiveHazard: true,
    verifiedHazardIntersection: check.verifiedHazardIntersection,
    simulatedHazardIntersection: check.simulatedHazardIntersection,
    hazardClassification,
    visualState: 'HAZARD',
    isSafeVerified: false,
    canApproveDispatch: !blockedByProhibited,
    verificationStatus,
    safetyNotice,
    debugTrace,
  };
}

/**
 * Evaluates OSRM road routes for every concrete vehicle delivery assignment.
 */
export async function runRouteIntelligenceAgent({
  deliveries = [],
  hazardZones = [],
  osrmFetcher = requestOsrmRoutes,
}) {
  const startedAt = Date.now();
  const routesByDeliveryId = {};

  const results = await Promise.all(
    deliveries.map(async (del) => {
      const route = await computeRouteForAssignment({
        vehicleId: del.vehicleId,
        origin: del.originCoords,
        pickup: del.pickupCoords,
        destinationId: del.reliefCentreId,
        destination: del.destinationCoords,
        hazardZones,
        osrmFetcher,
      });
      return [del.id, route];
    })
  );

  for (const [delId, route] of results) {
    routesByDeliveryId[delId] = route;
  }

  const routeList = Object.values(routesByDeliveryId);
  const unavailableCount = routeList.filter((r) => !r.hasRoadGeometry).length;
  const blockedCount = routeList.filter((r) => r.blockedByHazard).length;
  const rejectedAltTotal = routeList.reduce((sum, r) => sum + (r.rejectedRoutes?.length || 0), 0);
  const osrmValidCount = routeList.filter((r) => r.hasRoadGeometry).length;
  const totalCoords = routeList.reduce((sum, r) => sum + r.coordinateCount, 0);
  const durationMs = Math.max(15, Date.now() - startedAt);

  const debugSummary = routeList
    .map(
      (r) =>
        `[${r.vehicleId}->${r.destinationId}: code=${r.osrmCode}, pts=${r.coordinateCount}, dist=${
          r.distanceKm ?? 'N/A'
        }km, hazards=${r.debugTrace.hazardIntersectionCount}, status=${r.verificationStatus}]`
    )
    .join(' ');

  const logEntry = {
    id: `LOG-RTE-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    agent: 'Route Intelligence Agent',
    category: 'ROUTES',
    status: unavailableCount > 0 || blockedCount > 0 || rejectedAltTotal > 0 ? 'WARNING' : 'COMPLETED',
    durationMs,
    dataOrigin: 'OSRM ROAD ROUTING + HAZARD POLYGON VALIDATION',
    inputSummary: `${deliveries.length} delivery assignment(s) evaluated against ${
      hazardZones.filter((z) => z.riskLevel === 'CRITICAL' || z.riskLevel === 'WARNING').length
    } hazard polygon(s)`,
    outputSummary: `${osrmValidCount} road route(s) (${totalCoords} coords), ${rejectedAltTotal} hazard path(s) rejected, ${blockedCount} dispatch-blocked, ${unavailableCount} unavailable. ${debugSummary}`,
    details: {
      routesCalculated: deliveries.length,
      validRoadRoutes: osrmValidCount,
      hazardIntersections: rejectedAltTotal,
      dispatchBlocked: blockedCount,
      routesUnavailable: unavailableCount,
      totalCoordinates: totalCoords,
      simulatedHazardsActive: hazardZones.some(
        (z) => z.isSimulated && (z.riskLevel === 'CRITICAL' || z.riskLevel === 'WARNING')
      ),
      routeBreakdown: routeList.map((r) => ({
        vehicleId: r.vehicleId,
        destinationId: r.destinationId,
        osrmCode: r.osrmCode,
        coordinateCount: r.coordinateCount,
        distanceKm: r.distanceKm,
        etaMinutes: r.etaMinutes,
        hazardIntersectionCount: r.debugTrace.hazardIntersectionCount,
        verificationStatus: r.verificationStatus,
        osrmError: r.osrmError,
      })),
    },
  };

  return {
    routesByDeliveryId,
    logEntry,
  };
}
