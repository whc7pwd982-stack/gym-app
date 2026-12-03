import { useLiveQuery } from 'dexie-react-hooks';
import { db, useBodyweight, useSettings } from '../db';
import { activityFactor, ageOf, bmr, calorieTarget, proteinTarget } from './nutrition';

/** 하루 목표 칼로리·단백질 (프로필 정보 + 최근 4주 운동 횟수). 정보가 부족하면 null */
export function useDailyTargets() {
  const s = useSettings();
  const bw = useBodyweight();
  const recent = useLiveQuery(() => db.sessions.where('startedAt').above(Date.now() - 28 * 86400000).toArray(), [], []);
  const loggedDays = new Set(recent.map((x) => new Date(x.startedAt).toDateString())).size;
  const days = loggedDays ? Math.max(1, Math.round(loggedDays / 4)) : 3;
  const base = bmr(s, bw);
  const maintenance = base ? Math.round(base * activityFactor(days)) : null;
  return {
    kcal: maintenance ? calorieTarget(maintenance, s.phase, s.level) : null,
    protein: bw ? proteinTarget(bw, s.phase, ageOf(s)).grams : null,
  };
}
