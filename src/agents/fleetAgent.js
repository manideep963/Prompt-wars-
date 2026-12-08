import { haversineDistanceKm, pointInsideCircle, segmentIntersectsCircle } from '../utils/geo.js';
import { SUPPLY_CATEGORIES } from '../data/sampleData.js';
import { PRIORITY_WEIGHT } from './supplyAgent.js';

const WEIGHT_BY_CATEGORY = Object.fromEntries(
  SUPPLY_CATEGORIES.map((c) => [c.key, c.weightKgPerUnit])
);

export function computePayloadWeightKg(items = {}) {
  return Number(
    Object.entries(items || {})
      .reduce((sum, [key, qty]) => sum + (Number(qty) || 0) * (WEIGHT_BY_CATEGORY[key] || 10), 0)
      .toFixed(1)
  );
}

export function formatTransportModeLabel(vehicleOrMode) {
  if (!vehicleOrMode) return 'Road';
  if (typeof vehicleOrMode === 'object') {
    const mode = vehicleOrMode.transportMode || 'ROAD';
    if (mode === 'WATER') return vehicleOrMode.type === 'SUPPLY_BOAT' ? 'Supply Boat' : 'Rescue Boat';
    if (mode === 'AMPHIBIOUS') return 'Amphibious';
    if (mode === 'AIR') return 'Helicopter';
    return 'Road';
  }
  if (vehicleOrMode === 'WATER') return 'Rescue Boat';
  if (vehicleOrMode === 'AMPHIBIOUS') return 'Amphibious';
  if (vehicleOrMode === 'AIR') return 'Helicopter';
  return 'Road';
}

