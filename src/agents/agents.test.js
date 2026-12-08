import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allocateSupplies } from './supplyAgent.js';
import { assignVehicles } from './fleetAgent.js';
import {
  advanceDeliveryRecord,
  approveAndDispatchDelivery,
  recalculateDeliveryRoute,
  runAutoTransitWorkflow,
} from './transitWorkflow.js';
import { recoverBlockedDelivery } from './recoveryEngine.js';
import {
  computeRouteForAssignment,
  evaluatePathAgainstHazards,
  isValidRoadGeometry,
} from './routeAgent.js';
import { runEmergencyOrchestration } from './orchestrator.js';
import { validateGeminiAnalysis } from '../utils/aiValidation.js';
import { handleApiRequest, normalizeNdmaAlerts, parseGdacsRss } from '../../server/apiHandlers.js';
import { clearWeatherCache, fetchLiveWeather } from '../services/weatherService.js';
import {
  createFloodEmergencyScenario,
  INITIAL_RELIEF_CENTRES,
  INITIAL_SUPPLIERS,
  INITIAL_VEHICLES,
  INITIAL_ZONES,
  SIMULATED_WATER_CORRIDORS,
} from '../data/sampleData.js';
import { circlePolygonCoordinates, toLatLng } from '../utils/geo.js';
import { formatActivityEntry } from '../utils/activityFormatter.js';

describe('Emergency Creation & Activation', () => {
  it('creates an explicit emergency event record, affected zones, and simulated relief requests', () => {
    const scenario = createFloodEmergencyScenario(INITIAL_ZONES, INITIAL_RELIEF_CENTRES);
    expect(scenario.emergencyEvent.id).toBe('EMG-SIM-FLOOD-01');
    expect(scenario.emergencyEvent.severity).toBe('CRITICAL');
    expect(scenario.emergencyEvent.isSimulated).toBe(true);
    expect(scenario.emergencyEvent.latitude).toBeCloseTo(19.088, 2);
    expect(scenario.updatedZones.filter((z) => z.riskLevel === 'CRITICAL')).toHaveLength(2);
    expect(scenario.simulatedRequests).toHaveLength(4);
  });
});

