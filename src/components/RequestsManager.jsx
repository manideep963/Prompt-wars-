import React, { useState } from 'react';
import { ClipboardList, Play, Plus } from 'lucide-react';
import { SUPPLY_CATEGORIES } from '../data/sampleData.js';

const PRIORITY_BADGE = {
  CRITICAL: 'border-red-500/40 bg-red-500/15 text-red-300',
  HIGH: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  MEDIUM: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  LOW: 'border-slate-600 bg-slate-800 text-slate-300',
};

const STATUS_BADGE = {
  PENDING: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  PARTIAL: 'border-yellow-500/40 bg-yellow-500/15 text-yellow-300',
  ALLOCATED: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  UNFULFILLED: 'border-red-500/40 bg-red-500/15 text-red-300',
};

export default function RequestsManager({
  requests,
  reliefCentres,
  onAddRequest,
  onRunOrchestrator,
  orchestrating,
}) {
  const [reliefCentreId, setReliefCentreId] = useState(reliefCentres[0]?.id || '');
  const [priority, setPriority] = useState('HIGH');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState({
    water: '80',
    medical: '20',
    food: '60',
    shelter: '25',
    power: '8',
  });
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const handleQtyChange = (key, val) => {
    setItems((prev) => ({ ...prev, [key]: val }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (!reliefCentreId) {
      setError('Please select a target relief centre.');
      return;
    }

    const parsedItems = {};
    let total = 0;
    for (const cat of SUPPLY_CATEGORIES) {
      const raw = String(items[cat.key] ?? '0').trim();
      const num = Number(raw);
      if (!Number.isInteger(num) || num < 0 || num > 2000) {
        setError(`${cat.label} must be a whole number between 0 and 2,000.`);
        return;
      }
      if (num > 0) {
        parsedItems[cat.key] = num;
        total += num;
      }
    }

    if (total === 0) {
      setError('At least one supply item quantity must be greater than 0.');
      return;
    }

    const trimmedNotes = notes.trim().slice(0, 220);
    onAddRequest({
      reliefCentreId,
      priority,
      items: parsedItems,
      notes: trimmedNotes || 'Field commander manual relief request.',
    });

    setNotes('');
    setSuccessMsg('Relief request logged. Run Orchestrator to allocate & dispatch.');
  };

  const centreMap = new Map(reliefCentres.map((c) => [c.id, c]));

  return (
    <div className="space-y-4">
      {/* Create Request Form */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Plus className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">Log New Relief Request</h2>
          </div>

          <button
            type="button"
            onClick={onRunOrchestrator}
            disabled={orchestrating}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {orchestrating ? 'Dispatching...' : 'Allocate & Dispatch Open Requests'}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="req-centre" className="block text-xs font-medium text-slate-400">
                Target Relief Centre
              </label>
              <select
                id="req-centre"
                value={reliefCentreId}
                onChange={(e) => setReliefCentreId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              >
                {reliefCentres.map((rc) => (
                  <option key={rc.id} value={rc.id}>
                    {rc.id} · {rc.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="req-priority" className="block text-xs font-medium text-slate-400">
                Priority Level
              </label>
              <select
                id="req-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              >
                <option value="CRITICAL">CRITICAL</option>
                <option value="HIGH">HIGH</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="LOW">LOW</option>
              </select>
            </div>

            <div>
              <label htmlFor="req-notes" className="block text-xs font-medium text-slate-400">
                Operational Notes
              </label>
              <input
                id="req-notes"
                type="text"
                maxLength={220}
                placeholder="e.g., Ward 4 shelter water shortage"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                aria-describedby={error ? 'request-form-error' : undefined}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            {SUPPLY_CATEGORIES.map((cat) => (
              <div key={cat.key}>
                <label
                  htmlFor={`req-item-${cat.key}`}
                  className="block text-[11px] font-medium text-slate-300"
                >
                  {cat.label} ({cat.unit})
                </label>
                <input
                  id={`req-item-${cat.key}`}
                  type="number"
                  min="0"
                  max="2000"
                  step="1"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'request-form-error' : undefined}
                  value={items[cat.key]}
                  onChange={(e) => handleQtyChange(cat.key, e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              {error && (
                <p id="request-form-error" role="alert" className="text-xs text-red-300">
                  {error}
                </p>
              )}
              {successMsg && (
                <p role="status" className="text-xs text-emerald-300">
                  {successMsg}
                </p>
              )}
            </div>
            <button
              type="submit"
              className="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
            >
              Submit Relief Request
            </button>
          </div>
        </form>
      </section>

      {/* Requests List */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-4">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">
            Relief Requests Queue ({requests.length})
          </h2>
        </div>

        <div className="mt-3 space-y-2.5">
          {requests.map((req) => {
            const centre = centreMap.get(req.reliefCentreId);
            const totalUnits = Object.values(req.items || {}).reduce((s, n) => s + n, 0);
            return (
              <article
                key={req.id}
                className="rounded-xl border border-slate-800 bg-[#070c16] p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-white">{req.id}</span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        PRIORITY_BADGE[req.priority] || PRIORITY_BADGE.MEDIUM
                      }`}
                    >
                      {req.priority}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        STATUS_BADGE[req.status] || STATUS_BADGE.PENDING
                      }`}
                    >
                      {req.status}
                    </span>
                    {req.isSimulated && (
                      <span className="rounded border border-red-500/40 bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-300">
                        SIMULATED FLOOD
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-xs text-slate-400">
                    Total Requested: <strong className="text-slate-100">{totalUnits}</strong> units
                  </span>
                </div>

                <p className="mt-1.5 text-sm font-medium text-slate-200">
                  {centre?.name || req.reliefCentreId}
                </p>
                <p className="mt-0.5 text-xs text-slate-400">{req.notes}</p>

                <div className="mt-2 flex flex-wrap gap-1.5">
                  {Object.entries(req.items || {}).map(([cat, qty]) => (
                    <span
                      key={cat}
                      className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-300"
                    >
                      {cat}: {qty}
                    </span>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
