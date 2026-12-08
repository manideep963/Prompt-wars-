import {
  haversineDistanceKm,
  pointInsideCircle,
  segmentIntersectsCircle,
  totalPathDistanceKm,
  toLatLng,
} from '../utils/geo.js';
import { SIMULATED_WATER_CORRIDORS } from '../data/sampleData.js';
import { computeRouteForAssignment } from './routeAgent.js';
import {
  computePayloadWeightKg,
  formatTransportModeLabel,
} from './fleetAgent.js';
import { requestOsrmRoutes } from '../services/apiService.js';

function takeItemSlice(items, maxUnits) {
  const taken = {};
  const remaining = {};
  let budget = maxUnits;

  for (const [key, rawQty] of Object.entries(items || {})) {
    const qty = Math.max(0, Number(rawQty) || 0);
    if (qty === 0) continue;
    if (budget > 0) {
      const take = Math.min(qty, budget);
      if (take > 0) taken[key] = take;
      const left = qty - take;
      if (left > 0) remaining[key] = left;
      budget -= take;
    } else {
      remaining[key] = qty;
    }
  }
  return { taken, remaining };
}

export function extractWeatherConstraints(weather) {
  const cur = weather?.current;
  return {
    available: Boolean(weather?.status === 'LIVE' && cur),
    windSpeedKmh: typeof cur?.windSpeedKmh === 'number' ? cur.windSpeedKmh : null,
    rainfallMmH: typeof cur?.rainfallMmH === 'number' ? cur.rainfallMmH : null,
  };
}

function checkVehicleWeatherLimits(vehicle, weatherInfo) {
  const limits = vehicle?.operatingConstraints || {};
  if (!weatherInfo?.available) return { ok: true, reason: null };

  if (
    typeof weatherInfo.windSpeedKmh === 'number' &&
    typeof limits.maxWindKmh === 'number' &&
    weatherInfo.windSpeedKmh > limits.maxWindKmh
  ) {
    return {
      ok: false,
      reason: `Wind speed (${weatherInfo.windSpeedKmh} km/h) exceeds ${vehicle.callsign} limit (${limits.maxWindKmh} km/h).`,
    };
  }
  if (
    typeof weatherInfo.rainfallMmH === 'number' &&
    typeof limits.maxRainfallMmH === 'number' &&
    weatherInfo.rainfallMmH > limits.maxRainfallMmH
  ) {
    return {
      ok: false,
      reason: `Rainfall (${weatherInfo.rainfallMmH} mm/h) exceeds ${vehicle.callsign} limit (${limits.maxRainfallMmH} mm/h).`,
    };
  }
  return { ok: true, reason: null };
}

/**
 * Selects either the closest single vehicle capable of carrying requiredUnits, or
 * multiple available vehicles (supply splitting) when total available fleet capacity is sufficient.
 */
export function selectVehiclesForLoad(
  candidates = [],
  requiredUnits,
  anchorCoords,
  allowSplitting = true
) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return { ok: false, vehicles: [], reason: 'NO_AVAILABLE_VEHICLE' };
  }

  const singleFit = candidates
    .filter((v) => v.capacityUnits >= requiredUnits)
    .sort((a, b) => {
      const distA = anchorCoords ? haversineDistanceKm(a, anchorCoords) : 0;
      const distB = anchorCoords ? haversineDistanceKm(b, anchorCoords) : 0;
      if (Math.abs(distA - distB) > 2) return distA - distB;
      return a.capacityUnits - b.capacityUnits;
    });

  if (singleFit.length > 0) {
    return { ok: true, vehicles: [singleFit[0]], split: false };
  }

  if (!allowSplitting) {
    return { ok: false, vehicles: [], reason: 'INSUFFICIENT_SINGLE_VEHICLE_CAPACITY' };
  }

  const totalCap = candidates.reduce((s, v) => s + (v.capacityUnits || 0), 0);
  if (totalCap < requiredUnits) {
    return { ok: false, vehicles: [], reason: 'INSUFFICIENT_FLEET_CAPACITY' };
  }

  const ordered = [...candidates].sort((a, b) => {
    if (b.capacityUnits !== a.capacityUnits) return b.capacityUnits - a.capacityUnits;
    return anchorCoords
      ? haversineDistanceKm(a, anchorCoords) - haversineDistanceKm(b, anchorCoords)
      : 0;
  });

  const chosen = [];
  let accumulated = 0;
  for (const v of ordered) {
    if (accumulated >= requiredUnits) break;
    chosen.push(v);
    accumulated += v.capacityUnits;
  }

  return accumulated >= requiredUnits
    ? { ok: true, vehicles: chosen, split: chosen.length > 1 }
    : { ok: false, vehicles: [], reason: 'INSUFFICIENT_FLEET_CAPACITY' };
}

/**
 * Builds an explicitly labelled simulated navigable water corridor path (NOT OSRM road).
 */
