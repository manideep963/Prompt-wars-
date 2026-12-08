import React, { useState } from 'react';
import { Package, PlusCircle } from 'lucide-react';
import { SUPPLY_CATEGORIES } from '../data/sampleData.js';

export default function SupplyManager({ suppliers, onRestockSupplier }) {
  const [selectedSupplierId, setSelectedSupplierId] = useState(suppliers[0]?.id || '');
  const [category, setCategory] = useState('water');
  const [quantity, setQuantity] = useState('100');
  const [formError, setFormError] = useState('');
  const [feedback, setFeedback] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    setFormError('');
    setFeedback('');

    const parsed = Number(quantity);
    if (!selectedSupplierId) {
      setFormError('Select a supplier hub.');
      return;
    }
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5000) {
      setFormError('Enter a whole restock quantity between 1 and 5,000.');
      return;
    }

    onRestockSupplier(selectedSupplierId, category, parsed);
    const hub = suppliers.find((s) => s.id === selectedSupplierId);
    setFeedback(`Added +${parsed} ${category} units to ${hub?.name || selectedSupplierId}.`);
    setQuantity('100');
  };

  return (
    <div className="space-y-4">
      {/* Restock Inventory Form */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-4">
        <div className="flex items-center gap-2">
          <PlusCircle className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-white">Replenish Supplier Hub Stock</h2>
        </div>

        <form onSubmit={handleSubmit} className="mt-3 grid gap-3 sm:grid-cols-4 items-end">
          <div>
            <label htmlFor="restock-hub" className="block text-xs font-medium text-slate-400">
              Supplier Hub
            </label>
            <select
              id="restock-hub"
              value={selectedSupplierId}
              onChange={(e) => setSelectedSupplierId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
            >
              {suppliers.map((sup) => (
                <option key={sup.id} value={sup.id}>
                  {sup.code} · {sup.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="restock-cat" className="block text-xs font-medium text-slate-400">
              Resource Category
            </label>
            <select
              id="restock-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
            >
              {SUPPLY_CATEGORIES.map((cat) => (
                <option key={cat.key} value={cat.key}>
                  {cat.label} ({cat.unit})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="restock-qty" className="block text-xs font-medium text-slate-300">
              Quantity to Add <span className="text-red-300" aria-hidden="true">*</span>
            </label>
            <input
              id="restock-qty"
              type="number"
              min="1"
              max="5000"
              step="1"
              required
              aria-required="true"
              aria-invalid={Boolean(formError)}
              aria-describedby={formError ? 'restock-form-error' : undefined}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"
            />
          </div>

          <button
            type="submit"
            className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            Add Inventory
          </button>
        </form>

        {formError && (
          <p id="restock-form-error" role="alert" className="mt-2 text-xs text-red-300">
            {formError}
          </p>
        )}
        {feedback && (
          <p role="status" className="mt-2 text-xs text-emerald-300">
            {feedback}
          </p>
        )}
      </section>

      {/* Supplier Cards */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {suppliers.map((sup) => {
          const totalUnits = Object.values(sup.inventory).reduce((s, n) => s + n, 0);
          return (
            <article
              key={sup.id}
              className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Package className="h-4 w-4 text-emerald-400" />
                  <div>
                    <h3 className="text-sm font-semibold text-white">{sup.name}</h3>
                    <p className="font-mono text-[11px] text-slate-400">
                      {sup.id} · {sup.code} · Elev {sup.elevationM}m
                    </p>
                  </div>
                </div>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    sup.status === 'LOW_STOCK'
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                      : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  }`}
                >
                  {sup.status}
                </span>
              </div>

              <div className="mt-3 space-y-2">
                {SUPPLY_CATEGORIES.map((cat) => {
                  const val = sup.inventory[cat.key] || 0;
                  const pct = Math.min(100, Math.round((val / 500) * 100));
                  return (
                    <div key={cat.key} className="text-xs">
                      <div className="flex justify-between text-slate-300">
                        <span>{cat.label}</span>
                        <span className="font-mono tabular-nums text-slate-100">
                          {val} {cat.unit}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full rounded-full ${
                            val < 40 ? 'bg-amber-400' : 'bg-emerald-500'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-3 border-t border-slate-800 pt-2 text-right font-mono text-xs text-slate-400">
                Total Stock: <span className="text-white font-semibold">{totalUnits}</span> units
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
