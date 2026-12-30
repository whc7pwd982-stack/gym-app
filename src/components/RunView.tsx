import { ChevronRight, Footprints } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { weekStart } from '../lib/feedback';
import { fmtDist, fmtPace, fmtTime, paceOf, paceSec, runBests, runsBetween, runTime, sumRuns, useRuns, weeklyKm, type Run } from '../lib/runs';
import { useToday } from '../lib/today';
import { RunSheet } from './RunSheet';
import { Empty, fmtDate } from './ui';

const DAY = 86400000;
const md = (t: number) => fmtDate(t, { month: 'numeric', day: 'numeric' });
const tip = { background: 'var(--surface)', border: 'none', borderRadius: 12, boxShadow: 'var(--shadow-lg)', color: 'var(--text)' };

/** 분석 → 러닝: 이번 주, 주간 거리, 페이스 변화, 신기록, 지난 기록 */
export function RunView() {
  const all = useRuns();
  const today = useToday();
  const [edit, setEdit] = useState<Run | null>(null);
  const [more, setMore] = useState(false);
  const ws = weekStart(today);
  const cur = sumRuns(runsBetween(all, ws, ws + 7 * DAY));
  const prev = sumRuns(runsBetween(all, ws - 7 * DAY, today - 6 * DAY));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const weeks = useMemo(() => weeklyKm(all, 6), [all, today]);
  const best = useMemo(() => runBests(all), [all]);
  if (!all.length) return <div className="card"><Empty icon={<Footprints size={26} />} title="아직 러닝 기록이 없어요" sub="기록 탭의 러닝 추가에서 캡처를 올리거나 직접 적어 보세요" /></div>;
  const pts = all.slice(-20).map((r) => ({ date: md(runTime(r.date)), pace: paceSec(paceOf(r)), km: r.km }));
  const diff = Math.round((cur.km - prev.km) * 100) / 100;
  const list = [...all].reverse();
  return (
    <>
      <div className="hero">
        <div className="hero-label">이번 주 달린 거리</div>
        <div className="hero-big">{fmtDist(cur.km)}<small>km</small></div>
        {prev.km > 0 && diff !== 0 && <div className={`hero-up ${diff > 0 ? 'up' : 'down'}`}>{diff > 0 ? '▲' : '▼'} 지난주 같은 시점보다 {fmtDist(Math.abs(diff))}km</div>}
        <div className="hero-row"><span>횟수 <b>{cur.count}</b></span><span>시간 <b>{fmtTime(cur.sec)}</b></span>{cur.pace && <span>평균 페이스 <b>{fmtPace(cur.pace)}</b></span>}</div>
      </div>
      <div className="section-label">주간 거리 (km)</div>
      <section className="card">
        <div className="chart">
          <ResponsiveContainer width="100%" height={150}>
            <BarChart data={weeks} margin={{ top: 18, right: 6, left: 6, bottom: 0 }}>
              <XAxis dataKey="label" interval={0} tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
              <Bar dataKey="km" radius={[6, 6, 0, 0]} maxBarSize={34} isAnimationActive={false}>
                {weeks.map((w, i) => <Cell key={w.label} fill={i === weeks.length - 1 ? 'var(--accent)' : 'var(--line-strong)'} />)}
                <LabelList dataKey="km" position="top" formatter={(n: unknown) => (Number(n) ? fmtDist(Number(n)) : '')} style={{ fill: 'var(--text-2)', fontSize: 11, fontWeight: 650 }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      {pts.length > 1 && <>
        <div className="section-label">페이스 변화 · 위로 갈수록 빨라요</div>
        <section className="card">
          <div className="chart">
            <ResponsiveContainer width="100%" height={160}>
              <AreaChart data={pts} margin={{ top: 6, right: 10, left: -8, bottom: 0 }}>
                <CartesianGrid stroke="var(--line)" vertical={false} />
                <XAxis dataKey="date" tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis reversed domain={['dataMin - 10', 'dataMax + 10']} tickFormatter={(n) => fmtPace(Number(n))} tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tip} formatter={(n, _k, p) => [`${fmtPace(Number(n))} · ${fmtDist((p.payload as { km: number }).km)}km`, '페이스']} />
                <Area type="monotone" dataKey="pace" stroke="var(--accent)" strokeWidth={2.5} fill="none" dot={{ r: 3, fill: 'var(--accent)' }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
      </>}
      <div className="section-label">최고 기록</div>
      <section className="card">
        <div className="kv"><span className="muted">최장 거리</span><span><b>{fmtDist(best.longest!.km)}km</b><span className="tiny muted"> {md(runTime(best.longest!.date))}</span></span></div>
        {best.paces.map((p) => <div className="kv" key={p.km}><span className="muted">{p.km}km 이상 페이스</span><span><b>{fmtPace(paceOf(p.run))}</b><span className="tiny muted"> {md(runTime(p.run.date))}</span></span></div>)}
        <p className="tiny muted" style={{ marginTop: 6 }}>페이스는 그 거리 이상 뛴 날의 전체 평균이에요.</p>
      </section>
      <div className="section-label">지난 기록</div>
      <div className="list">
        {(more ? list : list.slice(0, 10)).map((r) => (
          <button key={r.id} className="list-item" onClick={() => setEdit(r)}>
            <span className="grow"><span className="list-title" style={{ display: 'block' }}>{fmtDist(r.km)}km</span><span className="list-sub">{r.date.slice(0, 4) !== String(new Date().getFullYear()) && `${r.date.slice(0, 4)}년 `}{fmtDate(runTime(r.date))} · {fmtTime(r.sec)}</span></span>
            <b className="tnum">{fmtPace(paceOf(r))}</b><ChevronRight size={18} className="chev" />
          </button>
        ))}
        {!more && list.length > 10 && <button className="list-item" onClick={() => setMore(true)}><span className="grow center small muted">{list.length - 10}개 더 보기</span></button>}
      </div>
      {edit && <RunSheet init={edit} day={edit.date} onClose={() => setEdit(null)} />}
    </>
  );
}
