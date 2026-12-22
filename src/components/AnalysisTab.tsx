import { useLiveQuery } from 'dexie-react-hooks';
import { BarChart3, ChevronLeft, ChevronRight, Pin, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { db, useBodyweight, useSettings } from '../db';
import { useExerciseMap } from '../lib/exercises';
import { addMonths, allExerciseFeedback, monthStart, summarize, weekStart } from '../lib/feedback';
import { workingSets } from '../lib/progression';
import { searchExercises } from '../lib/search';
import { dayStartOf } from '../lib/session';
import { BIG_LIFTS, e1rmSeries, rmTable } from '../lib/strength';
import { fmtU, numU, unitFor } from '../lib/units';
import type { Session } from '../types';
import { VolumeBars } from './AnalysisView';
import { useInbody } from '../lib/inbody';
import { CoachView } from './CoachView';
import { InBodyTrend } from './InBodyTrend';
import { RunView } from './RunView';
import { Empty, fmtDate, fmtKg } from './ui';

const DAY = 86400000;
export type View = 'week' | 'month' | 'next' | 'lift' | 'run' | 'coach';

export function AnalysisTab({ initialView }: { initialView?: View }) {
  const sessions = useLiveQuery(() => db.sessions.toArray(), [], []);
  const [view, setView] = useState<View>(initialView ?? 'week');
  const [period, setPeriod] = useState<'week' | 'month'>(initialView === 'month' ? 'month' : 'week');
  const isSum = view === 'week' || view === 'month';
  return (
    <>
      <div className="large-title">분석</div>
      <div className="utabs five">
        <button className={isSum ? 'on' : ''} onClick={() => setView('week')}>요약</button>
        <button className={view === 'next' ? 'on' : ''} onClick={() => setView('next')}>다음 목표</button>
        <button className={view === 'lift' ? 'on' : ''} onClick={() => setView('lift')}>1RM</button>
        <button className={view === 'run' ? 'on' : ''} onClick={() => setView('run')}>러닝</button>
        <button className={view === 'coach' ? 'on' : ''} onClick={() => setView('coach')}>AI 코치</button>
      </div>
      {view === 'coach' ? <CoachView onExit={() => setView(period)} />
        : view === 'lift' ? <LiftView sessions={sessions} />
        : view === 'run' ? <RunView />
        : view === 'next' ? <NextView sessions={sessions} />
        : <PeriodView key={period} mode={period} setMode={setPeriod} sessions={sessions} />}
    </>
  );
}

function SearchBox({ q, setQ, placeholder }: { q: string; setQ: (v: string) => void; placeholder: string }) {
  return (
    <div className="search" style={{ marginBottom: 12 }}>
      <Search size={18} />
      <input className="input" type="search" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} />
    </div>
  );
}

/** 다음 목표: 루틴별로 묶어서, 종목마다 다음에 들 무게·횟수 한 줄 */
function NextView({ sessions }: { sessions: Session[] }) {
  const map = useExerciseMap();
  const settings = useSettings();
  const routines = useLiveQuery(() => db.routines.orderBy('order').toArray(), [], []);
  const [q, setQ] = useState('');
  const fbAll = useMemo(() => allExerciseFeedback(sessions, map, settings, 0), [sessions, map, settings]);
  const fbById = useMemo(() => new Map(fbAll.map((x) => [x.exerciseId, x])), [fbAll]);
  const matches = (id: string) => !q.trim() || searchExercises([map.get(id)!].filter(Boolean), q).length > 0;
  const inRoutine = new Set(routines.flatMap((r) => r.items.map((it) => it.exerciseId)));
  const others = fbAll.filter((x) => !inRoutine.has(x.exerciseId) && matches(x.exerciseId));
  const row = (id: string, key: string) => {
    const ex = map.get(id); if (!ex) return null;
    const fb = fbById.get(id);
    return (
      <div key={key} className="list-item">
        <div className="grow"><div className="list-title">{ex.name}</div><div className="list-sub">{fb ? fb.text.replace(/^다음 목표 /, '') : '아직 기록이 없어요'}</div></div>
      </div>
    );
  };
  return (
    <>
      <SearchBox q={q} setQ={setQ} placeholder="종목 검색" />
      {routines.map((r) => {
        const items = r.items.filter((it) => matches(it.exerciseId) || (q.trim() && r.name.includes(q.trim())));
        if (!items.length) return null;
        return (
          <div key={r.id}>
            <div className="section-label">{r.name}</div>
            <div className="list">{items.map((it) => row(it.exerciseId, it.uid))}</div>
          </div>
        );
      })}
      {others.length > 0 && (
        <>
          <div className="section-label">루틴 밖 종목</div>
          <div className="list">{others.map((x) => row(x.exerciseId, x.exerciseId))}</div>
        </>
      )}
      {!routines.length && !others.length && <p className="small muted" style={{ margin: 4 }}>기록하면 종목별 다음 목표가 여기에 나와요.</p>}
    </>
  );
}

