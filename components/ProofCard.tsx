'use client';

import { useState } from 'react';
import { check, formatPeriodRange } from '@/lib/engine/solve';
import type {
  Assignment,
  DayData,
  Disruption,
  SessionFix,
  SessionState,
} from '@/lib/engine/types';

interface ProofCardProps {
  fix: SessionFix;
  data: DayData;
  disruptions: Disruption[];
  /** Current state of ALL other sessions (used for live override check) */
  othersState: SessionState;
  /** True while reviewing a pending incident before Apply */
  isPending: boolean;
  /** Selected override values when editing pending card */
  overrideValue?: { period: string; teacher: string; room: string };
  /** True when user clicked "Don't move (mark not covered)" */
  isDeclined?: boolean;
  onOverrideChange?: (val: { period: string; teacher: string; room: string } | null) => void;
  onToggleDeclineMove?: (decline: boolean) => void;
}

const EARLIER_BADGE: Record<
  SessionFix['earlierFixStatus'],
  { text: string; className: string } | null
> = {
  none: null,
  still_valid: {
    text: '✓ Earlier fix still valid',
    className: 'bg-green-50 text-[#15803D] border-green-200',
  },
  broken_repaired: {
    text: '↻ Earlier fix broken — repaired',
    className: 'bg-amber-50 text-[#B45309] border-amber-200',
  },
  broken_uncovered: {
    text: '✕ Earlier fix broken — not covered',
    className: 'bg-red-50 text-[#DC2626] border-red-200',
  },
  altered_to_rescue: {
    text: '⇄ Earlier fix adjusted to rescue another class',
    className: 'bg-indigo-50 text-[#4F46E5] border-indigo-200',
  },
};

