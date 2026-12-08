import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudRain,
  Info,
  MinusCircle,
  Package,
  Route,
  Server,
  ShieldAlert,
  ShieldCheck,
  Truck,
  XCircle,
} from 'lucide-react';
import { formatActivityEntry, PRIMARY_ACTIVITY_FILTERS } from '../utils/activityFormatter.js';

const CATEGORY_ICON = {
  EMERGENCY: ShieldAlert,
  WEATHER: CloudRain,
  SUPPLIES: Package,
  ROUTES: Route,
  FLEET: Truck,
  APPROVALS: ShieldCheck,
};

const TONE_STYLES = {
  success: {
    pill: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    icon: CheckCircle2,
  },
  warning: {
    pill: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
    icon: AlertTriangle,
  },
  error: {
    pill: 'border-red-500/40 bg-red-500/15 text-red-300',
    icon: XCircle,
  },
  info: {
    pill: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
    icon: Info,
  },
  neutral: {
    pill: 'border-slate-600 bg-slate-800 text-slate-300',
    icon: MinusCircle,
  },
};

export default function ActivityLogsPanel({
  logs,
  apiStatus,
  weatherSource,
  alertsData,
  facilitiesData,
}) {
  const [primaryFilter, setPrimaryFilter] = useState('ALL');
  const [agentFilter, setAgentFilter] = useState('ALL');
  const [expandedLogIds, setExpandedLogIds] = useState({});
  const [showSystemStatus, setShowSystemStatus] = useState(false);

  const formattedCards = useMemo(() => logs.map(formatActivityEntry), [logs]);

  const categoryCounts = useMemo(() => {
    const counts = { ALL: formattedCards.length };
    for (const card of formattedCards) {
      counts[card.category] = (counts[card.category] || 0) + 1;
    }
    return counts;
  }, [formattedCards]);

  const agentOptions = useMemo(
    () => ['ALL', ...new Set(formattedCards.map((c) => c.agentLabel))],
    [formattedCards]
  );

  const filteredCards = useMemo(() => {
    return formattedCards.filter((card) => {
      if (primaryFilter !== 'ALL' && card.category !== primaryFilter) return false;
      if (agentFilter !== 'ALL' && card.agentLabel !== agentFilter) return false;
      return true;
    });
  }, [formattedCards, primaryFilter, agentFilter]);

  const toggleExpand = (id) => {
    setExpandedLogIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-4">
      {/* Main Activity Feed */}
      <section
        aria-label="Activity Log"
        className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Activity className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Activity Log ({filteredCards.length})
              </h2>
              <p className="text-xs text-slate-400">
                Clear summary of emergency decisions, weather checks, supplies, routes, and
                approvals.
              </p>
            </div>
          </div>

          {/* Secondary Agent Filter */}
          <div className="flex items-center gap-2">
            <label htmlFor="secondary-agent-filter" className="text-[11px] text-slate-400">
              Source:
            </label>
            <select
              id="secondary-agent-filter"
              value={agentFilter}
              onChange={(e) => setAgentFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
            >
              {agentOptions.map((name) => (
                <option key={name} value={name}>
                  {name === 'ALL' ? 'All sources' : name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Simplified Primary Filters */}
        <div
          className="mt-3 flex flex-wrap gap-1.5 border-b border-slate-800/80 pb-3"
          role="tablist"
          aria-label="Activity category filters"
        >
          {PRIMARY_ACTIVITY_FILTERS.map((filter) => {
            const isActive = primaryFilter === filter.id;
            const count = categoryCounts[filter.id] || 0;
            return (
              <button
                key={filter.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setPrimaryFilter(filter.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  isActive
                    ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-200'
                    : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                }`}
              >
                <span>{filter.label}</span>
                <span className="font-mono text-[10px] opacity-75">{count}</span>
              </button>
            );
          })}
        </div>

        {/* Activity Cards List */}
        <div className="mt-3 space-y-3 max-h-[640px] overflow-y-auto pr-1">
          {filteredCards.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
              No activities match the selected filter yet.
            </p>
          ) : (
            filteredCards.map((card) => {
              const isExpanded = Boolean(expandedLogIds[card.id]);
              const CatIcon = CATEGORY_ICON[card.category] || Activity;
              const tone = TONE_STYLES[card.statusTone] || TONE_STYLES.neutral;
              const StatusIcon = tone.icon;

              return (
                <article
                  key={card.id}
                  className="rounded-xl border border-slate-800/90 bg-[#070c16] p-3.5 text-xs transition hover:border-slate-700"
                >
                  {/* Card Header */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-cyan-400">
                        <CatIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-white">{card.title}</h3>
                          {card.isSimulated && (
                            <span className="rounded border border-red-500/40 bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-300">
                              Simulated
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400">
                          {card.agentLabel} ·{' '}
                          <time dateTime={card.timestamp}>{card.readableTime}</time>
                        </p>
                      </div>
                    </div>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${tone.pill}`}
                    >
                      <StatusIcon className="h-3 w-3" aria-hidden="true" />
                      <span>{card.statusLabel}</span>
                    </span>
                  </div>

                  {/* Human-Readable Summary */}
                  <p className="mt-2.5 leading-relaxed text-slate-200 break-words">
                    {card.summary}
                  </p>

                  {/* Important Numerical & Key Results */}
                  {card.metrics && card.metrics.length > 0 && (
                    <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {card.metrics.map((m) => (
                        <div
                          key={m.label}
                          className="rounded-lg border border-slate-800/80 bg-[#0b1220] px-2.5 py-1.5 min-w-0"
                        >
                          <dt className="truncate text-[10px] text-slate-400">{m.label}</dt>
                          <dd className="mt-0.5 truncate font-mono text-xs font-semibold text-slate-100">
                            {m.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}

                  {/* Subtle Footer & Expandable Technical Details Toggle */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2">
                    <span className="text-[11px] text-slate-400">
                      {card.notice || '\u00A0'}
                    </span>

                    <button
                      type="button"
                      onClick={() => toggleExpand(card.id)}
                      aria-expanded={isExpanded}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-cyan-400 hover:bg-slate-900 hover:text-cyan-300"
                    >
                      <span>Technical details</span>
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>

                  {/* Collapsed-by-default Technical Details Drawer */}
                  {isExpanded && (
                    <div className="mt-2.5 space-y-2 rounded-lg border border-slate-800 bg-[#050911] p-3 font-mono text-[11px] text-slate-300">
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div className="break-words">
                          <span className="text-slate-500">Data Origin: </span>
                          <span>{card.technicalDetails.dataOrigin}</span>
                        </div>
                        <div>
                          <span className="text-slate-500">Execution: </span>
                          <span>
                            {card.technicalDetails.executionStatus} ·{' '}
                            {card.technicalDetails.durationMs}
                          </span>
                        </div>
                      </div>

                      <div className="break-words">
                        <span className="text-slate-500">Inputs: </span>
                        <span className="text-slate-300">{card.technicalDetails.rawInput}</span>
                      </div>

                      <div className="max-h-32 overflow-y-auto break-words rounded border border-slate-800/80 bg-slate-950/80 p-2 text-slate-400">
                        <div className="mb-1 text-[10px] uppercase text-slate-500">
                          Original Agent Output
                        </div>
                        <pre className="whitespace-pre-wrap font-mono text-[11px]">
                          {card.technicalDetails.rawOutput}
                        </pre>
                      </div>

                      {card.technicalDetails.routeBreakdown &&
                        card.technicalDetails.routeBreakdown.length > 0 && (
                          <div className="max-h-40 overflow-y-auto rounded border border-slate-800/80 bg-slate-950/80 p-2">
                            <div className="mb-1 text-[10px] uppercase text-slate-500">
                              Route Geometry &amp; Hazard Breakdown
                            </div>
                            <div className="space-y-1 text-[11px] text-slate-300">
                              {card.technicalDetails.routeBreakdown.map((rb, idx) => (
                                <div key={idx} className="break-words">
                                  {rb.vehicleId} → {rb.destinationId}: OSRM={rb.osrmCode}, pts=
                                  {rb.coordinateCount}, dist=
                                  {rb.distanceKm !== null ? `${rb.distanceKm} km` : 'N/A'},
                                  hazards={rb.hazardIntersectionCount}, status=
                                  {rb.verificationStatus}
                                  {rb.osrmError ? `, err=${rb.osrmError}` : ''}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </section>

      {/* Expandable Technical Service Diagnostics */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0b1220]">
        <button
          type="button"
          onClick={() => setShowSystemStatus((v) => !v)}
          aria-expanded={showSystemStatus}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-slate-200 hover:text-white"
        >
          <span className="flex items-center gap-2">
            <Server className="h-4 w-4 text-cyan-400" />
            External APIs &amp; Technical Diagnostics
          </span>
          <span className="inline-flex items-center gap-1 text-cyan-400">
            {showSystemStatus ? 'Hide diagnostics' : 'Show diagnostics'}
            {showSystemStatus ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </span>
        </button>

        {showSystemStatus && (
          <div className="border-t border-slate-800/80 p-4">
            <p className="mb-3 text-xs text-slate-400">
              GEMINI_API_KEY is stored strictly on the backend. Weather uses Open-Meteo (free, no
              API key). Map rendering uses MapTiler + MapLibre GL.
            </p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-lg border border-slate-800 bg-[#070c16] p-3 text-xs">
                <div className="text-slate-400">Google Gemini (@google/genai)</div>
                <div
                  className={`mt-1 font-mono font-semibold ${
                    apiStatus?.geminiConfigured ? 'text-cyan-300' : 'text-amber-300'
                  }`}
                >
                  {apiStatus?.geminiConfigured
                    ? `SERVER CONFIGURED (${apiStatus.geminiModel})`
                    : 'NOT CONFIGURED'}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-[#070c16] p-3 text-xs">
                <div className="text-slate-400">MapTiler + MapLibre GL</div>
                <div
                  className={`mt-1 font-mono font-semibold ${
                    apiStatus?.maptilerConfigured ? 'text-cyan-300' : 'text-amber-300'
                  }`}
                >
                  {apiStatus?.maptilerConfigured ? 'CONFIGURED' : 'KEY MISSING'}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-[#070c16] p-3 text-xs">
                <div className="text-slate-400">OSRM Routing Service</div>
                <div className="mt-1 truncate font-mono font-semibold text-emerald-300">
                  {apiStatus?.osrmBaseUrl || 'https://router.project-osrm.org'}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-[#070c16] p-3 text-xs">
                <div className="text-slate-400">Open-Meteo Weather &amp; Flood</div>
                <div
                  className={`mt-1 font-mono font-semibold ${
                    weatherSource === 'LIVE_OPEN_METEO' ? 'text-emerald-300' : 'text-red-300'
                  }`}
                >
                  {weatherSource === 'LIVE_OPEN_METEO' ? 'LIVE CONNECTED' : 'UNAVAILABLE'}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-[#070c16] p-3 text-xs">
                <div className="text-slate-400">Official Alerts (NDMA / GDACS / IMD)</div>
                <div className="mt-1 font-mono font-semibold text-slate-200">
                  NDMA: {alertsData?.sources?.ndma?.status || 'PENDING'} · GDACS:{' '}
                  {alertsData?.sources?.gdacs?.status || 'PENDING'} · IMD:{' '}
                  {alertsData?.sources?.imd?.status || 'PENDING'}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-[#070c16] p-3 text-xs">
                <div className="text-slate-400">OpenStreetMap Overpass API</div>
                <div
                  className={`mt-1 font-mono font-semibold ${
                    facilitiesData?.status === 'LIVE' ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {facilitiesData?.status === 'LIVE'
                    ? `LIVE (${facilitiesData.facilities?.length || 0} facilities)`
                    : 'UNAVAILABLE'}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