function PeriodView({ mode, setMode, sessions }: { mode: 'week' | 'month'; setMode: (m: 'week' | 'month') => void; sessions: Session[] }) {
  const map = useExerciseMap();
  const [offset, setOffset] = useState(0);
  const isCurrent = offset === 0;

  const range = useMemo(() => {
    if (mode === 'week') {
      const from = weekStart() - offset * 7 * DAY;
      return { from, to: from + 7 * DAY, prevFrom: from - 7 * DAY, label: `${fmtDate(from, { month: 'numeric', day: 'numeric' })} – ${fmtDate(from + 6 * DAY, { month: 'numeric', day: 'numeric' })}`, weeks: 1 };
    }
    const from = addMonths(monthStart(), -offset);
    const to = addMonths(from, 1);
    const d = new Date(from);
    return { from, to, prevFrom: addMonths(from, -1), label: `${d.getFullYear()}년 ${d.getMonth() + 1}월`, weeks: (to - from) / (7 * DAY) };
  }, [mode, offset]);

  const settings = useSettings();
  const cur = useMemo(() => summarize(sessions, map, range.from, range.to, settings.smithBarKg), [sessions, map, range, settings.smithBarKg]);
  const prev = useMemo(() => summarize(sessions, map, range.prevFrom, isCurrent ? Math.min(range.from, range.prevFrom + (dayStartOf(Date.now()) + DAY - range.from)) : range.from, settings.smithBarKg), [sessions, map, range, isCurrent, settings.smithBarKg]);
  const prevLabel = `${mode === 'week' ? '지난주' : '지난달'}${isCurrent ? ' 같은 시점' : ''}`;

  return (
    <>
      {/* 핵심 숫자 하나(볼륨)를 크게, 나머지는 한 줄로 */}
      {/* 기간 이동(왼쪽) · 주간/월간(오른쪽) 한 줄 */}
      <div className="row-between" style={{ marginBottom: 10 }}>
        <div className="row" style={{ gap: 2 }}>
          <button className="icon-btn sm" onClick={() => setOffset(offset + 1)} aria-label="이전"><ChevronLeft size={18} /></button>
          <div style={{ minWidth: 92 }}>
            <div className="small bold">{isCurrent ? (mode === 'week' ? '이번 주' : '이번 달') : range.label}</div>
            {isCurrent && <div className="tiny muted">{range.label}</div>}
          </div>
          <button className="icon-btn sm" onClick={() => setOffset(offset - 1)} disabled={offset === 0} aria-label="다음"><ChevronRight size={18} /></button>
        </div>
        <div className="mini-seg">
          <button className={mode === 'week' ? 'on' : ''} onClick={() => setMode('week')}>주간</button>
          <button className={mode === 'month' ? 'on' : ''} onClick={() => setMode('month')}>월간</button>
        </div>
      </div>
      <div className="hero">
        <div className="hero-label">{mode === 'week' ? '주간' : '월간'} 볼륨</div>
        <div className="hero-big">{numU(cur.volume, settings.unit) >= 10000 ? `${(numU(cur.volume, settings.unit) / 1000).toFixed(1)}` : fmtU(cur.volume, settings.unit)}<small>{numU(cur.volume, settings.unit) >= 10000 ? (settings.unit === 'kg' ? 't' : 'k lb') : settings.unit}</small></div>
        {prev.volume > 0 && cur.volume !== prev.volume && <div className={`hero-up ${cur.volume > prev.volume ? 'up' : 'down'}`}>{cur.volume > prev.volume ? '▲' : '▼'} {prevLabel}보다 {Math.abs(Math.round(((cur.volume - prev.volume) / prev.volume) * 100))}%</div>}
        <div className="hero-row"><span>운동한 날 <b>{cur.count}</b></span><span>세트 <b>{cur.sets}</b></span></div>
      </div>

      {cur.count === 0 ? <p className="small muted" style={{ margin: '4px' }}>이 기간에는 기록이 없어요.</p> : (
        <>
          <div className="section-label">근육별 세트 · {prevLabel} 대비</div>
          <section className="card"><VolumeBars weekly={cur.muscles} prev={prev.muscles} prevLabel={prevLabel} /></section>
        </>
      )}

      <WeightCard mode={mode} />
      <InBodyCard />
    </>
  );
}

/** 인바디 변화: 2번 이상 쟀을 때만 */
function InBodyCard() {
  const all = useInbody();
  return all.length > 1 ? <><div className="section-label">인바디 변화</div><InBodyTrend all={all} /></> : null;
}

