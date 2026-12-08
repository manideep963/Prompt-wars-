import React, { useState } from 'react';
import { ClipboardList, Package, Truck } from 'lucide-react';
import SupplyManager from './SupplyManager.jsx';
import RequestsManager from './RequestsManager.jsx';

export default function ResourcesSection({
  suppliers,
  vehicles,
  requests,
  reliefCentres,
  onRestockSupplier,
  onToggleVehicleMaintenance,
  onAddRequest,
  onRunCoordinator,
  orchestrating,
}) {
  const [subTab, setSubTab] = useState('supplies');
  const [vehicleFilter, setVehicleFilter] = useState('ALL');
  const [requestFilter, setRequestFilter] = useState('ALL');

  const filteredVehicles = vehicles.filter((v) => {
    if (vehicleFilter === 'AVAILABLE') return v.status === 'AVAILABLE';
    if (vehicleFilter === 'IN_TRANSIT') return v.status === 'IN_TRANSIT' || v.status === 'DISPATCHED';
    if (vehicleFilter === 'WATER') return v.transportMode === 'WATER';
    if (vehicleFilter === 'AIR') return v.transportMode === 'AIR';
    if (vehicleFilter === 'FLOOD') return v.floodCapable;
    return true;
  });

  const filteredRequests = requests.filter((r) => {
    if (requestFilter === 'OPEN') return r.status === 'PENDING' || r.status === 'PARTIAL';
    if (requestFilter === 'ALLOCATED') return r.status === 'ALLOCATED';
    return true;
  });

  return (
    <div className="space-y-4">
      {/* 3 Simple Categories Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800/90 bg-[#0b1220] px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-white">Resources Management</h2>
          <p className="text-xs text-slate-400">
            Manage supplier stock, vehicle availability, and shelter relief requests.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Resource categories">
          {[
            { id: 'supplies', label: `Supplies (${suppliers.length} hubs)`, icon: Package },
            { id: 'vehicles', label: `Vehicles (${vehicles.length})`, icon: Truck },
            { id: 'requests', label: `Relief Requests (${requests.length})`, icon: ClipboardList },
          ].map((tab, idx, allTabs) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`res-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`res-panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setSubTab(tab.id)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight') {
                    const next = allTabs[(idx + 1) % allTabs.length];
                    setSubTab(next.id);
                    document.getElementById(`res-tab-${next.id}`)?.focus();
                  } else if (e.key === 'ArrowLeft') {
                    const prev = allTabs[(idx - 1 + allTabs.length) % allTabs.length];
                    setSubTab(prev.id);
                    document.getElementById(`res-tab-${prev.id}`)?.focus();
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-200'
                    : 'border border-slate-800 bg-slate-900 text-slate-300 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {subTab === 'supplies' && (
        <div id="res-panel-supplies" role="tabpanel" aria-labelledby="res-tab-supplies">
          <SupplyManager suppliers={suppliers} onRestockSupplier={onRestockSupplier} />
        </div>
      )}

      {subTab === 'vehicles' && (
        <section
          id="res-panel-vehicles"
          role="tabpanel"
          aria-labelledby="res-tab-vehicles"
          className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Fleet Vehicles</h3>
              <p className="text-xs text-slate-400">
                Vehicle coordinates currently use simulated GPS tracking.
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              {['ALL', 'AVAILABLE', 'IN_TRANSIT', 'FLOOD', 'WATER', 'AIR'].map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setVehicleFilter(f)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                    vehicleFilter === f
                      ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-200'
                      : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  {f === 'FLOOD' ? 'Flood-Capable' : f.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Vehicle ID</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Mode</th>
                  <th className="py-2 pr-3">Capacity</th>
                  <th className="py-2 pr-3">Flood Ready</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Assigned Delivery</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredVehicles.map((veh) => (
                  <tr key={veh.id} className="hover:bg-slate-900/40">
                    <td className="py-2.5 pr-3 font-mono font-semibold text-white">
                      {veh.id} · {veh.callsign}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-300">{veh.transportCategory || veh.typeLabel}</td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-cyan-300">
                      {veh.transportMode || 'ROAD'}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-300">
                      {veh.capacityUnits} units
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          veh.floodCapable
                            ? 'bg-sky-500/15 text-sky-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {veh.floodCapable ? 'YES' : 'NO'}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-200">
                      {veh.status.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-cyan-300">
                      {veh.assignedDeliveryId || '—'}
                    </td>
                    <td className="py-2.5 text-right">
                      {(veh.status === 'AVAILABLE' || veh.status === 'MAINTENANCE') && (
                        <button
                          type="button"
                          onClick={() => onToggleVehicleMaintenance(veh.id)}
                          className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:border-slate-500"
                        >
                          {veh.status === 'MAINTENANCE' ? 'Return to Service' : 'Maintenance'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {subTab === 'requests' && (
        <div
          id="res-panel-requests"
          role="tabpanel"
          aria-labelledby="res-tab-requests"
          className="space-y-3"
        >
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {['ALL', 'OPEN', 'ALLOCATED'].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setRequestFilter(f)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                  requestFilter === f
                    ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-200'
                    : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
          <RequestsManager
            requests={filteredRequests}
            reliefCentres={reliefCentres}
            onAddRequest={onAddRequest}
            onRunOrchestrator={onRunCoordinator}
            orchestrating={orchestrating}
          />
        </div>
      )}
    </div>
  );
}
