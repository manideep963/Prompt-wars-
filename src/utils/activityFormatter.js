/**
 * Presentation layer that converts raw agent/system activity logs into
 * clean, human-readable cards without mutating or altering execution results.
 * Supports both structured `details` payloads and raw unstructured string fallback.
 */

export const PRIMARY_ACTIVITY_FILTERS = [
  { id: 'ALL', label: 'All' },
  { id: 'EMERGENCY', label: 'Emergency' },
  { id: 'WEATHER', label: 'Weather' },
  { id: 'SUPPLIES', label: 'Supplies' },
  { id: 'ROUTES', label: 'Routes' },
  { id: 'FLEET', label: 'Fleet' },
  { id: 'APPROVALS', label: 'Approvals' },
];

function extractInt(text, regex) {
  if (!text) return null;
  const m = String(text).match(regex);
  if (!m) return null;
  const n = Number.parseInt(m[1], 10);
  return Number.isFinite(n) ? n : null;
}

function extractString(text, regex) {
  if (!text) return null;
  const m = String(text).match(regex);
  return m && m[1] ? m[1].trim() : null;
}

export function formatReadableTimestamp(iso) {
  if (!iso) return 'Not available';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Not available';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function resolveActivityCategory(log) {
  if (log?.category) return log.category;
  const agent = String(log?.agent || '').toLowerCase();
  if (agent.includes('route')) return 'ROUTES';
  if (agent.includes('supply')) return 'SUPPLIES';
  if (agent.includes('fleet') || agent.includes('delivery')) return 'FLEET';
  if (agent.includes('approval')) return 'APPROVALS';
  if (agent.includes('weather') || agent.includes('disaster')) return 'WEATHER';
  if (agent.includes('emergency') || agent.includes('coordinator') || agent.includes('request')) {
    return 'EMERGENCY';
  }
  return 'EMERGENCY';
}

function formatRouteActivity(log) {
  const d = log.details || {};
  const out = log.outputSummary || '';

  const routesCalculated =
    d.routesCalculated ??
    extractInt(log.inputSummary, /(\d+)\s+delivery\s+assignment/i) ??
    extractInt(out, /(\d+)\s+road\s+route/i);
  const hazardIntersections =
    d.hazardIntersections ??
    extractInt(out, /(\d+)\s+hazard(?:-intersecting)?\s+path/i) ??
    0;
  const dispatchBlocked =
    d.dispatchBlocked ?? extractInt(out, /(\d+)\s+dispatch-blocked/i) ?? 0;
  const routesUnavailable =
    d.routesUnavailable ?? extractInt(out, /(\d+)\s+unavailable/i) ?? 0;
  const isRetry = String(log.dataOrigin || '').includes('RETRY');

  let statusTone = 'success';
  let statusLabel = 'Completed';
  if (
    routesCalculated !== null &&
    routesCalculated > 0 &&
    dispatchBlocked + routesUnavailable >= routesCalculated
  ) {
    statusTone = 'error';
    statusLabel = 'Blocked';
  } else if (dispatchBlocked > 0 || routesUnavailable > 0 || hazardIntersections > 0) {
    statusTone = 'warning';
    statusLabel = 'Attention required';
  }

  let summary;
  if (isRetry) {
    const bdDist = d.routeBreakdown?.[0]?.distanceKm;
    const dist =
      bdDist !== null && bdDist !== undefined
        ? `${bdDist} km`
        : extractString(out, /dist=([0-9.]+km|N\/A)/i);
    if (log.status === 'COMPLETED') {
      summary = `Re-checked road route (${dist || 'distance verified'}) and confirmed no active flood zone intersections. Ready for human approval.`;
    } else if (routesUnavailable > 0) {
      summary = 'Routing service unavailable while re-checking road path; preserved existing delivery assignment.';
    } else {
      summary = 'Re-checked road route; no verified safe alternative route found outside prohibited flood zones.';
    }
  } else {
    const countText = routesCalculated !== null ? `${routesCalculated} delivery route(s)` : 'delivery routes';
    const hazardText =
      hazardIntersections > 0
        ? ` and identified ${hazardIntersections} path(s) intersecting ${
            d.simulatedHazardsActive ? 'simulated ' : ''
          }hazard zones`
        : ' with no hazard zone intersections detected';
    summary = `The system calculated ${countText}${hazardText}.`;
  }

  const metrics = [];
  if (routesCalculated !== null) metrics.push({ label: 'Routes calculated', value: String(routesCalculated) });
  if (hazardIntersections !== null)
    metrics.push({ label: 'Hazard intersections', value: String(hazardIntersections) });
  metrics.push({ label: 'Dispatch blocked', value: String(dispatchBlocked) });
  metrics.push({ label: 'Routes unavailable', value: String(routesUnavailable) });

  return {
    title: isRetry ? 'Delivery route re-evaluated' : 'Delivery routes analysed',
    summary,
    statusTone,
    statusLabel,
    metrics,
    notice:
      dispatchBlocked > 0 || routesUnavailable > 0 || statusTone !== 'success'
        ? 'Routes without verified safety or intersecting flood zones cannot be dispatched.'
        : 'Road routes are clear of active hazard polygons, but ground passability remains unverified.',
  };
}

