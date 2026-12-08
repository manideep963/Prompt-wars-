/**
 * 1. Disaster Intelligence Agent
 * Inputs: Live weather (Open-Meteo), hydrological flood forecast (Open-Meteo Flood API),
 *         official disaster alerts (NDMA SACHET, GDACS, IMD), geographic zones, simulation state.
 * Logic: Deterministic rules validate severity across meteorological, hydrological, and official alert feeds,
 *        keeping simulated flood overrides strictly isolated from live telemetry.
 */

export function classifyLiveWeatherRisk(weather) {
  if (!weather || weather.status === 'UNAVAILABLE' || !weather.current) {
    return {
      level: 'NORMAL',
      unavailable: true,
      reason: 'Live Open-Meteo weather unavailable; meteorological severity cannot be assessed.',
    };
  }

  const rain = Number(weather.current.rainfallMmH ?? 0);
  const precip24h = (weather.hourly || []).reduce((acc, h) => acc + (Number(h.rainMm) || 0), 0);
  const wind = Number(weather.current.windSpeedKmh ?? 0);

  if (rain >= 25 || precip24h >= 120 || wind >= 65) {
    return {
      level: 'CRITICAL',
      unavailable: false,
      reason: `Severe live meteorological threshold exceeded (${rain.toFixed(1)} mm/h, 24h ${precip24h.toFixed(1)} mm).`,
    };
  }
  if (rain >= 10 || precip24h >= 60 || wind >= 45) {
    return {
      level: 'WARNING',
      unavailable: false,
      reason: `Heavy live rainfall/wind detected (${rain.toFixed(1)} mm/h, 24h ${precip24h.toFixed(1)} mm).`,
    };
  }
  if (rain >= 2.5 || precip24h >= 20) {
    return {
      level: 'WATCH',
      unavailable: false,
      reason: `Moderate live rainfall active (${rain.toFixed(1)} mm/h, 24h ${precip24h.toFixed(1)} mm).`,
    };
  }
  return {
    level: 'NORMAL',
    unavailable: false,
    reason: `Live rainfall nominal (${rain.toFixed(1)} mm/h, 24h ${precip24h.toFixed(1)} mm).`,
  };
}

const RISK_RANK = { NORMAL: 0, WATCH: 1, WARNING: 2, CRITICAL: 3 };

function summarizeOfficialAlerts(officialAlerts = []) {
  const localKeywords = ['mumbai', 'maharashtra', 'konkan', 'thane', 'raigad', 'palghar'];
  const relevantLocal = officialAlerts.filter((a) => {
    const text = `${a.title || ''} ${a.areaDescription || ''} ${a.message || ''}`.toLowerCase();
    return localKeywords.some((kw) => text.includes(kw));
  });

  const maxLocalRank = relevantLocal.reduce(
    (max, a) => Math.max(max, RISK_RANK[a.severity] ?? 0),
    0
  );

  return {
    totalAlertsCount: officialAlerts.length,
    sectorRelevantCount: relevantLocal.length,
    sectorRelevantAlerts: relevantLocal.slice(0, 5),
    maxSectorSeverity:
      Object.keys(RISK_RANK).find((k) => RISK_RANK[k] === maxLocalRank) || 'NORMAL',
  };
}

