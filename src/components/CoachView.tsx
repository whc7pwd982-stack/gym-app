import { useLiveQuery } from 'dexie-react-hooks';
import { Loader2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { db, useBodyweight, useSettings } from '../db';
import { askGemini } from '../lib/ai';
import { runJob, useJobs } from '../lib/jobs';
import { useExerciseMap } from '../lib/exercises';
import { muscleSets, weekStart } from '../lib/feedback';
import { workingSets } from '../lib/progression';
import { dateKey } from '../lib/session';
import { useDailyTargets } from '../lib/targets';
import { fmtW, unitFor } from '../lib/units';
import { MUSCLES } from '../data/muscles';
import type { MuscleCode, Session } from '../types';
import { toast } from './ui';

const DAY = 86400000;
const QUICK = ['이번 주 운동 피드백 해줘', '내 루틴에서 부족한 부위 알려줘', '정체된 종목 어떻게 할까?', '오늘 먹은 걸로 단백질 충분해?'];

const SYSTEM = `너는 근거 기반 근비대·점진적 과부하 코치야. 사용자의 실제 기록 데이터를 보고 한국어로 짧고 구체적으로 답해.
- 숫자(세트·무게·횟수·칼로리)를 들어서 말하고, 실천할 것 2~4개를 목록으로.
- 근육별 주당 세트는 주동 1세트·보조 0.5세트 기준. 주 10~20세트 이상도 괜찮고, 볼륨·무게를 늘리는 쪽을 권해.
- 세트는 실패 지점(RIR 0~2)까지 하는 사람이야.
- 모르는 건 지어내지 말고 데이터에 없다고 말해. 의료 문제는 전문가 상담을 권해.
- 마크다운 기호(#, **)는 쓰지 말고 줄바꿈과 '•'로만 정리.`;

/** 분석 → AI 코치: 최근 기록·루틴·식단을 요약해서 질문과 함께 보낸다 */
export function CoachView({ sessions }: { sessions: Session[] }) {
  const s = useSettings();
  const bw = useBodyweight();
  const map = useExerciseMap();
  const target = useDailyTargets();
  const routines = useLiveQuery(() => db.routines.toArray(), [], []);
  const meals = useLiveQuery(() => db.meals.where('date').aboveOrEqual(dateKey(Date.now() - 6 * DAY)).toArray(), [], []);
  const [q, setQ] = useState('');
  // 답은 DB에 저장 → 다른 화면에 갔다 와도 남아 있다. 작업은 뒤에서 계속 돈다
  const busy = useJobs('coach').length > 0;
  const saved = useLiveQuery(() => db.kv.get('aiCoach'), []);
  const answer = saved?.value as { q: string; a: string } | undefined;
  const [asked, setAsked] = useState('');

  const context = () => {
    const since = Date.now() - 28 * DAY;
    const recent = sessions.filter((x) => x.endedAt && x.startedAt >= since).sort((a, b) => a.startedAt - b.startedAt);
    const log = recent.map((x) => `${dateKey(x.startedAt)} ${x.routineName}: ` + x.entries.map((en) => {
      const ex = map.get(en.exerciseId); const u = unitFor(ex, s);
      const sets = workingSets(en).map((y) => (y.weight ? `${fmtW(y.weight, u)}×${y.reps ?? y.seconds ?? ''}` : `${y.reps ?? y.seconds ?? ''}`)).join(',');
      return sets ? `${ex?.name ?? en.exerciseId}[${sets}]` : '';
    }).filter(Boolean).join(' / ')).join('\n');
    const wk = muscleSets(sessions.filter((x) => x.endedAt && x.startedAt >= weekStart(Date.now())), map);
    const wkText = (Object.entries(wk) as [MuscleCode, number][]).filter(([, v]) => v > 0).map(([m, v]) => `${MUSCLES[m].ko} ${Math.round(v * 10) / 10}`).join(', ');
    const rText = routines.map((r) => `${r.name}: ${r.items.map((it) => map.get(it.exerciseId)?.name).filter(Boolean).join(', ')}`).join('\n');
    const byDay = new Map<string, { kcal: number; p: number }>();
    for (const m of meals) { const d = byDay.get(m.date) ?? { kcal: 0, p: 0 }; for (const it of m.items) { d.kcal += it.kcal; d.p += it.protein; } byDay.set(m.date, d); }
    const mText = [...byDay.entries()].sort().map(([d, v]) => `${d}: ${Math.round(v.kcal)}kcal, 단백질 ${Math.round(v.p)}g`).join('\n');
    return [
      `오늘: ${dateKey(Date.now())}`,
      `프로필: 목표 ${s.goal}, 시기 ${s.phase}, 경력 ${s.level}, 체중 ${bw ?? '모름'}kg, 키 ${s.heightCm ?? '모름'}cm, 성별 ${s.sex ?? '모름'}`,
      `하루 목표: ${target.kcal ?? '모름'}kcal, 단백질 ${target.protein ?? '모름'}g`,
      `루틴:\n${rText || '없음'}`,
      `이번 주 근육별 세트: ${wkText || '아직 없음'}`,
      `최근 4주 운동 기록 (작업 세트):\n${log || '없음'}`,
      `최근 7일 식단:\n${mText || '기록 없음'}`,
    ].join('\n\n');
  };

  const ask = (question: string) => {
    const text = question.trim();
    if (!text || busy) return;
    const ctx = context();
    setAsked(text); setQ('');
    runJob({ kind: 'coach', label: 'AI 코치' }, async () => {
      const a = await askGemini([{ text: `${ctx}\n\n질문: ${text}` }], { system: SYSTEM, temperature: 0.5 });
      await db.kv.put({ key: 'aiCoach', value: { q: text, a: a.trim() } });
      toast('AI 코치가 답했어요', 2500);
    }, (msg) => toast(msg, 3500));
  };

  return (
    <>
      <section className="card">
        <div className="row" style={{ gap: 10, marginBottom: 10 }}>
          <span className="icon-tile"><Sparkles size={18} /></span>
          <div className="small text-2">최근 4주 기록·루틴·식단을 보고 답해요</div>
        </div>
        <div className="row wrap" style={{ gap: 6, marginBottom: 10 }}>
          {QUICK.map((x) => <button key={x} className="chip" disabled={busy} onClick={() => ask(x)}>{x}</button>)}
        </div>
        <textarea className="input" style={{ height: 84, padding: 12, resize: 'none' }} placeholder="코치에게 물어보기 (예: 벤치 정체 어떻게 깨?)" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn primary block mt" disabled={busy || !q.trim()} onClick={() => ask(q)}>{busy ? <><Loader2 size={18} className="spin" />생각 중…</> : '물어보기'}</button>
      </section>
      {busy && <p className="small muted center">{asked ? `‘${asked}’ ` : ''}답을 만드는 중이에요… 다른 화면에 가도 돼요</p>}
      {answer && (
        <section className="card">
          <div className="small bold" style={{ marginBottom: 8 }}>Q. {answer.q}</div>
          <div className="small" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65 }}>{answer.a}</div>
        </section>
      )}
    </>
  );
}