export function buildSimulatedWaterRoute({
  vehicleOrigin,
  pickup,
  supplier,
  centre,
  waterCorridors = SIMULATED_WATER_CORRIDORS,
}) {
  if (!centre?.waterAccess?.accessible) {
    return {
      ok: false,
      reason: `Destination ${centre?.id || ''} lacks navigable water access.`,
    };
  }
  if (supplier && supplier.waterAccess && !supplier.waterAccess.accessible) {
    return {
      ok: false,
      reason: `Origin hub ${supplier.id} lacks waterway loading access.`,
    };
  }

  const usableCorridors = waterCorridors.filter((c) => c.navigable !== false);
  const matched =
    usableCorridors.find(
      (c) =>
        c.centreIds?.includes(centre.id) &&
        (!supplier || c.hubIds?.includes(supplier.id) || c.waterwayId === centre.waterAccess.waterwayId)
    ) ||
    usableCorridors.find(
      (c) => c.centreIds?.includes(centre.id) || c.waterwayId === centre.waterAccess.waterwayId
    );

  if (!matched || !Array.isArray(matched.coordinates) || matched.coordinates.length < 2) {
    return {
      ok: false,
      reason: `No navigable simulated waterway corridor connects to ${centre.id}.`,
    };
  }

  const corridorPts = matched.coordinates.map(toLatLng).filter(Boolean);
  const startRef = pickup || vehicleOrigin;
  const endRef = centre.waterAccess.dockCoords || centre;

  // Find closest corridor entry & exit node indices and traverse forward or reverse along channel
  let startIdx = 0;
  let endIdx = corridorPts.length - 1;
  let bestStartDist = Infinity;
  let bestEndDist = Infinity;

  corridorPts.forEach((pt, idx) => {
    const ds = haversineDistanceKm(startRef, pt);
    if (ds < bestStartDist) {
      bestStartDist = ds;
      startIdx = idx;
    }
    const de = haversineDistanceKm(endRef, pt);
    if (de < bestEndDist) {
      bestEndDist = de;
      endIdx = idx;
    }
  });

  const step = startIdx <= endIdx ? 1 : -1;
  const channelSlice = [];
  for (let i = startIdx; ; i += step) {
    channelSlice.push([corridorPts[i].lng, corridorPts[i].lat]);
    if (i === endIdx) break;
  }

  const geojsonCoordinates = [];
  if (vehicleOrigin) geojsonCoordinates.push([vehicleOrigin.lng, vehicleOrigin.lat]);
  if (pickup && (!vehicleOrigin || haversineDistanceKm(vehicleOrigin, pickup) > 0.1)) {
    geojsonCoordinates.push([pickup.lng, pickup.lat]);
  }
  for (const pair of channelSlice) {
    const prev = geojsonCoordinates[geojsonCoordinates.length - 1];
    if (!prev || Math.abs(prev[0] - pair[0]) > 0.0005 || Math.abs(prev[1] - pair[1]) > 0.0005) {
      geojsonCoordinates.push(pair);
    }
  }
  const finalDest = [centre.lng, centre.lat];
  const last = geojsonCoordinates[geojsonCoordinates.length - 1];
  if (!last || Math.abs(last[0] - finalDest[0]) > 0.0005 || Math.abs(last[1] - finalDest[1]) > 0.0005) {
    geojsonCoordinates.push(finalDest);
  }

  const distKm = totalPathDistanceKm(geojsonCoordinates.map(toLatLng));
  const etaMinutes = Math.max(8, Math.round((distKm / 20) * 60));

  return {
    ok: true,
    corridorId: matched.id,
    corridorName: matched.name,
    geojsonCoordinates,
    coordinateCount: geojsonCoordinates.length,
    distanceKm: distKm,
    etaMinutes,
  };
}

/**
 * Evaluates simulated amphibious corridor within vehicle maxFloodDepthCm limits.
 */
export function buildSimulatedAmphibiousRoute({
  vehicleOrigin,
  pickup,
  destination,
  hazardZones = [],
  maxFloodDepthCm = 155,
}) {
  const activeHazards = hazardZones.filter(
    (z) => z.riskLevel === 'CRITICAL' || z.riskLevel === 'WARNING'
  );
  const startPt = pickup || vehicleOrigin;
  const intersectingHazards = activeHazards.filter(
    (z) =>
      pointInsideCircle(destination, z.center, z.radiusKm) ||
      (startPt && segmentIntersectsCircle(startPt, destination, z.center, z.radiusKm))
  );

  const deepHazard = intersectingHazards.find(
    (z) => typeof z.waterLevelCm === 'number' && z.waterLevelCm > maxFloodDepthCm
  );
  if (deepHazard) {
    return {
      ok: false,
      reason: `Simulated flood depth (${deepHazard.waterLevelCm} cm in ${deepHazard.id}) exceeds amphibious limit (${maxFloodDepthCm} cm).`,
    };
  }

  const waypoints = [];
  if (vehicleOrigin) waypoints.push(vehicleOrigin);
  if (pickup && (!vehicleOrigin || haversineDistanceKm(vehicleOrigin, pickup) > 0.1)) {
    waypoints.push(pickup);
  }
  waypoints.push(destination);

  // Sample 8 smooth amphibious corridor points for route visualization & progress tracking
  const geojsonCoordinates = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    const steps = 6;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      geojsonCoordinates.push([
        Number((a.lng + (b.lng - a.lng) * t).toFixed(5)),
        Number((a.lat + (b.lat - a.lat) * t).toFixed(5)),
      ]);
    }
  }
  geojsonCoordinates.push([destination.lng, destination.lat]);

  const distanceKm = totalPathDistanceKm(waypoints);
  const etaMinutes = Math.max(7, Math.round((distanceKm / 18) * 60));

  return {
    ok: true,
    geojsonCoordinates,
    coordinateCount: geojsonCoordinates.length,
    distanceKm,
    etaMinutes,
    intersectingZoneIds: intersectingHazards.map((z) => z.id),
  };
}

