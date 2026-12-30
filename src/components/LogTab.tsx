import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarDays, ChevronLeft, ChevronRight, Footprints, Plus, Trash2, Trophy } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { db, saveBodyweight, useLatestBodyweight, useSettings } from '../db';
import { fmtU, fmtW, numU, unitFor } from '../lib/units';
import { filledDrops, setText } from '../lib/drops';
import { workingSets } from '../lib/progression';
import { useDailyTargets } from '../lib/targets';
import { useExerciseMap } from '../lib/exercises';
import { inRange, weekStart } from '../lib/feedback';
import { recordsOf, type RecordLine } from '../lib/records';
import { fmtDist, fmtPace, fmtTime, paceOf, runRecords, runText, sumRuns, useRuns, type Run } from '../lib/runs';
import { dateKey, dayStartOf, draftLog, sessionStats } from '../lib/session';
import { dropDraft, readDrafts, todayDraft, type LogDraft } from '../lib/logDraft';
import { useSelectedDay } from '../lib/today';
import type { Session } from '../types';
import { LogEditor } from './LogEditor';
import { RunSheet } from './RunSheet';
import { fmtDate, Sheet, toast } from './ui';

const DAY = 86400000;
const DOW = ['월', '화', '수', '목', '금', '토', '일'];

export function LogTab({ openDraft, onOpened, goAnalysis, goDiet }: { openDraft: Session | null; onOpened: () => void; goAnalysis: (v?: 'week' | 'next') => void; goDiet: (day: number) => void }) {
  const map = useExerciseMap();
  const sessions = useLiveQuery(() => db.sessions.orderBy('startedAt').toArray(), [], []);
  const routines = useLiveQuery(() => db.routines.orderBy('order').toArray(), [], []);
  const [sel, setSel, today] = useSelectedDay();
  const [monthView, setMonthView] = useState(false);
  const [editing, setEditing] = useState<Session | null>(null);
  const [draft, setDraft] = useState<LogDraft | null>(null); // 이어 쓰는 중인 기록
  const [drafts, setDrafts] = useState(readDrafts);
  const [choosing, setChoosing] = useState(false);
  const [records, setRecords] = useState<{ list: RecordLine[]; note: string } | null>(null);

  const runs = useRuns();
  const [runEdit, setRunEdit] = useState<Run | 'new' | null>(null);

  const turn = useRef(0); // 이어 쓰기를 여는 사이 다른 걸 열거나 버리면, 늦게 끝난 쪽이 덮어쓰지 않게
  useEffect(() => { turn.current++; }, [sel, choosing, runEdit]);
  const open = (s: Session) => { turn.current++; setDraft(null); setEditing(s); };
  useEffect(() => { if (openDraft) { turn.current++; setDraft(null); setEditing(openDraft); onOpened(); } }, [openDraft, onOpened]);

  /** 저장 못 한 기록 이어 쓰기 */
  const resume = async (d: LogDraft): Promise<boolean> => {
    const t = ++turn.current;
    const saved = await db.sessions.toArray();
    if (t !== turn.current || !readDrafts().some((x) => x.key === d.key && x.at === d.at)) return false;
    const uids = new Set(d.s.entries.map((e) => e.uid));
    // 저장 직후에 꺼져서 초안만 남은 경우: 이미 저장된 기록이므로 지운다
    if (d.s.id == null && saved.some((x) => x.entries.some((e) => uids.has(e.uid)))) { dropDraft(d.key); setDrafts(readDrafts()); return false; }
    const orig = d.s.id != null ? saved.find((x) => x.id === d.s.id) : undefined;
    const s = d.s.id != null && !orig ? { ...d.s, id: undefined } : d.s; // 원래 기록이 지워졌으면 새 기록으로
    setSel(dayStartOf(d.s.startedAt));
    setDraft({ ...d, s });
    setEditing(orig ?? s);
    return true;
  };
  /** 저장된 기록 열기. 고치다 만 게 남아 있으면 그걸 이어서 연다 */
  const openSaved = (x: Session) => {
    const d = readDrafts().find((y) => y.key === `id${x.id}`);
    if (!d) { open(x); return; }
    void resume(d).then((ok) => { if (ok) toast('고치던 기록을 이어서 열었어요', 2500); });
  };
  // 오늘 적던 기록이면 앱을 켰을 때 바로 이어서 연다
  useEffect(() => {
    const d = openDraft ? null : todayDraft();
    if (d) void resume(d).then((ok) => { if (ok) toast('적던 기록을 이어서 열었어요', 2500); });
    return () => { turn.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const byDay = useMemo(() => {
    const m = new Map<string, typeof sessions>();
    for (const s of sessions) if (s.endedAt) { const k = dateKey(s.startedAt); m.set(k, [...(m.get(k) ?? []), s]); }
    return m;
  }, [sessions]);
  const daySessions = byDay.get(dateKey(sel)) ?? [];
  const runDays = useMemo(() => new Set(runs.map((r) => r.date)), [runs]);
  const dayRuns = runs.filter((r) => r.date === dateKey(sel));
  const runSum = sumRuns(dayRuns);
  const active = (t: number) => byDay.has(dateKey(t)) || runDays.has(dateKey(t));

  const ws = weekStart();
  const thisWeek = inRange(sessions, ws, ws + 7 * DAY);
  const settings = useSettings();

  const weekSets = thisWeek.reduce((a, x) => a + sessionStats(x, map, settings.smithBarKg).sets, 0);

  const start = (routineId: number | null) => {
    const r = routineId == null ? null : routines.find((x) => x.id === routineId) ?? null;
    setChoosing(false);
    open(draftLog(sel, r));
  };

  // 그날 요약: 세트·볼륨 + 먹은 칼로리
  const dayStats = useMemo(() => {
    let sets = 0, volume = 0;
    for (const x of daySessions) { const st = sessionStats(x, map, settings.smithBarKg); sets += st.sets; volume += st.volume; }
    return { sets, volume };
  }, [daySessions, map, settings.smithBarKg]);
  // 그날 세운 신기록 (그 전까지의 기록과 비교) → 종목 이름 옆 트로피
  const dayRecords = useMemo(() => new Set(daySessions.flatMap((x) =>
    recordsOf(x, sessions.filter((o) => o.startedAt < x.startedAt || (o.startedAt === x.startedAt && (o.id ?? 0) < (x.id ?? 0))), map, (e) => unitFor(e, settings)).map((r) => `${x.id}:${r.exerciseId}`))),
  [daySessions, sessions, map, settings]);
  const volU = numU(dayStats.volume, settings.unit);
  const dayMeals = useLiveQuery(() => db.meals.where('date').equals(dateKey(sel)).toArray(), [sel], []);
  const kcal = Math.round(dayMeals.reduce((a2, m) => a2 + m.items.reduce((b2, it) => b2 + (it.kcal || 0), 0), 0));
  const target = useDailyTargets();

  return (
    <>
      <div className="top-bar" style={{ alignItems: 'flex-end' }}>
        <div>
          <div className="small muted">{sel === today ? fmtDate(today, { month: 'long', day: 'numeric', weekday: 'long' }) : `${sel === today - DAY ? '어제 · ' : ''}${fmtDate(sel, { weekday: 'long' })}`}</div>
          <div className="large-title" style={{ marginTop: 0 }}>{sel === today ? '오늘' : fmtDate(sel, { month: 'long', day: 'numeric' })}</div>
        </div>
        <button className={`icon-btn ${monthView ? 'accent' : ''}`} onClick={() => setMonthView((v) => !v)} aria-label={monthView ? '주간 보기' : '월간 달력'}>
          <CalendarDays size={22} />
        </button>
      </div>

      <div className="day-nav">
        {monthView ? <MonthCalendar sel={sel} setSel={setSel} has={active} /> : <WeekStrip sel={sel} setSel={setSel} has={active} />}
      </div>

      {/* 그날 요약: 운동 + 먹은 칼로리 */}
      {!daySessions.length && dayRuns.length ? (
        <div className="hero">
          <div className="hero-label">러닝{dayRuns.length > 1 ? ` ${dayRuns.length}번` : ''}</div>
          <div className="hero-stats">
            <div><div className="hero-big">{fmtDist(runSum.km)}<small>km</small></div><div className="hero-label">거리</div></div>
            <div><div className="hero-big">{fmtTime(runSum.sec)}</div><div className="hero-label">시간</div></div>
            <div><div className="hero-big">{fmtPace(runSum.pace!)}</div><div className="hero-label">페이스</div></div>
          </div>
          <button className="hero-row" onClick={() => goDiet(sel)}><span>먹은 칼로리 <b>{kcal.toLocaleString()}kcal</b>{target.kcal ? ` / ${target.kcal.toLocaleString()}` : ''}</span></button>
        </div>
      ) : <div className="hero">
        <div className="hero-label">{daySessions.length ? [...new Set(daySessions.map((x) => x.routineName))].join(' · ') : '운동 기록 없음'}</div>
        <div className="hero-stats">
          <div><div className="hero-big">{dayStats.sets}</div><div className="hero-label">세트</div></div>
          <div><div className="hero-big">{volU >= 1000 ? (volU / 1000).toFixed(1) : Math.round(volU)}<small>{volU >= 1000 ? (settings.unit === 'kg' ? 't' : 'k lb') : settings.unit}</small></div><div className="hero-label">볼륨</div></div>
          <button style={{ textAlign: 'left' }} onClick={() => goDiet(sel)}><div className="hero-big">{kcal.toLocaleString()}<small>kcal</small></div><div className="hero-label">먹은 칼로리{target.kcal ? ` / ${target.kcal.toLocaleString()}` : ''}</div></button>
        </div>
        {dayRuns.length > 0 && <div className="hero-row"><span>러닝 <b>{fmtDist(runSum.km)}km</b></span><span>시간 <b>{fmtTime(runSum.sec)}</b></span><span>페이스 <b>{fmtPace(runSum.pace!)}</b></span></div>}
      </div>}

      {daySessions.map((x) => (
        <div key={x.id} className="list">
          {(daySessions.length > 1 || !x.entries.some((e) => workingSets(e).length)) && <button className="list-item" onClick={() => openSaved(x)}><span className="grow list-title">{x.routineName}</span><ChevronRight size={18} className="chev" /></button>}
          {x.entries.filter((e) => workingSets(e).length).map((e) => {
            const ex = map.get(e.exerciseId);
            const u = unitFor(ex, settings);
            const ws2 = workingSets(e);
            const sameW = ws2.every((y) => y.weight === ws2[0].weight);
            const timed = ex?.metric === 'hold' || ex?.metric === 'cardio' || ex?.metric === 'carry';
            const summary = timed ? ws2.map((y) => setText(ex, y, u, fmtW)).join(ex?.metric === 'cardio' ? ' / ' : ' · ')
              : sameW && ws2[0].weight ? `${fmtU(ws2[0].weight, u)}${u} × ${ws2.map((y) => y.reps ?? '').join(' · ')}`
              : ws2.map((y) => (y.weight ? `${fmtU(y.weight, u)}×${y.reps ?? ''}` : `${y.reps ?? ''}`)).join(' · ');
            // 드롭세트는 목록에선 개수만(자세한 무게·횟수는 종목 상세에서)
            const nDrops = ws2.reduce((a, y) => a + filledDrops(y).length, 0);
            const summaryFull = nDrops ? `${summary} + 드롭 ${nDrops}` : summary;
            // 유산소는 글이 길어서 이름 아래 줄에 적는다
            const below = ex?.metric === 'cardio';
            return (
              <button key={e.uid} className="list-item" style={below ? { flexWrap: 'wrap', rowGap: 2 } : undefined} onClick={() => openSaved(x)}>
                <span className="grow list-title newrec-name" style={below ? { flexBasis: '100%' } : undefined}><span className="ellipsis">{ex?.name ?? e.exerciseId}</span>{dayRecords.has(`${x.id}:${e.exerciseId}`) && <Trophy size={15} className="newrec-cup" aria-label="신기록" />}</span>
                <span className="small muted tnum">{summaryFull}</span>
              </button>
            );
          })}
        </div>
      ))}
      {dayRuns.length > 0 && (
        <div className="list">
          {dayRuns.map((r) => (
            <button key={r.id} className="list-item" onClick={() => setRunEdit(r)}>
              <span className="grow list-title newrec-name"><Footprints size={16} />러닝{runRecords(r, runs).length > 0 && <Trophy size={15} className="newrec-cup" aria-label="신기록" />}</span>
              <span className="small muted tnum">{runText(r)} · {fmtPace(paceOf(r))}</span>
            </button>
          ))}
        </div>
      )}
      {!editing && drafts.map((d) => (
        <div key={d.key} className="list draft-row">
          <button className="list-item" onClick={() => void resume(d)}>
            <span className="grow" style={{ minWidth: 0 }}><span className="list-title ellipsis" style={{ display: 'block' }}>저장 안 한 기록 이어쓰기</span><span className="list-sub">{fmtDate(d.s.startedAt)} · {d.s.routineName}</span></span>
            <ChevronRight size={18} className="chev" />
          </button>
          <button className="icon-btn" aria-label="저장 안 한 기록 버리기" onClick={() => { if (confirm('저장 안 한 이 기록을 버릴까요?')) { turn.current++; dropDraft(d.key); setDrafts(readDrafts()); } }}><Trash2 size={18} /></button>
        </div>
      ))}
      <div className="log-add">
        <button className={`btn lg ${daySessions.length || dayRuns.length ? 'soft' : 'primary'}`} disabled={sel > today} onClick={() => setChoosing(true)}><Plus size={20} />{daySessions.length ? '기록 추가' : '운동 기록'}</button>
        <button className="btn soft lg" disabled={sel > today} onClick={() => setRunEdit('new')}><Footprints size={19} />러닝 추가</button>
      </div>

      <div className="list mt">
        <BodyweightRow day={sel} />
        <button className="list-item" onClick={() => goAnalysis('week')}>
          <span className="grow list-title">이번 주 운동 분석</span>
          <span className="small muted tnum">{weekSets ? `${weekSets}세트` : ''}</span><ChevronRight size={18} className="chev" />
        </button>
      </div>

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
      {editing && <LogEditor key={draft?.key ?? editing.id ?? 'new'} initial={editing} draft={draft} onClose={() => { setEditing(null); setDraft(null); setDrafts(readDrafts()); }} onRecords={(list, note) => setRecords({ list, note })} />}
      {runEdit && <RunSheet init={runEdit === 'new' ? null : runEdit} day={dateKey(sel)} onClose={() => setRunEdit(null)} onRecords={(list, note) => setRecords({ list, note })} />}
      {records && (
        <Sheet title="" onClose={() => setRecords(null)} footer={<button className="btn primary block" onClick={() => setRecords(null)}>확인</button>}>
          <div className="newrec-head"><span className="newrec-badge"><Trophy size={30} /></span><div className="h2">신기록 {records.list.length}개!</div><div className="small muted">{records.note}</div></div>
          <div className="list">
            {records.list.map((r) => (
              <div key={r.exerciseId} className="list-item">
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="list-title ellipsis">{r.name}</div>
                  <div className="list-sub">{r.now}</div>
                  <div className="tiny muted">{r.prev} · {fmtDate(r.prevAt, { month: 'numeric', day: 'numeric' })}</div>
                </div>
                <b className="newrec-gain tnum">{r.gain}</b>
              </div>
            ))}
          </div>
        </Sheet>
      )}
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
          {(hint || !row || (saved && !dirty)) && <div className="list-sub">{saved && !dirty ? <span className="success">✓ 저장됨</span> : hint ?? '기록하면 칼로리·증량 속도에 반영돼요'}</div>}
        </div>
        <input className="cell" style={{ width: 80 }} inputMode="decimal" placeholder={latest ? String(latest.kg) : 'kg'} value={v}
          onChange={(e) => { setV(e.target.value); setSaved(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); save(); } }}
          aria-label={label + ' kg'} />
        {dirty && <button className="btn primary sm" disabled={!valid} onClick={save}>저장</button>}
    </div>
  );
}
