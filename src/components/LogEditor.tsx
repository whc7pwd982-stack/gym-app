import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ChevronDown, ChevronUp, Copy, Layers, MessageCircleQuestion, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { db, patchSettings, useSettings } from '../db';
import { useExerciseMap } from '../lib/exercises';
import { isStalled, lastEntryFor, suggestNext, workingSets, type Suggestion } from '../lib/progression';
import { BAR_OPTIONS, BAR_OPTIONS_LB, barLabel, barPrefFor, isPairedDumbbell, isSmith, platesPerSide, realWeight } from '../lib/equipment';
import { diffWithRoutine, move, uid, writeBackWith } from '../lib/routines';
import { cleanGroups, groupItems, supersetInfo, ungroup, type SsInfo } from '../lib/superset';
import { newRecords, type LiftRecord } from '../lib/records';
import { emptySet, entryFor, isFilled, sessionStats } from '../lib/session';
import { cardioExtras, cardioKind, cardioText } from '../lib/cardio';
import { CardioCell, CardioHead } from './CardioCells';
import { nextDrop } from '../lib/drops';
import { bestBefore, e1rmOf } from '../lib/strength';
import { fmtU, fmtW, fromU, LB, numU, unitFor } from '../lib/units';
import type { Exercise, Session, SessionEntry, SetLog, DropSet } from '../types';
import { ExerciseFinder } from './ExerciseFinder';
import { ExerciseInfo, ExercisePicker } from './ExercisePicker';
import { Empty, fmtDate, NumCell, Sheet, StretchBadge, toast } from './ui';

/**
 * 하루 기록 편집. 변경은 화면 안에서만 들고 있다가 [저장]을 눌러야 DB에 쓴다.
 * initial.id가 없으면 새 기록(저장 전에는 DB에 없음).
 */
