import { computeRouteForAssignment } from './routeAgent.js';
import { allocateSupplies } from './supplyAgent.js';
import { assignVehicles } from './fleetAgent.js';
import { recoverBlockedDelivery } from './recoveryEngine.js';
import { SIMULATED_WATER_CORRIDORS } from '../data/sampleData.js';
import { requestOsrmRoutes } from '../services/apiService.js';

export function isActiveTransitStatus(status) {
  return status === 'DISPATCHED' || status === 'EN_ROUTE' || status === 'AT_CHECKPOINT';
}

export function isVerifiedRouteState(verification) {
  return (
    verification === 'VERIFIED' ||
    verification === 'SIMULATED_WATERWAY_VERIFIED' ||
    verification === 'SIMULATED_AMPHIBIOUS_VERIFIED' ||
    verification === 'SIMULATED_AIR_AWAITING_AUTHORISATION'
  );
}

/**
 * Advances an already-dispatched IN_TRANSIT delivery step by step until DELIVERED.
 * Uses mode-appropriate progress increments (faster for simulated AIR, deliberate for WATER).
 * Never advances unapproved, blocked, unavailable, or intervention-required deliveries.
 */
export function advanceDeliveryRecord(del) {
  if (!del || !isActiveTransitStatus(del.status)) {
    return del;
  }
  const mode = del.transportMode || 'ROAD';
  if (mode === 'AIR') {
    if (del.progressPct < 55) return { ...del, status: 'EN_ROUTE', progressPct: 55 };
    if (del.progressPct < 90) return { ...del, status: 'AT_CHECKPOINT', progressPct: 90 };
    return { ...del, status: 'DELIVERED', progressPct: 100 };
  }
  if (mode === 'WATER') {
    if (del.progressPct < 38) return { ...del, status: 'EN_ROUTE', progressPct: 38 };
    if (del.progressPct < 74) return { ...del, status: 'AT_CHECKPOINT', progressPct: 74 };
    return { ...del, status: 'DELIVERED', progressPct: 100 };
  }
  if (del.progressPct < 45) {
    return { ...del, status: 'EN_ROUTE', progressPct: 45 };
  }
  if (del.progressPct < 78) {
    return { ...del, status: 'AT_CHECKPOINT', progressPct: 78 };
  }
  return { ...del, status: 'DELIVERED', progressPct: 100 };
}

/**
 * Shared route recalculation & hazard-polygon validation used by BOTH:
 *  - Individual Retry button
 *  - Functional Auto Transit workflow (Step 4)
 *
 * Never deducts inventory, never duplicates allocations, and never fabricates
 * straight-line road routes when OSRM fails.
 */
