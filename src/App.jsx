import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  LayoutDashboard,
  Lock,
  LogOut,
  Map as MapIcon,
  Package,
  Radio,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import {
  createFloodEmergencyScenario,
  INITIAL_RELIEF_CENTRES,
  INITIAL_REQUESTS,
  INITIAL_SUPPLIERS,
  INITIAL_VEHICLES,
  INITIAL_WEATHER_STATE,
  INITIAL_ZONES,
  SECTOR_CONFIG,
} from './data/sampleData.js';
import { fetchLiveWeather } from './services/weatherService.js';
import {
  advanceDeliveryRemote,
  approveDeliveryRemote,
  fetchApiStatus,
  fetchAuthSession,
  fetchNearbyFacilities,
  fetchOfficialAlerts,
  loginOperator,
  logoutOperator,
  recordEmergencyActionRemote,
  rejectDeliveryRemote,
  restockSupplierRemote,
  syncServerOperations,
} from './services/apiService.js';
import OperatorAuthModal from './components/OperatorAuthModal.jsx';
import { runDisasterIntelligenceAgent } from './agents/disasterAgent.js';
import {
  advanceDeliveryRecord,
  recoverSingleDeliveryWorkflow,
  approveAndDispatchDelivery,
  runAutoTransitWorkflow,
  isActiveTransitStatus,
} from './agents/transitWorkflow.js';
import { runEmergencyOrchestration } from './agents/orchestrator.js';
import OverviewSection from './components/OverviewSection.jsx';
import LiveOperationsSection from './components/LiveOperationsSection.jsx';
import ResourcesSection from './components/ResourcesSection.jsx';
import ActivityLogsPanel from './components/ActivityLogsPanel.jsx';

const NAV_ITEMS = [
  { id: 'overview', label: 'OVERVIEW', icon: LayoutDashboard },
  { id: 'operations', label: 'LIVE OPERATIONS', icon: MapIcon },
  { id: 'resources', label: 'RESOURCES', icon: Package },
  { id: 'activity', label: 'ACTIVITY LOG', icon: Activity },
];