export function LogEditor({ initial, onClose, onRecords }: { initial: Session; onClose: () => void; onRecords?: (r: LiftRecord[], note: string) => void }) {
  const all = useLiveQuery(() => db.sessions.toArray(), [], []);
  const [s, setS] = useState<Session>(initial);
  const [dirty, setDirty] = useState(initial.id == null);
  const map = useExerciseMap();
  const settings = useSettings();
  const [picking, setPicking] = useState(false);
  const [finding, setFinding] = useState(false);
  const [info, setInfo] = useState<Exercise | null>(null);

  const update = (next: Session) => { setS(next); setDirty(true); };

  // 종목 찾기 대화에서 넣고 빼기. 대화는 화면보다 오래 이어지므로 그 순간의 최신 기록에 적용한다
  const addFound = (e: Exercise, sets: number) => {
    const en = entryFor(e, sets);
    setS((cur) => ({ ...cur, entries: [...cur.entries, en] })); setDirty(true);
    return en.uid;
  };
  const undoFound = (id: string) => { setS((cur) => ({ ...cur, entries: cleanGroups(cur.entries.filter((x) => x.uid !== id)) })); setDirty(true); };

  // 루틴에서 슈퍼세트로 묶기 전에 저장한 기록이면, 열 때 루틴의 묶음을 가져온다 (값은 그대로, 묶음 표시만)
  useEffect(() => {
    if (initial.routineId == null || initial.entries.some((e) => e.group)) return;
    db.routines.get(initial.routineId).then((r) => {
      const byEx = new Map((r?.items ?? []).filter((it) => it.group).map((it) => [it.exerciseId, it.group!]));
      if (!byEx.size) return;
      setS((cur) => (cur.entries.some((e) => e.group) ? cur : { ...cur, entries: cleanGroups(cur.entries.map((e) => (byEx.has(e.exerciseId) ? { ...e, group: byEx.get(e.exerciseId) } : e))) }));
    });
  }, [initial]);

  // 슈퍼세트 묶기: 고르는 중이면 고른 종목 uid 모음
  const [ssPick, setSsPick] = useState<Set<string> | null>(null);
  const doGroup = () => {
    if (!ssPick || ssPick.size < 2) return;
    update({ ...s, entries: groupItems(s.entries, ssPick, uid()) });
    setSsPick(null);
    toast('슈퍼세트로 묶었어요');
  };
  const patchEntry = (uid: string, fn: (e: SessionEntry) => SessionEntry) => update({ ...s, entries: s.entries.map((e) => (e.uid === uid ? fn(e) : e)) });
  const st = sessionStats(s, map, settings.smithBarKg);

  const remove = async () => {
    if (s.id == null) { if (confirm('이 기록을 저장하지 않고 버릴까요?')) onClose(); return; }
    if (!confirm('이 날의 기록을 삭제할까요? 되돌릴 수 없어요.')) return;
    await db.sessions.delete(s.id);
    onClose();
  };
  const [choice, setChoice] = useState<{ changed: number; added: number } | null>(null);
  const [addNew, setAddNew] = useState(true);
  const saving = useRef(false); // 저장을 연달아 눌러도 한 번만
  const commit = async (toRoutine: boolean) => {
    if (saving.current) return;
    saving.current = true;
    try { await write(toRoutine); } finally { saving.current = false; }
  };
  const write = async (toRoutine: boolean) => {
    // 신기록은 지금까지의 모든 기록과 비교 (지난 날짜를 나중에 적어도 정말 최고일 때만)
    const recs = newRecords(s, initial.id != null ? initial : null, await db.sessions.toArray(), map, (e) => unitFor(e, settings));
    const id = await db.sessions.put(s);
    if (toRoutine) await writeBackWith({ ...s, id }, { addNew });
    const note = toRoutine ? `저장했어요 · ‘${s.routineName}’ 루틴에도 반영` : '저장했어요';
    onClose();
    // 신기록 창이 뜨면 저장 안내도 그 안에 적는다 (알림이 목록을 가리지 않게)
    if (recs.length && onRecords) onRecords(recs, note); else toast(note);
  };
  const save = async () => {
    if (st.sets === 0 && s.entries.every((e) => e.sets.every((x) => !x.done || !isFilled(x)))) {
      alert('입력한 세트가 없어요. 무게·횟수나 시간을 적고 저장해 주세요.');
      return;
    }
    // 루틴으로 만든 기록인데 루틴 값과 다르게 했으면, 루틴에도 반영할지 묻는다
    const diff = await diffWithRoutine(s);
    if (diff && (diff.changed > 0 || diff.added > 0)) { setChoice({ changed: diff.changed, added: diff.added }); return; }
    await commit(false);
  };
  const close = () => {
    if (dirty && !confirm('저장하지 않은 변경이 있어요. 저장하지 않고 닫을까요?')) return;
    onClose();
  };

  const ssInfo = supersetInfo(s.entries);
  return (
    <Sheet full onClose={close}
      title={<span className="stack-sm" style={{ gap: 0 }}><span>{s.routineName}</span><span className="small muted" style={{ fontWeight: 600 }}>{fmtDate(s.startedAt)}{dirty ? ' · 저장 안 됨' : ''}</span></span>}
      right={<button className="icon-btn danger" onClick={remove} aria-label="기록 삭제"><Trash2 size={20} /></button>}
      footer={<div className="row"><div className="grow small text-2"><b className="tnum">{st.sets}</b>세트 · <b className="tnum">{fmtU(st.volume, settings.unit)}</b>{settings.unit}</div><button className="btn primary" style={{ minWidth: 120 }} disabled={!dirty} onClick={save}>저장</button></div>}>
      {s.entries.length === 0 && <Empty title="종목을 추가해 보세요" sub="루틴에 없는 종목도 자유롭게 넣을 수 있어요" />}
      {s.entries.length >= 2 && (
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
      {runs(s.entries, ssInfo).map((run) => {
        const cards = run.map((idx) => {
          const en = s.entries[idx];
          const ex = map.get(en.exerciseId);
          if (!ex) return null;
          const picked = !!ssPick?.has(en.uid);
          return (
            <EntryCard key={en.uid} ex={ex} en={en} session={s} all={all} goal={settings.goal} ss={ssInfo[idx]}
              first={idx === 0} last={idx === s.entries.length - 1}
              pick={ssPick ? { on: picked, toggle: () => { const n = new Set(ssPick); if (picked) n.delete(en.uid); else n.add(en.uid); setSsPick(n); } } : null}
              onInfo={() => setInfo(ex)}
              onMove={(d) => update({ ...s, entries: cleanGroups(move(s.entries, idx, idx + d)) })}
              onRemove={() => confirm(`${ex.name}을(를) 이 기록에서 뺄까요?`) && update({ ...s, entries: cleanGroups(s.entries.filter((x) => x.uid !== en.uid)) })}
              onChange={(fn) => patchEntry(en.uid, fn)} />
          );
        });
        const g = ssInfo[run[0]];
        if (!g) return cards[0];
        // 슈퍼세트 묶음: 한 박스로 감싸고 제목·풀기
        return (
          <div key={`ss-${s.entries[run[0]].uid}`} className="ss-box">
            <div className="ss-box-head">
              <span><Layers size={15} /> 슈퍼세트 {g.letter} · {g.size}종목</span>
              <button className="ss-undo" onClick={() => update({ ...s, entries: ungroup(s.entries, s.entries[run[0]].group!) })}>풀기</button>
            </div>
            <p className="ss-box-tip">{run.map((i) => ssInfo[i]!.label).join(' → ')} 순서로 1세트씩 쉬지 않고 번갈아 하고, 한 바퀴 돈 뒤 쉬어요.</p>
            {cards}
          </div>
        );
      })}
      <button className="btn soft block lg" onClick={() => setPicking(true)}><Plus size={20} />종목 추가</button>
      <button className="link center-link" onClick={() => setFinding(true)}><MessageCircleQuestion size={16} />이름을 모르겠어요</button>
      {finding && <ExerciseFinder where="기록" inRoutine={s.entries.map((x) => map.get(x.exerciseId)?.name ?? '').filter(Boolean)} onAdd={addFound} onUndo={undoFound} onClose={() => setFinding(false)} />}
      {picking && <ExercisePicker onClose={() => setPicking(false)} onFind={() => { setPicking(false); setFinding(true); }} onDone={(ids) => { update({ ...s, entries: [...s.entries, ...ids.map((i) => map.get(i)).filter(Boolean).map((e) => entryFor(e!))] }); setPicking(false); }} />}
      {info && <ExerciseInfo e={info} onClose={() => setInfo(null)} />}
      {choice && (
        <Sheet title="루틴에도 반영할까요?" onClose={() => setChoice(null)}>
          <p className="small text-2" style={{ marginBottom: 14 }}>
            ‘{s.routineName}’ 루틴에 정해 둔 값과 다르게 했어요{choice.changed ? ` (바뀐 종목 ${choice.changed}개` : ' ('}{choice.added ? `${choice.changed ? ', ' : ''}새로 넣은 종목 ${choice.added}개` : ''}).
          </p>
          <div className="list">
            <button className="list-item" onClick={() => commit(false)}>
              <div className="grow"><div className="list-title">이번 기록만 저장</div><div className="list-sub">루틴은 그대로 두고 오늘 기록에만 남겨요</div></div>
            </button>
            <button className="list-item" onClick={() => commit(true)}>
              <div className="grow"><div className="list-title">루틴에도 반영</div><div className="list-sub">다음에 이 루틴을 불러오면 오늘 값으로 나와요</div></div>
            </button>
          </div>
          {choice.added > 0 && (
            <label className="row small" style={{ gap: 8, padding: '4px 4px 0' }}>
              <input type="checkbox" checked={addNew} onChange={(e) => setAddNew(e.target.checked)} style={{ width: 18, height: 18, appearance: 'auto' }} />
              루틴에도 반영할 때, 오늘 새로 넣은 종목 {choice.added}개도 루틴에 추가
            </label>
          )}
        </Sheet>
      )}
    </Sheet>
  );
}

/** 연달아 붙은 슈퍼세트 묶음은 하나로, 나머지는 하나씩 — 인덱스 묶음 목록 */
function runs(entries: SessionEntry[], info: (SsInfo | null)[]) {
  const out: number[][] = [];
  for (let i = 0; i < entries.length; i++) {
    if (info[i] && !info[i]!.first) out[out.length - 1].push(i);
    else out.push([i]);
  }
  return out;
}

function EntryCard({ ex, en, session, all, first, last, ss, pick, onInfo, onMove, onRemove, onChange }: {
  ex: Exercise; en: SessionEntry; session: Session; all: Session[]; goal: string; first: boolean; last: boolean; ss: SsInfo | null;
  pick: { on: boolean; toggle: () => void } | null;
  onInfo: () => void; onMove: (d: number) => void; onRemove: () => void; onChange: (fn: (e: SessionEntry) => SessionEntry) => void;
}) {
  const prev = useMemo(() => lastEntryFor(all, ex.id, session.startedAt, session.id), [all, ex.id, session.startedAt, session.id]);
  // 1RM은 무게×횟수 종목만 (맨몸·보조 머신은 적힌 무게로 구할 수 없다)
  const best = useMemo(() => (ex.metric === 'weight_reps' ? bestBefore(all, ex.id, session.startedAt + 1, session.id) : 0), [all, ex, session.startedAt, session.id]);
  const settings = useSettings();
  const sug: Suggestion = useMemo(() => suggestNext(ex, en.repMin, en.repMax, prev?.entry ?? null, best, settings), [ex, en.repMin, en.repMax, prev, best, settings]);
  const stalled = useMemo(() => isStalled(all.filter((x) => x.id !== session.id), ex, session.startedAt), [all, ex, session.id, session.startedAt]);
  const m = ex.metric;
  const u = unitFor(ex, settings);
  const bar = m === 'weight_reps' ? barPrefFor(ex, settings) : null;
  const plates = sug.weight != null && bar?.kind === 'bar' ? platesPerSide(sug.weight, bar.kg, u) : null;
  // 스미스: 프리 봉(20kg) 기준으로 입력 → 실제 무게는 스미스 봉 체감 무게로 환산
  const smith = m === 'weight_reps' && isSmith(ex);
  const smithBar = u === 'lb' ? 45 * LB : 20;
  const smithPlates = smith && sug.weight != null ? platesPerSide(sug.weight, smithBar, u) : null;
  const [choosingBar, setChoosingBar] = useState(false);
  const hasW = m === 'weight_reps' || m === 'assisted' || m === 'bodyweight' || m === 'carry';
  const repLabel = m === 'hold' ? '초' : m === 'carry' ? 'm' : '회';
  const wLabel = m === 'assisted' ? `보조${u}` : m === 'bodyweight' ? `+${u}` : isPairedDumbbell(ex) ? `한 손 ${u}` : u;
  /** 이 종목만 kg ⇄ lb 바꾸기 (봉 설정은 새 단위 기본값으로 되돌림) */
  const toggleUnit = async () => {
    const next = u === 'kg' ? 'lb' : 'kg';
    await patchSettings((o) => {
      const barPrefs = { ...(o.barPrefs ?? {}) };
      delete barPrefs[ex.id];
      return { barPrefs, unitPrefs: { ...(o.unitPrefs ?? {}), [ex.id]: next } };
    });
    toast(`${ex.name} · ${next}로 기록해요`);
  };

  const setSet = (i: number, p: Partial<SetLog>) => onChange((e) => ({
    ...e,
    sets: e.sets.map((x, j) => {
      if (j !== i) return x;
      const n = { ...x, ...p };
      // 반복만 적고 무게를 비워두면 바로 위 세트 무게 → 없으면 추천 무게로 채움
      if (hasW && 'reps' in p && n.weight == null && p.reps != null) {
        const above = [...e.sets.slice(0, j)].reverse().find((y) => y.weight != null)?.weight;
        n.weight = above ?? sug.weight ?? null;
      }
      n.done = isFilled(n);
      return n;
    }),
  }));
  // 드롭세트: 세트마다 ↘로 그 세트 밑에 한 단씩 붙인다(무게는 25% 내린 값으로 자동)
  const canDrop = m === 'weight_reps';
  const addDrop = (i: number) => onChange((e) => ({ ...e, sets: e.sets.map((x, j) => (j === i ? { ...x, drops: [...(x.drops ?? []), nextDrop(ex, settings, x)] } : x)) }));
  const setDrop = (i: number, k: number, p: Partial<DropSet>) => onChange((e) => ({ ...e, sets: e.sets.map((x, j) => (j === i ? { ...x, drops: (x.drops ?? []).map((d, l) => (l === k ? { ...d, ...p } : d)) } : x)) }));
  const removeDrop = (i: number, k: number) => onChange((e) => ({ ...e, sets: e.sets.map((x, j) => {
    if (j !== i) return x;
    const drops = (x.drops ?? []).filter((_, l) => l !== k);
    return { ...x, drops: drops.length ? drops : undefined };
  }) }));
  const copyPrev = () => prev && onChange((e) => ({
    ...e,
    sets: workingSets(prev.entry).map((x) => ({ ...emptySet(), weight: x.weight, reps: x.reps, rir: x.rir, seconds: x.seconds, distance: x.distance, ...cardioExtras(x), done: isFilled(x), drops: x.drops?.length ? x.drops.map((d) => ({ ...d })) : undefined })),
  }));

  const cardio = m === 'cardio' ? cardioKind(ex) : null;
  let n = 0;
  const grid = `set-grid ${!hasW ? 'no-w' : ''} ${canDrop ? 'with-drop' : ''}`;
  return (
    <section className={`ex-card ${ss ? 'ss' : ''}`}>
      <div className="ex-head">
        <div className="grow">
          {pick && <button className={`ss-check ${pick.on ? 'on' : ''}`} onClick={pick.toggle} aria-label="슈퍼세트로 고르기">{pick.on && <Check size={15} />}</button>}
          {ss && <span className="ss-badge">{ss.label}</span>}<button className="ex-name" onClick={onInfo}>{ex.name}</button> <StretchBadge e={ex} />
        </div>
        <div className="row" style={{ gap: 0 }}>
          <button className="icon-btn sm" disabled={first} onClick={() => onMove(-1)} aria-label="위로"><ChevronUp size={18} /></button>
          <button className="icon-btn sm" disabled={last} onClick={() => onMove(1)} aria-label="아래로"><ChevronDown size={18} /></button>
          <button className="icon-btn sm" onClick={onRemove} aria-label="종목 빼기"><X size={18} /></button>
        </div>
      </div>

      {/* 오늘 목표: 큰 숫자 + 1RM 상승 한 줄. 긴 설명은 첫 기록·정체일 때만 */}
      <div className="target">
        <div className="target-label">{stalled ? '오늘 목표 · 세트 1개 더' : '오늘 목표'}</div>
        <div className={`target-num ${cardio ? 'cardio' : ''}`}>
          {cardio && sug.set ? cardioText(ex, sug.set, settings.treadmillPace ? 'only' : undefined) : <>{sug.weight != null && <>{m === 'bodyweight' ? '+' : ''}{fmtU(sug.weight, u)}<small>{m === 'assisted' ? `${u} 보조` : u}</small>× </>}{sug.reps}<small>{repLabel}</small></>}
        </div>
        {sug.e1rmFrom && sug.e1rmTo && sug.e1rmTo > sug.e1rmFrom
          ? <div className="target-up">▲ 추정 1RM {fmtU(sug.e1rmFrom, u)} → {fmtW(sug.e1rmTo, u)}</div>
          : best > 0 && <div className="target-up">추정 1RM {fmtW(best, u)}</div>}
        {(stalled || sug.kind === 'start' || !sug.e1rmTo) && <div className="target-note">{stalled ? '최근 3번 기록이 같아요. 같은 무게로 세트를 1개 더 해서 볼륨을 올려보세요.' : sug.note}</div>}
        {bar && (
          <button className="bar-chip" onClick={() => setChoosingBar(true)}>
            {bar.kind === 'bar'
              ? <>{barLabel(bar, u)} + 한쪽 <b>{plates ? (plates.length ? plates.join(' · ') : '원판 없음') : '–'}</b></>
              : <>{barLabel(bar, u)}</>}
            <ChevronDown size={14} />
          </button>
        )}
        {smith && (
          <div className="bar-chip" style={{ cursor: 'default' }}>
            스미스 · 봉 {u === 'lb' ? '45lb' : '20kg'}으로 입력{smithPlates ? <> + 한쪽 <b>{smithPlates.length ? smithPlates.join(' · ') : '원판 없음'}</b></> : ''}
            {sug.weight != null && <> · 실제 약 <b>{fmtW(realWeight(ex, sug.weight, settings.smithBarKg), u)}</b></>}
          </div>
        )}
      </div>

      {cardio ? (
        <div className="set-grid" style={{ gridTemplateColumns: `22px repeat(${cardio.fields.length}, 1fr)${cardio.calc ? ' 62px' : ''}` }}>
          <span className="set-h">세트</span>
          {cardio.fields.map((f) => <CardioHead key={f.k} f={f} />)}
          {cardio.calc && <span className="set-h" style={{ textAlign: 'right' }}>{cardio.calc.label}</span>}
          {en.sets.map((x, i) => {
            if (!x.warmup) n++;
            return [
              <button key={`n${i}`} className={`set-no ${x.warmup ? 'warm' : ''}`} onClick={() => setSet(i, { warmup: !x.warmup })} title="눌러서 워밍업 표시">{x.warmup ? 'W' : n}</button>,
              ...cardio.fields.map((f) => <CardioCell key={f.k + i} f={f} x={x} sug={sug.set} onChange={(p) => setSet(i, p)} />),
              cardio.calc && <span key={`c${i}`} className="set-e1rm" style={{ whiteSpace: 'nowrap' }}>{cardio.calc.of(x) ?? '–'}</span>,
            ];
          })}
        </div>
      ) : <div className={grid}>
        <span className="set-h">세트</span>
        {hasW && <button className="set-h unit-toggle" onClick={toggleUnit} aria-label="이 종목 무게 단위 바꾸기">{wLabel} ⇄</button>}
        <span className="set-h">{repLabel}</span>
        <span className="set-h" style={{ textAlign: 'right' }}>{m === 'weight_reps' ? '1RM' : ''}</span>
        {canDrop && <span />}
        {en.sets.map((x, i) => {
          if (!x.warmup) n++;
          const v = m === 'weight_reps' && x.done && !x.warmup ? e1rmOf(x) : null;
          const pr = v != null && best > 0 && v > best;
          const repVal = m === 'hold' ? x.seconds : m === 'carry' ? x.distance : x.reps;
          return [
            <button key={`n${i}`} className={`set-no ${x.warmup ? 'warm' : ''}`} onClick={() => setSet(i, { warmup: !x.warmup })} title="눌러서 워밍업 표시">{x.warmup ? 'W' : n}</button>,
            hasW && <NumCell key={`w${i}`} label="무게" value={x.weight == null ? null : numU(x.weight, u)} placeholder={sug.weight != null ? fmtU(sug.weight, u) : '–'} onChange={(val) => setSet(i, { weight: val == null ? null : fromU(val, u) })} />,
            <NumCell key={`r${i}`} label={repLabel} decimal={false} value={repVal} placeholder={String(sug.reps)}
              onChange={(val) => setSet(i, m === 'hold' ? { seconds: val } : m === 'carry' ? { distance: val } : { reps: val })} />,
            <span key={`e${i}`} className={`set-e1rm ${pr ? 'pr' : ''}`}>{v ? <>{Math.round(numU(v, u))}{pr && <span className="pr-badge">PR</span>}</> : x.done ? '–' : ''}</span>,
            canDrop && <button key={`d${i}`} className={`drop-btn ${x.drops?.length ? 'on' : ''}`} onClick={() => addDrop(i)} aria-label={`${n}세트에 드롭 추가`}>↘</button>,
            canDrop && !!x.drops?.length && (
              <div key={`dr${i}`} className="drop-rows">
                {x.drops.map((d, k) => (
                  <div key={k} className="drop-row">
                    <span className="drop-label">드롭</span>
                    <NumCell label="드롭 무게" value={d.weight == null ? null : numU(d.weight, u)} placeholder="–" onChange={(val) => setDrop(i, k, { weight: val == null ? null : fromU(val, u) })} />
                    <NumCell label="드롭 횟수" decimal={false} value={d.reps} placeholder="횟수" onChange={(val) => setDrop(i, k, { reps: val })} />
                    <button className="icon-btn sm drop-x" onClick={() => removeDrop(i, k)} aria-label="드롭 삭제"><X size={15} /></button>
                  </div>
                ))}
              </div>
            ),
          ];
        })}
      </div>}
      {choosingBar && (
        <Sheet title={`${ex.name} · 어떤 봉으로 하나요?`} onClose={() => setChoosingBar(false)}>
          <p className="muted small" style={{ marginBottom: 12 }}>이 종목만 따로 기억해서 원판 조합과 다음 무게 간격을 맞춰요.</p>
          <div className="list">
            {(u === 'lb' ? BAR_OPTIONS_LB : BAR_OPTIONS).map((o) => {
              const on = bar && JSON.stringify({ ...bar, label: undefined }) === JSON.stringify({ ...o.pref, label: undefined });
              return (
                <button key={o.title} className="list-item" onClick={async () => {
                  await patchSettings((c) => ({ barPrefs: { ...(c.barPrefs ?? {}), [ex.id]: o.pref } }));
                  setChoosingBar(false);
                }}>
                  <div className="grow"><div className="list-title">{o.title}</div><div className="list-sub">{o.sub}</div></div>
                  {on && <Check size={20} className="accent" />}
                </button>
              );
            })}
          </div>
        </Sheet>
      )}
      <div className="ex-foot">
        <button className="btn sm grow" onClick={() => onChange((e) => ({ ...e, sets: [...e.sets, { ...emptySet(), weight: e.sets[e.sets.length - 1]?.weight ?? null, ...(cardio ? { ...cardioExtras(e.sets[e.sets.length - 1] ?? {}), kcal: null } : {}) }] }))}><Plus size={16} />세트</button>
        {en.sets.length > 1 && <button className="btn sm" onClick={() => onChange((e) => ({ ...e, sets: e.sets.slice(0, -1) }))}>－ 세트</button>}
        {prev && <button className="btn sm" onClick={copyPrev}><Copy size={15} />지난번 그대로</button>}
      </div>
    </section>
  );
}
