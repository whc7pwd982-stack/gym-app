import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { db, saveBodyweight, useLatestBodyweight, useSettings } from '../db';
import { fmtU, numU, unitFor } from '../lib/units';
import { workingSets } from '../lib/progression';
import { bestBefore, e1rmOf } from '../lib/strength';
import { useDailyTargets } from '../lib/targets';
import { useExerciseMap } from '../lib/exercises';
import { inRange, muscleSets, weekStart } from '../lib/feedback';
import { dateKey, dayStartOf, draftLog, sessionStats } from '../lib/session';
import type { Session } from '../types';
import { VolumeBars } from './AnalysisView';
import { LogEditor } from './LogEditor';
import { fmtDate, Sheet, toast } from './ui';

const DAY = 86400000;
const DOW = ['월', '화', '수', '목', '금', '토', '일'];

export function LogTab({ openDraft, onOpened, goAnalysis, goDiet }: { openDraft: Session | null; onOpened: () => void; goAnalysis: (v?: 'week' | 'next') => void; goDiet: () => void }) {
  const map = useExerciseMap();
  const sessions = useLiveQuery(() => db.sessions.orderBy('startedAt').toArray(), [], []);
  const routines = useLiveQuery(() => db.routines.orderBy('order').toArray(), [], []);
  const today = dayStartOf(Date.now());
  const [sel, setSel] = useState(today);
  const [monthView, setMonthView] = useState(false);
  const [editing, setEditing] = useState<Session | null>(null);
  const [choosing, setChoosing] = useState(false);

  useEffect(() => { if (openDraft) { setEditing(openDraft); onOpened(); } }, [openDraft, onOpened]);

  const byDay = useMemo(() => {
    const m = new Map<string, typeof sessions>();
    for (const s of sessions) if (s.endedAt) { const k = dateKey(s.startedAt); m.set(k, [...(m.get(k) ?? []), s]); }
    return m;
  }, [sessions]);
  const daySessions = byDay.get(dateKey(sel)) ?? [];

  const ws = weekStart();
  const thisWeek = inRange(sessions, ws, ws + 7 * DAY);
  const weekly = useMemo(() => muscleSets(thisWeek, map), [thisWeek, map]);
  // 지난주 같은 요일·시점까지와 비교
  const lastWeek = useMemo(() => muscleSets(inRange(sessions, ws - 7 * DAY, Date.now() - 7 * DAY), map), [sessions, ws, map]);
  const settings = useSettings();

  const start = (routineId: number | null) => {
    const r = routineId == null ? null : routines.find((x) => x.id === routineId) ?? null;
    setChoosing(false);
    setEditing(draftLog(sel, r));
  };

  // 그날 한 운동 요약: 세트·볼륨·PR 수
  const dayStats = useMemo(() => {
    let sets = 0, volume = 0, prs = 0;
    for (const s of daySessions) {
      const st = sessionStats(s, map, settings.smithBarKg);
      sets += st.sets; volume += st.volume;
      for (const en of s.entries) {
        const best = Math.max(0, ...workingSets(en).map((x) => e1rmOf(x) ?? 0));
        const before = bestBefore(sessions, en.exerciseId, s.startedAt, s.id);
        if (best > 0 && before > 0 && best > before) prs++;
      }
    }
    return { sets, volume, prs };
  }, [daySessions, map, settings.smithBarKg, sessions]);
  const volU = numU(dayStats.volume, settings.unit);

  return (
    <>
      <div className="top-bar" style={{ alignItems: 'flex-end' }}>
        <div>
          <div className="small muted">{fmtDate(today, { month: 'long', day: 'numeric', weekday: 'long' })}</div>
          <div className="large-title" style={{ marginTop: 0 }}>{sel === today ? '오늘' : fmtDate(sel, { month: 'long', day: 'numeric' })}</div>
        </div>
        <button className={`icon-btn ${monthView ? 'accent' : ''}`} onClick={() => setMonthView((v) => !v)} aria-label={monthView ? '주간 보기' : '월간 달력'}>
          <CalendarDays size={22} />
        </button>
      </div>

      <div className="day-nav">
        {monthView ? <MonthCalendar sel={sel} setSel={setSel} has={(t) => byDay.has(dateKey(t))} /> : <WeekStrip sel={sel} setSel={setSel} has={(t) => byDay.has(dateKey(t))} />}
      </div>

      {daySessions.length > 0 ? (
        <>
          {/* 그날 요약 */}
          <div className="hero">
            <div className="hero-label">{daySessions.map((x) => x.routineName).join(' · ')}</div>
            <div className="hero-stats">
              <div><div className="hero-big">{dayStats.sets}</div><div className="hero-label">세트</div></div>
              <div><div className="hero-big">{volU >= 1000 ? (volU / 1000).toFixed(1) : Math.round(volU)}<small>{volU >= 1000 ? (settings.unit === 'kg' ? 't' : 'k lb') : settings.unit}</small></div><div className="hero-label">볼륨</div></div>
              <div><div className="hero-big">{dayStats.prs}</div><div className="hero-label">PR</div></div>
            </div>
          </div>
          {/* 종목 목록 (누르면 그 기록 열기) */}
          {daySessions.map((s) => (
            <div key={s.id} className="list">
              {daySessions.length > 1 && <button className="list-item" onClick={() => setEditing(s)}><span className="grow list-title">{s.routineName}</span><ChevronRight size={18} className="chev" /></button>}
              {s.entries.filter((e) => workingSets(e).length).map((e) => {
                const ex = map.get(e.exerciseId);
                const u = unitFor(ex, settings);
                const ws2 = workingSets(e);
                const best = Math.max(0, ...ws2.map((x) => e1rmOf(x) ?? 0));
                const before = bestBefore(sessions, e.exerciseId, s.startedAt, s.id);
                const sameW = ws2.every((x) => x.weight === ws2[0].weight);
                const summary = ex?.metric === 'hold' ? ws2.map((x) => `${x.seconds ?? 0}초`).join(' · ')
                  : sameW && ws2[0].weight ? `${fmtU(ws2[0].weight, u)} × ${ws2.map((x) => x.reps ?? '').join(' · ')}`
                  : ws2.map((x) => (x.weight ? `${fmtU(x.weight, u)}×${x.reps ?? ''}` : `${x.reps ?? ''}`)).join(' · ');
                return (
                  <button key={e.uid} className="list-item" onClick={() => setEditing(s)}>
                    <div className="grow">
                      <div className="list-title">{ex?.name ?? e.exerciseId} {best > before && before > 0 && <span className="pr-badge">PR</span>}</div>
                      <div className="list-sub ellipsis">{summary}</div>
                    </div>
                    <span className="small muted tnum">{best > 0 ? `1RM ${Math.round(numU(best, u))}` : ''}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </>
      ) : (
        <p className="small muted" style={{ margin: '8px 4px 12px' }}>{sel === today ? '아직 오늘 기록이 없어요. 저장해 둔 루틴을 고르면 종목이 미리 채워져요.' : '이 날은 기록이 없어요.'}</p>
      )}
      <button className="btn primary block lg" disabled={sel > today} onClick={() => setChoosing(true)}><Plus size={20} />{daySessions.length ? '기록 추가' : '운동 기록하기'}</button>

      {/* 체중 · 식단 */}
      <div className="list mt">
        <BodyweightRow day={sel} />
        <DietRow day={sel} onOpen={goDiet} />
      </div>

      {thisWeek.length > 0 && (
        <>
          <div className="section-label row-between"><span>이번 주 근육별 세트</span><button className="link" onClick={() => goAnalysis('week')}>분석<ChevronRight size={16} /></button></div>
          <section className="card"><VolumeBars weekly={weekly} prev={lastWeek} prevLabel="지난주 같은 시점" /></section>
        </>
      )}
      {sessions.length > 0 && (
        <div className="list">
          <button className="list-item" onClick={() => goAnalysis('next')}>
            <div className="grow"><div className="list-title">다음 목표</div><div className="list-sub">루틴별 · 종목별로 다음에 들 무게와 횟수</div></div>
            <ChevronRight size={18} className="chev" />
          </button>
        </div>
      )}

      {choosing && (
        <Sheet title={`${fmtDate(sel)} 기록`} onClose={() => setChoosing(false)}>
          <p className="muted small" style={{ marginBottom: 12 }}>어떤 루틴을 했나요? 하지 않은 종목은 나중에 빼면 돼요.</p>
          <div className="list">
            {routines.map((r) => (
              <button key={r.id} className="list-item" onClick={() => start(r.id!)}>
                <div className="grow"><div className="list-title">{r.name}</div><div className="list-sub ellipsis">{r.items.map((it) => map.get(it.exerciseId)?.name).join(' · ') || '종목 없음'}</div></div>
                <ChevronRight size={18} className="chev" />
              </button>
            ))}
            <button className="list-item" onClick={() => start(null)}>
              <div className="grow"><div className="list-title">빈 기록</div><div className="list-sub">종목을 직접 골라서 기록해요</div></div>
              <ChevronRight size={18} className="chev" />
            </button>
          </div>
          {routines.length === 0 && <p className="tiny muted center">루틴 탭에서 나만의 루틴을 만들어 두면 다음부터 한 번에 불러올 수 있어요.</p>}
        </Sheet>
      )}
      {editing && <LogEditor key={editing.id ?? 'new'} initial={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function WeekStrip({ sel, setSel, has }: { sel: number; setSel: (t: number) => void; has: (t: number) => boolean }) {
  const today = dayStartOf(Date.now());
  const start = weekStart(sel);
  const days = Array.from({ length: 7 }, (_, i) => dayStartOf(start + i * DAY + 3600000));
  return (
    <div className="row" style={{ gap: 2 }}>
      <button className="icon-btn sm" onClick={() => setSel(dayStartOf(sel - 7 * DAY))} aria-label="이전 주"><ChevronLeft size={18} /></button>
      <div className="week-strip grow">
        {days.map((t, i) => (
          <button key={t} className={`day ${t === today ? 'today' : ''} ${t === sel ? 'sel' : ''} ${has(t) ? 'has' : ''} ${t > today ? 'future' : ''}`} onClick={() => setSel(t)} disabled={t > today}>
            <span className="day-dow">{DOW[i]}</span><span className="day-num">{new Date(t).getDate()}</span><span className="day-dot" />
          </button>
        ))}
      </div>
      <button className="icon-btn sm" disabled={start + 7 * DAY > today} onClick={() => setSel(Math.min(today, dayStartOf(sel + 7 * DAY)))} aria-label="다음 주"><ChevronRight size={18} /></button>
    </div>
  );
}

function MonthCalendar({ sel, setSel, has }: { sel: number; setSel: (t: number) => void; has: (t: number) => boolean }) {
  const today = dayStartOf(Date.now());
  const [month, setMonth] = useState(() => { const d = new Date(sel); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); });
  const first = new Date(month);
  const offset = (first.getDay() + 6) % 7;
  const total = Math.ceil((offset + new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()) / 7) * 7;
  const cells = Array.from({ length: total }, (_, i) => new Date(first.getFullYear(), first.getMonth(), 1 - offset + i).getTime());
  const count = cells.filter((t) => new Date(t).getMonth() === first.getMonth() && has(t)).length;
  const shift = (n: number) => setMonth(new Date(first.getFullYear(), first.getMonth() + n, 1).getTime());
  return (
    <>
      <div className="row-between" style={{ marginBottom: 8 }}>
        <button className="icon-btn sm" onClick={() => shift(-1)} aria-label="이전 달"><ChevronLeft size={18} /></button>
        <span className="h3">{first.getFullYear()}년 {first.getMonth() + 1}월 <span className="muted small">· {count}일 운동</span></span>
        <button className="icon-btn sm" onClick={() => shift(1)} disabled={new Date(first.getFullYear(), first.getMonth() + 1, 1).getTime() > today} aria-label="다음 달"><ChevronRight size={18} /></button>
      </div>
      <div className="cal">
        {DOW.map((d) => <span key={d} className="day-dow center">{d}</span>)}
        {cells.map((t) => {
          const d = new Date(t);
          return (
            <button key={t} className={`day ${d.getMonth() !== first.getMonth() ? 'other' : ''} ${t === today ? 'today' : ''} ${t === sel ? 'sel' : ''} ${has(t) ? 'has' : ''} ${t > today ? 'future' : ''}`} disabled={t > today} onClick={() => setSel(t)}>
              <span className="day-num">{d.getDate()}</span><span className="day-dot" />
            </button>
          );
        })}
      </div>
    </>
  );
}

function BodyweightRow({ day }: { day: number }) {
  const key = dateKey(day);
  const isToday = key === dateKey(Date.now());
  const row = useLiveQuery(() => db.bodyweights.get(key), [key]);
  const latest = useLatestBodyweight(key);
  const [v, setV] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => { setV(row ? String(row.kg) : ''); setSaved(false); }, [row, key]);
  const stored = row ? String(row.kg) : '';
  const dirty = v.trim() !== stored;
  const n = Number(v.replace(',', '.'));
  const valid = v.trim() === '' || (n >= 20 && n <= 300);
  const save = async () => {
    if (!dirty || !valid) return;
    await saveBodyweight(key, v.trim() === '' ? null : n);
    setSaved(true);
    toast(v.trim() === '' ? '체중 기록을 지웠어요' : '체중을 저장했어요');
  };
  const label = isToday ? '오늘 체중' : `${new Date(day).getMonth() + 1}월 ${new Date(day).getDate()}일 체중`;
  const hint = !row && latest ? `최근 ${latest.kg}kg (${Number(latest.date.slice(5, 7))}/${Number(latest.date.slice(8, 10))})` : null;
  return (
    <div className="list-item">
        <div className="grow">
          <div className="list-title">{label}</div>
          <div className="list-sub">{saved && !dirty ? <span className="success">✓ 저장됨</span> : row && !dirty ? '저장된 기록이에요' : hint ?? '기록하면 칼로리·증량 속도·프로필에 반영돼요'}</div>
        </div>
        <input className="cell" style={{ width: 80 }} inputMode="decimal" placeholder={latest ? String(latest.kg) : 'kg'} value={v}
          onChange={(e) => { setV(e.target.value); setSaved(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); save(); } }}
          aria-label={label + ' kg'} />
        {dirty && <button className="btn primary sm" disabled={!valid} onClick={save}>저장</button>}
    </div>
  );
}

/** 그날 식단 한 줄: 먹은 칼로리 / 목표 + 막대. 누르면 식단 탭 */
function DietRow({ day, onOpen }: { day: number; onOpen: () => void }) {
  const key = dateKey(day);
  const meals = useLiveQuery(() => db.meals.where('date').equals(key).toArray(), [key], []);
  const target = useDailyTargets();
  const kcal = Math.round(meals.reduce((a, m) => a + m.items.reduce((b, it) => b + (it.kcal || 0), 0), 0));
  const protein = Math.round(meals.reduce((a, m) => a + m.items.reduce((b, it) => b + (it.protein || 0), 0), 0));
  return (
    <button className="list-item" onClick={onOpen}>
      <div className="grow">
        <div className="row-between"><span className="list-title">식단</span><span className="small tnum"><b>{kcal.toLocaleString()}</b>{target.kcal ? <span className="muted"> / {target.kcal.toLocaleString()}kcal</span> : 'kcal'}</span></div>
        {target.kcal ? <div className="thin-bar"><span style={{ width: `${Math.min(100, (kcal / target.kcal) * 100)}%` }} /></div> : null}
        <div className="list-sub">{meals.length ? `${meals.length}끼 · 단백질 ${protein}g${target.protein ? ` / ${target.protein}g` : ''}` : '아직 기록이 없어요'}</div>
      </div>
      <ChevronRight size={18} className="chev" />
    </button>
  );
}
