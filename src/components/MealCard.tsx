import { useLiveQuery } from 'dexie-react-hooks';
import { Camera, Image as ImageIcon, Loader2, Pencil, Plus, Trash2, Utensils, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { db } from '../db';
import { analyzeMeal } from '../lib/mealAi';
import { askGemini, imageToBase64 } from '../lib/ai';
import { runJob, useJobs } from '../lib/jobs';
import { dateKey } from '../lib/session';
import { useDailyTargets } from '../lib/targets';
import type { Meal, MealItem } from '../types';
import { Sheet, toast } from './ui';

const sum = (items: MealItem[], k: keyof Omit<MealItem, 'name' | 'amount'>) => Math.round(items.reduce((a, x) => a + (Number(x[k]) || 0), 0));

/** 하루 식단: 사진 찍으면 AI가 칼로리 추정 → 고쳐서 저장. 목표 칼로리·단백질과 비교 */
export function MealCard({ day }: { day: number }) {
  const key = dateKey(day);
  const meals = useLiveQuery(() => db.meals.where('date').equals(key).sortBy('time'), [key], []);
  const target = useDailyTargets();
  const fileRef = useRef<HTMLInputElement>(null);
  const albumRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Meal | null>(null);
  const pending = useJobs('meal').filter((j) => j.date === key);
  const [photo, setPhoto] = useState<{ data: string; mimeType: string; dataUrl: string } | null>(null);
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);

  const all = meals.flatMap((m) => m.items);
  const kcal = sum(all, 'kcal'), protein = sum(all, 'protein'), carbs = sum(all, 'carbs'), fat = sum(all, 'fat');

  const pick = async (f: File | undefined) => {
    if (!f) return;
    try { setPhoto(await imageToBase64(f)); setAsking(true); } catch { toast('사진을 읽지 못했어요'); }
  };

  /** 창은 바로 닫고 분석은 뒤에서. 끝나면 자동 저장 → 목록에서 눌러 고칠 수 있다 */
  const analyze = async () => {
    if (!photo && !note.trim()) return;
    const ph = photo, memo = note.trim(), date = key, time = Date.now();
    const thumb = ph ? (await imageToBase64(await (await fetch(ph.dataUrl)).blob(), 240, 0.7)).dataUrl : undefined;
    setAsking(false); setPhoto(null); setNote('');
    toast('AI가 분석 중이에요. 다른 화면에 가도 돼요');
    runJob({ kind: 'meal', label: 'AI 식단 분석', date, thumb }, async () => {
      const r = await analyzeMeal(memo, ph, askGemini);
      if (!r.items?.length) throw new Error('음식을 찾지 못했어요. 메모로 설명을 더해 보세요');
      const items = r.items.map(roundItem);
      await db.meals.add({ date, time, title: r.title || '식사', items, thumb });
      toast(`분석 완료 · ${r.title || '식사'} ${sum(items, 'kcal')}kcal (눌러서 고칠 수 있어요)`, 3500);
    }, (msg) => toast(msg, 3500));
  };

  return (
    <>
      {/* 남은 칼로리가 주인공 */}
      <div className="hero">
        {/* 먹은 칼로리 · 남은(넘친) 칼로리 나란히 */}
        <div className="hero-stats" style={{ marginTop: 0 }}>
          <div><div className="hero-label">먹은 칼로리</div><div className="hero-big">{kcal.toLocaleString()}<small> kcal</small></div></div>
          {target.kcal ? <div><div className="hero-label">{kcal > target.kcal ? '목표보다 더' : '남은 칼로리'}</div><div className="hero-big">{Math.abs(target.kcal - kcal).toLocaleString()}<small> kcal</small></div></div> : null}
        </div>
        {target.kcal ? <div className="hero-track"><span style={{ width: `${Math.min(100, (kcal / target.kcal) * 100)}%` }} /></div> : null}
        <div className="hero-row">
          <span>단백질 <b>{protein}</b>{target.protein ? ` / ${target.protein}` : ''}g</span>
          <span>탄수 <b>{carbs}</b>g</span>
          <span>지방 <b>{fat}</b>g</span>
        </div>
        {!target.kcal && <div className="hero-label" style={{ marginTop: 6 }}>프로필에 키·나이·성별·체중을 넣으면 목표와 비교해요</div>}
      </div>

      <div className="meal-add">
        <button className="btn primary grow" onClick={() => fileRef.current?.click()} aria-label="카메라로 찍기"><Camera size={18} />사진</button>
        <button className="btn grow" onClick={() => albumRef.current?.click()} aria-label="갤러리에서 고르기"><ImageIcon size={18} />앨범</button>
      </div>
      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={albumRef} type="file" accept="image/*" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      <div className="list meal-list">

      {pending.map((j) => (
        <div key={j.id} className="meal-row">
          {j.thumb ? <img src={j.thumb} alt="" /> : <span className="meal-ph"><Loader2 size={16} className="spin" /></span>}
          <span className="grow"><span className="list-title" style={{ display: 'block' }}>AI가 분석 중…</span><span className="list-sub">다른 화면에 가도 계속 분석해요</span></span>
          <Loader2 size={18} className="spin muted" />
        </div>
      ))}
      {meals.map((m) => (
        <button key={m.id} className="meal-row" onClick={() => setDraft(m)}>
          {m.thumb ? <img src={m.thumb} alt="" /> : <span className="meal-ph"><Utensils size={16} /></span>}
          <span className="grow" style={{ textAlign: 'left' }}>
            <span className="list-title ellipsis" style={{ display: 'block' }}>{m.title}</span>
            <span className="list-sub">{new Date(m.time).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })} · 단백질 {sum(m.items, 'protein')}g</span>
          </span>
          <b className="tnum">{sum(m.items, 'kcal')}<small className="muted"> kcal</small></b>
        </button>
      ))}
      <button className="meal-row" onClick={() => { setPhoto(null); setAsking(true); }}>
        <span className="meal-ph dashed"><Pencil size={16} /></span>
        <span className="grow" style={{ textAlign: 'left' }}><span className="list-title" style={{ display: 'block' }}>글로 적어서 추가</span>{meals.length === 0 && <span className="list-sub">사진이나 글로 올리면 AI가 칼로리·단백질을 계산해요</span>}</span>
      </button>
      </div>

      {asking && (
        <Sheet title="식단 분석" onClose={() => { setAsking(false); setPhoto(null); }}
          footer={<button className="btn primary block" disabled={!photo && !note.trim()} onClick={analyze}>AI로 칼로리 계산</button>}>
          {photo
            ? <img src={photo.dataUrl} alt="식사 사진" className="meal-photo" />
            : (
              <div className="row" style={{ gap: 8 }}>
                <button className="meal-photo empty grow" onClick={() => fileRef.current?.click()}><Camera size={26} /><span>촬영</span></button>
                <button className="meal-photo empty grow" onClick={() => albumRef.current?.click()}><ImageIcon size={26} /><span>앨범에서</span></button>
              </div>
            )}
          <div className="field mt">
            <span className="field-label">메모 <span className="muted">(선택 · 양이나 메뉴를 적으면 더 정확해요)</span></span>
            <textarea className="input" style={{ height: 84, padding: 12, resize: 'none' }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 밥 반 공기만 먹음, 닭가슴살 150g" />
          </div>
          <p className="tiny muted">사진만으로는 양·기름을 정확히 알 수 없어서 오차가 있어요. 결과를 보고 고칠 수 있어요.</p>
        </Sheet>
      )}

      {draft && <MealEditor meal={draft} onClose={() => setDraft(null)} />}
    </>
  );
}