function formatSupplyActivity(log) {
  const d = log.details || {};
  const out = log.outputSummary || '';

  const requestsProcessed =
    d.requestsProcessed ?? extractInt(log.inputSummary, /(\d+)\s+open\s+relief\s+request/i);
  const suppliesAllocated =
    d.suppliesAllocated ?? extractInt(out, /Allocated\s+(\d+)\s+units/i);
  const requestsAwaiting =
    d.requestsAwaitingSupplies ?? extractInt(out, /(\d+)\s+request\(s\)\s+with\s+shortfalls/i) ?? 0;
  const allocationFailures = d.allocationFailures ?? 0;

  let statusTone = 'success';
  let statusLabel = 'Completed';
  if (requestsProcessed === 0) {
    statusTone = 'neutral';
    statusLabel = 'No open requests';
  } else if (suppliesAllocated === 0 && (requestsAwaiting > 0 || allocationFailures > 0)) {
    statusTone = 'error';
    statusLabel = 'Failed';
  } else if (requestsAwaiting > 0 || allocationFailures > 0) {
    statusTone = 'warning';
    statusLabel = 'Partially completed';
  }

  const summary =
    requestsProcessed === 0
      ? 'Checked supplier hubs; there were no open relief requests awaiting supplies.'
      : 'The system allocated available supplies to relief requests based on urgency and hub inventory.';

  const metrics = [
    {
      label: 'Requests processed',
      value: requestsProcessed !== null ? String(requestsProcessed) : 'Not available',
    },
    {
      label: 'Supplies allocated',
      value: suppliesAllocated !== null ? `${suppliesAllocated} units` : 'Not available',
    },
    { label: 'Requests awaiting supplies', value: String(requestsAwaiting) },
    { label: 'Allocation failures', value: String(allocationFailures) },
  ];

  return {
    title: 'Relief supplies allocated',
    summary,
    statusTone,
    statusLabel,
    metrics,
    notice:
      requestsAwaiting > 0
        ? 'Some requests still need additional inventory from supplier hubs.'
        : null,
  };
}

