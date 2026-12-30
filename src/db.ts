import Dexie, { type Table } from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { clearDrafts } from './lib/logDraft';
import type { BodyWeight, Exercise, Meal, PendingMeal, Routine, Session, Settings } from './types';

class GymDB extends Dexie {
  routines!: Table<Routine, number>;
  sessions!: Table<Session, number>;
  favorites!: Table<{ exerciseId: string; addedAt: number }, string>;
  customExercises!: Table<Exercise, string>;
  kv!: Table<{ key: string; value: unknown }, string>;
  bodyweights!: Table<BodyWeight, string>;
  meals!: Table<Meal, number>;
  pendingMeals!: Table<PendingMeal, string>;

  constructor() {
    super('gym-app');
    this.version(1).stores({
      routines: '++id, order',
      sessions: '++id, startedAt, endedAt, routineId',
      favorites: 'exerciseId',
      customExercises: 'id',
      kv: 'key',
    });
    // v2: 실시간 운동(진행 중) 개념 제거 → 모든 기록은 저장된 날짜별 기록. 체중 기록 추가
    this.version(2).stores({ bodyweights: 'date' }).upgrade(async (tx) => {
      await tx.table('sessions').toCollection().modify((s: Session) => {
        if (!s.endedAt) s.endedAt = s.startedAt;
        delete s.prevEndedAt;
      });
    });
    // v3: 식단 기록
    this.version(3).stores({ meals: '++id, date' });
    // v4: AI 분석을 기다리는 끼니(사진·메모)
    this.version(4).stores({ pendingMeals: 'id' });
  }
}

export const db = new GymDB();

export const DEFAULT_SETTINGS: Settings = {
  bodyweight: null,
  level: 'beginner',
  sex: null,
  birthYear: null,
  heightCm: null,
  goal: 'hypertrophy',
  phase: 'maintain',
  defaultRestCompound: 150,
  defaultRestIsolation: 90,
  plateSide: 2.5,
  dumbbellStep: 2,
  machineStep: 5,
  cableStep: 2.5,
  barKg: 20,
  targetRir: 0,
  smithBarKg: 10,
  unit: 'kg',
  lbPlateSide: 2.5,
  lbDumbbellStep: 5,
  lbMachineStep: 10,
  lbCableStep: 5,
};

export async function getSettings(): Promise<Settings> {
  const row = await db.kv.get('settings');
  return { ...DEFAULT_SETTINGS, ...((row?.value as Settings) ?? {}) };
}

export async function saveSettings(s: Settings) {
  await db.kv.put({ key: 'settings', value: s });
}

/** 바꿀 항목만 최신 설정에 합쳐 저장. 화면이 들고 있던 옛 설정으로 방금 바꾼 다른 항목을 덮어쓰지 않게 */
export function patchSettings(p: Partial<Settings> | ((s: Settings) => Partial<Settings>)) {
  return db.transaction('rw', db.kv, async () => {
    const s = await getSettings();
    await saveSettings({ ...s, ...(typeof p === 'function' ? p(s) : p) });
  });
}

export function useSettings(): Settings {
  const row = useLiveQuery(() => db.kv.get('settings'), []);
  return useMemo(() => ({ ...DEFAULT_SETTINGS, ...((row?.value as Settings) ?? {}) }), [row]);
}

/**
 * 날짜별 체중 저장. 그 날짜가 가장 최근 기록이면 프로필 체중도 같이 맞춘다(체중은 한 곳에서 관리).
 * kg가 null이면 그 날짜 기록을 지운다.
 */
export async function saveBodyweight(date: string, kg: number | null) {
  if (kg == null) await db.bodyweights.delete(date);
  else await db.bodyweights.put({ date, kg });
  const latest = await db.bodyweights.orderBy('date').last();
  const s = await getSettings();
  const next = latest?.kg ?? s.bodyweight;
  if (next !== s.bodyweight) await patchSettings({ bodyweight: next });
}

