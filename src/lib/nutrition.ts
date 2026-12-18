import type { Level, Phase, Settings } from '../types';

/** 근거: reports/식단 목표 논문 종합.md */

export function ageOf(s: Settings) {
  return s.birthYear ? new Date().getFullYear() - s.birthYear : null;
}

/** Mifflin-St Jeor 기초대사량 (Mifflin 1990, Am J Clin Nutr) */
export function bmr(s: Settings, kg: number | null) {
  const age = ageOf(s);
  if (!kg || !s.heightCm || !age || !s.sex) return null;
  return 10 * kg + 6.25 * s.heightCm - 5 * age + (s.sex === 'male' ? 5 : -161);
}

/**
 * 주당 운동 횟수 → 활동계수 (일반적으로 쓰는 표준 계수. 운동 외 생활은 앉아서 지내는 것을 기준)
 * 0–1회 1.2 · 2–3회 1.375 · 4–5회 1.55 · 6회 이상 1.725
 */
export function activityFactor(daysPerWeek: number) {
  if (daysPerWeek <= 1) return 1.2;
  if (daysPerWeek <= 3) return 1.375;
  if (daysPerWeek <= 5) return 1.55;
  return 1.725;
}

export const PHASE_INFO: Record<Phase, { ko: string; sub: string; why: string }> = {
  bulk: { ko: '벌크업', sub: '빠르게 증량', why: '유지보다 10–20% 더 먹고 주 0.25–0.5%씩 증량. 경력이 쌓일수록 잉여를 줄여요 (Iraki 2019).' },
  lean: { ko: '린매스업', sub: '지방 최소 증량', why: '+5% 잉여로도 근육·근력 증가는 +15%와 비슷했고, 큰 잉여는 주로 지방만 늘렸어요 (Helms 2023).' },
  maintain: { ko: '유지', sub: '체중 그대로', why: '유지 칼로리 + 단백질 1.6g/kg이면 근성장에 충분해요 (Morton 2018).' },
  recomp: { ko: '리컴프', sub: '근육↑ 지방↓', why: '훈련 경험자도 높은 단백질 + 약간의 적자로 근육을 늘리며 지방을 뺄 수 있어요 (Barakat 2020).' },
  cut: { ko: '감량', sub: '근육 지키며 감량', why: '주 0.5–0.7%씩 천천히 빼야 근육이 지켜지고(Garthe 2011, Helms 2014), 하루 500kcal 넘는 적자는 근성장을 막아요 (Murphy & Koehler 2022).' },
};

/** 목표 칼로리 (유지 칼로리 기준) */
export function calorieTarget(maintenance: number, phase: Phase, level: Level) {
  const r10 = (n: number) => Math.round(n / 10) * 10;
  switch (phase) {
    case 'bulk': return r10(maintenance * (1 + (level === 'beginner' ? 0.15 : level === 'intermediate' ? 0.1 : 0.07)));
    case 'lean': return r10(maintenance * 1.05);
    case 'recomp': return r10(maintenance - Math.min(300, maintenance * 0.1));
    case 'cut': return r10(maintenance - Math.min(500, maintenance * 0.2));
    default: return r10(maintenance);
  }
}

/**
 * 단백질 (g/일)
 * - 기본 1.6 g/kg (Morton 2018), 린매스업 1.8, 리컴프 2.2, 감량 2.3 (Jäger 2017 ISSN: 감량 중 2.3–3.1)
 * - 65세 이상은 최소 1.2 (Nunes 2022)
 */
export function proteinTarget(kg: number, phase: Phase, age: number | null) {
  const perKg = phase === 'cut' ? 2.3 : phase === 'recomp' ? 2.2 : phase === 'lean' ? 1.8 : 1.6;
  return { grams: Math.round(kg * perKg), perKg, max: Math.round(kg * 2.2), elderlyMin: age != null && age >= 65 ? Math.round(kg * 1.2) : null };
}

/** 지방: 칼로리의 25% (15–30% 범위, 최소 0.6g/kg) · 탄수화물: 나머지 (Helms 2014) */
export function macroSplit(kcal: number, proteinG: number, kg: number) {
  const fat = Math.max(Math.round((kcal * 0.25) / 9), Math.round(kg * 0.6));
  const carbs = Math.max(0, Math.round((kcal - proteinG * 4 - fat * 9) / 4));
  return { fat, carbs };
}

/** 주당 체중 변화 권장 범위(체중 대비 %) */
export function weeklyRateTarget(phase: Phase, level: Level): [number, number] | null {
  switch (phase) {
    case 'bulk': return level === 'beginner' ? [0.25, 0.5] : level === 'intermediate' ? [0.2, 0.35] : [0.1, 0.25];
    case 'lean': return [0.1, 0.25];
    case 'recomp': return [-0.25, 0];
    case 'cut': return [-0.7, -0.5];
    default: return [-0.1, 0.1];
  }
}

/** 실제 체중 변화가 목표 범위를 벗어나면 하루 칼로리 조정 제안 (주 0.1% ≈ 체중kg × 0.001 × 7700 / 7 kcal/일) */
export function adjustHint(actual: number | null, range: [number, number] | null, kg: number | null) {
  if (actual == null || !range || !kg) return null;
  const [lo, hi] = range;
  if (actual >= lo - 0.05 && actual <= hi + 0.05) return { kcal: 0, text: '목표 범위 안이에요. 지금대로 유지하세요.' };
  const gap = actual < lo ? lo - actual : hi - actual; // 양수 = 더 먹기
  const kcal = Math.max(-250, Math.min(250, Math.round((gap * kg * 0.01 * 7700) / 7 / 50) * 50)) || (gap > 0 ? 100 : -100);
  return { kcal, text: kcal > 0 ? `목표보다 덜 늘고 있어요. 하루 ${kcal}kcal 더 먹어보세요.` : `목표보다 빨리 ${actual > 0 ? '늘고' : '빠지고'} 있어요. 하루 ${-kcal}kcal 줄여보세요.` };
}
