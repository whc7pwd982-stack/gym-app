import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronLeft, ChevronRight, Loader2, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { db, patchSettings } from '../db';
import { askGemini } from '../lib/ai';
import { runJob, useJobs } from '../lib/jobs';
import { parseJson } from '../lib/json';
import { useSelectedDay } from '../lib/today';
import { useCoachFacts } from '../lib/coach';
import { sendChat } from '../lib/chat';
import { activityFactor, CAL_NEED, PHASE_INFO } from '../lib/nutrition';
import { dateKey } from '../lib/session';
import { CAL_MIN, useDietPlan } from '../lib/targets';
import type { DietTargets, Phase } from '../types';
import { DietHistory } from './DietHistory';
import { MealCard } from './MealCard';
import { fmtDate, Sheet, toast } from './ui';

const DAY = 86400000;
const PHASES: Phase[] = ['bulk', 'lean', 'maintain', 'recomp', 'cut'];
type Key = keyof DietTargets;
const FIELDS: [Key, string, string][] = [['kcal', '칼로리', 'kcal'], ['protein', '단백질', 'g'], ['carbs', '탄수화물', 'g'], ['fat', '지방', 'g']];

const REC_SCHEMA = {
  type: 'OBJECT',
  properties: {
    kcal: { type: 'NUMBER' }, protein: { type: 'NUMBER' }, carbs: { type: 'NUMBER' }, fat: { type: 'NUMBER' },
    reason: { type: 'STRING', description: '왜 이 값인지 3~5줄. 근거 논문 이름을 괄호로' },
  },
  required: ['kcal', 'protein', 'carbs', 'fat', 'reason'],
};

const SYSTEM = `너는 근거 기반 스포츠 영양 코치야. 한국어로 답해.
근거: Iraki 2019(벌크 10–20% 잉여, 주 0.25–0.5%), Helms 2023(+5% 잉여로도 근육 증가 비슷, 큰 잉여는 지방), Morton 2018(단백질 1.6g/kg 이상 추가 이득 적음),
Jäger 2017 ISSN(1.4–2.0g/kg, 감량 중 2.3–3.1), Helms 2014(감량 주 0.5–1%, 지방 15–30%), Garthe 2011(주 0.7% 감량이 근육 보존에 유리),
Murphy & Koehler 2022(하루 500kcal 넘는 적자는 제지방 증가 방해), Barakat 2020(훈련자도 리컴프 가능), Nunes 2022(65세 이상 최소 1.2g/kg).
- 사용자의 실제 체중 변화가 있으면 그걸 가장 중요하게 보고 조정해.
- 숫자를 구체적으로, 짧게. 의학적 진단은 하지 말고 질환이 있으면 전문가 상담을 권해.
- 마크다운 기호(#, **)는 쓰지 말고 줄바꿈과 '•'만.`;

