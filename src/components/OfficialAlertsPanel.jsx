import React, { useState } from 'react';
import { Building2, Globe, RefreshCw, ShieldAlert } from 'lucide-react';

const SEVERITY_PILL = {
  CRITICAL: 'border-red-500/40 bg-red-500/15 text-red-300',
  WARNING: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  WATCH: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
};

export default function OfficialAlertsPanel({
  alertsData,
  alertsLoading,
  onRefreshAlerts,
  facilitiesData,
  facilitiesLoading,
  onRefreshFacilities,
  onSelectFacilityOnMap,
}) {
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [facFilter, setFacFilter] = useState('ALL');

  const alerts = alertsData?.alerts || [];
  const filteredAlerts =
    sourceFilter === 'ALL' ? alerts : alerts.filter((a) => a.source === sourceFilter);

  const facilities = facilitiesData?.facilities || [];
  const filteredFacilities =
    facFilter === 'ALL' ? facilities : facilities.filter((f) => f.category === facFilter);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* Official Disaster Alerts Panel (NDMA SACHET, GDACS, IMD) */}
      <section
        aria-label="Official Disaster Alerts"
        className="flex flex-col rounded-xl border border-slate-800/90 bg-[#0b1220] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-white">
              Official Disaster Alerts (Live External Feeds)
            </h2>
          </div>

          <button
            type="button"
            onClick={onRefreshAlerts}
            disabled={alertsLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-cyan-500/50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${alertsLoading ? 'animate-spin' : ''}`} />
            {alertsLoading ? 'Syncing...' : 'Refresh Feeds'}
          </button>
        </div>

        {/* Feed Status Indicators */}
        <div className="mt-2.5 flex flex-wrap gap-2 text-[11px]">
          {[
            { key: 'ndma', label: 'NDMA SACHET' },
            { key: 'gdacs', label: 'GDACS' },
            { key: 'imd', label: 'IMD' },
          ].map((feed) => {
            const st = alertsData?.sources?.[feed.key];
            const isLive = st?.status === 'LIVE';
            return (
              <span
                key={feed.key}
                title={st?.error || ''}
                className={`rounded-md border px-2 py-0.5 font-mono ${
                  isLive
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                {feed.label}: {isLive ? `LIVE (${st.count})` : st?.error || 'UNAVAILABLE'}
              </span>
            );
          })}
          {alertsData?.fetchedAt && (
            <span className="ml-auto font-mono text-[10px] text-slate-500">
              Synced: {new Date(alertsData.fetchedAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        {/* Source Filter */}
        <div className="mt-2.5 flex flex-wrap gap-1">
          {['ALL', 'NDMA SACHET', 'GDACS'].map((src) => (
            <button
              key={src}
              type="button"
              onClick={() => setSourceFilter(src)}
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                sourceFilter === src
                  ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-200'
                  : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              }`}
            >
              {src}
            </button>
          ))}
        </div>

        <div className="mt-3 space-y-2 max-h-60 overflow-y-auto pr-1">
          {filteredAlerts.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400">
              {alertsLoading
                ? 'Retrieving NDMA SACHET, GDACS, and IMD feeds...'
                : 'No alerts returned for the selected filter.'}
            </p>
          ) : (
            filteredAlerts.slice(0, 12).map((alert) => (
              <article
                key={alert.id}
                className="rounded-lg border border-slate-800 bg-[#070c16] p-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <Globe className="h-3.5 w-3.5 text-cyan-400" />
                    <span className="font-mono text-[10px] font-semibold text-cyan-300">
                      {alert.source}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                        SEVERITY_PILL[alert.severity] || SEVERITY_PILL.WATCH
                      }`}
                    >
                      {alert.severity}
                    </span>
                  </div>
                  {alert.effectiveStart && (
                    <span className="font-mono text-[10px] text-slate-500">
                      {alert.effectiveStart}
                    </span>
                  )}
                </div>
                <p className="mt-1 font-medium text-slate-100">{alert.title}</p>
                {alert.message && (
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-400">
                    {alert.message}
                  </p>
                )}
              </article>
            ))
          )}
        </div>
      </section>

      {/* Nearby Facilities via OpenStreetMap Overpass API */}
      <section
        aria-label="Nearby OpenStreetMap Facilities"
        className="flex flex-col rounded-xl border border-slate-800/90 bg-[#0b1220] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-purple-400" />
            <h2 className="text-sm font-semibold text-white">
              Nearby Emergency Facilities (OpenStreetMap)
            </h2>
          </div>

          <button
            type="button"
            onClick={onRefreshFacilities}
            disabled={facilitiesLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-cyan-500/50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${facilitiesLoading ? 'animate-spin' : ''}`} />
            {facilitiesLoading ? 'Querying OSM...' : 'Refresh OSM'}
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span
            className={`rounded-md border px-2 py-0.5 font-mono ${
              facilitiesData?.status === 'LIVE'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
            }`}
          >
            {facilitiesData?.status === 'LIVE'
              ? `OpenStreetMap Overpass · ${facilities.length} facilities`
              : `Overpass Unavailable${facilitiesData?.error ? ` (${facilitiesData.error})` : ''}`}
          </span>
          {facilitiesData?.retrievedAt && (
            <span className="font-mono text-[10px] text-slate-500">
              Retrieved: {new Date(facilitiesData.retrievedAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap gap-1">
          {[
            { id: 'ALL', label: 'All' },
            { id: 'hospital', label: 'Hospitals' },
            { id: 'pharmacy', label: 'Pharmacies' },
            { id: 'emergency', label: 'Emergency' },
            { id: 'shelter', label: 'Shelters' },
          ].map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setFacFilter(cat.id)}
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                facFilter === cat.id
                  ? 'border border-purple-500/40 bg-purple-500/20 text-purple-200'
                  : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="mt-3 space-y-2 max-h-60 overflow-y-auto pr-1">
          {filteredFacilities.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400">
              {facilitiesLoading
                ? 'Querying OpenStreetMap Overpass API...'
                : 'No OpenStreetMap facilities available right now.'}
            </p>
          ) : (
            filteredFacilities.slice(0, 15).map((fac) => (
              <div
                key={fac.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#070c16] p-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-purple-500/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-purple-300">
                      {fac.category}
                    </span>
                    <span className="truncate font-medium text-slate-100">{fac.name}</span>
                  </div>
                  <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                    {fac.source} · {fac.lat.toFixed(4)}, {fac.lng.toFixed(4)}
                  </p>
                </div>
                {onSelectFacilityOnMap && (
                  <button
                    type="button"
                    onClick={() => onSelectFacilityOnMap({ type: 'facility', data: fac })}
                    className="shrink-0 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:border-purple-400"
                  >
                    Locate
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
