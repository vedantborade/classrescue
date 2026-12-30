import { formatWindowRange, timeToMinutes } from '@/lib/engine/solve';
import type { DayData, Room, Teacher } from '@/lib/engine/types';
import type { ParseResult } from './schema';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getDayBounds(data: DayData): { start: string; end: string } {
  const byStart = [...data.periods].sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start));
  const byEnd = [...data.periods].sort((a, b) => timeToMinutes(b.end) - timeToMinutes(a.end));
  return {
    start: byStart[0]?.start ?? '10:00',
    end: byEnd[0]?.end ?? '13:00',
  };
}

function normalizeHour(hour: number, minute: number, meridiem?: string): string {
  let h = hour;
  if (meridiem) {
    const m = meridiem.toLowerCase();
    if (m === 'pm' && h >= 1 && h <= 11) h += 12;
    if (m === 'am' && h === 12) h = 0;
  } else if (h >= 1 && h <= 6) {
    // Spec rule: hours 1 to 6 mean PM
    h += 12;
  }
  const clampedH = Math.max(0, Math.min(23, h));
  const clampedM = Math.max(0, Math.min(59, minute));
  return `${String(clampedH).padStart(2, '0')}:${String(clampedM).padStart(2, '0')}`;
}

function parseTimeToken(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return normalizeHour(hour, minute, m[3]);
}

function parseTimeWindow(
  clause: string,
  bounds: { start: string; end: string },
): { from: string; to: string } | null {
  const text = clause.toLowerCase();

  // Explicit range: "11 to 1", "11-12", "11:00 - 12:30", "11 se 1", "11 te 1", "between 11 and 1"
  const rangeMatch = text.match(
    /(?:from|between)?\s*\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:to|till|until|and|se|te|[-–—])\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i,
  );
  if (rangeMatch) {
    // Guard against matching room numbers like "room 302" or "lab 2 - down"
    const a = Number(rangeMatch[1].replace(/:.*/, '').replace(/[^\d]/g, ''));
    const b = Number(rangeMatch[2].replace(/:.*/, '').replace(/[^\d]/g, ''));
    if (a <= 23 && b <= 23) {
      const from = parseTimeToken(rangeMatch[1]);
      const to = parseTimeToken(rangeMatch[2]);
      if (from && to && timeToMinutes(from) < timeToMinutes(to)) {
        return { from, to };
      }
    }
  }

  // "will only come after X" / "arrive after X" / "only after X" / "available from X" / "not before X" / "X nantar yeil"
  // Guard against negated absence phrasing like "won't be there post 11" or "not available after 11".
  const isNegatedBefore = /(?:won'?t|will\s+not|not|cannot|can'?t|nahi|nhi|never)\s+(?:be\s+(?:here|there|available|in|back)|come|arrive|reach|join)\s+(?:after|post|from|at|by)\s+(\d{1,2})/i.test(
    text,
  );
  if (!isNegatedBefore) {
    const arriveAfterMatch = text.match(
      /(?:will\s+)?(?:only\s+)?(?:come|arrive|reach|join|be\s+(?:here|there|available|in|back)|available|back|present)\s+(?:after|post|from|at|by)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i,
    );
    if (arriveAfterMatch) {
      const t = parseTimeToken(arriveAfterMatch[1]);
      if (t) return { from: bounds.start, to: t };
    }
  }
  const notBeforeMatch = text.match(/\b(?:not\s+before|only\s+after|only\s+from)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i);
  if (notBeforeMatch) {
    const t = parseTimeToken(notBeforeMatch[1]);
    if (t) return { from: bounds.start, to: t };
  }
  const marathiArriveMatch = text.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:nantar|nanter|ke\s+baad)\s+(?:yeil|yenaar|aayenge|aayega|aayegi|pochtil)\b/i);
  if (marathiArriveMatch) {
    const t = parseTimeToken(marathiArriveMatch[1]);
    if (t) return { from: bounds.start, to: t };
  }

  // "till / until / before / up to X" = unavailable from start until X
  const untilMatch = text.match(
    /\b(?:till|until|before|up\s*to|upto|by)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i,
  );
  if (untilMatch) {
    const t = parseTimeToken(untilMatch[1]);
    if (t) return { from: bounds.start, to: t };
  }
  const localUntilMatch = text.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:tak|paryant|पर्यंत)\b/i);
  if (localUntilMatch) {
    const t = parseTimeToken(localUntilMatch[1]);
    if (t) return { from: bounds.start, to: t };
  }

  // "after / post / from / starting / since X" or "X onwards" = unavailable from X to end
  const afterMatch = text.match(
    /\b(?:after|post|from|starting|since|beyond)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i,
  );
  if (afterMatch) {
    const t = parseTimeToken(afterMatch[1]);
    if (t) return { from: t, to: bounds.end };
  }
  const onwardsMatch = text.match(
    /\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:onwards?|onward|se|pasun|nantar|nanter|ke\s+baad|पासून|नंतर)\b/i,
  );
  if (onwardsMatch) {
    const t = parseTimeToken(onwardsMatch[1]);
    if (t) return { from: t, to: bounds.end };
  }

  // Single hour explicitly marked am/pm or with colon: "at 11:00"
  const singleTime = text.match(/\b(?:at|@)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i);
  if (singleTime) {
    const t = parseTimeToken(singleTime[1]);
    if (t) {
      const endMins = Math.min(timeToMinutes(bounds.end), timeToMinutes(t) + 60);
      const eh = String(Math.floor(endMins / 60)).padStart(2, '0');
      const em = String(endMins % 60).padStart(2, '0');
      return { from: t, to: `${eh}:${em}` };
    }
  }

  // Whole day indicators (English, Hindi, Marathi, romanized)
  if (
    /\b(?:today|todays|today's|whole\s+day|all\s+day|full\s+day|entire\s+day|aaj|aajcha|aajchi|aajche|divasbhar|poora\s+din|pura\s+din|saara\s+din)\b/i.test(
      text,
    ) ||
    /(?:आज|आजचा|आजची|संपूर्ण\s*दिवस|पूर्ण\s*दिवस|दिवसभर|पूरा\s*दिन)/.test(clause)
  ) {
    return { from: bounds.start, to: bounds.end };
  }

  return null;
}

