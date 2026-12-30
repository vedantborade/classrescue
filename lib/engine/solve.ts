import type {
  Assignment,
  BaseSession,
  CandidateOption,
  DayData,
  Disruption,
  EarlierFixStatus,
  Period,
  Plan,
  RejectedOption,
  Room,
  SessionFix,
  SessionState,
  StressTestItem,
  Teacher,
  TeacherReason,
  Violation,
} from './types';

export function timeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return NaN;
  return h * 60 + m;
}

export function formatTimeShort(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h24 = Number(hStr);
  const m = Number(mStr);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12}` : `${h12}:${String(m).padStart(2, '0')}`;
}

export function formatPeriodRange(period: Period): string {
  return `${formatTimeShort(period.start)}–${formatTimeShort(period.end)}`;
}

export function formatWindowRange(from: string, to: string): string {
  return `${formatTimeShort(from)}–${formatTimeShort(to)}`;
}

export function windowsOverlap(aFrom: string, aTo: string, bFrom: string, bTo: string): boolean {
  const af = timeToMinutes(aFrom);
  const at = timeToMinutes(aTo);
  const bf = timeToMinutes(bFrom);
  const bt = timeToMinutes(bTo);
  if (Number.isNaN(af) || Number.isNaN(at) || Number.isNaN(bf) || Number.isNaN(bt)) return false;
  return af < bt && at > bf;
}

export function createBaseState(data: DayData): SessionState {
  const state: SessionState = {};
  for (const s of data.sessions) {
    state[s.id] = {
      sessionId: s.id,
      period: s.period,
      teacher: s.teacher,
      room: s.room,
      notCovered: false,
    };
  }
  return state;
}

export function sameAssignment(a: Assignment, b: Assignment): boolean {
  if (a.notCovered && b.notCovered) return true;
  return (
    a.notCovered === b.notCovered &&
    a.period === b.period &&
    a.teacher === b.teacher &&
    a.room === b.room
  );
}

export function isModifiedFromBase(a: Assignment, base: BaseSession): boolean {
  return a.notCovered || a.period !== base.period || a.teacher !== base.teacher || a.room !== base.room;
}

function getDayBounds(data: DayData): { start: string; end: string } {
  const sortedByStart = [...data.periods].sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start));
  const sortedByEnd = [...data.periods].sort((a, b) => timeToMinutes(b.end) - timeToMinutes(a.end));
  return {
    start: sortedByStart[0]?.start ?? '00:00',
    end: sortedByEnd[0]?.end ?? '23:59',
  };
}

function isResourceDisruptedInPeriod(
  resourceId: string,
  period: Period,
  disruptions: Disruption[],
): Disruption | undefined {
  return disruptions.find(
    (d) => d.resourceId === resourceId && windowsOverlap(d.from, d.to, period.start, period.end),
  );
}

function describeFreePeriods(freeIds: string[], periodById: Map<string, Period>): string {
  if (freeIds.length === 0) return 'no free periods listed';
  const labels = freeIds
    .map((id) => {
      const p = periodById.get(id);
      return p ? formatPeriodRange(p) : id;
    });
  return `free only ${labels.join(', ')}`;
}

export function check(
  session: BaseSession,
  candidate: { period: string; teacher: string; room: string },
  state: SessionState,
  disruptions: Disruption[],
  data: DayData,
): Violation[] {
  const violations: Violation[] = [];
  const periodById = new Map(data.periods.map((p) => [p.id, p]));
  const periodIndex = new Map(data.periods.map((p, i) => [p.id, i]));
  const teacherById = new Map(data.teachers.map((t) => [t.id, t]));
  const roomById = new Map(data.rooms.map((r) => [r.id, r]));
  const baseById = new Map(data.sessions.map((s) => [s.id, s]));

  const period = periodById.get(candidate.period);
  const teacher = teacherById.get(candidate.teacher);
  const room = roomById.get(candidate.room);

  if (!period) {
    violations.push({
      code: 'UNKNOWN_RESOURCE',
      sessionId: session.id,
      field: 'period',
      message: `Period "${candidate.period}" does not exist.`,
    });
    return violations;
  }

  const pRange = formatPeriodRange(period);
  const basePeriod = periodById.get(session.period);
  const baseIdx = periodIndex.get(session.period) ?? 0;
  const candIdx = periodIndex.get(candidate.period) ?? 0;

  if (candIdx < baseIdx) {
    const bRange = basePeriod ? formatPeriodRange(basePeriod) : session.period;
    violations.push({
      code: 'EARLIER_PERIOD',
      sessionId: session.id,
      field: 'period',
      message: `Cannot move earlier than ${bRange} (selected ${pRange}).`,
    });
  }

  if (!teacher) {
    violations.push({
      code: 'UNKNOWN_RESOURCE',
      sessionId: session.id,
      field: 'teacher',
      message: `Teacher "${candidate.teacher}" does not exist.`,
    });
  } else {
    const hit = isResourceDisruptedInPeriod(teacher.id, period, disruptions);
    if (hit) {
      const bounds = getDayBounds(data);
      const isWholeDay =
        timeToMinutes(hit.from) <= timeToMinutes(bounds.start) &&
        timeToMinutes(hit.to) >= timeToMinutes(bounds.end);
      violations.push({
        code: 'DISRUPTED_TEACHER',
        sessionId: session.id,
        field: 'teacher',
        message: isWholeDay
          ? `${teacher.name}: unavailable all day`
          : `${teacher.name}: unavailable ${formatWindowRange(hit.from, hit.to)}`,
      });
    }

    const keepsOwnTeacherAtOwnTime =
      candidate.period === session.period && candidate.teacher === session.teacher;
    if (!keepsOwnTeacherAtOwnTime && !teacher.free.includes(period.id)) {
      violations.push({
        code: 'TEACHER_NOT_FREE',
        sessionId: session.id,
        field: 'teacher',
        message: `${teacher.name}: not listed free at ${pRange} (${describeFreePeriods(teacher.free, periodById)})`,
      });
    }
  }

  if (!room) {
    violations.push({
      code: 'UNKNOWN_RESOURCE',
      sessionId: session.id,
      field: 'room',
      message: `Room "${candidate.room}" does not exist.`,
    });
  } else {
    if (session.needsLab && room.type !== 'lab') {
      violations.push({
        code: 'NEEDS_LAB',
        sessionId: session.id,
        field: 'room',
        message: `${room.name}: classroom, but ${session.subject} needs a lab`,
      });
    }

    const hit = isResourceDisruptedInPeriod(room.id, period, disruptions);
    if (hit) {
      const bounds = getDayBounds(data);
      const isWholeDay =
        timeToMinutes(hit.from) <= timeToMinutes(bounds.start) &&
        timeToMinutes(hit.to) >= timeToMinutes(bounds.end);
      violations.push({
        code: 'DISRUPTED_ROOM',
        sessionId: session.id,
        field: 'room',
        message: isWholeDay
          ? `${room.name}: unavailable all day`
          : `${room.name}: unavailable ${formatWindowRange(hit.from, hit.to)}`,
      });
    }

    const keepsOwnRoomAtOwnTime =
      candidate.period === session.period && candidate.room === session.room;
    if (!keepsOwnRoomAtOwnTime && !room.free.includes(period.id)) {
      violations.push({
        code: 'ROOM_NOT_FREE',
        sessionId: session.id,
        field: 'room',
        message: `${room.name}: not listed free at ${pRange} (${describeFreePeriods(room.free, periodById)}; empty is not free)`,
      });
    }
  }

  // Clash checks against every other covered session in state
  for (const [otherId, other] of Object.entries(state)) {
    if (otherId === session.id || other.notCovered) continue;
    if (other.period !== candidate.period) continue;
    const otherBase = baseById.get(otherId);
    const otherDesc = otherBase ? `${otherBase.class} ${otherBase.subject} ${pRange}` : otherId;

    if (otherBase && otherBase.class === session.class) {
      violations.push({
        code: 'CLASS_CLASH',
        sessionId: session.id,
        field: 'period',
        message: `${session.class} already has ${otherBase.subject} at ${pRange}`,
      });
    }
    if (teacher && other.teacher === teacher.id) {
      violations.push({
        code: 'TEACHER_CLASH',
        sessionId: session.id,
        field: 'teacher',
        message: `${teacher.name}: teaching ${otherDesc}`,
      });
    }
    if (room && other.room === room.id) {
      violations.push({
        code: 'ROOM_CLASH',
        sessionId: session.id,
        field: 'room',
        message: `${room.name}: occupied by ${otherDesc}`,
      });
    }
  }

  return violations;
}

export function affected(
  state: SessionState,
  disruptions: Disruption[],
  data: DayData,
): BaseSession[] {
  const periodById = new Map(data.periods.map((p) => [p.id, p]));
  const result: BaseSession[] = [];

  for (const base of data.sessions) {
    const cur = state[base.id];
    if (!cur || cur.notCovered) {
      result.push(base);
      continue;
    }
    const period = periodById.get(cur.period);
    if (!period) {
      result.push(base);
      continue;
    }
    const teacherHit = isResourceDisruptedInPeriod(cur.teacher, period, disruptions);
    const roomHit = isResourceDisruptedInPeriod(cur.room, period, disruptions);
    if (teacherHit || roomHit) {
      result.push(base);
      continue;
    }
    // Also catch any pre-existing invalid assignment (e.g. clashes or non-free resources)
    const othersOnly: SessionState = {};
    for (const [k, v] of Object.entries(state)) {
      if (k !== base.id) othersOnly[k] = v;
    }
    if (check(base, { period: cur.period, teacher: cur.teacher, room: cur.room }, othersOnly, disruptions, data).length > 0) {
      result.push(base);
    }
  }

  return result;
}

function compareScores(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function buildTieKey(
  assignments: SessionState,
  sessionIds: string[],
  periodIndex: Map<string, number>,
): string {
  return [...sessionIds]
    .sort()
    .map((id) => {
      const a = assignments[id];
      if (!a || a.notCovered) return `${id}:ZZZZ:ZZZZ:ZZZZ`;
      const p = String(periodIndex.get(a.period) ?? 999).padStart(3, '0');
      return `${id}:${p}:${a.teacher}:${a.room}`;
    })
    .join('|');
}

function computeFullScore(
  assignments: SessionState,
  data: DayData,
  validEarlierFixedIds: Set<string>,
  previousState: SessionState,
  roomById: Map<string, Room>,
): number[] {
  let notCovered = 0;
  let moved = 0;
  let alteredValidFixes = 0;
  let teacherChanges = 0;
  let roomChanges = 0;
  let lectureInLab = 0;
  let unfamiliarSubs = 0;
  let subOtherClasses = 0;

  // Base classes taught by each teacher (excluding the session itself)
  const baseSessionsByTeacher = new Map<string, BaseSession[]>();
  for (const s of data.sessions) {
    const list = baseSessionsByTeacher.get(s.teacher) ?? [];
    list.push(s);
    baseSessionsByTeacher.set(s.teacher, list);
  }

  // Count how many covered sessions each teacher has in candidate full assignment
  const assignedCountByTeacher = new Map<string, number>();
  for (const s of data.sessions) {
    const a = assignments[s.id];
    if (a && !a.notCovered) {
      assignedCountByTeacher.set(a.teacher, (assignedCountByTeacher.get(a.teacher) ?? 0) + 1);
    }
  }

  for (const s of data.sessions) {
    const a = assignments[s.id];
    const prev = previousState[s.id];
    if (validEarlierFixedIds.has(s.id) && prev && a && !sameAssignment(a, prev)) {
      alteredValidFixes += 1;
    }
    if (!a || a.notCovered) {
      notCovered += 1;
      continue;
    }
    const refPeriod = prev && !prev.notCovered ? prev.period : s.period;
    if (a.period !== refPeriod) moved += 1;
    if (a.teacher !== s.teacher) {
      teacherChanges += 1;
      const teacherBaseSessions = (baseSessionsByTeacher.get(a.teacher) ?? []).filter(
        (other) => other.id !== s.id,
      );
      const alreadyTeachesClass = teacherBaseSessions.some((other) => other.class === s.class);
      if (!alreadyTeachesClass) unfamiliarSubs += 1;
      subOtherClasses += Math.max(0, (assignedCountByTeacher.get(a.teacher) ?? 1) - 1);
    }
    if (a.room !== s.room) roomChanges += 1;
    const room = roomById.get(a.room);
    if (!s.needsLab && room?.type === 'lab') lectureInLab += 1;
  }

  return [
    notCovered,
    moved,
    alteredValidFixes,
    teacherChanges,
    roomChanges,
    lectureInLab,
    unfamiliarSubs,
    subOtherClasses,
  ];
}

function buildTeacherReasonSummary(
  session: BaseSession,
  teacher: Teacher,
  period: Period,
  stateWithoutSession: SessionState,
  disruptions: Disruption[],
  data: DayData,
): string {
  const periodById = new Map(data.periods.map((p) => [p.id, p]));
  const baseById = new Map(data.sessions.map((s) => [s.id, s]));
  const pRange = formatPeriodRange(period);
  const reasons: string[] = [];

  const hit = isResourceDisruptedInPeriod(teacher.id, period, disruptions);
  if (hit) {
    const bounds = getDayBounds(data);
    const isWholeDay =
      timeToMinutes(hit.from) <= timeToMinutes(bounds.start) &&
      timeToMinutes(hit.to) >= timeToMinutes(bounds.end);
    reasons.push(isWholeDay ? 'unavailable all day' : `unavailable ${formatWindowRange(hit.from, hit.to)}`);
  }

  for (const [otherId, other] of Object.entries(stateWithoutSession)) {
    if (other.notCovered || other.period !== period.id || other.teacher !== teacher.id) continue;
    const otherBase = baseById.get(otherId);
    if (otherBase) {
      reasons.push(`teaching ${otherBase.class} ${otherBase.subject} ${pRange}`);
    }
  }

  const keepsOwn = period.id === session.period && teacher.id === session.teacher;
  if (!keepsOwn && !teacher.free.includes(period.id)) {
    reasons.push(describeFreePeriods(teacher.free, periodById));
  }

  return reasons.length > 0 ? reasons.join('; ') : 'available';
}

function buildRoomReasonSummary(
  session: BaseSession,
  room: Room,
  period: Period,
  stateWithoutSession: SessionState,
  disruptions: Disruption[],
  data: DayData,
): string {
  const periodById = new Map(data.periods.map((p) => [p.id, p]));
  const baseById = new Map(data.sessions.map((s) => [s.id, s]));
  const pRange = formatPeriodRange(period);
  const reasons: string[] = [];

  if (session.needsLab && room.type !== 'lab') {
    reasons.push(`classroom (${session.subject} needs a lab)`);
  }

  const hit = isResourceDisruptedInPeriod(room.id, period, disruptions);
  if (hit) {
    const bounds = getDayBounds(data);
    const isWholeDay =
      timeToMinutes(hit.from) <= timeToMinutes(bounds.start) &&
      timeToMinutes(hit.to) >= timeToMinutes(bounds.end);
    reasons.push(isWholeDay ? 'unavailable all day' : `unavailable ${formatWindowRange(hit.from, hit.to)}`);
  }

  for (const [otherId, other] of Object.entries(stateWithoutSession)) {
    if (other.notCovered || other.period !== period.id || other.room !== room.id) continue;
    const otherBase = baseById.get(otherId);
    if (otherBase) {
      reasons.push(`occupied by ${otherBase.class} ${otherBase.subject} ${pRange}`);
    }
  }

  const keepsOwn = period.id === session.period && room.id === session.room;
  if (!keepsOwn && !room.free.includes(period.id)) {
    reasons.push(`${describeFreePeriods(room.free, periodById)}; empty is not free`);
  }

  return reasons.length > 0 ? reasons.join('; ') : 'available';
}

function explainNoSameSlot(
  session: BaseSession,
  period: Period,
  stateWithoutSession: SessionState,
  disruptions: Disruption[],
  data: DayData,
): string {
  const pRange = formatPeriodRange(period);
  const roomById = new Map(data.rooms.map((r) => [r.id, r]));
  const teacherById = new Map(data.teachers.map((t) => [t.id, t]));

  const usableRooms = data.rooms.filter((r) => {
    if (session.needsLab && r.type !== 'lab') return false;
    const res = check(session, { period: period.id, teacher: session.teacher, room: r.id }, stateWithoutSession, disruptions, data);
    // Ignore teacher violations when checking room availability alone
    return !res.some((v) => v.field === 'room' || v.code === 'CLASS_CLASH');
  });

  const usableTeachers = data.teachers.filter((t) => {
    const res = check(session, { period: period.id, teacher: t.id, room: session.room }, stateWithoutSession, disruptions, data);
    return !res.some((v) => v.field === 'teacher' || v.code === 'CLASS_CLASH');
  });

  if (usableRooms.length === 0) {
    if (session.needsLab) {
      return `Cannot be fixed at ${pRange}: no lab is free`;
    }
    const baseRoom = roomById.get(session.room);
    return `Cannot be fixed at ${pRange}: no free room is available (${baseRoom?.name ?? session.room} unavailable)`;
  }
  if (usableTeachers.length === 0) {
    const baseTeacher = teacherById.get(session.teacher);
    return `Cannot be fixed at ${pRange}: no free teacher is available (${baseTeacher?.name ?? session.teacher} unavailable)`;
  }
  return `Cannot be fixed at ${pRange}: no valid teacher and room combination exists`;
}

export function solve(
  currentState: SessionState,
  disruptions: Disruption[],
  data: DayData,
): Plan {
  const periodById = new Map(data.periods.map((p) => [p.id, p]));
  const periodIndex = new Map(data.periods.map((p, i) => [p.id, i]));
  const teacherById = new Map(data.teachers.map((t) => [t.id, t]));
  const roomById = new Map(data.rooms.map((r) => [r.id, r]));

  const affectedSessions = affected(currentState, disruptions, data);
  const affectedIdSet = new Set(affectedSessions.map((s) => s.id));

  // Earlier-changed sessions (including still-valid ones) are in scope so we can alter one ONLY if it rescues another class
  const earlierFixedIdSet = new Set<string>();
  const validEarlierFixedIdSet = new Set<string>();
  for (const base of data.sessions) {
    const cur = currentState[base.id];
    if (cur && isModifiedFromBase(cur, base)) {
      earlierFixedIdSet.add(base.id);
      if (!affectedIdSet.has(base.id) && !cur.notCovered) {
        validEarlierFixedIdSet.add(base.id);
      }
    }
  }

  const scopeSessions = data.sessions
    .filter((s) => affectedIdSet.has(s.id) || earlierFixedIdSet.has(s.id))
    .sort((a, b) => {
      const pa = periodIndex.get(a.period) ?? 0;
      const pb = periodIndex.get(b.period) ?? 0;
      if (pa !== pb) return pa - pb;
      return a.id.localeCompare(b.id);
    });

  const scopeIdSet = new Set(scopeSessions.map((s) => s.id));
  const fixedState: SessionState = {};
  for (const s of data.sessions) {
    if (!scopeIdSet.has(s.id)) {
      fixedState[s.id] = currentState[s.id] ?? {
        sessionId: s.id,
        period: s.period,
        teacher: s.teacher,
        room: s.room,
        notCovered: false,
      };
    }
  }

  // Pre-compute individual valid candidates for each scope session against fixedState + disruptions
  const candidatesBySession = new Map<string, Assignment[]>();
  const orderedPeriods = [...data.periods].sort(
    (a, b) => (periodIndex.get(a.id) ?? 0) - (periodIndex.get(b.id) ?? 0),
  );
  const orderedTeachers = [...data.teachers].sort((a, b) => a.id.localeCompare(b.id));
  const orderedRooms = [...data.rooms].sort((a, b) => a.id.localeCompare(b.id));

  for (const s of scopeSessions) {
    const baseIdx = periodIndex.get(s.period) ?? 0;
    const list: Assignment[] = [];
    const seen = new Set<string>();

    const pushIfValid = (cand: { period: string; teacher: string; room: string }) => {
      const key = `${cand.period}|${cand.teacher}|${cand.room}`;
      if (seen.has(key)) return;
      if (check(s, cand, fixedState, disruptions, data).length === 0) {
        seen.add(key);
        list.push({
          sessionId: s.id,
          period: cand.period,
          teacher: cand.teacher,
          room: cand.room,
          notCovered: false,
        });
      }
    };

    // Put "keep as is" first for earlier-fixed sessions (helps find strong bound fast)
    const cur = currentState[s.id];
    if (cur && !cur.notCovered) {
      pushIfValid({ period: cur.period, teacher: cur.teacher, room: cur.room });
    }

    for (const p of orderedPeriods) {
      const pIdx = periodIndex.get(p.id) ?? 0;
      if (pIdx < baseIdx) continue;
      for (const t of orderedTeachers) {
        // Fast pre-check for teacher before looping rooms
        if (isResourceDisruptedInPeriod(t.id, p, disruptions)) continue;
        const keepsOwnT = p.id === s.period && t.id === s.teacher;
        if (!keepsOwnT && !t.free.includes(p.id)) continue;

        for (const r of orderedRooms) {
          pushIfValid({ period: p.id, teacher: t.id, room: r.id });
        }
      }
    }

    // "Not covered" option is always available at the end
    list.push({
      sessionId: s.id,
      period: s.period,
      teacher: s.teacher,
      room: s.room,
      notCovered: true,
    });

    candidatesBySession.set(s.id, list);
  }

  let bestScore: number[] | null = null;
  let bestTieKey = '';
  let bestAssignments: SessionState = { ...currentState };

  const workingState: SessionState = { ...fixedState };
  const allSessionIds = data.sessions.map((s) => s.id);

  const search = (
    idx: number,
    pNotCovered: number,
    pMoved: number,
    pAlteredValid: number,
    pTeacherChanged: number,
    pRoomChanged: number,
    pLectureInLab: number,
  ) => {
    // Prefix pruning on strictly monotonic criteria [0..5]
    if (bestScore !== null) {
      const partial = [pNotCovered, pMoved, pAlteredValid, pTeacherChanged, pRoomChanged, pLectureInLab];
      for (let i = 0; i < partial.length; i++) {
        if (partial[i] > bestScore[i]) return;
        if (partial[i] < bestScore[i]) break;
      }
    }

    if (idx === scopeSessions.length) {
      const score = computeFullScore(
        workingState,
        data,
        validEarlierFixedIdSet,
        currentState,
        roomById,
      );
      const tieKey = buildTieKey(workingState, allSessionIds, periodIndex);
      if (
        bestScore === null ||
        compareScores(score, bestScore) < 0 ||
        (compareScores(score, bestScore) === 0 && tieKey < bestTieKey)
      ) {
        bestScore = score;
        bestTieKey = tieKey;
        bestAssignments = {};
        for (const id of allSessionIds) {
          bestAssignments[id] = { ...workingState[id] };
        }
      }
      return;
    }

    const s = scopeSessions[idx];
    const prev = currentState[s.id];
    const isValidEarlier = validEarlierFixedIdSet.has(s.id);
    const cands = candidatesBySession.get(s.id) ?? [];

    for (const cand of cands) {
      // Prune on first clash with already-placed scope sessions
      if (!cand.notCovered) {
        let clashes = false;
        for (let prevIdx = 0; prevIdx < idx; prevIdx++) {
          const otherId = scopeSessions[prevIdx].id;
          const other = workingState[otherId];
          if (!other || other.notCovered || other.period !== cand.period) continue;
          if (
            other.teacher === cand.teacher ||
            other.room === cand.room ||
            scopeSessions[prevIdx].class === s.class
          ) {
            clashes = true;
            break;
          }
        }
        if (clashes) continue;
      }

      workingState[s.id] = cand;
      const altered = isValidEarlier && prev && !sameAssignment(cand, prev) ? 1 : 0;

      if (cand.notCovered) {
        search(
          idx + 1,
          pNotCovered + 1,
          pMoved,
          pAlteredValid + altered,
          pTeacherChanged,
          pRoomChanged,
          pLectureInLab,
        );
      } else {
        const room = roomById.get(cand.room);
        const refPeriod = prev && !prev.notCovered ? prev.period : s.period;
        search(
          idx + 1,
          pNotCovered,
          pMoved + (cand.period !== refPeriod ? 1 : 0),
          pAlteredValid + altered,
          pTeacherChanged + (cand.teacher !== s.teacher ? 1 : 0),
          pRoomChanged + (cand.room !== s.room ? 1 : 0),
          pLectureInLab + (!s.needsLab && room?.type === 'lab' ? 1 : 0),
        );
      }

      delete workingState[s.id];
    }
  };

  if (scopeSessions.length === 0) {
    bestAssignments = {};
    for (const s of data.sessions) {
      bestAssignments[s.id] = { ...(currentState[s.id] ?? { sessionId: s.id, period: s.period, teacher: s.teacher, room: s.room, notCovered: false }) };
    }
    bestScore = computeFullScore(bestAssignments, data, validEarlierFixedIdSet, currentState, roomById);
    bestTieKey = buildTieKey(bestAssignments, allSessionIds, periodIndex);
  } else {
    search(0, 0, 0, 0, 0, 0, 0);
  }

  const finalScore = bestScore ?? computeFullScore(bestAssignments, data, validEarlierFixedIdSet, currentState, roomById);

  // Build rich proof cards for every session in scope (affected + earlier-changed)
  const fixes: SessionFix[] = scopeSessions.map((base) => {
    const previous = currentState[base.id] ?? {
      sessionId: base.id,
      period: base.period,
      teacher: base.teacher,
      room: base.room,
      notCovered: false,
    };
    const proposed = bestAssignments[base.id];
    const wasAffected = affectedIdSet.has(base.id);
    const wasEarlierFix = earlierFixedIdSet.has(base.id);
    const changedFromPrevious = !sameAssignment(previous, proposed);
    const isMove = !proposed.notCovered && proposed.period !== base.period;

    let earlierFixStatus: EarlierFixStatus = 'none';
    if (wasEarlierFix) {
      if (!wasAffected) {
        earlierFixStatus = changedFromPrevious ? 'altered_to_rescue' : 'still_valid';
      } else {
        earlierFixStatus = proposed.notCovered ? 'broken_uncovered' : 'broken_repaired';
      }
    }

    const othersInBest: SessionState = {};
    for (const [id, a] of Object.entries(bestAssignments)) {
      if (id !== base.id) othersInBest[id] = a;
    }

    const basePeriod = periodById.get(base.period);
    const proposedPeriod = periodById.get(proposed.period);
    const proposedTeacher = teacherById.get(proposed.teacher);
    const proposedRoom = roomById.get(proposed.room);

    // Passed checks (in words)
    const passedChecks: string[] = [];
    if (!proposed.notCovered && proposedPeriod && proposedTeacher && proposedRoom) {
      const pRange = formatPeriodRange(proposedPeriod);
      const keepsOwnT = proposed.period === base.period && proposed.teacher === base.teacher;
      const keepsOwnR = proposed.period === base.period && proposed.room === base.room;

      passedChecks.push(
        `${proposedTeacher.name} is not disrupted at ${pRange}`,
      );
      passedChecks.push(
        keepsOwnT
          ? `${proposedTeacher.name} keeps their own scheduled slot at ${pRange}`
          : `${proposedTeacher.name} is listed free at ${pRange} with no other class then`,
      );
      passedChecks.push(
        `${proposedRoom.name} is not disrupted at ${pRange}`,
      );
      passedChecks.push(
        keepsOwnR
          ? `${proposedRoom.name} keeps its own scheduled slot at ${pRange}`
          : `${proposedRoom.name} is listed free at ${pRange} and unoccupied`,
      );
      if (base.needsLab) {
        passedChecks.push(`${proposedRoom.name} is a lab (required for ${base.subject})`);
      } else if (proposedRoom.type === 'classroom') {
        passedChecks.push(`${proposedRoom.name} is a classroom (no lab room taken)`);
      }
      if (isMove && basePeriod) {
        passedChecks.push(
          `${base.class} has no other class at ${pRange} (moved later from ${formatPeriodRange(basePeriod)})`,
        );
      } else {
        passedChecks.push(`Stays in the original ${pRange} slot`);
      }
    }

    // Check why original slot couldn't be used (for moves or uncovered)
    let noSameSlotReason: string | undefined;
    if ((isMove || proposed.notCovered) && basePeriod) {
      const sameSlotValid = checkAnyInPeriod(base, basePeriod, othersInBest, disruptions, data);
      if (!sameSlotValid) {
        noSameSlotReason = explainNoSameSlot(base, basePeriod, othersInBest, disruptions, data);
      }
    }

    // Other valid single-session alternatives (ranked with the exact same comparator)
    const alternatives: CandidateOption[] = [];
    const baseIdx = periodIndex.get(base.period) ?? 0;
    for (const p of orderedPeriods) {
      if ((periodIndex.get(p.id) ?? 0) < baseIdx) continue;
      for (const t of orderedTeachers) {
        for (const r of orderedRooms) {
          if (
            !proposed.notCovered &&
            p.id === proposed.period &&
            t.id === proposed.teacher &&
            r.id === proposed.room
          ) {
            continue;
          }
          if (check(base, { period: p.id, teacher: t.id, room: r.id }, othersInBest, disruptions, data).length === 0) {
            const altState: SessionState = {
              ...othersInBest,
              [base.id]: {
                sessionId: base.id,
                period: p.id,
                teacher: t.id,
                room: r.id,
                notCovered: false,
              },
            };
            const altScore = computeFullScore(altState, data, validEarlierFixedIdSet, currentState, roomById);
            const pRange = formatPeriodRange(p);
            alternatives.push({
              period: p.id,
              teacher: t.id,
              room: r.id,
              score: altScore,
              summary: `${t.name}, ${r.name}, ${pRange}`,
              isMove: p.id !== base.period,
              teacherChanged: t.id !== base.teacher,
              roomChanged: r.id !== base.room,
            });
          }
        }
      }
    }
    alternatives.sort((a, b) => {
      const c = compareScores(a.score, b.score);
      if (c !== 0) return c;
      return `${a.period}|${a.teacher}|${a.room}`.localeCompare(`${b.period}|${b.teacher}|${b.room}`);
    });

    // Rejected options for proof card ("Why not the others?")
    const rejected: RejectedOption[] = [];
    const inspectPeriod = proposed.notCovered ? (basePeriod ?? orderedPeriods[0]) : (proposedPeriod ?? basePeriod ?? orderedPeriods[0]);
    const inspectRoom = proposed.notCovered ? base.room : proposed.room;
    const inspectTeacher = proposed.notCovered ? base.teacher : proposed.teacher;

    if (inspectPeriod) {
      // Evaluate every other teacher at inspectPeriod (and basePeriod if moved)
      const teacherPeriods =
        isMove && basePeriod && basePeriod.id !== inspectPeriod.id
          ? [basePeriod, inspectPeriod]
          : [inspectPeriod];

      for (const p of teacherPeriods) {
        const pRange = formatPeriodRange(p);
        for (const t of data.teachers) {
          if (!proposed.notCovered && p.id === proposed.period && t.id === proposed.teacher) continue;
          const roomToTest = p.id === base.period ? base.room : inspectRoom;
          const v = check(base, { period: p.id, teacher: t.id, room: roomToTest }, othersInBest, disruptions, data)
            .filter((item) => item.field === 'teacher');
          if (v.length > 0) {
            rejected.push({
              kind: 'teacher',
              id: t.id,
              period: p.id,
              label: `${t.name} (${pRange})`,
              reason: buildTeacherReasonSummary(base, t, p, othersInBest, disruptions, data),
              codes: v.map((item) => item.code),
            });
          }
        }
      }

      // Evaluate every room at basePeriod (always instructive when moved/uncovered/room changed) and inspectPeriod
      const roomPeriods =
        isMove && basePeriod && basePeriod.id !== inspectPeriod.id
          ? [basePeriod, inspectPeriod]
          : [inspectPeriod];
      const seenRoomRejects = new Set<string>();

      for (const p of roomPeriods) {
        const pRange = formatPeriodRange(p);
        for (const r of data.rooms) {
          if (!proposed.notCovered && p.id === proposed.period && r.id === proposed.room) continue;
          const key = `${p.id}:${r.id}`;
          if (seenRoomRejects.has(key)) continue;
          const teacherToTest = p.id === base.period ? base.teacher : inspectTeacher;
          const v = check(base, { period: p.id, teacher: teacherToTest, room: r.id }, othersInBest, disruptions, data)
            .filter((item) => item.field === 'room');
          if (v.length > 0) {
            seenRoomRejects.add(key);
            rejected.push({
              kind: 'room',
              id: r.id,
              period: p.id,
              label: `${r.name} (${pRange})`,
              reason: buildRoomReasonSummary(base, r, p, othersInBest, disruptions, data),
              codes: v.map((item) => item.code),
            });
          }
        }
      }

      // Evaluate other periods where class clashes or cannot move earlier
      for (const p of orderedPeriods) {
        if (!proposed.notCovered && p.id === proposed.period) continue;
        const pRange = formatPeriodRange(p);
        const pIdx = periodIndex.get(p.id) ?? 0;
        if (pIdx < baseIdx) {
          rejected.push({
            kind: 'period',
            id: p.id,
            period: p.id,
            label: `${pRange}`,
            reason: `Cannot move earlier than ${basePeriod ? formatPeriodRange(basePeriod) : base.period}`,
            codes: ['EARLIER_PERIOD'],
          });
          continue;
        }
        if (p.id === base.period && (isMove || proposed.notCovered)) {
          rejected.push({
            kind: 'period',
            id: p.id,
            period: p.id,
            label: `${pRange}`,
            reason: noSameSlotReason ?? `No valid teacher and room combination at ${pRange}`,
            codes: ['ROOM_NOT_FREE'],
          });
          continue;
        }
        const hasValidInP = checkAnyInPeriod(base, p, othersInBest, disruptions, data);
        if (!hasValidInP) {
          const classClash = Object.entries(othersInBest).find(([oid, o]) => {
            if (o.notCovered || o.period !== p.id) return false;
            const ob = data.sessions.find((x) => x.id === oid);
            return ob?.class === base.class;
          });
          const reason = classClash
            ? `${base.class} already has ${data.sessions.find((x) => x.id === classClash[0])?.subject ?? classClash[0]} at ${pRange}`
            : explainNoSameSlot(base, p, othersInBest, disruptions, data);
          rejected.push({
            kind: 'period',
            id: p.id,
            period: p.id,
            label: `${pRange}`,
            reason,
            codes: classClash ? ['CLASS_CLASH'] : ['TEACHER_NOT_FREE'],
          });
        }
      }
    }

    // When uncovered, give an explicit reason for EVERY teacher (at the session's original period & later periods)
    const uncoveredReasons: TeacherReason[] = [];
    if (proposed.notCovered) {
      const candidatePeriods = orderedPeriods.filter((p) => (periodIndex.get(p.id) ?? 0) >= baseIdx);
      for (const t of data.teachers) {
        const parts = candidatePeriods.map((p) => {
          const pRange = formatPeriodRange(p);
          const detail = buildTeacherReasonSummary(base, t, p, othersInBest, disruptions, data);
          return `${pRange}: ${detail}`;
        });
        uncoveredReasons.push({
          teacherId: t.id,
          teacherName: t.name,
          reason: parts.join(' | '),
        });
      }
    }

    const needsExpertiseConfirm =
      !proposed.notCovered && proposed.teacher !== base.teacher;

    return {
      sessionId: base.id,
      base,
      previous,
      proposed,
      wasAffected,
      wasEarlierFix,
      earlierFixStatus,
      isMove,
      changedFromPrevious,
      noSameSlotReason,
      passedChecks,
      alternatives,
      rejected,
      uncoveredReasons,
      needsExpertiseConfirm,
    };
  });

  return {
    assignments: bestAssignments,
    affectedSessionIds: affectedSessions.map((s) => s.id),
    fixes,
    score: finalScore,
    tieKey: bestTieKey,
  };
}

function checkAnyInPeriod(
  session: BaseSession,
  period: Period,
  stateWithoutSession: SessionState,
  disruptions: Disruption[],
  data: DayData,
): boolean {
  for (const t of data.teachers) {
    for (const r of data.rooms) {
      if (check(session, { period: period.id, teacher: t.id, room: r.id }, stateWithoutSession, disruptions, data).length === 0) {
        return true;
      }
    }
  }
  return false;
}

export function runStressTest(
  currentState: SessionState,
  existingDisruptions: Disruption[],
  data: DayData,
): StressTestItem[] {
  const bounds = getDayBounds(data);
  const items: StressTestItem[] = [];
  const baseById = new Map(data.sessions.map((s) => [s.id, s]));

  const resources: Array<{ id: string; name: string; type: 'teacher' | 'room' }> = [
    ...data.teachers.map((t) => ({ id: t.id, name: t.name, type: 'teacher' as const })),
    ...data.rooms.map((r) => ({ id: r.id, name: r.name, type: 'room' as const })),
  ];

  for (const res of resources) {
    const hypothetical: Disruption[] = [
      ...existingDisruptions,
      { resourceId: res.id, from: bounds.start, to: bounds.end },
    ];

    const aff = affected(currentState, hypothetical, data);
    // Filter to sessions newly affected by adding this resource failure (exclude already-uncovered sessions)
    const newlyAffected = aff.filter((s) => !currentState[s.id]?.notCovered);
    if (newlyAffected.length === 0) {
      items.push({
        resourceId: res.id,
        resourceName: res.name,
        resourceType: res.type,
        status: 'no_impact',
        summary: 'No impact',
        affectedClasses: [],
        uncoveredClasses: [],
        movedClasses: [],
      });
      continue;
    }

    const plan = solve(currentState, hypothetical, data);
    const newlyUncovered: string[] = [];
    const newlyMoved: string[] = [];

    for (const s of data.sessions) {
      const before = currentState[s.id];
      const after = plan.assignments[s.id];
      const label = `${s.class} ${s.subject}`;
      if (after.notCovered && !before?.notCovered) {
        newlyUncovered.push(label);
      } else if (!after.notCovered && before && !before.notCovered && after.period !== before.period) {
        newlyMoved.push(label);
      }
    }

    const affectedClasses = newlyAffected.map((s) => `${baseById.get(s.id)?.class ?? s.class} ${s.subject}`);

    if (newlyUncovered.length > 0) {
      items.push({
        resourceId: res.id,
        resourceName: res.name,
        resourceType: res.type,
        status: 'cannot_cover',
        summary: `Cannot cover: ${newlyUncovered.join(', ')}`,
        affectedClasses,
        uncoveredClasses: newlyUncovered,
        movedClasses: newlyMoved,
      });
    } else if (newlyMoved.length > 0) {
      items.push({
        resourceId: res.id,
        resourceName: res.name,
        resourceType: res.type,
        status: 'needs_move',
        summary: `Needs a move: ${newlyMoved.join(', ')}`,
        affectedClasses,
        uncoveredClasses: [],
        movedClasses: newlyMoved,
      });
    } else {
      items.push({
        resourceId: res.id,
        resourceName: res.name,
        resourceType: res.type,
        status: 'covered',
        summary: `Covered (${affectedClasses.join(', ')})`,
        affectedClasses,
        uncoveredClasses: [],
        movedClasses: [],
      });
    }
  }

  return items;
}
