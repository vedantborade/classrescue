'use client';

import { formatPeriodRange, windowsOverlap } from '@/lib/engine/solve';
import type { BaseSession, DayData, Disruption, SessionState } from '@/lib/engine/types';

interface TimetablePanelProps {
  data: DayData;
  currentState: SessionState;
  previewState: SessionState | null;
  affectedIds: Set<string>;
  disruptions: Disruption[];
  previewDisruptions: Disruption[];
}

interface CellStatus {
  kind: 'normal' | 'affected' | 'changed' | 'moved' | 'not_covered';
  label: string;
  icon: string;
  className: string;
}

function getCellStatus(
  base: BaseSession,
  shown: SessionState[string],
  isAffected: boolean,
): CellStatus {
  if (shown.notCovered) {
    return {
      kind: 'not_covered',
      label: 'Not covered',
      icon: '✕',
      className: 'border-red-300 bg-red-50 text-[#DC2626]',
    };
  }
  if (isAffected) {
    return {
      kind: 'affected',
      label: shown.period !== base.period ? 'Affected · Move' : 'Affected',
      icon: '!',
      className: 'border-red-300 bg-red-50 text-[#DC2626]',
    };
  }
  if (shown.period !== base.period) {
    return {
      kind: 'moved',
      label: 'Moved',
      icon: '⇄',
      className: 'border-amber-300 bg-amber-50 text-[#B45309]',
    };
  }
  if (shown.teacher !== base.teacher || shown.room !== base.room) {
    return {
      kind: 'changed',
      label: 'Changed',
      icon: '↻',
      className: 'border-amber-300 bg-amber-50 text-[#B45309]',
    };
  }
  return {
    kind: 'normal',
    label: 'OK',
    icon: '✓',
    className: 'border-slate-200 bg-white text-[#15803D]',
  };
}