function matchTeachers(clause: string, teachers: Teacher[]): Teacher[] {
  const lower = clause.toLowerCase();
  const matched: Teacher[] = [];
  for (const t of teachers) {
    const namePat = new RegExp(`\\b${escapeRegex(t.name.toLowerCase())}\\b`, 'i');
    const idPat = new RegExp(`\\b${escapeRegex(t.id.toLowerCase())}\\b`, 'i');
    if (namePat.test(lower) || idPat.test(lower)) {
      matched.push(t);
    }
  }
  return matched;
}

function matchRooms(clause: string, rooms: Room[]): Room[] {
  const lower = clause.toLowerCase();
  const matched: Room[] = [];
  for (const r of rooms) {
    const nameLower = r.name.toLowerCase();
    const compactName = nameLower.replace(/\s+/g, '');
    const idLower = r.id.toLowerCase();

    const patterns = [
      new RegExp(`\\b${escapeRegex(nameLower)}\\b`, 'i'),
      new RegExp(`\\b${escapeRegex(compactName)}\\b`, 'i'),
      new RegExp(`\\b${escapeRegex(idLower)}\\b`, 'i'),
    ];

    // Match bare 3+ digit room number (e.g. "302" for "Room 302") without matching period hours like "2"
    const numMatch = r.name.match(/\b(\d{2,4})\b/);
    if (numMatch && r.type === 'classroom') {
      patterns.push(new RegExp(`\\b${escapeRegex(numMatch[1])}\\b`, 'i'));
    }

    // Flexible whitespace for e.g. "lab  2" or "room-302"
    const flexName = escapeRegex(nameLower).replace(/\s+/g, '[\\s\\-_]*');
    patterns.push(new RegExp(`\\b${flexName}\\b`, 'i'));

    if (patterns.some((p) => p.test(lower))) {
      matched.push(r);
    }
  }
  return matched;
}

