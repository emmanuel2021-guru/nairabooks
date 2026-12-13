"use client";

import React from "react";
import { Plus, Trash2 } from "lucide-react";

import { formatNaira } from "@/components/admin/party-rules";
import {
  newJobPhase,
  phasesBudgetTotal,
  readJobPhases,
  writeJobPhases,
  type JobActuals,
  type JobPhase,
} from "@/components/admin/job-rules";

const INPUT =
  "min-h-[40px] w-full rounded-lg border border-borderInteractive bg-surface px-2.5 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20";

/** Phases of a job: name, budgeted cost, percent complete, and the actual cost posted to each. */
export function JobPhasesEditor({
  id,
  details,
  actuals,
  onChange,
}: {
  readonly id: string;
  readonly details: Readonly<Record<string, string>>;
  readonly actuals?: JobActuals | null;
  readonly onChange: (json: string) => void;
}) {
  const phases = readJobPhases(details);
  const set = (next: readonly JobPhase[]) => onChange(writeJobPhases(next));
  const update = (i: number, patch: Partial<JobPhase>) =>
    set(phases.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  // A phase with tagged transactions keeps its history: it can't be removed.
  const used = (p: JobPhase) => (actuals?.byPhase[p.id]?.cost ?? 0) !== 0 || (actuals?.byPhase[p.id]?.revenue ?? 0) !== 0;

  return (
    <div id={id} className="mt-1.5 space-y-2 rounded-xl border border-borderInteractive bg-surfaceAlt p-3">
      {phases.length === 0 && (
        <p className="text-xs text-mutedInk">No phases yet. Add one for each stage of the job.</p>
      )}
      {phases.map((p, i) => {
        const actual = actuals?.byPhase[p.id]?.cost ?? 0;
        return (
          <div key={p.id} className="grid grid-cols-12 items-end gap-2" data-testid="job-phase-row">
            <label className="col-span-12 sm:col-span-4 text-xs font-semibold text-ink">
              Phase {i + 1} name
              <input
                aria-label={`Phase ${i + 1} name`}
                value={p.name}
                onChange={(e) => update(i, { name: e.target.value })}
                placeholder="e.g. Foundations"
                className={`mt-1 ${INPUT}`}
              />
            </label>
            <label className="col-span-5 sm:col-span-3 text-xs font-semibold text-ink">
              Budgeted cost (₦)
              <input
                aria-label={`Phase ${i + 1} budgeted cost`}
                type="number"
                min={0}
                value={p.budgetCost}
                onChange={(e) => update(i, { budgetCost: e.target.value })}
                className={`mt-1 tabular-nums ${INPUT}`}
              />
            </label>
            <label className="col-span-3 sm:col-span-2 text-xs font-semibold text-ink">
              % done
              <input
                aria-label={`Phase ${i + 1} percent complete`}
                type="number"
                min={0}
                max={100}
                value={p.percentComplete}
                onChange={(e) => update(i, { percentComplete: e.target.value })}
                className={`mt-1 tabular-nums ${INPUT}`}
              />
            </label>
            <div className="col-span-3 sm:col-span-2 text-xs text-mutedInk">
              <span className="block font-semibold text-ink">Actual cost</span>
              <span className="tabular-nums">{formatNaira(actual)}</span>
            </div>
            <button
              type="button"
              onClick={() => set(phases.filter((_, j) => j !== i))}
              disabled={used(p)}
              title={used(p) ? "Transactions are tagged to this phase" : "Remove phase"}
              aria-label={`Remove phase ${i + 1}`}
              className="col-span-1 inline-flex min-h-[40px] items-center justify-center rounded-lg text-mutedInk hover:bg-surface disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => set([...phases, newJobPhase(phases)])}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3 text-xs font-semibold text-ink hover:bg-surfaceSubtle"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add phase
        </button>
        <p className="text-xs text-mutedInk">
          Phase budgets total{" "}
          <span className="tabular-nums font-semibold text-ink" data-testid="job-phase-total">
            {formatNaira(phasesBudgetTotal(phases))}
          </span>
        </p>
      </div>
    </div>
  );
}