/** 식단 탭: 목표(벌크·린매스업·유지·리컴프·감량) → 하루 목표치(추천 / 직접 수정 / AI 추천) → 질문 → 날짜별 식단 기록 */
export function DietTab({ goProfile, goCoach, initialDay }: { /** 기록 탭에서 지난 날짜의 칼로리를 눌러 온 경우 그날 */ initialDay?: number; goProfile: () => void; goCoach: () => void }) {
  const p = useDietPlan();
  const { s } = p;
  const [day, setDay] = useSelectedDay(initialDay);
  const [view, setView] = useState<'stats' | 'goal' | 'coach' | null>(null);
  // AI 결과는 DB에 저장 → 화면을 나갔다 와도 유지. 작업은 뒤에서 계속
  const busy = useJobs('diet-rec').length ? 'rec' : '';
  const facts = useCoachFacts();
  const recRow = useLiveQuery(() => db.kv.get('aiDietRec'), []);
  const ai = recRow?.value as undefined | { kcal: number; protein: number; carbs: number; fat: number; reason: string };
  const clearAi = () => { void db.kv.delete('aiDietRec'); };

  // 인바디 기초대사량이 있으면 성별·나이·키 없이도 계산된다
  const missing = [!p.measured && !s.sex && '성별', !p.measured && !s.birthYear && '출생연도', !p.measured && !s.heightCm && '키', !p.bw && '체중'].filter(Boolean) as string[];
  const isCustom = FIELDS.some(([k]) => p.custom[k] != null);
  const setCustom = (patch: DietTargets) => patchSettings((o) => ({ dietTargets: { ...(o.dietTargets ?? {}), ...patch } }));
  const setPhase = (phase: Phase) => patchSettings({ phase, dietTargets: {}, calAdjustedAt: undefined });

  const recommend = () => {
    if (busy) return;
    const ctx = facts();
    runJob({ kind: 'diet-rec', label: 'AI 목표치 추천' }, async () => {
      const t = await askGemini([{ text: `[데이터]\n${ctx}\n\n이 사람의 목표에 맞는 하루 칼로리와 단백질·탄수화물·지방(g)을 추천해 줘.` }], { system: SYSTEM, schema: REC_SCHEMA, temperature: 0.3 });
      const r = parseJson(t);
      await db.kv.put({ key: 'aiDietRec', value: { kcal: Math.round(r.kcal), protein: Math.round(r.protein), carbs: Math.round(r.carbs), fat: Math.round(r.fat), reason: String(r.reason ?? '') } });
      toast('AI 목표치 추천이 나왔어요', 2500);
    }, (msg) => toast(msg, 3500));
  };
  const applyCal = () => {
    if (!p.cal?.kcal || !p.formula) return;
    patchSettings({ maintFix: { kcal: p.cal.kcal - p.formula, date: dateKey(Date.now()) } });
    toast(p.custom.kcal != null ? '유지 칼로리를 맞췄어요. 직접 정한 목표는 그대로예요' : '내 기록에 맞게 바꿨어요', 2500);
  };
  const isToday = dateKey(day) === dateKey(Date.now());

  return (
    <>
      <div className="top-bar" style={{ alignItems: 'flex-end', marginBottom: 10 }}>
        <div>
          <div className="small muted">{PHASE_INFO[s.phase].ko}{p.target.kcal ? ` · ${p.target.kcal.toLocaleString()}kcal` : ''}</div>
          <div className="large-title" style={{ marginTop: 0 }}>식단</div>
        </div>
        <span className="row" style={{ gap: 0, alignItems: 'center' }}>
          <button className="icon-btn sm" onClick={() => setDay(day - DAY)} aria-label="전날"><ChevronLeft size={18} /></button>
          <span className="small bold" style={{ minWidth: 52, textAlign: 'center' }}>{isToday ? '오늘' : fmtDate(day, { month: 'numeric', day: 'numeric' })}</span>
          <button className="icon-btn sm" disabled={isToday} onClick={() => setDay(Math.min(Date.now(), day + DAY))} aria-label="다음날"><ChevronRight size={18} /></button>
        </span>
      </div>
      <MealCard day={day} />
      {/* 매일 안 보는 것은 한 줄로 두고, 누르면 따로 열린다 */}
      <div className="list mt">
        <button className="list-item" onClick={() => setView('stats')}><span className="grow list-title">식단 통계</span><ChevronRight size={18} className="chev" /></button>
        <button className="list-item" onClick={() => setView('goal')}><span className="grow list-title">목표 설정</span><span className="small muted tnum">{busy ? 'AI 계산 중…' : ai ? 'AI 추천이 있어요' : p.target.kcal ? `${p.target.kcal.toLocaleString()}kcal` : '정보를 넣어 주세요'}</span><ChevronRight size={18} className="chev" /></button>
        <button className="list-item" onClick={() => setView('coach')}><span className="grow list-title">AI 코치</span><ChevronRight size={18} className="chev" /></button>
      </div>

      {view === 'stats' && <Sheet title="식단 통계" full onClose={() => setView(null)}><DietHistory target={p.target} selected={dateKey(day)} onPick={(t) => setDay(t)} /></Sheet>}
      {view === 'coach' && (
        <Sheet title="AI 코치" onClose={() => setView(null)} footer={<button className="btn primary block" onClick={goCoach}>대화 열기</button>}>
          <p className="small muted" style={{ margin: '0 4px 12px' }}>운동·식단·체중을 함께 보고 답해요</p>
          <div className="list">
            {['왜 이 칼로리야?', '단백질 더 먹어야 해?', '체중이 안 늘면 어떻게 해?', '오늘 뭐 더 먹을까?'].map((q) => (
              <button key={q} className="list-item" onClick={() => { sendChat(q, facts, (m) => toast(m, 3500)); goCoach(); }}><span className="grow list-title">{q}</span><ChevronRight size={18} className="chev" /></button>
            ))}
          </div>
        </Sheet>
      )}
      {view === 'goal' && (
        <Sheet title="목표 설정" full onClose={() => setView(null)}>
      {/* ── 목표 ── */}
      <section className="card">
        <div className="field-label" style={{ marginBottom: 8 }}>지금 목표</div>
        <div className="phase-grid">
          {PHASES.map((ph) => (
            <button key={ph} className={`phase-opt ${s.phase === ph ? 'on' : ''}`} onClick={() => setPhase(ph)}>
              <b>{PHASE_INFO[ph].ko}</b><span>{PHASE_INFO[ph].sub}</span>
            </button>
          ))}
        </div>
        <p className="tiny muted" style={{ marginTop: 10 }}>{PHASE_INFO[s.phase].why}</p>
      </section>

      {/* ── 하루 목표 ── */}
      <div className="section-label row-between" style={{ display: 'flex' }}>
        <span>하루 목표 {isCustom ? '· 직접 정함' : '· 추천값'}</span>
        {isCustom && <button className="ss-undo row" style={{ gap: 4 }} onClick={() => patchSettings({ dietTargets: {}, calAdjustedAt: undefined })}><RotateCcw size={13} />추천값으로</button>}
      </div>
      <section className="card">
        {missing.length > 0 && (
          <div className="diet-warn">추천값을 계산하려면 프로필에 <b>{missing.join('·')}</b>을(를) 넣어 주세요. <button className="link" onClick={goProfile}>프로필로</button></div>
        )}
        <div className="diet-grid">
          {FIELDS.map(([k, label, unit]) => (
            <label key={k} className={`diet-cell ${p.custom[k] != null ? 'custom' : ''}`}>
              <span>{label}</span>
              <TargetCell label={label} value={p.target[k] ?? null} onSave={(v) => setCustom({ [k]: v })} />
              <small>{unit}{p.rec[k] != null && p.custom[k] != null ? ` · 추천 ${p.rec[k]}` : ''}</small>
            </label>
          ))}
        </div>
        {p.target.kcal != null && p.target.protein != null && p.target.carbs != null && p.target.fat != null && (
          <p className="tiny muted" style={{ marginTop: 6 }}>단백질·탄수 4kcal, 지방 9kcal로 합치면 {Math.round(p.target.protein * 4 + p.target.carbs * 4 + p.target.fat * 9).toLocaleString()}kcal · 숫자를 눌러 바꿀 수 있어요</p>
        )}
        {p.bmr && <button className="kv kv-btn" onClick={goProfile}><span className="muted">기초대사량 ({p.measured ? `${Number(p.measured.date.slice(5, 7))}/${Number(p.measured.date.slice(8))} 인바디` : '공식으로 추정'})</span><b>{p.bmr.toLocaleString()}kcal<ChevronRight size={15} className="chev" /></b></button>}
        {p.maintenance && <div className="kv"><span className="muted">유지 칼로리 ({p.loggedDays ? `${p.weeks >= 4 ? '최근 4주' : `최근 ${Math.max(1, Math.round(p.weeks))}주`} · 주 ${p.days}회` : p.days ? '주 3회 가정' : '최근 4주 운동 없음'})</span><b>{p.maintenance.toLocaleString()}kcal</b></div>}
        {p.maintenance && p.bmr && (
          <p className="tiny muted" style={{ margin: '2px 0 8px' }}>
            기초대사량 × {activityFactor(p.days).toFixed(2)}{p.fix ? ` ${p.fix.kcal < 0 ? '−' : '+'} ${Math.abs(p.fix.kcal)} (${Number(p.fix.date.slice(5, 7))}/${Number(p.fix.date.slice(8))} 내 기록으로 맞춤)` : ''}
            {p.fix && <> · <button className="link" onClick={() => { patchSettings({ maintFix: undefined }); toast('공식 값으로 돌렸어요'); }}>되돌리기</button></>}
          </p>
        )}
        {p.cal && (
          <div className="diet-hint" style={{ marginBottom: 10 }}>
            {p.cal.kcal && p.calDiff != null ? (
              Math.abs(p.calDiff) >= CAL_MIN ? <>
                <span className="grow">최근 4주 식단과 체중을 보면 실제 유지 칼로리는 <b>약 {p.cal.kcal.toLocaleString()}kcal</b>예요. 지금보다 {Math.abs(p.calDiff)}kcal {p.calDiff > 0 ? '많아요' : '적어요'}.</span>
                <button className="btn soft sm" onClick={applyCal}>적용</button>
              </> : <span className="grow">최근 4주 식단·체중 기록과 잘 맞아요.</span>
            ) : p.cal.odd ? <span className="grow">4주 기록으로 계산한 값이 이상해요. 빠뜨린 끼니나 잘못 적은 체중이 있는지 봐 주세요.</span>
              : <span className="grow"><b>내 몸에 맞게 바로잡기</b><br />4주 동안 체중과 세 끼를 거의 매일 적으면 실제 유지 칼로리를 알려 줘요.<br />체중 {Math.min(p.cal.weights, CAL_NEED.weights)}/{CAL_NEED.weights}일 · 식단 {Math.min(p.cal.meals, CAL_NEED.meals)}/{CAL_NEED.meals}일</span>}
          </div>
        )}
        {p.perKg && <div className="kv"><span className="muted">단백질 기준</span><b>체중 × {p.perKg}g</b></div>}
        {p.range && <div className="kv"><span className="muted">권장 체중 변화</span><b>주 {fmtPct(p.range[0])} ~ {fmtPct(p.range[1])}</b></div>}
        <div className="kv"><span className="muted">최근 내 체중 변화</span><b>{p.actual != null ? `주 ${fmtPct(p.actual)}` : '체중을 2주 이상 기록하면 보여요'}</b></div>
        {p.hint && (
          <div className="diet-hint">
            <span className="grow">{p.hint.text}</span>
            {p.hint.kcal !== 0 && p.target.kcal != null && <button className="btn soft sm" onClick={() => { const kcal = p.target.kcal! + p.hint!.kcal; patchSettings((o) => ({ dietTargets: { ...(o.dietTargets ?? {}), kcal }, calAdjustedAt: dateKey(Date.now()) })); toast('하루 목표 칼로리를 바꿨어요'); }}>적용</button>}
          </div>
        )}
        <p className="tiny muted mt">{p.measured ? '기초대사량은 인바디 값' : '기초대사량 Mifflin-St Jeor (프로필에 인바디를 넣으면 그 값을 써요)'} · 활동 배수는 한국·일본 실측 연구 범위 안에서 정한 값 (Han 2023, 일본 섭취기준 2020)이라 사람마다 다를 수 있어요 · 단백질 Morton 2018, Jäger 2017 · 지방 25% (Helms 2014). 의학적 조언이 아니에요.</p>
      </section>

      {/* ── AI ── */}
      <div className="section-label">AI 추천</div>
      <section className="card">
        <p className="small muted" style={{ marginBottom: 10 }}>체중 변화와 식단 기록을 보고 하루 목표치를 추천해요</p>
        <button className="btn soft block" disabled={!!busy} onClick={recommend}>{busy === 'rec' ? <><Loader2 size={18} className="spin" />계산 중…</> : 'AI에게 목표치 추천받기'}</button>
        {ai && (
          <div className="diet-ai">
            <div className="diet-ai-nums"><b>{ai.kcal.toLocaleString()}</b>kcal · 단백질 <b>{ai.protein}</b>g · 탄수 <b>{ai.carbs}</b>g · 지방 <b>{ai.fat}</b>g</div>
            <div className="small" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{ai.reason}</div>
            <button className="btn primary sm block mt" onClick={() => { setCustom({ kcal: ai.kcal, protein: ai.protein, carbs: ai.carbs, fat: ai.fat }); clearAi(); toast('AI 추천값을 목표로 정했어요'); }}>이 값으로 목표 정하기</button>
          </div>
        )}
      </section>
        </Sheet>
      )}
    </>
  );
}