function detectUnknownTeacherName(clause: string): string | null {
  // Patterns like "Sharma sir", "Prof. Verma", "Mehta madam", "Dr. Rao"
  const afterTitle = clause.match(/\b(?:prof\.?|professor|mr\.?|mrs\.?|ms\.?|dr\.?|teacher)\s+([A-Z][a-zA-Z]{2,})\b/);
  if (afterTitle) return afterTitle[1];
  const beforeTitle = clause.match(/\b([A-Z][a-zA-Z]{2,})\s+(?:sir|ma'?am|madam|mam|miss|prof|teacher)\b/i);
  if (beforeTitle) {
    const word = beforeTitle[1];
    const ignore = new Set(['the', 'our', 'new', 'this', 'that', 'one', 'my', 'your', 'any', 'some', 'class', 'math', 'maths', 'dsa', 'dbms']);
    if (!ignore.has(word.toLowerCase())) return word;
  }
  // Pattern: "<CapitalizedName> is absent / on leave / not coming"
  const subjectMatch = clause.match(/^\s*([A-Z][a-zA-Z]{2,})\s+(?:is|won't|will|not|has|cannot|can't)\b/);
  if (subjectMatch) {
    const word = subjectMatch[1];
    const ignore = new Set([
      'room', 'lab', 'class', 'period', 'today', 'tomorrow', 'everyone', 'nobody', 'someone',
      'please', 'sorry', 'teacher', 'faculty', 'professor', 'students', 'lecture', 'session',
      'power', 'wifi', 'internet', 'projector', 'system', 'systems', 'computer', 'computers',
      'electricity', 'network', 'building', 'floor',
    ]);
    if (!ignore.has(word.toLowerCase())) return word;
  }
  return null;
}

function detectUnknownRoom(clause: string): string | null {
  const m = clause.match(/\b((?:room|rm|lab|hall)\s*[-]?\s*\d+[a-z]?)\b/i);
  return m ? m[1] : null;
}

function hasDisruptionCue(text: string): boolean {
  return /\b(?:leave|absent|sick|ill|unwell|down|band|closed|locked|broken|out|off|not\s+(?:coming|available|there|here|working|well|feeling)|won'?t\s+(?:be|come|make|take)|cannot\s+(?:come|take)|can'?t\s+(?:come|take)|only\s+come|arrive|reach|delay|late|issue|problem|fault|repair|maintenance|cancel|unavailable|holiday|emergency|meeting|busy|nahi|nhi|aaj|sutty|sutti|chutti|chhutti|gayab|kharab)\b/i.test(
    text,
  ) || /(?:बंद|सुट्टी|नाही|गैरहजर|आजारी|छुट्टी|नहीं|खराब)/.test(text);
}

function buildTimeOptions(data: DayData): string[] {
  const opts = ['All day'];
  for (const p of data.periods.slice(0, 3)) {
    const startH = p.start.split(':')[0];
    const hNum = Number(startH);
    const shortH = hNum % 12 === 0 ? 12 : hNum % 12;
    opts.push(`After ${shortH}`);
  }
  return opts.slice(0, 4);
}

function splitClauses(message: string): string[] {
  // Don't split on "and" when it sits between "between X and Y"
  const protectedMsg = message.replace(/\bbetween\s+(\d{1,2}(?::\d{2})?)\s+and\s+(\d{1,2}(?::\d{2})?)/gi, 'between $1 __AND__ $2');
  const raw = protectedMsg
    .split(/\s*(?:,|;|&|\+|\band\b|\balso\b|\baur\b|\bani\b|आणि|और)\s*/i)
    .map((part) => part.replace(/__AND__/g, 'and').trim())
    .filter(Boolean);
  return raw.length > 0 ? raw : [message.trim()];
}

function formatUnderstoodList(
  disruptions: { resourceId: string; from: string; to: string }[],
  data: DayData,
): string {
  const bounds = getDayBounds(data);
  const nameById = new Map<string, string>([
    ...data.teachers.map((t) => [t.id, t.name] as [string, string]),
    ...data.rooms.map((r) => [r.id, r.name] as [string, string]),
  ]);

  return disruptions
    .map((d) => {
      const name = nameById.get(d.resourceId) ?? d.resourceId;
      const isAllDay =
        timeToMinutes(d.from) <= timeToMinutes(bounds.start) &&
        timeToMinutes(d.to) >= timeToMinutes(bounds.end);
      return isAllDay
        ? `${name} unavailable all day (${formatWindowRange(d.from, d.to)})`
        : `${name} unavailable ${formatWindowRange(d.from, d.to)}`;
    })
    .join('; ');
}

export function parseOffline(message: string, data: DayData): ParseResult {
  const trimmed = message.trim();
  if (!trimmed) {
    return {
      kind: 'unsupported',
      disruptions: [],
      understoodAs: 'Empty message.',
      parser: 'offline',
    };
  }

  const bounds = getDayBounds(data);

  // If this is a clarification follow-up ("<original> — <selected option>"),
  // parse the combined message first, but prioritize the option segment for resolving ambiguity.
  const clarParts = trimmed.split(/\s+—\s+/);
  const hasClarificationFollowup = clarParts.length > 1;
  const optionSegment = hasClarificationFollowup ? clarParts.slice(1).join(' ') : '';
  const clauses = splitClauses(hasClarificationFollowup ? trimmed.replace(/\s+—\s+/g, ', ') : trimmed);

  interface ClauseInfo {
    text: string;
    resources: string[];
    window: { from: string; to: string } | null;
  }

  const parsedClauses: ClauseInfo[] = clauses.map((c) => {
    const tMatches = matchTeachers(c, data.teachers).map((t) => t.id);
    const rMatches = matchRooms(c, data.rooms).map((r) => r.id);
    const window = parseTimeWindow(c, bounds);
    return {
      text: c,
      resources: [...new Set([...tMatches, ...rMatches])],
      window,
    };
  });

  // Fallback window from the whole message (e.g., "Patil and Joshi are on leave today")
  const globalWindow =
    parsedClauses.find((c) => c.window !== null)?.window ?? parseTimeWindow(trimmed, bounds);

  // Only inherit globalWindow for a clause if that clause has a resource with NO explicit verb/time
  // (e.g. "Patil" in "Patil and Joshi are absent today"), OR if this is a clarification follow-up!
  const effectiveDisruptions: { resourceId: string; from: string; to: string }[] = [];
  const missingTimeResources: string[] = [];

  for (const c of parsedClauses) {
    if (c.resources.length === 0) continue;
    const w = c.window ?? (hasClarificationFollowup || !hasDisruptionCue(c.text) ? globalWindow : null);
    if (!w) {
      missingTimeResources.push(...c.resources);
      continue;
    }
    for (const rid of c.resources) {
      if (!effectiveDisruptions.some((d) => d.resourceId === rid && d.from === w.from && d.to === w.to)) {
        effectiveDisruptions.push({ resourceId: rid, from: w.from, to: w.to });
      }
    }
  }

  const nameById = new Map<string, string>([
    ...data.teachers.map((t) => [t.id, t.name] as [string, string]),
    ...data.rooms.map((r) => [r.id, r.name] as [string, string]),
  ]);

  // If clarification follow-up resolved at least one specific resource + time, return it cleanly!
  if (hasClarificationFollowup && effectiveDisruptions.length > 0 && optionSegment.length > 0) {
    return {
      kind: 'disruption',
      disruptions: effectiveDisruptions,
      understoodAs: formatUnderstoodList(effectiveDisruptions, data),
      parser: 'offline',
    };
  }

  // Check if any clause has a known resource missing a time window
  if (missingTimeResources.length > 0 && effectiveDisruptions.length === 0) {
    const names = [...new Set(missingTimeResources)].map((id) => nameById.get(id) ?? id).join(', ');
    return {
      kind: 'clarify',
      disruptions: [],
      question: `From when is ${names} unavailable?`,
      options: buildTimeOptions(data),
      understoodAs: `Recognized ${names}, but no time window was specified.`,
      parser: 'offline',
    };
  }

  // If we got clean disruptions, double check we didn't ignore an unknown teacher or unknown room in the same text
  if (effectiveDisruptions.length > 0) {
    return {
      kind: 'disruption',
      disruptions: effectiveDisruptions,
      understoodAs: formatUnderstoodList(effectiveDisruptions, data),
      parser: 'offline',
    };
  }

  // No specific resource matched — check for ambiguous "the lab" / "the room"
  const lowerAll = trimmed.toLowerCase();
  const labs = data.rooms.filter((r) => r.type === 'lab');
  const classrooms = data.rooms.filter((r) => r.type === 'classroom');

  if (/\blabs?\b/i.test(lowerAll) && labs.length > 0) {
    const unknownLab = detectUnknownRoom(trimmed);
    if (unknownLab) {
      return {
        kind: 'clarify',
        disruptions: [],
        question: `I don't recognize "${unknownLab}". Available rooms are ${data.rooms.map((r) => r.name).join(', ')}. Which room did you mean?`,
        options: data.rooms.slice(0, 4).map((r) => r.name),
        understoodAs: `Unknown room "${unknownLab}".`,
        parser: 'offline',
      };
    }
    const timeGiven = parseTimeWindow(trimmed, bounds);
    if (timeGiven) {
      const rangeLabel =
        timeToMinutes(timeGiven.from) <= timeToMinutes(bounds.start) &&
        timeToMinutes(timeGiven.to) >= timeToMinutes(bounds.end)
          ? 'today'
          : formatWindowRange(timeGiven.from, timeGiven.to);
      return {
        kind: 'clarify',
        disruptions: [],
        question: `Which lab is affected (${rangeLabel})?`,
        options: labs.slice(0, 4).map((l) => l.name),
        understoodAs: `Lab disruption mentioned (${rangeLabel}), but which lab is unclear.`,
        parser: 'offline',
      };
    }
    // Missing both which lab AND from when (e.g. Test 5: "the lab is not working")
    const comboOpts: string[] = [];
    for (const l of labs.slice(0, 2)) {
      comboOpts.push(`${l.name} — today`);
    }
    for (const l of labs.slice(0, 2)) {
      const p2 = data.periods[1];
      if (p2) {
        const h = Number(p2.start.split(':')[0]);
        comboOpts.push(`${l.name} — after ${h % 12 === 0 ? 12 : h % 12}`);
      }
    }
    return {
      kind: 'clarify',
      disruptions: [],
      question: 'Which lab is affected, and from when?',
      options: comboOpts.slice(0, 4),
      understoodAs: 'A lab issue was mentioned, but neither the lab nor the time is clear.',
      parser: 'offline',
    };
  }

  // Check unknown room name/number
  const unknownRoom = detectUnknownRoom(trimmed);
  if (unknownRoom) {
    return {
      kind: 'clarify',
      disruptions: [],
      question: `I don't recognize "${unknownRoom}". Known rooms are: ${data.rooms.map((r) => r.name).join(', ')}. Which room did you mean?`,
      options: data.rooms.slice(0, 4).map((r) => r.name),
      understoodAs: `Unknown room "${unknownRoom}".`,
      parser: 'offline',
    };
  }

  if (/\b(?:room|classroom)\b/i.test(lowerAll) && classrooms.length > 0) {
    return {
      kind: 'clarify',
      disruptions: [],
      question: 'Which room is affected, and from when?',
      options: classrooms.slice(0, 4).map((r) => `${r.name} — today`),
      understoodAs: 'A room issue was mentioned, but the room number is unclear.',
      parser: 'offline',
    };
  }

  // Check unknown teacher name (e.g. Test 6: "Sharma sir is absent today")
  const unknownTeacher = detectUnknownTeacherName(trimmed);
  if (unknownTeacher) {
    const teacherNames = data.teachers.map((t) => t.name).join(', ');
    return {
      kind: 'clarify',
      disruptions: [],
      question: `"${unknownTeacher}" is not in today's timetable. Known teachers are: ${teacherNames}. Who did you mean?`,
      options: data.teachers.slice(0, 4).map((t) => t.name),
      understoodAs: `Unknown teacher "${unknownTeacher}". Known teachers: ${teacherNames}.`,
      parser: 'offline',
    };
  }

  // Generic disruption cue with no name/room
  if (hasDisruptionCue(trimmed)) {
    return {
      kind: 'clarify',
      disruptions: [],
      question: 'Which teacher or room is unavailable, and for what time?',
      options: [
        ...data.teachers.slice(0, 2).map((t) => `${t.name} — today`),
        ...labs.slice(0, 2).map((l) => `${l.name} — today`),
      ].slice(0, 4),
      understoodAs: 'Could not identify a teacher or room in the message.',
      parser: 'offline',
    };
  }

  return {
    kind: 'unsupported',
    disruptions: [],
    understoodAs: 'Try naming a teacher or room and a time (for example: "Patil sir is on leave after 11").',
    parser: 'offline',
  };
}
