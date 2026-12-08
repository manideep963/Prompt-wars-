import {
  INITIAL_REQUESTS,
  INITIAL_SUPPLIERS,
  INITIAL_VEHICLES,
} from '../src/data/sampleData.js';
import {
  advanceDeliveryRecord,
  approveAndDispatchDelivery,
  isActiveTransitStatus,
  isVerifiedRouteState,
} from '../src/agents/transitWorkflow.js';
import { recordAuditEvent } from './auditLog.js';

function cloneState(list) {
  return JSON.parse(JSON.stringify(list));
}

let state = {
  suppliers: cloneState(INITIAL_SUPPLIERS),
  vehicles: cloneState(INITIAL_VEHICLES),
  requests: cloneState(INITIAL_REQUESTS),
  deliveries: [],
  emergencyActive: false,
  updatedAt: new Date().toISOString(),
};

export function resetOperationsStoreForTests(customState = null) {
  state = {
    suppliers: cloneState(customState?.suppliers || INITIAL_SUPPLIERS),
    vehicles: cloneState(customState?.vehicles || INITIAL_VEHICLES),
    requests: cloneState(customState?.requests || INITIAL_REQUESTS),
    deliveries: cloneState(customState?.deliveries || []),
    emergencyActive: Boolean(customState?.emergencyActive),
    updatedAt: new Date().toISOString(),
  };
}

export function getOperationsSnapshot() {
  return cloneState(state);
}

/**
 * Validates and applies an operational state snapshot from an authenticated coordinator run.
 * Rejects tampered payloads with negative inventory, double vehicle bookings, capacity
 * violations, duplicate allocations, or unverified/blocked deliveries marked dispatched/delivered.
 */
export function syncOperationsState(payload = {}, actor = 'COMMANDER') {
  const nextSuppliers = Array.isArray(payload.suppliers) ? payload.suppliers : state.suppliers;
  const nextVehicles = Array.isArray(payload.vehicles) ? payload.vehicles : state.vehicles;
  const nextRequests = Array.isArray(payload.requests) ? payload.requests : state.requests;
  const nextDeliveries = Array.isArray(payload.deliveries) ? payload.deliveries : state.deliveries;

  // 1. Validate non-negative inventory
  for (const sup of nextSuppliers) {
    if (!sup || !sup.id || !sup.inventory || typeof sup.inventory !== 'object') {
      return { ok: false, status: 400, code: 'INVALID_SUPPLIER', error: 'Invalid supplier record.' };
    }
    for (const [cat, qty] of Object.entries(sup.inventory)) {
      if (typeof qty !== 'number' || !Number.isFinite(qty) || qty < 0) {
        return {
          ok: false,
          status: 400,
          code: 'NEGATIVE_INVENTORY_FORBIDDEN',
          error: `Negative inventory (${cat}=${qty}) is forbidden for supplier ${sup.id}.`,
        };
      }
    }
  }

  const vehicleMap = new Map(nextVehicles.map((v) => [v.id, v]));
  const activeVehicleAssignments = new Map();
  const seenDeliveryIds = new Set();

  // 2. Validate delivery invariants (no duplicates, capacity, no double vehicle assignment, no unsafe completion)
  for (const del of nextDeliveries) {
    if (!del || !del.id) {
      return { ok: false, status: 400, code: 'INVALID_DELIVERY', error: 'Delivery ID is required.' };
    }
    if (seenDeliveryIds.has(del.id)) {
      return {
        ok: false,
        status: 409,
        code: 'DUPLICATE_DELIVERY',
        error: `Duplicate delivery ID ${del.id} rejected.`,
      };
    }
    seenDeliveryIds.add(del.id);

    const veh = vehicleMap.get(del.vehicleId);
    if (!veh) {
      return {
        ok: false,
        status: 400,
        code: 'UNKNOWN_VEHICLE',
        error: `Delivery ${del.id} references unknown vehicle ${del.vehicleId}.`,
      };
    }

    if (typeof del.totalUnits !== 'number' || del.totalUnits <= 0 || del.totalUnits > veh.capacityUnits) {
      return {
        ok: false,
        status: 400,
        code: 'CAPACITY_EXCEEDED',
        error: `Delivery ${del.id} load (${del.totalUnits}) exceeds ${veh.callsign} capacity (${veh.capacityUnits}).`,
      };
    }

    if (del.status !== 'DELIVERED' && del.status !== 'CANCELLED') {
      if (activeVehicleAssignments.has(veh.id)) {
        return {
          ok: false,
          status: 409,
          code: 'VEHICLE_ALREADY_ASSIGNED',
          error: `Vehicle ${veh.callsign} cannot be assigned to multiple active deliveries (${activeVehicleAssignments.get(veh.id)} & ${del.id}).`,
        };
      }
      activeVehicleAssignments.set(veh.id, del.id);
    }

    // Never trust client claims that an unverified or blocked route is DISPATCHED or DELIVERED
    if (isActiveTransitStatus(del.status) || del.status === 'DELIVERED') {
      const hasGeom =
        Boolean(del.hasRoadGeometry || del.hasRouteGeometry) &&
        Array.isArray(del.geojsonCoordinates) &&
        del.geojsonCoordinates.length >= 2;
      if (
        del.blockedByHazard ||
        del.requiresHumanIntervention ||
        !hasGeom ||
        !isVerifiedRouteState(del.routeVerification)
      ) {
        return {
          ok: false,
          status: 409,
          code: 'UNSAFE_ROUTE_DISPATCH_FORBIDDEN',
          error: `Delivery ${del.id} cannot be ${del.status} without a verified safe route.`,
        };
      }
      if (del.status === 'DELIVERED' && Number(del.progressPct) < 100) {
        return {
          ok: false,
          status: 409,
          code: 'PREMATURE_DELIVERY_FORBIDDEN',
          error: `Delivery ${del.id} cannot be marked DELIVERED before reaching 100% destination completion.`,
        };
      }
    }
  }

  state = {
    suppliers: cloneState(nextSuppliers),
    vehicles: cloneState(nextVehicles),
    requests: cloneState(nextRequests),
    deliveries: cloneState(nextDeliveries),
    emergencyActive:
      typeof payload.emergencyActive === 'boolean' ? payload.emergencyActive : state.emergencyActive,
    updatedAt: new Date().toISOString(),
  };

  return { ok: true, status: 200, snapshot: getOperationsSnapshot(), actor };
}

