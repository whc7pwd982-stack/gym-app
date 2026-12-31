import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDown, ArrowUp, Check, ChevronDown, Copy, CornerDownRight, Flame, Layers, MessageCircleQuestion, MoreHorizontal, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { db, patchSettings, useSettings } from '../db';
import { useExerciseMap } from '../lib/exercises';
import { isStalled, lastEntryFor, suggestNext, workingSets, type Suggestion } from '../lib/progression';
import { BAR_OPTIONS, BAR_OPTIONS_LB, barLabel, barPrefFor, isPairedDumbbell, isSmith, platesPerSide, realWeight } from '../lib/equipment';
import { diffWithRoutine, hasDiff, move, uid, writeBackWith, type RoutineDiff } from '../lib/routines';
import { cleanGroups, groupItems, supersetInfo, ungroup, type SsInfo } from '../lib/superset';
import { newRecords, type LiftRecord } from '../lib/records';
import { emptySet, entryFor, isFilled, sessionStats } from '../lib/session';
import { cardioExtras, cardioKind, cardioText } from '../lib/cardio';
import { CardioCell, CardioHead } from './CardioCells';
import { dropDraft, putDraft, type LogDraft, type Row } from '../lib/logDraft';
import { dropText, filledDrops, nextDrop, setText } from '../lib/drops';
import { bestBefore, e1rmOf } from '../lib/strength';
import { fmtU, fmtW, fromU, LB, numU, unitFor } from '../lib/units';
import type { Exercise, Session, SessionEntry, SetLog, DropSet } from '../types';
import { ExerciseFinder } from './ExerciseFinder';
import { ExerciseInfo, ExercisePicker } from './ExercisePicker';
import { Empty, fmtDate, NumCell, Sheet, toast } from './ui';

const newRow = (ed = false): Row => ({ k: uid(), ed });

/**
 * 하루 기록 편집. 변경은 화면 안에서만 들고 있다가 [저장]을 눌러야 DB에 쓴다.
 * initial.id가 없으면 새 기록(저장 전에는 DB에 없음).
 */
