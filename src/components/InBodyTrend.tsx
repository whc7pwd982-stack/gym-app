import { useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { INBODY_FIELDS, type InBody, type InBodyKey } from '../lib/inbody';

const KEYS: InBodyKey[] = ['weight', 'muscle', 'fatPct'];
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;

/** 인바디 변화: 처음과 최근 비교 + 그래프. 값이 있는 기록이 2개 이상인 항목만 고를 수 있다 */
export function InBodyTrend({ all }: { all: InBody[] }) {
  const [pick, setPick] = useState<InBodyKey>('muscle');
  const keys = KEYS.filter((k) => all.filter((r) => r[k] != null).length > 1);
  if (!keys.length) return null;
  const k = keys.includes(pick) ? pick : keys[0];
  const f = INBODY_FIELDS.find((x) => x.k === k)!;
  const rows = all.filter((r) => r[k] != null);
  // 해가 다르면 연도까지 적는다
  const years = new Set(rows.map((r) => r.date.slice(0, 4))).size > 1;
  const pts = rows.map((r) => ({ date: years ? `${r.date.slice(2, 4)}.${md(r.date)}` : md(r.date), v: r[k]! }));
  const last = pts[pts.length - 1], d = Math.round((last.v - pts[0].v) * 10) / 10;
  return (
    <section className="card">
      <div className="mini-seg" style={{ marginBottom: 12 }}>
        {keys.map((x) => <button key={x} className={x === k ? 'on' : ''} onClick={() => setPick(x)}>{INBODY_FIELDS.find((y) => y.k === x)!.label}</button>)}
      </div>
      <div className="row" style={{ alignItems: 'baseline', gap: 10 }}>
        <span className="stat-value">{last.v}<small>{f.unit}</small></span>
        <span className="delta" style={{ fontSize: 13 }}>{d === 0 ? '그대로' : `${d > 0 ? '▲' : '▼'} ${Math.abs(d)}${f.unit === '%' ? '%p' : f.unit}`} · {pts[0].date}부터 {pts.length}번</span>
      </div>
      <div className="chart" style={{ marginTop: 10 }}>
        <ResponsiveContainer width="100%" height={150}>
          <AreaChart data={pts} margin={{ top: 6, right: 14, left: -18, bottom: 0 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="date" tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis domain={[(n: number) => Math.floor(n - 0.5), (n: number) => Math.ceil(n + 0.5)]} tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
            <Tooltip contentStyle={{ background: 'var(--surface)', border: 'none', borderRadius: 12, boxShadow: 'var(--shadow-lg)', color: 'var(--text)' }} formatter={(n) => [`${n}${f.unit}`, f.label]} />
            <Area type="monotone" dataKey="v" stroke="var(--accent)" strokeWidth={2.5} fill="none" dot={{ r: 3, fill: 'var(--accent)' }} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
