import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Truck,
  XCircle,
} from 'lucide-react';
import InteractiveMap from './InteractiveMap.jsx';
import OfficialAlertsPanel from './OfficialAlertsPanel.jsx';
import RainfallChart from './RainfallChart.jsx';

const STEP_STYLE = {
  complete: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  active: 'border-cyan-500/50 bg-cyan-500/20 text-cyan-200',
  blocked: 'border-red-500/40 bg-red-500/15 text-red-300',
  pending: 'border-slate-800 bg-slate-900/60 text-slate-400',
};

export default function LiveOperationsSection({
  workflowSteps,
  zones,
  suppliers,
  reliefCentres,
  vehicles,
  deliveries,
  osmFacilities,
  simulationActive,
  selectedMapEntity,
  onSelectMapEntity,
  onAdvanceDelivery,
  onRetryRoute,
  onApproveDelivery,
  onRejectDelivery,
  onApproveAllDeliveries,
  onRunAutoTransit,
  autoTransitRunning,
  autoTransitProgress,
  autoTransitSummary,
  retryingDeliveryId,
  simulatedTransit,
  onToggleSimulatedTransit,
  approvalError,
  pendingApprovalCount,
  blockedCount,
  aiBrief,
  alertsData,
  alertsLoading,
  onRefreshAlerts,
  facilitiesData,
  facilitiesLoading,
  onRefreshFacilities,
  weather,
  weatherLoading,
  weatherError,
  onRefreshWeather,
  onReRunCoordination,
  orchestrating,
}) {
  const [showAnalysisDetails, setShowAnalysisDetails] = useState(false);

  return (
    <div className="space-y-4">
      {/* 7-Step Emergency Response Workflow */}
      <section
        aria-label="Emergency Response Workflow"
        className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-3.5"
      >
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Emergency Response Workflow
          </h2>
          <button
            type="button"
            onClick={onReRunCoordination}
            disabled={orchestrating}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${orchestrating ? 'animate-spin' : ''}`} />
            {orchestrating ? 'Updating Plan...' : 'Re-Run Coordination'}
          </button>
        </div>

        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {workflowSteps.map((step, index) => (
            <li
              key={step.id}
              title={step.detail}
              className={`rounded-lg border px-2.5 py-2 text-xs ${
                STEP_STYLE[step.state] || STEP_STYLE.pending
              }`}
            >
              <div className="flex items-center justify-between font-mono text-[10px]">
                <span>0{index + 1}</span>
                <span className="uppercase">{step.state}</span>
              </div>
              <div className="mt-1 font-semibold leading-tight">{step.label}</div>
            </li>
          ))}
        </ol>
      </section>

      {/* Map + Dispatch Approval & Delivery Control */}
      <div className="grid gap-4 xl:grid-cols-12">
        <div className="xl:col-span-8">
          <InteractiveMap
            zones={zones}
            suppliers={suppliers}
            reliefCentres={reliefCentres}
            vehicles={vehicles}
            deliveries={deliveries}
            osmFacilities={osmFacilities}
            simulationActive={simulationActive}
            selectedEntity={selectedMapEntity}
            onSelectEntity={onSelectMapEntity}
            onAdvanceDelivery={onAdvanceDelivery}
            onRetryRoute={onRetryRoute}
            onApproveDelivery={onApproveDelivery}
          />
        </div>

        {/* Dispatch & Route Verification Panel */}
        <section
          aria-label="Delivery Dispatch and Approvals"
          className="flex flex-col rounded-xl border border-slate-800/90 bg-[#0b1220] p-4 xl:col-span-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Truck className="h-4 w-4 text-yellow-400" />
              <h2 className="text-sm font-semibold text-white">
                Deliveries &amp; Approval ({deliveries.length})
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={onRunAutoTransit}
                disabled={autoTransitRunning || orchestrating}
                className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
                title="Validate supplies, vehicles, and OSRM routes for pending deliveries (stages for human approval)"
              >
                <RefreshCw className={`h-3 w-3 ${autoTransitRunning ? 'animate-spin' : ''}`} />
                {autoTransitRunning ? 'Auto Transit Running...' : 'Auto Transit'}
              </button>

              {deliveries.some(
                (d) =>
                  d.status === 'DISPATCHED' ||
                  d.status === 'EN_ROUTE' ||
                  d.status === 'AT_CHECKPOINT'
              ) && (
                <button
                  type="button"
                  onClick={onToggleSimulatedTransit}
                  aria-pressed={simulatedTransit}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                    simulatedTransit
                      ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
                      : 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  {simulatedTransit ? 'Pause GPS Sim' : 'Simulate GPS'}
                </button>
              )}
            </div>
          </div>

          {/* Auto Transit Progress & Final Summary */}
          {autoTransitRunning && autoTransitProgress && (
            <div
              role="status"
              className="mt-3 rounded-lg border border-cyan-500/40 bg-cyan-950/25 p-2.5 text-xs"
            >
              <div className="flex items-center justify-between text-cyan-200 font-semibold">
                <span>Auto Transit · Step {autoTransitProgress.step}/7</span>
                {autoTransitProgress.total > 0 && (
                  <span className="font-mono text-[11px]">
                    {autoTransitProgress.processed}/{autoTransitProgress.total}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-300">{autoTransitProgress.label}</p>
            </div>
          )}

          {!autoTransitRunning && autoTransitSummary && (
            <div className="mt-3 rounded-lg border border-slate-700/80 bg-[#070c16] p-2.5 text-[11px]">
              <div className="flex items-center justify-between font-semibold text-slate-200">
                <span>Multi-Modal Auto Transit Summary</span>
                <span className="font-mono text-cyan-300">
                  {autoTransitSummary.deliveriesProcessed} processed
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[10px] text-slate-300">
                <span>Road verified: {autoTransitSummary.roadRoutesVerified ?? autoTransitSummary.routesVerified}</span>
                <span className="text-blue-300">Water prepared: {autoTransitSummary.waterAssignmentsPrepared ?? 0}</span>
                <span className="text-teal-300">Amphibious: {autoTransitSummary.amphibiousAssignmentsPrepared ?? 0}</span>
                <span className="text-purple-300">Air prepared: {autoTransitSummary.airAssignmentsPrepared ?? 0}</span>
                <span>Alt vehicles: {autoTransitSummary.alternativeVehiclesAssigned ?? autoTransitSummary.vehiclesAssigned}</span>
                <span className="text-emerald-300">Awaiting approval: {autoTransitSummary.awaitingApproval}</span>
                <span className={autoTransitSummary.deliveriesStillBlocked > 0 ? 'text-red-300' : ''}>
                  Still blocked: {autoTransitSummary.deliveriesStillBlocked}
                </span>
                <span className={autoTransitSummary.humanInterventionRequired > 0 ? 'text-red-300 font-semibold' : ''}>
                  Human intervention: {autoTransitSummary.humanInterventionRequired ?? 0}
                </span>
              </div>
            </div>
          )}

          {approvalError && (
            <div
              role="alert"
              className="mt-2.5 rounded-lg border border-red-500/40 bg-red-500/15 px-3 py-2 text-xs text-red-200"
            >
              {approvalError}
            </div>
          )}

          {blockedCount > 0 && (
            <div className="mt-3 rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-red-200">
                <ShieldAlert className="h-4 w-4 text-red-400" />
                No Verified Safe Route ({blockedCount})
              </div>
              <p className="mt-0.5 text-[11px] text-red-200/80">
                Routes crossing prohibited flood zones are blocked from dispatch. Retry route or
                cancel hold.
              </p>
            </div>
          )}

          {pendingApprovalCount > 0 && (
            <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-amber-200">
                  Approval Needed ({pendingApprovalCount})
                </span>
                <button
                  type="button"
                  onClick={onApproveAllDeliveries}
                  className="rounded bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-emerald-400"
                >
                  Approve &amp; Dispatch Eligible
                </button>
              </div>
              <p className="mt-1 text-[11px] text-amber-200/80">
                Roads are unverified for live flooding; confirm before vehicle dispatch.
              </p>
            </div>
          )}

          <div className="mt-3 flex-1 space-y-2.5 max-h-[430px] overflow-y-auto pr-1">
            {deliveries.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-800 p-5 text-center text-xs text-slate-400">
                No deliveries staged yet. Activate the Flood Emergency simulation or click{' '}
                <strong>Re-Run Coordination</strong> to allocate supplies, assign vehicles, and
                compute road routes.
              </div>
            ) : (
              deliveries.map((del) => {
                const isIntervention = del.status === 'HUMAN_INTERVENTION_REQUIRED' || del.requiresHumanIntervention;
                const isBlocked = del.status === 'BLOCKED_NO_SAFE_ROUTE' || isIntervention;
                const isUnavailable =
                  !isIntervention &&
                  !del.blockedByHazard &&
                  (del.status === 'ROUTE_UNAVAILABLE' ||
                    (!del.hasRoadGeometry && !del.hasRouteGeometry));
                const isVerifiedState =
                  !isBlocked &&
                  !isUnavailable &&
                  (del.routeVerification === 'VERIFIED' ||
                    del.routeVerification === 'SIMULATED_WATERWAY_VERIFIED' ||
                    del.routeVerification === 'SIMULATED_AMPHIBIOUS_VERIFIED' ||
                    del.routeVerification === 'SIMULATED_AIR_AWAITING_AUTHORISATION');
                const isRetrying = retryingDeliveryId === del.id;
                const modeLabel = del.transportModeLabel || 'Road';
                const modeBadgeClass =
                  del.transportMode === 'WATER'
                    ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                    : del.transportMode === 'AIR'
                      ? 'border-purple-500/40 bg-purple-500/15 text-purple-300'
                      : del.transportMode === 'AMPHIBIOUS'
                        ? 'border-teal-500/40 bg-teal-500/15 text-teal-300'
                        : 'border-slate-700 bg-slate-800/80 text-slate-300';

                const statusText = isIntervention
                  ? 'HUMAN INTERVENTION'
                  : isBlocked
                    ? 'BLOCKED'
                    : isUnavailable
                      ? 'UNAVAILABLE'
                      : del.status === 'PENDING_APPROVAL'
                        ? 'AWAITING APPROVAL'
                        : `${del.progressPct}%`;

                const reasonLine =
                  del.recoveryReason ||
                  del.failureReason ||
                  del.safetyNotice ||
                  null;

                return (
                  <article
                    key={del.id}
                    className={`rounded-lg border p-3 text-xs ${
                      isBlocked
                        ? 'border-red-500/40 bg-red-950/20'
                        : 'border-slate-800 bg-[#070c16]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectMapEntity({ type: 'delivery', data: del })}
                        className="text-left font-mono font-semibold text-cyan-300 hover:underline"
                      >
                        {del.vehicleCallsign} → {del.reliefCentreId}
                      </button>
                      <span
                        className={`font-mono text-[10px] font-semibold ${
                          isBlocked
                            ? 'text-red-300'
                            : isUnavailable
                              ? 'text-slate-400'
                              : del.status === 'DELIVERED'
                                ? 'text-emerald-300'
                                : 'text-amber-300'
                        }`}
                      >
                        {statusText}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className={`rounded border px-1.5 py-0.5 font-mono ${modeBadgeClass}`}>
                        Transport: {modeLabel}
                      </span>
                      {del.isSimulatedRoute && (
                        <span className="rounded border border-purple-500/30 bg-purple-500/10 px-1.5 py-0.5 font-mono text-purple-300">
                          SIMULATED CORRIDOR
                        </span>
                      )}
                      {del.recoveryAttempts > 0 && (
                        <span className="font-mono text-slate-400">
                          Attempts: {del.recoveryAttempts}
                        </span>
                      )}
                    </div>

                    <p className="mt-1 text-[11px] text-slate-400">
                      {del.supplierName} → {del.reliefCentreName} ({del.totalUnits} units
                      {del.payloadWeightKg ? ` · ${del.payloadWeightKg} kg` : ''})
                    </p>

                    <div className="mt-1 font-mono text-[10px] text-slate-400">
                      {del.distanceKm !== null
                        ? `${del.transportMode === 'WATER' ? 'Water' : del.transportMode === 'AIR' ? 'Flight' : 'Road'}: ${del.distanceKm} km (~${del.etaMinutes}m · ${del.coordinateCount} pts)`
                        : `Route unavailable (Est. direct: ${del.estimatedStraightLineKm} km)`}
                    </div>

                    {reasonLine && (
                      <p className="mt-1 text-[11px] leading-snug text-slate-300">
                        <span className="text-slate-500">Reason: </span>
                        {reasonLine}
                      </p>
                    )}

                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={`h-full rounded-full transition-all ${
                          del.status === 'DELIVERED'
                            ? 'bg-emerald-500'
                            : isBlocked
                              ? 'bg-red-500'
                              : del.transportMode === 'WATER'
                                ? 'bg-blue-500'
                                : del.transportMode === 'AIR'
                                  ? 'bg-purple-500'
                                  : del.status === 'PENDING_APPROVAL'
                                    ? 'bg-amber-400'
                                    : 'bg-cyan-400'
                        }`}
                        style={{ width: `${del.progressPct}%` }}
                      />
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1 ${
                          isBlocked
                            ? 'text-red-300'
                            : isUnavailable
                              ? 'text-slate-400'
                              : isVerifiedState
                                ? 'text-emerald-300'
                                : 'text-amber-300'
                        }`}
                        title={del.safetyNotice}
                      >
                        {isVerifiedState ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <AlertTriangle className="h-3 w-3" />
                        )}
                        {isIntervention
                          ? 'Human intervention required'
                          : isBlocked
                            ? 'Blocked by prohibited flood zone'
                            : isUnavailable
                              ? 'Routing service unavailable'
                              : del.transportMode === 'AIR'
                                ? 'Simulated air corridor ready'
                                : del.transportMode === 'WATER'
                                  ? 'Simulated water corridor ready'
                                  : isVerifiedState
                                    ? 'Route verified'
                                    : 'Unverified road'}
                      </span>

                      <div className="flex items-center gap-2">
                        {del.status !== 'DELIVERED' && (
                          <button
                            type="button"
                            onClick={() => onRetryRoute(del.id)}
                            disabled={isRetrying || autoTransitRunning}
                            className="inline-flex items-center gap-0.5 text-slate-300 hover:text-cyan-300 disabled:opacity-50"
                          >
                            <RefreshCw className={`h-3 w-3 ${isRetrying ? 'animate-spin' : ''}`} />
                            {isRetrying ? 'Retrying...' : 'Retry'}
                          </button>
                        )}

                        {del.status === 'PENDING_APPROVAL' && del.canApproveDispatch ? (
                          <>
                            <button
                              type="button"
                              onClick={() => onRejectDelivery(del.id)}
                              className="inline-flex items-center gap-0.5 text-red-400 hover:text-red-300"
                            >
                              <XCircle className="h-3 w-3" />
                              Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => onApproveDelivery(del.id)}
                              className="font-semibold text-emerald-400 hover:text-emerald-300"
                            >
                              Approve
                            </button>
                          </>
                        ) : isBlocked || isUnavailable ? (
                          <button
                            type="button"
                            onClick={() => onRejectDelivery(del.id)}
                            className="inline-flex items-center gap-0.5 text-red-400 hover:text-red-300"
                          >
                            <XCircle className="h-3 w-3" />
                            Cancel Hold
                          </button>
                        ) : del.status !== 'DELIVERED' ? (
                          <button
                            type="button"
                            onClick={() => onAdvanceDelivery(del.id)}
                            className="font-semibold text-cyan-400 hover:text-cyan-300"
                          >
                            Step Transit
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-emerald-400">
                            <CheckCircle2 className="h-3 w-3" />
                            Delivered
                          </span>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Expandable Situation Analysis, Official Alerts, OSM Facilities & Weather Details */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0b1220]">
        <button
          type="button"
          onClick={() => setShowAnalysisDetails((v) => !v)}
          aria-expanded={showAnalysisDetails}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-slate-200 hover:text-white"
        >
          <span className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-cyan-400" />
            Situation Brief, Official Alerts (NDMA / GDACS / IMD), Nearby OSM Facilities &amp; Weather Details
          </span>
          <span className="inline-flex items-center gap-1 text-cyan-400">
            {showAnalysisDetails ? 'Hide details' : 'Expand details'}
            {showAnalysisDetails ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </span>
        </button>

        {showAnalysisDetails && (
          <div className="space-y-4 border-t border-slate-800/80 p-4">
            {aiBrief?.structured && (
              <div className="rounded-lg border border-cyan-500/30 bg-[#070c16] p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-cyan-300">
                    Situation Summary ({aiBrief.structured.severityAssessment})
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-400">
                    <Clock className="h-3 w-3" />
                    {aiBrief.source === 'GEMINI_API'
                      ? `Gemini AI (${aiBrief.model})`
                      : 'Rule-based Analysis'}
                  </span>
                </div>
                <p className="mt-2 leading-relaxed text-slate-200">
                  {aiBrief.structured.executiveSummary}
                </p>
                <div className="mt-2.5 grid gap-2 md:grid-cols-3">
                  <div className="rounded bg-slate-900/60 p-2">
                    <div className="font-semibold text-emerald-300">Supply Guidance</div>
                    <ul className="mt-1 list-disc pl-4 space-y-0.5 text-slate-300">
                      {aiBrief.structured.supplyRecommendations.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded bg-slate-900/60 p-2">
                    <div className="font-semibold text-amber-300">Route Warnings</div>
                    <ul className="mt-1 list-disc pl-4 space-y-0.5 text-slate-300">
                      {aiBrief.structured.routeSafetyWarnings.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded bg-slate-900/60 p-2">
                    <div className="font-semibold text-cyan-300">Fleet Notes</div>
                    <ul className="mt-1 list-disc pl-4 space-y-0.5 text-slate-300">
                      {aiBrief.structured.fleetRecommendations.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            <RainfallChart
              weather={weather}
              loading={weatherLoading}
              error={weatherError}
              onRefresh={onRefreshWeather}
            />

            <OfficialAlertsPanel
              alertsData={alertsData}
              alertsLoading={alertsLoading}
              onRefreshAlerts={onRefreshAlerts}
              facilitiesData={facilitiesData}
              facilitiesLoading={facilitiesLoading}
              onRefreshFacilities={onRefreshFacilities}
              onSelectFacilityOnMap={(entity) => onSelectMapEntity(entity)}
            />
          </div>
        )}
      </section>
    </div>
  );
}
