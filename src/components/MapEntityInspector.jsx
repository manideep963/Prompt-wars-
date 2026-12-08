import React from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  MapPin,
  Navigation,
  Package,
  RefreshCw,
  ShieldAlert,
  Truck,
  X,
} from 'lucide-react';
import { isActiveTransitStatus } from '../agents/transitWorkflow.js';

export default function MapEntityInspector({
  selectedEntity,
  riskStyles,
  onClose,
  onRetryRoute,
  onApproveDelivery,
  onAdvanceDelivery,
}) {
  if (!selectedEntity) return null;

  const { type, data } = selectedEntity;

  return (
    <div
      role="region"
      aria-label={`Selected ${type} details`}
      className="absolute bottom-3 right-3 z-20 w-80 max-w-[calc(100%-1.5rem)] rounded-xl border border-slate-700/90 bg-slate-950/95 p-3.5 shadow-2xl backdrop-blur"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          {type === 'supplier' && <Package className="h-4 w-4 text-emerald-400" aria-hidden="true" />}
          {type === 'centre' && <MapPin className="h-4 w-4 text-sky-400" aria-hidden="true" />}
          {type === 'vehicle' && <Truck className="h-4 w-4 text-yellow-400" aria-hidden="true" />}
          {type === 'zone' && <ShieldAlert className="h-4 w-4 text-red-400" aria-hidden="true" />}
          {type === 'delivery' && <Navigation className="h-4 w-4 text-cyan-400" aria-hidden="true" />}
          {type === 'facility' && <Building2 className="h-4 w-4 text-purple-400" aria-hidden="true" />}
          <span className="text-xs font-bold uppercase tracking-wider text-slate-200">
            {type} · {data.id}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close map inspector"
          className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {type === 'zone' && (
        <div className="mt-2 space-y-1.5 text-xs text-slate-300">
          <p className="font-semibold text-white">{data.name}</p>
          <div className="flex items-center gap-2">
            <span
              className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                riskStyles[data.riskLevel]?.badge || ''
              }`}
            >
              {data.riskLevel}
            </span>
            {data.isSimulated && (
              <span className="rounded border border-red-500/40 bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-300">
                SIMULATED
              </span>
            )}
          </div>
          <p className="font-mono text-slate-300">
            Water level: {data.waterLevelCm} cm · Pop affected:{' '}
            {(data.populationAffected || 0).toLocaleString()}
          </p>
          <p className="text-slate-300">{data.notes}</p>
        </div>
      )}

      {type === 'supplier' && (
        <div className="mt-2 space-y-1.5 text-xs text-slate-300">
          <p className="font-semibold text-white">{data.name}</p>
          <p className="font-mono text-slate-300">
            Status: {data.status} · Elev: {data.elevationM}m
          </p>
          <div className="grid grid-cols-3 gap-1 pt-1 font-mono text-[11px]">
            {Object.entries(data.inventory || {}).map(([k, v]) => (
              <div key={k} className="rounded bg-slate-900 px-1.5 py-1">
                <span className="text-slate-400">{k}: </span>
                <span className="text-emerald-300">{String(v)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {type === 'centre' && (
        <div className="mt-2 space-y-1.5 text-xs text-slate-300">
          <p className="font-semibold text-white">{data.name}</p>
          <p className="font-mono text-slate-300">
            Zone: {data.zoneId} · Status: {data.status}
          </p>
          <p className="font-mono text-sky-300">
            Occupancy: {data.occupancy} / {data.capacity}
          </p>
        </div>
      )}

      {type === 'facility' && (
        <div className="mt-2 space-y-1.5 text-xs text-slate-300">
          <p className="font-semibold text-white">{data.name}</p>
          <p className="font-mono text-purple-300 uppercase">
            {data.category} · {data.source}
          </p>
          {data.address && <p className="text-slate-300">{data.address}</p>}
          <p className="font-mono text-[10px] text-slate-400">
            Retrieved: {new Date(data.retrievedAt).toLocaleString()}
          </p>
        </div>
      )}

      {type === 'vehicle' && (
        <div className="mt-2 space-y-1.5 text-xs text-slate-300">
          <p className="font-semibold text-white">{data.callsign}</p>
          <p className="font-mono text-slate-300">
            {data.transportCategory || data.typeLabel} · Cap: {data.capacityUnits} units
          </p>
          <p className="font-mono text-slate-300">
            Tracking: {data.trackingMode || 'SIMULATED_GPS'} ·{' '}
            {data.lat.toFixed(4)}, {data.lng.toFixed(4)}
          </p>
          <p className="font-mono text-slate-300">
            Flood-Capable: {data.floodCapable ? 'YES' : 'NO'} ·{' '}
            {data.status.replace(/_/g, ' ')}
          </p>
          {data.activeDelivery && (
            <p className="text-yellow-300">
              Assigned: {data.activeDelivery.id} → {data.activeDelivery.reliefCentreId} (
              {data.activeDelivery.progressPct}%)
            </p>
          )}
        </div>
      )}

      {type === 'delivery' && (
        <div className="mt-2 space-y-2 text-xs text-slate-300">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold text-white">
              {data.vehicleCallsign} → {data.reliefCentreName}
            </p>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
              {data.transportModeLabel || 'Road'}
            </span>
          </div>
          <p className="font-mono text-[11px] text-slate-300">
            {data.transportMode === 'WATER'
              ? 'Water Corridor: '
              : data.transportMode === 'AIR'
                ? 'Air Vector: '
                : 'Route Dist: '}
            {data.distanceKm !== null
              ? `${data.distanceKm} km (~${data.etaMinutes}m)`
              : `Unavailable (Est. direct: ${data.estimatedStraightLineKm} km)`}{' '}
            · {data.coordinateCount || 0} pts
          </p>
          <p className="font-mono text-[11px] text-cyan-300">
            {data.routeProvider} · {data.routeVerification}
          </p>
          {data.isSimulatedRoute && (
            <p className="font-mono text-[10px] text-purple-300">
              SIMULATED MULTI-MODAL CORRIDOR (APPROVAL REQUIRED)
            </p>
          )}
          <div className="flex items-start gap-1.5 rounded border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
            <span>{data.safetyNotice}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {onRetryRoute && data.status !== 'DELIVERED' && (
              <button
                type="button"
                onClick={() => onRetryRoute(data.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:border-cyan-500"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Retry Route
              </button>
            )}
            {data.status === 'PENDING_APPROVAL' && data.canApproveDispatch && onApproveDelivery && (
              <button
                type="button"
                onClick={() => onApproveDelivery(data.id)}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Approve &amp; Dispatch
              </button>
            )}
            {isActiveTransitStatus(data.status) && onAdvanceDelivery && (
              <button
                type="button"
                onClick={() => onAdvanceDelivery(data.id)}
                className="flex-1 rounded-lg bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30"
              >
                Advance Transit
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
