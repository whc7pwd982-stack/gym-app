import { useLiveQuery } from 'dexie-react-hooks';
import { Camera, Image as ImageIcon, Loader2, Pencil, Plus, Star, Trash2, Utensils, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { db } from '../db';
import { analyzeMeal } from '../lib/mealAi';
import { askGemini, imageToBase64 } from '../lib/ai';
import { addFav as storeFav, logFav, removeFav, sameItems, saveFav, useFavMeals, type FavMeal } from '../lib/favMeals';
import { runJob, useJobs } from '../lib/jobs';
import { dateKey } from '../lib/session';
import { useDailyTargets } from '../lib/targets';
import type { Meal, MealItem } from '../types';
import { NumCell, Sheet, dropUndo, toast } from './ui';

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
  const [asking, setAsking] = useState<'meal' | 'fav' | null>(null); // 무엇을 만들지: 끼니 기록 / 자주 먹는 음식
  const favPending = useJobs('fav');
  const favs = useFavMeals();
  const [managing, setManaging] = useState(false);
  const [favDraft, setFavDraft] = useState<FavMeal | 'new' | null>(null);
  // 되돌리기: 알림이 떠 있는 동안 같은 날짜에 연달아 누른 건 한꺼번에 되돌린다
  const undos = useRef<{ at: number; date?: string; list: (() => Promise<void>)[] }>({ at: 0, list: [] });
  const addFav = async (f: FavMeal) => {
    const undo = await logFav(f, key);
    const old = undos.current;
    const list = [...(old.date === key && Date.now() - old.at < 4000 ? old.list : []), undo];
    undos.current = { at: Date.now(), date: key, list };
    toast(list.length > 1 ? `${list.length}개 기록했어요` : `${f.title} ${sum(f.items, 'kcal')}kcal 기록했어요`, 4000,
      { label: list.length > 1 ? '모두 되돌리기' : '되돌리기', run: () => { undos.current = { at: 0, list: [] }; void Promise.all(list.map((u) => u())); } });
  };
  // 끼니를 고치기 시작하면 되돌리기를 치운다(지운 끼니가 저장으로 되살아나지 않게)
  const edit = (m: Meal) => { undos.current = { at: 0, list: [] }; dropUndo(); setDraft(m); };

  const all = meals.flatMap((m) => m.items);
  const kcal = sum(all, 'kcal'), protein = sum(all, 'protein'), carbs = sum(all, 'carbs'), fat = sum(all, 'fat');

  const pick = async (f: File | undefined) => {
    if (!f) return;
    try { setPhoto(await imageToBase64(f)); setAsking((a) => a ?? 'meal'); } catch { toast('사진을 읽지 못했어요'); }
  };

  const closeAsk = () => { if (asking === 'fav') setNote(''); setAsking(null); setPhoto(null); };
  const askFav = () => { setManaging(false); setPhoto(null); setNote(''); setAsking('fav'); };
  /** 창은 바로 닫고 분석은 뒤에서. 끝나면 자동 저장 → 목록에서 눌러 고칠 수 있다 */
  const tapped = useRef(false); // 두 번 눌러도 한 번만 분석
  const analyze = async () => {
    if (tapped.current || (!photo && !note.trim())) return;
    tapped.current = true;
    setTimeout(() => { tapped.current = false; }, 500);
    const ph = photo, memo = note.trim(), date = key, time = Date.now(), fav = asking === 'fav';
    setAsking(null); setPhoto(null); setNote('');
    const thumb = ph ? (await imageToBase64(await (await fetch(ph.dataUrl)).blob(), 240, 0.7)).dataUrl : undefined;
    toast('AI가 분석 중이에요. 다른 화면에 가도 돼요');
    runJob(fav ? { kind: 'fav', label: 'AI 음식 계산' } : { kind: 'meal', label: 'AI 식단 분석', date, thumb }, async () => {
      const r = await analyzeMeal(memo, ph, askGemini);
      if (!r.items?.length) throw new Error('음식을 찾지 못했어요. 메모로 설명을 더해 보세요');
      const items = r.items.map(roundItem);
      if (fav) {
        await storeFav({ title: r.title || '음식', items, thumb });
        toast(`자주 먹는 음식에 저장 · ${r.title || '음식'} ${sum(items, 'kcal')}kcal (관리에서 고칠 수 있어요)`, 4000);
        return;
      }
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
        <button className="btn grow" onClick={() => { setPhoto(null); setAsking('meal'); }}><Pencil size={17} />글로 쓰기</button>
      </div>
      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={albumRef} type="file" accept="image/*" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      {/* 자주 먹는 음식: 누르면 AI 없이 바로 이 날짜에 기록 */}
      {favs.length > 0 && (
        <div className="row-between fav-head">
          <span className="section-label" style={{ margin: 0, padding: 0 }}>자주 먹는 음식</span>
          <button className="link" onClick={() => setManaging(true)}>전체 보기</button>
        </div>
      )}
      {(favs.length > 0 || favPending.length > 0) && <div className="fav-row">
        {favs.map((f) => (
          <button key={f.id} className="fav-card" onClick={() => addFav(f)} aria-label={`${f.title} 기록하기`}>
            <span className="fav-title">{f.title}</span>
            <span className="fav-sub tnum">{sum(f.items, 'kcal')}kcal · 단백질 {sum(f.items, 'protein')}g</span>
          </button>
        ))}
        {favPending.map((j) => <div key={j.id} className="fav-card new"><Loader2 size={16} className="spin" />AI가 계산 중…</div>)}
      </div>}
      {meals.length + pending.length > 0 ? <div className="list meal-list">

      {pending.map((j) => (
        <div key={j.id} className="meal-row">
          {j.thumb ? <img src={j.thumb} alt="" /> : <span className="meal-ph"><Loader2 size={16} className="spin" /></span>}
          <span className="grow"><span className="list-title" style={{ display: 'block' }}>AI가 분석 중…</span><span className="list-sub">다른 화면에 가도 계속 분석해요</span></span>
          <Loader2 size={18} className="spin muted" />
        </div>
      ))}
      {meals.map((m) => (
        <button key={m.id} className="meal-row" onClick={() => edit(m)}>
          {m.thumb ? <img src={m.thumb} alt="" /> : <span className="meal-ph"><Utensils size={16} /></span>}
          <span className="grow" style={{ textAlign: 'left' }}>
            <span className="list-title ellipsis" style={{ display: 'block' }}>{m.title}</span>
            <span className="list-sub">{new Date(m.time).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })} · 단백질 {sum(m.items, 'protein')}g</span>
          </span>
          <b className="tnum">{sum(m.items, 'kcal')}<small className="muted"> kcal</small></b>
        </button>
      ))}
      </div> : <p className="small muted center" style={{ padding: '18px 0 22px' }}>사진이나 글로 올리면<br />AI가 칼로리와 단백질을 계산해요</p>}
      {!favs.length && !favPending.length && <button className="link center-link" style={{ marginTop: 0 }} onClick={askFav}><Plus size={15} />자주 먹는 음식 등록</button>}

      {asking && (
        <Sheet title={asking === 'fav' ? '자주 먹는 음식 추가' : '식단 분석'} onClose={closeAsk}
          footer={<button className="btn primary block" disabled={!photo && !note.trim()} onClick={analyze}>{asking === 'fav' ? 'AI로 계산해서 저장' : 'AI로 칼로리 계산'}</button>}>
          {photo
            ? <img src={photo.dataUrl} alt="식사 사진" className="meal-photo" />
            : (
              <div className="row" style={{ gap: 8 }}>
                <button className="meal-photo empty grow" onClick={() => fileRef.current?.click()}><Camera size={26} /><span>촬영</span></button>
                <button className="meal-photo empty grow" onClick={() => albumRef.current?.click()}><ImageIcon size={26} /><span>앨범에서</span></button>
              </div>
            )}
          <div className="field mt">
            <span className="field-label">{asking === 'fav' ? <>먹는 음식과 양 <span className="muted">(글만 적어도 돼요)</span></> : <>메모 <span className="muted">(선택 · 양이나 메뉴를 적으면 더 정확해요)</span></>}</span>
            <textarea className="input" style={{ height: 84, padding: 12, resize: 'none' }} value={note} onChange={(e) => setNote(e.target.value)} placeholder={asking === 'fav' ? '예: 신타6 2스쿱, 바나나 1개' : '예: 밥 반 공기만 먹음, 닭가슴살 150g'} />
          </div>
          <p className="tiny muted">{asking === 'fav' ? '포장 제품은 성분표를 찍으면 제일 정확해요. 오늘 식단에는 기록되지 않고 저장만 돼요.' : '사진만으로는 양·기름을 정확히 알 수 없어서 오차가 있어요. 결과를 보고 고칠 수 있어요.'}</p>
          {asking === 'fav' && <button className="link" style={{ margin: '10px auto 0', display: 'flex' }} onClick={() => { closeAsk(); setFavDraft('new'); }}><Pencil size={14} />숫자를 직접 입력할래요</button>}
        </Sheet>
      )}

      {managing && (
        <Sheet title="자주 먹는 음식" onClose={() => setManaging(false)} footer={<button className="btn primary block" onClick={askFav}><Plus size={17} />새로 추가</button>}>
          {favs.length === 0 && <p className="small muted center">저장한 음식이 없어요</p>}
          {favs.length > 0 && <div className="list meal-list">
            {favs.map((f) => (
              <div key={f.id} className="meal-row">
                <button className="grow" style={{ textAlign: 'left', minWidth: 0 }} onClick={() => setFavDraft(f)} aria-label={`${f.title} 고치기`}>
                  <span className="list-title ellipsis" style={{ display: 'block' }}>{f.title}</span>
                  <span className="list-sub">{sum(f.items, 'kcal')}kcal · 단백질 {sum(f.items, 'protein')}g</span>
                </button>
                <button className="icon-btn danger" aria-label={`${f.title} 빼기`} onClick={() => { if (confirm(`‘${f.title}’을(를) 자주 먹는 음식에서 뺄까요? 이미 기록한 식단은 그대로예요.`)) void removeFav(f.id); }}><Trash2 size={18} /></button>
              </div>
            ))}
          </div>}
        </Sheet>
      )}

      {draft && <MealEditor meal={draft} onClose={() => setDraft(null)} />}
      {favDraft && <MealEditor fav={favDraft} meal={favDraft === 'new' ? { date: key, time: 0, title: '', items: [{ name: '', amount: '', kcal: 0, protein: 0, carbs: 0, fat: 0 }] } : { date: key, time: 0, title: favDraft.title, items: favDraft.items, thumb: favDraft.thumb }} onClose={() => setFavDraft(null)} />}
    </>
  );
}

