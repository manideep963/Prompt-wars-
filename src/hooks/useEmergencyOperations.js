import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createFloodEmergencyScenario,
  INITIAL_RELIEF_CENTRES,
  INITIAL_REQUESTS,
  INITIAL_SUPPLIERS,
  INITIAL_VEHICLES,
  INITIAL_ZONES,
} from '../data/sampleData.js';
import {
  advanceDeliveryRemote,
  approveDeliveryRemote,
  recordEmergencyActionRemote,
  rejectDeliveryRemote,
  restockSupplierRemote,
  syncServerOperations,
} from '../services/apiService.js';
import { fetchLiveWeather } from '../services/weatherService.js';
import { runEmergencyOrchestration } from '../agents/orchestrator.js';
import {
  advanceDeliveryRecord,
  approveAndDispatchDelivery,
  isActiveTransitStatus,
  recoverSingleDeliveryWorkflow,
  runAutoTransitWorkflow,
} from '../agents/transitWorkflow.js';
import {
  canCancelDelivery,
  computeSupplierStatus,
  GPS_SIMULATION_INTERVAL_MS,
} from '../utils/deliveryStatus.js';

/**
 * Custom hook encapsulating emergency operations state, coordinator execution,
 * simulated GPS progression, multi-modal recovery, approvals, and derived metrics.
 */
