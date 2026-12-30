import { describe, expect, it } from 'vitest';
import rawToday from '@/data/today.json';
import type { DayData } from '@/lib/engine/types';
import { parseOffline } from '@/lib/parse/offline';

const today = rawToday as DayData;

describe('Offline parser — acceptance messages 1–10 and multilingual', () => {
  it('Test 1: Patil sir is on leave after 11', () => {
    const res = parseOffline('Patil sir is on leave after 11', today);
    expect(res.kind).toBe('disruption');
    expect(res.parser).toBe('offline');
    expect(res.disruptions).toEqual([{ resourceId: 'patil', from: '11:00', to: '13:00' }]);
  });

  it('Test 2: Lab 2 PCs are down today', () => {
    const res = parseOffline('Lab 2 PCs are down today', today);
    expect(res.kind).toBe('disruption');
    expect(res.disruptions).toEqual([{ resourceId: 'lab2', from: '10:00', to: '13:00' }]);
  });

  it('Test 3: Joshi sir is also on leave today', () => {
    const res = parseOffline('Joshi sir is also on leave today', today);
    expect(res.kind).toBe('disruption');
    expect(res.disruptions).toEqual([{ resourceId: 'joshi', from: '10:00', to: '13:00' }]);
  });

  it('Test 4: Deshmukh sir is not coming today', () => {
    const res = parseOffline('Deshmukh sir is not coming today', today);
    expect(res.kind).toBe('disruption');
    expect(res.disruptions).toEqual([{ resourceId: 'deshmukh', from: '10:00', to: '13:00' }]);
  });

  it('Test 5: the lab is not working -> asks which lab and from when', () => {
    const res = parseOffline('the lab is not working', today);
    expect(res.kind).toBe('clarify');
    expect(res.question?.toLowerCase()).toContain('which lab');
    expect(res.options?.length).toBeGreaterThanOrEqual(2);
    expect(res.options?.length).toBeLessThanOrEqual(4);

    // Follow-up chip resolves cleanly
    const followUp = parseOffline(`the lab is not working — ${res.options![1]}`, today);
    expect(followUp.kind).toBe('disruption');
    expect(followUp.disruptions).toHaveLength(1);
  });

  it('Test 6: Sharma sir is absent today -> unknown teacher, lists teachers', () => {
    const res = parseOffline('Sharma sir is absent today', today);
    expect(res.kind).toBe('clarify');
    expect(res.disruptions).toEqual([]);
    expect(res.question).toContain('Sharma');
    for (const t of today.teachers) {
      expect(res.question).toContain(t.name);
    }
  });

  it('Test 7: Patil sir will only come after 11 -> unavailable 10:00–11:00', () => {
    const res = parseOffline('Patil sir will only come after 11', today);
    expect(res.kind).toBe('disruption');
    expect(res.disruptions).toEqual([{ resourceId: 'patil', from: '10:00', to: '11:00' }]);
  });

  it('Test 8: Room 302 is locked today', () => {
    const res = parseOffline('Room 302 is locked today', today);
    expect(res.kind).toBe('disruption');
    expect(res.disruptions).toEqual([{ resourceId: 'r302', from: '10:00', to: '13:00' }]);
  });

  it('Test 9: Patil sir is on leave from 12', () => {
    const res = parseOffline('Patil sir is on leave from 12', today);
    expect(res.kind).toBe('disruption');
    expect(res.disruptions).toEqual([{ resourceId: 'patil', from: '12:00', to: '13:00' }]);
  });

  it("Test 10: Patil sir won't be there post 11 and Lab 2 is down today", () => {
    const res = parseOffline("Patil sir won't be there post 11 and Lab 2 is down today", today);
    expect(res.kind).toBe('disruption');
    expect(res.disruptions).toEqual([
      { resourceId: 'patil', from: '11:00', to: '13:00' },
      { resourceId: 'lab2', from: '10:00', to: '13:00' },
    ]);
  });

  it('Marathi example: Lab 2 che PC aaj band aahet', () => {
    const res = parseOffline('Lab 2 che PC aaj band aahet', today);
    expect(res.kind).toBe('disruption');
    expect(res.disruptions).toEqual([{ resourceId: 'lab2', from: '10:00', to: '13:00' }]);
  });

  it('handles PM hours 1–6 and compact room aliases generically', () => {
    expect(parseOffline('lab2 down 12 to 1', today).disruptions).toEqual([
      { resourceId: 'lab2', from: '12:00', to: '13:00' },
    ]);
    expect(parseOffline('302 is closed today', today).disruptions).toEqual([
      { resourceId: 'r302', from: '10:00', to: '13:00' },
    ]);
  });

  it('works after renaming every teacher and room in data', () => {
    const renamed: DayData = {
      periods: today.periods,
      teachers: [
        { id: 'mehta', name: 'Mehta', free: [] },
        { id: 'nair', name: 'Nair', free: ['P3'] },
      ],
      rooms: [
        { id: 'hall7', name: 'Room 701', type: 'classroom', free: [] },
        { id: 'bio1', name: 'Lab 9', type: 'lab', free: [] },
      ],
      sessions: [],
    };
    expect(parseOffline('Mehta sir is on leave after 11', renamed).disruptions).toEqual([
      { resourceId: 'mehta', from: '11:00', to: '13:00' },
    ]);
    expect(parseOffline('Lab 9 is down today', renamed).disruptions).toEqual([
      { resourceId: 'bio1', from: '10:00', to: '13:00' },
    ]);
  });
});
