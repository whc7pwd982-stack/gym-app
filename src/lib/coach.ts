import { useLiveQuery } from 'dexie-react-hooks';
import { MUSCLES } from '../data/muscles';
import { db } from '../db';
import type { Exercise, MuscleCode, Session, WUnit } from '../types';
import { useExerciseMap } from './exercises';
import { inRange, muscleSets, weekStart } from './feedback';
import { activityFactor, PHASE_INFO } from './nutrition';
import { isStalled, workingSets } from './progression';
import { runFacts, useRuns, type Run } from './runs';
import { dateKey, dayStartOf } from './session';
import { e1rmOf } from './strength';
import { useDietPlan } from './targets';
import { fmtW, unitFor } from './units';
import { filledDrops, setText } from './drops';

const DAY = 86400000;
const DOW = ['일', '월', '화', '수', '목', '금', '토'];

/** 드롭세트를 AI가 '지쳐서 무게가 떨어진 것'으로 읽지 않게 말로 적는다 */
const dropNote = (x: Parameters<typeof filledDrops>[0], u: WUnit) => { const d = filledDrops(x); return d.length ? `(이어서 일부러 무게를 내린 드롭세트 ${d.map((y) => `${y.weight ? `${fmtW(y.weight, u)}×` : ''}${y.reps}`).join(' → ')})` : ''; };