/**
 * Evaluates simulated helicopter corridor for urgent / isolated deliveries with authorised landing zones.
 */
export function buildSimulatedAirRoute({
  vehicleOrigin,
  pickup,
  centre,
}) {
  if (!centre?.airAccess?.hasHelipad || !centre?.airAccess?.authorised) {
    return {
      ok: false,
      reason: `Destination ${centre?.id || ''} lacks an authorised landing zone/helipad.`,
    };
  }

  const landing = centre.airAccess.helipadCoords || { lat: centre.lat, lng: centre.lng };
  const waypoints = [];
  if (vehicleOrigin) waypoints.push(vehicleOrigin);
  if (pickup && (!vehicleOrigin || haversineDistanceKm(vehicleOrigin, pickup) > 0.1)) {
    waypoints.push(pickup);
  }
  waypoints.push(landing);

  // Build slight great-circle/arc curve (clearly visualised as purple flight path)
  const geojsonCoordinates = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    const steps = 10;
    const dx = b.lng - a.lng;
    const dy = b.lat - a.lat;
    const arcLift = Math.hypot(dx, dy) * 0.08;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const arch = Math.sin(t * Math.PI) * arcLift;
      geojsonCoordinates.push([
        Number((a.lng + dx * t - dy * arch).toFixed(5)),
        Number((a.lat + dy * t + dx * arch).toFixed(5)),
      ]);
    }
  }
  geojsonCoordinates.push([landing.lng, landing.lat]);

  const distanceKm = totalPathDistanceKm(waypoints);
  const etaMinutes = Math.max(4, Math.round((distanceKm / 135) * 60) + 3);

  return {
    ok: true,
    landingZoneId: centre.airAccess.landingZoneId,
    geojsonCoordinates,
    coordinateCount: geojsonCoordinates.length,
    distanceKm,
    etaMinutes,
  };
}

function buildPreparedDeliveryRecord({
  baseDelivery,
  deliveryId,
  vehicle,
  items,
  totalUnits,
  transportMode,
  routeData,
  routeProvider,
  routeVerification,
  visualState,
  hasRoadGeometry,
  hasRouteGeometry,
  isSimulatedRoute,
  failureReason = null,
  recoveryReason,
  recoveryHistory,
  recoveryAttempts,
}) {
  return {
    ...baseDelivery,
    id: deliveryId,
    vehicleId: vehicle.id,
    vehicleCallsign: vehicle.callsign,
    vehicleType: vehicle.typeLabel,
    transportMode,
    transportCategory: vehicle.transportCategory || vehicle.typeLabel,
    transportModeLabel: formatTransportModeLabel(vehicle),
    floodCapable: vehicle.floodCapable,
    trackingMode: vehicle.trackingMode || 'SIMULATED_GPS',
    originCoords: { lat: vehicle.lat, lng: vehicle.lng },
    items,
    totalUnits,
    payloadWeightKg: computePayloadWeightKg(items),
    status: 'PENDING_APPROVAL',
    approvalStatus: 'AWAITING_APPROVAL',
    progressPct: 0,
    hasRoadGeometry,
    hasRouteGeometry,
    isSimulatedRoute,
    geojsonCoordinates: routeData.geojsonCoordinates,
    coordinateCount: routeData.coordinateCount,
    distanceKm: routeData.distanceKm,
    etaMinutes: routeData.etaMinutes,
    routeProvider,
    routeVerification,
    routeStatus: 'VERIFIED',
    hazardClassification:
      transportMode === 'ROAD' ? 'ALTERNATIVE_VERIFIED' : `${transportMode}_RECOVERY_VERIFIED`,
    visualState,
    blockedByHazard: false,
    intersectsActiveHazard: false,
    canApproveDispatch: true,
    requiresHumanIntervention: false,
    failureReason,
    recoveryReason,
    recoveryAttempts,
    recoveryHistory,
    safetyNotice: recoveryReason,
    lastRouteAttemptAt: new Date().toISOString(),
  };
}

/**
 * PART 3 & PART 4: Multi-Modal Transport Mode Selection & Delivery Recovery Engine.
 * Evaluates in strict priority order:
 *  1. Verified Road alternative (current vehicle)
 *  2. Alternative suitable Road vehicle(s) (with supply splitting if needed)
 *  3. Water transport (Rescue / Supply boats via navigable corridors + weather check)
 *  4. Amphibious transport (within simulated flood depth & weather limits)
 *  5. Air transport (Helicopters for urgent/isolated deliveries with authorised helipad & weather ceiling)
 *  6. Escalate to Human Intervention Required with specific diagnostic reasons
 */