function formatFleetActivity(log) {
  const d = log.details || {};
  const out = log.outputSummary || '';
  const agent = String(log.agent || '');

  if (agent === 'Transport Selection Engine') {
    const recovered = log.status === 'COMPLETED';
    return {
      title: recovered
        ? `Alternative transport prepared (${d.modeLabel || d.transportMode || 'Multi-modal'})`
        : 'Delivery requires human intervention',
      summary: out || 'Evaluated alternative road, water, amphibious, and air delivery options.',
      statusTone: recovered ? 'success' : 'error',
      statusLabel: recovered ? 'Awaiting approval' : 'Intervention required',
      metrics: [
        { label: 'Selected mode', value: d.modeLabel || d.transportMode || 'None feasible' },
        { label: 'Vehicles prepared', value: d.vehiclesAssigned !== undefined ? String(d.vehiclesAssigned) : String(d.splitDeliveries || 0) },
        { label: 'Modes ruled out', value: String(d.failedModes?.length || 0) },
      ],
      notice: recovered
        ? 'Human commander approval is required before simulated dispatch.'
        : 'Delivery cannot currently be completed safely without human intervention.',
    };
  }

  if (agent === 'Delivery Status') {
    return {
      title: 'Delivery completed',
      summary: out || 'A vehicle completed its relief supply delivery.',
      statusTone: 'success',
      statusLabel: 'Completed',
      metrics: [
        { label: 'Vehicle', value: d.vehicleCallsign || 'Not available' },
        { label: 'Destination', value: d.destination || 'Not available' },
        {
          label: 'Supplies delivered',
          value: d.units !== undefined ? `${d.units} units` : 'Not available',
        },
        { label: 'Tracking', value: d.trackingMode || 'Simulated GPS' },
      ],
      notice: null,
    };
  }

  const vehiclesEvaluated =
    d.vehiclesEvaluated ?? extractInt(log.inputSummary, /(\d+)\/\d+\s+available\s+vehicles/i);
  const vehiclesAssigned =
    d.vehiclesAssigned ?? extractInt(out, /Assigned\s+(\d+)\s+vehicle\s+mission/i);
  const remainingAvailable =
    d.vehiclesRemainingAvailable ??
    (vehiclesEvaluated !== null && vehiclesAssigned !== null
      ? Math.max(0, vehiclesEvaluated - vehiclesAssigned)
      : null);
  const assignmentsBlocked =
    d.assignmentsBlocked ?? extractInt(out, /(\d+)\s+unassigned\s+remainder/i) ?? 0;

  let statusTone = 'success';
  let statusLabel = 'Completed';
  if (assignmentsBlocked > 0 && (vehiclesAssigned === 0 || vehiclesAssigned === null)) {
    statusTone = 'error';
    statusLabel = 'Blocked';
  } else if (assignmentsBlocked > 0) {
    statusTone = 'warning';
    statusLabel = 'Attention required';
  }

  return {
    title: 'Delivery vehicles assigned',
    summary:
      'Available vehicles were evaluated for payload capacity and flood capability and assigned to eligible deliveries.',
    statusTone,
    statusLabel,
    metrics: [
      {
        label: 'Vehicles evaluated',
        value: vehiclesEvaluated !== null ? String(vehiclesEvaluated) : 'Not available',
      },
      {
        label: 'Vehicles assigned',
        value: vehiclesAssigned !== null ? String(vehiclesAssigned) : 'Not available',
      },
      {
        label: 'Vehicles remaining available',
        value: remainingAvailable !== null ? String(remainingAvailable) : 'Not available',
      },
      { label: 'Assignments blocked', value: String(assignmentsBlocked) },
    ],
    notice:
      assignmentsBlocked > 0
        ? 'Some supply batches could not be assigned due to limited flood-capable or available vehicles.'
        : 'Vehicle positions use simulated GPS tracking.',
  };
}

function formatWeatherAndDisasterActivity(log) {
  const d = log.details || {};
  const agent = String(log.agent || '');

  if (agent === 'Weather Update') {
    const available = d.status === 'LIVE';
    return {
      title: available ? 'Live weather updated' : 'Live weather unavailable',
      summary: available
        ? `Retrieved current Open-Meteo conditions for ${d.locationName || 'the emergency location'}.`
        : 'Could not retrieve live Open-Meteo weather data; no synthetic readings were used.',
      statusTone: available ? 'info' : 'neutral',
      statusLabel: available ? 'Updated' : 'Unavailable',
      metrics: available
        ? [
            {
              label: 'Temperature',
              value: d.temperatureC !== undefined ? `${d.temperatureC}°C` : 'Not available',
            },
            {
              label: 'Rainfall',
              value: d.rainfallMmH !== undefined ? `${d.rainfallMmH} mm` : 'Not available',
            },
            {
              label: 'Wind speed',
              value: d.windSpeedKmh !== undefined ? `${d.windSpeedKmh} km/h` : 'Not available',
            },
            {
              label: 'Humidity',
              value: d.humidityPct !== undefined ? `${d.humidityPct}%` : 'Not available',
            },
          ]
        : [{ label: 'Weather source', value: 'Open-Meteo (Unavailable)' }],
      notice: 'Weather data by Open-Meteo.com',
    };
  }

  const severity = d.severity || extractString(log.outputSummary, /Severity=([A-Z]+)/i) || 'NORMAL';
  const affectedCount =
    d.affectedLocationsCount ??
    ((extractInt(log.outputSummary, /CriticalZones=(\d+)/i) || 0) +
      (extractInt(log.outputSummary, /WarningZones=(\d+)/i) || 0));

  let statusTone = 'info';
  let statusLabel = 'Completed';
  if (severity === 'CRITICAL' || severity === 'WARNING') {
    statusTone = 'warning';
    statusLabel = `Severity: ${severity}`;
  } else if (severity === 'NORMAL') {
    statusTone = 'success';
    statusLabel = 'Nominal';
  }

  const lastUpdate = d.observationTime
    ? formatReadableTimestamp(d.observationTime)
    : formatReadableTimestamp(log.timestamp);

  return {
    title: 'Emergency conditions analysed',
    summary:
      'The system analysed available live weather observations and external disaster alerts.',
    statusTone,
    statusLabel,
    metrics: [
      { label: 'Weather source', value: d.weatherSource || 'Open-Meteo' },
      { label: 'Alert sources', value: d.alertSourcesText || 'NDMA / GDACS checked' },
      { label: 'Emergency severity', value: severity },
      {
        label: 'Affected locations',
        value:
          d.affectedZoneIds?.length > 0
            ? `${d.affectedZoneIds.length} (${d.affectedZoneIds.join(', ')})`
            : String(affectedCount),
      },
      { label: 'Last update', value: lastUpdate },
    ],
    notice: d.simulationActive
      ? 'Live weather observations and external alerts are kept separate from simulated flood zones.'
      : null,
  };
}

