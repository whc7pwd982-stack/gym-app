import { useLiveQuery } from 'dexie-react-hooks';
import { Camera, Image as ImageIcon, Loader2, Pencil, Plus, Trash2, Utensils, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { db } from '../db';
import { foodTableText, matchFoods, type FoodRow } from '../lib/foodTable';
import { askGemini, imageToBase64 } from '../lib/ai';
import { runJob, useJobs } from '../lib/jobs';
import { dateKey } from '../lib/session';
import { useDailyTargets } from '../lib/targets';
import type { Meal, MealItem } from '../types';
import { Sheet, toast } from './ui';

const sum = (items: MealItem[], k: keyof Omit<MealItem, 'name' | 'amount'>) => Math.round(items.reduce((a, x) => a + (Number(x[k]) || 0), 0));

const MEAL_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING', description: '이 식사를 한 줄로. 프랜차이즈·브랜드 음식이면 브랜드 이름을 꼭 앞에 (예: 제육볶음 정식, 맘스터치 싸이버거 세트)' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' }, amount: { type: 'STRING', description: '먹는 부분 양, g 포함 (예: 밥 1공기 210g, 닭고기 살 120g). 성분표나 공식 제품 정보로 계산했으면 앞에 붙여 (예: 성분표 기준 300g, 제품 정보 기준 1개 230g)' },
          kcal: { type: 'NUMBER' }, protein: { type: 'NUMBER' }, carbs: { type: 'NUMBER' }, fat: { type: 'NUMBER' },
        },
        required: ['name', 'amount', 'kcal', 'protein', 'carbs', 'fat'],
      },
    },
  },
  required: ['title', 'items'],
};

const SYSTEM = `너는 한국 음식에 밝은 영양사야. 사진(과 메모)을 보고 음식별로 "실제로 먹는 부분"의 양을 추정하고 칼로리(kcal), 단백질·탄수화물·지방(g)을 계산해.
성분표가 보이면(가장 우선)
- 포장지 영양성분표가 사진에 보이면 짐작하지 말고 표에 적힌 숫자를 그대로 써.
- 먼저 기준을 확인해: "100g당", "1회 제공량(OOg)당", "총 내용량(OOg)당". 그다음 실제 먹은 양에 맞춰 환산해.
  · 예: 100g당 250kcal, 총 내용량 300g, 메모 없음 → 한 봉지를 다 먹은 걸로 750kcal.
  · 예: 1회 제공량 30g당 150kcal, 총 90g(3회분), 메모 "반 먹음" → 45g, 225kcal.
- 메모에 "반", "2개", "3명이서 나눔" 같은 양 정보가 있으면 그만큼 곱하거나 나눠.
- 숫자가 흐려서 안 읽히는 칸만 일반 값으로 채워.
제품·브랜드 음식
- 메시지에 [공식 영양정보표]가 붙어 있으면 그 메뉴는 표의 값이 최우선이야(검색·짐작보다 먼저).
- 표에 없는 제품·브랜드·프랜차이즈 메뉴(예: CU 도시락, 스타벅스 라떼, 프로틴바)는 네가 아는 공식 영양정보나 비슷한 제품 값으로 추정해. 검색은 못 해.
- 음식 이름만 있어도 절대 거절하지 마. 정보가 부족하면 가장 흔한 1인분 기준으로 추정해서 항목을 채워(양에 "추정"이라고 적기). 음식이 아닌 것만 items를 빈 배열로.
- 세트 메뉴는 구성품을 각각 항목으로 나눠서 따로 찾아(버거, 사이드, 음료). 제로 음료는 0~5kcal.
- 공식 영양정보는 그 값을 그대로 써. 아래 '양 추정' 규칙(뼈 무게 빼기, 1인분 나누기 등)으로 줄이지 마.
- 못 찾으면 비슷한 일반 음식 기준으로 짐작해.
양 추정(성분표·제품 정보가 없을 때)
- 식품의약품안전처 식품영양성분 DB의 한국 음식 1인분(1회 제공량) 값을 기준으로 삼아. 일부러 넉넉하게도, 적게도 잡지 말고 가장 그럴듯한 값으로.
- 뼈·껍데기·국물 속 건더기 아닌 부분은 빼고 먹는 살코기 무게로 계산해. 뼈 있는 고기(닭볶음탕, 갈비, 감자탕, 치킨 등)는 보이는 무게의 절반 정도만 살코기야.
- 찌개·탕·전골·볶음처럼 냄비나 큰 접시에 나와 여럿이 나눠 먹는 음식은 1인분만 계산해. 메모에 몇 명이 먹었는지 있으면 나눠.
- 국물 요리는 국물을 다 마셨다고 가정하지 말고, 건더기 위주로. 국물 열량은 소량만.
- 감자·당면·떡·채소 같은 부재료는 고기와 따로 항목으로 나눠.
- 조리 기름·양념은 포함하되 한국 일반 조리법 수준으로.
- 메모에 양이나 음식 정보가 있으면 무조건 그걸 우선해.
- 사진에 안 보이고 메모에도 없는 재료는 넣지 마.
참고 기준 (먹는 부분, 1인분 대략)
- 닭볶음탕 1인분: 닭고기 살 약 100~130g(단백질 약 25~30g), 감자·당근 포함 약 350~450kcal
- 밥 1공기 210g: 약 310kcal, 단백질 6g / 닭가슴살 100g: 단백질 23g / 삼겹살 100g: 단백질 약 17g, 지방 약 30g / 계란 1개: 단백질 6g
점검
- 각 항목마다 단백질×4 + 탄수화물×4 + 지방×9 가 kcal와 대략(±15%) 맞는지 확인하고, 안 맞으면 고쳐.
- 고기 100g당 단백질이 30g을 넘으면 거의 틀린 값이야(익힌 살코기도 보통 20~30g).
- 음식이 아니면 items를 빈 배열로. 이름·양은 한국어로 짧게, 양에는 g을 꼭 적어.`;