export function restockSupplierOnServer({ supplierId, category, addQty }, actor = 'COMMANDER') {
  const qty = Number(addQty);
  if (!supplierId || !category || !Number.isFinite(qty) || qty <= 0 || qty > 10000) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_RESTOCK_INPUT',
      error: 'Restock requires a valid supplierId, category, and positive quantity (1-10000).',
    };
  }

  const supIdx = state.suppliers.findIndex((s) => s.id === supplierId);
  if (supIdx === -1) {
    return { ok: false, status: 404, code: 'SUPPLIER_NOT_FOUND', error: `Supplier ${supplierId} not found.` };
  }

  const currentSup = state.suppliers[supIdx];
  if (!(category in (currentSup.inventory || {}))) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_CATEGORY',
      error: `Category "${category}" is invalid for supplier ${supplierId}.`,
    };
  }

  const nextQty = (currentSup.inventory[category] || 0) + qty;
  if (nextQty < 0) {
    return {
      ok: false,
      status: 400,
      code: 'NEGATIVE_INVENTORY_FORBIDDEN',
      error: 'Inventory cannot become negative.',
    };
  }

  const nextInv = { ...currentSup.inventory, [category]: nextQty };
  const total = Object.values(nextInv).reduce((s, n) => s + n, 0);

  state.suppliers[supIdx] = {
    ...currentSup,
    inventory: nextInv,
    status: total < 150 ? 'LOW_STOCK' : 'OPERATIONAL',
  };
  state.updatedAt = new Date().toISOString();

  recordAuditEvent({
    eventType: 'INVENTORY_CHANGE',
    actor,
    outcome: 'SUCCESS',
    targetId: supplierId,
    summary: `Restocked ${supplierId} (${category}: +${qty} -> ${nextQty})`,
    details: { supplierId, category, addQty: qty, newQuantity: nextQty },
  });

  return { ok: true, status: 200, supplier: cloneState(state.suppliers[supIdx]) };
}

export function approveDeliveryOnServer({ deliveryId }, actor = 'COMMANDER') {
  const existing = state.deliveries.find((d) => d.id === deliveryId);
  if (!existing) {
    return { ok: false, status: 404, code: 'DELIVERY_NOT_FOUND', error: `Delivery ${deliveryId} not found.` };
  }

  if (isActiveTransitStatus(existing.status) || existing.status === 'DELIVERED') {
    recordAuditEvent({
      eventType: 'DISPATCH_DENIED',
      actor,
      outcome: 'BLOCKED',
      targetId: deliveryId,
      summary: `Duplicate dispatch blocked for ${deliveryId} (status=${existing.status})`,
    });
    return {
      ok: false,
      status: 409,
      code: 'DUPLICATE_DISPATCH',
      error: `Delivery ${deliveryId} is already ${existing.status}.`,
    };
  }

  const result = approveAndDispatchDelivery({
    deliveryId,
    deliveries: state.deliveries,
    vehicles: state.vehicles,
  });

  if (!result.ok) {
    recordAuditEvent({
      eventType: 'DISPATCH_DENIED',
      actor,
      outcome: 'BLOCKED',
      targetId: deliveryId,
      summary: `Blocked dispatch approval for ${deliveryId}: ${result.error}`,
    });
    return { ok: false, status: 409, code: 'DISPATCH_NOT_ALLOWED', error: result.error };
  }

  state.deliveries = result.updatedDeliveries;
  state.vehicles = result.updatedVehicles;
  state.updatedAt = new Date().toISOString();

  recordAuditEvent({
    eventType: 'DISPATCH_APPROVED',
    actor,
    outcome: 'SUCCESS',
    targetId: deliveryId,
    summary: `Approved dispatch for ${deliveryId} (${result.approvedDelivery.vehicleCallsign} IN_TRANSIT)`,
    details: {
      vehicleId: result.approvedDelivery.vehicleId,
      destinationId: result.approvedDelivery.reliefCentreId,
      transportMode: result.approvedDelivery.transportMode || 'ROAD',
    },
  });

  return {
    ok: true,
    status: 200,
    approvedDelivery: cloneState(result.approvedDelivery),
    deliveries: cloneState(state.deliveries),
    vehicles: cloneState(state.vehicles),
  };
}

