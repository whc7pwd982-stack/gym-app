import type { Exercise, SetLog } from '../types';

/**
 * 유산소 기구마다 화면에 나오는 값이 달라서, 기구에 맞는 칸만 보여준다.
 * 시간은 모든 기구에 있고(배틀로프는 초), 나머지 칸은 비워도 된다.
 */
export type CardioSet = Pick<SetLog, 'seconds' | 'distance' | 'speed' | 'incline' | 'level' | 'spm' | 'rpm' | 'kcal'>;
export type CardioKey = keyof CardioSet;
export interface CardioField { k: CardioKey; label: string; decimal: boolean; /** 저장 값 = 입력 값 × scale */ scale: number; text: (v: number) => string }
export interface CardioKind {
  fields: CardioField[];
  /** 다음 목표에서 이 칸을 step(저장 값)만큼 올린다 */
  up: { k: CardioKey; step: number };
  /** 입력값으로 계산해 보여줄 칸 */
  calc?: { label: string; of: (x: Partial<CardioSet>) => string | null; /** 저장한 기록에도 보여준다 */ inLog?: boolean };
}

const r = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
export function fmtDur(sec: number) {
  const s = Math.round(sec), m = Math.floor(s / 60);
  return !m ? `${s}초` : s % 60 ? `${m}분 ${s % 60}초` : `${m}분`;
}
const MIN: CardioField = { k: 'seconds', label: '분', decimal: true, scale: 60, text: fmtDur };
const SEC: CardioField = { k: 'seconds', label: '초', decimal: false, scale: 1, text: fmtDur };
const SPEED: CardioField = { k: 'speed', label: 'km/h', decimal: true, scale: 1, text: (v) => `${r(v)}km/h` };
const INCLINE: CardioField = { k: 'incline', label: '경사 %', decimal: true, scale: 1, text: (v) => (v ? `경사 ${v}%` : '') };
const LEVEL: CardioField = { k: 'level', label: '레벨', decimal: false, scale: 1, text: (v) => `레벨 ${v}` };
const SPM: CardioField = { k: 'spm', label: 'SPM (계단/분)', decimal: false, scale: 1, text: (v) => `${v}SPM` };
const RPM: CardioField = { k: 'rpm', label: 'RPM', decimal: false, scale: 1, text: (v) => `${v}RPM` };
const METER: CardioField = { k: 'distance', label: '거리 m', decimal: false, scale: 1, text: (v) => `${v.toLocaleString()}m` };
const KM: CardioField = { k: 'distance', label: '거리 km', decimal: true, scale: 1000, text: (v) => `${r(v / 1000, 2)}km` };
const KCAL: CardioField = { k: 'kcal', label: '칼로리', decimal: false, scale: 1, text: (v) => `${v}kcal` };

