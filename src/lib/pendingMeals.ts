import { toast } from '../components/ui';
import { db } from '../db';
import type { MealItem, PendingMeal } from '../types';
import { askGemini, CutError, imageToBase64 } from './ai';
import { addFav } from './favMeals';
import { runJob } from './jobs';
import { analyzeMeal } from './mealAi';

/**
 * AI 식단 분석 맡기기. 사진과 메모를 먼저 DB(pendingMeals)에 넣고 분석이 끝나야 지운다
 * → 분석 중에 앱을 나가거나 실패해도 다시 시도할 수 있다. 백업에는 들어가지 않는다.
 */
const MAX_TRIES = 3; // 앱을 나가서 끊긴 경우에만 자동으로 다시 하고, 그것도 이만큼까지만
const running = new Set<string>();
const kcalOf = (items: MealItem[]) => Math.round(items.reduce((a, x) => a + (Number(x.kcal) || 0), 0));
const roundItem = (x: MealItem): MealItem => ({ ...x, kcal: Math.round(x.kcal), protein: Math.round(x.protein), carbs: Math.round(x.carbs), fat: Math.round(x.fat) });

/** 보관까지 끝나면 돌아온다(분석은 뒤에서 계속) */
export async function submitMeal(p: { kind: 'meal' | 'fav'; memo: string; date: string; photo: { data: string; mimeType: string; dataUrl: string } | null }) {
  const thumb = p.photo ? (await imageToBase64(await (await fetch(p.photo.dataUrl)).blob(), 240, 0.7)).dataUrl : undefined;
  const id = crypto.randomUUID();
  await db.pendingMeals.add({ id, kind: p.kind, date: p.date, time: Date.now(), memo: p.memo, photo: p.photo ? { data: p.photo.data, mimeType: p.photo.mimeType } : undefined, thumb, tries: 0 });
  void run(id);
}

export async function retryMeal(id: string, memo: string) {
  await db.pendingMeals.update(id, { memo, tries: 0, error: undefined });
  void run(id);
}

async function run(id: string) {
  if (running.has(id)) return;
  running.add(id);
  let hid = document.hidden, cut = false, again = false, failed = '';
  const onHide = () => { if (document.hidden) hid = true; };
  document.addEventListener('visibilitychange', onHide);
  try {
    const row = await db.pendingMeals.get(id);
    if (!row) return;
    await db.pendingMeals.update(id, { tries: row.tries + 1, error: undefined });
    const fav = row.kind === 'fav';
    await runJob({ kind: row.kind, label: fav ? 'AI 음식 계산' : 'AI 식단 분석' }, async () => {
      const r = await analyzeMeal(row.memo, row.photo ?? null, askGemini).catch((e) => { cut = e instanceof CutError; throw e; });
      if (!r.items?.length) throw new Error('음식을 찾지 못했어요. 메모로 설명을 더해 보세요');
      await finish(row, r.title, r.items.map(roundItem));
    }, (msg) => { failed = msg; });
    if (!failed) return;
    // 앱을 나간 사이 연결이 끊긴 것이면 실패로 치지 않고, 돌아왔을 때 다시 한다
    again = hid && cut && row.tries + 1 < MAX_TRIES;
    if (again) return;
    if (await db.pendingMeals.update(id, { error: failed })) toast(`${failed} · 사진과 메모는 남겨 뒀어요`, 4000);
  } finally {
    document.removeEventListener('visibilitychange', onHide);
    running.delete(id);
    if (again && !document.hidden) void run(id);
  }
}

async function finish(row: PendingMeal, title: string, items: MealItem[]) {
  const name = title || (row.kind === 'fav' ? '음식' : '식사');
  const ok = await db.transaction('rw', db.meals, db.kv, db.pendingMeals, async () => {
    if (!(await db.pendingMeals.get(row.id))) return false; // 그사이 버렸거나 백업을 불러왔다
    if (row.kind === 'fav') await addFav({ title: name, items, thumb: row.thumb });
    else await db.meals.add({ date: row.date, time: row.time, title: name, items, thumb: row.thumb });
    await db.pendingMeals.delete(row.id);
    return true;
  });
  if (!ok) return;
  if (row.kind === 'fav') toast(`자주 먹는 음식에 저장 · ${name} ${kcalOf(items)}kcal (전체 보기에서 고칠 수 있어요)`, 4000);
  else toast(`분석 완료 · ${name} ${kcalOf(items)}kcal (눌러서 고칠 수 있어요)`, 3500);
}

/** 앱을 켤 때와 다시 돌아왔을 때, 끊긴 분석을 이어서 한다 */
export function resumeMeals() {
  const go = async () => {
    if (document.hidden) return;
    for (const r of await db.pendingMeals.toArray()) {
      if (r.error || running.has(r.id)) continue;
      if (r.tries < MAX_TRIES) void run(r.id);
      else await db.pendingMeals.update(r.id, { error: '분석이 여러 번 끊겼어요' });
    }
  };
  void go();
  document.addEventListener('visibilitychange', go);
  return () => document.removeEventListener('visibilitychange', go);
}
