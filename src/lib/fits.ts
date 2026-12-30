import type { Meal, MealItem } from '../types';
import type { FavMeal } from './favMeals';

export interface Fit { key: string; title: string; items: MealItem[]; thumb?: string; kcal: number; protein: number; amount: string; fav?: FavMeal; n: number }

const sum = (items: MealItem[], k: 'kcal' | 'protein') => Math.round(items.reduce((a, x) => a + (Number(x[k]) || 0), 0));
const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/**
 * 남은 칼로리에 맞는, 전에 먹어 본 음식. 자주 먹는 음식이 먼저고 이름이 같은 지난 끼니는 하나로 합친다.
 * 기록된 칼로리도 어림값이라 100kcal 안쪽 차이는 같다고 보고, 그 안에서는 자주 먹은 것부터.
 */
export function fitting(favs: FavMeal[], past: Meal[], left: number, max = 8): Fit[] {
  const by = new Map<string, Fit>();
  const make = (x: { title: string; items: MealItem[]; thumb?: string }, n: number, fav?: FavMeal): Fit => ({
    key: norm(x.title), title: x.title, items: x.items, thumb: x.thumb, kcal: sum(x.items, 'kcal'), protein: sum(x.items, 'protein'),
    amount: x.items.length === 1 ? x.items[0].amount : `${x.items.length}가지`, fav, n,
  });
  for (const f of favs) by.set(norm(f.title), make(f, f.used, f));
  for (const m of [...past].sort((a, b) => b.time - a.time)) {
    const old = by.get(norm(m.title));
    if (old) old.n += 1; else by.set(norm(m.title), make(m, 1));
  }
  const over = Math.max(50, left * 0.1);
  const gap = (x: Fit) => Math.round(Math.abs(left - x.kcal) / 100);
  return [...by.values()].filter((x) => x.kcal >= 50 && x.kcal <= left + over)
    .sort((a, b) => gap(a) - gap(b) || Number(!!b.fav) - Number(!!a.fav) || b.n - a.n || b.protein - a.protein).slice(0, max);
}