export async function recoverBlockedDelivery({
  delivery,
  vehicles = [],
  suppliers = [],
  reliefCentres = [],
  hazardZones = [],
  weather = null,
  waterCorridors = SIMULATED_WATER_CORRIDORS,
  activeVehicleAssignmentMap = new Map(),
  osrmFetcher = requestOsrmRoutes,
}) {
  const centre = reliefCentres.find((c) => c.id === delivery.reliefCentreId) || {
    id: delivery.reliefCentreId,
    name: delivery.reliefCentreName,
    lat: delivery.destinationCoords?.lat,
    lng: delivery.destinationCoords?.lng,
  };
  const supplier = suppliers.find((s) => s.id === delivery.supplierId) || null;
  const weatherInfo = extractWeatherConstraints(weather);

  const attemptNumber = (delivery.recoveryAttempts || 0) + 1;
  const previousSignatures = [
    delivery.routeSignature,
    ...(delivery.rejectedRoutes || []).map((r) => r.signature),
  ].filter(Boolean);

  const failedModes = [];
  const workingVehicles = vehicles.map((v) => ({ ...v }));
  const assignedMap = new Map(activeVehicleAssignmentMap);

  const isVehicleAvailable = (v) =>
    v.status === 'AVAILABLE' &&
    (!assignedMap.has(v.id) || assignedMap.get(v.id) === delivery.id);

  const currentVehicle = workingVehicles.find((v) => v.id === delivery.vehicleId);
  const originalFailureReason =
    delivery.failureReason ||
    (delivery.blockedByHazard
      ? 'Route intersects prohibited flood zone.'
      : 'Road route unavailable.');

  const releaseCurrentVehicleIfNeeded = (replacementIds) => {
    if (!currentVehicle) return;
    if (replacementIds.includes(currentVehicle.id)) return;
    if (assignedMap.get(currentVehicle.id) === delivery.id) {
      assignedMap.delete(currentVehicle.id);
    }
    const idx = workingVehicles.findIndex((v) => v.id === currentVehicle.id);
    if (idx !== -1 && workingVehicles[idx].status === 'RESERVED_PENDING_APPROVAL') {
      workingVehicles[idx] = {
        ...workingVehicles[idx],
        status: 'AVAILABLE',
        assignedDeliveryId: null,
      };
    }
  };

  // --- STEP 1: Alternative Road route for current ROAD vehicle ---
  if (
    currentVehicle &&
    (currentVehicle.transportMode || 'ROAD') === 'ROAD' &&
    currentVehicle.status !== 'MAINTENANCE' &&
    currentVehicle.status !== 'IN_TRANSIT' &&
    currentVehicle.capacityUnits >= delivery.totalUnits &&
    (!assignedMap.has(currentVehicle.id) || assignedMap.get(currentVehicle.id) === delivery.id)
  ) {
    const roadAttempt = await computeRouteForAssignment({
      vehicleId: currentVehicle.id,
      origin: { lat: currentVehicle.lat, lng: currentVehicle.lng },
      pickup: delivery.pickupCoords,
      destinationId: delivery.reliefCentreId,
      destination: delivery.destinationCoords,
      hazardZones,
      failedRouteSignatures: delivery.blockedByHazard || delivery.status === 'BLOCKED_NO_SAFE_ROUTE'
        ? previousSignatures
        : [],
      tryAvoidanceDetour: true,
      osrmFetcher,
    });

    if (roadAttempt.hasRoadGeometry && !roadAttempt.blockedByHazard) {
      assignedMap.set(currentVehicle.id, delivery.id);
      const vIdx = workingVehicles.findIndex((v) => v.id === currentVehicle.id);
      if (vIdx !== -1 && workingVehicles[vIdx].status === 'AVAILABLE') {
        workingVehicles[vIdx] = {
          ...workingVehicles[vIdx],
          status: 'RESERVED_PENDING_APPROVAL',
          assignedDeliveryId: delivery.id,
        };
      }

      const reason =
        roadAttempt.rejectedRoutes?.length > 0 || delivery.blockedByHazard
          ? `Alternative verified OSRM road route found bypassing flood hazard (${roadAttempt.distanceKm} km).`
          : `Verified OSRM road route confirmed (${roadAttempt.distanceKm} km).`;

      const prepared = buildPreparedDeliveryRecord({
        baseDelivery: delivery,
        deliveryId: delivery.id,
        vehicle: currentVehicle,
        items: delivery.items,
        totalUnits: delivery.totalUnits,
        transportMode: 'ROAD',
        routeData: roadAttempt,
        routeProvider: roadAttempt.provider,
        routeVerification: 'VERIFIED',
        visualState: 'VERIFIED',
        hasRoadGeometry: true,
        hasRouteGeometry: true,
        isSimulatedRoute: false,
        failureReason: null,
        recoveryReason: reason,
        recoveryAttempts: attemptNumber,
        recoveryHistory: [
          ...(delivery.recoveryHistory || []),
          { attempt: attemptNumber, selectedMode: 'ROAD', reason, failedModes: [] },
        ],
      });
      prepared.routeSignature = roadAttempt.routeSignature;
      prepared.rejectedRoutes = roadAttempt.rejectedRoutes || [];
      prepared.rejectedRoutesCount = roadAttempt.rejectedRoutes?.length || 0;

      return {
        outcome: 'RECOVERED',
        transportMode: 'ROAD',
        deliveries: [prepared],
        updatedVehicles: workingVehicles,
        activeVehicleAssignmentMap: assignedMap,
        usedAlternativeRoad: true,
        usedAlternativeVehicle: false,
        splitCount: 0,
        failedModes,
        summaryReason: reason,
      };
    }

    failedModes.push({
      mode: 'ROAD',
      reason: !roadAttempt.hasRoadGeometry
        ? `Routing unavailable for ${currentVehicle.callsign} (${roadAttempt.osrmError || roadAttempt.osrmCode}).`
        : `All road routes for ${currentVehicle.callsign} intersect prohibited hazard zones.`,
    });
  } else {
    failedModes.push({
      mode: 'ROAD',
      reason: !currentVehicle
        ? 'Original assigned road vehicle not available.'
        : currentVehicle.capacityUnits < delivery.totalUnits
          ? `Vehicle ${currentVehicle.callsign} capacity (${currentVehicle.capacityUnits}) is insufficient for ${delivery.totalUnits} units.`
          : `Original vehicle ${currentVehicle.callsign} (${currentVehicle.transportMode || 'ROAD'}) unavailable for direct road rerun.`,
    });
  }

  // --- STEP 2: Evaluate alternative suitable ROAD vehicle(s) (with capacity + supply splitting) ---
  const altRoadCandidates = workingVehicles.filter((v) => {
    if (!isVehicleAvailable(v) || v.id === delivery.vehicleId) return false;
    if ((v.transportMode || 'ROAD') !== 'ROAD') return false;
    const weatherCheck = checkVehicleWeatherLimits(v, weatherInfo);
    return weatherCheck.ok;
  });

  const altRoadSelection = selectVehiclesForLoad(
    altRoadCandidates,
    delivery.totalUnits,
    delivery.pickupCoords,
    true
  );

  if (altRoadSelection.ok) {
    // Validate OSRM road route for selected alternate vehicle(s)
    const testedRoutes = [];
    let allAltRoadClear = true;
    let firstFailMsg = '';

    for (const altVeh of altRoadSelection.vehicles) {
      const routeRes = await computeRouteForAssignment({
        vehicleId: altVeh.id,
        origin: { lat: altVeh.lat, lng: altVeh.lng },
        pickup: delivery.pickupCoords,
        destinationId: delivery.reliefCentreId,
        destination: delivery.destinationCoords,
        hazardZones,
        tryAvoidanceDetour: true,
        osrmFetcher,
      });
      if (!routeRes.hasRoadGeometry || routeRes.blockedByHazard) {
        allAltRoadClear = false;
        firstFailMsg = !routeRes.hasRoadGeometry
          ? `Alternative road vehicle ${altVeh.callsign} routing unavailable.`
          : `Alternative road route for ${altVeh.callsign} also intersects prohibited hazard zones.`;
        break;
      }
      testedRoutes.push({ altVeh, routeRes });
    }

    if (allAltRoadClear && testedRoutes.length > 0) {
      releaseCurrentVehicleIfNeeded(testedRoutes.map((t) => t.altVeh.id));
      let remainingItems = { ...delivery.items };
      const preparedList = [];

      testedRoutes.forEach(({ altVeh, routeRes }, idx) => {
        const loadUnits =
          idx === testedRoutes.length - 1
            ? Object.values(remainingItems).reduce((s, n) => s + Number(n || 0), 0)
            : Math.min(
                altVeh.capacityUnits,
                Object.values(remainingItems).reduce((s, n) => s + Number(n || 0), 0)
              );
        const { taken, remaining } = takeItemSlice(remainingItems, loadUnits);
        remainingItems = remaining;

        const delId = idx === 0 ? delivery.id : `${delivery.id}-SPL${idx + 1}`;
        assignedMap.set(altVeh.id, delId);
        const vIdx = workingVehicles.findIndex((v) => v.id === altVeh.id);
        if (vIdx !== -1) {
          workingVehicles[vIdx] = {
            ...workingVehicles[vIdx],
            status: 'RESERVED_PENDING_APPROVAL',
            assignedDeliveryId: delId,
          };
        }

        const reason = altRoadSelection.split
          ? `Primary route blocked; cargo split across ${testedRoutes.length} alternative road vehicles.`
          : `Primary route blocked; alternative road vehicle (${altVeh.callsign}) verified safe road bypass (${routeRes.distanceKm} km).`;

        const prepared = buildPreparedDeliveryRecord({
          baseDelivery: delivery,
          deliveryId: delId,
          vehicle: altVeh,
          items: taken,
          totalUnits: loadUnits,
          transportMode: 'ROAD',
          routeData: routeRes,
          routeProvider: routeRes.provider,
          routeVerification: 'VERIFIED',
          visualState: 'VERIFIED',
          hasRoadGeometry: true,
          hasRouteGeometry: true,
          isSimulatedRoute: false,
          failureReason: originalFailureReason,
          recoveryReason: reason,
          recoveryAttempts: attemptNumber,
          recoveryHistory: [
            ...(delivery.recoveryHistory || []),
            { attempt: attemptNumber, selectedMode: 'ROAD_ALT_VEHICLE', reason, failedModes: [...failedModes] },
          ],
        });
        prepared.routeSignature = routeRes.routeSignature;
        preparedList.push(prepared);
      });

      return {
        outcome: 'RECOVERED',
        transportMode: 'ROAD',
        deliveries: preparedList,
        updatedVehicles: workingVehicles,
        activeVehicleAssignmentMap: assignedMap,
        usedAlternativeRoad: true,
        usedAlternativeVehicle: true,
        splitCount: preparedList.length > 1 ? preparedList.length : 0,
        failedModes,
        summaryReason: preparedList[0].recoveryReason,
      };
    }

    failedModes.push({
      mode: 'ROAD_ALT',
      reason: firstFailMsg || 'Alternative road vehicles could not bypass hazard zones.',
    });
  } else {
    failedModes.push({
      mode: 'ROAD_ALT',
      reason: `No alternative road vehicle available (${altRoadSelection.reason}).`,
    });
  }

  // --- STEP 3: Evaluate WATER Transport (Rescue Boats / Supply Boats) ---
  const waterAvailable = workingVehicles.filter(
    (v) => isVehicleAvailable(v) && (v.transportMode === 'WATER' || v.supportedModes?.includes('WATER'))
  );
  if (waterAvailable.length === 0) {
    failedModes.push({ mode: 'WATER', reason: 'No rescue boat or supply boat available.' });
  } else {
    const weatherPassBoats = waterAvailable.filter((v) => checkVehicleWeatherLimits(v, weatherInfo).ok);
    if (weatherPassBoats.length === 0) {
      failedModes.push({
        mode: 'WATER',
        reason: checkVehicleWeatherLimits(waterAvailable[0], weatherInfo).reason || 'Weather exceeds water vessel limits.',
      });
    } else {
      const boatSelection = selectVehiclesForLoad(
        weatherPassBoats,
        delivery.totalUnits,
        delivery.pickupCoords,
        true
      );
      if (!boatSelection.ok) {
        failedModes.push({
          mode: 'WATER',
          reason: `Boat fleet capacity insufficient for ${delivery.totalUnits} units (${boatSelection.reason}).`,
        });
      } else {
        const boatRoutes = boatSelection.vehicles.map((boat) => ({
          boat,
          waterRoute: buildSimulatedWaterRoute({
            vehicleOrigin: { lat: boat.lat, lng: boat.lng },
            pickup: delivery.pickupCoords,
            supplier,
            centre,
            waterCorridors,
          }),
        }));

        const badWater = boatRoutes.find((br) => !br.waterRoute.ok);
        if (badWater) {
          failedModes.push({ mode: 'WATER', reason: badWater.waterRoute.reason });
        } else {
          releaseCurrentVehicleIfNeeded(boatRoutes.map((b) => b.boat.id));
          let remainingItems = { ...delivery.items };
          const preparedList = [];

          boatRoutes.forEach(({ boat, waterRoute }, idx) => {
            const remUnits = Object.values(remainingItems).reduce((s, n) => s + Number(n || 0), 0);
            const loadUnits = idx === boatRoutes.length - 1 ? remUnits : Math.min(boat.capacityUnits, remUnits);
            const { taken, remaining } = takeItemSlice(remainingItems, loadUnits);
            remainingItems = remaining;

            const delId = idx === 0 ? delivery.id : `${delivery.id}-W${idx + 1}`;
            assignedMap.set(boat.id, delId);
            const vIdx = workingVehicles.findIndex((v) => v.id === boat.id);
            if (vIdx !== -1) {
              workingVehicles[vIdx] = {
                ...workingVehicles[vIdx],
                status: 'RESERVED_PENDING_APPROVAL',
                assignedDeliveryId: delId,
              };
            }

            const reason =
              boatRoutes.length > 1
                ? `Road access unavailable; supply split across ${boatRoutes.length} boats via ${waterRoute.corridorName} (SIMULATED).`
                : `Road access unavailable; suitable water transport (${formatTransportModeLabel(boat)}) identified via ${waterRoute.corridorName} (SIMULATED).`;

            preparedList.push(
              buildPreparedDeliveryRecord({
                baseDelivery: delivery,
                deliveryId: delId,
                vehicle: boat,
                items: taken,
                totalUnits: loadUnits,
                transportMode: 'WATER',
                routeData: waterRoute,
                routeProvider: 'SIMULATED_WATER_CORRIDOR',
                routeVerification: 'SIMULATED_WATERWAY_VERIFIED',
                visualState: 'WATER',
                hasRoadGeometry: false,
                hasRouteGeometry: true,
                isSimulatedRoute: true,
                failureReason: originalFailureReason,
                recoveryReason: reason,
                recoveryAttempts: attemptNumber,
                recoveryHistory: [
                  ...(delivery.recoveryHistory || []),
                  { attempt: attemptNumber, selectedMode: 'WATER', reason, failedModes: [...failedModes] },
                ],
              })
            );
          });

          return {
            outcome: 'RECOVERED',
            transportMode: 'WATER',
            deliveries: preparedList,
            updatedVehicles: workingVehicles,
            activeVehicleAssignmentMap: assignedMap,
            usedAlternativeRoad: false,
            usedAlternativeVehicle: true,
            splitCount: preparedList.length > 1 ? preparedList.length : 0,
            failedModes,
            summaryReason: preparedList[0].recoveryReason,
          };
        }
      }
    }
  }

  // --- STEP 4: Evaluate AMPHIBIOUS Transport ---
  const amphibAvailable = workingVehicles.filter(
    (v) =>
      isVehicleAvailable(v) &&
      (v.transportMode === 'AMPHIBIOUS' || v.supportedModes?.includes('AMPHIBIOUS'))
  );
  if (amphibAvailable.length === 0) {
    failedModes.push({ mode: 'AMPHIBIOUS', reason: 'No amphibious vehicle available.' });
  } else {
    const weatherPassAmphib = amphibAvailable.filter((v) => checkVehicleWeatherLimits(v, weatherInfo).ok);
    if (weatherPassAmphib.length === 0) {
      failedModes.push({
        mode: 'AMPHIBIOUS',
        reason: checkVehicleWeatherLimits(amphibAvailable[0], weatherInfo).reason || 'Weather exceeds amphibious limits.',
      });
    } else {
      const amphibSelection = selectVehiclesForLoad(
        weatherPassAmphib,
        delivery.totalUnits,
        delivery.pickupCoords,
        true
      );
      if (!amphibSelection.ok) {
        failedModes.push({
          mode: 'AMPHIBIOUS',
          reason: `Amphibious capacity insufficient for ${delivery.totalUnits} units.`,
        });
      } else {
        const amphibRoutes = amphibSelection.vehicles.map((veh) => ({
          veh,
          amphibRoute: buildSimulatedAmphibiousRoute({
            vehicleOrigin: { lat: veh.lat, lng: veh.lng },
            pickup: delivery.pickupCoords,
            destination: delivery.destinationCoords,
            hazardZones,
            maxFloodDepthCm: veh.operatingConstraints?.maxFloodDepthCm ?? 155,
          }),
        }));

        const badAmphib = amphibRoutes.find((ar) => !ar.amphibRoute.ok);
        if (badAmphib) {
          failedModes.push({ mode: 'AMPHIBIOUS', reason: badAmphib.amphibRoute.reason });
        } else {
          releaseCurrentVehicleIfNeeded(amphibRoutes.map((a) => a.veh.id));
          let remainingItems = { ...delivery.items };
          const preparedList = [];

          amphibRoutes.forEach(({ veh, amphibRoute }, idx) => {
            const remUnits = Object.values(remainingItems).reduce((s, n) => s + Number(n || 0), 0);
            const loadUnits = idx === amphibRoutes.length - 1 ? remUnits : Math.min(veh.capacityUnits, remUnits);
            const { taken, remaining } = takeItemSlice(remainingItems, loadUnits);
            remainingItems = remaining;

            const delId = idx === 0 ? delivery.id : `${delivery.id}-AMB${idx + 1}`;
            assignedMap.set(veh.id, delId);
            const vIdx = workingVehicles.findIndex((v) => v.id === veh.id);
            if (vIdx !== -1) {
              workingVehicles[vIdx] = {
                ...workingVehicles[vIdx],
                status: 'RESERVED_PENDING_APPROVAL',
                assignedDeliveryId: delId,
              };
            }

            const reason =
              amphibRoutes.length > 1
                ? `Road & boat unavailable; supply split across ${amphibRoutes.length} amphibious vehicles within flood-depth limit (${veh.operatingConstraints?.maxFloodDepthCm ?? 155} cm SIMULATED).`
                : `Road & water corridor unavailable; amphibious vehicle (${veh.callsign}) within flood-depth operating limits (SIMULATED).`;

            preparedList.push(
              buildPreparedDeliveryRecord({
                baseDelivery: delivery,
                deliveryId: delId,
                vehicle: veh,
                items: taken,
                totalUnits: loadUnits,
                transportMode: 'AMPHIBIOUS',
                routeData: amphibRoute,
                routeProvider: 'SIMULATED_AMPHIBIOUS_CORRIDOR',
                routeVerification: 'SIMULATED_AMPHIBIOUS_VERIFIED',
                visualState: 'VERIFIED',
                hasRoadGeometry: false,
                hasRouteGeometry: true,
                isSimulatedRoute: true,
                failureReason: originalFailureReason,
                recoveryReason: reason,
                recoveryAttempts: attemptNumber,
                recoveryHistory: [
                  ...(delivery.recoveryHistory || []),
                  { attempt: attemptNumber, selectedMode: 'AMPHIBIOUS', reason, failedModes: [...failedModes] },
                ],
              })
            );
          });

          return {
            outcome: 'RECOVERED',
            transportMode: 'AMPHIBIOUS',
            deliveries: preparedList,
            updatedVehicles: workingVehicles,
            activeVehicleAssignmentMap: assignedMap,
            usedAlternativeRoad: false,
            usedAlternativeVehicle: true,
            splitCount: preparedList.length > 1 ? preparedList.length : 0,
            failedModes,
            summaryReason: preparedList[0].recoveryReason,
          };
        }
      }
    }
  }

  // --- STEP 5: Evaluate AIR Transport (Helicopter — urgent / isolated only) ---
  const isUrgentOrMedical =
    delivery.priority === 'CRITICAL' ||
    delivery.priority === 'HIGH' ||
    (delivery.items?.medical || 0) > 0;

  if (!isUrgentOrMedical) {
    failedModes.push({
      mode: 'AIR',
      reason: `Priority (${delivery.priority}) does not authorise helicopter dispatch for non-urgent/ordinary cargo.`,
    });
  } else {
    const airAvailable = workingVehicles.filter(
      (v) => isVehicleAvailable(v) && (v.transportMode === 'AIR' || v.supportedModes?.includes('AIR'))
    );
    if (airAvailable.length === 0) {
      failedModes.push({ mode: 'AIR', reason: 'No helicopter asset available.' });
    } else {
      const weatherPassAir = airAvailable.filter((v) => checkVehicleWeatherLimits(v, weatherInfo).ok);
      if (weatherPassAir.length === 0) {
        failedModes.push({
          mode: 'AIR',
          reason: checkVehicleWeatherLimits(airAvailable[0], weatherInfo).reason || 'Weather prevents simulated helicopter dispatch.',
        });
      } else {
        const heliSelection = selectVehiclesForLoad(
          weatherPassAir,
          delivery.totalUnits,
          delivery.pickupCoords,
          true
        );
        if (!heliSelection.ok) {
          failedModes.push({
            mode: 'AIR',
            reason: `Helicopter payload capacity insufficient for ${delivery.totalUnits} units.`,
          });
        } else {
          const heliRoutes = heliSelection.vehicles.map((heli) => ({
            heli,
            airRoute: buildSimulatedAirRoute({
              vehicleOrigin: { lat: heli.lat, lng: heli.lng },
              pickup: delivery.pickupCoords,
              centre,
            }),
          }));

          const badAir = heliRoutes.find((hr) => !hr.airRoute.ok);
          if (badAir) {
            failedModes.push({ mode: 'AIR', reason: badAir.airRoute.reason });
          } else {
            releaseCurrentVehicleIfNeeded(heliRoutes.map((h) => h.heli.id));
            let remainingItems = { ...delivery.items };
            const preparedList = [];

            heliRoutes.forEach(({ heli, airRoute }, idx) => {
              const remUnits = Object.values(remainingItems).reduce((s, n) => s + Number(n || 0), 0);
              const loadUnits = idx === heliRoutes.length - 1 ? remUnits : Math.min(heli.capacityUnits, remUnits);
              const { taken, remaining } = takeItemSlice(remainingItems, loadUnits);
              remainingItems = remaining;

              const delId = idx === 0 ? delivery.id : `${delivery.id}-AIR${idx + 1}`;
              assignedMap.set(heli.id, delId);
              const vIdx = workingVehicles.findIndex((v) => v.id === heli.id);
              if (vIdx !== -1) {
                workingVehicles[vIdx] = {
                  ...workingVehicles[vIdx],
                  status: 'RESERVED_PENDING_APPROVAL',
                  assignedDeliveryId: delId,
                };
              }

              const reason = `Surface modes unavailable; urgent ${delivery.priority} delivery staged via Helicopter (${heli.callsign}) to ${airRoute.landingZoneId} (SIMULATED — Commander Aviation Authorisation Required).`;

              preparedList.push(
                buildPreparedDeliveryRecord({
                  baseDelivery: delivery,
                  deliveryId: delId,
                  vehicle: heli,
                  items: taken,
                  totalUnits: loadUnits,
                  transportMode: 'AIR',
                  routeData: airRoute,
                  routeProvider: 'SIMULATED_AIR_CORRIDOR',
                  routeVerification: 'SIMULATED_AIR_AWAITING_AUTHORISATION',
                  visualState: 'AIR',
                  hasRoadGeometry: false,
                  hasRouteGeometry: true,
                  isSimulatedRoute: true,
                  failureReason: originalFailureReason,
                  recoveryReason: reason,
                  recoveryAttempts: attemptNumber,
                  recoveryHistory: [
                    ...(delivery.recoveryHistory || []),
                    { attempt: attemptNumber, selectedMode: 'AIR', reason, failedModes: [...failedModes] },
                  ],
                })
              );
            });

            return {
              outcome: 'RECOVERED',
              transportMode: 'AIR',
              deliveries: preparedList,
              updatedVehicles: workingVehicles,
              activeVehicleAssignmentMap: assignedMap,
              usedAlternativeRoad: false,
              usedAlternativeVehicle: true,
              splitCount: preparedList.length > 1 ? preparedList.length : 0,
              failedModes,
              summaryReason: preparedList[0].recoveryReason,
            };
          }
        }
      }
    }
  }

  // --- STEP 6: Escalate to Human Intervention Required ---
  const consolidatedReason = failedModes.map((m) => `${m.mode}: ${m.reason}`).join(' | ');
  const intervenedDelivery = {
    ...delivery,
    status: 'HUMAN_INTERVENTION_REQUIRED',
    approvalStatus: 'HUMAN_INTERVENTION_REQUIRED',
    canApproveDispatch: false,
    requiresHumanIntervention: true,
    failureReason: consolidatedReason || originalFailureReason,
    recoveryReason: null,
    recoveryAttempts: attemptNumber,
    recoveryHistory: [
      ...(delivery.recoveryHistory || []),
      { attempt: attemptNumber, selectedMode: 'NONE', reason: 'Escalated to human intervention', failedModes },
    ],
    safetyNotice: `Delivery cannot currently be completed safely. Human intervention required. (${consolidatedReason})`,
    lastRouteAttemptAt: new Date().toISOString(),
  };

  return {
    outcome: 'HUMAN_INTERVENTION_REQUIRED',
    transportMode: delivery.transportMode || 'ROAD',
    deliveries: [intervenedDelivery],
    updatedVehicles: workingVehicles,
    activeVehicleAssignmentMap: assignedMap,
    usedAlternativeRoad: false,
    usedAlternativeVehicle: false,
    splitCount: 0,
    failedModes,
    summaryReason: intervenedDelivery.safetyNotice,
  };
}