/** 체중 변화: 주간 보기는 최근 8주, 월간 보기는 최근 6개월 */
function WeightCard({ mode }: { mode: 'week' | 'month' }) {
  const all = useLiveQuery(() => db.bodyweights.orderBy('date').toArray(), [], []);
  const since = mode === 'week' ? Date.now() - 56 * DAY : addMonths(monthStart(), -5);
  const pts = all.filter((w) => new Date(w.date).getTime() >= since).map((w) => ({ date: `${Number(w.date.slice(5, 7))}/${Number(w.date.slice(8, 10))}`, kg: w.kg }));
  return (
    <>
      <div className="section-label">체중 · 최근 {mode === 'week' ? '8주' : '6개월'}</div>
      <section className="card">
        {pts.length === 0 ? <p className="muted small">기록 탭에서 체중을 저장하면 여기에 변화가 그려져요.</p> : (
          <>
            <div className="row" style={{ alignItems: 'baseline', gap: 10 }}>
              <span className="stat-value">{pts[pts.length - 1].kg}<small>kg</small></span>
              {pts.length > 1 && (() => {
                const d = Math.round((pts[pts.length - 1].kg - pts[0].kg) * 10) / 10;
                return <span className={`delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}`} style={{ fontSize: 13 }}>{d > 0 ? '▲' : d < 0 ? '▼' : ''} {Math.abs(d)}kg · {pts[0].date}부터</span>;
              })()}
            </div>
            {pts.length > 1 && (
              <div className="chart" style={{ marginTop: 10 }}>
                <ResponsiveContainer width="100%" height={160}>
                  <AreaChart data={pts} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                    <defs><linearGradient id="gw" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity={0.22} /><stop offset="100%" stopColor="var(--accent)" stopOpacity={0} /></linearGradient></defs>
                    <CartesianGrid stroke="var(--line)" vertical={false} />
                    <XAxis dataKey="date" tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis domain={['dataMin - 1', 'dataMax + 1']} tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip contentStyle={{ background: 'var(--surface)', border: 'none', borderRadius: 12, boxShadow: 'var(--shadow-lg)', color: 'var(--text)' }} formatter={(v) => [`${v}kg`, '체중']} />
                    <Area type="monotone" dataKey="kg" stroke="var(--accent)" strokeWidth={2.5} fill="url(#gw)" dot={{ r: 3, fill: 'var(--accent)' }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </>
        )}
      </section>
    </>
  );
}

function LiftView({ sessions }: { sessions: Session[] }) {
  const map = useExerciseMap();
  const bw = useBodyweight();
  // 1RM 화면 설정: 마지막 본 종목, 최근 본 순서, 고정한 종목 (기기에 저장, 백업에도 포함)
  const prefRow = useLiveQuery(() => db.kv.get('liftView'), []);
  const pref = (prefRow?.value as { last?: string; recent?: string[]; pins?: string[] } | undefined) ?? {};
  const pins = pref.pins ?? [], recent = pref.recent ?? [];
  const savePref = (p: typeof pref) => db.kv.put({ key: 'liftView', value: { ...pref, ...p } });

  const logged = useMemo(() => {
    const count = new Map<string, number>();
    for (const s of sessions) if (s.endedAt) for (const en of s.entries) if (workingSets(en).some((x) => (x.weight ?? 0) > 0)) count.set(en.exerciseId, (count.get(en.exerciseId) ?? 0) + 1);
    const byCount = [...count.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]).filter((id) => map.get(id)?.metric === 'weight_reps');
    // 순서: 고정 → 최근 본 순서 → 나머지(기록 많은 순)
    const has = new Set(byCount);
    const head = [...pins.filter((id) => has.has(id)), ...recent.filter((id) => has.has(id) && !pins.includes(id))];
    return [...head, ...byCount.filter((id) => !head.includes(id))];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, map, prefRow]);
  const [exId, setExIdState] = useState('');
  const setExId = (id: string) => { setExIdState(id); savePref({ last: id, recent: [id, ...recent.filter((x) => x !== id)].slice(0, 20) }); };
  const togglePin = (id: string) => savePref({ pins: pins.includes(id) ? pins.filter((x) => x !== id) : [...pins, id] });
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    if (!q.trim()) return logged;
    const hit = new Set(searchExercises(logged.map((id) => map.get(id)!).filter(Boolean), q).map((e) => e.id));
    return logged.filter((id) => hit.has(id));
  }, [logged, q, map]);
  // 검색 중이면 검색 결과 안에서 고른 종목(없으면 첫 결과)을 보여준다
  const wanted = exId || (pref.last && logged.includes(pref.last) ? pref.last : '');
  const selected = (wanted && shown.includes(wanted) ? wanted : shown[0]) || wanted || logged[0] || '';
  const ex = map.get(selected);
  const settings = useSettings();
  const u = unitFor(ex, settings);
  const series = useMemo(() => e1rmSeries(sessions, selected, u), [sessions, selected, u]);

  if (!logged.length) return <div className="card"><Empty icon={<BarChart3 size={26} />} title="무게를 기록한 종목이 없어요" sub="무게와 반복을 기록하면 추정 1RM과 성장 그래프가 나와요" /></div>;

  const latest = series[series.length - 1];
  const best = Math.max(...series.map((p) => p.e1rm));
  const monthAgo = [...series].reverse().find((p) => p.t <= Date.now() - 28 * DAY);
  const change = latest && monthAgo ? latest.e1rm - monthAgo.e1rm : null;
  const data = series.map((p) => ({ ...p, e1rm: numU(p.e1rm, u), date: fmtDate(p.t, { month: 'numeric', day: 'numeric' }) }));

  return (
    <>
      {logged.length > 8 && <SearchBox q={q} setQ={setQ} placeholder={`기록한 종목 ${logged.length}개 중 검색`} />}
      {q && shown.length === 0 && <p className="muted small" style={{ margin: '-4px 4px 10px' }}>“{q}”에 맞는 종목 기록이 없어요.</p>}
      <div className="scroll-x">
        {shown.map((id) => <button key={id} className={`pill ${id === selected ? 'on' : ''}`} onClick={() => setExId(id)}>{pins.includes(id) && <Pin size={13} />}{map.get(id)?.name}</button>)}
      </div>
      {latest ? (
        <>
          {/* 추정 1RM이 주인공 */}
          <div className="hero">
            <div className="row-between">
              <span className="hero-label">{ex?.name} · 추정 1RM</span>
              <button className="hero-pin" onClick={() => togglePin(selected)} aria-label={pins.includes(selected) ? '고정 풀기' : '맨 앞에 고정'}><Pin size={15} fill={pins.includes(selected) ? 'currentColor' : 'none'} /></button>
            </div>
            <div className="hero-big">{fmtU(latest.e1rm, u)}<small>{u}</small></div>
            {change != null && change !== 0 && <div className={`hero-up ${change > 0 ? 'up' : 'down'}`}>{change > 0 ? '▲' : '▼'} 4주 전보다 {fmtU(Math.abs(change), u)}{u}</div>}
            <div className="hero-row"><span>최고 <b>{fmtU(best, u)}{u}</b></span>{bw && BIG_LIFTS[selected] && <span>체중의 <b>{(latest.e1rm / bw).toFixed(2)}배</b></span>}</div>
          </div>
          {data.length > 1 && (
            <section className="card">
              <div className="chart">
                <ResponsiveContainer width="100%" height={180}>
                  <AreaChart data={data} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity={0.18} /><stop offset="100%" stopColor="var(--accent)" stopOpacity={0} /></linearGradient></defs>
                    <CartesianGrid stroke="var(--line)" vertical={false} />
                    <XAxis dataKey="date" tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis domain={['dataMin - 5', 'dataMax + 5']} tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip contentStyle={{ background: 'var(--surface)', border: 'none', borderRadius: 12, boxShadow: 'var(--shadow-lg)', color: 'var(--text)' }} formatter={(v) => [`${v}${u}`, '추정 1RM']} />
                    <Area type="monotone" dataKey="e1rm" stroke="var(--accent)" strokeWidth={2.5} fill="url(#g)" dot={{ r: 3, fill: 'var(--accent)' }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}
          <div className="section-label">지금 들 수 있는 무게</div>
          <section className="card">
            <div className="rm-table">
              {rmTable(numU(latest.e1rm, u), u === 'lb' ? 5 : ex?.increment ?? 2.5).map((r) => <div key={r.reps} className="rm-cell"><b>{fmtKg(r.kg)}</b><span>{r.reps}RM</span></div>)}
            </div>
          </section>
          <div className="section-label">최근 기록</div>
          <div className="list">
            {[...series].reverse().slice(0, 5).map((p, i) => (
              <div key={`${p.t}-${i}`} className="list-item"><span className="grow small muted">{fmtDate(p.t, { month: 'numeric', day: 'numeric' })}</span><span className="small">{p.top}</span><b className="tnum" style={{ minWidth: 56, textAlign: 'right' }}>{fmtU(p.e1rm, u)}</b></div>
            ))}
          </div>
        </>
      ) : <div className="card"><Empty title="1RM을 계산할 세트가 없어요" sub="반복 + RIR이 12 이하인 세트로 계산해요" /></div>}
    </>
  );
}
