export interface Period {
  id: string;
  start: string; // "HH:MM"
  end: string; // "HH:MM"
}

export interface Teacher {
  id: string;
  name: string;
  free: string[]; // Period IDs
}

export type RoomType = 'classroom' | 'lab';

export interface Room {
  id: string;
  name: string;
  type: RoomType;
  free: string[]; // Period IDs
}

export interface BaseSession {
  id: string;
  period: string;
  class: string;
  subject: string;
  teacher: string;
  room: string;
  needsLab: boolean;
}

export interface DayData {
  periods: Period[];
  teachers: Teacher[];
  rooms: Room[];
  sessions: BaseSession[];
}

export interface Disruption {
  resourceId: string;
  from: string; // "HH:MM"
  to: string; // "HH:MM"
}

export interface Assignment {
  sessionId: string;
  period: string;
  teacher: string;
  room: string;
  notCovered: boolean;
}

export type SessionState = Record<string, Assignment>;

export type ViolationCode =
  | 'UNKNOWN_RESOURCE'
  | 'DISRUPTED_TEACHER'
  | 'DISRUPTED_ROOM'
  | 'TEACHER_CLASH'
  | 'ROOM_CLASH'
  | 'CLASS_CLASH'
  | 'NEEDS_LAB'
  | 'TEACHER_NOT_FREE'
  | 'ROOM_NOT_FREE'
  | 'EARLIER_PERIOD'
  | 'NOT_COVERED';

export interface Violation {
  code: ViolationCode;
  sessionId: string;
  message: string;
  field?: 'period' | 'teacher' | 'room';
}

export type EarlierFixStatus =
  | 'none'
  | 'still_valid'
  | 'broken_repaired'
  | 'broken_uncovered'
  | 'altered_to_rescue';

export interface CandidateOption {
  period: string;
  teacher: string;
  room: string;
  score: number[];
  summary: string;
  isMove: boolean;
  teacherChanged: boolean;
  roomChanged: boolean;
}

export interface RejectedOption {
  kind: 'teacher' | 'room' | 'period';
  id: string;
  label: string;
  period?: string;
  reason: string;
  codes: ViolationCode[];
}

export interface TeacherReason {
  teacherId: string;
  teacherName: string;
  reason: string;
}

export interface SessionFix {
  sessionId: string;
  base: BaseSession;
  previous: Assignment;
  proposed: Assignment;
  wasAffected: boolean;
  wasEarlierFix: boolean;
  earlierFixStatus: EarlierFixStatus;
  isMove: boolean;
  changedFromPrevious: boolean;
  noSameSlotReason?: string;
  passedChecks: string[];
  alternatives: CandidateOption[];
  rejected: RejectedOption[];
  uncoveredReasons: TeacherReason[];
  needsExpertiseConfirm: boolean;
}

export interface Plan {
  assignments: SessionState;
  affectedSessionIds: string[];
  fixes: SessionFix[];
  score: number[];
  tieKey: string;
}

export interface StressTestItem {
  resourceId: string;
  resourceName: string;
  resourceType: 'teacher' | 'room';
  status: 'no_impact' | 'covered' | 'needs_move' | 'cannot_cover';
  summary: string;
  affectedClasses: string[];
  uncoveredClasses: string[];
  movedClasses: string[];
}

export interface Notice {
  className: string;
  sessionIds: string[];
  text: string;
  isUpdated: boolean;
  hasUncovered: boolean;
  hasMove: boolean;
  whatsappUrl: string;
}
