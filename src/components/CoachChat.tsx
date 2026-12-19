import { ArrowUp, ChevronLeft } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { clearChat, sendChat, useChat } from '../lib/chat';
import { useCoachFacts } from '../lib/coach';
import { useJobs } from '../lib/jobs';
import { toast } from './ui';

/**
 * AI 코치 대화 화면(분석 → AI 코치). 카드 없이 화면 전체가 대화이고, 입력창은 탭 바 바로 위에 붙어 있다.
 * 내 말은 회색 말풍선(오른쪽), 코치 답은 말풍선 없는 본문. 식단 탭과 같은 대화를 쓴다.
 */
export function CoachChat({ quick, onExit }: { quick: string[]; onExit?: () => void }) {
  const msgs = useChat();
  const facts = useCoachFacts();
  const busy = useJobs('coach').length > 0;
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
    let lockY = 0, until = 0, raf = 0;
    // 입력창을 누르는 순간부터 대화 화면 모드. 높이는 키보드가 올라오는 만큼 줄어든다
    const sync = () => setKb(document.activeElement === el ? { top: vv.offsetTop, height: vv.height } : null);
    // 아이폰이 억지로 문서를 스크롤하면 바로 원래 위치로 되돌린다(키보드 올라오는 0.6초 동안)
    const hold = () => { if (window.scrollY !== lockY) window.scrollTo(0, lockY); if (performance.now() < until) raf = requestAnimationFrame(hold); };
    const onFocus = () => { lockY = window.scrollY; until = performance.now() + 600; cancelAnimationFrame(raf); hold(); sync(); };
    const onBlur = () => { cancelAnimationFrame(raf); setKb(null); };
    // 탭할 때 기본 동작(스크롤하며 포커스) 대신 스크롤 없이 포커스
    const onTouchEnd = (e: TouchEvent) => { if (document.activeElement !== el) { e.preventDefault(); el.focus({ preventScroll: true }); } };
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    el.addEventListener('focus', onFocus);
    el.addEventListener('blur', onBlur);
    el.addEventListener('touchend', onTouchEnd, { passive: false });
    return () => { cancelAnimationFrame(raf); vv.removeEventListener('resize', sync); vv.removeEventListener('scroll', sync); el.removeEventListener('focus', onFocus); el.removeEventListener('blur', onBlur); el.removeEventListener('touchend', onTouchEnd); };
  }, [touch]);
  useEffect(() => {
    document.body.classList.toggle('kb-open', !!kb);
    return () => document.body.classList.remove('kb-open');
  }, [kb]);
  const open = !!kb;
  // 키보드를 닫고 원래 화면으로 돌아올 때 아이폰이 맨 위로 올려 버리므로, 최신 대화(맨 아래)로 다시 내린다
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) {
      const go = () => window.scrollTo(0, document.documentElement.scrollHeight);
      const a = requestAnimationFrame(go), b = setTimeout(go, 120), c = setTimeout(go, 350);
      wasOpen.current = open;
      return () => { cancelAnimationFrame(a); clearTimeout(b); clearTimeout(c); };
    }
    wasOpen.current = open;
  }, [open]);
  // 대화 화면이 떠 있는 동안 표시 → 진행 팝업(코치 답변) 숨김
  useEffect(() => { document.body.classList.add('on-coach'); return () => document.body.classList.remove('on-coach'); }, []);

  // 새 메시지가 오면 페이지 맨 아래로(처음 열 때는 바로, 그 뒤엔 부드럽게)
  useEffect(() => {
    // 탭 전환 때 App이 맨 위로 올리므로 한 프레임 뒤에 내린다
    const smooth = !first.current;
    first.current = false;
    const id = requestAnimationFrame(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }));
    return () => cancelAnimationFrame(id);
  }, [msgs.length, busy]);
  // 키보드 모드에선 대화 칸 안에서 맨 아래로
  useEffect(() => { const el = body.current; if (open && el) el.scrollTop = el.scrollHeight; }, [open, msgs.length, busy, kb?.height]);

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    setQ('');
    sendChat(text, facts, (m) => toast(m, 3500));
  };

  return (
    <div className={`chat-page${open ? ' kb' : ''}`} style={kb ? { top: kb.top, height: kb.height } : undefined}>
      <div className="row-between chat-top">
        {open ? <span className="row" style={{ gap: 2 }}>{onExit && <button className="icon-btn sm" aria-label="나가기" onMouseDown={(e) => e.preventDefault()} onClick={() => { ta.current?.blur(); onExit(); }}><ChevronLeft size={22} /></button>}<span className="bold">AI 코치</span></span> : <span className="tiny muted">{msgs.length > 0 ? '운동·식단·체중 기록을 보고 답해요' : ''}</span>}
        {open && <button className="link" onMouseDown={(e) => e.preventDefault()} onClick={() => ta.current?.blur()}>완료</button>}
        {!open && msgs.length > 0 && <button className="link" onClick={() => confirm('대화를 지우고 새로 시작할까요?') && clearChat()}>새 대화</button>}
      </div>
      <div className="chat-body" ref={body} onClick={() => { if (open) ta.current?.blur(); }}>
        {msgs.length === 0 && !busy && (
          <div className="chat-empty">
            <div className="chat-empty-head"><Logo /><span className="chat-empty-title">{greeting()}</span></div>
            <p className="small muted">기록을 보고 운동·식단을 함께 짚어드릴게요</p>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`bubble ${m.role === 'user' ? 'me' : 'ai'}`}>{m.text}</div>
        ))}
        {busy && <div className="bubble typing"><span /><span /><span /></div>}
      </div>
      <div className="chat-dock">
        <div className="chat-dock-inner">
          <div className="chat-quick">
            {quick.map((x) => <button key={x} className="chip" disabled={busy} onClick={() => send(x)}>{x}</button>)}
          </div>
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
