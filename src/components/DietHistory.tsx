import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Bar, BarChart, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { db } from '../db';
import { dateKey } from '../lib/session';

const DAY = 86400000;

/** 식단 기록 한눈에: 최근 7일 / 30일 날짜별 칼로리·단백질과 목표 비교. 막대를 누르면 그날로 이동 */
export function DietHistory({ target, selected, onPick }: { target: { kcal: number | null; protein: number | null }; selected: string; onPick: (t: number) => void }) {
  const [mode, setMode] = useState<'week' | 'month'>('week');
  const [offset, setOffset] = useState(0);
  const len = mode === 'week' ? 7 : 30;
  const end = useMemo(() => { const d = new Date(); d.setHours(12, 0, 0, 0); return d.getTime() - offset * len * DAY; }, [offset, len]);
  const start = end - (len - 1) * DAY;
  const meals = useLiveQuery(() => db.meals.where('date').between(dateKey(start), dateKey(end), true, true).toArray(), [start, end], []);

  const days = useMemo(() => {
    const by = new Map<string, { kcal: number; protein: number; n: number }>();
    for (const m of meals) {
      const d = by.get(m.date) ?? { kcal: 0, protein: 0, n: 0 };
      for (const it of m.items) { d.kcal += it.kcal || 0; d.protein += it.protein || 0; }
      d.n++; by.set(m.date, d);
    }
    return Array.from({ length: len }, (_, i) => {
      const t = start + i * DAY, key = dateKey(t), v = by.get(key);
      const dt = new Date(t);
      return { t, key, label: mode === 'week' ? ['일', '월', '화', '수', '목', '금', '토'][dt.getDay()] : `${dt.getMonth() + 1}/${dt.getDate()}`, kcal: v ? Math.round(v.kcal) : null, protein: v ? Math.round(v.protein) : null };
    });
  }, [meals, start, len, mode]);

  const logged = days.filter((d) => d.kcal != null);
  const avg = (k: 'kcal' | 'protein') => (logged.length ? Math.round(logged.reduce((a, d) => a + (d[k] ?? 0), 0) / logged.length) : null);
  const kcalOk = (v: number | null) => v != null && target.kcal != null && Math.abs(v - target.kcal) <= target.kcal * 0.1;
  const protOk = (v: number | null) => v != null && target.protein != null && v >= target.protein * 0.95;
  const hit = logged.filter((d) => kcalOk(d.kcal) && protOk(d.protein)).length;
  const range = `${new Date(start).getMonth() + 1}/${new Date(start).getDate()} – ${new Date(end).getMonth() + 1}/${new Date(end).getDate()}`;

  const chart = (k: 'kcal' | 'protein', goal: number | null, ok: (v: number | null) => boolean, unit: string) => (
    <div className="chart">
      <ResponsiveContainer width="100%" height={130}>
        <BarChart data={days} margin={{ top: 8, right: 4, left: -22, bottom: 0 }} onClick={(e) => { const p = e?.activePayload?.[0]?.payload as { t: number } | undefined; if (p) onPick(p.t); }}>
          <XAxis dataKey="label" tick={{ fill: 'var(--muted)', fontSize: 10 }} axisLine={false} tickLine={false} interval={mode === 'week' ? 0 : 4} />
          <YAxis tick={{ fill: 'var(--muted)', fontSize: 10 }} axisLine={false} tickLine={false} allowDecimals={false} domain={[0, (max: number) => { const step = k === 'kcal' ? 500 : 25; return Math.ceil((Math.max(max, goal ?? 0) * 1.08) / step) * step; }]} />
          <Tooltip cursor={{ fill: 'var(--surface-2)' }} contentStyle={{ background: 'var(--surface)', border: 'none', borderRadius: 12, boxShadow: 'var(--shadow-lg)', color: 'var(--text)' }}
            labelStyle={{ color: 'var(--text-2)' }} itemStyle={{ color: 'var(--text)' }}
            labelFormatter={(_, p) => { const t = (p?.[0]?.payload as { t?: number })?.t; return t ? `${new Date(t).getMonth() + 1}월 ${new Date(t).getDate()}일` : ''; }}
            formatter={(v) => [v == null ? '기록 없음' : `${v}${unit}`, k === 'kcal' ? '칼로리' : '단백질']} />
          {goal != null && <ReferenceLine y={goal} stroke="var(--accent)" strokeDasharray="4 3" />}
          <Bar dataKey={k} radius={[5, 5, 0, 0]} maxBarSize={mode === 'week' ? 26 : 9}>
            {days.map((d) => <Cell key={d.key} fill={d.key === selected ? 'var(--accent)' : ok(d[k]) ? 'var(--success)' : 'color-mix(in srgb, var(--text) 22%, var(--surface))'} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );

  return (
    <>
      <div className="section-label">식단 기록 한눈에</div>
      <section className="card">
        <div className="seg" style={{ marginBottom: 10 }}>
          <button className={mode === 'week' ? 'on' : ''} onClick={() => { setMode('week'); setOffset(0); }}>주간</button>
          <button className={mode === 'month' ? 'on' : ''} onClick={() => { setMode('month'); setOffset(0); }}>월간</button>
        </div>
        <div className="row-between" style={{ marginBottom: 8 }}>
          <button className="icon-btn sm" onClick={() => setOffset(offset + 1)} aria-label="이전 기간"><ChevronLeft size={18} /></button>
          <div className="small bold">{offset === 0 ? (mode === 'week' ? '최근 7일' : '최근 30일') : range}<span className="muted" style={{ fontWeight: 500 }}>{offset === 0 ? ` · ${range}` : ''}</span></div>
          <button className="icon-btn sm" disabled={offset === 0} onClick={() => setOffset(offset - 1)} aria-label="다음 기간"><ChevronRight size={18} /></button>
        </div>
        <div className="stats" style={{ marginBottom: 6 }}>
          <div className="stat"><div className="stat-label">평균 칼로리</div><div className="stat-value">{avg('kcal')?.toLocaleString() ?? '–'}<small>kcal</small></div>{target.kcal && <div className="tiny muted">목표 {target.kcal.toLocaleString()}</div>}</div>
          <div className="stat"><div className="stat-label">평균 단백질</div><div className="stat-value">{avg('protein') ?? '–'}<small>g</small></div>{target.protein && <div className="tiny muted">목표 {target.protein}</div>}</div>
          <div className="stat"><div className="stat-label">목표 맞춘 날</div><div className="stat-value">{hit}<small>/{logged.length}일</small></div><div className="tiny muted">기록 {logged.length}/{len}일</div></div>
        </div>
        {logged.length === 0 ? <p className="small muted center" style={{ padding: '18px 0' }}>이 기간에는 식단 기록이 없어요</p> : (
          <>
            <div className="small text-2" style={{ margin: '10px 0 0' }}>칼로리</div>
            {chart('kcal', target.kcal, kcalOk, 'kcal')}
            <div className="small text-2" style={{ marginTop: 6 }}>단백질</div>
            {chart('protein', target.protein, protOk, 'g')}
            <p className="tiny muted" style={{ marginTop: 6 }}>점선 = 목표 · 초록 = 목표 맞춤(칼로리 ±10%, 단백질 95% 이상) · 막대를 누르면 맨 위 기록이 그날로 바뀌어요</p>
          </>
        )}
      </section>
    </>
  );
}
