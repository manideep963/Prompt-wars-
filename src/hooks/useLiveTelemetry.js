import { useCallback, useEffect, useRef, useState } from 'react';
import { INITIAL_WEATHER_STATE, SECTOR_CONFIG } from '../data/sampleData.js';
import {
  fetchApiStatus,
  fetchAuthSession,
  fetchNearbyFacilities,
  fetchOfficialAlerts,
  loginOperator,
  logoutOperator,
} from '../services/apiService.js';
import { fetchLiveWeather } from '../services/weatherService.js';
import { runDisasterIntelligenceAgent } from '../agents/disasterAgent.js';

/**
 * Custom hook managing live weather, official disaster alerts, OSM facilities,
 * backend API status, and operator authentication session state.
 */
export function useLiveTelemetry({
  targetLat,
  targetLng,
  targetLocationName,
  zones,
  simulationActive,
  onZonesUpdated,
  onAssessmentUpdated,
  onAppendLogs,
}) {
  const [weather, setWeather] = useState(INITIAL_WEATHER_STATE);
  const [weatherLoading, setWeatherLoading] = useState(true);
  const [weatherError, setWeatherError] = useState(null);
  const [alertsData, setAlertsData] = useState({ fetchedAt: null, sources: null, alerts: [] });
  const [alertsLoading, setAlertsLoading] = useState(true);
  const [facilitiesData, setFacilitiesData] = useState({
    status: 'LOADING',
    facilities: [],
    error: null,
    retrievedAt: null,
  });
  const [facilitiesLoading, setFacilitiesLoading] = useState(true);
  const [apiStatus, setApiStatus] = useState({
    ok: true,
    geminiConfigured: false,
    maptilerConfigured: Boolean(import.meta.env.VITE_MAPTILER_API_KEY),
    osrmBaseUrl: import.meta.env.VITE_OSRM_BASE_URL || 'https://router.project-osrm.org',
    geminiModel: null,
  });
  const [authSession, setAuthSession] = useState({
    authenticated: false,
    operator: null,
    usingDefaultPasscode: false,
  });

  const didInitialFetchRef = useRef(false);

  const refreshWeather = useCallback(
    async ({ forceRefresh = true } = {}) => {
      setWeatherLoading(true);
      setWeatherError(null);
      const res = await fetchLiveWeather(targetLat, targetLng, {
        forceRefresh,
        locationName: targetLocationName,
      });
      setWeather(res.weather);
      if (!res.ok) setWeatherError(res.error);
      setWeatherLoading(false);

      const disOut = runDisasterIntelligenceAgent({
        weather: res.weather,
        zones,
        simulationActive,
        officialAlerts: alertsData.alerts || [],
        alertSources: alertsData.sources,
      });
      onZonesUpdated(disOut.updatedZones);
      onAssessmentUpdated(disOut.assessment);
      onAppendLogs([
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
      onAppendLogs,
      onAssessmentUpdated,
      onZonesUpdated,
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
    if (didInitialFetchRef.current) return undefined;
    didInitialFetchRef.current = true;
    let active = true;

    Promise.all([
      fetchLiveWeather(SECTOR_CONFIG.center.lat, SECTOR_CONFIG.center.lng, {
        forceRefresh: false,
        locationName: SECTOR_CONFIG.name,
      }),
      fetchOfficialAlerts(),
    ]).then(([weatherRes, alertsRes]) => {
      if (!active) return;
      setWeather(weatherRes.weather);
      if (!weatherRes.ok) setWeatherError(weatherRes.error);
      setWeatherLoading(false);
      setAlertsData(alertsRes);
      setAlertsLoading(false);

      const disOut = runDisasterIntelligenceAgent({
        weather: weatherRes.weather,
        zones,
        simulationActive: false,
        officialAlerts: alertsRes.alerts || [],
        alertSources: alertsRes.sources,
      });
      onZonesUpdated(disOut.updatedZones);
      onAssessmentUpdated(disOut.assessment);
      onAppendLogs([disOut.logEntry]);
    });

    fetchNearbyFacilities(SECTOR_CONFIG.center.lat, SECTOR_CONFIG.center.lng, 6000).then((facRes) => {
      if (!active) return;
      setFacilitiesData(facRes);
      setFacilitiesLoading(false);
    });
    fetchApiStatus().then((st) => {
      if (active) setApiStatus(st);
    });
    fetchAuthSession().then((sess) => {
      if (active) setAuthSession(sess);
    });

    return () => {
      active = false;
    };
  }, [onAppendLogs, onAssessmentUpdated, onZonesUpdated, zones]);

  const signInOperator = useCallback(async (username, passcode) => {
    const res = await loginOperator(username, passcode);
    if (res.ok) {
      setAuthSession({
        authenticated: true,
        operator: res.operator,
        usingDefaultPasscode: Boolean(res.usingDefaultPasscode),
      });
    }
    return res;
  }, []);

  const signOutOperator = useCallback(async () => {
    await logoutOperator();
    setAuthSession((prev) => ({ ...prev, authenticated: false, operator: null }));
  }, []);

  return {
    weather,
    setWeather,
    weatherLoading,
    weatherError,
    setWeatherError,
    alertsData,
    alertsLoading,
    facilitiesData,
    facilitiesLoading,
    apiStatus,
    authSession,
    refreshWeather,
    refreshAlerts,
    refreshFacilities,
    signInOperator,
    signOutOperator,
  };
}
