import { ArrowUp, Check, ChevronDown, ChevronLeft } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { patchSettings, useSettings } from '../db';
import { clearChat, sendChat, useChat } from '../lib/chat';
import { useCoachFacts } from '../lib/coach';
import { TONES, toneOf, type CoachTone } from '../lib/coachPrompt';
import { useJobs } from '../lib/jobs';
import { useLiveT, useLiveText } from '../lib/live';
import { Sheet, toast } from './ui';

/**
 * AI 코치 대화 화면(분석 → AI 코치). 카드 없이 화면 전체가 대화이고, 입력창은 탭 바 바로 위에 붙어 있다.
 * 내 말은 회색 말풍선(오른쪽), 코치 답은 말풍선 없는 본문. 식단 탭과 같은 대화를 쓴다.
 */
export function CoachChat({ quick, onExit }: { quick: string[]; onExit?: () => void }) {
  const msgs = useChat();
  const facts = useCoachFacts();
  const liveT = useLiveT(); // 지금 써지고 있는 답
  const busy = useJobs('coach').length > 0 || liveT != null;
  const tone = toneOf(useSettings().coachTone);
  const [picking, setPicking] = useState(false);
  const pick = async (id: CoachTone) => {
    setPicking(false);
    if (id === tone.id) return;
    await patchSettings({ coachTone: id });
    toast(`이제 ${toneOf(id).name} 말투로 답해요`);
  };
  const [q, setQ] = useState('');
  const first = useRef(true);
  const ta = useRef<HTMLTextAreaElement>(null);
  // 한 줄로 시작해서 글이 길어지면 늘어나게(최대 5줄쯤)
  const fit = () => { const el = ta.current; if (!el) return; el.style.height = '22px'; el.style.height = `${Math.min(el.scrollHeight, 120)}px`; };
  useEffect(fit, [q]);

  // 키보드가 열리면(아이폰) 화면 전체가 밀려 올라가지 않게, 대화 화면을 '보이는 영역'에 딱 맞춰 고정한다.
  // 입력창은 키보드 바로 위, 탭 바는 숨김. 닫히면 원래 배치로.
  const [kb, setKb] = useState<{ top: number; height: number } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const touch = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  useEffect(() => {
    const vv = window.visualViewport;
    const el = ta.current;
    if (!vv || !el || !touch) return;
    // 입력창을 누르는 순간부터 대화 화면 모드. 높이는 키보드가 올라오는 만큼 줄어든다
    const sync = () => setKb(document.activeElement === el ? { top: vv.offsetTop, height: vv.height } : null);
    // 키보드가 떠 있는 동안 뒤 페이지를 통째로 고정 → 아이폰이 문서를 끌어올리거나 스크롤끼리 싸우며 떨리는 일이 없다
    const b = document.body.style;
    const lock = () => { const y = window.scrollY; Object.assign(b, { position: 'fixed', top: `-${y}px`, left: '0', right: '0' }); };
    const unlock = () => {
      if (b.position !== 'fixed') return;
      Object.assign(b, { position: '', top: '', left: '', right: '' });
      // 닫히면 최신 대화(맨 아래)로
      window.scrollTo(0, document.documentElement.scrollHeight);
    };
    const onFocus = () => { lock(); sync(); };
    const onBlur = () => { setKb(null); unlock(); };
    // 탭할 때 기본 동작(스크롤하며 포커스) 대신 스크롤 없이 포커스
    const onTouchEnd = (e: TouchEvent) => { if (document.activeElement !== el) { e.preventDefault(); el.focus({ preventScroll: true }); } };
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    el.addEventListener('focus', onFocus);
    el.addEventListener('blur', onBlur);
    el.addEventListener('touchend', onTouchEnd, { passive: false });
    return () => { unlock(); vv.removeEventListener('resize', sync); vv.removeEventListener('scroll', sync); el.removeEventListener('focus', onFocus); el.removeEventListener('blur', onBlur); el.removeEventListener('touchend', onTouchEnd); };
  }, [touch]);
  useEffect(() => {
    document.body.classList.toggle('kb-open', !!kb);
    return () => document.body.classList.remove('kb-open');
  }, [kb]);
  const open = !!kb;
  // 대화 화면이 떠 있는 동안 표시 → 진행 팝업(코치 답변) 숨김
  useEffect(() => { document.body.classList.add('on-coach'); return () => document.body.classList.remove('on-coach'); }, []);

  // 답이 써지는 동안 맨 아래를 따라간다. 위로 올려 읽기 시작하면 멈추고, 다시 맨 아래로 내리면 이어서 따라간다
  const stick = useRef(true);
  const at = useRef(-1); // 마지막으로 따라 내려간 위치. 지금이 이보다 위면 손으로 올린 것
  useEffect(() => {
    const el = open ? body.current : null;
    const top = () => (el ? el.scrollTop : window.scrollY);
    const max = () => (el ? el.scrollHeight - el.clientHeight : document.documentElement.scrollHeight - window.innerHeight);
    stick.current = true; at.current = -1; // 키보드를 여닫으면 맨 아래로 간다
    let last = top();
    const onScroll = () => {
      const y = top();
      if (y < last - 2) { if (max() - y > 2) stick.current = false; /* 맨 아래인데 줄었으면 화면이 짧아진 것 */ } else if (y > last && max() - y < 40) { stick.current = true; at.current = y; }
      last = y;
    };
    const src = el ?? window;
    src.addEventListener('scroll', onScroll, { passive: true });
    return () => src.removeEventListener('scroll', onScroll);
  }, [open]);
  // 글자가 그려지는 순간마다 부른다
  const follow = () => {
    const el = open ? body.current : null;
    const y = () => (el ? el.scrollTop : window.scrollY);
    if (y() < at.current - 2) stick.current = false;
    if (!stick.current) return;
    if (el) el.scrollTop = el.scrollHeight; else window.scrollTo(0, document.documentElement.scrollHeight);
    at.current = y();
  };

  // 새 메시지가 오면 페이지 맨 아래로(처음 열 때는 바로, 그 뒤엔 부드럽게)
  useEffect(() => {
    // 탭 전환 때 App이 맨 위로 올리므로 한 프레임 뒤에 내린다
    const smooth = !first.current && busy && liveT == null; // 내가 보낼 때만 부드럽게. 답이 써질 때·끝날 때는 바로 붙인다
    first.current = false;
    if (!stick.current) return;
    const id = requestAnimationFrame(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }));
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msgs.length, busy]);
  // 키보드 모드에선 대화 칸 안에서 맨 아래로
  useEffect(() => { const el = body.current; if (open && el && stick.current) el.scrollTop = el.scrollHeight; }, [open, msgs.length, busy, kb?.height]);

  // 위쪽 머리줄이 스크롤로 사라지면, 화면 맨 위에 같은 버튼(나가기·새 대화)을 띄운다 → 긴 대화에서도 바로 나갈 수 있게
  const topRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = topRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const newChat = () => { if (confirm('지금 대화를 지우고 새 대화를 시작할까요?')) { clearChat(); window.scrollTo(0, 0); } };
  const exit = () => { ta.current?.blur(); onExit?.(); };
  const head = (
    <>
      <span className="row" style={{ gap: 2 }}>
        {onExit && <button className="icon-btn sm" aria-label="나가기" onMouseDown={(e) => e.preventDefault()} onClick={exit}><ChevronLeft size={22} /></button>}
        <button className="tone-btn" aria-label={`코치 성격 바꾸기 (지금: ${tone.name})`} onClick={() => setPicking(true)}>{tone.name}<ChevronDown size={16} /></button>
      </span>
      <span className="row" style={{ gap: 16 }}>
        {msgs.length > 0 && !busy && <button className="link" onMouseDown={(e) => e.preventDefault()} onClick={newChat}>새 대화</button>}
        {open && <button className="link" onMouseDown={(e) => e.preventDefault()} onClick={() => ta.current?.blur()}>완료</button>}
      </span>
    </>
  );

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    setQ('');
    stick.current = true; at.current = -1;
    sendChat(text, facts, (m) => toast(m, 3500));
  };

  return (
    <div className={`chat-page${open ? ' kb' : ''}${msgs.length > 0 || busy ? ' no-quick' : ''}`} style={kb ? { top: kb.top, height: kb.height } : undefined}>
      <div className="row-between chat-top" ref={topRef}>{head}</div>
      {stuck && !open && <div className="chat-float"><div className="row-between chat-float-inner">{head}</div></div>}
      <div className="chat-body" ref={body} onClick={() => { if (open) ta.current?.blur(); }}>
        {msgs.length === 0 && !busy && (
          <div className="chat-empty">
            <div className="chat-empty-head"><Logo /><span className="chat-empty-title">{greeting()}</span></div>
            <p className="small muted">기록을 보고 운동·식단을 함께 짚어드릴게요</p>
          </div>
        )}
        {msgs.map((m, i) => (
          m.t === liveT && m.role === 'model' ? <LiveBubble key={i} onGrow={follow} /> : <div key={i} className={`bubble ${m.role === 'user' ? 'me' : 'ai'}`}>{m.text}</div>
        ))}
        {liveT != null && !msgs.some((m) => m.t === liveT && m.role === 'model') && <LiveBubble key={msgs.length} onGrow={follow} />}
        {busy && liveT == null && <div className="bubble typing"><span /><span /><span /></div>}
      </div>
      {picking && (
        <Sheet title="코치 성격" onClose={() => setPicking(false)}>
          <div className="list">
            {TONES.map((t) => (
              <button key={t.id} className="tone-row" aria-pressed={t.id === tone.id} onClick={() => pick(t.id)}>
                <span className="grow">
                  <span className="list-title">{t.name}</span> <span className="tiny muted">{t.desc}</span>
                  <span className="tone-sample">“{t.sample}”</span>
                </span>
                {t.id === tone.id && <Check size={20} />}
              </button>
            ))}
          </div>
          <p className="tiny muted mt">말투만 바뀌고 조언하는 기준은 같아요. 대화 중에 바꿔도 이어져요.</p>
        </Sheet>
      )}
      <div className="chat-dock">
        <div className="chat-dock-inner">
          {/* 추천 질문은 새 대화(아직 아무 말도 안 했을 때)에만 */}
          {msgs.length === 0 && !busy && <div className="chat-quick">
            {quick.map((x) => <button key={x} className="chip" disabled={busy} onClick={() => send(x)}>{x}</button>)}
          </div>}
          <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(q); }}>
            <textarea ref={ta} rows={1} value={q} placeholder="코치에게 물어보기" onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(q); } }} />
            <div className="chat-input-row"><button type="submit" className="chat-send" disabled={busy || !q.trim()} aria-label="보내기"
              onMouseDown={(e) => e.preventDefault()}
              onTouchEnd={(e) => { e.preventDefault(); send(q); }}><ArrowUp size={18} /></button></div>
          </form>
        </div>
      </div>
    </div>
  );
}

