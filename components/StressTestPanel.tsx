'use client';

import type { StressTestItem } from '@/lib/engine/types';

interface StressTestPanelProps {
  results: StressTestItem[] | null;
  onRun: () => void;
  onClear: () => void;
}

const STATUS_STYLE: Record<
  StressTestItem['status'],
  { label: string; badge: string; icon: string }
> = {
  cannot_cover: {
    label: 'Critical',
    badge: 'bg-red-50 text-[#DC2626] border-red-200',
    icon: '✕',
  },
  needs_move: {
    label: 'Move',
    badge: 'bg-amber-50 text-[#B45309] border-amber-200',
    icon: '⇄',
  },
  covered: {
    label: 'Covered',
    badge: 'bg-indigo-50 text-[#4F46E5] border-indigo-200',
    icon: '✓',
  },
  no_impact: {
    label: 'No impact',
    badge: 'bg-slate-100 text-slate-600 border-slate-200',
    icon: '–',
  },
};

export function StressTestPanel({ results, onRun, onClear }: StressTestPanelProps) {
  const critical = results?.filter((r) => r.status === 'cannot_cover') ?? [];

  return (
    <section
      aria-label="Single-failure stress test"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A]">Stress test (what-if)</h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Tests removing each teacher or room all day on a copy. Changes nothing.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {results && (
            <button
              type="button"
              onClick={onClear}
              className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Hide
            </button>
          )}
          <button
            type="button"
            onClick={onRun}
            className="min-h-[44px] rounded-lg border border-[#4F46E5] bg-indigo-50 px-4 text-xs font-semibold text-[#4F46E5] transition hover:bg-indigo-100"
          >
            {results ? 'Re-run stress test' : 'Run stress test'}
          </button>
        </div>
      </div>

      {results && (
        <div className="mt-4 space-y-2.5" aria-live="polite">
          {critical.length > 0 ? (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-[#DC2626]">
              Single point{critical.length > 1 ? 's' : ''} of failure:{' '}
              <strong>{critical.map((c) => c.resourceName).join(', ')}</strong> — losing{' '}
              {critical.length > 1 ? 'them' : 'it'} leaves a class uncovered.
            </div>
          ) : (
            <div className="rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-xs font-medium text-[#15803D]">
              ✓ No single additional teacher or room outage leaves a class uncovered.
            </div>
          )}

          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {results.map((item) => {
              const s = STATUS_STYLE[item.status];
              return (
                <li
                  key={item.resourceId}
                  className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                    item.status === 'cannot_cover'
                      ? 'border-red-300 bg-red-50/50'
                      : 'border-slate-200 bg-[#FAFAF9]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[#0F172A]">
                      {item.resourceName}
                      <span className="ml-1.5 font-normal text-slate-500">
                        ({item.resourceType})
                      </span>
                    </div>
                    <div className="mt-0.5 text-slate-600">{item.summary}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${s.badge}`}
                  >
                    <span aria-hidden="true" className="mr-1">
                      {s.icon}
                    </span>
                    {s.label}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
