import { SECTOR_CONFIG } from '../data/sampleData.js';

const WEATHER_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const weatherCache = new Map();

const WMO_WEATHER_LABELS = {
  0: 'Clear Sky',
  1: 'Mainly Clear',
  2: 'Partly Cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Depositing Rime Fog',
  51: 'Light Drizzle',
  53: 'Moderate Drizzle',
  55: 'Dense Drizzle',
  61: 'Slight Rain',
  63: 'Moderate Rain',
  65: 'Heavy Rain',
  80: 'Slight Rain Showers',
  81: 'Moderate Rain Showers',
  82: 'Violent Rain Showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm w/ Hail',
  99: 'Severe Thunderstorm',
};

export function clearWeatherCache() {
  weatherCache.clear();
}

/**
 * Fetches Open-Meteo Flood API river discharge forecast where available.
 */
export async function fetchOpenMeteoFloodForecast(
  lat = SECTOR_CONFIG.center.lat,
  lng = SECTOR_CONFIG.center.lng
) {
  const url = new URL('https://flood-api.open-meteo.com/v1/flood');
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lng));
  url.searchParams.set('daily', 'river_discharge,river_discharge_mean,river_discharge_max');
  url.searchParams.set('forecast_days', '4');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const res = await fetch(url.toString(), { signal: controller.signal });
    clearTimeout(timeout);
    if (!res.ok) throw new Error(`Open-Meteo Flood HTTP ${res.status}`);
    const data = await res.json();
    const dates = data?.daily?.time || [];
    const discharge = data?.daily?.river_discharge || [];
    const dischargeMax = data?.daily?.river_discharge_max || [];

    const daily = dates.map((date, idx) => ({
      date,
      dischargeM3s:
        discharge[idx] !== null && discharge[idx] !== undefined ? Number(discharge[idx]) : null,
      dischargeMaxM3s:
        dischargeMax[idx] !== null && dischargeMax[idx] !== undefined
          ? Number(dischargeMax[idx])
          : null,
    }));

    return {
      status: 'LIVE',
      source: 'Open-Meteo Flood API (GloFAS)',
      fetchedAt: new Date().toISOString(),
      daily,
      disclaimer:
        'Hydrological forecast model only — rainfall and discharge forecasts do not constitute confirmed flood detection.',
    };
  } catch (err) {
    clearTimeout(timeout);
    return {
      status: 'UNAVAILABLE',
      source: 'Open-Meteo Flood API (GloFAS)',
      fetchedAt: new Date().toISOString(),
      daily: [],
      error: err.name === 'AbortError' ? 'Flood API timed out' : err.message,
      disclaimer:
        'Hydrological forecast unavailable; do not infer ground flood status from rainfall alone.',
    };
  }
}

/**
 * Retrieves live meteorological observations and hourly forecasts from Open-Meteo
 * (free non-commercial API, no API key required) for the configured emergency coordinates.
 * Caches responses for 10 minutes unless `forceRefresh: true` is passed.
 * Never fabricates weather readings if Open-Meteo fails.
 */