/** 기준 날짜 이전(포함) 가장 최근 체중 기록 */
export function useLatestBodyweight(onOrBefore?: string) {
  return useLiveQuery(async () => {
    const all = await db.bodyweights.orderBy('date').toArray();
    const list = onOrBefore ? all.filter((w) => w.date <= onOrBefore) : all;
    return list[list.length - 1] ?? null;
  }, [onOrBefore]);
}

/** 가장 최근 체중(체중 기록 → 없으면 프로필 값) */
export function useBodyweight(): number | null {
  const s = useSettings();
  const last = useLiveQuery(() => db.bodyweights.orderBy('date').last(), []);
  return last?.kg ?? s.bodyweight;
}

export async function exportAll() {
  return {
    app: 'gym-app',
    version: 2,
    exportedAt: new Date().toISOString(),
    routines: await db.routines.toArray(),
    sessions: await db.sessions.toArray(),
    favorites: await db.favorites.toArray(),
    customExercises: await db.customExercises.toArray(),
    // AI 서버 암호는 백업 파일에 넣지 않는다
    kv: (await db.kv.toArray()).filter((r) => r.key !== 'ai'),
    bodyweights: await db.bodyweights.toArray(),
    meals: await db.meals.toArray(),
  };
}

export async function importAll(data: Awaited<ReturnType<typeof exportAll>>) {
  if (data?.app !== 'gym-app') throw new Error('이 앱의 백업 파일이 아니에요');
  // 지우기 전에 모양부터 확인한다. 일부가 빠지거나 깨진 파일이면 지금 기록을 건드리지 않는다(예전 백업엔 체중·식단이 없을 수 있음)
  const arr = (v: unknown, ok: (x: never) => boolean = () => true) => Array.isArray(v) && v.every((x) => !!x && ok(x as never));
  const opt = (v: unknown, ok?: (x: never) => boolean) => v === undefined || arr(v, ok);
  const good = arr(data.routines, (r: Routine) => arr(r.items))
    && arr(data.sessions, (s: Session) => Number.isFinite(s.startedAt) && arr(s.entries, (e: Session['entries'][number]) => !!e.exerciseId && arr(e.sets)))
    && arr(data.favorites) && arr(data.customExercises, (e: Exercise) => !!e.id) && arr(data.kv, (k: { key: string }) => !!k.key)
    && opt(data.bodyweights, (b: BodyWeight) => !!b.date) && opt(data.meals, (m: Meal) => !!m.date && typeof m.title === 'string' && arr(m.items));
  if (!good || !Number.isFinite(data.version)) throw new Error('백업 파일이 깨졌거나 일부가 빠져 있어요. 지금 기록은 그대로 뒀어요');
  const tables = [db.routines, db.sessions, db.favorites, db.customExercises, db.kv, db.bodyweights, db.meals];
  const ai = await db.kv.get('ai');
  await db.transaction('rw', [...tables, db.pendingMeals], async () => {
    await db.pendingMeals.clear();
    await Promise.all(tables.map((t) => t.clear()));
    await db.routines.bulkAdd(data.routines ?? []);
    await db.sessions.bulkAdd((data.sessions ?? []).map((s) => ({ ...s, endedAt: s.endedAt ?? s.startedAt })));
    await db.favorites.bulkAdd(data.favorites ?? []);
    await db.customExercises.bulkAdd(data.customExercises ?? []);
    await db.kv.bulkAdd(data.kv ?? []);
    await db.bodyweights.bulkAdd(data.bodyweights ?? []);
    await db.meals.bulkAdd(data.meals ?? []);
    if (ai) await db.kv.put(ai); // 이 기기의 AI 연결 정보는 유지
  });
  clearDrafts();
}

export async function requestPersistence() {
  try {
    if (navigator.storage?.persist) await navigator.storage.persist();
  } catch {
    /* 지원 안 하는 브라우저 */
  }
}