/** "오늘(12/19 토)", "어제(12/18 금)", "3일 전(12/16 수)" — AI가 날짜를 헷갈리지 않게 */
export function relDay(t: number, now = Date.now()) {
  const d = new Date(t);
  const n = Math.round((dayStartOf(now) - dayStartOf(t)) / DAY);
  const md = `${d.getMonth() + 1}/${d.getDate()} ${DOW[d.getDay()]}`;
  const rel = n === 0 ? '오늘' : n === 1 ? '어제' : n === 2 ? '그저께' : n < 0 ? `${-n}일 뒤` : `${n}일 전`;
  return `${rel}(${md})`;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * 코치에게 넘길 사실 요약. 앱이 먼저 계산(추세·정체·세트·평균)해서 AI는 해석만 하게 한다.
 * 운동·식단·체중을 한 번에 담아 AI 코치와 식단 코치가 같은 정보를 본다.
 */
export function useCoachFacts() {
  const plan = useDietPlan();
  const { s, bw } = plan;
  const map = useExerciseMap();
  const sessions = useLiveQuery(() => db.sessions.toArray(), [], []);
  const routines = useLiveQuery(() => db.routines.orderBy('order').toArray(), [], []);
  const meals = useLiveQuery(() => db.meals.where('date').aboveOrEqual(dateKey(Date.now() - 13 * DAY)).toArray(), [], []);

  const runs = useRuns();

  return () => buildFacts({ runs, sessions, routines, meals, map, plan, settings: s, bw });
}

function buildFacts({ runs, sessions, routines, meals, map, plan, settings: s, bw }: {
  runs: Run[]; sessions: Session[]; routines: { name: string; items: { exerciseId: string; sets: number; group?: string }[] }[];
  meals: { date: string; items: { kcal: number; protein: number }[] }[]; map: Map<string, Exercise>;
  plan: ReturnType<typeof useDietPlan>; settings: ReturnType<typeof useDietPlan>['s']; bw: number | null;
}) {
  const now = Date.now();
  const done = sessions.filter((x) => x.endedAt).sort((a, b) => a.startedAt - b.startedAt);
  const lines: string[] = [];
  const push = (title: string, body: string[]) => { lines.push(`[${title}]`, ...(body.length ? body : ['없음']), ''); };

  push('기준', [`지금: ${relDay(now)}. 아래 날짜는 모두 이 기준의 상대 날짜야. "오늘/어제"를 반드시 이 표기대로 써.`]);

  push('프로필', [
    `성별 ${s.sex === 'male' ? '남' : s.sex === 'female' ? '여' : '모름'}, 나이 ${plan.age ?? '모름'}, 키 ${s.heightCm ?? '모름'}cm, 체중 ${bw ?? '모름'}kg`,
    `운동 경력 ${s.level === 'beginner' ? '초보' : s.level === 'intermediate' ? '중급' : '상급'}, 운동 목표 ${s.goal === 'hypertrophy' ? '근비대' : s.goal === 'strength' ? '근력' : '근비대+근력'}, 세트 강도 ${s.targetRir === 0 ? '실패까지' : '1~2개 남김'}`,
    `식단 목표 ${PHASE_INFO[s.phase].ko}, 하루 목표 ${plan.target.kcal ?? '-'}kcal · 단백질 ${plan.target.protein ?? '-'}g · 탄수 ${plan.target.carbs ?? '-'}g · 지방 ${plan.target.fat ?? '-'}g, 유지 칼로리 ${plan.maintenance ?? '-'}kcal (기초대사량 ${plan.bmr ?? '-'}kcal, ${plan.measured ? '인바디 측정값' : '키·체중·나이 공식'} × 활동량 ${activityFactor(plan.days).toFixed(2)}${plan.fix ? `, 최근 식단·체중 기록으로 ${plan.fix.kcal > 0 ? '+' : ''}${plan.fix.kcal}kcal 맞춤` : ''})`,
  ]);
  if (plan.inbody.length) push('인바디', plan.inbody.slice(-3).map((x) => `${relDay(new Date(x.date + 'T12:00:00').getTime())}: 체중 ${x.weight ?? '-'}kg, 골격근량 ${x.muscle ?? '-'}kg, 체지방량 ${x.fatMass ?? '-'}kg, 체지방률 ${x.fatPct ?? '-'}%`));

  // 운동 빈도
  // 유산소만 한 날은 웨이트로 세지 않는다
  const lifted = done.filter((x) => x.entries.some((en) => map.get(en.exerciseId)?.metric !== 'cardio' && workingSets(en).length));
  const w4 = lifted.filter((x) => x.startedAt >= now - 28 * DAY);
  const days4 = new Set(w4.map((x) => dateKey(x.startedAt))).size;
  push('웨이트 운동 빈도 (유산소·러닝은 빼고)', [`최근 4주 ${days4}일 운동 (주 평균 ${r1(days4 / 4)}회). 마지막 웨이트: ${lifted.length ? relDay(lifted[lifted.length - 1].startedAt) : '없음'}`]);

  push('러닝', runFacts(runs, (t) => relDay(t, now), now));

  // 최근 2주 운동 기록 (상대 날짜)
  const w2 = done.filter((x) => x.startedAt >= dayStartOf(now) - 13 * DAY);
  push('최근 2주 운동 기록 (웨이트·기구 유산소. 무게×횟수, 쉼표마다 한 세트)', w2.map((x) => `${relDay(x.startedAt)} ${x.routineName}: ` + x.entries.map((en) => {
    const ex = map.get(en.exerciseId); const u = unitFor(ex, s);
    const sets = workingSets(en).map((y) => setText(ex, y, u, fmtW) + dropNote(y, u)).join(', ');
    return sets ? `${ex?.name ?? en.exerciseId}(${sets})` : '';
  }).filter(Boolean).join(' / ')));

  // 종목별 추세: 최근 8주 첫 기록 대비 최근 추정 1RM, 정체 여부
  const w8 = done.filter((x) => x.startedAt >= now - 56 * DAY);
  const byEx = new Map<string, { t: number; v: number }[]>();
  for (const x of w8) for (const en of x.entries) {
    if (map.get(en.exerciseId)?.metric !== 'weight_reps') continue; // 맨몸·보조 머신은 적힌 무게로 1RM을 못 구한다
    const v = Math.max(0, ...workingSets(en).map((y) => e1rmOf(y) ?? 0));
    if (v > 0) byEx.set(en.exerciseId, [...(byEx.get(en.exerciseId) ?? []), { t: x.startedAt, v }]);
  }
  push('종목별 추정 1RM 추세 (최근 8주. 실제로 든 무게가 아니라 계산값이니 "추정 1RM"이라고 말해)', [...byEx.entries()].map(([id, pts]) => {
    const ex = map.get(id); const u = unitFor(ex, s);
    const first = pts[0], last = pts[pts.length - 1];
    const pct = r1(((last.v - first.v) / first.v) * 100);
    const stalled = !!ex && isStalled(sessions, ex);
    return `${ex?.name ?? id}: ${pts.length}회 기록, ${relDay(first.t)} ${fmtW(first.v, u)} → ${relDay(last.t)} ${fmtW(last.v, u)} (${pct >= 0 ? '+' : ''}${pct}%)${stalled ? ' · 최근 3번 정체' : ''}`;
  }));

  // 근육별 세트: 이번 주(지금까지) vs 지난주 전체
  const ws = weekStart(now);
  const cur = muscleSets(inRange(sessions, ws, ws + 7 * DAY), map);
  const prev = muscleSets(inRange(sessions, ws - 7 * DAY, ws), map);
  const ms = (Object.keys(cur) as MuscleCode[]).filter((m) => cur[m] > 0 || prev[m] > 0).sort((a, b) => (prev[b] + cur[b]) - (prev[a] + cur[a]));
  const dayNo = Math.round((dayStartOf(now) - ws) / DAY) + 1;
  // 주 초반(3일째까지)엔 "이번 주 0세트"를 넘기지 않는다 — AI가 부족하다고 잘못 지적하지 않게
  const early = dayNo <= 3;
  push('근육별 세트 (주동 1·보조 0.5)', [
    early ? `이번 주는 이제 ${dayNo}일째라 평가하기 일러. 부족한지는 지난주로 판단해` : `이번 주는 7일 중 ${dayNo}일째`,
    ...ms.map((m) => `${MUSCLES[m].ko}: 지난주 ${r1(prev[m])}${early ? (cur[m] > 0 ? ` / 이번 주 벌써 ${r1(cur[m])}` : '') : ` / 이번 주 ${r1(cur[m])}`}`),
  ]);

  // 루틴
  push('루틴', routines.map((r) => `${r.name}: ${r.items.map((it) => `${map.get(it.exerciseId)?.name ?? it.exerciseId} ${it.sets}세트${it.group ? '(슈퍼세트)' : ''}`).join(', ')}`));

  // 식단: 최근 7일 날짜별 + 평균
  const byDay = new Map<string, { kcal: number; p: number }>();
  for (const m of meals) { const d = byDay.get(m.date) ?? { kcal: 0, p: 0 }; for (const it of m.items) { d.kcal += it.kcal || 0; d.p += it.protein || 0; } byDay.set(m.date, d); }
  const days7 = Array.from({ length: 7 }, (_, i) => dayStartOf(now) - i * DAY + 12 * 3600000);
  const logged = days7.filter((t) => byDay.has(dateKey(t)));
  const avg = (k: 'kcal' | 'p') => (logged.length ? Math.round(logged.reduce((a, t) => a + byDay.get(dateKey(t))![k], 0) / logged.length) : null);
  push('식단 (최근 7일)', [
    ...days7.map((t) => { const v = byDay.get(dateKey(t)); return `${relDay(t)}: ${v ? `${Math.round(v.kcal)}kcal, 단백질 ${Math.round(v.p)}g` : '기록 없음'}${dateKey(t) === dateKey(now) ? ' (오늘은 아직 진행 중)' : ''}`; }),
    `기록한 날 평균: ${avg('kcal') ?? '-'}kcal, 단백질 ${avg('p') ?? '-'}g (목표 ${plan.target.kcal ?? '-'}kcal · ${plan.target.protein ?? '-'}g)`,
  ]);

  // 체중. 목표보다 100kcal 넘게 덜 먹고 있으면 '더 먹기' 숫자 대신 목표부터 채우라고 한다
  const eatsLess = !!plan.hint && plan.hint.kcal > 0 && avg('kcal') != null && plan.target.kcal != null && avg('kcal')! < plan.target.kcal - 100;
  const wl = plan.weights.slice(-10);
  push('체중', [
    wl.length ? wl.map((x) => `${relDay(new Date(x.date + 'T12:00:00').getTime())} ${x.kg}kg`).join(', ') : '기록 없음',
    ...(plan.hint ? [`판단: ${eatsLess ? `${plan.hint.text.split('. ')[0].replace(/\.$/, '')}. 먹는 양이 목표에 못 미치니 목표 칼로리부터 채우는 게 먼저` : plan.hint.text}`] : []),
    `주간 변화: 실제 ${plan.actual != null ? `${Math.round(plan.actual * 100) / 100}%` : '기록 부족(2주 이상 필요)'}, 목표 ${plan.range ? `${plan.range[0]}~${plan.range[1]}%` : '-'}`,
  ]);

  return lines.join('\n');
}