const roundItem = (x: MealItem): MealItem => ({ ...x, kcal: Math.round(x.kcal), protein: Math.round(x.protein), carbs: Math.round(x.carbs), fat: Math.round(x.fat) });

/** AI 결과 확인·수정 후 저장 (저장된 끼니도 여기서 고치거나 지움). fav를 주면 자주 먹는 음식을 만들거나 고친다 */
function MealEditor({ meal, onClose, fav }: { meal: Meal; onClose: () => void; fav?: FavMeal | 'new' }) {
  const [m, setM] = useState<Meal>(meal);
  const favs = useFavMeals();
  const setItem = (i: number, p: Partial<MealItem>) => setM({ ...m, items: m.items.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const save = async () => {
    const items = m.items.filter((x) => x.name.trim());
    if (!items.length) { toast(fav ? '음식 이름을 적어 주세요' : '음식을 하나 이상 남겨 주세요'); return; }
    if (fav) {
      const title = m.title.trim() || items.map((x) => x.name.trim()).join(', ');
      if (favs.some((x) => x.title === title && (fav === 'new' || x.id !== fav.id))) { toast('같은 이름이 이미 있어요. 이름을 바꿔 주세요'); return; }
      await saveFav({ title, items, thumb: m.thumb }, fav === 'new' ? undefined : fav.id);
      toast('자주 먹는 음식에 저장했어요');
      onClose();
      return;
    }
    await db.meals.put({ ...m, title: m.title.trim() || items.map((x) => x.name.trim()).join(', '), items });
    toast(meal.id ? '식단을 고쳤어요' : '식단을 저장했어요');
    onClose();
  };
  // 이 끼니를 자주 먹는 음식으로: 없으면 저장, 이름은 같고 값이 다르면 바꾸기, 똑같으면 빼기
  const favTitle = m.title.trim();
  const saved = favs.find((x) => x.title === favTitle);
  const isSame = !!saved && sameItems(saved.items, m.items);
  const toggleFav = async () => {
    if (saved && isSame) { await removeFav(saved.id); toast('자주 먹는 음식에서 뺐어요'); return; }
    if (!favTitle || !m.items.length || m.items.some((x) => !x.name.trim())) { toast('이름을 먼저 적어 주세요'); return; }
    await saveFav({ title: favTitle, items: m.items, thumb: m.thumb });
    toast(saved ? '자주 먹는 음식 값을 바꿨어요' : '자주 먹는 음식에 저장했어요');
  };
  const del = async () => {
    if (meal.id == null || !confirm('이 끼니 기록을 지울까요?')) return;
    await db.meals.delete(meal.id);
    onClose();
  };
  return (
    <Sheet title={fav ? (fav === 'new' ? '자주 먹는 음식 추가' : '자주 먹는 음식 고치기') : meal.id ? '식단 고치기' : 'AI 추정 결과'} onClose={onClose}
      right={meal.id != null ? <button className="icon-btn danger" onClick={del} aria-label="끼니 삭제"><Trash2 size={20} /></button> : undefined}
      footer={<div className="row"><div className="grow small text-2"><b className="tnum">{sum(m.items, 'kcal')}</b>kcal · 단백질 <b className="tnum">{sum(m.items, 'protein')}</b>g</div><button className="btn primary" style={{ minWidth: 110 }} onClick={save}>저장</button></div>}>
      {m.thumb && <img src={m.thumb} alt="" className="meal-photo sm" />}
      <input className="input" value={m.title} onChange={(e) => setM({ ...m, title: e.target.value })} aria-label="끼니 이름" placeholder={fav ? '이름 (예: 아침 단백질 쉐이크)' : undefined} style={{ marginBottom: 12, fontWeight: 700 }} />
      {m.items.map((x, i) => (
        <div key={i} className="meal-item">
          <div className="row" style={{ gap: 6 }}>
            <input className="input" style={{ height: 40 }} value={x.name} onChange={(e) => setItem(i, { name: e.target.value })} aria-label="음식 이름" placeholder="음식 이름" />
            <button className="icon-btn sm" onClick={() => setM({ ...m, items: m.items.filter((_, j) => j !== i) })} aria-label="음식 빼기"><X size={17} /></button>
          </div>
          <input className="input" style={{ height: 36, fontSize: 14, marginTop: 6 }} value={x.amount} onChange={(e) => setItem(i, { amount: e.target.value })} aria-label="양" placeholder="양" />
          <div className="meal-nums">
            {(['kcal', 'protein', 'carbs', 'fat'] as const).map((k) => (
              <label key={k}><span>{k === 'kcal' ? 'kcal' : k === 'protein' ? '단백질 g' : k === 'carbs' ? '탄수 g' : '지방 g'}</span>
                <NumCell label={`${x.name || '음식'} ${k}`} value={Number(x[k]) || 0} placeholder="0" onChange={(v) => setItem(i, { [k]: v ?? 0 })} />
              </label>
            ))}
          </div>
        </div>
      ))}
      <button className="btn sm" onClick={() => setM({ ...m, items: [...m.items, { name: '', amount: '', kcal: 0, protein: 0, carbs: 0, fat: 0 }] })}><Plus size={15} />음식 추가</button>
      {!fav && <button className={`btn block fav-btn${isSame ? ' on' : ''}`} onClick={toggleFav}><Star size={17} fill={isSame ? 'currentColor' : 'none'} />{isSame ? '자주 먹는 음식에 저장됨 · 빼기' : saved ? '자주 먹는 음식 값 바꾸기' : '자주 먹는 음식에 저장'}</button>}
    </Sheet>
  );
}
