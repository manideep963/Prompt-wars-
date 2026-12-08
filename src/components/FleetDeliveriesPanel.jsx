import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Navigation,
  RefreshCw,
  ShieldCheck,
  Truck,
  Wrench,
  XCircle,
} from 'lucide-react';

const STATUS_BADGE = {
  PENDING_APPROVAL: 'border-amber-500/50 bg-amber-500/20 text-amber-200',
  BLOCKED_NO_SAFE_ROUTE: 'border-red-500/50 bg-red-500/20 text-red-200',
  ROUTE_UNAVAILABLE: 'border-slate-500/50 bg-slate-800 text-slate-300',
  DISPATCHED: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  EN_ROUTE: 'border-yellow-500/40 bg-yellow-500/15 text-yellow-300',
  AT_CHECKPOINT: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  DELIVERED: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
};

export default function FleetDeliveriesPanel({
  vehicles,
  deliveries,
  onApproveDelivery,
  onRejectDelivery,
  onApproveAllDeliveries,
  onAdvanceDelivery,
  onRetryRoute,
  onToggleVehicleMaintenance,
  onSelectMapEntity,
}) {
  const [fleetFilter, setFleetFilter] = useState('ALL');
  const approvableCount = deliveries.filter(
    (d) => d.status === 'PENDING_APPROVAL' && d.canApproveDispatch
  ).length;

  const filteredVehicles = vehicles.filter((v) => {
    if (fleetFilter === 'FLOOD') return v.floodCapable;
    if (fleetFilter === 'AVAILABLE') return v.status === 'AVAILABLE';
    if (fleetFilter === 'DISPATCHED') return v.status === 'DISPATCHED';
    return true;
  });

  return (
    <div className="space-y-5">
      {/* Active & Proposed Deliveries */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Navigation className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">
              Delivery Assignments & OSRM Road Validation ({deliveries.length})
            </h2>
          </div>

          {approvableCount > 0 && onApproveAllDeliveries && (
            <button
              type="button"
              onClick={onApproveAllDeliveries}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Approve & Dispatch Eligible ({approvableCount})
            </button>
          )}
        </div>

        {deliveries.length === 0 ? (
          <div className="mt-3 rounded-lg border border-dashed border-slate-800 bg-[#070c16] p-6 text-center text-xs text-slate-400">
            No delivery assignments yet. Activate the Flood Emergency simulation or run the
            Emergency Coordinator to calculate OSRM road routes and stage assignments.
          </div>
        ) : (
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            {deliveries.map((del) => {
              const isBlocked = del.status === 'BLOCKED_NO_SAFE_ROUTE';
              const isUnavailable = del.status === 'ROUTE_UNAVAILABLE' || !del.hasRoadGeometry;

              return (
                <article
                  key={del.id}
                  className={`rounded-xl border p-3.5 ${
                    isBlocked
                      ? 'border-red-500/40 bg-red-950/15'
                      : 'border-slate-800 bg-[#070c16]'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-cyan-300">{del.id}</span>
                        {del.isSimulated && (
                          <span className="rounded border border-red-500/40 bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-300">
                            SIMULATED
                          </span>
                        )}
                        {del.floodCapable && (
                          <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                            FLOOD-CAPABLE
                          </span>
                        )}
                        <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                          {del.routeProvider}
                        </span>
                      </div>
                      <h3 className="mt-1 text-sm font-semibold text-white">
                        {del.vehicleCallsign} ({del.supplierName} → {del.reliefCentreName})
                      </h3>
                    </div>

                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                        STATUS_BADGE[del.status] || STATUS_BADGE.DISPATCHED
                      }`}
                    >
                      {del.status.replace(/_/g, ' ')}
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-slate-400">
                    <span>Vehicle: {del.vehicleId}</span>
                    <span>Load: {del.totalUnits} units</span>
                    <span>
                      {del.distanceKm !== null
                        ? `Road: ${del.distanceKm} km (~${del.etaMinutes} min, ${del.coordinateCount} pts)`
                        : `Route unavailable (Est. direct: ${del.estimatedStraightLineKm} km)`}
                    </span>
                    <span>GPS: {del.trackingMode || 'SIMULATED_GPS'}</span>
                  </div>

                  {/* Cargo Tags */}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {Object.entries(del.items || {}).map(([cat, qty]) => (
                      <span
                        key={cat}
                        className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-300"
                      >
                        {cat}: {qty}
                      </span>
                    ))}
                  </div>

                  {/* Hazard Classification & Route Verification Notice */}
                  <div
                    className={`mt-2.5 flex items-start gap-2 rounded-lg border p-2 text-[11px] ${
                      isBlocked
                        ? 'border-red-500/40 bg-red-500/10 text-red-200'
                        : isUnavailable
                          ? 'border-slate-700 bg-slate-900/70 text-slate-300'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                    }`}
                  >
                    <AlertTriangle
                      className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                        isBlocked ? 'text-red-400' : 'text-amber-400'
                      }`}
                    />
                    <div>
                      <div className="font-mono text-[10px] font-semibold">
                        {del.routeVerification} · {del.hazardClassification}
                        {del.rejectedRoutesCount > 0
                          ? ` · ${del.rejectedRoutesCount} OSRM hazard path(s) blocked`
                          : ''}
                      </div>
                      <span>{del.safetyNotice}</span>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="mt-3">
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>Transit Progress</span>
                      <span className="font-mono text-slate-200">{del.progressPct}%</span>
                    </div>
                    <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={`h-full rounded-full transition-all ${
                          del.status === 'DELIVERED'
                            ? 'bg-emerald-500'
                            : isBlocked
                              ? 'bg-red-500'
                              : del.status === 'PENDING_APPROVAL'
                                ? 'bg-amber-400'
                                : 'bg-cyan-400'
                        }`}
                        style={{ width: `${del.progressPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                    {onRetryRoute && del.status !== 'DELIVERED' && (
                      <button
                        type="button"
                        onClick={() => onRetryRoute(del.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs text-slate-200 hover:border-cyan-500/50"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Retry Route
                      </button>
                    )}

                    {onSelectMapEntity && del.hasRoadGeometry && (
                      <button
                        type="button"
                        onClick={() => onSelectMapEntity({ type: 'delivery', data: del })}
                        className="rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs text-slate-200 hover:border-cyan-500/50"
                      >
                        Inspect on Map
                      </button>
                    )}

                    {(del.status === 'PENDING_APPROVAL' || isBlocked || isUnavailable) &&
                      onRejectDelivery && (
                        <button
                          type="button"
                          onClick={() => onRejectDelivery(del.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/15 px-2.5 py-1 text-xs font-semibold text-red-200 hover:bg-red-500/25"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          {isBlocked || isUnavailable ? 'Cancel Hold' : 'Reject'}
                        </button>
                      )}

                    {del.status === 'PENDING_APPROVAL' &&
                    del.canApproveDispatch &&
                    onApproveDelivery ? (
                      <button
                        type="button"
                        onClick={() => onApproveDelivery(del.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve & Dispatch
                      </button>
                    ) : del.status === 'DISPATCHED' ||
                      del.status === 'EN_ROUTE' ||
                      del.status === 'AT_CHECKPOINT' ? (
                      <button
                        type="button"
                        onClick={() => onAdvanceDelivery(del.id)}
                        className="rounded-lg bg-cyan-500/20 px-3 py-1 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30"
                      >
                        Advance Status
                      </button>
                    ) : del.status === 'DELIVERED' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Completed
                      </span>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Fleet Registry */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Truck className="h-4 w-4 text-yellow-400" />
            <h2 className="text-sm font-semibold text-white">Emergency Fleet Roster</h2>
          </div>

          <div className="flex flex-wrap gap-1">
            {[
              { id: 'ALL', label: 'All' },
              { id: 'AVAILABLE', label: 'Available' },
              { id: 'DISPATCHED', label: 'Dispatched' },
              { id: 'FLOOD', label: 'Flood-Capable' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFleetFilter(tab.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  fleetFilter === tab.id
                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                    : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {filteredVehicles.map((veh) => (
            <article
              key={veh.id}
              className="flex flex-col justify-between rounded-xl border border-slate-800 bg-[#070c16] p-3.5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-white">{veh.callsign}</span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      veh.status === 'AVAILABLE'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : veh.status === 'DISPATCHED'
                          ? 'border-yellow-500/40 bg-yellow-500/15 text-yellow-300'
                          : veh.status === 'RESERVED_PENDING_APPROVAL'
                            ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                            : 'border-slate-600 bg-slate-800 text-slate-400'
                    }`}
                  >
                    {veh.status.replace(/_/g, ' ')}
                  </span>
                </div>

                <p className="mt-1 text-xs text-slate-400">{veh.typeLabel}</p>

                <div className="mt-2.5 space-y-1 font-mono text-[11px] text-slate-300">
                  <div>Capacity: {veh.capacityUnits} units</div>
                  <div>Tracking: {veh.trackingMode || 'SIMULATED_GPS'}</div>
                  <div className="flex items-center gap-1">
                    <ShieldCheck
                      className={`h-3.5 w-3.5 ${
                        veh.floodCapable ? 'text-sky-400' : 'text-slate-600'
                      }`}
                    />
                    <span>{veh.floodCapable ? 'Flood-Capable' : 'Standard Road Only'}</span>
                  </div>
                  {veh.assignedDeliveryId && (
                    <div className="text-yellow-300">Mission: {veh.assignedDeliveryId}</div>
                  )}
                </div>
              </div>

              {(veh.status === 'AVAILABLE' || veh.status === 'MAINTENANCE') && (
                <button
                  type="button"
                  onClick={() => onToggleVehicleMaintenance(veh.id)}
                  className="mt-3 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs text-slate-300 hover:border-slate-500 hover:text-white"
                >
                  <Wrench className="h-3 w-3" />
                  {veh.status === 'MAINTENANCE' ? 'Return to Service' : 'Set Maintenance'}
                </button>
              )}
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
