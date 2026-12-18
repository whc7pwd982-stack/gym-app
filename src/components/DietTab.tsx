import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronLeft, ChevronRight, Loader2, RotateCcw, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { db, saveSettings } from '../db';
import { askGemini } from '../lib/ai';
import { runJob, useJobs } from '../lib/jobs';
import { PHASE_INFO } from '../lib/nutrition';
import { dateKey } from '../lib/session';
import { useDietPlan } from '../lib/targets';
import type { DietTargets, Phase } from '../types';
import { DietHistory } from './DietHistory';
import { MealCard } from './MealCard';
import { fmtDate, NumCell, toast } from './ui';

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
export function DietTab({ goProfile }: { goProfile: () => void }) {
  const p = useDietPlan();
  const { s } = p;
  const [day, setDay] = useState(() => Date.now());
  const [showGoal, setShowGoal] = useState(false);
  const [q, setQ] = useState('');
  // AI 결과는 DB에 저장 → 화면을 나갔다 와도 유지. 작업은 뒤에서 계속
  const recJobs = useJobs('diet-rec'), askJobs = useJobs('diet-ask');
  const busy: '' | 'rec' | 'ask' = recJobs.length ? 'rec' : askJobs.length ? 'ask' : '';
  const recRow = useLiveQuery(() => db.kv.get('aiDietRec'), []);
  const askRow = useLiveQuery(() => db.kv.get('aiDietAsk'), []);
  const ai = recRow?.value as undefined | { kcal: number; protein: number; carbs: number; fat: number; reason: string };
  const answer = askRow?.value as undefined | { q: string; a: string };
  const clearAi = () => { void db.kv.delete('aiDietRec'); };
  const meals = useLiveQuery(() => db.meals.where('date').aboveOrEqual(dateKey(Date.now() - 6 * DAY)).toArray(), [], []);

  const missing = [!s.sex && '성별', !s.birthYear && '출생연도', !s.heightCm && '키', !p.bw && '체중'].filter(Boolean) as string[];
  const isCustom = FIELDS.some(([k]) => p.custom[k] != null);
  const setCustom = (patch: DietTargets) => saveSettings({ ...s, dietTargets: { ...(s.dietTargets ?? {}), ...patch } });
  const setPhase = (phase: Phase) => saveSettings({ ...s, phase, dietTargets: {} });

  const context = () => {
    const byDay = new Map<string, { kcal: number; p: number }>();
    for (const m of meals) { const d = byDay.get(m.date) ?? { kcal: 0, p: 0 }; for (const it of m.items) { d.kcal += it.kcal; d.p += it.protein; } byDay.set(m.date, d); }
    const w = p.weights.slice(-10).map((x) => `${x.date} ${x.kg}kg`).join(', ');
    return [
      `목표: ${PHASE_INFO[s.phase].ko}`,
      `프로필: 성별 ${s.sex ?? '모름'}, 나이 ${p.age ?? '모름'}, 키 ${s.heightCm ?? '모름'}cm, 체중 ${p.bw ?? '모름'}kg, 운동 경력 ${s.level}, 주 ${p.days}회 운동`,
      `계산된 유지 칼로리: ${p.maintenance ?? '모름'}kcal`,
      `앱 추천 목표: ${p.rec.kcal ?? '-'}kcal, 단백질 ${p.rec.protein ?? '-'}g, 탄수 ${p.rec.carbs ?? '-'}g, 지방 ${p.rec.fat ?? '-'}g`,
      `지금 쓰는 목표: ${p.target.kcal ?? '-'}kcal, 단백질 ${p.target.protein ?? '-'}g, 탄수 ${p.target.carbs ?? '-'}g, 지방 ${p.target.fat ?? '-'}g`,
      `권장 주간 체중 변화: ${p.range ? `${p.range[0]}~${p.range[1]}%` : '-'}, 실제: ${p.actual != null ? `${p.actual.toFixed(2)}%` : '기록 부족'}`,
      `최근 체중 기록: ${w || '없음'}`,
      `최근 7일 식단: ${[...byDay.entries()].sort().map(([d, v]) => `${d} ${Math.round(v.kcal)}kcal/단백질 ${Math.round(v.p)}g`).join(', ') || '기록 없음'}`,
    ].join('\n');
  };

  const recommend = () => {
    if (busy) return;
    const ctx = context();
    runJob({ kind: 'diet-rec', label: '목표치 추천' }, async () => {
      const t = await askGemini([{ text: `${ctx}\n\n이 사람의 목표에 맞는 하루 칼로리와 단백질·탄수화물·지방(g)을 추천해 줘.` }], { system: SYSTEM, schema: REC_SCHEMA, temperature: 0.3 });
      const r = JSON.parse(t);
      await db.kv.put({ key: 'aiDietRec', value: { kcal: Math.round(r.kcal), protein: Math.round(r.protein), carbs: Math.round(r.carbs), fat: Math.round(r.fat), reason: String(r.reason ?? '') } });
      toast('AI 목표치 추천이 나왔어요', 2500);
    }, (msg) => toast(msg, 3500));
  };
  const ask = (text: string) => {
    if (!text.trim() || busy) return;
    const ctx = context(), qq = text.trim();
    setQ('');
    runJob({ kind: 'diet-ask', label: '식단 질문' }, async () => {
      const a = await askGemini([{ text: `${ctx}\n\n질문: ${qq}` }], { system: SYSTEM, temperature: 0.5 });
      await db.kv.put({ key: 'aiDietAsk', value: { q: qq, a: a.trim() } });
      toast('AI가 답했어요', 2500);
    }, (msg) => toast(msg, 3500));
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
      <DietHistory target={p.target} selected={dateKey(day)} onPick={(t) => { setDay(t); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />

      {/* ── 목표 (접기/펼치기) ── */}
      <button className="card goal-sum" onClick={() => setShowGoal((v) => !v)} aria-expanded={showGoal}>
        <span className="grow" style={{ textAlign: 'left' }}>
          <span className="stat-label">내 목표 · {PHASE_INFO[s.phase].ko}{isCustom ? ' · 직접 정함' : ''}</span>
          <span className="goal-sum-nums">{p.target.kcal != null ? <><b>{p.target.kcal.toLocaleString()}</b>kcal · 단백질 <b>{p.target.protein}</b>g</> : '프로필 정보를 넣으면 계산돼요'}</span>
        </span>
        <span className="small accent bold">{showGoal ? '접기' : '목표 바꾸기'}</span>
      </button>
      {showGoal && (
        <>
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
        {isCustom && <button className="ss-undo row" style={{ gap: 4 }} onClick={() => saveSettings({ ...s, dietTargets: {} })}><RotateCcw size={13} />추천값으로</button>}
      </div>
      <section className="card">
        {missing.length > 0 && (
          <div className="diet-warn">추천값을 계산하려면 프로필에 <b>{missing.join('·')}</b>을(를) 넣어 주세요. <button className="link" onClick={goProfile}>프로필로</button></div>
        )}
        <div className="diet-grid">
          {FIELDS.map(([k, label, unit]) => (
            <label key={k} className={`diet-cell ${p.custom[k] != null ? 'custom' : ''}`}>
              <span>{label}</span>
              <NumCell label={label} decimal={false} value={p.target[k] ?? null} placeholder="–" onChange={(v) => setCustom({ [k]: v })} />
              <small>{unit}{p.rec[k] != null && p.custom[k] != null ? ` · 추천 ${p.rec[k]}` : ''}</small>
            </label>
          ))}
        </div>
        {p.target.kcal != null && p.target.protein != null && p.target.carbs != null && p.target.fat != null && (
          <p className="tiny muted" style={{ marginTop: 6 }}>단백질·탄수 4kcal, 지방 9kcal로 합치면 {Math.round(p.target.protein * 4 + p.target.carbs * 4 + p.target.fat * 9).toLocaleString()}kcal · 숫자를 눌러 바꿀 수 있어요</p>
        )}
        {p.maintenance && <div className="kv"><span className="muted">유지 칼로리 ({p.loggedDays ? `${p.weeks >= 4 ? '최근 4주' : `최근 ${Math.max(1, Math.round(p.weeks))}주`} · 주 ${p.days}회` : '주 3회 가정'})</span><b>{p.maintenance.toLocaleString()}kcal</b></div>}
        {p.perKg && <div className="kv"><span className="muted">단백질 기준</span><b>체중 × {p.perKg}g</b></div>}
        {p.range && <div className="kv"><span className="muted">권장 체중 변화</span><b>주 {fmtPct(p.range[0])} ~ {fmtPct(p.range[1])}</b></div>}
        <div className="kv"><span className="muted">최근 내 체중 변화</span><b>{p.actual != null ? `주 ${fmtPct(p.actual)}` : '체중을 2주 이상 기록하면 보여요'}</b></div>
        {p.hint && (
          <div className="diet-hint">
            <span className="grow">{p.hint.text}</span>
            {p.hint.kcal !== 0 && p.target.kcal != null && <button className="btn soft sm" onClick={() => { setCustom({ kcal: p.target.kcal! + p.hint!.kcal }); toast('하루 목표 칼로리를 바꿨어요'); }}>적용</button>}
          </div>
        )}
        <p className="tiny muted mt">기초대사량 Mifflin-St Jeor · 단백질 Morton 2018, Jäger 2017 · 지방 25% (Helms 2014). 의학적 조언이 아니에요.</p>
      </section>

        </>
      )}


      {/* ── AI ── */}
      <div className="section-label">AI 식단 코치</div>
      <section className="card">
        <div className="row" style={{ gap: 10, marginBottom: 10 }}>
          <span className="icon-tile"><Sparkles size={18} /></span>
          <div className="small text-2 grow">AI가 내 체중 변화·식단 기록까지 보고 목표치를 추천하고, 질문에 답해요</div>
        </div>
        <button className="btn soft block" disabled={!!busy} onClick={recommend}>{busy === 'rec' ? <><Loader2 size={18} className="spin" />계산 중…</> : 'AI에게 목표치 추천받기'}</button>
        {ai && (
          <div className="diet-ai">
            <div className="diet-ai-nums"><b>{ai.kcal.toLocaleString()}</b>kcal · 단백질 <b>{ai.protein}</b>g · 탄수 <b>{ai.carbs}</b>g · 지방 <b>{ai.fat}</b>g</div>
            <div className="small" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{ai.reason}</div>
            <button className="btn primary sm block mt" onClick={() => { setCustom({ kcal: ai.kcal, protein: ai.protein, carbs: ai.carbs, fat: ai.fat }); clearAi(); toast('AI 추천값을 목표로 정했어요'); }}>이 값으로 목표 정하기</button>
          </div>
        )}
        <div className="row wrap" style={{ gap: 6, margin: '14px 0 8px' }}>
          {['왜 이 칼로리야?', '단백질 더 먹어야 해?', '체중이 안 늘면 어떻게 해?', '오늘 뭐 더 먹을까?'].map((x) => <button key={x} className="chip" disabled={!!busy} onClick={() => ask(x)}>{x}</button>)}
        </div>
        <textarea className="input" style={{ height: 72, padding: 12, resize: 'none' }} placeholder="목표나 식단에 대해 물어보기" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn primary block mt" disabled={!!busy || !q.trim()} onClick={() => ask(q)}>{busy === 'ask' ? <><Loader2 size={18} className="spin" />생각 중…</> : '물어보기'}</button>
        {answer && (
          <div className="diet-ai">
            <div className="small bold" style={{ marginBottom: 6 }}>Q. {answer.q}</div>
            <div className="small" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65 }}>{answer.a}</div>
          </div>
        )}
      </section>

    </>
  );
}

const fmtPct = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100) / 100}%`;
