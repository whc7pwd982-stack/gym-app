import type { DropSet, Exercise, SetLog } from '../types';
import { incrementFor, realWeight, type EquipSettings } from './equipment';
import type { WUnit } from '../types';
import { cardioLogText, type CardioSet } from './cardio';
import { fmtU } from './units';

/** 드롭할 때 무게를 내리는 비율(25%) */
export const DROP_PCT = 0.25;

/** 바로 위 무게에서 25% 내린 무게(종목 증량 단위로 반올림, 최소 1단위) */
export function dropWeight(e: Exercise, s: EquipSettings, from: number | null | undefined): number | null {
  if (from == null || from <= 0) return null;
  const inc = incrementFor(e, s) || 1;
  const w = Math.round((from * (1 - DROP_PCT)) / inc) * inc;
  return Math.max(inc, Math.min(w, from - inc));
}

/** 새 드롭 한 단: 마지막 드롭(없으면 본 세트) 무게에서 25% 내림 */
export function nextDrop(e: Exercise, s: EquipSettings, x: { weight: number | null; drops?: DropSet[] }): DropSet {
  const base = x.drops?.length ? x.drops[x.drops.length - 1].weight : x.weight;
  return { weight: dropWeight(e, s, base), reps: null };
}

/** 본 세트 + 드롭을 합친 들어 올린 양(무게×횟수, 스미스 보정 포함) */
export function liftedOf(e: Exercise | undefined, x: SetLog, smithBarKg = 10) {
  if (e?.metric === 'assisted') return 0; // 보조 무게는 들어 올린 무게가 아니다
  let v = realWeight(e, x.weight ?? 0, smithBarKg) * (x.reps ?? 0);
  for (const d of x.drops ?? []) v += realWeight(e, d.weight ?? 0, smithBarKg) * (d.reps ?? 0);
  return v;
}

/** 세트 하나를 글로: "60×8", "20분 · 8km/h", "30초", "40×20m" (드롭은 dropText로 따로 붙인다) */
export function setText(e: Exercise | undefined, x: Pick<SetLog, 'weight' | 'reps' | 'seconds' | 'distance'> & Partial<CardioSet>, u: WUnit, fmt: (w: number, u: WUnit) => string = fmtU) {
  const w = x.weight ? `${e?.metric === 'assisted' ? '보조 ' : e?.metric === 'bodyweight' ? '+' : ''}${fmt(x.weight, u)}×` : '';
  switch (e?.metric) {
    case 'cardio': return cardioLogText(e, x);
    case 'hold': return `${w}${x.seconds ?? 0}초`;
    case 'carry': return `${w}${x.distance ?? 0}m`;
    default: return `${w}${x.reps ?? ''}`;
  }
}

/** 기록된 드롭만(횟수 입력된 것) */
export const filledDrops = (x: { drops?: DropSet[] }) => (x.drops ?? []).filter((d) => (d.reps ?? 0) > 0);

/** " ↘ 7.5×10 ↘ 5×8" — 기록 목록·AI 코치용 */
export function dropText(x: { drops?: DropSet[] }, u: WUnit, fmt: (w: number, u: WUnit) => string = fmtU) {
  return filledDrops(x).map((d) => ` ↘ ${d.weight ? `${fmt(d.weight, u)}×` : ''}${d.reps}`).join('');
}
