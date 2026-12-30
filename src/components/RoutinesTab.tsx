import { cardioKind } from '../lib/cardio';
import { CardioCell, CardioHead } from './CardioCells';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ChevronDown, ChevronRight, ChevronUp, Copy, Layers, MessageCircleQuestion, PenLine, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { TEMPLATES } from '../data/templates';
import { db, useSettings } from '../db';
import { analyze } from '../lib/analysis';
import { useExerciseMap, useExercises } from '../lib/exercises';
import { isPairedDumbbell } from '../lib/equipment';
import { fromU, numU, unitFor } from '../lib/units';
import { applyTemplate, draftRoutine, makeItem, move, planOf, uid } from '../lib/routines';
import { nextDrop } from '../lib/drops';
import { setLeaveGuard } from '../lib/leave';
import { cleanGroups, groupItems, supersetInfo, ungroup } from '../lib/superset';
import type { Exercise, PlanSet, Routine, RoutineItem, DropSet } from '../types';
import { AnalysisView } from './AnalysisView';
import { ExerciseFinder } from './ExerciseFinder';
import { ExerciseInfo, ExercisePicker } from './ExercisePicker';
import { Empty, fmtDate, NumCell, Sheet, StretchBadge, toast } from './ui';

export function RoutinesTab({ onLog }: { onLog: (r: Routine) => void }) {
  const routines = useLiveQuery(() => db.routines.orderBy('order').toArray(), [], []);
  const [open, setOpen] = useState<Routine | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const all = useExercises();
  const { goal } = useSettings();

  const reorder = async (from: number, to: number) => {
    const next = move(routines, from, to);
    await db.transaction('rw', db.routines, () => Promise.all(next.map((r, i) => db.routines.update(r.id!, { order: i }))));
  };

  const sessions = useLiveQuery(() => db.sessions.orderBy('startedAt').toArray(), [], []);
  const [reordering, setReordering] = useState(false);
  // 루틴별 마지막 운동 날짜
  const lastDone = useMemo(() => {
    const m = new Map<number, number>();
    for (const x of sessions) if (x.routineId != null && x.endedAt) m.set(x.routineId, Math.max(m.get(x.routineId) ?? 0, x.startedAt));
    return m;
  }, [sessions]);

  if (open) return <RoutineEditor key={open.id ?? 'new'} initial={open} onBack={() => setOpen(null)} onLog={onLog} />;

  return (
    <>
      <div className="top-bar" style={{ alignItems: 'flex-end' }}>
        <div className="large-title">루틴</div>
        <div className="row" style={{ gap: 6 }}>
          {routines.length > 1 && <button className="btn ghost sm" onClick={() => setReordering((v) => !v)}>{reordering ? '완료' : '순서'}</button>}
          <button className="icon-btn square-primary" onClick={async () => setOpen(await draftRoutine())} aria-label="새 루틴"><Plus size={20} /></button>
        </div>
      </div>

      {routines.length === 0 ? (
        <p className="small muted" style={{ margin: '8px 4px 14px' }}>아직 루틴이 없어요. 오른쪽 위 + 로 직접 만들거나, 아래 추천 분할로 시작해 보세요.</p>
      ) : (
        <div className="list mt">
          {routines.map((r, i) => {
            const last = lastDone.get(r.id!);
            return (
              <div key={r.id} className="list-item">
                <button className="grow" style={{ textAlign: 'left' }} onClick={() => setOpen(r)}>
                  <div className="list-title">{r.name} {r.items.some((x) => x.group) && <span className="chip dark">슈퍼세트</span>}</div>
                  <div className="list-sub ellipsis">{r.items.length}종목 · {r.items.reduce((sum, x) => sum + x.sets, 0)}세트{last ? ` · 마지막 ${fmtDate(last, { month: 'long', day: 'numeric' })}` : ''}</div>
                </button>
                {reordering ? (
                  <div className="order">
                    <button className="icon-btn sm" disabled={i === 0} onClick={() => reorder(i, i - 1)} aria-label="위로"><ChevronUp size={17} /></button>
                    <button className="icon-btn sm" disabled={i === routines.length - 1} onClick={() => reorder(i, i + 1)} aria-label="아래로"><ChevronDown size={17} /></button>
                  </div>
                ) : (
                  <button className="btn outline sm" onClick={() => onLog(r)}>기록</button>
                )}
              </div>
            );
          })}
        </div>
      )}

      <button className="link center-link" onClick={() => setShowTemplates(true)}>추천 분할로 시작하기<ChevronRight size={16} /></button>

      {showTemplates && (
        <Sheet title="추천 분할 루틴" onClose={() => setShowTemplates(false)}>
          <p className="muted small" style={{ marginBottom: 12 }}>추가한 뒤 종목·세트·순서는 자유롭게 바꿀 수 있어요.</p>
          {TEMPLATES.map((t) => (
            <div key={t.id} className="card">
              <div className="h3">{t.title}</div>
              <p className="muted small" style={{ margin: '4px 0 10px' }}>{t.desc}</p>
              {t.routines.map((r) => <p key={r.name} className="small text-2" style={{ marginBottom: 4 }}><b>{r.name}</b> · {r.items.map((x) => x[0]).join(', ')}</p>)}
              <button className="btn soft block mt" onClick={async () => { setShowTemplates(false); await applyTemplate(t, all, goal); }}><Plus size={17} />이 분할 추가</button>
            </div>
          ))}
        </Sheet>
      )}
    </>
  );
}

