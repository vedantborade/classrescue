import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import rawToday from '@/data/today.json';
import { buildNotices } from '@/lib/engine/notice';
import {
  check,
  createBaseState,
  runStressTest,
  solve,
} from '@/lib/engine/solve';
import type { DayData, Disruption, SessionState } from '@/lib/engine/types';
import { validate } from '@/lib/engine/validate';

const today = rawToday as DayData;

function applyStep(
  state: SessionState,
  disruptions: Disruption[],
  added: Disruption[],
  data: DayData,
) {
  const nextDisruptions = [...disruptions, ...added];
  const plan = solve(state, nextDisruptions, data);
  const violations = validate(plan.assignments, nextDisruptions, data);
  return { nextDisruptions, plan, violations };
}

describe('ClassRescue engine — architectural independence', () => {
  it('validate.ts does not import anything from solve.ts', () => {
    const src = readFileSync(path.resolve(__dirname, '../lib/engine/validate.ts'), 'utf8');
    expect(src).not.toMatch(/from\s+['"]\.\/solve['"]/);
    expect(src).not.toMatch(/from\s+['"]@\/lib\/engine\/solve['"]/);
  });

  it('base timetable has 0 violations with no disruptions', () => {
    const state = createBaseState(today);
    expect(validate(state, [], today)).toEqual([]);
  });
});

describe('ClassRescue engine — acceptance tests 1–4 in sequence', () => {
  it('runs the cumulative 4-step disruption sequence accurately', () => {
    const state0 = createBaseState(today);

    // 1. Patil sir is on leave after 11 (11:00–13:00)
    const step1 = applyStep(
      state0,
      [],
      [{ resourceId: 'patil', from: '11:00', to: '13:00' }],
      today,
    );
    expect(step1.violations).toEqual([]);
    expect(step1.plan.affectedSessionIds).toEqual(['s3']); // only SY-B DSA 11–12
    expect(step1.plan.assignments.s3).toMatchObject({
      period: 'P2',
      teacher: 'joshi',
      room: 'r302',
      notCovered: false,
    });
    const fix1 = step1.plan.fixes.find((f) => f.sessionId === 's3')!;
    expect(fix1.alternatives.some((a) => a.teacher === 'deshmukh' && a.room === 'r302' && a.period === 'P2')).toBe(true);
    expect(fix1.rejected.some((r) => r.kind === 'room' && r.id === 'r301')).toBe(true);
    expect(fix1.needsExpertiseConfirm).toBe(true);

    const notices1 = buildNotices(step1.plan.fixes, step1.plan.assignments, new Set(), today);
    expect(notices1).toHaveLength(1);
    expect(notices1[0].className).toBe('SY-B');
    expect(notices1[0].text.length).toBeLessThan(300);
    expect(notices1[0].text).toContain('Prof. Joshi');
    expect(notices1[0].isUpdated).toBe(false);

    // 2. Lab 2 PCs are down today (10:00–13:00)
    const step2 = applyStep(
      step1.plan.assignments,
      step1.nextDisruptions,
      [{ resourceId: 'lab2', from: '10:00', to: '13:00' }],
      today,
    );
    expect(step2.violations).toEqual([]);
    expect(step2.plan.affectedSessionIds).toEqual(['s2']); // SY-A DBMS Lab
    expect(step2.plan.assignments.s2).toMatchObject({
      period: 'P3',
      teacher: 'kulkarni',
      room: 'lab1',
      notCovered: false,
    });
    const fix2 = step2.plan.fixes.find((f) => f.sessionId === 's2')!;
    expect(fix2.isMove).toBe(true);
    expect(fix2.noSameSlotReason?.toLowerCase()).toContain('no lab is free');
    const fix1AfterStep2 = step2.plan.fixes.find((f) => f.sessionId === 's3')!;
    expect(fix1AfterStep2.earlierFixStatus).toBe('still_valid');
    expect(step2.plan.assignments.s3).toEqual(step1.plan.assignments.s3);

    // 11. Override checks on the fix cards after tests 1 and 2
    // DBMS Lab into Lab 1 at 11–12 -> blocked
    const othersForS2 = { ...step2.plan.assignments };
    delete othersForS2.s2;
    const overrideLab1 = check(
      today.sessions.find((s) => s.id === 's2')!,
      { period: 'P2', teacher: 'kulkarni', room: 'lab1' },
      othersForS2,
      step2.nextDisruptions,
      today,
    );
    expect(overrideLab1.some((v) => v.code === 'ROOM_NOT_FREE')).toBe(true);

    // SY-B DSA into Room 301 -> blocked (not listed free)
    const othersForS3 = { ...step2.plan.assignments };
    delete othersForS3.s3;
    const overrideR301 = check(
      today.sessions.find((s) => s.id === 's3')!,
      { period: 'P2', teacher: 'joshi', room: 'r301' },
      othersForS3,
      step2.nextDisruptions,
      today,
    );
    expect(overrideR301.some((v) => v.code === 'ROOM_NOT_FREE')).toBe(true);

    // 12. Stress test after tests 1 and 2: Lab 1 is the ONLY single failure leaving a class uncovered
    const stress = runStressTest(step2.plan.assignments, step2.nextDisruptions, today);
    const cannotCover = stress.filter((item) => item.status === 'cannot_cover');
    expect(cannotCover).toHaveLength(1);
    expect(cannotCover[0].resourceId).toBe('lab1');
    expect(cannotCover[0].uncoveredClasses).toContain('SY-A DBMS Lab');

    // 3. Joshi sir is also on leave today (10:00–13:00)
    const step3 = applyStep(
      step2.plan.assignments,
      step2.nextDisruptions,
      [{ resourceId: 'joshi', from: '10:00', to: '13:00' }],
      today,
    );
    expect(step3.violations).toEqual([]);
    const fix1AfterStep3 = step3.plan.fixes.find((f) => f.sessionId === 's3')!;
    expect(fix1AfterStep3.earlierFixStatus).toBe('broken_repaired');
    expect(step3.plan.assignments.s3).toMatchObject({
      period: 'P2',
      teacher: 'deshmukh',
      room: 'r302',
      notCovered: false,
    });
    expect(step3.plan.assignments.s4).toMatchObject({
      period: 'P3',
      teacher: 'deshmukh',
      room: 'r302',
      notCovered: false,
    });
    // s2 remains valid with Kulkarni in Lab 1 at P3
    expect(step3.plan.assignments.s2).toMatchObject({
      period: 'P3',
      teacher: 'kulkarni',
      room: 'lab1',
      notCovered: false,
    });

    const prevModified = new Set(['s3', 's2']);
    const notices3 = buildNotices(step3.plan.fixes, step3.plan.assignments, prevModified, today);
    expect(notices3).toHaveLength(1);
    expect(notices3[0].isUpdated).toBe(true);
    expect(notices3[0].text).toContain('UPDATED');
    expect(notices3[0].text.length).toBeLessThan(300);

    // 4. Deshmukh sir is not coming today (10:00–13:00)
    const step4 = applyStep(
      step3.plan.assignments,
      step3.nextDisruptions,
      [{ resourceId: 'deshmukh', from: '10:00', to: '13:00' }],
      today,
    );
    expect(step4.violations.every((v) => v.code === 'NOT_COVERED')).toBe(true);
    expect(step4.plan.assignments.s3.notCovered).toBe(true);
    expect(step4.plan.assignments.s4.notCovered).toBe(true);
    expect(step4.plan.assignments.s1.notCovered).toBe(false);
    expect(step4.plan.assignments.s2.notCovered).toBe(false);

    const fixS3 = step4.plan.fixes.find((f) => f.sessionId === 's3')!;
    const fixS4 = step4.plan.fixes.find((f) => f.sessionId === 's4')!;
    expect(fixS3.uncoveredReasons.map((r) => r.teacherId).sort()).toEqual(
      today.teachers.map((t) => t.id).sort(),
    );
    expect(fixS4.uncoveredReasons.map((r) => r.teacherId).sort()).toEqual(
      today.teachers.map((t) => t.id).sort(),
    );
    expect(fixS3.earlierFixStatus).toBe('broken_uncovered');
    expect(fixS4.earlierFixStatus).toBe('broken_uncovered');

    const notices4 = buildNotices(step4.plan.fixes, step4.plan.assignments, new Set(['s2', 's3', 's4']), today);
    expect(notices4).toHaveLength(1);
    expect(notices4[0].hasUncovered).toBe(true);
    expect(notices4[0].text).toContain('cannot be held as planned');
    expect(notices4[0].whatsappUrl.startsWith('https://wa.me/?text=')).toBe(true);
  });
});

describe('ClassRescue engine — standalone acceptance tests 7–10', () => {
  it('Test 7: Patil sir will only come after 11 (10:00–11:00)', () => {
    const state = createBaseState(today);
    const { plan, violations } = applyStep(
      state,
      [],
      [{ resourceId: 'patil', from: '10:00', to: '11:00' }],
      today,
    );
    expect(violations).toEqual([]);
    expect(plan.affectedSessionIds).toEqual(['s1']);
    expect(plan.assignments.s1).toMatchObject({
      period: 'P1',
      teacher: 'joshi',
      room: 'r301',
      notCovered: false,
    });
  });

  it('Test 8: Room 302 is locked today', () => {
    const state = createBaseState(today);
    const { plan, violations } = applyStep(
      state,
      [],
      [{ resourceId: 'r302', from: '10:00', to: '13:00' }],
      today,
    );
    expect(violations).toEqual([]);
    expect(plan.affectedSessionIds.sort()).toEqual(['s3', 's4']);
    expect(plan.assignments.s3).toMatchObject({ period: 'P2', teacher: 'patil', room: 'r303', notCovered: false });
    expect(plan.assignments.s4).toMatchObject({ period: 'P3', teacher: 'joshi', room: 'r303', notCovered: false });
  });

  it('Test 9: Patil sir is on leave from 12', () => {
    const state = createBaseState(today);
    const { plan, violations } = applyStep(
      state,
      [],
      [{ resourceId: 'patil', from: '12:00', to: '13:00' }],
      today,
    );
    expect(violations).toEqual([]);
    expect(plan.affectedSessionIds).toEqual([]);
  });

  it("Test 10: Patil post 11 and Lab 2 down today together", () => {
    const state = createBaseState(today);
    const { plan, violations } = applyStep(
      state,
      [],
      [
        { resourceId: 'patil', from: '11:00', to: '13:00' },
        { resourceId: 'lab2', from: '10:00', to: '13:00' },
      ],
      today,
    );
    expect(violations).toEqual([]);
    expect(plan.affectedSessionIds.sort()).toEqual(['s2', 's3']);
    expect(plan.assignments.s2).toMatchObject({ period: 'P3', teacher: 'kulkarni', room: 'lab1', notCovered: false });
    expect(plan.assignments.s3).toMatchObject({ period: 'P2', teacher: 'joshi', room: 'r302', notCovered: false });
  });
});

describe('ClassRescue engine — fuzz test (1,000 random sequences)', () => {
  it('maintains validator invariants and maximality across 1,000 random sequences of 1–5 disruptions', () => {
    // Deterministic mulberry32 PRNG
    let seed = 0xc1a55e5c;
    const rand = () => {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const allResources = [
      ...today.teachers.map((t) => t.id),
      ...today.rooms.map((r) => r.id),
    ];
    const timeBoundaries = ['10:00', '11:00', '12:00', '13:00'];

    for (let seq = 0; seq < 1000; seq++) {
      let state = createBaseState(today);
      let disruptions: Disruption[] = [];
      const steps = 1 + Math.floor(rand() * 5);

      for (let step = 0; step < steps; step++) {
        const resourceId = allResources[Math.floor(rand() * allResources.length)];
        const startIdx = Math.floor(rand() * (timeBoundaries.length - 1));
        const endIdx = startIdx + 1 + Math.floor(rand() * (timeBoundaries.length - 1 - startIdx));
        disruptions = [
          ...disruptions,
          { resourceId, from: timeBoundaries[startIdx], to: timeBoundaries[endIdx] },
        ];

        const plan = solve(state, disruptions, today);
        const violations = validate(plan.assignments, disruptions, today);
        const unexpected = violations.filter((v) => v.code !== 'NOT_COVERED');
        expect(unexpected, `seq=${seq} step=${step} disruptions=${JSON.stringify(disruptions)}`).toEqual([]);

        // Verify no uncovered session has any valid candidate passing check()
        for (const base of today.sessions) {
          const a = plan.assignments[base.id];
          if (!a.notCovered) continue;
          const others: SessionState = {};
          for (const [k, v] of Object.entries(plan.assignments)) {
            if (k !== base.id) others[k] = v;
          }
          const basePeriodIdx = today.periods.findIndex((p) => p.id === base.period);
          for (let pIdx = basePeriodIdx; pIdx < today.periods.length; pIdx++) {
            const p = today.periods[pIdx];
            for (const t of today.teachers) {
              for (const r of today.rooms) {
                const errs = check(base, { period: p.id, teacher: t.id, room: r.id }, others, disruptions, today);
                expect(
                  errs.length,
                  `Uncovered ${base.id} had valid candidate ${p.id}/${t.id}/${r.id} in seq=${seq} step=${step}`,
                ).toBeGreaterThan(0);
              }
            }
          }
        }

        state = plan.assignments;
      }
    }
  });
});

describe('ClassRescue engine — renaming invariance test', () => {
  it('produces identical structure for tests 1 and 2 when all IDs and names are renamed', () => {
    const renamed: DayData = {
      periods: [
        { id: 'T1', start: '10:00', end: '11:00' },
        { id: 'T2', start: '11:00', end: '12:00' },
        { id: 'T3', start: '12:00', end: '13:00' },
      ],
      teachers: [
        { id: 'alpha', name: 'Alpha', free: [] },
        { id: 'beta', name: 'Beta', free: ['T3'] },
        { id: 'gamma', name: 'Gamma', free: ['T1', 'T2'] },
        { id: 'delta', name: 'Delta', free: ['T2', 'T3'] },
      ],
      rooms: [
        { id: 'hall1', name: 'Hall 401', type: 'classroom', free: [] },
        { id: 'hall2', name: 'Hall 402', type: 'classroom', free: [] },
        { id: 'hall3', name: 'Hall 403', type: 'classroom', free: ['T1', 'T2', 'T3'] },
        { id: 'studioA', name: 'Studio A', type: 'lab', free: ['T3'] },
        { id: 'studioB', name: 'Studio B', type: 'lab', free: [] },
      ],
      sessions: [
        { id: 'x1', period: 'T1', class: 'DIV-1', subject: 'Alg', teacher: 'alpha', room: 'hall1', needsLab: false },
        { id: 'x2', period: 'T2', class: 'DIV-1', subject: 'Sys Lab', teacher: 'beta', room: 'studioB', needsLab: true },
        { id: 'x3', period: 'T2', class: 'DIV-2', subject: 'Alg', teacher: 'alpha', room: 'hall2', needsLab: false },
        { id: 'x4', period: 'T3', class: 'DIV-2', subject: 'Calc', teacher: 'gamma', room: 'hall2', needsLab: false },
      ],
    };

    const s0 = createBaseState(renamed);
    const step1 = applyStep(s0, [], [{ resourceId: 'alpha', from: '11:00', to: '13:00' }], renamed);
    expect(step1.violations).toEqual([]);
    expect(step1.plan.affectedSessionIds).toEqual(['x3']);
    expect(step1.plan.assignments.x3).toMatchObject({ period: 'T2', teacher: 'gamma', room: 'hall2', notCovered: false });

    const step2 = applyStep(
      step1.plan.assignments,
      step1.nextDisruptions,
      [{ resourceId: 'studioB', from: '10:00', to: '13:00' }],
      renamed,
    );
    expect(step2.violations).toEqual([]);
    expect(step2.plan.affectedSessionIds).toEqual(['x2']);
    expect(step2.plan.assignments.x2).toMatchObject({ period: 'T3', teacher: 'beta', room: 'studioA', notCovered: false });
    expect(step2.plan.fixes.find((f) => f.sessionId === 'x3')?.earlierFixStatus).toBe('still_valid');
  });
});
