import { db } from '../db';
import { CARDIO_EXTRAS, cardioExtras, cardioSets, cardioStart } from './cardio';
import type { Exercise, Goal, PlanSet, Routine, RoutineItem, Session, SessionEntry } from '../types';
import { defaultRest, isCompound } from './exercises';
import { cleanGroups } from './superset';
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

export interface RoutineDiff {
  /** 무게·횟수·세트 수가 바뀐 종목 수 */
  changed: number;
  /** 오늘 새로 넣은 종목 id */
  added: string[];
  /** 루틴에는 있는데 오늘 기록에서 뺀 종목 id */
  removed: string[];
  reordered: boolean;
  regrouped: boolean;
  /** 이 루틴의 가장 최근 기록인지. 옛 기록이면 그 뒤에 루틴에 넣은 종목을 뺀 것으로 잘못 볼 수 있다 */
  latest: boolean;
}
export const hasDiff = (d: RoutineDiff | null | undefined): d is RoutineDiff => !!d && (d.changed > 0 || d.added.length > 0 || d.removed.length > 0 || d.reordered || d.regrouped);

/** 루틴에도 있는 종목끼리의 묶음 모양. 묶음 id는 달라도 짝이 같으면 같은 묶음 */
function groupShape(items: RoutineItem[], groupOf: (it: RoutineItem, i: number) => string | undefined, keep: (i: number) => boolean) {
  const by = new Map<string, number[]>();
  items.forEach((it, i) => { const g = keep(i) ? groupOf(it, i) : undefined; if (g) by.set(g, [...(by.get(g) ?? []), i]); });
  return JSON.stringify([...by.values()].filter((x) => x.length > 1).sort((x, y) => x[0] - y[0]));
}

/** 이 기록이 루틴과 어떻게 다른지 */
export async function diffWithRoutine(s: Session): Promise<RoutineDiff | null> {
  if (s.routineId == null) return null;
  const r = await db.routines.get(s.routineId);
  if (!r) return null;
  const pair = entriesFor(r.items, s.entries);
  const matched = new Set(pair);
  const order = pair.flatMap((en) => (en ? [s.entries.indexOf(en)] : []));
  const later = await db.sessions.where('startedAt').above(s.startedAt).filter((x) => x.routineId === s.routineId && x.id !== s.id).count();
  return {
    changed: r.items.filter((it, i) => { const p = pair[i] ? planFrom(pair[i]) : []; return p.length > 0 && !samePlan(p, planOf(it)); }).length,
    added: s.entries.filter((e) => !matched.has(e) && planFrom(e).length).map((e) => e.exerciseId),
    removed: r.items.filter((_, i) => !pair[i]).map((it) => it.exerciseId),
    reordered: order.some((v, i) => i > 0 && v < order[i - 1]),
    regrouped: groupShape(r.items, (it) => it.group, (i) => !!pair[i]) !== groupShape(r.items, (_, i) => pair[i]?.group, (i) => !!pair[i]),
    latest: later === 0,
  };
}

/**
 * 루틴을 이 기록대로 바꾼다: 순서, 슈퍼세트, 세트별 값(워밍업 제외). 값을 안 적은 종목은 자리만 옮기고 루틴 값은 그대로 둔다.
 * addNew면 오늘 새로 넣은 종목도 넣고, removeMissing이면 오늘 뺀 종목은 루틴에서도 뺀다.
 */
export async function writeBackWith(s: Session, { addNew, removeMissing }: { addNew: boolean; removeMissing: boolean }) {
  if (s.routineId == null) return;
  const r = await db.routines.get(s.routineId);
  if (!r) return;
  const pair = entriesFor(r.items, s.entries);
  const items = s.entries.flatMap((en): RoutineItem[] => {
    const plan = planFrom(en);
    const i = pair.indexOf(en);
    if (i >= 0) return [{ ...r.items[i], group: en.group, ...(plan.length ? { plan, sets: plan.length } : {}) }];
    return addNew && plan.length ? [{ uid: uid(), exerciseId: en.exerciseId, sets: plan.length, plan, repMin: en.repMin, repMax: en.repMax, restSec: en.restSec, group: en.group }] : [];
  });
  // 남겨 두는 종목은 루틴에서 바로 앞에 있던 종목 뒤에 끼운다
  if (!removeMissing) r.items.forEach((it, i) => {
    if (pair[i]) return;
    let at = i ? items.findIndex((x) => x.uid === r.items[i - 1].uid) + 1 : 0;
    while (at > 0 && at < items.length && items[at].group && items[at].group === items[at - 1].group && items[at].group !== it.group) at++; // 슈퍼세트 사이는 가르지 않게
    items.splice(at, 0, it);
  });
  await db.routines.update(r.id!, { items: cleanGroups(items) });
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
