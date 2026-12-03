import { useLiveQuery } from 'dexie-react-hooks';
import { BarChart3, ChevronLeft, ChevronRight, Dumbbell, Pin, Search, Trophy } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { db, useBodyweight, useSettings } from '../db';
import { useExerciseMap } from '../lib/exercises';
import { addMonths, allExerciseFeedback, monthStart, summarize, weekStart } from '../lib/feedback';
import { workingSets } from '../lib/progression';
import { searchExercises } from '../lib/search';
import { BIG_LIFTS, e1rmSeries, rmTable } from '../lib/strength';
import { fmtU, numU, unitFor } from '../lib/units';
import type { Session } from '../types';
import { VolumeBars } from './AnalysisView';
import { CoachView } from './CoachView';
import { FeedbackList } from './Feedback';
import { Empty, fmtDate, fmtKg } from './ui';

const DAY = 86400000;
export type View = 'week' | 'month' | 'next' | 'lift' | 'coach';

export function AnalysisTab({ initialView }: { initialView?: View }) {
  const sessions = useLiveQuery(() => db.sessions.toArray(), [], []);
  const [view, setView] = useState<View>(initialView ?? 'week');
  return (
    <>
      <div className="large-title">분석</div>
      <p className="subtitle">기록을 바탕으로 다음에 올릴 것을 알려드려요</p>
      <div className="seg">
        <button className={view === 'week' ? 'on' : ''} onClick={() => setView('week')}>주간</button>
        <button className={view === 'month' ? 'on' : ''} onClick={() => setView('month')}>월간</button>
        <button className={view === 'next' ? 'on' : ''} onClick={() => setView('next')}>다음 목표</button>
        <button className={view === 'lift' ? 'on' : ''} onClick={() => setView('lift')}>1RM</button>
        <button className={view === 'coach' ? 'on' : ''} onClick={() => setView('coach')}>AI 코치</button>
      </div>
      {view === 'coach' ? <CoachView sessions={sessions} />
        : view === 'lift' ? <LiftView sessions={sessions} />
        : view === 'next' ? <NextView sessions={sessions} />
        : <PeriodView key={view} mode={view} sessions={sessions} />}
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

/** 다음 목표: 루틴별로 묶어 보거나, 기록한 종목 전체를 검색해서 본다 */
function NextView({ sessions }: { sessions: Session[] }) {
  const map = useExerciseMap();
  const settings = useSettings();
  const routines = useLiveQuery(() => db.routines.orderBy('order').toArray(), [], []);
  const [mode, setMode] = useState<'routine' | 'exercise'>('routine');
  const [q, setQ] = useState('');
  const fbAll = useMemo(() => allExerciseFeedback(sessions, map, settings, 0), [sessions, map, settings]);
  const fbById = useMemo(() => new Map(fbAll.map((f) => [f.exerciseId, f])), [fbAll]);
  const matches = (id: string) => !q.trim() || searchExercises([map.get(id)!].filter(Boolean), q).length > 0;

  return (
    <>
      <SearchBox q={q} setQ={setQ} placeholder="종목 검색 · 벤치, ㄹㅍㄷ, 삼두" />
      <div className="seg">
        <button className={mode === 'routine' ? 'on' : ''} onClick={() => setMode('routine')}>루틴별</button>
        <button className={mode === 'exercise' ? 'on' : ''} onClick={() => setMode('exercise')}>종목별</button>
      </div>
      {mode === 'routine' ? (
        routines.length === 0 ? <div className="card"><Empty icon={<Dumbbell size={26} />} title="루틴이 없어요" sub="루틴을 만들면 루틴별 다음 목표를 모아서 보여드려요" /></div> : (
          routines.map((r) => {
            const items = r.items.filter((it) => matches(it.exerciseId) || (q.trim() && r.name.includes(q.trim())));
            if (!items.length) return null;
            return (
              <div key={r.id}>
                <div className="section-label">{r.name}</div>
                <section className="card" style={{ paddingTop: 6, paddingBottom: 6 }}>
                  <div className="fb-list">
                    {items.map((it) => {
                      const ex = map.get(it.exerciseId);
                      const f = fbById.get(it.exerciseId);
                      if (!ex) return null;
                      return f ? <FeedbackList key={it.uid} items={[f]} /> : (
                        <div key={it.uid} className="fb">
                          <span className="icon-tile gray"><Dumbbell size={18} /></span>
                          <div className="grow"><div className="fb-title">{ex.name}</div><div className="fb-text muted">아직 기록이 없어요. 한 번 기록하면 다음 목표를 계산해요.</div></div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            );
          })
        )
      ) : (
        (() => {
          const list = fbAll.filter((f) => matches(f.exerciseId));
          return list.length
            ? <section className="card" style={{ paddingTop: 6, paddingBottom: 6 }}><FeedbackList items={list} /></section>
            : <div className="card"><Empty icon={<Search size={26} />} title={q ? '찾는 종목의 기록이 없어요' : '기록한 종목이 없어요'} /></div>;
        })()
      )}
    </>
  );
}

function Delta({ now, prev, unit = '' }: { now: number; prev: number; unit?: string }) {
  if (!prev) return <div className="delta down">–</div>;
  const d = now - prev;
  if (d === 0) return <div className="delta down">변화 없음</div>;
  const pct = Math.round((d / prev) * 100);
  return <div className={`delta ${d > 0 ? 'up' : 'down'}`}>{d > 0 ? '▲' : '▼'} {Math.abs(pct)}%{unit}</div>;
}

function PeriodView({ mode, sessions }: { mode: 'week' | 'month'; sessions: Session[] }) {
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
  const prev = useMemo(() => summarize(sessions, map, range.prevFrom, isCurrent ? range.prevFrom + (Date.now() - range.from) : range.from, settings.smithBarKg), [sessions, map, range, isCurrent, settings.smithBarKg]);
  const prevLabel = `${mode === 'week' ? '지난주' : '지난달'}${isCurrent ? ' 같은 시점' : ''}`;

  return (
    <>
      <section className="card">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <button className="icon-btn sm" onClick={() => setOffset(offset + 1)} aria-label="이전"><ChevronLeft size={18} /></button>
          <div className="center">
            <div className="h3">{isCurrent ? (mode === 'week' ? '이번 주' : '이번 달') : range.label}</div>
            {isCurrent && <div className="tiny muted">{range.label}</div>}
          </div>
          <button className="icon-btn sm" onClick={() => setOffset(offset - 1)} disabled={offset === 0} aria-label="다음"><ChevronRight size={18} /></button>
        </div>
        <div className="stats">
          <div className="stat"><div className="stat-label">운동한 날</div><div className="stat-value">{cur.count}<small>일</small></div><Delta now={cur.count} prev={prev.count} /></div>
          <div className="stat"><div className="stat-label">총 세트</div><div className="stat-value">{cur.sets}</div><Delta now={cur.sets} prev={prev.sets} /></div>
          <div className="stat"><div className="stat-label">총 볼륨</div><div className="stat-value">{numU(cur.volume, settings.unit) >= 10000 ? `${(numU(cur.volume, settings.unit) / 1000).toFixed(1)}` : fmtU(cur.volume, settings.unit)}<small>{numU(cur.volume, settings.unit) >= 10000 ? (settings.unit === 'kg' ? 't' : 'k lb') : settings.unit}</small></div><Delta now={cur.volume} prev={prev.volume} /></div>
        </div>
        <p className="tiny muted mt center">{mode === 'week' ? '지난주' : '지난달'}{isCurrent ? ' 같은 시점까지' : ''}와 비교</p>
      </section>

      {cur.count === 0 ? <div className="card"><Empty icon={<BarChart3 size={26} />} title="이 기간에는 기록이 없어요" /></div> : (
        <>
          <div className="section-label">근육별 세트 · {prevLabel} 대비</div>
          <section className="card"><VolumeBars weekly={cur.muscles} prev={prev.muscles} prevLabel={prevLabel} /></section>
          {cur.prs.length > 0 && (
            <>
              <div className="section-label">개인 기록 갱신</div>
              <div className="list">
                {cur.prs.map((p) => { const pu = unitFor(map.get(p.id), settings); const fr = Math.round(numU(p.from, pu)), to = Math.round(numU(p.to, pu)); return (
                  <div key={p.name} className="list-item with-icon">
                    <span className="icon-tile warning"><Trophy size={19} /></span>
                    <div className="grow"><div className="list-title">{p.name}</div><div className="list-sub">추정 1RM {fr} → {to}{pu}</div></div>
                    <span className="badge gold">+{to - fr}{pu}</span>
                  </div>
                ); })}
              </div>
            </>
          )}
        </>
      )}

      <WeightCard mode={mode} />
    </>
  );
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
                return <span className={`delta ${d > 0 ? 'up' : 'down'}`} style={{ fontSize: 13 }}>{d > 0 ? '▲' : d < 0 ? '▼' : ''} {Math.abs(d)}kg · {pts[0].date}부터</span>;
              })()}
            </div>
            {pts.length > 1 && (
              <div className="chart" style={{ marginTop: 10 }}>
                <ResponsiveContainer width="100%" height={160}>
                  <AreaChart data={pts} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                    <defs><linearGradient id="gw" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--success)" stopOpacity={0.22} /><stop offset="100%" stopColor="var(--success)" stopOpacity={0} /></linearGradient></defs>
                    <CartesianGrid stroke="var(--line)" vertical={false} />
                    <XAxis dataKey="date" tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis domain={['dataMin - 1', 'dataMax + 1']} tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip contentStyle={{ background: 'var(--surface)', border: 'none', borderRadius: 12, boxShadow: 'var(--shadow-lg)', color: 'var(--text)' }} formatter={(v) => [`${v}kg`, '체중']} />
                    <Area type="monotone" dataKey="kg" stroke="var(--success)" strokeWidth={2.5} fill="url(#gw)" dot={{ r: 3, fill: 'var(--success)' }} />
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
      <SearchBox q={q} setQ={(v) => { setQ(v); }} placeholder={`기록한 종목 ${logged.length}개 중 검색`} />
      {q && shown.length === 0 && <p className="muted small" style={{ margin: '-4px 4px 10px' }}>“{q}”에 맞는 종목 기록이 없어요.</p>}
      <div className="scroll-x">
        {shown.map((id) => <button key={id} className={`pill ${id === selected ? 'on' : ''}`} onClick={() => setExId(id)}>{pins.includes(id) && <Pin size={13} />}{map.get(id)?.name}</button>)}
      </div>
      {latest ? (
        <>
          <section className="card">
            <div className="row-between">
              <div className="stat-label">{ex?.name} · 추정 1RM</div>
              <button className={`btn sm ${pins.includes(selected) ? 'soft' : ''}`} onClick={() => togglePin(selected)}><Pin size={14} />{pins.includes(selected) ? '고정됨' : '고정'}</button>
            </div>
            <div className="row" style={{ alignItems: 'baseline', gap: 10 }}>
              <span className="hero-num">{fmtU(latest.e1rm, u)}<small>{u}</small></span>
              {change != null && <span className={`delta ${change > 0 ? 'up' : 'down'}`} style={{ fontSize: 14 }}>{change > 0 ? '▲' : change < 0 ? '▼' : ''} {fmtU(Math.abs(change), u)}{u} · 4주</span>}
            </div>
            <div className="small muted" style={{ marginTop: 4 }}>최고 {fmtU(best, u)}{u} · {latest.top}</div>
            {bw && BIG_LIFTS[selected] && <div className="badge accent mt">체중의 {(latest.e1rm / bw).toFixed(2)}배</div>}
            <div className="chart" style={{ marginTop: 16 }}>
              <ResponsiveContainer width="100%" height={200}>
                <AreaChart data={data} margin={{ top: 6, right: 10, left: -18, bottom: 0 }}>
                  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity={0.25} /><stop offset="100%" stopColor="var(--accent)" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="date" tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis domain={['dataMin - 5', 'dataMax + 5']} tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                  <Tooltip contentStyle={{ background: 'var(--surface)', border: 'none', borderRadius: 12, boxShadow: 'var(--shadow-lg)', color: 'var(--text)' }} formatter={(v) => [`${v}${u}`, '추정 1RM']} />
                  <Area type="monotone" dataKey="e1rm" stroke="var(--accent)" strokeWidth={2.5} fill="url(#g)" dot={{ r: 3, fill: 'var(--accent)' }} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>
          <div className="section-label">지금 들 수 있는 무게 (추정)</div>
          <section className="card">
            <div className="rm-table">
              {rmTable(numU(latest.e1rm, u), u === 'lb' ? 5 : ex?.increment ?? 2.5).map((r) => <div key={r.reps} className="rm-cell"><b>{fmtKg(r.kg)}</b><span>{r.reps}RM</span></div>)}
            </div>
            <p className="tiny muted mt">nRM = n회까지 겨우 들 수 있는 무게. Epley 공식으로 계산하고, 적어둔 RIR(남긴 반복 수)은 반복 수에 더해요. 데드리프트는 실제보다 낮게 나올 수 있어요 (LeSuer 1997).</p>
          </section>
          <div className="section-label">최근 기록</div>
          <div className="list">
            {[...series].reverse().slice(0, 8).map((p) => (
              <div key={p.t} className="list-item"><div className="grow"><div className="list-title">{fmtDate(p.t)}</div><div className="list-sub">{p.top}</div></div><b className="tnum">{fmtU(p.e1rm, u)}{u}</b></div>
            ))}
          </div>
        </>
      ) : <div className="card"><Empty title="1RM을 계산할 세트가 없어요" sub="반복 + RIR이 12 이하인 세트로 계산해요" /></div>}
    </>
  );
}
