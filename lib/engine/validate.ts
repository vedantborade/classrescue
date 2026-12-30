import type { DayData, Disruption, SessionState, Violation } from './types';

function toMinutes(hhmm: string): number {
  const parts = hhmm.split(':');
  if (parts.length !== 2) return NaN;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return NaN;
  return h * 60 + m;
}

function formatHourMinute(hhmm: string): string {
  const parts = hhmm.split(':');
  const h24 = Number(parts[0]);
  const m = Number(parts[1]);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12}` : `${h12}:${String(m).padStart(2, '0')}`;
}

function formatRange(start: string, end: string): string {
  return `${formatHourMinute(start)}–${formatHourMinute(end)}`;
}

function overlaps(aFrom: string, aTo: string, bFrom: string, bTo: string): boolean {
  const af = toMinutes(aFrom);
  const at = toMinutes(aTo);
  const bf = toMinutes(bFrom);
  const bt = toMinutes(bTo);
  if (Number.isNaN(af) || Number.isNaN(at) || Number.isNaN(bf) || Number.isNaN(bt)) {
    return false;
  }
  return af < bt && at > bf;
}

/**
 * Independent full-day timetable validator.
 * Imports ONLY types — shares zero logic with solve.ts.
 */
export function validate(
  state: SessionState,
  disruptions: Disruption[],
  data: DayData,
): Violation[] {
  const violations: Violation[] = [];

  const periodById = new Map(data.periods.map((p) => [p.id, p]));
  const periodIndex = new Map(data.periods.map((p, idx) => [p.id, idx]));
  const teacherById = new Map(data.teachers.map((t) => [t.id, t]));
  const roomById = new Map(data.rooms.map((r) => [r.id, r]));
  const baseById = new Map(data.sessions.map((s) => [s.id, s]));

  const teacherOccupancy = new Map<string, string[]>(); // `${period}:${teacher}` -> sessionIds
  const roomOccupancy = new Map<string, string[]>(); // `${period}:${room}` -> sessionIds
  const classOccupancy = new Map<string, string[]>(); // `${period}:${class}` -> sessionIds

  for (const base of data.sessions) {
    const assigned = state[base.id];
    if (!assigned) {
      violations.push({
        code: 'NOT_COVERED',
        sessionId: base.id,
        message: `${base.class} ${base.subject} has no assignment.`,
      });
      continue;
    }

    if (assigned.notCovered) {
      const basePeriod = periodById.get(base.period);
      const label = basePeriod ? formatRange(basePeriod.start, basePeriod.end) : base.period;
      violations.push({
        code: 'NOT_COVERED',
        sessionId: base.id,
        message: `${base.class} ${base.subject} (${label}) is not covered.`,
      });
      continue;
    }

    const period = periodById.get(assigned.period);
    const teacher = teacherById.get(assigned.teacher);
    const room = roomById.get(assigned.room);

    if (!period) {
      violations.push({
        code: 'UNKNOWN_RESOURCE',
        sessionId: base.id,
        field: 'period',
        message: `Unknown period "${assigned.period}" for ${base.class} ${base.subject}.`,
      });
      continue;
    }
    if (!teacher) {
      violations.push({
        code: 'UNKNOWN_RESOURCE',
        sessionId: base.id,
        field: 'teacher',
        message: `Unknown teacher "${assigned.teacher}" for ${base.class} ${base.subject}.`,
      });
    }
    if (!room) {
      violations.push({
        code: 'UNKNOWN_RESOURCE',
        sessionId: base.id,
        field: 'room',
        message: `Unknown room "${assigned.room}" for ${base.class} ${base.subject}.`,
      });
    }

    const baseIdx = periodIndex.get(base.period) ?? 0;
    const assignedIdx = periodIndex.get(assigned.period) ?? 0;
    const pRange = formatRange(period.start, period.end);

    // Earlier-period move check
    if (assignedIdx < baseIdx) {
      const basePeriod = periodById.get(base.period);
      const bRange = basePeriod ? formatRange(basePeriod.start, basePeriod.end) : base.period;
      violations.push({
        code: 'EARLIER_PERIOD',
        sessionId: base.id,
        field: 'period',
        message: `${base.class} ${base.subject} cannot move earlier than ${bRange} (to ${pRange}).`,
      });
    }

    // Lab requirement
    if (room && base.needsLab && room.type !== 'lab') {
      violations.push({
        code: 'NEEDS_LAB',
        sessionId: base.id,
        field: 'room',
        message: `${base.class} ${base.subject} requires a lab room, but ${room.name} is a classroom.`,
      });
    }

    // Disruption checks
    if (teacher) {
      const hit = disruptions.find(
        (d) => d.resourceId === teacher.id && overlaps(d.from, d.to, period.start, period.end),
      );
      if (hit) {
        violations.push({
          code: 'DISRUPTED_TEACHER',
          sessionId: base.id,
          field: 'teacher',
          message: `${teacher.name} is unavailable ${formatRange(hit.from, hit.to)} (overlaps ${pRange}).`,
        });
      }
    }

    if (room) {
      const hit = disruptions.find(
        (d) => d.resourceId === room.id && overlaps(d.from, d.to, period.start, period.end),
      );
      if (hit) {
        violations.push({
          code: 'DISRUPTED_ROOM',
          sessionId: base.id,
          field: 'room',
          message: `${room.name} is unavailable ${formatRange(hit.from, hit.to)} (overlaps ${pRange}).`,
        });
      }
    }

    // New booking strict free-list rule:
    // Keeping own teacher or room at own original period only needs them undisrupted.
    const isOwnTeacherAtOwnTime =
      assigned.period === base.period && assigned.teacher === base.teacher;
    if (teacher && !isOwnTeacherAtOwnTime && !teacher.free.includes(period.id)) {
      violations.push({
        code: 'TEACHER_NOT_FREE',
        sessionId: base.id,
        field: 'teacher',
        message: `${teacher.name} is not listed as free at ${pRange}.`,
      });
    }

    const isOwnRoomAtOwnTime = assigned.period === base.period && assigned.room === base.room;
    if (room && !isOwnRoomAtOwnTime && !room.free.includes(period.id)) {
      violations.push({
        code: 'ROOM_NOT_FREE',
        sessionId: base.id,
        field: 'room',
        message: `${room.name} is not listed as free at ${pRange} (an empty room is not a free room).`,
      });
    }

    // Record occupancy for clash checks
    if (teacher) {
      const key = `${period.id}:${teacher.id}`;
      const list = teacherOccupancy.get(key) ?? [];
      list.push(base.id);
      teacherOccupancy.set(key, list);
    }
    if (room) {
      const key = `${period.id}:${room.id}`;
      const list = roomOccupancy.get(key) ?? [];
      list.push(base.id);
      roomOccupancy.set(key, list);
    }
    const cKey = `${period.id}:${base.class}`;
    const cList = classOccupancy.get(cKey) ?? [];
    cList.push(base.id);
    classOccupancy.set(cKey, cList);
  }

  // Emit clash violations for any key with >1 session
  for (const [key, sids] of teacherOccupancy) {
    if (sids.length > 1) {
      const [pId, tId] = key.split(':');
      const period = periodById.get(pId);
      const teacher = teacherById.get(tId);
      const pRange = period ? formatRange(period.start, period.end) : pId;
      for (const sid of sids) {
        const others = sids
          .filter((id) => id !== sid)
          .map((id) => {
            const s = baseById.get(id);
            return s ? `${s.class} ${s.subject}` : id;
          })
          .join(', ');
        violations.push({
          code: 'TEACHER_CLASH',
          sessionId: sid,
          field: 'teacher',
          message: `${teacher?.name ?? tId} is double-booked at ${pRange} (also teaching ${others}).`,
        });
      }
    }
  }

  for (const [key, sids] of roomOccupancy) {
    if (sids.length > 1) {
      const [pId, rId] = key.split(':');
      const period = periodById.get(pId);
      const room = roomById.get(rId);
      const pRange = period ? formatRange(period.start, period.end) : pId;
      for (const sid of sids) {
        const others = sids
          .filter((id) => id !== sid)
          .map((id) => {
            const s = baseById.get(id);
            return s ? `${s.class} ${s.subject}` : id;
          })
          .join(', ');
        violations.push({
          code: 'ROOM_CLASH',
          sessionId: sid,
          field: 'room',
          message: `${room?.name ?? rId} is double-booked at ${pRange} (also used by ${others}).`,
        });
      }
    }
  }

  for (const [key, sids] of classOccupancy) {
    if (sids.length > 1) {
      const [pId, className] = key.split(':');
      const period = periodById.get(pId);
      const pRange = period ? formatRange(period.start, period.end) : pId;
      for (const sid of sids) {
        const others = sids
          .filter((id) => id !== sid)
          .map((id) => {
            const s = baseById.get(id);
            return s ? s.subject : id;
          })
          .join(', ');
        violations.push({
          code: 'CLASS_CLASH',
          sessionId: sid,
          field: 'period',
          message: `${className} already has ${others} at ${pRange}.`,
        });
      }
    }
  }

  return violations;
}
