import { runDisasterIntelligenceAgent } from './disasterAgent.js';
import { runSupplyChainAgent } from './supplyAgent.js';
import { mergeRoutesIntoDeliveries, runFleetManagementAgent } from './fleetAgent.js';
import { runRouteIntelligenceAgent } from './routeAgent.js';
import { requestGeminiBrief } from '../services/apiService.js';

function buildDeterministicStructuredBrief({
  assessment,
  supplyResult,
  routeList,
  deliveries,
  fleetResult,
  simulationActive,
}) {
  const rejectedCount = routeList.reduce((s, r) => s + (r.rejectedRoutes?.length || 0), 0);
  const blockedCount = deliveries.filter((d) => d.blockedByHazard).length;
  const unavailableCount = deliveries.filter((d) => !d.hasRoadGeometry).length;

  const weatherText =
    assessment.liveMetrics.rainfallMmH !== null
      ? `Live Open-Meteo rainfall is ${assessment.liveMetrics.rainfallMmH.toFixed(1)} mm/h (${
          assessment.liveWeatherRisk.level
        })`
      : 'Live Open-Meteo weather is currently unavailable';

  return {
    executiveSummary: `${weatherText} with ${
      assessment.officialAlertsSummary.totalAlertsCount
    } external alert(s) checked. ${
      simulationActive
        ? 'Simulated Flood Emergency is ACTIVE.'
        : 'Disaster simulation is in STANDBY.'
    } Evaluated OSRM road routes for ${deliveries.length} vehicle assignment(s): ${
      deliveries.length - blockedCount - unavailableCount
    } ready for human approval, ${blockedCount} blocked by prohibited hazard zones, ${unavailableCount} unavailable.`,
    severityAssessment: assessment.overallAlertLevel,
    priorityZones:
      assessment.hazardZoneIds.length > 0
        ? assessment.hazardZoneIds
        : ['No elevated hazard zones currently active'],
    supplyRecommendations: [
      `Allocated ${supplyResult.totalAllocatedUnits} units across ${supplyResult.allocations.length} supplier batch(es).`,
      supplyResult.shortfalls.length > 0
        ? `${supplyResult.shortfalls.length} request(s) have partial stock shortfalls; replenish nearest hubs.`
        : 'All open request items matched against available inventory.',
    ],
    routeSafetyWarnings: [
      `${routeList.length} OSRM road assignment(s) evaluated; ${rejectedCount} hazard-intersecting path(s) rejected and ${blockedCount} mission(s) blocked pending human intervention.`,
      'Unverified OSRM road routes do not reflect real-time flood closures and are never labeled safe without field verification.',
    ],
    fleetRecommendations: [
      `${fleetResult.deliveries.length} vehicle(s) assigned from actual GPS positions using flood-capability and capacity rules.`,
      fleetResult.unassigned.length > 0
        ? `${fleetResult.unassigned.length} batch remainder(s) awaiting additional flood-capable fleet availability.`
        : 'All allocated shipments have assigned vehicles.',
    ],
    approvalRequiredNotice:
      blockedCount > 0
        ? `Human intervention required for ${blockedCount} hazard-blocked route(s); commander approval required before dispatching non-blocked routes.`
        : 'Human commander approval is required before dispatching vehicles onto unverified corridors.',
  };
}

/**
 * Emergency Coordinator
 * Order:
 *  1. Disaster Intelligence Agent (weather, GloFAS, NDMA/GDACS/IMD, hazard zones)
 *  2. Supply Chain Agent (inventory matching & prioritization)
 *  3. Fleet Management Agent (assigns real vehicles with origin/pickup/destination coordinates)
 *  4. Route Intelligence Agent (computes OSRM road routes per assignment & validates hazards)
 *  5. Merge validated routes into deliveries (blocking hazard-intersecting or unavailable routes)
 *  6. Gemini structured JSON synthesis with strict schema validation
 */
