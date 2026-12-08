import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  CloudRain,
  Package,
  RefreshCw,
  ShieldAlert,
  Truck,
} from 'lucide-react';
import { SECTOR_CONFIG } from '../data/sampleData.js';
import RainfallChart from './RainfallChart.jsx';

const SEVERITY_BADGE = {
  CRITICAL: 'border-red-500/40 bg-red-500/15 text-red-300',
  WARNING: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  WATCH: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  NORMAL: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
};

export default function OverviewSection({
  activeEmergency,
  simulationActive,
  disasterAssessment,
  weather,
  weatherLoading,
  weatherError,
  onRefreshWeather,
  metrics,
  attentionItems,
  onNavigate,
  onActivateFlood,
  orchestrating,
}) {
  const [showForecast, setShowForecast] = useState(false);

  const severity =
    activeEmergency?.severity || disasterAssessment?.overallAlertLevel || 'NORMAL';
  const weatherLive = weather?.status === 'LIVE' && Boolean(weather?.current);

  return (
    <div className="space-y-4">
      {/* Top 3 Summary Cards: Emergency Status, Weather, Response Summary */}
      <div className="grid gap-4 lg:grid-cols-3">
        {/* 1. Emergency Status */}
        <section
          aria-label="Emergency Status"
          className="flex flex-col justify-between rounded-xl border border-slate-800/90 bg-[#0b1220] p-4"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert
                  className={`h-4 w-4 ${
                    simulationActive || severity === 'CRITICAL'
                      ? 'text-red-400'
                      : 'text-emerald-400'
                  }`}
                />
                <h2 className="text-sm font-semibold text-white">Emergency Status</h2>
              </div>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                  SEVERITY_BADGE[severity] || SEVERITY_BADGE.NORMAL
                }`}
              >
                {severity}
              </span>
            </div>

            <div className="mt-3 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Status</span>
                <span className="font-semibold text-white">
                  {simulationActive ? 'Flood Emergency Active' : 'Standby Monitoring'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Location</span>
                <span className="text-right font-medium text-slate-200">
                  {activeEmergency?.locationName || SECTOR_CONFIG.name}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Coordinates</span>
                <span className="font-mono text-slate-300">
                  {(activeEmergency?.latitude ?? SECTOR_CONFIG.center.lat).toFixed(3)}°N,{' '}
                  {(activeEmergency?.longitude ?? SECTOR_CONFIG.center.lng).toFixed(3)}°E
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Scenario Origin</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    simulationActive
                      ? 'bg-red-500/15 text-red-300'
                      : 'bg-emerald-500/15 text-emerald-300'
                  }`}
                >
                  {simulationActive ? 'SIMULATED SCENARIO' : 'LIVE BASELINE'}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2">
            {simulationActive ? (
              <button
                type="button"
                onClick={() => onNavigate('operations')}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-500/20 px-3 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30"
              >
                Open Live Operations
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onActivateFlood}
                disabled={orchestrating}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {orchestrating ? 'Running Simulation...' : 'Activate Flood Emergency Demo'}
              </button>
            )}
          </div>
        </section>

        {/* 2. Weather (Open-Meteo Free Live Weather) */}
        <section
          aria-label="Live Weather"
          className="flex flex-col justify-between rounded-xl border border-slate-800/90 bg-[#0b1220] p-4"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CloudRain className="h-4 w-4 text-sky-400" />
                <h2 className="text-sm font-semibold text-white">Live Weather</h2>
              </div>
              <button
                type="button"
                onClick={onRefreshWeather}
                disabled={weatherLoading}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-cyan-500/50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${weatherLoading ? 'animate-spin' : ''}`} />
                {weatherLoading ? 'Updating...' : 'Refresh Weather'}
              </button>
            </div>

            {weatherLive ? (
              <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-lg border border-slate-800 bg-[#070c16] p-2.5">
                  <span className="text-slate-400">Temperature</span>
                  <div className="mt-0.5 font-mono text-base font-bold text-white">
                    {weather.current.temperatureC.toFixed(1)}°C
                  </div>
                  <span className="text-[10px] text-slate-500">
                    Feels like {weather.current.apparentTemperatureC.toFixed(1)}°C
                  </span>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#070c16] p-2.5">
                  <span className="text-slate-400">Rainfall</span>
                  <div className="mt-0.5 font-mono text-base font-bold text-white">
                    {weather.current.rainfallMmH.toFixed(1)} mm
                  </div>
                  <span className="text-[10px] text-slate-500">
                    {weather.current.conditionLabel}
                  </span>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#070c16] p-2.5">
                  <span className="text-slate-400">Wind Speed</span>
                  <div className="mt-0.5 font-mono text-base font-bold text-white">
                    {weather.current.windSpeedKmh.toFixed(1)} km/h
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800 bg-[#070c16] p-2.5">
                  <span className="text-slate-400">Humidity</span>
                  <div className="mt-0.5 font-mono text-base font-bold text-white">
                    {weather.current.humidityPct}%
                  </div>
                </div>
              </div>
            ) : (
              <div
                role="alert"
                className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200"
              >
                {weather?.status === 'LOADING'
                  ? 'Retrieving live weather for emergency coordinates...'
                  : `Live weather unavailable (${weatherError || weather?.error || 'Network error'}).`}
              </div>
            )}
          </div>

          <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>
              {weather?.fetchedAt
                ? `Updated ${new Date(weather.fetchedAt).toLocaleTimeString()}`
                : 'Not yet updated'}
            </span>
            <button
              type="button"
              onClick={() => setShowForecast((v) => !v)}
              className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300"
            >
              {showForecast ? 'Hide forecast' : 'Hourly forecast'}
              {showForecast ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
          </div>
          <div className="mt-1 text-[10px] text-slate-500">Weather data by Open-Meteo.com</div>
        </section>

        {/* 3. Response Summary */}
        <section
          aria-label="Response Summary"
          className="flex flex-col justify-between rounded-xl border border-slate-800/90 bg-[#0b1220] p-4"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Package className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-white">Response Summary</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('resources')}
                className="text-xs text-cyan-400 hover:text-cyan-300"
              >
                View Resources →
              </button>
            </div>

            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-[#070c16] px-3 py-2">
                <dt className="text-slate-400">Active Relief Requests</dt>
                <dd className="font-mono font-bold text-white">
                  {metrics.openRequestsCount}{' '}
                  <span className="font-normal text-slate-400">open / {metrics.totalRequestsCount} total</span>
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-[#070c16] px-3 py-2">
                <dt className="text-slate-400">Available Suppliers</dt>
                <dd className="font-mono font-bold text-emerald-300">
                  {metrics.operationalSuppliersCount} hubs ({metrics.totalSupplies.toLocaleString()} units)
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-[#070c16] px-3 py-2">
                <dt className="text-slate-400">Available Vehicles</dt>
                <dd className="font-mono font-bold text-yellow-300">
                  {metrics.availableVehiclesCount} / {metrics.totalVehiclesCount}
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-[#070c16] px-3 py-2">
                <dt className="text-slate-400">Pending Deliveries</dt>
                <dd className="font-mono font-bold text-amber-300">
                  {metrics.pendingDeliveriesTotal}
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-[#070c16] px-3 py-2">
                <dt className="text-slate-400">Completed Deliveries</dt>
                <dd className="font-mono font-bold text-emerald-400">
                  {metrics.completedDeliveriesCount}
                </dd>
              </div>
            </dl>
          </div>
        </section>
      </div>

      {/* Expandable Detailed Hourly Weather Chart */}
      {showForecast && (
        <RainfallChart
          weather={weather}
          loading={weatherLoading}
          error={weatherError}
          onRefresh={onRefreshWeather}
        />
      )}

      {/* What Needs Attention */}
      <section
        aria-label="What Needs Attention"
        className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-white">What Needs Attention</h2>
          </div>
          <span className="text-xs text-slate-400">
            {attentionItems.length} item(s) requiring review
          </span>
        </div>

        {attentionItems.length === 0 ? (
          <div className="mt-3 rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            No critical blockers right now. All monitored weather, supply, and vehicle checks are
            nominal.
          </div>
        ) : (
          <div className="mt-3 grid gap-2.5 md:grid-cols-2">
            {attentionItems.map((item) => (
              <div
                key={item.id}
                className={`flex items-start justify-between gap-3 rounded-lg border p-3 text-xs ${
                  item.level === 'critical'
                    ? 'border-red-500/35 bg-red-950/20 text-red-100'
                    : item.level === 'warning'
                      ? 'border-amber-500/35 bg-amber-950/15 text-amber-100'
                      : 'border-slate-700 bg-[#070c16] text-slate-200'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="font-semibold">{item.title}</div>
                  <p className="text-[11px] opacity-85">{item.description}</p>
                </div>
                {item.targetTab && (
                  <button
                    type="button"
                    onClick={() => onNavigate(item.targetTab)}
                    className="shrink-0 rounded-md border border-slate-600 bg-slate-900/80 px-2.5 py-1 text-[11px] font-semibold text-cyan-300 hover:border-cyan-400"
                  >
                    {item.actionLabel || 'Review'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Quick Operational Shortcut */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-[#090f1b] px-4 py-3 text-xs">
        <div className="flex items-center gap-2 text-slate-300">
          <Truck className="h-4 w-4 text-cyan-400" />
          <span>
            {simulationActive
              ? 'Flood emergency simulation is active. Review road routes, approve eligible deliveries, and track vehicle progress in Live Operations.'
              : 'Ready for demonstration. Click "Activate Flood Emergency" in the header to run the full end-to-end relief workflow.'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('operations')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 font-semibold text-cyan-200 hover:bg-cyan-500/25"
        >
          Go to Live Operations
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