/** 하루 식단: 사진 찍으면 AI가 칼로리 추정 → 고쳐서 저장. 목표 칼로리·단백질과 비교 */
/** 가끔 ```json 으로 감싸서 오므로 { … } 부분만 꺼내서 읽는다 */
function parseJson(t: string) {
  try { return JSON.parse(t); } catch { /* 아래에서 다시 */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('AI 답을 읽지 못했어요. 다시 해 주세요');
  return JSON.parse(t.slice(a, b + 1));
}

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
      // 프랜차이즈·보충제는 앱에 넣어 둔 공식 영양정보표를 먼저 붙인다(메모에 이름이 있으면)
      const ask = async (rows: FoodRow[]) => {
        const table = foodTableText(rows);
        const parts = [
          ...(ph ? [{ inlineData: { mimeType: ph.mimeType, data: ph.data } }] : []),
          { text: `${memo ? `메모: ${memo}` : '사진 속 음식을 분석해 줘.'}${table ? `\n\n${table}` : ''}` },
        ];
        return parseJson(await askGemini(parts, { system: SYSTEM, schema: MEAL_SCHEMA, temperature: 0.2 })) as { title: string; items: MealItem[] };
      };
      // (검색은 서버에서 꺼져 있다. 검색 모드로 부르면 답 형식이 강제되지 않아 가끔 음식 목록이 빠진 채 와서 끔)
      const first = matchFoods(memo);
      let r = await ask(first);
      // 표를 붙였는데 빈 답이면, 표 없이 한 번 더(표 때문에 헷갈렸을 수 있음)
      if (!r.items?.length && first.length) r = await ask([]);
      // 사진만 보고 AI가 "맘스터치 싸이버거"처럼 알아낸 경우 → 표에 있는 메뉴면 그 값으로 한 번 더.
      // 두 번째 답이 비거나 실패하면 첫 답을 그대로 쓴다
      if (r.items?.length) {
        const seen = new Set(first.map((x) => x.brand + x.name));
        const more = matchFoods(`${memo} ${r.title} ${r.items.map((i) => `${i.name} ${i.amount ?? ''}`).join(' ')}`);
        if (more.some((x) => !seen.has(x.brand + x.name))) {
          const r2 = await ask(more).catch(() => null);
          if (r2?.items?.length) r = r2;
        }
      }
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