describe('Open-Meteo Free Live Weather Integration (Parsing, Caching & Failure Handling)', () => {
  beforeEach(() => {
    clearWeatherCache();
  });

  it('parses current, apparent temp, precip probability, timestamps, caches for 10m, and supports forceRefresh', async () => {
    const origFetch = globalThis.fetch;
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('flood-api.open-meteo.com')) {
        return {
          ok: true,
          json: async () => ({
            daily: {
              time: ['2026-12-08'],
              river_discharge: [0.9],
              river_discharge_max: [1.1],
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          latitude: 19.088,
          longitude: 72.892,
          current: {
            time: '2026-12-08T14:30',
            temperature_2m: 31.4,
            apparent_temperature: 34.2,
            relative_humidity_2m: 58,
            precipitation: 1.4,
            rain: 1.4,
            weather_code: 61,
            wind_speed_10m: 14.5,
          },
          hourly: {
            time: [
              '2026-12-08T00:00',
              '2026-12-08T01:00',
              '2026-12-08T02:00',
              '2026-12-08T03:00',
            ],
            rain: [0.2, 0.5, 1.1, 2.0],
            precipitation_probability: [15, 25, 45, 60],
          },
        }),
      };
    });
    globalThis.fetch = /** @type {any} */ (fetchMock);

    try {
      const first = await fetchLiveWeather(19.088, 72.892);
      expect(first.ok).toBe(true);
      expect(first.cached).toBe(false);
      expect(first.weather.attribution).toBe('Weather data by Open-Meteo.com');
      expect(first.weather.current.temperatureC).toBe(31.4);
      expect(first.weather.current.apparentTemperatureC).toBe(34.2);
      expect(first.weather.hourly[0].precipProbPct).toBe(45);
      expect(first.weather.hourly[0].timestamp).toBe('2026-12-08T00:00');
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Second call without forceRefresh should hit cache (0 additional fetch calls)
      const second = await fetchLiveWeather(19.088, 72.892);
      expect(second.cached).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Manual refresh bypasses cache
      const third = await fetchLiveWeather(19.088, 72.892, { forceRefresh: true });
      expect(third.cached).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('returns UNAVAILABLE with null readings (no fabricated weather) when Open-Meteo fails', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network offline'));
    try {
      const res = await fetchLiveWeather(19.088, 72.892);
      expect(res.ok).toBe(false);
      expect(res.weather.status).toBe('UNAVAILABLE');
      expect(res.weather.current).toBeNull();
      expect(res.weather.hourly).toEqual([]);
      expect(res.weather.floodForecast.status).toBe('UNAVAILABLE');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('Coordinate Order & Road Geometry Validation', () => {
  it('preserves GeoJSON [longitude, latitude] order and validates LineString points', () => {
    expect(toLatLng([72.8777, 19.076])).toEqual({ lat: 19.076, lng: 72.8777 });
    expect(isValidRoadGeometry([[72.909, 19.124], [72.901, 19.11], [72.883, 19.072]])).toBe(true);
    expect(isValidRoadGeometry([[72.909, 19.124]])).toBe(false);
    expect(isValidRoadGeometry([[200, 95], [72.88, 19.07]])).toBe(false);
  });
});

describe('OSRM Backend Handler & Response Parsing', () => {
  it('constructs OSRM URL with lng,lat and steps=true and handles NoRoute cleanly', async () => {
    const origFetch = globalThis.fetch;
    const requestedUrls = [];
    globalThis.fetch = /** @type {any} */ (vi.fn(async (url) => {
      requestedUrls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          code: 'NoRoute',
          message: 'Impossible route between points',
          routes: [],
        }),
      };
    }));

    try {
      const req = {
        method: 'POST',
        url: '/api/routes',
        on(evt, cb) {
          if (evt === 'data') {
            cb(
              Buffer.from(
                JSON.stringify({
                  origin: { lat: 19.124, lng: 72.909 },
                  destination: { lat: 19.072, lng: 72.883 },
                })
              )
            );
          }
          if (evt === 'end') cb();
        },
      };
      let status = 0;
      let bodyText = '';
      const res = {
        statusCode: 0,
        setHeader() {},
        end(txt) {
          status = this.statusCode;
          bodyText = txt;
        },
      };

      await handleApiRequest(req, res, {});
      expect(requestedUrls[0]).toContain(
        '/route/v1/driving/72.909,19.124;72.883,19.072?overview=full&geometries=geojson&alternatives=true&steps=true'
      );
      expect(status).toBe(422);
      expect(JSON.parse(bodyText).osrmCode).toBe('NoRoute');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('Route Intelligence Agent — Full Road Geometry, No Straight-Line Fallback & Hazard Blocking', () => {
  const origin = { lat: 19.0, lng: 72.84 };
  const destination = { lat: 19.14, lng: 72.94 };
  const simulatedHazards = [
    {
      id: 'Z-MID',
      center: { lat: 19.07, lng: 72.89 },
      radiusKm: 2.2,
      riskLevel: 'CRITICAL',
      isSimulated: true,
    },
  ];

  it('rejects primary OSRM route intersecting a hazard zone and selects clean alternative road geometry', async () => {
    const roadAltCoords = [
      [72.84, 19.0],
      [72.825, 19.03],
      [72.812, 19.07],
      [72.83, 19.11],
      [72.94, 19.14],
    ];
    const mockOsrmFetcher = vi.fn().mockResolvedValue({
      ok: true,
      osrmCode: 'Ok',
      endpoint: 'https://router.project-osrm.org',
      routes: [
        {
          index: 0,
          distanceMeters: 16000,
          durationSeconds: 1200,
          coordinates: [
            [72.84, 19.0],
            [72.89, 19.07],
            [72.94, 19.14],
          ],
        },
        {
          index: 1,
          distanceMeters: 21500,
          durationSeconds: 1500,
          coordinates: roadAltCoords,
        },
      ],
    });

    const route = await computeRouteForAssignment({
      vehicleId: 'VEH-01',
      origin,
      destinationId: 'RC-03',
      destination,
      hazardZones: simulatedHazards,
      osrmFetcher: mockOsrmFetcher,
    });

    expect(route.provider).toBe('OSRM_ALTERNATIVE_ROUTE');
    expect(route.hasRoadGeometry).toBe(true);
    expect(route.geojsonCoordinates).toEqual(roadAltCoords);
    expect(route.rejectedRoutes).toHaveLength(1);
    expect(route.visualState).toBe('UNVERIFIED');
    expect(route.isSafeVerified).toBe(false);
    expect(route.canApproveDispatch).toBe(true);
  });

  it('blocks dispatch when EVERY OSRM road route intersects a prohibited CRITICAL hazard zone', async () => {
    const roadThroughHazard = [
      [72.84, 19.0],
      [72.87, 19.04],
      [72.89, 19.07],
      [72.94, 19.14],
    ];
    const mockOsrmFetcher = vi.fn().mockResolvedValue({
      ok: true,
      osrmCode: 'Ok',
      routes: [
        { index: 0, distanceMeters: 17400, durationSeconds: 1320, coordinates: roadThroughHazard },
      ],
    });

    const route = await computeRouteForAssignment({
      vehicleId: 'VEH-04',
      origin,
      destinationId: 'RC-01',
      destination,
      hazardZones: simulatedHazards,
      osrmFetcher: mockOsrmFetcher,
    });

    expect(route.hasRoadGeometry).toBe(true);
    expect(route.geojsonCoordinates).toEqual(roadThroughHazard);
    expect(route.blockedByHazard).toBe(true);
    expect(route.canApproveDispatch).toBe(false);
    expect(route.visualState).toBe('HAZARD');
    expect(route.verificationStatus).toBe('NO_VERIFIED_SAFE_ROUTE');
  });

  it('prevents straight-line fallback when OSRM fails or returns invalid geometry', async () => {
    const failingOsrm = vi.fn().mockResolvedValue({
      ok: false,
      osrmCode: 'NoRoute',
      error: 'OSRM could not find a road route',
      routes: [],
    });

    const unavailable = await computeRouteForAssignment({
      vehicleId: 'VEH-02',
      origin,
      destinationId: 'RC-01',
      destination,
      hazardZones: simulatedHazards,
      osrmFetcher: failingOsrm,
    });

    expect(unavailable.hasRoadGeometry).toBe(false);
    expect(unavailable.geojsonCoordinates).toEqual([]);
    expect(unavailable.distanceKm).toBeNull();
    expect(unavailable.canApproveDispatch).toBe(false);
    expect(unavailable.verificationStatus).toBe('ROUTE_UNAVAILABLE');
  });

  it('distinguishes verified vs simulated hazard intersections', () => {
    const verifiedHazard = [
      { id: 'Z-REAL', center: { lat: 19.07, lng: 72.89 }, radiusKm: 2.2, riskLevel: 'CRITICAL', isSimulated: false },
    ];
    const check = evaluatePathAgainstHazards(
      [
        [72.84, 19.0],
        [72.94, 19.14],
      ],
      verifiedHazard
    );
    expect(check.verifiedHazardIntersection).toBe(true);
    expect(check.simulatedHazardIntersection).toBe(false);
    expect(check.prohibitedIntersection).toBe(true);
  });
});

describe('Supply Chain Agent — Priority, Negative Inventory & Double-Allocation Prevention', () => {
  it('tracks remainingItems on PARTIAL requests so subsequent runs do not double-allocate', () => {
    const suppliers = [
      { id: 'S1', name: 'Hub', lat: 19.1, lng: 72.9, status: 'OPERATIONAL', inventory: { water: 60 } },
    ];
    const reliefCentres = [{ id: 'RC-1', name: 'Camp', lat: 19.1, lng: 72.9 }];
    const requests = [
      { id: 'REQ-1', reliefCentreId: 'RC-1', priority: 'CRITICAL', status: 'PENDING', createdAt: '2026-12-08', items: { water: 100 } },
    ];

    // Pass 1: allocates 60, leaves 40 remaining
    const pass1 = allocateSupplies({ requests, suppliers, reliefCentres });
    expect(pass1.totalAllocatedUnits).toBe(60);
    expect(pass1.updatedRequests[0].status).toBe('PARTIAL');
    expect(pass1.updatedRequests[0].remainingItems).toEqual({ water: 40 });
    expect(pass1.updatedSuppliers[0].inventory.water).toBe(0);

    // Restock hub with 100 water, re-run on PARTIAL request -> should only allocate remaining 40 (NOT 100!)
    const restocked = [{ ...pass1.updatedSuppliers[0], inventory: { water: 100 } }];
    const pass2 = allocateSupplies({
      requests: pass1.updatedRequests,
      suppliers: restocked,
      reliefCentres,
    });
    expect(pass2.totalAllocatedUnits).toBe(40);
    expect(pass2.updatedSuppliers[0].inventory.water).toBe(60);
    expect(pass2.updatedRequests[0].status).toBe('ALLOCATED');
  });
});

describe('Vehicle Assignment, Gemini Validation, Alert Parsing & Coordinator', () => {
  it('preserves vehicle originCoords and stages human approval', () => {
    const suppliers = [{ id: 'SUP-1', name: 'Powai Hub', lat: 19.124, lng: 72.909 }];
    const reliefCentres = [{ id: 'RC-DRY', name: 'Bhandup Camp', lat: 19.149, lng: 72.936 }];
    const vehicles = [
      {
        id: 'VEH-REMOTE',
        callsign: 'ALPHA-1',
        typeLabel: '4x4',
        capacityUnits: 200,
        floodCapable: true,
        status: 'AVAILABLE',
        trackingMode: 'SIMULATED_GPS',
        lat: 19.054,
        lng: 72.928,
      },
    ];
    const assigned = assignVehicles({
      allocations: [
        {
          id: 'ALLOC-1',
          requestId: 'REQ-1',
          supplierId: 'SUP-1',
          reliefCentreId: 'RC-DRY',
          priority: 'HIGH',
          items: { water: 80 },
          totalUnits: 80,
        },
      ],
      vehicles,
      suppliers,
      reliefCentres,
      hazardZones: [],
      requireApproval: true,
    });
    expect(assigned.deliveries[0].originCoords).toEqual({ lat: 19.054, lng: 72.928 });
    expect(assigned.deliveries[0].status).toBe('PENDING_APPROVAL');
  });

  it('validates Gemini structured JSON outputs and parses GDACS/NDMA alerts', () => {
    expect(
      validateGeminiAnalysis(
        JSON.stringify({
          executiveSummary: 'Summary',
          severityAssessment: 'WARNING',
          priorityZones: [],
          supplyRecommendations: [],
          routeSafetyWarnings: [],
          fleetRecommendations: [],
          approvalRequiredNotice: 'Approve first.',
        })
      ).valid
    ).toBe(true);
    expect(validateGeminiAnalysis({ executiveSummary: 'x', severityAssessment: 'BAD' }).valid).toBe(
      false
    );

    const gdacs = parseGdacsRss(
      '<rss><channel><item><title>Flood</title><gdacs:alertlevel>Orange</gdacs:alertlevel><gdacs:eventtype>FL</gdacs:eventtype><geo:lat>19.0</geo:lat><geo:long>72.8</geo:long></item></channel></rss>'
    );
    expect(gdacs[0].severity).toBe('WARNING');
    const ndma = normalizeNdmaAlerts([
      { identifier: '1', severity: 'WARNING', disaster_type: 'Rain', area_description: 'Mumbai' },
    ]);
    expect(ndma[0].source).toBe('NDMA SACHET');
  });

  it('handles unavailable weather inside Emergency Coordinator without crashing', async () => {
    const result = await runEmergencyOrchestration({
      weather: { status: 'UNAVAILABLE', source: 'OPEN_METEO_UNAVAILABLE', current: null, hourly: [] },
      zones: [{ id: 'Z-1', center: { lat: 19.07, lng: 72.88 }, radiusKm: 1.5, riskLevel: 'NORMAL', isSimulated: false }],
      suppliers: [{ id: 'S-1', name: 'Hub', lat: 19.12, lng: 72.91, status: 'OPERATIONAL', inventory: { water: 100 } }],
      vehicles: [{ id: 'V-1', callsign: 'A-1', typeLabel: '4x4', capacityUnits: 150, floodCapable: true, status: 'AVAILABLE', lat: 19.12, lng: 72.91 }],
      requests: [{ id: 'REQ-1', reliefCentreId: 'RC-1', priority: 'HIGH', status: 'PENDING', createdAt: '2026-12-08', items: { water: 50 } }],
      reliefCentres: [{ id: 'RC-1', name: 'Camp', lat: 19.07, lng: 72.88 }],
      simulationActive: false,
      useOsrm: false,
      useGemini: false,
      requireApproval: true,
    });
    expect(result.aiBrief.structured.executiveSummary).toContain('unavailable');
    expect(result.newDeliveries[0].status).toBe('ROUTE_UNAVAILABLE');
    const poly = circlePolygonCoordinates({ lat: 19.076, lng: 72.8777 }, 2.0, 24);
    expect(poly[0]).toHaveLength(25);
  });
});

describe('Activity Log Presentation Formatter (All Categories & Missing Data Fallback)', () => {
  it('formats Route, Supply, Fleet, Disaster, Weather, Coordinator, Approval, and Emergency events cleanly', () => {
    const routeCard = formatActivityEntry({
      id: 'L1',
      agent: 'Route Intelligence Agent',
      status: 'WARNING',
      timestamp: '2026-12-08T09:00:00Z',
      outputSummary: '8 road route(s) (3642 coords), 7 hazard path(s) rejected, 5 dispatch-blocked, 0 unavailable.',
      details: {
        routesCalculated: 8,
        hazardIntersections: 7,
        dispatchBlocked: 5,
        routesUnavailable: 0,
        simulatedHazardsActive: true,
      },
    });
    expect(routeCard.title).toBe('Delivery routes analysed');
    expect(routeCard.statusTone).toBe('warning');
    expect(routeCard.metrics.find((m) => m.label === 'Routes calculated').value).toBe('8');
    expect(routeCard.technicalDetails.rawOutput).toContain('3642 coords');

    const supplyCard = formatActivityEntry({
      agent: 'Supply Chain Agent',
      status: 'WARNING',
      details: {
        requestsProcessed: 6,
        suppliesAllocated: 1200,
        requestsAwaitingSupplies: 1,
        allocationFailures: 0,
      },
    });
    expect(supplyCard.title).toBe('Relief supplies allocated');
    expect(supplyCard.statusLabel).toBe('Partially completed');

    const fleetCard = formatActivityEntry({
      agent: 'Fleet Management Agent',
      status: 'COMPLETED',
      details: {
        vehiclesEvaluated: 8,
        vehiclesAssigned: 6,
        vehiclesRemainingAvailable: 2,
        assignmentsBlocked: 0,
      },
    });
    expect(fleetCard.title).toBe('Delivery vehicles assigned');
    expect(fleetCard.statusTone).toBe('success');

    const disasterCard = formatActivityEntry({
      agent: 'Disaster Intelligence Agent',
      status: 'WARNING',
      isSimulated: true,
      details: {
        weatherSource: 'Open-Meteo (Live)',
        alertSourcesText: 'NDMA (9), GDACS (10)',
        severity: 'CRITICAL',
        affectedZoneIds: ['Z-KURLA', 'Z-MITHI'],
        simulationActive: true,
      },
    });
    expect(disasterCard.title).toBe('Emergency conditions analysed');
    expect(disasterCard.isSimulated).toBe(true);

    const weatherCard = formatActivityEntry({
      agent: 'Weather Update',
      status: 'COMPLETED',
      details: { status: 'LIVE', temperatureC: 32.0, rainfallMmH: 0.0, windSpeedKmh: 10.2, humidityPct: 47 },
    });
    expect(weatherCard.title).toBe('Live weather updated');

    const coordCard = formatActivityEntry({
      agent: 'Emergency Coordinator',
      status: 'WARNING',
      details: { agentsExecuted: 4, agentsSuccessful: 2, agentsWithWarningsOrErrors: 2, pendingHumanApprovals: 3 },
    });
    expect(coordCard.title).toBe('Emergency response coordination');

    const pendingApproval = formatActivityEntry({
      agent: 'Human Approval',
      status: 'PENDING',
      details: {
        approvalState: 'PENDING',
        vehicle: 'LOGI-TRK-08',
        destination: 'RC-06',
        supplies: '200 units',
        routeVerification: 'UNVERIFIED_FIELD_CONDITIONS',
      },
    });
    expect(pendingApproval.title).toBe('Delivery approval required');
    expect(pendingApproval.statusLabel).toBe('Pending approval');
    expect(pendingApproval.statusTone).toBe('warning');

    const emergencyCard = formatActivityEntry({
      agent: 'Emergency Event',
      isSimulated: true,
      details: { locationName: 'Mumbai Coastal', severity: 'CRITICAL', affectedZones: 4, requestsGenerated: 4 },
    });
    expect(emergencyCard.title).toBe('Flood emergency activated');
    expect(emergencyCard.isSimulated).toBe(true);

    // Missing/unstructured fallback never crashes or invents metrics
    const fallbackCard = formatActivityEntry({
      agent: 'Supply Chain Agent',
      outputSummary: 'Raw unstructured fallback string',
    });
    expect(fallbackCard.title).toBe('Relief supplies allocated');
    expect(fallbackCard.metrics[0].value).toBe('Not available');
    expect(fallbackCard.technicalDetails.rawOutput).toBe('Raw unstructured fallback string');
  });
});

describe('Retry Routing, Auto Transit Workflow & Dispatch Approval State Transitions', () => {
  const hazardZones = [
    {
      id: 'Z-KURLA',
      name: 'Kurla Flood Zone',
      riskLevel: 'CRITICAL',
      isSimulated: true,
      center: { lat: 19.07, lng: 72.89 },
      radiusKm: 2.2,
    },
  ];

  const baseVehicles = [
    {
      id: 'VEH-01',
      callsign: 'RESCUE-01',
      typeLabel: '4x4 Truck',
      capacityUnits: 200,
      floodCapable: true,
      status: 'AVAILABLE',
      assignedDeliveryId: null,
      lat: 19.054,
      lng: 72.928,
    },
    {
      id: 'VEH-02',
      callsign: 'RESCUE-02',
      typeLabel: '4x4 Van',
      capacityUnits: 150,
      floodCapable: true,
      status: 'AVAILABLE',
      assignedDeliveryId: null,
      lat: 19.124,
      lng: 72.909,
    },
  ];

  const baseBlockedDelivery = {
    id: 'DEL-101',
    requestId: 'REQ-10',
    supplierId: 'SUP-01',
    supplierName: 'Powai Hub',
    vehicleId: 'VEH-01',
    vehicleCallsign: 'RESCUE-01',
    reliefCentreId: 'RC-01',
    reliefCentreName: 'Bhandup Camp',
    items: { water: 50 },
    totalUnits: 50,
    originCoords: { lat: 19.0, lng: 72.8 }, // stale coordinate to prove latest vehicle coords are used
    pickupCoords: { lat: 19.124, lng: 72.909 },
    destinationCoords: { lat: 19.149, lng: 72.936 },
    status: 'BLOCKED_NO_SAFE_ROUTE',
    approvalStatus: 'BLOCKED',
    canApproveDispatch: false,
    routeVerification: 'NO_VERIFIED_SAFE_ROUTE',
    visualState: 'HAZARD',
    hasRoadGeometry: true,
    geojsonCoordinates: [
      [72.88, 19.06],
      [72.89, 19.07],
      [72.936, 19.149],
    ],
    progressPct: 0,
  };

  const clearRoad = [
    [72.928, 19.054],
    [72.94, 19.08],
    [72.945, 19.115],
    [72.936, 19.149],
  ];

  const hazardRoad = [
    [72.928, 19.054],
    [72.89, 19.07],
    [72.936, 19.149],
  ];

  it('Retry finds clean OSRM alternative using latest vehicle coordinates and stages AWAITING_APPROVAL without changing inventory', async () => {
    const osrmFetcher = vi.fn().mockResolvedValue({
      ok: true,
      osrmCode: 'Ok',
      routes: [
        { index: 0, distanceMeters: 16200, durationSeconds: 1200, coordinates: hazardRoad },
        { index: 1, distanceMeters: 19800, durationSeconds: 1500, coordinates: clearRoad },
      ],
    });

    const result = await recalculateDeliveryRoute({
      delivery: baseBlockedDelivery,
      vehicles: baseVehicles,
      hazardZones,
      osrmFetcher,
    });

    expect(osrmFetcher).toHaveBeenCalledTimes(1);
    const originArg = osrmFetcher.mock.calls[0][0];
    expect(originArg).toEqual({ lat: 19.054, lng: 72.928 }); // latest vehicle coords used

    expect(result.outcome).toBe('VERIFIED');
    expect(result.usedAlternative).toBe(true);
    expect(result.updatedDelivery.routeVerification).toBe('VERIFIED');
    expect(result.updatedDelivery.visualState).toBe('VERIFIED');
    expect(result.updatedDelivery.status).toBe('PENDING_APPROVAL');
    expect(result.updatedDelivery.approvalStatus).toBe('AWAITING_APPROVAL');
    expect(result.updatedDelivery.canApproveDispatch).toBe(true);
    expect(result.updatedDelivery.geojsonCoordinates).toEqual(clearRoad);
    expect(result.updatedDelivery.distanceKm).toBe(19.8);
    expect(result.updatedDelivery.rejectedRoutes.length).toBe(1);
  });

  it('Retry keeps delivery BLOCKED when no safe alternative exists and records rejected routes', async () => {
    const osrmFetcher = vi.fn().mockResolvedValue({
      ok: true,
      osrmCode: 'Ok',
      routes: [
        { index: 0, distanceMeters: 16200, durationSeconds: 1200, coordinates: hazardRoad },
      ],
    });

    const result = await recalculateDeliveryRoute({
      delivery: baseBlockedDelivery,
      vehicles: baseVehicles,
      hazardZones,
      osrmFetcher,
    });

    expect(result.outcome).toBe('BLOCKED');
    expect(result.updatedDelivery.status).toBe('BLOCKED_NO_SAFE_ROUTE');
    expect(result.updatedDelivery.canApproveDispatch).toBe(false);
    expect(result.updatedDelivery.safetyNotice).toContain('No verified safe alternative found');
    expect(result.updatedDelivery.rejectedRoutes.length).toBe(1);
  });

  it('Retry reports Routing service unavailable on OSRM error without straight-line fallback', async () => {
    const osrmFetcher = vi.fn().mockResolvedValue({
      ok: false,
      osrmCode: 'ServiceUnavailable',
      error: 'Network timeout',
      routes: [],
    });

    const result = await recalculateDeliveryRoute({
      delivery: baseBlockedDelivery,
      vehicles: baseVehicles,
      hazardZones,
      osrmFetcher,
    });

    expect(result.outcome).toBe('UNAVAILABLE');
    expect(result.updatedDelivery.routeVerification).toBe('ROUTING_SERVICE_UNAVAILABLE');
    expect(result.updatedDelivery.safetyNotice).toContain('Routing service unavailable');
    expect(result.updatedDelivery.canApproveDispatch).toBe(false);
    // Preserves previous road geometry reference instead of fabricating a straight line
    expect(result.updatedDelivery.geojsonCoordinates).toEqual(baseBlockedDelivery.geojsonCoordinates);
  });

  it('Auto Transit prepares multiple deliveries, skips double-deduction, prevents double vehicle assignment, and stages without auto-dispatch', async () => {
    const suppliers = [
      {
        id: 'SUP-01',
        name: 'Powai Hub',
        lat: 19.124,
        lng: 72.909,
        status: 'OPERATIONAL',
        inventory: { water: 120 },
      },
    ];
    const reliefCentres = [
      { id: 'RC-01', name: 'Bhandup Camp', lat: 19.149, lng: 72.936 },
      { id: 'RC-02', name: 'Mulund Camp', lat: 19.172, lng: 72.956 },
    ];
    const requests = [
      // Already allocated via baseBlockedDelivery -> must NOT allocate again!
      {
        id: 'REQ-10',
        reliefCentreId: 'RC-01',
        priority: 'CRITICAL',
        status: 'ALLOCATED',
        allocatedUnits: 50,
        remainingItems: {},
        items: { water: 50 },
      },
      // Open request -> should allocate 40 units and assign VEH-02 (not VEH-01 which is reserved/assigned to DEL-101)
      {
        id: 'REQ-11',
        reliefCentreId: 'RC-02',
        priority: 'HIGH',
        status: 'PENDING',
        createdAt: '2026-12-08T01:00:00Z',
        items: { water: 40 },
      },
    ];

    const osrmFetcher = vi.fn().mockResolvedValue({
      ok: true,
      osrmCode: 'Ok',
      routes: [{ index: 0, distanceMeters: 8400, durationSeconds: 720, coordinates: clearRoad }],
    });

    const pass1 = await runAutoTransitWorkflow({
      deliveries: [baseBlockedDelivery],
      vehicles: baseVehicles,
      suppliers,
      requests,
      reliefCentres,
      hazardZones,
      osrmFetcher,
    });

    // Only REQ-11's 40 water units deducted (120 -> 80), NOT REQ-10's 50 again
    expect(pass1.updatedSuppliers[0].inventory.water).toBe(80);
    expect(pass1.updatedDeliveries).toHaveLength(2);
    // Distinct vehicles assigned (no double booking)
    const assignedVehIds = new Set(pass1.updatedDeliveries.map((d) => d.vehicleId));
    expect(assignedVehIds.size).toBe(2);
    // All prepared deliveries await human approval, ZERO auto-dispatched!
    expect(pass1.updatedDeliveries.every((d) => d.status === 'PENDING_APPROVAL')).toBe(true);
    expect(pass1.updatedDeliveries.every((d) => d.approvalStatus === 'AWAITING_APPROVAL')).toBe(true);
    expect(pass1.summary.awaitingApproval).toBe(2);
    expect(pass1.summary.routesVerified).toBe(2);

    // Running Auto Transit a second time must be idempotent (no duplicate allocations or deliveries)
    const pass2 = await runAutoTransitWorkflow({
      deliveries: pass1.updatedDeliveries,
      vehicles: pass1.updatedVehicles,
      suppliers: pass1.updatedSuppliers,
      requests: pass1.updatedRequests,
      reliefCentres,
      hazardZones,
      osrmFetcher,
    });
    expect(pass2.updatedDeliveries).toHaveLength(2);
    expect(pass2.updatedSuppliers[0].inventory.water).toBe(80);
  });

  it('blocks dispatch of unverified/blocked routes and transitions verified approval -> DISPATCHED / IN_TRANSIT -> DELIVERED / AVAILABLE', () => {
    const blockedApprove = approveAndDispatchDelivery({
      deliveryId: 'DEL-101',
      deliveries: [baseBlockedDelivery],
      vehicles: baseVehicles,
    });
    expect(blockedApprove.ok).toBe(false);

    const verifiedPending = {
      ...baseBlockedDelivery,
      status: 'PENDING_APPROVAL',
      approvalStatus: 'AWAITING_APPROVAL',
      routeVerification: 'VERIFIED',
      canApproveDispatch: true,
      geojsonCoordinates: clearRoad,
      hasRoadGeometry: true,
    };

    const approved = approveAndDispatchDelivery({
      deliveryId: 'DEL-101',
      deliveries: [verifiedPending],
      vehicles: baseVehicles,
    });
    expect(approved.ok).toBe(true);
    expect(approved.approvedDelivery.status).toBe('DISPATCHED');
    expect(approved.approvedDelivery.approvalStatus).toBe('APPROVED');
    const dispatchedVeh = approved.updatedVehicles.find((v) => v.id === 'VEH-01');
    expect(dispatchedVeh.status).toBe('IN_TRANSIT');

    // Progress through stages to DELIVERED
    let stepDel = approved.approvedDelivery;
    for (let i = 0; i < 6; i += 1) {
      stepDel = advanceDeliveryRecord(stepDel);
    }
    expect(stepDel.status).toBe('DELIVERED');
    expect(stepDel.progressPct).toBe(100);
  });
});

describe('Multi-Modal Transport Selection & Delivery Recovery Engine (Part 9 Scenarios 1-12)', () => {
  const floodHazards = [
    {
      id: 'Z-KURLA',
      name: 'Kurla Flood Zone',
      riskLevel: 'CRITICAL',
      waterLevelCm: 142,
      isSimulated: true,
      center: { lat: 19.072, lng: 72.883 },
      radiusKm: 2.2,
    },
  ];

  const hazardIntersectingRoad = [
    [72.909, 19.124],
    [72.885, 19.074],
    [72.883, 19.072],
  ];

  const clearBypassRoad = [
    [72.998, 19.076],
    [72.96, 19.06],
    [72.928, 19.054],
  ];

  const blockedToKurlaDelivery = {
    id: 'DEL-KURLA-01',
    requestId: 'REQ-FL-201',
    supplierId: 'SUP-01',
    supplierName: 'Powai Highland Reserve',
    vehicleId: 'VEH-01',
    vehicleCallsign: 'ALPHA-4X4-01',
    transportMode: 'ROAD',
    transportModeLabel: 'Road',
    reliefCentreId: 'RC-01',
    reliefCentreName: 'Kurla Basin Municipal Shelter',
    priority: 'CRITICAL',
    isSimulated: true,
    items: { water: 80, medical: 25, food: 50 },
    totalUnits: 155,
    originCoords: { lat: 19.124, lng: 72.909 },
    pickupCoords: { lat: 19.124, lng: 72.909 },
    destinationCoords: { lat: 19.072, lng: 72.883 },
    status: 'BLOCKED_NO_SAFE_ROUTE',
    blockedByHazard: true,
    canApproveDispatch: false,
    hasRoadGeometry: true,
    geojsonCoordinates: hazardIntersectingRoad,
  };

  it('Scenario 2 & 12: rejects previously failed road signature and chooses faster clean road detour / avoids duplicates', async () => {
    const failedOsrm = vi
      .fn()
      // Call 1 returns the old hazard road; call 2 (detour) returns clearBypassRoad
      .mockResolvedValueOnce({
        ok: true,
        osrmCode: 'Ok',
        routes: [
          { index: 0, distanceMeters: 9500, durationSeconds: 900, coordinates: hazardIntersectingRoad },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        osrmCode: 'Ok',
        routes: [
          { index: 0, distanceMeters: 16200, durationSeconds: 1100, coordinates: clearBypassRoad },
          { index: 1, distanceMeters: 14800, durationSeconds: 1350, coordinates: clearBypassRoad },
        ],
      });

    const bypassableHazard = [
      {
        id: 'Z-MID',
        riskLevel: 'CRITICAL',
        waterLevelCm: 90,
        isSimulated: true,
        center: { lat: 19.082, lng: 72.89 },
        radiusKm: 1.5,
      },
    ];

    const routeRes = await computeRouteForAssignment({
      vehicleId: 'VEH-01',
      origin: { lat: 19.124, lng: 72.909 },
      destinationId: 'RC-05',
      destination: { lat: 19.054, lng: 72.928 },
      hazardZones: bypassableHazard,
      osrmFetcher: failedOsrm,
    });

    expect(failedOsrm).toHaveBeenCalledTimes(2); // Queried OSRM detour bypass
    expect(routeRes.blockedByHazard).toBe(false);
    // Picked faster clean alternative (1100s) over slower (1350s)
    expect(routeRes.distanceKm).toBe(16.2);
    expect(routeRes.etaMinutes).toBe(18);
  });

  it('Scenario 4: recovers blocked road delivery with Rescue Boat when waterway corridor & weather satisfy rules (without OSRM road routing)', async () => {
    const blockedRoadOsrm = vi.fn().mockResolvedValue({
      ok: true,
      osrmCode: 'Ok',
      routes: [
        { index: 0, distanceMeters: 11000, durationSeconds: 1000, coordinates: hazardIntersectingRoad },
      ],
    });

    const result = await recoverBlockedDelivery({
      delivery: blockedToKurlaDelivery,
      vehicles: INITIAL_VEHICLES.map((v) => ({ ...v })),
      suppliers: INITIAL_SUPPLIERS,
      reliefCentres: INITIAL_RELIEF_CENTRES,
      hazardZones: floodHazards,
      weather: { status: 'LIVE', current: { windSpeedKmh: 18, rainfallMmH: 22 } },
      waterCorridors: SIMULATED_WATER_CORRIDORS,
      osrmFetcher: blockedRoadOsrm,
    });

    expect(result.outcome).toBe('RECOVERED');
    expect(result.transportMode).toBe('WATER');
    expect(result.deliveries[0].status).toBe('PENDING_APPROVAL');
    expect(result.deliveries[0].approvalStatus).toBe('AWAITING_APPROVAL');
    expect(result.deliveries[0].hasRoadGeometry).toBe(false);
    expect(result.deliveries[0].hasRouteGeometry).toBe(true);
    expect(result.deliveries[0].isSimulatedRoute).toBe(true);
    expect(result.deliveries[0].visualState).toBe('WATER');
    expect(result.deliveries[0].geojsonCoordinates.length).toBeGreaterThanOrEqual(2);
    // Boat selected is eligible & reserved pending approval
    const boat = result.updatedVehicles.find((v) => v.id === result.deliveries[0].vehicleId);
    expect(boat.transportMode).toBe('WATER');
    expect(boat.status).toBe('RESERVED_PENDING_APPROVAL');
  });

  it('Scenario 5: recovers delivery with Amphibious vehicle when road & water are unavailable and flood depth <= operating limit', async () => {
    const blockedRoadOsrm = vi.fn().mockResolvedValue({
      ok: true,
      osrmCode: 'Ok',
      routes: [{ index: 0, distanceMeters: 10000, durationSeconds: 900, coordinates: hazardIntersectingRoad }],
    });

    // No boats in fleet, RC-01 within AMPHIB-07's 155cm depth limit (waterLevelCm=142)
    const noBoatsFleet = INITIAL_VEHICLES.filter((v) => v.transportMode !== 'WATER').map((v) => ({ ...v }));

    const result = await recoverBlockedDelivery({
      delivery: blockedToKurlaDelivery,
      vehicles: noBoatsFleet,
      suppliers: INITIAL_SUPPLIERS,
      reliefCentres: INITIAL_RELIEF_CENTRES,
      hazardZones: floodHazards,
      weather: { status: 'LIVE', current: { windSpeedKmh: 20, rainfallMmH: 15 } },
      waterCorridors: SIMULATED_WATER_CORRIDORS,
      osrmFetcher: blockedRoadOsrm,
    });

    expect(result.outcome).toBe('RECOVERED');
    expect(result.transportMode).toBe('AMPHIBIOUS');
    expect(result.deliveries[0].transportMode).toBe('AMPHIBIOUS');
    expect(result.deliveries[0].routeVerification).toBe('SIMULATED_AMPHIBIOUS_VERIFIED');
    expect(result.deliveries[0].canApproveDispatch).toBe(true);
  });

  it('Scenario 6: selects Helicopter for urgent blocked delivery when surface modes fail or exceed depth, but blocks auto-air for LOW non-urgent cargo', async () => {
    const blockedRoadOsrm = vi.fn().mockResolvedValue({
      ok: true,
      osrmCode: 'Ok',
      routes: [{ index: 0, distanceMeters: 10000, durationSeconds: 900, coordinates: hazardIntersectingRoad }],
    });
    const deepHazards = [{ ...floodHazards[0], waterLevelCm: 210 }]; // exceeds amphibious 155cm limit
    const noBoatsFleet = INITIAL_VEHICLES.filter((v) => v.transportMode !== 'WATER').map((v) => ({ ...v }));

    // Urgent CRITICAL delivery -> recovers via AIR (Helicopter)
    const urgentAir = await recoverBlockedDelivery({
      delivery: blockedToKurlaDelivery,
      vehicles: noBoatsFleet,
      suppliers: INITIAL_SUPPLIERS,
      reliefCentres: INITIAL_RELIEF_CENTRES,
      hazardZones: deepHazards,
      weather: { status: 'LIVE', current: { windSpeedKmh: 24, rainfallMmH: 10 } },
      waterCorridors: SIMULATED_WATER_CORRIDORS,
      osrmFetcher: blockedRoadOsrm,
    });

    expect(urgentAir.outcome).toBe('RECOVERED');
    expect(urgentAir.transportMode).toBe('AIR');
    expect(urgentAir.deliveries[0].visualState).toBe('AIR');
    expect(urgentAir.deliveries[0].routeProvider).toBe('SIMULATED_AIR_CORRIDOR');
    expect(urgentAir.deliveries[0].status).toBe('PENDING_APPROVAL');

    // Ordinary LOW priority cargo (non-medical) -> must NOT auto-select helicopter
    const ordinaryLow = await recoverBlockedDelivery({
      delivery: { ...blockedToKurlaDelivery, priority: 'LOW', items: { water: 50 }, totalUnits: 50 },
      vehicles: noBoatsFleet,
      suppliers: INITIAL_SUPPLIERS,
      reliefCentres: INITIAL_RELIEF_CENTRES,
      hazardZones: deepHazards,
      weather: { status: 'LIVE', current: { windSpeedKmh: 24, rainfallMmH: 10 } },
      waterCorridors: SIMULATED_WATER_CORRIDORS,
      osrmFetcher: blockedRoadOsrm,
    });
    expect(ordinaryLow.outcome).toBe('HUMAN_INTERVENTION_REQUIRED');
    expect(ordinaryLow.deliveries[0].status).toBe('HUMAN_INTERVENTION_REQUIRED');
  });

  it('Scenario 7 & 8: splits oversized supplies across multiple boats or escalates when no suitable vehicle / capacity exists', async () => {
    const blockedRoadOsrm = vi.fn().mockResolvedValue({
      ok: true,
      osrmCode: 'Ok',
      routes: [{ index: 0, distanceMeters: 10000, durationSeconds: 900, coordinates: hazardIntersectingRoad }],
    });

    // 320 units exceeds single boat capacity (190 & 280), but fits split across BOTH boats (190 + 280 = 470)
    const bigDelivery = {
      ...blockedToKurlaDelivery,
      items: { water: 200, food: 120 },
      totalUnits: 320,
    };

    const splitRes = await recoverBlockedDelivery({
      delivery: bigDelivery,
      vehicles: INITIAL_VEHICLES.map((v) => ({ ...v })),
      suppliers: INITIAL_SUPPLIERS,
      reliefCentres: INITIAL_RELIEF_CENTRES,
      hazardZones: floodHazards,
      weather: { status: 'LIVE', current: { windSpeedKmh: 15, rainfallMmH: 10 } },
      waterCorridors: SIMULATED_WATER_CORRIDORS,
      osrmFetcher: blockedRoadOsrm,
    });
    expect(splitRes.outcome).toBe('RECOVERED');
    expect(splitRes.transportMode).toBe('WATER');
    expect(splitRes.deliveries).toHaveLength(2);
    expect(splitRes.deliveries.reduce((s, d) => s + d.totalUnits, 0)).toBe(320);

    // No available vehicles at all -> escalate with human intervention message
    const allBusyVehicles = INITIAL_VEHICLES.map((v) => ({ ...v, status: 'IN_TRANSIT' }));
    const noVehRes = await recoverBlockedDelivery({
      delivery: blockedToKurlaDelivery,
      vehicles: allBusyVehicles,
      suppliers: INITIAL_SUPPLIERS,
      reliefCentres: INITIAL_RELIEF_CENTRES,
      hazardZones: floodHazards,
      osrmFetcher: blockedRoadOsrm,
    });
    expect(noVehRes.outcome).toBe('HUMAN_INTERVENTION_REQUIRED');
    expect(noVehRes.deliveries[0].safetyNotice).toContain(
      'Delivery cannot currently be completed safely. Human intervention required.'
    );
  });

  it('Scenario 9, 10 & 11: high wind weather blocks boat & helicopter recovery, and approved boat delivery simulates movement to DELIVERED', async () => {
    const blockedRoadOsrm = vi.fn().mockResolvedValue({
      ok: true,
      osrmCode: 'Ok',
      routes: [{ index: 0, distanceMeters: 10000, durationSeconds: 900, coordinates: hazardIntersectingRoad }],
    });
    const deepHazards = [{ ...floodHazards[0], waterLevelCm: 210 }];

    // Gale-force 68 km/h wind + 90 mm/h rain blocks Water, Amphibious, AND Helicopter!
    const severeWeatherResult = await recoverBlockedDelivery({
      delivery: blockedToKurlaDelivery,
      vehicles: INITIAL_VEHICLES.map((v) => ({ ...v })),
      suppliers: INITIAL_SUPPLIERS,
      reliefCentres: INITIAL_RELIEF_CENTRES,
      hazardZones: deepHazards,
      weather: { status: 'LIVE', current: { windSpeedKmh: 68, rainfallMmH: 90 } },
      waterCorridors: SIMULATED_WATER_CORRIDORS,
      osrmFetcher: blockedRoadOsrm,
    });
    expect(severeWeatherResult.outcome).toBe('HUMAN_INTERVENTION_REQUIRED');
    expect(severeWeatherResult.failedModes.some((m) => m.reason.includes('Wind speed'))).toBe(true);

    // Auto Transit under safe weather prepares WATER recovery, stages AWAITING_APPROVAL, then manual approve -> IN_TRANSIT -> DELIVERED
    const autoRun = await runAutoTransitWorkflow({
      deliveries: [blockedToKurlaDelivery],
      vehicles: INITIAL_VEHICLES.map((v) => ({ ...v })),
      suppliers: INITIAL_SUPPLIERS,
      requests: [],
      reliefCentres: INITIAL_RELIEF_CENTRES,
      hazardZones: floodHazards,
      weather: { status: 'LIVE', current: { windSpeedKmh: 15, rainfallMmH: 10 } },
      osrmFetcher: blockedRoadOsrm,
    });
    expect(autoRun.summary.waterAssignmentsPrepared).toBe(1);
    expect(autoRun.summary.awaitingApproval).toBe(1);
    expect(autoRun.updatedDeliveries[0].status).toBe('PENDING_APPROVAL'); // NEVER auto-dispatched

    const approvedBoat = approveAndDispatchDelivery({
      deliveryId: autoRun.updatedDeliveries[0].id,
      deliveries: autoRun.updatedDeliveries,
      vehicles: autoRun.updatedVehicles,
    });
    expect(approvedBoat.ok).toBe(true);
    expect(approvedBoat.approvedDelivery.status).toBe('DISPATCHED');
    expect(
      approvedBoat.updatedVehicles.find((v) => v.id === approvedBoat.approvedDelivery.vehicleId).status
    ).toBe('IN_TRANSIT');

    let marineStep = approvedBoat.approvedDelivery;
    marineStep = advanceDeliveryRecord(marineStep);
    expect(marineStep.progressPct).toBe(38); // distinct water progression step
    marineStep = advanceDeliveryRecord(marineStep);
    expect(marineStep.progressPct).toBe(74);
    marineStep = advanceDeliveryRecord(marineStep);
    expect(marineStep.status).toBe('DELIVERED');
  });
});