/** 유산소는 기구에 맞는 칸으로 */
function CardioRows({ ex, plan, onChange }: { ex: Exercise; plan: PlanSet[]; onChange: (p: PlanSet[]) => void }) {
  const { fields } = cardioKind(ex);
  return (
    <div style={{ marginTop: 10 }}>
      <div className="plan-grid" style={{ gridTemplateColumns: `30px repeat(${fields.length}, 1fr) 32px` }}>
        <span className="set-h">세트</span>{fields.map((f) => <CardioHead key={f.k} f={f} />)}<span />
        {plan.map((x, i) => [
          <span key={`n${i}`} className="set-no">{i + 1}</span>,
          ...fields.map((f) => <CardioCell key={f.k + i} f={f} x={x} onChange={(p) => onChange(plan.map((y, j) => (j === i ? { ...y, ...p } : y)))} />),
          <button key={`x${i}`} className="icon-btn sm" disabled={plan.length <= 1} onClick={() => onChange(plan.filter((_, j) => j !== i))} aria-label="세트 삭제"><X size={16} /></button>,
        ])}
      </div>
      <button className="btn sm" style={{ marginTop: 8 }} onClick={() => onChange([...plan, { ...plan[plan.length - 1] }])}><Plus size={15} />세트 추가</button>
    </div>
  );
}

