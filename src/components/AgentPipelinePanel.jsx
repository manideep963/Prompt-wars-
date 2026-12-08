import React from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  CloudLightning,
  Cpu,
  PackageSearch,
  Play,
  Route,
  Sparkles,
  Truck,
} from 'lucide-react';

const AGENT_META = [
  {
    key: 'disaster',
    name: 'Disaster Intelligence Agent',
    icon: CloudLightning,
    accent: 'text-sky-400 border-sky-500/30 bg-sky-500/10',
    description:
      'Ingests Open-Meteo weather + GloFAS flood forecast, NDMA SACHET, GDACS, and IMD status, applying deterministic severity thresholds.',
  },
  {
    key: 'supply',
    name: 'Supply Chain Agent',
    icon: PackageSearch,
    accent: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
    description:
      'Matches open relief requests against operational supplier inventory by priority, urgency, and hub proximity without double-allocation.',
  },
  {
    key: 'route',
    name: 'Route Intelligence Agent',
    icon: Route,
    accent: 'text-amber-400 border-amber-500/30 bg-amber-500/10',
    description:
      'Queries configurable OSRM routing, rejects paths intersecting hazard polygons, evaluates alternatives, and flags unverified routes.',
  },
  {
    key: 'fleet',
    name: 'Fleet Management Agent',
    icon: Truck,
    accent: 'text-cyan-400 border-cyan-500/30 bg-cyan-500/10',
    description:
      'Assigns vehicles by payload capacity, flood-zone capability, and proximity, staging deliveries for human approval.',
  },
];

export default function AgentPipelinePanel({
  latestAgentRuns,
  aiBrief,
  orchestrating,
  onRunOrchestrator,
  onRunSingleAgent,
  geminiConfigured,
  pendingApprovalCount = 0,
  onApproveAllDeliveries,
}) {
  const structured = aiBrief?.structured;

  return (
    <div className="space-y-4">
      {/* Coordinator Header + Validated AI Brief */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10">
              <Cpu className="h-5 w-5 text-cyan-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                Emergency Coordinator & Multi-Agent Pipeline
              </h2>
              <p className="text-xs text-slate-400">
                Sequential orchestration: Disaster → Supply → Route (OSRM) → Fleet → Human Approval
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pendingApprovalCount > 0 && onApproveAllDeliveries && (
              <button
                type="button"
                onClick={onApproveAllDeliveries}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Approve & Dispatch All ({pendingApprovalCount})
              </button>
            )}

            <button
              type="button"
              onClick={onRunOrchestrator}
              disabled={orchestrating}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {orchestrating ? 'Coordinating...' : 'Run Full Coordination'}
            </button>
          </div>
        </div>

        {/* Structured AI Reasoning Brief */}
        <div className="mt-4 rounded-lg border border-slate-800 bg-[#070c16] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-cyan-400" />
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Validated Operational Analysis (Structured JSON)
              </span>
            </div>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                aiBrief?.source === 'GEMINI_API'
                  ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                  : 'border-slate-700 bg-slate-800 text-slate-300'
              }`}
            >
              {aiBrief?.source === 'GEMINI_API'
                ? `GEMINI SDK VALIDATED (${aiBrief.model})`
                : geminiConfigured
                  ? 'LOCAL FALLBACK (RUN COORDINATOR FOR GEMINI)'
                  : 'LOCAL DETERMINISTIC ENGINE'}
            </span>
          </div>

          {structured ? (
            <div className="mt-3 space-y-3 text-xs">
              <p className="leading-relaxed text-slate-200">{structured.executiveSummary}</p>

              <div className="grid gap-2.5 md:grid-cols-3">
                <div className="rounded-lg border border-slate-800/80 bg-slate-900/50 p-2.5">
                  <div className="font-mono text-[10px] uppercase text-emerald-300">
                    Supply Recommendations
                  </div>
                  <ul className="mt-1 list-disc pl-4 space-y-1 text-slate-300">
                    {structured.supplyRecommendations.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-lg border border-slate-800/80 bg-slate-900/50 p-2.5">
                  <div className="font-mono text-[10px] uppercase text-amber-300">
                    Route Safety Warnings
                  </div>
                  <ul className="mt-1 list-disc pl-4 space-y-1 text-slate-300">
                    {structured.routeSafetyWarnings.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-lg border border-slate-800/80 bg-slate-900/50 p-2.5">
                  <div className="font-mono text-[10px] uppercase text-cyan-300">
                    Fleet & Dispatch Notes
                  </div>
                  <ul className="mt-1 list-disc pl-4 space-y-1 text-slate-300">
                    {structured.fleetRecommendations.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                <span>{structured.approvalRequiredNotice}</span>
                <span className="font-mono text-[10px] text-slate-400">
                  {aiBrief.validationNote}
                </span>
              </div>
            </div>
          ) : (
            <p className="mt-2.5 text-xs text-slate-400">
              Run the Emergency Coordinator or activate the Flood Emergency simulation to generate
              schema-validated operational analysis.
            </p>
          )}
        </div>
      </section>

      {/* 4 Specialized Agents Grid */}
      <div className="grid gap-4 md:grid-cols-2">
        {AGENT_META.map((meta) => {
          const Icon = meta.icon;
          const run = latestAgentRuns?.[meta.name];

          return (
            <article
              key={meta.key}
              className="flex flex-col justify-between rounded-xl border border-slate-800/90 bg-[#0b1220] p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`flex h-8 w-8 items-center justify-center rounded-lg border ${meta.accent}`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-white">{meta.name}</h3>
                      <span className="font-mono text-[11px] text-slate-400">
                        {run
                          ? `Last run: ${run.durationMs}ms · ${run.status}`
                          : 'Standby — awaiting trigger'}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onRunSingleAgent(meta.key)}
                    disabled={orchestrating}
                    className="rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-white disabled:opacity-50"
                  >
                    Execute
                  </button>
                </div>

                <p className="mt-2.5 text-xs text-slate-400">{meta.description}</p>

                {run ? (
                  <div className="mt-3 space-y-2 rounded-lg border border-slate-800/80 bg-[#070c16] p-3 text-xs">
                    <div>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                        Inputs
                      </span>
                      <p className="mt-0.5 text-slate-300">{run.inputSummary}</p>
                    </div>
                    <div>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                        Outputs
                      </span>
                      <p className="mt-0.5 text-cyan-200">{run.outputSummary}</p>
                    </div>
                    <div className="flex items-center justify-between pt-1 text-[10px] font-mono text-slate-500">
                      <span>Origin: {run.dataOrigin}</span>
                      <span>{new Date(run.timestamp).toLocaleTimeString()}</span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 flex items-center gap-2 rounded-lg border border-dashed border-slate-800 bg-[#070c16]/60 p-3 text-xs text-slate-500">
                    <Bot className="h-4 w-4" />
                    <span>No execution trace recorded yet. Click Execute or Run Coordination.</span>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {/* Live Execution Trace */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-4">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-white">Recent Agent Execution Trace</h3>
        </div>
        <div className="mt-3 space-y-2 max-h-60 overflow-y-auto pr-1">
          {Object.values(latestAgentRuns || {}).length === 0 ? (
            <p className="text-xs text-slate-500">No agent runs recorded in this session.</p>
          ) : (
            Object.values(latestAgentRuns).map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-slate-900/50 px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      entry.status === 'WARNING' ? 'bg-amber-400' : 'bg-emerald-400'
                    }`}
                  />
                  <span className="font-semibold text-slate-200">{entry.agent}</span>
                  <span className="text-slate-400">{entry.outputSummary}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-500">{entry.durationMs}ms</span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