export async function runEmergencyOrchestration({
  weather,
  zones,
  suppliers,
  vehicles,
  requests,
  reliefCentres,
  officialAlerts = [],
  alertSources = null,
  simulationActive,
  useOsrm = true,
  useGemini = true,
  requireApproval = true,
  osrmFetcher = undefined,
}) {
  const orchStart = Date.now();
  const logs = [];

  // 1. Disaster Intelligence Agent
  const disasterOut = runDisasterIntelligenceAgent({
    weather,
    zones,
    simulationActive,
    officialAlerts,
    alertSources,
  });
  logs.push(disasterOut.logEntry);

  // 2. Supply Chain Agent
  const supplyOut = runSupplyChainAgent({
    requests,
    suppliers,
    reliefCentres,
  });
  logs.push(supplyOut.logEntry);

  // 3. Fleet Management Agent (assign real vehicles -> origin/pickup/destination)
  const fleetOut = runFleetManagementAgent({
    allocations: supplyOut.allocations,
    vehicles,
    suppliers,
    reliefCentres,
    hazardZones: disasterOut.updatedZones,
    requireApproval,
  });
  logs.push(fleetOut.logEntry);

  // 4. Route Intelligence Agent (OSRM driving route per real vehicle assignment)
  let routeOut = { routesByDeliveryId: {}, logEntry: null };
  if (useOsrm && fleetOut.deliveries.length > 0) {
    routeOut = await runRouteIntelligenceAgent({
      deliveries: fleetOut.deliveries,
      hazardZones: disasterOut.updatedZones,
      ...(osrmFetcher ? { osrmFetcher } : {}),
    });
    logs.push(routeOut.logEntry);
  } else if (fleetOut.deliveries.length > 0) {
    routeOut = await runRouteIntelligenceAgent({
      deliveries: fleetOut.deliveries,
      hazardZones: disasterOut.updatedZones,
      osrmFetcher: async () => ({
        ok: false,
        provider: 'OSRM',
        endpoint: null,
        requestUrl: null,
        osrmCode: 'Disabled',
        error: 'OSRM routing disabled',
        routes: [],
      }),
    });
    logs.push(routeOut.logEntry);
  }

  // 5. Attach validated OSRM routes & block hazard-prohibited / unavailable routes
  const routedDeliveries = mergeRoutesIntoDeliveries(
    fleetOut.deliveries,
    routeOut.routesByDeliveryId,
    requireApproval
  );

  // 6. Gemini Structured Operational Analysis (with strict schema validation)
  const routeList = Object.values(routeOut.routesByDeliveryId);
  const fallbackStructured = buildDeterministicStructuredBrief({
    assessment: disasterOut.assessment,
    supplyResult: supplyOut,
    routeList,
    deliveries: routedDeliveries,
    fleetResult: fleetOut,
    simulationActive,
  });

  let aiBrief = {
    source: 'LOCAL_DETERMINISTIC',
    model: null,
    structured: fallbackStructured,
    validationNote: 'Deterministic orchestrator validation',
    generatedAt: new Date().toISOString(),
  };

  if (useGemini) {
    const promptPayload = {
      simulationActive,
      liveWeather: disasterOut.assessment.liveMetrics,
      liveWeatherSource: disasterOut.assessment.liveWeatherSource,
      officialAlertsCount: disasterOut.assessment.officialAlertsSummary.totalAlertsCount,
      localAlertsCount: disasterOut.assessment.officialAlertsSummary.sectorRelevantCount,
      zoneCounts: disasterOut.assessment.zoneCounts,
      hazardZoneIds: disasterOut.assessment.hazardZoneIds,
      allocatedUnits: supplyOut.totalAllocatedUnits,
      shortfallsCount: supplyOut.shortfalls.length,
      routesEvaluated: routeList.length,
      rejectedHazardPaths: routeList.reduce((s, r) => s + (r.rejectedRoutes?.length || 0), 0),
      blockedMissionsNoSafeRoute: routedDeliveries.filter((d) => d.blockedByHazard).length,
      unavailableRoutes: routedDeliveries.filter((d) => !d.hasRoadGeometry).length,
      approvableDeliveries: routedDeliveries.filter((d) => d.canApproveDispatch).length,
      unassignedRemainders: fleetOut.unassigned.length,
    };

    const geminiRes = await requestGeminiBrief(
      `Analyze this emergency coordination telemetry and return structured recommendations:\n${JSON.stringify(
        promptPayload
      )}`
    );

    if (geminiRes.ok && geminiRes.structured) {
      aiBrief = {
        source: 'GEMINI_API',
        model: geminiRes.model,
        structured: geminiRes.structured,
        validationNote: 'Schema-validated Gemini structured JSON output',
        generatedAt: new Date().toISOString(),
      };
    } else if (geminiRes.error) {
      aiBrief.validationNote = `Gemini fallback used (${geminiRes.error})`;
    }
  }

  const orchDurationMs = Math.max(25, Date.now() - orchStart);
  const approvableCount = routedDeliveries.filter((d) => d.canApproveDispatch).length;
  const blockedCount = routedDeliveries.filter((d) => d.blockedByHazard).length;

  const agentStatuses = logs.map((l) => l.status);
  const agentsExecuted = logs.length;
  const agentsWithIssues = agentStatuses.filter((s) => s === 'WARNING' || s === 'ERROR').length;

  logs.push({
    id: `LOG-ORC-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    agent: 'Emergency Coordinator',
    category: 'EMERGENCY',
    status: blockedCount > 0 ? 'WARNING' : 'COMPLETED',
    durationMs: orchDurationMs,
    isSimulated: Boolean(simulationActive),
    dataOrigin:
      aiBrief.source === 'GEMINI_API'
        ? 'COORDINATOR + GEMINI JSON VALIDATED'
        : 'COORDINATOR (DETERMINISTIC)',
    inputSummary: `4-agent pipeline executed (sim=${Boolean(simulationActive)}, approvalGate=${requireApproval})`,
    outputSummary: `Processed ${routedDeliveries.length} mission(s): ${approvableCount} awaiting human approval, ${blockedCount} blocked by prohibited hazards | AI Brief: ${aiBrief.source}`,
    details: {
      agentsExecuted,
      agentsSuccessful: agentsExecuted - agentsWithIssues,
      agentsWithWarningsOrErrors: agentsWithIssues,
      workflowStatus:
        blockedCount > 0
          ? 'Attention required'
          : approvableCount > 0
            ? 'Awaiting human approval'
            : 'Completed',
      pendingHumanApprovals: approvableCount,
      blockedRoutes: blockedCount,
      aiSource: aiBrief.source,
      aiModel: aiBrief.model,
    },
  });

  return {
    disasterAssessment: disasterOut.assessment,
    updatedZones: disasterOut.updatedZones,
    updatedSuppliers: supplyOut.updatedSuppliers,
    updatedRequests: supplyOut.updatedRequests,
    updatedVehicles: fleetOut.updatedVehicles,
    allocations: supplyOut.allocations,
    shortfalls: supplyOut.shortfalls,
    routesByDeliveryId: routeOut.routesByDeliveryId,
    newDeliveries: routedDeliveries,
    unassignedBatches: fleetOut.unassigned,
    aiBrief,
    logs,
  };
}