/** 루틴에 정해 둘 세트별 무게·반복 */
function PlanRows({ ex, plan, onChange }: { ex: Exercise; plan: PlanSet[]; onChange: (p: PlanSet[]) => void }) {
  const settings = useSettings();
  const u = unitFor(ex, settings);
  const m = ex.metric;
  const hasW = m === 'weight_reps' || m === 'assisted' || m === 'bodyweight' || m === 'carry';
  const unit = m === 'hold' ? '초' : m === 'carry' ? 'm' : '회';
  const wLabel = m === 'assisted' ? `보조${u}` : m === 'bodyweight' ? `+${u}` : isPairedDumbbell(ex) ? `한 손 ${u}` : u;
  const setAt = (i: number, p: Partial<PlanSet>) => onChange(plan.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const valOf = (x: PlanSet) => (m === 'hold' ? x.seconds ?? null : m === 'carry' ? x.distance ?? null : x.reps);
  const patchVal = (v: number | null): Partial<PlanSet> => (m === 'hold' ? { seconds: v } : m === 'carry' ? { distance: v } : { reps: v });
  return (
    <div style={{ marginTop: 10 }}>
      <div className={`plan-grid ${hasW ? '' : 'no-w'}`}>
        <span className="set-h">세트</span>{hasW && <span className="set-h">{wLabel}</span>}<span className="set-h">{unit}</span><span />
        {plan.map((x, i) => [
          <span key={`n${i}`} className="set-no">{i + 1}</span>,
          hasW && <NumCell key={`w${i}`} label="무게" value={x.weight == null ? null : numU(x.weight, u)} placeholder="–" onChange={(v) => setAt(i, { weight: v == null ? null : fromU(v, u) })} />,
          <NumCell key={`r${i}`} label={unit} decimal={false} value={valOf(x)} placeholder="–" onChange={(v) => setAt(i, patchVal(v))} />,
          <button key={`x${i}`} className="icon-btn sm" disabled={plan.length <= 1} onClick={() => onChange(plan.filter((_, j) => j !== i))} aria-label="세트 삭제"><X size={16} /></button>,
        ])}
      </div>
      <button className="btn sm" style={{ marginTop: 8 }} onClick={() => onChange([...plan, { ...(plan[plan.length - 1] ?? { weight: null, reps: null }), drops: undefined }])}><Plus size={15} />세트 추가</button>
      {/* 마지막 세트에 드롭세트 미리 붙이기(무게는 25%씩 내린 값) */}
      {m === 'weight_reps' && (
          <div className="row-between" style={{ marginTop: 10 }}>
            <span className="small muted" style={{ whiteSpace: 'nowrap' }}>마지막 세트 드롭세트</span>
            <div className="mini-seg">
              {[0, 1, 2].map((k) => (
                <button key={k} className={(plan[plan.length - 1]?.drops?.length ?? 0) === k ? 'on' : ''} onClick={() => {
                  const lastI = plan.length - 1, x = plan[lastI];
                  const drops: DropSet[] = [];
                  for (let j = 0; j < k; j++) drops.push(nextDrop(ex, settings, { weight: x.weight, drops }));
                  onChange(plan.map((y, j) => (j === lastI ? { ...y, drops: k ? drops : undefined } : y)));
                }}>{k === 0 ? '없음' : `${k}번`}</button>
              ))}
            </div>
          </div>
      )}
    </div>
  );
}

function NameInput({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  const commit = () => setV(value); // 비워 둔 채 나가면 원래 이름으로
  return (
    <input className="title-input" value={v} onChange={(e) => { setV(e.target.value); const t = e.target.value.trim(); if (t) onSave(t); }} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur(); }}
      aria-label="루틴 이름 (눌러서 바꾸기)" />
  );
}