export async function recalculateDeliveryRoute({
  delivery,
  vehicles = [],
  hazardZones = [],
  osrmFetcher = requestOsrmRoutes,
}) {
  const assignedVehicle = vehicles.find((v) => v.id === delivery.vehicleId);
  const latestOrigin = assignedVehicle
    ? { lat: assignedVehicle.lat, lng: assignedVehicle.lng }
    : delivery.originCoords;

  const previousSignatures = [
    delivery.routeSignature,
    ...(delivery.rejectedRoutes || []).map((r) => r.signature),
  ].filter(Boolean);

  const route = await computeRouteForAssignment({
    vehicleId: delivery.vehicleId,
    origin: latestOrigin,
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

  // Case 1: OSRM service unavailable or failed -> preserve previous route reference, never fake straight line
  if (!route.hasRoadGeometry) {
    const hadPreviousRoad = Boolean(
      delivery.hasRoadGeometry &&
        Array.isArray(delivery.geojsonCoordinates) &&
        delivery.geojsonCoordinates.length >= 2
    );

    const updatedDelivery = {
      ...delivery,
      originCoords: latestOrigin,
      routeStatus: 'ROUTING_SERVICE_UNAVAILABLE',
      routeVerification: 'ROUTING_SERVICE_UNAVAILABLE',
      osrmCode: route.osrmCode,
      osrmError: route.osrmError || 'Routing service unavailable',
      requestUrl: route.requestUrl,
      // Keep previous road geometry only if it was real road geometry; otherwise keep []
      hasRoadGeometry: hadPreviousRoad,
      geojsonCoordinates: hadPreviousRoad ? delivery.geojsonCoordinates : [],
      visualState: hadPreviousRoad ? delivery.visualState : 'UNAVAILABLE',
      canApproveDispatch: false,
      status: hadPreviousRoad && delivery.blockedByHazard ? 'BLOCKED_NO_SAFE_ROUTE' : 'ROUTE_UNAVAILABLE',
      approvalStatus: 'ROUTE_UNAVAILABLE',
      safetyNotice: `Routing service unavailable (${
        route.osrmError || route.osrmCode
      }). Retry route calculation later.`,
      lastRouteAttemptAt: new Date().toISOString(),
    };

    return {
      outcome: 'UNAVAILABLE',
      usedAlternative: false,
      route,
      updatedDelivery,
      logEntry: {
        id: `LOG-RTRY-${Date.now()}-${delivery.id}`,
        timestamp: new Date().toISOString(),
        agent: 'Route Intelligence Agent',
        category: 'ROUTES',
        status: 'WARNING',
        durationMs: 25,
        dataOrigin: 'OSRM ROUTE RETRY',
        inputSummary: `Recalculate road route for ${delivery.vehicleCallsign} -> ${delivery.reliefCentreId}`,
        outputSummary: `Routing service unavailable (${route.osrmError || route.osrmCode}); preserved existing assignment without modifying inventory.`,
        details: {
          routesCalculated: 1,
          validRoadRoutes: 0,
          hazardIntersections: 0,
          dispatchBlocked: 0,
          routesUnavailable: 1,
          routeBreakdown: [
            {
              vehicleId: delivery.vehicleId,
              destinationId: delivery.reliefCentreId,
              osrmCode: route.osrmCode,
              coordinateCount: 0,
              distanceKm: null,
              etaMinutes: null,
              hazardIntersectionCount: 0,
              verificationStatus: 'ROUTING_SERVICE_UNAVAILABLE',
              osrmError: route.osrmError,
            },
          ],
        },
      },
    };
  }

  // Case 2: All OSRM routes intersect prohibited hazard zones -> keep BLOCKED, preserve assignment
  if (route.blockedByHazard) {
    const updatedDelivery = {
      ...delivery,
      originCoords: latestOrigin,
      status: 'BLOCKED_NO_SAFE_ROUTE',
      approvalStatus: 'BLOCKED_NO_SAFE_ROUTE',
      progressPct: 0,
      hasRoadGeometry: true,
      geojsonCoordinates: route.geojsonCoordinates,
      coordinateCount: route.coordinateCount,
      distanceKm: route.distanceKm,
      etaMinutes: route.etaMinutes,
      routeProvider: route.provider,
      osrmCode: route.osrmCode,
      requestUrl: route.requestUrl,
      osrmError: null,
      routeStatus: 'BLOCKED',
      routeVerification: 'NO_VERIFIED_SAFE_ROUTE',
      hazardClassification: route.hazardClassification,
      visualState: 'HAZARD',
      blockedByHazard: true,
      canApproveDispatch: false,
      rejectedRoutesCount: route.rejectedRoutes?.length || 1,
      rejectedRoutes: route.rejectedRoutes || [],
      intersectsActiveHazard: true,
      safetyNotice: `No verified safe alternative found — ${route.safetyNotice}`,
      debugTrace: route.debugTrace,
      lastRouteAttemptAt: new Date().toISOString(),
    };

    return {
      outcome: 'BLOCKED',
      usedAlternative: false,
      route,
      updatedDelivery,
      logEntry: {
        id: `LOG-RTRY-${Date.now()}-${delivery.id}`,
        timestamp: new Date().toISOString(),
        agent: 'Route Intelligence Agent',
        category: 'ROUTES',
        status: 'WARNING',
        durationMs: 30,
        dataOrigin: 'OSRM HAZARD REVALIDATION',
        inputSummary: `Recalculate road route for ${delivery.vehicleCallsign} (${latestOrigin.lat.toFixed(
          4
        )}, ${latestOrigin.lng.toFixed(4)}) -> ${delivery.reliefCentreId}`,
        outputSummary: `No verified safe alternative found; ${
          route.rejectedRoutes?.length || 1
        } road route(s) intersected prohibited flood zones.`,
        details: {
          routesCalculated: 1,
          validRoadRoutes: 1,
          hazardIntersections: route.rejectedRoutes?.length || 1,
          dispatchBlocked: 1,
          routesUnavailable: 0,
          routeBreakdown: [
            {
              vehicleId: delivery.vehicleId,
              destinationId: delivery.reliefCentreId,
              osrmCode: route.osrmCode,
              coordinateCount: route.coordinateCount,
              distanceKm: route.distanceKm,
              etaMinutes: route.etaMinutes,
              hazardIntersectionCount: route.debugTrace?.hazardIntersectionCount ?? 1,
              verificationStatus: 'NO_VERIFIED_SAFE_ROUTE',
              osrmError: null,
            },
          ],
        },
      },
    };
  }

  // Case 3: Valid hazard-clear OSRM road route found -> set VERIFIED & AWAITING_APPROVAL
  const usedAlternative = route.provider === 'OSRM_ALTERNATIVE_ROUTE' || (route.rejectedRoutes?.length || 0) > 0;
  const updatedDelivery = {
    ...delivery,
    originCoords: latestOrigin,
    status: 'PENDING_APPROVAL',
    approvalStatus: 'AWAITING_APPROVAL',
    progressPct: 0,
    hasRoadGeometry: true,
    geojsonCoordinates: route.geojsonCoordinates,
    coordinateCount: route.coordinateCount,
    distanceKm: route.distanceKm,
    etaMinutes: route.etaMinutes,
    routeProvider: route.provider,
    osrmCode: route.osrmCode,
    requestUrl: route.requestUrl,
    osrmError: null,
    routeStatus: 'VERIFIED',
    routeVerification: 'VERIFIED',
    hazardClassification: usedAlternative ? 'ALTERNATIVE_VERIFIED' : 'HAZARD_CLEAR_VERIFIED',
    visualState: 'VERIFIED',
    blockedByHazard: false,
    canApproveDispatch: true,
    rejectedRoutesCount: route.rejectedRoutes?.length || 0,
    rejectedRoutes: route.rejectedRoutes || [],
    intersectsActiveHazard: false,
    safetyNotice: usedAlternative
      ? `Verified alternative OSRM road route selected (${route.rejectedRoutes.length} hazard path(s) rejected). Ready for human approval.`
      : 'Verified against active hazard polygons via OSRM road network. Ready for human approval.',
    debugTrace: route.debugTrace,
    lastRouteAttemptAt: new Date().toISOString(),
  };

  return {
    outcome: 'VERIFIED',
    usedAlternative,
    route,
    updatedDelivery,
    logEntry: {
      id: `LOG-RTRY-${Date.now()}-${delivery.id}`,
      timestamp: new Date().toISOString(),
      agent: 'Route Intelligence Agent',
      category: 'ROUTES',
      status: 'COMPLETED',
      durationMs: 30,
      dataOrigin: 'OSRM ROUTE RECALCULATION',
      inputSummary: `Recalculate road route for ${delivery.vehicleCallsign} -> ${delivery.reliefCentreId}`,
      outputSummary: `${
        usedAlternative ? 'Alternative road route verified' : 'Road route verified'
      } (${route.distanceKm} km, ${route.coordinateCount} pts); status updated to AWAITING_APPROVAL.`,
      details: {
        routesCalculated: 1,
        validRoadRoutes: 1,
        hazardIntersections: route.rejectedRoutes?.length || 0,
        dispatchBlocked: 0,
        routesUnavailable: 0,
        routeBreakdown: [
          {
            vehicleId: delivery.vehicleId,
            destinationId: delivery.reliefCentreId,
            osrmCode: route.osrmCode,
            coordinateCount: route.coordinateCount,
            distanceKm: route.distanceKm,
            etaMinutes: route.etaMinutes,
            hazardIntersectionCount: route.rejectedRoutes?.length || 0,
            verificationStatus: 'VERIFIED',
            osrmError: null,
          },
        ],
      },
    },
  };
}

/**
 * Validates and dispatches a single eligible delivery upon explicit human approval.
 * Enforces:
 *  1. Route is verified & non-blocked
 *  2. Vehicle is available/reserved for this delivery and not IN_TRANSIT elsewhere
 *  3. Supplies remain allocated (> 0 units)
 */
export function approveAndDispatchDelivery({ deliveryId, deliveries = [], vehicles = [] }) {
  const target = deliveries.find((d) => d.id === deliveryId);
  if (!target) {
    return { ok: false, error: 'Delivery assignment not found.' };
  }
  if (target.blockedByHazard || target.status === 'BLOCKED_NO_SAFE_ROUTE') {
    return { ok: false, error: 'Blocked hazard route cannot be approved for dispatch.' };
  }
  if (target.requiresHumanIntervention || target.status === 'HUMAN_INTERVENTION_REQUIRED') {
    return {
      ok: false,
      error: 'Delivery requires human intervention; no safe automated route or transport mode verified.',
    };
  }
  const hasGeometry =
    Boolean(target.hasRoadGeometry || target.hasRouteGeometry) &&
    Array.isArray(target.geojsonCoordinates) &&
    target.geojsonCoordinates.length >= 2;
  if (!hasGeometry || target.status === 'ROUTE_UNAVAILABLE') {
    return { ok: false, error: 'Delivery has no verified route geometry.' };
  }
  if (target.status !== 'PENDING_APPROVAL' || !target.canApproveDispatch) {
    return { ok: false, error: 'Delivery is not in an approvable state.' };
  }
  if (!target.totalUnits || target.totalUnits <= 0) {
    return { ok: false, error: 'Delivery has no allocated supplies.' };
  }

  const vehicle = vehicles.find((v) => v.id === target.vehicleId);
  if (!vehicle) {
    return { ok: false, error: `Assigned vehicle ${target.vehicleId} not found.` };
  }
  const conflictingTransit = deliveries.some(
    (other) =>
      other.id !== target.id &&
      other.vehicleId === target.vehicleId &&
      isActiveTransitStatus(other.status)
  );
  if (
    conflictingTransit ||
    (vehicle.status !== 'AVAILABLE' && vehicle.status !== 'RESERVED_PENDING_APPROVAL')
  ) {
    return {
      ok: false,
      error: `Vehicle ${vehicle.callsign} is not available (status: ${vehicle.status}).`,
    };
  }

  const approvedDelivery = {
    ...target,
    status: 'DISPATCHED',
    approvalStatus: 'APPROVED',
    progressPct: 12,
    dispatchedAt: new Date().toISOString(),
  };

  const updatedDeliveries = deliveries.map((d) => (d.id === deliveryId ? approvedDelivery : d));
  const updatedVehicles = vehicles.map((v) =>
    v.id === vehicle.id
      ? {
          ...v,
          status: 'IN_TRANSIT',
          assignedDeliveryId: deliveryId,
        }
      : v
  );

  const logEntry = {
    id: `LOG-APR-${Date.now()}-${deliveryId}`,
    timestamp: new Date().toISOString(),
    agent: 'Human Approval',
    category: 'APPROVALS',
    status: 'COMPLETED',
    durationMs: 2,
    dataOrigin: 'COMMANDER APPROVAL',
    inputSummary: `Validated route (${target.routeVerification}), vehicle (${vehicle.callsign}), and ${target.totalUnits} allocated units`,
    outputSummary: `Approved & dispatched ${vehicle.callsign} (IN_TRANSIT) to ${target.reliefCentreName}.`,
    details: {
      approvalState: 'APPROVED',
      vehicle: `${vehicle.callsign} (${vehicle.id})`,
      destination: `${target.reliefCentreName} (${target.reliefCentreId})`,
      supplies: `${target.totalUnits} units`,
      routeVerification: target.routeVerification,
    },
  };

  return {
    ok: true,
    error: null,
    approvedDelivery,
    updatedDeliveries,
    updatedVehicles,
    logEntry,
  };
}

/**
 * Intelligent Retry / Delivery Recovery handler for individual deliveries.
 * Runs road avoidance first, then cascades through alternate road vehicles,
 * water transport, amphibious vehicles, air transport, or human intervention.
 */
export async function recoverSingleDeliveryWorkflow({
  delivery,
  deliveries = [],
  vehicles = [],
  suppliers = [],
  reliefCentres = [],
  hazardZones = [],
  weather = null,
  waterCorridors = SIMULATED_WATER_CORRIDORS,
  osrmFetcher = requestOsrmRoutes,
}) {
  const activeMap = new Map();
  for (const d of deliveries) {
    if (d.id !== delivery.id && d.vehicleId && (isActiveTransitStatus(d.status) || d.status === 'PENDING_APPROVAL')) {
      activeMap.set(d.vehicleId, d.id);
    }
  }

  const recovery = await recoverBlockedDelivery({
    delivery,
    vehicles,
    suppliers,
    reliefCentres,
    hazardZones,
    weather,
    waterCorridors,
    activeVehicleAssignmentMap: activeMap,
    osrmFetcher,
  });

  const updatedDeliveries = deliveries.flatMap((d) =>
    d.id === delivery.id ? recovery.deliveries : [d]
  );

  const primaryOut = recovery.deliveries[0];
  const isRecovered = recovery.outcome === 'RECOVERED';
  const modeLabel = primaryOut?.transportModeLabel || recovery.transportMode || 'Road';

  const logEntry = {
    id: `LOG-REC-${Date.now()}-${delivery.id}`,
    timestamp: new Date().toISOString(),
    agent: isRecovered ? 'Transport Selection Engine' : 'Route Intelligence Agent',
    category: recovery.transportMode === 'ROAD' ? 'ROUTES' : 'FLEET',
    status: isRecovered ? 'COMPLETED' : 'WARNING',
    durationMs: 35,
    isSimulated: Boolean(primaryOut?.isSimulatedRoute || primaryOut?.isSimulated),
    dataOrigin: isRecovered ? `MULTI-MODAL RECOVERY (${recovery.transportMode})` : 'RECOVERY ESCALATION',
    inputSummary: `Evaluate feasible routes & transport modes for ${delivery.id} -> ${delivery.reliefCentreId}`,
    outputSummary: isRecovered
      ? `Prepared ${recovery.deliveries.length} delivery assignment(s) via ${modeLabel} (${primaryOut.vehicleCallsign}). ${recovery.summaryReason}`
      : `Delivery cannot currently be completed safely. Human intervention required. (${primaryOut?.failureReason || ''})`,
    details: {
      recoveryOutcome: recovery.outcome,
      transportMode: recovery.transportMode,
      modeLabel,
      vehiclesAssigned: recovery.deliveries.length,
      failedModes: recovery.failedModes,
      routeBreakdown: recovery.deliveries.map((d) => ({
        deliveryId: d.id,
        vehicleId: d.vehicleId,
        destinationId: d.reliefCentreId,
        transportMode: d.transportMode,
        distanceKm: d.distanceKm,
        etaMinutes: d.etaMinutes,
        verificationStatus: d.routeVerification,
      })),
    },
  };

  return {
    outcome: recovery.outcome,
    transportMode: recovery.transportMode,
    preparedDeliveries: recovery.deliveries,
    updatedDeliveries,
    updatedVehicles: recovery.updatedVehicles,
    logEntry,
  };
}

/**
 * PART 5: Functional Multi-Modal Auto Transit Preparation Workflow
 * Inspects pending deliveries & open requests, prevents duplicate inventory deductions
 * and double vehicle bookings, runs the Delivery Recovery Engine (Road -> Alt Road ->
 * Water -> Amphibious -> Air -> Human Intervention), and stages eligible missions at
 * AWAITING_APPROVAL (mandatory human approval before dispatch).
 */
/**
 * @param {object} params
 * @param {any[]} [params.deliveries]
 * @param {any[]} [params.vehicles]
 * @param {any[]} [params.suppliers]
 * @param {any[]} [params.requests]
 * @param {any[]} [params.reliefCentres]
 * @param {any[]} [params.hazardZones]
 * @param {any} [params.weather]
 * @param {any[]} [params.waterCorridors]
 * @param {any} [params.osrmFetcher]
 * @param {(progress: { step: number, label: string, processed?: number, total?: number }) => void} [params.onProgress]
 */
export async function runAutoTransitWorkflow({
  deliveries = [],
  vehicles = [],
  suppliers = [],
  requests = [],
  reliefCentres = [],
  hazardZones = [],
  weather = null,
  waterCorridors = SIMULATED_WATER_CORRIDORS,
  osrmFetcher = requestOsrmRoutes,
  onProgress = () => {},
}) {
  const startedAt = Date.now();

  let workingSuppliers = suppliers.map((s) => ({ ...s, inventory: { ...s.inventory } }));
  let workingRequests = requests.map((r) => ({ ...r }));
  let workingVehicles = vehicles.map((v) => ({ ...v }));
  let workingDeliveries = deliveries.map((d) => ({ ...d }));

  const summary = {
    deliveriesProcessed: 0,
    roadRoutesVerified: 0,
    routesVerified: 0,
    waterAssignmentsPrepared: 0,
    amphibiousAssignmentsPrepared: 0,
    airAssignmentsPrepared: 0,
    alternativeVehiclesAssigned: 0,
    vehiclesAssigned: 0,
    alternativeRoutesFound: 0,
    awaitingApproval: 0,
    deliveriesStillBlocked: 0,
    humanInterventionRequired: 0,
    couldNotPrepare: 0,
    unfulfilledRequestsCount: 0,
  };

  onProgress({ step: 1, label: 'Inspecting pending deliveries & requests', processed: 0, total: 0 });

  // Step 2: Allocate only open/unallocated requests (never re-deduct already allocated deliveries)
  const openRequests = workingRequests.filter(
    (r) => r.status === 'PENDING' || r.status === 'PARTIAL'
  );
  if (openRequests.length > 0) {
    onProgress({
      step: 2,
      label: 'Validating available supplies for open requests',
      processed: 0,
      total: openRequests.length,
    });
    const supplyOut = allocateSupplies({
      requests: workingRequests,
      suppliers: workingSuppliers,
      reliefCentres,
    });
    workingSuppliers = supplyOut.updatedSuppliers;
    workingRequests = supplyOut.updatedRequests;
    summary.unfulfilledRequestsCount = supplyOut.shortfalls.length;

    if (supplyOut.allocations.length > 0) {
      onProgress({
        step: 3,
        label: 'Assigning available vehicles to newly allocated supplies',
        processed: 0,
        total: supplyOut.allocations.length,
      });
      const fleetOut = assignVehicles({
        allocations: supplyOut.allocations,
        vehicles: workingVehicles,
        suppliers: workingSuppliers,
        reliefCentres,
        hazardZones,
        requireApproval: true,
      });
      workingVehicles = fleetOut.updatedVehicles;
      summary.alternativeVehiclesAssigned += fleetOut.assignments.length;
      summary.vehiclesAssigned += fleetOut.assignments.length;
      summary.couldNotPrepare += fleetOut.unassigned.length;
      workingDeliveries = [...fleetOut.deliveries, ...workingDeliveries];
    }
  }

  // Track active vehicle reservations (IN_TRANSIT + already-verified PENDING_APPROVAL)
  let activeVehicleAssignmentMap = new Map();
  for (const d of workingDeliveries) {
    if (d.vehicleId && (isActiveTransitStatus(d.status) || d.status === 'PENDING_APPROVAL')) {
      activeVehicleAssignmentMap.set(d.vehicleId, d.id);
    }
  }

  const candidateIds = workingDeliveries
    .filter((d) => !isActiveTransitStatus(d.status) && d.status !== 'DELIVERED')
    .map((d) => d.id);
  const totalToProcess = candidateIds.length;
  const recoveryLogs = [];

  for (let i = 0; i < candidateIds.length; i++) {
    const targetId = candidateIds[i];
    const del = workingDeliveries.find((d) => d.id === targetId);
    if (!del) continue;

    summary.deliveriesProcessed += 1;

    onProgress({
      step: 4,
      label: `Evaluating multi-modal recovery & route options (${del.reliefCentreId})`,
      processed: i + 1,
      total: totalToProcess,
    });

    // Idempotency guard: if delivery is already verified & awaiting approval with a valid reserved vehicle, keep as-is
    const assignedVeh = workingVehicles.find((v) => v.id === del.vehicleId);
    const alreadyPreparedSafely =
      del.status === 'PENDING_APPROVAL' &&
      del.canApproveDispatch &&
      !del.blockedByHazard &&
      isVerifiedRouteState(del.routeVerification) &&
      assignedVeh &&
      assignedVeh.status !== 'MAINTENANCE' &&
      assignedVeh.status !== 'IN_TRANSIT' &&
      assignedVeh.capacityUnits >= del.totalUnits;

    if (alreadyPreparedSafely) {
      const mode = del.transportMode || 'ROAD';
      if (mode === 'WATER') summary.waterAssignmentsPrepared += 1;
      else if (mode === 'AMPHIBIOUS') summary.amphibiousAssignmentsPrepared += 1;
      else if (mode === 'AIR') summary.airAssignmentsPrepared += 1;
      else {
        summary.roadRoutesVerified += 1;
        summary.routesVerified += 1;
      }
      summary.awaitingApproval += 1;
      continue;
    }

    if (!del.totalUnits || del.totalUnits <= 0) {
      const badDel = {
        ...del,
        status: 'HUMAN_INTERVENTION_REQUIRED',
        requiresHumanIntervention: true,
        canApproveDispatch: false,
        failureReason: 'No allocated supplies found for delivery.',
        safetyNotice: 'Delivery cannot currently be completed safely. Human intervention required.',
      };
      workingDeliveries = workingDeliveries.map((item) => (item.id === del.id ? badDel : item));
      summary.humanInterventionRequired += 1;
      summary.couldNotPrepare += 1;
      continue;
    }

    const recovery = await recoverBlockedDelivery({
      delivery: del,
      vehicles: workingVehicles,
      suppliers: workingSuppliers,
      reliefCentres,
      hazardZones,
      weather,
      waterCorridors,
      activeVehicleAssignmentMap,
      osrmFetcher,
    });

    workingVehicles = recovery.updatedVehicles;
    activeVehicleAssignmentMap = recovery.activeVehicleAssignmentMap;
    workingDeliveries = workingDeliveries.flatMap((item) =>
      item.id === del.id ? recovery.deliveries : [item]
    );

    if (recovery.outcome === 'RECOVERED') {
      if (recovery.usedAlternativeRoad) summary.alternativeRoutesFound += 1;
      if (recovery.usedAlternativeVehicle) {
        summary.alternativeVehiclesAssigned += recovery.deliveries.length;
        summary.vehiclesAssigned += recovery.deliveries.length;
      }

      for (const prep of recovery.deliveries) {
        summary.awaitingApproval += 1;
        if (prep.transportMode === 'WATER') summary.waterAssignmentsPrepared += 1;
        else if (prep.transportMode === 'AMPHIBIOUS') summary.amphibiousAssignmentsPrepared += 1;
        else if (prep.transportMode === 'AIR') summary.airAssignmentsPrepared += 1;
        else {
          summary.roadRoutesVerified += 1;
          summary.routesVerified += 1;
        }
      }

      if (recovery.transportMode !== 'ROAD' || recovery.usedAlternativeVehicle) {
        recoveryLogs.push({
          id: `LOG-MMOD-${Date.now()}-${del.id}`,
          timestamp: new Date().toISOString(),
          agent: 'Transport Selection Engine',
          category: 'FLEET',
          status: 'COMPLETED',
          durationMs: 25,
          isSimulated: Boolean(recovery.deliveries[0]?.isSimulatedRoute),
          dataOrigin: `RECOVERY ENGINE (${recovery.transportMode})`,
          inputSummary: `Blocked mission ${del.id} -> ${del.reliefCentreId}`,
          outputSummary: recovery.summaryReason,
          details: {
            transportMode: recovery.transportMode,
            splitDeliveries: recovery.deliveries.length,
            failedModes: recovery.failedModes,
          },
        });
      }
    } else {
      summary.deliveriesStillBlocked += 1;
      summary.humanInterventionRequired += 1;
      summary.couldNotPrepare += 1;
      recoveryLogs.push({
        id: `LOG-HINTR-${Date.now()}-${del.id}`,
        timestamp: new Date().toISOString(),
        agent: 'Transport Selection Engine',
        category: 'ROUTES',
        status: 'WARNING',
        durationMs: 20,
        dataOrigin: 'HUMAN INTERVENTION REQUIRED',
        inputSummary: `Blocked mission ${del.id} -> ${del.reliefCentreId}`,
        outputSummary: `Delivery cannot currently be completed safely. Human intervention required. (${recovery.failedModes.map((m) => `${m.mode}: ${m.reason}`).join('; ')})`,
        details: {
          failedModes: recovery.failedModes,
        },
      });
    }
  }

  onProgress({
    step: 6,
    label: 'Staged feasible deliveries for mandatory human approval',
    processed: totalToProcess,
    total: totalToProcess,
  });

  const durationMs = Math.max(20, Date.now() - startedAt);
  const coordinatorLog = {
    id: `LOG-AT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    agent: 'Emergency Coordinator',
    category: 'EMERGENCY',
    status: summary.humanInterventionRequired > 0 || summary.deliveriesStillBlocked > 0 ? 'WARNING' : 'COMPLETED',
    durationMs,
    dataOrigin: 'MULTI-MODAL AUTO TRANSIT WORKFLOW',
    inputSummary: `Evaluated ${totalToProcess} pending delivery(s) and ${openRequests.length} open request(s)`,
    outputSummary: `Prepared ${summary.awaitingApproval} delivery(s) for human approval (Road: ${summary.roadRoutesVerified}, Water: ${summary.waterAssignmentsPrepared}, Amphibious: ${summary.amphibiousAssignmentsPrepared}, Air: ${summary.airAssignmentsPrepared}); ${summary.humanInterventionRequired} require human intervention.`,
    details: {
      agentsExecuted: 4,
      agentsSuccessful: 4 - (summary.humanInterventionRequired > 0 ? 1 : 0),
      agentsWithWarningsOrErrors: summary.humanInterventionRequired > 0 ? 1 : 0,
      workflowStatus:
        summary.humanInterventionRequired > 0
          ? 'Human intervention required for unresolved deliveries'
          : summary.awaitingApproval > 0
            ? 'Awaiting human approval'
            : 'Completed',
      pendingHumanApprovals: summary.awaitingApproval,
      blockedRoutes: summary.deliveriesStillBlocked,
      autoTransitSummary: summary,
    },
  };

  return {
    updatedDeliveries: workingDeliveries,
    updatedVehicles: workingVehicles,
    updatedSuppliers: workingSuppliers,
    updatedRequests: workingRequests,
    summary,
    logs: [...recoveryLogs, coordinatorLog],
  };
}
