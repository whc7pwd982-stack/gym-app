import { db } from '../db';
import { CARDIO_EXTRAS, cardioExtras, cardioSets, cardioStart } from './cardio';
import type { Exercise, Goal, PlanSet, Routine, RoutineItem, Session, SessionEntry } from '../types';
import { defaultRest, isCompound } from './exercises';
import type { Template } from '../data/templates';

export const uid = () => Math.random().toString(36).slice(2, 10);

/** 목표별 기본 반복 범위. 근비대는 5–30회 어디서든 실패 근처면 비슷(Lopez 2021), 근력은 무거운 쪽이 유리(Schoenfeld 2017) */
const REP_RANGES: Record<Goal, { compound: [number, number]; isolation: [number, number] }> = {
  hypertrophy: { compound: [6, 10], isolation: [10, 15] },
  strength: { compound: [3, 6], isolation: [8, 12] },
  both: { compound: [5, 8], isolation: [8, 12] },
};

export function makeItem(e: Exercise, sets = 4, goal: Goal = 'hypertrophy'): RoutineItem {
  let [repMin, repMax] = e.reps ?? [8, 12];
  if (e.metric === 'weight_reps' || e.metric === 'assisted') {
    [repMin, repMax] = isCompound(e) ? REP_RANGES[goal].compound : REP_RANGES[goal].isolation;
  }
  if (e.metric === 'hold') [repMin, repMax] = [20, 60];
  if (e.metric === 'cardio') { [repMin, repMax] = [10, 30]; sets = cardioSets(e, sets); }
  const mid = Math.round((repMin + repMax) / 2);
  const one: PlanSet = e.metric === 'hold' ? { weight: null, reps: null, seconds: 30 }
    : e.metric === 'cardio' ? { weight: null, reps: null, seconds: cardioStart(e) }
    : e.metric === 'carry' ? { weight: null, reps: null, distance: 20 }
    : { weight: null, reps: mid };
  return { uid: uid(), exerciseId: e.id, sets, plan: Array.from({ length: sets }, () => ({ ...one })), repMin, repMax, restSec: defaultRest(e) };
}

/** 저장된 세트 계획 (예전 데이터는 세트 수만 있으므로 빈 세트로 채움) */
export function planOf(it: RoutineItem): PlanSet[] {
  if (it.plan && it.plan.length) return it.plan;
  return Array.from({ length: Math.max(1, it.sets) }, () => ({ weight: null, reps: null }));
}

/**
 * 기록을 저장하면 그 루틴의 같은 종목을 방금 기록한 값(워밍업 제외)으로 갱신해서
 * 다음에 루틴을 불러올 때 가장 최근 값이 채워지게 한다.
 */
export async function writeBackToRoutine(s: Session) {
  return writeBackWith(s, { addNew: false });
}

const planFrom = (en: SessionEntry): PlanSet[] => en.sets.filter((x) => x.done && !x.warmup).map((x) => {
  const drops = (x.drops ?? []).filter((d) => d.weight != null || d.reps != null);
  return { weight: x.weight, reps: x.reps, seconds: x.seconds, distance: x.distance, ...cardioExtras(x), ...(drops.length ? { drops: drops.map((d) => ({ ...d })) } : {}) };
});
const dropsKey = (x: PlanSet) => JSON.stringify((x.drops ?? []).map((d) => [d.weight ?? null, d.reps ?? null]));
const samePlan = (a: PlanSet[], b: PlanSet[]) => a.length === b.length && a.every((x, i) => (x.weight ?? null) === (b[i].weight ?? null) && (x.reps ?? null) === (b[i].reps ?? null) && (x.seconds ?? null) === (b[i].seconds ?? null) && (x.distance ?? null) === (b[i].distance ?? null) && CARDIO_EXTRAS.every((k) => (x[k] ?? null) === (b[i][k] ?? null)) && dropsKey(x) === dropsKey(b[i]));

/** 루틴 종목마다 짝이 되는 기록. 같은 종목이 두 번 있으면 첫째는 첫째끼리, 둘째는 둘째끼리 */
function entriesFor(items: RoutineItem[], entries: SessionEntry[]) {
  const used = new Set<SessionEntry>();
  return items.map((it) => {
    const en = entries.find((x) => x.exerciseId === it.exerciseId && !used.has(x));
    if (en) used.add(en);
    return en;
  });
}

/** 이 기록이 루틴에 정해 둔 값과 다른지(바뀐 종목 수, 루틴에 없던 새 종목 수) */
export async function diffWithRoutine(s: Session) {
  if (s.routineId == null) return null;
  const r = await db.routines.get(s.routineId);
  if (!r) return null;
  let changed = 0;
  const pair = entriesFor(r.items, s.entries);
  for (const [i, it] of r.items.entries()) {
    const en = pair[i];
    const p = en ? planFrom(en) : [];
    if (p.length && !samePlan(p, planOf(it))) changed++;
  }
  const added = s.entries.filter((e) => !r.items.some((it) => it.exerciseId === e.exerciseId) && planFrom(e).length).length;
  return { routine: r, changed, added };
}

/** 루틴을 이 기록 값으로 갱신. addNew면 오늘 새로 넣은 종목도 루틴 끝에 추가 */
export async function writeBackWith(s: Session, { addNew }: { addNew: boolean }) {
  if (s.routineId == null) return;
  const r = await db.routines.get(s.routineId);
  if (!r) return;
  const pair = entriesFor(r.items, s.entries);
  const items: RoutineItem[] = r.items.map((it, i) => {
    const en = pair[i];
    const plan = en ? planFrom(en) : [];
    return plan.length ? { ...it, plan, sets: plan.length } : it;
  });
  if (addNew) {
    for (const en of s.entries) {
      if (items.some((it) => it.exerciseId === en.exerciseId)) continue;
      const plan = planFrom(en);
      if (plan.length) items.push({ uid: uid(), exerciseId: en.exerciseId, sets: plan.length, plan, repMin: en.repMin, repMax: en.repMax, restSec: en.restSec });
    }
  }
  await db.routines.update(r.id!, { items });
}

export async function nextRoutineName() {
  const all = await db.routines.toArray();
  let n = all.length + 1;
  while (all.some((r) => r.name === `루틴${n}`)) n++;
  return `루틴${n}`;
}

/** 새 루틴 초안 (DB에는 [저장]할 때 들어간다) */
export async function draftRoutine(): Promise<Routine> {
  const count = await db.routines.count();
  return { name: await nextRoutineName(), timesPerWeek: 1, items: [], order: count, createdAt: Date.now() };
}

export async function applyTemplate(t: Template, list: Exercise[], goal: Goal) {
  const byName = new Map(list.map((e) => [e.name, e]));
  let order = await db.routines.count();
  for (const r of t.routines) {
    const items = r.items.flatMap(([n, sets]) => { const e = byName.get(n); return e ? [makeItem(e, sets, goal)] : []; });
    await db.routines.add({ name: r.name, timesPerWeek: r.timesPerWeek, items, order: order++, createdAt: Date.now() } as Routine);
  }
}

export function move<T>(arr: T[], from: number, to: number) {
  const a = [...arr];
  const [x] = a.splice(from, 1);
  a.splice(to, 0, x);
  return a;
}