/** 루틴 편집. 변경은 화면 안에서만 들고 있다가 [저장]을 눌러야 DB에 쓴다 */
function RoutineEditor({ initial, onBack, onLog }: { initial: Routine; onBack: () => void; onLog: (r: Routine) => void }) {
  const all = useExercises();
  const map = useExerciseMap();
  const settings = useSettings();
  const allRoutines = useLiveQuery(() => db.routines.toArray(), [], []);
  const [routine, setRoutine] = useState<Routine>(initial);
  const [dirty, setDirty] = useState(initial.id == null);
  const [picking, setPicking] = useState(false);
  const [finding, setFinding] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [tab, setTab] = useState<'list' | 'analysis'>('list');
  const edit = (patch: Partial<Routine>) => { setRoutine((r) => ({ ...r, ...patch })); setDirty(true); };
  const setItems = (items: RoutineItem[]) => edit({ items: cleanGroups(items) });
  // 슈퍼세트 묶기: 고르는 중이면 선택한 종목 uid 모음
  const [ssPick, setSsPick] = useState<Set<string> | null>(null);
  const ss = supersetInfo(routine.items);
  const doGroup = () => { if (!ssPick || ssPick.size < 2) return; setItems(groupItems(routine.items, ssPick, uid())); setSsPick(null); toast('슈퍼세트로 묶었어요'); };
  const patchItem = (uid: string, p: Partial<RoutineItem>) => setItems(routine.items.map((x) => (x.uid === uid ? { ...x, ...p } : x)));
  const addIds = (ids: string[]) => setItems([...routine.items, ...ids.map((i) => map.get(i)).filter(Boolean).map((e) => makeItem(e!, 4, settings.goal))]);

  // 종목 찾기 대화에서 넣고 빼기. 대화는 화면보다 오래 이어지므로 그 순간의 최신 루틴에 적용한다
  const addFound = (e: Exercise, sets: number) => {
    const it = makeItem(e, sets, settings.goal);
    setRoutine((r) => ({ ...r, items: cleanGroups([...r.items, it]) })); setDirty(true);
    return it.uid;
  };
  const undoFound = (id: string) => { setRoutine((r) => ({ ...r, items: cleanGroups(r.items.filter((x) => x.uid !== id)) })); setDirty(true); };

  const single = useMemo(() => analyze([routine], map, all, true), [routine, map, all]);

  // 저장 안 하고 아래 탭으로 나가면 고친 게 사라지므로 먼저 묻는다 (아무것도 안 넣은 새 루틴은 그냥 나감)
  const unsaved = dirty && (routine.id != null || routine.items.length > 0);
  useEffect(() => {
    if (!unsaved) return;
    setLeaveGuard(() => confirm('저장하지 않은 변경이 있어요. 저장하지 않고 나갈까요?'));
    return () => setLeaveGuard(null);
  }, [unsaved]);

  const saving = useRef<Promise<Routine> | null>(null); // 저장을 연달아 눌러도 한 번만
  const persist = () => (saving.current ??= write().finally(() => { saving.current = null; }));
  const write = async (): Promise<Routine> => {
    const id = await db.routines.put(routine);
    const saved = { ...routine, id };
    setRoutine(saved);
    setDirty(false);
    return saved;
  };
  const save = async () => { await persist(); toast('루틴을 저장했어요'); };
  const back = () => {
    if (dirty && !confirm('저장하지 않은 변경이 있어요. 저장하지 않고 나갈까요?')) return;
    onBack();
  };
  const del = async () => {
    if (routine.id == null) { if (confirm('이 루틴을 저장하지 않고 버릴까요?')) onBack(); return; }
    if (!confirm(`'${routine.name}' 루틴을 삭제할까요? 기록은 남아요.`)) return;
    await db.routines.delete(routine.id);
    onBack();
  };
  const dup = async () => {
    if (dirty && !confirm('저장하지 않은 변경은 빼고, 저장된 루틴을 복제할까요?')) return;
    const base = routine.id != null ? (await db.routines.get(routine.id)) ?? routine : routine;
    await db.routines.add({ ...base, id: undefined, name: base.name + ' 복사', order: allRoutines.length, createdAt: Date.now() });
    toast('복제했어요');
    onBack();
  };
  const logToday = async () => {
    const r = dirty || routine.id == null ? await persist() : routine;
    onLog(r);
  };

  return (
    <>
      <div className="top-bar">
        <button className="icon-btn" onClick={back} aria-label="뒤로" style={{ marginLeft: -8 }}><ChevronRight size={24} style={{ transform: 'rotate(180deg)' }} /></button>
        <div className="top-bar-actions">
          <button className="icon-btn" onClick={dup} aria-label="복제"><Copy size={20} /></button>
          <button className="icon-btn danger" onClick={del} aria-label="루틴 삭제"><Trash2 size={20} /></button>
          <button className="btn primary sm" disabled={!dirty} onClick={save}>저장</button>
        </div>
      </div>
      <div className="row" style={{ gap: 6, marginBottom: 14 }}><NameInput value={routine.name} onSave={(name) => edit({ name })} /><PenLine size={18} className="muted" /></div>
      {dirty && <p className="tiny" style={{ color: 'var(--warning)', margin: '-8px 0 12px' }}>저장하지 않은 변경이 있어요</p>}

      <div className="seg">
        <button className={tab === 'list' ? 'on' : ''} onClick={() => setTab('list')}>종목 {routine.items.length}</button>
        <button className={tab === 'analysis' ? 'on' : ''} onClick={() => setTab('analysis')}>효과 · 추천</button>
      </div>

      {tab === 'list' ? (
        <>
          {routine.items.length > 0 ? (
            <>
            {routine.items.length >= 2 && (
              ssPick ? (
                <div className="ss-bar">
                  <span className="grow small"><b>{ssPick.size}개</b> 골랐어요 · 묶을 종목을 2개 이상 고르세요</span>
                  <button className="btn sm" onClick={() => setSsPick(null)}>취소</button>
                  <button className="btn primary sm" disabled={ssPick.size < 2} onClick={doGroup}>묶기</button>
                </div>
              ) : (
                <button className="btn ghost sm" style={{ marginBottom: 8 }} onClick={() => setSsPick(new Set())}><Layers size={16} />슈퍼세트 묶기</button>
              )
            )}
            <div className="list">
              {routine.items.map((it, i) => {
                const e = map.get(it.exerciseId);
                if (!e) return null;
                const g = ss[i];
                const picked = ssPick?.has(it.uid);
                return (
                  <div key={it.uid} className={`item-wrap ${g ? 'ss' : ''} ${g?.last ? 'ss-last' : ''}`}>
                  {g?.first && (
                    <div className="ss-head">
                      <span>슈퍼세트 {g.letter} · {g.size}종목 번갈아, 한 바퀴 돌고 휴식</span>
                      <button className="ss-undo" onClick={() => setItems(ungroup(routine.items, it.group!))}>풀기</button>
                    </div>
                  )}
                  <div className="item">
                    {ssPick
                      ? <button className={`item-idx pick ${picked ? 'on' : ''}`} aria-label="슈퍼세트로 고르기" onClick={() => { const n = new Set(ssPick); if (picked) n.delete(it.uid); else n.add(it.uid); setSsPick(n); }}>{picked ? <Check size={16} /> : ''}</button>
                      : <span className={`item-idx ${g ? 'ss' : ''}`}>{g ? g.label : i + 1}</span>}
                    <div className="grow">
                      <div className="row-between" style={{ alignItems: 'flex-start' }}>
                        <button className="list-title" style={{ textAlign: 'left' }} onClick={() => setInfo(e.id)}>{e.name} <StretchBadge e={e} /></button>
                        <div className="row" style={{ gap: 0, marginTop: -6, marginRight: -6 }}>
                          <button className="icon-btn sm" disabled={i === 0} onClick={() => setItems(move(routine.items, i, i - 1))} aria-label="위로"><ChevronUp size={17} /></button>
                          <button className="icon-btn sm" disabled={i === routine.items.length - 1} onClick={() => setItems(move(routine.items, i, i + 1))} aria-label="아래로"><ChevronDown size={17} /></button>
                          <button className="icon-btn sm" onClick={() => setItems(routine.items.filter((x) => x.uid !== it.uid))} aria-label="삭제"><X size={17} /></button>
                        </div>
                      </div>
                      {e.metric === 'cardio' ? <CardioRows ex={e} plan={planOf(it)} onChange={(plan) => patchItem(it.uid, { plan, sets: plan.length })} /> : <PlanRows ex={e} plan={planOf(it)} onChange={(plan) => patchItem(it.uid, { plan, sets: plan.length })} />}
                    </div>
                  </div>
                  </div>
                );
              })}
            </div>
            </>
          ) : <div className="card"><Empty title="종목을 추가해 보세요" sub="검색하거나 즐겨찾기에서 골라 담을 수 있어요" /></div>}
          <button className="btn soft block lg" onClick={() => setPicking(true)}><Plus size={20} />종목 추가</button>
          <button className="link center-link" onClick={() => setFinding(true)}><MessageCircleQuestion size={16} />이름을 모르겠어요</button>
          {routine.items.length > 0 && <button className="btn primary block lg mt" onClick={logToday}>{dirty ? '저장하고 오늘 이 루틴으로 기록하기' : '오늘 이 루틴으로 기록하기'}</button>}
        </>
      ) : (
        <AnalysisView a={single} single map={map} onAdd={(eid) => addIds([eid])} />
      )}

      {finding && <ExerciseFinder where="루틴" inRoutine={routine.items.map((x) => map.get(x.exerciseId)?.name ?? '').filter(Boolean)} onAdd={addFound} onUndo={undoFound} onClose={() => setFinding(false)} />}
      {picking && <ExercisePicker onClose={() => setPicking(false)} onFind={() => { setPicking(false); setFinding(true); }} onDone={(ids) => { addIds(ids); setPicking(false); }} />}
      {info && map.get(info) && <ExerciseInfo e={map.get(info)!} onClose={() => setInfo(null)} />}
    </>
  );
}
