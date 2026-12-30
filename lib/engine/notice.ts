import { formatPeriodRange } from './solve';
import type { DayData, Notice, SessionFix, SessionState } from './types';

function truncateNotice(text: string, maxLen = 300): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Build student notices purely from applied changes (no AI).
 * One notice per affected class, strictly under 300 characters.
 */
export function buildNotices(
  fixes: SessionFix[],
  appliedAssignments: SessionState,
  previouslyModifiedSessionIds: Set<string>,
  data: DayData,
): Notice[] {
  const periodById = new Map(data.periods.map((p) => [p.id, p]));
  const teacherById = new Map(data.teachers.map((t) => [t.id, t]));
  const roomById = new Map(data.rooms.map((r) => [r.id, r]));

  // Only emit notices for sessions whose assignment actually changed in this apply
  const changed = fixes.filter((fix) => fix.changedFromPrevious);
  if (changed.length === 0) return [];

  const byClass = new Map<string, SessionFix[]>();
  for (const fix of changed) {
    const list = byClass.get(fix.base.class) ?? [];
    list.push(fix);
    byClass.set(fix.base.class, list);
  }

  const notices: Notice[] = [];

  for (const [className, classFixes] of [...byClass.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const isUpdated = classFixes.some((f) => previouslyModifiedSessionIds.has(f.sessionId));
    let hasUncovered = false;
    let hasMove = false;
    const lines: string[] = [];

    for (const fix of classFixes) {
      const base = fix.base;
      const finalAssign = appliedAssignments[fix.sessionId] ?? fix.proposed;
      const oldPeriod = periodById.get(fix.previous.period) ?? periodById.get(base.period);
      const basePeriod = periodById.get(base.period);
      const newPeriod = periodById.get(finalAssign.period);
      const oldTeacher = teacherById.get(fix.previous.teacher) ?? teacherById.get(base.teacher);
      const newTeacher = teacherById.get(finalAssign.teacher);
      const oldRoom = roomById.get(fix.previous.room) ?? roomById.get(base.room);
      const newRoom = roomById.get(finalAssign.room);

      const oldRange = oldPeriod ? formatPeriodRange(oldPeriod) : fix.previous.period;
      const baseRange = basePeriod ? formatPeriodRange(basePeriod) : base.period;
      const newRange = newPeriod ? formatPeriodRange(newPeriod) : finalAssign.period;

      if (finalAssign.notCovered) {
        hasUncovered = true;
        lines.push(`${base.subject} ${baseRange} cannot be held as planned. Please wait for an update.`);
        continue;
      }

      const moved = finalAssign.period !== base.period;
      const teacherChanged = finalAssign.teacher !== fix.previous.teacher;
      const roomChanged = finalAssign.room !== fix.previous.room;

      if (moved) {
        hasMove = true;
        const fromRange = fix.previous.period === base.period ? baseRange : oldRange;
        const teacherBit =
          finalAssign.teacher !== base.teacher
            ? ` with Prof. ${newTeacher?.name ?? finalAssign.teacher}`
            : '';
        lines.push(
          `${base.subject} moved from ${fromRange} (${oldRoom?.name ?? fix.previous.room}) to ${newRange}, ${newRoom?.name ?? finalAssign.room}${teacherBit}.`,
        );
      } else if (teacherChanged && roomChanged) {
        lines.push(
          `${base.subject} ${newRange}: Prof. ${newTeacher?.name ?? finalAssign.teacher} instead of Prof. ${oldTeacher?.name ?? fix.previous.teacher}, in ${newRoom?.name ?? finalAssign.room} (was ${oldRoom?.name ?? fix.previous.room}).`,
        );
      } else if (teacherChanged) {
        lines.push(
          `${base.subject} ${newRange}: Prof. ${newTeacher?.name ?? finalAssign.teacher} will take this class instead of Prof. ${oldTeacher?.name ?? fix.previous.teacher}. ${newRoom?.name ?? finalAssign.room}.`,
        );
      } else if (roomChanged) {
        lines.push(
          `${base.subject} ${newRange} moved to ${newRoom?.name ?? finalAssign.room} (was ${oldRoom?.name ?? fix.previous.room}). Prof. ${newTeacher?.name ?? finalAssign.teacher}.`,
        );
      } else {
        lines.push(
          `${base.subject} ${newRange}: Prof. ${newTeacher?.name ?? finalAssign.teacher}, ${newRoom?.name ?? finalAssign.room}.`,
        );
      }
    }

    const header = isUpdated ? `📢 UPDATED — ${className}, today` : `📢 ${className}, today`;
    const text = truncateNotice(`${header}\n${lines.join('\n')}`, 300);

    notices.push({
      className,
      sessionIds: classFixes.map((f) => f.sessionId),
      text,
      isUpdated,
      hasUncovered,
      hasMove,
      whatsappUrl: `https://wa.me/?text=${encodeURIComponent(text)}`,
    });
  }

  return notices;
}
