import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import type { Meal, MealItem } from '../types';

/** 자주 먹는 음식. kv에 넣어 두므로 백업 내보내기·불러오기에 자동으로 포함된다 */
export interface FavMeal { id: string; title: string; items: MealItem[]; thumb?: string; addedAt: number; used: number }
const KEY = 'favMeals';

const read = async () => ((await db.kv.get(KEY))?.value as FavMeal[] | undefined) ?? [];
/** 읽고 고쳐 쓰는 걸 한 번에(연달아 눌러도 빠지지 않게) */
const change = (fn: (all: FavMeal[]) => FavMeal[]) => db.transaction('rw', db.kv, async () => { await db.kv.put({ key: KEY, value: fn(await read()) }); });

/** 많이 쓴 것부터, 같으면 최근에 저장한 것부터 */
export function useFavMeals(): FavMeal[] {
  const all = useLiveQuery(read, [], []);
  return [...all].sort((a, b) => b.used - a.used || b.addedAt - a.addedAt);
}

const copy = (items: MealItem[]) => items.map((x) => ({ ...x }));
export const sameItems = (a: MealItem[], b: MealItem[]) => JSON.stringify(a) === JSON.stringify(b);

/** id를 주면 그 음식을 고치고, 없으면 새로 저장(이름이 같은 게 있으면 새 값으로 바꾼다) */
export function saveFav(f: Pick<Meal, 'title' | 'items' | 'thumb'>, id?: string) {
  return change((all) => {
    const old = all.find((x) => (id ? x.id === id : x.title === f.title));
    const next: FavMeal = { id: old?.id ?? crypto.randomUUID(), title: f.title, items: copy(f.items), thumb: f.thumb, addedAt: old?.addedAt ?? Date.now(), used: old?.used ?? 0 };
    return old ? all.map((x) => (x === old ? next : x)) : [...all, next];
  });
}
/** AI가 만든 음식 저장: 같은 이름이 있으면 덮어쓰지 않고 "이름 (2)"로 */
export function addFav(f: Pick<Meal, 'title' | 'items' | 'thumb'>) {
  return change((all) => {
    let title = f.title;
    for (let n = 2; all.some((x) => x.title === title); n++) title = `${f.title} (${n})`;
    return [...all, { id: crypto.randomUUID(), title, items: copy(f.items), thumb: f.thumb, addedAt: Date.now(), used: 0 }];
  });
}
export const removeFav = (id: string) => change((all) => all.filter((x) => x.id !== id));

/** 전에 먹은 끼니를 그날 식단에 새로 기록. 되돌리는 함수를 돌려준다 */
export async function logMeal(f: Pick<Meal, 'title' | 'items' | 'thumb'>, date: string) {
  const id = await db.meals.add({ date, time: Date.now(), title: f.title, items: copy(f.items), thumb: f.thumb });
  return () => db.meals.delete(id);
}

/** 그날 식단에 바로 기록(AI 안 거침). 되돌리는 함수를 돌려준다 */
export async function logFav(f: FavMeal, date: string) {
  const id = await db.transaction('rw', db.meals, db.kv, async () => {
    const n = await db.meals.add({ date, time: Date.now(), title: f.title, items: copy(f.items), thumb: f.thumb });
    await change((all) => all.map((x) => (x.id === f.id ? { ...x, used: x.used + 1 } : x)));
    return n;
  });
  return () => db.transaction('rw', db.meals, db.kv, async () => {
    await db.meals.delete(id);
    await change((all) => all.map((x) => (x.id === f.id ? { ...x, used: Math.max(0, x.used - 1) } : x)));
  });
}