export async function fetchLiveWeather(
  lat = SECTOR_CONFIG.center.lat,
  lng = SECTOR_CONFIG.center.lng,
  { forceRefresh = false, locationName = SECTOR_CONFIG.name } = {}
) {
  const cacheKey = `${Number(lat).toFixed(3)},${Number(lng).toFixed(3)}`;
  const now = Date.now();
  const cached = weatherCache.get(cacheKey);
  if (!forceRefresh && cached && now < cached.expiresAt) {
    return {
      ok: true,
      cached: true,
      error: null,
      weather: cached.weather,
    };
  }

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lng));
  url.searchParams.set(
    'current',
    'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,rain,weather_code,wind_speed_10m'
  );
  url.searchParams.set('hourly', 'rain,precipitation,precipitation_probability');
  url.searchParams.set('forecast_days', '1');
  url.searchParams.set('timezone', 'auto');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  const floodPromise = fetchOpenMeteoFloodForecast(lat, lng);

  try {
    const response = await fetch(url.toString(), { signal: controller.signal });
    clearTimeout(timeout);

    if (!response.ok) {
      throw new Error(`Open-Meteo HTTP ${response.status}`);
    }

    const data = await response.json();
    const cur = data?.current;
    if (!cur || typeof cur.temperature_2m !== 'number') {
      throw new Error('Unexpected Open-Meteo response schema');
    }

    const times = data?.hourly?.time || [];
    const rainArr = data?.hourly?.rain || data?.hourly?.precipitation || [];
    const probArr = data?.hourly?.precipitation_probability || [];

    // Sample 3-hour windows for clean 24h forecast display with timestamps & probabilities
    const hourly = [];
    for (let i = 0; i < Math.min(times.length, 24); i += 3) {
      const iso = times[i] || '';
      const hhmm = iso.includes('T')
        ? iso.split('T')[1].slice(0, 5)
        : `${String(i).padStart(2, '0')}:00`;
      const sliceMaxRain = Math.max(
        Number(rainArr[i] || 0),
        Number(rainArr[i + 1] || 0),
        Number(rainArr[i + 2] || 0)
      );
      const sliceMaxProb = Math.max(
        Number(probArr[i] || 0),
        Number(probArr[i + 1] || 0),
        Number(probArr[i + 2] || 0)
      );
      hourly.push({
        timestamp: iso,
        hour: hhmm,
        rainMm: Number(sliceMaxRain.toFixed(1)),
        precipProbPct: Math.round(sliceMaxProb),
      });
    }

    const code = Number(cur.weather_code ?? 0);
    const floodForecast = await floodPromise;
    const fetchedAt = new Date().toISOString();

    const weather = {
      status: 'LIVE',
      source: 'LIVE_OPEN_METEO',
      attribution: 'Weather data by Open-Meteo.com',
      locationName,
      latitude: Number(data.latitude ?? lat),
      longitude: Number(data.longitude ?? lng),
      observationTime: cur.time || fetchedAt,
      fetchedAt,
      forecastDisclaimer:
        'Precipitation forecasts reflect atmospheric likelihood, not confirmed flood inundation.',
      current: {
        temperatureC: Number(cur.temperature_2m.toFixed(1)),
        apparentTemperatureC:
          typeof cur.apparent_temperature === 'number'
            ? Number(cur.apparent_temperature.toFixed(1))
            : Number(cur.temperature_2m.toFixed(1)),
        rainfallMmH: Number((cur.rain ?? cur.precipitation ?? 0).toFixed(1)),
        precipitationMmH: Number((cur.precipitation ?? 0).toFixed(1)),
        windSpeedKmh: Number((cur.wind_speed_10m ?? 0).toFixed(1)),
        humidityPct: Math.round(cur.relative_humidity_2m ?? 0),
        weatherCode: code,
        conditionLabel: WMO_WEATHER_LABELS[code] || `WMO Code ${code}`,
      },
      hourly,
      floodForecast,
    };

    weatherCache.set(cacheKey, { expiresAt: now + WEATHER_CACHE_TTL_MS, weather });

    return {
      ok: true,
      cached: false,
      error: null,
      weather,
    };
  } catch (err) {
    clearTimeout(timeout);
    const floodForecast = await floodPromise;
    const errorMsg = err.name === 'AbortError' ? 'Open-Meteo request timed out' : err.message;

    return {
      ok: false,
      cached: false,
      error: errorMsg,
      weather: {
        status: 'UNAVAILABLE',
        source: 'OPEN_METEO_UNAVAILABLE',
        attribution: 'Weather data by Open-Meteo.com',
        locationName,
        latitude: Number(lat),
        longitude: Number(lng),
        observationTime: null,
        fetchedAt: new Date().toISOString(),
        forecastDisclaimer:
          'Live weather service unavailable. No fabricated weather values displayed.',
        current: null,
        hourly: [],
        floodForecast,
        error: errorMsg,
      },
    };
  }
}
