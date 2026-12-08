import { haversineDistanceKm } from '../utils/geo.js';

export const PRIORITY_WEIGHT = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

function sumItemQuantities(items = {}) {
  return Object.values(items).reduce((sum, val) => sum + Math.max(0, Number(val) || 0), 0);
}

/**
 * 2. Supply Chain Agent (Pure allocation algorithm)
 * Allocates available supplier inventory to pending/partial relief requests ordered by
 * priority (CRITICAL > HIGH > MEDIUM > LOW), then earliest timestamp, sourcing from
 * nearest operational suppliers first.
 */
export function allocateSupplies({ requests = [], suppliers = [], reliefCentres = [] }) {
  const centreMap = new Map(reliefCentres.map((rc) => [rc.id, rc]));

  // Deep clone suppliers so input state is never mutated
  const workingSuppliers = suppliers.map((sup) => ({
    ...sup,
    inventory: { ...sup.inventory },
  }));

  const actionableRequests = requests
    .filter((req) => req.status === 'PENDING' || req.status === 'PARTIAL')
    .sort((a, b) => {
      const pDiff = (PRIORITY_WEIGHT[b.priority] || 0) - (PRIORITY_WEIGHT[a.priority] || 0);
      if (pDiff !== 0) return pDiff;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });

  const allocations = [];
  const shortfalls = [];
  const requestResults = new Map();

  for (const req of actionableRequests) {
    const targetCentre = centreMap.get(req.reliefCentreId);
    const orderedSuppliers = [...workingSuppliers]
      .filter((sup) => sup.status !== 'OFFLINE')
      .sort((a, b) => {
        if (!targetCentre) return 0;
        const da = haversineDistanceKm(a, targetCentre);
        const db = haversineDistanceKm(b, targetCentre);
        return da - db;
      });

    // Track per-supplier shipments for this request (use remainingItems on PARTIAL re-runs to prevent double allocation)
    const targetItems = req.status === 'PARTIAL' && req.remainingItems ? req.remainingItems : req.items;
    const supplierBatches = new Map();
    const unmetItems = {};
    let totalRequested = 0;
    let totalAllocated = 0;

    for (const [category, rawNeeded] of Object.entries(targetItems || {})) {
      const needed = Math.max(0, Math.floor(Number(rawNeeded) || 0));
      if (needed === 0) continue;
      totalRequested += needed;
      let remaining = needed;

      for (const sup of orderedSuppliers) {
        if (remaining <= 0) break;
        const available = Math.max(0, Math.floor(Number(sup.inventory[category]) || 0));
        if (available <= 0) continue;

        const take = Math.min(available, remaining);
        sup.inventory[category] = available - take;
        remaining -= take;
        totalAllocated += take;

        if (!supplierBatches.has(sup.id)) {
          supplierBatches.set(sup.id, {
            id: `ALLOC-${req.id}-${sup.id}`,
            requestId: req.id,
            supplierId: sup.id,
            supplierName: sup.name,
            reliefCentreId: req.reliefCentreId,
            reliefCentreName: targetCentre?.name || req.reliefCentreId,
            priority: req.priority,
            isSimulated: Boolean(req.isSimulated),
            items: {},
            totalUnits: 0,
            distanceKm: targetCentre
              ? Number(haversineDistanceKm(sup, targetCentre).toFixed(2))
              : 0,
          });
        }

        const batch = supplierBatches.get(sup.id);
        batch.items[category] = (batch.items[category] || 0) + take;
        batch.totalUnits += take;
      }

      if (remaining > 0) {
        unmetItems[category] = remaining;
      }
    }

    for (const batch of supplierBatches.values()) {
      if (batch.totalUnits > 0) {
        allocations.push(batch);
      }
    }

    const unmetTotal = sumItemQuantities(unmetItems);
    const nextStatus =
      totalRequested === 0 || unmetTotal === 0
        ? 'ALLOCATED'
        : totalAllocated > 0
          ? 'PARTIAL'
          : 'UNFULFILLED';

    if (unmetTotal > 0) {
      shortfalls.push({
        requestId: req.id,
        reliefCentreId: req.reliefCentreId,
        priority: req.priority,
        unmetItems,
        unmetUnits: unmetTotal,
      });
    }

    requestResults.set(req.id, {
      status: nextStatus,
      allocatedUnits: totalAllocated,
      remainingItems: unmetItems,
    });
  }

  const updatedSuppliers = workingSuppliers.map((sup) => {
    const remainingTotal = sumItemQuantities(sup.inventory);
    return {
      ...sup,
      status: remainingTotal < 150 ? 'LOW_STOCK' : 'OPERATIONAL',
    };
  });

  const updatedRequests = requests.map((req) => {
    const res = requestResults.get(req.id);
    if (!res) return req;
    return {
      ...req,
      status: res.status,
      allocatedUnits: (req.allocatedUnits || 0) + res.allocatedUnits,
      remainingItems: res.remainingItems,
    };
  });

  const totalAllocatedUnits = allocations.reduce((sum, a) => sum + a.totalUnits, 0);

  return {
    allocations,
    shortfalls,
    updatedSuppliers,
    updatedRequests,
    totalAllocatedUnits,
  };
}

export function runSupplyChainAgent({ requests, suppliers, reliefCentres }) {
  const startedAt = Date.now();
  const pendingCount = requests.filter(
    (r) => r.status === 'PENDING' || r.status === 'PARTIAL'
  ).length;

  const result = allocateSupplies({ requests, suppliers, reliefCentres });
  const durationMs = Math.max(10, Date.now() - startedAt);

  const logEntry = {
    id: `LOG-SUP-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    agent: 'Supply Chain Agent',
    category: 'SUPPLIES',
    status: result.shortfalls.length > 0 ? 'WARNING' : 'COMPLETED',
    durationMs,
    isSimulated: requests.some((r) => r.isSimulated),
    dataOrigin: requests.some((r) => r.isSimulated)
      ? 'LOCAL INVENTORY + SIMULATED DEMAND'
      : 'LOCAL INVENTORY',
    inputSummary: `${pendingCount} open relief requests across ${suppliers.length} supplier hubs`,
    outputSummary: `Allocated ${result.totalAllocatedUnits} units in ${result.allocations.length} shipment batches; ${result.shortfalls.length} request(s) with shortfalls.`,
    details: {
      requestsProcessed: pendingCount,
      suppliesAllocated: result.totalAllocatedUnits,
      shipmentBatches: result.allocations.length,
      requestsAwaitingSupplies: result.shortfalls.length,
      allocationFailures: result.updatedRequests.filter((r) => r.status === 'UNFULFILLED').length,
      supplierHubsChecked: suppliers.length,
      shortfallRequestIds: result.shortfalls.map((s) => s.requestId),
    },
  };

  return {
    ...result,
    logEntry,
  };
}