function takeItemSlice(items, maxUnits) {
  const taken = {};
  const remaining = {};
  let budget = maxUnits;

  for (const [key, rawQty] of Object.entries(items)) {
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

/**
 * Merges computed OSRM + hazard-validated routes onto concrete delivery assignments.
 * Never fabricates straight-line road geometry if OSRM failed or returned invalid coordinates.
 */
export function mergeRoutesIntoDeliveries(
  deliveries = [],
  routesByDeliveryId = {},
  requireApproval = true
) {
  return deliveries.map((del) => {
    const route = routesByDeliveryId[del.id];
    if (!route) return del;

    let nextStatus = del.status;
    let nextApproval = del.approvalStatus;

    if (!route.hasRoadGeometry) {
      nextStatus = 'ROUTE_UNAVAILABLE';
      nextApproval = 'ROUTE_UNAVAILABLE';
    } else if (route.blockedByHazard) {
      nextStatus = 'BLOCKED_NO_SAFE_ROUTE';
      nextApproval = 'BLOCKED_NO_SAFE_ROUTE';
    } else if (del.status !== 'DELIVERED') {
      nextStatus = requireApproval ? 'PENDING_APPROVAL' : 'DISPATCHED';
      nextApproval = requireApproval ? 'AWAITING_HUMAN_APPROVAL' : 'APPROVED';
    }

    return {
      ...del,
      status: nextStatus,
      approvalStatus: nextApproval,
      progressPct: nextStatus === 'DISPATCHED' ? Math.max(12, del.progressPct) : 0,
      hasRoadGeometry: route.hasRoadGeometry,
      geojsonCoordinates: route.hasRoadGeometry ? route.geojsonCoordinates : [],
      coordinateCount: route.coordinateCount || 0,
      distanceKm: route.distanceKm,
      etaMinutes: route.etaMinutes,
      estimatedStraightLineKm: route.estimatedStraightLineKm ?? del.estimatedStraightLineKm,
      routeProvider: route.provider,
      osrmCode: route.osrmCode,
      requestUrl: route.requestUrl,
      osrmError: route.osrmError,
      routeVerification: route.verificationStatus,
      hazardClassification: route.hazardClassification,
      visualState: route.visualState,
      blockedByHazard: Boolean(route.blockedByHazard),
      canApproveDispatch: Boolean(route.canApproveDispatch),
      rejectedRoutesCount: route.rejectedRoutes?.length || 0,
      rejectedRoutes: route.rejectedRoutes || del.rejectedRoutes || [],
      routeSignature: route.routeSignature || del.routeSignature || null,
      failureReason: route.blockedByHazard
        ? 'Route intersects prohibited flood zone.'
        : !route.hasRoadGeometry
          ? `Road routing unavailable (${route.osrmError || route.osrmCode || 'OSRM error'}).`
          : null,
      safetyNotice: route.safetyNotice,
      intersectsActiveHazard: Boolean(route.intersectsActiveHazard),
      debugTrace: route.debugTrace || null,
    };
  });
}

/**
 * 4. Fleet Management Agent (Pure vehicle assignment algorithm)
 * Assigns available vehicles to supply allocation batches based on:
 *  - flood capability (if destination lies inside or corridor crosses WARNING/CRITICAL hazard zone)
 *  - payload capacity (splitting across multiple vehicles if needed)
 *  - proximity to the source supplier hub
 * Preserves each vehicle's actual origin coordinates without overwriting them.
 */
export function assignVehicles({
  allocations = [],
  vehicles = [],
  routes = {},
  suppliers = [],
  reliefCentres = [],
  hazardZones = [],
  requireApproval = false,
}) {
  const supplierMap = new Map(suppliers.map((s) => [s.id, s]));
  const centreMap = new Map(reliefCentres.map((rc) => [rc.id, rc]));
  const activeHazards = hazardZones.filter(
    (z) => z.riskLevel === 'CRITICAL' || z.riskLevel === 'WARNING'
  );

  const workingVehicles = vehicles.map((v) => ({ ...v }));
  const sortedAllocations = [...allocations].sort(
    (a, b) => (PRIORITY_WEIGHT[b.priority] || 0) - (PRIORITY_WEIGHT[a.priority] || 0)
  );

  const deliveries = [];
  const assignments = [];
  const unassigned = [];

  for (const alloc of sortedAllocations) {
    const supplier = supplierMap.get(alloc.supplierId);
    const centre = centreMap.get(alloc.reliefCentreId);
    if (!supplier || !centre) continue;

    const routeKey = `${alloc.supplierId}->${alloc.reliefCentreId}`;
    const preRoute = routes[routeKey];

    const requiresFloodCapable = Boolean(
      preRoute?.intersectsActiveHazard ||
        activeHazards.some(
          (z) =>
            pointInsideCircle(centre, z.center, z.radiusKm) ||
            segmentIntersectsCircle(supplier, centre, z.center, z.radiusKm)
        )
    );

    let remainingUnits = alloc.totalUnits;
    let remainingItems = { ...alloc.items };
    let splitIndex = 0;

    while (remainingUnits > 0) {
      const availableGroundPool = workingVehicles.filter((v) => {
        if (v.status !== 'AVAILABLE') return false;
        const mode = v.transportMode || 'ROAD';
        return mode === 'ROAD' || mode === 'AMPHIBIOUS';
      });
      const roadFirstPool = availableGroundPool.filter(
        (v) => (v.transportMode || 'ROAD') === 'ROAD' && (!requiresFloodCapable || v.floodCapable)
      );
      const floodCapableFallback = availableGroundPool.filter(
        (v) => !requiresFloodCapable || v.floodCapable
      );
      const eligiblePool = roadFirstPool.length > 0 ? roadFirstPool : floodCapableFallback;

      if (eligiblePool.length === 0) {
        unassigned.push({
          allocationId: alloc.id,
          requestId: alloc.requestId,
          reliefCentreId: alloc.reliefCentreId,
          remainingUnits,
          reason: requiresFloodCapable
            ? 'NO_FLOOD_CAPABLE_VEHICLE_AVAILABLE'
            : 'NO_AVAILABLE_VEHICLES',
        });
        break;
      }

      const ranked = [...eligiblePool].sort((a, b) => {
        const aFits = a.capacityUnits >= remainingUnits ? 1 : 0;
        const bFits = b.capacityUnits >= remainingUnits ? 1 : 0;
        if (aFits !== bFits) return bFits - aFits;

        if (aFits === 1 && bFits === 1) {
          const distA = haversineDistanceKm(a, supplier);
          const distB = haversineDistanceKm(b, supplier);
          if (Math.abs(distA - distB) > 2) return distA - distB;
          return a.capacityUnits - b.capacityUnits;
        }

        if (b.capacityUnits !== a.capacityUnits) return b.capacityUnits - a.capacityUnits;
        return haversineDistanceKm(a, supplier) - haversineDistanceKm(b, supplier);
      });

      const chosen = ranked[0];
      const loadUnits = Math.min(remainingUnits, chosen.capacityUnits);
      const { taken, remaining } = takeItemSlice(remainingItems, loadUnits);

      splitIndex += 1;
      const deliveryId = `DLV-${alloc.requestId.replace('REQ-', '')}-${chosen.id}-${splitIndex}`;

      // Keep vehicle's real origin coordinates intact
      const originCoords = { lat: chosen.lat, lng: chosen.lng };
      const pickupCoords = { lat: supplier.lat, lng: supplier.lng };
      const destinationCoords = { lat: centre.lat, lng: centre.lng };

      chosen.status = requireApproval ? 'RESERVED_PENDING_APPROVAL' : 'DISPATCHED';
      chosen.assignedDeliveryId = deliveryId;

      const estimatedStraightLineKm = Number(
        (
          haversineDistanceKm(originCoords, pickupCoords) +
          haversineDistanceKm(pickupCoords, destinationCoords)
        ).toFixed(2)
      );

      const hasPreRoute = Boolean(preRoute?.hasRoadGeometry && preRoute?.geojsonCoordinates?.length >= 2);

      const delivery = {
        id: deliveryId,
        allocationId: alloc.id,
        requestId: alloc.requestId,
        vehicleId: chosen.id,
        vehicleCallsign: chosen.callsign,
        vehicleType: chosen.typeLabel,
        transportMode: chosen.transportMode || 'ROAD',
        transportCategory: chosen.transportCategory || chosen.typeLabel,
        transportModeLabel: formatTransportModeLabel(chosen),
        floodCapable: chosen.floodCapable,
        trackingMode: chosen.trackingMode || 'SIMULATED_GPS',
        originCoords,
        pickupCoords,
        supplierId: alloc.supplierId,
        supplierName: supplier.name,
        reliefCentreId: alloc.reliefCentreId,
        reliefCentreName: centre.name,
        destinationCoords,
        priority: alloc.priority,
        isSimulated: Boolean(alloc.isSimulated),
        items: taken,
        totalUnits: loadUnits,
        payloadWeightKg: computePayloadWeightKg(taken),
        recoveryAttempts: 0,
        recoveryHistory: [],
        failureReason: null,
        recoveryReason: null,
        requiresHumanIntervention: false,
        status: requireApproval ? 'PENDING_APPROVAL' : 'DISPATCHED',
        approvalStatus: requireApproval ? 'AWAITING_HUMAN_APPROVAL' : 'APPROVED',
        progressPct: requireApproval ? 0 : 12,
        hasRoadGeometry: hasPreRoute,
        geojsonCoordinates: hasPreRoute ? preRoute.geojsonCoordinates : [],
        coordinateCount: hasPreRoute ? preRoute.geojsonCoordinates.length : 0,
        distanceKm: hasPreRoute ? preRoute.distanceKm : null,
        etaMinutes: hasPreRoute ? preRoute.etaMinutes : null,
        estimatedStraightLineKm,
        routeProvider: preRoute?.provider || 'PENDING_OSRM_CALCULATION',
        routeVerification: preRoute?.verificationStatus || 'UNVERIFIED_FIELD_CONDITIONS',
        hazardClassification: preRoute?.hazardClassification || 'UNVERIFIED_ROUTE',
        visualState: preRoute?.visualState || (hasPreRoute ? 'UNVERIFIED' : 'UNAVAILABLE'),
        blockedByHazard: Boolean(preRoute?.blockedByHazard),
        canApproveDispatch: preRoute ? Boolean(preRoute.canApproveDispatch) : true,
        rejectedRoutesCount: preRoute?.rejectedRoutes?.length || 0,
        safetyNotice:
          preRoute?.safetyNotice ||
          'Awaiting OSRM road route calculation and hazard polygon validation.',
        intersectsActiveHazard: Boolean(preRoute?.intersectsActiveHazard || requiresFloodCapable),
        createdAt: new Date().toISOString(),
      };

      deliveries.push(delivery);
      assignments.push({
        deliveryId,
        vehicleId: chosen.id,
        callsign: chosen.callsign,
        originCoords,
        destinationId: centre.id,
        destinationCoords,
        allocationId: alloc.id,
        loadUnits,
        requiresFloodCapable,
      });

      remainingUnits -= loadUnits;
      remainingItems = remaining;
    }
  }

  return {
    deliveries,
    assignments,
    unassigned,
    updatedVehicles: workingVehicles,
  };
}

export function runFleetManagementAgent({
  allocations,
  vehicles,
  routes = {},
  suppliers,
  reliefCentres,
  hazardZones,
  requireApproval = true,
}) {
  const startedAt = Date.now();
  const availableBefore = vehicles.filter((v) => v.status === 'AVAILABLE').length;

  const result = assignVehicles({
    allocations,
    vehicles,
    routes,
    suppliers,
    reliefCentres,
    hazardZones,
    requireApproval,
  });

  const durationMs = Math.max(10, Date.now() - startedAt);
  const assignedVehiclesCount = result.assignments.length;
  const remainingAvailable = result.updatedVehicles.filter((v) => v.status === 'AVAILABLE').length;
  const logEntry = {
    id: `LOG-FLT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    agent: 'Fleet Management Agent',
    category: 'FLEET',
    status: result.unassigned.length > 0 ? 'WARNING' : 'COMPLETED',
    durationMs,
    dataOrigin: 'LOCAL FLEET TELEMETRY (SIMULATED GPS)',
    inputSummary: `${allocations.length} allocation batches, ${availableBefore}/${vehicles.length} available vehicles`,
    outputSummary: `Assigned ${result.deliveries.length} vehicle mission(s) (${result.assignments.reduce(
      (s, a) => s + a.loadUnits,
      0
    )} units); ${result.unassigned.length} unassigned remainder(s).`,
    details: {
      vehiclesEvaluated: availableBefore,
      totalFleetCount: vehicles.length,
      vehiclesAssigned: assignedVehiclesCount,
      vehiclesRemainingAvailable: remainingAvailable,
      assignmentsBlocked: result.unassigned.length,
      totalUnitsAssigned: result.assignments.reduce((s, a) => s + a.loadUnits, 0),
      assignedVehicleIds: result.assignments.map((a) => `${a.callsign} (${a.loadUnits}u)`),
    },
  };

  return {
    ...result,
    logEntry,
  };
}
