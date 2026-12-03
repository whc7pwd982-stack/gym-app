import type { Exercise, Settings, WUnit } from '../types';

/** 1 lb = 0.45359237 kg. 기록은 항상 kg으로 저장하고, 화면에서만 종목별 단위로 바꿔 보여준다 */
export const LB = 0.45359237;

export type UnitSettings = Partial<Pick<Settings, 'unit' | 'unitPrefs'>>;

/** 이 종목의 무게 단위: 종목별로 정한 값 → 없으면 프로필 기본 단위 */
export function unitFor(e: Exercise | undefined | null, s: UnitSettings): WUnit {
  return (e && s.unitPrefs?.[e.id]) || s.unit || 'kg';
}

/** kg → 화면 단위 */
export const toU = (kg: number, u: WUnit) => (u === 'lb' ? kg / LB : kg);
/** 화면 단위 → kg */
export const fromU = (v: number, u: WUnit) => (u === 'lb' ? v * LB : v);
/** 화면 단위 숫자(소수 한 자리) */
export const numU = (kg: number, u: WUnit) => Math.round(toU(kg, u) * 10) / 10;
/** 숫자만 (예: 135, 60.5) */
export const fmtU = (kg: number, u: WUnit) => numU(kg, u).toLocaleString('ko-KR');
/** 숫자 + 단위 (예: 135lb, 60kg) */
export const fmtW = (kg: number, u: WUnit) => `${fmtU(kg, u)}${u}`;