/** 써지고 있는 답. 이 칸만 자주 다시 그린다 */
function LiveBubble({ onGrow }: { onGrow: () => void }) {
  const text = useLiveText();
  const grow = useRef(onGrow);
  useLayoutEffect(() => { grow.current = onGrow; });
  useLayoutEffect(() => { grow.current(); }, [text]);
  return <div className="bubble ai live">{text}</div>;
}

/** 로고 마크(계단 N)만 — 틀 없이. 글자색(var(--text))을 따라 밝은 화면에선 남색, 어두운 화면에선 흰색. 왼쪽이 연하고 오른쪽으로 진해진다 */
function Logo() {
  return (
    <svg width="56" height="56" viewBox="28 28 64 64" aria-hidden="true" className="chat-logo">
      <g fill="var(--text)">
        <rect x="31" y="30" width="14" height="60" opacity=".3" />
        <rect x="45" y="30" width="10" height="23" opacity=".45" />
        <rect x="55" y="48.5" width="9" height="23" opacity=".65" />
        <rect x="64" y="67" width="10" height="23" opacity=".82" />
        <rect x="74" y="30" width="15" height="60" />
      </g>
    </svg>
  );
}

/** 시간대별 첫 인사 */
function greeting(h = new Date().getHours()) {
  if (h >= 5 && h < 11) return '좋은 아침이에요';
  if (h >= 11 && h < 17) return '오늘 운동은 어땠어요?';
  if (h >= 17 && h < 23) return '오늘도 수고했어요';
  return '늦게까지 고생 많아요';
}
