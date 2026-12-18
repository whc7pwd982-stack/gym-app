import { ArrowUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { clearChat, sendChat, useChat } from '../lib/chat';
import { useCoachFacts } from '../lib/coach';
import { useJobs } from '../lib/jobs';
import { toast } from './ui';

/**
 * AI 코치 채팅창. 분석 탭과 식단 탭이 같은 대화를 공유한다(탭마다 빠른 질문만 다름).
 * 내 말은 오른쪽, 코치 답은 왼쪽 말풍선. 답은 뒤에서 받아서 다른 화면에 가도 이어진다.
 */
export function CoachChat({ quick, height = 420 }: { quick: string[]; height?: number }) {
  const msgs = useChat();
  const facts = useCoachFacts();
  const busy = useJobs('coach').length > 0;
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);

  // 새 메시지가 오면 맨 아래로
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [msgs.length, busy]);

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    setQ('');
    sendChat(text, facts, (m) => toast(m, 3500));
  };

  return (
    <section className="chat">
      <div className="chat-head">
        <span className="list-title">AI 코치</span>
        <span className="tiny muted grow">운동·식단·체중을 함께 봐요</span>
        {msgs.length > 0 && <button className="link" onClick={() => confirm('대화를 지우고 새로 시작할까요?') && clearChat()}>새 대화</button>}
      </div>
      <div className="chat-body" ref={box} style={{ maxHeight: height }}>
        {msgs.length === 0 && !busy && <p className="small muted center" style={{ padding: '24px 8px' }}>최근 기록을 보고 답해요. 앞 대화도 기억해요.</p>}
        {msgs.map((m, i) => (
          <div key={i} className={`bubble ${m.role === 'user' ? 'me' : 'ai'}`}>{m.text}</div>
        ))}
        {busy && <div className="bubble ai typing"><span /><span /><span /></div>}
      </div>
      <div className="chat-quick">
        {quick.map((x) => <button key={x} className="chip" disabled={busy} onClick={() => send(x)}>{x}</button>)}
      </div>
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(q); }}>
        <textarea rows={1} value={q} placeholder="코치에게 물어보기" onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(q); } }} />
        <div className="chat-input-row"><button type="submit" className="chat-send" disabled={busy || !q.trim()} aria-label="보내기"><ArrowUp size={18} /></button></div>
      </form>
    </section>
  );
}
