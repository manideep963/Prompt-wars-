/**
 * Shared delivery, inventory, and vehicle status constants & predicates.
 * Eliminates duplicated magic values and status conditions across UI and agents.
 */

export const LOW_STOCK_THRESHOLD = 150;
export const GPS_SIMULATION_INTERVAL_MS = 2200;

export const DELIVERIES_VERIFIED_STATES = new Set([
  'VERIFIED',
  'SIMULATED_WATERWAY_VERIFIED',
  'SIMULATED_AMPHIBIOUS_VERIFIED',
  'SIMULATED_AIR_AWAITING_AUTHORISATION',
]);

export function computeSupplierStatus(inventory = {}) {
  const total = Object.values(inventory).reduce((s, n) => s + Number(n || 0), 0);
  return {
    total,
    status: total < LOW_STOCK_THRESHOLD ? 'LOW_STOCK' : 'OPERATIONAL',
  };
}

export function getDeliveryDisplayState(del) {
  const isIntervention =
    del?.status === 'HUMAN_INTERVENTION_REQUIRED' || Boolean(del?.requiresHumanIntervention);
  const isBlocked = del?.status === 'BLOCKED_NO_SAFE_ROUTE' || isIntervention;
  const isUnavailable =
    !isIntervention &&
    !del?.blockedByHazard &&
    (del?.status === 'ROUTE_UNAVAILABLE' ||
      (!del?.hasRoadGeometry && !del?.hasRouteGeometry));
  const isVerified =
    !isBlocked &&
    !isUnavailable &&
    DELIVERIES_VERIFIED_STATES.has(del?.routeVerification);

  const statusText = isIntervention
    ? 'HUMAN INTERVENTION'
    : isBlocked
      ? 'BLOCKED'
      : isUnavailable
        ? 'UNAVAILABLE'
        : del?.status === 'PENDING_APPROVAL'
          ? 'AWAITING APPROVAL'
          : `${del?.progressPct ?? 0}%`;

  return {
    isIntervention,
    isBlocked,
    isUnavailable,
    isVerified,
    statusText,
    reasonLine: del?.recoveryReason || del?.failureReason || del?.safetyNotice || null,
  };
}

export function canCancelDelivery(status) {
  return (
    status === 'PENDING_APPROVAL' ||
    status === 'BLOCKED_NO_SAFE_ROUTE' ||
    status === 'ROUTE_UNAVAILABLE' ||
    status === 'COULD_NOT_PREPARE' ||
    status === 'HUMAN_INTERVENTION_REQUIRED'
  );
}
