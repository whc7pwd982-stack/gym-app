import type { Exercise, Session, SetLog, WUnit } from '../types';
import { e1rmOf, workingSetsOf } from './strength';
import { fmtW, numU } from './units';

/**
 * 신기록: 종목마다 가장 의미 있는 것 하나만
 * 무게(더 무겁게) → 횟수(해 본 무게로 더 많이) → 추정 1RM. 버티기 종목은 시간.
 * 처음 하는 종목은 비교할 게 없으니 신기록으로 치지 않는다. 워밍업·드롭은 뺀다.
 */
export interface LiftRecord {
  exerciseId: string;
  name: string;
  kind: 'weight' | 'reps' | 'e1rm' | 'time';
  /** 새 기록 값 (비교·중복 확인용) */
  value: number;
  /** "62.5kg × 8회" */
  now: string;
  /** "+2.5kg" */
  gain: string;
  /** "이전 최고 60kg" */
  prev: string;
  prevAt: number;
}

/** 신기록 창에 보일 한 줄 (러닝도 같이 쓴다) */
export type RecordLine = Omit<LiftRecord, 'kind' | 'value'>;

const EPS = 0.05;
type Row = { w: number; r: number; x: SetLog; t: number };

export function recordsOf(session: Session, others: Session[], map: Map<string, Exercise>, unitOf: (e: Exercise) => WUnit): LiftRecord[] {
  const past = others.filter((o) => o.endedAt && o.id !== session.id);
  const out: LiftRecord[] = [];
  for (const id of new Set(session.entries.map((e) => e.exerciseId))) {
    const e = map.get(id);
    if (!e || e.metric === 'cardio') continue;
    const rows = (s: Session): Row[] => s.entries.filter((en) => en.exerciseId === id).flatMap((en) => workingSetsOf(en.sets)).map((x) => ({
      // 보조 머신은 보조 무게가 적을수록 잘한 것 → 부호를 뒤집어 같은 규칙으로 비교
      w: e.metric === 'assisted' ? -(x.weight ?? NaN) : x.weight ?? 0, r: x.reps ?? 0, x, t: s.startedAt,
    }));
    const now = rows(session), old = past.flatMap(rows);
    if (!now.length || !old.length) continue;
    const r = best(e, now, old, unitOf(e));
    if (r) out.push({ exerciseId: id, name: e.name, ...r });
  }
  return out;
}

const top = (list: Row[], f: (r: Row) => number) => list.reduce<Row | null>((a, r) => (f(r) > 0 && (!a || f(r) > f(a)) ? r : a), null);

function best(e: Exercise, now: Row[], old: Row[], u: WUnit): Omit<LiftRecord, 'exerciseId' | 'name'> | null {
  if (e.metric === 'hold') {
    const sec = (r: Row) => r.x.seconds ?? 0;
    const a = top(now, sec), b = top(old, sec);
    return a && b && sec(a) > sec(b) ? { kind: 'time', value: sec(a), now: `${sec(a)}초`, gain: `+${sec(a) - sec(b)}초`, prev: `이전 최고 ${sec(b)}초`, prevAt: b.t } : null;
  }
  const valid = (r: Row) => Number.isFinite(r.w) && (e.metric === 'carry' ? (r.x.distance ?? 0) > 0 : r.r > 0) && (e.metric === 'bodyweight' || e.metric === 'assisted' || r.w !== 0);
  const n = now.filter(valid), o = old.filter(valid);
  if (!n.length || !o.length) return null;
  const label = (w: number) => (e.metric === 'assisted' ? `보조 ${fmtW(-w, u)}` : e.metric === 'bodyweight' ? (w > 0 ? `+${fmtW(w, u)}` : '맨몸') : fmtW(w, u));
  const withReps = (r: Row) => (e.metric === 'carry' ? `${label(r.w)} · ${r.x.distance}m` : `${label(r.w)} × ${r.r}회`);
  const diff = (d: number) => `${numU(d, u)}${u}`;
  const heavy = (list: Row[]) => list.reduce((a, r) => (r.w > a.w + EPS || (Math.abs(r.w - a.w) <= EPS && r.r > a.r) ? r : a));

  const a = heavy(n), b = heavy(o);
  if (a.w > b.w + EPS) {
    return { kind: 'weight', value: a.w, now: withReps(a), gain: e.metric === 'assisted' ? `보조 −${diff(a.w - b.w)}` : `+${diff(a.w - b.w)}`, prev: `이전 최고 ${label(b.w)}`, prevAt: b.t };
  }
  if (e.metric === 'carry') return null;

  // 해 본 무게에서 횟수를 넘겼을 때만. 바벨·머신은 최고 무게의 80% 이상만 봐서 가볍게 많이 한 날은 뺀다
  let rep: { a: Row; b: Row } | null = null;
  for (const x of n) {
    if (e.metric === 'weight_reps' && x.w < b.w * 0.8) continue;
    if (!o.some((y) => Math.abs(y.w - x.w) <= EPS)) continue;
    const m = o.filter((y) => y.w >= x.w - EPS).reduce((p, y) => (y.r > p.r ? y : p));
    if (x.r > m.r && (!rep || x.w > rep.a.w + EPS || (Math.abs(x.w - rep.a.w) <= EPS && x.r > rep.a.r))) rep = { a: x, b: m };
  }
  if (rep) return { kind: 'reps', value: rep.a.w * 1000 + rep.a.r, now: withReps(rep.a), gain: `+${rep.a.r - rep.b.r}회`, prev: `이전 최고 ${rep.b.r}회`, prevAt: rep.b.t };

  if (e.metric !== 'weight_reps') return null;
  const rm = (r: Row) => e1rmOf(r.x) ?? 0;
  const x = top(n, rm), y = top(o, rm);
  if (!x || !y || rm(x) - rm(y) < 0.5) return null;
  return { kind: 'e1rm', value: rm(x), now: withReps(x), gain: `1RM +${diff(rm(x) - rm(y))}`, prev: `예상 1RM ${fmtW(rm(y), u)} → ${fmtW(rm(x), u)}`, prevAt: y.t };
}

/** 저장한 기록을 고친 경우, 전에도 있던 신기록은 빼고 새로 생긴 것만 */
export function newRecords(session: Session, before: Session | null, others: Session[], map: Map<string, Exercise>, unitOf: (e: Exercise) => WUnit) {
  const had = new Set(before ? recordsOf(before, others, map, unitOf).map((r) => `${r.exerciseId}:${r.kind}:${r.value}`) : []);
  return recordsOf(session, others, map, unitOf).filter((r) => !had.has(`${r.exerciseId}:${r.kind}:${r.value}`));
}
