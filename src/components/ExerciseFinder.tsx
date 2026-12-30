import { ArrowUp, Check, Info, Mic, Plus, Undo2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSettings } from '../db';
import { useExerciseMap, useExercises } from '../lib/exercises';
import { askFinder, isYes, itemText, type FindMsg } from '../lib/finder';
import { makeItem } from '../lib/routines';
import { canVoice, openVoice, type Voice } from '../lib/voice';
import type { Exercise } from '../types';
import { ExerciseInfo } from './ExerciseDetail';
import { CustomExerciseForm } from './ExercisePicker';
import { MuscleChips, Sheet } from './ui';

const HELLO = '어떤 동작인지 편하게 설명해 주세요. 기구나 자세, 어디가 자극되는지 말해 주면 찾아볼게요.';
const EXAMPLES = ['앉아서 위에 있는 봉을 가슴으로 당기는 거', '양쪽 손잡이를 가운데로 모으는 가슴 머신', '누워서 엉덩이 들어 올리는 거'];
type VoiceState = 'off' | 'starting' | 'listening' | 'thinking' | 'speaking';
const VOICE_TEXT: Record<VoiceState, string> = { off: '', starting: '마이크 켜는 중…', listening: '듣고 있어요', thinking: '찾는 중…', speaking: '말하는 중' };