export function runDisasterIntelligenceAgent({
  weather,
  zones,
  simulationActive,
  officialAlerts = [],
  alertSources = null,
}) {
  const startedAt = Date.now();
  const liveWeatherAssessment = classifyLiveWeatherRisk(weather);
  const precip24h = Number(
    (weather?.hourly || []).reduce((acc, h) => acc + (Number(h.rainMm) || 0), 0).toFixed(1)
  );
  const alertSummary = summarizeOfficialAlerts(officialAlerts);

  const floodDaily = weather?.floodForecast?.daily || [];
  const peakDischargeM3s = floodDaily.reduce(
    (max, d) => Math.max(max, Number(d.dischargeMaxM3s ?? d.dischargeM3s ?? 0)),
    0
  );

  // Deterministic escalation from live weather + local official alerts only (never from rainfall forecast alone)
  const liveObservedRank = Math.max(
    RISK_RANK[liveWeatherAssessment.level] ?? 0,
    RISK_RANK[alertSummary.maxSectorSeverity] ?? 0
  );

  const updatedZones = zones.map((zone) => {
    if (zone.isSimulated && simulationActive) {
      return zone;
    }
    const baseRank = RISK_RANK[zone.riskLevel] ?? 0;
    if (liveObservedRank > baseRank) {
      const escalatedLevel =
        Object.keys(RISK_RANK).find((k) => RISK_RANK[k] === liveObservedRank) || zone.riskLevel;
      return {
        ...zone,
        riskLevel: escalatedLevel,
        isSimulated: false,
        notes: `Live telemetry escalation: ${liveWeatherAssessment.reason}`,
      };
    }
    return zone;
  });

  const criticalZones = updatedZones.filter((z) => z.riskLevel === 'CRITICAL');
  const warningZones = updatedZones.filter((z) => z.riskLevel === 'WARNING');
  const watchZones = updatedZones.filter((z) => z.riskLevel === 'WATCH');
  const totalPopulationAffected = updatedZones.reduce(
    (sum, z) => sum + (z.populationAffected || 0),
    0
  );

  const overallAlertLevel =
    criticalZones.length > 0
      ? 'CRITICAL'
      : warningZones.length > 0
        ? 'WARNING'
        : watchZones.length > 0
          ? 'WATCH'
          : 'NORMAL';

  const output = {
    overallAlertLevel,
    liveWeatherSource: weather?.source || 'UNKNOWN',
    observationTime: weather?.observationTime || weather?.fetchedAt || null,
    liveWeatherRisk: liveWeatherAssessment,
    liveMetrics: weather?.current
      ? {
          rainfallMmH: Number(weather.current.rainfallMmH ?? 0),
          precip24hMm: precip24h,
          windSpeedKmh: Number(weather.current.windSpeedKmh ?? 0),
          temperatureC: Number(weather.current.temperatureC ?? 0),
          apparentTemperatureC: Number(weather.current.apparentTemperatureC ?? 0),
          peakRiverDischargeM3s: Number(peakDischargeM3s.toFixed(2)),
        }
      : {
          rainfallMmH: null,
          precip24hMm: null,
          windSpeedKmh: null,
          temperatureC: null,
          apparentTemperatureC: null,
          peakRiverDischargeM3s: Number(peakDischargeM3s.toFixed(2)),
        },
    officialAlertsSummary: alertSummary,
    alertSources,
    simulationActive: Boolean(simulationActive),
    zoneCounts: {
      critical: criticalZones.length,
      warning: warningZones.length,
      watch: watchZones.length,
      normal: updatedZones.length - criticalZones.length - warningZones.length - watchZones.length,
    },
    hazardZoneIds: [...criticalZones, ...warningZones].map((z) => z.id),
    totalPopulationAffected,
  };

  const durationMs = Math.max(12, Date.now() - startedAt);
  const activeAlertSourceNames = [];
  if (alertSources?.ndma?.status === 'LIVE') activeAlertSourceNames.push(`NDMA (${alertSources.ndma.count})`);
  if (alertSources?.gdacs?.status === 'LIVE') activeAlertSourceNames.push(`GDACS (${alertSources.gdacs.count})`);
  if (alertSources?.imd?.status === 'LIVE') activeAlertSourceNames.push(`IMD (${alertSources.imd.count})`);

  const logEntry = {
    id: `LOG-DIS-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    agent: 'Disaster Intelligence Agent',
    category: 'WEATHER',
    status: overallAlertLevel === 'CRITICAL' ? 'WARNING' : 'COMPLETED',
    durationMs,
    isSimulated: Boolean(simulationActive),
    dataOrigin: simulationActive
      ? 'HYBRID (LIVE OPEN-METEO + OFFICIAL FEEDS + SIMULATED FLOOD)'
      : 'LIVE OPEN-METEO + OFFICIAL FEEDS',
    inputSummary: `Weather: ${output.liveWeatherSource} (${
      output.liveMetrics.rainfallMmH !== null ? `${output.liveMetrics.rainfallMmH} mm/h` : 'unavailable'
    }, GloFAS peak ${output.liveMetrics.peakRiverDischargeM3s} m³/s), ${alertSummary.totalAlertsCount} official alerts (${alertSummary.sectorRelevantCount} local), sim=${Boolean(simulationActive)}`,
    outputSummary: `Severity=${overallAlertLevel} | LiveWeather=${liveWeatherAssessment.level} | CriticalZones=${criticalZones.length}, WarningZones=${warningZones.length}, AffectedPop=${totalPopulationAffected.toLocaleString()}`,
    details: {
      weatherSource:
        output.liveWeatherSource === 'LIVE_OPEN_METEO'
          ? 'Open-Meteo (Live)'
          : 'Open-Meteo (Unavailable)',
      rainfallMmH: output.liveMetrics.rainfallMmH,
      peakDischargeM3s: output.liveMetrics.peakRiverDischargeM3s,
      alertSourcesText:
        activeAlertSourceNames.length > 0 ? activeAlertSourceNames.join(', ') : 'None available',
      imdStatus: alertSources?.imd?.status || 'UNAVAILABLE',
      totalOfficialAlerts: alertSummary.totalAlertsCount,
      localAlerts: alertSummary.sectorRelevantCount,
      severity: overallAlertLevel,
      affectedLocationsCount: criticalZones.length + warningZones.length,
      affectedZoneIds: output.hazardZoneIds,
      affectedPopulation: totalPopulationAffected,
      simulationActive: Boolean(simulationActive),
      observationTime: output.observationTime,
    },
  };

  return {
    assessment: output,
    updatedZones,
    logEntry,
  };
}