function formatCoordinatorActivity(log) {
  const d = log.details || {};
  const out = log.outputSummary || '';

  const agentsExecuted = d.agentsExecuted ?? 4;
  const agentsErrors = d.agentsWithWarningsOrErrors ?? 0;
  const pendingApprovals =
    d.pendingHumanApprovals ?? extractInt(out, /(\d+)\s+awaiting\s+human\s+approval/i) ?? 0;
  const blockedRoutes = d.blockedRoutes ?? extractInt(out, /(\d+)\s+blocked/i) ?? 0;
  const workflowStatus =
    d.workflowStatus ||
    (blockedRoutes > 0
      ? 'Attention required'
      : pendingApprovals > 0
        ? 'Awaiting human approval'
        : 'Completed');

  let statusTone = 'success';
  let statusLabel = 'Completed';
  if (blockedRoutes > 0 || pendingApprovals > 0 || agentsErrors > 0) {
    statusTone = 'warning';
    statusLabel = pendingApprovals > 0 ? 'Pending approval' : 'Attention required';
  }

  return {
    title: 'Emergency response coordination',
    summary:
      'The coordinator processed the emergency response workflow and coordinated the specialised agents.',
    statusTone,
    statusLabel,
    metrics: [
      {
        label: 'Agents executed',
        value: `${agentsExecuted} / ${agentsExecuted}`,
      },
      { label: 'Agents with warnings', value: String(agentsErrors) },
      { label: 'Workflow status', value: workflowStatus },
      { label: 'Pending approvals', value: String(pendingApprovals) },
    ],
    notice:
      pendingApprovals > 0
        ? 'Deliveries require human approval before dispatch.'
        : null,
  };
}

function formatApprovalActivity(log) {
  const d = log.details || {};
  const out = log.outputSummary || '';

  if (log.status === 'PENDING' || d.approvalState === 'PENDING') {
    return {
      title: 'Delivery approval required',
      summary: 'A delivery is waiting for human authorisation before dispatch.',
      statusTone: 'warning',
      statusLabel: 'Pending approval',
      metrics: [
        { label: 'Vehicle', value: d.vehicle || 'Not available' },
        { label: 'Destination', value: d.destination || 'Not available' },
        { label: 'Assigned supplies', value: d.supplies || 'Not available' },
        { label: 'Route verification', value: d.routeVerification || 'Unverified road' },
        { label: 'Approval status', value: 'Pending human decision' },
      ],
      notice: 'Vehicles will not dispatch until an operator explicitly approves this delivery.',
    };
  }

  if (log.status === 'WARNING' || d.approvalState === 'CANCELLED') {
    return {
      title: 'Delivery dispatch cancelled',
      summary:
        out || 'An operator cancelled the staged delivery and returned resources to standby.',
      statusTone: 'error',
      statusLabel: 'Cancelled',
      metrics: [
        { label: 'Vehicle', value: d.vehicle || 'Released' },
        { label: 'Destination', value: d.destination || 'Not available' },
        { label: 'Approval status', value: 'Rejected / Cancelled' },
      ],
      notice: null,
    };
  }

  return {
    title: 'Delivery approved & dispatched',
    summary: out || 'Human commander authorised the delivery mission for dispatch.',
    statusTone: 'success',
    statusLabel: 'Approved',
    metrics: [
      { label: 'Vehicle / Batch', value: d.vehicle || `${d.count || 1} mission(s)` },
      { label: 'Destination', value: d.destination || 'Assigned relief centre(s)' },
      { label: 'Approval status', value: 'Approved by operator' },
    ],
    notice: null,
  };
}