/** 이름을 모르는 종목을 채팅·음성으로 찾아 루틴이나 운동 기록에 넣는다. onAdd는 넣은 항목의 uid를 돌려준다 */
export function ExerciseFinder({ where, inRoutine, onAdd, onUndo, onClose, first = '' }: {
  /** 넣을 곳. 기록은 횟수를 직접 적으므로 세트 수만 정한다 */
  where: '루틴' | '기록'; inRoutine: string[]; onAdd: (e: Exercise, sets: number) => string; onUndo: (uid: string) => void; onClose: () => void; first?: string;
}) {
  const all = useExercises(), map = useExerciseMap(), { goal } = useSettings();
  const [msgs, setMsgs] = useState<FindMsg[]>([]);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState(first);
  const [info, setInfo] = useState<Exercise | null>(null);
  const [making, setMaking] = useState<{ name: string; sets: number } | null>(null);
  // 음성 대화는 화면이 다시 그려지는 것과 따로 계속 돌므로, 최신 값을 여기서 읽는다
  const now = useRef({ msgs, all, map, inRoutine, onAdd });
  useLayoutEffect(() => { now.current = { ...now.current, all, map, inRoutine, onAdd }; });
  const base = where === '루틴' ? 4 : 3;
  const plan = (e: Exercise, sets: number) => { const it = makeItem(e, sets, goal); return where === '루틴' ? itemText(it) : `${it.sets}세트`; };
  const seq = useRef(0), turn = useRef(0), alive = useRef(true), working = useRef(false), req = useRef<AbortController | null>(null);
  /** 기다리던 AI 답을 버린다(음성을 끄거나 손으로 다른 걸 눌렀을 때 뒤늦게 넣지 않게) */
  const cancelTurn = () => { turn.current++; req.current?.abort(); working.current = false; if (alive.current) setBusy(false); };
  const put = (f: (m: FindMsg[]) => FindMsg[]) => { now.current.msgs = f(now.current.msgs); if (alive.current) setMsgs(now.current.msgs); };
  const say = (m: Omit<FindMsg, 'id'>) => { const x = { ...m, id: ++seq.current }; put((l) => [...l, x]); return x; };
  const setP = (id: number, p: Partial<NonNullable<FindMsg['proposal']>>) => put((l) => l.map((m) => (m.id === id && m.proposal ? { ...m, proposal: { ...m.proposal, ...p } } : m)));
  const pending = () => now.current.msgs.find((m) => m.proposal?.state === 'open');
  const dropPending = () => { const p = pending(); if (p) setP(p.id, { state: 'dropped' }); };

  /** 제안한 종목 넣기. 이미 처리한 제안이면 아무것도 하지 않는다(두 번 눌러도 한 번만) */
  const confirm = (id: number) => {
    const m = now.current.msgs.find((x) => x.id === id), p = m?.proposal, e = p && now.current.map.get(p.exId);
    if (!p || p.state !== 'open' || !e) return null;
    const uid = now.current.onAdd(e, p.sets);
    setP(id, { state: 'added', uid });
    navigator.vibrate?.(15);
    return say({ role: 'model', text: `${e.name} 넣었어요. 더 찾을 운동이 있으면 말해 주세요.` }).text;
  };
  const undo = (m: FindMsg) => { if (m.proposal?.state !== 'added' || !m.proposal.uid) return; onUndo(m.proposal.uid); setP(m.id, { state: 'undone' }); dropPending(); // 뺐다는 말에 한 "네"가 다른 제안에 붙지 않게
    cut(say({ role: 'model', text: `${map.get(m.proposal.exId)?.name ?? '종목'} 다시 뺐어요.` }).text); };
  const propose = (e: Exercise, sets: number, lead: string) => {
    dropPending();
    const again = now.current.inRoutine.includes(e.name) ? ` 이미 ${where}에 있는 종목이에요.` : '';
    const ask = `${e.name}, ${plan(e, sets)}로 넣을까요?`;
    return say({ role: 'model', text: `${lead}${again} ${ask}`.trim(), proposal: { exId: e.id, sets, state: 'open' } }).text;
  };

  /** 한마디 처리. 소리 내어 읽을 답을 돌려주고, 사람 말이 안 들렸으면 null. askedId: 듣기 시작할 때 물어보고 있던 제안 */
  const handle = async (text: string, audio: string | null, askedId?: number): Promise<string | null> => {
    if (working.current) return null;
    const p = pending();
    if (!audio) {
      say({ role: 'user', text });
      if (p && isYes(text)) return confirm(p.id);
    }
    const my = ++turn.current;
    const ctrl = req.current = new AbortController();
    working.current = true; setBusy(true);
    try {
      const { all: list, map: m, inRoutine: names } = now.current;
      const r = await askFinder(now.current.msgs, audio, list, names, ctrl.signal);
      if (!alive.current || my !== turn.current) return null;
      if (audio) {
        if (!r.heard) return null;
        say({ role: 'user', text: r.heard });
        // 음성은 잘못 들을 수 있어서, 받아 적은 말과 AI의 판단이 둘 다 승낙일 때만 넣는다
        const still = pending();
        if (still && isYes(r.heard)) {
          if (r.intent === 'yes' && still.id === askedId) return confirm(still.id);
          return say({ role: 'model', text: '잘 못 들었어요. 넣으려면 "넣어줘"라고 말하거나 버튼을 눌러 주세요.' }).text;
        }
      }
      // 넣자는 뜻 같은데 말이 분명하지 않으면("응 근데 3세트로") 물어보던 종목을 다시 확인한다. 세트 수도 이어 간다
      const open = pending()?.proposal, exId = r.propose ?? (r.intent === 'yes' && !r.options.length ? open?.exId : null);
      const e = exId ? m.get(exId) : null;
      if (e) return propose(e, r.sets ?? (open?.exId === e.id ? open.sets : base), r.propose ? r.say : '');
      dropPending();
      return say({ role: 'model', text: r.say, options: r.options.length ? r.options : undefined, sets: r.sets ?? undefined, missing: r.missing ?? undefined }).text;
    } catch (e) {
      if (my !== turn.current) return null; // 버린 요청의 오류는 알리지 않는다
      throw e;
    } finally { if (my === turn.current) { working.current = false; if (alive.current) setBusy(false); } }
  };
  const fail = (e: unknown) => { if (alive.current) say({ role: 'model', error: true, text: e instanceof Error ? e.message : '다시 해 주세요' }); };
  const send = (t: string) => { const x = t.trim(); if (!x || working.current) return; setQ(''); void handle(x, null).catch(fail); };

  // ── 음성 대화
  const [voice, setVoice] = useState<VoiceState>('off');
  const [level, setLevel] = useState(0);
  const v = useRef<Voice | null>(null), run = useRef(0), voiceOn = useRef(false), queued = useRef<string | null>(null);
  /** 손으로 눌렀으면 기다리던 답은 버리고, 음성 대화 중이면 하던 걸 멈추고 그 결과를 읽어 준다 */
  const cut = (text: string | null) => { if (!text) return; cancelTurn(); if (!voiceOn.current) return; queued.current = text; v.current?.drop(); v.current?.hush(); };
  const stopVoice = (note?: string) => {
    run.current++; voiceOn.current = false; queued.current = null;
    cancelTurn();
    v.current?.close(); v.current = null;
    if (!alive.current) return;
    setVoice('off'); setLevel(0);
    if (note) say({ role: 'model', error: true, text: note });
  };
  const startVoice = async () => {
    if (voiceOn.current || working.current) return;
    voiceOn.current = true;
    const me = ++run.current, on = () => alive.current && run.current === me;
    setVoice('starting');
    let mic: Voice;
    try { mic = await openVoice(() => { if (on()) stopVoice('마이크가 끊겼어요. 다시 누르면 이어서 할 수 있어요.'); }); } catch (e) {
      if (on()) { stopVoice(); fail(e); }
      return;
    }
    if (!on()) { mic.close(); return; }
    v.current = mic;
    try {
      const last = now.current.msgs[now.current.msgs.length - 1];
      // 물어보던 종목이 있으면 그걸 다시 읽어 준다(안 읽어 준 제안에 "네"가 붙지 않게)
      let out: string | null = pending()?.text ?? (last?.role === 'model' && !last.error ? last.text : '어떤 동작인지 말해 주세요.'), silent = 0;
      queued.current = null; // 마이크를 켜는 동안 누른 건 위의 마지막 말에 이미 들어 있다
      const tapped = () => { if (!queued.current) return false; out = queued.current; queued.current = null; silent = 0; return true; };
      while (on()) {
        if (out) { setVoice('speaking'); await mic.speak(out); out = null; if (!on()) return; if (tapped()) continue; }
        setVoice('listening');
        // 읽어 준 그 제안에 대한 "응"만 받아들인다
        const asked = pending()?.id, wav = await mic.listen(setLevel);
        if (!on()) return;
        if (tapped()) continue;
        if (wav) { setVoice('thinking'); out = await handle('', wav, asked); if (!on()) return; if (tapped()) continue; }
        if (out) silent = 0; else if (++silent >= 2) { stopVoice('말이 안 들려서 마이크를 껐어요. 다시 누르면 이어서 할 수 있어요.'); return; }
      }
    } catch (e) { if (on()) { stopVoice(); fail(e); } }
  };
  useEffect(() => {
    alive.current = true;
    // 앱을 내리면 마이크를 끈다
    const hide = () => { if (document.hidden && voiceOn.current) stopVoice('앱을 내려서 마이크를 껐어요. 다시 누르면 이어서 할 수 있어요.'); };
    document.addEventListener('visibilitychange', hide);
    return () => { alive.current = false; document.removeEventListener('visibilitychange', hide); stopVoice(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 새 말이 나오면 맨 아래로
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs, busy, voice]);

  // 키보드가 열리면 화면을 '보이는 영역'에 맞춘다(입력창이 키보드 바로 위에 오게)
  const ta = useRef<HTMLTextAreaElement>(null);
  const [kb, setKb] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => setKb(document.activeElement === ta.current && window.innerHeight - vv.height > 100 ? { top: vv.offsetTop, height: vv.height } : null);
    vv.addEventListener('resize', sync); vv.addEventListener('scroll', sync);
    return () => { vv.removeEventListener('resize', sync); vv.removeEventListener('scroll', sync); };
  }, []);
  useEffect(() => { if (kb) end.current?.scrollIntoView({ block: 'end' }); }, [kb]);
  useEffect(() => { const el = ta.current; if (el) { el.style.height = '22px'; el.style.height = `${Math.min(el.scrollHeight, 96)}px`; } }, [q, voice]);

  const card = (m: FindMsg) => {
    const p = m.proposal!, e = map.get(p.exId);
    if (!e) return null;
    return (
      <div className={`find-card ${p.state}`}>
        <div className="row-between" style={{ alignItems: 'flex-start' }}>
          <div className="grow">
            <div className="list-title">{e.name}</div>
            <div className="list-sub row wrap" style={{ gap: 6 }}><span>{e.equipment}</span><MuscleChips e={e} compact /></div>
          </div>
          <button className="icon-btn sm" onClick={() => setInfo(e)} aria-label={`${e.name} 상세`}><Info size={18} /></button>
        </div>
        <div className="find-plan">{plan(e, p.sets)}</div>
        {p.state === 'open' && (
          <div className="row" style={{ gap: 8 }}>
            <button className="btn primary grow" onClick={() => cut(confirm(m.id))}><Plus size={17} />이대로 넣기</button>
            <button className="btn" disabled={busy} onClick={() => { dropPending(); if (voice === 'off') send('이거 아니에요'); else { say({ role: 'user', text: '이거 아니에요' }); cut(say({ role: 'model', text: '그럼 어떤 점이 다른지 말해 주세요.' }).text); } }}>아니에요</button>
          </div>
        )}
        {p.state === 'added' && <div className="row-between small"><span className="row" style={{ gap: 5, fontWeight: 700 }}><Check size={16} />{where}에 넣었어요</span><button className="link" onClick={() => undo(m)}><Undo2 size={15} />되돌리기</button></div>}
        {p.state === 'undone' && <div className="small muted">다시 뺐어요</div>}
      </div>
    );
  };

  return (
    <Sheet title="운동 찾기" onClose={onClose} full viewport={kb}
      footer={voice === 'off' ? (
        <form className="chat-input find-input" onSubmit={(e) => { e.preventDefault(); send(q); }}>
          <textarea ref={ta} rows={1} value={q} placeholder="동작을 설명해 보세요" aria-label="동작 설명" onChange={(e) => setQ(e.target.value)} onBlur={() => setKb(null)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(q); } }} />
          {q.trim() || !canVoice()
            ? <button type="submit" className="chat-send" disabled={busy || !q.trim()} aria-label="보내기" onMouseDown={(e) => e.preventDefault()}><ArrowUp size={18} /></button>
            : <button type="button" className="chat-send" disabled={busy} aria-label="음성으로 말하기" onClick={startVoice}><Mic size={18} /></button>}
        </form>
      ) : (
        <div className="find-voice">
          <span className={`find-orb ${voice}`} style={{ transform: voice === 'listening' ? `scale(${(1 + level * 0.35).toFixed(2)})` : undefined }}><Mic size={20} /></span>
          <span className="grow" aria-live="polite"><b>{VOICE_TEXT[voice]}</b></span>
          {voice === 'listening' && <button className="btn sm" onClick={() => v.current?.endNow()}>다 말했어요</button>}
          {voice === 'speaking' && <button className="btn sm" onClick={() => v.current?.hush()}>건너뛰기</button>}
          <button className="btn sm" onClick={() => stopVoice()}><X size={16} />음성 끄기</button>
        </div>
      )}>
      <div className="chat-body find-body">
        <div className="bubble ai">{HELLO}</div>
        {!msgs.length && voice === 'off' && <div className="find-examples">{EXAMPLES.map((x) => <button key={x} className="chip" onClick={() => send(x)}>{x}</button>)}</div>}
        {msgs.map((m) => (
          <div key={m.id} style={{ display: 'contents' }}>
            <div className={`bubble ${m.role === 'user' ? 'me' : 'ai'}${m.error ? ' muted' : ''}`}>{m.text}</div>
            {m.options && (
              <div className="list find-options">
                {m.options.map((id) => map.get(id)).filter((e): e is Exercise => !!e).map((e) => (
                  <div key={e.id} className="list-item">
                    <button className="grow" style={{ textAlign: 'left' }} disabled={busy} onClick={() => { say({ role: 'user', text: e.name }); cut(propose(e, m.sets ?? base, '')); }}>
                      <div className="list-title">{e.name}</div>
                      <div className="list-sub row wrap" style={{ gap: 6 }}><span>{e.equipment}</span><MuscleChips e={e} compact /></div>
                    </button>
                    <button className="icon-btn sm" onClick={() => setInfo(e)} aria-label={`${e.name} 상세`}><Info size={18} /></button>
                  </div>
                ))}
              </div>
            )}
            {m.missing && <button className="btn soft" disabled={busy} onClick={() => { stopVoice(); setMaking({ name: m.missing!, sets: m.sets ?? base }); }}><Plus size={17} />‘{m.missing}’ 내 종목으로 만들기</button>}
            {m.proposal && card(m)}
          </div>
        ))}
        {busy && <div className="bubble typing"><span /><span /><span /></div>}
        <div ref={end} />
      </div>
      {info && <ExerciseInfo e={info} onClose={() => setInfo(null)} />}
      {making && <CustomExerciseForm initialName={making.name} onClose={() => setMaking(null)} onSaved={(e) => { now.current.map = new Map(now.current.map).set(e.id, e); propose(e, making.sets, '내 종목으로 만들었어요.'); }} />}
    </Sheet>
  );
}