const roundItem = (x: MealItem): MealItem => ({ ...x, kcal: Math.round(x.kcal), protein: Math.round(x.protein), carbs: Math.round(x.carbs), fat: Math.round(x.fat) });

/** AI 결과 확인·수정 후 저장 (저장된 끼니도 여기서 고치거나 지움) */
function MealEditor({ meal, onClose }: { meal: Meal; onClose: () => void }) {
  const [m, setM] = useState<Meal>(meal);
  const setItem = (i: number, p: Partial<MealItem>) => setM({ ...m, items: m.items.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const num = (v: string) => (v === '' ? 0 : Math.max(0, Number(v.replace(',', '.')) || 0));
  const save = async () => {
    const items = m.items.filter((x) => x.name.trim());
    if (!items.length) { toast('음식을 하나 이상 남겨 주세요'); return; }
    await db.meals.put({ ...m, items });
    toast(meal.id ? '식단을 고쳤어요' : '식단을 저장했어요');
    onClose();
  };
  const del = async () => {
    if (meal.id == null || !confirm('이 끼니 기록을 지울까요?')) return;
    await db.meals.delete(meal.id);
    onClose();
  };
  return (
    <Sheet title={meal.id ? '식단 고치기' : 'AI 추정 결과'} onClose={onClose}
      right={meal.id != null ? <button className="icon-btn danger" onClick={del} aria-label="끼니 삭제"><Trash2 size={20} /></button> : undefined}
      footer={<div className="row"><div className="grow small text-2"><b className="tnum">{sum(m.items, 'kcal')}</b>kcal · 단백질 <b className="tnum">{sum(m.items, 'protein')}</b>g</div><button className="btn primary" style={{ minWidth: 110 }} onClick={save}>저장</button></div>}>
      {m.thumb && <img src={m.thumb} alt="" className="meal-photo sm" />}
      <input className="input" value={m.title} onChange={(e) => setM({ ...m, title: e.target.value })} aria-label="끼니 이름" style={{ marginBottom: 12, fontWeight: 700 }} />
      {m.items.map((x, i) => (
        <div key={i} className="meal-item">
          <div className="row" style={{ gap: 6 }}>
            <input className="input" style={{ height: 40 }} value={x.name} onChange={(e) => setItem(i, { name: e.target.value })} aria-label="음식 이름" />
            <button className="icon-btn sm" onClick={() => setM({ ...m, items: m.items.filter((_, j) => j !== i) })} aria-label="음식 빼기"><X size={17} /></button>
          </div>
          <input className="input" style={{ height: 36, fontSize: 14, marginTop: 6 }} value={x.amount} onChange={(e) => setItem(i, { amount: e.target.value })} aria-label="양" placeholder="양" />
          <div className="meal-nums">
            {(['kcal', 'protein', 'carbs', 'fat'] as const).map((k) => (
              <label key={k}><span>{k === 'kcal' ? 'kcal' : k === 'protein' ? '단백질 g' : k === 'carbs' ? '탄수 g' : '지방 g'}</span>
                <input className="cell filled" inputMode="decimal" value={String(x[k])} onChange={(e) => setItem(i, { [k]: num(e.target.value) })} />
              </label>
            ))}
          </div>
        </div>
      ))}
      <button className="btn sm" onClick={() => setM({ ...m, items: [...m.items, { name: '', amount: '', kcal: 0, protein: 0, carbs: 0, fat: 0 }] })}><Plus size={15} />음식 추가</button>
    </Sheet>
  );
}
