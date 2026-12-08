import React from 'react';
import { CloudRain, Droplets, RefreshCw, Thermometer, Waves, Wind } from 'lucide-react';

export default function RainfallChart({ weather, loading, error, onRefresh }) {
  const hourly = weather?.hourly || [];
  const maxRain = Math.max(15, ...hourly.map((h) => h.rainMm || 0));
  const isLive = weather?.status === 'LIVE' && Boolean(weather?.current);
  const floodDaily = weather?.floodForecast?.daily || [];
  const latestDischarge = floodDaily[0]?.dischargeM3s;

  return (
    <section
      aria-label="Live Weather and Rainfall Telemetry"
      className="flex flex-col rounded-xl border border-slate-800/90 bg-[#0b1220] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CloudRain className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-slate-100">Weather & Rainfall Forecast</h3>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                isLive
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-red-500/40 bg-red-500/15 text-red-300'
              }`}
            >
              {isLive ? 'LIVE · OPEN-METEO' : weather?.status === 'LOADING' ? 'LOADING' : 'UNAVAILABLE'}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            {weather?.locationName}
            {weather?.current?.conditionLabel ? ` · ${weather.current.conditionLabel}` : ''}
            {weather?.observationTime ? ` · Updated: ${new Date(weather.fetchedAt || weather.observationTime).toLocaleTimeString()}` : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Refreshing...' : 'Refresh Weather'}
        </button>
      </div>

      {(error || weather?.status === 'UNAVAILABLE') && (
        <div
          role="alert"
          className="mt-2.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
        >
          Live Open-Meteo weather unavailable ({error || weather?.error || 'Network error'}). No
          synthetic weather values are shown.
        </div>
      )}

      {isLive && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
          <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Thermometer className="h-3.5 w-3.5 text-amber-400" />
              Temp (Feels)
            </div>
            <div className="mt-1 font-mono text-sm font-bold tabular-nums text-white">
              {weather.current.temperatureC.toFixed(1)}°C{' '}
              <span className="text-[11px] font-normal text-slate-400">
                ({weather.current.apparentTemperatureC.toFixed(1)}°C)
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Droplets className="h-3.5 w-3.5 text-sky-400" />
              Precipitation
            </div>
            <div className="mt-1 font-mono text-sm font-bold tabular-nums text-white">
              {weather.current.rainfallMmH.toFixed(1)}{' '}
              <span className="text-xs font-normal text-slate-400">mm</span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Wind className="h-3.5 w-3.5 text-cyan-400" />
              Wind
            </div>
            <div className="mt-1 font-mono text-sm font-bold tabular-nums text-white">
              {weather.current.windSpeedKmh.toFixed(1)}{' '}
              <span className="text-xs font-normal text-slate-400">km/h</span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5">
            <div className="text-[11px] text-slate-400">Humidity</div>
            <div className="mt-1 font-mono text-sm font-bold tabular-nums text-white">
              {weather.current.humidityPct}
              <span className="text-xs font-normal text-slate-400">%</span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Waves className="h-3.5 w-3.5 text-cyan-300" />
              River Flow
            </div>
            <div className="mt-1 font-mono text-sm font-bold tabular-nums text-white">
              {latestDischarge !== null && latestDischarge !== undefined
                ? `${latestDischarge.toFixed(1)} m³/s`
                : 'N/A'}
            </div>
          </div>
        </div>
      )}

      {/* 24-Hour Rainfall + Probability Forecast */}
      {hourly.length > 0 && (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
            <span>24-Hour Rainfall Forecast (mm &amp; probability %)</span>
            <span className="font-mono text-amber-400/90">Heavy rain threshold: 10 mm</span>
          </div>

          <div className="relative h-32 rounded-lg border border-slate-800/80 bg-[#070c16] px-3 pt-4 pb-2">
            <div
              className="pointer-events-none absolute inset-x-3 border-t border-dashed border-amber-500/40"
              style={{ bottom: `${Math.min(90, (10 / maxRain) * 70 + 22)}%` }}
            />

            <div className="flex h-full items-end justify-between gap-2">
              {hourly.map((slot) => {
                const pct = Math.max(4, Math.min(100, (slot.rainMm / maxRain) * 100));
                const isHigh = slot.rainMm >= 10;
                return (
                  <div
                    key={slot.hour}
                    className="flex flex-1 flex-col items-center gap-0.5 h-full justify-end"
                    title={`${slot.timestamp || slot.hour}: ${slot.rainMm} mm (${slot.precipProbPct ?? 0}% prob)`}
                  >
                    <span className="font-mono text-[10px] tabular-nums text-slate-300">
                      {slot.rainMm.toFixed(1)}
                    </span>
                    <div
                      className={`w-full max-w-[26px] rounded-t transition-all ${
                        isHigh ? 'bg-amber-400' : 'bg-sky-500/80'
                      }`}
                      style={{ height: `${pct * 0.55}%` }}
                    />
                    <span className="font-mono text-[9px] text-sky-300">
                      {slot.precipProbPct ?? 0}%
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">{slot.hour}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <p className="sr-only">
            Hourly rainfall forecast:{' '}
            {hourly
              .map((slot) => `${slot.hour} ${slot.rainMm.toFixed(1)} mm (${slot.precipProbPct ?? 0}% probability)`)
              .join(', ')}
          </p>
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span>
          {weather?.forecastDisclaimer ||
            'Rainfall forecasts do not confirm ground flooding.'}
        </span>
        <span className="font-medium text-slate-300">Weather data by Open-Meteo.com</span>
      </div>
    </section>
  );
}