/** 목표 숫자 칸. 다 지우면 추천값으로 돌아가는 칸이라, 치는 도중이 아니라 다 치고 나서(칸을 나가거나 0.8초 뒤) 저장한다 */
function TargetCell({ label, value, onSave }: { label: string; value: number | null; onSave: (v: number | null) => void }) {
  const [text, setText] = useState<string | null>(null); // null = 치는 중 아님
  const save = (t: string) => { const n = t === '' ? null : Number(t); if (n !== value) onSave(n); };
  useEffect(() => {
    if (!text) return; // 비워 둔 동안엔 기다린다
    const t = setTimeout(() => save(text), 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  // 치자마자 다른 탭으로 가도 저장되게 (화면이 사라질 땐 '칸을 나감' 신호가 안 온다)
  const flush = useRef(() => {});
  useEffect(() => { flush.current = () => { if (text) save(text); }; });
  useEffect(() => () => flush.current(), []);
  // 다른 버튼(추천값으로 등)으로 값이 바뀌면 그 값을 보여 준다
  useEffect(() => { setText((t) => (t && Number(t) !== value ? null : t)); }, [value]);
  const shown = text ?? (value == null ? '' : String(value));
  return (
    <input className={`cell ${shown ? 'filled' : ''}`} inputMode="numeric" aria-label={label} placeholder={value == null ? '–' : String(value)} value={shown}
      onChange={(e) => { if (/^\d*$/.test(e.target.value)) setText(e.target.value); }}
      onBlur={() => { if (text != null) { save(text); setText(null); } }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
  );
}

const fmtPct = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100) / 100}%`;