export default function App() {
  const [activeTab, setActiveTab] = useState('overview');

  // Active Emergency Record
  const [activeEmergency, setActiveEmergency] = useState(null);
  const simulationActive = Boolean(activeEmergency?.isSimulated);

  // Weather, external alerts, OSM facilities & API capabilities
  const [weather, setWeather] = useState(INITIAL_WEATHER_STATE);
  const [weatherLoading, setWeatherLoading] = useState(true);
  const [weatherError, setWeatherError] = useState(null);
  const [alertsData, setAlertsData] = useState({
    fetchedAt: null,
    sources: null,
    alerts: [],
  });
  const [alertsLoading, setAlertsLoading] = useState(true);
  const [facilitiesData, setFacilitiesData] = useState({
    status: 'PENDING',
    retrievedAt: null,
    facilities: [],
  });
  const [facilitiesLoading, setFacilitiesLoading] = useState(true);

  const [apiStatus, setApiStatus] = useState({
    ok: false,
    geminiConfigured: false,
    maptilerConfigured: Boolean(import.meta.env.VITE_MAPTILER_API_KEY),
    osrmBaseUrl: import.meta.env.VITE_OSRM_BASE_URL || 'https://router.project-osrm.org',
    geminiModel: null,
  });

  // Operational State
  const [zones, setZones] = useState(INITIAL_ZONES);
  const [suppliers, setSuppliers] = useState(INITIAL_SUPPLIERS);
  const [vehicles, setVehicles] = useState(INITIAL_VEHICLES);
  const [reliefCentres, setReliefCentres] = useState(INITIAL_RELIEF_CENTRES);
  const [requests, setRequests] = useState(INITIAL_REQUESTS);
  const [deliveries, setDeliveries] = useState([]);
  const [shortfalls, setShortfalls] = useState([]);
  const [disasterAssessment, setDisasterAssessment] = useState(null);

  // Coordinator & UX state
  const [orchestrating, setOrchestrating] = useState(false);
  const [aiBrief, setAiBrief] = useState(null);
  const [logs, setLogs] = useState([]);
  const [selectedMapEntity, setSelectedMapEntity] = useState(null);
  const [simulatedTransit, setSimulatedTransit] = useState(false);
  const [autoTransitRunning, setAutoTransitRunning] = useState(false);
  const [autoTransitProgress, setAutoTransitProgress] = useState(null);
  const [autoTransitSummary, setAutoTransitSummary] = useState(null);
  const [retryingDeliveryId, setRetryingDeliveryId] = useState(null);
  const [approvalError, setApprovalError] = useState('');
  const [authSession, setAuthSession] = useState({
    authenticated: false,
    operator: null,
    usingDefaultPasscode: false,
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const didInitialFetchRef = useRef(false);

  const targetLat = activeEmergency?.latitude ?? SECTOR_CONFIG.center.lat;
  const targetLng = activeEmergency?.longitude ?? SECTOR_CONFIG.center.lng;
  const targetLocationName = activeEmergency?.locationName ?? SECTOR_CONFIG.name;

  const appendLogs = useCallback((newEntries) => {
    setLogs((prev) => {
      const seenIds = new Set(prev.map((item) => item.id));
      const uniqueNew = [];
      for (const entry of newEntries.slice().reverse()) {
        if (!seenIds.has(entry.id)) {
          seenIds.add(entry.id);
          uniqueNew.push(entry);
        }
      }
      return [...uniqueNew, ...prev].slice(0, 150);
    });
  }, []);

  const refreshWeather = useCallback(
    async ({ forceRefresh = true } = {}) => {
      setWeatherLoading(true);
      setWeatherError(null);
      const res = await fetchLiveWeather(targetLat, targetLng, {
        forceRefresh,
        locationName: targetLocationName,
      });
      setWeather(res.weather);
      if (!res.ok) {
        setWeatherError(res.error);
      }
      setWeatherLoading(false);

      const disOut = runDisasterIntelligenceAgent({
        weather: res.weather,
        zones,
        simulationActive,
        officialAlerts: alertsData.alerts || [],
        alertSources: alertsData.sources,
      });
      setZones(disOut.updatedZones);
      setDisasterAssessment(disOut.assessment);
      appendLogs([
        {
          id: `LOG-WX-${Date.now()}`,
          timestamp: new Date().toISOString(),
          agent: 'Weather Update',
          category: 'WEATHER',
          status: res.ok ? 'COMPLETED' : 'WARNING',
          durationMs: 1,
          dataOrigin: res.ok ? 'OPEN-METEO LIVE' : 'OPEN-METEO UNAVAILABLE',
          inputSummary: `Location: ${targetLocationName} (${targetLat.toFixed(3)}, ${targetLng.toFixed(3)})`,
          outputSummary: res.ok
            ? `Temp ${res.weather.current.temperatureC}°C, Rainfall ${res.weather.current.rainfallMmH} mm, Wind ${res.weather.current.windSpeedKmh} km/h`
            : `Live weather unavailable (${res.error || 'Network error'})`,
          details: res.ok
            ? {
                status: 'LIVE',
                locationName: targetLocationName,
                temperatureC: res.weather.current.temperatureC,
                apparentTemperatureC: res.weather.current.apparentTemperatureC,
                rainfallMmH: res.weather.current.rainfallMmH,
                windSpeedKmh: res.weather.current.windSpeedKmh,
                humidityPct: res.weather.current.humidityPct,
              }
            : { status: 'UNAVAILABLE', locationName: targetLocationName, error: res.error },
        },
        disOut.logEntry,
      ]);
      return res.weather;
    },
    [
      alertsData.alerts,
      alertsData.sources,
      appendLogs,
      simulationActive,
      targetLat,
      targetLng,
      targetLocationName,
      zones,
    ]
  );

  const refreshAlerts = useCallback(async () => {
    setAlertsLoading(true);
    const res = await fetchOfficialAlerts();
    setAlertsData(res);
    setAlertsLoading(false);
    return res;
  }, []);

  const refreshFacilities = useCallback(async () => {
    setFacilitiesLoading(true);
    const res = await fetchNearbyFacilities(targetLat, targetLng, 6000);
    setFacilitiesData(res);
    setFacilitiesLoading(false);
    return res;
  }, [targetLat, targetLng]);

  useEffect(() => {
    if (didInitialFetchRef.current) return;
    didInitialFetchRef.current = true;

    Promise.all([
      fetchLiveWeather(SECTOR_CONFIG.center.lat, SECTOR_CONFIG.center.lng, {
        forceRefresh: false,
        locationName: SECTOR_CONFIG.name,
      }),
      fetchOfficialAlerts(),
    ]).then(([weatherRes, alertsRes]) => {
      setWeather(weatherRes.weather);
      if (!weatherRes.ok) {
        setWeatherError(weatherRes.error);
      }
      setWeatherLoading(false);
      setAlertsData(alertsRes);
      setAlertsLoading(false);

      const disOut = runDisasterIntelligenceAgent({
        weather: weatherRes.weather,
        zones: INITIAL_ZONES,
        simulationActive: false,
        officialAlerts: alertsRes.alerts || [],
        alertSources: alertsRes.sources,
      });
      setZones(disOut.updatedZones);
      setDisasterAssessment(disOut.assessment);
      appendLogs([disOut.logEntry]);
    });

    fetchNearbyFacilities(SECTOR_CONFIG.center.lat, SECTOR_CONFIG.center.lng, 6000).then(
      (facRes) => {
        setFacilitiesData(facRes);
        setFacilitiesLoading(false);
      }
    );
    fetchApiStatus().then(setApiStatus);
    fetchAuthSession().then(setAuthSession);
  }, [appendLogs]);

  const requireCommanderSession = useCallback(
    (actionLabel = 'perform this operation') => {
      if (authSession.authenticated) return true;
      setApprovalError(`Commander sign-in required to ${actionLabel}.`);
      setAuthModalOpen(true);
      return false;
    },
    [authSession.authenticated]
  );

  const handleOperatorLogin = async (username, passcode) => {
    const res = await loginOperator(username, passcode);
    if (res.ok) {
      setAuthSession({
        authenticated: true,
        operator: res.operator,
        usingDefaultPasscode: Boolean(res.usingDefaultPasscode),
      });
      setApprovalError('');
      await syncServerOperations({
        suppliers,
        vehicles,
        requests,
        deliveries,
        emergencyActive: simulationActive,
      });
    }
    return res;
  };

  const handleOperatorLogout = async () => {
    await logoutOperator();
    setAuthSession((prev) => ({ ...prev, authenticated: false, operator: null }));
  };

  // Simulated GPS transit progression timer for approved IN_TRANSIT deliveries
  useEffect(() => {
    if (!simulatedTransit) return undefined;
    const isTransitActive = (d) => isActiveTransitStatus(d.status);
    const hasActive = deliveries.some(isTransitActive);
    if (!hasActive) return undefined;

    const timer = setInterval(() => {
      const nextDeliveries = deliveries.map((d) =>
        isTransitActive(d) ? advanceDeliveryRecord(d) : d
      );
      const newlyDelivered = nextDeliveries.filter(
        (nd, idx) => nd.status === 'DELIVERED' && deliveries[idx]?.status !== 'DELIVERED'
      );

      setDeliveries(nextDeliveries);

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
            inputSummary: `${d.vehicleCallsign} completed transit to ${d.reliefCentreName}`,
            outputSummary: `Delivered ${d.totalUnits} relief units to ${d.reliefCentreId}; vehicle returned to AVAILABLE.`,
            details: {
              vehicleCallsign: `${d.vehicleCallsign} (${d.vehicleId})`,
              destination: `${d.reliefCentreName} (${d.reliefCentreId})`,
              units: d.totalUnits,
              trackingMode: d.trackingMode || 'SIMULATED_GPS',
            },
          }))
        );
      }

      if (!nextDeliveries.some(isTransitActive)) {
        setSimulatedTransit(false);
      }
    }, 2200);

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
      simulationActive,
      suppliers,
      vehicles,
      weather,
      zones,
    ]
  );

  // Repeatable flood emergency demonstration workflow
  const handleActivateFloodEmergency = async () => {
    if (!requireCommanderSession('activate the flood emergency scenario')) return;
    const emgAuth = await recordEmergencyActionRemote('ACTIVATE', 'EMG-SIM-FLOOD-01');
    if (!emgAuth.ok) {
      setApprovalError(emgAuth.error || 'Commander authorisation required.');
      if (emgAuth.status === 401) setAuthModalOpen(true);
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

    // Fetch (or use 10-min cached) Open-Meteo weather for the active emergency coordinates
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
    const rstAuth = await recordEmergencyActionRemote('RESET', activeEmergency?.id || 'EMG-SIM-FLOOD-01');
    if (!rstAuth.ok) {
      setApprovalError(rstAuth.error || 'Commander authorisation required.');
      if (rstAuth.status === 401) setAuthModalOpen(true);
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
      if (syncRes.status === 401) setAuthModalOpen(true);
      return;
    }

    const remoteRes = await approveDeliveryRemote(deliveryId);
    if (!remoteRes.ok) {
      setApprovalError(remoteRes.error || 'Backend rejected dispatch approval.');
      if (remoteRes.status === 401) setAuthModalOpen(true);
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
      if (syncRes.status === 401) setAuthModalOpen(true);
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
  };

  const handleRejectDelivery = async (deliveryId) => {
    if (!requireCommanderSession('cancel or reject a delivery')) return;
    const target = deliveries.find((d) => d.id === deliveryId);
    if (
      !target ||
      (target.status !== 'PENDING_APPROVAL' &&
        target.status !== 'BLOCKED_NO_SAFE_ROUTE' &&
        target.status !== 'ROUTE_UNAVAILABLE' &&
        target.status !== 'COULD_NOT_PREPARE' &&
        target.status !== 'HUMAN_INTERVENTION_REQUIRED')
    ) {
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
      setAuthModalOpen(true);
      return;
    }

    // Release vehicle back to AVAILABLE
    setVehicles((prev) =>
      prev.map((v) =>
        v.id === target.vehicleId
          ? { ...v, status: 'AVAILABLE', assignedDeliveryId: null }
          : v
      )
    );

    // Return cancelled shipment units to supplier inventory cleanly
    setSuppliers((prev) =>
      prev.map((sup) => {
        if (sup.id !== target.supplierId) return sup;
        const nextInv = { ...sup.inventory };
        for (const [cat, qty] of Object.entries(target.items || {})) {
          nextInv[cat] = (nextInv[cat] || 0) + Number(qty || 0);
        }
        const total = Object.values(nextInv).reduce((s, n) => s + n, 0);
        return {
          ...sup,
          inventory: nextInv,
          status: total < 150 ? 'LOW_STOCK' : 'OPERATIONAL',
        };
      })
    );

    // Restore cancelled units to request remainingItems so it can be re-planned
    setRequests((prev) =>
      prev.map((req) => {
        if (req.id !== target.requestId) return req;
        const prevRem = req.remainingItems || {};
        const nextRem = { ...prevRem };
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
      if (remoteRes.status === 401) setAuthModalOpen(true);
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
          outputSummary: `${updated.vehicleCallsign} delivered ${updated.totalUnits} units to ${updated.reliefCentreId}.`,
          details: {
            vehicleCallsign: `${updated.vehicleCallsign} (${updated.vehicleId})`,
            destination: `${updated.reliefCentreName} (${updated.reliefCentreId})`,
            units: updated.totalUnits,
            trackingMode: updated.trackingMode || 'SIMULATED_GPS',
          },
        },
      ]);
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
      if (remoteRes.status === 401) setAuthModalOpen(true);
      return;
    }

    setSuppliers((prev) =>
      prev.map((sup) => {
        if (sup.id !== supplierId) return sup;
        const nextInv = {
          ...sup.inventory,
          [category]: (sup.inventory[category] || 0) + addQty,
        };
        const total = Object.values(nextInv).reduce((s, n) => s + n, 0);
        return {
          ...sup,
          inventory: nextInv,
          status: total < 150 ? 'LOW_STOCK' : 'OPERATIONAL',
        };
      })
    );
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
  };

  // Summary metrics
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
    const activeTransit = deliveries.filter(
      (d) =>
        d.status === 'DISPATCHED' ||
        d.status === 'EN_ROUTE' ||
        d.status === 'AT_CHECKPOINT'
    );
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

  // Plain-language "What Needs Attention" items
  const attentionItems = useMemo(() => {
    const items = [];

    if (metrics.blockedCount > 0) {
      items.push({
        id: 'att-blocked',
        level: 'critical',
        title: `${metrics.blockedCount} delivery route(s) blocked by flood hazard zones`,
        description:
          'No verified safe road route is available through prohibited flood zones. Review and intervene in Live Operations.',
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
          'Routes use unverified OSRM road paths and require commander sign-off before vehicles dispatch.',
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

  // 7-Step Emergency Response Workflow state
  const workflowSteps = useMemo(() => {
    const hasActiveScenario = simulationActive || requests.some((r) => r.status !== 'PENDING');
    const hasAnalysis = Boolean(disasterAssessment);
    const hasAllocations =
      requests.some((r) => r.status === 'ALLOCATED' || r.status === 'PARTIAL') ||
      deliveries.length > 0;
    const hasVehiclesAssigned = deliveries.length > 0;
    const hasRoutesChecked =
      deliveries.length > 0 && deliveries.some((d) => d.hasRoadGeometry || d.osrmCode);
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
        detail: 'Match fleet capacity and flood capability',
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
          : 'Validate OSRM road geometry against hazard zones',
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
          metrics.completedDeliveriesCount > 0 && metrics.activeTransitCount === 0 && !awaitingApproval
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

  return (
    <div className="min-h-screen bg-[#060a12] text-slate-100 flex flex-col">
      {/* Clean Top Command Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#080d18]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-500/40 bg-cyan-500/15">
              <Radio className="h-5 w-5 text-cyan-400" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-wider text-white sm:text-lg">
                  RELIEFGRID AI
                </h1>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    simulationActive
                      ? 'border-red-500/40 bg-red-500/15 text-red-300'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  {simulationActive ? 'SIMULATED FLOOD ACTIVE' : 'MONITORING'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Autonomous Emergency Response &amp; Relief Logistics
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {authSession.authenticated ? (
              <button
                type="button"
                onClick={handleOperatorLogout}
                title={`Signed in as ${authSession.operator?.username || 'commander'} — click to sign out`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{authSession.operator?.username || 'commander'}</span>
                <LogOut className="h-3 w-3 opacity-75" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
              >
                <Lock className="h-3.5 w-3.5" />
                Commander Sign In
              </button>
            )}

            {simulationActive && (
              <button
                type="button"
                onClick={handleResetSimulation}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Simulation
              </button>
            )}

            <button
              type="button"
              onClick={handleActivateFloodEmergency}
              disabled={orchestrating}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold uppercase tracking-wider shadow-lg transition disabled:opacity-60 ${
                simulationActive
                  ? 'border border-amber-500/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                  : 'bg-red-600 text-white shadow-red-600/25 hover:bg-red-500'
              }`}
            >
              <AlertOctagon className="h-4 w-4" aria-hidden="true" />
              {orchestrating
                ? 'Coordinating...'
                : simulationActive
                  ? 'Re-Run Flood Emergency'
                  : 'Activate Flood Emergency'}
            </button>
          </div>
        </div>

        {/* 4 Simplified Primary Navigation Tabs */}
        <nav
          aria-label="Primary Navigation"
          className="border-t border-slate-800/70 bg-[#070c16]"
        >
          <div className="mx-auto flex max-w-[1600px] flex-wrap gap-1 px-4 py-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold tracking-wide transition ${
                    isActive
                      ? 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                      : 'border border-transparent text-slate-400 hover:bg-slate-900 hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{item.label}</span>
                  {item.id === 'operations' &&
                    (metrics.pendingApprovalCount > 0 || metrics.blockedCount > 0) && (
                      <span className="rounded-full bg-amber-500/25 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
                        {metrics.pendingApprovalCount + metrics.blockedCount}
                      </span>
                    )}
                </button>
              );
            })}
          </div>
        </nav>

        {simulationActive && (
          <div className="border-t border-red-500/30 bg-red-950/35 px-4 py-1.5 text-center text-xs text-red-200">
            <strong>SIMULATED EMERGENCY ACTIVE:</strong> Flood hazard zones and emergency requests
            are simulated. Weather observations (Open-Meteo) and external alerts (NDMA SACHET /
            GDACS) are live.
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 lg:p-5">
        {activeTab === 'overview' && (
          <OverviewSection
            activeEmergency={activeEmergency}
            simulationActive={simulationActive}
            disasterAssessment={disasterAssessment}
            weather={weather}
            weatherLoading={weatherLoading}
            weatherError={weatherError}
            onRefreshWeather={() => refreshWeather({ forceRefresh: true })}
            metrics={metrics}
            attentionItems={attentionItems}
            onNavigate={setActiveTab}
            onActivateFlood={handleActivateFloodEmergency}
            orchestrating={orchestrating}
          />
        )}

        {activeTab === 'operations' && (
          <LiveOperationsSection
            workflowSteps={workflowSteps}
            zones={zones}
            suppliers={suppliers}
            reliefCentres={reliefCentres}
            vehicles={vehicles}
            deliveries={deliveries}
            osmFacilities={facilitiesData.facilities || []}
            simulationActive={simulationActive}
            selectedMapEntity={selectedMapEntity}
            onSelectMapEntity={setSelectedMapEntity}
            onAdvanceDelivery={handleAdvanceDelivery}
            onRetryRoute={handleRetryRoute}
            onApproveDelivery={handleApproveDelivery}
            onRejectDelivery={handleRejectDelivery}
            onApproveAllDeliveries={handleApproveAllDeliveries}
            onRunAutoTransit={handleRunAutoTransit}
            autoTransitRunning={autoTransitRunning}
            autoTransitProgress={autoTransitProgress}
            autoTransitSummary={autoTransitSummary}
            retryingDeliveryId={retryingDeliveryId}
            simulatedTransit={simulatedTransit}
            onToggleSimulatedTransit={() => setSimulatedTransit((v) => !v)}
            approvalError={approvalError}
            pendingApprovalCount={metrics.pendingApprovalCount}
            blockedCount={metrics.blockedCount}
            aiBrief={aiBrief}
            alertsData={alertsData}
            alertsLoading={alertsLoading}
            onRefreshAlerts={refreshAlerts}
            facilitiesData={facilitiesData}
            facilitiesLoading={facilitiesLoading}
            onRefreshFacilities={refreshFacilities}
            weather={weather}
            weatherLoading={weatherLoading}
            weatherError={weatherError}
            onRefreshWeather={() => refreshWeather({ forceRefresh: true })}
            onReRunCoordination={() => executeOrchestration()}
            orchestrating={orchestrating}
          />
        )}

        {activeTab === 'resources' && (
          <ResourcesSection
            suppliers={suppliers}
            vehicles={vehicles}
            requests={requests}
            reliefCentres={reliefCentres}
            onRestockSupplier={handleRestockSupplier}
            onToggleVehicleMaintenance={handleToggleVehicleMaintenance}
            onAddRequest={handleAddRequest}
            onRunCoordinator={() => executeOrchestration()}
            orchestrating={orchestrating}
          />
        )}

        {activeTab === 'activity' && (
          <ActivityLogsPanel
            logs={logs}
            apiStatus={apiStatus}
            weatherSource={weather.source}
            alertsData={alertsData}
            facilitiesData={facilitiesData}
          />
        )}
      </main>

      <OperatorAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onLogin={handleOperatorLogin}
        usingDefaultPasscode={authSession.usingDefaultPasscode}
      />
    </div>
  );
}