export function TimetablePanel({
  data,
  currentState,
  previewState,
  affectedIds,
  disruptions,
  previewDisruptions,
}: TimetablePanelProps) {
  const teacherById = new Map(data.teachers.map((t) => [t.id, t]));
  const roomById = new Map(data.rooms.map((r) => [r.id, r]));
  const periodById = new Map(data.periods.map((p) => [p.id, p]));
  const classes = [...new Set(data.sessions.map((s) => s.class))].sort();

  const activeState = previewState ?? currentState;
  const activeDisruptions = previewDisruptions.length > 0 ? [...disruptions, ...previewDisruptions] : disruptions;

  // Map each (periodId, className) to sessions placed there in activeState
  // Keep notCovered sessions visible at their base.period
  const getSessionsInSlot = (periodId: string, className: string): BaseSession[] => {
    return data.sessions.filter((base) => {
      if (base.class !== className) return false;
      const a = activeState[base.id];
      if (!a) return base.period === periodId;
      if (a.notCovered) return base.period === periodId;
      return a.period === periodId;
    });
  };

  // Also show a subtle ghost placeholder when a session moved OUT of its base period
  const getMovedOutInSlot = (periodId: string, className: string): BaseSession[] => {
    return data.sessions.filter((base) => {
      if (base.class !== className || base.period !== periodId) return false;
      const a = activeState[base.id];
      return a && !a.notCovered && a.period !== base.period;
    });
  };

  const renderCellContent = (base: BaseSession) => {
    const shown = activeState[base.id] ?? currentState[base.id];
    const isAffected = affectedIds.has(base.id);
    const status = getCellStatus(base, shown, isAffected);
    const origT = teacherById.get(base.teacher)?.name ?? base.teacher;
    const newT = teacherById.get(shown.teacher)?.name ?? shown.teacher;
    const origR = roomById.get(base.room)?.name ?? base.room;
    const newR = roomById.get(shown.room)?.name ?? shown.room;
    const origP = periodById.get(base.period);
    const newP = periodById.get(shown.period);
    const teacherChanged = !shown.notCovered && shown.teacher !== base.teacher;
    const roomChanged = !shown.notCovered && shown.room !== base.room;
    const periodChanged = !shown.notCovered && shown.period !== base.period;

    const borderTone =
      status.kind === 'affected' || status.kind === 'not_covered'
        ? 'border-red-300 bg-red-50/70'
        : status.kind === 'moved' || status.kind === 'changed'
          ? 'border-amber-300 bg-amber-50/60'
          : 'border-slate-200 bg-white';

    return (
      <div
        key={base.id}
        className={`rounded-xl border p-3 transition ${borderTone} ${
          previewState && isAffected ? 'ring-2 ring-[#DC2626]/30' : ''
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-1.5">
          <div>
            <div className="text-sm font-semibold text-[#0F172A]">{base.subject}</div>
            {base.needsLab && (
              <span className="text-[11px] font-medium text-[#4F46E5]">Lab required</span>
            )}
          </div>
          {status.kind !== 'normal' && (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${status.className}`}
            >
              <span aria-hidden="true">{status.icon}</span>
              {status.label}
            </span>
          )}
        </div>

        <dl className="mt-2 space-y-1 text-xs text-slate-700">
          {periodChanged && origP && newP && (
            <div className="flex flex-wrap items-center gap-1">
              <dt className="sr-only">Time</dt>
              <span className="line-through text-slate-400">{formatPeriodRange(origP)}</span>
              <span aria-hidden="true" className="text-slate-400">
                →
              </span>
              <span className="font-semibold text-[#B45309]">{formatPeriodRange(newP)}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1">
            <dt className="sr-only">Teacher</dt>
            {teacherChanged ? (
              <>
                <span className="line-through text-slate-400">{origT}</span>
                <span aria-hidden="true" className="text-slate-400">
                  →
                </span>
                <span className="font-semibold text-[#0F172A]">{newT}</span>
              </>
            ) : (
              <span className={shown.notCovered ? 'text-slate-500 line-through' : ''}>
                {newT}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <dt className="sr-only">Room</dt>
            {roomChanged ? (
              <>
                <span className="line-through text-slate-400">{origR}</span>
                <span aria-hidden="true" className="text-slate-400">
                  →
                </span>
                <span className="font-semibold text-[#0F172A]">{newR}</span>
              </>
            ) : (
              <span className={shown.notCovered ? 'text-slate-500 line-through' : ''}>
                {newR}
              </span>
            )}
          </div>
        </dl>
      </div>
    );
  };

  const renderMovedOutGhost = (base: BaseSession) => {
    const dest = activeState[base.id];
    const destP = dest ? periodById.get(dest.period) : null;
    const destR = dest ? roomById.get(dest.room) : null;
    return (
      <div
        key={`ghost-${base.id}`}
        className="rounded-xl border border-dashed border-amber-300 bg-amber-50/30 p-2.5 text-xs text-slate-500"
      >
        <div className="line-through">{base.subject}</div>
        <div className="mt-0.5 text-[11px] font-medium text-[#B45309]">
          ⇄ Moved to {destP ? formatPeriodRange(destP) : dest?.period} ({destR?.name ?? dest?.room})
        </div>
      </div>
    );
  };

  const getFreeForPeriod = (periodId: string) => {
    const period = periodById.get(periodId);
    if (!period) return { freeTeachers: [], freeRooms: [] };

    const isDisrupted = (resourceId: string) =>
      activeDisruptions.some(
        (d) => d.resourceId === resourceId && windowsOverlap(d.from, d.to, period.start, period.end),
      );

    const usedTeachers = new Set(
      Object.values(activeState)
        .filter((a) => !a.notCovered && a.period === periodId)
        .map((a) => a.teacher),
    );
    const usedRooms = new Set(
      Object.values(activeState)
        .filter((a) => !a.notCovered && a.period === periodId)
        .map((a) => a.room),
    );

    const freeTeachers = data.teachers.filter(
      (t) => t.free.includes(periodId) && !isDisrupted(t.id) && !usedTeachers.has(t.id),
    );
    const freeRooms = data.rooms.filter(
      (r) => r.free.includes(periodId) && !isDisrupted(r.id) && !usedRooms.has(r.id),
    );

    return { freeTeachers, freeRooms };
  };

  return (
    <div className="space-y-4">
      <section
        aria-label="Today's timetable"
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">Today’s timetable</h2>
            <p className="text-xs text-slate-600">
              {previewState
                ? 'Showing proposed repair preview — review on the right before applying.'
                : 'Live verified schedule. Vacated slots do not become free.'}
            </p>
          </div>
          {previewState && (
            <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-[#4F46E5]">
              Preview mode
            </span>
          )}
        </div>

        {/* Desktop grid: rows = periods, columns = classes */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full border-separate border-spacing-2 text-left">
            <thead>
              <tr>
                <th className="w-24 px-2 py-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Time
                </th>
                {classes.map((cls) => (
                  <th
                    key={cls}
                    className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-slate-500"
                  >
                    {cls}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.periods.map((period) => (
                <tr key={period.id}>
                  <td className="align-top px-2 py-3 text-sm font-semibold tabular-nums text-[#0F172A]">
                    <div>{formatPeriodRange(period)}</div>
                    <div className="text-[11px] font-normal text-slate-500">{period.id}</div>
                  </td>
                  {classes.map((cls) => {
                    const sessions = getSessionsInSlot(period.id, cls);
                    const movedOut = getMovedOutInSlot(period.id, cls);
                    return (
                      <td key={cls} className="w-[38%] align-top">
                        <div className="space-y-2">
                          {sessions.map(renderCellContent)}
                          {movedOut.map(renderMovedOutGhost)}
                          {sessions.length === 0 && movedOut.length === 0 && (
                            <div className="rounded-xl border border-dashed border-slate-200 bg-[#FAFAF9] p-3 text-xs text-slate-400">
                              No class
                            </div>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile stacked view (360px friendly): grouped by period */}
        <div className="space-y-4 md:hidden">
          {data.periods.map((period) => (
            <div key={period.id} className="rounded-xl border border-slate-100 bg-[#FAFAF9] p-3">
              <div className="mb-2 flex items-baseline justify-between">
                <h3 className="text-sm font-semibold tabular-nums text-[#0F172A]">
                  {formatPeriodRange(period)}
                </h3>
                <span className="text-[11px] font-medium text-slate-500">{period.id}</span>
              </div>
              <div className="space-y-2">
                {classes.map((cls) => {
                  const sessions = getSessionsInSlot(period.id, cls);
                  const movedOut = getMovedOutInSlot(period.id, cls);
                  if (sessions.length === 0 && movedOut.length === 0) return null;
                  return (
                    <div key={cls} className="space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        {cls}
                      </div>
                      {sessions.map(renderCellContent)}
                      {movedOut.map(renderMovedOutGhost)}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Who is free panel */}
      <section
        aria-label="Who is free by period"
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
      >
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#0F172A]">Who is free</h2>
          <p className="text-[11px] text-slate-500">
            Only listed free periods count — empty rooms are not free.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {data.periods.map((period) => {
            const { freeTeachers, freeRooms } = getFreeForPeriod(period.id);
            return (
              <div
                key={period.id}
                className="rounded-xl border border-slate-200 bg-[#FAFAF9] p-3"
              >
                <div className="mb-2 text-xs font-semibold tabular-nums text-[#0F172A]">
                  {formatPeriodRange(period)}
                </div>
                <div className="space-y-1.5 text-xs">
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                      Teachers
                    </div>
                    {freeTeachers.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {freeTeachers.map((t) => (
                          <span
                            key={t.id}
                            className="rounded-md border border-green-200 bg-green-50 px-1.5 py-0.5 text-[11px] font-medium text-[#15803D]"
                          >
                            {t.name}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <div className="mt-0.5 text-[11px] text-slate-400">None listed free</div>
                    )}
                  </div>
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                      Rooms
                    </div>
                    {freeRooms.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {freeRooms.map((r) => (
                          <span
                            key={r.id}
                            className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700"
                          >
                            {r.name}
                            {r.type === 'lab' ? ' (lab)' : ''}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <div className="mt-0.5 text-[11px] text-slate-400">None listed free</div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
