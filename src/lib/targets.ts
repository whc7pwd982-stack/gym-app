import { useLiveQuery } from 'dexie-react-hooks';
import { db, useBodyweight, useSettings } from '../db';
import { latestBmr, useInbody } from './inbody';
import { dateKey } from './session';
import type { Meal } from '../types';
import { activityFactor, adjustHint, ageOf, bmr, calorieTarget, estimateMaintenance, macroSplit, proteinTarget, weeklyRateTarget } from './nutrition';

/** 최근 2주 이상 간격의 체중 기록으로 주당 변화율(%) */
export function weeklyRate(weights: { date: string; kg: number }[]) {
  if (weights.length < 2) return null;
  const last = weights[weights.length - 1];
  const lastT = new Date(last.date).getTime();
  const ref = [...weights].reverse().find((w) => lastT - new Date(w.date).getTime() >= 13 * 86400000);
  if (!ref) return null;
  return (((last.kg - ref.kg) / ref.kg) * 100) / ((lastT - new Date(ref.date).getTime()) / (7 * 86400000));
}

/** 이만큼 넘게 차이 날 때만 바로잡기를 제안 */
export const CAL_MIN = 100;

const daysAgo = (date: string) => Math.round((new Date(dateKey(Date.now())).getTime() - new Date(date).getTime()) / 86400000);

function sumByDay(meals: Meal[]) {
  const by = new Map<string, number>();
  for (const m of meals) by.set(m.date, (by.get(m.date) ?? 0) + m.items.reduce((a, i) => a + i.kcal, 0));
  return [...by].map(([date, kcal]) => ({ day: daysAgo(date), kcal }));
}

/** 식단 계획: 추천값(근거 기반) + 직접 정한 값 + 실제 체중 변화 */
export function useDietPlan() {
  const s = useSettings();
  const bw = useBodyweight();
  const recent = useLiveQuery(() => db.sessions.where('startedAt').above(Date.now() - 28 * 86400000).toArray(), [], []);
  const weights = useLiveQuery(() => db.bodyweights.orderBy('date').toArray(), [], []);
  const first = useLiveQuery(() => db.sessions.orderBy('startedAt').first(), []);
  const loggedDays = new Set(recent.map((x) => new Date(x.startedAt).toDateString())).size;
  // 앱을 쓴 기간(첫 운동 기록부터, 최소 1주 · 최대 4주)으로 나눠 주당 횟수를 구한다 — 막 시작한 사람이 적게 잡히지 않게
  const weeks = first ? Math.min(4, Math.max(1, (Date.now() - first.startedAt) / (7 * 86400000))) : 4;
  // 기록이 아예 없으면 주 3회로 가정, 쓰던 사람이 4주 쉬었으면 0회
  const days = loggedDays ? Math.max(1, Math.round(loggedDays / weeks)) : first ? 0 : 3;
  // 인바디로 잰 기초대사량이 있으면 그걸로, 없으면 키·체중·나이 공식으로
  const inbody = useInbody();
  const measured = latestBmr(inbody);
  const base = measured?.kcal ?? bmr(s, bw);
  const formula = base ? Math.round(base * activityFactor(days)) : null;
  const fix = s.maintFix;
  const maintenance = formula ? formula + (fix?.kcal ?? 0) : null;
  // 최근 4주 식단·체중으로 본 실제 유지 칼로리 (제안만 하고, 적용은 사용자가)
  const meals = useLiveQuery(() => db.meals.where('date').aboveOrEqual(dateKey(Date.now() - 29 * 86400000)).toArray(), [], []);
  const cal = base ? estimateMaintenance(weights.map((w) => ({ day: daysAgo(w.date), kg: w.kg })), sumByDay(meals), base) : null;
  const calDiff = cal?.kcal && maintenance ? cal.kcal - maintenance : null;
  const age = ageOf(s);
  const kcal = maintenance ? calorieTarget(maintenance, s.phase, s.level) : null;
  const prot = bw ? proteinTarget(bw, s.phase, age) : null;
  const split = kcal && prot && bw ? macroSplit(kcal, prot.grams, bw) : null;
  const rec = { kcal, protein: prot ? Math.max(prot.grams, prot.elderlyMin ?? 0) : null, carbs: split?.carbs ?? null, fat: split?.fat ?? null };
  const c = s.dietTargets ?? {};
  // 칼로리·단백질을 직접 바꾸면 지방·탄수는 (직접 정하지 않은 한) 그에 맞춰 다시 나눈다
  const tk = c.kcal ?? rec.kcal, tp = c.protein ?? rec.protein;
  const fat = c.fat ?? (tk && tp && bw ? macroSplit(tk, tp, bw).fat : rec.fat);
  const carbs = c.carbs ?? (tk && tp != null && fat != null ? Math.max(0, Math.round((tk - tp * 4 - fat * 9) / 4)) : rec.carbs);
  const target = { kcal: tk, protein: tp, carbs, fat };
  const range = weeklyRateTarget(s.phase, s.level);
  const actual = weeklyRate(weights);
  // 방금 바로잡았으면 체중에 아직 안 나타났으므로 2주 동안은 조정 제안을 쉰다. 바로잡기를 제안 중일 때도 겹치지 않게 숨긴다
  const rests = c.kcal == null && ((calDiff != null && Math.abs(calDiff) >= CAL_MIN) || (!!fix && daysAgo(fix.date) < 14));
  // 체중을 보고 목표를 바꿨으면 2주가 지나고 그 뒤에 잰 체중이 있어야 다시 제안한다(같은 체중으로 계속 올라가지 않게)
  const adj = s.calAdjustedAt;
  const waits = !!adj && (daysAgo(adj) < 14 || (weights[weights.length - 1]?.date ?? '') <= adj);
  const raw = rests ? null : adjustHint(actual, range, bw);
  const hint = raw && raw.kcal !== 0 && waits ? { kcal: 0, text: `${Number(adj!.slice(5, 7))}/${Number(adj!.slice(8))}에 목표를 바꿨어요. 2주 지나고 새로 잰 체중을 보고 다시 알려 줄게요.` } : raw;
  return { formula, fix, cal, calDiff, s, bw, age, days, weeks, loggedDays, bmr: base ? Math.round(base) : null, measured, inbody, maintenance, rec, target, custom: c, perKg: prot?.perKg ?? null, range, actual, hint, weights };
}

/** 하루 목표 칼로리·단백질 (직접 정한 값 우선) */
export function useDailyTargets() {
  const p = useDietPlan();
  return { kcal: p.target.kcal, protein: p.target.protein };
}
