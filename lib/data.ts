import rawToday from '@/data/today.json';
import type { DayData } from '@/lib/engine/types';

export const TODAY_DATA: DayData = rawToday as DayData;

export function getDayBounds(data: DayData = TODAY_DATA): { start: string; end: string } {
  const starts = [...data.periods].map((p) => p.start).sort();
  const ends = [...data.periods].map((p) => p.end).sort();
  return {
    start: starts[0] ?? '10:00',
    end: ends[ends.length - 1] ?? '13:00',
  };
}