export function useEmergencyOperations({
  telemetry,
  requireCommanderSession,
  onRequireAuthModal,
  appendLogs,
  zones,
  setZones,
  setDisasterAssessment,
  disasterAssessment,
  activeEmergency,
  setActiveEmergency,
}) {
  const [suppliers, setSuppliers] = useState(INITIAL_SUPPLIERS);
  const [vehicles, setVehicles] = useState(INITIAL_VEHICLES);
  const [reliefCentres, setReliefCentres] = useState(INITIAL_RELIEF_CENTRES);
  const [requests, setRequests] = useState(INITIAL_REQUESTS);
  const [deliveries, setDeliveries] = useState([]);
  const [shortfalls, setShortfalls] = useState([]);

  const [orchestrating, setOrchestrating] = useState(false);
  const [aiBrief, setAiBrief] = useState(null);
  const [selectedMapEntity, setSelectedMapEntity] = useState(null);
  const [simulatedTransit, setSimulatedTransit] = useState(false);
  const [autoTransitRunning, setAutoTransitRunning] = useState(false);
  const [autoTransitProgress, setAutoTransitProgress] = useState(null);
  const [autoTransitSummary, setAutoTransitSummary] = useState(null);
  const [retryingDeliveryId, setRetryingDeliveryId] = useState(null);
  const [approvalError, setApprovalError] = useState('');
  const [statusAnnouncement, setStatusAnnouncement] = useState('');

  const simulationActive = Boolean(activeEmergency?.isSimulated);
  const { weather, alertsData, apiStatus, setWeather, setWeatherError } = telemetry;

  // Simulated GPS transit progression timer for approved IN_TRANSIT deliveries
  useEffect(() => {
    if (!simulatedTransit) return undefined;
    const hasActive = deliveries.some((d) => isActiveTransitStatus(d.status));
    if (!hasActive) return undefined;

    const timer = setInterval(() => {
      setDeliveries((prevDeliveries) => {
        const nextDeliveries = prevDeliveries.map((d) =>
          isActiveTransitStatus(d.status) ? advanceDeliveryRecord(d) : d
        );
        const newlyDelivered = nextDeliveries.filter(
          (nd, idx) => nd.status === 'DELIVERED' && prevDeliveries[idx]?.status !== 'DELIVERED'
        );

        if (newlyDelivered.length > 0) {
          const centreMap = new Map(reliefCentres.map((rc) => [rc.id, rc]));
          setVehicles((prevVehicles) =>
            prevVehicles.map((v) => {
              const completed = newlyDelivered.find((d) => d.vehicleId === v.id);
              if (!completed) return v;
              const dest = centreMap.get(completed.reliefCentreId);
              return {
                ...v,
                status: 'AVAILABLE',
                assignedDeliveryId: null,
                lat: dest ? dest.lat : v.lat,
                lng: dest ? dest.lng : v.lng,
              };
            })
          );
          appendLogs(
            newlyDelivered.map((d) => ({
              id: `LOG-DLV-${Date.now()}-${d.id}`,
              timestamp: new Date().toISOString(),
              agent: 'Delivery Status',
              category: 'FLEET',
              status: 'COMPLETED',
              durationMs: 1,
              dataOrigin: 'SIMULATED TRANSIT',
              inputSummary: `${d.vehicleCallsign} completed simulated transit to ${d.reliefCentreName}`,
              outputSummary: `Simulated delivery of ${d.totalUnits} units to ${d.reliefCentreId} reached destination; vehicle returned to AVAILABLE.`,
              details: {
                vehicleCallsign: `${d.vehicleCallsign} (${d.vehicleId})`,
                destination: `${d.reliefCentreName} (${d.reliefCentreId})`,
                units: d.totalUnits,
                trackingMode: d.trackingMode || 'SIMULATED_GPS',
              },
            }))
          );
          setStatusAnnouncement(
            `${newlyDelivered.length} simulated delivery mission(s) completed destination arrival.`
          );
        }

        if (!nextDeliveries.some((d) => isActiveTransitStatus(d.status))) {
          setSimulatedTransit(false);
        }
        return nextDeliveries;
      });
    }, GPS_SIMULATION_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [appendLogs, simulatedTransit, deliveries, reliefCentres]);

  const executeOrchestration = useCallback(
    async ({
      nextWeather = weather,
      nextZones = zones,
      nextSuppliers = suppliers,
      nextVehicles = vehicles,
      nextRequests = requests,
      nextCentres = reliefCentres,
      nextSimActive = simulationActive,
      replaceDeliveries = false,
    } = {}) => {
      setOrchestrating(true);
      try {
        const result = await runEmergencyOrchestration({
          weather: nextWeather,
          zones: nextZones,
          suppliers: nextSuppliers,
          vehicles: nextVehicles,
          requests: nextRequests,
          reliefCentres: nextCentres,
          officialAlerts: alertsData.alerts || [],
          alertSources: alertsData.sources,
          simulationActive: nextSimActive,
          useOsrm: true,
          useGemini: apiStatus.geminiConfigured,
          requireApproval: true,
        });

        setDisasterAssessment(result.disasterAssessment);
        setZones(result.updatedZones);
        setSuppliers(result.updatedSuppliers);
        setRequests(result.updatedRequests);
        setVehicles(result.updatedVehicles);
        setShortfalls(result.shortfalls);
        setAiBrief(result.aiBrief);
        if (replaceDeliveries) {
          setDeliveries(result.newDeliveries);
        } else if (result.newDeliveries.length > 0) {
          setDeliveries((prev) => [...result.newDeliveries, ...prev]);
        }

        const pendingApprovalLogs = result.newDeliveries
          .filter((d) => d.status === 'PENDING_APPROVAL' && d.canApproveDispatch)
          .slice(0, 3)
          .map((d) => ({
            id: `LOG-HAPR-${d.id}-${Date.now()}`,
            timestamp: new Date().toISOString(),
            agent: 'Human Approval',
            category: 'APPROVALS',
            status: 'PENDING',
            durationMs: 0,
            isSimulated: d.isSimulated,
            dataOrigin: 'HUMAN AUTHORISATION GATE',
            inputSummary: `Staged ${d.id} for ${d.vehicleCallsign} -> ${d.reliefCentreId}`,
            outputSummary: `Delivery ${d.id} (${d.totalUnits} units) awaiting human approval before dispatch.`,
            details: {
              approvalState: 'PENDING',
              deliveryId: d.id,
              vehicle: `${d.vehicleCallsign} (${d.vehicleId})`,
              destination: `${d.reliefCentreName} (${d.reliefCentreId})`,
              supplies: `${d.totalUnits} units (${Object.entries(d.items || {})
                .map(([k, v]) => `${v} ${k}`)
                .join(', ')})`,
              routeVerification: `${d.routeVerification} (${d.distanceKm ?? 'N/A'} km)`,
            },
          }));

        appendLogs([...result.logs, ...pendingApprovalLogs]);
        setStatusAnnouncement(
          `Coordination finished: ${result.newDeliveries.length} delivery assignment(s) evaluated.`
        );
      } finally {
        setOrchestrating(false);
      }
    },
    [
      alertsData.alerts,
      alertsData.sources,
      apiStatus.geminiConfigured,
      appendLogs,
      reliefCentres,
      requests,
      setDisasterAssessment,
      setZones,
      simulationActive,
      suppliers,
      vehicles,
      weather,
      zones,
    ]
  );

  const handleActivateFloodEmergency = async () => {
    if (!requireCommanderSession('activate the flood emergency scenario')) return;
    const emgAuth = await recordEmergencyActionRemote('ACTIVATE', 'EMG-SIM-FLOOD-01');
    if (!emgAuth.ok) {
      setApprovalError(emgAuth.error || 'Commander authorisation required.');
      if (emgAuth.status === 401) onRequireAuthModal();
      return;
    }

    setSimulatedTransit(false);
    setAutoTransitSummary(null);
    setAutoTransitProgress(null);
    setApprovalError('');
    setSelectedMapEntity(null);

    const scenario = createFloodEmergencyScenario(INITIAL_ZONES, INITIAL_RELIEF_CENTRES);
    const manualBaselineRequests = requests.filter((r) => !r.isSimulated);
    const freshBaselineRequests = INITIAL_REQUESTS.map((r) => ({ ...r }));
    const mergedRequests = [
      ...manualBaselineRequests.filter((mr) => !freshBaselineRequests.some((fr) => fr.id === mr.id)),
      ...freshBaselineRequests,
      ...scenario.simulatedRequests,
    ];

    setActiveEmergency(scenario.emergencyEvent);
    setZones(scenario.updatedZones);
    setReliefCentres(scenario.updatedCentres);
    setSuppliers(INITIAL_SUPPLIERS);
    setVehicles(INITIAL_VEHICLES);
    setRequests(mergedRequests);
    setDeliveries([]);

    const weatherRes = await fetchLiveWeather(
      scenario.emergencyEvent.latitude,
      scenario.emergencyEvent.longitude,
      { forceRefresh: false, locationName: scenario.emergencyEvent.locationName }
    );
    setWeather(weatherRes.weather);
    if (!weatherRes.ok) {
      setWeatherError(weatherRes.error);
    }

    appendLogs([
      {
        id: `LOG-EMG-${Date.now()}`,
        timestamp: new Date().toISOString(),
        agent: 'Emergency Event',
        category: 'EMERGENCY',
        status: 'WARNING',
        durationMs: 1,
        isSimulated: true,
        dataOrigin: 'SIMULATED SCENARIO',
        inputSummary: `Activated ${scenario.emergencyEvent.id} at ${scenario.emergencyEvent.locationName}`,
        outputSummary: `Created flood emergency (${scenario.emergencyEvent.severity}) with 4 affected zones and ${scenario.simulatedRequests.length} urgent relief requests.`,
        details: {
          eventType: 'ACTIVATED',
          emergencyId: scenario.emergencyEvent.id,
          locationName: scenario.emergencyEvent.locationName,
          severity: scenario.emergencyEvent.severity,
          affectedZones: 4,
          requestsGenerated: scenario.simulatedRequests.length,
          simulationActive: true,
        },
      },
    ]);

    await executeOrchestration({
      nextWeather: weatherRes.weather,
      nextZones: scenario.updatedZones,
      nextSuppliers: INITIAL_SUPPLIERS,
      nextVehicles: INITIAL_VEHICLES,
      nextRequests: mergedRequests,
      nextCentres: scenario.updatedCentres,
      nextSimActive: true,
      replaceDeliveries: true,
    });
  };

  const handleResetSimulation = async () => {
    if (!requireCommanderSession('reset the emergency simulation')) return;
    const rstAuth = await recordEmergencyActionRemote(
      'RESET',
      activeEmergency?.id || 'EMG-SIM-FLOOD-01'
    );
    if (!rstAuth.ok) {
      setApprovalError(rstAuth.error || 'Commander authorisation required.');
      if (rstAuth.status === 401) onRequireAuthModal();
      return;
    }

    setSimulatedTransit(false);
    setAutoTransitRunning(false);
    setAutoTransitSummary(null);
    setAutoTransitProgress(null);
    setApprovalError('');
    setActiveEmergency(null);
    setZones(INITIAL_ZONES);
    setSuppliers(INITIAL_SUPPLIERS);
    setVehicles(INITIAL_VEHICLES);
    setReliefCentres(INITIAL_RELIEF_CENTRES);
    setRequests(INITIAL_REQUESTS);
    setDeliveries([]);
    setShortfalls([]);
    setAiBrief(null);
    setSelectedMapEntity(null);
    appendLogs([
      {
        id: `LOG-RST-${Date.now()}`,
        timestamp: new Date().toISOString(),
        agent: 'Emergency Event',
        category: 'EMERGENCY',
        status: 'COMPLETED',
        durationMs: 2,
        dataOrigin: 'SYSTEM RESET',
        inputSummary: 'User deactivated flood emergency simulation',
        outputSummary: 'Restored baseline standby state, inventory, vehicles, and zones.',
        details: { eventType: 'RESET' },
      },
    ]);
    setStatusAnnouncement('Emergency simulation reset to baseline monitoring.');
  };

  const handleApproveDelivery = async (deliveryId) => {
    if (!requireCommanderSession('approve and dispatch a delivery')) return;

    const syncRes = await syncServerOperations({
      suppliers,
      vehicles,
      requests,
      deliveries,
      emergencyActive: simulationActive,
    });
    if (!syncRes.ok) {
      setApprovalError(syncRes.error || 'Backend validation rejected operational state.');
      if (syncRes.status === 401) onRequireAuthModal();
      return;
    }

    const remoteRes = await approveDeliveryRemote(deliveryId);
    if (!remoteRes.ok) {
      setApprovalError(remoteRes.error || 'Backend rejected dispatch approval.');
      if (remoteRes.status === 401) onRequireAuthModal();
      return;
    }

    const result = approveAndDispatchDelivery({ deliveryId, deliveries, vehicles });
    if (!result.ok) {
      setApprovalError(result.error || 'Delivery cannot be approved yet.');
      return;
    }

    setApprovalError('');
    setDeliveries(result.updatedDeliveries);
    setVehicles(result.updatedVehicles);
    if (selectedMapEntity?.type === 'delivery' && selectedMapEntity.data.id === deliveryId) {
      setSelectedMapEntity({ type: 'delivery', data: result.approvedDelivery });
    }
    if (result.logEntry) {
      appendLogs([result.logEntry]);
    }
    setStatusAnnouncement(`Approved and dispatched ${result.approvedDelivery.vehicleCallsign}.`);
  };

  const handleApproveAllDeliveries = async () => {
    if (!requireCommanderSession('approve and dispatch deliveries')) return;
    const candidates = deliveries.filter((d) => d.status === 'PENDING_APPROVAL');
    if (candidates.length === 0) return;

    const syncRes = await syncServerOperations({
      suppliers,
      vehicles,
      requests,
      deliveries,
      emergencyActive: simulationActive,
    });
    if (!syncRes.ok) {
      setApprovalError(syncRes.error || 'Backend validation rejected operational state.');
      if (syncRes.status === 401) onRequireAuthModal();
      return;
    }

    let workingDeliveries = deliveries;
    let workingVehicles = vehicles;
    const approvedIds = [];
    const logsToAppend = [];
    const blockedErrors = [];

    for (const candidate of candidates) {
      const remoteRes = await approveDeliveryRemote(candidate.id);
      if (!remoteRes.ok) {
        blockedErrors.push(`${candidate.id}: ${remoteRes.error}`);
        continue;
      }
      const result = approveAndDispatchDelivery({
        deliveryId: candidate.id,
        deliveries: workingDeliveries,
        vehicles: workingVehicles,
      });
      if (result.ok) {
        workingDeliveries = result.updatedDeliveries;
        workingVehicles = result.updatedVehicles;
        approvedIds.push(candidate.id);
        if (result.logEntry) logsToAppend.push(result.logEntry);
      } else if (result.error) {
        blockedErrors.push(`${candidate.id}: ${result.error}`);
      }
    }

    if (approvedIds.length === 0) {
      setApprovalError(blockedErrors[0] || 'No deliveries have verified routes ready for dispatch.');
      return;
    }

    setApprovalError(blockedErrors.length > 0 ? blockedErrors[0] : '');
    setDeliveries(workingDeliveries);
    setVehicles(workingVehicles);
    appendLogs([
      {
        id: `LOG-APRALL-${Date.now()}`,
        timestamp: new Date().toISOString(),
        agent: 'Human Approval',
        category: 'APPROVALS',
        status: 'COMPLETED',
        durationMs: 2,
        dataOrigin: 'COMMANDER APPROVAL',
        inputSummary: `Batch approval for ${approvedIds.length} verified mission(s)`,
        outputSummary: `Approved and dispatched ${approvedIds.length} delivery assignment(s) (vehicles IN_TRANSIT).`,
        details: {
          approvalState: 'APPROVED',
          count: approvedIds.length,
          vehicle: `${approvedIds.length} IN_TRANSIT vehicle(s)`,
          destination: 'Assigned relief centres',
        },
      },
      ...logsToAppend,
    ]);
    setStatusAnnouncement(`Approved and dispatched ${approvedIds.length} delivery missions.`);
  };

  const handleRejectDelivery = async (deliveryId) => {
    if (!requireCommanderSession('cancel or reject a delivery')) return;
    const target = deliveries.find((d) => d.id === deliveryId);
    if (!target || !canCancelDelivery(target.status)) {
      return;
    }

    await syncServerOperations({
      suppliers,
      vehicles,
      requests,
      deliveries,
      emergencyActive: simulationActive,
    });
    const remoteRes = await rejectDeliveryRemote(deliveryId);
    if (!remoteRes.ok && remoteRes.status === 401) {
      setApprovalError(remoteRes.error || 'Commander authorisation required.');
      onRequireAuthModal();
      return;
    }

    setVehicles((prev) =>
      prev.map((v) =>
        v.id === target.vehicleId ? { ...v, status: 'AVAILABLE', assignedDeliveryId: null } : v
      )
    );

    setSuppliers((prev) =>
      prev.map((sup) => {
        if (sup.id !== target.supplierId) return sup;
        const nextInv = { ...sup.inventory };
        for (const [cat, qty] of Object.entries(target.items || {})) {
          nextInv[cat] = (nextInv[cat] || 0) + Number(qty || 0);
        }
        const { status } = computeSupplierStatus(nextInv);
        return { ...sup, inventory: nextInv, status };
      })
    );

    setRequests((prev) =>
      prev.map((req) => {
        if (req.id !== target.requestId) return req;
        const nextRem = { ...(req.remainingItems || {}) };
        for (const [cat, qty] of Object.entries(target.items || {})) {
          nextRem[cat] = (nextRem[cat] || 0) + Number(qty || 0);
        }
        const nextAllocated = Math.max(0, (req.allocatedUnits || 0) - target.totalUnits);
        return {
          ...req,
          status: nextAllocated > 0 ? 'PARTIAL' : 'PENDING',
          allocatedUnits: nextAllocated,
          remainingItems: nextRem,
        };
      })
    );

    setDeliveries((prev) => prev.filter((d) => d.id !== deliveryId));
    if (selectedMapEntity?.type === 'delivery' && selectedMapEntity.data.id === deliveryId) {
      setSelectedMapEntity(null);
    }

    appendLogs([
      {
        id: `LOG-REJ-${Date.now()}`,
        timestamp: new Date().toISOString(),
        agent: 'Human Approval',
        category: 'APPROVALS',
        status: 'WARNING',
        durationMs: 2,
        dataOrigin: 'COMMANDER CANCELLATION',
        inputSummary: `Delivery ${deliveryId} cancelled/held before dispatch`,
        outputSummary: `Cancelled ${deliveryId}; released ${target.vehicleCallsign} and returned ${target.totalUnits} units to ${target.supplierName}.`,
        details: {
          approvalState: 'CANCELLED',
          vehicle: `${target.vehicleCallsign} (${target.vehicleId})`,
          destination: `${target.reliefCentreName} (${target.reliefCentreId})`,
        },
      },
    ]);
    setStatusAnnouncement(`Cancelled delivery ${deliveryId} and restored supplies.`);
  };

  const handleRetryRoute = async (deliveryId) => {
    if (retryingDeliveryId === deliveryId) return;
    const target = deliveries.find((d) => d.id === deliveryId);
    if (!target) return;

    setRetryingDeliveryId(deliveryId);
    setApprovalError('');

    try {
      const result = await recoverSingleDeliveryWorkflow({
        delivery: target,
        deliveries,
        vehicles,
        suppliers,
        reliefCentres,
        hazardZones: zones,
        weather,
      });

      setDeliveries(result.updatedDeliveries);
      setVehicles(result.updatedVehicles);

      const nextSelected = result.preparedDeliveries?.[0];
      if (
        nextSelected &&
        selectedMapEntity?.type === 'delivery' &&
        selectedMapEntity.data.id === deliveryId
      ) {
        setSelectedMapEntity({ type: 'delivery', data: nextSelected });
      }

      if (result.logEntry) {
        appendLogs([result.logEntry]);
      }
      setStatusAnnouncement(
        result.outcome === 'RECOVERED'
          ? `Route recovery succeeded via ${result.transportMode} for ${deliveryId}.`
          : `Delivery ${deliveryId} requires human intervention.`
      );
    } finally {
      setRetryingDeliveryId(null);
    }
  };

  const handleRunAutoTransit = async () => {
    if (autoTransitRunning || orchestrating) return;

    setAutoTransitRunning(true);
    setAutoTransitSummary(null);
    setAutoTransitProgress({ step: 1, label: 'Inspecting pending deliveries & requests' });
    setApprovalError('');

    try {
      const result = await runAutoTransitWorkflow({
        deliveries,
        vehicles,
        suppliers,
        requests,
        reliefCentres,
        hazardZones: zones,
        weather,
        onProgress: (progress) => setAutoTransitProgress(progress),
      });

      setDeliveries(result.updatedDeliveries);
      setVehicles(result.updatedVehicles);
      setSuppliers(result.updatedSuppliers);
      setRequests(result.updatedRequests);
      setAutoTransitSummary(result.summary);
      if (result.logs?.length > 0) {
        appendLogs(result.logs);
      }
      setStatusAnnouncement(
        `Auto Transit finished: ${result.summary.awaitingApproval} awaiting approval, ${result.summary.humanInterventionRequired} needing human intervention.`
      );
    } finally {
      setAutoTransitRunning(false);
    }
  };

  const handleAdvanceDelivery = async (deliveryId) => {
    if (!requireCommanderSession('advance delivery transit')) return;
    const previous = deliveries.find((d) => d.id === deliveryId);
    if (!previous) return;

    const remoteRes = await advanceDeliveryRemote(deliveryId);
    if (!remoteRes.ok) {
      setApprovalError(remoteRes.error || 'Cannot advance delivery.');
      if (remoteRes.status === 401) onRequireAuthModal();
      return;
    }

    const updated = advanceDeliveryRecord(previous);
    const next = deliveries.map((d) => (d.id === deliveryId ? updated : d));
    setDeliveries(next);

    if (updated.status === 'DELIVERED' && previous.status !== 'DELIVERED') {
      const dest = reliefCentres.find((rc) => rc.id === updated.reliefCentreId);
      setVehicles((prevVeh) =>
        prevVeh.map((v) =>
          v.id === updated.vehicleId
            ? {
                ...v,
                status: 'AVAILABLE',
                assignedDeliveryId: null,
                lat: dest ? dest.lat : v.lat,
                lng: dest ? dest.lng : v.lng,
              }
            : v
        )
      );
      appendLogs([
        {
          id: `LOG-DLV-${Date.now()}-${updated.id}`,
          timestamp: new Date().toISOString(),
          agent: 'Delivery Status',
          category: 'FLEET',
          status: 'COMPLETED',
          durationMs: 1,
          dataOrigin: 'OPERATOR UPDATE',
          inputSummary: `Marked ${updated.id} arrived at ${updated.reliefCentreName}`,
          outputSummary: `${updated.vehicleCallsign} completed simulated delivery of ${updated.totalUnits} units to ${updated.reliefCentreId}.`,
          details: {
            vehicleCallsign: `${updated.vehicleCallsign} (${updated.vehicleId})`,
            destination: `${updated.reliefCentreName} (${updated.reliefCentreId})`,
            units: updated.totalUnits,
            trackingMode: updated.trackingMode || 'SIMULATED_GPS',
          },
        },
      ]);
      setStatusAnnouncement(`Delivery ${updated.id} completed at ${updated.reliefCentreName}.`);
    }

    if (selectedMapEntity?.type === 'delivery' && selectedMapEntity.data.id === deliveryId) {
      setSelectedMapEntity({ type: 'delivery', data: updated });
    }
  };

  const handleToggleVehicleMaintenance = (vehicleId) => {
    setVehicles((prev) =>
      prev.map((v) => {
        if (v.id !== vehicleId || (v.status !== 'AVAILABLE' && v.status !== 'MAINTENANCE')) {
          return v;
        }
        return { ...v, status: v.status === 'MAINTENANCE' ? 'AVAILABLE' : 'MAINTENANCE' };
      })
    );
  };

  const handleRestockSupplier = async (supplierId, category, addQty) => {
    if (!requireCommanderSession('modify supplier inventory')) return;
    if (!Number.isFinite(Number(addQty)) || Number(addQty) <= 0) {
      setApprovalError('Restock quantity must be a positive number.');
      return;
    }

    const remoteRes = await restockSupplierRemote(supplierId, category, addQty);
    if (!remoteRes.ok) {
      setApprovalError(remoteRes.error || 'Backend rejected inventory update.');
      if (remoteRes.status === 401) onRequireAuthModal();
      return;
    }

    setSuppliers((prev) =>
      prev.map((sup) => {
        if (sup.id !== supplierId) return sup;
        const nextInv = {
          ...sup.inventory,
          [category]: (sup.inventory[category] || 0) + addQty,
        };
        const { status } = computeSupplierStatus(nextInv);
        return { ...sup, inventory: nextInv, status };
      })
    );
    setStatusAnnouncement(`Restocked +${addQty} ${category} units at ${supplierId}.`);
  };

  const handleAddRequest = ({ reliefCentreId, priority, items, notes }) => {
    const newReq = {
      id: `REQ-${Math.floor(300 + Math.random() * 699)}`,
      reliefCentreId,
      priority,
      status: 'PENDING',
      isSimulated: false,
      createdAt: new Date().toISOString(),
      notes,
      items,
    };
    setRequests((prev) => [newReq, ...prev]);
    appendLogs([
      {
        id: `LOG-REQ-${Date.now()}`,
        timestamp: new Date().toISOString(),
        agent: 'Relief Request',
        category: 'EMERGENCY',
        status: 'COMPLETED',
        durationMs: 1,
        dataOrigin: 'OPERATOR INPUT',
        inputSummary: `New ${priority} request for ${reliefCentreId}`,
        outputSummary: `Logged request ${newReq.id} (${notes}).`,
        details: {
          requestId: newReq.id,
          destination: reliefCentreId,
          priority,
          totalUnits: Object.values(items || {}).reduce((s, n) => s + Number(n || 0), 0),
        },
      },
    ]);
    setStatusAnnouncement(`Logged new ${priority} relief request ${newReq.id}.`);
  };

  const metrics = useMemo(() => {
    const openRequests = requests.filter((r) => r.status === 'PENDING' || r.status === 'PARTIAL');
    const operationalSuppliers = suppliers.filter((s) => s.status !== 'OFFLINE');
    const totalSupplies = suppliers.reduce(
      (sum, sup) => sum + Object.values(sup.inventory).reduce((s, n) => s + n, 0),
      0
    );
    const availableVehicles = vehicles.filter((v) => v.status === 'AVAILABLE');
    const pendingApprovalDeliveries = deliveries.filter(
      (d) => d.status === 'PENDING_APPROVAL' && d.canApproveDispatch
    );
    const blockedDeliveries = deliveries.filter(
      (d) =>
        d.status === 'BLOCKED_NO_SAFE_ROUTE' ||
        d.status === 'ROUTE_UNAVAILABLE' ||
        d.status === 'HUMAN_INTERVENTION_REQUIRED'
    );
    const activeTransit = deliveries.filter((d) => isActiveTransitStatus(d.status));
    const completedDeliveries = deliveries.filter((d) => d.status === 'DELIVERED');

    return {
      openRequestsCount: openRequests.length,
      totalRequestsCount: requests.length,
      operationalSuppliersCount: operationalSuppliers.length,
      totalSupplies,
      availableVehiclesCount: availableVehicles.length,
      totalVehiclesCount: vehicles.length,
      pendingApprovalCount: pendingApprovalDeliveries.length,
      blockedCount: blockedDeliveries.length,
      activeTransitCount: activeTransit.length,
      pendingDeliveriesTotal:
        pendingApprovalDeliveries.length + blockedDeliveries.length + activeTransit.length,
      completedDeliveriesCount: completedDeliveries.length,
    };
  }, [deliveries, requests, suppliers, vehicles]);

  const attentionItems = useMemo(() => {
    const items = [];

    if (metrics.blockedCount > 0) {
      items.push({
        id: 'att-blocked',
        level: 'critical',
        title: `${metrics.blockedCount} delivery route(s) blocked by flood hazard zones`,
        description:
          'No verified safe road route is available through prohibited flood zones. Run Auto Transit recovery or intervene in Live Operations.',
        targetTab: 'operations',
        actionLabel: 'Review Routes',
      });
    }

    if (metrics.pendingApprovalCount > 0) {
      items.push({
        id: 'att-approval',
        level: 'warning',
        title: `${metrics.pendingApprovalCount} delivery plan(s) awaiting human approval`,
        description:
          'Verified or multi-modal corridors require commander sign-off before dispatch.',
        targetTab: 'operations',
        actionLabel: 'Approve Dispatch',
      });
    }

    if (shortfalls.length > 0) {
      items.push({
        id: 'att-shortfall',
        level: 'warning',
        title: `${shortfalls.length} relief request(s) have supply shortfalls`,
        description:
          'Available hub stock could not fully cover all requested items. Replenish supplies in Resources.',
        targetTab: 'resources',
        actionLabel: 'Manage Supplies',
      });
    }

    const unallocatedUrgent = requests.filter(
      (r) =>
        (r.priority === 'CRITICAL' || r.priority === 'HIGH') &&
        (r.status === 'PENDING' || r.status === 'UNFULFILLED')
    );
    if (unallocatedUrgent.length > 0) {
      items.push({
        id: 'att-urgent-req',
        level: 'critical',
        title: `${unallocatedUrgent.length} urgent relief request(s) not yet allocated`,
        description: 'Open high/critical shelter requests need supply allocation and vehicle assignment.',
        targetTab: 'operations',
        actionLabel: 'Run Coordination',
      });
    }

    if (weather?.status === 'UNAVAILABLE') {
      items.push({
        id: 'att-weather',
        level: 'warning',
        title: 'Live weather service unavailable',
        description: `Open-Meteo could not be reached (${weather.error || 'Network error'}). Retry weather refresh.`,
        targetTab: null,
      });
    }

    if (alertsData?.sources?.imd?.status === 'UNAVAILABLE') {
      items.push({
        id: 'att-imd',
        level: 'info',
        title: 'IMD district alerts unavailable',
        description:
          alertsData.sources.imd.error ||
          'IMD API requires IP whitelisting; NDMA SACHET & GDACS feeds remain active.',
        targetTab: 'activity',
        actionLabel: 'View Status',
      });
    }

    return items;
  }, [
    alertsData.sources,
    metrics.blockedCount,
    metrics.pendingApprovalCount,
    requests,
    shortfalls.length,
    weather,
  ]);

  const workflowSteps = useMemo(() => {
    const hasActiveScenario = simulationActive || requests.some((r) => r.status !== 'PENDING');
    const hasAnalysis = Boolean(disasterAssessment);
    const hasAllocations =
      requests.some((r) => r.status === 'ALLOCATED' || r.status === 'PARTIAL') ||
      deliveries.length > 0;
    const hasVehiclesAssigned = deliveries.length > 0;
    const hasRoutesChecked =
      deliveries.length > 0 &&
      deliveries.some((d) => d.hasRoadGeometry || d.hasRouteGeometry || d.osrmCode);
    const anyBlocked = metrics.blockedCount > 0;
    const awaitingApproval = metrics.pendingApprovalCount > 0;
    const anyDispatched = metrics.activeTransitCount > 0 || metrics.completedDeliveriesCount > 0;

    return [
      {
        id: 'detect',
        label: 'Detect emergency',
        state: hasActiveScenario ? 'complete' : 'pending',
        detail: simulationActive ? 'Flood emergency scenario active' : 'Waiting for activation',
      },
      {
        id: 'analyse',
        label: 'Analyse situation',
        state: hasAnalysis ? 'complete' : 'pending',
        detail: 'Open-Meteo weather + NDMA/GDACS alerts analysed',
      },
      {
        id: 'allocate',
        label: 'Allocate supplies',
        state: hasAllocations ? 'complete' : hasActiveScenario ? 'active' : 'pending',
        detail: 'Match open requests against supplier stock',
      },
      {
        id: 'assign',
        label: 'Assign vehicles',
        state: hasVehiclesAssigned ? 'complete' : hasAllocations ? 'active' : 'pending',
        detail: 'Match fleet capacity, mode, and flood capability',
      },
      {
        id: 'routes',
        label: 'Check routes',
        state: anyBlocked
          ? 'blocked'
          : hasRoutesChecked
            ? 'complete'
            : hasVehiclesAssigned
              ? 'active'
              : 'pending',
        detail: anyBlocked
          ? `${metrics.blockedCount} route(s) blocked by flood zones`
          : 'Validate OSRM road geometry and multi-modal corridors',
      },
      {
        id: 'approve',
        label: 'Request approval',
        state: anyDispatched
          ? 'complete'
          : awaitingApproval
            ? 'active'
            : anyBlocked
              ? 'blocked'
              : 'pending',
        detail: 'Human commander approval required before dispatch',
      },
      {
        id: 'dispatch',
        label: 'Dispatch deliveries',
        state:
          metrics.completedDeliveriesCount > 0 &&
          metrics.activeTransitCount === 0 &&
          !awaitingApproval
            ? 'complete'
            : anyDispatched
              ? 'active'
              : 'pending',
        detail: `${metrics.activeTransitCount} in transit · ${metrics.completedDeliveriesCount} completed`,
      },
    ];
  }, [
    deliveries,
    disasterAssessment,
    metrics.activeTransitCount,
    metrics.blockedCount,
    metrics.completedDeliveriesCount,
    metrics.pendingApprovalCount,
    requests,
    simulationActive,
  ]);

  return {
    suppliers,
    vehicles,
    reliefCentres,
    requests,
    deliveries,
    aiBrief,
    orchestrating,
    selectedMapEntity,
    setSelectedMapEntity,
    simulatedTransit,
    setSimulatedTransit,
    autoTransitRunning,
    autoTransitProgress,
    autoTransitSummary,
    retryingDeliveryId,
    approvalError,
    setApprovalError,
    statusAnnouncement,
    metrics,
    attentionItems,
    workflowSteps,
    executeOrchestration,
    handleActivateFloodEmergency,
    handleResetSimulation,
    handleApproveDelivery,
    handleApproveAllDeliveries,
    handleRejectDelivery,
    handleRetryRoute,
    handleRunAutoTransit,
    handleAdvanceDelivery,
    handleToggleVehicleMaintenance,
    handleRestockSupplier,
    handleAddRequest,
  };
}
