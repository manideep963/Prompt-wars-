import React, { useState } from 'react';
import { ChevronDown, ChevronUp, ListTree } from 'lucide-react';

/**
 * WCAG 2.2 AA Accessible textual alternative to the WebGL MapLibre canvas.
 * Enables keyboard and screen-reader users to inspect every zone, relief centre,
 * supplier hub, and delivery route without relying on visual map clicks.
 */
export default function MapTextSummary({
  zones = [],
  reliefCentres = [],
  suppliers = [],
  deliveries = [],
  onSelectEntity,
}) {
  const [expanded, setExpanded] = useState(false);

  const elevatedZones = zones.filter((z) => z.riskLevel !== 'NORMAL');

  return (
    <div className="border-t border-slate-800/80 bg-[#080d18]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-controls="map-accessible-summary-panel"
        className="flex w-full items-center justify-between px-4 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-900/60 hover:text-white"
      >
        <span className="flex items-center gap-2">
          <ListTree className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
          <span>
            Accessible Map Text Summary ({elevatedZones.length} active flood zone(s) ·{' '}
            {reliefCentres.length} shelter(s) · {deliveries.length} route(s))
          </span>
        </span>
        <span className="inline-flex items-center gap-1 text-cyan-300">
          {expanded ? 'Hide list' : 'View accessible table'}
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </span>
      </button>

      {expanded && (
        <div
          id="map-accessible-summary-panel"
          className="grid gap-3 border-t border-slate-800/70 p-3.5 text-xs md:grid-cols-3"
        >
          <div>
            <h3 className="font-semibold text-slate-200">Hazard &amp; Flood Zones ({zones.length})</h3>
            <ul className="mt-1.5 space-y-1">
              {zones.map((z) => (
                <li key={z.id}>
                  <button
                    type="button"
                    onClick={() => onSelectEntity({ type: 'zone', data: z })}
                    className="w-full rounded border border-slate-800 bg-[#070c16] px-2 py-1 text-left text-[11px] text-slate-300 hover:border-cyan-500/50"
                  >
                    <span className="font-mono font-semibold text-white">{z.id}</span> · {z.riskLevel}{' '}
                    ({z.waterLevelCm} cm)
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="font-semibold text-slate-200">
              Relief Centres ({reliefCentres.length}) &amp; Hubs ({suppliers.length})
            </h3>
            <ul className="mt-1.5 space-y-1 max-h-40 overflow-y-auto pr-1">
              {reliefCentres.map((rc) => (
                <li key={rc.id}>
                  <button
                    type="button"
                    onClick={() => onSelectEntity({ type: 'centre', data: rc })}
                    className="w-full rounded border border-slate-800 bg-[#070c16] px-2 py-1 text-left text-[11px] text-slate-300 hover:border-cyan-500/50"
                  >
                    <span className="font-mono font-semibold text-sky-300">{rc.id}</span> · {rc.name} (
                    {rc.occupancy}/{rc.capacity})
                  </button>
                </li>
              ))}
              {suppliers.map((sup) => (
                <li key={sup.id}>
                  <button
                    type="button"
                    onClick={() => onSelectEntity({ type: 'supplier', data: sup })}
                    className="w-full rounded border border-slate-800 bg-[#070c16] px-2 py-1 text-left text-[11px] text-slate-300 hover:border-cyan-500/50"
                  >
                    <span className="font-mono font-semibold text-emerald-300">{sup.code}</span> ·{' '}
                    {sup.name} ({sup.status})
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="font-semibold text-slate-200">Delivery Routes ({deliveries.length})</h3>
            {deliveries.length === 0 ? (
              <p className="mt-1.5 text-[11px] text-slate-400">
                No routes staged yet. Run Coordination or Auto Transit to compute routes.
              </p>
            ) : (
              <ul className="mt-1.5 space-y-1 max-h-40 overflow-y-auto pr-1">
                {deliveries.map((del) => (
                  <li key={del.id}>
                    <button
                      type="button"
                      onClick={() => onSelectEntity({ type: 'delivery', data: del })}
                      className="w-full rounded border border-slate-800 bg-[#070c16] px-2 py-1 text-left text-[11px] text-slate-300 hover:border-cyan-500/50"
                    >
                      <span className="font-mono font-semibold text-cyan-300">
                        {del.vehicleCallsign} → {del.reliefCentreId}
                      </span>{' '}
                      · {del.transportModeLabel || 'Road'} ·{' '}
                      {del.distanceKm !== null ? `${del.distanceKm} km` : 'No route'} · {del.status}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
