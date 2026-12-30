import { useLiveQuery } from 'dexie-react-hooks';
import { Camera, ChevronRight, Image as ImageIcon, Loader2, Pencil, Plus, RotateCcw, Star, Trash2, Utensils, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { db } from '../db';
import { imageToBase64 } from '../lib/ai';
import { logFav, logMeal, removeFav, sameItems, saveFav, useFavMeals, type FavMeal } from '../lib/favMeals';
import { fitting, type Fit } from '../lib/fits';
import { retryMeal, submitMeal } from '../lib/pendingMeals';
import { dateKey } from '../lib/session';
import { useDailyTargets } from '../lib/targets';
import type { Meal, MealItem, PendingMeal } from '../types';
import { NumCell, Sheet, dropUndo, toast, undoTurn } from './ui';

const sum = (items: MealItem[], k: keyof Omit<MealItem, 'name' | 'amount'>) => Math.round(items.reduce((a, x) => a + (Number(x[k]) || 0), 0));

/** 하루 식단: 사진 찍으면 AI가 칼로리 추정 → 고쳐서 저장. 목표 칼로리·단백질과 비교 */
export function MealCard({ day }: { day: number }) {
  const key = dateKey(day);
  const meals = useLiveQuery(() => db.meals.where('date').equals(key).sortBy('time'), [key], []);
  const target = useDailyTargets();
  const fileRef = useRef<HTMLInputElement>(null);
  const albumRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Meal | null>(null);
  // 분석 중이거나 실패한 것. 실패한 건 어느 날짜를 보고 있어도 보이게(못 보고 지나치지 않게)
  const waiting = useLiveQuery(() => db.pendingMeals.toArray(), [], []);
  const pending = waiting.filter((j) => j.kind === 'meal' && (j.date === key || j.error));
  const [failed, setFailed] = useState<PendingMeal | null>(null);
  const [direct, setDirect] = useState<{ meal: Meal; pendingId?: string } | null>(null);
  const [photo, setPhoto] = useState<{ data: string; mimeType: string; dataUrl: string } | null>(null);
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState<'meal' | 'fav' | null>(null); // 무엇을 만들지: 끼니 기록 / 자주 먹는 음식
  const favPending = waiting.filter((j) => j.kind === 'fav');
  const favs = useFavMeals();
  const [managing, setManaging] = useState(false);
  const [favDraft, setFavDraft] = useState<FavMeal | 'new' | null>(null);
  // 되돌리기: 알림이 떠 있는 동안 같은 날짜에 연달아 누른 건 한꺼번에 되돌린다
  const undos = useRef<{ at: number; date?: string; list: (() => Promise<void>)[] }>({ at: 0, list: [] });
  const add = async (f: { title: string; items: MealItem[] }, log: () => Promise<() => Promise<void>>) => {
    const g = undoTurn();
    const undo = await log();
    if (g !== undoTurn()) { toast(`${f.title} 기록했어요`); return; }
    const old = undos.current;
    const list = [...(old.date === key && Date.now() - old.at < 4000 ? old.list : []), undo];
    undos.current = { at: Date.now(), date: key, list };
    toast(list.length > 1 ? `${list.length}개 기록했어요` : `${f.title} ${sum(f.items, 'kcal')}kcal 기록했어요`, 4000,
      { label: list.length > 1 ? '모두 되돌리기' : '되돌리기', run: () => { undos.current = { at: 0, list: [] }; void Promise.all(list.map((u) => u())); } });
  };
  const addFav = (f: FavMeal) => add(f, () => logFav(f, key));
  const addFit = (f: Fit) => { setFitting8(false); void add(f, () => (f.fav ? logFav(f.fav, key) : logMeal(f, key))); };
  // 끼니를 고치기 시작하면 되돌리기를 치운다(지운 끼니가 저장으로 되살아나지 않게)
  const edit = (m: Meal) => { undos.current = { at: 0, list: [] }; dropUndo(); setDraft(m); };

  const all = meals.flatMap((m) => m.items);
  const kcal = sum(all, 'kcal'), protein = sum(all, 'protein'), carbs = sum(all, 'carbs'), fat = sum(all, 'fat');

  const pick = async (f: File | undefined) => {
    if (!f || tapped.current) return;
    try { setPhoto(await imageToBase64(f)); setAsking((a) => a ?? 'meal'); } catch { toast('사진을 읽지 못했어요'); }
  };

  const tapped = useRef(false); // 두 번 눌러도 한 번만 분석. 보관하는 동안은 창도 그대로 둔다
  const [sending, setSending] = useState(false);
  const closeAsk = () => { if (tapped.current) return; if (asking === 'fav') setNote(''); setAsking(null); setPhoto(null); };
  // 적기 시작한 날짜. 자정을 넘겨서 보내도 그날 식단으로 들어간다
  const [forDate, setForDate] = useState(key);
  const askFav = () => { setManaging(false); setForDate(key); setPhoto(null); setNote(''); setAsking('fav'); };
  /** 사진과 메모를 먼저 보관하고 창을 닫는다. 분석은 뒤에서, 끝나면 자동 저장 → 목록에서 눌러 고칠 수 있다 */
  const analyze = async () => {
    if (tapped.current || (!photo && !note.trim())) return;
    tapped.current = true; setSending(true);
    try {
      await submitMeal({ kind: asking === 'fav' ? 'fav' : 'meal', memo: note.trim(), date: forDate, photo });
      setAsking(null); setPhoto(null); setNote('');
      toast('AI가 분석 중이에요. 다른 화면에 가도 돼요');
    } catch { toast('맡기지 못했어요. 다시 눌러 주세요', 3000); } finally { tapped.current = false; setSending(false); }
  };
  const openDirect = () => { if (tapped.current) return; closeAsk(); setNote(''); setDirect({ meal: { date: forDate, time: Date.now(), title: '', items: [{ ...BLANK, name: note.trim() }] } }); };

  // 남은 칼로리에 맞는, 전에 먹어 본 음식(오늘만)
  const today = key === dateKey(Date.now());
  const left = today && target.kcal ? target.kcal - kcal : 0;
  const past = useLiveQuery(() => (today ? db.meals.where('date').aboveOrEqual(dateKey(Date.now() - 60 * 86400000)).toArray() : []), [today], []);
  const fits = left >= 100 ? fitting(favs, past, left) : [];
  const [fitting8, setFitting8] = useState(false);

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

      {fits.length > 0 && <button className="fit-row" onClick={() => setFitting8(true)}><span className="grow">남은 <b className="tnum">{left.toLocaleString()}kcal</b>로 고르기</span><ChevronRight size={18} className="chev" /></button>}
      <div className="meal-add">
        <button className="btn primary grow" onClick={() => { setForDate(key); fileRef.current?.click(); }} aria-label="카메라로 찍기"><Camera size={18} />사진</button>
        <button className="btn grow" onClick={() => { setForDate(key); albumRef.current?.click(); }} aria-label="갤러리에서 고르기"><ImageIcon size={18} />앨범</button>
        <button className="btn grow" onClick={() => { setForDate(key); setPhoto(null); setAsking('meal'); }}><Pencil size={17} />글로 쓰기</button>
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
        {favPending.map((j) => (j.error
          ? <button key={j.id} className="fav-card new" onClick={() => setFailed(j)}><RotateCcw size={15} />계산 못 했어요</button>
          : <div key={j.id} className="fav-card new"><Loader2 size={16} className="spin" />AI가 계산 중…</div>))}
      </div>}
      {meals.length + pending.length > 0 ? <div className="list meal-list">

      {pending.map((j) => (j.error ? (
        <button key={j.id} className="meal-row" onClick={() => setFailed(j)}>
          {j.thumb ? <img src={j.thumb} alt="" /> : <span className="meal-ph"><RotateCcw size={16} /></span>}
          <span className="grow" style={{ textAlign: 'left', minWidth: 0 }}><span className="list-title" style={{ display: 'block' }}>분석하지 못했어요</span><span className="list-sub ellipsis" style={{ display: 'block' }}>{j.date !== key ? `${Number(j.date.slice(5, 7))}월 ${Number(j.date.slice(8))}일 · ` : ''}{j.memo || '눌러서 다시 시도할 수 있어요'}</span></span>
          <span className="small bold">다시 시도</span>
        </button>
      ) : (
        <div key={j.id} className="meal-row">
          {j.thumb ? <img src={j.thumb} alt="" /> : <span className="meal-ph"><Loader2 size={16} className="spin" /></span>}
          <span className="grow"><span className="list-title" style={{ display: 'block' }}>AI가 분석 중…</span><span className="list-sub">앱을 나가도 돌아오면 이어서 해요</span></span>
          <Loader2 size={18} className="spin muted" />
        </div>
      )))}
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
        <Sheet title={asking === 'fav' ? '자주 먹는 음식 추가' : forDate === dateKey(Date.now()) ? '식단 분석' : `식단 분석 · ${Number(forDate.slice(5, 7))}월 ${Number(forDate.slice(8))}일`} onClose={closeAsk}
          footer={<button className="btn primary block" disabled={sending || (!photo && !note.trim())} onClick={analyze}>{asking === 'fav' ? 'AI로 계산해서 저장' : 'AI로 칼로리 계산'}</button>}>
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
            <textarea className="input" style={{ height: 84, padding: 12, resize: 'none' }} readOnly={sending} value={note} onChange={(e) => setNote(e.target.value)} placeholder={asking === 'fav' ? '예: 신타6 2스쿱, 바나나 1개' : '예: 밥 반 공기만 먹음, 닭가슴살 150g'} />
          </div>
          <p className="tiny muted">{asking === 'fav' ? '포장 제품은 성분표를 찍으면 제일 정확해요. 오늘 식단에는 기록되지 않고 저장만 돼요.' : '사진만으로는 양·기름을 정확히 알 수 없어서 오차가 있어요. 결과를 보고 고칠 수 있어요.'}</p>
          {asking === 'meal' && !photo && <button className="link" style={{ margin: '10px auto 0', display: 'flex' }} onClick={openDirect}><Pencil size={14} />숫자를 직접 입력할래요</button>}
          {asking === 'fav' && <button className="link" style={{ margin: '10px auto 0', display: 'flex' }} onClick={() => { if (tapped.current) return; closeAsk(); setFavDraft('new'); }}><Pencil size={14} />숫자를 직접 입력할래요</button>}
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

      {fitting8 && (
        <Sheet title={`남은 ${left.toLocaleString()}kcal로 고르기`} onClose={() => setFitting8(false)}>
          <p className="small muted" style={{ margin: '0 4px 12px' }}>전에 먹은 음식 중에 골랐어요. 누르면 바로 기록돼요.</p>
          <div className="list meal-list">
            {fits.map((f) => (
              <button key={f.key} className="meal-row" onClick={() => addFit(f)}>
                {f.thumb ? <img src={f.thumb} alt="" /> : <span className="meal-ph">{f.fav ? <Star size={16} /> : <Utensils size={16} />}</span>}
                <span className="grow" style={{ textAlign: 'left', minWidth: 0 }}>
                  <span className="list-title ellipsis" style={{ display: 'block' }}>{f.title}</span>
                  <span className="list-sub ellipsis" style={{ display: 'block' }}>{f.amount ? `${f.amount} · ` : ''}단백질 {f.protein}g</span>
                </span>
                <b className="tnum">{f.kcal}<small className="muted"> kcal</small></b>
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {failed && <FailedSheet p={failed} onClose={() => setFailed(null)}
        onDirect={failed.kind === 'meal' ? (memo) => { setDirect({ meal: { date: failed.date, time: failed.time, title: '', thumb: failed.thumb, items: [{ ...BLANK, name: memo }] }, pendingId: failed.id }); setFailed(null); } : undefined} />}
      {direct && <MealEditor meal={direct.meal} pendingId={direct.pendingId} onClose={() => setDirect(null)} />}
      {draft && <MealEditor meal={draft} onClose={() => setDraft(null)} />}
      {favDraft && <MealEditor fav={favDraft} meal={favDraft === 'new' ? { date: key, time: 0, title: '', items: [{ name: '', amount: '', kcal: 0, protein: 0, carbs: 0, fat: 0 }] } : { date: key, time: 0, title: favDraft.title, items: favDraft.items, thumb: favDraft.thumb }} onClose={() => setFavDraft(null)} />}
    </>
  );
}

const BLANK: MealItem = { name: '', amount: '', kcal: 0, protein: 0, carbs: 0, fat: 0 };

/** 분석에 실패한 끼니: 메모를 고쳐 다시 시도하거나, 직접 적거나, 버린다 */
function FailedSheet({ p, onClose, onDirect }: { p: PendingMeal; onClose: () => void; onDirect?: (memo: string) => void }) {
  const [memo, setMemo] = useState(p.memo);
  return (
    <Sheet title="분석하지 못했어요" onClose={onClose}
      right={<button className="icon-btn danger" aria-label="버리기" onClick={() => { if (confirm('이 사진과 메모를 버릴까요?')) { void db.pendingMeals.delete(p.id); onClose(); } }}><Trash2 size={20} /></button>}
      footer={<button className="btn primary block" disabled={!p.photo && !memo.trim()} onClick={() => { void retryMeal(p.id, memo.trim()); onClose(); }}><RotateCcw size={17} />다시 시도</button>}>
      <p className="small text-2" style={{ margin: '0 4px 12px' }}>{p.error}</p>
      {p.photo && <img src={`data:${p.photo.mimeType};base64,${p.photo.data}`} alt="식사 사진" className="meal-photo" />}
      <div className="field mt"><span className="field-label">메모</span>
        <textarea className="input" style={{ height: 84, padding: 12, resize: 'none' }} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="예: 밥 반 공기만 먹음, 닭가슴살 150g" /></div>
      {onDirect && <button className="link" style={{ margin: '10px auto 0', display: 'flex' }} onClick={() => onDirect(memo.trim())}><Pencil size={14} />숫자를 직접 입력할래요</button>}
    </Sheet>
  );
}

/** AI 결과 확인·수정 후 저장 (저장된 끼니도 여기서 고치거나 지움). fav를 주면 자주 먹는 음식을 만들거나 고친다 */
function MealEditor({ meal, onClose, fav, pendingId }: { meal: Meal; onClose: () => void; /** 분석에 실패한 것을 직접 적는 경우: 저장하면 그 보관분을 지운다 */ pendingId?: string; fav?: FavMeal | 'new' }) {
  const [m, setM] = useState<Meal>(meal);
  const favs = useFavMeals();
  const setItem = (i: number, p: Partial<MealItem>) => setM({ ...m, items: m.items.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const saving = useRef(false); // 저장을 연달아 눌러도 한 번만
  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    try { await write(); } catch { toast('저장하지 못했어요. 다시 눌러 주세요', 3000); } finally { saving.current = false; }
  };
  const write = async () => {
    // 이름 없이 숫자나 양만 적은 줄은 버리지 않고 알려 준다. 통째로 빈 줄만 뺀다
    const nameless = m.items.findIndex((x) => !x.name.trim() && ((x.amount ?? '').trim() || x.kcal || x.protein || x.carbs || x.fat));
    if (nameless >= 0) {
      toast('이름이 빈 음식이 있어요. 이름을 적어 주세요', 3000);
      document.querySelectorAll<HTMLInputElement>('.meal-item input[aria-label="음식 이름"]')[nameless]?.focus();
      return;
    }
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
    const ok = await db.transaction('rw', db.meals, db.pendingMeals, async () => {
      if (pendingId && !(await db.pendingMeals.get(pendingId))?.error) return false; // 이미 저장했거나 버린 것
      await db.meals.put({ ...m, title: m.title.trim() || items.map((x) => x.name.trim()).join(', '), items });
      if (pendingId) await db.pendingMeals.delete(pendingId);
      return true;
    });
    if (!ok) { onClose(); return; }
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
    <Sheet title={fav ? (fav === 'new' ? '자주 먹는 음식 추가' : '자주 먹는 음식 고치기') : meal.id ? '식단 고치기' : '직접 입력'} onClose={onClose}
      right={meal.id != null ? <button className="icon-btn danger" onClick={del} aria-label="끼니 삭제"><Trash2 size={20} /></button> : undefined}
      footer={<div className="row"><div className="grow small text-2"><b className="tnum">{sum(m.items, 'kcal')}</b>kcal · 단백질 <b className="tnum">{sum(m.items, 'protein')}</b>g</div><button className="btn primary" style={{ minWidth: 110 }} onClick={save}>저장</button></div>}>
      {m.thumb && <img src={m.thumb} alt="" className="meal-photo sm" />}
      <input className="input" value={m.title} onChange={(e) => setM({ ...m, title: e.target.value })} aria-label="끼니 이름" placeholder={fav ? '이름 (예: 아침 단백질 쉐이크)' : '끼니 이름 (비우면 음식 이름으로)'} style={{ marginBottom: 12, fontWeight: 700 }} />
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