function formatEmergencyEventActivity(log) {
  const d = log.details || {};
  const agent = String(log.agent || '');

  if (agent === 'Relief Request') {
    return {
      title: 'Relief request logged',
      summary: log.outputSummary || 'A new shelter relief request was added to the queue.',
      statusTone: 'info',
      statusLabel: 'Open',
      metrics: [
        { label: 'Destination', value: d.destination || 'Not available' },
        { label: 'Priority', value: d.priority || 'Not available' },
        { label: 'Requested units', value: d.totalUnits ? `${d.totalUnits} units` : 'Not available' },
      ],
      notice: null,
    };
  }

  if (String(log.dataOrigin || '').includes('RESET') || d.eventType === 'RESET') {
    return {
      title: 'Flood simulation reset',
      summary: 'The simulated flood scenario was deactivated and baseline monitoring restored.',
      statusTone: 'neutral',
      statusLabel: 'Reset',
      metrics: [{ label: 'Mode', value: 'Live baseline standby' }],
      notice: null,
    };
  }

  return {
    title: 'Flood emergency activated',
    summary: `The flood simulation was activated for ${d.locationName || 'the configured emergency location'}.`,
    statusTone: 'warning',
    statusLabel: 'Simulated active',
    metrics: [
      { label: 'Location', value: d.locationName || 'Not available' },
      { label: 'Severity', value: d.severity || 'CRITICAL' },
      {
        label: 'Affected zones',
        value: d.affectedZones !== undefined ? String(d.affectedZones) : '4',
      },
      {
        label: 'Simulated requests',
        value: d.requestsGenerated !== undefined ? String(d.requestsGenerated) : '4',
      },
    ],
    notice: 'Simulated emergency event — kept strictly separate from live weather and alerts.',
  };
}

/**
 * Formats any raw log record into a consistent, accessible Activity Card view model
 * while preserving the complete raw record for expandable technical details.
 */
export function formatActivityEntry(rawLog) {
  const log = rawLog || {};
  const category = resolveActivityCategory(log);
  const agent = log.agent || 'System';

  let formatted;
  if (category === 'ROUTES' || agent === 'Route Intelligence Agent') {
    formatted = formatRouteActivity(log);
  } else if (category === 'SUPPLIES' || agent === 'Supply Chain Agent') {
    formatted = formatSupplyActivity(log);
  } else if (
    category === 'FLEET' ||
    agent === 'Fleet Management Agent' ||
    agent === 'Delivery Status'
  ) {
    formatted = formatFleetActivity(log);
  } else if (
    category === 'WEATHER' ||
    agent === 'Disaster Intelligence Agent' ||
    agent === 'Weather Update'
  ) {
    formatted = formatWeatherAndDisasterActivity(log);
  } else if (category === 'APPROVALS' || agent === 'Human Approval') {
    formatted = formatApprovalActivity(log);
  } else if (agent === 'Emergency Coordinator') {
    formatted = formatCoordinatorActivity(log);
  } else {
    formatted = formatEmergencyEventActivity(log);
  }

  return {
    id: log.id || `ACT-${Math.random().toString(36).slice(2, 8)}`,
    category,
    agentLabel: agent,
    timestamp: log.timestamp,
    readableTime: formatReadableTimestamp(log.timestamp),
    isSimulated: Boolean(
      log.isSimulated ||
        log.details?.simulationActive ||
        String(log.dataOrigin || '').includes('SIMULATED')
    ),
    ...formatted,
    technicalDetails: {
      rawOutput: log.outputSummary || 'Not available',
      rawInput: log.inputSummary || 'Not available',
      dataOrigin: log.dataOrigin || 'Not available',
      durationMs: log.durationMs !== undefined ? `${log.durationMs} ms` : 'Not available',
      executionStatus: log.status || 'UNKNOWN',
      routeBreakdown: log.details?.routeBreakdown || null,
      structuredMetadata: log.details || null,
    },
  };
}