export function LogEditor({ initial, draft, onClose, onRecords }: { initial: Session; /** 저장 못 하고 앱이 꺼진 기록을 이어 쓸 때 */ draft?: LogDraft | null; onClose: () => void; onRecords?: (r: LiftRecord[], note: string) => void }) {
  const all = useLiveQuery(() => db.sessions.toArray(), [], []);
  const [s, setS] = useState<Session>(draft?.s ?? initial);
  const [dirty, setDirty] = useState(initial.id == null || !!draft);
  const map = useExerciseMap();
  const settings = useSettings();
  const [picking, setPicking] = useState(false);
  const [finding, setFinding] = useState(false);
  const [info, setInfo] = useState<Exercise | null>(null);

  const update = (next: Session) => { setS(next); setDirty(true); };
  // 줄 표시와 '손댄 종목'은 카드 밖에서 들고 있는다(슈퍼세트로 묶으면 카드가 새로 그려져서). 저장해 둔 기록은 이미 적은 것으로 본다
  const [rows, setRows] = useState<Record<string, Row[]>>(() => draft?.rows ?? Object.fromEntries(initial.entries.map((e) => [e.uid, e.sets.map(() => newRow(initial.id != null))])));
  const [edited, setEdited] = useState<ReadonlySet<string>>(() => new Set(draft?.edited));
  // 바꿀 때마다 기기에 적어 둔다(열기만 하고 안 바꿨으면 안 적음). 저장하거나 버리면 지운다
  const [draftKey] = useState(() => draft?.key ?? (initial.id != null ? `id${initial.id}` : uid()));
  const start = useRef(s);
  useLayoutEffect(() => {
    if (dirty && s !== start.current) putDraft({ key: draftKey, at: Date.now(), s, rows, edited: [...edited] });
  }, [s, rows, edited, dirty, draftKey]);
  const latest = useRef(s); // 저장하는 사이에 더 고쳤는지 보려고
  useLayoutEffect(() => { latest.current = s; }, [s]);
  const rowsOf = (e: SessionEntry) => rows[e.uid] ?? e.sets.map((_, i) => ({ k: `${e.uid}-${i}`, ed: false }));

  // 종목 찾기 대화에서 넣고 빼기. 대화는 화면보다 오래 이어지므로 그 순간의 최신 기록에 적용한다
  const addFound = (e: Exercise, sets: number) => {
    const en = entryFor(e, sets);
    setS((cur) => ({ ...cur, entries: [...cur.entries, en] })); setDirty(true);
    return en.uid;
  };
  const undoFound = (id: string) => { setS((cur) => ({ ...cur, entries: cleanGroups(cur.entries.filter((x) => x.uid !== id)) })); setDirty(true); };

  // 루틴에서 슈퍼세트로 묶기 전에 저장한 기록이면, 열 때 루틴의 묶음을 가져온다 (값은 그대로, 묶음 표시만)
  useEffect(() => {
    if (draft || initial.routineId == null || initial.entries.some((e) => e.group)) return;
    db.routines.get(initial.routineId).then((r) => {
      const byEx = new Map((r?.items ?? []).filter((it) => it.group).map((it) => [it.exerciseId, it.group!]));
      if (!byEx.size) return;
      setS((cur) => (cur.entries.some((e) => e.group) ? cur : { ...cur, entries: cleanGroups(cur.entries.map((e) => (byEx.has(e.exerciseId) ? { ...e, group: byEx.get(e.exerciseId) } : e))) }));
    });
  }, [initial, draft]);

  // 슈퍼세트 묶기: 고르는 중이면 고른 종목 uid 모음
  const [ssPick, setSsPick] = useState<Set<string> | null>(null);
  const doGroup = () => {
    if (!ssPick || s.entries.filter((e) => ssPick.has(e.uid)).length < 2) { setSsPick(null); return; }
    update({ ...s, entries: groupItems(s.entries, ssPick, uid()) });
    setSsPick(null);
    toast('슈퍼세트로 묶었어요');
  };
  const patchEntry = (en: SessionEntry, fn: (e: SessionEntry) => SessionEntry, rowFn: (r: Row[]) => Row[] = (r) => r, manual = true) => {
    update({ ...s, entries: s.entries.map((e) => (e.uid === en.uid ? fn(e) : e)) });
    setRows((all) => ({ ...all, [en.uid]: rowFn(rowsOf(en)) }));
    setEdited((old) => { const n = new Set(old); if (manual) n.add(en.uid); else n.delete(en.uid); return n; });
  };
  const st = sessionStats(s, map, settings.smithBarKg);

  const saving = useRef(false); // 저장을 연달아 눌러도 한 번만. 저장 중엔 닫기·버리기도 잠깐 막는다
  const remove = async () => {
    if (saving.current) return;
    if (s.id == null) { if (confirm('이 기록을 저장하지 않고 버릴까요?')) { dropDraft(draftKey); onClose(); } return; }
    if (!confirm('이 날의 기록을 삭제할까요? 되돌릴 수 없어요.')) return;
    await db.sessions.delete(s.id);
    dropDraft(draftKey);
    onClose();
  };
  const [choice, setChoice] = useState<RoutineDiff | null>(null);
  const [addNew, setAddNew] = useState(true);
  const [removeMissing, setRemoveMissing] = useState(true);
  // 저장해 둔 기록을 고치지 않고 열었을 때도 루틴과 다르면 루틴에 반영할 수 있게
  const pending = useLiveQuery(async () => (!dirty && s.id != null ? hasDiff(await diffWithRoutine(s)) : false), [dirty, s], false);
  const commit = async (toRoutine: boolean) => {
    if (saving.current) return;
    saving.current = true;
    try { await write(toRoutine); } catch { alert('저장하지 못했어요. 적은 내용은 그대로 있으니 다시 눌러 주세요.'); } finally { saving.current = false; }
  };
  const write = async (toRoutine: boolean) => {
    // 신기록은 지금까지의 모든 기록과 비교 (지난 날짜를 나중에 적어도 정말 최고일 때만)
    const recs = newRecords(s, initial.id != null ? initial : null, await db.sessions.toArray(), map, (e) => unitFor(e, settings));
    // 기록과 루틴은 같이 저장되거나 같이 안 된다(반만 저장된 뒤 다시 눌러 두 개가 되지 않게). 초안은 다 끝나야 지운다
    const id = await db.transaction('rw', db.sessions, db.routines, async () => {
      const n = await db.sessions.put(s);
      if (toRoutine) await writeBackWith({ ...s, id: n }, { addNew, removeMissing });
      return n;
    });
    if (latest.current !== s) { // 저장하는 사이에 더 고쳤으면 닫지 않고 남겨 둔다
      setChoice(null); setS((cur) => ({ ...cur, id }));
      toast('저장하는 사이 바뀐 내용이 있어요. 한 번 더 저장해 주세요', 3500);
      return;
    }
    dropDraft(draftKey);
    const note = toRoutine ? `저장했어요 · ‘${s.routineName}’ 루틴에도 반영` : '저장했어요';
    onClose();
    // 신기록 창이 뜨면 저장 안내도 그 안에 적는다 (알림이 목록을 가리지 않게)
    if (recs.length && onRecords) onRecords(recs, note); else toast(note);
  };
  const save = async () => {
    if (saving.current) return;
    if (st.sets === 0 && s.entries.every((e) => e.sets.every((x) => !x.done || !isFilled(x)))) {
      alert('입력한 세트가 없어요. 무게·횟수나 시간을 적고 저장해 주세요.');
      return;
    }
    // 루틴으로 만든 기록인데 루틴 값과 다르게 했으면, 루틴에도 반영할지 묻는다
    saving.current = true;
    const diff = await diffWithRoutine(s).catch(() => null).finally(() => { saving.current = false; });
    if (hasDiff(diff)) { setRemoveMissing(diff.latest); setChoice(diff); return; }
    await commit(false);
  };
  const close = () => {
    if (saving.current) return;
    if (dirty && !confirm('저장하지 않은 변경이 있어요. 저장하지 않고 닫을까요?')) return;
    if (dirty) dropDraft(draftKey);
    onClose();
  };

  const ssInfo = supersetInfo(s.entries);
  const namesOf = (ids: string[]) => ids.map((i) => map.get(i)?.name ?? '삭제된 종목').join(', ');
  return (
    <Sheet full onClose={close}
      title={<span className="stack-sm" style={{ gap: 0 }}><span>{s.routineName}</span><span className="small muted" style={{ fontWeight: 600 }}>{fmtDate(s.startedAt)}{dirty ? ' · 저장 안 됨' : ''}</span></span>}
      right={<button className="icon-btn danger" onClick={remove} aria-label="기록 삭제"><Trash2 size={20} /></button>}
      footer={<div className="row"><div className="grow small text-2"><b className="tnum">{fmtU(st.volume, settings.unit)}</b>{settings.unit}</div><button className="btn primary" style={{ minWidth: 150 }} disabled={!dirty && !pending} onClick={save}>{pending ? '루틴에 반영' : st.sets ? `${st.sets}세트 저장` : '저장'}</button></div>}>
      {s.entries.length === 0 && <Empty title="종목을 추가해 보세요" sub="루틴에 없는 종목도 자유롭게 넣을 수 있어요" />}
      {ssPick && (
        <div className="ss-bar">
          <span className="grow small"><b>{ssPick.size}개</b> 골랐어요 · 묶을 종목을 2개 이상 고르세요</span>
          <button className="btn sm" onClick={() => setSsPick(null)}>취소</button>
          <button className="btn primary sm" disabled={ssPick.size < 2} onClick={doGroup}>묶기</button>
        </div>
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
              rows={rowsOf(en)} edited={edited.has(en.uid)}
              onGroup={s.entries.length >= 2 ? () => setSsPick(new Set([en.uid])) : undefined}
              onMove={(d) => update({ ...s, entries: cleanGroups(move(s.entries, idx, idx + d)) })}
              onRemove={() => confirm(`${ex.name}을(를) 이 기록에서 뺄까요?`) && update({ ...s, entries: cleanGroups(s.entries.filter((x) => x.uid !== en.uid)) })}
              onChange={(fn, rowFn, manual) => patchEntry(en, fn, rowFn, manual)} />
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
            ‘{s.routineName}’ 루틴과 다르게 했어요: {[
              choice.changed > 0 && `무게·횟수 ${choice.changed}개`,
              choice.added.length > 0 && `새 종목 ${choice.added.length}개`,
              choice.removed.length > 0 && `뺀 종목 ${choice.removed.length}개`,
              choice.reordered && '순서',
              choice.regrouped && '슈퍼세트',
            ].filter(Boolean).join(', ')}
          </p>
          <div className="list">
            {dirty && (
              <button className="list-item" onClick={() => commit(false)}>
                <div className="grow"><div className="list-title">이번 기록만 저장</div><div className="list-sub">루틴은 그대로 두고 오늘 기록에만 남겨요</div></div>
              </button>
            )}
            <button className="list-item" onClick={() => commit(true)}>
              <div className="grow"><div className="list-title">루틴도 이대로 바꾸기</div><div className="list-sub">다음에 이 루틴을 불러오면 이 기록대로 나와요</div></div>
            </button>
          </div>
          {choice.added.length > 0 && (
            <label className="row small" style={{ gap: 8, padding: '4px 4px 0' }}>
              <input type="checkbox" checked={addNew} onChange={(e) => setAddNew(e.target.checked)} style={{ width: 18, height: 18, flex: 'none', appearance: 'auto' }} />
              <span>루틴에 넣기: {namesOf(choice.added)}</span>
            </label>
          )}
          {choice.removed.length > 0 && (
            <label className="row small" style={{ gap: 8, padding: '8px 4px 0' }}>
              <input type="checkbox" checked={removeMissing} onChange={(e) => setRemoveMissing(e.target.checked)} style={{ width: 18, height: 18, flex: 'none', appearance: 'auto' }} />
              <span>루틴에서 빼기: {namesOf(choice.removed)}</span>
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

function EntryCard({ ex, en, session, all, first, last, ss, pick, rows, edited, onInfo, onGroup, onMove, onRemove, onChange }: {
  ex: Exercise; en: SessionEntry; session: Session; all: Session[]; goal: string; first: boolean; last: boolean; ss: SsInfo | null;
  pick: { on: boolean; toggle: () => void } | null;
  rows: Row[]; edited: boolean;
  onInfo: () => void; onGroup?: () => void; onMove: (d: number) => void; onRemove: () => void; onChange: (fn: (e: SessionEntry) => SessionEntry, rowFn?: (r: Row[]) => Row[], manual?: boolean) => void;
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
  const [open, setOpen] = useState(false); // 목표·지난번 자세히
  const [menu, setMenu] = useState<'ex' | number | null>(null); // 종목 메뉴 / 세트 번호 메뉴(몇 번째 줄)
  const [typing, setTyping] = useState<string | null>(null); // 지금 숫자를 치는 줄. 그 줄엔 PR을 띄우지 않는다(70을 치다 700이 돼도 놀라지 않게)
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
  }), (r) => r.map((x, j) => (j === i && !x.ed && !('warmup' in p) ? { ...x, ed: true } : x)));
  // 드롭세트: 세트마다 ↘로 그 세트 밑에 한 단씩 붙인다(무게는 25% 내린 값으로 자동)
  const canDrop = m === 'weight_reps';
  const addDrop = (i: number) => onChange((e) => ({ ...e, sets: e.sets.map((x, j) => (j === i ? { ...x, drops: [...(x.drops ?? []), nextDrop(ex, settings, x)] } : x)) }));
  const setDrop = (i: number, k: number, p: Partial<DropSet>) => onChange((e) => ({ ...e, sets: e.sets.map((x, j) => (j === i ? { ...x, drops: (x.drops ?? []).map((d, l) => (l === k ? { ...d, ...p } : d)) } : x)) }));
  const removeDrop = (i: number, k: number) => onChange((e) => ({ ...e, sets: e.sets.map((x, j) => {
    if (j !== i) return x;
    const drops = (x.drops ?? []).filter((_, l) => l !== k);
    return { ...x, drops: drops.length ? drops : undefined };
  }) }));
  /** 지난 기록으로 바꾸기. 손으로 고쳤거나 이미 저장된 기록이면 덮어쓰기 전에 묻는다 */
  const copyPrev = () => {
    const written = en.sets.some((x) => x.weight != null || x.drops?.length || isFilled(x));
    if (!prev || ((edited || (session.id != null && written)) && !confirm('지금 적힌 세트를 지난 기록으로 바꿀까요?'))) return;
    onChange((e) => ({
      ...e,
      sets: workingSets(prev.entry).map((x) => ({ ...emptySet(), weight: x.weight, reps: x.reps, rir: x.rir, seconds: x.seconds, distance: x.distance, ...cardioExtras(x), done: isFilled(x), drops: x.drops?.length ? x.drops.map((d) => ({ ...d })) : undefined })),
    }), () => workingSets(prev.entry).map(() => newRow()), false);
    toast('지난 기록을 불러왔어요');
  };
  const addSet = () => onChange((e) => ({ ...e, sets: [...e.sets, { ...emptySet(), weight: e.sets[e.sets.length - 1]?.weight ?? null, ...(cardio ? { ...cardioExtras(e.sets[e.sets.length - 1] ?? {}), kcal: null } : {}) }] }), (r) => [...r, newRow()]);
  // 지난번을 한 줄로: 무게가 같으면 "70 × 8·8·7", 다르면 "3세트"
  const prevSets = prev ? workingSets(prev.entry) : [];
  const oneSet = (x: SetLog) => `${setText(ex, x, u, fmtW)}${filledDrops(x).length ? ` + 드롭 ${filledDrops(x).length}` : ''}`;
  const prevText = !prevSets.length ? null
    : (m === 'weight_reps' || m === 'bodyweight') && prevSets.every((x) => x.weight === prevSets[0].weight && !filledDrops(x).length)
      ? `${prevSets[0].weight ? `${m === 'bodyweight' ? '+' : ''}${fmtU(prevSets[0].weight, u)} × ` : ''}${prevSets.map((x) => x.reps ?? '–').join('·')}`
      : m === 'hold' && prevSets.every((x) => !x.weight) ? `${prevSets.map((x) => x.seconds ?? '–').join('·')}초`
      : prevSets.length === 1 ? oneSet(prevSets[0]) : `${prevSets.length}세트`;
  const e1rms = m === 'weight_reps' ? en.sets.filter((x) => !x.warmup).map((x) => (x.done ? e1rmOf(x) : null)) : [];

  const cardio = m === 'cardio' ? cardioKind(ex) : null;
  const goalText = cardio && sug.set ? cardioText(ex, sug.set, settings.treadmillPace ? 'only' : undefined) : `${sug.weight != null ? `${m === 'bodyweight' ? '+' : ''}${fmtU(sug.weight, u)}${u}${m === 'assisted' ? ' 보조' : ''} × ` : ''}${sug.reps}${repLabel}`;
  let n = 0;
  const grid = `set-grid ${!hasW ? 'no-w' : ''}`;
  return (
    <section className={`ex-card ${ss ? 'ss' : ''}`}>
      <div className="ex-head">
        <div className="grow">
          {pick && <button className={`ss-check ${pick.on ? 'on' : ''}`} onClick={pick.toggle} aria-label="슈퍼세트로 고르기">{pick.on && <Check size={15} />}</button>}
          {ss && <span className="ss-badge">{ss.label}</span>}<button className="ex-name" onClick={onInfo}>{ex.name}</button>
        </div>
        {!pick && <button className="icon-btn sm" onClick={() => setMenu('ex')} aria-label={`${ex.name} 메뉴`}><MoreHorizontal size={20} /></button>}
      </div>

      {/* 목표 · 지난번 한 줄. 누르면 원판·1RM·지난 세트가 바로 밑에 펼쳐진다 */}
      <button className={`goal-strip ${open ? 'open' : ''}`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="goal-half"><small>{stalled ? '목표 · 1세트 더' : '목표'}</small>
          <b>{goalText}</b></span>
        {prevText && <span className="goal-half"><small>지난번</small><b>{prevText}</b></span>}
        <ChevronDown size={18} className="goal-chev" />
      </button>
      {open && (
        <div className="goal-more">
          {/* 윗줄은 길면 잘리므로 여기엔 다 적는다 */}
          {cardio && <div className="goal-line"><span>목표</span><b>{goalText}</b></div>}
          {(stalled || sug.kind === 'start' || !sug.e1rmTo) && <p>{stalled ? '최근 3번 기록이 같아요. 같은 무게로 세트를 1개 더 해서 볼륨을 올려보세요.' : sug.note}</p>}
          {bar && (
            <button className="goal-line" onClick={() => setChoosingBar(true)}>
              <span>원판</span>
              <b>{bar.kind === 'bar' ? `${barLabel(bar, u)} + 한쪽 ${plates ? (plates.length ? plates.join(' · ') : '없음') : '–'}` : barLabel(bar, u)} <ChevronDown size={14} /></b>
            </button>
          )}
          {smith && (
            <div className="goal-line"><span>스미스</span>
              <b>봉 {u === 'lb' ? '45lb' : '20kg'}으로 입력{smithPlates ? ` + 한쪽 ${smithPlates.length ? smithPlates.join(' · ') : '없음'}` : ''}{sug.weight != null ? ` · 실제 약 ${fmtW(realWeight(ex, sug.weight, settings.smithBarKg), u)}` : ''}</b>
            </div>
          )}
          {sug.e1rmFrom && sug.e1rmTo && sug.e1rmTo > sug.e1rmFrom
            ? <div className="goal-line"><span>목표대로 하면 1RM</span><b>{fmtU(sug.e1rmFrom, u)} → {fmtW(sug.e1rmTo, u)}</b></div>
            : best > 0 && <div className="goal-line"><span>최고 추정 1RM</span><b>{fmtW(best, u)}</b></div>}
          {e1rms.some((x) => x) && <div className="goal-line"><span>오늘 세트별 1RM</span><b>{e1rms.map((x) => (x ? Math.round(numU(x, u)) : '–')).join(' · ')}</b></div>}
          {prev && <>
            <div className="goal-line"><span>지난번 {fmtDate(prev.session.startedAt, { month: 'numeric', day: 'numeric' })}</span><b>{prevSets.map((x) => setText(ex, x, u, fmtW) + dropText(x, u, fmtW)).join(', ')}</b></div>
            <button className="btn sm block" onClick={copyPrev}><Copy size={15} />지난 기록 불러오기</button>
          </>}
          {m === 'weight_reps' && <p className="tiny muted">1RM은 한 번에 들 수 있는 최대 무게를 추정한 값이에요. 최고 기록을 넘으면 PR이 붙어요.</p>}
        </div>
      )}

      {cardio ? (
        <div className="set-grid" style={{ gridTemplateColumns: `40px repeat(${cardio.fields.length}, 1fr)${cardio.calc ? ' 62px' : ''}` }}>
          <span className="set-h">세트</span>
          {cardio.fields.map((f) => <CardioHead key={f.k} f={f} />)}
          {cardio.calc && <span className="set-h" style={{ textAlign: 'right' }}>{cardio.calc.label}</span>}
          {en.sets.map((x, i) => {
            if (!x.warmup) n++;
            return [
              <button key={`n${rows[i]?.k ?? i}`} className={`set-pill ${x.warmup ? 'warm' : ''}`} onClick={() => setMenu(i)} aria-label={`${x.warmup ? '워밍업' : `${n}`} 세트 메뉴`}>{x.warmup ? 'W' : n}<ChevronDown size={11} /></button>,
              ...cardio.fields.map((f) => <CardioCell key={f.k + (rows[i]?.k ?? i)} f={f} x={x} sug={sug.set} onChange={(p) => setSet(i, p)} />),
              cardio.calc && <span key={`c${rows[i]?.k ?? i}`} className="set-e1rm" style={{ whiteSpace: 'nowrap' }}>{cardio.calc.of(x) ?? '–'}</span>,
            ];
          })}
        </div>
      ) : <div className={grid} onFocus={(e) => setTyping((e.target as HTMLElement).closest<HTMLElement>('[data-row]')?.dataset.row ?? null)} onBlur={() => setTyping(null)}>
        <span className="set-h">세트</span>
        {hasW && <button className="set-h unit-toggle" onClick={toggleUnit} aria-label="이 종목 무게 단위 바꾸기">{wLabel} ⇄</button>}
        <span className="set-h">{repLabel}</span>
        {en.sets.map((x, i) => {
          if (!x.warmup) n++;
          const v = m === 'weight_reps' && x.done && !x.warmup ? e1rmOf(x) : null;
          const pr = !!rows[i]?.ed && typing !== rows[i].k && v != null && best > 0 && v > best;
          const repVal = m === 'hold' ? x.seconds : m === 'carry' ? x.distance : x.reps;
          return [
            <button key={`n${rows[i]?.k ?? i}`} className={`set-pill ${x.warmup ? 'warm' : ''}`} onClick={() => setMenu(i)} aria-label={`${x.warmup ? '워밍업' : `${n}`} 세트 메뉴`}>{x.warmup ? 'W' : n}<ChevronDown size={11} /></button>,
            hasW && <span key={`w${rows[i]?.k ?? i}`} data-row={rows[i]?.k} className="cell-wrap"><NumCell label="무게" value={x.weight == null ? null : numU(x.weight, u)} placeholder={sug.weight != null ? fmtU(sug.weight, u) : '–'} onChange={(val) => setSet(i, { weight: val == null ? null : fromU(val, u) })} /></span>,
            <span key={`r${rows[i]?.k ?? i}`} data-row={rows[i]?.k} className="cell-wrap"><NumCell label={repLabel} decimal={false} value={repVal} placeholder={String(sug.reps)}
              onChange={(val) => setSet(i, m === 'hold' ? { seconds: val } : m === 'carry' ? { distance: val } : { reps: val })} />{pr && <span className="pr-badge">PR</span>}</span>,
            canDrop && !!x.drops?.length && (
              <div data-row={rows[i]?.k} key={`dr${rows[i]?.k ?? i}`} className="drop-rows">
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
      <div className="ex-foot"><button className="btn sm grow" onClick={addSet}><Plus size={16} />세트 추가</button></div>
      {menu === 'ex' && (
        <Sheet title={ex.name} onClose={() => setMenu(null)}>
          <div className="list">
            {canDrop && <MenuRow icon={<CornerDownRight size={19} />} label="마지막 세트에 드롭세트" onClick={() => { setMenu(null); addDrop(en.sets.length - 1); }} />}
            {onGroup && <MenuRow icon={<Layers size={19} />} label="다른 종목과 슈퍼세트로 묶기" onClick={() => { setMenu(null); onGroup(); }} />}
            {!first && <MenuRow icon={<ArrowUp size={19} />} label="위로 옮기기" onClick={() => { setMenu(null); onMove(-1); }} />}
            {!last && <MenuRow icon={<ArrowDown size={19} />} label="아래로 옮기기" onClick={() => { setMenu(null); onMove(1); }} />}
            <MenuRow danger icon={<Trash2 size={19} />} label="이 기록에서 빼기" onClick={() => { setMenu(null); onRemove(); }} />
          </div>
        </Sheet>
      )}
      {typeof menu === 'number' && en.sets[menu] && (
        <Sheet title={en.sets[menu].warmup ? '워밍업 세트' : `${en.sets.slice(0, menu + 1).filter((x) => !x.warmup).length}세트`} onClose={() => setMenu(null)}>
          <div className="list">
            <MenuRow icon={<Flame size={19} />} label={en.sets[menu].warmup ? '워밍업 표시 지우기' : '워밍업 세트로 표시'} onClick={() => { setSet(menu, { warmup: !en.sets[menu].warmup }); setMenu(null); }} />
            {canDrop && <MenuRow icon={<CornerDownRight size={19} />} label="드롭세트 추가" onClick={() => { addDrop(menu); setMenu(null); }} />}
            {en.sets.length > 1 && <MenuRow danger icon={<Trash2 size={19} />} label="이 세트 삭제" onClick={() => { onChange((e) => ({ ...e, sets: e.sets.filter((_, j) => j !== menu) }), (r) => r.filter((_, j) => j !== menu)); setMenu(null); }} />}
          </div>
        </Sheet>
      )}
    </section>
  );
}

function MenuRow({ icon, label, onClick, danger }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return <button className={`list-item menu-row ${danger ? 'danger' : ''}`} onClick={onClick}>{icon}<span className="list-title">{label}</span></button>;
}