export function ProofCard({
  fix,
  data,
  disruptions,
  othersState,
  isPending,
  overrideValue,
  isDeclined = false,
  onOverrideChange,
  onToggleDeclineMove,
}: ProofCardProps) {
  const [showAppliedOverride, setShowAppliedOverride] = useState(false);
  const [appliedTest, setAppliedTest] = useState<{
    period: string;
    teacher: string;
    room: string;
  } | null>(null);
  const [showAllRejected, setShowAllRejected] = useState(true);

  const periodById = new Map(data.periods.map((p) => [p.id, p]));
  const teacherById = new Map(data.teachers.map((t) => [t.id, t]));
  const roomById = new Map(data.rooms.map((r) => [r.id, r]));

  const base = fix.base;
  const basePeriod = periodById.get(base.period);
  const baseRange = basePeriod ? formatPeriodRange(basePeriod) : base.period;

  const activeProposal: Assignment = isDeclined
    ? { ...fix.proposed, notCovered: true }
    : overrideValue
      ? {
          sessionId: fix.sessionId,
          period: overrideValue.period,
          teacher: overrideValue.teacher,
          room: overrideValue.room,
          notCovered: false,
        }
      : fix.proposed;

  const propPeriod = periodById.get(activeProposal.period);
  const propRange = propPeriod ? formatPeriodRange(propPeriod) : activeProposal.period;
  const propTeacher = teacherById.get(activeProposal.teacher)?.name ?? activeProposal.teacher;
  const propRoom = roomById.get(activeProposal.room)?.name ?? activeProposal.room;
  const prevTeacher = teacherById.get(fix.previous.teacher)?.name ?? fix.previous.teacher;
  const prevRoom = roomById.get(fix.previous.room)?.name ?? fix.previous.room;

  let headline = '';
  if (activeProposal.notCovered) {
    headline = `${base.class} ${base.subject} ${baseRange}: Not covered`;
  } else if (activeProposal.period !== base.period) {
    headline = `${base.class} ${base.subject}: Move to ${propRange}, ${propRoom} (${propTeacher})`;
  } else if (activeProposal.teacher !== fix.previous.teacher && activeProposal.room !== fix.previous.room) {
    headline = `${base.class} ${base.subject} ${propRange}: ${propTeacher} & ${propRoom} instead of ${prevTeacher} & ${prevRoom}`;
  } else if (activeProposal.teacher !== fix.previous.teacher) {
    headline = `${base.class} ${base.subject} ${propRange}: ${propTeacher} instead of ${prevTeacher}`;
  } else if (activeProposal.room !== fix.previous.room) {
    headline = `${base.class} ${base.subject} ${propRange}: ${propRoom} instead of ${prevRoom}`;
  } else {
    headline = `${base.class} ${base.subject} ${propRange}: Unchanged (${propTeacher}, ${propRoom})`;
  }

  const earlierBadge = EARLIER_BADGE[fix.earlierFixStatus];

  // Live override checker (works both on pending cards and on applied cards via "Try override")
  const pickerActive = isPending || showAppliedOverride;
  const currentPickerVal = isPending
    ? overrideValue ?? {
        period: activeProposal.period,
        teacher: activeProposal.teacher,
        room: activeProposal.room,
      }
    : appliedTest ?? {
        period: fix.proposed.period,
        teacher: fix.proposed.teacher,
        room: fix.proposed.room,
      };

  const liveViolations = pickerActive
    ? check(base, currentPickerVal, othersState, disruptions, data)
    : [];

  const handlePickerChange = (next: { period: string; teacher: string; room: string }) => {
    if (isPending && onOverrideChange) {
      if (isDeclined && onToggleDeclineMove) onToggleDeclineMove(false);
      onOverrideChange(next);
    } else {
      setAppliedTest(next);
    }
  };

  const cardTone = activeProposal.notCovered
    ? 'border-red-300 bg-red-50/40'
    : fix.earlierFixStatus === 'still_valid'
      ? 'border-green-200 bg-green-50/30'
      : fix.isMove && !isDeclined
        ? 'border-amber-300 bg-amber-50/30'
        : 'border-slate-200 bg-white';

  return (
    <article className={`rounded-xl border p-3.5 shadow-xs ${cardTone}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-[#0F172A]">{headline}</h4>
          <p className="mt-0.5 text-xs text-slate-600">
            Scheduled: {baseRange} · {teacherById.get(base.teacher)?.name ?? base.teacher} ·{' '}
            {roomById.get(base.room)?.name ?? base.room}
            {base.needsLab ? ' · Requires lab' : ''}
          </p>
        </div>
        {earlierBadge && (
          <span
            className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${earlierBadge.className}`}
          >
            {earlierBadge.text}
          </span>
        )}
      </div>

      {/* Move prompt: say why the original slot fails first, then offer Move vs Don't move */}
      {fix.isMove && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <div className="text-xs font-semibold text-[#B45309]">
            ⇄ {fix.noSameSlotReason ?? `Cannot be fixed at ${baseRange}`}
          </div>
          {isPending && onToggleDeclineMove && (
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  onToggleDeclineMove(false);
                  if (onOverrideChange) onOverrideChange(null);
                }}
                aria-pressed={!isDeclined}
                className={`min-h-[44px] rounded-lg border px-3.5 text-xs font-semibold transition ${
                  !isDeclined
                    ? 'border-[#4F46E5] bg-[#4F46E5] text-white'
                    : 'border-slate-300 bg-white text-[#0F172A] hover:bg-slate-50'
                }`}
              >
                Move to {periodById.get(fix.proposed.period) ? formatPeriodRange(periodById.get(fix.proposed.period)!) : fix.proposed.period},{' '}
                {roomById.get(fix.proposed.room)?.name ?? fix.proposed.room}
              </button>
              <button
                type="button"
                onClick={() => onToggleDeclineMove(true)}
                aria-pressed={isDeclined}
                className={`min-h-[44px] rounded-lg border px-3.5 text-xs font-semibold transition ${
                  isDeclined
                    ? 'border-[#DC2626] bg-[#DC2626] text-white'
                    : 'border-slate-300 bg-white text-[#0F172A] hover:bg-slate-50'
                }`}
              >
                Don&apos;t move (mark not covered)
              </button>
            </div>
          )}
          {!isPending && isDeclined && (
            <p className="mt-1 text-xs font-medium text-[#DC2626]">
              Coordinator declined the move — marked not covered.
            </p>
          )}
        </div>
      )}

      {/* Uncovered reasons for EVERY teacher */}
      {activeProposal.notCovered && !isDeclined && (
        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3">
          <div className="text-xs font-semibold text-[#DC2626]">
            ✕ No valid teacher/room combination exists
          </div>
          {fix.noSameSlotReason && (
            <p className="mt-1 text-xs text-slate-700">{fix.noSameSlotReason}.</p>
          )}
          {fix.uncoveredReasons.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-slate-700">
              {fix.uncoveredReasons.map((tr) => (
                <li key={tr.teacherId} className="flex gap-1.5">
                  <span className="shrink-0 font-semibold text-[#0F172A]">{tr.teacherName}:</span>
                  <span>{tr.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Substitute expertise warning */}
      {!activeProposal.notCovered && activeProposal.teacher !== base.teacher && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-[#B45309]">
          <strong>Confirm expertise:</strong> Subject expertise is not in the data. Please confirm{' '}
          {propTeacher} can take {base.subject}.
        </div>
      )}

      {/* Passed constraints checklist */}
      {!activeProposal.notCovered && !overrideValue && fix.passedChecks.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Checks passed
          </div>
          <ul className="space-y-1 text-xs text-slate-700">
            {fix.passedChecks.map((line, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <span className="mt-0.5 shrink-0 font-bold text-[#15803D]" aria-hidden="true">
                  ✓
                </span>
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Other valid ranked alternatives */}
      {fix.alternatives.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Other valid options
          </div>
          <div className="flex flex-wrap gap-1.5">
            {fix.alternatives.slice(0, 6).map((alt) => {
              const isSelected =
                isPending &&
                overrideValue?.period === alt.period &&
                overrideValue?.teacher === alt.teacher &&
                overrideValue?.room === alt.room;
              return isPending && onOverrideChange ? (
                <button
                  key={`${alt.period}-${alt.teacher}-${alt.room}`}
                  type="button"
                  onClick={() => {
                    if (isDeclined && onToggleDeclineMove) onToggleDeclineMove(false);
                    onOverrideChange({
                      period: alt.period,
                      teacher: alt.teacher,
                      room: alt.room,
                    });
                  }}
                  className={`min-h-[36px] rounded-lg border px-2.5 text-xs transition ${
                    isSelected
                      ? 'border-[#4F46E5] bg-indigo-50 font-semibold text-[#4F46E5]'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                  }`}
                >
                  {alt.summary}
                </button>
              ) : (
                <span
                  key={`${alt.period}-${alt.teacher}-${alt.room}`}
                  className="rounded-lg border border-slate-200 bg-[#FAFAF9] px-2.5 py-1 text-xs text-slate-700"
                >
                  {alt.summary}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Why not the others? */}
      {fix.rejected.length > 0 && (
        <div className="mt-3 border-t border-slate-200/80 pt-2.5">
          <button
            type="button"
            onClick={() => setShowAllRejected((prev) => !prev)}
            className="flex min-h-[36px] w-full items-center justify-between text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 hover:text-[#0F172A]"
            aria-expanded={showAllRejected}
          >
            <span>Why not the others? ({fix.rejected.length})</span>
            <span aria-hidden="true">{showAllRejected ? '▾' : '▸'}</span>
          </button>
          {showAllRejected && (
            <ul className="mt-1.5 space-y-1 text-xs text-slate-600">
              {fix.rejected.map((rej, idx) => (
                <li key={`${rej.kind}-${rej.id}-${rej.period ?? idx}`} className="flex gap-1.5">
                  <span className="shrink-0 font-semibold text-[#DC2626]" aria-hidden="true">
                    ✕
                  </span>
                  <span>
                    <strong className="font-medium text-[#0F172A]">{rej.label}:</strong>{' '}
                    {rej.reason}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Choose differently / Try override */}
      <div className="mt-3 border-t border-slate-200/80 pt-2.5">
        {!isPending && (
          <button
            type="button"
            onClick={() => setShowAppliedOverride((prev) => !prev)}
            className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#4F46E5] hover:bg-indigo-50"
          >
            {showAppliedOverride ? 'Hide override checker' : 'Choose differently / Try override'}
          </button>
        )}

        {pickerActive && (
          <div className={!isPending ? 'mt-2.5 rounded-lg border border-slate-200 bg-[#FAFAF9] p-3' : ''}>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Choose differently
              </span>
              {isPending && overrideValue && onOverrideChange && (
                <button
                  type="button"
                  onClick={() => onOverrideChange(null)}
                  className="text-xs font-medium text-[#4F46E5] hover:underline"
                >
                  Use recommended
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="block text-[11px] font-medium text-slate-600">
                Period
                <select
                  value={currentPickerVal.period}
                  onChange={(e) =>
                    handlePickerChange({ ...currentPickerVal, period: e.target.value })
                  }
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-[#0F172A]"
                >
                  {data.periods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {formatPeriodRange(p)} ({p.id})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-[11px] font-medium text-slate-600">
                Teacher
                <select
                  value={currentPickerVal.teacher}
                  onChange={(e) =>
                    handlePickerChange({ ...currentPickerVal, teacher: e.target.value })
                  }
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-[#0F172A]"
                >
                  {data.teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-[11px] font-medium text-slate-600">
                Room
                <select
                  value={currentPickerVal.room}
                  onChange={(e) =>
                    handlePickerChange({ ...currentPickerVal, room: e.target.value })
                  }
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-[#0F172A]"
                >
                  {data.rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                      {r.type === 'lab' ? ' (lab)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="mt-2.5" aria-live="polite">
              {liveViolations.length === 0 ? (
                <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-xs font-medium text-[#15803D]">
                  ✓ Safe choice — 0 clashes and all rules pass.
                </div>
              ) : (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
                  <div className="font-semibold">✕ Blocked — cannot use this combination:</div>
                  <ul className="mt-1 space-y-0.5">
                    {liveViolations.map((v, i) => (
                      <li key={`${v.code}-${i}`}>
                        • {v.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