const clock = (sec: number) => { const s = Math.round(sec); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const per = (x: Partial<CardioSet>, m: number) => (x.seconds && x.distance ? clock((x.seconds / x.distance) * m) : null);

const treadmill: CardioKind = { fields: [MIN, SPEED, INCLINE], up: { k: 'speed', step: 0.5 }, calc: { label: '거리', of: (x) => (x.seconds && x.speed ? `${r((x.speed * x.seconds) / 3600, 2)}km` : null) } };
/** 천국의 계단 한 칸 높이. StairMaster·Matrix 모두 8인치(20.3cm) */
const STEP_M = 0.203;
/** 레벨은 기구마다 빠르기가 달라서, 1분에 오르는 계단 수(SPM)로 적고 오른 높이를 계산한다 */
const stairs: CardioKind = { fields: [MIN, SPM], up: { k: 'spm', step: 5 }, calc: { label: '오른 높이', of: (x) => (x.seconds && x.spm ? `약 ${Math.round((x.seconds / 60) * x.spm * STEP_M).toLocaleString()}m` : null), inLog: true } };
/** 자전거·일립티컬의 레벨은 속도가 아니라 페달 저항이다. 자전거는 같은 레벨도 회전수에 따라 힘이 달라져서 RPM도 적는다 */
const bike: CardioKind = { fields: [MIN, LEVEL, RPM], up: { k: 'level', step: 1 } };
const elliptical: CardioKind = { fields: [MIN, LEVEL], up: { k: 'level', step: 1 } };
/** 레벨이 20까지인 기구가 많아서 그 위로는 올리라고 하지 않는다 */
const LEVEL_TOP = 20;
/** 천국의 계단은 160SPM쯤이 한계인 기구가 많다 */
const SPM_TOP = 150;
const erg: CardioKind = { fields: [MIN, METER], up: { k: 'distance', step: 50 }, calc: { label: '500m당', of: (x) => per(x, 500) } };
const airBike: CardioKind = { fields: [MIN, KCAL], up: { k: 'kcal', step: 5 } };
const rope: CardioKind = { fields: [SEC], up: { k: 'seconds', step: 5 } };
const other: CardioKind = { fields: [MIN, KM], up: { k: 'distance', step: 100 }, calc: { label: '1km당', of: (x) => per(x, 1000) } };

/** 이름으로 고른다(내 종목도 이름이 맞으면 같은 칸을 쓴다) */
export function cardioKind(e: Exercise): CardioKind {
  const n = [e.name, ...e.aliases].join(' ');
  return /배틀 ?로프/.test(n) ? rope
    : /러닝 ?머신|트레드밀/.test(n) ? treadmill
    : /천국|계단|스텝밀|스텝퍼/.test(n) ? stairs
    : /로잉|스키에르그/.test(n) ? erg
    : /어썰트|에어 ?바이크|에코 ?바이크/.test(n) ? airBike
    : /일립티컬|크로스 ?트레이너|아크 ?트레이너/.test(n) ? elliptical
    : /자전거|스피닝|바이크|사이클/.test(n) ? bike
    : other;
}
/** 짧게 여러 번 하는 종목만 여러 세트로 시작하고, 나머지는 한 번에 쭉 하므로 1세트 */
export const cardioSets = (e: Exercise, n: number) => (cardioKind(e) === rope ? n : 1);
export const cardioStart = (e: Exercise) => (cardioKind(e) === rope ? 30 : 20 * 60);

/** 저장한 세트를 글로: "21분 · 68SPM · 약 290m" */
export function cardioLogText(e: Exercise, x: Partial<CardioSet>) {
  const { calc } = cardioKind(e);
  return [cardioText(e, x, 'both'), calc?.inLog ? calc.of(x) : null].filter(Boolean).join(' · ');
}

/** 저장 값 ↔ 입력칸 숫자 */
export const toInput = (f: CardioField, x: Partial<CardioSet>) => { const v = x[f.k]; return v == null ? null : r(v / f.scale, 2); };
export const fromInput = (f: CardioField, v: number | null): Partial<CardioSet> => ({ [f.k]: v == null ? null : r(v * f.scale, 2) });

/** 속도(km/h) ↔ 페이스(1km에 걸리는 시간). 5'30" */
export function paceOfSpeed(kmh: number) { const s = Math.round(3600 / kmh); return `${Math.floor(s / 60)}'${String(s % 60).padStart(2, '0')}"`; }
/** 5'30" → 330초. 숫자 하나나 둘만 있으면 분으로 본다. 1분~60분을 벗어나면 null */
export function parsePace(t: string): number | null {
  const m = t.match(/^(\d+)(?:'(\d{2})"?)?$/);
  if (Number(m?.[2] ?? 0) > 59) return null; // 5'90" 같은 페이스는 없다
  const s = m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : 0;
  return s >= 60 && s <= 3600 ? s : null;
}
/** 페이스를 다시 보여줄 때 1초도 안 틀어지게 소수 넷째 자리까지 저장한다 */
export const fromPace = (sec: number | null) => (sec == null ? null : r(3600 / sec, 4));

/** "20분 · 8km/h · 경사 5%". pace: 속도를 페이스로('only') 또는 둘 다('both') */
export function cardioText(e: Exercise, x: Partial<CardioSet>, pace?: 'only' | 'both') {
  return cardioKind(e).fields.map((f) => {
    const v = x[f.k];
    if (v == null) return '';
    if (f.k === 'speed' && v > 0 && pace) return pace === 'only' ? `${paceOfSpeed(v)}/km` : `${f.text(v)} (${paceOfSpeed(v)})`;
    return f.text(v);
  }).filter(Boolean).join(' · ');
}
export const CARDIO_EXTRAS = ['speed', 'incline', 'level', 'spm', 'rpm', 'kcal'] as const;
/** 복사할 때 쓰는 유산소 값(없는 칸은 만들지 않는다) */
export function cardioExtras(x: Partial<CardioSet>): Partial<CardioSet> {
  return Object.fromEntries(CARDIO_EXTRAS.filter((k) => x[k] != null).map((k) => [k, x[k]]));
}

/** 다음 목표. 30분까지는 시간을 늘리고, 그 뒤엔 속도·레벨을 올린다. 거리·칼로리 기구는 같은 시간에 조금 더 */
export function nextCardio(e: Exercise, sets: CardioSet[]): { set: Partial<CardioSet>; note: string; harder: boolean } | null {
  const kind = cardioKind(e), { k, step } = kind.up;
  const top = sets.reduce<CardioSet | null>((a, x) => (!a || (x.seconds ?? 0) > (a.seconds ?? 0) || ((x.seconds ?? 0) === (a.seconds ?? 0) && (x[k] ?? 0) > (a[k] ?? 0)) ? x : a), null);
  if (!top) return null;
  const base = Object.fromEntries(kind.fields.filter((f) => top[f.k] != null).map((f) => [f.k, top[f.k]])) as Partial<CardioSet>;
  const sec = top.seconds ?? 0, v = top[k];
  if (k === 'seconds') return { set: { ...base, seconds: sec + step }, note: `가장 오래 한 세트보다 ${step}초 더 해보세요`, harder: false };
  const byTime = k === 'speed' || k === 'level' || k === 'spm';
  if (v && (!byTime || sec >= 30 * 60) && !(k === 'level' && v + step > LEVEL_TOP) && !(k === 'spm' && v + step > SPM_TOP)) {
    const f = kind.fields.find((x) => x.k === k)!;
    const more = k === 'level' ? '레벨을 1 올려보세요' : k === 'speed' ? `속도를 ${step}km/h 올려보세요` : k === 'spm' ? `SPM을 ${step} 올려보세요` : `${f.text(step)} 더 해보세요`;
    return { set: { ...base, [k]: r(v + step, 2) }, note: k === 'spm' ? `같은 시간 동안 ${more}` : sec ? `같은 시간에 ${more}` : more, harder: byTime };
  }
  if (!sec) return { set: { seconds: 20 * 60 }, note: '시간도 같이 적으면 다음 목표가 더 정확해요', harder: false };
  return { set: { ...base, seconds: sec + 60 }, note: v ? '같은 설정으로 1분 더 해보세요' : '지난번보다 1분 더 해보세요', harder: false };
}
