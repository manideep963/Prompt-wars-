import React from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { getDeliveryDisplayState } from '../utils/deliveryStatus.js';

const MODE_BADGE_CLASS = {
  WATER: 'border-blue-500/40 bg-blue-500/15 text-blue-300',
  AIR: 'border-purple-500/40 bg-purple-500/15 text-purple-300',
  AMPHIBIOUS: 'border-teal-500/40 bg-teal-500/15 text-teal-300',
  ROAD: 'border-slate-700 bg-slate-800/80 text-slate-200',
};

export default function DeliveryCard({
  delivery,
  retryingDeliveryId,
  autoTransitRunning,
  onSelectMapEntity,
  onRetryRoute,
  onApproveDelivery,
  onRejectDelivery,
  onAdvanceDelivery,
}) {
  const {
    isIntervention,
    isBlocked,
    isUnavailable,
    isVerified,
    statusText,
    reasonLine,
  } = getDeliveryDisplayState(delivery);

  const isRetrying = retryingDeliveryId === delivery.id;
  const modeLabel = delivery.transportModeLabel || 'Road';
  const modeBadgeClass = MODE_BADGE_CLASS[delivery.transportMode] || MODE_BADGE_CLASS.ROAD;
  const distancePrefix =
    delivery.transportMode === 'WATER'
      ? 'Water'
      : delivery.transportMode === 'AIR'
        ? 'Flight'
        : 'Road';

  return (
    <article
      className={`rounded-lg border p-3 text-xs ${
        isBlocked ? 'border-red-500/40 bg-red-950/20' : 'border-slate-800 bg-[#070c16]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onSelectMapEntity({ type: 'delivery', data: delivery })}
          aria-label={`Inspect delivery ${delivery.vehicleCallsign} to ${delivery.reliefCentreName} on map`}
          className="text-left font-mono font-semibold text-cyan-300 hover:underline"
        >
          {delivery.vehicleCallsign} → {delivery.reliefCentreId}
        </button>
        <span
          className={`font-mono text-[10px] font-semibold ${
            isBlocked
              ? 'text-red-300'
              : isUnavailable
                ? 'text-slate-300'
                : delivery.status === 'DELIVERED'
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
        {delivery.isSimulatedRoute && (
          <span className="rounded border border-purple-500/30 bg-purple-500/10 px-1.5 py-0.5 font-mono text-purple-300">
            SIMULATED CORRIDOR
          </span>
        )}
        {delivery.recoveryAttempts > 0 && (
          <span className="font-mono text-slate-400">
            Attempts: {delivery.recoveryAttempts}
          </span>
        )}
      </div>

      <p className="mt-1 text-[11px] text-slate-300">
        {delivery.supplierName} → {delivery.reliefCentreName} ({delivery.totalUnits} units
        {delivery.payloadWeightKg ? ` · ${delivery.payloadWeightKg} kg` : ''})
      </p>

      <div className="mt-1 font-mono text-[10px] text-slate-400">
        {delivery.distanceKm !== null
          ? `${distancePrefix}: ${delivery.distanceKm} km (~${delivery.etaMinutes}m · ${delivery.coordinateCount} pts)`
          : `Route unavailable (Est. direct: ${delivery.estimatedStraightLineKm} km)`}
      </div>

      {reasonLine && (
        <p className="mt-1 text-[11px] leading-snug text-slate-300">
          <span className="font-medium text-slate-400">Reason: </span>
          {reasonLine}
        </p>
      )}

      <div
        role="progressbar"
        aria-label={`${delivery.vehicleCallsign} delivery progress`}
        aria-valuenow={delivery.progressPct || 0}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800"
      >
        <div
          className={`h-full rounded-full transition-all ${
            delivery.status === 'DELIVERED'
              ? 'bg-emerald-500'
              : isBlocked
                ? 'bg-red-500'
                : delivery.transportMode === 'WATER'
                  ? 'bg-blue-500'
                  : delivery.transportMode === 'AIR'
                    ? 'bg-purple-500'
                    : delivery.status === 'PENDING_APPROVAL'
                      ? 'bg-amber-400'
                      : 'bg-cyan-400'
          }`}
          style={{ width: `${delivery.progressPct || 0}%` }}
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span
          className={`inline-flex items-center gap-1 ${
            isBlocked
              ? 'text-red-300'
              : isUnavailable
                ? 'text-slate-300'
                : isVerified
                  ? 'text-emerald-300'
                  : 'text-amber-300'
          }`}
          title={delivery.safetyNotice}
        >
          {isVerified ? (
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          )}
          {isIntervention
            ? 'Human intervention required'
            : isBlocked
              ? 'Blocked by prohibited flood zone'
              : isUnavailable
                ? 'Routing service unavailable'
                : delivery.transportMode === 'AIR'
                  ? 'Simulated air corridor ready'
                  : delivery.transportMode === 'WATER'
                    ? 'Simulated water corridor ready'
                    : isVerified
                      ? 'Route verified'
                      : 'Unverified road'}
        </span>

        <div className="flex items-center gap-2">
          {delivery.status !== 'DELIVERED' && (
            <button
              type="button"
              onClick={() => onRetryRoute(delivery.id)}
              disabled={isRetrying || autoTransitRunning}
              aria-label={`Retry route calculation for ${delivery.vehicleCallsign}`}
              className="inline-flex items-center gap-0.5 py-1 text-slate-300 hover:text-cyan-300 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${isRetrying ? 'animate-spin' : ''}`} aria-hidden="true" />
              {isRetrying ? 'Retrying...' : 'Retry'}
            </button>
          )}

          {delivery.status === 'PENDING_APPROVAL' && delivery.canApproveDispatch ? (
            <>
              <button
                type="button"
                onClick={() => onRejectDelivery(delivery.id)}
                aria-label={`Reject delivery ${delivery.id}`}
                className="inline-flex items-center gap-0.5 py-1 text-red-300 hover:text-red-200"
              >
                <XCircle className="h-3 w-3" aria-hidden="true" />
                Reject
              </button>
              <button
                type="button"
                onClick={() => onApproveDelivery(delivery.id)}
                aria-label={`Approve and dispatch ${delivery.id}`}
                className="py-1 font-semibold text-emerald-300 hover:text-emerald-200"
              >
                Approve
              </button>
            </>
          ) : isBlocked || isUnavailable ? (
            <button
              type="button"
              onClick={() => onRejectDelivery(delivery.id)}
              aria-label={`Cancel hold on delivery ${delivery.id}`}
              className="inline-flex items-center gap-0.5 py-1 text-red-300 hover:text-red-200"
            >
              <XCircle className="h-3 w-3" aria-hidden="true" />
              Cancel Hold
            </button>
          ) : delivery.status !== 'DELIVERED' ? (
            <button
              type="button"
              onClick={() => onAdvanceDelivery(delivery.id)}
              aria-label={`Step simulated transit for ${delivery.id}`}
              className="py-1 font-semibold text-cyan-300 hover:text-cyan-200"
            >
              Step Transit
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              Delivered (Simulated)
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