export function advanceDeliveryOnServer({ deliveryId, forceTargetStatus = null }, actor = 'COMMANDER') {
  const previous = state.deliveries.find((d) => d.id === deliveryId);
  if (!previous) {
    return { ok: false, status: 404, code: 'DELIVERY_NOT_FOUND', error: `Delivery ${deliveryId} not found.` };
  }

  if (!isActiveTransitStatus(previous.status)) {
    recordAuditEvent({
      eventType: 'DELIVERY_STATUS_CHANGE',
      actor,
      outcome: 'BLOCKED',
      targetId: deliveryId,
      summary: `Rejected invalid transition from ${previous.status} on ${deliveryId}`,
    });
    return {
      ok: false,
      status: 409,
      code: 'INVALID_STATE_TRANSITION',
      error: `Delivery ${deliveryId} cannot advance from state ${previous.status}. Approval & dispatch required first.`,
    };
  }

  const updated = advanceDeliveryRecord(previous);

  // Prevent client attempting to jump straight to DELIVERED before route progress reaches destination
  if (forceTargetStatus === 'DELIVERED' && updated.status !== 'DELIVERED') {
    recordAuditEvent({
      eventType: 'DELIVERY_STATUS_CHANGE',
      actor,
      outcome: 'BLOCKED',
      targetId: deliveryId,
      summary: `Rejected premature completion for ${deliveryId} (progress=${previous.progressPct}%)`,
    });
    return {
      ok: false,
      status: 409,
      code: 'PREMATURE_DELIVERY_FORBIDDEN',
      error: `Delivery ${deliveryId} has not reached destination yet (progress=${previous.progressPct}%).`,
    };
  }

  state.deliveries = state.deliveries.map((d) => (d.id === deliveryId ? updated : d));

  if (updated.status === 'DELIVERED') {
    state.vehicles = state.vehicles.map((v) =>
      v.id === updated.vehicleId
        ? {
            ...v,
            status: 'AVAILABLE',
            assignedDeliveryId: null,
            lat: updated.destinationCoords?.lat ?? v.lat,
            lng: updated.destinationCoords?.lng ?? v.lng,
          }
        : v
    );
  }
  state.updatedAt = new Date().toISOString();

  recordAuditEvent({
    eventType: 'DELIVERY_STATUS_CHANGE',
    actor,
    outcome: 'SUCCESS',
    targetId: deliveryId,
    summary: `${deliveryId} transitioned ${previous.status} -> ${updated.status} (${updated.progressPct}%)`,
    details: { from: previous.status, to: updated.status, progressPct: updated.progressPct },
  });

  return {
    ok: true,
    status: 200,
    updatedDelivery: cloneState(updated),
    vehicles: cloneState(state.vehicles),
  };
}

export function rejectDeliveryOnServer({ deliveryId }, actor = 'COMMANDER') {
  const target = state.deliveries.find((d) => d.id === deliveryId);
  if (!target) {
    return { ok: false, status: 404, code: 'DELIVERY_NOT_FOUND', error: `Delivery ${deliveryId} not found.` };
  }
  if (isActiveTransitStatus(target.status) || target.status === 'DELIVERED') {
    return {
      ok: false,
      status: 409,
      code: 'CANNOT_REJECT_ACTIVE_OR_COMPLETED',
      error: `Cannot cancel delivery ${deliveryId} in status ${target.status}.`,
    };
  }

  state.vehicles = state.vehicles.map((v) =>
    v.id === target.vehicleId ? { ...v, status: 'AVAILABLE', assignedDeliveryId: null } : v
  );
  state.deliveries = state.deliveries.filter((d) => d.id !== deliveryId);
  state.updatedAt = new Date().toISOString();

  recordAuditEvent({
    eventType: 'DISPATCH_REJECTED',
    actor,
    outcome: 'SUCCESS',
    targetId: deliveryId,
    summary: `Cancelled staged delivery ${deliveryId} and released ${target.vehicleCallsign}`,
  });

  return { ok: true, status: 200, deliveries: cloneState(state.deliveries), vehicles: cloneState(state.vehicles) };
}
